import { FORMATS, PREVIEWS, extensionOf } from "./format-rows.mjs";
import { said } from "./i18n/index.mjs";

// A folder's own formats (0.5.2, 文件夹设置… › 显示的格式 › 添加新格式; docs/folders.md "A folder's own formats"): a name and the
// extensions it stands for, kept in the folder's settings.json beside `hidden` as `formats: [{ id, name, extensions }]`. The column's 文档
// lists a file of one as a file row (全部文件's: never registered by being listed, opened as 全部文件 opens it), its card ticked or not as a
// built-in format's is (`hidden` holds its id when it is not). A settings.json with no `formats` has none: a folder has no format of its
// own until its card adds one. Pure, browser safe: the workbench's card checks what is typed with the same rules the server holds a
// write to (draftProblem, checkFormats).

/** At most this many formats of its own a folder keeps, this many extensions each, a name this many characters long. */
export const MOST_FORMATS = 24;
export const MOST_EXTENSIONS = 20;
export const NAME_MOST = 24;

// An extension as a folder's format takes it: one part after a dot (letters, digits, _ + -), 16 characters at most. A compound one
// (.tar.gz) is none: a file is told by its last part alone (extensionOf).
const GOOD_EXTENSION = /^\.[\p{L}\p{N}_+-]{1,16}$/u;
// A format's id: one the card makes (newFormatId: f- and random letters), up to 32 characters; never a built-in format's or a preview's.
const GOOD_ID = /^f-[a-z0-9-]{1,30}$/;
const TAKEN_IDS = new Set([...FORMATS, ...PREVIEWS].map((row) => row.id));

/**
 * The built-in formats whose extensions a folder's own may not take, by extension: those its column lists (a row's `register` "scan":
 * Markdown, a web page and a Gallery document, CSV, JSONL, Excel, text, JSON, YAML, LaTeX), each with the id of the card that says it
 * (a Gallery document's .html is 网页's). A code file's (.py) and a preview's (.png) are free: no column lists them.
 */
export const BUILT_IN_EXTENSIONS = (() => {
  const map = new Map();
  for (const row of FORMATS) {
    if (row.register !== "scan") continue;
    for (const extension of row.match.extensions ?? []) if (!map.has(extension)) map.set(extension, row.id === "gallery-html" ? "web-html" : row.id);
  }
  return map;
})();

/** The names of the built-in cards (the workbench's 显示的格式), by format id, as the server says one in a refusal (the card says its own, in its language). */
export const BUILT_IN_NAMES = Object.freeze({ markdown: "Markdown", "web-html": "网页", csv: "CSV", jsonl: "JSONL", xlsx: "Excel", text: "文本", json: "JSON", yaml: "YAML", latex: "LaTeX" });

/**
 * The extensions typed in `text`: apart by spaces, commas (半角 or 全角), 顿号 or semicolons; the dot before each written or not, a `*`
 * before it too (*.py); lower case, each once, in the order typed. What is no extension is kept as typed (the check says so).
 */
export function splitExtensions(text) {
  const seen = new Set();
  const out = [];
  for (const part of String(text ?? "").split(/[\s,，、;；]+/u)) {
    const bare = part.replace(/^\*/, "");
    if (!bare) continue;
    const extension = (bare.startsWith(".") ? bare : `.${bare}`).toLowerCase();
    if (seen.has(extension)) continue;
    seen.add(extension);
    out.push(extension);
  }
  return out;
}

/** Whether `extension` (".py") is one a folder's format may name. */
export const goodExtension = (extension) => typeof extension === "string" && GOOD_EXTENSION.test(extension);

/** A name as a format keeps it: no control characters, no spaces at its ends. */
export const cleanName = (name) => String(name ?? "").replace(/[\u0000-\u001f\u007f]/g, "").trim();
const nameKey = (name) => cleanName(name).normalize("NFC").toLowerCase();
const tooLong = (name) => [...name].length > NAME_MOST;

