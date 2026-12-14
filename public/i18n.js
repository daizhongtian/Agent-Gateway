import { EN_TEXT, EN_PATTERNS } from "./modules/english.js";

// An explicit choice survives restarts. Fresh and retired locales start in English.
export function normalizeLanguage(value) {
  return String(value ?? "").toLowerCase().split(/[-_]/)[0] === "zh" ? "zh" : "en";
}

export function translateToEnglish(value) {
  const source = String(value ?? "");
  const match = source.match(/^(\s*)([\s\S]*?)(\s*)$/);
  if (!match || !match[2]) return source;
  const [, leading, content, trailing] = match;
  let translated = Object.hasOwn(EN_TEXT, content) ? EN_TEXT[content] : null;
  if (!translated) {
    for (const [pattern, replacement] of EN_PATTERNS) {
      if (!pattern.test(content)) continue;
      translated = content.replace(pattern, replacement);
      break;
    }
  }
  if (!translated) {
    const embedded = content
      .replaceAll("检查并修复这个项目", "Inspect and fix this project")
      .replaceAll(
        "# 可选附件：先 POST /external/uploads/files，再把返回的 file.id 放入 fileIds",
        "# Optional file: POST /external/uploads/files first, then put file.id into fileIds",
      );
    if (embedded !== content) translated = embedded;
  }
  return translated ? `${leading}${translated}${trailing}` : source;
}
