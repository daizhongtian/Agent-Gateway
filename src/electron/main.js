import { app, BrowserWindow, dialog, ipcMain, Menu, net, safeStorage, shell, Tray } from "electron";
import electronUpdater from "electron-updater";
import { randomBytes } from "node:crypto";
import { existsSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { getCACertificates } from "node:tls";
import { fileURLToPath } from "node:url";
import { readCodexProfile } from "./codex-models.js";
import { detectCodexReadiness, findBundledCodexRuntime } from "./codex-readiness.js";
import { createClaudeConnection } from "./claude-connection.js";
import { connectCodingAgent } from "./coding-agent-connectors.js";
import {
  checkLoopbackPort,
  desktopPortManagedByEnvironment,
  parseDesktopPort,
  resolveDesktopPort,
  selectDesktopPort,
} from "./desktop-port.js";
import { createDiagnosticsReport } from "./diagnostics.js";
import { DesktopUpdater, detectUpdateMode } from "./desktop-updater.js";
import { LanShare } from "./lan-share.js";
import { requireLocalGateway } from "./model-share-proxy.js";
import { TailscaleShare } from "./tailscale-share.js";
import { checkOnlineHost, checkOnlineHostWithRepair } from "./online-host-checker.js";
import { downloadPortableUpdate } from "./portable-update.js";
import { checkForUpdates } from "./update-checker.js";
import { PlatformClient, PlatformRequestError } from "./platform-client.js";
import { normalizePlatformConnection, platformHostProbeProvider, PLATFORM_PROVIDER } from "./platform-connection.js";
import { runPlatformBrowserAuthorization } from "./platform-browser-auth.js";
import { RelayAgent } from "./relay-agent.js";
import { protectProcessLoggingStreams } from "./process-stream-errors.js";
import { waitForShutdown } from "./shutdown.js";
import {
  serializeTailscaleError,
  TailscaleFunnelController,
} from "./tailscale-funnel.js";
import {
  DEFAULT_DESKTOP_PREFERENCES,
  loadDesktopPreferences,
  saveDesktopPreferences,
  shouldMinimizeWindowToTray,
} from "./desktop-preferences.js";
import {
  createBackupSnapshot,
  prepareUserDataSchema,
  readBackupFile,
  restoreBackupSnapshot,
  writeBackupFile,
} from "./user-data-manager.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PRELOAD_PATH = path.join(__dirname, "preload.cjs");
const LOOPBACK_HOST = "127.0.0.1";
const APPLICATION_PROTOCOL = "agent-gateway";
const DESKTOP_SESSION_COOKIE = "codex_desktop_session";
const DEFAULT_WINDOW_SIZE = Object.freeze({ width: 1360, height: 880 });
const SAFE_EXTERNAL_PROTOCOLS = new Set(["https:", "http:"]);
const SDK_SMOKE_TEST = process.env.CODEX_DESKTOP_SDK_SMOKE_TEST === "1";
const SMOKE_TEST = process.env.CODEX_DESKTOP_SMOKE_TEST === "1" || SDK_SMOKE_TEST;
const TEST_USER_DATA = process.env.CODEX_DESKTOP_TEST_USER_DATA;
const LEGACY_USER_DATA_DIRECTORY = "codex-control-center";
const TAILSCALE_PROVIDER = Object.freeze({
  id: "tailscale-funnel",
  label: "Tailscale Funnel",
  forcePublicDns: true,
});
const { autoUpdater } = electronUpdater;

protectProcessLoggingStreams();

app.setName("Agent Gateway");
if (SMOKE_TEST && TEST_USER_DATA) {
  app.setPath("userData", path.resolve(TEST_USER_DATA));
} else {
  // Keep the established data location so existing installations retain keys,
  // usage history, preferences, and online Host settings after the product rename.
  app.setPath("userData", path.join(app.getPath("appData"), LEGACY_USER_DATA_DIRECTORY));
}

let mainWindow = null;
let serverHandle = null;
let trustedRendererOrigin = null;
let pendingSecondInstance = false;
let shutdownStarted = false;
let readinessInFlight = null;
let modelSyncInFlight = null;
let latestReadiness = null;
let codingAgentConnection = null;
let codingAgentLoginAbort = null;
let claudeConnection = null;
let claudeStartupSync = null;
let platformClient = null;
let platformWork = Promise.resolve();
let sharingWork = Promise.resolve();
let platformBrowserLoginAction = null;
const lanShare = new LanShare();
const tailscaleShare = new TailscaleShare();
let tailscaleFunnelAction = null;
const tailscaleFunnel = new TailscaleFunnelController();
const tailscalePublicHostnames = new Set();
let tray = null;
let trayNoticeShown = false;
let isQuitting = false;
let desktopPreferences = DEFAULT_DESKTOP_PREFERENCES;
let configuredDesktopPort = null;
let desktopPortFallback = false;
let desktopPortFallbackCode = null;
let desktopUpdater = null;
let automaticUpdateCheckTimer = null;

function asError(error) {
  return error instanceof Error ? error : new Error(String(error));
}

function activeDesktopPort() {
  try {
    const port = Number(new URL(serverHandle?.url).port);
    return Number.isInteger(port) && port > 0 ? port : null;
  } catch {
    return null;
  }
}

function rememberTailscaleHostname(status) {
  const hostname = String(status?.dnsName ?? "").trim().toLowerCase().replace(/\.$/, "");
  if (hostname.endsWith(".ts.net") && hostname.length <= 253) {
    tailscalePublicHostnames.add(hostname);
  }
  return Object.freeze({
    ...status,
    providerId: TAILSCALE_PROVIDER.id,
    providerLabel: TAILSCALE_PROVIDER.label,
  });
}

function platformCorsOrigins(baseUrl) {
  const platformUrl = new URL(baseUrl);
  const origins = new Set([platformUrl.origin]);
  if (platformUrl.hostname === "localhost" || platformUrl.hostname === "127.0.0.1") {
    const alias = new URL(platformUrl.origin);
    alias.hostname = platformUrl.hostname === "localhost" ? "127.0.0.1" : "localhost";
    origins.add(alias.origin);
  }
  return [...origins];
}

function platformFetch(url, options) {
  return net.fetch(url, { ...options, credentials: "omit", bypassCustomProtocolHandlers: true });
}

function createPlatformClient(connection) {
  // The Relay uses Node's WebSocket client. Include company roots trusted by Windows,
  // just as the browser and the Electron HTTP client do.
  const ca = [...new Set([...getCACertificates("default"), ...getCACertificates("system")])];
  return new PlatformClient({
    userDataPath: app.getPath("userData"),
    secretProtector: {
      encrypt: (secret) => safeStorage.encryptString(secret).toString("base64"),
      decrypt: (payload) => safeStorage.decryptString(Buffer.from(payload, "base64")),
    },
    fetchImpl: platformFetch,
    ...connection,
    appVersion: app.getVersion(),
    localPortProvider: activeDesktopPort,
    relayAgent: new RelayAgent({
      ca,
      resolveGatewayKey: (token) => serverHandle?.apiKeyStore.resolve(token),
    }),
  });
}

function runPlatformWork(action) {
  const work = platformWork.then(() => {
    if (isQuitting) throw new Error("Agent Gateway is closing.");
    return action(platformClient);
  });
  platformWork = work.catch(() => {});
  return work;
}

function runSharingWork(action) {
  const work = sharingWork.then(() => {
    if (isQuitting) throw new Error("Agent Gateway is closing.");
    return action();
  });
  sharingWork = work.catch(() => {});
  return work;
}

async function stopDesktopSharing() {
  const [, tailscale] = await Promise.all([lanShare.stop(), tailscaleShare.stop()]);
  return tailscale;
}

async function stopGatewayFunnel() {
  const port = activeDesktopPort();
  if (!port) return;
  const status = await tailscaleFunnel.status(port);
  if (!status.active) {
    if (status.connected && status.error) {
      throw Object.assign(new Error("Could not verify the current Tailscale Funnel configuration."), { code: "SHARING_STOP_FAILED" });
    }
    return;
  }
  if (!status.publicUrl || new URL(status.publicUrl).port || status.hasOtherHandlers) {
    throw Object.assign(new Error("A custom Tailscale Funnel must be stopped before switching sharing modes."), { code: "SHARING_STOP_FAILED" });
  }
  const stopped = await tailscaleFunnel.disable(port);
  if (stopped.active || (stopped.connected && stopped.error)) {
    throw Object.assign(new Error("Could not stop the Gateway's Tailscale Funnel."), { code: "SHARING_STOP_FAILED" });
  }
}

function platformFailure(status, error) {
  return Object.freeze({
    ok: false,
    online: false,
    apiReady: false,
    checkedAt: new Date().toISOString(),
    providerId: PLATFORM_PROVIDER.id,
    providerLabel: PLATFORM_PROVIDER.label,
    baseUrl: status?.host?.openAiBaseUrl ?? null,
    latencyMs: 0,
    requestId: null,
    checks: Object.freeze([]),
    error,
  });
}

async function checkPlatformOnlineHost(status) {
  if (!status.relayConnected) return platformFailure(status, {
    code: "RELAY_UNREACHABLE",
    message: "The desktop Relay connection is not ready.",
  });
  try {
    const provider = platformHostProbeProvider(status);
    if (provider) return await checkOnlineHost(provider, { fetchImpl: platformFetch });
  } catch {
    // The advertised endpoint comes from the selected platform.
  }
  return platformFailure(status, {
    code: "PLATFORM_API_ADDRESS_INVALID",
    message: "The platform did not return a valid HTTPS API address ending in /v1.",
  });
}

async function stopPlatformSharing(client) {
  const status = client.suspendSharing();
  if (!status.host?.desiredOnline) return status;
  try {
    return await client.setOnline(false);
  } catch {
    return client.status();
  }
}

function stopRelayInBackground() {
  const current = platformClient;
  const account = current.suspendSharing();
  if (account.host?.desiredOnline) {
    // The local tunnel is already closed. Server bookkeeping can wait for network access.
    void runPlatformWork((client) => {
      if (client === current && !client.status().sharingRequested) return stopPlatformSharing(client);
    }).catch(() => {});
  }
  return { ...account, verification: null };
}

async function verifiedPlatformAccountStatus(client, { status, disableOnFailure = false } = {}) {
  const account = status ?? await client.getStatus();
  if (!account.online || account.error) return Object.freeze({ ...account, online: false, verification: null });
  const verification = await checkPlatformOnlineHost(account);
  if (!client.status().sharingRequested) return { ...client.status(), online: false, verification: null };
  if (verification.ok) return Object.freeze({ ...account, verification });

  const rolledBack = disableOnFailure || verification.error?.code === "ONLINE_HOST_AUTH_BYPASSED"
    ? await stopPlatformSharing(client) : account;
  return Object.freeze({
    ...rolledBack,
    online: false,
    verification,
    error: verification.error,
  });
}

function platformError(error) {
  return { code: error?.code || "PLATFORM_UNREACHABLE", message: asError(error).message };
}

async function configurePlatformConnection(current, input) {
  let candidate = current;
  try {
    const connection = normalizePlatformConnection(input);
    if (connection.baseUrl !== current.baseUrl) candidate = createPlatformClient(connection);
    await candidate.checkServer();
    desktopPreferences = saveDesktopPreferences(app.getPath("userData"), { ...desktopPreferences, platformConnection: connection });
    const scopeChanged = candidate.scope !== connection.scope;
    candidate.scope = connection.scope;
    if (candidate !== current) {
      await stopPlatformSharing(current);
      current.close();
      platformClient = candidate;
      const origins = serverHandle?.config?.corsOrigins;
      if (origins) origins.splice(0, origins.length, ...platformCorsOrigins(candidate.baseUrl));
    }
    return { ok: true, account: await verifiedPlatformAccountStatus(candidate, { disableOnFailure: scopeChanged }) };
  } catch (error) {
    if (candidate !== current && candidate !== platformClient) candidate.close();
    return { ok: false, error: platformError(error) };
  }
}

function desktopPreferencesForRenderer(extra = {}) {
  return Object.freeze({
    ...desktopPreferences,
    activePort: activeDesktopPort(),
    configuredPort: configuredDesktopPort ?? desktopPreferences.port,
    portFallback: desktopPortFallback,
    portFallbackCode: desktopPortFallbackCode,
    portManagedByEnvironment: desktopPortManagedByEnvironment(),
    ...extra,
  });
}

function parseWebUrl(value, label = "服务地址") {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`${label}无效：${value}`);
  }

  if (!SAFE_EXTERNAL_PROTOCOLS.has(url.protocol)) {
    throw new Error(`${label}必须使用 HTTP 或 HTTPS。`);
  }

  return url;
}

