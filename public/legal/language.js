"use strict";

try {
  if (localStorage.getItem("codex.language") === "zh") {
    document.documentElement.lang = "zh-CN";
    document.title = "法律、隐私与安全 · Agent Gateway";
  }
} catch {
  // The English document works even if storage is unavailable.
}
