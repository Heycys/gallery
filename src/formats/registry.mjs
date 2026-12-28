import { createFormatRegistry } from "../core/formats.mjs";
import { FORMATS, bareName, extensionOf, extensionsOf, formatById, formatOf, languageOf, rowNamed } from "../shared/format-rows.mjs";
import { TEXT_EDIT_LIMIT, TEXT_HISTORY_LIMIT } from "../shared/text-tiers.mjs";
import { planJsonEdit } from "./json/plan.mjs";
import { planTextEdit } from "./text/plan.mjs";

// The one registry of formats (src/core/formats.mjs is its contract;
// docs/internals.md "Core contracts"), `formats` below, made of the rows of src/shared/format-rows.mjs (FORMATS: one description of
// plain data each, which says what the format is called, which files are of it, what family of view it has and what shows it,
// whether it edits and up to what size, the module of its adapter, and the descriptions the other systems derive their lists
// from: its group, views, 新建's kind, text language, how it opens outside Gallery, when it is registered and indexed, what a
// large one is; docs/folders.md "Formats"). Each row names who plans its edits (`engine`: the edit engine's block formats,
// src/editor/formats.mjs; `planner`: a data file's window, src/server/folder-data.mjs, or a plain text file's), and the
// DocumentService (src/server/document-service.mjs) writes what they plan. The rows live in src/shared/ so that a system that
// may not import this one (the workbench's external editor, the folders' settings, 新建, the text surface and its build) reads
// them too; this module makes each an adapter. Not open to extensions.
// The adapter's module exports view(text, options) -> { text (the page, in the kit's shape), title, headings, … }
// (options: doc, its document's id; name, its file's name; lang; dialect, its folder's: Markdown's
// src/formats/markdown/index.mjs, loaded as markdown/bounded.mjs: each of its jobs in a worker within a time, md-parse-bound),
// and from the stage that edits put, halfWritten, check, describe.

export { FORMATS, bareName, extensionOf, extensionsOf, formatById, formatOf, languageOf, rowNamed };

// The adapters by their module's name, each imported where it is named (a bundle takes in what a static
// import names, never a name made at run time: the release's server is one).
const ADAPTERS = {
  "markdown/bounded.mjs": () => import("./markdown/bounded.mjs"),
  "gallery-html/view.mjs": () => import("./gallery-html/view.mjs"),
  "web-html/index.mjs": () => import("./web-html/index.mjs"),
  "csv/index.mjs": () => import("./csv/index.mjs"),
  "jsonl/index.mjs": () => import("./jsonl/index.mjs"),
  "text/index.mjs": () => import("./text/index.mjs"),
  "json/index.mjs": () => import("./json/index.mjs"),
  "yaml/index.mjs": () => import("./yaml/index.mjs"),
};