function isLoopbackHostname(hostname) {
  const normalized = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  return normalized === "localhost" || normalized === "127.0.0.1" || normalized === "::1";
}

function ensureDesktopServerUrl(value) {
  const url = parseWebUrl(value);
  if (!isLoopbackHostname(url.hostname)) {
    throw new Error(`桌面内置服务拒绝监听非回环地址：${url.hostname}`);
  }
  return url;
}

function isSafeExternalUrl(value) {
  try {
    return SAFE_EXTERNAL_PROTOCOLS.has(new URL(value).protocol);
  } catch {
    return false;
  }
}

async function openExternal(value) {
  if (typeof value !== "string" || value.length > 2_048 || !isSafeExternalUrl(value)) {
    throw new Error("只允许打开有效的 HTTP/HTTPS 外部链接。");
  }

  await shell.openExternal(value, { activate: true });
  return true;
}

function focusMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    pendingSecondInstance = true;
    return;
  }

  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function trayIconPath() {
  return app.isPackaged
    ? path.join(process.resourcesPath, "icon.ico")
    : path.resolve(__dirname, "../../build/icon.ico");
}

function destroyTray() {
  if (!tray) return;
  tray.destroy();
  tray = null;
  trayNoticeShown = false;
}

function quitFromTray() {
  isQuitting = true;
  app.quit();
}

