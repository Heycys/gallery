import { escapeAttribute, escapeText } from "../../shared/escape.mjs";
import { TEXT_PAGE_LIMIT, shownLines } from "../../shared/text-tiers.mjs";

// A plain text file of a local folder (docs/folders.md "Plain text"):
// a .txt or .log here, a .json (../json/index.mjs) or a .yaml (../yaml/index.mjs) by the same view, read only. What Gallery reads
// of one: its page in the kit's shape (its file's name the big title, its text as it is in one <pre>, each line cut at
// TEXT_LINE_SHOWN characters: src/shared/text-tiers.mjs) for the folder's page (src/server/folder-runtime.mjs documentPage)
// and its lines for the folder's search (src/server/folder-index.mjs). A text past TEXT_PAGE_LIMIT (2 MB) is no page of its text: an
// empty line saying why (data-folder-problem "large", the folder page's module puts the words in: src/editor/page/folder-page.mjs),
// as its page says of a file never read whole (the runtime's textOf). Nothing of it is parsed, run or written. Pure. MF-3 puts
// the source surface over it (its edits, its tiers).

// The look of the text where the page has no editor (the kit has no block of plain text: the page's own, inline, as the trusted
// page lets it be): the code's font on the code block's soft ground, wrapped, the page's text color.
const PRE_STYLE = "margin: 0; padding: 12px 16px; border-radius: 10px; background: var(--doc-code-background); color: var(--doc-text); font: 13px/20px var(--doc-mono); white-space: pre-wrap; overflow-wrap: anywhere; tab-size: 4";

/**
 * The view of plain text `text` (options: doc, its file id, its main's data-doc-id as a Markdown view's: the kit's reader settings
 * load for it and tell its page ready, data-doc-ready, so it is not held hidden; name, its file's name; lang, the page's language;
 * format, the registry's row it is of: "text", "json", "yaml"; size, its file's bytes when known): { text (a page in the kit's
 * shape: its name the <title> and the big title, a <pre data-text-view> of its text, a byte-order mark taken off), title: { text,
 * source: "name" }, headings: [] }.
 */
export function plainView(text, { doc = null, name = "", lang = "zh-CN", format = "text", size = null } = {}) {
  const source = String(text ?? "").replace(/^﻿/, "");
  const title = String(name);
  const large = (size ?? 0) > TEXT_PAGE_LIMIT || source.length > TEXT_PAGE_LIMIT;
  const body = large
    ? `<p data-folder-problem="large" data-folder-size="${escapeAttribute(String(size ?? source.length))}"></p>`
    // A newline first in the text doubled: the parser drops the one right after <pre>'s start tag.
    : source ? `<pre data-text-view="${escapeAttribute(format)}" style="${PRE_STYLE}">${/^\r?\n/.test(source) ? "\n" : ""}${escapeText(shownLines(source))}</pre>` : "";
  const page = `<!doctype html>\n<html lang="${escapeAttribute(lang)}"><head><meta charset="utf-8"><title>${escapeText(title)}</title></head><body>\n<main class="doc-page"${doc ? ` data-doc-id="${escapeAttribute(doc)}"` : ""}><header class="doc-header"><h1 class="doc-title">${escapeText(title)}</h1></header>\n${body}\n</main>\n</body></html>\n`;
  return { text: page, title: { text: title, source: "name" }, headings: [] };
}

/** The view of a .txt or a .log (plainView's). */
export const view = (text, options = {}) => plainView(text, { ...options, format: "text" });
