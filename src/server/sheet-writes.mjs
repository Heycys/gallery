import { randomBytes } from "node:crypto";
import fsSync from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { BUILTIN_EN, BUILTIN_ZH } from "../formats/xlsx/display.mjs";
import { changedBy, changing, editOf } from "../formats/xlsx/edit.mjs";
import { FORMULAS_MOST, calculate, formulasOf, indexBytes } from "../formats/xlsx/formula/index.mjs";
import { KIND, textOf } from "../formats/xlsx/index.mjs";
import { readInput, textWords } from "../formats/xlsx/input.mjs";
import { PatchError, createPlaces, packedBytes, placesInOrder, reasonAt, reasonsOf, resultAt } from "../formats/xlsx/patch/index.mjs";
import { heldElsewhere } from "./document-writes.mjs";
import { inTurns } from "./in-turns.mjs";
import { createSheetAdds, createSheetRenames } from "./sheet-add.mjs";
import { fileTextOf, formatGiven, formulaInput, formulaRecord, gaveOut, holdsFormula, looksLike, movedFormulas, namesOf, typedTextOf, workbookOf } from "./sheet-formulas.mjs";
import { createSheetLooks, lookOfPlace } from "./sheet-looks.mjs";
import { TOLD_ROWS, blankMark, standingColumns, standingRows } from "./sheet-marks.mjs";
import { madeSize, sheetPlan, turnedPieces } from "./sheet-plan.mjs";
import { createSheetRules } from "./sheet-rules.mjs";
import { isReason, refused, sentenceOf } from "./sheet-said.mjs";
import { createSheetWidths, turnedCols } from "./sheet-widths.mjs";

// The edits of a workbook's cells (docs/folders.md "Excel workbooks", "Editing a workbook"), for ./folder-sheets.mjs, whose workbooks,
// sheets and pages they are (`desk`: what it lends this). One way in, edit(docId, op), one edit of a workbook at a time (a page's op says the
// sheet's number in the file, `id`, beside its name, `sheet`: sheetMeant below; one without goes by the name):
//   { kind: "cells", request, sheet (its name), version, cells: [{ r, c, text, file, format, pasted }], marks: { r: mark }, heads, order, view, anyway }
//          the words of cells, all of them written or none: { ok: true, version, was, sheet, cells, changed, more, uncalculated, manual,
//          marks, facts, back } (`was`: the version it was written over, the page's own or not; `back`: the step that undoes it), or
//          `same` when the cells hold just that. gallery cells (the Agent's command) asks more of it: a cell may name its `sheet`
//          (several sheets written together) and give a `value` (a number, a boolean, null) in place of `text`, and a `was` the cell
//          must hold now (else "was", with what it holds); `current: true` writes against the file as it is (no page's version, marks or
//          conflicts). There a cell a merged area covers is not written into its first as a page's is: words for it are refused
//          ("covered"), an empty one is nothing to do. Its answer says more: `replaced` (the formulas words were written over).
//          `warned: true` writes what a rule of the workbook's only warns of (./sheet-rules.mjs); `unchecked` in an answer: { count, cells },
//          the ones written whose rule nobody judged
//          `like` ({ sheet, version, marks, heads }: where cells were copied, as the page saw them) and a cell's own (`like: [r, c]` there): the
//          cell looks as that one does now, whole: its number format, font, fill, borders, where its words stand (likeOf below)
//   { kind: "look", request, sheet, version, cells: [{ r, c }], marks, heads, look, view, anyway }   how cells look, nothing they hold: ./sheet-looks.mjs
//   { kind: "add-sheet", request, name, view, anyway }   an empty sheet after the last: ./sheet-add.mjs
//   { kind: "rename-sheet", request, sheet, name, view, anyway }   a sheet called another name, everywhere the file names it: the same
//   { kind: "widths", request, sheet, version, columns: [{ c, px }], view, anyway }   its columns as wide as they were drawn: ./sheet-widths.mjs
//   { kind: "several", request, ops, view, anyway }   gallery cells' alone (`current`): the edits `ops` (add-sheet, look, cells, widths; each
//          against the file as the one before left it), all of them or none (several below)
//   { kind: "step", request, step, view }   an undo (a redo: the step an undo gave), while the workbook is as that step left it
//   { kind: "ready", sheet, r, c }          whether a cell may be changed, before anything is typed: { ok: true, place, why, marks (its row's and
//          those round it), heads, raw, code, look, rule }
//   { kind: "choices", sheet, r, c, order }   the entries of a cell's list (./sheet-rules.mjs)
//   { kind: "words", sheet, rows, cols, order }   what each of these holds, as a cell is given it: the words that typed into one give it, or
//          (a plain number, a boolean) the value; null where that is not known: { ok: true, words, formulas (how many hold one),
//          own: [{ i, j, file, format }] (those that go elsewhere as formulas: their text in the file, their number format's id) }
//   { kind: "moved", from, to, cells }      formulas as they read in other cells (./sheet-formulas.mjs movedFormulas): { ok: true, cells }
//   { kind: "formula", sheet, r, c, text } whether a cell takes the formula typed, nothing written: { ok: true }, or the refusal it would have
//   { kind: "names" }                       what a formula typed here may say: { ok: true, sheets, names, tables, functions } (namesOf)
//   { kind: "original" }                    the workbook as it was before the day's first edit, beside it (./sheet-originals.mjs)
// A refusal: { ok: false, reason, message, … } (./sheet-said.mjs), nothing written, whatever it is.
//
// What holds an edit, in this order (each may end it):
//   the file      as the pages have it (its stat, then its sha256: another program's write is read first), of a size that is edited, one
//                 name, writable, not open in another program
//   the workbook  no signature, no password to change it, no old sharing, written in a way ./patch knows (the formulas job)
//   the cells     none of them an array's, a table's header, a pivot table's, locked … (reasonAt); a cell a merged area covers is its first
//   the version   the page's is the one there now, or one Gallery's own writes led on from (then a cell another page wrote since is a
//                 conflict); or, for any other, the row of each cell is the one the page saw: its mark (markOf of ./folder-sheets.mjs, sent with
//                 the window) the same, and no other row of the sheet with that mark (a row put in above moves them all). An empty row's
//                 mark is the nearest row above that has something, and where that is. And the column of each cell is the one the page saw:
//                 the sheet's heads (./sheet-marks.mjs, sent with its facts), for a row says nothing of the columns past what it holds.
//                 Else "changed", the cells as they are now with it, and where those rows and columns stand
//   the words     as Excel takes them (input.mjs); a formula held to what Excel opens (./sheet-formulas.mjs): one it does not take is
//                 worse in a file than one not written, for Excel opens nothing of that file
//   the rules     what the workbook lets its cells hold ("rule"; `ask`: it only warns), judged with the results the edit makes
//   the results   every formula the words touch: the new result where Gallery is sure of it, none where it is not (calculate)
//   the file, new worked out and read back in a worker (the edit job), an original kept once a day, then ./document-writes.mjs rewriteFile
//                 through the DocumentService, held to the sha256 of the bytes it was worked out from
// Then the pages' cells are the ones written (the store's own layer over what was read), nothing is read again, and the step to undo it
// is kept: the bytes there were. A write that finds another file starts again from the top, TRIES times.
//
// What is long here (ten thousand cells, a hundred thousand areas of a sheet, a million results) is done in turns with everything else the
// server's thread has to do (./in-turns.mjs): the longest stretch of an edit is some tens of milliseconds, whatever the workbook is.

/** How often an edit starts again when the file changed under it. */
const TRIES = 4;
/** The cells of one edit (a pasted block), at most. */
export const CELLS_MOST = 10_000;
/** The steps to undo kept of a workbook, and the bytes they hold, at most: the oldest go first. */
export const STEPS_MOST = 400;
export const STEP_BYTES = 32 * 1024 * 1024;
/** How long an edit waits for the other sheets its formulas read (ms): past it what reads them is not calculated. */
const NEED_FOR = 5_000;
/** The formulas' new looks an answer carries, at most: past it the page asks its windows again (`more`). */
const CHANGED_MOST = 2_000;
/**
 * The formulas' results laid over the cells the pages have, one change's at most: past it the sheets they are in are let go of and read
 * again from the file as they are asked for, and the step that undoes them keeps the file's bytes alone.
 */
export const RECORDS_MOST = 50_000;
/** The answers kept to give again, a workbook. */
const ANSWERS_KEPT = 50;
/** The versions Gallery's own writes led through, remembered. */
const LINE_KEPT = 1_000;
const RECORD_BYTES = 200;
/** The rows whose marks go with an edit's own on either side: where a row stands that another program changed is told by those round it. */
const ROUND = 3;
/** The cells and their characters a conflict's answer says of a row that is not the one the page saw, at most. */
const ROW_CELLS = 8;
const ROW_WORDS = 40;
const REQUEST = /^[\w-]{8,64}$/;
const COLS = 16_384;
const ROWS = 1_048_576;
/** The edits that go together as one ("several"), and how many of them at most. */
const TOGETHER = new Set(["add-sheet", "look", "cells", "widths"]);
const TOGETHER_MOST = 400;
const AGAIN = Symbol("again");
const keyOf = (row, col) => row * COLS + col;
const placed = (value) => value === null || typeof value === "boolean" || Number.isFinite(value);
// A cell as an edit gives it: its place, its words (`text`) or the value itself (`value`), and, of the command's, its sheet and `was`.
const placeGiven = (r, c) => Number.isInteger(r) && Number.isInteger(c) && r >= 0 && r < ROWS && c >= 0 && c < COLS;
const wellGiven = (each) =>
  each && placeGiven(each.r, each.c) && (each.like === undefined || (Array.isArray(each.like) && placeGiven(...each.like))) &&
  (each.sheet === undefined || typeof each.sheet === "string") && (typeof each.text === "string" || (each.text === undefined && placed(each.value))) &&
  (each.file === undefined || (typeof each.file === "string" && typeof each.text === "string" && each.file.length <= 8_192)) && (each.format === undefined || Number.isSafeInteger(each.format)) &&
  (each.was === undefined || each.was === null || ["string", "number", "boolean"].includes(typeof each.was));
