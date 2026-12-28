import { FORMATS, extensionOf, fileKindOf } from "./format-rows.mjs";

// 转换为 › (docs/folders.md "Converting"): which format of a
// folder's file converts into which, the one table the lifecycle's convert (src/server/document-lifecycle.mjs), the converters
// (src/transfer/convert/) and the workbench's menus (the sidebar row's ··· and right click, the top bar's ···) all read. A row is a
// direction: `from` and `to` format ids of src/formats/registry.mjs, `group` the set it belongs to, a file converting only within
// its own: MF-18a's "documents" (a Gallery document, a Markdown file and a plain text file, each into the other two), MF-18b's
// "data" (a CSV into a JSONL or an Excel workbook, each of them into a CSV) and "config" (a JSON and a YAML into each other), each
// direction a converter (src/transfer/convert/index.mjs CONVERTERS; a workbook's is src/server/sheet-worker.mjs's csv job). The
// converted file is the original's name with the target's extension (EXTENSION_OF), beside it; the original goes to the system's
// bin, but a workbook (keepsOriginal): a CSV holds one sheet's words, no other sheet, no formula and no look of it, so it stays where it is.

export const CONVERSIONS = Object.freeze([
  Object.freeze({ from: "gallery-html", to: "markdown", group: "documents" }),
  Object.freeze({ from: "gallery-html", to: "text", group: "documents" }),
  Object.freeze({ from: "markdown", to: "gallery-html", group: "documents" }),
  Object.freeze({ from: "markdown", to: "text", group: "documents" }),
  Object.freeze({ from: "text", to: "gallery-html", group: "documents" }),
  Object.freeze({ from: "text", to: "markdown", group: "documents" }),
  Object.freeze({ from: "csv", to: "xlsx", group: "data" }),
  Object.freeze({ from: "csv", to: "jsonl", group: "data" }),
  Object.freeze({ from: "xlsx", to: "csv", group: "data" }),
  Object.freeze({ from: "jsonl", to: "csv", group: "data" }),
  Object.freeze({ from: "json", to: "yaml", group: "config" }),
  Object.freeze({ from: "yaml", to: "json", group: "config" }),
]);

/** The extension a file converted into format `to` gets (the first one 新建 gives: its row's newKind, ./format-rows.mjs). */
export const EXTENSION_OF = Object.freeze(Object.fromEntries(FORMATS.filter((row) => row.newKind).map((row) => [row.id, row.newKind.extensions[0]])));

/** The formats a file of format `format` converts into, in the table's order ([] for none). */
export const conversionTargets = (format) => CONVERSIONS.filter((row) => row.from === format).map((row) => row.to);

/** Whether a file of format `format` stays where it is when another is made of it (a workbook's). */
export const keepsOriginal = (format) => format === "xlsx";

/** Whether a file of format `from` converts into format `to`. */
export const converts = (from, to) => CONVERSIONS.some((row) => row.from === from && row.to === to);

/**
 * The one copy of the file's own extension a typed name carries twice dropped (the rename box selects the stem alone, so
 * `未命名.txt` typed over as `笔记.txt` leaves `笔记.txt.txt`: MF-17), as the lifecycle's rename reads a name
 * (src/server/document-lifecycle.mjs `rename`): `typed` trimmed, its last `own` (".txt", lower case) taken off when another is
 * still under it.
 */
export function typedName(typed, own) {
  const text = String(typed ?? "").trim();
  const once = own && text.length > own.length && text.toLowerCase().endsWith(own) ? text.slice(0, text.length - own.length) : null;
  return once !== null && once.length > own.length && once.toLowerCase().endsWith(own) ? once : text;
}

/**
 * The spellings of one kind of file (the user's 2026-12-16 review of tree-menus): an extension and the others that name the very same
 * bytes, read the same way by Gallery and by every other program. A format's row may hold more than these (a CSV's row a .tsv, the
 * workbook's an .xlsm, LaTeX's a .sty, code's every language) whose files are not the same kind: never one another's spelling.
 */