/**
 * What is wrong with format `draft` ({ name, extensions } as the card has them: the name typed, the extensions split) among the folder's
 * own `others` (the formats besides it), or null: said()'s { message, text, values }, which the workbench says in its language (told()).
 * The first thing wrong alone: no name, a name too long or one another format has (a built-in card's too), no extension, too many, one
 * that is no extension, one a built-in format (BUILT_IN_EXTENSIONS) or another of the folder's own has. `names`: the built-in cards' names
 * as the refusal says them (the workbench's, in its language).
 * @param {{ name?: string, extensions?: string[] }} draft
 * @param {{ name: string, extensions: readonly string[] }[]} [others]
 * @param {Record<string, string>} [names]
 */
export function draftProblem(draft, others = [], names = BUILT_IN_NAMES) {
  const name = cleanName(draft?.name);
  if (!name) return said("写一个名称");
  if (tooLong(name)) return said("名称太长了");
  const key = nameKey(name);
  if ([...Object.values(BUILT_IN_NAMES), ...Object.values(names)].some((each) => nameKey(each) === key) || others.some((each) => nameKey(each.name) === key)) return said("已经有叫「{0}」的格式", name);
  const extensions = draft?.extensions ?? [];
  if (!extensions.length) return said("写至少一个后缀");
  if (extensions.length > MOST_EXTENSIONS) return said("后缀太多了");
  for (const extension of extensions) {
    if (!goodExtension(extension)) return said("后缀「{0}」不对", extension);
    const builtIn = BUILT_IN_EXTENSIONS.get(extension);
    if (builtIn) return said("{0} 已经是「{1}」的后缀", extension, names[builtIn] ?? BUILT_IN_NAMES[builtIn] ?? builtIn);
    const other = others.find((each) => each.extensions.includes(extension));
    if (other) return said("{0} 已经是「{1}」的后缀", extension, other.name);
  }
  return null;
}

/** A new format's id (the card's, as it saves one): f- and eight random letters and digits. */
export const newFormatId = () => `f-${Array.from({ length: 8 }, () => "abcdefghijklmnopqrstuvwxyz0123456789"[Math.floor(Math.random() * 36)]).join("")}`;

/**
 * The formats `list` says as a write gives them (POST folder/settings { formats }): { formats } in their order, each { id, name (trimmed),
 * extensions (lower case, each once) }, or { problem } (draftProblem's, or the whole list's: not a list of such, ids twice or taken, too
 * many). Every one held to the others before it and after it.
 */
export function checkFormats(list) {
  const wrong = { problem: said("添加的格式不对") };
  if (!Array.isArray(list)) return wrong;
  if (list.length > MOST_FORMATS) return { problem: said("格式太多了") };
  const formats = [];
  const ids = new Set();
  for (const each of list) {
    if (!each || typeof each !== "object" || typeof each.id !== "string" || typeof each.name !== "string" || !Array.isArray(each.extensions)) return wrong;
    if (!GOOD_ID.test(each.id) || TAKEN_IDS.has(each.id) || ids.has(each.id)) return wrong;
    if (each.extensions.some((extension) => typeof extension !== "string")) return wrong;
    ids.add(each.id);
    formats.push({ id: each.id, name: cleanName(each.name), extensions: splitExtensions(each.extensions.join(" ")) });
  }
  for (let at = 0; at < formats.length; at++) {
    const problem = draftProblem(formats[at], formats.filter((_, other) => other !== at));
    if (problem) return { problem };
  }
  return { formats };
}

/**
 * The formats settings.json keeps (its `formats`, as read): none where it says none (no key, or not a list); else those of them that
 * hold up (checkFormats' rules, each against those kept before it), in their order. Never throws.
 */
export function formatsOf(stored) {
  if (!Array.isArray(stored)) return [];
  const kept = [];
  for (const each of stored.slice(0, MOST_FORMATS)) {
    const checked = checkFormats([...kept, each]);
    if (checked.formats) kept.push(checked.formats.at(-1));
  }
  return kept;
}

/**
 * The format of the folder's own (of `formats`) a file named `name` is of, by its extension (any case): its id, or null. A file of a
 * built-in format a column lists is never one (BUILT_IN_EXTENSIONS: the rules keep them apart).
 */
export function customFormatOf(formats, name) {
  const extension = extensionOf(name);
  if (!extension) return null;
  return (formats ?? []).find((each) => each.extensions.includes(extension))?.id ?? null;
}