function ensureTray() {
  if (tray) return true;
  try {
    tray = new Tray(trayIconPath());
    tray.setToolTip("Agent Gateway");
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: "打开控制台 / Open", click: focusMainWindow },
      { type: "separator" },
      { label: "退出程序 / Quit", click: quitFromTray },
    ]));
    tray.on("click", focusMainWindow);
    tray.on("double-click", focusMainWindow);
    return true;
  } catch (error) {
    console.error("[electron] 无法创建系统托盘图标", error);
    destroyTray();
    return false;
  }
}

function showTrayNotice() {
  if (!tray || trayNoticeShown || typeof tray.displayBalloon !== "function") return;
  trayNoticeShown = true;
  tray.displayBalloon({
    title: "Agent Gateway 仍在运行",
    content: "Host 与本地 API 保持在线；从托盘打开控制台或退出程序。",
  });
}

function assertTrustedRenderer(event) {
  const activeContents = mainWindow && !mainWindow.isDestroyed() ? mainWindow.webContents : null;
  const senderFrame = event.senderFrame ?? null;
  const isMainFrame = Boolean(senderFrame && activeContents && senderFrame === activeContents.mainFrame);
  const senderOrigin = (() => {
    try {
      return new URL(senderFrame?.url ?? "").origin;
    } catch {
      return null;
    }
  })();

  if (!activeContents || event.sender !== activeContents || !isMainFrame || senderOrigin !== trustedRendererOrigin) {
    throw new Error("拒绝来自非受信页面的桌面接口调用。");
  }
}

function checkCodexReadiness() {
  if (readinessInFlight) return readinessInFlight;
  readinessInFlight = detectCodexReadiness({
    resourcesPath: process.resourcesPath,
    appPath: app.getAppPath(),
    platform: process.platform,
    arch: process.arch,
    environment: process.env,
  })
    .then((result) => {
      latestReadiness = result;
      return result;
    })
    .finally(() => {
      readinessInFlight = null;
    });
  return readinessInFlight;
}

function checkCodexReadinessWithModels() {
  if (modelSyncInFlight) return modelSyncInFlight;
  const catalog = serverHandle?.modelCatalog;
  modelSyncInFlight = (async () => {
    const readiness = await checkCodexReadiness();
    if (readiness.auth.status === "logged-out") catalog?.replace();
    if (!readiness.ready || !catalog) return readiness;

    try {
      const runtime = findBundledCodexRuntime({ appPath: app.getAppPath() });
      if (!runtime) throw new Error("The bundled Codex runtime is unavailable.");
      const { email, models } = await readCodexProfile(runtime);
      catalog.replace(models);
      return { ...readiness, auth: { ...readiness.auth, email }, modelSync: "ready" };
    } catch (error) {
      console.warn("[codex-models]", error.message);
      return { ...readiness, modelSync: "failed" };
    }
  })().finally(() => { modelSyncInFlight = null; });
  return modelSyncInFlight;
}

function registerApplicationProtocol() {
  if (process.platform !== "win32") return;
  if (app.isPackaged) {
    app.setAsDefaultProtocolClient(APPLICATION_PROTOCOL);
    return;
  }
  const entry = process.argv[1] ? path.resolve(process.argv[1]) : app.getAppPath();
  app.setAsDefaultProtocolClient(APPLICATION_PROTOCOL, process.execPath, [entry]);
}

function connectCodingAgentProvider(providerId) {
  if (codingAgentConnection) return codingAgentConnection;
  codingAgentLoginAbort = new AbortController();
  codingAgentConnection = connectCodingAgent(providerId, {
    resourcesPath: process.resourcesPath,
    appPath: app.getAppPath(),
    platform: process.platform,
    arch: process.arch,
    environment: process.env,
    openBrowser: (url) => shell.openExternal(url, { activate: true }),
    signal: codingAgentLoginAbort.signal,
  }).finally(() => {
    codingAgentConnection = null;
    codingAgentLoginAbort = null;
  });
  return codingAgentConnection;
}

async function syncClaudeModels(apiKey) {
  const handle = serverHandle;
  if (!handle || !claudeConnection) return { ok: false, configured: false, modelCount: 0 };
  try {
    const models = await claudeConnection.sync(apiKey);
    handle.providerModels.get("claude").replace(models);
    return { ok: true, ...claudeConnection.status() };
  } catch (error) {
    const message = error?.message?.startsWith("Claude") || error?.message?.startsWith("请")
      ? error.message
      : "无法同步 Claude 模型，请检查网络和 API Key。";
    return { ok: false, ...claudeConnection.status(), message };
  }
}

function dialogOwner() {
  return mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined;
}

async function showSaveDialog(options) {
  const owner = dialogOwner();
  return owner ? dialog.showSaveDialog(owner, options) : dialog.showSaveDialog(options);
}

async function showOpenDialog(options) {
  const owner = dialogOwner();
  return owner ? dialog.showOpenDialog(owner, options) : dialog.showOpenDialog(options);
}

async function showMessageBox(options) {
  const owner = dialogOwner();
  return owner ? dialog.showMessageBox(owner, options) : dialog.showMessageBox(options);
}

function dataFileSummary() {
  const userDataPath = app.getPath("userData");
  const summary = {};
  for (const name of ["gateway-api-keys.json", "usage-stats.json", "data-schema.json"]) {
    const filePath = path.join(userDataPath, name);
    try {
      const stats = statSync(filePath);
      summary[name] = { present: stats.isFile(), bytes: stats.isFile() ? stats.size : 0 };
    } catch {
      summary[name] = { present: false, bytes: 0 };
    }
  }
  return summary;
}

function publishDesktopUpdateState(state) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send("desktop:update-state", state);
}

function activeAgentTasks() {
  const taskManager = serverHandle?.taskManager;
  if (!taskManager || typeof taskManager.list !== "function") return [];
  return taskManager.list({ limit: 200 }).filter((task) => ["queued", "running", "cancelling"].includes(task.status));
}

