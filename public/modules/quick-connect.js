import { clientExample } from "./client-examples.js";

function replaceChoices(select, entries, preferred) {
  const options = select.options;
  if (options.length !== entries.length || entries.some(({ id, label }, i) =>
    options[i].value !== id || options[i].text !== label)) {
    select.replaceChildren(...entries.map(({ id, label }) => {
      const option = new Option(label, id);
      option.dataset.i18nIgnore = "";
      return option;
    }));
  }
  if (preferred && preferred !== select.value && entries.some(({ id }) => id === preferred)) select.value = preferred;
}

export function createQuickConnect({
  $, state, navigateDesktop, providerConnected, usableGatewayKey, openProviderKeys, issueKey, openKeyTest,
  setClaudeEditor, getStoredValue, setStoredValue, sharingSetup, sharingApiAddress, refreshDesktopSharing,
  apiFetch, copyPlainText, loadApiKeys, toggleGatewayHost, loadGatewayHost, showToast,
}) {
  const welcome = $("#deskSetup");
  const quick = $(".desk-quick");
  const guideKey = "agent-gateway.setup.dismissed";
  const editor = $("#claudeEditorHome");
  const editorParent = editor.parentElement;
  let guide = getStoredValue(guideKey) !== "1" ? "auto" : "off";
  let provider = "";
  let autoSelect = guide === "auto";
  let createdId = "";
  let creating = false;
  let format = "app";
  let check = null;
  let selectedKey = "";

  function currentKeys() {
    return state.apiKeys.filter(usableGatewayKey);
  }

  function showGuide(step) {
    guide = step;
    $("#setupIssue").hidden = true;
    if (step === "off") setStoredValue(guideKey, "1");
    navigateDesktop("home");
  }

  function chooseProvider(name) {
    provider = name;
    guide = "connect";
    $("#setupIssue").hidden = true;
    if (name !== "claude") {
      setClaudeEditor(false);
      $("#deskClaudeError").hidden = true;
    }
    if (!providerConnected(name)) {
      if (name === "claude") $("#deskClaudeAction").click();
      else $("#deskCodexAction").click();
    }
    renderGuide();
  }

  function renderGuide() {
    const home = !$(".desk-home").hidden;
    if (guide === "auto" && state.apiKeysLoaded && currentKeys().length) guide = "off";
    const created = currentKeys().find((key) => key.id === createdId);
    if (guide === "done" && !created) guide = "off";
    welcome.hidden = !home || guide === "off" || (guide === "auto" && !state.apiKeysLoaded);
    if (guide === "auto" && !welcome.hidden) guide = "connect";
    if (guide === "connect" && autoSelect && !provider) provider = ["codex", "claude"].find(providerConnected) || "";
    if (guide === "connect" && provider && providerConnected(provider) && state.modelCatalogLoaded
      && (provider === "claude" ? !$("#syncClaudeConnection").disabled : !state.codingAgentConnectPending && !state.readinessChecking)) {
      guide = "choose";
    }
    const showEditor = !welcome.hidden && guide === "connect";
    const destination = showEditor ? $("#setupClaudeSlot") : editorParent;
    if (editor.parentElement !== destination) {
      if (!$("#deskClaudeEditor").hidden) setClaudeEditor(false);
      destination.append(editor);
    }
    if (welcome.hidden) return;
    const step = ["connect", "choose", "done"].indexOf(guide);
    welcome.querySelectorAll(".setup-steps li").forEach((item, index) => {
      if (index === step) item.setAttribute("aria-current", "step");
      else item.removeAttribute("aria-current");
      item.classList.toggle("complete", index < step);
    });
    $("#setupConnect").hidden = guide !== "connect";
    $("#setupChoose").hidden = guide !== "choose";
    $("#setupFinish").hidden = guide !== "done";
    $("#setupHeading").textContent = ["欢迎使用 Agent Gateway", "选择要使用的模型", "调用密钥已就绪"][step];
    $("#setupHint").textContent = [
      "先连接一个 AI 服务。以后可以随时添加另一个。",
      "创建一把绑定此模型的密钥。不会自动发送消息或开启共享。",
      "先发送一条测试消息，或选择你的应用在哪台电脑上运行。",
    ][step];

    if (guide === "connect") {
      const waiting = state.codingAgentConnectPending;
      $("#setupCancel").hidden = $("#deskCancelLogin").hidden;
      for (const id of ["codex", "claude"]) {
        const button = id === "codex" ? $("#setupCodex") : $("#setupClaude");
        const action = id === "codex" ? $("#deskCodexAction") : $("#deskClaudeAction");
        button.disabled = waiting || action.disabled;
        const connected = providerConnected(id);
        const info = button.querySelector("small");
        info.textContent = waiting && id === "codex" ? "正在等待浏览器授权…"
          : action.disabled ? "正在检测" : connected ? "已连接，选择模型"
          : id === "claude" ? "使用 Claude Console API Key"
          : state.codexReadiness?.overall === "login-required" ? "使用 ChatGPT 账号登录" : "重新检测 Codex 环境";
      }
    } else if (guide === "choose") {
      const models = state.modelCatalog.filter((item) => (item.provider || "codex") === provider);
      const select = $("#setupModel");
      const preferred = select.dataset.provider === provider && select.value ? select.value : models.find((m) => m.default)?.id;
      select.dataset.provider = provider;
      replaceChoices(select, models, preferred);
      $("#setupProvider").textContent = provider === "claude" ? "Claude" : "Codex";
      const available = providerConnected(provider) && models.length > 0;
      select.disabled = !available || creating;
      $("#setupBack").disabled = creating;
      $("#setupAdvanced").disabled = creating || !available;
      $("#setupCreate").disabled = creating || !available || !state.gatewayStatusLoaded;
      $("#setupCreate").textContent = state.gatewayEnabled ? "创建只读密钥" : "开启本机 Host";
      if (!available || state.gatewayStatusUnavailable) {
        $("#setupHint").textContent = available ? "本机服务不可用，请检查服务状态。" : "暂时没有可用模型，请检查连接并同步模型。";
      }
    } else {
      $("#setupBound").textContent = [created.preset.provider === "claude" ? "Claude" : "Codex", created.preset.model, created.maskedKey].join(" · ");
      $("#setupRemote").hidden = typeof window.codexDesktop?.getApiSharing !== "function";
    }
  }

  async function createReadOnlyKey() {
    if (creating || !state.gatewayStatusLoaded) return;
    if (!state.gatewayEnabled) return toggleGatewayHost();
    const model = $("#setupModel").value;
    if (!model || !providerConnected(provider)) return;
    creating = true;
    $("#setupIssue").hidden = true;
    renderGuide();
    try {
      const key = await issueKey({ provider, model, speed: "standard", permission: "read-only" });
      createdId = selectedKey = key.id;
      guide = "done";
      setStoredValue(guideKey, "1");
    } catch (error) {
      $("#setupIssue").textContent = error.message || "无法创建密钥，请刷新后重试。";
      $("#setupIssue").hidden = false;
    } finally {
      creating = false;
      renderGuide();
    }
  }

  function openQuick(keyId, shared = false) {
    selectedKey = keyId || "";
    $("#quickTarget").value = shared ? "shared" : "local";
    navigateDesktop("quick");
  }

  function goShare(keyId) {
    sharingSetup.keyId = keyId;
    sharingSetup.mode = null;
    sharingSetup.modeError = null;
    navigateDesktop("share");
  }

  function connection() {
    const key = currentKeys().find((item) => item.id === $("#quickKey").value);
    const shared = $("#quickTarget").value === "shared";
    const baseUrl = shared ? (sharingSetup.activeMode && sharingSetup.activeMode !== "local" ? sharingApiAddress() : "") : location.origin + "/v1";
    if (!state.gatewayStatusLoaded || !state.gatewayEnabled || !key || !baseUrl) return null;
    return { key, baseUrl, example: clientExample(format, baseUrl, key.preset.model) };
  }

  function renderQuick() {
    if (quick.hidden) return;
    const keys = currentKeys();
    const waiting = !state.gatewayStatusLoaded || !state.apiKeysLoaded;
    const empty = waiting || !state.gatewayEnabled || !keys.length;
    $("#quickEmpty").hidden = !empty;
    $("#quickConnection").hidden = empty;
    $("#quickExamples").hidden = true;
    if (empty) {
      check = null;
      $("#quickCode").textContent = "";
      $("#quickEmptyTitle").textContent = waiting ? "正在检查本机服务" : !state.gatewayEnabled ? "本机服务已关闭" : "先创建一把调用密钥";
      $("#quickEmptyNote").textContent = waiting ? "如果长时间没有响应，请重试。"
        : !state.gatewayEnabled ? "开启本机服务后，应用才能使用调用密钥。" : "向导会帮你连接 AI 并选择模型。";
      $("#quickFix").textContent = waiting ? "重新检测" : !state.gatewayEnabled ? "开启本机 Host" : "启动设置向导";
      return;
    }
    const select = $("#quickKey");
    replaceChoices(select, keys.map((key) => ({ id: key.id, label: key.name + " · " + key.maskedKey })), selectedKey);
    selectedKey = select.value;
    const info = connection();
    $("#quickNeedsSharing").hidden = Boolean(info);
    $("#quickFields").hidden = !info;
    $("#quickDiagnostics").hidden = !info;
    $("#quickExamples").hidden = !info;
    if (!info) {
      $("#quickCode").textContent = "";
      $("#quickAddress").textContent = "";
      return;
    }
    const { key, baseUrl, example } = info;
    $("#quickAddress").textContent = baseUrl;
    $("#quickModel").textContent = key.preset.model;
    $("#quickMask").textContent = key.maskedKey;
    $("#quickHelp").textContent = example.help;
    $("#quickCopy").textContent = format === "app" || format === "env" ? "复制配置" : format === "postman" ? "复制 cURL" : "复制代码";
    $("#quickDownload").textContent = format === "app" || format === "env" ? "下载配置" : "下载示例";
    if ($("#quickCode").textContent !== example.text) $("#quickCode").textContent = example.text;
    const canRead = key.revealable || key.id === state.revealedKeyId;
    const connected = providerConnected(key.preset.provider || "codex");
    $("#quickCopyKey").disabled = !canRead;
    if (check?.keyId !== key.id || check?.url !== baseUrl) check = null;
    $("#quickCheck").textContent = !connected ? "检查模型连接" : "检查连接";
    $("#quickCheck").disabled = Boolean(check?.pending || (connected && !canRead));
    $("#quickStatus").textContent = !connected ? "请先连接此密钥对应的 AI 服务。" : check?.status || "检查本机连接";
    $("#quickStatus").dataset.tone = !connected ? "attention" : check?.tone || "neutral";
    $("#quickAdvice").textContent = !canRead ? "请在测试对话中手动输入已保存的密钥。"
      : !connected ? "在模型连接页登录或重新同步模型。" : check?.advice || "只检查本机密钥和模型，不发送消息，不消耗 Token。";
  }

  async function secretFor(key) {
    if (key.id === state.revealedKeyId) return state.revealedApiKey;
    if (!key.revealable) return null;
    const saved = await apiFetch("/api-keys/" + encodeURIComponent(key.id) + "/secret", { timeout: 8000 });
    return saved?.key;
  }

  async function checkConnection() {
    const info = connection();
    if (!info || check?.pending) return;
    const { key, baseUrl } = info;
    if (!providerConnected(key.preset.provider || "codex")) return navigateDesktop("connections");
    const result = { keyId: key.id, url: baseUrl, status: "正在检测", pending: true };
    check = result;
    renderQuick();
    try {
      const secret = await secretFor(key);
      if (check !== result || !secret) throw new Error();
      const payload = await apiFetch("/v1/models", {
        root: true, credentials: "omit", redirect: "error", timeout: 8000,
        headers: { Authorization: "Bearer " + secret },
      });
      if (!payload?.data?.some((model) => model.id === key.preset.model)) throw new Error();
      result.tone = "ready";
      result.status = "本机密钥和模型匹配";
      result.advice = $("#quickTarget").value === "shared" ? "还需在另一台电脑上测试网络连接。" : "可以开始配置应用或发送测试消息。";
    } catch (error) {
      result.tone = "attention";
      result.status = "连接检查失败";
      result.advice = error.status === 401 || error.status === 403 ? "密钥已失效，请重新选择或创建密钥。"
        : error.status === 429 ? "请在密钥设置中查看用量上限。" : "请检查本机服务并重新同步模型。";
      await Promise.all([loadApiKeys({ quiet: true }), loadGatewayHost({ quiet: true })]);
    } finally {
      result.pending = false;
      renderQuick();
    }
  }

  function initialize() {
    $("#deskGuide").onclick = $("#setupBack").onclick = () => {
      provider = "";
      autoSelect = false;
      setClaudeEditor(false);
      showGuide("connect");
    };
    $("#setupSkip").onclick = () => showGuide("off");
    $("#setupCodex").onclick = () => chooseProvider("codex");
    $("#setupClaude").onclick = () => chooseProvider("claude");
    $("#setupCancel").onclick = () => $("#deskCancelLogin").click();
    $("#setupCreate").onclick = createReadOnlyKey;
    $("#setupAdvanced").onclick = () => {
      showGuide("off");
      openProviderKeys(provider, $("#setupModel").value);
    };
    $("#setupLocal").onclick = () => openQuick(createdId);
    $("#setupTest").onclick = () => openKeyTest(createdId);
    $("#setupRemote").onclick = () => goShare(createdId);
    $("#setupManage").onclick = $("#quickManage").onclick = () => navigateDesktop("keys");
    $("#shareQuick").onclick = () => openQuick(sharingSetup.keyId, sharingSetup.activeMode !== "local");
    $("#quickShare").onclick = () => goShare(selectedKey);
    $("#quickFix").onclick = () => {
      if (!state.gatewayStatusLoaded || !state.apiKeysLoaded) {
        void loadGatewayHost();
        void loadApiKeys();
      } else if (!state.gatewayEnabled) void toggleGatewayHost();
      else $("#deskGuide").click();
    };
    $("#quickKey").onchange = (event) => {
      selectedKey = event.target.value;
      renderQuick();
    };
    $("#quickTarget").onchange = () => {
      check = null;
      if ($("#quickTarget").value === "shared") void refreshDesktopSharing().then(renderQuick);
      renderQuick();
    };
    $("#quickFormats").onclick = (event) => {
      if (!event.target.dataset.format) return;
      format = event.target.dataset.format;
      for (const button of $("#quickFormats").children) button.setAttribute("aria-pressed", String(button.dataset.format === format));
      renderQuick();
    };
    $("#quickTest").onclick = () => openKeyTest(selectedKey);
    $("#quickCheck").onclick = checkConnection;
    $("#quickCopyAddress").onclick = () => {
      const info = connection();
      if (info) void copyPlainText(info.baseUrl, "API 地址已复制。");
    };
    $("#quickCopyModel").onclick = () => {
      const info = connection();
      if (info) void copyPlainText(info.key.preset.model, "模型 ID 已复制。");
    };
    $("#quickCopyKey").onclick = async () => {
      const info = connection();
      if (!info) return;
      try {
        const secret = await secretFor(info.key);
        if (!secret) throw new Error();
        if (!quick.hidden && connection()?.key.id === info.key.id) await copyPlainText(secret, "API Key 已复制到剪贴板。");
      } catch {
        showToast("无法读取此 Gateway Key。", "error");
      }
    };
    $("#quickCopy").onclick = () => {
      const info = connection();
      if (info) void copyPlainText(info.example.text, "已复制，不包含密钥。");
    };
    $("#quickDownload").onclick = () => {
      const info = connection();
      if (!info) return;
      const link = document.createElement("a");
      link.download = info.example.file;
      link.href = URL.createObjectURL(new Blob([info.example.text + "\n"], { type: "text/plain;charset=utf-8" }));
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 5000);
    };
  }

  function onNavigate(view) {
    if (guide === "done" && view !== "home") guide = "off";
    check = null;
    renderGuide();
    if (view === "quick") {
      renderQuick();
      void loadApiKeys({ quiet: true });
      if ($("#quickTarget").value === "shared") void refreshDesktopSharing().then(renderQuick);
    }
  }

  return { initialize, renderGuide, renderQuick, onNavigate, openQuick };
}