/** `rows` and ROUND of them on either side of each, in order. */
const roundRows = (rows) => {
  const all = new Set();
  for (const row of rows) for (let each = Math.max(0, row - ROUND); each <= Math.min(ROWS - 1, row + ROUND); each += 1) all.add(each);
  return [...all].sort((a, b) => a - b);
};
const blankGiven = (each) => (each.value === undefined ? each.text === "" : each.value === null);
// A value given as it is (not typed), as readInput gives one.
const givenValue = (value) => (value === null ? { kind: "empty" } : typeof value === "boolean" ? { kind: "bool", value } : { kind: "number", value: value === 0 ? 0 : value });
// Whether `cell` (the store's record, or null) holds what `was` says it did: nothing (null or ""), its value (a number at the 15
// digits Excel shows, a boolean), the words it shows or its bar writes, or the formula it is ("=…"). A formula with no result is
// matched by its formula alone.
function wasIs(display, cell, was, formula) {
  if (was === null || was === "") return !cell || (!cell.formula && (cell.kind === KIND.NONE || display.raw(cell) === ""));
  if (!cell) return false;
  if (typeof was === "string" && cell.formula && was[0] === "=" && looksLike(was, cell, formula)) return true;
  const shown = display.show(cell);
  if (shown.state === "uncalculated") return false;
  if (typeof was === "number") return cell.kind === KIND.NUMBER && Number(cell.num.toPrecision(15)) === Number(was.toPrecision(15));
  if (typeof was === "boolean") return cell.kind === KIND.BOOL && (cell.num === 1) === was;
  return was === shown.text || was === display.raw(cell);
}

// The places of cells with no result (`before`, sorted keys, or none) after a change: without `places` (the changed ones, sorted), with
// `lacking` (those of them that have none now); `before` itself where nothing changes, null for none.
export function looseAfter(before, places, lacking) {
  if (!before?.length) return lacking.length ? lacking : null;
  const out = new Float64Array(before.length + lacking.length);
  let [place, lack, length, stays] = [0, 0, 0, 0];
  for (const key of before) {
    while (place < places.length && places[place] < key) place += 1;
    while (lack < lacking.length && lacking[lack] < key) out[length++] = lacking[lack++];
    if (places[place] === key && lacking[lack] !== key) continue; // (it has a result now)
    if (lacking[lack] === key) lack += 1;
    out[length++] = key;
    stays += 1;
  }
  while (lack < lacking.length) out[length++] = lacking[lack++];
  if (length === before.length && stays === length) return before;
  return length ? out.slice(0, length) : null;
}

// What the disk said of a write, as a reason.
const REASON_OF = { HELD: "open", EBUSY: "open", EPERM: "busy", EACCES: "busy", READONLY: "readonly", EROFS: "readonly", LINKED: "link", ENOSPC: "space", EDQUOT: "space", MISSING: "missing", FENCE: "missing", ENOENT: "missing", FORMAT: "format" };

// A cell as the store holds one, of what was written: `cell` patchBook's, `xf` its format now, `formula` the one it keeps.
function recordOf(cell, xf, formula) {
  const { row, col } = cell;
  const none = { row, col, kind: KIND.NONE, num: 0, text: null, xf, formula };
  const value = cell.kind === "result" || cell.kind === "formula" ? cell.result : cell;
  switch (value?.kind) {
    case "number":
      return { ...none, kind: KIND.NUMBER, num: value.value === 0 ? 0 : value.value };
    case "bool":
      return { ...none, kind: KIND.BOOL, num: value.value ? 1 : 0 };
    case "error":
      return { ...none, kind: KIND.ERROR, text: value.value };
    case "text":
      return { ...none, kind: KIND.TEXT, text: value.value.toWellFormed() };
    default:
      return formula ? none : { ...none, none: true };
  }
}

