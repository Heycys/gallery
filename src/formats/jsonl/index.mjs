import { escapeText } from "../../shared/escape.mjs";
import { compactOf, parseJson } from "../../shared/json-tree.mjs";

// A local folder's .jsonl and .ndjson (docs/folders.md
// "CSV and JSONL"): a value a line, shown as a list of records (each opened into its tree) or as a table, never written.
// Each line is read by shared/json-tree.mjs, which keeps what JSON.parse would lose (a number's digits past 2^53, a key
// written twice); a line that does not read is shown as it is and said bad. Pure (no file, no clock).

/**
 * Line `line` (its line ending taken off; a CR before it too) read: { blank: true } (white space alone), { value } (the
 * tree), or { error: { reason, at, char } } (shared/json-tree.mjs JSON_PROBLEMS).
 */
export function lineOf(line) {
  const text = String(line ?? "").replace(/\r$/, "");
  if (!/[^ \t\r\n\uFEFF]/.test(text)) return { blank: true };
  return parseJson(text.replace(/^\uFEFF/, ""));
}

/**
 * The view the folder's search reads of a small JSONL (2 MB at most, read as UTF-8; options: name, its file's name): {
 * text (a page in the kit's shape, a paragraph a line: its value as one line of JSON, a bad line as it is), title: {
 * text, source: "name" }, headings: [] }.
 */
export function view(text, { name = "" } = {}) {
  const lines = String(text ?? "").split("\n").slice(0, 20000).map((line) => {
    const read = lineOf(line);
    return read.blank ? "" : read.value ? compactOf(read.value, 4000) : line.replace(/\r$/, "");
  }).filter(Boolean);
  const title = String(name);
  const page = `<main class="doc-page"><header class="doc-header"><h1 class="doc-title">${escapeText(title)}</h1></header>\n${lines.map((line) => `<p>${escapeText(line)}</p>`).join("\n")}\n</main>`;
  return { text: page, title: { text: title, source: "name" }, headings: [] };
}
