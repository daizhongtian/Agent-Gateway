"use strict";

const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld(
  "codexDesktop",
  Object.freeze({
    pickProject: () => ipcRenderer.invoke("desktop:pick-project"),
    getPlatform: () => ipcRenderer.invoke("desktop:get-platform"),
    getPlatformAccount: () => ipcRenderer.invoke("desktop:get-platform-account"),
    configurePlatformConnection: (settings) => ipcRenderer.invoke("desktop:configure-platform-connection", settings),
    getApiSharing: (inspect) => ipcRenderer.invoke("desktop:get-api-sharing", inspect),
    startLanSharing: (address) => ipcRenderer.invoke("desktop:start-lan-sharing", address),
    startTailscaleSharing: () => ipcRenderer.invoke("desktop:start-tailscale-sharing"),
    stopApiSharing: () => ipcRenderer.invoke("desktop:stop-api-sharing"),
    platformBrowserLogin: () => ipcRenderer.invoke("desktop:platform-browser-login"),
    platformLogout: () => ipcRenderer.invoke("desktop:platform-logout"),
    setPlatformHostEnabled: (enabled) => ipcRenderer.invoke("desktop:set-platform-host-enabled", enabled),
    getPreferences: () => ipcRenderer.invoke("desktop:get-preferences"),
    setInterfaceLanguage: (language) => ipcRenderer.invoke("desktop:set-interface-language", language),
    setMinimizeToTray: (enabled) => ipcRenderer.invoke("desktop:set-minimize-to-tray", enabled),
    setDesktopPort: (port) => ipcRenderer.invoke("desktop:set-port", port),
    openExternal: (url) => ipcRenderer.invoke("desktop:open-external", url),
    checkCodexReadiness: () => ipcRenderer.invoke("desktop:check-codex-readiness"),
    getClaudeStatus: () => ipcRenderer.invoke("desktop:get-claude-status"),
    syncClaudeModels: (apiKey) => ipcRenderer.invoke("desktop:sync-claude-models", apiKey),
    connectCodingAgent: (providerId) => ipcRenderer.invoke("desktop:connect-coding-agent", providerId),
    cancelCodingAgentLogin: () => ipcRenderer.invoke("desktop:cancel-coding-agent-login"),
    exportUserData: (preferences) => ipcRenderer.invoke("desktop:export-user-data", preferences),
    importUserData: () => ipcRenderer.invoke("desktop:import-user-data"),
    exportDiagnostics: () => ipcRenderer.invoke("desktop:export-diagnostics"),
    getUpdateState: () => ipcRenderer.invoke("desktop:get-update-state"),
    checkForUpdates: () => ipcRenderer.invoke("desktop:check-for-updates"),
    downloadUpdate: () => ipcRenderer.invoke("desktop:download-update"),
    installUpdate: () => ipcRenderer.invoke("desktop:install-update"),
    onUpdateState: (callback) => {
      if (typeof callback !== "function") throw new TypeError("An update state callback is required.");
      const listener = (_event, state) => callback(state);
      ipcRenderer.on("desktop:update-state", listener);
      return () => ipcRenderer.removeListener("desktop:update-state", listener);
    },
    checkOnlineHost: (providerId) => ipcRenderer.invoke("desktop:check-online-host", providerId),
  }),
);