export function createSheetWrites({ desk, write, originals, limits, platform = process.platform, logger = console, now = () => Date.now(), stepsMost = STEPS_MOST, stepBytes = STEP_BYTES, recordsMost = RECORDS_MOST }) {
  const turns = new Map(); // doc id → the last of its edits under way
  const answers = new Map(); // doc id → Map(request → its answer)
  // doc id → the edits of it that go together now (several): { over: the sha256 of the bytes the first of them was written over, edits: what
  // holds their steps }. A step of theirs puts back the file's very bytes, not its parts alone, and is kept, however large, till all are done.
  const together = new Map();
  const rules = createSheetRules({ desk, whole, sheetFor, formatsOf, AGAIN, firstOf: async (sheet, r, c) => (await inTurns(placesOf(sheet, [{ r, c, text: "" }]))).places[0] });

  // ---------- one at a time, each answered once ----------
  function edit(docId, op) {
    const run = (turns.get(docId) ?? Promise.resolve()).then(() => answer(docId, op));
    const over = run.then(() => {}, () => {}).then(() => {
      if (turns.get(docId) === over) turns.delete(docId);
    });
    turns.set(docId, over);
    return run;
  }
  async function answer(docId, op) {
    if (!op || typeof op !== "object") return refused("body");
    const request = typeof op.request === "string" && REQUEST.test(op.request) ? op.request : null;
    const known = request ? answers.get(docId)?.get(request) : null;
    if (known) return { ...known, again: true };
    const given = op.kind === "several" ? await several(docId, op) : await take(docId, op);
    if (request && given.ok) {
      if (!answers.has(docId)) answers.set(docId, new Map());
      const kept = answers.get(docId);
      kept.set(request, given);
      if (kept.size > ANSWERS_KEPT) kept.delete(kept.keys().next().value);
    }
    return given;
  }
  /**
   * Several edits one after another, none of the workbook's others between them, all of them or none: each is an edit as it would be by
   * itself (its own look at the file, its own write), but of the file the one before it left and no other ("between": another program has
   * written it since, an older copy perhaps with none of theirs in it), and where one is refused the ones before it are taken back by their
   * steps, to the bytes there were. → { ok: true, version, same (nothing was to be changed), answers (one each, in their order) }, or the
   * refusal with `at` (which one) and, where those before it could not be taken back, how many they are: `stands`, they are in the file
   * (another program holds it now); `between`, another program wrote it after them, and may have written over them.
   */
  async function several(docId, op) {
    const chain = { over: null, edits: null };
    together.set(docId, chain);
    try {
      return await allOf(docId, op, chain);
    } finally {
      together.delete(docId);
      if (chain.edits) thinned(chain.edits);
    }
  }
  async function allOf(docId, op, chain) {
    const ops = Array.isArray(op.ops) ? op.ops : [];
    if (op.current !== true || !ops.length || ops.length > TOGETHER_MOST || !ops.every((each) => TOGETHER.has(each?.kind))) return refused("body");
    const more = { current: true, view: op.view, anyway: op.anyway };
    const answers = [];
    let version; // the file's, as the last of them left it
    for (const each of ops) {
      let given = null;
      let thrown = null;
      try {
        given = await take(docId, { ...each, ...more }, version);
      } catch (error) {
        thrown = error;
      }
      if (given?.ok) {
        answers.push(given);
        version = given.version;
        continue;
      }
      let stands = answers.length;
      for (; stands > 0; stands -= 1) {
        const { same, back } = answers[stands - 1];
        if (same) continue;
        const undone = back ? await take(docId, { kind: "step", step: back, ...more }, version).catch(() => null) : null;
        if (!undone?.ok) break;
        version = undone.version;
      }
      const left = stands ? await leftOf(docId, version, chain) : null;
      if (thrown && !left) throw thrown;
      if (thrown) logger.warn?.(`[gallery] a workbook's edits, ${stands} of ${ops.length} written: ${thrown.stack ?? thrown}`);
      return { ...(given ?? refused("unread")), at: answers.length, ...(left ? { [left]: stands } : {}) };
    }
    return { ok: true, version: answers.at(-1).version, ...(answers.every(({ same }) => same) ? { same: true } : {}), answers };
  }
  // What became of the edits not taken back, the last of which left the file at `version`: "stands", "between" (above), or null: the file has
  // the very bytes it had before them.
  async function leftOf(docId, version, { over }) {
    const { entry, refusal } = await current(docId);
    if (refusal) return refusal.reason === "missing" ? "between" : "stands";
    const now = desk.versionOf(entry);
    return now === version ? "stands" : now === over?.slice(0, 16) ? null : "between";
  }
  // The answer of one edit; `of`: the version of the file it is an edit of, and of no other.
  async function take(docId, op, of) {
    const work = new Map(Object.entries({ cells, look: looks.look, "add-sheet": add, "rename-sheet": rename, widths, step, ready, words, names, formula, moved, original, choices: rules.choices })).get(op.kind);
    if (!work) return refused("body");
    for (let attempt = 0; attempt < TRIES; attempt += 1) {
      const { entry, refusal } = await current(docId);
      if (refusal) return refusal;
      if (of !== undefined && desk.versionOf(entry) !== of) return refused("between");
      const holding = { over: false }; // (the workbook and the sheets it is given to are not let go of till it is over)
      entry.holding = holding;
      try {
        const given = await work(entry, op, holding);
        if (given !== AGAIN) return given;
      } finally {
        holding.over = true;
      }
    }
    return refused("again");
  }

  // ---------- the file and the workbook ----------
  // The workbook as the file is now: { entry }, or { refusal }.
  async function current(docId) {
    for (let attempt = 0; attempt < TRIES; attempt += 1) {
      const entry = await desk.ensure(docId);
      const file = entry ? await desk.fileOf(docId) : null;
      const stat = file ? await fs.stat(file).catch(() => null) : null;
      if (!entry || !stat?.isFile()) return { refusal: refused("missing") };
      if (entry.problem) return { refusal: refused(entry.problem.problem === "busy" ? "open" : entry.problem.problem === "missing" ? "missing" : "unread") };
      if (entry.stale) return { refusal: refused(entry.staleWhy === "busy" ? "open" : "unread") };
      if (!entry.changed && !entry.loading && desk.sameStat(entry.stat, stat)) {
        if (stat.size > limits.EDIT_FILE) return { refusal: refused("file-large", { most: limits.EDIT_FILE }) };
        if (stat.nlink > 1) return { refusal: refused("link") };
        if (!(await fs.access(file, fsSync.constants.W_OK).then(() => true, () => false))) return { refusal: refused("readonly") };
        entry.file = file; // (moved since it was read)
        return { entry };
      }
      entry.changed = true;
    }
    return { refusal: refused("again") };
  }
  // Whether another program has the file open. Windows tells (nothing of Gallery's own is reading it: desk.paused); elsewhere the lock file
  // Excel and LibreOffice put beside it does, which one that crashed leaves behind: `anyway`, the reader's word that it is not open.
  async function openElsewhere(entry, anyway) {
    const file = await desk.fileOf(entry.docId);
    if (!file) return false; // (gone since: its write says so)
    if (platform === "win32") {
      return desk.paused(entry, async () => {
        for (let look = 0; look < 2; look += 1) {
          if (!(await heldElsewhere(file, { platform }))) return false;
          if (look === 0) await new Promise((resolve) => setTimeout(resolve, 300)); // a virus scanner's moment
        }
        return true;
      });
    }
    if (anyway) return false;
    const [dir, name] = [path.dirname(file), path.basename(file)];
    for (const lock of [`~$${name}`, `.~lock.${name}#`]) if (await fs.stat(path.join(dir, lock)).then(() => true, () => false)) return true;
    return false;
  }
  // Open in another program, as an answer: `lock` where only a lock file says so (the page offers the reader's word against it).
  const heldOpen = () => refused("open", {}, platform === "win32" ? {} : { lock: true });
  // What the edits know of the workbook as it is (made at the first, gone when the file is read again: ./folder-sheets.mjs readBook):
  //   refused     why nothing in it is changed (undefined: not asked yet)
  //   depends     its formulas (openDepends)          facts     sheet → what may not be changed there
  //   formats     sheet → (cell → its format), the empty cells asked of the file: none Gallery has written since (forgotten as it is, for
  //               the store has it then, and the file is asked again once the sheet is let go: a 50% typed and cleared leaves its format)
  //   state       a number of the contents it has: a step is taken back only from the one it left
  //   writes, line, touched   Gallery's own writes so far; version → how many there were; cell → { at, by }
  //   steps, stepBytes   the undo steps by their ids
  //   began       the version Gallery's own writes led on from, the first of `line` (which forgets the oldest)
  //   called      the names its sheets had before Gallery gave them others → their places (a page may not have heard yet)
  //   loose       sheet → the formulas left without a result, for the sheets no store holds: their keys, sorted (a Float64Array, never
  //               written into: the steps to undo hold the ones there were)
  function editsOf(entry) {
    return (entry.edits ??= { began: desk.versionOf(entry), refused: undefined, structure: false, depends: null, facts: new Map(), formats: new Map(), state: 0, states: 0, writes: 0, line: new Map([[desk.versionOf(entry), 0]]), touched: new Map(), steps: new Map(), stepBytes: 0, bytes: 0, loose: new Map(), called: new Map() });
  }
  // The answer of a worker's job: { result }, or { refusal } (AGAIN when the file is another by now).
  function told(entry, given, sha256 = true) {
    const { result } = given;
    if (!result) return { refusal: given.cancelled ? AGAIN : refused("time") };
    if (result.problem === "changed") {
      entry.changed = true;
      return { refusal: AGAIN };
    }
    if (result.problem) return { refusal: refused({ busy: "open", missing: "missing", formulas: "formulas", part: "partial" }[result.problem] ?? "unread", { most: FORMULAS_MOST }) };
    if (!result.ok) return { refusal: refusalOf(result) };
    // Other bytes under the same size and time: the pages' version is not what lies there.
    if (sha256 && entry.hash && result.sha256 !== entry.hash) {
      entry.changed = true;
      return { refusal: AGAIN };
    }
    if (sha256) entry.hash ??= result.sha256;
    return { result };
  }
  const refusalOf = ({ reason, detail = {} }) => {
    if (!isReason(reason)) logger.warn?.(`[gallery] a workbook not changed: ${reason} ${JSON.stringify(detail)}`);
    if (reason === "check") logger.warn?.(`[gallery] a workbook's new file did not read as it was asked to, so nothing was written: ${JSON.stringify(detail)}`);
    return refused(isReason(reason) ? reason : "check", { most: limits.EDIT_FILE, ...detail });
  };
  // What may not be changed in sheet `index` (null: the workbook's formulas alone are read, where they are not yet): { facts }, or { refusal }.
  async function factsOf(entry, index) {
    const edits = editsOf(entry);
    if (edits.refused) return { refusal: edits.refused };
    const first = edits.depends === null;
    if (first || (index !== null && !edits.facts.has(index))) {
      const { sheets, names, errors } = entry.book;
      const { result, refusal } = told(entry, await desk.run(entry, "formulas", { index: first, book: first ? { sheets, names, errors } : null, parts: index === null ? [] : [sheets[index].part] }));
      if (entry.edits !== edits) return { refusal: AGAIN };
      if (refusal) {
        if (refusal !== AGAIN && ["formulas", "partial"].includes(refusal.reason)) edits.refused = refusal; // the file's own, as it is
        return { refusal };
      }
      if (result.refused) return { refusal: (edits.refused = refused(result.refused === "shared" ? "shared-book" : result.refused)) };
      if (first) {
        edits.depends = formulasOf(entry.book, result);
        edits.tables = result.tables;
        edits.bytes = indexBytes(result.index);
        edits.structure = result.structure;
      }
      const [own = null] = result.facts;
      if (own) edits.facts.set(index, own.facts ? { facts: own.facts, rules: own.rules } : { refusal: refusalOf(own.refused) });
    }
    if (index === null) return {};
    const known = edits.facts.get(index);
    if (known.facts?.partial) return { refusal: refused("part") }; // more areas than are kept: which cells they are is not known
    return known;
  }
  // The place of the sheet shown that is called `name`, or was till a moment ago; -1: none.
  function sheetIndex(entry, name) {
    if (typeof name !== "string") return -1;
    const index = entry.book.sheets.findIndex((each) => each.state === "visible" && each.name === name);
    return index < 0 ? entry.edits?.called.get(name) ?? -1 : index;
  }
  /**
   * The place of the sheet called `name` by one who saw it as number `id` in the file, in `version` (with `heads`, `marks`: as an op has them):
   * { index }, -1 for none, or { refusal }. A number stays as a sheet is given another name, by Gallery and by Excel, so that of two sheets
   * that changed names the one meant is written into. LibreOffice and openpyxl number the sheets anew by their places as they save, though:
   * once another program wrote the file, where its name is one sheet's and its number another's, it is the one whose columns have the
   * heads that were seen, and the rows their marks where both have those heads; that being neither, or both, nothing is written. No
   * number: the name alone.
   */
  async function sheetMeant(entry, name, { id, version, heads, marks } = {}, holding) {
    const named = sheetIndex(entry, name);
    if (!Number.isInteger(id) || id <= 0) return { index: named };
    const numbered = entry.book.sheets.flatMap(({ sheetId, state }, at) => (sheetId === id && state === "visible" ? [at] : []));
    if (numbered.length > 1) return { index: named }; // (a file no program should have written)
    const edits = editsOf(entry);
    if (version === desk.versionOf(entry) || edits.line.has(version)) return { index: numbered[0] ?? -1 };
    if (named < 0 || !numbered.length || numbered[0] === named) return { index: named };
    const { serial } = entry;
    const seen = Object.entries(marks && typeof marks === "object" ? marks : {});
    const like = [];
    for (const index of [named, numbered[0]]) {
      const sheet = entry.book.sheets[index].kind === "worksheet" ? await whole(entry, index, holding) : null;
      if (sheet === AGAIN) return { refusal: AGAIN };
      if (!sheet || typeof heads !== "string" || (await desk.headsOf(entry, sheet)) !== heads) continue;
      const now = await desk.marksOf(entry, sheet, seen.map(([row]) => Number(row)));
      like.push({ index, same: seen.length > 0 && seen.every(([row, mark]) => now.get(Number(row)) === mark) });
    }
    if (entry.edits !== edits || entry.serial !== serial) return { refusal: AGAIN };
    const [found, other] = like.length > 1 ? like.filter(({ same }) => same) : like;
    return found && !other ? { index: found.index } : { refusal: refused("sheet-unsure", { name: String(name).slice(0, 100) }) };
  }
  // The sheet an edit names, read whole (`seen`: what sheetMeant goes by beside the name): { index, sheet, facts }, or { refusal }.
  async function sheetFor(entry, name, holding, seen = {}) {
    const { index, refusal: unsure } = await sheetMeant(entry, name, seen, holding);
    if (unsure) return { refusal: unsure };
    if (index < 0 || entry.book.sheets[index].kind !== "worksheet") return { refusal: refused("sheet", { name: String(name ?? "").slice(0, 100) }) };
    const { facts, refusal } = await factsOf(entry, index);
    if (refusal) return { refusal };
    const sheet = await whole(entry, index, holding);
    if (sheet === AGAIN) return { refusal: AGAIN };
    return sheet ? { index, sheet, facts } : { refusal: refused("partial") };
  }
  // Sheet `index` read to its end and held (no other reading lets it go) till the edit is over; null: it does not read whole.
  async function whole(entry, index, holding) {
    const sheet = await desk.whole(entry, index, holding);
    if (!sheet) return AGAIN;
    if (sheet.store.degraded?.reason === "changed") return AGAIN;
    return sheet.failure || sheet.store.degraded ? null : sheet;
  }

  // ---------- the cells ----------
  // The places of `given` in the sheet: a cell a merged area covers is its first one. { places (each { row, col, from: the cell given }),
  // firsts (each covered cell given → its area) } or { refusal } (several words for one merged cell). (A generator, as what follows it:
  // ./in-turns.mjs.)
  function* placesOf(sheet, given) {
    const { order, rows, cols } = placesInOrder(given.map(({ r, c }) => ({ row: r, col: c })));
    const [top, bottom] = [rows[0], rows[rows.length - 1]];
    const [left, right] = cols.reduce(([low, high], col) => [Math.min(low, col), Math.max(high, col)], [COLS, 0]);
    const cells = createPlaces(rows, cols);
    const covering = new Map(); // a covered cell's place in the order → its area
    const { mergeAreas } = sheet.store;
    for (let at = 0; at + 3 < mergeAreas.length; at += 4) {
      if (at % 65_536 === 65_532) yield;
      if (mergeAreas[at] > bottom || mergeAreas[at + 2] < top || mergeAreas[at + 1] > right || mergeAreas[at + 3] < left) continue;
      const area = [mergeAreas[at], mergeAreas[at + 1], mergeAreas[at + 2], mergeAreas[at + 3]];
      cells.meet(area, (cell) => {
        if (rows[cell] === area[0] && cols[cell] === area[1]) return false;
        covering.set(cell, area);
        return true;
      });
      if (at % 256 === 252) yield;
    }
    const firsts = new Map(); // a covered cell given → its area
    if (covering.size) for (let at = 0; at < order.length; at += 1) if (covering.has(at)) firsts.set(given[order[at]], covering.get(at));
    const places = new Map();
    for (const each of given) if (!firsts.has(each)) places.set(keyOf(each.r, each.c), { row: each.r, col: each.c, from: each });
    for (const [each, area] of firsts) {
      const key = keyOf(area[0], area[1]);
      const there = places.get(key);
      if (!there) places.set(key, { row: area[0], col: area[1], from: each });
      else if (!blankGiven(each)) {
        if (!blankGiven(there.from)) return { refusal: refused("merged", { area }) };
        places.set(key, { row: area[0], col: area[1], from: each });
      }
    }
    return { places: [...places.values()], firsts };
  }
  // The number of each place's format: the store's, or (an empty cell the file formats) the file's, asked once with the cells round it
  // (the first columns of its rows; past them the columns round it, a quarter of them before it).
  async function formatsOf(entry, index, sheet, places) {
    const edits = editsOf(entry);
    if (!edits.formats.has(index)) edits.formats.set(index, new Map());
    const known = edits.formats.get(index);
    if (known.size > 100_000) known.clear(); // (before what is missing is looked for: all of them are asked for again)
    const formatAt = (row, col) => sheet.store.styleAt(row, col) ?? known.get(keyOf(row, col));
    const missing = places.filter(({ row, col }) => formatAt(row, col) === undefined);
    if (missing.length) {
      const cells = new Map(missing.map(({ row, col }) => [keyOf(row, col), { row, col }]));
      const [{ row: at, col: first }] = missing;
      const width = Math.min(64, Math.max(16, sheet.store.extent.cols + 2));
      const left = first < width ? 0 : Math.min(COLS - width, first - Math.floor(width / 4));
      for (let row = Math.max(0, at - 8); row < Math.min(ROWS, at + 56); row += 1) for (let col = left; col < left + width; col += 1) if (formatAt(row, col) === undefined) cells.set(keyOf(row, col), { row, col });
      const asked = [...cells.values()];
      const { result, refusal } = told(entry, await desk.run(entry, "styles", { part: entry.book.sheets[index].part, cells: asked }));
      if (refusal) return { refusal };
      asked.forEach(({ row, col }, i) => known.set(keyOf(row, col), result.styles[i]));
    }
    return { formats: places.map(({ row, col }) => formatAt(row, col) ?? 0) };
  }
  /**
   * The formats that go along with cells copied (`op.like`, each cell's `like`: above): Map(keyOf(their row, col) → the number of the format
   * they have now), or null: the words alone are put in. So it is on a protected sheet (their being locked would come with them), in a
   * workbook calculated as it is displayed (a number format would change its numbers), and where that sheet is gone, or another program
   * changed one of those rows, or moved one of those columns, since: what stands there is not what was copied. AGAIN: the edit starts over.
   */
  async function likeOf(entry, op, given, { facts }, holding) {
    const cells = new Map(given.filter(({ like }) => like).map(({ like: [row, col] }) => [keyOf(row, col), { row, col }]));
    if (!cells.size || facts.protection || entry.book.calc?.asShown) return null;
    const { index, sheet, refusal } = await sheetFor(entry, op.like.sheet, holding, op.like);
    if (refusal) return refusal === AGAIN ? AGAIN : null;
    if (op.like.version !== desk.versionOf(entry) && !editsOf(entry).line.has(op.like.version)) {
      const rows = [...new Set([...cells.values()].map(({ row }) => row))];
      const now = await desk.marksOf(entry, sheet, rows);
      const saw = op.like.marks && typeof op.like.marks === "object" ? op.like.marks : {};
      if (rows.some((row) => !Object.hasOwn(saw, row) || saw[row] !== now.get(row))) return null;
      const cols = [...new Set([...cells.values()].map(({ col }) => col))];
      if ([...await columnsOf(entry, sheet, op.like.heads, cols, () => rows)].some(([col, at]) => at !== col)) return null;
    }
    const { formats, refusal: unread } = await formatsOf(entry, index, sheet, [...cells.values()]);
    if (unread) return unread === AGAIN ? AGAIN : null;
    return new Map([...cells.keys()].map((key, at) => [key, formats[at]]));
  }
  // Where the columns `cols` stand that a page saw with `heads` (standingColumns). Where the heads do not say that they all stand where they stood,
  // the rows that are still as the page saw them (`rows()`: where they are now) are asked too: a list with no heading has the first record's
  // words for heads, and they are others once it is sorted.
  async function columnsOf(entry, sheet, heads, cols, rows) {
    const now = await desk.headsOf(entry, sheet);
    const across = standingColumns(heads, now, cols);
    if ([...across].every(([col, at]) => at === col)) return across;
    return standingColumns(heads, now, cols, await desk.columnsTold(entry, sheet, (await rows()).slice(0, TOLD_ROWS)));
  }
  // The cells of `places` that are not the page's any more (above, "the version"): { list (of the given ones), standing (their rows → where
  // the row the page saw stands now, or null: ./sheet-marks.mjs standingRows), across (their columns → the same: standingColumns) }.
  async function conflictsOf(entry, index, sheet, places, given, op) {
    const edits = editsOf(entry);
    if (op.version === desk.versionOf(entry)) return { list: [] };
    const at = edits.line.get(op.version);
    if (at !== undefined) {
      const by = typeof op.view === "string" && op.view ? op.view : null;
      const list = places.filter(({ row, col }) => {
        const last = edits.touched.get(`${index}:${keyOf(row, col)}`);
        return last && last.at > at && (by === null || last.by !== by);
      }).map(({ from }) => from);
      return { list, standing: new Map(list.map(({ r }) => [r, r])), across: new Map(list.map(({ c }) => [c, c])) }; // (Gallery's own writes move no row and no column)
    }
    const rows = [...new Set([...given.map(({ r }) => r), ...places.map(({ row }) => row)])];
    const now = await desk.marksOf(entry, sheet, rows);
    const saw = (row) => (op.marks && typeof op.marks === "object" && Object.hasOwn(op.marks, row) ? op.marks[row] : null);
    const others = new Set(rows.filter((row) => typeof saw(row) !== "string" || saw(row) !== now.get(row)));
    const still = rows.filter((row) => !others.has(row) && !blankMark(now.get(row)));
    const same = new Set(still.map((row) => now.get(row)));
    const look = standingRows(op.marks, rows);
    let found = null;
    const find = async () => (found ??= await desk.rowsOfMarks(entry, sheet, look.marks));
    const cols = [...new Set([...given.map(({ c }) => c), ...places.map(({ col }) => col)])];
    const across = await columnsOf(entry, sheet, op.heads, cols, async () => [...new Set([...still, ...[...(await find()).values()].filter((row) => row >= 0)])]);
    const apart = (col) => across.get(col) !== col;
    if (!same.size && !others.size && !cols.some(apart)) return { list: [] };
    await find();
    for (const row of rows) if (same.has(now.get(row)) && found.get(now.get(row)) === -1) others.add(row);
    const moved = new Set(places.filter(({ row, col }) => others.has(row) || apart(col)).map(({ from }) => from)); // (a merged cell's first one in another row, another column)
    const list = given.filter((each) => others.has(each.r) || apart(each.c) || moved.has(each));
    if (!list.length) return { list };
    const { looks, at: standsAt } = look.place(found);
    const standing = standsAt(await desk.marksOf(entry, sheet, looks));
    for (const { row, col, from } of places) {
      if (row !== from.r && standing.get(row) !== row) standing.set(from.r, null);
      if (col !== from.c && apart(col)) across.set(from.c, null);
    }
    return { list, standing, across };
  }

  // The formulas `edits` touch, as calculate says (`added`: a sheet put in does, `renamed`: one called another name); the other sheets they
  // read are read first (NEED_FOR ms of them).
  async function outcomeOf(entry, changed, holding, { added = false, renamed = false } = {}) {
    const { book } = entry;
    const { depends } = editsOf(entry);
    const until = now() + NEED_FOR;
    const asked = new Set();
    for (;;) {
      const sheets = book.sheets.map(({ name, kind }, at) => {
        const sheet = entry.sheets.get(at);
        const reads = sheet && sheet.state === "done" && !sheet.failure && !sheet.store.degraded;
        return { name, store: reads ? sheet.store : null, fullCalc: reads ? sheet.fullCalc : false, transition: reads ? Boolean(sheet.head?.transition) : false, empty: kind !== "worksheet" };
      });
      const outcome = await calculate({ book: { date1904: book.date1904, fullCalc: book.fullCalc, calc: book.calc, strings: book.strings, sheets, depends }, changed, sheets: added, renamed, pause: () => new Promise((resolve) => setImmediate(resolve)) });
      const needs = outcome.refused || now() >= until ? [] : outcome.needs.filter((at) => !asked.has(at));
      if (!needs.length) return outcome;
      for (const at of needs) {
        asked.add(at);
        if (now() >= until) break;
        let timer;
        const read = whole(entry, at, holding);
        await Promise.race([read, new Promise((resolve) => (timer = setTimeout(resolve, until - now())))]);
        clearTimeout(timer);
      }
    }
  }

  // ---------- the write ----------
  /**
   * The edit job `job` ({ change } packed, or { undo, check }; `named` where a sheet has another name by it) worked out and written: { made, result }, or { refusal }. Nothing of
   * Gallery's own reads the workbook meanwhile (desk.paused). A step undone puts every part back as it was, packed anew; where it kept
   * `exact` (the edits of one command: several), the file's own bytes, while the file is the one it left.
   */
  async function writeOut(entry, job, exact = null) {
    const { file, stat } = entry;
    const { result, refusal } = told(entry, await desk.run(entry, "edit", job));
    if (refusal) return { refusal };
    // (Past the size that is edited it could not be undone: not written.)
    if (job.change && madeSize(result.pieces) > limits.EDIT_FILE) return { refusal: refused("large") };
    try {
      if (!(await originals.keep(entry.docId, file, { digest: result.sha256 }))) {
        entry.changed = true;
        return { refusal: AGAIN };
      }
    } catch (error) {
      logger.warn?.(`[gallery] ${file}: the workbook as it was could not be kept (${error.message})`);
      return { refusal: refused("keep") };
    }
    let made = null;
    const { pieces, bytes } = exact?.digest === result.sha256 ? exact : result;
    const turned = job.change && together.has(entry.docId) ? await turnedOf(file, pieces) : null;
    const plan = sheetPlan({ pieces, bytes, digest: result.sha256, expect: stat, written: (said) => (made = said) });
    try {
      await write(entry.docId, plan, { file });
    } catch (error) {
      if (made) logger.warn?.(`[gallery] ${file}: written, but ${error.message}`); // what came after the rename: the file is the new one
      else {
        const reason = REASON_OF[error?.code];
        if (!reason) throw error;
        return { refusal: refused(reason) };
      }
    }
    if (made) { // (whatever else the write says of itself)
      const chain = together.get(entry.docId);
      if (chain) chain.over ??= result.sha256;
      return { made, result, exact: turned && { ...turned, digest: made.digest } };
    }
    entry.changed = true;
    return { refusal: AGAIN };
  }
  // The way back from `pieces` to `file` as it is (which they are of: the write holds it to its digest); null: it cannot be read now.
  async function turnedOf(file, pieces) {
    const handle = await fs.open(file, "r").catch(() => null);
    if (!handle) return null;
    try {
      return await turnedPieces(pieces, async (from, to) => {
        const bytes = Buffer.alloc(to - from);
        for (let at = 0; at < bytes.length; ) {
          const { bytesRead } = await handle.read(bytes, at, bytes.length - at, from + at);
          if (!bytesRead) throw new Error("short");
          at += bytesRead;
        }
        return bytes;
      });
    } catch {
      return null;
    } finally {
      await handle.close().catch(() => {});
    }
  }
  /**
   * The answer of an edit whose file is written (`made`): from here on it is done, and nothing that fails makes a refusal or an error of
   * it, for a page told so writes it again. `keep`: what the pages have then (land) → { records, places, back }. Where that fails, what
   * Gallery holds of the workbook may be half of each, and all of it is read again; where only the answer does, the page asks its windows
   * for the cells (`more`), and how many formulas are without a result is not said (null).
   */
  async function finished(entry, made, { index, view, was }, keep) {
    let kept = null;
    try {
      kept = await keep();
      desk.tell(entry, { kind: "version", version: desk.versionOf(entry), by: typeof view === "string" ? view.slice(0, 64) : null });
      return { ...(await answerOf(entry, { index, ...kept })), was, ...(originals.saved?.(entry.docId) === false ? { original: false } : {}) };
    } catch (error) {
      logger.warn?.(`[gallery] ${entry.file}: written, but ${kept ? "its answer not made" : "the workbook is read again"} (${error.stack ?? error})`);
      if (!kept) desk.anew(entry, made);
      return { ok: true, version: made.digest.slice(0, 16), was, back: kept?.back ?? null, sheet: index, cells: [], changed: [], more: true, uncalculated: null, manual: entry.book?.calc?.mode === "manual" };
    }
  }
  // The cells `written` (sheet → records) and the rest of what the file is now, taken as the pages'; the step that undoes it kept.
  // `turn`: { was (sheet → the records there were), depends, loose, release, cells (the ones a person changed: "sheet:key"), sheet (where it
  // is, where no cell says it: a sheet put in), cols (its columns: ./sheet-widths.mjs), quiet (what they
  // hold is as it was: words another page types there are in no conflict with it), view, state,
  // more (whether `records` are the changed cells' alone: every sheet of the change is one of `release`), named (a sheet has another name) }.
  async function land(entry, { made, result, exact = null }, turn) {
    const edits = editsOf(entry);
    const before = { depends: edits.depends, styles: entry.book.styles, state: edits.state, loose: edits.loose };
    const sheets = result.sheets && (turn.named || result.sheets.length !== entry.book.sheets.length) ? result.sheets : null; // (a sheet put in, taken out again, or called another name)
    if (turn.named) {
      for (const [at, { name }] of entry.book.sheets.entries()) if (name !== sheets[at].name) edits.called.set(name, at).delete(sheets[at].name);
    }
    edits.depends = turn.depends;
    if (sheets || !turn.depends) forgetPast(edits, (sheets ?? entry.book.sheets).length);
    edits.loose = turn.loose;
    edits.state = turn.state ?? ++edits.states;
    edits.writes += 1;
    if (!turn.quiet) for (const key of turn.cells) edits.touched.set(key, { at: edits.writes, by: turn.view });
    for (const [index, list] of turn.records) for (const { row, col } of list) edits.formats.get(index)?.delete(keyOf(row, col));
    await desk.wrote(entry, { made, styles: result.styles ? result.styles : null, sheets, names: result.names, records: turn.records, release: turn.release, cols: turn.cols });
    edits.line.set(desk.versionOf(entry), edits.writes);
    if (edits.line.size > LINE_KEPT) edits.line.delete(edits.line.keys().next().value);
    const id = `s-${randomBytes(8).toString("hex")}`;
    const bytes = packedBytes(result.undo) + turn.bytes + looseBytes(before.loose, turn.loose) + (exact?.bytes.length ?? 0);
    const chain = together.get(entry.docId);
    if (chain || bytes <= stepBytes) {
      edits.steps.set(id, { id, from: edits.state, to: before.state, undo: result.undo, check: result.crcs, exact, records: turn.was, was: turn.records, release: turn.release, more: turn.more, depends: before.depends, loose: before.loose, cells: turn.cells, sheet: turn.sheet, named: turn.named, cols: turn.cols, quiet: turn.quiet, recordBytes: turn.bytes, bytes });
      edits.stepBytes += bytes;
      if (chain) chain.edits = edits;
      else thinned(edits);
    }
    return edits.steps.has(id) ? id : null;
  }
  // The steps of `edits` within what is kept (stepsMost, stepBytes): the file's own bytes some hold go first (`exact`: such a step still puts
  // every part back as it was), then the oldest.
  function thinned(edits) {
    for (const step of edits.steps.values()) {
      if (edits.stepBytes <= stepBytes) break;
      if (!step.exact) continue;
      const { length } = step.exact.bytes;
      Object.assign(step, { exact: null, bytes: step.bytes - length });
      edits.stepBytes -= length;
    }
    const gone = ({ id, bytes }) => {
      edits.steps.delete(id);
      edits.stepBytes -= bytes;
    };
    for (const step of [...edits.steps.values()]) if (step.bytes > stepBytes) gone(step);
    while (edits.steps.size > stepsMost || edits.stepBytes > stepBytes) gone(edits.steps.values().next().value);
  }

  // The code of number format `id` (a cell's a formula was given).
  const codeOfId = ({ book }, id) => book.styles?.formats?.find(([own]) => own === id)?.[1] ?? (desk.lang() === "en" ? BUILTIN_EN : BUILTIN_ZH)[id] ?? "General";

  // The workbook has `count` sheets now: what is known of a sheet past them is of one that is gone; what may not be changed is asked again
  // (with the formulas, where they are to be read again: a name one of them says may stand for another sheet).
  function forgetPast(edits, count) {
    edits.facts.clear();
    edits.names = null; // (./sheet-rules.mjs: the names a rule's formula may say, and what each rule was made of)
    edits.sources = null;
    for (const index of [...edits.formats.keys()]) if (index >= count) edits.formats.delete(index);
    for (const key of [...edits.touched.keys()]) if (Number(key.slice(0, key.indexOf(":"))) >= count) edits.touched.delete(key);
  }
  // What the keys of `before` and `after` (sheet → keys) hold that is not the same in both.
  function looseBytes(before, after) {
    let bytes = 0;
    for (const index of new Set([...before.keys(), ...after.keys()])) if (before.get(index) !== after.get(index)) bytes += (before.get(index)?.byteLength ?? 0) + (after.get(index)?.byteLength ?? 0);
    return bytes;
  }

  // `places` the cells asked (each { sheet?, row, col }: of sheet `index` unless it says), `unheld` the results written into sheets no
  // store holds (each { sheet, record }), `more` (given) that the records are not all of what changed.
  async function answerOf(entry, { index, records, places, back, more: most = false, unheld = [], replaced = [], asText = 0, sheets = false, renamed = null, unchecked = null }) {
    const display = await desk.displayOf(entry);
    const cells = [];
    const changed = [];
    const own = new Set(places.map(({ sheet = index, row, col }) => `${sheet}:${keyOf(row, col)}`));
    const several = new Set(places.map(({ sheet = index }) => sheet)).size > 1;
    let more = most;
    const say = (at, record) => {
      if (own.has(`${at}:${keyOf(record.row, record.col)}`)) cells.push({ ...(several ? { sheet: at } : {}), r: record.row, c: record.col, cell: desk.lookOf(display, record), ...desk.groundOf(entry, record) });
      else if (changed.length < CHANGED_MOST) changed.push({ sheet: at, r: record.row, c: record.col, cell: desk.lookOf(display, record), ...desk.groundOf(entry, record) });
      else more = true;
    };
    await inTurns((function* looks() {
      for (const [at, list] of records) {
        for (const [i, record] of list.entries()) {
          say(at, record);
          if (i % 32 === 31) yield;
        }
      }
      for (const [i, { sheet: at, record }] of unheld.entries()) {
        say(at, record);
        if (i % 32 === 31) yield;
      }
    })());
    const sheet = entry.sheets.get(index);
    const reads = sheet?.state === "done";
    // The marks of the rows written, and of the first one below the sheet's last (every one under it has the same).
    const rows = places.filter(({ sheet: at = index }) => at === index).map(({ row }) => row);
    const marks = reads ? Object.fromEntries(await desk.marksOf(entry, sheet, [...new Set([...rows, Math.min(ROWS - 1, sheet.store.extent.rows)])])) : null;
    if (reads) await desk.headsOf(entry, sheet); // (among the facts)
    return {
      ok: true, version: desk.versionOf(entry), back, sheet: index, id: sheetSaid(entry, index).id, cells, changed, more: more || renamed !== null || !(reads || sheets), // (a sheet put in, or gone: no page has it; one renamed: the formulas that name it are other words)
      ...(reads ? { facts: desk.factsOf(entry, sheet), marks } : {}),
      uncalculated: lackingOf(entry), manual: entry.book.calc?.mode === "manual",
      // (a change too large to lay over: the formulas that followed it are not among `changed`)
      ...(most ? { unlisted: true } : {}),
      ...(replaced.length ? { replaced } : {}),
      ...(asText ? { asText } : {}),
      ...(sheets ? { sheets: desk.sheetsOf(entry) } : {}),
      ...(renamed ? { renamed } : {}),
      ...(unchecked ? { unchecked } : {}),
    };
  }
  // What sheet `index` is in the file now: its number and its name.
  const sheetSaid = (entry, index) => ({ id: entry.book.sheets[index]?.sheetId, name: entry.book.sheets[index]?.name });
  // The formulas with no result, in the sheets that are read and (as far as these edits left them) in the others: { count, first }.
  function lackingOf(entry) {
    const { loose } = editsOf(entry);
    let count = 0;
    let first = null;
    entry.book.sheets.forEach(({ kind, name }, index) => {
      if (kind !== "worksheet") return;
      const sheet = entry.sheets.get(index);
      const found = sheet?.state === "done" ? sheet.store.uncalculated(entry.book.fullCalc === true || sheet.fullCalc === true) : null;
      const own = found ?? looseIn(loose.get(index));
      if (!own?.count) return;
      count += own.count;
      first ??= { sheet: index, name, r: own.first.row, c: own.first.col };
    });
    return { count, first };
  }

  // The same of a sheet nobody holds, by the keys of its cells.
  const looseIn = (keys) => (keys?.length ? { count: keys.length, first: { row: Math.floor(keys[0] / COLS), col: keys[0] % COLS } } : null);

  async function cells(entry, op, holding) {
    const given = Array.isArray(op.cells) ? op.cells : [];
    if (!given.length || !given.every(wellGiven)) return refused("body");
    if (given.length > CELLS_MOST) return refused("too-many", { most: CELLS_MOST });
    if (given.some(({ like }) => like) && !(typeof op.like?.sheet === "string" && typeof op.like.version === "string")) return refused("body");
    const bySheet = new Map(); // a sheet's name → the cells given of it (a page's: all of one sheet, the op's)
    for (const each of given) {
      const name = each.sheet ?? op.sheet;
      if (!bySheet.has(name)) bySheet.set(name, []);
      bySheet.get(name).push(each);
    }
    for (const own of bySheet.values()) if (new Set(own.map(({ r, c }) => keyOf(r, c))).size !== own.length) return refused("body");
    if (bySheet.size > 1 && op.current !== true) return refused("body"); // (a page's marks are by row alone)
    if (await openElsewhere(entry, op.anyway === true)) return heldOpen();

    // ---------- the sheets, may they be changed, and are they what was said ----------
    const parts = []; // { index, sheet, facts, given, places, firsts }
    let edits = null;
    let serial = null;
    for (const [name, own] of bySheet) {
      const { index, sheet, facts, refusal } = await sheetFor(entry, name, holding, name === op.sheet ? op : {});
      if (refusal) return refusal;
      if (!edits) [edits, serial] = [editsOf(entry), entry.serial];
      const found = await inTurns(placesOf(sheet, own));
      if (entry.edits !== edits || entry.serial !== serial) return AGAIN;
      if (found.refusal) return found.refusal;
      if (op.current === true && found.firsts.size) {
        // (the command's: an address is what it says; the page's click on a covered cell is on the area's first)
        const covered = [...found.firsts].filter(([each]) => !blankGiven(each));
        if (covered.length) {
          const [, area] = covered[0];
          return refused("covered", { area }, { cells: covered.slice(0, 100).map(([each, its]) => ({ sheet: index, r: each.r, c: each.c, into: { r: its[0], c: its[1] } })) });
        }
        found.places = found.places.filter(({ from }) => !found.firsts.has(from));
      }
      parts.push({ index, sheet, facts, given: own, ...found });
    }
    const places = parts.flatMap(({ index, places: each }) => each.map(({ row, col }) => ({ sheet: index, row, col })));
    const held = [];
    for (const { index, facts, places: each } of parts) {
      const reasons = await inTurns(reasonsOf(facts, each));
      each.forEach(({ from }, at) => {
        if (reasons[at]) held.push({ sheet: index, r: from.r, c: from.c, reason: reasons[at].reason, detail: reasons[at] });
      });
    }
    if (held.length) {
      const said = held.slice(0, 100).map(({ detail, ...each }) => ({ ...each, ...sentenceOf(each.reason, detail) }));
      return places.length === 1 ? refused(held[0].reason, held[0].detail, { cells: said }) : refused("cells", { count: held.length }, { cells: said, why: held[0].reason });
    }
    if (given.some((each) => each.was !== undefined)) {
      const display = await desk.displayOf(entry);
      if (entry.edits !== edits || entry.serial !== serial) return AGAIN;
      const off = await inTurns((function* check() {
        const out = [];
        let seen = 0;
        for (const { index, sheet, given: own, firsts } of parts) {
          for (const each of own) {
            if ((seen += 1) % 32 === 0) yield;
            if (each.was === undefined) continue;
            const area = firsts.get(each);
            const [row, col] = area ? [area[0], area[1]] : [each.r, each.c];
            const cell = sheet.store.cell(row, col);
            const formulaText = typedTextOf(workbookOf(entry, edits), sheet.store, cell);
            if (wasIs(display, cell, each.was, formulaText)) continue;
            out.push({ sheet: index, r: each.r, c: each.c, was: each.was, now: { ...nowAt(display, sheet, row, col), ...(formulaText ? { formulaText } : {}) } });
          }
        }
        return out;
      })());
      if (entry.edits !== edits || entry.serial !== serial) return AGAIN;
      if (off.length) return refused("was", { count: off.length }, { version: desk.versionOf(entry), cells: off.slice(0, 100) });
    }
    if (op.current !== true) {
      const [{ index, sheet, places: own }] = parts;
      const { list: conflicts, standing, across } = await conflictsOf(entry, index, sheet, own, given, op);
      if (entry.edits !== edits || entry.serial !== serial) return AGAIN;
      if (conflicts.length) {
        const display = await desk.displayOf(entry);
        const { version } = entry;
        const heads = await desk.headsOf(entry, sheet);
        const stands = (r) => standing.get(r) ?? null;
        const marks = Object.fromEntries(await desk.marksOf(entry, sheet, roundRows([...given.map(({ r }) => r), ...[...standing.values()].filter((row) => row !== null)])));
        const options = inputOf(entry, op);
        const workbook = workbookOf(entry, edits);
        const now = await inTurns((function* looks() {
          const out = [];
          for (const each of conflicts) {
            const [row, col] = [stands(each.r) ?? each.r, across.get(each.c) ?? each.c];
            const formulaText = typedTextOf(workbook, sheet.store, sheet.store.cell(row, col));
            out.push({ r: each.r, c: each.c, now: { ...nowAt(display, sheet, row, col), ...(formulaText ? { formulaText } : {}) }, is: isThere(entry, { display, sheet, workbook }, row, { ...each, c: col }, options) });
            if (out.length % 32 === 0) yield;
          }
          return out;
        })());
        const rows = Object.fromEntries([...new Set(conflicts.map(({ r }) => r))].map((r) => [r, stands(r) === null ? { at: null, words: rowNow(display, sheet, r) } : { at: stands(r) }]));
        const tops = sheet.store.tops();
        const cols = Object.fromEntries([...new Set(conflicts.map(({ c }) => c))].filter((c) => across.get(c) !== c).map((c) => [c, across.get(c) === null ? { at: null, words: headNow(display, sheet, tops[c] ?? -1, c) } : { at: across.get(c) }]));
        return entry.version === version ? refused("changed", { column: Object.keys(cols).length > 0 }, { version: desk.versionOf(entry), sheet: index, ...sheetSaid(entry, index), marks, heads, rows, ...(Object.keys(cols).length ? { cols } : {}), cells: now }) : AGAIN;
      }
    }

    // ---------- the words, and the looks that come with them ----------
    const looks = await likeOf(entry, op, given, parts[0], holding);
    if (looks === AGAIN || entry.edits !== edits || entry.serial !== serial) return AGAIN;
    const list = [];
    const codes = new Map(); // an edit → the format code its value shows by
    const replaced = []; // { sheet, r, c, formula (its text, or null where it was not kept) }
    const workbook = workbookOf(entry, edits);
    let asText = 0; // the pasted words like "=…" that are no formula Gallery writes
    const mistaken = []; // the command's formulas that are refused: all of them told at once
    for (const part of parts) {
      const looked = await formatsOf(entry, part.index, part.sheet, part.places);
      if (looked.refusal) return looked.refusal;
      if (entry.edits !== edits || entry.serial !== serial) return AGAIN;
      const display = await desk.displayOf(entry);
      const options = inputOf(entry, op);
      const brought = new Map(); // the formats the words before gave their cells
      const wrong = await inTurns((function* words() {
        for (const [at, { row, col, from }] of part.places.entries()) {
          if (at % 32 === 31) yield;
          const like = from.like && looks?.get(keyOf(...from.like)); // (the format it is to have; undefined: its own)
          const code = display.codeOf(like ?? looked.formats[at]);
          let input = from.file !== undefined ? { kind: "formula" } : from.value === undefined ? readInput(from.text, { ...options, code }) : givenValue(from.value);
          if (input.kind === "formula") {
            const made = formulaInput({ workbook, edits }, { sheet: part.index, row, col }, from, input.value);
            if (made.wrong) {
              const cell = { sheet: part.index, r: from.r, c: from.c, reason: "formula" };
              if (op.current !== true) return refused("formula", made.wrong, { at: made.wrong.at, what: made.wrong.what, cells: [cell] });
              mistaken.push({ cell, wrong: made.wrong });
              continue;
            }
            if (made.asText) asText += 1;
            input = like === undefined && code === "General" ? { ...made.input, ...formatGiven(entry.book.styles, display, part.sheet.store, (r, c) => brought.get(keyOf(r, c)), from, made.input) } : made.input;
          }
          if (input.format !== undefined || input.formatId !== undefined) brought.set(keyOf(row, col), { id: input.formatId, code: input.format });
          try {
            const one = editOf({ sheet: part.index, row, col }, input);
            const there = part.sheet.store.cell(row, col);
            const other = like !== undefined && like !== looked.formats[at];
            if (other) one.format = { ...one.format, like };
            // (what it is given is there already: its look alone)
            if (other && (holdsFormula(there, one) || holds(entry, there, one))) list.push({ sheet: part.index, row, col, format: one.format });
            else if (!holdsFormula(there, one) && (one.format || !holds(entry, there, one))) {
              list.push(one);
              codes.set(one, input.format ?? (input.formatId === undefined ? code : codeOfId(entry, input.formatId)));
              if (there?.formula && one.kind !== undefined) replaced.push({ sheet: part.index, r: row, c: col, formula: typedTextOf(workbook, part.sheet.store, there) });
            }
          } catch (error) {
            if (!(error instanceof PatchError)) throw error;
            return refused(isReason(error.reason) ? error.reason : "value", error.detail, { cells: [{ sheet: part.index, r: from.r, c: from.c, reason: error.reason }] });
          }
        }
        return null;
      })());
      if (wrong) return wrong;
    }
    if (mistaken.length) {
      const [{ wrong }] = mistaken;
      const said = mistaken.slice(0, 100).map((each) => ({ ...each.cell, ...sentenceOf("formula", each.wrong) }));
      return mistaken.length === 1 ? refused("formula", wrong, { at: wrong.at, what: wrong.what, cells: said }) : refused("cells", { count: mistaken.length }, { cells: said, why: "formula" });
    }
    if (entry.edits !== edits || entry.serial !== serial) return AGAIN;
    const index = parts[0].index;
    if (!list.length) return { ok: true, same: true, version: desk.versionOf(entry), sheet: index };
    return commit(entry, op, { index, places, list, codes, replaced, asText, edits, serial }, holding);
  }
  /**
   * The edits `list` (../formats/xlsx/edit.mjs) worked out, held to the rules of their cells (`codes` the format code each one's value shows
   * by; a look's are none of words, and no rule is asked), written and answered. `places` the cells asked for, `replaced` the formulas
   * written over, `asText` how many pasted words like "=…" stay words, `edits` and `serial` the workbook they were judged against; `outcome`
   * what the formulas make of them where that is known (a look: nothing), `quiet` as land takes it. `add` ({ name }): an empty sheet after the
   * last beside them (./sheet-add.mjs, which edits no cell): the formulas are read again then, for a name one says may be this sheet's.
   * `rename` ({ index, to }): that sheet called another name (the same file's), after which they are too.
   */
  async function commit(entry, op, { index, places, list, codes = new Map(), replaced = [], asText = 0, edits, serial, outcome: known = null, quiet = false, add: more = null, rename: named = null }, holding) {
    // ---------- the results, the file, the write ----------
    const changed = changedBy(list);
    const outcome = known ?? await outcomeOf(entry, changed, holding, { added: more !== null, renamed: named !== null });
    if (entry.edits !== edits || entry.serial !== serial) return AGAIN;
    if (outcome.refused) return refused("many");
    const change = { ...await inTurns(changing(entry.book, list, outcome)), ...(more ? { add: more } : {}), ...(named ? { rename: named } : {}) };
    const indexOf = new Map(entry.book.sheets.map(({ part }, at) => [part, at]));
    if (change.sheets.reduce((sum, { part }) => sum + entry.book.sheets[indexOf.get(part)].size, 0) > limits.EDIT_SHEETS) return refused("sheets-large", { most: limits.EDIT_SHEETS });
    const ruled = await rules.check(entry, { edits, list, codes, change, indexOf, holding, warned: op.warned === true });
    if (ruled === AGAIN) return AGAIN;
    if (ruled.refusal) return ruled.refusal;
    return desk.paused(entry, async () => {
      if (entry.edits !== edits || entry.serial !== serial || entry.changed) return AGAIN;
      const was = desk.versionOf(entry);
      const renamed = named ? { from: entry.book.sheets[named.index].name, to: named.to } : null;
      const out = await writeOut(entry, { change, ...(named ? { named: true } : {}) });
      if (out.refusal) return out.refusal;
      return finished(entry, out.made, { index, view: op.view, was }, async () => {
        const { unheld, ...kept } = await inTurns(recordsOf(entry, change, out.result, indexOf, op.current === true));
        const back = await land(entry, out, { ...kept, depends: more || named ? null : outcome.depends, cells: list.map(({ sheet, row, col }) => `${sheet}:${keyOf(row, col)}`), ...(more || named ? { sheet: index } : {}), named: renamed !== null, quiet, view: typeof op.view === "string" ? op.view : null });
        return { records: kept.records, places, back, more: kept.more, unheld, replaced, asText, unchecked: ruled.unchecked, sheets: more !== null || renamed !== null, renamed };
      });
    });
  }
  /**
   * What the pages have of `change` once it is written, `result` the edit job's answer (a generator): { records, was (sheet → the cells as
   * they are, and as they were), bytes (what these hold), more (they are the cells a person changed alone: the change is a large one,
   * RECORDS_MOST), release (the sheets let go of), loose, unheld }. `unheld`, where `listed` (the command's answer, which names them; a
   * page has no rows of them): the results written into sheets no store holds, as many as an answer names and one more.
   */
  function* recordsOf(entry, change, result, indexOf, listed) {
    const edits = editsOf(entry);
    const records = new Map();
    const was = new Map();
    const loose = new Map(edits.loose);
    const release = new Set();
    const unheld = [];
    let bytes = 0;
    const more = change.sheets.reduce((sum, { results }) => sum + results.rows.length, 0) > recordsMost;
    for (const [at, { part, cells: own, results }] of change.sheets.entries()) {
      const index = indexOf.get(part);
      const said = result.cells[at];
      const without = looseAfter(loose.get(index), said.places, said.lacking);
      if (without) loose.set(index, without);
      else loose.delete(index);
      yield;
      const store = entry.sheets.get(index)?.state === "done" ? entry.sheets.get(index).store : null;
      if (!store || more) release.add(index); // (read later: from the new file)
      const resultCell = (i) => ({ row: results.rows[i], col: results.cols[i], kind: "result", result: resultAt(results, i) });
      if (!store) {
        if (!listed) continue;
        const say = (cell, xf) => unheld.push({ sheet: index, record: recordOf(cell, xf, { type: "normal", text: null }) });
        for (const [i, cell] of own.entries()) if (cell.kind === "result" && unheld.length <= CHANGED_MOST) say(cell, said.styles[i]);
        for (let i = 0; i < results.rows.length && unheld.length <= CHANGED_MOST; i += 1) {
          say(resultCell(i), said.results[i]);
          if (i % 64 === 63) yield;
        }
        continue;
      }
      const formats = edits.formats.get(index);
      const [next, before] = [[], []];
      const note = (cell, xf) => {
        const { row, col } = cell;
        const there = store.cell(row, col);
        // (the first cell of a shared formula given something else: the next one has the formula now, its cells read again)
        if (cell.kind !== undefined && cell.kind !== "result" && there?.formula?.type === "shared") release.add(index);
        // (a look alone, no kind: the cell holds what it held, its formula and the result of it with it)
        next.push(cell.kind === undefined && there ? { ...there, xf } : recordOf(cell, xf, cell.kind === "result" ? there?.formula ?? null : cell.kind === "formula" ? formulaRecord(cell.value) : null));
        before.push(there ?? { row, col, kind: KIND.NONE, num: 0, text: null, xf: store.styleAt(row, col) ?? formats?.get(keyOf(row, col)) ?? 0, formula: null, none: true });
        for (const { text, formula } of [next[next.length - 1], before[before.length - 1]]) bytes += RECORD_BYTES + 2 * ((text?.length ?? 0) + (formula?.text?.length ?? 0));
      };
      for (const [i, cell] of own.entries()) {
        note(cell, said.styles[i]);
        if (i % 64 === 63) yield;
      }
      for (let i = 0; !more && i < results.rows.length; i += 1) {
        note(resultCell(i), said.results[i]);
        if (i % 64 === 63) yield;
      }
      records.set(index, next);
      was.set(index, before);
    }
    // (a sheet whose formulas say another name now is read again)
    if (change.rename) for (const [part, index] of indexOf) if (Object.hasOwn(result.crcs, part)) release.add(index);
    return { records, was, bytes, more, release, loose, unheld };
  }
  // Whether a cell holds just what `edit` gives it.
  function holds(entry, cell, edit) {
    if (edit.kind === "empty") return cell === null;
    if (!cell || cell.formula) return false;
    switch (cell.kind) {
      case KIND.NUMBER:
        return edit.kind === "number" && cell.num === edit.value;
      case KIND.BOOL:
        return edit.kind === "bool" && (cell.num === 1) === edit.value;
      case KIND.ERROR:
        return edit.kind === "error" && cell.text === edit.value;
      case KIND.TEXT:
        return edit.kind === "text" && cell.text === edit.value;
      case KIND.SHARED:
        return edit.kind === "text" && cell.num < entry.book.strings.count && textOf(entry.book.strings, cell.num) === edit.value;
      default:
        return false;
    }
  }
  // What words are read by, as they are typed: the workbook's dates, the reader's date order, the year now.
  const inputOf = (entry, op) => ({ date1904: entry.book.date1904, order: orderOf(op), year: new Date(now()).getFullYear(), lang: desk.lang() });
  // Whether the cell in `row` holds already what `each` (a cell given) was to put there: what an answer that was lost had written, the server
  // started again since, or another page typed the same. A formula: the very one, as it reads in that row.
  function isThere(entry, { display, sheet, workbook }, row, each, options) {
    const place = { sheet: sheet.index, row, col: each.c };
    const there = sheet.store.cell(row, each.c);
    try {
      let input = each.file !== undefined ? { kind: "formula" } : each.value === undefined ? readInput(each.text, { ...options, code: display.codeOf(sheet.store.styleAt(row, each.c) ?? 0) }) : givenValue(each.value);
      if (input.kind === "formula") {
        const made = formulaInput({ workbook, edits: editsOf(entry) }, place, each, input.value);
        if (made.wrong) return false;
        if (made.input.kind === "formula") return fileTextOf(sheet.store, there) === made.input.value;
        input = made.input;
      }
      return holds(entry, there, editOf(place, input));
    } catch (error) {
      if (error instanceof PatchError) return false;
      throw error;
    }
  }
  // The words row `row` shows, for a card that says which row stands there now: ROW_CELLS of its cells at most, ROW_WORDS of each.
  function rowNow(display, sheet, row) {
    const out = [];
    sheet.store.each(row, row, (cell) => {
      const words = out.length < ROW_CELLS ? display.show(cell, { most: ROW_WORDS }).text : "";
      if (words) out.push(words);
    }, { most: ROW_WORDS });
    return out;
  }
  // The words at the head of column `col` (`row`: the first with something in it, -1: none), for one that says which column stands there now.
  const headNow = (display, sheet, row, col) => (row < 0 ? "" : display.show(sheet.store.cell(row, col), { most: ROW_WORDS }).text);
  const nowAt = (display, sheet, row, col) => {
    const cell = sheet.store.cell(row, col);
    return { cell: cell ? desk.lookOf(display, cell) : null, raw: cell ? display.raw(cell) : "", formula: Boolean(cell?.formula) };
  };

  // ---------- undo ----------
  async function step(entry, op) {
    const edits = editsOf(entry);
    const kept = typeof op.step === "string" ? edits.steps.get(op.step) : null;
    if (!kept || kept.from !== edits.state) return refused("moved-on");
    if (await openElsewhere(entry, op.anyway === true)) return heldOpen();
    return desk.paused(entry, async () => {
      if (entry.edits !== edits || kept.from !== edits.state || entry.changed) return AGAIN;
      const was = desk.versionOf(entry);
      const out = await writeOut(entry, { undo: kept.undo, check: kept.check, ...(kept.named ? { named: true } : {}) }, kept.exact);
      if (out.refusal) return out.refusal;
      const { length } = entry.book.sheets;
      const renamed = kept.named ? { from: entry.book.sheets[kept.sheet].name, to: out.result.sheets[kept.sheet].name } : null;
      return finished(entry, out.made, { index: kept.sheet ?? Number(kept.cells[0].split(":")[0]), view: op.view, was }, async () => {
        edits.steps.delete(kept.id);
        edits.stepBytes -= kept.bytes;
        const back = await land(entry, out, { records: kept.records, was: kept.was, bytes: kept.recordBytes, more: kept.more, release: kept.release, loose: kept.loose, depends: kept.depends, cells: kept.cells, sheet: kept.sheet, named: kept.named, cols: turnedCols(kept.cols), quiet: kept.quiet, view: typeof op.view === "string" ? op.view : null, state: kept.to });
        const places = kept.cells.map((each) => each.split(":").map(Number)).map(([sheet, key]) => ({ sheet, row: Math.floor(key / COLS), col: key % COLS }));
        return { records: kept.records, places, back, more: kept.more, sheets: entry.book.sheets.length !== length || renamed !== null, renamed };
      });
    });
  }

  // ---------- before anything is typed ----------
  async function ready(entry, op, holding) {
    if (!Number.isInteger(op.r) || !Number.isInteger(op.c) || op.r < 0 || op.r >= ROWS || op.c < 0 || op.c >= COLS) return refused("body");
    const { index, sheet, facts, refusal } = await sheetFor(entry, op.sheet, holding, op);
    if (refusal) return refusal;
    const [{ row, col }] = (await inTurns(placesOf(sheet, [{ r: op.r, c: op.c, text: "" }]))).places;
    const looked = await formatsOf(entry, index, sheet, [{ row, col }]);
    if (looked.refusal) return looked.refusal;
    const why = reasonAt(facts, row, col);
    const display = await desk.displayOf(entry);
    // (the marks first, worked out in turns: what is said of the cell is then of one moment)
    const marks = await desk.marksOf(entry, sheet, roundRows([op.r]));
    const heads = await desk.headsOf(entry, sheet);
    const code = display.codeOf(looked.formats[0]);
    const now = nowAt(display, sheet, row, col);
    return { ok: true, version: desk.versionOf(entry), sheet: index, place: { r: row, c: col }, why: why ? { reason: why.reason, ...sentenceOf(why.reason, why) } : null, marks: Object.fromEntries(marks), heads, code, look: lookOfPlace(entry, display, looked.formats[0]), rule: rules.about(entry, editsOf(entry), index, row, col), ...now, raw: typedOf(entry, display, sheet, sheet.store.cell(row, col), now.raw, op) };
  }
  // The words to begin with as a cell is edited: its formula (a shared one's as it means there; null: not kept), else `raw`, and for a
  // text that typed again would be something else (00123, a date's words), the ' that keeps it one.
  function typedOf(entry, display, sheet, cell, raw, op) {
    if (cell?.formula) {
      return typedTextOf(workbookOf(entry, editsOf(entry)), sheet.store, cell);
    }
    if (typeof raw !== "string" || !cell || (cell.kind !== KIND.TEXT && cell.kind !== KIND.SHARED)) return raw;
    return textWords(raw, { code: display.codeOf(cell.xf), order: orderOf(op), lang: desk.lang() });
  }
  const orderOf = (op) => (["ymd", "mdy", "dmy"].includes(op.order) ? op.order : "ymd");

  // ---------- the words a fill and a copy within the workbook go by (a cell's shown words are rounded, and lose what a text is) ----------
  async function words(entry, op, holding) {
    const list = (given, most) => (Array.isArray(given) && given.length && given.every((at) => Number.isInteger(at) && at >= 0 && at < most) ? given : null);
    const [rows, cols] = [list(op.rows, ROWS), list(op.cols, COLS)];
    if (!rows || !cols) return refused("body");
    if (rows.length * cols.length > CELLS_MOST) return refused("too-many", { most: CELLS_MOST });
    const { index, refusal } = await sheetMeant(entry, op.sheet, op, holding);
    if (refusal) return refusal;
    if (index < 0 || entry.book.sheets[index].kind !== "worksheet") return refused("sheet", { name: String(op.sheet ?? "").slice(0, 100) });
    const sheet = await whole(entry, index, holding);
    if (sheet === AGAIN) return AGAIN;
    if (!sheet) return refused("partial");
    const display = await desk.displayOf(entry);
    let formulas = 0;
    const own = []; // those that go elsewhere as they are: { i, j, file, format }
    // (null: a formula with no result, a text that was not read. A number that shows as one, a boolean: the value itself, for as words
    // it would be read again by where it goes: 2 into a cell of percents 0.02, sixteen digits a text)
    const wordsAt = (row, col) => {
      const cell = sheet.store.cell(row, col);
      if (!cell) return "";
      if (cell.formula) formulas += 1;
      if (cell.formula && (display.show(cell, { most: 1 }).state === "uncalculated")) return null;
      const raw = display.raw(cell);
      if (typeof raw !== "string") return null;
      if (cell.kind === KIND.BOOL) return cell.num === 1;
      if (cell.kind === KIND.NUMBER && raw === String(Number(cell.num.toPrecision(15)))) return cell.num;
      return cell.kind === KIND.TEXT || cell.kind === KIND.SHARED ? textWords(raw, { code: "General", order: orderOf(op), lang: desk.lang() }) : raw;
    };
    // In turns: up to ten thousand cells, and others are not kept waiting. A workbook read again meanwhile is asked over.
    const { serial } = entry;
    const version = desk.versionOf(entry);
    const given = await inTurns((function* all() {
      const out = [];
      let done = 0;
      for (const row of rows) {
        const line = [];
        out.push(line);
        for (const col of cols) {
          line.push(wordsAt(row, col));
          const file = fileTextOf(sheet.store, sheet.store.cell(row, col));
          if (file !== null) own.push({ i: out.length - 1, j: line.length - 1, file, format: entry.book.styles?.xfs?.[sheet.store.cell(row, col).xf]?.format ?? 0 });
          done += 1;
          if (done % 32 === 0) yield;
        }
      }
      return out;
    })());
    if (entry.serial !== serial || desk.versionOf(entry) !== version) return AGAIN;
    for (const { file } of own) gaveOut(editsOf(entry), file);
    return { ok: true, version, sheet: index, words: given, formulas, own };
  }
  async function names(entry) {
    const index = entry.book.sheets.findIndex(({ state, kind }) => state === "visible" && kind === "worksheet");
    const { refusal } = index < 0 ? {} : await factsOf(entry, index); // (the workbook's tables are read with its formulas)
    return refusal ?? { ok: true, version: desk.versionOf(entry), ...namesOf(workbookOf(entry, editsOf(entry))) };
  }
  async function formula(entry, op, holding) {
    if (!Number.isInteger(op.r) || !Number.isInteger(op.c) || op.r < 0 || op.r >= ROWS || op.c < 0 || op.c >= COLS || typeof op.text !== "string") return refused("body");
    const { index, sheet, refusal } = await sheetFor(entry, op.sheet, holding);
    if (refusal) return refusal;
    const [{ row, col }] = (await inTurns(placesOf(sheet, [{ r: op.r, c: op.c, text: "" }]))).places;
    const looked = await formatsOf(entry, index, sheet, [{ row, col }]);
    if (looked.refusal) return looked.refusal;
    const edits = editsOf(entry);
    const input = readInput(op.text, { ...inputOf(entry, op), code: (await desk.displayOf(entry)).codeOf(looked.formats[0]) });
    const { wrong } = input.kind === "formula" ? formulaInput({ workbook: workbookOf(entry, edits, op.coming), edits }, { sheet: index, row, col }, op, input.value) : {};
    return wrong ? refused("formula", wrong, { at: wrong.at, what: wrong.what }) : { ok: true };
  }
  // The formulas copied as they read in the cells they are pasted into, or filled to.
  async function moved(entry, op, holding) {
    const lines = (given, most) => Array.isArray(given) && given.length > 0 && given.length <= CELLS_MOST && given.every((at) => Number.isInteger(at) && at >= 0 && at < most);
    const well = [op.from, op.to].every((side) => side && lines(side.rows, ROWS) && lines(side.cols, COLS)) && Array.isArray(op.cells) && op.cells.length <= CELLS_MOST
      && op.cells.every(({ i, j, file, text } = {}) => Number.isInteger(i) && Number.isInteger(j) && op.from.rows[i] !== undefined && op.from.cols[j] !== undefined && (typeof file === "string" || (typeof text === "string" && /^[=＝]/.test(text))));
    if (!well) return refused("body");
    if (op.to.rows.length * op.to.cols.length > CELLS_MOST) return refused("too-many", { most: CELLS_MOST });
    const at = (name) => {
      const index = entry.book.sheets.findIndex((each) => each.name === name);
      return index < 0 ? sheetIndex(entry, name) : index;
    };
    if (at(op.to.sheet) < 0) return refused("sheet", { name: String(op.to.sheet ?? "").slice(0, 100) });
    const { refusal } = await sheetFor(entry, op.to.sheet, holding); // (the workbook's tables with it)
    if (refusal) return refusal;
    const edits = editsOf(entry);
    const given = await inTurns(movedFormulas({ workbook: workbookOf(entry, edits, op.coming) }, { ...op, cut: op.cut === true }, at));
    if (given.wrong) return refused("formula", given.wrong, { at: given.wrong.at, what: given.wrong.what });
    return { ok: true, cells: given.cells };
  }

  async function original(entry) {
    try {
      const file = await desk.fileOf(entry.docId);
      if (!file) return refused("missing");
      const put = await originals.beside(entry.docId, file);
      return put ? { ok: true, name: put.name } : refused("original");
    } catch (error) {
      const reason = { EEXIST: "taken", NAME: "taken", KEPT: "original" }[error?.code] ?? REASON_OF[error?.code];
      if (!reason) throw error;
      return refused(reason);
    }
  }

  const add = createSheetAdds({ lent: { editsOf, openElsewhere, heldOpen, factsOf, commit } });
  const rename = createSheetRenames({ lent: { desk, editsOf, sheetMeant, openElsewhere, heldOpen, factsOf, commit } });
  const widths = createSheetWidths({ desk, AGAIN, most: limits.EDIT_SHEETS, lent: { editsOf, openElsewhere, heldOpen, sheetFor, writeOut, finished, land } });
  const looks = createSheetLooks({ desk, AGAIN, most: CELLS_MOST, lent: { editsOf, openElsewhere, heldOpen, sheetFor, placesOf, conflictsOf, formatsOf, commit } });
  return {
    edit,
    /** Workbook `docId` let go of: the answers it was given are not given again. */
    forget: (docId) => answers.delete(docId),
  };
}