async function prepareForUpdateInstall() {
  if (activeAgentTasks().length > 0) {
    throw Object.assign(new Error("Active Agent tasks must finish before installing an update."), {
      code: "UPDATE_TASKS_ACTIVE",
    });
  }

  const handle = serverHandle;
  isQuitting = true;
  shutdownStarted = true;
  serverHandle = null;
  platformClient?.disconnectRelay();
  try {
    await stopEmbeddedServerWithTimeout(handle, { timeoutMs: 15_000, rejectOnTimeout: true });
    destroyTray();
  } catch (error) {
    serverHandle = handle;
    shutdownStarted = false;
    isQuitting = false;
    void runPlatformWork((client) => client.resumeOnlineHost()).catch(() => {});
    throw error;
  }
}

function createDesktopUpdater() {
  const mode = detectUpdateMode({
    isPackaged: app.isPackaged,
    platform: process.platform,
    environment: process.env,
  });
  return new DesktopUpdater({
    mode,
    currentVersion: app.getVersion(),
    updater: mode === "setup" ? autoUpdater : null,
    checkRelease: () => checkForUpdates({ currentVersion: app.getVersion() }),
    downloadPortable: (release, onProgress) => downloadPortableUpdate(release, {
      destinationDirectory: app.getPath("downloads"),
      onProgress,
    }),
    prepareInstall: prepareForUpdateInstall,
    launchPortable: async (filePath) => {
      app.relaunch({ execPath: filePath, args: [] });
      app.quit();
    },
    onStateChange: publishDesktopUpdateState,
    logger: console,
  });
}

