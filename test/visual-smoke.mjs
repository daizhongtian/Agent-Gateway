import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { WebSocket } from "ws";
import { startServer } from "../src/server/app.js";
import { createAesSecretProtector } from "../src/server/secret-protector.js";
import { UsageStore } from "../src/server/usage-store.js";

const chromePath = [
  process.env.CHROME_PATH,
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
].find((candidate) => candidate && existsSync(candidate))
  || "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const projectRoot = path.resolve(".");
const outputDirectory = path.join(projectRoot, "artifacts");
const profileDirectory = await mkdtemp(path.join(os.tmpdir(), "codex-control-chrome-"));

class VisualRunner {
  constructor() {
    this.runCount = 0;
  }

  run(task) {
    if (task.prompt.includes("desktop-key-check")) {
      return {
        promise: Promise.resolve({
          content: `OK · ${task.provider}`,
          usage: { input_tokens: 6, output_tokens: 2 },
        }),
        cancel() {},
      };
    }
    const shouldSucceed = this.runCount < 2;
    this.runCount += 1;
    let resolveExecution;
    let rejectExecution;
    let finished = false;
    const execution = {
      promise: new Promise((resolve, reject) => {
        resolveExecution = resolve;
        rejectExecution = reject;
        setTimeout(() => {
          if (finished) return;
          finished = true;
          if (shouldSucceed) {
            resolve({
              content: "视觉用量统计任务完成",
              threadId: "thread_visual_usage",
              usage: { input_tokens: 1_200, cached_input_tokens: 300, output_tokens: 400, reasoning_output_tokens: 100 },
            });
            return;
          }
          const error = new Error("视觉回归模拟失败");
          error.code = "VISUAL_TEST_FAILURE";
          reject(error);
        }, 80);
      }),
      cancel: () => {
        if (finished) return false;
        finished = true;
        resolveExecution = null;
        rejectExecution(Object.assign(new Error("cancelled"), { code: "TASK_CANCELLED" }));
        return true;
      },
    };
    return execution;
  }

  async close() {}
}

const visualUsageStore = new UsageStore();
for (const modelLabel of ["5.6 Terra", "5.6 Luna", "5.5", "5.4", "5.4 Mini", "5.3 Codex Spark"]) {
  visualUsageStore.recordCreated({ modelLabel });
}
const handle = await startServer({
  mode: "desktop",
  port: 0,
  runner: new VisualRunner(),
  usageStore: visualUsageStore,
  apiKeySecretProtector: createAesSecretProtector("visual-test-encryption-key-with-at-least-32-characters"),
});
let chrome;
let cdp;

const seededTask = await fetch(`${handle.url}/api/v1/tasks`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ prompt: "视觉用量统计种子任务", projectless: true }),
}).then((response) => response.json());
for (let attempt = 0; attempt < 40; attempt += 1) {
  const task = await fetch(`${handle.url}/api/v1/tasks/${seededTask.id}`).then((response) => response.json());
  if (task.status === "completed") break;
  await new Promise((resolve) => setTimeout(resolve, 50));
}

function wait(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function devToolsEndpoint(processHandle) {
  return new Promise((resolve, reject) => {
    let stderr = "";
    const timer = setTimeout(() => reject(new Error(`Chrome DevTools did not start. ${stderr}`)), 15_000);
    processHandle.stderr.setEncoding("utf8");
    processHandle.stderr.on("data", (chunk) => {
      stderr += chunk;
      const match = /DevTools listening on (ws:\/\/[^\s]+)/.exec(stderr);
      if (!match) return;
      clearTimeout(timer);
      resolve(match[1]);
    });
    processHandle.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    processHandle.once("exit", (code) => {
      if (code !== null && !/DevTools listening/.test(stderr)) {
        clearTimeout(timer);
        reject(new Error(`Chrome exited before DevTools was ready (${code}). ${stderr}`));
      }
    });
  });
}

function createCdpClient(url) {
  const socket = new WebSocket(url);
  let id = 0;
  const pending = new Map();
  socket.on("message", (buffer) => {
    const message = JSON.parse(buffer.toString("utf8"));
    if (!message.id) return;
    const request = pending.get(message.id);
    if (!request) return;
    pending.delete(message.id);
    if (message.error) request.reject(new Error(`${request.method}: ${message.error.message}`));
    else request.resolve(message.result);
  });
  return {
    socket,
    ready: new Promise((resolve, reject) => {
      socket.once("open", resolve);
      socket.once("error", reject);
    }),
    send(method, params = {}) {
      const requestId = ++id;
      return new Promise((resolve, reject) => {
        pending.set(requestId, { resolve, reject, method });
        socket.send(JSON.stringify({ id: requestId, method, params }));
      });
    },
  };
}

async function evaluate(expression) {
  const result = await cdp.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  if (result.exceptionDetails) {
    throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
  }
  return result.result.value;
}

async function waitForPageCondition(expression, label, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await evaluate(expression)) return;
    await wait(100);
  }
  throw new Error(`Timed out waiting for ${label}.`);
}

async function screenshot(filename) {
  const result = await cdp.send("Page.captureScreenshot", { format: "png", fromSurface: true });
  await writeFile(path.join(outputDirectory, filename), Buffer.from(result.data, "base64"));
}

async function clickVisible(selector) {
  // Measure after the previous navigation, viewport and language changes have painted.
  const position = await evaluate(`(async () => {
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const item = document.querySelector(${JSON.stringify(selector)});
    if (!item || item.disabled || !item.checkVisibility()) return { hit: false, disabled: item?.disabled, hidden: !item?.checkVisibility() };
    const locate = () => {
      const box = item.getBoundingClientRect();
      const x = box.left + box.width / 2, y = box.top + box.height / 2;
      const target = document.elementFromPoint(x, y);
      return { x, y, hit: item.contains(target), target: target?.id || target?.className };
    };
    item.scrollIntoView({ block: 'nearest', behavior: 'instant' });
    const nearest = locate();
    if (nearest.hit) return nearest;
    item.scrollIntoView({ block: 'center', behavior: 'instant' });
    return locate();
  })()`);
  assert.ok(position.hit, `Expected a visible clickable control: ${selector}, ${JSON.stringify(position)}`);
  const { x, y } = position;
  await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
}

