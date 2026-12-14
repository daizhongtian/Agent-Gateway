import { normalizeLanguage, translateToEnglish } from "./i18n.js";
import { escapeHtml, escapeAttribute, markdownToHtml } from "./modules/markdown.js";
import {
  firstDefined, usageNumber, asArray, unwrapPayload, emptyUsageSummary, normalizedUsageAggregate, normalizeUsageSnapshot,
} from "./modules/usage.js";
import { createSharingUI } from "./modules/sharing.js";
import { createQuickConnect } from "./modules/quick-connect.js";

(() => {
  const API_BASE = "/api/v1";
  const DEFAULT_PLATFORM_URL = "https://platform.agentgatewayplatform.cc";
  const DEFAULT_PLATFORM_LOCAL_HOMEPAGE_URL = "http://127.0.0.1:8088/";
  const DEFAULT_PLATFORM_PUBLIC_HOMEPAGE_URL = "https://platform.agentgatewayplatform.cc/";
  const MODEL_OPTIONS = Object.freeze([
    "5.6 Sol",
    "5.6 Terra",
    "5.6 Luna",
    "5.5",
    "5.4",
    "5.4 Mini",
    "5.3 Codex Spark",
  ]);
  const EFFORT_OPTIONS = Object.freeze(["Low", "Medium", "High", "Xhigh"]);
  const API_KEY_EFFORT_OPTIONS = Object.freeze(["None", "Minimal", ...EFFORT_OPTIONS, "Max"]);
  const SPEED_OPTIONS = Object.freeze(["Standard", "Fast"]);
  const DEFAULT_FILE_LIMITS = Object.freeze({
    maxFiles: 12,
    maxImages: 4,
    maxBytesPerFile: 25 * 1024 * 1024,
    maxTotalBytes: 100 * 1024 * 1024,
  });
  const IMAGE_MIME_BY_EXTENSION = Object.freeze({ png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp" });
  const BLOCKED_ATTACHMENT_EXTENSIONS = new Set([
    "exe", "dll", "msi", "msp", "msix", "appx", "com", "scr", "cpl", "sys",
    "lnk", "url", "reg", "chm", "iso", "img", "vhd", "vhdx",
  ]);
  const DEFAULT_CONFIG = Object.freeze({ model: "5.6 Sol", effort: "Xhigh", speed: "Standard" });
  const ACTIVE_STATUSES = new Set(["queued", "pending", "starting", "running", "cancelling", "canceling"]);
  const FINISHED_STATUSES = new Set(["completed", "succeeded", "success", "failed", "error", "cancelled", "canceled"]);
  const STATUS_LABELS = Object.freeze({
    idle: "等待任务",
    queued: "等待执行",
    pending: "准备中",
    starting: "正在启动",
    running: "运行中",
    cancelling: "正在取消",
    canceling: "正在取消",
    cancelled: "已取消",
    canceled: "已取消",
    completed: "已完成",
    succeeded: "已完成",
    success: "已完成",
    failed: "执行失败",
    error: "发生错误",
  });
  const EVENT_MESSAGE_LABELS = Object.freeze({
    "Task queued.": "任务已进入执行队列。",
    "Codex worker started.": "Codex 运行进程已启动。",
    "Codex thread started.": "Codex 会话已建立。",
    "Codex is working.": "Codex 正在处理任务。",
    "Codex turn completed.": "Codex 本轮执行完成。",
    "Task completed.": "任务已完成。",
    "Task failed.": "任务执行失败。",
  });
  const LANGUAGE_STORAGE_KEY = "codex.language";
  const THEME_STORAGE_KEY = "codex.theme";
  const LOCAL_TERMS_VERSION = "2026-07-29";
  const LOCAL_TERMS_STORAGE_KEY = "agent-gateway.local-terms.accepted-version";
  const LOCALIZABLE_ATTRIBUTES = Object.freeze(["aria-label", "title", "placeholder"]);
  const localizedTextNodes = new WeakMap();
  const localizedAttributes = new WeakMap();
  let localizationObserver = null;

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  const desktopWorkspace = document.documentElement.classList.contains("desktop-app");
  const sharingAvailable = desktopWorkspace && typeof window.codexDesktop?.getApiSharing === "function";
  const tailscaleSharingAvailable = sharingAvailable && typeof window.codexDesktop.startTailscaleSharing === "function";

  const elements = {
    sidebar: $("#sidebar"),
    sidebarOpen: $("#sidebarOpen"),
    sidebarClose: $("#sidebarClose"),
    sidebarScrim: $("#sidebarScrim"),
    refreshHistory: $("#refreshHistory"),
    historyList: $("#historyList"),
    connectionChip: $("#connectionChip"),
    connectionText: $("#connectionText"),
    languageSwitch: $("#languageSwitch"),
    languageSelect: $("#languageSelect"),
    platformAccountButton: $("#platformAccountButton"),
    platformAccountAvatar: $("#platformAccountAvatar"),
    platformAccountName: $("#platformAccountName"),
    platformAccountEmail: $("#platformAccountEmail"),
    platformAccountDialog: $("#platformAccountDialog"),
    closePlatformAccountDialog: $("#closePlatformAccountDialog"),
    platformSignedOutView: $("#platformSignedOutView"),
    platformSignedInView: $("#platformSignedInView"),
    platformLocalHomepageUrl: $("#platformLocalHomepageUrl"),
    platformPublicHomepageUrl: $("#platformPublicHomepageUrl"),
    platformBrowserLoginButton: $("#platformBrowserLoginButton"),
    platformAuthError: $("#platformAuthError"),
    platformProfileAvatar: $("#platformProfileAvatar"),
    platformProfileName: $("#platformProfileName"),
    platformProfileEmail: $("#platformProfileEmail"),
    platformProfileStatus: $("#platformProfileStatus"),
    platformHostUrl: $("#platformHostUrl"),
    platformHostError: $("#platformHostError"),
    platformProfileOnlineButton: $("#platformProfileOnlineButton"),
    platformLogoutButton: $("#platformLogoutButton"),
    platformOnlineHostButton: $("#platformOnlineHostButton"),
    shareOnlineButton: $("#shareOnlineButton"),
    gatewayDashboard: $("#gatewayDashboard"),
    openPlatformPortal: $("#openPlatformPortal"),
    openApiTestBench: $("#openApiTestBench"),
    closeApiTestBench: $("#closeApiTestBench"),
    apiTestBench: $("#apiTestBench"),
    gatewayActiveTasks: $("#gatewayActiveTasks"),
    gatewayActiveConnections: $("#gatewayActiveConnections"),
    gatewayCallCount: $("#gatewayCallCount"),
    gatewayCallCountNote: $("#gatewayCallCountNote"),
    gatewaySuccessRate: $("#gatewaySuccessRate"),
    gatewayAverageLatency: $("#gatewayAverageLatency"),
    gatewayTokenCount: $("#gatewayTokenCount"),
    gatewayKeyFilter: $("#gatewayKeyFilter"),
    refreshGatewayMonitor: $("#refreshGatewayMonitor"),
    gatewayCallList: $("#gatewayCallList"),
    gatewayFocusTitle: $("#gatewayFocusTitle"),
    gatewayFocusDescription: $("#gatewayFocusDescription"),
    gatewayFocusToken: $("#gatewayFocusToken"),
    gatewayFocusModel: $("#gatewayFocusModel"),
    gatewayFocusPermission: $("#gatewayFocusPermission"),
    gatewayFocusLastCall: $("#gatewayFocusLastCall"),
    gatewayFocusLastStatus: $("#gatewayFocusLastStatus"),
    manageApiKeysButton: $("#manageApiKeysButton"),
    codexReadinessPanel: $("#codexReadinessPanel"),
    readinessOverall: $("#readinessOverall"),
    readinessOverallText: $("#readinessOverallText"),
    refreshCodexReadiness: $("#refreshCodexReadiness"),
    readinessRuntime: $("#readinessRuntime"),
    readinessRuntimeStatus: $("#readinessRuntimeStatus"),
    readinessRuntimeDetail: $("#readinessRuntimeDetail"),
    readinessCli: $("#readinessCli"),
    readinessCliStatus: $("#readinessCliStatus"),
    readinessCliDetail: $("#readinessCliDetail"),
    readinessApp: $("#readinessApp"),
    readinessAppStatus: $("#readinessAppStatus"),
    readinessAppDetail: $("#readinessAppDetail"),
    readinessAuth: $("#readinessAuth"),
    readinessAuthStatus: $("#readinessAuthStatus"),
    readinessAuthDetail: $("#readinessAuthDetail"),
    readinessGuide: $("#readinessGuide"),
    readinessGuideTitle: $("#readinessGuideTitle"),
    readinessGuideText: $("#readinessGuideText"),
    readinessLoginCommand: $("#readinessLoginCommand"),
    connectChatGpt: $("#connectChatGpt"),
    connectChatGptLabel: $("#connectChatGptLabel"),
    cancelCodexLogin: $("#cancelCodexLogin"),
    copyCodexLoginCommand: $("#copyCodexLoginCommand"),
    readinessCheckedAt: $("#readinessCheckedAt"),
    settingsButton: $("#settingsButton"),
    settingsDialog: $("#settingsDialog"),
    closeSettingsDialog: $("#closeSettingsDialog"),
    minimizeToTrayToggle: $("#minimizeToTrayToggle"),
    desktopPortForm: $("#desktopPortForm"),
    desktopPortInput: $("#desktopPortInput"),
    desktopPortHint: $("#desktopPortHint"),
    saveDesktopPort: $("#saveDesktopPort"),
    themeDarkButton: $("#themeDarkButton"),
    themeLightButton: $("#themeLightButton"),
    desktopAppVersion: $("#desktopAppVersion"),
    checkDesktopUpdates: $("#checkDesktopUpdates"),
    checkDesktopUpdatesTitle: $("#checkDesktopUpdatesTitle"),
    checkDesktopUpdatesDescription: $("#checkDesktopUpdatesDescription"),
    openDesktopRelease: $("#openDesktopRelease"),
    releaseActionLabel: $("#releaseActionLabel"),
    availableReleaseVersion: $("#availableReleaseVersion"),
    releaseDownloadProgress: $("#releaseDownloadProgress"),
    releaseDownloadProgressBar: $("#releaseDownloadProgressBar"),
    exportDiagnostics: $("#exportDiagnostics"),
    releaseStatus: $("#releaseStatus"),
    releaseStatusText: $("#releaseStatusText"),
    openLocalLegal: $("#openLocalLegal"),
    localTermsDialog: $("#localTermsDialog"),
    localTermsConsent: $("#localTermsConsent"),
    acceptLocalTerms: $("#acceptLocalTerms"),
    taskPrompt: $("#taskPrompt"),
    promptShell: $("#promptShell"),
    charCount: $("#charCount"),
    imageAttachmentTray: $("#imageAttachmentTray"),
    addImagesButton: $("#addImagesButton"),
    addFilesButton: $("#addFilesButton"),
    imageCount: $("#imageCount"),
    imageInput: $("#imageInput"),
    fileInput: $("#fileInput"),
    projectPath: $("#projectPath"),
    pathControl: $("#pathControl"),
    pickProjectButton: $("#pickProjectButton"),
    folderFallback: $("#folderFallback"),
    projectNote: $("#projectNote"),
    projectModeProject: $("#projectModeProject"),
    projectModeNone: $("#projectModeNone"),
    approvalToggle: $("#approvalToggle"),
    modelControl: $("#modelControl"),
    modelTrigger: $("#modelTrigger"),
    modelPopover: $("#modelPopover"),
    currentModel: $("#currentModel"),
    currentEffort: $("#currentEffort"),
    currentSpeed: $("#currentSpeed"),
    triggerModel: $("#triggerModel"),
    triggerEffort: $("#triggerEffort"),
    resetSettings: $("#resetSettings"),
    createKeyFromConfig: $("#createKeyFromConfig"),
    settingSubmenu: $("#settingSubmenu"),
    submenuTitle: $("#submenuTitle"),
    submenuOptions: $("#submenuOptions"),
    runButton: $("#runButton"),
    statusPill: $("#statusPill"),
    elapsedMetric: $("#elapsedMetric"),
    stepsMetric: $("#stepsMetric"),
    stepsCaption: $("#stepsCaption"),
    filesMetric: $("#filesMetric"),
    modelMetric: $("#modelMetric"),
    effortMetric: $("#effortMetric"),
    taskIdLabel: $("#taskIdLabel"),
    timeline: $("#timeline"),
    terminal: $("#terminal"),
    terminalEmpty: $("#terminalEmpty"),
    autoScroll: $("#autoScroll"),
    clearLog: $("#clearLog"),
    logCount: $("#logCount"),
    resultContent: $("#resultContent"),
    copyResult: $("#copyResult"),
    toastRegion: $("#toastRegion"),
    apiGatewayPanel: $("#apiGatewayPanel"),
    restEndpoint: $("#restEndpoint"),
    externalTaskEndpoint: $("#externalTaskEndpoint"),
    openAiHostEndpoint: $("#openAiHostEndpoint"),
    openAiHostCheck: $("#openAiHostCheck"),
    openAiHostCheckLabel: $("#openAiHostCheckLabel"),
    openAiHostCheckStatus: $("#openAiHostCheckStatus"),
    openAiHostViewToggle: $("#openAiHostViewToggle"),
    openAiHostViewLabel: $("#openAiHostViewLabel"),
    gatewayHostStatus: $("#gatewayHostStatus"),
    gatewayHostStatusText: $("#gatewayHostStatusText"),
    gatewayHostToggle: $("#gatewayHostToggle"),
    apiKeyForm: $("#apiKeyForm"),
    apiKeyName: $("#apiKeyName"),
    apiKeyProvider: $("#apiKeyProvider"),
    apiKeyModel: $("#apiKeyModel"),
    apiKeyEffort: $("#apiKeyEffort"),
    apiKeySpeed: $("#apiKeySpeed"),
    claudeConnectionSettings: $("#claudeConnectionSettings"),
    claudeConnectionForm: $("#claudeConnectionForm"),
    claudeConnectionKey: $("#claudeConnectionKey"),
    syncClaudeConnection: $("#syncClaudeConnection"),
    claudeConnectionStatus: $("#claudeConnectionStatus"),
    apiKeyPermission: $("#apiKeyPermission"),
    generateApiKey: $("#generateApiKey"),
    apiKeyReveal: $("#apiKeyReveal"),
    apiKeySecret: $("#apiKeySecret"),
    copyApiKey: $("#copyApiKey"),
    hideApiKeySecret: $("#hideApiKeySecret"),
    apiKeyList: $("#apiKeyList"),
    apiKeyCount: $("#apiKeyCount"),
    openApiKeyAdvancedSettings: $("#openApiKeyAdvancedSettings"),
    apiKeyAdvancedDialog: $("#apiKeyAdvancedDialog"),
    closeApiKeyAdvancedSettings: $("#closeApiKeyAdvancedSettings"),
    cancelApiKeyAdvancedSettings: $("#cancelApiKeyAdvancedSettings"),
    apiKeyAdvancedForm: $("#apiKeyAdvancedForm"),
    apiKeyAdvancedSelect: $("#apiKeyAdvancedSelect"),
    apiKeyTokenLimit: $("#apiKeyTokenLimit"),
    apiKeyTokenLimitStatus: $("#apiKeyTokenLimitStatus"),
    apiKeyDisableAfter: $("#apiKeyDisableAfter"),
    apiKeyCustomExpirationRow: $("#apiKeyCustomExpirationRow"),
    apiKeyCustomExpiration: $("#apiKeyCustomExpiration"),
    apiKeyExpirationStatus: $("#apiKeyExpirationStatus"),
    saveApiKeyAdvancedSettings: $("#saveApiKeyAdvancedSettings"),
    refreshApiKeys: $("#refreshApiKeys"),
    apiExampleCode: $("#apiExampleCode"),
    copyApiExample: $("#copyApiExample"),
    refreshUsageDashboard: $("#refreshUsageDashboard"),
    resetUsageDashboard: $("#resetUsageDashboard"),
    usageUpdatedAt: $("#usageUpdatedAt"),
    usageTotalTokens: $("#usageTotalTokens"),
    usageCoverage: $("#usageCoverage"),
    usageTaskCount: $("#usageTaskCount"),
    usageActiveCount: $("#usageActiveCount"),
    usageSuccessRate: $("#usageSuccessRate"),
    usageInputTokens: $("#usageInputTokens"),
    usageOutputTokens: $("#usageOutputTokens"),
    usageCachedTokens: $("#usageCachedTokens"),
    usageReasoningTokens: $("#usageReasoningTokens"),
    usageInputShare: $("#usageInputShare"),
    usageOutputShare: $("#usageOutputShare"),
    usageCachedShare: $("#usageCachedShare"),
    usageReasoningShare: $("#usageReasoningShare"),
    usageInputBar: $("#usageInputBar"),
    usageOutputBar: $("#usageOutputBar"),
    usageCachedBar: $("#usageCachedBar"),
    usageReasoningBar: $("#usageReasoningBar"),
    usageModelList: $("#usageModelList"),
  };

  const state = {
    language: "en",
    theme: "dark",
    config: { ...DEFAULT_CONFIG },
    savedModelPreference: false,
    modelIds: new Map(),
    modelCatalog: MODEL_OPTIONS.map((label) => ({ id: label, label })),
    apiKeys: [],
    apiKeysLoaded: false,
    keyListRequest: 0,
    modelCatalogLoaded: false,
    modelRequest: 0,
    claudeStatus: null,
    revealedKeyId: null,
    gatewayEnabled: true,
    gatewayStatusLoaded: false,
    gatewayStatusUnavailable: false,
    gatewaySnapshot: { activeTasks: 0, activeConnections: 0 },
    gatewayKeyFilter: "all",
    gatewayMonitorPending: false,
    gatewayMonitorTimer: null,
    gatewayConfirmTimer: null,
    usageSummary: null,
    revealedApiKey: "",
    advancedApiKeyId: null,
    projects: [],
    selectedProject: null,
    projectPathDraft: "",
    projectless: false,
    selectedImages: [],
    fileLimits: { ...DEFAULT_FILE_LIMITS },
    imageDragDepth: 0,
    tasks: [],
    currentTask: null,
    logs: [],
    steps: [],
    result: "",
    elapsedTimer: null,
    startedAt: null,
    endedAt: null,
    socket: null,
    socketConnected: false,
    socketRetry: null,
    socketRetries: 0,
    streamFallbackTimer: null,
    eventSource: null,
    subscribedTaskId: null,
    eventSignatures: new Map(),
    activeSubmenu: null,
    runRequestPending: false,
    connectionOkay: false,
    codexReadiness: null,
    readinessChecking: false,
    codingAgentConnectPending: false,
    releaseToolsAvailable: false,
    releaseActionPending: false,
    releaseUrl: null,
    desktopUpdate: null,
    desktopUpdateUnsubscribe: null,
    openAiHostMode: null,
    onlineHostCheck: null,
    onlineHostCheckPending: false,
    onlineHostMonitorTimer: null,
    platformAccount: { signedIn: false, online: false, user: null, host: null },
    platformAccountPending: false,
  };

  function activeLocale() {
    return state.language === "zh" ? "zh-CN" : "en-US";
  }

  function translateLocalized(value) {
    const source = String(value ?? "");
    return state.language === "zh" ? source : translateToEnglish(source);
  }

  function shouldSkipLocalization(node) {
    const element = node?.nodeType === Node.ELEMENT_NODE ? node : node?.parentElement;
    return !element || Boolean(element.closest("script, style, [data-i18n-ignore]"));
  }

  function localizeTextNode(node) {
    if (!node || node.nodeType !== Node.TEXT_NODE || shouldSkipLocalization(node)) return;
    const current = node.nodeValue || "";
    let record = localizedTextNodes.get(node);
    if (!record) record = { source: current, rendered: current };
    else if (current !== record.rendered && current !== record.source) record.source = current;
    const next = state.language === "zh" ? record.source : translateLocalized(record.source);
    record.rendered = next;
    localizedTextNodes.set(node, record);
    if (current !== next) node.nodeValue = next;
  }

  function localizeAttribute(element, attribute) {
    if (!element?.hasAttribute?.(attribute) || shouldSkipLocalization(element)) return;
    const current = element.getAttribute(attribute) || "";
    let records = localizedAttributes.get(element);
    if (!records) {
      records = new Map();
      localizedAttributes.set(element, records);
    }
    let record = records.get(attribute);
    if (!record) record = { source: current, rendered: current };
    else if (current !== record.rendered && current !== record.source) record.source = current;
    const next = state.language === "zh" ? record.source : translateLocalized(record.source);
    record.rendered = next;
    records.set(attribute, record);
    if (current !== next) element.setAttribute(attribute, next);
  }

  function localizeSubtree(root) {
    if (!root) return;
    if (root.nodeType === Node.TEXT_NODE) {
      localizeTextNode(root);
      return;
    }
    if (root.nodeType !== Node.ELEMENT_NODE && root.nodeType !== Node.DOCUMENT_FRAGMENT_NODE) return;
    if (root.nodeType === Node.ELEMENT_NODE) {
      LOCALIZABLE_ATTRIBUTES.forEach((attribute) => localizeAttribute(root, attribute));
    }
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) localizeTextNode(walker.currentNode);
    root.querySelectorAll?.("*").forEach((element) => {
      LOCALIZABLE_ATTRIBUTES.forEach((attribute) => localizeAttribute(element, attribute));
    });
  }

  function updateLanguageControl() {
    const label = state.language === "zh" ? "选择语言" : "Choose language";
    $("#termsLanguage").value = state.language;
    $("#termsLanguage").setAttribute("aria-label", label);
    elements.languageSelect.value = state.language;
    elements.languageSelect.setAttribute("aria-label", label);
    elements.languageSwitch.setAttribute("title", label);
  }

  function refreshLocalizedViews() {
    updateConfigLabels();
    updateProjectMode({ persist: false });
    renderHistory();
    renderUsageDashboard();
    renderApiKeys();
    if (elements.apiKeyAdvancedDialog.open) renderApiKeyAdvancedSettings();
    renderCodexReadiness(state.codexReadiness);
    renderPlatformAccount();
    renderTimeline();
    renderAllLogs();
    setResult(state.result);
    updateApiExample();
    const status = state.currentTask ? normalizeStatus(state.currentTask.status) : "idle";
    setStatus(status, state.currentTask);
    localizeSubtree(document.body);
  }

  function setLanguage(language, { persist = true, refresh = true } = {}) {
    state.language = normalizeLanguage(language);
    document.documentElement.lang = activeLocale();
    if (persist) {
      setStoredValue(LANGUAGE_STORAGE_KEY, state.language);
      window.codexDesktop?.setInterfaceLanguage?.(state.language).catch(() => {
        showToast("无法保存桌面语言设置。", "warning");
      });
    }
    if (refresh) refreshLocalizedViews();
    else localizeSubtree(document.body);
    updateLanguageControl();
  }

  function initializeLocalization(desktopLanguage) {
    const language = normalizeLanguage(desktopLanguage ?? getStoredValue(LANGUAGE_STORAGE_KEY));
    // Migrate an existing Chinese choice from the previous port-specific storage.
    setLanguage(language, { persist: !desktopLanguage && language === "zh", refresh: false });
    if (desktopLanguage) setStoredValue(LANGUAGE_STORAGE_KEY, language);
    localizationObserver = new MutationObserver((mutations) => {
      mutations.forEach((mutation) => {
        if (mutation.type === "characterData") localizeTextNode(mutation.target);
        if (mutation.type === "attributes") localizeAttribute(mutation.target, mutation.attributeName);
        mutation.addedNodes?.forEach((node) => localizeSubtree(node));
      });
    });
    localizationObserver.observe(document.body, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: LOCALIZABLE_ATTRIBUTES,
    });
  }

  function extractList(payload, keys) {
    const source = unwrapPayload(payload);
    if (Array.isArray(source)) return source;
    if (!source || typeof source !== "object") return [];
    for (const key of keys) {
      if (Array.isArray(source[key])) return source[key];
      if (source[key] && Array.isArray(source[key].items)) return source[key].items;
    }
    if (Array.isArray(source.items)) return source.items;
    return [];
  }

  function extractTask(payload) {
    let source = unwrapPayload(payload);
    if (!source || typeof source !== "object") return null;
    if (source.task && typeof source.task === "object") source = source.task;
    return source;
  }

  function messageFromErrorPayload(payload, fallback) {
    if (typeof payload === "string" && payload.trim()) return payload.trim();
    if (!payload || typeof payload !== "object") return fallback;
    const candidate = payload.message || payload.error?.message || payload.error || payload.detail || payload.title;
    return typeof candidate === "string" && candidate.trim() ? candidate.trim() : fallback;
  }

  function setTheme(value, { persist = true, notify = false } = {}) {
    const theme = value === "light" ? "light" : "dark";
    state.theme = theme;
    document.documentElement.dataset.theme = theme;
    elements.themeDarkButton.classList.toggle("active", theme === "dark");
    elements.themeLightButton.classList.toggle("active", theme === "light");
    elements.themeDarkButton.setAttribute("aria-pressed", String(theme === "dark"));
    elements.themeLightButton.setAttribute("aria-pressed", String(theme === "light"));
    document.querySelector('meta[name="theme-color"]')?.setAttribute(
      "content",
      theme === "light" ? "#f4f6fa" : "#0c0d10",
    );
    if (persist) setStoredValue(THEME_STORAGE_KEY, theme);
    if (notify) showToast(theme === "light" ? "已切换为亮色模式。" : "已切换为暗色模式。", "success");
  }

  function initializeTheme() {
    setTheme(getStoredValue(THEME_STORAGE_KEY), { persist: false, notify: false });
  }

  function setReadinessItem(element, statusElement, detailElement, tone, status, detail) {
    element.className = `readiness-item ${tone}`;
    statusElement.textContent = status;
    detailElement.textContent = detail;
  }

  function renderCodexReadiness(readiness = state.codexReadiness) {
    renderDesktopConnections();
    if (!elements.codexReadinessPanel) return;
    elements.connectChatGpt.disabled = state.codingAgentConnectPending;
    elements.refreshCodexReadiness.disabled = state.readinessChecking || state.codingAgentConnectPending;
    elements.cancelCodexLogin.hidden = !state.codingAgentConnectPending
      || typeof window.codexDesktop?.cancelCodingAgentLogin !== "function";
    elements.connectChatGptLabel.textContent = state.codingAgentConnectPending ? "正在等待浏览器授权…" : "连接 ChatGPT";
    if (state.readinessChecking || !readiness) {
      elements.readinessOverall.className = "readiness-overall checking";
      elements.readinessOverallText.textContent = state.readinessChecking ? "正在检测" : "等待首次检测";
      [
        [elements.readinessRuntime, elements.readinessRuntimeStatus, elements.readinessRuntimeDetail, "验证打包组件与版本"],
        [elements.readinessCli, elements.readinessCliStatus, elements.readinessCliDetail, "可选组件"],
        [elements.readinessApp, elements.readinessAppStatus, elements.readinessAppDetail, "可选组件"],
        [elements.readinessAuth, elements.readinessAuthStatus, elements.readinessAuthDetail, "只检查登录状态，不读取密钥"],
      ].forEach(([item, status, detail, description]) => {
        setReadinessItem(item, status, detail, "checking", "正在检测", description);
      });
      elements.readinessGuide.hidden = true;
      elements.readinessCheckedAt.textContent = "等待首次检测";
      return;
    }

    const runtime = readiness.runtime || {};
    if (runtime.status === "available") {
      setReadinessItem(
        elements.readinessRuntime,
        elements.readinessRuntimeStatus,
        elements.readinessRuntimeDetail,
        "ready",
        "可用",
        runtime.version ? `版本 ${runtime.version} · ${runtime.arch || "Windows"}` : (runtime.arch || "Windows"),
      );
    } else if (runtime.status === "unsupported") {
      setReadinessItem(elements.readinessRuntime, elements.readinessRuntimeStatus, elements.readinessRuntimeDetail, "error", "系统不支持", "不支持当前系统架构");
    } else if (runtime.status === "broken") {
      setReadinessItem(elements.readinessRuntime, elements.readinessRuntimeStatus, elements.readinessRuntimeDetail, "error", "组件异常", "无法启动内置 Codex 运行组件");
    } else {
      setReadinessItem(elements.readinessRuntime, elements.readinessRuntimeStatus, elements.readinessRuntimeDetail, "error", "组件缺失", "请重新安装完整版本");
    }

    const cli = readiness.cli || {};
    if (cli.status === "available") {
      setReadinessItem(elements.readinessCli, elements.readinessCliStatus, elements.readinessCliDetail, "ready", "已安装", cli.version ? `版本 ${cli.version}` : "Codex CLI");
    } else if (cli.status === "broken") {
      setReadinessItem(elements.readinessCli, elements.readinessCliStatus, elements.readinessCliDetail, "warning", "组件异常", "无法启动外部 Codex CLI");
    } else if (cli.status === "unsupported") {
      setReadinessItem(elements.readinessCli, elements.readinessCliStatus, elements.readinessCliDetail, "optional", "系统不支持", "可选组件");
    } else {
      setReadinessItem(elements.readinessCli, elements.readinessCliStatus, elements.readinessCliDetail, "optional", "未安装（可选）", "不影响内置组件运行");
    }

    const desktopApp = readiness.app || {};
    if (desktopApp.status === "available") {
      setReadinessItem(elements.readinessApp, elements.readinessAppStatus, elements.readinessAppDetail, "ready", "已安装", desktopApp.version ? `版本 ${desktopApp.version}` : "Codex App");
    } else if (desktopApp.status === "missing") {
      setReadinessItem(elements.readinessApp, elements.readinessAppStatus, elements.readinessAppDetail, "optional", "未安装（可选）", "不影响内置组件运行");
    } else if (desktopApp.status === "unsupported") {
      setReadinessItem(elements.readinessApp, elements.readinessAppStatus, elements.readinessAppDetail, "optional", "系统不支持", "可选组件");
    } else {
      setReadinessItem(elements.readinessApp, elements.readinessAppStatus, elements.readinessAppDetail, "warning", "无法检测", "Windows 应用状态检测不可用");
    }

    const auth = readiness.auth || {};
    if (auth.status === "logged-in") {
      const method = auth.method === "chatgpt" ? auth.email || "ChatGPT 登录"
        : auth.method === "api-key" ? "API Key 登录" : "Codex 认证可用";
      setReadinessItem(elements.readinessAuth, elements.readinessAuthStatus, elements.readinessAuthDetail, "ready", "已登录", method);
    } else if (auth.status === "logged-out") {
      setReadinessItem(elements.readinessAuth, elements.readinessAuthStatus, elements.readinessAuthDetail, "warning", "未登录", "运行 codex login 后重新检测");
    } else {
      setReadinessItem(elements.readinessAuth, elements.readinessAuthStatus, elements.readinessAuthDetail, "warning", "状态未知", "登录状态无法确认，请重新检测");
    }

    const overall = readiness.overall;
    let overallClass = "attention";
    let overallText = "需要检查";
    if (overall === "ready") {
      overallClass = "ready";
      overallText = "环境已就绪";
    } else if (overall === "login-required") {
      overallText = "需要登录";
    } else if (["unavailable", "unsupported"].includes(overall)) {
      overallClass = "unavailable";
      overallText = overall === "unsupported" ? "系统不支持" : "环境不可用";
    } else if (overall === "desktop-only") {
      overallText = "仅桌面应用支持检测";
    } else if (overall === "error") {
      overallClass = "unavailable";
      overallText = "检测失败";
    }
    elements.readinessOverall.className = `readiness-overall ${overallClass}`;
    elements.readinessOverallText.textContent = overallText;

    elements.readinessGuide.hidden = overall === "ready";
    elements.readinessLoginCommand.hidden = overall !== "login-required";
    if (overall === "login-required") {
      elements.readinessGuideTitle.textContent = "登录后即可使用";
      elements.readinessGuideText.textContent = "点击连接 ChatGPT，在浏览器中完成登录；程序随后会自动重新检测。";
    } else if (["unavailable", "unsupported"].includes(overall)) {
      elements.readinessGuideTitle.textContent = "运行组件需要修复";
      elements.readinessGuideText.textContent = "内置运行组件不完整，请重新安装完整版本。";
    } else if (overall === "desktop-only") {
      elements.readinessGuideTitle.textContent = "仅桌面应用支持检测";
      elements.readinessGuideText.textContent = "请通过 Agent Gateway 桌面应用运行环境检测。";
    } else if (overall === "error") {
      elements.readinessGuideTitle.textContent = "检测失败";
      elements.readinessGuideText.textContent = "环境检测失败，请稍后重试。";
    } else {
      elements.readinessGuideTitle.textContent = "需要确认登录状态";
      elements.readinessGuideText.textContent = "未能确认 Codex 登录状态，请稍后重新检测。";
    }

    const checkedAt = Date.parse(readiness.checkedAt || "");
    elements.readinessCheckedAt.textContent = Number.isFinite(checkedAt)
      ? `检测于 ${new Date(checkedAt).toLocaleString(activeLocale(), { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" })}`
      : "等待首次检测";
    if (state.language !== "zh") localizeSubtree(elements.codexReadinessPanel);
  }

  async function checkCodexReadiness({ quiet = false } = {}) {
    if (state.readinessChecking) return;
    state.readinessChecking = true;
    elements.refreshCodexReadiness.disabled = true;
    renderCodexReadiness();
    try {
      if (typeof window.codexDesktop?.checkCodexReadiness !== "function") {
        state.codexReadiness = {
          checkedAt: new Date().toISOString(),
          overall: "desktop-only",
          runtime: { status: "missing" },
          cli: { status: "missing" },
          app: { status: "unknown" },
          auth: { status: "unknown" },
          consumesTokens: false,
        };
        return;
      }
      const result = await window.codexDesktop.checkCodexReadiness();
      if (!result || typeof result !== "object" || result.consumesTokens !== false) {
        throw new Error("Invalid Codex readiness response.");
      }
      state.codexReadiness = result;
      setStoredValue("codex.readinessChecked", "1");
      if (!quiet && result.modelSync === "failed") {
        showToast("Codex 模型同步失败，暂用已有列表。", "error", 6_000);
      }
    } catch (error) {
      state.codexReadiness = {
        checkedAt: new Date().toISOString(),
        overall: "error",
        runtime: { status: "broken" },
        cli: { status: "missing" },
        app: { status: "unknown" },
        auth: { status: "unknown" },
        consumesTokens: false,
      };
      if (!quiet) showToast(error?.message || "环境检测失败，请稍后重试。", "error", 6_000);
    } finally {
      await loadModels();
      state.readinessChecking = false;
      elements.refreshCodexReadiness.disabled = false;
      renderCodexReadiness();
    }
  }

  async function connectChatGpt() {
    if (state.codingAgentConnectPending) return;
    if (typeof window.codexDesktop?.connectCodingAgent !== "function") {
      showToast("仅桌面应用支持连接 ChatGPT。", "error", 6_000);
      return;
    }
    state.codingAgentConnectPending = true;
    renderCodexReadiness();
    try {
      const providerId = elements.connectChatGpt.dataset.providerId || "chatgpt-codex";
      const result = await window.codexDesktop.connectCodingAgent(providerId);
      if (result?.readiness && typeof result.readiness === "object") {
        state.codexReadiness = result.readiness;
        await loadModels();
      } else if (result?.ok !== false) {
        await checkCodexReadiness({ quiet: true });
      }
      if (result?.ok === false) {
        if (result.code === "LOGIN_CANCELLED") {
          showToast("Codex 登录已取消。", "info");
        } else if (result.code === "LOGIN_TIMEOUT") {
          showToast("Codex 登录超时，请重试。", "error", 7_000);
        } else {
          showToast("无法启动 ChatGPT 登录，请重试或复制 codex login 命令。", "error", 7_000);
        }
        return;
      }
      if (state.codexReadiness?.modelSync === "failed") {
        showToast("Codex 模型同步失败，暂用已有列表。", "error", 6_000);
      } else {
        showToast("ChatGPT 已连接。", "success");
      }
    } catch {
      showToast("无法启动 ChatGPT 登录，请重试或复制 codex login 命令。", "error", 7_000);
    } finally {
      state.codingAgentConnectPending = false;
      renderCodexReadiness();
    }
  }

  async function apiFetch(path, options = {}) {
    const { timeout = 15_000, silent = false, root = false, signal, ...fetchOptions } = options;
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), timeout);
    const headers = new Headers(fetchOptions.headers || {});
    if (fetchOptions.body && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
    headers.set("Accept", "application/json");

    try {
      const response = await fetch(root ? path : `${API_BASE}${path}`, {
        cache: "no-store",
        credentials: "same-origin",
        ...fetchOptions,
        headers,
        signal: signal ? AbortSignal.any([signal, controller.signal]) : controller.signal,
      });
      const contentType = response.headers.get("content-type") || "";
      let payload = null;
      if (response.status !== 204) {
        payload = contentType.includes("application/json")
          ? await response.json().catch(() => null)
          : await response.text().catch(() => "");
      }
      if (!response.ok) {
        const error = new Error(messageFromErrorPayload(payload, `请求失败（HTTP ${response.status}）`));
        error.status = response.status;
        error.payload = payload;
        throw error;
      }
      return payload;
    } catch (error) {
      if (error?.name === "AbortError") {
        throw new Error("本地服务响应超时，请确认服务仍在运行。");
      }
      if (error instanceof TypeError && !silent) {
        throw new Error("无法连接本地 Codex 服务，请检查应用服务状态。");
      }
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  function showToast(message, type = "info", duration = 4_000) {
    const toast = document.createElement("div");
    toast.className = `toast ${type}`;
    toast.setAttribute("role", type === "error" ? "alert" : "status");
    const text = document.createElement("span");
    text.textContent = message;
    const close = document.createElement("button");
    close.type = "button";
    close.setAttribute("aria-label", "关闭通知");
    close.textContent = "×";
    const indicator = document.createElement("span");
    indicator.className = "toast-indicator";
    toast.append(indicator, text, close);
    if (desktopWorkspace) elements.toastRegion.querySelectorAll(".toast.success, .toast.info").forEach((item) => item.remove());
    elements.toastRegion.append(toast);

    let timeoutId = null;
    const dismiss = () => {
      if (!toast.isConnected) return;
      toast.classList.add("leaving");
      window.setTimeout(() => toast.remove(), 190);
      if (timeoutId) clearTimeout(timeoutId);
    };
    close.addEventListener("click", dismiss);
    const scheduleDismiss = () => {
      if (duration > 0) timeoutId = window.setTimeout(dismiss, duration);
    };
    toast.addEventListener("mouseenter", () => {
      if (timeoutId) clearTimeout(timeoutId);
      timeoutId = null;
    });
    toast.addEventListener("mouseleave", scheduleDismiss);
    scheduleDismiss();
    return dismiss;
  }

  function setConnection(status, label) {
    const normalized = status === "online" ? "online" : status === "offline" ? "offline" : "checking";
    elements.connectionChip.className = `connection-chip ${normalized}`;
    elements.connectionText.textContent = label || (normalized === "online" ? "本地服务在线" : normalized === "offline" ? "服务离线" : "正在连接");
    state.connectionOkay = normalized === "online";
  }

  function getStoredValue(key) {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  }

  function setStoredValue(key, value) {
    try {
      localStorage.setItem(key, value);
    } catch {
      // Storage can be disabled in a hardened webview; the UI remains functional.
    }
  }

  function loadStoredPreferences() {
    const path = getStoredValue("codex.projectPath");
    if (path) {
      elements.projectPath.value = path;
      state.projectPathDraft = path;
      state.selectedProject = { path };
    }
    state.projectless = getStoredValue("codex.projectless") === "true";
    const savedConfig = getStoredValue("codex.runConfig");
    if (savedConfig) {
      try {
        const parsed = JSON.parse(savedConfig);
        if (typeof parsed.model === "string" && parsed.model.trim() && parsed.model.length <= 128) {
          state.config.model = parsed.model.trim();
          state.savedModelPreference = true;
          if (typeof parsed.modelId === "string" && /^[a-z0-9][a-z0-9._-]{0,127}$/i.test(parsed.modelId)) {
            state.config.modelId = parsed.modelId;
          }
          if (["codex", "claude"].includes(parsed.provider)) state.config.provider = parsed.provider;
        }
        const storedEffort = parsed.effort === "Ultra" ? "Xhigh" : parsed.effort;
        if (API_KEY_EFFORT_OPTIONS.includes(storedEffort)) state.config.effort = storedEffort;
        if (SPEED_OPTIONS.includes(parsed.speed)) state.config.speed = parsed.speed;
      } catch {
        // Ignore malformed preferences.
      }
    }
    updateProjectMode({ persist: false });
    updateConfigLabels();
  }

  function storeConfig() {
    const { effort, speed } = state.config;
    setStoredValue("codex.runConfig", JSON.stringify(state.savedModelPreference ? state.config : { effort, speed }));
  }

  function updateConfigLabels() {
    elements.currentModel.textContent = state.config.model;
    elements.currentEffort.textContent = state.config.effort;
    elements.currentSpeed.textContent = state.config.speed;
    elements.triggerModel.textContent = state.config.model;
    elements.triggerEffort.textContent = state.config.effort;
    if (!state.currentTask || !ACTIVE_STATUSES.has(normalizeStatus(state.currentTask.status))) {
      elements.modelMetric.textContent = state.config.model;
      elements.effortMetric.textContent = `${state.config.effort} effort`;
    }
  }

  function toggleModelPopover(force) {
    const shouldOpen = force ?? elements.modelPopover.hidden;
    elements.modelPopover.hidden = !shouldOpen;
    elements.modelTrigger.setAttribute("aria-expanded", String(shouldOpen));
    if (!shouldOpen) closeSubmenu();
    return shouldOpen;
  }

  function closeSubmenu(focusParent = false) {
    const previous = state.activeSubmenu;
    state.activeSubmenu = null;
    elements.settingSubmenu.hidden = true;
    $$(".setting-row", elements.modelPopover).forEach((row) => {
      row.classList.remove("open");
      row.setAttribute("aria-expanded", "false");
    });
    if (focusParent && previous) $(`.setting-row[data-setting="${previous}"]`, elements.modelPopover)?.focus();
  }

  function openSubmenu(setting, focusOption = false) {
    const definitions = {
      model: { title: "Model", options: state.modelCatalog, selected: selectedRunModel() },
      effort: { title: "Effort", options: modelEffortOptions(state.config.modelId ?? state.config.model), selected: state.config.effort },
      speed: { title: "Speed", options: SPEED_OPTIONS, selected: state.config.speed },
    };
    const definition = definitions[setting];
    if (!definition) return;
    state.activeSubmenu = setting;
    elements.submenuTitle.textContent = definition.title;
    elements.submenuOptions.replaceChildren();
    definition.options.forEach((option) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = `submenu-option${option === definition.selected ? " selected" : ""}`;
      button.setAttribute("role", "menuitemradio");
      button.setAttribute("aria-checked", String(option === definition.selected));
      const label = typeof option === "string" ? option : option.label;
      button.dataset.value = label;
      button.textContent = label;
      button.addEventListener("click", () => selectSetting(setting, option));
      button.addEventListener("keydown", handleSubmenuKeydown);
      elements.submenuOptions.append(button);
    });
    elements.settingSubmenu.hidden = false;
    $$(".setting-row", elements.modelPopover).forEach((row) => {
      const open = row.dataset.setting === setting;
      row.classList.toggle("open", open);
      row.setAttribute("aria-expanded", String(open));
    });
    if (focusOption) {
      requestAnimationFrame(() => ($(".submenu-option.selected", elements.settingSubmenu) || $(".submenu-option", elements.settingSubmenu))?.focus());
    }
  }

  function selectSetting(setting, value) {
    if (setting === "model") {
      const model = state.modelCatalog.find((entry) => (
        (entry.provider ?? "codex") === (value.provider ?? "codex")
        && (entry.id === value.id || (value.id === value.label && entry.label === value.label))
      ));
      if (!model) {
        openSubmenu("model", true);
        return;
      }
      state.savedModelPreference = true;
      setRunModel(model);
    }
    if (setting === "effort" && modelEffortOptions(state.config.modelId ?? state.config.model).includes(value)) {
      state.config.effort = value;
    }
    if (setting === "speed" && SPEED_OPTIONS.includes(value)) state.config.speed = value;
    updateConfigLabels();
    storeConfig();
    toggleModelPopover(false);
    elements.modelTrigger.focus();
  }

  function resetSettings() {
    state.config = { ...DEFAULT_CONFIG };
    state.savedModelPreference = false;
    fitConfigToModelCatalog();
    updateConfigLabels();
    storeConfig();
    toggleModelPopover(false);
    showToast("模型设置已恢复默认值。", "success");
    elements.modelTrigger.focus();
  }

  function moveFocusWithin(items, current, direction) {
    if (!items.length) return;
    const currentIndex = Math.max(0, items.indexOf(current));
    const nextIndex = (currentIndex + direction + items.length) % items.length;
    items[nextIndex].focus();
  }

  function handleMainMenuKeydown(event) {
    const items = $$(".setting-row, .reset-setting", elements.modelPopover).filter((node) => !node.hidden);
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      moveFocusWithin(items, event.currentTarget, event.key === "ArrowDown" ? 1 : -1);
    } else if (event.key === "Home" || event.key === "End") {
      event.preventDefault();
      items[event.key === "Home" ? 0 : items.length - 1]?.focus();
    } else if (event.key === "ArrowRight" && event.currentTarget.dataset.setting) {
      event.preventDefault();
      openSubmenu(event.currentTarget.dataset.setting, true);
    } else if (event.key === "Escape" || event.key === "ArrowLeft") {
      event.preventDefault();
      toggleModelPopover(false);
      elements.modelTrigger.focus();
    }
  }

  function handleSubmenuKeydown(event) {
    const items = $$(".submenu-option", elements.settingSubmenu);
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      moveFocusWithin(items, event.currentTarget, event.key === "ArrowDown" ? 1 : -1);
    } else if (event.key === "Home" || event.key === "End") {
      event.preventDefault();
      items[event.key === "Home" ? 0 : items.length - 1]?.focus();
    } else if (event.key === "Escape" || event.key === "ArrowLeft") {
      event.preventDefault();
      closeSubmenu(true);
    }
  }

  function normalizeStatus(status) {
    const value = String(status || "idle").toLowerCase().replaceAll("_", "-");
    if (value === "in-progress" || value === "inprogress" || value === "active") return "running";
    if (value === "done") return "completed";
    if (value === "waiting") return "queued";
    return value;
  }

  function statusLabel(status) {
    const normalized = normalizeStatus(status);
    return STATUS_LABELS[normalized] || status || "等待任务";
  }

  function isTaskActive(task = state.currentTask) {
    return Boolean(task && ACTIVE_STATUSES.has(normalizeStatus(task.status)));
  }

  function localizeEventMessage(value) {
    const message = String(value ?? "");
    return EVENT_MESSAGE_LABELS[message] || message;
  }

  function normalizeUsage(raw, resultValue) {
    const source = firstDefined(raw?.usage, raw?.tokenUsage, raw?.token_usage, resultValue?.usage);
    if (!source || typeof source !== "object" || Array.isArray(source)) {
      return { input: 0, cached: 0, output: 0, reasoning: 0, total: 0, reported: false };
    }
    const input = usageNumber(source.input_tokens, source.inputTokens, source.input);
    const cached = usageNumber(source.cached_input_tokens, source.cachedInputTokens, source.cached);
    const output = usageNumber(source.output_tokens, source.outputTokens, source.output);
    const reasoning = usageNumber(source.reasoning_output_tokens, source.reasoningOutputTokens, source.reasoning);
    const reported = [
      "input_tokens", "inputTokens", "input",
      "cached_input_tokens", "cachedInputTokens", "cached",
      "output_tokens", "outputTokens", "output",
      "reasoning_output_tokens", "reasoningOutputTokens", "reasoning",
    ].some((key) => Object.prototype.hasOwnProperty.call(source, key));
    return { input, cached, output, reasoning, total: input + output, reported };
  }

  function normalizeTask(raw) {
    if (!raw || typeof raw !== "object") return null;
    const options = raw.options || raw.config || raw.request || {};
    const project = raw.project || {};
    const resultValue = firstDefined(raw.result, raw.finalResult, raw.final_result, raw.output, raw.answer);
    const result = typeof resultValue === "object" && resultValue
      ? firstDefined(resultValue.markdown, resultValue.content, resultValue.text, resultValue.message, JSON.stringify(resultValue, null, 2))
      : resultValue;
    const fileValue = firstDefined(raw.filesChanged, raw.files_changed, raw.changedFiles, raw.changes);
    const events = asArray(firstDefined(raw.events, raw.timeline, []));
    const storedLogs = asArray(firstDefined(raw.logs, raw.logEntries, raw.log_entries, []));
    const eventLogs = events
      .filter((event) => ["log", "error"].includes(String(event?.type || "").toLowerCase()))
      .map((event) => ({
        ...(event.data && typeof event.data === "object" ? event.data : {}),
        level: event.type,
        timestamp: event.timestamp,
      }));
    return {
      ...raw,
      id: String(firstDefined(raw.id, raw.taskId, raw.task_id, raw.uuid, "")),
      prompt: String(firstDefined(raw.prompt, raw.promptPreview, raw.prompt_preview, raw.instructions, raw.input, raw.title) ?? ""),
      status: normalizeStatus(firstDefined(raw.status, raw.state, "idle")),
      createdAt: firstDefined(raw.createdAt, raw.created_at, raw.timestamp),
      startedAt: firstDefined(raw.startedAt, raw.started_at, raw.createdAt, raw.created_at),
      endedAt: firstDefined(raw.endedAt, raw.ended_at, raw.completedAt, raw.completed_at, raw.updatedAt, raw.updated_at),
      projectPath: String(firstDefined(raw.projectPath, raw.project_path, project.path, options.projectPath) ?? ""),
      projectId: firstDefined(raw.projectId, raw.project_id, project.id, options.projectId),
      projectless: raw.projectless === true || project.projectless === true,
      credentialId: String(firstDefined(raw.credentialId, raw.credential_id) ?? ""),
      model: String(firstDefined(raw.modelLabel, raw.model_label, raw.model, options.modelLabel, options.model, DEFAULT_CONFIG.model)),
      effort: String(firstDefined(raw.effortLabel, raw.effort_label, raw.effort, options.effort, DEFAULT_CONFIG.effort)),
      speed: String(firstDefined(raw.speedLabel, raw.speed_label, raw.speed, options.speed, DEFAULT_CONFIG.speed)),
      result: result == null ? "" : String(result),
      logs: storedLogs.length ? storedLogs : eventLogs,
      steps: asArray(firstDefined(raw.steps, events)),
      filesChanged: Array.isArray(fileValue) ? fileValue.length : Number(fileValue || 0),
      error: firstDefined(raw.error?.message, raw.error, raw.failureReason, raw.failure_reason),
      usage: normalizeUsage(raw, resultValue),
    };
  }

  function taskTitle(task) {
    const text = String(task?.prompt || task?.title || "未命名任务").trim().replace(/\s+/g, " ");
    return text.length > 48 ? `${text.slice(0, 48)}…` : text || "未命名任务";
  }

  function formatRelativeTime(value) {
    const date = value ? new Date(value) : null;
    const english = state.language !== "zh";
    if (!date || Number.isNaN(date.getTime())) return english ? "Just now" : "刚刚";
    const seconds = Math.round((Date.now() - date.getTime()) / 1_000);
    if (seconds < 45) return english ? "Just now" : "刚刚";
    if (seconds < 3_600) {
      const minutes = Math.max(1, Math.floor(seconds / 60));
      return english ? `${minutes} min ago` : `${minutes} 分钟前`;
    }
    if (seconds < 86_400) {
      const hours = Math.floor(seconds / 3_600);
      return english ? `${hours} hr ago` : `${hours} 小时前`;
    }
    if (seconds < 604_800) {
      const days = Math.floor(seconds / 86_400);
      return english ? `${days} ${days === 1 ? "day" : "days"} ago` : `${days} 天前`;
    }
    return new Intl.DateTimeFormat(activeLocale(), { month: "numeric", day: "numeric" }).format(date);
  }

  function formatClock(value = Date.now()) {
    const date = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(date.getTime())) return "--:--:--";
    return new Intl.DateTimeFormat(activeLocale(), {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    }).format(date);
  }

  function formatElapsed(milliseconds) {
    const totalSeconds = Math.max(0, Math.floor(Number(milliseconds || 0) / 1_000));
    const hours = Math.floor(totalSeconds / 3_600);
    const minutes = Math.floor((totalSeconds % 3_600) / 60);
    const seconds = totalSeconds % 60;
    return hours > 0
      ? `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`
      : `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
  }

  function formatTokenCount(value) {
    return new Intl.NumberFormat(activeLocale(), { maximumFractionDigits: 0 }).format(Math.max(0, Number(value) || 0));
  }

  function percentage(value, total) {
    if (!total) return 0;
    return Math.max(0, Math.min(100, Math.round((Number(value) / Number(total)) * 100)));
  }

  function gatewayKeyById(id) {
    return state.apiKeys.find((key) => key.id === id) || null;
  }

  function apiTasksForCurrentFilter() {
    return state.tasks.filter((task) => (
      task.credentialId
      && (state.gatewayKeyFilter === "all" || task.credentialId === state.gatewayKeyFilter)
    ));
  }

  function gatewayUsageForCurrentFilter(keyFilter = state.gatewayKeyFilter) {
    const summary = state.usageSummary || emptyUsageSummary();
    if (keyFilter !== "all") {
      return summary.credentials.get(keyFilter) || normalizedUsageAggregate();
    }
    return [...summary.credentials.values()].reduce((total, record) => ({
      tasks: total.tasks + record.tasks,
      input: total.input + record.input,
      cached: total.cached + record.cached,
      output: total.output + record.output,
      reasoning: total.reasoning + record.reasoning,
      total: total.total + record.total,
    }), normalizedUsageAggregate());
  }

  function taskLatency(task) {
    const started = new Date(task.startedAt || task.createdAt || 0).getTime();
    const ended = new Date(task.endedAt || task.completedAt || task.updatedAt || 0).getTime();
    return Number.isFinite(started) && Number.isFinite(ended) && started > 0 && ended >= started
      ? ended - started
      : 0;
  }

  function formatGatewayLatency(milliseconds) {
    const value = Math.max(0, Number(milliseconds) || 0);
    if (!value) return "—";
    if (value < 1_000) return `${Math.round(value)} ms`;
    if (value < 60_000) return `${(value / 1_000).toFixed(value < 10_000 ? 1 : 0)} s`;
    return formatElapsed(value);
  }

  function taskTokenLabel(task) {
    if (task?.usage?.reported) return `${formatTokenCount(task.usage.total)} Token`;
    return isTaskActive(task) ? "Token 统计中" : "0 Token";
  }

  function updateGatewayKeyFilter() {
    if (!elements.gatewayKeyFilter) return;
    const selected = state.gatewayKeyFilter;
    elements.gatewayKeyFilter.replaceChildren();
    const all = document.createElement("option");
    all.value = "all";
    all.textContent = "全部 API Key";
    elements.gatewayKeyFilter.append(all);
    state.apiKeys.forEach((key) => {
      const option = document.createElement("option");
      option.value = key.id;
      option.textContent = key.name || key.preset?.modelLabel || "未命名密钥";
      elements.gatewayKeyFilter.append(option);
    });
    state.gatewayKeyFilter = selected === "all" || state.apiKeys.some((key) => key.id === selected)
      ? selected
      : "all";
    elements.gatewayKeyFilter.value = state.gatewayKeyFilter;
  }

  function renderGatewayCalls(tasks) {
    elements.gatewayCallList.replaceChildren();
    if (!tasks.length) {
      const empty = document.createElement("div");
      empty.className = "gateway-call-empty";
      empty.innerHTML = "<strong>等待 API 调用</strong><span>其他程序使用 Gateway Key 后，请求会显示在这里。</span>";
      elements.gatewayCallList.append(empty);
      return;
    }

    tasks.slice(0, 16).forEach((task) => {
      const key = gatewayKeyById(task.credentialId);
      const status = normalizeStatus(task.status);
      const row = document.createElement("button");
      row.type = "button";
      row.className = `gateway-call-row ${status}`;
      row.setAttribute("aria-label", `打开任务：${taskTitle(task)}`);

      const statusNode = document.createElement("span");
      statusNode.className = `gateway-call-status ${status}`;
      statusNode.setAttribute("aria-hidden", "true");

      const identity = document.createElement("span");
      identity.className = "gateway-call-identity";
      const title = document.createElement("strong");
      title.textContent = taskTitle(task);
      const meta = document.createElement("small");
      const projectLabel = task.projectless
        ? "无项目"
        : String(task.projectPath || "项目").split(/[\\/]/).filter(Boolean).at(-1) || "项目";
      meta.textContent = `${key?.name || "已删除的 Key"} · ${displayModelName(task.model)} · ${projectLabel}`;
      identity.append(title, meta);

      const metrics = document.createElement("span");
      metrics.className = "gateway-call-metrics";
      const latency = document.createElement("strong");
      latency.textContent = isTaskActive(task) ? statusLabel(status) : formatGatewayLatency(taskLatency(task));
      const tokens = document.createElement("small");
      tokens.textContent = `${formatTokenCount(task.usage?.total || 0)} Token · ${formatRelativeTime(task.createdAt || task.startedAt)}`;
      metrics.append(latency, tokens);

      row.append(statusNode, identity, metrics);
      row.addEventListener("click", () => void loadTask(task.id));
      elements.gatewayCallList.append(row);
    });
  }

  function renderGatewayMonitor() {
    if (!elements.gatewayDashboard) return;
    renderDesktopOverview();
    updateGatewayKeyFilter();
    const tasks = apiTasksForCurrentFilter();
    const usage = gatewayUsageForCurrentFilter();
    const finished = tasks.filter((task) => FINISHED_STATUSES.has(normalizeStatus(task.status)));
    const succeeded = finished.filter((task) => ["completed", "succeeded", "success"].includes(normalizeStatus(task.status)));
    const latencies = finished.map(taskLatency).filter((value) => value > 0);
    const active = tasks.filter((task) => isTaskActive(task)).length;
    const selectedKey = state.gatewayKeyFilter === "all" ? null : gatewayKeyById(state.gatewayKeyFilter);
    const lastTask = tasks[0] || null;

    elements.gatewayActiveTasks.textContent = formatTokenCount(active);
    elements.gatewayActiveConnections.textContent = formatTokenCount(state.gatewaySnapshot.activeConnections);
    elements.gatewayCallCount.textContent = formatTokenCount(usage.tasks);
    elements.gatewayCallCountNote.textContent = selectedKey?.name || "全部 API Key";
    elements.gatewaySuccessRate.textContent = finished.length ? `${percentage(succeeded.length, finished.length)}%` : "—";
    elements.gatewayAverageLatency.textContent = latencies.length
      ? formatGatewayLatency(latencies.reduce((sum, value) => sum + value, 0) / latencies.length)
      : "—";
    elements.gatewayTokenCount.textContent = formatTokenCount(usage.total);

    elements.gatewayFocusTitle.textContent = selectedKey?.name || "全部 API Key";
    elements.gatewayFocusDescription.textContent = selectedKey
      ? selectedKey.maskedKey || "ccc_live_••••"
      : "汇总所有外部程序调用，不包含本地 API 测试台任务。";
    elements.gatewayFocusToken.textContent = formatTokenCount(usage.total);
    elements.gatewayFocusModel.textContent = selectedKey?.preset?.modelLabel || selectedKey?.preset?.model || "多个模型";
    elements.gatewayFocusPermission.textContent = selectedKey
      ? permissionDisplay(selectedKey.preset?.permission)
      : "按 Key 配置";
    elements.gatewayFocusLastCall.textContent = lastTask
      ? formatRelativeTime(lastTask.createdAt || lastTask.startedAt)
      : "暂无";
    elements.gatewayFocusLastStatus.textContent = lastTask
      ? statusLabel(lastTask.status)
      : "等待调用";

    renderGatewayCalls(tasks);
  }

  function formatUsageStart(value) {
    const date = value ? new Date(value) : null;
    if (!date || Number.isNaN(date.getTime())) return "等待统计数据";
    return `累计自 ${new Intl.DateTimeFormat(activeLocale(), {
      month: "numeric",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(date)}`;
  }

  function renderUsageModels(summary) {
    elements.usageModelList.replaceChildren();
    const models = [...summary.models.values()]
      .filter((item) => item.tasks > 0 || item.tokens > 0)
      .sort((left, right) => (
        right.tokens - left.tokens
        || right.tasks - left.tasks
        || left.model.localeCompare(right.model, activeLocale())
      ));
    if (!models.length) {
      const empty = document.createElement("div");
      empty.className = "usage-empty";
      empty.textContent = "运行任务后显示模型分布";
      elements.usageModelList.append(empty);
      return;
    }
    const maximum = Math.max(...models.map((item) => item.tokens), 1);
    models.forEach((item, index) => {
      const row = document.createElement("div");
      row.className = "usage-model-row";
      const label = document.createElement("div");
      label.innerHTML = `<span>${index + 1}</span><div><strong>${escapeHtml(item.model)}</strong><small>${item.tasks} 个累计任务</small></div>`;
      const amount = document.createElement("code");
      amount.textContent = formatTokenCount(item.tokens);
      const track = document.createElement("i");
      const fill = document.createElement("b");
      fill.style.width = item.tokens > 0
        ? `${Math.max(4, percentage(item.tokens, maximum))}%`
        : "0%";
      track.append(fill);
      row.append(label, amount, track);
      elements.usageModelList.append(row);
    });
  }

  function renderUsageDashboard() {
    const summary = state.usageSummary || emptyUsageSummary();
    elements.usageTotalTokens.textContent = formatTokenCount(summary.total);
    elements.usageCoverage.textContent = `${summary.reported} 个任务含 Token 数据`;
    elements.usageTaskCount.textContent = formatTokenCount(summary.tasks);
    elements.usageActiveCount.textContent = `${summary.active} 个运行中`;
    elements.usageSuccessRate.textContent = summary.finished
      ? `${percentage(summary.succeeded, summary.finished)}%`
      : "—";
    elements.usageInputTokens.textContent = formatTokenCount(summary.input);
    elements.usageOutputTokens.textContent = formatTokenCount(summary.output);
    elements.usageCachedTokens.textContent = formatTokenCount(summary.cached);
    elements.usageReasoningTokens.textContent = formatTokenCount(summary.reasoning);

    const inputShare = percentage(summary.input, summary.total);
    const outputShare = percentage(summary.output, summary.total);
    const cachedShare = percentage(summary.cached, summary.input);
    const reasoningShare = percentage(summary.reasoning, summary.output);
    elements.usageInputShare.textContent = `${inputShare}%`;
    elements.usageOutputShare.textContent = `${outputShare}%`;
    elements.usageCachedShare.textContent = `${cachedShare}%`;
    elements.usageReasoningShare.textContent = `${reasoningShare}%`;
    elements.usageInputBar.style.width = `${inputShare}%`;
    elements.usageOutputBar.style.width = `${outputShare}%`;
    elements.usageCachedBar.style.width = `${cachedShare}%`;
    elements.usageReasoningBar.style.width = `${reasoningShare}%`;
    elements.usageUpdatedAt.textContent = formatUsageStart(summary.resetAt);
    renderUsageModels(summary);
    renderGatewayMonitor();
  }

  function updateElapsed() {
    if (!state.startedAt) {
      elements.elapsedMetric.textContent = "00:00";
      return;
    }
    const start = new Date(state.startedAt).getTime();
    const end = state.endedAt ? new Date(state.endedAt).getTime() : Date.now();
    elements.elapsedMetric.textContent = formatElapsed(Math.max(0, end - start));
  }

  function startElapsedTimer() {
    if (state.elapsedTimer) clearInterval(state.elapsedTimer);
    updateElapsed();
    if (isTaskActive()) state.elapsedTimer = window.setInterval(updateElapsed, 1_000);
  }

  function stopElapsedTimer() {
    if (state.elapsedTimer) clearInterval(state.elapsedTimer);
    state.elapsedTimer = null;
    updateElapsed();
  }

  function setStatus(status, taskPatch = {}) {
    const normalized = normalizeStatus(status);
    if (state.currentTask) state.currentTask = { ...state.currentTask, ...taskPatch, status: normalized };
    elements.statusPill.className = `status-pill ${normalized}`;
    $("b", elements.statusPill).textContent = statusLabel(normalized);
    const active = ACTIVE_STATUSES.has(normalized);
    elements.runButton.classList.toggle("running", active);
    elements.runButton.setAttribute("aria-label", active ? "取消当前任务" : "运行任务");
    if (FINISHED_STATUSES.has(normalized)) {
      state.endedAt = firstDefined(taskPatch.endedAt, state.currentTask?.endedAt, new Date().toISOString());
      stopElapsedTimer();
      closeTaskStreams();
    } else if (active && !state.elapsedTimer) {
      startElapsedTimer();
    }
    if (state.currentTask) upsertTask(state.currentTask, false);
    syncImageControls();
  }

  function renderHistory() {
    renderUsageDashboard();
    elements.historyList.replaceChildren();
    if (!state.tasks.length) {
      const empty = document.createElement("div");
      empty.className = "history-empty";
      empty.innerHTML = "<strong>还没有历史任务</strong><span>运行第一个任务后，它会保留在这里。</span>";
      elements.historyList.append(empty);
      return;
    }
    state.tasks.slice(0, 60).forEach((task) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = `history-item${state.currentTask?.id === task.id ? " active" : ""}`;
      button.dataset.taskId = task.id;
      button.setAttribute("aria-label", `打开任务：${taskTitle(task)}`);
      const status = normalizeStatus(task.status);
      const source = task.credentialId
        ? (gatewayKeyById(task.credentialId)?.name || translateLocalized("外部 API"))
        : translateLocalized("API 测试台");
      button.innerHTML = `
        <span class="history-status ${escapeAttribute(status)}" aria-hidden="true"></span>
        <span class="history-content"><strong data-i18n-ignore>${escapeHtml(taskTitle(task))}</strong><small>${escapeHtml(source)} · ${escapeHtml(taskTokenLabel(task))}</small></span>
        <span class="history-time">${escapeHtml(formatRelativeTime(task.createdAt || task.startedAt))}</span>`;
      button.addEventListener("click", () => loadTask(task.id));
      elements.historyList.append(button);
    });
  }

  function upsertTask(rawTask, rerender = true) {
    const task = normalizeTask(rawTask);
    if (!task?.id) return;
    const index = state.tasks.findIndex((item) => item.id === task.id);
    if (index >= 0) state.tasks[index] = { ...state.tasks[index], ...task };
    else state.tasks.unshift(task);
    state.tasks.sort((a, b) => new Date(b.createdAt || b.startedAt || 0) - new Date(a.createdAt || a.startedAt || 0));
    if (rerender) renderHistory();
    else renderUsageDashboard();
  }

  function normalizeLogEntry(entry) {
    if (typeof entry === "string") return { message: entry, level: "info", timestamp: new Date().toISOString() };
    const source = entry && typeof entry === "object" ? entry : {};
    return {
      message: String(firstDefined(source.message, source.text, source.content, source.output, source.command, source.detail) ?? ""),
      level: String(firstDefined(source.level, source.severity, source.kind, source.type, "info")).toLowerCase(),
      timestamp: firstDefined(source.timestamp, source.time, source.createdAt, source.created_at, new Date().toISOString()),
    };
  }

  function normalizeLogLevel(level) {
    const value = String(level || "info").toLowerCase();
    if (value.includes("err") || value === "stderr") return "error";
    if (value.includes("warn")) return "warn";
    if (value.includes("success") || value.includes("complete") || value === "stdout") return value === "stdout" ? "info" : "success";
    if (value.includes("command") || value.includes("tool") || value.includes("exec")) return "command";
    return "info";
  }

  function appendLog(entry, options = {}) {
    const normalized = normalizeLogEntry(entry);
    if (!normalized.message.trim()) return;
    const level = normalizeLogLevel(normalized.level);
    const key = options.key || `${normalized.timestamp}|${level}|${normalized.message}`;
    if (state.logs.some((item) => item.key === key)) return;
    state.logs.push({ ...normalized, level, key });
    if (state.logs.length > 1_000) state.logs.splice(0, state.logs.length - 1_000);
    renderLogLine(state.logs.at(-1));
    elements.logCount.textContent = `${state.logs.length} 条日志`;
  }

  function logSymbol(level) {
    return { error: "×", warn: "!", success: "✓", command: "$", info: "›" }[level] || "›";
  }

  function renderLogLine(entry) {
    elements.terminalEmpty?.remove();
    const line = document.createElement("div");
    line.className = `log-line ${entry.level}`;
    const time = document.createElement("span");
    time.className = "log-time";
    time.textContent = formatClock(entry.timestamp);
    const symbol = document.createElement("span");
    symbol.className = "log-symbol";
    symbol.textContent = logSymbol(entry.level);
    const message = document.createElement("span");
    message.className = "log-message";
    message.textContent = entry.message;
    line.append(time, symbol, message);
    elements.terminal.append(line);
    if (elements.autoScroll.checked) elements.terminal.scrollTop = elements.terminal.scrollHeight;
  }

  function renderAllLogs() {
    elements.terminal.replaceChildren();
    if (!state.logs.length) {
      const empty = document.createElement("div");
      empty.className = "terminal-empty";
      empty.id = "terminalEmpty";
      empty.innerHTML = '<span class="terminal-logo">›_</span><strong>日志流已就绪</strong><p>运行任务后，命令、工具调用和执行反馈将在这里实时出现。</p>';
      elements.terminal.append(empty);
      elements.terminalEmpty = empty;
    } else {
      state.logs.forEach(renderLogLine);
    }
    elements.logCount.textContent = `${state.logs.length} 条日志`;
  }

  function clearLogs() {
    state.logs = [];
    renderAllLogs();
  }

  function normalizeStep(step, index = 0) {
    if (typeof step === "string") {
      return { id: `step-${index}-${step}`, title: step, description: "", status: "completed", timestamp: null };
    }
    const source = step && typeof step === "object" ? step : {};
    const data = source.data && typeof source.data === "object" ? source.data : {};
    const type = String(firstDefined(source.type, source.kind, "step")).toLowerCase();
    const eventStatus = normalizeStatus(firstDefined(
      data.status,
      source.status,
      type === "error" ? "failed" : type === "done" ? "completed" : "completed",
    ));
    const fallbackTitle = type === "status"
      ? statusLabel(eventStatus)
      : type === "error" ? "执行失败"
        : type === "done" ? "任务结束"
          : type === "log" ? "运行日志" : type === "step" ? "执行步骤" : type;
    return {
      id: String(firstDefined(source.id, source.stepId, source.step_id, `${index}-${source.timestamp || Date.now()}`)),
      title: String(firstDefined(source.title, source.name, source.label, fallbackTitle, `步骤 ${index + 1}`)),
      description: localizeEventMessage(firstDefined(source.description, data.message, data.text, source.detail, source.text, source.content)),
      status: eventStatus,
      timestamp: firstDefined(source.timestamp, data.timestamp, source.time, source.startedAt, source.started_at),
    };
  }

  function addStep(rawStep) {
    const step = normalizeStep(rawStep, state.steps.length);
    const existing = state.steps.findIndex((item) => item.id === step.id);
    if (existing >= 0) state.steps[existing] = { ...state.steps[existing], ...step };
    else state.steps.push(step);
    if (state.steps.length > 120) state.steps.splice(0, state.steps.length - 120);
    renderTimeline();
  }

  function renderTimeline() {
    elements.timeline.replaceChildren();
    if (!state.steps.length) {
      const item = document.createElement("li");
      item.className = "timeline-empty";
      item.innerHTML = '<span class="timeline-node"></span><div><strong>等待开始</strong><p>提交任务后，Codex 的执行步骤会显示在这里。</p></div>';
      elements.timeline.append(item);
    } else {
      state.steps.forEach((step) => {
        const item = document.createElement("li");
        item.className = step.status;
        item.innerHTML = `<span class="timeline-node" aria-hidden="true"></span><div><strong>${escapeHtml(step.title)}</strong>${step.description ? `<p>${escapeHtml(step.description)}</p>` : ""}</div>${step.timestamp ? `<time>${escapeHtml(formatClock(step.timestamp))}</time>` : ""}`;
        elements.timeline.append(item);
      });
      elements.timeline.scrollTop = elements.timeline.scrollHeight;
    }
    elements.stepsMetric.textContent = String(state.steps.length);
    elements.stepsCaption.textContent = state.steps.length ? `${state.steps.filter((item) => ["completed", "success", "succeeded"].includes(item.status)).length} 个已完成` : "尚未开始";
  }

  function setResult(markdown, append = false) {
    const next = String(markdown ?? "");
    state.result = append ? `${state.result}${next}` : next;
    if (!state.result.trim()) {
      elements.resultContent.className = "result-content empty";
      elements.resultContent.innerHTML = '<div class="result-placeholder"><span aria-hidden="true"><svg viewBox="0 0 28 28"><path d="M6 3.5h11l5 5v16H6v-21Z"></path><path d="M17 3.5v5h5M10 13h8M10 17h8M10 21h5"></path></svg></span><strong>结果将在任务完成后呈现</strong><p>支持 Markdown 标题、列表、引用和代码块。</p></div>';
      elements.copyResult.disabled = true;
      return;
    }
    elements.resultContent.className = "result-content";
    elements.resultContent.innerHTML = `<article class="markdown-body">${markdownToHtml(state.result)}</article>`;
    elements.copyResult.disabled = false;
  }

  function resetTaskView() {
    closeTaskStreams();
    state.currentTask = null;
    state.logs = [];
    state.steps = [];
    state.result = "";
    state.startedAt = null;
    state.endedAt = null;
    stopElapsedTimer();
    elements.taskIdLabel.textContent = "尚无任务";
    elements.filesMetric.textContent = "0";
    elements.stepsMetric.textContent = "0";
    elements.stepsCaption.textContent = "尚未开始";
    setStatus("idle");
    renderAllLogs();
    renderTimeline();
    setResult("");
    renderGatewayMonitor();
    updateConfigLabels();
    renderHistory();
  }

  function populateTaskView(rawTask) {
    const task = normalizeTask(rawTask);
    if (!task?.id) return;
    state.currentTask = task;
    state.logs = task.logs.map((entry, index) => ({ ...normalizeLogEntry(entry), key: `stored-${index}` }));
    state.logs = state.logs.map((entry) => ({ ...entry, level: normalizeLogLevel(entry.level) }));
    state.steps = task.steps.map(normalizeStep);
    state.result = task.result;
    state.startedAt = task.startedAt || task.createdAt || new Date().toISOString();
    state.endedAt = FINISHED_STATUSES.has(task.status) ? task.endedAt : null;
    elements.taskIdLabel.textContent = task.id ? `#${task.id.slice(0, 12)}` : "尚无任务";
    elements.filesMetric.textContent = String(task.filesChanged || 0);
    elements.modelMetric.textContent = displayModelName(task.model);
    elements.effortMetric.textContent = `${capitalize(task.effort)} effort`;
    setStatus(task.status, task);
    renderAllLogs();
    renderTimeline();
    setResult(task.result);
    upsertTask(task);
    startElapsedTimer();
    if (isTaskActive(task)) subscribeToTask(task.id);
  }

  function displayModelName(model) {
    const value = String(model || "");
    for (const [label, id] of state.modelIds.entries()) {
      if (id === value) return label;
    }
    return value || DEFAULT_CONFIG.model;
  }

  function capitalize(value) {
    const text = String(value || "");
    return text ? text.charAt(0).toUpperCase() + text.slice(1) : "";
  }

  async function loadHistory({ quiet = false } = {}) {
    elements.refreshHistory.disabled = true;
    try {
      const payload = await apiFetch("/tasks?limit=200", { silent: quiet });
      const tasks = extractList(payload, ["tasks", "history", "results"])
        .map(normalizeTask)
        .filter((task) => task?.id);
      state.tasks = tasks.sort((a, b) => new Date(b.createdAt || b.startedAt || 0) - new Date(a.createdAt || a.startedAt || 0));
      renderHistory();
      if (state.apiKeys.length) renderApiKeys();
    } catch (error) {
      if (!quiet) showToast(error.message || "无法加载任务历史。", "error");
      if (!state.tasks.length) renderHistory();
    } finally {
      elements.refreshHistory.disabled = false;
    }
  }

  async function loadUsageDashboard({ quiet = false } = {}) {
    elements.refreshUsageDashboard.disabled = true;
    try {
      const payload = await apiFetch("/usage", { silent: quiet, timeout: 8_000 });
      state.usageSummary = normalizeUsageSnapshot(payload);
      renderUsageDashboard();
      if (state.apiKeys.length) renderApiKeys();
    } catch (error) {
      if (!quiet) showToast(error.message || "无法读取累计用量。", "error");
      if (!state.usageSummary) renderUsageDashboard();
    } finally {
      elements.refreshUsageDashboard.disabled = false;
    }
  }

  async function resetUsageStatistics(button = elements.resetUsageDashboard) {
    if (button.dataset.confirm !== "true") {
      button.dataset.confirm = "true";
      button.classList.add("armed");
      button.textContent = "再次确认";
      window.setTimeout(() => {
        if (!button.isConnected || button.disabled) return;
        button.dataset.confirm = "false";
        button.classList.remove("armed");
        button.textContent = "Reset";
      }, 4_000);
      return;
    }
    button.disabled = true;
    try {
      const payload = await apiFetch("/usage/reset", { method: "POST", body: "{}" });
      state.usageSummary = normalizeUsageSnapshot(payload);
      renderUsageDashboard();
      renderApiKeys();
      showToast("累计用量已重置，将从下一项新任务开始统计。", "success", 5_000);
    } catch (error) {
      showToast(error.message || "用量重置失败。", "error", 6_000);
    } finally {
      button.disabled = false;
      button.dataset.confirm = "false";
      button.classList.remove("armed");
      button.textContent = "Reset";
    }
  }

  async function loadTask(taskId) {
    if (!taskId) return;
    closeSidebar();
    showApiTestBench();
    const cached = state.tasks.find((task) => task.id === taskId);
    if (cached) populateTaskView(cached);
    try {
      const payload = await apiFetch(`/tasks/${encodeURIComponent(taskId)}`);
      const task = extractTask(payload);
      if (!task) throw new Error("任务数据格式无效。");
      populateTaskView(task);
    } catch (error) {
      showToast(error.message || "无法读取任务详情。", "error");
    }
  }

  function normalizeProject(value) {
    if (typeof value === "string") return { path: value, name: value.split(/[\\/]/).filter(Boolean).at(-1) || value };
    if (!value || typeof value !== "object") return null;
    const source = unwrapPayload(value);
    const project = source?.project || source;
    const path = firstDefined(project?.path, project?.projectPath, project?.project_path, project?.directory);
    if (!path) return null;
    return {
      ...project,
      id: firstDefined(project.id, project.projectId, project.project_id),
      path: String(path),
      name: String(firstDefined(project.name, String(path).split(/[\\/]/).filter(Boolean).at(-1), path)),
    };
  }

  function selectProject(project, source = "desktop") {
    const normalized = normalizeProject(project);
    if (!normalized) return false;
    state.selectedProject = normalized;
    state.projectPathDraft = normalized.path;
    if (!state.projectless) elements.projectPath.value = normalized.path;
    setStoredValue("codex.projectPath", normalized.path);
    elements.projectNote.textContent = source === "browser"
      ? "浏览器仅能提供目录名称；桌面应用可获取完整 Windows 路径"
      : `已选择：${normalized.name}`;
    return true;
  }

  function updateProjectMode({ persist = true } = {}) {
    const projectless = state.projectless === true;
    elements.projectModeProject.classList.toggle("active", !projectless);
    elements.projectModeNone.classList.toggle("active", projectless);
    elements.projectModeProject.setAttribute("aria-pressed", String(!projectless));
    elements.projectModeNone.setAttribute("aria-pressed", String(projectless));
    elements.pathControl.classList.toggle("projectless", projectless);
    elements.projectPath.disabled = projectless;
    elements.pickProjectButton.disabled = projectless;
    elements.projectPath.value = projectless
      ? "无项目 · 隔离临时工作区"
      : state.projectPathDraft;
    elements.projectNote.textContent = projectless
      ? "每次任务使用全新的临时目录，任务结束后自动清理"
      : state.selectedProject?.name
        ? `已选择：${state.selectedProject.name}`
        : "可粘贴 Windows 完整路径，或使用原生目录选择器";
    if (persist) setStoredValue("codex.projectless", String(projectless));
  }

  function setProjectlessMode(projectless) {
    if (state.projectless === Boolean(projectless)) return;
    if (!state.projectless) state.projectPathDraft = elements.projectPath.value.trim();
    state.projectless = Boolean(projectless);
    updateProjectMode();
  }

  async function registerProject(project, { required = false } = {}) {
    if (!project?.path) {
      if (required) throw new Error("请选择有效的项目目录。");
      return null;
    }
    try {
      const payload = await apiFetch("/projects", {
        method: "POST",
        body: JSON.stringify({ path: project.path, name: project.name }),
        timeout: 8_000,
        silent: true,
      });
      const registered = normalizeProject(payload);
      if (!registered) throw new Error("服务未返回有效的项目信息。");
      selectProject(registered, "desktop");
      return registered;
    } catch (error) {
      if (required) {
        throw new Error(error?.message || "无法注册项目目录，请确认路径存在且有权访问。");
      }
      return null;
    }
  }

  async function pickProject() {
    elements.pickProjectButton.disabled = true;
    try {
      if (window.codexDesktop?.pickProject) {
        const result = await window.codexDesktop.pickProject();
        if (result && selectProject(result, "desktop")) {
          await registerProject(state.selectedProject);
          showToast("项目目录已更新。", "success");
        }
        return;
      }

      try {
        const payload = await apiFetch("/projects/select", {
          method: "POST",
          body: "{}",
          timeout: 30_000,
          silent: true,
        });
        if (selectProject(payload, "desktop")) {
          showToast("项目目录已更新。", "success");
          return;
        }
      } catch {
        // A regular browser cannot open the native desktop dialog; use directory input below.
      }
      elements.folderFallback.click();
    } catch (error) {
      showToast(error.message || "无法打开目录选择器。", "error");
    } finally {
      elements.pickProjectButton.disabled = false;
    }
  }

  function handleBrowserFolder(event) {
    const file = event.target.files?.[0];
    if (!file) return;
    const rootName = file.webkitRelativePath?.split("/")[0] || file.name;
    selectProject({ path: rootName, name: rootName }, "browser");
    showToast("浏览器无法读取完整路径；建议在桌面应用中选择项目。", "warning", 6_000);
    event.target.value = "";
  }

  function attachmentMimeType(file) {
    const declared = String(file?.type || "").toLowerCase();
    const extension = String(file?.name || "").split(".").at(-1)?.toLowerCase();
    return declared || IMAGE_MIME_BY_EXTENSION[extension] || "application/octet-stream";
  }

  function attachmentExtension(file) {
    return String(file?.name || "").split(".").at(-1)?.toLowerCase() || "";
  }

  function isImageAttachment(file) {
    return ["image/png", "image/jpeg", "image/webp"].includes(attachmentMimeType(file))
      || Object.hasOwn(IMAGE_MIME_BY_EXTENSION, attachmentExtension(file));
  }

  function attachmentKind(file) {
    const extension = attachmentExtension(file);
    if (isImageAttachment(file)) return "IMG";
    if (extension === "pdf") return "PDF";
    if (["doc", "docx", "odt", "rtf"].includes(extension)) return "DOC";
    if (["xls", "xlsx", "ods", "csv", "tsv"].includes(extension)) return "SHEET";
    if (["ppt", "pptx", "odp"].includes(extension)) return "SLIDE";
    if (["zip", "7z", "rar", "tar", "gz", "tgz", "bz2", "xz"].includes(extension)) return "ZIP";
    if (["txt", "md", "json", "xml", "yaml", "yml", "toml", "log"].includes(extension)) return "TEXT";
    return extension ? extension.slice(0, 6).toUpperCase() : "FILE";
  }

  function formatImageSize(bytes) {
    const value = Math.max(0, Number(bytes) || 0);
    if (value < 1024) return `${value} B`;
    if (value < 1024 * 1024) return `${Math.ceil(value / 1024)} KB`;
    return `${(value / (1024 * 1024)).toFixed(1)} MB`;
  }

  function syncImageControls() {
    const count = state.selectedImages.length;
    const maximum = state.fileLimits.maxFiles || DEFAULT_FILE_LIMITS.maxFiles;
    const imageCount = state.selectedImages.filter((entry) => isImageAttachment(entry.file)).length;
    const maximumImages = state.fileLimits.maxImages || DEFAULT_FILE_LIMITS.maxImages;
    elements.imageCount.textContent = `${count} / ${maximum}`;
    elements.imageAttachmentTray.hidden = count === 0;
    elements.promptShell.classList.toggle("has-images", count > 0);
    const locked = state.runRequestPending || isTaskActive();
    elements.addImagesButton.disabled = locked || count >= maximum || imageCount >= maximumImages;
    elements.addFilesButton.disabled = locked || count >= maximum;
    elements.imageInput.disabled = locked || count >= maximum || imageCount >= maximumImages;
    elements.fileInput.disabled = locked || count >= maximum;
    $$(".image-remove-button", elements.imageAttachmentTray).forEach((button) => {
      button.disabled = locked;
    });
  }

  function renderSelectedImages() {
    elements.imageAttachmentTray.replaceChildren();
    state.selectedImages.forEach((entry) => {
      const card = document.createElement("article");
      card.className = "image-attachment";

      let preview;
      if (entry.previewUrl) {
        preview = document.createElement("img");
        preview.src = entry.previewUrl;
        preview.alt = "";
      } else {
        preview = document.createElement("span");
        preview.className = "attachment-file-icon";
        preview.textContent = attachmentKind(entry.file);
        preview.setAttribute("aria-hidden", "true");
      }

      const info = document.createElement("div");
      info.className = "image-attachment-info";
      const name = document.createElement("strong");
      name.textContent = entry.file.name;
      name.title = entry.file.name;
      const size = document.createElement("small");
      size.textContent = `${attachmentKind(entry.file)} · ${formatImageSize(entry.file.size)}`;
      info.append(name, size);

      const remove = document.createElement("button");
      remove.className = "image-remove-button";
      remove.type = "button";
      remove.dataset.imageKey = entry.key;
      remove.setAttribute("aria-label", `移除附件：${entry.file.name}`);
      remove.title = "移除附件";
      remove.innerHTML = '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="m6 6 8 8M14 6l-8 8"></path></svg>';
      remove.addEventListener("click", () => removeSelectedImage(entry.key));
      card.append(preview, info, remove);
      elements.imageAttachmentTray.append(card);
    });
    syncImageControls();
  }

  function removeSelectedImage(key) {
    if (state.runRequestPending || isTaskActive()) return;
    const index = state.selectedImages.findIndex((entry) => entry.key === key);
    if (index < 0) return;
    const [removed] = state.selectedImages.splice(index, 1);
    if (removed.previewUrl) URL.revokeObjectURL(removed.previewUrl);
    renderSelectedImages();
  }

  function clearSelectedImages() {
    state.selectedImages.forEach((entry) => {
      if (entry.previewUrl) URL.revokeObjectURL(entry.previewUrl);
    });
    state.selectedImages = [];
    elements.imageInput.value = "";
    elements.fileInput.value = "";
    renderSelectedImages();
  }

  function addSelectedImages(files) {
    if (state.runRequestPending || isTaskActive()) return;
    const maximum = state.fileLimits.maxFiles || DEFAULT_FILE_LIMITS.maxFiles;
    const maximumImages = state.fileLimits.maxImages || DEFAULT_FILE_LIMITS.maxImages;
    const maxBytes = state.fileLimits.maxBytesPerFile || DEFAULT_FILE_LIMITS.maxBytesPerFile;
    const maxTotalBytes = state.fileLimits.maxTotalBytes || DEFAULT_FILE_LIMITS.maxTotalBytes;
    let blocked = false;
    let oversized = false;
    let tooManyImages = false;
    let totalTooLarge = false;
    let added = 0;
    let currentBytes = state.selectedImages.reduce((total, entry) => total + entry.file.size, 0);
    let currentImages = state.selectedImages.filter((entry) => isImageAttachment(entry.file)).length;
    for (const file of [...files]) {
      if (state.selectedImages.length >= maximum) break;
      const extension = attachmentExtension(file);
      if (BLOCKED_ATTACHMENT_EXTENSIONS.has(extension)) {
        blocked = true;
        continue;
      }
      if (file.size > maxBytes) {
        oversized = true;
        continue;
      }
      if (currentBytes + file.size > maxTotalBytes) {
        totalTooLarge = true;
        continue;
      }
      const image = isImageAttachment(file);
      if (image && currentImages >= maximumImages) {
        tooManyImages = true;
        continue;
      }
      const duplicate = state.selectedImages.some((entry) => entry.file.name === file.name
        && entry.file.size === file.size && entry.file.lastModified === file.lastModified);
      if (duplicate) continue;
      state.selectedImages.push({
        key: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
        file,
        mimeType: attachmentMimeType(file),
        previewUrl: image ? URL.createObjectURL(file) : null,
      });
      currentBytes += file.size;
      if (image) currentImages += 1;
      added += 1;
    }
    elements.imageInput.value = "";
    elements.fileInput.value = "";
    renderSelectedImages();
    if (blocked) showToast("不支持上传可执行文件、安装程序、快捷方式或磁盘镜像。", "warning", 6_000);
    else if (oversized) showToast(`附件文件过大。每个文件最大 ${formatImageSize(maxBytes)}。`, "warning");
    else if (totalTooLarge) showToast(`附件总大小不能超过 ${formatImageSize(maxTotalBytes)}。`, "warning");
    else if (tooManyImages) showToast(`图片数量已达到上限。每个任务最多 ${maximumImages} 张。`, "warning");
    else if (added) showToast("附件已添加。创建任务时会安全上传。", "success");
    if (state.selectedImages.length >= maximum && [...files].length > added) {
      showToast(`附件数量已达到上限。每个任务最多 ${maximum} 个。`, "warning");
    }
  }

  async function discardUploadedImages(fileIds) {
    await Promise.allSettled(fileIds.map((id) => apiFetch(`/uploads/files/${encodeURIComponent(id)}`, {
      method: "DELETE",
      silent: true,
      timeout: 5_000,
    })));
  }

  async function uploadSelectedImages() {
    const uploaded = [];
    try {
      for (const [index, entry] of state.selectedImages.entries()) {
        appendLog({
          message: `正在上传任务附件 ${index + 1} / ${state.selectedImages.length} · ${entry.file.name}`,
          level: "info",
        });
        const payload = await apiFetch("/uploads/files", {
          method: "POST",
          headers: {
            "Content-Type": entry.mimeType,
            "X-File-Name": encodeURIComponent(entry.file.name),
          },
          body: entry.file,
          timeout: 45_000,
        });
        const file = payload?.file ?? payload;
        if (!file?.id) throw new Error("附件上传失败。");
        uploaded.push(file);
      }
      return uploaded;
    } catch (error) {
      await discardUploadedImages(uploaded.map((file) => file.id));
      throw error;
    }
  }

  function readPermission() {
    return $("input[name='permission']:checked")?.value || "workspace-write";
  }

  function validateTaskInput() {
    const prompt = elements.taskPrompt.value.trim();
    const projectPath = state.projectless ? "" : elements.projectPath.value.trim();
    if (!prompt) {
      elements.promptShell.classList.remove("invalid");
      requestAnimationFrame(() => elements.promptShell.classList.add("invalid"));
      elements.taskPrompt.focus();
      showToast("请先填写任务描述。", "warning");
      return null;
    }
    if (!state.projectless && !projectPath) {
      elements.projectPath.focus();
      showToast("请选择或填写项目目录。", "warning");
      return null;
    }
    elements.promptShell.classList.remove("invalid");
    return { prompt, projectPath, projectless: state.projectless };
  }

  function buildTaskRequest(input, model) {
    const provider = model.provider ?? "codex";
    const permission = provider === "claude" ? "read-only" : readPermission();
    return {
      prompt: input.prompt,
      projectless: input.projectless === true,
      ...(input.projectless ? {} : {
        projectPath: input.projectPath,
        projectId: state.selectedProject?.id || undefined,
      }),
      provider,
      model: model.id,
      modelLabel: model.label,
      effort: state.config.effort.toLowerCase(),
      effortLabel: state.config.effort,
      speed: provider === "claude" ? "standard" : state.config.speed.toLowerCase(),
      speedLabel: state.config.speed,
      sandboxMode: permission,
      permission,
      approvalPolicy: elements.approvalToggle.checked ? "untrusted" : "never",
    };
  }

  async function startTask() {
    if (state.runRequestPending) return;
    if (isTaskActive()) {
      await cancelTask();
      return;
    }
    const input = validateTaskInput();
    if (!input) return;
    const model = selectedRunModel();
    if (!model) {
      showToast("已选模型暂不可用。请等待模型同步，或在模型菜单中重新选择。", "warning");
      elements.modelTrigger.focus();
      return;
    }
    state.runRequestPending = true;
    elements.runButton.disabled = true;
    syncImageControls();
    clearLogs();
    state.steps = [];
    renderTimeline();
    setResult("");
    elements.filesMetric.textContent = "0";
    addStep({ id: "submitting", title: "提交任务", description: "正在将任务发送到本地 Codex 服务", status: "running", timestamp: new Date().toISOString() });
    appendLog({ message: `正在提交任务 · ${state.config.model} · ${state.config.effort}`, level: "info" });

    let uploadedFileIds = [];
    try {
      const request = buildTaskRequest(input, model);
      if (!input.projectless) {
        const registeredProject = await registerProject({
          path: input.projectPath,
          name: input.projectPath.split(/[\\/]/).filter(Boolean).at(-1),
        }, { required: true });
        request.projectPath = registeredProject.path;
        request.projectId = registeredProject.id ?? undefined;
      }
      const uploadedFiles = await uploadSelectedImages();
      uploadedFileIds = uploadedFiles.map((file) => file.id);
      if (uploadedFileIds.length) request.fileIds = uploadedFileIds;
      const payload = await apiFetch("/tasks", {
        method: "POST",
        body: JSON.stringify(request),
        timeout: 35_000,
      });
      let task = normalizeTask(extractTask(payload));
      if (!task?.id) throw new Error("服务未返回有效的任务 ID。");
      uploadedFileIds = [];
      clearSelectedImages();
      task = {
        ...task,
        prompt: task.prompt || request.prompt,
        projectPath: task.projectPath || request.projectPath || "",
        projectless: request.projectless,
        model: request.modelLabel,
        effort: request.effortLabel,
        speed: request.speedLabel,
        status: ACTIVE_STATUSES.has(task.status) ? task.status : "queued",
      };
      state.currentTask = task;
      state.startedAt = task.startedAt || task.createdAt || new Date().toISOString();
      state.endedAt = null;
      state.steps = [];
      state.logs = [];
      state.result = "";
      elements.taskIdLabel.textContent = `#${task.id.slice(0, 12)}`;
      elements.modelMetric.textContent = state.config.model;
      elements.effortMetric.textContent = `${state.config.effort} effort`;
      addStep({ id: "submitted", title: "任务已提交", description: "等待 Codex 开始处理", status: "completed", timestamp: new Date().toISOString() });
      appendLog({ message: `任务 ${task.id} 已创建 · ${request.projectless ? "无项目临时工作区" : "项目工作区"}`, level: "success" });
      setStatus(task.status, task);
      upsertTask(task);
      subscribeToTask(task.id);
      void loadUsageDashboard({ quiet: true });
      showToast("任务已开始运行。", "success");
    } catch (error) {
      if (uploadedFileIds.length) await discardUploadedImages(uploadedFileIds);
      addStep({ id: "submit-error", title: "提交失败", description: error.message, status: "error", timestamp: new Date().toISOString() });
      appendLog({ message: error.message || "任务提交失败", level: "error" });
      setStatus("error");
      showToast(error.message || "任务提交失败。", "error", 6_000);
    } finally {
      state.runRequestPending = false;
      elements.runButton.disabled = false;
      syncImageControls();
    }
  }

  async function cancelTask() {
    const taskId = state.currentTask?.id;
    if (!taskId || !isTaskActive()) return;
    if (state.runRequestPending) return;
    state.runRequestPending = true;
    elements.runButton.disabled = true;
    setStatus("cancelling");
    appendLog({ message: "正在请求取消任务…", level: "warn" });
    try {
      const payload = await apiFetch(`/tasks/${encodeURIComponent(taskId)}/cancel`, {
        method: "POST",
        body: "{}",
        timeout: 15_000,
      });
      const task = normalizeTask(extractTask(payload));
      if (task?.id) populateTaskView({ ...state.currentTask, ...task });
      else setStatus("cancelled", { endedAt: new Date().toISOString() });
      addStep({ id: `cancel-${Date.now()}`, title: "任务已取消", description: "已停止后续执行", status: "error", timestamp: new Date().toISOString() });
      appendLog({ message: "任务已取消", level: "warn" });
      showToast("已取消当前任务。", "success");
      void loadHistory({ quiet: true });
      void loadUsageDashboard({ quiet: true });
    } catch (error) {
      setStatus("running");
      appendLog({ message: error.message || "取消任务失败", level: "error" });
      showToast(error.message || "取消任务失败。", "error");
    } finally {
      state.runRequestPending = false;
      elements.runButton.disabled = false;
    }
  }

  function eventSignature(event) {
    const data = event?.data || event?.payload || event;
    const nested = event?.event && typeof event.event === "object"
      ? event.event
      : data?.event && typeof data.event === "object" ? data.event : null;
    const type = firstDefined(
      typeof event?.type === "string" ? event.type : undefined,
      typeof event?.event === "string" ? event.event : undefined,
      event?.kind,
      nested?.type,
      "message",
    );
    const explicitId = firstDefined(event?.id, event?.eventId, event?.event_id, data?.id);
    const nestedId = firstDefined(nested?.id, nested?.item?.id, nested?.thread_id, nested?.turn_id);
    const timestamp = firstDefined(event?.timestamp, data?.timestamp, nested?.timestamp, "");
    const message = firstDefined(data?.message, data?.text, data?.status, nested?.message, nested?.item?.text, "");
    let fingerprint = "";
    if (!explicitId && !nestedId && !timestamp && !message) {
      try { fingerprint = JSON.stringify(nested || data).slice(0, 600); } catch { fingerprint = String(nested || data); }
    }
    return `${type}|${explicitId || ""}|${nestedId || ""}|${timestamp}|${message}|${fingerprint}`;
  }

  function rememberEvent(event) {
    const signature = eventSignature(event);
    if (state.eventSignatures.has(signature)) return false;
    state.eventSignatures.set(signature, Date.now());
    if (state.eventSignatures.size > 400) {
      const oldest = [...state.eventSignatures.entries()].sort((a, b) => a[1] - b[1]).slice(0, 100);
      oldest.forEach(([key]) => state.eventSignatures.delete(key));
    }
    return true;
  }

  function extractEventTaskId(event) {
    const data = event?.data || event?.payload || {};
    return String(firstDefined(event?.taskId, event?.task_id, data?.taskId, data?.task_id, data?.task?.id, event?.task?.id, ""));
  }

  function eventData(event) {
    const data = firstDefined(event?.data, event?.payload, event?.detail, event);
    return data && typeof data === "object" ? data : { message: String(data ?? "") };
  }

  function eventMessage(data) {
    const value = firstDefined(data.message, data.text, data.content, data.output, data.delta, data.detail, data.error?.message, data.error);
    if (typeof value === "string") return localizeEventMessage(value);
    if (value && typeof value === "object") return localizeEventMessage(firstDefined(value.text, value.content, value.message, JSON.stringify(value)));
    return "";
  }

  function taskFromEvent(event, data) {
    return normalizeTask(firstDefined(data.task, event.task, data.result?.task, null));
  }

  function inferSdkEventDescription(data) {
    const item = data.item || data.event?.item || data;
    const itemType = String(firstDefined(item.type, data.event?.type, data.type, "")).replaceAll("_", " ");
    const command = firstDefined(item.command, item.tool, item.name);
    const text = firstDefined(item.text, item.message, item.content);
    if (command) return `${itemType || "工具调用"} · ${command}`;
    if (typeof text === "string") return text.length > 140 ? `${text.slice(0, 140)}…` : text;
    return itemType || "Codex 事件";
  }

  function handleRealtimeEvent(rawEvent, source = "stream") {
    if (Array.isArray(rawEvent)) {
      rawEvent.forEach((entry) => handleRealtimeEvent(entry, source));
      return;
    }
    if (!rawEvent || typeof rawEvent !== "object") return;
    if (!rememberEvent(rawEvent)) return;

    const type = String(firstDefined(
      typeof rawEvent.type === "string" ? rawEvent.type : undefined,
      typeof rawEvent.event === "string" ? rawEvent.event : undefined,
      rawEvent.kind,
      "message",
    )).toLowerCase();
    if (["welcome", "connected", "ping", "pong", "subscribed"].includes(type)) return;
    const data = eventData(rawEvent);
    const taskId = extractEventTaskId(rawEvent);
    const activeTaskId = state.currentTask?.id;

    const eventTask = taskFromEvent(rawEvent, data);
    if (eventTask?.id) upsertTask(eventTask);
    if (taskId && activeTaskId && taskId !== activeTaskId) return;
    if (!activeTaskId && taskId) return;

    const nestedEvent = data.event && typeof data.event === "object" ? data.event : null;
    if (nestedEvent && nestedEvent !== rawEvent) {
      handleRealtimeEvent({
        ...nestedEvent,
        taskId: taskId || activeTaskId,
        id: firstDefined(nestedEvent.id, rawEvent.id ? `${rawEvent.id}:${nestedEvent.type || "nested"}` : undefined),
      }, source);
    }

    const flatStatus = firstDefined(data.status, rawEvent.status, eventTask?.status);
    if (flatStatus) setStatus(flatStatus, eventTask || {});
    if (type === "status" && flatStatus) {
      addStep({
        id: rawEvent.id,
        title: statusLabel(flatStatus),
        description: eventMessage(data),
        status: flatStatus,
        timestamp: firstDefined(rawEvent.timestamp, data.timestamp, new Date().toISOString()),
      });
    }

    if (type.includes("created") || type.includes("queued")) {
      setStatus("queued");
    }
    const isLifecycleStart = type === "started"
      || type === "running"
      || type === "task.started"
      || type === "thread.started"
      || type === "turn.started"
      || type.endsWith(".task.started");
    if (isLifecycleStart) {
      setStatus("running", { startedAt: firstDefined(data.startedAt, data.timestamp, rawEvent.timestamp, state.startedAt) });
      addStep({
        id: firstDefined(data.id, rawEvent.id, "codex-started"),
        title: "Codex 开始执行",
        description: "正在分析任务与项目上下文",
        status: "running",
        timestamp: firstDefined(data.timestamp, rawEvent.timestamp, new Date().toISOString()),
      });
    }

    if (type.includes("log") || type.includes("stdout") || type.includes("stderr") || type === "message") {
      const message = eventMessage(data);
      if (message) appendLog({ message, level: firstDefined(data.level, type), timestamp: firstDefined(data.timestamp, rawEvent.timestamp) }, { key: eventSignature(rawEvent) });
    }

    if (type.includes("step") || type.includes("plan")) {
      const step = data.step || data;
      addStep({
        ...step,
        id: firstDefined(step.id, rawEvent.id, `${type}-${Date.now()}`),
        title: firstDefined(step.title, step.name, step.message, type.includes("plan") ? "更新执行计划" : "执行步骤"),
        description: firstDefined(step.description, step.detail, step.text, ""),
        status: firstDefined(step.status, data.status, type.includes("completed") ? "completed" : "running"),
        timestamp: firstDefined(step.timestamp, rawEvent.timestamp, new Date().toISOString()),
      });
    }

    if (type.includes("item.") || type.includes("tool") || type.includes("command")) {
      const isComplete = type.includes("completed") || type.includes("finished");
      const description = inferSdkEventDescription(data);
      addStep({
        id: firstDefined(data.item?.id, data.id, rawEvent.id, `${type}-${Date.now()}`),
        title: isComplete ? "完成工具调用" : "执行工具调用",
        description,
        status: isComplete ? "completed" : "running",
        timestamp: firstDefined(data.timestamp, rawEvent.timestamp, new Date().toISOString()),
      });
      appendLog({ message: description, level: "command", timestamp: firstDefined(data.timestamp, rawEvent.timestamp) }, { key: `${eventSignature(rawEvent)}-sdk` });
      const item = data.item || data.event?.item;
      if (isComplete && item?.type === "agent_message" && typeof item.text === "string") setResult(item.text);
    }

    const fileCount = firstDefined(data.filesChanged, data.files_changed, data.changedFiles?.length, eventTask?.filesChanged);
    if (fileCount !== undefined) elements.filesMetric.textContent = String(Array.isArray(fileCount) ? fileCount.length : Number(fileCount) || 0);

    const isResultDelta = type.includes("result.delta") || type.includes("output.delta") || type.includes("text.delta");
    if (isResultDelta) {
      const delta = eventMessage(data);
      if (delta) setResult(delta, true);
    } else if (type.includes("result") || type.includes("output")) {
      const content = firstDefined(data.markdown, data.result?.markdown, data.result?.content, data.result?.text, data.result, data.output, data.content, data.text);
      if (typeof content === "string" && content) setResult(content);
    }

    const doneStatus = normalizeStatus(firstDefined(data.status, eventTask?.status, ""));
    const isTaskCompletion = type === "completed"
      || type === "succeeded"
      || type === "success"
      || (type === "done" && ["completed", "succeeded", "success"].includes(doneStatus))
      || type === "task.completed"
      || type === "task.succeeded"
      || type === "turn.completed"
      || type.endsWith(".task.completed");
    if (isTaskCompletion) {
      const content = firstDefined(eventTask?.result, data.markdown, data.result?.markdown, data.result?.content, data.result?.text, typeof data.result === "string" ? data.result : undefined, data.output, data.finalResult, data.final_result);
      if (typeof content === "string" && content) setResult(content);
      setStatus(eventTask?.status || "completed", { ...eventTask, endedAt: firstDefined(data.endedAt, data.timestamp, rawEvent.timestamp, new Date().toISOString()) });
      addStep({ id: firstDefined(rawEvent.id, "task-completed"), title: "任务完成", description: "最终结果已生成", status: "completed", timestamp: firstDefined(data.timestamp, rawEvent.timestamp, new Date().toISOString()) });
      appendLog({ message: "任务已完成", level: "success", timestamp: firstDefined(data.timestamp, rawEvent.timestamp) }, { key: `${eventSignature(rawEvent)}-done` });
      showToast("任务已完成，最终结果已生成。", "success");
      void refreshCurrentTask();
      void loadUsageDashboard({ quiet: true });
    }

    const isTaskCancellation = type === "cancelled"
      || type === "canceled"
      || (type === "done" && ["cancelled", "canceled"].includes(doneStatus))
      || type === "task.cancelled"
      || type === "task.canceled"
      || type.endsWith(".task.cancelled");
    if (isTaskCancellation) {
      setStatus("cancelled", { endedAt: firstDefined(data.timestamp, rawEvent.timestamp, new Date().toISOString()) });
      addStep({ id: firstDefined(rawEvent.id, "task-cancelled"), title: "任务已取消", description: "执行已由用户停止", status: "error", timestamp: firstDefined(data.timestamp, rawEvent.timestamp, new Date().toISOString()) });
      void loadUsageDashboard({ quiet: true });
    }

    const isTaskFailure = type === "failed"
      || type === "error"
      || type === "task.failed"
      || type === "turn.failed"
      || type === "task.error"
      || type.endsWith(".task.failed");
    if (isTaskFailure) {
      const message = eventMessage(data) || "任务执行失败";
      setStatus("failed", { error: message, endedAt: firstDefined(data.timestamp, rawEvent.timestamp, new Date().toISOString()) });
      addStep({ id: firstDefined(rawEvent.id, "task-failed"), title: "执行失败", description: message, status: "error", timestamp: firstDefined(data.timestamp, rawEvent.timestamp, new Date().toISOString()) });
      appendLog({ message, level: "error", timestamp: firstDefined(data.timestamp, rawEvent.timestamp) }, { key: `${eventSignature(rawEvent)}-error` });
      showToast(message, "error", 6_000);
      void refreshCurrentTask();
      void loadUsageDashboard({ quiet: true });
    }

    if (state.currentTask) upsertTask(state.currentTask);
  }

  async function refreshCurrentTask() {
    const taskId = state.currentTask?.id;
    if (!taskId) return;
    try {
      const payload = await apiFetch(`/tasks/${encodeURIComponent(taskId)}`, { silent: true });
      const task = extractTask(payload);
      if (task) populateTaskView(task);
    } catch {
      void loadHistory({ quiet: true });
    }
  }

  function parseEventPayload(value) {
    if (typeof value !== "string") return value;
    const trimmed = value.trim();
    if (!trimmed) return null;
    try {
      return JSON.parse(trimmed);
    } catch {
      return { type: "log", data: { message: trimmed } };
    }
  }

  function socketUrl() {
    const protocol = location.protocol === "https:" ? "wss:" : "ws:";
    return `${protocol}//${location.host}/ws`;
  }

  function connectWebSocket() {
    if (!("WebSocket" in window) || state.socket?.readyState === WebSocket.OPEN || state.socket?.readyState === WebSocket.CONNECTING) return;
    if (state.socketRetry) clearTimeout(state.socketRetry);
    try {
      const socket = new WebSocket(socketUrl());
      state.socket = socket;
      socket.addEventListener("open", () => {
        if (state.socket !== socket) return;
        state.socketConnected = true;
        state.socketRetries = 0;
        setConnection("online", "事件流已连接");
        if (state.currentTask?.id && isTaskActive()) {
          sendSocketSubscription(state.currentTask.id);
          closeEventSource();
        }
      });
      socket.addEventListener("message", (event) => {
        const payload = parseEventPayload(event.data);
        if (payload) handleRealtimeEvent(payload, "websocket");
      });
      socket.addEventListener("error", () => {
        if (state.socket !== socket) return;
        state.socketConnected = false;
      });
      socket.addEventListener("close", () => {
        if (state.socket !== socket) return;
        state.socketConnected = false;
        state.socket = null;
        if (state.currentTask?.id && isTaskActive()) openEventSource(state.currentTask.id);
        scheduleSocketReconnect();
      });
    } catch {
      state.socketConnected = false;
      scheduleSocketReconnect();
    }
  }

  function scheduleSocketReconnect() {
    if (state.socketRetry || document.hidden) return;
    state.socketRetries += 1;
    const delay = Math.min(30_000, 1_200 * (2 ** Math.min(state.socketRetries, 4)));
    state.socketRetry = window.setTimeout(() => {
      state.socketRetry = null;
      connectWebSocket();
    }, delay);
  }

  function sendSocketSubscription(taskId) {
    if (state.socket?.readyState !== WebSocket.OPEN || !taskId) return false;
    try {
      state.socket.send(JSON.stringify({ type: "subscribe", taskId }));
      state.subscribedTaskId = taskId;
      return true;
    } catch {
      return false;
    }
  }

  function closeEventSource() {
    if (state.eventSource) state.eventSource.close();
    state.eventSource = null;
  }

  function openEventSource(taskId) {
    if (!("EventSource" in window) || !taskId || state.eventSource) return;
    const stream = new EventSource(`${API_BASE}/tasks/${encodeURIComponent(taskId)}/events`);
    state.eventSource = stream;
    const receive = (event) => {
      const payload = parseEventPayload(event.data);
      if (!payload) return;
      if (event.type && event.type !== "message" && payload.type == null) payload.type = event.type;
      handleRealtimeEvent(payload, "sse");
    };
    stream.onopen = () => setConnection("online", "事件流已连接");
    stream.onmessage = receive;
    ["status", "step", "log", "result", "done", "error", "task.created", "task.started", "task.completed", "task.failed", "task.cancelled", "task.event", "task.sdk", "task.log", "task.status", "task.result"].forEach((eventName) => {
      stream.addEventListener(eventName, receive);
    });
    stream.onerror = () => {
      if (FINISHED_STATUSES.has(normalizeStatus(state.currentTask?.status))) {
        closeEventSource();
        return;
      }
      if (stream.readyState === EventSource.CLOSED && !state.socketConnected) {
        setConnection("offline", "事件流重连中");
      }
    };
  }

  function subscribeToTask(taskId) {
    if (!taskId) return;
    state.subscribedTaskId = taskId;
    state.eventSignatures.clear();
    if (state.streamFallbackTimer) clearTimeout(state.streamFallbackTimer);
    if (sendSocketSubscription(taskId)) return;
    connectWebSocket();
    state.streamFallbackTimer = window.setTimeout(() => {
      state.streamFallbackTimer = null;
      if (!state.socketConnected && state.currentTask?.id === taskId && isTaskActive()) openEventSource(taskId);
    }, 650);
  }

  function closeTaskStreams() {
    if (state.streamFallbackTimer) clearTimeout(state.streamFallbackTimer);
    state.streamFallbackTimer = null;
    closeEventSource();
    state.subscribedTaskId = null;
  }

  async function checkHealth({ quiet = true } = {}) {
    try {
      const payload = await apiFetch("/health", { root: true, timeout: 5_000, silent: quiet });
      const health = unwrapPayload(payload) || {};
      const status = String(firstDefined(health.status, health.state, health.ok === false ? "offline" : "ok")).toLowerCase();
      if (["ok", "healthy", "ready", "online", "true"].includes(status) || health.ok === true) {
        setConnection("online", state.socketConnected || state.eventSource ? "事件流已连接" : "本地服务在线");
      } else {
        setConnection("offline", "服务未就绪");
      }
    } catch (error) {
      setConnection("offline", "本地服务离线");
      if (!quiet) showToast(error.message || "本地服务不可用。", "error");
    }
  }

  async function loadModels() {
    const request = ++state.modelRequest;
    try {
      const payload = await apiFetch("/models", { silent: true, timeout: 7_000 });
      if (request !== state.modelRequest) return;
      const modelPayload = unwrapPayload(payload) || {};
      const fileLimits = modelPayload.fileLimits || modelPayload.file_limits;
      if (fileLimits && typeof fileLimits === "object") {
        const values = {
          maxFiles: Number(fileLimits.maxFiles ?? fileLimits.max_files),
          maxImages: Number(fileLimits.maxImages ?? fileLimits.max_images),
          maxBytesPerFile: Number(fileLimits.maxBytesPerFile ?? fileLimits.max_bytes_per_file),
          maxTotalBytes: Number(fileLimits.maxTotalBytes ?? fileLimits.max_total_bytes),
        };
        state.fileLimits = {
          maxFiles: Number.isInteger(values.maxFiles) && values.maxFiles > 0 ? values.maxFiles : DEFAULT_FILE_LIMITS.maxFiles,
          maxImages: Number.isInteger(values.maxImages) && values.maxImages > 0 ? values.maxImages : DEFAULT_FILE_LIMITS.maxImages,
          maxBytesPerFile: Number.isInteger(values.maxBytesPerFile) && values.maxBytesPerFile > 0
            ? values.maxBytesPerFile
            : DEFAULT_FILE_LIMITS.maxBytesPerFile,
          maxTotalBytes: Number.isInteger(values.maxTotalBytes) && values.maxTotalBytes > 0
            ? values.maxTotalBytes
            : DEFAULT_FILE_LIMITS.maxTotalBytes,
        };
        syncImageControls();
      }
      const models = extractList(payload, ["models", "availableModels", "available_models"]);
      const discovered = [];
      models.forEach((model) => {
        if (typeof model === "string") {
          const value = model.trim();
          if (value) discovered.push({ id: value, label: value });
          return;
        }
        if (!model || typeof model !== "object") return;
        const label = String(firstDefined(model.label, model.displayName, model.display_name, model.name, ""));
        const id = String(firstDefined(model.id, model.value, model.model, label));
        const efforts = Array.isArray(model.efforts)
          ? model.efforts.map((effort) => String(effort).trim().toLowerCase()).filter(Boolean)
          : undefined;
        if (label.trim() && id.trim()) {
          discovered.push({
            id: id.trim(),
            label: label.trim(),
            provider: model.provider ?? "codex",
            efforts,
            default: model.default === true,
            defaultEffort: model.defaultEffort,
          });
        }
      });
      if (discovered.length) {
        state.modelCatalogLoaded = true;
        state.modelCatalog = discovered.filter((model, index, list) => (
          list.findIndex((candidate) => candidate.id === model.id && candidate.provider === model.provider) === index
        ));
        state.modelIds.clear();
        state.modelCatalog.forEach((model) => state.modelIds.set(model.label, model.id));
        if (fitConfigToModelCatalog() && state.savedModelPreference) storeConfig();
        updateConfigLabels();
        populateApiKeyModelOptions();
        syncApiKeyEffortOptions();
        renderDesktopConnections();
      }
    } catch {
      // The exact UI model catalog remains available even when discovery is offline.
    }
  }

  async function loadProjects() {
    try {
      const payload = await apiFetch("/projects", { silent: true, timeout: 7_000 });
      state.projects = extractList(payload, ["projects", "recentProjects", "recent_projects"])
        .map(normalizeProject)
        .filter(Boolean);
      if (!state.projectless && !state.projectPathDraft && state.projects[0]) selectProject(state.projects[0], "desktop");
    } catch {
      // A manually entered project path is always accepted by the form.
    }
  }

  function updateCharCount() {
    const count = elements.taskPrompt.value.length;
    elements.charCount.textContent = `${count.toLocaleString(activeLocale())} / 20,000`;
    elements.charCount.classList.toggle("warning", count > 18_000);
  }

  function newTask() {
    if (isTaskActive()) {
      showToast("当前任务仍在运行；请先取消或等待任务完成。", "warning");
      return;
    }
    resetTaskView();
    clearSelectedImages();
    elements.taskPrompt.value = "";
    updateCharCount();
    closeSidebar();
    showApiTestBench({ focus: true });
  }

  function showApiTestBench({ focus = false } = {}) {
    if (desktopWorkspace) navigateDesktop("bench");
    elements.apiTestBench.hidden = false;
    document.body.classList.add("api-test-bench-visible");
    closeSidebar();
    elements.apiTestBench.scrollIntoView({ behavior: "smooth", block: "start" });
    if (focus) requestAnimationFrame(() => elements.taskPrompt.focus());
  }

  function hideApiTestBench() {
    if (isTaskActive()) {
      showToast("当前任务仍在运行；请先取消或等待任务完成。", "warning");
      return;
    }
    elements.apiTestBench.hidden = true;
    document.body.classList.remove("api-test-bench-visible");
    if (desktopWorkspace) {
      navigateDesktop("home");
      return;
    }
    elements.gatewayDashboard.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  const desktopPages = {
    home: ["首页", "本机服务与外部应用的调用概况。"],
    quick: ["快速接入", "将应用连接到选定的 AI 模型。"],
    connections: ["模型连接", "连接服务商，选择此账号可用的模型。"],
    keys: ["调用密钥", "每枚 Key 绑定一个服务商和模型。"],
    share: ["共享 API", "按调用设备的位置选择共享范围。"],
    usage: ["用量统计", "查看外部调用和全部任务的累计用量。"],
    bench: ["任务调试", "使用本地会话运行任务。"],
  };
  let keyTestRequest = null;
  const { sharingSetup, sharingFailure, sharingApiAddress, renderSharingSetup, refreshDesktopSharing, initializeSharingSetup } =
    createSharingUI({
      state, elements, $, sharingAvailable, tailscaleSharingAvailable, platformOnlineVerified,
      usableGatewayKey, gatewayKeyById, apiFetch, copyPlainText, showToast, navigateDesktop,
      renderPlatformAccount, toggleGatewayHost, setPlatformOnline, closePlatformAccountDialog,
      logoutPlatformAccount, refreshPlatformAccount,
    });

  const quickConnect = desktopWorkspace && createQuickConnect({
    $, state, navigateDesktop, providerConnected, usableGatewayKey, openProviderKeys, issueKey, openKeyTest,
    setClaudeEditor, getStoredValue, setStoredValue, sharingSetup, sharingApiAddress, refreshDesktopSharing,
    apiFetch, copyPlainText, loadApiKeys, toggleGatewayHost, loadGatewayHost, showToast,
  });

  function navigateDesktop(view, { focus = true } = {}) {
    if (!desktopWorkspace || !desktopPages[view]) return;
    elements.toastRegion.querySelectorAll(".toast.success, .toast.info").forEach((item) => item.remove());
    for (const section of $$("[data-desk-page]")) section.hidden = section.dataset.deskPage !== view;
    for (const button of $$(".desk-nav button")) {
      if (button.dataset.deskView === view) button.setAttribute("aria-current", "page");
      else button.removeAttribute("aria-current");
    }
    const [title, description] = desktopPages[view];
    const heading = $(".topbar h1");
    heading.textContent = title;
    $(".topbar-title p").textContent = description;
    document.body.classList.toggle("api-test-bench-visible", view === "bench");
    closeSidebar();
    window.scrollTo({ top: 0, behavior: "instant" });
    if (focus) heading.focus({ preventScroll: true });
    quickConnect.onNavigate(view);
    if (view === "share") {
      sharingSetup.activeMode = null;
      renderSharingSetup();
      void refreshDesktopSharing({ checkTailscale: true });
    }
  }

  function usableGatewayKey(key) {
    return key.active !== false && !key.expired && !key.limitReached && !key.revokedAt;
  }

  function providerConnected(provider) {
    if (provider === "claude") return Boolean(state.claudeStatus?.configured && state.claudeStatus.modelCount);
    return state.codexReadiness?.auth?.status === "logged-in" && state.codexReadiness.overall === "ready";
  }

  function desktopNextStep() {
    const providers = ["codex", "claude"].filter(providerConnected);
    if (!providers.length) return { view: "connections", label: "连接模型" };
    const key = state.apiKeys.find((item) => usableGatewayKey(item) && providers.includes(item.preset?.provider || "codex"));
    if (!key) return { view: "keys", provider: providers[0], label: "创建 Gateway Key" };
    if (state.gatewayStatusLoaded && !state.gatewayEnabled) return { view: "usage", label: "管理服务" };
    return { key, label: "测试 Gateway Key" };
  }

  function renderDesktopOverview() {
    if (!desktopWorkspace) return;
    const host = $("#deskHostStatus");
    const label = state.gatewayStatusLoaded ? (state.gatewayEnabled ? "Host 已开启" : "Host 已关闭")
      : state.gatewayStatusUnavailable ? "Host 状态不可用" : "正在读取 Host";
    if (host.textContent !== translateLocalized(label)) host.textContent = label;
    host.dataset.tone = state.gatewayStatusLoaded && state.gatewayEnabled ? "ready" : "neutral";
    $("#deskKeyCount").textContent = state.apiKeysLoaded ? formatTokenCount(state.apiKeys.filter(usableGatewayKey).length) : "—";
    const summary = state.usageSummary;
    if (summary) {
      const external = gatewayUsageForCurrentFilter("all");
      $("#deskCalls").textContent = formatTokenCount(external.tasks);
      $("#deskTokens").textContent = formatTokenCount(external.total);
    }
    const next = desktopNextStep();
    $("#deskNext span").textContent = next.label;
    $("#deskNext").disabled = Boolean(next.provider && !state.modelCatalogLoaded);
    quickConnect.renderGuide();
    quickConnect.renderQuick();
  }

  function renderDesktopConnections() {
    if (!desktopWorkspace) return;
    const codex = state.codexReadiness;
    const claude = state.claudeStatus;
    const codexBusy = state.codingAgentConnectPending || state.readinessChecking;
    const claudeBusy = elements.syncClaudeConnection.disabled;
    for (const provider of ["codex", "claude"]) {
      const ready = providerConnected(provider);
      const models = ready && state.modelCatalogLoaded
        ? state.modelCatalog.filter((model) => (model.provider || "codex") === provider) : [];
      const failed = provider === "codex" ? codex?.modelSync === "failed" : claude?.ok === false;
      let label = ready ? "已连接" : "未连接";
      if (failed) label = "模型同步失败";
      if (provider === "codex" && codex && !ready && codex.overall !== "login-required") label = "需要检查";
      if (provider === "claude" && claude?.configured && !claude.modelCount && !failed) label = "等待同步";
      const pending = provider === "codex" ? codexBusy || !codex : claudeBusy || !claude;
      if (pending) label = state.codingAgentConnectPending && provider === "codex" ? "正在等待浏览器授权…" : "正在检测";
      for (const badge of $$(`[data-provider-status="${provider}"]`)) {
        badge.textContent = label;
        badge.dataset.tone = pending ? "neutral" : failed ? "attention" : ready ? "ready" : "neutral";
      }
      $(`[data-route="${provider}"]`).dataset.ready = String(ready);
      $(`[data-model-count="${provider}"]`).textContent = models.length || (pending || ready ? "—" : "0");
      const list = $(`[data-model-list="${provider}"]`);
      list.replaceChildren(...models.map((model) => {
        const item = document.createElement("li");
        const choose = document.createElement("button");
        choose.type = "button";
        choose.textContent = model.label;
        choose.title = model.id;
        choose.setAttribute("aria-label", model.label + " · " + translateLocalized("创建 Gateway Key"));
        choose.addEventListener("click", () => openProviderKeys(provider, model.id));
        item.append(choose);
        return item;
      }));
      const details = list.closest("details");
      if (!models.length) details.open = false;
      details.querySelector("summary").setAttribute("aria-disabled", String(!models.length));
      const create = $(`[data-create-for="${provider}"]`);
      create.hidden = !models.length;
      create.disabled = pending;
    }
    $("#deskProviderCount").textContent = ["codex", "claude"].filter(providerConnected).length + " / 2";
    const codexAction = $("#deskCodexAction");
    codexAction.disabled = codexBusy || !codex;
    codexAction.textContent = providerConnected("codex") ? "同步模型" : codex && codex.overall !== "login-required" ? "重新检测" : "连接 ChatGPT";
    $("#deskCancelLogin").hidden = !state.codingAgentConnectPending || typeof window.codexDesktop.cancelCodingAgentLogin !== "function";
    $("#deskClaudeAction").disabled = claudeBusy || !claude;
    $("#deskClaudeAction").textContent = claude?.configured ? "同步模型" : "连接 Claude";
    $("#deskReplaceClaude").hidden = !claude?.configured;
    $("#deskReplaceClaude").disabled = claudeBusy;
    renderDesktopOverview();
  }

  function setClaudeEditor(open) {
    $("#deskClaudeEditor").hidden = !open;
    elements.claudeConnectionKey.required = open;
    $("#deskReplaceClaude").setAttribute("aria-expanded", String(open));
    if (!state.claudeStatus?.configured) $("#deskClaudeAction").setAttribute("aria-expanded", String(open));
    else $("#deskClaudeAction").removeAttribute("aria-expanded");
    if (open) elements.claudeConnectionKey.focus();
    else elements.claudeConnectionKey.value = "";
  }

  function openProviderKeys(provider, modelId) {
    navigateDesktop("keys");
    clearRevealedApiKey();
    elements.apiKeyProvider.value = provider;
    populateApiKeyModelOptions(modelId);
    syncApiKeyEffortOptions();
    elements.apiKeyName.focus({ preventScroll: true });
  }

  function updateKeyTestSelection() {
    const key = gatewayKeyById($("#deskTestKey").value);
    const manual = key && !key.revealable && key.id !== state.revealedKeyId;
    $("#deskManualKeyRow").hidden = !manual;
    $("#deskManualKey").required = Boolean(manual);
    $("#deskManualKey").value = "";
    $("#deskTestModel").textContent = key ? [key.preset?.provider === "claude" ? "Claude" : "Codex", key.preset?.model].join(" · ") : "—";
    $("#deskTestOutput").hidden = true;
    $("#deskSendTest").disabled = !key || (state.gatewayStatusLoaded && !state.gatewayEnabled);
    if (state.gatewayStatusLoaded && !state.gatewayEnabled) showKeyTestResult("Host 已关闭", "", "", "error");
  }

  function openKeyTest(keyId) {
    const select = $("#deskTestKey");
    select.replaceChildren(...state.apiKeys.filter(usableGatewayKey).map((key) => new Option(key.name, key.id)));
    select.value = keyId;
    if (!select.value) return;
    $("#deskTestPrompt").value = translateLocalized("请只回复 OK。");
    updateKeyTestSelection();
    $("#deskTestDialog").showModal();
    $("#deskTestPrompt").focus();
  }

  function showKeyTestResult(status, content, metrics, tone) {
    $("#deskTestOutput").hidden = false;
    $("#deskTestOutput").dataset.tone = tone;
    $("#deskTestStatus").textContent = status;
    $("#deskTestResponse").textContent = content;
    $("#deskTestMetrics").textContent = metrics;
  }

  async function sendKeyTest(event) {
    event.preventDefault();
    const key = gatewayKeyById($("#deskTestKey").value);
    const prompt = $("#deskTestPrompt").value.trim();
    if (keyTestRequest) return;
    if (!key || !usableGatewayKey(key)) {
      showKeyTestResult("测试失败", translateLocalized("此 Gateway Key 已不可用。"), "", "error");
      return;
    }
    if (!prompt) {
      $("#deskTestPrompt").value = "";
      $("#deskTestPrompt").reportValidity();
      return;
    }
    const request = new AbortController();
    const { signal } = request;
    keyTestRequest = request;
    $("#deskTestKey").disabled = true;
    $("#deskSendTest").disabled = true;
    showKeyTestResult("等待模型回复…", "", "", "pending");
    try {
      let secret = key.id === state.revealedKeyId ? state.revealedApiKey : $("#deskManualKey").value.trim();
      if (!secret && key.revealable) {
        const saved = await apiFetch(`/api-keys/${encodeURIComponent(key.id)}/secret`, { signal });
        secret = saved?.key;
      }
      $("#deskManualKey").value = "";
      const [prefix, suffix] = (key.maskedKey || "").split("…");
      if (!secret || (suffix && (!secret.startsWith(prefix) || !secret.endsWith(suffix)))) {
        throw new Error("请输入所选 Gateway Key 的完整密钥。");
      }
      const started = performance.now();
      const reply = await apiFetch("/v1/chat/completions", {
        root: true, method: "POST", credentials: "omit", redirect: "error", signal, timeout: 180_000,
        headers: { Authorization: `Bearer ${secret}` },
        body: JSON.stringify({ model: key.preset.model, messages: [{ role: "user", content: prompt }] }),
      });
      if (signal.aborted) return;
      const content = reply?.choices?.[0]?.message?.content;
      if (typeof content !== "string" || !content.trim()) throw new Error("模型未返回文本回复。");
      const metrics = [reply.model, formatGatewayLatency(performance.now() - started)];
      if (Number.isFinite(reply.usage?.total_tokens)) metrics.push(`${formatTokenCount(reply.usage.total_tokens)} Token`);
      showKeyTestResult("测试成功", content, metrics.join(" · "), "ready");
    } catch (error) {
      if (!signal.aborted) showKeyTestResult("测试失败", translateLocalized(error.message), error.status ? `HTTP ${error.status}` : "", "error");
    } finally {
      if (keyTestRequest === request) {
        keyTestRequest = null;
        $("#deskTestKey").disabled = false;
        $("#deskSendTest").disabled = false;
      }
      void Promise.all([loadUsageDashboard({ quiet: true }), loadApiKeys({ quiet: true })]);
    }
  }

  function initializeDesktopWorkspace() {
    elements.apiGatewayPanel.dataset.deskPage = "keys";
    elements.gatewayDashboard.dataset.deskPage = "usage";
    $("#usageDashboard").dataset.deskPage = "usage";
    elements.apiTestBench.dataset.deskPage = "bench";
    $(".brand strong").textContent = "Agent Gateway";
    $(".brand").addEventListener("click", (event) => { event.preventDefault(); navigateDesktop("home"); });
    elements.sidebar.setAttribute("aria-label", "工作区");
    elements.sidebarOpen.setAttribute("aria-label", "打开导航");
    elements.sidebarClose.setAttribute("aria-label", "关闭");
    $(".topbar h1").tabIndex = -1;
    $(".sidebar-footer").prepend(elements.settingsButton);
    $("#deskClaudeEditor").append(elements.claudeConnectionForm);
    $("#deskDiagnostics").append(elements.codexReadinessPanel);
    $("#apiGatewayTitle").textContent = "调用密钥";
    $("#deskNext").nextElementSibling.textContent = "管理服务";
    elements.generateApiKey.lastChild.textContent = "创建 Gateway Key";
    $(".secure-chip", elements.apiGatewayPanel).hidden = true;
    $("#usageDashboardTitle").textContent = "全部任务用量";
    $("#gatewayDashboardTitle + p").textContent = "按 Gateway Key 查看请求、耗时和 Token。";
    const example = $(".api-example-card");
    const details = document.createElement("details");
    details.className = "desk-example";
    const summary = document.createElement("summary");
    summary.textContent = "PowerShell 调用示例";
    example.before(details);
    details.append(summary, example);
    $("#deskEndpoint").textContent = location.origin + "/v1";
    $("#deskCopyEndpoint").addEventListener("click", () => void copyPlainText($("#deskEndpoint").textContent, "API 地址已复制。"));
    for (const control of $$("[data-desk-view]")) control.addEventListener("click", () => navigateDesktop(control.dataset.deskView));
    initializeSharingSetup();
    quickConnect.initialize();
    for (const control of $$("[data-create-for]")) control.addEventListener("click", () => openProviderKeys(control.dataset.createFor));
    for (const control of $$(".desk-models summary")) control.addEventListener("click", (event) => {
      if (control.getAttribute("aria-disabled") === "true") event.preventDefault();
    });
    $("#deskNext").addEventListener("click", () => {
      const next = desktopNextStep();
      if (next.key) openKeyTest(next.key.id);
      else if (next.provider) openProviderKeys(next.provider);
      else navigateDesktop(next.view);
    });
    $("#deskCodexAction").addEventListener("click", () => {
      if (state.codexReadiness?.overall === "login-required") void connectChatGpt();
      else void checkCodexReadiness();
    });
    $("#deskCancelLogin").addEventListener("click", () => elements.cancelCodexLogin.click());
    $("#deskClaudeAction").addEventListener("click", () => {
      if (state.claudeStatus?.configured) {
        setClaudeEditor(false);
        elements.claudeConnectionForm.requestSubmit();
      } else setClaudeEditor($("#deskClaudeEditor").hidden);
    });
    $("#deskReplaceClaude").addEventListener("click", () => setClaudeEditor($("#deskClaudeEditor").hidden));
    $("#deskSettingsConnections").addEventListener("click", () => {
      closeSettingsDialog();
      navigateDesktop("connections");
      $("#deskClaudeAction").focus();
    });
    $("#deskTestNew").addEventListener("click", () => openKeyTest(state.revealedKeyId));
    $("#deskQuickNew").addEventListener("click", () => quickConnect.openQuick(state.revealedKeyId));
    $("#deskTestKey").addEventListener("change", updateKeyTestSelection);
    $("#deskTestForm").addEventListener("submit", sendKeyTest);
    $("#deskCloseTest").addEventListener("click", () => $("#deskTestDialog").close());
    $("#deskTestDialog").addEventListener("close", () => {
      keyTestRequest?.abort();
      keyTestRequest = null;
      $("#deskManualKey").value = "";
      $("#deskTestKey").disabled = false;
    });
    navigateDesktop("home", { focus: false });
    renderDesktopConnections();
  }

  function openSidebar() {
    document.body.classList.add("sidebar-visible");
    elements.sidebarOpen.setAttribute("aria-expanded", "true");
    if (window.innerWidth <= 960) requestAnimationFrame(() => {
      const firstControl = desktopWorkspace ? $(".desk-nav [aria-current]") : elements.platformAccountButton;
      firstControl?.focus();
    });
  }

  function closeSidebar() {
    document.body.classList.remove("sidebar-visible");
    elements.sidebarOpen.setAttribute("aria-expanded", "false");
  }

  async function copyResult() {
    if (!state.result) return;
    try {
      await navigator.clipboard.writeText(state.result);
      showToast("结果已复制到剪贴板。", "success");
    } catch {
      const textarea = document.createElement("textarea");
      textarea.value = state.result;
      textarea.className = "clipboard-fallback";
      document.body.append(textarea);
      textarea.select();
      const copied = document.execCommand("copy");
      textarea.remove();
      showToast(copied ? "结果已复制到剪贴板。" : "复制失败，请手动选择结果。", copied ? "success" : "error");
    }
  }

  async function copyPlainText(value, successMessage) {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      showToast(successMessage, "success");
    } catch {
      const textarea = document.createElement("textarea");
      textarea.value = value;
      textarea.className = "clipboard-fallback";
      document.body.append(textarea);
      textarea.select();
      const copied = document.execCommand("copy");
      textarea.remove();
      showToast(copied ? successMessage : "复制失败，请手动复制。", copied ? "success" : "error");
    }
  }

  function effortDisplay(value) {
    const labels = { minimal: "Minimal", low: "Low", medium: "Medium", high: "High", xhigh: "Xhigh", max: "Max" };
    return labels[String(value || "").toLowerCase()] || capitalize(value);
  }

  function permissionDisplay(value) {
    return value === "read-only" ? "只读" : value === "workspace-write" ? "仅项目" : String(value || "");
  }

  function formatKeyDate(value) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "";
    return new Intl.DateTimeFormat(activeLocale(), {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(date);
  }

  function populateApiKeyModelOptions(preferredId) {
    if (!elements.apiKeyModel) return;
    const previous = preferredId || elements.apiKeyModel.value || selectedRunModel()?.id;
    const claudeOption = elements.apiKeyProvider.querySelector('option[value="claude"]');
    claudeOption.disabled = !state.modelCatalog.some((model) => model.provider === "claude");
    if (claudeOption.disabled && elements.apiKeyProvider.value === "claude") elements.apiKeyProvider.value = "codex";
    elements.apiKeyModel.replaceChildren();
    state.modelCatalog.filter((model) => (model.provider ?? "codex") === elements.apiKeyProvider.value).forEach((model) => {
      const option = document.createElement("option");
      option.value = model.id;
      option.textContent = model.label;
      elements.apiKeyModel.append(option);
    });
    const available = [...elements.apiKeyModel.options].some((option) => option.value === previous);
    elements.apiKeyModel.value = available ? previous : (elements.apiKeyModel.options[0]?.value || "");
  }

  function modelEffortOptions(modelId, { forKey = false } = {}) {
    const provider = forKey ? elements.apiKeyProvider.value : state.config.provider;
    const model = state.modelCatalog.find((candidate) => (
      (!provider || (candidate.provider ?? "codex") === provider)
      && (candidate.id === modelId || candidate.label === modelId)
    ));
    const declared = Array.isArray(model?.efforts)
      ? new Set(model.efforts.map((effort) => String(effort).trim().toLowerCase()))
      : null;
    if (declared?.size) {
      return API_KEY_EFFORT_OPTIONS.filter((effort) => declared.has(effort.toLowerCase()));
    }
    const supportsMax = String(model?.id || modelId || "").toLowerCase().startsWith("gpt-5.6-")
      || String(model?.label || modelId || "").startsWith("5.6 ");
    return forKey && supportsMax ? [...EFFORT_OPTIONS, "Max"] : EFFORT_OPTIONS;
  }

  function selectedRunModel() {
    const { provider, modelId, model } = state.config;
    return state.modelCatalog.find((entry) => (
      (!provider || (entry.provider ?? "codex") === provider)
      && (modelId ? entry.id === modelId : entry.label === model || entry.id === model)
    ));
  }

  function setRunModel(model) {
    state.config.model = model.label;
    state.config.provider = model.provider ?? "codex";
    if (state.modelCatalogLoaded) state.config.modelId = model.id;
    const efforts = modelEffortOptions(model.id);
    if (!efforts.includes(state.config.effort)) {
      state.config.effort = efforts.find((effort) => effort.toLowerCase() === model.defaultEffort)
        ?? efforts[0]
        ?? "High";
    }
  }

  function fitConfigToModelCatalog() {
    const model = selectedRunModel() ?? (state.savedModelPreference ? undefined : (
      state.modelCatalog.find((entry) => entry.default) ?? state.modelCatalog[0]
    ));
    if (!model) return false;
    setRunModel(model);
    return true;
  }

  function syncApiKeyEffortOptions(preferredEffort = elements.apiKeyEffort?.value) {
    if (!elements.apiKeyEffort) return;
    const isClaude = elements.apiKeyProvider.value === "claude";
    elements.apiKeyPermission.disabled = isClaude;
    elements.apiKeySpeed.disabled = isClaude;
    if (isClaude) {
      elements.apiKeyPermission.value = "read-only";
      elements.apiKeySpeed.value = "Standard";
    }
    const options = modelEffortOptions(elements.apiKeyModel.value, { forKey: true });
    const previous = API_KEY_EFFORT_OPTIONS.includes(preferredEffort) ? preferredEffort : "High";
    elements.apiKeyEffort.replaceChildren();
    options.forEach((effort) => {
      const option = document.createElement("option");
      option.value = effort;
      option.textContent = isClaude ? "Default" : effort;
      elements.apiKeyEffort.append(option);
    });
    elements.apiKeyEffort.value = options.includes(previous) ? previous : (options.at(-1) || "High");
  }

  function updateApiExample() {
    const endpoint = `${location.origin}${API_BASE}/external/tasks`;
    elements.externalTaskEndpoint.textContent = endpoint;
    elements.apiExampleCode.textContent = [
      '$headers = @{ Authorization = "Bearer $env:CODEX_GATEWAY_KEY" }',
      '$body = @{',
      '  prompt = "检查并修复这个项目"',
      '  projectless = $true',
      '  # 可选附件：先 POST /external/uploads/files，再把返回的 file.id 放入 fileIds',
      '  # fileIds = @($upload.file.id)',
      '} | ConvertTo-Json',
      '',
      '$task = Invoke-RestMethod `',
      '  -Method Post `',
      `  -Uri "${endpoint}" \``,
      '  -Headers $headers `',
      '  -ContentType "application/json" `',
      '  -Body $body',
      '',
      '$task | ConvertTo-Json -Depth 6',
    ].join("\n");
  }

  function syncApiKeyFormToCurrentConfig() {
    const model = selectedRunModel();
    elements.apiKeyProvider.value = model?.provider ?? "codex";
    populateApiKeyModelOptions(model?.id);
    elements.apiKeySpeed.value = state.config.speed;
    const permission = readPermission();
    elements.apiKeyPermission.value = permission === "read-only" ? "read-only" : "workspace-write";
    syncApiKeyEffortOptions(state.config.effort);
    updateApiExample();
  }

  function clearRevealedApiKey() {
    state.revealedKeyId = null;
    state.revealedApiKey = "";
    elements.apiKeySecret.value = "";
    elements.apiKeyReveal.hidden = true;
  }

  function renderGatewayHostStatus() {
    const enabled = state.gatewayEnabled;
    elements.gatewayHostStatus.classList.toggle("online", enabled);
    elements.gatewayHostStatus.classList.toggle("offline", !enabled);
    elements.gatewayHostStatusText.textContent = state.gatewayStatusLoaded
      ? (enabled ? "Host 已开启" : "Host 已关闭")
      : "正在读取 Host";
    elements.gatewayHostToggle.disabled = !state.gatewayStatusLoaded;
    elements.gatewayHostToggle.setAttribute("aria-pressed", String(enabled));
    elements.gatewayHostToggle.classList.toggle("enable-host", !enabled);
    if (elements.gatewayHostToggle.dataset.confirm !== "true") {
      elements.gatewayHostToggle.textContent = enabled ? "关闭 Host" : "开启 Host";
    }
    elements.apiGatewayPanel.classList.toggle("gateway-offline", state.gatewayStatusLoaded && !enabled);
    elements.gatewayDashboard.classList.toggle("gateway-offline", state.gatewayStatusLoaded && !enabled);
    elements.externalTaskEndpoint.closest(".gateway-endpoints")
      ?.setAttribute("aria-disabled", String(state.gatewayStatusLoaded && !enabled));
    renderGatewayMonitor();
    renderSharingSetup();
  }

  function disarmGatewayHostToggle() {
    if (state.gatewayConfirmTimer) clearTimeout(state.gatewayConfirmTimer);
    state.gatewayConfirmTimer = null;
    elements.gatewayHostToggle.dataset.confirm = "false";
    elements.gatewayHostToggle.classList.remove("armed");
    elements.gatewayHostToggle.textContent = state.gatewayEnabled ? "关闭 Host" : "开启 Host";
  }

  async function loadGatewayHost({ quiet = false } = {}) {
    try {
      const payload = await apiFetch("/gateway", { silent: quiet, timeout: 8_000 });
      state.gatewayEnabled = payload?.enabled !== false;
      state.gatewaySnapshot = {
        activeTasks: usageNumber(payload?.activeTasks, payload?.active_tasks),
        activeConnections: usageNumber(payload?.activeConnections, payload?.active_connections),
      };
      state.gatewayStatusLoaded = true;
      state.gatewayStatusUnavailable = false;
      renderGatewayHostStatus();
    } catch (error) {
      state.gatewayStatusLoaded = false;
      state.gatewayStatusUnavailable = true;
      elements.gatewayHostStatus.classList.remove("online");
      elements.gatewayHostStatus.classList.add("offline");
      elements.gatewayHostStatusText.textContent = "Host 状态不可用";
      elements.gatewayHostToggle.disabled = true;
      renderDesktopOverview();
      if (!quiet) showToast(error.message || "无法读取 Host 状态。", "error");
    }
  }

  async function refreshGatewayMonitorData({ quiet = true, includeUsage = true, includeKeys = false } = {}) {
    if (state.gatewayMonitorPending) return;
    state.gatewayMonitorPending = true;
    elements.refreshGatewayMonitor.disabled = true;
    try {
      const requests = [
        loadHistory({ quiet }),
        loadGatewayHost({ quiet }),
      ];
      if (includeUsage) requests.push(loadUsageDashboard({ quiet }));
      if (includeKeys) requests.push(loadApiKeys({ quiet }));
      await Promise.allSettled(requests);
      renderGatewayMonitor();
    } finally {
      state.gatewayMonitorPending = false;
      elements.refreshGatewayMonitor.disabled = false;
    }
  }

  async function toggleGatewayHost() {
    if (!state.gatewayStatusLoaded || elements.gatewayHostToggle.disabled) return;
    const nextEnabled = !state.gatewayEnabled;
    if (!nextEnabled && elements.gatewayHostToggle.dataset.confirm !== "true") {
      elements.gatewayHostToggle.dataset.confirm = "true";
      elements.gatewayHostToggle.classList.add("armed");
      elements.gatewayHostToggle.textContent = "再次点击关闭";
      showToast("再次点击关闭 Host；正在运行的外部 API 任务会被取消。", "warning", 5_000);
      state.gatewayConfirmTimer = window.setTimeout(disarmGatewayHostToggle, 5_000);
      return;
    }
    disarmGatewayHostToggle();
    elements.gatewayHostToggle.disabled = true;
    try {
      const payload = await apiFetch("/gateway", {
        method: "POST",
        body: JSON.stringify({ enabled: nextEnabled }),
      });
      state.gatewayEnabled = payload?.enabled !== false;
      state.gatewaySnapshot = {
        activeTasks: usageNumber(payload?.activeTasks, payload?.active_tasks),
        activeConnections: usageNumber(payload?.activeConnections, payload?.active_connections),
      };
      state.gatewayStatusLoaded = true;
      renderGatewayHostStatus();
      if (state.gatewayEnabled) {
        showToast("Host 已开启，现有 API Key 可以继续调用。", "success");
      } else {
        const cancelled = Number(payload?.cancelledTasks) || 0;
        const closed = Number(payload?.closedConnections) || 0;
        showToast(`Host 已关闭；取消 ${cancelled} 个外部任务，断开 ${closed} 个连接。`, "success", 6_000);
      }
    } catch (error) {
      renderGatewayHostStatus();
      showToast(error.message || "Host 状态修改失败。", "error", 6_000);
    }
  }

  function renderApiKeys() {
    elements.apiKeyList.replaceChildren();
    elements.apiKeyCount.textContent = state.apiKeys.length
      ? `${state.apiKeys.length} 个密钥`
      : "尚未创建访问密钥";
    elements.openApiKeyAdvancedSettings.disabled = state.apiKeys.length === 0;
    renderGatewayHostStatus();

    if (!state.apiKeys.length) {
      const empty = document.createElement("div");
      empty.className = "api-key-empty";
      empty.textContent = "创建第一枚与模型配置绑定的 Gateway API Key";
      elements.apiKeyList.append(empty);
      if (elements.apiKeyAdvancedDialog.open) renderApiKeyAdvancedSettings();
      return;
    }

    state.apiKeys.forEach((key) => {
      const row = document.createElement("div");
      row.className = "api-key-row";

      const identity = document.createElement("div");
      identity.className = "key-identity";
      const name = document.createElement("strong");
      if (key.name) name.dataset.i18nIgnore = "";
      name.textContent = key.name || "未命名密钥";
      const masked = document.createElement("code");
      masked.textContent = `${key.maskedKey || "ccc_live_••••"}${key.createdAt ? ` · ${formatKeyDate(key.createdAt)}` : ""}`;
      const keyUsage = state.usageSummary?.credentials?.get(key.id) || normalizedUsageAggregate();
      const usage = document.createElement("span");
      usage.className = "key-usage";
      usage.textContent = keyUsage.tasks
        ? `${keyUsage.tasks} 次累计调用 · ${formatTokenCount(keyUsage.total)} Token`
        : "重置后尚无调用";
      const policy = document.createElement("span");
      policy.className = "key-policy";
      const policyParts = [];
      if (Number.isFinite(Number(key.tokenLimit)) && Number(key.tokenLimit) > 0) {
        policyParts.push(`Token 限额 ${formatTokenCount(key.tokensUsed)} / ${formatTokenCount(key.tokenLimit)}`);
      }
      if (key.expiresAt) policyParts.push(`销毁于 ${formatKeyDateTime(key.expiresAt)}`);
      policy.textContent = policyParts.join(" · ");
      policy.hidden = policyParts.length === 0;
      identity.append(name, masked, usage, policy);

      const preset = document.createElement("div");
      preset.className = "key-preset";
      const values = [
        key.preset?.provider === "claude" ? "Claude" : "Codex",
        key.preset?.modelLabel || key.preset?.model,
        effortDisplay(key.preset?.effort),
        capitalize(key.preset?.speed),
        permissionDisplay(key.preset?.permission),
      ].filter(Boolean);
      values.forEach((value) => {
        const pill = document.createElement("span");
        pill.className = "preset-pill";
        pill.textContent = value;
        preset.append(pill);
      });

      const action = document.createElement("div");
      action.className = "key-action";
      const status = document.createElement("span");
      status.className = "key-status";
      if (key.limitReached) {
        status.classList.add("limit-reached");
        status.textContent = "已达 Token 上限";
      } else {
        status.textContent = "有效";
      }
      action.append(status);

      if (desktopWorkspace) {
        const testKey = document.createElement("button");
        testKey.type = "button";
        testKey.className = "desk-link key-test";
        testKey.textContent = "测试此 Key";
        testKey.disabled = !usableGatewayKey(key);
        testKey.addEventListener("click", () => openKeyTest(key.id));
        action.append(testKey);
      }

      const settings = document.createElement("button");
      settings.type = "button";
      settings.className = "key-settings";
      settings.setAttribute("aria-label", "管理此 API Key");
      settings.setAttribute("title", "管理此 API Key");
      settings.innerHTML = '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M8.3 2.8h3.4l.5 1.8c.5.2 1 .5 1.4.8l1.8-.5 1.7 2.9-1.3 1.3c.1.6.1 1.1 0 1.7l1.3 1.3-1.7 2.9-1.8-.5c-.4.4-.9.6-1.4.8l-.5 1.8H8.3l-.5-1.8c-.5-.2-1-.5-1.4-.8l-1.8.5-1.7-2.9 1.3-1.3a7 7 0 0 1 0-1.7L2.9 7.8l1.7-2.9 1.8.5c.4-.4.9-.6 1.4-.8l.5-1.8Z"/><circle cx="10" cy="10" r="2.2"/></svg>';
      settings.addEventListener("click", () => void openApiKeyAdvancedSettings(key.id));
      action.append(settings);

      const reveal = document.createElement("button");
      reveal.type = "button";
      reveal.className = "key-reveal";
      reveal.setAttribute("aria-label", "查看完整密钥");
      reveal.setAttribute("title", key.revealable ? "查看完整密钥" : "旧密钥无法查看，请删除后重新生成");
      reveal.disabled = !key.revealable;
      reveal.innerHTML = '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M2.2 10s2.8-4.6 7.8-4.6 7.8 4.6 7.8 4.6-2.8 4.6-7.8 4.6S2.2 10 2.2 10Z"/><circle cx="10" cy="10" r="2.3"/></svg>';
      action.append(reveal);

      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "key-delete";
      remove.textContent = "删除";
      remove.addEventListener("click", () => void deleteApiKey(key.id, remove));
      action.append(remove);

      const secretPanel = document.createElement("div");
      secretPanel.className = "key-secret-inline";
      secretPanel.hidden = true;
      const secretInput = document.createElement("input");
      secretInput.type = "password";
      secretInput.readOnly = true;
      secretInput.setAttribute("aria-label", "完整 API Key");
      const copy = document.createElement("button");
      copy.type = "button";
      copy.className = "key-copy";
      copy.textContent = "复制";
      copy.addEventListener("click", () => {
        void copyPlainText(secretInput.value, "API Key 已复制到剪贴板。");
      });
      secretPanel.append(secretInput, copy);

      reveal.addEventListener("click", () => void toggleApiKeySecret(key.id, reveal, secretPanel, secretInput));
      row.append(identity, preset, action, secretPanel);
      elements.apiKeyList.append(row);
    });
    if (elements.apiKeyAdvancedDialog.open) renderApiKeyAdvancedSettings();
  }

  function requireLocalTermsAcceptance() {
    if (getStoredValue(LOCAL_TERMS_STORAGE_KEY) === LOCAL_TERMS_VERSION) return Promise.resolve();
    const dialog = elements.localTermsDialog;
    const consent = elements.localTermsConsent;
    const accept = elements.acceptLocalTerms;
    if (!dialog || !consent || !accept) return Promise.reject(new Error("Local terms confirmation is unavailable."));

    $("#termsLanguage").onchange = (event) => setLanguage(event.target.value, { refresh: false });
    consent.checked = false;
    accept.disabled = true;
    consent.onchange = () => { accept.disabled = !consent.checked; };

    return new Promise((resolve) => {
      const preventCancel = (event) => event.preventDefault();
      dialog.addEventListener("cancel", preventCancel);
      accept.onclick = () => {
        if (!consent.checked) return;
        setStoredValue(LOCAL_TERMS_STORAGE_KEY, LOCAL_TERMS_VERSION);
        dialog.removeEventListener("cancel", preventCancel);
        dialog.close();
        resolve();
      };
      dialog.showModal();
      consent.focus();
    });
  }

  function formatKeyDateTime(value) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "—";
    return new Intl.DateTimeFormat(activeLocale(), {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    }).format(date);
  }

  function dateTimeLocalValue(value) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "";
    const pad = (part) => String(part).padStart(2, "0");
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
  }

  function selectedAdvancedApiKey() {
    return state.apiKeys.find((key) => key.id === state.advancedApiKeyId) || null;
  }

  function renderApiKeyAdvancedSettings(preferredId = null) {
    const previousId = preferredId || state.advancedApiKeyId || elements.apiKeyAdvancedSelect.value;
    const selected = state.apiKeys.find((key) => key.id === previousId) || state.apiKeys[0] || null;
    state.advancedApiKeyId = selected?.id || null;

    elements.apiKeyAdvancedSelect.replaceChildren();
    state.apiKeys.forEach((key) => {
      const option = document.createElement("option");
      option.value = key.id;
      option.textContent = `${key.name || "未命名密钥"} · ${key.maskedKey || "ccc_live_••••"}`;
      option.selected = key.id === state.advancedApiKeyId;
      elements.apiKeyAdvancedSelect.append(option);
    });

    const disabled = !selected;
    elements.apiKeyAdvancedSelect.disabled = disabled;
    elements.apiKeyTokenLimit.disabled = disabled;
    elements.apiKeyDisableAfter.disabled = disabled;
    elements.apiKeyCustomExpiration.disabled = disabled;
    elements.saveApiKeyAdvancedSettings.disabled = disabled;
    if (!selected) {
      elements.apiKeyTokenLimit.value = "";
      elements.apiKeyDisableAfter.value = "never";
      elements.apiKeyCustomExpirationRow.hidden = true;
      elements.apiKeyCustomExpiration.value = "";
      elements.apiKeyTokenLimitStatus.textContent = "尚未创建可管理的 API Key。";
      elements.apiKeyExpirationStatus.textContent = "当前设置：永不销毁";
      localizeSubtree(elements.apiKeyAdvancedDialog);
      return;
    }

    elements.apiKeyTokenLimit.value = Number.isFinite(Number(selected.tokenLimit)) && Number(selected.tokenLimit) > 0
      ? String(Math.round(Number(selected.tokenLimit)))
      : "";
    const tokensUsed = formatTokenCount(selected.tokensUsed);
    if (Number.isFinite(Number(selected.tokenLimit)) && Number(selected.tokenLimit) > 0) {
      elements.apiKeyTokenLimitStatus.textContent = `当前用量：${tokensUsed} / ${formatTokenCount(selected.tokenLimit)} Token`;
    } else {
      elements.apiKeyTokenLimitStatus.textContent = `当前用量：${tokensUsed} Token · 未设置上限`;
    }
    elements.apiKeyTokenLimitStatus.classList.toggle("limit-reached", Boolean(selected.limitReached));

    if (selected.expiresAt) {
      elements.apiKeyDisableAfter.value = "custom";
      elements.apiKeyCustomExpirationRow.hidden = false;
      elements.apiKeyCustomExpiration.value = dateTimeLocalValue(selected.expiresAt);
      elements.apiKeyExpirationStatus.textContent = `当前设置：销毁于 ${formatKeyDateTime(selected.expiresAt)}`;
    } else {
      elements.apiKeyDisableAfter.value = "never";
      elements.apiKeyCustomExpirationRow.hidden = true;
      elements.apiKeyCustomExpiration.value = "";
      elements.apiKeyExpirationStatus.textContent = "当前设置：永不销毁";
    }
    localizeSubtree(elements.apiKeyAdvancedDialog);
  }

  function updateAdvancedExpirationDraft() {
    const custom = elements.apiKeyDisableAfter.value === "custom";
    elements.apiKeyCustomExpirationRow.hidden = !custom;
    if (custom && !elements.apiKeyCustomExpiration.value) {
      elements.apiKeyCustomExpiration.value = dateTimeLocalValue(Date.now() + 24 * 60 * 60 * 1_000);
    }
  }

  async function openApiKeyAdvancedSettings(keyId = null) {
    if (!state.apiKeys.length) await loadApiKeys({ quiet: true });
    if (!state.apiKeys.length) {
      showToast("尚未创建可管理的 API Key。", "warning");
      return;
    }
    renderApiKeyAdvancedSettings(keyId);
    elements.apiKeyAdvancedDialog.showModal();
  }

  function closeApiKeyAdvancedSettings() {
    if (elements.apiKeyAdvancedDialog.open) elements.apiKeyAdvancedDialog.close();
  }

  async function saveApiKeyAdvancedSettings(event) {
    event.preventDefault();
    const key = selectedAdvancedApiKey();
    if (!key || elements.saveApiKeyAdvancedSettings.disabled) return;

    const rawLimit = elements.apiKeyTokenLimit.value.trim();
    const tokenLimit = rawLimit === "" ? null : Number(rawLimit);
    if (tokenLimit !== null && (!Number.isSafeInteger(tokenLimit) || tokenLimit < 1 || tokenLimit > 1_000_000_000_000)) {
      showToast("请输入有效的 Token 上限。", "error");
      elements.apiKeyTokenLimit.focus();
      return;
    }

    let expiresAt = null;
    const disableAfter = elements.apiKeyDisableAfter.value;
    if (disableAfter === "custom") {
      const timestamp = new Date(elements.apiKeyCustomExpiration.value).getTime();
      if (!Number.isFinite(timestamp) || timestamp <= Date.now()) {
        showToast("请选择未来的销毁时间。", "error");
        elements.apiKeyCustomExpiration.focus();
        return;
      }
      expiresAt = new Date(timestamp).toISOString();
    } else if (disableAfter !== "never") {
      const seconds = Number(disableAfter);
      if (!Number.isFinite(seconds) || seconds <= 0) {
        showToast("请选择未来的销毁时间。", "error");
        return;
      }
      expiresAt = new Date(Date.now() + seconds * 1_000).toISOString();
    }

    elements.saveApiKeyAdvancedSettings.disabled = true;
    try {
      await apiFetch(`/api-keys/${encodeURIComponent(key.id)}`, {
        method: "PATCH",
        body: JSON.stringify({ tokenLimit, expiresAt }),
      });
      await loadApiKeys({ quiet: true });
      closeApiKeyAdvancedSettings();
      showToast("API Key 高级设置已保存。", "success");
    } catch (error) {
      showToast(error.message || "无法保存 API Key 高级设置。", "error", 6_000);
    } finally {
      elements.saveApiKeyAdvancedSettings.disabled = false;
    }
  }

  async function loadApiKeys({ quiet = false } = {}) {
    const request = ++state.keyListRequest;
    try {
      const payload = await apiFetch("/api-keys", { silent: quiet, timeout: 8_000 });
      if (request !== state.keyListRequest) return;
      state.apiKeys = extractList(payload, ["apiKeys", "api_keys", "keys"]);
      state.apiKeysLoaded = true;
      if (desktopWorkspace && state.revealedKeyId && !gatewayKeyById(state.revealedKeyId)) clearRevealedApiKey();
      renderApiKeys();
    } catch (error) {
      if (request !== state.keyListRequest) return;
      elements.apiKeyCount.textContent = "读取失败";
      elements.apiKeyList.replaceChildren();
      const empty = document.createElement("div");
      empty.className = "api-key-empty";
      empty.textContent = error.message || "无法读取 API Key。";
      elements.apiKeyList.append(empty);
      if (!quiet) showToast(error.message || "无法读取 API Key。", "error");
    }
  }

  async function issueKey(settings) {
    const payload = await apiFetch("/api-keys", { method: "POST", body: JSON.stringify(settings) });
    if (!payload?.key) throw new Error("服务端未返回新密钥。");
    const { key: secret, ...record } = payload;
    if (desktopWorkspace && record.id) {
      state.apiKeys = [record, ...state.apiKeys.filter((item) => item.id !== record.id)];
    }
    clearRevealedApiKey();
    state.revealedKeyId = record.id;
    state.revealedApiKey = secret;
    await loadApiKeys({ quiet: true });
    return record;
  }

  async function createApiKey(event) {
    event.preventDefault();
    if (elements.generateApiKey.disabled) return;
    elements.generateApiKey.disabled = true;
    try {
      const record = await issueKey({
        name: elements.apiKeyName.value.trim() || undefined,
        provider: elements.apiKeyProvider.value,
        model: elements.apiKeyModel.value,
        effort: elements.apiKeyEffort.value.toLowerCase(),
        speed: elements.apiKeySpeed.value.toLowerCase(),
        permission: elements.apiKeyPermission.value,
      });
      elements.apiKeySecret.value = state.revealedApiKey;
      elements.apiKeyReveal.hidden = false;
      elements.apiKeyName.value = "";
      if (sharingSetup.creatingKey && $(".desk-nav [aria-current]")?.dataset.deskView === "keys") {
        sharingSetup.creatingKey = false;
        sharingSetup.keyId = record.id;
        $("#deskShareBackToGuide").hidden = true;
        navigateDesktop("share");
        $("#deskShareKey").focus();
      } else {
        elements.apiKeySecret.focus();
        elements.apiKeySecret.select();
      }
      showToast("API Key 已生成并安全保存，可随时点击眼睛查看。", "success", 6_000);
    } catch (error) {
      showToast(error.message || "API Key 生成失败。", "error", 6_000);
    } finally {
      elements.generateApiKey.disabled = false;
    }
  }

  async function toggleApiKeySecret(id, button, panel, input) {
    if (!panel.hidden) {
      input.value = "";
      input.type = "password";
      panel.hidden = true;
      button.classList.remove("active");
      button.setAttribute("aria-label", "查看完整密钥");
      button.setAttribute("title", "查看完整密钥");
      return;
    }
    button.disabled = true;
    try {
      const payload = await apiFetch(`/api-keys/${encodeURIComponent(id)}/secret`, { timeout: 8_000 });
      if (!payload?.key) throw new Error("无法查看此密钥。");
      input.value = payload.key;
      input.type = "text";
      panel.hidden = false;
      button.classList.add("active");
      button.setAttribute("aria-label", "隐藏完整密钥");
      button.setAttribute("title", "隐藏完整密钥");
      input.focus();
      input.select();
    } catch (error) {
      showToast(error.message || "无法查看此密钥。", "error", 6_000);
    } finally {
      button.disabled = false;
    }
  }

  async function deleteApiKey(id, button) {
    if (button.dataset.confirm !== "true") {
      button.dataset.confirm = "true";
      button.classList.add("armed");
      button.textContent = "确认删除";
      window.setTimeout(() => {
        if (!button.isConnected) return;
        button.dataset.confirm = "false";
        button.classList.remove("armed");
        button.textContent = "删除";
      }, 4_000);
      return;
    }
    button.disabled = true;
    try {
      await apiFetch(`/api-keys/${encodeURIComponent(id)}`, { method: "DELETE" });
      await loadApiKeys({ quiet: true });
      await loadUsageDashboard({ quiet: true });
      showToast("API Key 已永久删除。", "success");
    } catch (error) {
      button.disabled = false;
      showToast(error.message || "删除失败。", "error");
    }
  }

  function focusApiKeyPanel() {
    if (desktopWorkspace) navigateDesktop("keys");
    syncApiKeyFormToCurrentConfig();
    toggleModelPopover(false);
    closeSidebar();
    elements.apiGatewayPanel.scrollIntoView({ behavior: "smooth", block: "start" });
    elements.apiGatewayPanel.classList.remove("attention");
    requestAnimationFrame(() => elements.apiGatewayPanel.classList.add("attention"));
    window.setTimeout(() => elements.apiGatewayPanel.classList.remove("attention"), 1_100);
    void loadApiKeys({ quiet: true });
  }

  function accountInitials(user) {
    const value = String(user?.displayName || user?.email || "?").trim();
    return (value[0] || "?").toUpperCase();
  }

  function platformOnlineVerified(account = state.platformAccount) {
    return account?.signedIn === true && account?.online === true && account?.verification?.ok === true;
  }

  function renderPlatformAccount() {
    if (!elements.platformAccountButton) return;
    const account = state.platformAccount || {};
    const signedIn = account.signedIn === true;
    const online = platformOnlineVerified(account);
    const user = account.user || {};
    const initials = accountInitials(user);

    elements.platformAccountButton.classList.toggle("signed-out", !signedIn);
    elements.platformAccountButton.classList.toggle("signed-in", signedIn);
    elements.platformAccountButton.classList.toggle("online", online);
    elements.platformAccountAvatar.textContent = initials;
    elements.platformAccountName.textContent = signedIn ? (user.displayName || user.email) : "未登录";
    elements.platformAccountEmail.textContent = signedIn
      ? (online ? "Online Host 已启用" : user.email)
      : "登录平台以启用 Online Host";

    elements.platformSignedOutView.hidden = signedIn;
    elements.platformSignedInView.hidden = !signedIn;
    elements.platformProfileAvatar.textContent = initials;
    elements.platformProfileName.textContent = user.displayName || user.email || "—";
    elements.platformProfileEmail.textContent = user.email || "—";
    const localHomepageUrl = DEFAULT_PLATFORM_LOCAL_HOMEPAGE_URL;
    const selfHosted = account.platformScope === "lan" || account.platformScope === "public";
    const publicHomepageUrl = account.homepageUrl || (selfHosted ? account.platformUrl : DEFAULT_PLATFORM_PUBLIC_HOMEPAGE_URL);
    elements.platformLocalHomepageUrl.querySelector("code").textContent = localHomepageUrl;
    elements.platformLocalHomepageUrl.title = localHomepageUrl;
    elements.platformPublicHomepageUrl.querySelector("code").textContent = publicHomepageUrl;
    elements.platformPublicHomepageUrl.title = publicHomepageUrl;
    elements.platformPublicHomepageUrl.querySelector("span").textContent = selfHosted ? "公司平台首页" : "公网首页";
    elements.platformPublicHomepageUrl.setAttribute("aria-label", selfHosted ? "公司平台首页" : "打开公网首页");
    elements.platformProfileStatus.classList.toggle("online", online);
    elements.platformProfileStatus.classList.toggle("offline", !online);
    elements.platformProfileStatus.querySelector("span:last-child").textContent = online
      ? "Online Host 已启用"
      : state.platformAccountPending ? "正在验证 Online Host…" : "已登录";
    elements.platformHostUrl.textContent = online ? account.host.openAiBaseUrl : "尚未启用";
    const hostFailure = account.verification?.ok === false
      ? account.verification
      : account.error ? { error: account.error } : null;
    elements.platformHostError.hidden = !hostFailure;
    elements.platformHostError.textContent = hostFailure ? onlineHostFailureMessage(hostFailure) : "";
    elements.platformProfileOnlineButton.textContent = online ? "关闭 Online Host" : "启用 Online Host";
    elements.platformProfileOnlineButton.disabled = state.platformAccountPending;
    elements.platformLogoutButton.disabled = state.platformAccountPending;
    elements.platformBrowserLoginButton.disabled = state.platformAccountPending;

    [elements.platformOnlineHostButton, elements.shareOnlineButton].forEach((button) => {
      if (!button) return;
      button.disabled = state.platformAccountPending;
      button.classList.toggle("online", online);
      button.setAttribute("aria-pressed", String(online));
    });
    if (elements.platformOnlineHostButton) elements.platformOnlineHostButton.textContent = sharingAvailable ? "共享 API" : "Online Host";
    if (elements.shareOnlineButton) elements.shareOnlineButton.textContent = sharingAvailable ? "共享 API" : online ? "Stop sharing" : "Share online";
    if (sharingAvailable) {
      elements.platformProfileOnlineButton.hidden = true;
      elements.platformOnlineHostButton.removeAttribute("aria-pressed");
      elements.shareOnlineButton.removeAttribute("aria-pressed");
    }
    renderOpenAiHostEndpoint();
    renderSharingSetup();
  }

  async function openPlatformAccountDialog() {
    if (!elements.platformAccountDialog.open) elements.platformAccountDialog.showModal();
    if (state.platformAccountPending) return;
    state.platformAccountPending = true;
    state.platformAccount = { ...(state.platformAccount || {}), online: false, verification: null };
    renderPlatformAccount();
    try {
      await refreshPlatformAccount({ quiet: false });
    } finally {
      state.platformAccountPending = false;
      renderPlatformAccount();
      requestAnimationFrame(() => {
        if (state.platformAccount?.signedIn) elements.platformProfileOnlineButton.focus();
        else elements.platformBrowserLoginButton.focus();
      });
    }
  }

  function closePlatformAccountDialog() {
    if (elements.platformAccountDialog.open) elements.platformAccountDialog.close();
  }

  async function openPlatformPortal() {
    const platformUrl = state.platformAccount?.platformUrl || DEFAULT_PLATFORM_URL;
    try {
      if (window.codexDesktop?.openExternal) {
        await window.codexDesktop.openExternal(platformUrl);
        return;
      }
      const link = document.createElement("a");
      link.href = platformUrl;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.click();
    } catch (error) {
      showToast(error?.message || "无法完成浏览器授权。", "error");
    }
  }

  async function openPlatformHomepage(homepageUrl) {
    const targetUrl = homepageUrl || elements.platformPublicHomepageUrl.querySelector("code").textContent;
    try {
      if (window.codexDesktop?.openExternal) {
        await window.codexDesktop.openExternal(targetUrl);
        return;
      }
      const link = document.createElement("a");
      link.href = targetUrl;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.click();
    } catch (error) {
      showToast(error?.message || "无法打开平台首页。", "error");
    }
  }

  async function refreshPlatformAccount({ quiet = false } = {}) {
    const desktop = window.codexDesktop;
    if (!desktop?.getPlatformAccount) {
      state.platformAccount = { signedIn: false, online: false, user: null, host: null };
      renderPlatformAccount();
      return state.platformAccount;
    }
    try {
      state.platformAccount = await desktop.getPlatformAccount();
      if (state.platformAccount?.error && !quiet) {
        showToast(sharingFailure(state.platformAccount.error, onlineHostFailureMessage(state.platformAccount.verification)), "error", 8_000);
      }
    } catch (error) {
      state.platformAccount = {
        ...(state.platformAccount || {}),
        error: { message: error?.message || "连接平台失败。请确认本地 Platform 正在运行。" },
      };
      if (!quiet) showToast("连接平台失败。请确认本地 Platform 正在运行。", "error", 7_000);
    }
    renderPlatformAccount();
    return state.platformAccount;
  }

  async function loginWithPlatformBrowser() {
    if (state.platformAccountPending) return;
    const desktop = window.codexDesktop;
    if (!desktop?.platformBrowserLogin) {
      elements.platformAuthError.textContent = "仅桌面应用支持平台登录。";
      elements.platformAuthError.hidden = false;
      return;
    }
    state.platformAccountPending = true;
    elements.platformAuthError.hidden = true;
    elements.platformBrowserLoginButton.querySelector("span").textContent = "正在等待浏览器授权…";
    renderPlatformAccount();
    try {
      state.platformAccount = await desktop.platformBrowserLogin();
      showToast("浏览器授权成功。", "success");
    } catch (error) {
      elements.platformAuthError.textContent = error?.message || "无法完成浏览器授权。";
      elements.platformAuthError.hidden = false;
    } finally {
      state.platformAccountPending = false;
      elements.platformBrowserLoginButton.querySelector("span").textContent = "前往 Platform 登录";
      renderPlatformAccount();
    }
  }

  async function setPlatformOnline(requested) {
    if (state.platformAccountPending) return;
    if (!state.platformAccount?.signedIn) {
      openPlatformAccountDialog();
      showToast("请先登录平台。", "warning", 5_000);
      return;
    }
    const desktop = window.codexDesktop;
    if (!desktop?.setPlatformHostEnabled) return;
    const enabled = typeof requested === "boolean" ? requested : !platformOnlineVerified();
    sharingSetup.statusRequest += 1;
    state.platformAccountPending = true;
    renderPlatformAccount();
    try {
      const nextAccount = await desktop.setPlatformHostEnabled(enabled);
      state.platformAccount = nextAccount;
      if (nextAccount?.error || (enabled && !platformOnlineVerified(nextAccount))) {
        state.openAiHostMode = "local";
        state.onlineHostCheck = nextAccount?.verification || {
          ok: false,
          error: nextAccount?.error || { code: "ONLINE_HOST_CHECK_FAILED", message: "公网 Host 检查失败。" },
        };
        showToast(sharingFailure(nextAccount?.error, onlineHostFailureMessage(state.onlineHostCheck)), "error", 8_000);
        return;
      }
      sharingSetup.mode = null;
      state.openAiHostMode = enabled ? "online" : "local";
      state.onlineHostCheck = enabled ? nextAccount.verification : null;
      const message = sharingSetup.operation === "sharing"
        ? (enabled ? "共享已就绪" : "已停止共享。")
        : (enabled ? "Online Host 已通过平台启用。" : "Online Host 已关闭。");
      showToast(message, "success");
    } catch (error) {
      state.platformAccount = { ...state.platformAccount, online: false, verification: null, error };
      showToast(error?.message || "连接平台失败。请确认本地 Platform 正在运行。", "error", 8_000);
    } finally {
      state.platformAccountPending = false;
      renderPlatformAccount();
      await refreshDesktopSharing();
    }
  }

  async function logoutPlatformAccount() {
    if (state.platformAccountPending || !window.codexDesktop?.platformLogout) return;
    state.platformAccountPending = true;
    renderPlatformAccount();
    try {
      state.platformAccount = await window.codexDesktop.platformLogout();
      state.openAiHostMode = "local";
      closePlatformAccountDialog();
      sharingSetup.mode = null;
      showToast("已退出平台账号。", "success");
    } catch (error) {
      showToast(error?.message || "无法退出平台账号。", "error");
    } finally {
      state.platformAccountPending = false;
      renderPlatformAccount();
      await refreshDesktopSharing();
    }
  }

  function renderOpenAiHostEndpoint() {
    if (!elements.openAiHostEndpoint || !elements.openAiHostViewToggle || !elements.openAiHostViewLabel) return;
    const sharedBaseUrl = platformOnlineVerified()
      ? state.platformAccount.verification.baseUrl || state.platformAccount.host.openAiBaseUrl : "";
    const showingOnline = state.openAiHostMode === "online";
    const lan = state.platformAccount.platformScope === "lan";
    const localBaseUrl = `${location.origin}/v1`;
    const endpoint = showingOnline ? (sharedBaseUrl || (lan ? "尚未共享" : "公网 Host 未开启")) : localBaseUrl;
    elements.openAiHostEndpoint.textContent = endpoint;
    elements.openAiHostEndpoint.title = endpoint;
    elements.openAiHostViewToggle.classList.toggle("local", !showingOnline);
    elements.openAiHostViewToggle.classList.toggle("online", showingOnline && Boolean(sharedBaseUrl));
    elements.openAiHostViewToggle.classList.toggle("unavailable", showingOnline && !sharedBaseUrl);
    elements.openAiHostViewToggle.setAttribute("aria-pressed", String(showingOnline));
    const actionLabel = showingOnline ? "切换到本地 Host" : lan ? "查看内网 Host" : "查看公网 Host";
    elements.openAiHostViewToggle.setAttribute("aria-label", actionLabel);
    elements.openAiHostViewToggle.setAttribute("title", actionLabel);
    elements.openAiHostViewLabel.textContent = showingOnline
      ? (sharedBaseUrl ? (lan ? "内网 Host" : "公网 Host") : (lan ? "尚未共享" : "公网未开启"))
      : "本地 Host";
    renderOnlineHostCheck();
  }

  function onlineHostFailureMessage(result) {
    if (state.language === "zh") return result?.error?.message || "公网 Host 检查失败。";
    const messages = {
      DESKTOP_SERVER_OFFLINE: "The local API is not running.",
      ONLINE_HOST_PROVIDER_UNKNOWN: "The selected Public Host provider is unknown.",
      ONLINE_HOST_INACTIVE: "The Public Host is not enabled.",
      ONLINE_HOST_NOT_PUBLIC: "The platform returned only a local development address. Deploy the platform with a public HTTPS domain first.",
      ONLINE_HOST_PUBLIC_DNS_FAILED: "Public DNS did not return a routable address.",
      ONLINE_HOST_PUBLIC_TLS_FAILED: "The real public TLS handshake failed.",
      OPENAI_ROUTE_PUBLIC_TLS_FAILED: "The public TLS route became unstable during verification.",
      ONLINE_HOST_TIMEOUT: "The public request timed out.",
      ONLINE_HOST_UNREACHABLE: "The Public Host is unreachable.",
      OPENAI_ROUTE_TIMEOUT: "The compatible API route timed out.",
      OPENAI_ROUTE_UNREACHABLE: "The compatible API route is unreachable.",
      ONLINE_HOST_NOT_ALLOWED: "The public hostname is not in the local Host allowlist.",
      ONLINE_HOST_HEALTH_FAILED: "The public health endpoint returned an unexpected response.",
      ONLINE_HOST_AUTH_BYPASSED: "The public API accepted a request without a Gateway key.",
      ONLINE_HOST_AUTH_INVALID: "The public API authentication response is incompatible.",
      ONLINE_HOST_REQUEST_ID_MISSING: "The public API response did not include a valid Request ID.",
    };
    return messages[result?.error?.code] || "Public Host check failed.";
  }

  function renderOnlineHostCheck() {
    if (!elements.openAiHostCheck || !elements.openAiHostCheckLabel || !elements.openAiHostCheckStatus) return;
    const result = state.onlineHostCheck;
    const lan = state.platformAccount.platformScope === "lan";
    const supported = typeof window.codexDesktop?.checkOnlineHost === "function";
    elements.openAiHostCheck.disabled = state.onlineHostCheckPending || !supported;
    elements.openAiHostCheck.classList.toggle("pending", state.onlineHostCheckPending);
    elements.openAiHostCheck.classList.toggle("success", !state.onlineHostCheckPending && result?.ok === true);
    elements.openAiHostCheck.classList.toggle("failed", !state.onlineHostCheckPending && result?.ok === false);

    const buttonLabel = state.onlineHostCheckPending
      ? (state.language !== "zh" ? "Checking…" : "检查中…")
      : result
        ? (state.language !== "zh" ? "Check again" : "再次检查")
        : lan ? "检测内网连接" : (state.language !== "zh" ? "Check online" : "检查公网");
    elements.openAiHostCheckLabel.textContent = buttonLabel;
    const actionLabel = supported
      ? lan ? "检测内网连接" : (state.language !== "zh" ? "Check Public Host" : "检查公网 Host")
      : (state.language !== "zh" ? "Public Host checks are available only in the desktop app." : "仅桌面应用可以检查公网 Host。");
    elements.openAiHostCheck.setAttribute("aria-label", actionLabel);
    elements.openAiHostCheck.setAttribute("title", actionLabel);

    if (state.onlineHostCheckPending) {
      elements.openAiHostCheckStatus.hidden = false;
      elements.openAiHostCheckStatus.className = "online-host-check-status";
      elements.openAiHostCheckStatus.textContent = state.language !== "zh"
        ? "Checking the Public Host through its external address…"
        : "正在从外部地址检查公网 Host…";
      return;
    }
    if (!result) {
      elements.openAiHostCheckStatus.hidden = true;
      elements.openAiHostCheckStatus.textContent = "";
      elements.openAiHostCheckStatus.className = "online-host-check-status";
      return;
    }

    elements.openAiHostCheckStatus.hidden = false;
    elements.openAiHostCheckStatus.className = `online-host-check-status ${result.ok ? "success" : "failed"}`;
    if (result.ok) {
      const provider = result.providerLabel || result.providerId;
      elements.openAiHostCheckStatus.textContent = state.language !== "zh"
        ? `Online · ${provider} · ${result.latencyMs} ms · platform route, authentication, and Request ID verified`
        : `已在线 · ${provider} · ${result.latencyMs} ms · 平台路由、鉴权与 Request ID 正常`;
      return;
    }
    const failure = onlineHostFailureMessage(result);
    elements.openAiHostCheckStatus.textContent = state.language !== "zh" ? `Failed · ${failure}` : `失败 · ${failure}`;
  }

  async function runOnlineHostCheck({ quiet = false } = {}) {
    const desktop = window.codexDesktop;
    if (state.onlineHostCheckPending || state.platformAccountPending) return;
    if (!desktop?.checkOnlineHost) {
      if (!quiet) showToast("仅桌面应用可以检查公网 Host。", "warning", 5_000);
      return;
    }
    state.onlineHostCheckPending = true;
    state.onlineHostCheck = null;
    renderOpenAiHostEndpoint();
    try {
      const providerId = "coding-agent-platform";
      const result = await desktop.checkOnlineHost(providerId);
      state.onlineHostCheck = result;
      if (result?.ok && result?.baseUrl && result.providerId === "coding-agent-platform") {
        state.openAiHostMode = "online";
      } else if (result?.providerId === "coding-agent-platform") {
        state.openAiHostMode = "local";
        state.platformAccount = await desktop.getPlatformAccount();
        renderPlatformAccount();
      }
      if (!quiet) {
        showToast(result?.ok ? "公网 Host 检查成功。" : onlineHostFailureMessage(result),
          result?.ok ? "success" : "error", result?.ok ? 5_000 : 8_000);
      }
    } catch (error) {
      state.onlineHostCheck = {
        ok: false,
        error: { code: "ONLINE_HOST_CHECK_FAILED", message: error?.message || "公网 Host 检查失败。" },
      };
      if (!quiet) showToast(error?.message || "公网 Host 检查失败。", "error", 8_000);
    } finally {
      state.onlineHostCheckPending = false;
      renderOpenAiHostEndpoint();
    }
  }

  async function toggleOpenAiHostView() {
    const showingOnline = state.openAiHostMode === "online";
    if (showingOnline) {
      state.openAiHostMode = "local";
      renderOpenAiHostEndpoint();
      return;
    }
    if (!state.platformAccount?.signedIn) {
      showToast("请先登录平台。", "warning", 5_000);
      void openPlatformAccountDialog();
      return;
    }
    const account = await refreshPlatformAccount({ quiet: false });
    if (account?.online === true && account?.verification?.ok === true) {
      state.openAiHostMode = "online";
    } else {
      state.openAiHostMode = "local";
      showToast(onlineHostFailureMessage(account?.verification), "error", 8_000);
    }
    renderOpenAiHostEndpoint();
  }

  function setReleaseStatus(text, tone = "idle") {
    if (!elements.releaseStatus || !elements.releaseStatusText) return;
    const normalizedTone = ["idle", "success", "warning", "error", "checking"].includes(tone) ? tone : "idle";
    elements.releaseStatus.className = `release-status ${normalizedTone}`;
    elements.releaseStatusText.textContent = text;
  }

  function setReleaseBusy(busy) {
    state.releaseActionPending = Boolean(busy);
    const disabled = state.releaseActionPending || !state.releaseToolsAvailable;
    [
      elements.checkDesktopUpdates,
      elements.openDesktopRelease,
      elements.exportDiagnostics,
    ].forEach((button) => {
      if (button) button.disabled = disabled;
    });
  }

  function desktopUpdateErrorMessage(update) {
    const code = update?.lastError?.code;
    if (code === "UPDATE_TASKS_ACTIVE") return "仍有 Agent 任务正在运行；请完成或取消任务后再安装。";
    if (code === "UPDATE_INTEGRITY_FAILED") return "更新文件安全校验失败，未执行安装。";
    if (code === "UPDATE_NETWORK_FAILED") return "无法连接更新服务，请检查网络后重试。";
    return "更新操作失败。";
  }

  function renderUpdateCheckCard(update) {
    if (!elements.checkDesktopUpdates || !elements.checkDesktopUpdatesTitle || !elements.checkDesktopUpdatesDescription) return;
    const status = String(update?.status || "idle");
    let title = "检查更新";
    let description = "连接 GitHub Releases，不会上传项目数据";
    if (status === "checking") title = "正在检查 GitHub 更新…";
    else if (status === "not-available") {
      title = "当前已是最新版本。";
      if (update?.currentVersion) description = `v${update.currentVersion}`;
    } else if (status === "available") {
      title = "发现可用的新版本。";
      if (update?.latestVersion) description = `v${update.latestVersion}`;
    } else if (status === "error") title = desktopUpdateErrorMessage(update);
    elements.checkDesktopUpdates.dataset.updateStatus = status;
    elements.checkDesktopUpdates.setAttribute("aria-busy", String(status === "checking"));
    elements.checkDesktopUpdatesTitle.textContent = title;
    elements.checkDesktopUpdatesDescription.textContent = description;
  }

  function renderDesktopUpdate(update = state.desktopUpdate) {
    if (!update || typeof update !== "object") return;
    state.desktopUpdate = update;
    state.releaseUrl = update.releaseUrl || null;
    const status = String(update.status || "idle");
    renderUpdateCheckCard(update);
    const percent = Math.max(0, Math.min(100, Number(update.progress?.percent) || 0));
    const downloading = status === "downloading";
    elements.releaseDownloadProgress.hidden = !downloading;
    elements.releaseDownloadProgress.setAttribute("aria-valuenow", String(Math.round(percent)));
    elements.releaseDownloadProgressBar.style.width = `${percent}%`;

    let showAction = false;
    let actionLabel = "查看新版本";
    if (status === "available") {
      showAction = Boolean(update.releaseUrl || update.canDownload);
      actionLabel = update.canDownload
        ? (update.mode === "portable" ? "下载新版 Portable" : "下载更新")
        : "查看新版本";
    } else if (status === "downloaded") {
      showAction = Boolean(update.canInstall);
      actionLabel = update.mode === "portable" ? "启动新版 Portable" : "立即重启并安装";
    } else if (status === "error" && update.releaseUrl) {
      showAction = true;
    }
    elements.openDesktopRelease.hidden = !showAction;
    elements.releaseActionLabel.textContent = actionLabel;
    elements.availableReleaseVersion.textContent = update.latestVersion
      ? `版本 ${update.latestVersion}${downloading ? ` · ${Math.round(percent)}%` : ""}`
      : "打开 GitHub Release 页面";

    if (status === "checking") setReleaseStatus("正在检查 GitHub 更新…", "checking");
    else if (status === "available") setReleaseStatus("发现可用的新版本。", "warning");
    else if (status === "not-available") setReleaseStatus("当前已是最新版本。", "success");
    else if (status === "downloading") setReleaseStatus("正在下载更新…", "checking");
    else if (status === "downloaded") {
      setReleaseStatus(update.mode === "portable" ? "新版 Portable 已下载，可以启动。" : "更新已下载，可以重启安装。", "success");
    } else if (status === "installing") {
      setReleaseStatus(update.mode === "portable" ? "正在启动新版 Portable…" : "正在重启并安装更新…", "checking");
    } else if (status === "error") {
      setReleaseStatus(desktopUpdateErrorMessage(update), "error");
    } else setReleaseStatus("设置工具已就绪", "success");
  }

  function openSettingsDialog() {
    if (!elements.settingsDialog.open) elements.settingsDialog.showModal();
    void refreshPlatformAccount({ quiet: true });
  }

  function renderClaudeConnection(status = {}) {
    state.claudeStatus = status;
    elements.claudeConnectionStatus.textContent = status.modelCount ? "Claude 模型已同步"
      : status.configured ? "Claude API Key 已配置" : "Claude 未连接";
    elements.syncClaudeConnection.textContent = status.configured ? "同步 Claude 模型" : "连接 Claude";
    renderDesktopConnections();
  }

  async function loadClaudeConnectionStatus() {
    if (!window.codexDesktop?.getClaudeStatus) return;
    elements.claudeConnectionSettings.hidden = false;
    try {
      const status = await window.codexDesktop.getClaudeStatus();
      renderClaudeConnection(status);
      if (desktopWorkspace && status.ok === false && status.message) {
        $("#deskClaudeError").textContent = status.message;
        $("#deskClaudeError").hidden = false;
      }
      if (status.modelCount) await loadModels();
    } catch {
      renderClaudeConnection({ ok: false });
    }
  }

  async function syncClaudeConnection(event) {
    event.preventDefault();
    if (!window.codexDesktop?.syncClaudeModels || elements.syncClaudeConnection.disabled) return;
    const key = elements.claudeConnectionKey.value.trim() || undefined;
    elements.claudeConnectionKey.value = "";
    elements.syncClaudeConnection.disabled = true;
    if (desktopWorkspace) $("#deskClaudeError").hidden = true;
    renderDesktopConnections();
    try {
      const status = await window.codexDesktop.syncClaudeModels(key);
      renderClaudeConnection(status);
      if (!status.ok) throw new Error(status.message);
      if (!status.configured) {
        if (desktopWorkspace) setClaudeEditor(true);
        showToast("请输入 Claude Console API Key。", "warning");
        return;
      }
      await loadModels();
      if (desktopWorkspace) setClaudeEditor(false);
      showToast("Claude API Key 已验证，模型已同步。", "success");
    } catch (error) {
      if (desktopWorkspace) {
        $("#deskClaudeError").textContent = error.message || "无法同步 Claude 模型，请检查网络和 API Key。";
        $("#deskClaudeError").hidden = false;
        if (!$("#deskClaudeEditor").hidden) elements.claudeConnectionKey.focus();
      }
      showToast(error.message || "无法同步 Claude 模型，请检查网络和 API Key。", "error");
    } finally {
      elements.syncClaudeConnection.disabled = false;
      renderDesktopConnections();
    }
  }

  function closeSettingsDialog() {
    if (elements.settingsDialog.open) elements.settingsDialog.close();
  }

  async function checkDesktopUpdates() {
    if (state.releaseActionPending || !state.releaseToolsAvailable) return;
    setReleaseBusy(true);
    renderDesktopUpdate({ ...state.desktopUpdate, status: "checking", lastError: null, progress: null });
    try {
      const result = await window.codexDesktop.checkForUpdates();
      renderDesktopUpdate(result);
      if (result?.status === "not-available") showToast("当前已是最新版本。", "success", 5_000);
      else if (result?.status === "available") showToast("发现可用的新版本。", "success", 6_000);
    } catch (error) {
      let latestState = null;
      try {
        latestState = await window.codexDesktop.getUpdateState();
      } catch {
        // The renderer still provides an explicit failure state below.
      }
      const failureState = latestState?.status === "error"
        ? latestState
        : { ...state.desktopUpdate, status: "error", lastError: { code: error?.code || "UPDATE_FAILED" } };
      renderDesktopUpdate(failureState);
      showToast(desktopUpdateErrorMessage(failureState), "error", 6_000);
    } finally {
      setReleaseBusy(false);
    }
  }

  async function runDesktopUpdateAction() {
    if (state.releaseActionPending || !state.releaseToolsAvailable) return;
    const update = state.desktopUpdate;
    if (update?.status === "available" && update.canDownload) {
      setReleaseBusy(true);
      try {
        renderDesktopUpdate(await window.codexDesktop.downloadUpdate());
      } catch (error) {
        renderDesktopUpdate(state.desktopUpdate);
        showToast("更新下载失败。", "error", 8_000);
      } finally {
        setReleaseBusy(false);
      }
      return;
    }
    if (update?.status === "downloaded" && update.canInstall) {
      setReleaseBusy(true);
      try {
        renderDesktopUpdate(await window.codexDesktop.installUpdate());
      } catch (error) {
        renderDesktopUpdate(state.desktopUpdate);
        showToast("无法安装更新。", "error", 8_000);
      } finally {
        setReleaseBusy(false);
      }
      return;
    }
    if (!state.releaseUrl) return;
    try {
      await window.codexDesktop.openExternal(state.releaseUrl);
    } catch (error) {
      showToast(error?.message || "无法打开 GitHub Release 页面。", "error");
    }
  }

  async function exportDesktopDiagnostics() {
    if (state.releaseActionPending || !state.releaseToolsAvailable) return;
    setReleaseBusy(true);
    setReleaseStatus("正在导出诊断…", "checking");
    try {
      const result = await window.codexDesktop.exportDiagnostics();
      if (result?.canceled) {
        setReleaseStatus("设置工具已就绪", "idle");
      } else {
        setReleaseStatus("诊断报告已导出。", "success");
        showToast(result?.fileName ? `诊断报告已导出：${result.fileName}` : "诊断报告已导出。", "success");
      }
    } catch (error) {
      setReleaseStatus("诊断导出失败。", "error");
      showToast(error?.message || "诊断导出失败。", "error", 6_000);
    } finally {
      setReleaseBusy(false);
    }
  }

  async function initializeReleaseTools() {
    const desktop = window.codexDesktop;
    if (
      !desktop?.getPlatform
      || !desktop?.getUpdateState
      || !desktop?.checkForUpdates
      || !desktop?.downloadUpdate
      || !desktop?.installUpdate
      || !desktop?.onUpdateState
      || !desktop?.openExternal
      || !desktop?.exportDiagnostics
    ) {
      state.releaseToolsAvailable = false;
      elements.desktopAppVersion.textContent = "Web";
      setReleaseBusy(false);
      setReleaseStatus("仅桌面应用支持更新与诊断。", "warning");
      return;
    }
    try {
      state.desktopUpdateUnsubscribe?.();
      state.desktopUpdateUnsubscribe = desktop.onUpdateState((update) => renderDesktopUpdate(update));
      const platform = await desktop.getPlatform();
      elements.desktopAppVersion.textContent = platform?.appVersion ? `v${platform.appVersion}` : "—";
      state.releaseToolsAvailable = true;
      renderDesktopUpdate(await desktop.getUpdateState());
      setReleaseBusy(false);
    } catch (error) {
      state.releaseToolsAvailable = false;
      setReleaseBusy(false);
      setReleaseStatus("仅桌面应用支持更新与诊断。", "error");
    }
  }

  async function initializeDesktopPreferences() {
    const desktop = window.codexDesktop;
    elements.minimizeToTrayToggle.disabled = true;
    elements.desktopPortInput.disabled = true;
    elements.saveDesktopPort.disabled = true;
    if (!desktop?.getPreferences) return;
    try {
      const preferences = await desktop.getPreferences();
      elements.minimizeToTrayToggle.checked = preferences?.minimizeToTray === true;
      elements.minimizeToTrayToggle.disabled = !desktop?.setMinimizeToTray;
      const savedPort = Number(preferences?.port);
      elements.desktopPortInput.value = Number.isInteger(savedPort) && savedPort > 0 ? String(savedPort) : "4310";
      const managed = preferences?.portManagedByEnvironment === true;
      elements.desktopPortHint.textContent = managed
        ? "当前由 CODEX_DESKTOP_PORT 覆盖；保存值将在移除变量后生效"
        : "默认为 4310；修改后重启程序生效";
      elements.desktopPortInput.disabled = !desktop?.setDesktopPort;
      elements.saveDesktopPort.disabled = !desktop?.setDesktopPort;
      return preferences?.language;
    } catch {
      elements.minimizeToTrayToggle.checked = false;
      elements.desktopPortInput.value = "4310";
    }
  }

  async function updateDesktopPort(event) {
    event.preventDefault();
    const desktop = window.codexDesktop;
    if (!desktop?.setDesktopPort || elements.desktopPortInput.disabled) return;
    const port = Number(elements.desktopPortInput.value);
    if (!Number.isInteger(port) || port < 1 || port > 65_535) {
      showToast(state.language !== "zh" ? "Enter a port between 1 and 65535." : "请输入 1 到 65535 之间的端口。", "error", 6_000);
      elements.desktopPortInput.focus();
      return;
    }
    elements.desktopPortInput.disabled = true;
    elements.saveDesktopPort.disabled = true;
    try {
      const preferences = await desktop.setDesktopPort(port);
      elements.desktopPortInput.value = String(preferences?.port ?? port);
      showToast(
        preferences?.restartRequired
          ? (state.language !== "zh" ? `Port ${port} saved. Restart the app to apply it.` : `端口 ${port} 已保存，重启程序后生效。`)
          : (state.language !== "zh" ? `Port ${port} is already active.` : `端口 ${port} 已经生效。`),
        "success",
        6_000,
      );
    } catch (error) {
      let message = error?.message || "无法保存 API 端口。";
      if (state.language !== "zh") {
        message = /占用/.test(message)
          ? `Port ${port} is already in use. Choose another port.`
          : "Unable to save the API port.";
      }
      showToast(message, "error", 6_000);
    } finally {
      elements.desktopPortInput.disabled = false;
      elements.saveDesktopPort.disabled = false;
    }
  }

  async function updateTrayPreference() {
    const desktop = window.codexDesktop;
    if (!desktop?.setMinimizeToTray || elements.minimizeToTrayToggle.disabled) return;
    const previous = !elements.minimizeToTrayToggle.checked;
    const requested = elements.minimizeToTrayToggle.checked;
    elements.minimizeToTrayToggle.disabled = true;
    try {
      const preferences = await desktop.setMinimizeToTray(requested);
      const enabled = preferences?.minimizeToTray === true;
      elements.minimizeToTrayToggle.checked = enabled;
      showToast(
        enabled ? "已开启托盘模式，关闭窗口后 Host 将继续运行。" : "托盘模式已关闭，关闭窗口将退出程序。",
        "success",
      );
    } catch (error) {
      elements.minimizeToTrayToggle.checked = previous;
      showToast(error?.message || "无法更新托盘设置。", "error", 6_000);
    } finally {
      elements.minimizeToTrayToggle.disabled = false;
    }
  }

  function bindEvents() {
    elements.settingsButton.addEventListener("click", openSettingsDialog);
    elements.closeSettingsDialog.addEventListener("click", closeSettingsDialog);
    elements.settingsDialog.addEventListener("click", (event) => {
      if (event.target === elements.settingsDialog) closeSettingsDialog();
    });
    elements.minimizeToTrayToggle.addEventListener("change", () => void updateTrayPreference());
    elements.desktopPortForm.addEventListener("submit", (event) => void updateDesktopPort(event));
    elements.platformAccountButton.addEventListener("click", openPlatformAccountDialog);
    elements.closePlatformAccountDialog.addEventListener("click", closePlatformAccountDialog);
    elements.platformAccountDialog.addEventListener("click", (event) => {
      if (event.target === elements.platformAccountDialog) closePlatformAccountDialog();
    });
    elements.platformBrowserLoginButton.addEventListener("click", () => void loginWithPlatformBrowser());
    elements.platformLocalHomepageUrl.addEventListener("click", () => void openPlatformHomepage(DEFAULT_PLATFORM_LOCAL_HOMEPAGE_URL));
    elements.platformPublicHomepageUrl.addEventListener("click", () => void openPlatformHomepage());
    elements.platformLogoutButton.addEventListener("click", () => void logoutPlatformAccount());
    for (const button of [elements.platformProfileOnlineButton, elements.platformOnlineHostButton, elements.shareOnlineButton]) {
      button.addEventListener("click", () => {
        if (!sharingAvailable) return void setPlatformOnline();
        closePlatformAccountDialog();
        sharingSetup.mode = null;
        sharingSetup.editing = false;
        sharingSetup.modeError = null;
        navigateDesktop("share");
      });
    }
    elements.openPlatformPortal.addEventListener("click", () => void openPlatformPortal());
    elements.themeDarkButton.addEventListener("click", () => setTheme("dark", { notify: true }));
    elements.themeLightButton.addEventListener("click", () => setTheme("light", { notify: true }));
    elements.languageSelect.addEventListener("change", (event) => {
      setLanguage(event.target.value);
    });
    elements.refreshCodexReadiness.addEventListener("click", () => void checkCodexReadiness({ quiet: false }));
    elements.connectChatGpt.addEventListener("click", () => void connectChatGpt());
    elements.cancelCodexLogin.addEventListener("click", () => {
      void window.codexDesktop?.cancelCodingAgentLogin?.().catch(() => {});
    });
    elements.copyCodexLoginCommand.addEventListener("click", () => {
      void copyPlainText("codex login", "登录命令已复制。");
    });
    elements.checkDesktopUpdates.addEventListener("click", () => void checkDesktopUpdates());
    elements.openDesktopRelease.addEventListener("click", () => void runDesktopUpdateAction());
    elements.exportDiagnostics.addEventListener("click", () => void exportDesktopDiagnostics());
    elements.openLocalLegal?.addEventListener("click", () => {
      window.location.href = "/legal/index.html#terms";
    });
    elements.taskPrompt.addEventListener("input", updateCharCount);
    elements.taskPrompt.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
        event.preventDefault();
        void startTask();
      }
    });
    elements.addImagesButton.addEventListener("click", () => elements.imageInput.click());
    elements.addFilesButton.addEventListener("click", () => elements.fileInput.click());
    elements.imageInput.addEventListener("change", (event) => addSelectedImages(event.target.files || []));
    elements.fileInput.addEventListener("change", (event) => addSelectedImages(event.target.files || []));
    ["dragenter", "dragover"].forEach((type) => {
      elements.promptShell.addEventListener(type, (event) => {
        if (![...(event.dataTransfer?.types || [])].includes("Files")) return;
        event.preventDefault();
        if (type === "dragenter") state.imageDragDepth += 1;
        if (!state.runRequestPending && !isTaskActive()) elements.promptShell.classList.add("dragging-images");
      });
    });
    elements.promptShell.addEventListener("dragleave", () => {
      state.imageDragDepth = Math.max(0, state.imageDragDepth - 1);
      if (!state.imageDragDepth) elements.promptShell.classList.remove("dragging-images");
    });
    elements.promptShell.addEventListener("drop", (event) => {
      if (![...(event.dataTransfer?.types || [])].includes("Files")) return;
      event.preventDefault();
      state.imageDragDepth = 0;
      elements.promptShell.classList.remove("dragging-images");
      addSelectedImages(event.dataTransfer?.files || []);
    });
    elements.projectPath.addEventListener("input", () => {
      state.projectPathDraft = elements.projectPath.value.trim();
      state.selectedProject = { path: state.projectPathDraft };
      setStoredValue("codex.projectPath", state.projectPathDraft);
      elements.projectNote.textContent = "可粘贴 Windows 完整路径，或使用原生目录选择器";
    });
    elements.projectModeProject.addEventListener("click", () => setProjectlessMode(false));
    elements.projectModeNone.addEventListener("click", () => setProjectlessMode(true));
    elements.pickProjectButton.addEventListener("click", () => void pickProject());
    elements.folderFallback.addEventListener("change", handleBrowserFolder);
    elements.runButton.addEventListener("click", () => void startTask());
    elements.openApiTestBench.addEventListener("click", newTask);
    elements.closeApiTestBench.addEventListener("click", hideApiTestBench);
    elements.refreshHistory.addEventListener("click", () => void loadHistory());
    elements.clearLog.addEventListener("click", clearLogs);
    elements.copyResult.addEventListener("click", () => void copyResult());
    elements.sidebarOpen.addEventListener("click", openSidebar);
    elements.sidebarClose.addEventListener("click", closeSidebar);
    elements.sidebarScrim.addEventListener("click", closeSidebar);

    elements.modelTrigger.addEventListener("click", () => {
      const opened = toggleModelPopover();
      if (opened) requestAnimationFrame(() => $(".setting-row", elements.modelPopover)?.focus());
    });
    elements.modelTrigger.addEventListener("keydown", (event) => {
      if (["ArrowDown", "ArrowUp"].includes(event.key)) {
        event.preventDefault();
        toggleModelPopover(true);
        const rows = $$(".setting-row, .reset-setting", elements.modelPopover);
        requestAnimationFrame(() => rows[event.key === "ArrowDown" ? 0 : rows.length - 1]?.focus());
      }
    });
    $$(".setting-row", elements.modelPopover).forEach((row) => {
      row.addEventListener("click", () => openSubmenu(row.dataset.setting, true));
      row.addEventListener("keydown", handleMainMenuKeydown);
    });
    elements.resetSettings.addEventListener("click", resetSettings);
    elements.resetSettings.addEventListener("keydown", handleMainMenuKeydown);
    elements.createKeyFromConfig.addEventListener("click", focusApiKeyPanel);
    elements.createKeyFromConfig.addEventListener("keydown", handleMainMenuKeydown);
    document.addEventListener("pointerdown", (event) => {
      if (!elements.modelPopover.hidden && !elements.modelControl.contains(event.target)) toggleModelPopover(false);
    });

    $$('input[name="permission"]').forEach((input) => {
      input.addEventListener("change", () => {
        if (input.checked && input.value === "danger-full-access") {
          showToast("完全访问允许修改项目外文件，请确认任务来源可信。", "warning", 6_000);
        }
      });
    });

    elements.manageApiKeysButton.addEventListener("click", focusApiKeyPanel);
    elements.gatewayHostToggle.addEventListener("click", () => void toggleGatewayHost());
    elements.openAiHostCheck.addEventListener("click", () => void runOnlineHostCheck());
    elements.openAiHostViewToggle.addEventListener("click", toggleOpenAiHostView);
    elements.gatewayKeyFilter.addEventListener("change", () => {
      state.gatewayKeyFilter = elements.gatewayKeyFilter.value || "all";
      renderGatewayMonitor();
    });
    elements.refreshGatewayMonitor.addEventListener("click", () => {
      void refreshGatewayMonitorData({ quiet: false, includeUsage: true, includeKeys: true });
    });
    elements.apiKeyForm.addEventListener("submit", (event) => void createApiKey(event));
    elements.apiKeyModel.addEventListener("change", () => syncApiKeyEffortOptions());
    elements.apiKeyProvider.addEventListener("change", () => {
      if (desktopWorkspace) clearRevealedApiKey();
      populateApiKeyModelOptions();
      syncApiKeyEffortOptions();
    });
    elements.claudeConnectionForm.addEventListener("submit", (event) => void syncClaudeConnection(event));
    elements.openApiKeyAdvancedSettings.addEventListener("click", () => void openApiKeyAdvancedSettings());
    elements.closeApiKeyAdvancedSettings.addEventListener("click", closeApiKeyAdvancedSettings);
    elements.cancelApiKeyAdvancedSettings.addEventListener("click", closeApiKeyAdvancedSettings);
    elements.apiKeyAdvancedDialog.addEventListener("click", (event) => {
      if (event.target === elements.apiKeyAdvancedDialog) closeApiKeyAdvancedSettings();
    });
    elements.apiKeyAdvancedForm.addEventListener("submit", (event) => void saveApiKeyAdvancedSettings(event));
    elements.apiKeyAdvancedSelect.addEventListener("change", () => {
      state.advancedApiKeyId = elements.apiKeyAdvancedSelect.value || null;
      renderApiKeyAdvancedSettings(state.advancedApiKeyId);
    });
    elements.apiKeyDisableAfter.addEventListener("change", updateAdvancedExpirationDraft);
    elements.copyApiKey.addEventListener("click", () => {
      void copyPlainText(state.revealedApiKey, "API Key 已复制到剪贴板。");
    });
    elements.hideApiKeySecret.addEventListener("click", clearRevealedApiKey);
    elements.copyApiExample.addEventListener("click", () => {
      void copyPlainText(elements.apiExampleCode.textContent, "调用示例已复制。");
    });
    elements.refreshApiKeys.addEventListener("click", () => void loadApiKeys({ quiet: false }));
    elements.resetUsageDashboard.addEventListener("click", () => void resetUsageStatistics());
    elements.refreshUsageDashboard.addEventListener("click", () => void loadUsageDashboard({ quiet: false }));

    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        if (!elements.settingSubmenu.hidden) {
          event.preventDefault();
          closeSubmenu(true);
        } else if (!elements.modelPopover.hidden) {
          event.preventDefault();
          toggleModelPopover(false);
          elements.modelTrigger.focus();
        } else if (elements.apiKeyAdvancedDialog.open) {
          closeApiKeyAdvancedSettings();
        } else if (document.body.classList.contains("sidebar-visible")) {
          closeSidebar();
        }
      }
      if ((event.ctrlKey || event.metaKey) && ["n", "t"].includes(event.key.toLowerCase())) {
        event.preventDefault();
        newTask();
      }
    });

    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) {
        connectWebSocket();
        void checkHealth();
        void loadGatewayHost({ quiet: true });
        void refreshGatewayMonitorData({ quiet: true, includeUsage: true });
        if (state.currentTask?.id && isTaskActive()) void refreshCurrentTask();
      }
    });
    window.addEventListener("online", () => {
      void checkHealth({ quiet: false });
      connectWebSocket();
      if (platformOnlineVerified()) void runOnlineHostCheck({ quiet: true });
    });
    window.addEventListener("offline", () => setConnection("offline", "网络不可用"));
    window.addEventListener("beforeunload", () => {
      state.selectedImages.forEach((entry) => {
        if (entry.previewUrl) URL.revokeObjectURL(entry.previewUrl);
      });
      localizationObserver?.disconnect();
      state.desktopUpdateUnsubscribe?.();
      closeTaskStreams();
      if (state.gatewayMonitorTimer) clearInterval(state.gatewayMonitorTimer);
      if (state.onlineHostMonitorTimer) clearInterval(state.onlineHostMonitorTimer);
      if (state.socketRetry) clearTimeout(state.socketRetry);
      state.socket?.close();
    });
  }

  async function initialize() {
    if (desktopWorkspace) initializeDesktopWorkspace();
    initializeTheme();
    initializeLocalization(await initializeDesktopPreferences());
    await requireLocalTermsAcceptance();
    elements.restEndpoint.textContent = `${location.origin}${API_BASE}`;
    renderOpenAiHostEndpoint();
    renderPlatformAccount();
    populateApiKeyModelOptions();
    loadStoredPreferences();
    syncApiKeyFormToCurrentConfig();
    bindEvents();
    updateCharCount();
    renderSelectedImages();
    renderAllLogs();
    renderTimeline();
    setResult("");
    setConnection("checking", "正在连接");
    connectWebSocket();
    // Keep readiness and model discovery off the dashboard's initial render path.
    void checkCodexReadiness({ quiet: true });
    void loadClaudeConnectionStatus();
    void initializeReleaseTools();
    void refreshPlatformAccount({ quiet: true });

    const results = await Promise.allSettled([
      checkHealth({ quiet: true }),
      loadProjects(),
      loadHistory({ quiet: true }),
      loadApiKeys({ quiet: true }),
      loadUsageDashboard({ quiet: true }),
      loadGatewayHost({ quiet: true }),
    ]);
    if (results[0].status === "rejected") setConnection("offline", "本地服务离线");
    window.setInterval(() => void checkHealth({ quiet: true }), 30_000);
    state.gatewayMonitorTimer = window.setInterval(() => {
      if (!document.hidden) void refreshGatewayMonitorData({ quiet: true, includeUsage: false });
      if (!document.hidden && (sharingSetup.lan?.active || sharingSetup.tailscale?.active || $(".desk-nav [aria-current]")?.dataset.deskView === "share")) {
        void refreshDesktopSharing().then(() => { if (desktopWorkspace) quickConnect.renderQuick(); });
      }
    }, 5_000);
    state.onlineHostMonitorTimer = window.setInterval(() => {
      if (!document.hidden && platformOnlineVerified()) void runOnlineHostCheck({ quiet: true });
    }, 5 * 60_000);
    window.setInterval(() => {
      if (!document.hidden) void loadUsageDashboard({ quiet: true });
    }, 15_000);
  }

  void initialize();
})();
