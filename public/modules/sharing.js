import { clientExample } from "./client-examples.js";

export function createSharingUI({
  state, elements, $, sharingAvailable, tailscaleSharingAvailable, platformOnlineVerified,
  usableGatewayKey, gatewayKeyById, apiFetch, copyPlainText, showToast, navigateDesktop,
  renderPlatformAccount, toggleGatewayHost, setPlatformOnline, closePlatformAccountDialog,
  logoutPlatformAccount, refreshPlatformAccount,
}) {
  const sharingSetup = {
    activeMode: null,
    mode: null,
    lan: null,
    tailscale: null,
    statusRequest: 0,
    modeError: null,
    editing: false,
    operation: null,
    error: null,
    keyId: "",
    creatingKey: false,
    copyingKey: false,
  };

  function activeSharingMode() {
    return sharingSetup.activeMode ?? (platformOnlineVerified() ? "public" : "local");
  }

  function sharingMode() {
    return sharingSetup.mode || (activeSharingMode() === "legacy" ? "public" : activeSharingMode());
  }

  function applySnapshot(snapshot, committed = false) {
    if (!snapshot?.mode) return;
    if (sharingSetup.modeError?.code === "SHARING_STATUS_FAILED") sharingSetup.modeError = null;
    sharingSetup.activeMode = snapshot.mode;
    sharingSetup.lan = snapshot.lan;
    sharingSetup.tailscale = snapshot.tailscale;
    if (committed) sharingSetup.mode = null;
  }

  function sharingApiAddress() {
    if (state.platformAccountPending || !state.gatewayStatusLoaded || !state.gatewayEnabled) return "";
    if (!sharingSetup.activeMode || sharingMode() !== activeSharingMode()) return "";
    if (sharingMode() === "local") return `${location.origin}/v1`;
    if (sharingMode() === "lan") return sharingSetup.lan?.baseUrl || "";
    if (sharingMode() === "tailscale") return sharingSetup.tailscale?.baseUrl || "";
    if (sharingSetup.editing || !platformOnlineVerified()) return "";
    return state.platformAccount.verification.baseUrl || state.platformAccount.host?.openAiBaseUrl || "";
  }

  function sharingFailure(error, fallback = "操作失败，请重新检测后重试。") {
    const messages = {
      PLATFORM_ADDRESS_INVALID: "请输入平台的 HTTPS 首页地址。",
      PLATFORM_CERTIFICATE_INVALID: "此电脑不信任 HTTPS 证书。请联系管理员检查证书。",
      PLATFORM_NOT_COMPATIBLE: "该地址未返回兼容的 Agent Gateway 平台配置。",
      PLATFORM_HTTP_404: "该地址未返回兼容的 Agent Gateway 平台配置。",
      PLATFORM_UNREACHABLE: "无法访问平台。请检查地址、公司网络或 VPN。",
      PLATFORM_LOGIN_REQUIRED: "请先登录平台。",
      PLATFORM_API_ADDRESS_INVALID: "平台未返回有效的 HTTPS API 地址。请联系管理员检查配置。",
      RELAY_NOT_READY: "请让管理员启用平台 Relay，并配置 WSS 地址。",
      RELAY_NOT_CONFIGURED: "请让管理员启用平台 Relay，并配置 WSS 地址。",
      RELAY_UNREACHABLE: "转发连接失败。请检查 Relay 地址、HTTPS 证书和网络。",
      RELAY_PRESENCE_TIMEOUT: "转发已连接，但平台尚未确认设备在线。请重试。",
      INVALID_DEVICE_CREDENTIAL: "设备凭据已失效。重新启用共享可重新配对。",
      DEVICE_CREDENTIAL_REQUIRED: "设备凭据已失效。重新启用共享可重新配对。",
      LOCAL_GATEWAY_DISABLED: "请先开启本机 Host。",
      LAN_ADAPTER_UNAVAILABLE: "没有可用的局域网地址。请连接 Wi-Fi 或有线网络后重试。",
      LAN_ADDRESS_CHANGED: "局域网地址已改变。请重新启用共享。",
      LAN_START_FAILED: "无法监听局域网地址。请选择其他网络适配器后重试。",
      EADDRNOTAVAIL: "局域网地址已改变。请重新启用共享。",
      TAILSCALE_NOT_INSTALLED: "请先安装 Windows 版 Tailscale。",
      TAILSCALE_NOT_CONNECTED: "请在 Tailscale 客户端登录并连接私有网络。",
      TAILSCALE_HTTPS_REQUIRED: "请在 Tailscale 管理台启用 MagicDNS 和 HTTPS 证书。",
      TAILSCALE_SERVE_CONFLICT: "Tailscale 端口 8443 已被占用。请先在 Tailscale 中检查此端口。",
      TAILSCALE_SERVE_NOT_READY: "私有 HTTPS 地址未就绪。请检查 Tailscale 后重试。",
      TAILSCALE_SERVE_STOPPED: "Tailscale 共享已断开。请检查连接后重新开启。",
      TAILSCALE_SHARE_UNAVAILABLE: "无法检测 Tailscale。请确认客户端正在运行。",
      SHARING_STOP_FAILED: "无法停止当前共享。请检查现有公网 Host 设置。",
      ONLINE_HOST_PUBLIC_DNS_FAILED: "公网 DNS 未能解析 API 域名。请检查域名记录。",
      ONLINE_HOST_AUTH_BYPASSED: "API 地址未要求 Gateway Key，已停止共享。",
      ONLINE_HOST_UNREACHABLE: "无法访问共享 API 地址。请检查网络和 HTTPS 证书。",
      OPENAI_ROUTE_UNREACHABLE: "无法访问共享 API 地址。请检查网络和 HTTPS 证书。",
    };
    return messages[error?.code] || fallback;
  }

  function renderSharingSetup() {
    if (!sharingAvailable) return;
    const account = state.platformAccount || {};
    const scope = $("#deskShareScope input:checked").value;
    const activeScope = account.platformScope || "official";
    const signedIn = !sharingSetup.editing && account.signedIn === true;
    const busy = state.platformAccountPending || (!sharingSetup.activeMode && !sharingSetup.modeError);
    const verified = platformOnlineVerified(account);
    const localDisabled = state.gatewayStatusLoaded && !state.gatewayEnabled;
    const mode = sharingMode();
    const activeMode = activeSharingMode();
    const legacy = activeMode === "legacy";
    const lan = sharingSetup.lan;
    const tailscale = sharingSetup.tailscale;
    const modeStatus = $("#deskShareModeStatus");
    const relayOnline = verified && !localDisabled;
    modeStatus.textContent = !sharingSetup.activeMode ? "共享待验证" : legacy ? "检测到旧版公网共享" : lan?.active && !localDisabled ? "局域网共享已开启"
      : tailscale?.active && !localDisabled ? "Tailscale 共享已开启"
      : relayOnline ? (activeScope === "lan" ? "内网中继已开启" : "公网共享已开启")
      : activeMode !== "local" ? "共享待验证" : "仅本机";
    modeStatus.dataset.tone = ((lan?.active || tailscale?.active) && !localDisabled) || relayOnline ? "ready" : "neutral";
    $(`#deskShareMode input[value="${mode}"]`).checked = true;
    $("#deskShareMode").disabled = busy;
    $("#deskShareRelaySetup").hidden = mode !== "public";
    $("#deskShareStop").hidden = activeMode === "local";
    $("#deskShareStop").disabled = busy;
    $("#deskShareStop").textContent = sharingSetup.operation === "stopping" ? "正在处理共享…" : "停止共享";
    const adapters = lan?.adapters || [];
    const adapterSelect = $("#deskShareAdapter");
    const adapterLabel = (adapter) => `${adapter.name} · ${adapter.address}`;
    if (adapterSelect.options.length !== adapters.length || adapters.some((adapter, index) => {
      const option = adapterSelect.options[index];
      return option?.value !== adapter.address || option.text !== adapterLabel(adapter);
    })) {
      const choice = adapterSelect.value || lan?.address;
      adapterSelect.replaceChildren(...adapters.map((adapter) => new Option(adapterLabel(adapter), adapter.address)));
      adapterSelect.value = adapters.some((adapter) => adapter.address === choice) ? choice : (adapters[0]?.address || "");
    }
    $("#deskShareAdapterRow").hidden = mode !== "lan" || adapters.length < 2;
    adapterSelect.disabled = busy || mode !== "lan";
    const startLan = $("#deskShareStartLan");
    const unchangedLan = lan?.active && lan.address === adapterSelect.value;
    startLan.hidden = (mode !== "lan" && !(mode === "local" && localDisabled)) || (unchangedLan && !localDisabled);
    startLan.disabled = busy || !state.gatewayStatusLoaded || (!adapters.length && !localDisabled);
    startLan.textContent = sharingSetup.operation === "lan" ? "正在处理共享…"
      : localDisabled ? "开启本机 Host" : lan?.active ? "切换网络适配器" : "启用局域网共享";
    const startTailscale = $("#deskShareStartTailscale");
    startTailscale.hidden = mode !== "tailscale" || (tailscale?.active && !localDisabled);
    startTailscale.disabled = busy || !state.gatewayStatusLoaded;
    startTailscale.textContent = sharingSetup.operation === "tailscale" ? "正在处理共享…"
      : localDisabled ? "开启本机 Host" : "启用 Tailscale 共享";
    $("#deskShareModeHint").textContent = legacy ? "请先停止旧版共享，再选择新的共享范围。"
      : mode === "local" ? "只有这台电脑可以调用本机 API。"
      : mode === "lan" ? (adapters.length || !lan ? "同一 Wi-Fi 或局域网内可以通过 HTTP 调用。请使用可信网络。" : "连接 Wi-Fi 或有线网络后再开启共享。")
      : mode === "tailscale" ? "获准访问此设备的 Tailscale 用户可通过 HTTPS 调用。"
      : "通过平台 Relay 共享。自建服务器可在高级设置中填写。";
    const modeError = sharingSetup.modeError || (mode === "lan" ? lan?.error : mode === "tailscale" ? tailscale?.error : null);
    $("#deskShareModeError").hidden = !modeError;
    $("#deskShareModeError").textContent = modeError ? sharingFailure(modeError) : "";
    $("#deskShareTailscaleHelp").hidden = mode !== "tailscale" || tailscale?.active;

    if (!sharingSetup.editing) {
      $(`#deskShareScope input[value="${["lan", "public"].includes(activeScope) ? activeScope : "official"}"]`).checked = true;
      if (activeScope !== "official") $("#deskShareAddress").value = account.platformUrl || "";
    }
    const chosenScope = sharingSetup.editing ? scope : activeScope;
    const showingAddress = chosenScope !== "official";
    $("#deskShareAddressRow").hidden = !showingAddress;
    $("#deskShareAddress").required = showingAddress;
    $("#deskShareAddress").disabled = busy || !showingAddress;
    $("#deskShareScope").disabled = busy;
    $("#deskShareConnect").disabled = busy;
    $("#deskShareConnect").textContent = sharingSetup.operation === "browser" ? "正在等待浏览器授权…"
      : sharingSetup.operation === "checking" ? "正在检测"
      : signedIn ? "检查连接" : "检查并登录";
    $("#deskShareLogout").hidden = !signedIn;
    $("#deskShareLogout").disabled = busy;
    const loginStatus = $("#deskShareAccount");
    loginStatus.textContent = signedIn ? "已登录" : "未登录";
    loginStatus.dataset.tone = signedIn ? "ready" : "neutral";
    $("#deskShareServerHint").textContent = signedIn
      ? (account.user?.displayName || account.user?.email || account.user?.username || account.platformUrl || "")
      : "在浏览器完成平台登录后，回到此处继续。";
    $("#deskShareServerError").hidden = !sharingSetup.error;
    $("#deskShareServerError").textContent = sharingSetup.error || "";

    const hasIntent = signedIn && Boolean((account.sharingRequested ?? account.host?.desiredOnline) || verified);
    const paired = signedIn && Boolean(account.devicePaired);
    const relay = signedIn && Boolean(account.relayConnected);
    $("#deskSharePair").textContent = paired ? "已配对" : "待配对";
    $("#deskSharePair").dataset.ready = String(paired);
    $("#deskShareRelay").textContent = relay ? "已连接" : "未连接";
    $("#deskShareRelay").dataset.ready = String(relay);
    const enable = $("#deskShareEnable");
    enable.hidden = relayOnline;
    enable.disabled = !signedIn || busy || (relayOnline && !localDisabled) || !state.gatewayStatusLoaded;
    enable.textContent = sharingSetup.operation === "sharing" ? "正在处理共享…"
      : localDisabled ? "开启本机 Host" : "启用共享";
    $("#deskShareRetry").hidden = !signedIn || !(hasIntent || account.error);
    $("#deskShareRetry").disabled = busy;
    const hostError = signedIn ? account.error || account.verification?.error : null;
    const help = hostError ? sharingFailure(hostError, "共享检查失败。请检查平台的 API 地址与 Relay。")
      : signedIn && account.relayConfigured === false ? "请让管理员启用平台 Relay，并配置 WSS 地址。" : "";
    $("#deskShareHostError").hidden = !help;
    $("#deskShareHostError").textContent = help;

    const apiAddress = sharingApiAddress();
    const keys = state.apiKeys.filter(usableGatewayKey);
    const select = $("#deskShareKey");
    if (select.options.length !== keys.length || keys.some((key, index) => {
      const option = select.options[index];
      return option?.value !== key.id || option.text !== key.name;
    })) {
      select.replaceChildren(...keys.map((key) => new Option(key.name, key.id)));
    }
    const key = keys.find((item) => item.id === sharingSetup.keyId) || keys[0];
    if (key) sharingSetup.keyId = select.value = key.id;
    select.disabled = !keys.length || sharingSetup.copyingKey;
    $("#deskShareKeyDetail").hidden = !key;
    $("#deskShareKeyDetail").textContent = key ? [
      key.preset?.provider === "claude" ? "Claude" : "Codex",
      key.preset?.modelLabel || key.preset?.model,
      key.maskedKey,
    ].filter(Boolean).join(" · ") : "";
    $("#deskShareApi").textContent = apiAddress || "共享就绪后显示";
    $("#deskShareApi").dataset.ready = String(Boolean(apiAddress));
    $("#deskShareCopyApi").disabled = !apiAddress;
    $("#deskShareCopyKey").disabled = !apiAddress || !key || (!key.revealable && key.id !== state.revealedKeyId) || sharingSetup.copyingKey;
    $("#deskShareCopyExample").disabled = !apiAddress || !key;
    $("#shareQuick").disabled = !apiAddress || !key;
    $("#deskShareAccessHint").textContent = !apiAddress ? (localDisabled ? "请先开启本机 Host。" : "共享就绪后，在另一台电脑上运行调用示例。")
      : !key ? "请先创建或选择一枚可用的 Gateway Key。"
      : !key.revealable && key.id !== state.revealedKeyId ? "无法从本机读取此 Key。可使用已保存的 Key，或创建一枚新的。"
      : mode === "local" ? "在本机运行示例，按提示粘贴 Key。"
      : mode === "lan" ? "在同一局域网的电脑运行示例。共享时请保持 Agent Gateway 运行。"
      : mode === "tailscale" ? "在已连接 Tailscale 的电脑运行示例。共享时请保持 Agent Gateway 运行。"
      : activeScope === "lan" ? "调用方需接入公司网络或 VPN。运行示例，按提示粘贴 Key。"
      : "在另一台电脑运行示例，按提示粘贴 Key。";
  }

  async function connectSharingServer(event) {
    event.preventDefault();
    if (state.platformAccountPending) return;
    const desktop = window.codexDesktop;
    const scope = $("#deskShareScope input:checked").value;
    state.platformAccountPending = true;
    sharingSetup.operation = "checking";
    sharingSetup.error = null;
    renderPlatformAccount();
    try {
      const connection = await desktop.configurePlatformConnection({ scope, baseUrl: $("#deskShareAddress").value.trim() });
      if (!connection?.ok) {
        sharingSetup.error = sharingFailure(connection?.error);
        return;
      }
      state.platformAccount = connection.account;
      sharingSetup.editing = false;
      state.openAiHostMode = "local";
      state.onlineHostCheck = null;
      if (!state.platformAccount.signedIn) {
        sharingSetup.operation = "browser";
        renderPlatformAccount();
        state.platformAccount = await desktop.platformBrowserLogin();
      }
      if (state.platformAccount.error) sharingSetup.error = sharingFailure(state.platformAccount.error);
    } catch (error) {
      sharingSetup.error = sharingFailure(error, sharingSetup.operation === "browser"
        ? "未能完成登录，请在浏览器授权后重试。" : "无法保存服务器设置，请重试。");
    } finally {
      state.platformAccountPending = false;
      sharingSetup.operation = null;
      renderPlatformAccount();
    }
  }

  async function enableRelaySharing() {
    const account = state.platformAccount;
    if (state.platformAccountPending || sharingSetup.editing || !account.signedIn) return;
    if (state.gatewayStatusLoaded && !state.gatewayEnabled) {
      await toggleGatewayHost();
      return;
    }
    sharingSetup.operation = "sharing";
    try {
      await setPlatformOnline(true);
    } finally {
      sharingSetup.operation = null;
      renderSharingSetup();
    }
  }

  async function refreshDesktopSharing({ checkTailscale = false } = {}) {
    if (!sharingAvailable || state.platformAccountPending) return;
    const request = ++sharingSetup.statusRequest;
    const desktop = window.codexDesktop;
    const readTailscale = tailscaleSharingAvailable && (checkTailscale || sharingMode() === "tailscale" || sharingSetup.tailscale?.active);
    try {
      const snapshot = await desktop.getApiSharing(readTailscale);
      if (request !== sharingSetup.statusRequest || state.platformAccountPending) return;
      applySnapshot(snapshot);
    } catch {
      if (request !== sharingSetup.statusRequest || state.platformAccountPending) return;
      sharingSetup.activeMode = null;
      sharingSetup.lan = null;
      sharingSetup.tailscale = null;
      sharingSetup.modeError = { code: "SHARING_STATUS_FAILED" };
    }
    renderSharingSetup();
  }

  async function updateDesktopSharing(operation) {
    if (state.platformAccountPending) return;
    if (operation !== "stopping" && state.gatewayStatusLoaded && !state.gatewayEnabled) {
      await toggleGatewayHost();
      return;
    }
    sharingSetup.statusRequest += 1;
    state.platformAccountPending = true;
    sharingSetup.operation = operation;
    sharingSetup.modeError = null;
    renderPlatformAccount();
    try {
      const desktop = window.codexDesktop;
      const result = await (operation === "lan" ? desktop.startLanSharing($("#deskShareAdapter").value)
        : operation === "tailscale" ? desktop.startTailscaleSharing() : desktop.stopApiSharing());
      applySnapshot(result, !result.error);
      if (result.account) state.platformAccount = result.account;
      if (result.error) {
        if (operation === "stopping") sharingSetup.mode = null;
        if (operation !== "tailscale" || result.tailscale?.error?.code !== result.error.code) {
          sharingSetup.modeError = result.error;
        }
        return;
      }
      state.openAiHostMode = "local";
      state.onlineHostCheck = null;
      if (operation === "stopping") {
        showToast("已停止共享。", "success");
      }
    } catch {
      sharingSetup.modeError = { code: operation === "lan" ? "LAN_START_FAILED"
        : operation === "tailscale" ? "TAILSCALE_SHARE_UNAVAILABLE" : "SHARING_STOP_FAILED" };
    } finally {
      state.platformAccountPending = false;
      sharingSetup.operation = null;
      renderPlatformAccount();
    }
  }

  async function copySharingKey() {
    const apiAddress = sharingApiAddress();
    const key = gatewayKeyById(sharingSetup.keyId);
    if (!apiAddress || !key || sharingSetup.copyingKey || !usableGatewayKey(key)) return;
    sharingSetup.copyingKey = true;
    renderSharingSetup();
    try {
      const secret = key.id === state.revealedKeyId ? state.revealedApiKey
        : (await apiFetch(`/api-keys/${encodeURIComponent(key.id)}/secret`, { timeout: 8_000 })).key;
      const current = gatewayKeyById(key.id);
      if (sharingApiAddress() === apiAddress && secret && current && usableGatewayKey(current)) {
        await copyPlainText(secret, "API Key 已复制到剪贴板。");
      }
    } catch {
      showToast("无法读取此 Gateway Key。", "error");
    } finally {
      sharingSetup.copyingKey = false;
      renderSharingSetup();
    }
  }

  function copySharingExample() {
    const baseUrl = sharingApiAddress();
    const key = gatewayKeyById(sharingSetup.keyId);
    if (!baseUrl || !key || !usableGatewayKey(key)) return;
    const example = clientExample("powershell", baseUrl, key.preset.model).text;
    void copyPlainText(example, "调用示例已复制。");
  }

  function initializeSharingSetup() {
    if (!sharingAvailable) return;
    for (const id of ["deskShareStart", "deskShareNav", "deskShareFromAccount"]) document.getElementById(id).hidden = false;
    $("#deskShareTailscaleMode").hidden = !tailscaleSharingAvailable;
    $("#deskShareFromAccount").addEventListener("click", () => {
      closePlatformAccountDialog();
      sharingSetup.mode = "public";
      $("#deskShareAdvanced").open = true;
      navigateDesktop("share");
    });
    $("#deskShareMode").addEventListener("change", (event) => {
      const mode = event.target.value;
      sharingSetup.mode = mode;
      sharingSetup.modeError = null;
      renderSharingSetup();
      if (mode === "local" && activeSharingMode() !== "local") void updateDesktopSharing("stopping");
      if (mode === "lan" || mode === "tailscale") void refreshDesktopSharing();
    });
    $("#deskShareAdapter").addEventListener("change", renderSharingSetup);
    $("#deskShareStartLan").addEventListener("click", () => void updateDesktopSharing("lan"));
    $("#deskShareStartTailscale").addEventListener("click", () => void updateDesktopSharing("tailscale"));
    $("#deskShareTailscaleHelp").addEventListener("click", async () => {
      const url = sharingSetup.tailscale?.installed === false ? "https://tailscale.com/download/windows"
        : "https://tailscale.com/docs/features/tailscale-serve";
      try {
        await window.codexDesktop.openExternal(url);
      } catch {
        showToast("无法打开链接。", "error");
      }
    });
    $("#deskShareStop").addEventListener("click", () => void updateDesktopSharing("stopping"));
    $("#deskShareServerForm").addEventListener("input", () => {
      const scope = $("#deskShareScope input:checked").value;
      const account = state.platformAccount;
      sharingSetup.editing = scope !== (account.platformScope || "official")
        || (scope !== "official" && $("#deskShareAddress").value.trim() !== account.platformUrl);
      sharingSetup.error = null;
      renderSharingSetup();
    });
    $("#deskShareServerForm").addEventListener("submit", (event) => void connectSharingServer(event));
    $("#deskShareLogout").addEventListener("click", () => void logoutPlatformAccount());
    $("#deskShareEnable").addEventListener("click", () => void enableRelaySharing());
    $("#deskShareRetry").addEventListener("click", () => void refreshPlatformAccount());
    $("#deskShareCopyApi").addEventListener("click", () => void copyPlainText(sharingApiAddress(), "API 地址已复制。"));
    $("#deskShareCopyKey").addEventListener("click", () => void copySharingKey());
    $("#deskShareKey").addEventListener("change", (event) => {
      sharingSetup.keyId = event.target.value;
      renderSharingSetup();
    });
    $("#deskShareCopyExample").addEventListener("click", copySharingExample);
    $("#deskShareCreateKey").addEventListener("click", () => {
      sharingSetup.creatingKey = true;
      $("#deskShareBackToGuide").hidden = false;
      navigateDesktop("keys");
      elements.apiKeyName.focus({ preventScroll: true });
    });
    $("#deskShareBackToGuide").addEventListener("click", () => {
      sharingSetup.creatingKey = false;
      $("#deskShareBackToGuide").hidden = true;
      navigateDesktop("share");
    });
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) void refreshDesktopSharing({ checkTailscale: true });
    });
    renderSharingSetup();
  }

  return { sharingSetup, sharingFailure, sharingApiAddress, renderSharingSetup, refreshDesktopSharing, initializeSharingSetup };
}
