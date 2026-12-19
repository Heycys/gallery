// What the browser tells the server about what the reader has open (gallery status, since 2026-11-11):
// each workbench tab (a window of the workbench, one document or custom page open in it) reports itself to
// its server now and then (POST /__gallery/workspace/presence: src/workbench/app/session/presence.ts), the server keeps
// the reports in memory only (src/workbench/presence.mjs), and gallery status asks for them. Pure: the shape of a report, what
// it is cut to and how a report is read as the command prints it, shared by the browser, the server and the command.
//
// A report: { tab, entry, kind, title, visible, focused, touched, flags, notes, caret, selection[, pane][, aside] } or { tab, gone: true }.
//   tab        the workbench tab's own name (made when it loads, kept until it closes); a split window's tab reports each of its
//              two panes as one, the second pane's name the tab's with an r after it
//   entry      what is open, as the workbench names it: a local folder's document ("~fp-<folder id>/<file id>"), a custom
//              page ("@home"); what a report of an older workbench names (a slug, a project's prefix) is read the same
//   kind       "document" or "page"
//   title      the title the reader sees (the page's, so one just typed counts)
//   visible    the tab is the one shown in its window (a split's other pane: and the window wide enough to show it);
//   focused    the window has the focus (a split's: and this is the pane the reader is in)
//   pane       a split window's pane: "left" or "right"; none when the window shows one page
//   aside      true for a split's other pane (the one the reader is not in): shown beside the one they work in
//   touched    the reader did something in it (a heartbeat is not): what "the last one used" goes by
//   flags      the page's save state (shared/session.mjs STATE_FLAGS: editing, pending, saving, offline, conflicts, unfit, changed)
//   notes      how many 批注 the page has
//   caret      { block (a data-block-id or null: a block the file has no id for yet), text (its words) } or null; a text page's
//              (code, a .txt, a JSON, a CSV's raw lines, a Markdown's source: editor/page/text-view/place.mjs) has no block: its
//              { line, column } (from 1) and the `version` (the hash of the file's bytes its text is of) beside the words
//   selection  { blocks: [data-block-id…], text (the selected words, or the blocks' words), kind: "text" | "blocks" } or null; a text
//              page's: no blocks, { lines: { line, column, endLine, endColumn } (the end's column is the one after the last
//              character selected) } and the `version` too; an Excel workbook's page's (X5): no blocks, { cells: { sheet (its name),
//              range ("B12", "B2:C5": Excel's) }, length (the cells selected) } with the first words of them as its text, no version
// What a word of it is cut to is below: the words the reader selected are the most private thing a report holds, so
// they are cut short and never leave the computer (the server answers only to this computer, and only with the token).

import { PROJECT_ID } from "./project-id.mjs";

/** How long a tab's report counts after its last one (ms): the tab sends one every 20 s while it is open, one more as it closes. */
export const ALIVE_FOR = 90_000;
/** The most of a selection (and of a block's words) a report carries, in characters. */
export const WORDS_MOST = 200;
/** The most blocks a selection names. */
export const BLOCKS_MOST = 20;

const TAB = /^[a-z0-9]{4,40}$/;
// A local folder's document too ("~fp-<folder id>/<file id>": docs/folders.md).
const ENTRY = new RegExp(`^@?(?:~${PROJECT_ID}/)?[a-z0-9]+(?:-[a-z0-9]+)*$`);
const BLOCK = /^[a-z0-9]{8}$/;
// A text page's place: a line or column of a file (a positive whole number a file can have), the hash its text is of.
const PLACE_MOST = 1e9;
const PLACE_VERSION = /^[0-9a-f]{8,64}$/;
const placeCount = (value) => (Number.isInteger(value) && value >= 1 ? Math.min(value, PLACE_MOST) : null);
const placeVersion = (value) => (typeof value === "string" && PLACE_VERSION.test(value) ? value : null);
// An Excel workbook's selection: the sheet's name (a sheet's own is 31 characters at most; some are cut) and the range as Excel writes it.
const SHEET_NAME_MOST = 64;
const CELL = "[A-Z]{1,3}[1-9]\\d{0,6}";
const CELL_RANGE = new RegExp(`^${CELL}(?::${CELL})?$`);
/** A workbook page's selection: { sheet, range }, or null. */
function selectionCells(value) {
  if (!value || typeof value !== "object" || typeof value.sheet !== "string" || typeof value.range !== "string") return null;
  const sheet = value.sheet.replace(/[\u0000-\u001f]/g, " ").trim();
  if (!sheet || [...sheet].length > SHEET_NAME_MOST || !CELL_RANGE.test(value.range)) return null;
  return { sheet, range: value.range };
}
/** A text page's lines of a selection: { line, column, endLine, endColumn } (the end never before the start), or null. */
function selectionLines(value) {
  if (!value || typeof value !== "object") return null;
  const [line, column, endLine, endColumn] = [value.line, value.column, value.endLine, value.endColumn].map(placeCount);
  if (line === null || column === null || endLine === null || endColumn === null || endLine < line || (endLine === line && endColumn < column)) return null;
  return { line, column, endLine, endColumn };
}
// Not KINDS: the dev server's Vite config bundles the server's modules into one scope, and a second top-level KINDS
// renames qa-levels.mjs's, whose functions' text a page runs (layoutNotesScript): the page then names one it never had.
const PRESENCE_KINDS = new Set(["document", "page"]);