// Whether the first bytes of a file (`text`) declare Gallery HTML (its <meta name="gallery:format">): a hint, never sure (the
// format module, src/formats/gallery-html/index.mjs, reads it for sure; this module stays free of a parser: the workbench loads it).
const DECLARED = /<meta\b[^>]*\bname\s*=\s*["']?gallery:format\b[^>]*>/i;
const DECLARED_VERSION = /<meta\b(?=[^>]*\bname\s*=\s*["']?gallery:format\b)[^>]*\bcontent\s*=\s*["']?\s*(\d{1,4})/i;
/** The interpretation of a Gallery HTML text (its declaration's version: "gallery-html:1"), or null for a text that declares none. */
export const galleryInterpretation = (text) => {
  const head = String(text ?? "").slice(0, (/<\/head\s*>|<body\b/i.exec(String(text ?? ""))?.index ?? 8192) + 1);
  if (!DECLARED.test(head)) return null;
  return `gallery-html:${DECLARED_VERSION.exec(head)?.[1] ?? "?"}`;
};

/** Format `format`'s adapter (its module, imported the first time). */
export const loadFormat = (format) => {
  const load = ADAPTERS[format?.module];
  if (!load) return Promise.reject(new Error(`No adapter for the format ${format?.id ?? format}`));
  return load();
};

// What a row offers (src/core/formats.mjs CAPABILITIES: true, or why not), a file of `size` bytes.
const READ_ONLY = "read only: Gallery shows it and keeps its history, and writes it only to restore a version";
const TEXT_READ_ONLY = "read only: Gallery shows it as its text, and writes nothing of it (no row is so since MF-7 and MF-8: a .txt, .log, JSON and YAML all edit)";
const TEXT_LARGE = `larger than ${TEXT_EDIT_LIMIT} bytes: shown read only, a window of lines at a time, no history kept`;
const TEXT_NO_HISTORY = `larger than ${TEXT_HISTORY_LIMIT} bytes: edited, no history kept (each version would be the whole text)`;
const LEGACY = "read only: an old Gallery document (doc.html and doc.json in a folder), shown as it is; an Agent migrates it into a single .html (gallery migrate), then it edits";
const WORDS = "its words and its <title> edited on a projection of it, no script of its own running (MF-5b): never its markup, which an Agent edits in the file";
const WORDS_LARGE = `larger than 2000000 bytes: shown as it is, its words not edited`;
// A row of bytes in FORMATS (an Excel workbook: docs/folders.md "Excel workbooks") whose cells are not edited (`cells`).
const SHEETS_READ_ONLY = "read only: an Excel workbook, shown a sheet at a time as the values it last saved; Gallery writes nothing of it (open it in Excel, WPS or Numbers to change it)";
function capabilitiesOf(row, { size = 0 } = {}) {
  // (The size alone, as a text's: a signature, a password, a cell that belongs to an array … take the edit away too, src/server/sheet-writes.mjs.)
  if (row.binary) {
    const edit = !row.cells ? SHEETS_READ_ONLY : size <= row.limits.edit ? true : `larger than ${row.limits.edit} bytes: shown, not edited`;
    return { edit, source: "a workbook is bytes: no source of it is shown", history: "none: a workbook keeps no versions here", export: "a workbook is exported by the program that made it", annotate: "a workbook takes no 批注 (nothing of Gallery's is put into it)" };
  }
  const editLimit = row.limits?.edit ?? Infinity;
  const historyLimit = row.limits?.history ?? row.limits?.edit ?? Infinity;
  const history = size <= historyLimit ? true : `larger than ${historyLimit} bytes: no history kept`;
  if (row.engine === "html") return size <= (row.limits?.edit ?? Infinity) ? { edit: true, blocks: true, components: true, review: true, revert: true, history: true, export: true, annotate: true, info: true, look: true, source: "its source edited by the Agent" } : { edit: `larger than ${row.limits.edit} bytes: shown, not edited`, history };
  // A Markdown file's 批注 (md-notes-server) are on its view's blocks, never in the .md; past its limit it is shown as its text: its
  // notes there listed and handled as kept, none made (D6).
  if (row.engine === "markdown") return size <= editLimit ? { edit: true, blocks: true, review: true, revert: true, history, annotate: true, info: true, source: "its words edited on its blocks" } : { edit: `larger than ${editLimit} bytes: shown, not edited`, history, annotate: `larger than ${editLimit} bytes: shown as its text, its 批注 listed and handled, none made` };
  if (row.planner === "data") return { edit: true, history, append: true, source: "its rows edited a cell at a time" };
  if (row.planner === "text" && !row.textEdit) return { edit: TEXT_READ_ONLY, source: TEXT_READ_ONLY, history: "none: a plain text file read only keeps no versions (its page writes nothing of it)" };
  // The size alone (src/shared/text-tiers.mjs textAbilities: a line past 1 MB, an encoding, a U+0000 take its edit away too, the page's whyOf).
  if (row.planner === "text") return size <= TEXT_EDIT_LIMIT ? { edit: true, history: size <= TEXT_HISTORY_LIMIT ? true : TEXT_NO_HISTORY, source: "its text edited as text (the text surface, MF-3)" } : { edit: TEXT_LARGE, source: TEXT_LARGE, history: TEXT_LARGE };
  if (row.id === "gallery-legacy") return { edit: LEGACY, source: LEGACY, history: "an old document: no history kept here", export: "an old document: migrated into a single .html first" };
  if (row.wordEdit) return size <= row.limits.words ? { edit: true, history, source: WORDS } : { edit: WORDS_LARGE, source: WORDS_LARGE, history };
  return { edit: READ_ONLY, source: READ_ONLY, history };
}
// A plain page's interpretation (MF-5b; ./web-html/put.mjs webInterpretation, the same rule, which this module cannot import:
// put.mjs imports it): "web-html" for a text that declares no Gallery format, null for one that does. A units plan of a plain
// page's words carries "web-html", so that the DocumentService refuses it once the file declares Gallery HTML (2a); a whole
// write made with none (a restore) is refused for a text that is no plain page, the same rule.
const plainInterpretation = (text) => (galleryInterpretation(text) === null ? "web-html" : null);
// The planner of a plain page's words: in a worker, its module loaded the first time (the workbench's code never needs it).
const planWords = (ctx, operations) => import("./web-html/parse-pool.mjs").then(({ planInWorker }) => planInWorker(ctx, operations));
// A row as a FormatAdapter (src/core/formats.mjs): its capabilities, its read (a whole text of a block or a plain format
// within its limit; a data file's size alone, its rows read by range by its planner; a plain text file's size alone past
// its read limit), its planEdit where it has one of its
// own (a plain text file that edits: ./text/plan.mjs; the engines and the data planner plan through their runtime,
// src/server/document-service.mjs).
const adapterOf = (row) => Object.freeze({
  id: row.id,
  row,
  detect: row.id === "gallery-html"
    ? async (source) => ({ format: galleryInterpretation(new TextDecoder().decode(await source.bytes(0, Math.min(source.size, 8192)))) ? row.id : "web-html", sure: false, hint: "the first 8 KB" })
    : async () => ({ format: row.id, sure: !row.match.layout && row.id !== "web-html" }),
  // What the file is read by (the version's interpretation, 6.3): a Gallery HTML text's declaration, which a plan carries and
  // the DocumentService holds the file to (a plain page given the declaration, or a Gallery document that lost it, is another).
  ...(row.id === "gallery-html" ? { interpretationOf: galleryInterpretation } : {}),
  ...(row.wordEdit ? { interpretationOf: plainInterpretation, planEdit: planWords } : {}),
  capabilities: (ctx = {}) => capabilitiesOf(row, ctx),
  // A row of bytes (row.binary: an Excel workbook's of FORMATS, the previews') reads by a read of its own
  // (BINARY_READS), never the text below: bytes decoded as text would be shown, indexed and written back as garbage.
  read: BINARY_READS[row.id] ?? (async (source) => (row.binary ? binaryUnread(row) : row.planner === "data" ? { size: source.size, rows: (start, end) => source.bytes(start, end) }
    // A plain text file past its read limit (src/shared/text-tiers.mjs): its size alone, never read whole (a 1 GB .log).
    : row.planner === "text" && source.size > row.limits.read ? { size: source.size }
    : { text: await source.text() })),
  ...(row.planner === "text" && row.textEdit ? { planEdit: (ctx, operations) => (row.id === "json" ? planJsonEdit : planTextEdit)(ctx, operations, { format: row.id }) } : {}),
});
// The reads of the rows of bytes (row.binary), each its own, by the row's id: a binary row's adapter reads by it alone (adapterOf).
// A workbook's (xlsx): its size alone, never its bytes here: its sheets are read in a worker (src/server/sheet-pool.mjs) by the
// runtime's sheets (src/server/folder-sheets.mjs), never by the DocumentService, which writes one by the plan of an edit of its cells alone (src/server/sheet-plan.mjs).
const BINARY_READS = Object.freeze({ xlsx: async (source) => ({ size: source.size }) });
// A binary row with no read of its own: refused, its bytes never decoded as text (tests/unit/preview-kinds.mjs).
const binaryUnread = (row) => { throw Object.assign(new Error(`The format ${row.id} is of bytes (binary) and has no read of its own: its files are never read as text`), { code: "BINARY" }); };
/** A row's adapter as the registry makes it (`formats` below; the tests' for a row of their own, a binary one's guard). */
export const formatAdapter = (row) => adapterOf(row);
// The names a row's adapter is found by (rowNamed: an extension of its, or a whole name; an .html for either of its two rows).
const nameTest = (row) => (name) => rowNamed(row, name);
/**
 * The FormatRegistry (src/core/formats.mjs createFormatRegistry) of every format Gallery knows: the rows of FORMATS (5a-G: the
 * old layout's gallery-folder went with the workspaces; an old document is gallery-legacy's, which the migration moves).
 * `formats.byId(id).row` is its row.
 */
export const formats = createFormatRegistry(FORMATS.map(adapterOf), Object.fromEntries(FORMATS.map((row) => [row.id, nameTest(row)])));