function registerIpcHandlers() {
  ipcMain.handle("desktop:pick-project", async (event) => {
    assertTrustedRenderer(event);
    const owner = mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined;
    const options = {
      title: "选择 Codex 项目文件夹",
      buttonLabel: "选择项目",
      properties: ["openDirectory", "createDirectory", "dontAddToRecent"],
    };
    const result = owner
      ? await dialog.showOpenDialog(owner, options)
      : await dialog.showOpenDialog(options);

    return result.canceled ? null : (result.filePaths[0] ?? null);
  });

  ipcMain.handle("desktop:get-platform", (event) => {
    assertTrustedRenderer(event);
    return Object.freeze({
      platform: process.platform,
      arch: process.arch,
      appVersion: app.getVersion(),
      isPackaged: app.isPackaged,
      updateMode: desktopUpdater?.getState().mode ?? "development",
    });
  });

  ipcMain.handle("desktop:open-external", (event, value) => {
    assertTrustedRenderer(event);
    return openExternal(value);
  });

  ipcMain.handle("desktop:get-preferences", (event) => {
    assertTrustedRenderer(event);
    return desktopPreferencesForRenderer();
  });

  ipcMain.handle("desktop:set-minimize-to-tray", (event, enabled) => {
    assertTrustedRenderer(event);
    if (typeof enabled !== "boolean") throw new Error("minimizeToTray 必须是布尔值。");
    if (enabled && !ensureTray()) throw new Error("无法启动系统托盘，请检查应用安装是否完整。");
    desktopPreferences = saveDesktopPreferences(app.getPath("userData"), { ...desktopPreferences, minimizeToTray: enabled });
    if (!enabled) destroyTray();
    return desktopPreferencesForRenderer();
  });

  ipcMain.handle("desktop:set-port", async (event, value) => {
    assertTrustedRenderer(event);
    const port = parseDesktopPort(value, { label: "固定 API 端口" });
    const activePort = activeDesktopPort();
    if (activePort !== port) {
      const availability = await checkLoopbackPort(port, { host: LOOPBACK_HOST });
      if (!availability.available) {
        throw new Error(`端口 ${port} 已被其他程序占用，请选择其他端口。`);
      }
    }
    desktopPreferences = saveDesktopPreferences(app.getPath("userData"), { ...desktopPreferences, port });
    return desktopPreferencesForRenderer({ restartRequired: activePort !== port });
  });

  ipcMain.handle("desktop:check-codex-readiness", (event) => {
    assertTrustedRenderer(event);
    return checkCodexReadinessWithModels();
  });

  ipcMain.handle("desktop:get-claude-status", async (event) => {
    assertTrustedRenderer(event);
    return await claudeStartupSync ?? claudeConnection?.status() ?? { configured: false, modelCount: 0 };
  });

  ipcMain.handle("desktop:sync-claude-models", (event, apiKey) => {
    assertTrustedRenderer(event);
    return syncClaudeModels(apiKey);
  });

  ipcMain.handle("desktop:get-platform-account", async (event) => {
    assertTrustedRenderer(event);
    return runPlatformWork((client) => verifiedPlatformAccountStatus(client));
  });

  ipcMain.handle("desktop:configure-platform-connection", (event, settings) => {
    assertTrustedRenderer(event);
    return runPlatformWork((client) => configurePlatformConnection(client, settings));
  });

  ipcMain.handle("desktop:get-lan-sharing", (event) => {
    assertTrustedRenderer(event);
    return lanShare.status();
  });

  ipcMain.handle("desktop:start-lan-sharing", async (event, address) => {
    assertTrustedRenderer(event);
    if (typeof address !== "string" || address.length > 15) throw new Error("Invalid LAN address.");
    return runSharingWork(async () => {
      let account;
      let tailscale;
      try {
        requireLocalGateway(serverHandle);
        await stopGatewayFunnel();
        account = stopRelayInBackground();
        tailscale = await tailscaleShare.stop();
        const lan = await lanShare.start({ address, gateway: serverHandle });
        return { lan, tailscale, account };
      } catch (error) {
        return { lan: lanShare.status(), tailscale, account, error: { code: error.code || "LAN_START_FAILED" } };
      }
    });
  });

  ipcMain.handle("desktop:get-tailscale-sharing", (event) => {
    assertTrustedRenderer(event);
    return tailscaleShare.status();
  });

  ipcMain.handle("desktop:start-tailscale-sharing", (event) => {
    assertTrustedRenderer(event);
    return runSharingWork(async () => {
      let account;
      try {
        requireLocalGateway(serverHandle);
        const status = await tailscaleShare.status();
        if (!status.connected) return { tailscale: status, error: status.error };
        if (status.active) return { lan: lanShare.status(), tailscale: status };
        await stopGatewayFunnel();
        account = stopRelayInBackground();
        await lanShare.stop();
        const tailscale = await tailscaleShare.start(serverHandle);
        return { lan: lanShare.status(), tailscale, account };
      } catch (error) {
        return { lan: lanShare.status(), account, error: { code: error.code || "TAILSCALE_SERVE_NOT_READY" } };
      }
    });
  });

  ipcMain.handle("desktop:stop-api-sharing", async (event) => {
    assertTrustedRenderer(event);
    return runSharingWork(async () => {
      const account = stopRelayInBackground();
      const tailscale = await stopDesktopSharing();
      try {
        await stopGatewayFunnel();
        return { lan: lanShare.status(), tailscale, account };
      } catch {
        return { lan: lanShare.status(), tailscale, account, error: { code: "SHARING_STOP_FAILED" } };
      }
    });
  });

  ipcMain.handle("desktop:platform-browser-login", (event) => {
    assertTrustedRenderer(event);
    if (!platformBrowserLoginAction) {
      platformBrowserLoginAction = runPlatformWork((client) => runPlatformBrowserAuthorization({
        platformBaseUrl: client.baseUrl,
        openExternal: (url) => shell.openExternal(url, { activate: true }),
        exchangeAuthorization: (code, verifier) => client.exchangeDesktopAuthorization(code, verifier),
      })).then((status) => {
        focusMainWindow();
        return status;
      }).finally(() => {
        platformBrowserLoginAction = null;
      });
    }
    return platformBrowserLoginAction;
  });

  ipcMain.handle("desktop:platform-logout", (event) => {
    assertTrustedRenderer(event);
    return runPlatformWork((client) => client.logout());
  });

  ipcMain.handle("desktop:set-platform-host-enabled", async (event, enabled) => {
    assertTrustedRenderer(event);
    if (typeof enabled !== "boolean") throw new Error("Online Host state must be a boolean.");
    return runSharingWork(() => runPlatformWork(async (client) => {
      try {
        if (enabled && serverHandle?.apiKeyStore.gatewayStatus().enabled !== true) {
          throw new PlatformRequestError(503, "LOCAL_GATEWAY_DISABLED", "Enable the local Gateway before sharing.");
        }
        if (enabled) {
          await stopGatewayFunnel();
          await stopDesktopSharing();
        }
        const status = await client.setOnline(enabled);
        if (!enabled) return status;
        if (!status.online) throw new PlatformRequestError(503, "RELAY_NOT_READY", "The Relay did not report this desktop online.");
        return await verifiedPlatformAccountStatus(client, { status, disableOnFailure: true });
      } catch (error) {
        const status = enabled ? await stopPlatformSharing(client) : client.status();
        return { ...status, online: false, verification: null, error: platformError(error) };
      }
    }));
  });

  ipcMain.handle("desktop:connect-coding-agent", async (event, providerId) => {
    assertTrustedRenderer(event);
    let result;
    try {
      result = await connectCodingAgentProvider(providerId);
    } catch (error) {
      return { ok: false, code: error.code ?? "LOGIN_FAILED" };
    }
    await modelSyncInFlight;
    await readinessInFlight;
    serverHandle?.modelCatalog.replace();
    const readiness = await checkCodexReadinessWithModels();
    if (!readiness.ready) return { ok: false, code: "LOGIN_FAILED", readiness };
    focusMainWindow();
    return Object.freeze({ ...result, readiness });
  });

  ipcMain.handle("desktop:cancel-coding-agent-login", (event) => {
    assertTrustedRenderer(event);
    codingAgentLoginAbort?.abort();
  });

  ipcMain.handle("desktop:export-user-data", async (event, preferences) => {
    assertTrustedRenderer(event);
    const date = new Date().toISOString().slice(0, 10);
    const result = await showSaveDialog({
      title: "导出 Agent Gateway 备份 / Export backup",
      defaultPath: path.join(app.getPath("documents"), `Agent-Gateway-backup-${date}.json`),
      filters: [{ name: "Agent Gateway backup", extensions: ["json"] }],
      properties: ["createDirectory", "showOverwriteConfirmation"],
    });
    if (result.canceled || !result.filePath) return { canceled: true };
    const snapshot = createBackupSnapshot({
      userDataPath: app.getPath("userData"),
      appVersion: app.getVersion(),
      preferences,
    });
    writeBackupFile(result.filePath, snapshot);
    return { canceled: false, fileName: path.basename(result.filePath), createdAt: snapshot.createdAt };
  });

  ipcMain.handle("desktop:import-user-data", async (event) => {
    assertTrustedRenderer(event);
    const selected = await showOpenDialog({
      title: "恢复 Agent Gateway 备份 / Restore backup",
      filters: [{ name: "Agent Gateway backup", extensions: ["json"] }],
      properties: ["openFile", "dontAddToRecent"],
    });
    const filePath = selected.canceled ? null : selected.filePaths[0];
    if (!filePath) return { canceled: true };
    const snapshot = readBackupFile(filePath);
    const confirmation = await showMessageBox({
      type: "warning",
      title: "恢复备份 / Restore backup",
      message: "恢复后应用将自动重启。当前 API Key 与用量数据会先保存为回滚副本。",
      detail: `Backup version: ${snapshot.appVersion}\nCreated: ${snapshot.createdAt}\n\nEncrypted API keys may only be readable by the compatible Windows user profile that created them.`,
      buttons: ["恢复并重启", "取消"],
      defaultId: 1,
      cancelId: 1,
      noLink: true,
    });
    if (confirmation.response !== 0) return { canceled: true };

    const handle = serverHandle;
    await stopEmbeddedServerWithTimeout(handle, { timeoutMs: 15_000, rejectOnTimeout: true });
    serverHandle = null;
    let restored;
    try {
      restored = restoreBackupSnapshot({
        userDataPath: app.getPath("userData"),
        appVersion: app.getVersion(),
        snapshot,
      });
    } catch (error) {
      setTimeout(() => {
        app.relaunch();
        app.exit(1);
      }, 500).unref?.();
      throw error;
    }
    setTimeout(() => {
      app.relaunch();
      app.exit(0);
    }, 1_000).unref?.();
    return {
      canceled: false,
      restarting: true,
      sourceVersion: restored.sourceVersion,
      preferences: restored.preferences,
    };
  });

  ipcMain.handle("desktop:export-diagnostics", async (event) => {
    assertTrustedRenderer(event);
    const date = new Date().toISOString().replace(/[:.]/g, "-");
    const result = await showSaveDialog({
      title: "导出诊断报告 / Export diagnostics",
      defaultPath: path.join(app.getPath("documents"), `Agent-Gateway-diagnostics-${date}.json`),
      filters: [{ name: "JSON", extensions: ["json"] }],
      properties: ["createDirectory", "showOverwriteConfirmation"],
    });
    if (result.canceled || !result.filePath) return { canceled: true };
    const readiness = latestReadiness ?? await checkCodexReadiness();
    const report = createDiagnosticsReport({
      appVersion: app.getVersion(),
      isPackaged: app.isPackaged,
      homeDirectory: os.homedir(),
      readiness,
      server: {
        online: Boolean(serverHandle),
        host: serverHandle?.host ?? LOOPBACK_HOST,
        port: serverHandle?.port ?? null,
        gatewayEnabled: serverHandle?.apiKeyStore?.gatewayStatus?.().enabled ?? null,
      },
      data: dataFileSummary(),
    });
    writeFileSync(result.filePath, `${JSON.stringify(report, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
    return { canceled: false, fileName: path.basename(result.filePath), generatedAt: report.generatedAt };
  });

  ipcMain.handle("desktop:get-update-state", (event) => {
    assertTrustedRenderer(event);
    return desktopUpdater.getState();
  });

  ipcMain.handle("desktop:check-for-updates", (event) => {
    assertTrustedRenderer(event);
    return desktopUpdater.check();
  });

  ipcMain.handle("desktop:download-update", (event) => {
    assertTrustedRenderer(event);
    return desktopUpdater.download();
  });

  ipcMain.handle("desktop:install-update", (event) => {
    assertTrustedRenderer(event);
    return desktopUpdater.install();
  });

  ipcMain.handle("desktop:get-tailscale-funnel-status", async (event) => {
    assertTrustedRenderer(event);
    const port = activeDesktopPort();
    if (!port) {
      return {
        installed: false,
        connected: false,
        active: false,
        online: false,
        message: "本地 API 尚未启动，无法检查公网 Host。",
        error: { code: "DESKTOP_SERVER_OFFLINE", message: "本地 API 尚未启动。", actionUrl: null },
      };
    }
    return rememberTailscaleHostname(await tailscaleFunnel.status(port));
  });

  ipcMain.handle("desktop:check-online-host", async (event, providerId) => {
    assertTrustedRenderer(event);
    const port = activeDesktopPort();
    if (!port) {
      return {
        ok: false,
        online: false,
        apiReady: false,
        checkedAt: new Date().toISOString(),
        providerId: String(providerId ?? ""),
        providerLabel: null,
        baseUrl: null,
        latencyMs: 0,
        requestId: null,
        checks: [],
        error: { code: "DESKTOP_SERVER_OFFLINE", message: "本地 API 尚未启动，无法检查公网 Host。" },
      };
    }
    if (providerId === PLATFORM_PROVIDER.id) {
      return runPlatformWork(async (client) => {
        const account = await verifiedPlatformAccountStatus(client);
        return account.verification ?? platformFailure(account, account.error ?? {
          code: "ONLINE_HOST_INACTIVE",
          message: account.signedIn ? "Online Host is not enabled." : "Sign in to enable Online Host.",
        });
      });
    }
    if (providerId !== TAILSCALE_PROVIDER.id) {
      return {
        ok: false,
        online: false,
        apiReady: false,
        checkedAt: new Date().toISOString(),
        providerId: String(providerId ?? ""),
        providerLabel: null,
        baseUrl: null,
        latencyMs: 0,
        requestId: null,
        checks: [],
        error: { code: "ONLINE_HOST_PROVIDER_UNKNOWN", message: "无法识别指定的公网 Host 渠道。" },
      };
    }
    const status = rememberTailscaleHostname(await tailscaleFunnel.status(port));
    if (!status.active || !status.baseUrl) {
      return {
        ok: false,
        online: false,
        apiReady: false,
        checkedAt: new Date().toISOString(),
        providerId: status.providerId,
        providerLabel: status.providerLabel,
        baseUrl: status.baseUrl,
        latencyMs: 0,
        requestId: null,
        checks: [],
        error: { code: "ONLINE_HOST_INACTIVE", message: status.message || "公网 Host 尚未开启。" },
      };
    }
    return checkOnlineHostWithRepair({ ...TAILSCALE_PROVIDER, baseUrl: status.baseUrl }, {
      repair: async () => {
        if (tailscaleFunnelAction) {
          throw new Error("另一个公网 Host 操作正在进行，请稍后重试。");
        }
        const action = runSharingWork(() => {
          if (lanShare.status().active || tailscaleShare.active || platformClient.status().sharingRequested) {
            throw new Error("A different sharing mode is active.");
          }
          return tailscaleFunnel.repair(port);
        });
        tailscaleFunnelAction = action;
        try {
          return rememberTailscaleHostname(await action);
        } finally {
          tailscaleFunnelAction = null;
        }
      },
    });
  });

  ipcMain.handle("desktop:set-tailscale-funnel-enabled", async (event, enabled) => {
    assertTrustedRenderer(event);
    if (typeof enabled !== "boolean") {
      return { ok: false, error: { code: "INVALID_FUNNEL_STATE", message: "公网 Host 状态无效。", actionUrl: null } };
    }
    if (tailscaleFunnelAction) {
      return { ok: false, error: { code: "FUNNEL_ACTION_PENDING", message: "另一个公网 Host 操作正在进行。", actionUrl: null } };
    }
    const port = activeDesktopPort();
    if (!port) {
      return { ok: false, error: { code: "DESKTOP_SERVER_OFFLINE", message: "本地 API 尚未启动。", actionUrl: null } };
    }
    const action = runSharingWork(async () => {
      if (!enabled) return tailscaleFunnel.disable(port);
      requireLocalGateway(serverHandle);
      stopRelayInBackground();
      await stopDesktopSharing();
      requireLocalGateway(serverHandle);
      return tailscaleFunnel.enable(port);
    });
    tailscaleFunnelAction = action;
    try {
      return { ok: true, status: rememberTailscaleHostname(await action) };
    } catch (error) {
      return { ok: false, error: serializeTailscaleError(error) };
    } finally {
      tailscaleFunnelAction = null;
    }
  });
}

async function startEmbeddedServer() {
  const serverModule = await import("../server/app.js");
  if (typeof serverModule.startServer !== "function") {
    throw new Error("src/server/app.js 必须导出 startServer(options) 函数。");
  }

  const configuredPort = resolveDesktopPort({ environment: process.env, preferences: desktopPreferences });
  const fallbackAllowed = !desktopPortManagedByEnvironment(process.env);
  const portSelection = await selectDesktopPort(configuredPort, {
    host: LOOPBACK_HOST,
    allowFallback: fallbackAllowed,
  });
  let port = portSelection.port;
  configuredDesktopPort = portSelection.requestedPort;
  desktopPortFallback = portSelection.fallback;
  desktopPortFallbackCode = portSelection.code;
  if (portSelection.fallback) {
    console.warn(
      `[electron] 固定 API 端口 ${portSelection.requestedPort} 已被占用，改用临时端口启动，以继续提供 Online Host。`,
    );
  }
  const desktopSessionToken = randomBytes(32).toString("base64url");
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error("Windows 安全存储不可用，无法安全保存可查看的 API Key。");
  }
  const apiKeySecretProtector = Object.freeze({
    name: "electron-safe-storage",
    encrypt(secret) {
      return safeStorage.encryptString(secret).toString("base64");
    },
    decrypt(payload) {
      return safeStorage.decryptString(Buffer.from(payload, "base64"));
    },
  });
  const protectorProbe = `ccc_live_${randomBytes(32).toString("base64url")}`;
  if (apiKeySecretProtector.decrypt(apiKeySecretProtector.encrypt(protectorProbe)) !== protectorProbe) {
    throw new Error("Windows 安全存储自检失败，无法安全恢复 API Key。");
  }
  const startServer = (listenPort) => serverModule.startServer({
    host: LOOPBACK_HOST,
    port: listenPort,
    mode: "desktop",
    apiKeyStorePath: path.join(app.getPath("userData"), "gateway-api-keys.json"),
    usageStorePath: path.join(app.getPath("userData"), "usage-stats.json"),
    apiKeySecretProtector,
    getClaudeApiKey: () => claudeConnection?.getApiKey(),
    claudeConfigDir: path.join(app.getPath("userData"), "claude-runtime"),
    desktopSessionToken,
    corsOrigins: platformCorsOrigins(platformClient.baseUrl),
    isAllowedHost: (hostname) => tailscalePublicHostnames.has(hostname),
    onDesktopOpen: focusMainWindow,
    onDesktopStatus: async () => {
      const readiness = latestReadiness ?? await checkCodexReadiness();
      return Object.freeze({
        codingAgent: Object.freeze({
          id: "chatgpt-codex",
          label: "ChatGPT / Codex",
          status: readiness.overall,
          ready: readiness.ready === true,
          checkedAt: readiness.checkedAt,
        }),
      });
    },
  });
  let handle;
  try {
    handle = await startServer(port);
  } catch (error) {
    if (port !== 0 && fallbackAllowed && ["EADDRINUSE", "EACCES"].includes(error?.code)) {
      desktopPortFallback = true;
      desktopPortFallbackCode = error.code;
      port = 0;
      console.warn(
        `[electron] 固定 API 端口 ${configuredPort} 在启动时被占用，改用临时端口启动，以继续提供 Online Host。`,
      );
      handle = await startServer(port);
    } else if (port !== 0 && ["EADDRINUSE", "EACCES"].includes(error?.code)) {
      throw new Error(`固定 API 端口 ${port} 无法使用。请关闭占用该端口的程序，或通过 CODEX_DESKTOP_PORT 临时指定其他端口。`, { cause: error });
    } else throw error;
  }

  try {
    if (!handle || typeof handle !== "object" || !handle.server) {
      throw new Error("startServer() 必须返回包含 server 的对象。");
    }

    let url = handle.url;
    if (!url) {
      const address = handle.server.address?.();
      const actualPort = typeof address === "object" && address ? address.port : handle.port;
      if (!Number.isInteger(actualPort)) {
        throw new Error("startServer() 未返回可用的 url 或 port。");
      }
      url = `http://${LOOPBACK_HOST}:${actualPort}`;
    }

    const validatedUrl = ensureDesktopServerUrl(url);
    return { ...handle, url: validatedUrl.href.replace(/\/$/, ""), desktopSessionToken };
  } catch (error) {
    await stopEmbeddedServerWithTimeout(handle).catch((closeError) => {
      console.error("[electron] 无法关闭返回值无效的服务", closeError);
    });
    throw error;
  }
}

async function stopEmbeddedServer(handle) {
  if (!handle) return;
  await stopDesktopSharing();

  if (typeof handle.close === "function") {
    await handle.close();
    return;
  }

  if (handle.server && typeof handle.server.close === "function") {
    await new Promise((resolve, reject) => {
      handle.server.close((error) => (error ? reject(error) : resolve()));
    });
  }
}

async function stopEmbeddedServerWithTimeout(handle, options = {}) {
  const result = await waitForShutdown(() => stopEmbeddedServer(handle), options);
  if (result.timedOut) {
    const timeoutMs = Number.isFinite(options.timeoutMs) ? Number(options.timeoutMs) : 5_000;
    console.warn(`[electron] 服务关闭超过 ${timeoutMs}ms，继续退出。`);
  }
}

function isSameOrigin(value, applicationOrigin) {
  try {
    return new URL(value).origin === applicationOrigin;
  } catch {
    return false;
  }
}

async function createMainWindow(applicationUrl, desktopSessionToken) {
  const applicationOrigin = new URL(applicationUrl).origin;
  trustedRendererOrigin = applicationOrigin;
  const window = new BrowserWindow({
    ...DEFAULT_WINDOW_SIZE,
    minWidth: 1_040,
    minHeight: 680,
    title: "Agent Gateway",
    backgroundColor: "#0f1115",
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: PRELOAD_PATH,
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      nodeIntegrationInWorker: false,
      webSecurity: true,
      allowRunningInsecureContent: false,
      safeDialogs: true,
      webviewTag: false,
      spellcheck: false,
      devTools: !app.isPackaged,
    },
  });

  mainWindow = window;
  window.webContents.session.setPermissionRequestHandler((_webContents, _permission, callback) => {
    callback(false);
  });
  window.webContents.session.setPermissionCheckHandler(() => false);
  window.webContents.on("will-attach-webview", (event) => event.preventDefault());

  window.webContents.setWindowOpenHandler(({ url }) => {
    if (isSafeExternalUrl(url) && !isSameOrigin(url, applicationOrigin)) {
      void openExternal(url).catch((error) => console.error("[electron] 无法打开外链", error));
    }
    return { action: "deny" };
  });

  const guardNavigation = (event, url) => {
    if (isSameOrigin(url, applicationOrigin)) return;
    event.preventDefault();
    if (isSafeExternalUrl(url)) {
      void openExternal(url).catch((error) => console.error("[electron] 无法打开外链", error));
    }
  };
  window.webContents.on("will-navigate", guardNavigation);
  window.webContents.on("will-redirect", guardNavigation);

  window.webContents.on("render-process-gone", (_event, details) => {
    console.error("[electron] 渲染进程异常退出", details);
    if (!shutdownStarted) {
      dialog.showErrorBox("Codex 界面异常", "渲染进程已退出，请重新启动应用。");
    }
  });

  const minimizeToTray = (event) => {
    if (!shouldMinimizeWindowToTray({ preferences: desktopPreferences, isQuitting, smokeTest: SMOKE_TEST })) return;
    event.preventDefault();
    window.hide();
    if (ensureTray()) showTrayNotice();
  };
  window.on("close", minimizeToTray);
  window.on("minimize", minimizeToTray);

  window.on("closed", () => {
    if (mainWindow === window) {
      mainWindow = null;
      trustedRendererOrigin = null;
    }
  });

  window.once("ready-to-show", () => {
    if (!SMOKE_TEST && !window.isDestroyed()) window.show();
  });

  await window.webContents.session.cookies.set({
    url: `${applicationOrigin}/`,
    name: DESKTOP_SESSION_COOKIE,
    value: desktopSessionToken,
    path: "/",
    httpOnly: true,
    secure: false,
    sameSite: "strict",
  });
  await window.loadURL(applicationUrl);
  if (SMOKE_TEST) {
    console.info(`[electron-smoke] renderer ready: ${applicationUrl}`);
    const requestedDelay = Number(process.env.CODEX_DESKTOP_SMOKE_DURATION_MS ?? 250);
    const closeDelay = Number.isFinite(requestedDelay)
      ? Math.min(Math.max(Math.trunc(requestedDelay), 250), 24 * 60 * 60 * 1_000)
      : 250;
    setTimeout(() => {
      if (!window.isDestroyed()) window.close();
    }, closeDelay).unref?.();
  } else if (!window.isVisible()) {
    window.show();
  }

  if (pendingSecondInstance) {
    pendingSecondInstance = false;
    focusMainWindow();
  }

  return window;
}