try {
  await mkdir(outputDirectory, { recursive: true });
  chrome = spawn(chromePath, [
    "--headless=new",
    "--disable-gpu",
    "--hide-scrollbars",
    "--no-first-run",
    "--no-default-browser-check",
    "--remote-debugging-port=0",
    `--user-data-dir=${profileDirectory}`,
    "about:blank",
  ], { stdio: ["ignore", "ignore", "pipe"], windowsHide: true });

  const browserEndpoint = await devToolsEndpoint(chrome);
  const endpointUrl = new URL(browserEndpoint);
  const targets = await fetch(`http://${endpointUrl.host}/json/list`).then((response) => response.json());
  const page = targets.find((target) => target.type === "page" && target.url === "about:blank");
  assert.ok(page?.webSocketDebuggerUrl, "The Codex page target was not found");

  cdp = createCdpClient(page.webSocketDebuggerUrl);
  await cdp.ready;
  await cdp.send("Page.enable");
  await cdp.send("Runtime.enable");
  await cdp.send("Emulation.setDeviceMetricsOverride", {
    width: 1440,
    height: 1000,
    deviceScaleFactor: 1,
    mobile: false,
  });
  const navigation = await cdp.send("Page.navigate", { url: handle.url });
  assert.ok(!navigation.errorText, navigation.errorText);
  await waitForPageCondition(
    "document.readyState === 'complete' && Boolean(document.querySelector('#modelTrigger'))",
    "the application renderer", 45_000,
  );
  await waitForPageCondition(
    "document.querySelector('#localTermsDialog')?.open === true",
    "the first-run terms dialog",
  );
  assert.deepEqual(await evaluate("[document.documentElement.lang, ...Array.from(document.querySelector('#languageSelect').options, o => o.value)]"), ["en-US", "en", "zh"]);
  assert.equal(await evaluate("document.querySelector('#localTermsDialogTitle').textContent"), "Before using Agent Gateway");
  await screenshot("ui-first-run-english.png");
  async function checkLocalNotices(language, heading) {
    await clickVisible(".local-terms-links a");
    await waitForPageCondition("!!document.querySelector('#terms h2') && document.readyState === 'complete'", "desktop terms");
    assert.equal(await evaluate("document.documentElement.lang"), language);
    assert.equal(await evaluate("document.querySelector('#terms').innerText.includes(" + JSON.stringify(heading) + ")"), true);
    assert.equal(await evaluate("[...document.querySelectorAll('article[id] h2')].filter(el=>el.checkVisibility()).length === 3"), true);
    await clickVisible("header .brand");
    await waitForPageCondition("document.querySelector('#localTermsDialog')?.open === true", "return to first run");
    assert.equal(await evaluate("document.documentElement.lang"), language);
    assert.equal(await evaluate("document.querySelector('#localTermsConsent').checked"), false);
  }
  await checkLocalNotices("en-US", "Desktop installation and use");
  await evaluate("document.querySelector('#termsLanguage').value='zh'; document.querySelector('#termsLanguage').dispatchEvent(new Event('change'))");
  assert.equal(await evaluate("document.querySelector('#localTermsDialogTitle').textContent"), "使用 Agent Gateway 前请确认");
  await checkLocalNotices("zh-CN", "本地版安装与使用确认");
  const firstRunTerms = await evaluate(`(() => ({
    open: document.querySelector('#localTermsDialog').open,
    consentChecked: document.querySelector('#localTermsConsent').checked,
    acceptDisabled: document.querySelector('#acceptLocalTerms').disabled,
  }))()`);
  assert.deepEqual(firstRunTerms, {
    open: true,
    consentChecked: false,
    acceptDisabled: true,
  });
  await evaluate(`(() => {
    const consent = document.querySelector('#localTermsConsent');
    consent.click();
    document.querySelector('#acceptLocalTerms').click();
  })()`);
  for (let attempt = 0; attempt < 40; attempt += 1) {
    if (await evaluate("document.querySelector('#localTermsDialog').open === false")) break;
    await wait(100);
  }
  await wait(1_000);

  await evaluate("document.querySelector('#languageSelect').value = 'zh'; document.querySelector('#languageSelect').dispatchEvent(new Event('change', { bubbles: true }))");
  await wait(250);

  const report = await evaluate(`(() => ({
    title: document.title,
    heading: document.querySelector('#gatewayDashboardTitle')?.textContent,
    testBenchHidden: document.querySelector('#apiTestBench').hidden,
    theme: document.documentElement.dataset.theme,
    apiKeysBeforeMonitor: document.querySelector('#apiGatewayPanel').getBoundingClientRect().top
      < document.querySelector('#gatewayDashboard').getBoundingClientRect().top,
    endpointVisible: document.querySelector('#externalTaskEndpoint').getBoundingClientRect().height > 0,
    openAiHost: document.querySelector('#openAiHostEndpoint').textContent,
    openAiHostMode: document.querySelector('#openAiHostViewLabel').textContent,
    openAiHostPublic: document.querySelector('#openAiHostViewToggle').getAttribute('aria-pressed'),
    onlineHostCheckLabel: document.querySelector('#openAiHostCheckLabel').textContent,
    onlineHostCheckDisabled: document.querySelector('#openAiHostCheck').disabled,
    connection: document.querySelector('#connectionText')?.textContent,
    bodyWidth: document.body.scrollWidth,
    viewportWidth: window.innerWidth,
    background: getComputedStyle(document.body).backgroundColor,
  }))()`);
  assert.equal(report.title, "Agent Gateway");
  assert.equal(report.heading, "API Gateway 监控");
  assert.equal(report.testBenchHidden, true);
  assert.equal(report.theme, "dark");
  assert.equal(report.apiKeysBeforeMonitor, true);
  assert.equal(report.endpointVisible, true);
  assert.match(report.openAiHost, /\/v1$/);
  assert.equal(report.openAiHostMode, "本地 Host");
  assert.equal(report.openAiHostPublic, "false");
  assert.equal(report.onlineHostCheckLabel, "检查公网");
  assert.equal(report.onlineHostCheckDisabled, true);
  assert.equal(report.bodyWidth, report.viewportWidth, "The page has horizontal overflow");
  await evaluate(`(() => {
    window.__visualSmokeErrors = [];
    window.addEventListener('error', (event) => window.__visualSmokeErrors.push(String(event.error?.stack || event.message)));
    window.addEventListener('unhandledrejection', (event) => window.__visualSmokeErrors.push(String(event.reason?.stack || event.reason)));
  })()`);
  await evaluate("document.querySelector('#openAiHostViewToggle').click()");
  for (let attempt = 0; attempt < 20; attempt += 1) {
    if (await evaluate("document.querySelector('#platformAccountDialog').open")) break;
    await wait(50);
  }
  const unavailablePublicHost = await evaluate(`(() => ({
    address: document.querySelector('#openAiHostEndpoint').textContent,
    mode: document.querySelector('#openAiHostViewLabel').textContent,
    pressed: document.querySelector('#openAiHostViewToggle').getAttribute('aria-pressed'),
    accountDialogOpen: document.querySelector('#platformAccountDialog').open,
    accountButtonDisabled: document.querySelector('#platformAccountButton').disabled,
    desktopBridgeKeys: Object.keys(window.codexDesktop || {}),
    errors: window.__visualSmokeErrors,
  }))()`);
  assert.match(unavailablePublicHost.address, /\/v1$/);
  assert.equal(unavailablePublicHost.mode, "本地 Host");
  assert.equal(unavailablePublicHost.pressed, "false");
  assert.equal(unavailablePublicHost.accountDialogOpen, true, JSON.stringify(unavailablePublicHost));
  await evaluate("document.querySelector('#closePlatformAccountDialog').click(); document.querySelectorAll('.toast').forEach((toast) => toast.remove())");
  await screenshot("ui-home.png");

  await evaluate("document.querySelector('#platformAccountButton').click()");
  const platformAccountState = await evaluate(`(() => ({
    open: document.querySelector('#platformAccountDialog').open,
    title: document.querySelector('#platformAccountDialogTitle').textContent,
    browserButton: document.querySelector('#platformBrowserLoginButton span').textContent,
    homepageLabel: document.querySelector('.platform-home-summary > span').textContent,
    localHomepageUrl: document.querySelector('#platformLocalHomepageUrl code').textContent,
    publicHomepageUrl: document.querySelector('#platformPublicHomepageUrl code').textContent,
    passwordInputsAbsent: !document.querySelector('#platformAccountDialog input[type="password"]'),
    signedOutVisible: !document.querySelector('#platformSignedOutView').hidden
      && getComputedStyle(document.querySelector('#platformSignedOutView')).display !== 'none',
    signedInHidden: document.querySelector('#platformSignedInView').hidden
      && getComputedStyle(document.querySelector('#platformSignedInView')).display === 'none',
  }))()`);
  assert.deepEqual(platformAccountState, {
    open: true,
    title: "平台账号",
    browserButton: "前往 Platform 登录",
    homepageLabel: "平台首页",
    localHomepageUrl: "http://127.0.0.1:8088/",
    publicHomepageUrl: "https://platform.agentgatewayplatform.cc/",
    passwordInputsAbsent: true,
    signedOutVisible: true,
    signedInHidden: true,
  });
  await screenshot("ui-platform-account.png");
  await evaluate("document.querySelector('#closePlatformAccountDialog').click()");

  await evaluate("document.querySelector('#languageSelect').value = 'en'; document.querySelector('#languageSelect').dispatchEvent(new Event('change', { bubbles: true }))");
  await wait(250);
  const englishState = await evaluate(`(() => ({
    language: document.documentElement.lang,
    selectedLanguage: document.querySelector('#languageSelect').value,
    title: document.querySelector('.topbar-title h1').textContent,
    monitorTitle: document.querySelector('#gatewayDashboardTitle').textContent,
    testBenchHidden: document.querySelector('#apiTestBench').hidden,
    gatewayTitle: document.querySelector('#apiGatewayTitle').textContent,
    composerTitle: document.querySelector('#composerTitle').textContent,
    usageTitle: document.querySelector('#usageDashboardTitle').textContent,
    settingsLabel: document.querySelector('#settingsButton').textContent.trim(),
    settingsDialogOpen: document.querySelector('#settingsDialog').open,
    releasePanelAbsent: !document.querySelector('#releasePanel'),
    releaseVersion: document.querySelector('#desktopAppVersion').textContent,
    releaseStatus: document.querySelector('#releaseStatusText').textContent,
    desktopSettingsDisabled: document.querySelector('#checkDesktopUpdates').disabled
      && document.querySelector('#exportDiagnostics').disabled,
    legalSettingsEnabled: !document.querySelector('#openLocalLegal').disabled,
    releaseAvailableHidden: document.querySelector('#openDesktopRelease').hidden
      && getComputedStyle(document.querySelector('#openDesktopRelease')).display === 'none',
    accountName: document.querySelector('#platformAccountName').textContent,
    shareOnline: document.querySelector('#shareOnlineButton').textContent,
    openAiHostMode: document.querySelector('#openAiHostViewLabel').textContent,
    onlineHostCheckLabel: document.querySelector('#openAiHostCheckLabel').textContent,
    gatewayFocusModelLabel: document.querySelector('#gatewayFocusModel').previousElementSibling.textContent,
    gatewayFocusPermissionLabel: document.querySelector('#gatewayFocusPermission').previousElementSibling.textContent,
    imageAction: document.querySelector('#addImagesButton').textContent.trim(),
    fileAction: document.querySelector('#addFilesButton').textContent.trim(),
    hostAction: document.querySelector('#gatewayHostToggle').textContent,
    platformPortal: document.querySelector('#openPlatformPortal').textContent.trim(),
    platformPortalLabel: document.querySelector('#openPlatformPortal').getAttribute('aria-label'),
    stored: localStorage.getItem('codex.language'),
  }))()`);
  assert.equal(englishState.language, "en-US");
  assert.equal(englishState.selectedLanguage, "en");
  assert.equal(englishState.title, "Codex API Console");
  assert.equal(englishState.monitorTitle, "API Gateway Monitor");
  assert.equal(englishState.testBenchHidden, true);
  assert.equal(englishState.gatewayTitle, "Model API Keys");
  assert.equal(englishState.composerTitle, "What should Codex do?");
  assert.equal(englishState.usageTitle, "Codex Usage");
  assert.equal(englishState.settingsLabel, "Settings");
  assert.equal(englishState.settingsDialogOpen, false);
  assert.equal(englishState.releasePanelAbsent, true);
  assert.equal(englishState.releaseVersion, "Web");
  assert.equal(englishState.releaseStatus, "Updates and diagnostics are available in the desktop app only.");
  assert.equal(englishState.desktopSettingsDisabled, true);
  assert.equal(englishState.legalSettingsEnabled, true);
  assert.equal(englishState.releaseAvailableHidden, true);
  assert.equal(englishState.accountName, "Not signed in");
  assert.equal(englishState.shareOnline, "Share online");
  assert.equal(englishState.openAiHostMode, "Local Host");
  assert.equal(englishState.onlineHostCheckLabel, "Check online");
  assert.equal(englishState.gatewayFocusModelLabel, "Model");
  assert.equal(englishState.gatewayFocusPermissionLabel, "Permission");
  assert.match(englishState.imageAction, /Add images/);
  assert.match(englishState.fileAction, /Add files/);
  assert.equal(englishState.hostAction, "Disable Host");
  assert.equal(englishState.platformPortal, "Platform");
  assert.equal(englishState.platformPortalLabel, "Open Platform");
  assert.equal(englishState.stored, "en");
  await screenshot("ui-home-english.png");
  await evaluate("document.querySelector('#platformAccountButton').click()");
  const englishPlatformAccount = await evaluate(`(() => ({
    title: document.querySelector('#platformAccountDialogTitle').textContent,
    heading: document.querySelector('.platform-browser-auth-card strong').textContent,
    button: document.querySelector('#platformBrowserLoginButton span').textContent,
    passwordInputsAbsent: !document.querySelector('#platformAccountDialog input[type="password"]'),
    signedInHidden: document.querySelector('#platformSignedInView').hidden,
  }))()`);
  assert.deepEqual(englishPlatformAccount, {
    title: "Platform account",
    heading: "Sign in securely in your browser",
    button: "Continue to Platform",
    passwordInputsAbsent: true,
    signedInHidden: true,
  });
  await screenshot("ui-platform-account-english.png");
  await evaluate("document.querySelector('#closePlatformAccountDialog').click()");
  await evaluate("document.querySelector('#settingsButton').click()");
  await wait(250);
  const settingsState = await evaluate(`(() => ({
    open: document.querySelector('#settingsDialog').open,
    title: document.querySelector('#settingsDialogTitle').textContent,
    description: document.querySelector('#settingsDialog .settings-dialog-heading p').textContent,
    trayTitle: document.querySelector('#settingsDialog .settings-preference-copy strong').textContent,
    trayDescription: document.querySelector('#settingsDialog .settings-preference-copy small').textContent,
    trayChecked: document.querySelector('#minimizeToTrayToggle').checked,
    trayDisabled: document.querySelector('#minimizeToTrayToggle').disabled,
    themeTitle: document.querySelector('#themeDarkButton').closest('.settings-preference').querySelector('.settings-preference-copy strong').textContent,
    themeButtons: [...document.querySelectorAll('.theme-mode-control button')].map((button) => button.textContent),
    darkPressed: document.querySelector('#themeDarkButton').getAttribute('aria-pressed'),
    portTitle: document.querySelector('#desktopPortInput').closest('.settings-preference').querySelector('.settings-preference-copy strong').textContent,
    portHint: document.querySelector('#desktopPortHint').textContent,
    portValue: document.querySelector('#desktopPortInput').value,
    portInputDisabled: document.querySelector('#desktopPortInput').disabled,
    portSaveDisabled: document.querySelector('#saveDesktopPort').disabled,
    tailscaleControlsAbsent: !document.querySelector('#onlineHostPreference') && !document.querySelector('#toggleTailscaleFunnel'),
    actions: [...document.querySelectorAll('#settingsDialog .settings-action strong')].map((node) => node.textContent),
    version: document.querySelector('#desktopAppVersion').textContent,
  }))()`);
  assert.equal(settingsState.open, true);
  assert.equal(settingsState.title, "Settings");
  assert.equal(settingsState.description, "Manage appearance, the local API port, updates, and diagnostics; Online Host is managed through your platform account.");
  assert.equal(settingsState.trayTitle, "Minimize to tray");
  assert.equal(settingsState.trayDescription, "Keep the Host and local API running after closing or minimizing the window");
  assert.equal(settingsState.trayChecked, false);
  assert.equal(settingsState.trayDisabled, true);
  assert.equal(settingsState.themeTitle, "Appearance");
  assert.deepEqual(settingsState.themeButtons, ["Dark", "Light"]);
  assert.equal(settingsState.darkPressed, "true");
  assert.equal(settingsState.portTitle, "Fixed API port");
  assert.equal(settingsState.portHint, "Defaults to 4310; restart the app after changing it");
  assert.equal(settingsState.portValue, "4310");
  assert.equal(settingsState.portInputDisabled, true);
  assert.equal(settingsState.portSaveDisabled, true);
  assert.equal(settingsState.tailscaleControlsAbsent, true);
  assert.deepEqual(settingsState.actions, [
    "Check for updates",
    "Export diagnostics",
    "Terms, privacy & security",
  ]);
  assert.equal(settingsState.version, "Web");
  await screenshot("ui-settings-english.png");

  await evaluate("document.querySelector('#themeLightButton').click()");
  await wait(250);
  const lightThemeState = await evaluate(`(() => ({
    theme: document.documentElement.dataset.theme,
    stored: localStorage.getItem('codex.theme'),
    lightPressed: document.querySelector('#themeLightButton').getAttribute('aria-pressed'),
    darkPressed: document.querySelector('#themeDarkButton').getAttribute('aria-pressed'),
    themeTextVariable: getComputedStyle(document.documentElement).getPropertyValue('--text').trim(),
    bodyColor: getComputedStyle(document.body).color,
    bodyBackground: getComputedStyle(document.body).backgroundImage,
    panelBackground: getComputedStyle(document.querySelector('#apiGatewayPanel')).backgroundImage,
    dialogBackground: getComputedStyle(document.querySelector('#settingsDialog')).backgroundImage,
    bodyWidth: document.body.scrollWidth,
    viewportWidth: window.innerWidth,
  }))()`);
  assert.equal(lightThemeState.theme, "light");
  assert.equal(lightThemeState.stored, "light");
  assert.equal(lightThemeState.lightPressed, "true");
  assert.equal(lightThemeState.darkPressed, "false");
  assert.equal(lightThemeState.themeTextVariable, "#171a23");
  assert.notEqual(lightThemeState.bodyBackground, "none");
  assert.notEqual(lightThemeState.panelBackground, "none");
  assert.notEqual(lightThemeState.dialogBackground, "none");
  assert.equal(lightThemeState.bodyWidth, lightThemeState.viewportWidth, "The light theme has horizontal overflow");
  await screenshot("ui-settings-light.png");

  await evaluate("document.querySelector('#closeSettingsDialog').click()");
  await wait(150);
  await screenshot("ui-home-light.png");
  await evaluate("document.querySelector('#settingsButton').click()");
  await wait(150);
  await evaluate("document.querySelector('#themeDarkButton').click()");
  await wait(150);
  assert.deepEqual(await evaluate(`(() => ({
    theme: document.documentElement.dataset.theme,
    stored: localStorage.getItem('codex.theme'),
  }))()`), { theme: "dark", stored: "dark" });
  await evaluate("document.querySelector('#closeSettingsDialog').click()");
  await wait(150);
  await evaluate("document.querySelector('#languageSelect').value = 'zh'; document.querySelector('#languageSelect').dispatchEvent(new Event('change', { bubbles: true }))");
  await wait(250);
  assert.deepEqual(await evaluate(`(() => ({
    language: document.documentElement.lang,
    selectedLanguage: document.querySelector('#languageSelect').value,
    title: document.querySelector('.topbar-title h1').textContent,
    stored: localStorage.getItem('codex.language'),
  }))()`), {
    language: "zh-CN",
    selectedLanguage: "zh",
    title: "Codex API 控制台",
    stored: "zh",
  });

  await evaluate("document.querySelector('#openApiTestBench').click(); document.querySelector('#modelTrigger').click()");
  await wait(250);
  await screenshot("ui-model-config.png");
  await evaluate("document.querySelector('.setting-row[data-setting=\"model\"]').click()");
  await wait(250);
  const modelState = await evaluate(`(() => ({
    popoverHidden: document.querySelector('#modelPopover').hidden,
    submenuHidden: document.querySelector('#settingSubmenu').hidden,
    models: [...document.querySelectorAll('#submenuOptions button')].map((button) => button.textContent.trim()),
  }))()`);
  assert.equal(modelState.popoverHidden, false);
  assert.equal(modelState.submenuHidden, false);
  assert.deepEqual(modelState.models, [
    "5.6 Sol", "5.6 Terra", "5.6 Luna", "5.5", "5.4", "5.4 Mini", "5.3 Codex Spark",
  ]);
  await screenshot("ui-model-list.png");

  await evaluate("document.querySelector('#modelTrigger').click(); document.querySelector('#closeApiTestBench').click()");
  assert.equal(await evaluate("document.querySelector('#apiTestBench').hidden"), true);
  await evaluate("document.querySelector('#manageApiKeysButton').click()");
  await wait(250);
  const apiKeyBefore = await evaluate(`(() => ({
    visible: !document.querySelector('#apiGatewayPanel').hidden,
    beforeComposer: document.querySelector('#apiGatewayPanel').compareDocumentPosition(document.querySelector('.composer-card')) & Node.DOCUMENT_POSITION_FOLLOWING,
    modelCount: document.querySelector('#apiKeyModel').options.length,
    endpoint: document.querySelector('#externalTaskEndpoint').textContent,
    hostStatus: document.querySelector('#gatewayHostStatusText').textContent,
    hostAction: document.querySelector('#gatewayHostToggle').textContent,
    totalTokens: document.querySelector('#usageTotalTokens').textContent,
    tokenCoverage: document.querySelector('#usageCoverage').textContent,
    modelUsage: document.querySelector('#usageModelList').textContent,
    modelRows: document.querySelectorAll('#usageModelList .usage-model-row').length,
    modelBadge: document.querySelector('.usage-model-card .usage-subheading > span').textContent,
  }))()`);
  assert.equal(apiKeyBefore.visible, true);
  assert.ok(apiKeyBefore.beforeComposer);
  assert.equal(apiKeyBefore.modelCount, 7);
  assert.match(apiKeyBefore.endpoint, /\/api\/v1\/external\/tasks$/);
  assert.equal(apiKeyBefore.hostStatus, "Host 已开启");
  assert.equal(apiKeyBefore.hostAction, "关闭 Host");
  assert.equal(apiKeyBefore.totalTokens, "1,600");
  assert.match(apiKeyBefore.tokenCoverage, /1 个任务/);
  assert.match(apiKeyBefore.modelUsage, /5\.6 Sol/);
  assert.match(apiKeyBefore.modelUsage, /5\.6 Terra/);
  assert.match(apiKeyBefore.modelUsage, /5\.3 Codex Spark/);
  assert.equal(apiKeyBefore.modelRows, 7);
  assert.equal(apiKeyBefore.modelBadge, "全部模型");
  await evaluate("document.querySelector('#gatewayHostToggle').click(); document.querySelector('#gatewayHostToggle').click()");
  let gatewayDisabledState;
  for (let attempt = 0; attempt < 40; attempt += 1) {
    gatewayDisabledState = await evaluate(`(() => ({
      status: document.querySelector('#gatewayHostStatusText').textContent,
      action: document.querySelector('#gatewayHostToggle').textContent,
      offline: document.querySelector('#gatewayDashboard').classList.contains('gateway-offline'),
      endpointsDisabled: document.querySelector('#externalTaskEndpoint').closest('.gateway-endpoints').getAttribute('aria-disabled'),
    }))()`);
    if (gatewayDisabledState.status === "Host 已关闭") break;
    await wait(100);
  }
  assert.equal(gatewayDisabledState.status, "Host 已关闭");
  assert.equal(gatewayDisabledState.action, "开启 Host");
  assert.equal(gatewayDisabledState.offline, true);
  assert.equal(gatewayDisabledState.endpointsDisabled, "true");
  await screenshot("ui-gateway-host-disabled.png");
  await evaluate("document.querySelector('#gatewayHostToggle').click()");
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const status = await evaluate("document.querySelector('#gatewayHostStatusText').textContent");
    if (status === "Host 已开启") break;
    await wait(100);
  }
  assert.equal(await evaluate("document.querySelector('#gatewayHostStatusText').textContent"), "Host 已开启");
  await evaluate("document.querySelector('#usageDashboard').scrollIntoView({ block: 'start' })");
  await wait(200);
  await screenshot("ui-usage-dashboard.png");
  await evaluate("document.querySelector('#resetUsageDashboard').click(); document.querySelector('#resetUsageDashboard').click()");
  let usageResetState;
  for (let attempt = 0; attempt < 40; attempt += 1) {
    usageResetState = await evaluate(`(() => ({
      totalTokens: document.querySelector('#usageTotalTokens').textContent,
      taskCount: document.querySelector('#usageTaskCount').textContent,
      modelText: document.querySelector('#usageModelList').textContent,
      resetLabel: document.querySelector('#usageUpdatedAt').textContent,
    }))()`);
    if (usageResetState.totalTokens === "0" && usageResetState.taskCount === "0") break;
    await wait(100);
  }
  assert.equal(usageResetState.totalTokens, "0");
  assert.equal(usageResetState.taskCount, "0");
  assert.match(usageResetState.modelText, /运行任务后/);
  assert.match(usageResetState.resetLabel, /累计自/);
  await screenshot("ui-usage-reset.png");
  await evaluate("document.querySelector('#apiGatewayPanel').scrollIntoView({ block: 'start' })");
  await wait(200);
  await evaluate(`(() => {
    document.querySelector('#apiKeyName').value = '视觉测试 Key';
    document.querySelector('#apiKeyModel').value = 'gpt-5.6-luna';
    document.querySelector('#apiKeyModel').dispatchEvent(new Event('change', { bubbles: true }));
    document.querySelector('#apiKeyEffort').value = 'Max';
    document.querySelector('#apiKeySpeed').value = 'Fast';
    document.querySelector('#apiKeyPermission').value = 'read-only';
    document.querySelector('#apiKeyForm').requestSubmit();
  })()`);
  let apiKeyState;
  for (let attempt = 0; attempt < 40; attempt += 1) {
    apiKeyState = await evaluate(`(() => ({
      revealHidden: document.querySelector('#apiKeyReveal').hidden,
      secret: document.querySelector('#apiKeySecret').value,
      list: document.querySelector('#apiKeyList').textContent,
      stored: Object.values(localStorage).join(' '),
    }))()`);
    if (!apiKeyState.revealHidden && apiKeyState.list.includes("视觉测试 Key")) break;
    await wait(100);
  }
  assert.equal(apiKeyState.revealHidden, false);
  assert.match(apiKeyState.secret, /^ccc_live_[A-Za-z0-9_-]{40,64}$/);
  assert.match(apiKeyState.list, /视觉测试 Key/);
  assert.match(apiKeyState.list, /5\.6 Luna/);
  assert.match(apiKeyState.list, /Max/);
  assert.doesNotMatch(apiKeyState.stored, /ccc_live_/);
  await screenshot("ui-api-key-created.png");
  await evaluate("document.querySelector('#openApiKeyAdvancedSettings').click()");
  await wait(200);
  const advancedChineseState = await evaluate(`(() => ({
    open: document.querySelector('#apiKeyAdvancedDialog').open,
    title: document.querySelector('#apiKeyAdvancedTitle').textContent,
    tokenTitle: document.querySelector('#apiKeyTokenLimit').closest('.advanced-setting-card').querySelector('strong').textContent,
    expirationTitle: document.querySelector('#apiKeyDisableAfter').closest('.advanced-setting-card').querySelector('strong').textContent,
    noOverflow: document.querySelector('#apiKeyAdvancedDialog').scrollWidth <= document.querySelector('#apiKeyAdvancedDialog').clientWidth,
  }))()`);
  assert.deepEqual(advancedChineseState, {
    open: true,
    title: "API 高级设置",
    tokenTitle: "Token 上限",
    expirationTitle: "到期销毁",
    noOverflow: true,
  });
  await evaluate(`(() => {
    document.querySelector('#apiKeyTokenLimit').value = '2000';
    document.querySelector('#apiKeyDisableAfter').value = '3600';
    document.querySelector('#apiKeyDisableAfter').dispatchEvent(new Event('change', { bubbles: true }));
    document.querySelector('#apiKeyAdvancedForm').requestSubmit();
  })()`);
  for (let attempt = 0; attempt < 40; attempt += 1) {
    if (!await evaluate("document.querySelector('#apiKeyAdvancedDialog').open")) break;
    await wait(100);
  }
  const managedKeyState = await evaluate("document.querySelector('#apiKeyList').textContent");
  assert.match(managedKeyState, /Token 限额 0 \/ 2,000/);
  assert.match(managedKeyState, /销毁于/);
  await screenshot("ui-api-key-managed.png");
  await evaluate("document.querySelector('#hideApiKeySecret').click(); document.querySelector('#manageApiKeysButton').click()");
  await wait(200);
  const apiKeyReopened = await evaluate(`(() => ({
    revealHidden: document.querySelector('#apiKeyReveal').hidden,
    secret: document.querySelector('#apiKeySecret').value,
    listed: document.querySelector('#apiKeyList').textContent,
  }))()`);
  assert.equal(apiKeyReopened.revealHidden, true);
  assert.equal(apiKeyReopened.secret, "");
  assert.match(apiKeyReopened.listed, /视觉测试 Key/);
  assert.match(apiKeyReopened.listed, /5\.6 Luna/);
  assert.match(apiKeyReopened.listed, /Max/);

  await evaluate("document.querySelector('#settingsButton').click(); document.querySelector('#themeLightButton').click(); document.querySelector('#closeSettingsDialog').click(); document.querySelector('#apiGatewayPanel').scrollIntoView({ block: 'start' })");
  await wait(250);
  const populatedLightState = await evaluate(`(() => ({
    theme: document.documentElement.dataset.theme,
    keyTitle: getComputedStyle(document.querySelector('.key-identity strong')).color,
    fieldLabel: getComputedStyle(document.querySelector('.api-field span')).color,
    accountTitle: getComputedStyle(document.querySelector('.platform-account-card strong')).color,
    accountDetail: getComputedStyle(document.querySelector('.platform-account-card small')).color,
    accountBackground: getComputedStyle(document.querySelector('.platform-account-card')).backgroundColor,
    footerBackground: getComputedStyle(document.querySelector('.sidebar-footer')).backgroundImage,
    connectionText: getComputedStyle(document.querySelector('.connection-chip.online')).color,
    bodyWidth: document.body.scrollWidth,
    viewportWidth: window.innerWidth,
  }))()`);
  assert.equal(populatedLightState.theme, "light");
  assert.equal(populatedLightState.keyTitle, "rgb(23, 26, 35)");
  assert.equal(populatedLightState.fieldLabel, "rgb(95, 102, 117)");
  assert.equal(populatedLightState.accountTitle, "rgb(23, 26, 35)");
  assert.equal(populatedLightState.accountDetail, "rgb(89, 97, 112)");
  assert.match(populatedLightState.accountBackground, /255, 255, 255|color\(srgb 1 1 1/);
  assert.notEqual(populatedLightState.footerBackground, "none");
  assert.equal(populatedLightState.connectionText, "rgb(36, 118, 75)");
  assert.equal(populatedLightState.bodyWidth, populatedLightState.viewportWidth, "Populated light theme has horizontal overflow");
  await screenshot("ui-api-key-created-light.png");
  await evaluate("document.querySelector('#settingsButton').click(); document.querySelector('#themeDarkButton').click(); document.querySelector('#closeSettingsDialog').click()");
  await wait(150);

  const revealControlState = await evaluate(`(() => ({
    disabled: document.querySelector('.key-reveal').disabled,
    title: document.querySelector('.key-reveal').title,
    keyCount: document.querySelectorAll('.api-key-row').length,
  }))()`);
  assert.deepEqual(revealControlState, {
    disabled: false,
    title: "查看完整密钥",
    keyCount: 1,
  });
  await evaluate("document.querySelector('.key-reveal').click()");
  let revealedKeyState;
  for (let attempt = 0; attempt < 40; attempt += 1) {
    revealedKeyState = await evaluate(`(() => ({
      hidden: document.querySelector('.key-secret-inline').hidden,
      secret: document.querySelector('.key-secret-inline input').value,
      copyLabel: document.querySelector('.key-secret-inline .key-copy').textContent,
      deleteLabel: document.querySelector('.key-delete').textContent,
      revealDisabled: document.querySelector('.key-reveal').disabled,
      notifications: [...document.querySelectorAll('.toast span:nth-child(2)')].map((node) => node.textContent),
    }))()`);
    if (!revealedKeyState.hidden && revealedKeyState.secret.startsWith("ccc_live_")) break;
    // The Manage Keys action intentionally refreshes this list. On slower CI
    // machines that refresh can replace the row after the first click. Retry
    // the current control once it is idle so the visual assertion observes the
    // user-visible end state instead of racing a background list refresh.
    if (attempt > 0 && attempt % 10 === 0 && !revealedKeyState.revealDisabled) {
      await evaluate("document.querySelector('.key-reveal').click()");
    }
    await wait(100);
  }
  assert.equal(revealedKeyState.hidden, false, JSON.stringify(revealedKeyState));
  assert.equal(revealedKeyState.secret, apiKeyState.secret);
  assert.equal(revealedKeyState.copyLabel, "复制");
  assert.equal(revealedKeyState.deleteLabel, "删除");
  await screenshot("ui-api-key-revealed.png");

  const externalMonitorTask = await evaluate(`(async () => {
    const created = await fetch('/api/v1/external/tasks', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer ' + ${JSON.stringify(apiKeyState.secret)},
      },
      body: JSON.stringify({ prompt: 'API 监控视觉测试', projectless: true }),
    }).then((response) => response.json());
    for (let attempt = 0; attempt < 50; attempt += 1) {
      const task = await fetch('/api/v1/tasks/' + created.id).then((response) => response.json());
      if (['completed', 'failed', 'cancelled'].includes(task.status)) return task;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    return created;
  })()`);
  assert.ok(externalMonitorTask.id);
  await evaluate("document.querySelector('#refreshGatewayMonitor').click()");
  await wait(350);
  const gatewayMonitorState = await evaluate(`(() => {
    const filter = document.querySelector('#gatewayKeyFilter');
    filter.selectedIndex = 1;
    filter.dispatchEvent(new Event('change', { bubbles: true }));
    return {
      callCount: document.querySelector('#gatewayCallCount').textContent,
      rowCount: document.querySelectorAll('#gatewayCallList .gateway-call-row').length,
      rows: document.querySelector('#gatewayCallList').textContent,
      focusModel: document.querySelector('#gatewayFocusModel').textContent,
      focusTokens: document.querySelector('#gatewayFocusToken').textContent,
      focusDescription: document.querySelector('#gatewayFocusDescription').textContent,
      selectedKey: document.querySelector('#gatewayFocusTitle').textContent,
      recentCalls: document.querySelector('#historyList').textContent,
    };
  })()`);
  assert.equal(gatewayMonitorState.callCount, "1");
  assert.equal(gatewayMonitorState.rowCount, 1);
  assert.match(gatewayMonitorState.rows, /视觉测试 Key/);
  assert.match(gatewayMonitorState.rows, /5\.6 Luna/);
  assert.match(gatewayMonitorState.rows, /1,600 Token/);
  assert.equal(gatewayMonitorState.focusModel, "5.6 Luna");
  assert.equal(gatewayMonitorState.focusTokens, "1,600");
  assert.doesNotMatch(gatewayMonitorState.focusDescription, /次累计调用/);
  assert.equal(gatewayMonitorState.selectedKey, "视觉测试 Key");
  assert.match(gatewayMonitorState.recentCalls, /视觉测试 Key · 1,600 Token/);
  await evaluate("document.querySelector('#gatewayDashboard').scrollIntoView({ block: 'start' })");
  await wait(180);
  await screenshot("ui-api-gateway-monitor.png");

  await evaluate("document.querySelector('#openApiTestBench').click(); document.querySelector('#projectModeNone').click()");
  const projectlessSelection = await evaluate(`(() => ({
    active: document.querySelector('#projectModeNone').classList.contains('active'),
    inputDisabled: document.querySelector('#projectPath').disabled,
    note: document.querySelector('#projectNote').textContent,
  }))()`);
  assert.equal(projectlessSelection.active, true);
  assert.equal(projectlessSelection.inputDisabled, true);
  assert.match(projectlessSelection.note, /临时目录/);
  await screenshot("ui-projectless-mode.png");

  const imageInputState = await evaluate(`(async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 160;
    canvas.height = 100;
    const context = canvas.getContext('2d');
    context.fillStyle = '#6f55bd';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = '#ffffff';
    context.font = 'bold 24px sans-serif';
    context.fillText('IMAGE', 34, 58);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
    const file = new File([blob], 'visual-input.png', { type: 'image/png', lastModified: Date.now() });
    const transfer = new DataTransfer();
    transfer.items.add(file);
    const input = document.querySelector('#imageInput');
    input.files = transfer.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 150));
    return {
      count: document.querySelector('#imageCount').textContent,
      cards: document.querySelectorAll('.image-attachment').length,
      fileName: document.querySelector('.image-attachment-info strong')?.textContent,
      preview: document.querySelector('.image-attachment img')?.src,
      overflow: document.body.scrollWidth === window.innerWidth,
    };
  })()`);
  assert.equal(imageInputState.count, "1 / 12");
  assert.equal(imageInputState.cards, 1);
  assert.equal(imageInputState.fileName, "visual-input.png");
  assert.match(imageInputState.preview, /^blob:/);
  assert.equal(imageInputState.overflow, true);
  const fileInputState = await evaluate(`(async () => {
    const file = new File(['# Attachment\\nGeneral file input works.\\n'], 'visual-notes.md', {
      type: 'text/markdown',
      lastModified: Date.now(),
    });
    const transfer = new DataTransfer();
    transfer.items.add(file);
    const input = document.querySelector('#fileInput');
    input.files = transfer.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 150));
    return {
      count: document.querySelector('#imageCount').textContent,
      cards: document.querySelectorAll('.image-attachment').length,
      icon: [...document.querySelectorAll('.attachment-file-icon')].map((entry) => entry.textContent),
      names: [...document.querySelectorAll('.image-attachment-info strong')].map((entry) => entry.textContent),
      overflow: document.body.scrollWidth === window.innerWidth,
    };
  })()`);
  assert.equal(fileInputState.count, "2 / 12");
  assert.equal(fileInputState.cards, 2);
  assert.deepEqual(fileInputState.icon, ["TEXT"]);
  assert.deepEqual(fileInputState.names, ["visual-input.png", "visual-notes.md"]);
  assert.equal(fileInputState.overflow, true);
  await evaluate(`(() => {
    document.querySelectorAll('.toast').forEach((toast) => toast.remove());
    document.querySelector('.composer-card').scrollIntoView({ block: 'start' });
  })()`);
  await wait(200);
  await screenshot("ui-image-input.png");

  await evaluate(`(() => {
    const prompt = document.querySelector('#taskPrompt');
    prompt.value = '视觉失败状态测试';
    prompt.dispatchEvent(new Event('input', { bubbles: true }));
    document.querySelector('#runButton').click();
  })()`);
  let failureState;
  for (let attempt = 0; attempt < 50; attempt += 1) {
    failureState = await evaluate(`(() => ({
      status: document.querySelector('#statusPill b').textContent,
      timeline: document.querySelector('#timeline').textContent,
      toasts: [...document.querySelectorAll('.toast')].map((toast) => toast.textContent),
      toastCloseTop: (() => {
        const toast = document.querySelector('.toast');
        const close = toast?.querySelector('button');
        if (!toast || !close) return null;
        return Math.round(close.getBoundingClientRect().top - toast.getBoundingClientRect().top);
      })(),
      toastCloseRight: (() => {
        const toast = document.querySelector('.toast');
        const close = toast?.querySelector('button');
        if (!toast || !close) return null;
        return Math.round(toast.getBoundingClientRect().right - close.getBoundingClientRect().right);
      })(),
    }))()`);
    if (failureState.status === "执行失败") break;
    await wait(100);
  }
  assert.equal(failureState.status, "执行失败");
  assert.doesNotMatch(failureState.timeline, /undefined/);
  assert.equal(failureState.toasts.some((message) => message.includes("任务已完成")), false);
  assert.ok(failureState.toastCloseTop >= 0 && failureState.toastCloseTop <= 10, "Toast close button must stay at the top");
  assert.ok(failureState.toastCloseRight >= 0 && failureState.toastCloseRight <= 10, "Toast close button must stay at the right");
  await evaluate("document.querySelector('.status-panel').scrollIntoView({ block: 'start' })");
  await wait(200);
  await screenshot("ui-projectless-failure.png");

  await evaluate("document.querySelector('#languageSelect').value = 'en'; document.querySelector('#languageSelect').dispatchEvent(new Event('change', { bubbles: true }))");
  await wait(300);
  const dynamicEnglishState = await evaluate(`(() => ({
    status: document.querySelector('#statusPill b').textContent,
    timeline: document.querySelector('#timeline').textContent,
    projectNote: document.querySelector('#projectNote').textContent,
    apiKeys: document.querySelector('#apiKeyList').textContent,
    usageModel: document.querySelector('#usageModelList').textContent,
    example: document.querySelector('#apiExampleCode').textContent,
    gatewayCallTimes: [...document.querySelectorAll('#gatewayCallList .gateway-call-metrics small')]
      .map((node) => node.textContent),
    bodyWidth: document.body.scrollWidth,
    viewportWidth: window.innerWidth,
  }))()`);
  assert.equal(dynamicEnglishState.status, "Execution failed");
  assert.match(dynamicEnglishState.timeline, /Task ended/);
  assert.match(dynamicEnglishState.projectNote, /fresh temporary directory/);
  assert.match(dynamicEnglishState.apiKeys, /Read only/);
  assert.match(dynamicEnglishState.apiKeys, /Active/);
  assert.match(dynamicEnglishState.apiKeys, /Delete/);
  assert.match(dynamicEnglishState.apiKeys, /Token limit 1,600 \/ 2,000/);
  assert.match(dynamicEnglishState.apiKeys, /Deletes/);
  assert.doesNotMatch(dynamicEnglishState.apiKeys, /限额|销毁于|有效|删除/);
  assert.match(dynamicEnglishState.usageModel, /5\.6 Sol/);
  assert.match(dynamicEnglishState.usageModel, /1 cumulative tasks/);
  assert.match(dynamicEnglishState.example, /Inspect and fix this project/);
  assert.ok(dynamicEnglishState.gatewayCallTimes.length > 0, "Expected at least one monitored Gateway call");
  for (const callTime of dynamicEnglishState.gatewayCallTimes) {
    assert.match(callTime, /Token ·/);
    assert.doesNotMatch(callTime, /刚刚|分钟|小时|天前/);
  }
  assert.equal(dynamicEnglishState.bodyWidth, dynamicEnglishState.viewportWidth, "The English page has horizontal overflow");
  await screenshot("ui-runtime-english.png");

  await evaluate(`(() => {
    const readiness = (loggedIn) => ({
      checkedAt: new Date().toISOString(),
      overall: loggedIn ? 'ready' : 'login-required',
      ready: loggedIn,
      runtime: { status: 'available', version: '0.144.4', arch: 'x64' },
      cli: { status: 'missing', version: null },
      app: { status: 'missing', version: null },
      auth: {
        status: loggedIn ? 'logged-in' : 'logged-out',
        method: loggedIn ? 'chatgpt' : null,
        email: loggedIn ? 'tester@example.test' : null,
      },
      consumesTokens: false,
    });
    window.codexDesktop = {
      checkCodexReadiness: async () => readiness(false),
      connectCodingAgent: async (providerId) => {
        window.__connectedCodingAgent = providerId;
        const completed = await new Promise((resolve) => { window.__finishCodexSignIn = resolve; });
        if (!completed) return { ok: false, code: 'LOGIN_CANCELLED' };
        return { ok: true, providerId, readiness: readiness(true) };
      },
      cancelCodingAgentLogin: async () => window.__finishCodexSignIn(false),
    };
    document.querySelector('#refreshCodexReadiness').click();
  })()`);
  for (let attempt = 0; attempt < 30; attempt += 1) {
    if (await evaluate("!document.querySelector('#readinessLoginCommand').hidden")) break;
    await wait(100);
  }
  const chatGptConnectState = await evaluate(`(() => ({
    visible: !document.querySelector('#readinessLoginCommand').hidden,
    label: document.querySelector('#connectChatGptLabel').textContent,
    providerId: document.querySelector('#connectChatGpt').dataset.providerId,
    guide: document.querySelector('#readinessGuideText').textContent,
    bodyWidth: document.body.scrollWidth,
    viewportWidth: window.innerWidth,
  }))()`);
  assert.equal(chatGptConnectState.visible, true);
  assert.equal(chatGptConnectState.label, "Connect to ChatGPT");
  assert.equal(chatGptConnectState.providerId, "chatgpt-codex");
  assert.match(chatGptConnectState.guide, /complete sign-in in your browser/i);
  assert.equal(chatGptConnectState.bodyWidth, chatGptConnectState.viewportWidth, "The ChatGPT connection guide has horizontal overflow");
  await evaluate("document.querySelector('#languageSelect').value = 'zh'; document.querySelector('#languageSelect').dispatchEvent(new Event('change', { bubbles: true }))");
  await wait(150);
  assert.equal(await evaluate("document.querySelector('#connectChatGptLabel').textContent"), "连接 ChatGPT");
  await evaluate("document.querySelector('#languageSelect').value = 'en'; document.querySelector('#languageSelect').dispatchEvent(new Event('change', { bubbles: true }))");
  await wait(150);
  assert.equal(await evaluate("document.querySelector('#connectChatGptLabel').textContent"), "Connect to ChatGPT");
  await evaluate("document.querySelector('#codexReadinessPanel').scrollIntoView({ block: 'start' })");
  await wait(150);
  await screenshot("ui-connect-chatgpt-english.png");
  handle.modelCatalog.replace([
    { id: "gpt-6.2-sol", label: "GPT-6.2-Sol", default: true, defaultEffort: "low", efforts: ["low", "max"] },
    { id: "gpt-6.2-astra", label: "GPT-6.2-Astra", defaultEffort: "low", efforts: ["low", "max"] },
  ]);
  await evaluate("document.querySelector('#connectChatGpt').click()");
  const loginPending = await evaluate(`(() => ({
    label: document.querySelector('#connectChatGptLabel').textContent,
    cancelVisible: getComputedStyle(document.querySelector('#cancelCodexLogin')).display !== 'none',
  }))()`);
  assert.deepEqual(loginPending, { label: "Waiting for browser sign-in…", cancelVisible: true });
  await evaluate("document.querySelector('#cancelCodexLogin').click()");
  for (let attempt = 0; attempt < 30; attempt += 1) {
    if (await evaluate("!document.querySelector('#connectChatGpt').disabled")) break;
    await wait(100);
  }
  await evaluate("document.querySelector('#connectChatGpt').click(); window.__finishCodexSignIn(true)");
  for (let attempt = 0; attempt < 30; attempt += 1) {
    if (await evaluate("document.querySelector('#readinessOverallText').textContent === 'Environment ready'")) break;
    await wait(100);
  }
  const chatGptConnectedState = await evaluate(`(() => ({
    providerId: window.__connectedCodingAgent,
    overall: document.querySelector('#readinessOverallText').textContent,
    guideHidden: document.querySelector('#readinessGuide').hidden,
    accountEmail: document.querySelector('#readinessAuthDetail').textContent,
    keyModels: [...document.querySelector('#apiKeyModel').options].map(({ value }) => value),
  }))()`);
  assert.deepEqual(chatGptConnectedState, {
    providerId: "chatgpt-codex",
    overall: "Environment ready",
    guideHidden: true,
    accountEmail: "tester@example.test",
    keyModels: ["gpt-6.2-sol", "gpt-6.2-astra"],
  });

  await evaluate("document.querySelector('.key-settings').click()");
  await wait(200);
  const advancedEnglishState = await evaluate(`(() => ({
    open: document.querySelector('#apiKeyAdvancedDialog').open,
    title: document.querySelector('#apiKeyAdvancedTitle').textContent,
    tokenTitle: document.querySelector('#apiKeyTokenLimit').closest('.advanced-setting-card').querySelector('strong').textContent,
    expirationTitle: document.querySelector('#apiKeyDisableAfter').closest('.advanced-setting-card').querySelector('strong').textContent,
    tokenStatus: document.querySelector('#apiKeyTokenLimitStatus').textContent,
    expirationStatus: document.querySelector('#apiKeyExpirationStatus').textContent,
    save: document.querySelector('#saveApiKeyAdvancedSettings').textContent,
    gearPath: document.querySelector('.key-settings path').getAttribute('d'),
    bodyWidth: document.body.scrollWidth,
    viewportWidth: window.innerWidth,
  }))()`);
  assert.equal(advancedEnglishState.open, true);
  assert.equal(advancedEnglishState.title, "API advanced settings");
  assert.equal(advancedEnglishState.tokenTitle, "Token limit");
  assert.equal(advancedEnglishState.expirationTitle, "Disable after");
  assert.match(advancedEnglishState.tokenStatus, /Current usage: 1,600 \/ 2,000 tokens/);
  assert.match(advancedEnglishState.expirationStatus, /Current setting: Deletes/);
  assert.equal(advancedEnglishState.save, "Save settings");
  assert.match(advancedEnglishState.gearPath, /M8\.3 2\.8h3\.4/, "Expected a closed settings gear icon");
  assert.equal(advancedEnglishState.bodyWidth, advancedEnglishState.viewportWidth, "The English advanced settings dialog has horizontal overflow");
  await screenshot("ui-api-key-advanced-english.png");
  await evaluate("document.querySelector('#closeApiKeyAdvancedSettings').click()");

  await evaluate("document.querySelector('.key-delete').click(); document.querySelector('.key-delete').click()");
  let deletionState;
  for (let attempt = 0; attempt < 40; attempt += 1) {
    deletionState = await evaluate(`(() => ({
      rows: document.querySelectorAll('.api-key-row').length,
      count: document.querySelector('#apiKeyCount').textContent,
      empty: document.querySelector('#apiKeyList').textContent,
    }))()`);
    if (deletionState.rows === 0) break;
    await wait(100);
  }
  assert.equal(deletionState.rows, 0);
  assert.match(deletionState.count, /No access keys created/);
  assert.match(deletionState.empty, /Create your first Gateway API key/);
  await screenshot("ui-api-key-deleted.png");

  await evaluate(`(() => {
    const bench = document.querySelector('#apiTestBench');
    if (!bench.hidden) document.querySelector('#closeApiTestBench').click();
    document.querySelectorAll('.toast').forEach((toast) => toast.remove());
    window.scrollTo(0, 0);
  })()`);
  await cdp.send("Emulation.setDeviceMetricsOverride", {
    width: 390,
    height: 844,
    deviceScaleFactor: 1,
    mobile: true,
  });
  await wait(250);
  await evaluate(`(() => {
    document.activeElement?.blur();
    document.documentElement.style.scrollBehavior = 'auto';
    document.body.style.scrollBehavior = 'auto';
    document.scrollingElement.scrollTop = 0;
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
    document.querySelector('.main-content').scrollTop = 0;
  })()`);
  await wait(350);
  const mobileState = await evaluate(`(() => ({
    scrollTop: document.scrollingElement.scrollTop,
    bodyWidth: document.body.scrollWidth,
    viewportWidth: window.innerWidth,
    dashboardVisible: document.querySelector('#gatewayDashboard').getBoundingClientRect().height > 0,
    testBenchHidden: document.querySelector('#apiTestBench').hidden,
    kpiColumns: getComputedStyle(document.querySelector('.gateway-kpi-grid')).gridTemplateColumns.split(' ').length,
    apiKeysBeforeDashboard: document.querySelector('#apiGatewayPanel').getBoundingClientRect().top
      < document.querySelector('#gatewayDashboard').getBoundingClientRect().top,
  }))()`);
  assert.equal(mobileState.bodyWidth, mobileState.viewportWidth, "The mobile page has horizontal overflow");
  assert.equal(mobileState.scrollTop, 0);
  assert.equal(mobileState.dashboardVisible, true);
  assert.equal(mobileState.testBenchHidden, true);
  assert.equal(mobileState.kpiColumns, 2);
  assert.equal(mobileState.apiKeysBeforeDashboard, true);
  await screenshot("ui-home-mobile.png");

  await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1360, height: 880, deviceScaleFactor: 1, mobile: false });
  await cdp.send("Page.addScriptToEvaluateOnNewDocument", {
    source: `window.__desktopErrors = [];
    addEventListener('error', e => window.__desktopErrors.push(e.message));
    addEventListener('unhandledrejection', e => window.__desktopErrors.push(String(e.reason)));
    window.__sharingActions = [];
    window.__sharingClipboard = [];
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: async (value) => { window.__sharingClipboard.push(value); } },
    });
    const adapters = [
      { name: 'Wi-Fi', address: '192.168.10.5', prefix: 24 },
      { name: 'Ethernet', address: '10.20.1.5', prefix: 24 },
    ];
    let lan = { active: false, adapters };
    let tailscale = { installed: true, connected: false, active: false, error: { code: 'TAILSCALE_NOT_CONNECTED' } };
    window.__connectTestTailscale = () => { tailscale = { installed: true, connected: true, active: false }; };
    let platform = { signedIn: false, online: false, platformScope: 'official' };
    let signedIn = false;
    const readiness = () => ({
      ready: signedIn, overall: signedIn ? 'ready' : 'login-required', modelSync: signedIn ? 'ready' : undefined,
      runtime: { status: 'available' }, auth: { status: signedIn ? 'logged-in' : 'logged-out', method: 'chatgpt' },
      consumesTokens: false,
    });
    window.codexDesktop = {
      getPreferences: async () => ({ language: sessionStorage.getItem('mock.nativeLanguage') }),
      setInterfaceLanguage: async (value) => sessionStorage.setItem('mock.nativeLanguage', value),
      getApiSharing: async () => ({
        mode: lan.active ? "lan" : tailscale.active ? "tailscale" : platform.sharingRequested ? "public" : "local",
        lan, tailscale,
      }),
      startLanSharing: async (address) => {
        window.__sharingActions.push(['lan', address]);
        lan = { active: true, adapters, address, baseUrl: 'http://' + address + ':4311/v1' };
        tailscale = { ...tailscale, active: false, baseUrl: null };
        return { ...await window.codexDesktop.getApiSharing(), account: platform };
      },
      startTailscaleSharing: async () => {
        window.__sharingActions.push(['tailscale', tailscale.connected]);
        if (!tailscale.connected) return { tailscale, error: tailscale.error };
        lan = { active: false, adapters };
        tailscale = { installed: true, connected: true, active: true, baseUrl: 'https://desktop.test-network.ts.net:8443/v1' };
        return { ...await window.codexDesktop.getApiSharing(), account: platform };
      },
      stopApiSharing: async () => {
        window.__sharingActions.push(['stop']);
        lan = { active: false, adapters };
        tailscale = { ...tailscale, active: false, baseUrl: null };
        platform = { ...platform, online: false, sharingRequested: false, relayConnected: false, verification: null };
        return { ...await window.codexDesktop.getApiSharing(), account: platform };
      },
      getPlatformAccount: async () => platform,
      configurePlatformConnection: async ({ scope, baseUrl }) => {
        if (!baseUrl.startsWith('https://')) return { ok: false, error: { code: 'PLATFORM_ADDRESS_INVALID' } };
        window.__sharingActions.push(['configure', scope, baseUrl]);
        platform = { signedIn: false, online: false, platformScope: scope, platformUrl: baseUrl, relayConfigured: true };
        return { ok: true, account: platform };
      },
      platformBrowserLogin: async () => {
        window.__sharingActions.push(['login', platform.platformScope]);
        platform = { ...platform, signedIn: true, user: { displayName: 'Office tester' } };
        return platform;
      },
      setPlatformHostEnabled: async (enabled) => {
        window.__sharingActions.push(['relay', enabled, platform.platformScope]);
        if (enabled) {
          lan = { active: false, adapters };
          tailscale = { ...tailscale, active: false, baseUrl: null };
        }
        const baseUrl = platform.platformUrl + '/h/h-desktopfixture123/v1';
        platform = {
          ...platform, online: enabled, sharingRequested: enabled, devicePaired: true, relayConnected: enabled,
          host: { openAiBaseUrl: baseUrl, desiredOnline: enabled }, verification: enabled ? { ok: true, baseUrl } : null,
        };
        return platform;
      },
      checkCodexReadiness: async () => readiness(),
      connectCodingAgent: async () => { signedIn = true; return { ok: true, readiness: readiness() }; },
      getClaudeStatus: async () => ({ configured: false, modelCount: 0 }),
      syncClaudeModels: async (key) => {
        if (key === 'fixture-no-models') return { ok: false, configured: false, modelCount: 0, message: '此 Claude API Key 没有可用的 Claude 模型。' };
        if (key === 'fixture-claude-key') window.__claudeCredentialReceived = true;
        return window.__claudeCredentialReceived ? { ok: true, configured: true, modelCount: 1 }
          : { ok: false, configured: false, modelCount: 0, message: 'Claude API Key 未通过认证。' };
      },
    };`,
  });
  await evaluate(`localStorage.setItem('codex.language','fr'); localStorage.setItem('codex.runConfig', JSON.stringify({
    model: 'Previously saved Haiku label', modelId: 'claude-haiku-5-5', provider: 'claude', effort: 'None', speed: 'Standard'
  }))`);
  await cdp.send("Page.reload");
  await waitForPageCondition("document.querySelector('#claudeConnectionSettings')?.hidden === false", "Claude desktop settings");
  assert.equal(await evaluate("document.querySelector('#languageSelect').value"), "en");
  await waitForPageCondition("document.querySelector('#setupClaude').checkVisibility() && !document.querySelector('#setupClaude').disabled", "first run setup");
  await screenshot("ui-setup-english.png");
  assert.doesNotMatch(await evaluate("document.querySelector('#deskSetup').innerText"), /[\u4e00-\u9fff]/u);
  await clickVisible("#setupClaude");
  assert.equal(await evaluate("document.querySelector('#setupClaudeSlot #claudeConnectionKey').checkVisibility()"), true);
  await evaluate("document.querySelector('#claudeConnectionKey').value = 'fixture-no-models'");
  await clickVisible("#syncClaudeConnection");
  await waitForPageCondition("document.querySelector('#deskClaudeError').checkVisibility() && document.querySelector('#deskClaudeError').textContent === 'No Claude models are available for this API key.'", "English sync failure in setup");
  assert.equal(await evaluate("document.querySelector('#claudeConnectionKey').value"), "");
  await clickVisible("#setupSkip");
  await evaluate("document.querySelector('#languageSelect').value = 'zh'; document.querySelector('#languageSelect').dispatchEvent(new Event('change'))");
  assert.equal(await evaluate("document.querySelector('.desk-nav [aria-current]').dataset.deskView"), "home");
  assert.equal(await evaluate("document.querySelector('#apiGatewayPanel').checkVisibility()"), false);
  await screenshot("ui-desktop-overview.png");
  await clickVisible("#deskNext");
  await waitForPageCondition("!document.querySelector('#deskCodexAction').disabled", "Codex connection action");
  await clickVisible("#deskCodexAction");
  await waitForPageCondition("!document.querySelector('[data-create-for=codex]').hidden", "connected Codex");
  assert.equal(await evaluate("document.querySelector('#currentModel').textContent"), "Previously saved Haiku label");
  assert.equal(await evaluate("JSON.parse(localStorage.getItem('codex.runConfig')).modelId"), "claude-haiku-5-5");
  await clickVisible("[data-create-for=codex]");
  assert.equal(await evaluate("document.querySelector('#apiKeyProvider').value"), "codex");
  await evaluate("document.querySelector('#apiKeyName').value = 'Codex desktop test'");
  await clickVisible("#generateApiKey");
  await waitForPageCondition("document.querySelector('#apiKeyList').textContent.includes('Codex desktop test')", "Codex key");
  await clickVisible("#deskTestNew");
  await evaluate("document.querySelector('#deskTestPrompt').value = 'desktop-key-check'");
  await clickVisible("#deskSendTest");
  await waitForPageCondition("document.querySelector('#deskTestResponse').textContent === 'OK · codex'", "Codex response through its gateway key");
  assert.match(await evaluate("document.querySelector('#deskTestMetrics').textContent"), /gpt-6\.2-sol.*8 Token/);
  await clickVisible("#deskCloseTest");
  await clickVisible("#settingsButton");
  await clickVisible("#deskSettingsConnections");
  await clickVisible("#deskClaudeAction");
  assert.equal(await evaluate("document.querySelector('#claudeConnectionKey').checkVisibility()"), true);
  assert.equal(await evaluate("document.querySelector('#claudeConnectionKey').type"), "password");
  assert.equal(await evaluate(`document.querySelector('#apiKeyProvider option[value="claude"]').disabled`), true);
  await evaluate("document.querySelector('#claudeConnectionKey').value = 'fixture-invalid'");
  await clickVisible("#syncClaudeConnection");
  await waitForPageCondition("document.querySelector('#deskClaudeError').checkVisibility()", "inline Claude error");
  handle.providerModels.get("claude").replace([
    { id: "claude-haiku-5-5", label: "Haiku 5.5", defaultEffort: "none", efforts: ["none"] },
  ]);
  await evaluate("document.querySelector('#claudeConnectionKey').value = 'fixture-claude-key'");
  await clickVisible("#syncClaudeConnection");
  await waitForPageCondition(`!document.querySelector('#apiKeyProvider option[value="claude"]').disabled`, "the synchronized Claude model");
  assert.equal(await evaluate("document.querySelector('#currentModel').textContent"), "Haiku 5.5");
  assert.equal(await evaluate("JSON.parse(localStorage.getItem('codex.runConfig')).model"), "Haiku 5.5");
  assert.equal(await evaluate("JSON.parse(localStorage.getItem('codex.runConfig')).effort"), "None");
  assert.equal(await evaluate("window.__claudeCredentialReceived && document.querySelector('#claudeConnectionKey').value === ''"), true);
  await clickVisible("[data-provider=claude] summary");
  assert.equal(await evaluate("document.querySelector('[data-model-list=claude]').innerText"), "Haiku 5.5");
  await evaluate("document.querySelectorAll('.toast').forEach(t => t.remove())");
  await screenshot("ui-desktop-connections.png");
  await clickVisible("[data-model-list=claude] button");
  assert.equal(await evaluate("document.querySelector('#apiKeyProvider').value"), "claude");
  assert.equal(await evaluate("document.querySelector('#apiKeyModel').value"), "claude-haiku-5-5");
  await evaluate("document.querySelector('#apiKeyName').value = 'Claude visual test'");
  await clickVisible("#generateApiKey");
  await waitForPageCondition("document.querySelector('#apiKeyList').textContent.includes('Claude visual test')", "Claude Gateway key creation");
  const claudeConnectionState = await evaluate(`(() => ({
    models: [...document.querySelector('#apiKeyModel').options].map(({ value }) => value),
    permission: document.querySelector('#apiKeyPermission').value,
    permissionLocked: document.querySelector('#apiKeyPermission').disabled,
    providerInKey: document.querySelector('#apiKeyList').textContent.includes('Haiku 5.5'),
  }))()`);
  assert.deepEqual(claudeConnectionState, {
    models: ["claude-haiku-5-5"], permission: "read-only", permissionLocked: true, providerInKey: true,
  });

  await clickVisible("#hideApiKeySecret");
  await clickVisible(".api-key-row:has(.key-identity strong) .key-test");
  await evaluate(`(() => {
    const select = document.querySelector('#deskTestKey');
    select.value = [...select.options].find(option => option.textContent === 'Claude visual test').value;
    select.dispatchEvent(new Event('change'));
    document.querySelector('#deskTestPrompt').value = 'desktop-key-check';
  })()`);
  await clickVisible("#deskSendTest");
  await waitForPageCondition("document.querySelector('#deskTestResponse').textContent === 'OK · claude'", "Claude response with the stored gateway key");
  assert.match(await evaluate("document.querySelector('#deskTestMetrics').textContent"), /claude-haiku-5-5.*8 Token/);
  await screenshot("ui-desktop-key-test.png");
  const desktopCalls = await evaluate(`(async () => {
    const keys = (await fetch('/api/v1/api-keys').then(r => r.json())).apiKeys;
    const usage = await fetch('/api/v1/usage').then(r => r.json());
    return keys.filter(k => ['Claude visual test', 'Codex desktop test'].includes(k.name)).map(k => {
      const record = usage.credentials.find(c => c.credentialId === k.id);
      return { provider: k.preset.provider, calls: record?.tasks, tokens: record?.totalTokens };
    }).sort((a, b) => a.provider.localeCompare(b.provider));
  })()`);
  assert.deepEqual(desktopCalls, [{ provider: "claude", calls: 1, tokens: 8 }, { provider: "codex", calls: 1, tokens: 8 }]);
  await clickVisible("#deskCloseTest");
  await clickVisible(".desk-nav [data-desk-view=usage]");
  await evaluate("const filter = document.querySelector('#gatewayKeyFilter'); filter.selectedIndex = 1; filter.dispatchEvent(new Event('change'))");
  await waitForPageCondition("document.querySelector('#gatewayTokenCount').textContent === '8'", "monitor usage filtered to one key");
  await clickVisible(".desk-nav [data-desk-view=home]");
  await waitForPageCondition("document.querySelector('#deskTokens').textContent === '16'", "home usage for both keys");
  await clickVisible("#settingsButton");
  await clickVisible("#themeLightButton");
  await clickVisible("#closeSettingsDialog");
  await evaluate("document.querySelectorAll('.toast').forEach(t => t.remove())");
  await screenshot("ui-desktop-overview-light.png");
  await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1040, height: 680, deviceScaleFactor: 1.25, mobile: false });
  await clickVisible(".desk-nav [data-desk-view=connections]");
  assert.equal(await evaluate("document.body.scrollWidth === innerWidth && document.querySelector('[data-create-for=claude]').checkVisibility()"), true);
  await screenshot("ui-desktop-connections-compact.png");
  await evaluate("document.querySelector('#languageSelect').value = 'en'; document.querySelector('#languageSelect').dispatchEvent(new Event('change'))");
  await waitForPageCondition("document.querySelector('.topbar h1').textContent === 'Model connections'", "English desktop navigation");

  await clickVisible(".desk-nav [data-desk-view=home]");
  await clickVisible("#deskShareStart");
  await waitForPageCondition("document.querySelector('.topbar h1').textContent === 'Share API'", "the sharing page");
  assert.equal(await evaluate("document.querySelector('#deskShareMode input:checked').value"), "local");
  assert.equal(await evaluate("document.querySelector('#deskShareRelaySetup').checkVisibility()"), false);
  assert.match(await evaluate("document.querySelector('#deskShareApi').textContent"), /^http:\/\/127\.0\.0\.1:\d+\/v1$/);
  await clickVisible("#deskShareMode label:has(input[value=lan]) span");
  await waitForPageCondition("!document.querySelector('#deskShareStartLan').disabled", "a detected LAN adapter");
  await clickVisible("#deskShareStartLan");
  await waitForPageCondition("document.querySelector('#deskShareApi').textContent === 'http://192.168.10.5:4311/v1'", "the LAN address");
  assert.match(await evaluate("document.querySelector('#deskShareModeStatus').textContent"), /LAN sharing is on/);
  await evaluate(`(() => {
    const select = document.querySelector('#deskShareKey');
    select.value = [...select.options].find(option => option.textContent === 'Claude visual test').value;
    select.dispatchEvent(new Event('change'));
  })()`);
  assert.match(await evaluate("document.querySelector('#deskShareKeyDetail').textContent"), /Claude · Haiku 5\.5 · ccc_live_/);
  await clickVisible("#deskShareCopyApi");
  await clickVisible("#deskShareCopyKey");
  await waitForPageCondition("window.__sharingClipboard.length === 2", "API address and Key clipboard writes");
  assert.equal(await evaluate(`(async () => {
    const id = document.querySelector('#deskShareKey').value;
    const key = await fetch('/api/v1/api-keys/' + encodeURIComponent(id) + '/secret').then(r => r.json());
    return window.__sharingClipboard[0] === 'http://192.168.10.5:4311/v1' && window.__sharingClipboard[1] === key.key;
  })()`), true);
  await clickVisible("#deskShareCopyExample");
  assert.equal(await evaluate(`window.__sharingClipboard[2].includes('/v1/chat/completions')
    && window.__sharingClipboard[2].includes('claude-haiku-5-5')
    && !window.__sharingClipboard[2].includes(window.__sharingClipboard[1])`), true);
  await evaluate("document.querySelectorAll('.toast').forEach(t => t.remove())");
  await evaluate("document.querySelector('#languageSelect').value = 'zh'; document.querySelector('#languageSelect').dispatchEvent(new Event('change'))");
  await waitForPageCondition("document.querySelector('.topbar h1').textContent === '共享 API'", "Chinese sharing page");
  await evaluate("window.scrollTo({top: 0, behavior:'instant'})");
  await screenshot("ui-desktop-share-lan.png");

  await clickVisible("#deskShareMode label:has(input[value=tailscale]) span");
  await waitForPageCondition("document.querySelector('#deskShareModeError').textContent.includes('登录')", "Tailscale sign-in guidance");
  assert.equal(await evaluate("document.querySelector('#deskShareCopyApi').disabled"), true);
  assert.equal(await evaluate("document.querySelector('#deskShareTailscaleHelp').checkVisibility()"), true);
  assert.equal(await evaluate("document.querySelector('#deskShareRelaySetup').checkVisibility()"), false);
  await clickVisible("#deskShareStartTailscale");
  await waitForPageCondition("!document.querySelector('#deskShareStartTailscale').disabled", "Tailscale disconnected start response");
  assert.equal(await evaluate("document.querySelector('#deskShareModeStatus').textContent"), "局域网共享已开启");
  await evaluate("window.__connectTestTailscale()");
  await clickVisible("#deskShareStartTailscale");
  const tailscaleApi = "https://desktop.test-network.ts.net:8443/v1";
  await waitForPageCondition(`document.querySelector('#deskShareApi').textContent === ${JSON.stringify(tailscaleApi)}`, "the private Tailscale address");
  assert.equal(await evaluate("document.querySelector('#deskShareModeStatus').textContent"), "Tailscale 共享已开启");
  await clickVisible("#deskShareCopyApi");
  await clickVisible("#deskShareCopyKey");
  await waitForPageCondition("window.__sharingClipboard.length === 5", "Tailscale address and Gateway Key copied");
  assert.equal(await evaluate(`window.__sharingClipboard[3] === ${JSON.stringify(tailscaleApi)} && window.__sharingClipboard[4] === window.__sharingClipboard[1]`), true);
  await clickVisible("#deskShareCopyExample");
  assert.equal(await evaluate(`window.__sharingClipboard[5].includes(${JSON.stringify(tailscaleApi + "/chat/completions")})
    && !window.__sharingClipboard[5].includes(window.__sharingClipboard[4])`), true);
  await evaluate("document.querySelectorAll('.toast').forEach(t => t.remove()); window.scrollTo({top: 0, behavior:'instant'})");
  await screenshot("ui-desktop-share-tailscale.png");
  await clickVisible("#deskShareStop");
  await waitForPageCondition("document.querySelector('#deskShareMode input:checked').value === 'local'", "Tailscale sharing stopped");
  assert.deepEqual(await evaluate("window.__sharingActions"), [["lan", "192.168.10.5"], ["tailscale", false], ["tailscale", true], ["stop"]]);

  await clickVisible("#deskShareMode label:has(input[value=public]) span");
  assert.equal(await evaluate("document.querySelector('#deskShareAdvanced').open"), false);
  await clickVisible("#deskShareAdvanced summary");
  for (const [scope, address] of [["lan", "https://platform.office.test"], ["public", "https://gateway.public.test"]]) {
    await clickVisible(`#deskShareScope label:has(input[value=${scope}]) span`);
    await evaluate(`(() => {
      const field = document.querySelector('#deskShareAddress');
      field.value = ${JSON.stringify(address)};
      field.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    assert.equal(await evaluate("document.querySelector('#deskShareCopyApi').disabled"), true);
    await clickVisible("#deskShareConnect");
    await waitForPageCondition("!document.querySelector('#deskShareEnable').disabled", "self-hosted platform sign-in");
    await evaluate("document.querySelectorAll('.toast').forEach(t => t.remove())");
    await clickVisible("#deskShareEnable");
    await waitForPageCondition(`document.querySelector('#deskShareApi').textContent === ${JSON.stringify(address + "/h/h-desktopfixture123/v1")}`,
      "the verified self-hosted API address");
    assert.equal(await evaluate("document.querySelector('#deskSharePair').dataset.ready && document.querySelector('#deskShareRelay').dataset.ready"), "true");
    assert.equal(await evaluate("document.documentElement.scrollWidth <= innerWidth"), true);
    if (scope === "public") {
      await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1360, height: 990, deviceScaleFactor: 1, mobile: false });
      await evaluate("document.querySelectorAll('.toast').forEach(t => t.remove()); window.scrollTo({top: 0, behavior:'instant'})");
      await screenshot("ui-desktop-share-relay.png");
    }
  }
  await clickVisible("#deskShareMode label:has(input[value=local]) span");
  await waitForPageCondition("document.querySelector('#deskShareStop').hidden", "Relay sharing stopped");
  const sharingActions = await evaluate("window.__sharingActions");
  assert.deepEqual(sharingActions.slice(4), [
    ["configure", "lan", "https://platform.office.test"], ["login", "lan"], ["relay", true, "lan"],
    ["configure", "public", "https://gateway.public.test"], ["login", "public"], ["relay", true, "public"], ["stop"],
  ]);
  assert.equal(await evaluate("Number(document.querySelector('#deskShareApi').textContent.includes('127.0.0.1'))"), 1);
  await evaluate("document.querySelector('#platformOnlineHostButton').click()");
  await waitForPageCondition("document.querySelector('#deskShareApi').textContent.includes('127.0.0.1')", "shortcut opens local mode");
  assert.deepEqual(await evaluate("window.__sharingActions"), sharingActions, "shortcuts cannot silently change sharing scope");
  await clickVisible("#deskShareMode label:has(input[value=public]) span");
  await clickVisible("#deskShareEnable");
  await waitForPageCondition("document.querySelector('#deskShareApi').textContent.startsWith('https://gateway.public.test/')", "verified public endpoint");
  await evaluate("document.querySelector('#shareOnlineButton').click()");
  await waitForPageCondition("document.querySelector('#deskShareMode input:checked').value === 'public' && document.querySelector('#deskShareApi').textContent.startsWith('https://gateway.public.test/')", "shortcut follows the active public endpoint");
  await clickVisible("#deskShareCopyApi");
  assert.equal(await evaluate("window.__sharingClipboard.at(-1)"), "https://gateway.public.test/h/h-desktopfixture123/v1");
  await clickVisible("#deskShareStop");
  await waitForPageCondition("document.querySelector('#deskShareApi').textContent.includes('127.0.0.1')", "stopping restores the local endpoint");
  assert.deepEqual(await evaluate("window.__desktopErrors"), []);

  await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1360, height: 900, deviceScaleFactor: 1, mobile: false });
  await evaluate("document.querySelector('#languageSelect').value='en'; document.querySelector('#languageSelect').dispatchEvent(new Event('change'))");
  async function openCodexGuide() {
    await clickVisible("#deskGuide");
    await waitForPageCondition("document.querySelector('#setupCodex').checkVisibility() && !document.querySelector('#setupCodex').disabled", "visible Codex setup action");
    await clickVisible("#setupCodex");
  }
  await openCodexGuide();
  await waitForPageCondition("document.querySelector('#setupCreate').checkVisibility() && !document.querySelector('#setupCreate').disabled", "pick a model in setup");
  await screenshot("ui-setup-model.png");
  const getKeys = () => evaluate("fetch('/api/v1/api-keys').then(r=>r.json()).then(b=>b.apiKeys.map(k=>({id:k.id, permission:k.preset.permission, model:k.preset.model})))");
  const beforeGuide = await getKeys();
  const setupModel = await evaluate("document.querySelector('#setupModel').value");
  await clickVisible("#setupCreate");
  await waitForPageCondition("document.querySelector('#setupLocal').checkVisibility()", "one-click read-only key");
  const afterGuide = await getKeys();
  const newKeys = afterGuide.filter(key => !beforeGuide.some(old => old.id === key.id));
  assert.equal(newKeys.length, 1);
  assert.equal(newKeys[0].permission, "read-only");
  assert.equal(newKeys[0].model, setupModel);
  await screenshot("ui-setup-ready.png");
  const tokenCount = () => evaluate("fetch('/api/v1/usage').then(r=>r.json()).then(s=>s.totalTokens)");
  const beforeCheck = await tokenCount();
  await clickVisible("#setupLocal");
  assert.equal(await evaluate("document.querySelector('#quickKey').value"), newKeys[0].id);
  await clickVisible("#quickCheck");
  await waitForPageCondition("document.querySelector('#quickStatus').dataset.tone === 'ready'", "local model and key check");
  assert.equal(await tokenCount(), beforeCheck, "checking a key must not call a model");
  await screenshot("ui-quick-connect.png");
  assert.doesNotMatch(await evaluate("document.querySelector('.desk-quick').innerText"), /[\u4e00-\u9fff]/u);
  await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1040, height: 680, deviceScaleFactor: 1, mobile: false });
  assert.equal(await evaluate("document.documentElement.scrollWidth <= innerWidth"), true);
  await screenshot("ui-quick-compact.png");
  await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1360, height: 900, deviceScaleFactor: 1, mobile: false });
  await evaluate(`(() => {
    const original = window.fetch;
    window.fetch = (url, opts) => {
      if (new URL(url, location.href).pathname !== '/v1/models') return original(url, opts);
      window.fetch = original;
      return Promise.resolve(Response.json({error: { message: 'invalid test key' }}, { status: 401 }));
    };
  })()`);
  await clickVisible("#quickCheck");
  await waitForPageCondition("document.querySelector('#quickStatus').dataset.tone === 'attention' && !document.querySelector('#quickCheck').disabled", "key check failure");
  assert.match(await evaluate("document.querySelector('#quickAdvice').textContent"), /key/i);
  await clickVisible("#quickCheck");
  await waitForPageCondition("document.querySelector('#quickStatus').dataset.tone === 'ready'", "retry after a failed key check");
  await clickVisible("#quickCopyKey");
  await waitForPageCondition("window.__sharingClipboard.at(-1)?.startsWith('ccc_live_')", "copy selected key");
  for (const format of ['powershell', 'python', 'node', 'postman', 'env']) {
    await clickVisible('#quickFormats [data-format=' + format + ']');
    assert.equal(await evaluate("document.querySelector('#quickCode').textContent.includes(document.querySelector('#quickModel').textContent) && !document.querySelector('#quickCode').textContent.includes(window.__sharingClipboard.at(-1))"), true);
  }
  await cdp.send("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: profileDirectory });
  await clickVisible("#quickDownload");
  const downloaded = path.join(profileDirectory, "agent-gateway.env.example");
  for (let i=0; i<40 && !existsSync(downloaded); i++) await wait(100);
  assert.equal((await readFile(downloaded, "utf8")).trim(), await evaluate("document.querySelector('#quickCode').textContent"));
  await evaluate("document.querySelector('#languageSelect').value='zh'; document.querySelector('#languageSelect').dispatchEvent(new Event('change'))");
  assert.equal(await evaluate("document.querySelector('#quickModel').textContent"), setupModel);
  assert.equal(await evaluate("document.querySelector('.topbar h1').textContent"), "快速接入");
  await screenshot("ui-quick-connect-zh.png");
  await evaluate("document.querySelector('#quickTarget').value='shared'; document.querySelector('#quickTarget').dispatchEvent(new Event('change'))");
  await waitForPageCondition("document.querySelector('#quickShare').checkVisibility()", "share before exporting a remote URL");
  assert.equal(await evaluate("document.querySelector('#quickAddress').textContent"), "");
  await clickVisible("#quickShare");
  await clickVisible("#deskShareMode label:has(input[value=lan]) span");
  await clickVisible("#deskShareStartLan");
  await waitForPageCondition("document.querySelector('#deskShareModeStatus').textContent === '局域网共享已开启'", "share the new key");
  await clickVisible("#shareQuick");
  await waitForPageCondition("document.querySelector('#quickCode').textContent.includes('192.168.10.5:4311/v1')", "LAN profile uses the shared address");
  assert.equal(await evaluate("document.querySelector('#quickKey').value"), newKeys[0].id);
  await clickVisible("#deskShareNav");
  await waitForPageCondition("!document.querySelector('#deskShareStop').disabled", "stop final test share");
  await clickVisible("#deskShareStop");
  await waitForPageCondition("document.querySelector('#deskShareStop').hidden", "local only");
  assert.equal(await evaluate("sessionStorage.getItem('mock.nativeLanguage')"), "zh");
  await evaluate("localStorage.removeItem('codex.language')");
  await cdp.send("Page.reload");
  await waitForPageCondition("document.querySelector('#deskNext')?.checkVisibility() && document.querySelector('#deskKeyCount').textContent !== '—'", "returning user dashboard");
  assert.equal(await evaluate("document.documentElement.lang"), "zh-CN");
  await openCodexGuide();
  await waitForPageCondition("document.querySelector('#setupCreate').checkVisibility() && !document.querySelector('#setupCreate').disabled", "Codex sign-in in setup");
  assert.equal(await evaluate("document.querySelector('#setupModel').value"), "gpt-6.2-sol");
  await clickVisible("#setupBack");
  await clickVisible("#setupClaude");
  await evaluate("document.querySelector('#claudeConnectionKey').value = 'fixture-claude-key'");
  await clickVisible("#syncClaudeConnection");
  await waitForPageCondition("document.querySelector('#setupCreate').checkVisibility() && document.querySelector('#setupModel').value === 'claude-haiku-5-5'", "Claude sync in setup");
  assert.equal((await getKeys()).length, afterGuide.length, "selecting a model must not create another key");
  await screenshot("ui-setup-claude-zh.png");
  await clickVisible("#setupCreate");
  await waitForPageCondition("document.querySelector('#setupLocal').checkVisibility()", "Claude key in setup");
  await clickVisible("#setupLocal");
  assert.equal(await evaluate("document.querySelector('#quickModel').textContent"), "claude-haiku-5-5");
  await clickVisible("#quickCheck");
  await waitForPageCondition("document.querySelector('#quickStatus').dataset.tone === 'ready'", "Claude key check");
  assert.equal(await evaluate("document.querySelector('#claudeConnectionKey').value"), "");
  assert.deepEqual(await evaluate("window.__desktopErrors"), []);

  const visualReport = { report, platformAccountState, englishState, settingsState, lightThemeState, modelState, apiKeyBefore, gatewayDisabledState, usageResetState, advancedChineseState, apiKeyReopened, populatedLightState, revealedKeyState, gatewayMonitorState, projectlessSelection, imageInputState, fileInputState, failureState, dynamicEnglishState, chatGptConnectState, chatGptConnectedState, advancedEnglishState, deletionState, mobileState, claudeConnectionState, desktopCalls, sharingActions };
  await writeFile(path.join(outputDirectory, "visual-report.json"), `${JSON.stringify(visualReport, null, 2)}\n`);
  console.log(JSON.stringify({ outputDirectory, ...visualReport }));
} finally {
  cdp?.socket.close();
  chrome?.kill();
  await Promise.race([handle.close(), wait(5_000)]);
  await rm(profileDirectory, { recursive: true, force: true }).catch(() => {});
}
