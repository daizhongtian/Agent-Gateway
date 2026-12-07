"use strict";

(() => {
  document.documentElement.classList.toggle("desktop-app", Boolean(window.codexDesktop));
  try {
    const stored = localStorage.getItem("codex.theme");
    document.documentElement.dataset.theme = stored === "light" ? "light" : "dark";
  } catch {
    document.documentElement.dataset.theme = "dark";
  }
})();