async function bootstrap() {
  if (!SMOKE_TEST) registerApplicationProtocol();
  desktopPreferences = loadDesktopPreferences(app.getPath("userData"));
  if (desktopPreferences.minimizeToTray && !ensureTray()) {
    desktopPreferences = saveDesktopPreferences(app.getPath("userData"), { ...desktopPreferences, minimizeToTray: false });
  }
  if (SDK_SMOKE_TEST) {
    if (!ensureTray()) throw new Error("Packaged Windows tray icon check failed.");
    destroyTray();
    console.info("[electron-smoke] packaged Windows tray icon created successfully");
  }
  prepareUserDataSchema({
    userDataPath: app.getPath("userData"),
    appVersion: app.getVersion(),
  });
  platformClient = createPlatformClient(desktopPreferences.platformConnection);
  claudeConnection = createClaudeConnection({
    filePath: path.join(app.getPath("userData"), "claude-connection.json"),
    secretProtector: platformClient.secretProtector,
  });
  desktopUpdater = createDesktopUpdater();
  registerIpcHandlers();
  serverHandle = await startEmbeddedServer();
  if (!SMOKE_TEST) claudeStartupSync = syncClaudeModels().finally(() => { claudeStartupSync = null; });
  console.info(`[electron] 本地服务已启动：${serverHandle.url}`);
  void runPlatformWork((client) => client.resumeOnlineHost())
    .then((status) => {
      if (status?.host?.desiredOnline && status?.error) {
        console.warn("[electron] Online Host Relay 暂未恢复", status.error.code);
      }
    })
    .catch((error) => console.warn("[electron] 无法恢复 Online Host Relay", error?.code || error?.name));
  void tailscaleFunnel.status(activeDesktopPort())
    .then(rememberTailscaleHostname)
    .catch((error) => console.warn("[electron] 无法预加载 Tailscale 公网 Host 名称", error));
  if (SDK_SMOKE_TEST) {
    const readiness = await checkCodexReadiness();
    if (readiness.runtime?.status !== "available") {
      throw new Error(`Packaged Codex runtime check failed (${readiness.runtime?.status ?? "unknown"}).`);
    }
    const probe = serverHandle.runner.run({
      probeSdk: true,
      projectPath: process.cwd(),
      prompt: "",
      speed: "standard",
      effort: "low",
      permission: "read-only",
      approvalPolicy: "never",
      skipGitRepoCheck: true,
    });
    const result = await probe.promise;
    if (result.content !== "SDK_RESOLVED") throw new Error("Packaged Codex SDK probe failed.");
    writeFileSync(
      path.join(app.getPath("userData"), "packaged-runtime-smoke.json"),
      JSON.stringify({
        status: readiness.runtime.status,
        version: readiness.runtime.version ?? null,
        serverUrl: serverHandle.url,
        port: activeDesktopPort(),
      }),
      { encoding: "utf8", mode: 0o600 },
    );
    console.info(`[electron-smoke] packaged Codex runtime available: ${readiness.runtime.version ?? "unknown"}`);
    console.info("[electron-smoke] packaged Codex SDK resolved successfully");
  }
  await createMainWindow(serverHandle.url, serverHandle.desktopSessionToken);
  if (!SMOKE_TEST && app.isPackaged) {
    automaticUpdateCheckTimer = setTimeout(() => {
      void desktopUpdater.check().catch((error) => console.warn("[updater] automatic update check failed", error));
    }, 10_000);
    automaticUpdateCheckTimer.unref?.();
  }
}

