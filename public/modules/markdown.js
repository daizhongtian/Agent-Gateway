export function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

export function escapeAttribute(value) {
  return escapeHtml(value).replaceAll("`", "&#096;");
}

function inlineMarkdown(text) {
  let escaped = escapeHtml(text);
  const codeSlots = [];
  escaped = escaped.replace(/`([^`\n]+)`/g, (_, code) => {
    const token = `@@INLINECODE${codeSlots.length}@@`;
    codeSlots.push(`<code>${code}</code>`);
    return token;
  });
  escaped = escaped
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>')
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/__([^_]+)__/g, "<strong>$1</strong>")
    .replace(/(^|[^*])\*([^*\n]+)\*/g, "$1<em>$2</em>")
    .replace(/(^|[^_])_([^_\n]+)_/g, "$1<em>$2</em>");
  codeSlots.forEach((html, index) => {
    escaped = escaped.replace(`@@INLINECODE${index}@@`, html);
  });
  return escaped;
}

export function markdownToHtml(markdown) {
  const lines = String(markdown || "").replace(/\r\n?/g, "\n").split("\n");
  const html = [];
  let inCode = false;
  let codeLanguage = "";
  let codeLines = [];
  let listType = null;
  let paragraph = [];

  const flushParagraph = () => {
    if (!paragraph.length) return;
    html.push(`<p>${inlineMarkdown(paragraph.join(" "))}</p>`);
    paragraph = [];
  };
  const closeList = () => {
    if (!listType) return;
    html.push(`</${listType}>`);
    listType = null;
  };
  const openList = (type) => {
    if (listType === type) return;
    closeList();
    flushParagraph();
    listType = type;
    html.push(`<${type}>`);
  };
  const flushCode = () => {
    html.push(`<pre${codeLanguage ? ` data-language="${escapeAttribute(codeLanguage)}"` : ""}><code>${escapeHtml(codeLines.join("\n"))}</code></pre>`);
    codeLines = [];
    codeLanguage = "";
  };

  lines.forEach((line) => {
    const fence = line.match(/^\s*```\s*([^\s`]*)/);
    if (fence) {
      if (inCode) {
        inCode = false;
        flushCode();
      } else {
        flushParagraph();
        closeList();
        inCode = true;
        codeLanguage = fence[1] || "";
      }
      return;
    }
    if (inCode) {
      codeLines.push(line);
      return;
    }
    if (!line.trim()) {
      flushParagraph();
      closeList();
      return;
    }
    const heading = line.match(/^(#{1,3})\s+(.+)$/);
    if (heading) {
      flushParagraph();
      closeList();
      const level = heading[1].length;
      html.push(`<h${level}>${inlineMarkdown(heading[2])}</h${level}>`);
      return;
    }
    if (/^\s*(---+|___+|\*\*\*+)\s*$/.test(line)) {
      flushParagraph();
      closeList();
      html.push("<hr>");
      return;
    }
    const quote = line.match(/^>\s?(.*)$/);
    if (quote) {
      flushParagraph();
      closeList();
      html.push(`<blockquote>${inlineMarkdown(quote[1])}</blockquote>`);
      return;
    }
    const unordered = line.match(/^\s*[-*+]\s+(.+)$/);
    if (unordered) {
      openList("ul");
      let item = unordered[1];
      item = item.replace(/^\[x\]\s*/i, '<span class="md-check">✓</span> ').replace(/^\[ \]\s*/, "○ ");
      html.push(`<li>${inlineMarkdown(item).replaceAll("&lt;span class=&quot;md-check&quot;&gt;✓&lt;/span&gt;", '<span class="md-check">✓</span>')}</li>`);
      return;
    }
    const ordered = line.match(/^\s*\d+[.)]\s+(.+)$/);
    if (ordered) {
      openList("ol");
      html.push(`<li>${inlineMarkdown(ordered[1])}</li>`);
      return;
    }
    if (listType) closeList();
    paragraph.push(line.trim());
  });

  if (inCode) flushCode();
  flushParagraph();
  closeList();
  return html.join("\n");
}