const SPELLINGS = Object.freeze([[".md", ".markdown"], [".html", ".htm"], [".yaml", ".yml"], [".txt", ".log"], [".jsonl", ".ndjson"]].map((each) => Object.freeze(each)));

/** The extensions that spell what extension `extension` (".yml", lower case) spells, it among them ([] for none). */
export const spellingsOf = (extension) => (extension ? SPELLINGS.find((each) => each.includes(extension)) ?? [extension] : []);

/** The extensions a file converted into format `to` may be named with (its EXTENSION_OF and that one's other spellings: ".html" and ".htm"). */
export const targetExtensions = (to) => spellingsOf(EXTENSION_OF[to] ?? "");

/** Whether file names `one` and `other` end in the same kind of file's extension (".md" and ".markdown", ".yml" and ".yaml", ".htm" and ".html"; not ".csv" and ".tsv"). */
export const sameFormatByName = (one, other) => {
  const a = extensionOf(one);
  return Boolean(a) && spellingsOf(a).includes(extensionOf(other));
};

// The formats whose extensions are often part of a title rather than a change of format ("Node.js", "学习 Vue.js", "ASP.NET" is no
// format's at all): code's every language and LaTeX's (.sty, .cls…). One of theirs typed is read as words of the name.
const NAMELIKE = new Set(["code", "latex"]);

/**
 * A document's rename read for its extension (the user's 2026-12-16: 重命名的时候是可以修改后缀的……如果修改后是支持转换的格式，那就一起转换了;
 * docs/folders.md "Converting", "A rename that converts"): a file of format `from` named `current`, `typed` the name typed into its box.
 * - { kind: "rename", name }: no other extension (none typed, the file's own in any case, or another spelling of it: ".markdown" for
 *   ".md", ".yml" for ".yaml": spellingsOf), an ordinary rename (the lifecycle's: an extension other than its own, its own put after).
 *   So is a dot that reads as words of the name: an extension Gallery does not know (".foo", "Project.Alpha", "ASP.NET"), a code
 *   file's or a LaTeX one's ("Node.js", ".sty"), digits alone ("v1.2", a date), nothing said (the lifecycle putting the own extension
 *   after it, "Node.js.md", as it always did).
 * - { kind: "convert", to, name }: an extension of a format `from` converts into (`converts`, the target's own spellings: targetExtensions,
 *   ".html" and ".htm" a Gallery document's; a CSV's alone ".csv", its converter writing commas): 转换为 › `to`, the file named `name`.
 * - { kind: "kept", name, extension, targets }: an extension of a format or a preview Gallery knows (".pdf", ".png", ".csv" of a Markdown
 *   file, ".tsv" of a JSONL, ".xlsm" of a workbook) that `from` does not convert into, `name` the typed stem with the file's own extension
 *   (the extension as it was). `targets`: the extensions it does convert into (EXTENSION_OF), what the workbench says it may be named instead.
 * @returns {{ kind: "rename", name: string } | { kind: "convert", to: string, name: string } | { kind: "kept", name: string, extension: string, targets: string[] }}
 */
export function renamePlan(from, current, typed) {
  const own = extensionOf(current);
  const name = typedName(typed, own);
  const extension = extensionOf(name);
  if (!extension || extension === own || sameFormatByName(name, current)) return { kind: "rename", name };
  const to = conversionTargets(from).find((each) => targetExtensions(each).includes(extension));
  if (to) return { kind: "convert", to, name };
  const kind = fileKindOf(name);
  if (kind.kind === "unknown" || (kind.kind === "format" && NAMELIKE.has(kind.row.id))) return { kind: "rename", name };
  const targets = conversionTargets(from).map((each) => EXTENSION_OF[each]).filter(Boolean);
  return { kind: "kept", name: `${name.slice(0, name.length - extension.length)}${current.slice(current.length - own.length)}`, extension, targets };
}