async function reportStartupFailure(cause) {
  const error = asError(cause);
  console.error("[electron] 启动失败", error);

  const handle = serverHandle;
  serverHandle = null;
  try {
    await stopEmbeddedServerWithTimeout(handle);
  } catch (closeError) {
    console.error("[electron] 启动失败后关闭服务时发生错误", closeError);
  }

  dialog.showErrorBox(
    "Agent Gateway 启动失败",
    `${error.message}\n\n请确认依赖已安装、Codex 已登录，并检查终端日志。`,
  );
  app.exit(1);
}

const hasSingleInstanceLock = app.requestSingleInstanceLock();

if (!hasSingleInstanceLock) {
  app.quit();
} else {
  // Installer-registered agent-gateway:// links start a second process when
  // the app is already running. The existing single-instance guard turns that
  // launch into a safe focus request for the primary window.
  app.on("second-instance", focusMainWindow);

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0 && serverHandle) {
      void createMainWindow(serverHandle.url, serverHandle.desktopSessionToken).catch(reportStartupFailure);
    } else {
      focusMainWindow();
    }
  });

  app.on("window-all-closed", () => {
    if (desktopPreferences.minimizeToTray && !isQuitting) {
      ensureTray();
      return;
    }
    if (process.platform !== "darwin") app.quit();
  });

  app.on("before-quit", (event) => {
    isQuitting = true;
    codingAgentLoginAbort?.abort();
    if (shutdownStarted || !serverHandle) return;

    event.preventDefault();
    shutdownStarted = true;
    platformClient?.disconnectRelay();
    const handle = serverHandle;
    serverHandle = null;
    void stopEmbeddedServerWithTimeout(handle)
      .catch((error) => console.error("[electron] 关闭本地服务失败", error))
      .finally(() => app.quit());
  });

  app.on("will-quit", () => {
    if (automaticUpdateCheckTimer) clearTimeout(automaticUpdateCheckTimer);
    automaticUpdateCheckTimer = null;
    destroyTray();
  });

  void app.whenReady().then(bootstrap).catch(reportStartupFailure);
}