const bool = (value) => value === true;
const count = (value) => (Number.isInteger(value) && value > 0 ? Math.min(value, 9999) : 0);

/** `text` as a line of words: runs of white space as one space, the ends trimmed, cut to `most` ({ text, more: whether it was cut }). */
export function cutWords(text, most = WORDS_MOST) {
  const words = typeof text === "string" ? text.replace(/[​﻿]/g, "").replace(/\s+/g, " ").trim() : "";
  const chars = [...words];
  return chars.length > most ? { text: chars.slice(0, most).join(""), more: true } : { text: words, more: false };
}

const blockOf = (value) => (typeof value === "string" && BLOCK.test(value) ? value : null);

/**
 * A report as the server keeps it, or null when it is none: `{ tab, gone: true }` for a tab that closed; else the fields
 * above, each cut to what it may be (a block's id an id, a selection's words 200 characters, 20 blocks at most).
 */
export function cleanReport(body) {
  if (!body || typeof body !== "object" || Array.isArray(body) || typeof body.tab !== "string" || !TAB.test(body.tab)) return null;
  if (body.gone === true) return { tab: body.tab, gone: true };
  if (typeof body.entry !== "string" || body.entry.length > 160 || !ENTRY.test(body.entry) || !PRESENCE_KINDS.has(body.kind)) return null;
  if ((body.kind === "page") !== body.entry.startsWith("@")) return null;
  const flags = body.flags && typeof body.flags === "object" ? body.flags : {};
  let caret = null;
  if (body.caret && typeof body.caret === "object") {
    const words = cutWords(body.caret.text);
    const [line, column, version] = [placeCount(body.caret.line), placeCount(body.caret.column), placeVersion(body.caret.version)];
    caret = { block: blockOf(body.caret.block), text: words.text, ...(line !== null ? { line, column: column ?? 1 } : {}), ...(version ? { version } : {}) };
  }
  let selection = null;
  if (body.selection && typeof body.selection === "object") {
    const words = cutWords(body.selection.text);
    const blocks = Array.isArray(body.selection.blocks) ? body.selection.blocks.map(blockOf).filter(Boolean).slice(0, BLOCKS_MOST) : [];
    const [lines, version, cells] = [selectionLines(body.selection.lines), placeVersion(body.selection.version), selectionCells(body.selection.cells)];
    selection = { kind: body.selection.kind === "blocks" ? "blocks" : "text", blocks, text: words.text, truncated: words.more, ...(Number.isInteger(body.selection.length) ? { length: Math.min(body.selection.length, 1e7) } : {}), ...(lines ? { lines } : {}), ...(cells ? { cells } : {}), ...(version ? { version } : {}) };
  }
  return {
    tab: body.tab,
    entry: body.entry,
    kind: body.kind,
    title: cutWords(body.title, 200).text,
    visible: bool(body.visible),
    focused: bool(body.focused),
    touched: bool(body.touched),
    flags: { editing: bool(flags.editing), pending: bool(flags.pending), saving: bool(flags.saving), offline: bool(flags.offline), conflicts: count(flags.conflicts), unfit: count(flags.unfit), changed: bool(flags.changed) },
    notes: count(body.notes),
    caret,
    selection,
    ...(body.pane === "left" || body.pane === "right" ? { pane: body.pane } : {}),
    ...(body.aside === true ? { aside: true } : {}),
  };
}

/**
 * Where saving stands for a report's flags, the one word gallery status says: "conflict" (the reader has something to decide
 * on the page: a conflict, or content the document cannot hold), "offline" (commits do not get through), "pending" (changes wait
 * to be saved, or are on their way), else "saved".
 */
export function saveOf(flags) {
  if ((flags?.conflicts ?? 0) > 0) return "conflict";
  if (flags?.offline) return "offline";
  if (flags?.pending || flags?.saving) return "pending";
  return "saved";
}
