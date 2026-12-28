import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import { digitOf } from "../formats/xlsx/digits.mjs";
import { collectGarbage } from "../shared/released-heap.mjs";
import { addressOf, createSheetStore, lettersOf, limitsOf, rangeOf } from "../formats/xlsx/index.mjs";
import { inTurns } from "./in-turns.mjs";
import { createPainter, extentShown, groundOfFormat, groundsAt, groundsIn } from "./sheet-grounds.mjs";
import { columnsTold, headsOf, marksOf, rowsOfMarks } from "./sheet-marks.mjs";
import { createSheetOriginals } from "./sheet-originals.mjs";
import { runSheet, trimSheetPool } from "./sheet-pool.mjs";
import { refused } from "./sheet-said.mjs";
import { createSheetWrites } from "./sheet-writes.mjs";
import { typedTextOf, workbookOf } from "./sheet-formulas.mjs";

// The Excel workbooks of a folder as its pages see them (docs/folders.md "Excel workbooks"): each opened workbook's
// catalog (its sheets, styles, shared strings: the worker's book job, ./sheet-pool.mjs), each sheet a page asked for read into a
// store on this thread (src/formats/xlsx/store.mjs: a window answered before the sheet is read to its end), its cells shown through
// their number formats a window at a time (src/formats/xlsx/display.mjs, imported the first time a workbook is shown: it holds
// numfmt). Nothing here writes a byte of a workbook, nor anything beside it, but edit's (below).
//   page(docId, { sheet, view })    the page's config (`view`: its token, the views' below): the catalog, the sheet it opens in (`sheet` the name its tab remembered, else
//                                   the file's active one, else the first shown) and its first FIRST_ROWS rows (waited for
//                                   FIRST_WAIT ms at most: never for the whole sheet); or { problem } for a file that does not open
//   rows(docId, query)              a window: { sheet (its facts), rows: [{ r, h? (its mark, where it may be edited; `heads` among the facts: the columns'), g? (the grounds of its cells, those with nothing
//                                   in them too: [first, last, "rrggbb"]…, ./sheet-grounds.mjs), cells: [{ c, t, y, a, v?, w?, b?, i?, k? (its words' colour), s? }] }], merges: [{ area,
//                                   rows, cell, g? }] };
//                                   `from`, `to` the rows as shown (the hidden ones left out: mapped to the sheet's own by its hidden
//                                   rows), `c0`, `c1` its columns (a wide sheet asked a part at a time), at most WINDOW_ROWS rows and
//                                   WINDOW_CELLS cells; `catalog` the catalog with it (the page's after the file changed)
//   cell(docId, query)              a cell as its card shows it: its value (as Excel's bar writes it), what it shows, its formula
//                                   (a shared one's anchor's text with it), its format code, its state
//   find(docId, query)              the cells of a sheet whose shown text holds `q` (any case; hits [row, col, the row shown]), in slices of FIND_SLICE ms a request,
//                                   FIND_MOST at most, a query of the same view going on where it stopped (`after`: the hits it has)
//   version(docId)                  its version, the same while its bytes are (a time touched, a copy put back: the worker's hash job
//                                   says so): the SHA-256 of a new version's bytes where it was known as it came, else of its size,
//                                   time and inode; noticed(docId) the watcher's news: a file changed read again (its pages told)
//   edit(docId, op)                 the one way a workbook is written: its cells changed, a step of that undone (./sheet-writes.mjs: what it
//                                   asks of a workbook, a sheet and its pages is the `desk` below). Refused ("format") where the
//                                   runtime gave no `editing`
//   joined(docId, view), left(docId, view)   a page's stream came and went (`view`: the token its requests carry)
//   held(), facts(), close()        the bytes held of this folder's workbooks; the tests'; everything let go
// What the pages are told goes through `say(docId, line)` (their stream): sheet {"kind":"progress"|"version"|"stale"|"problem", …}.
//
// The budget (LIMITS.HELD_BYTES, GALLERY_SHEET_BYTES): what this thread holds of every workbook together, every folder's (each
// runtime makes its own createFolderSheets, a file opened by itself too: all of them members of THREAD_BUDGET, as the pool of
// ./sheet-pool.mjs is the thread's), the shared strings of each catalog counted with its sheets' cells (they are its memory as much
// as the cells: up to 256 MiB of UTF-8). A catalog's strings are read within what is left less a sheet's least (its first sheet
// read beside them within the budget too; STRINGS_BYTES at most: past it the rest show ⋯, the catalog's `strings` "budget"; what
// they hold past that once read cut to it), a sheet within what is left
// (BYTES_MOST for it, at most the reader's own: a second large sheet read beside one shown is read in part, `budget` said), each
// after the sheets no page shows have been let go (any folder's), the one used longest ago first, then the workbooks no page has
// open (none being read). A sheet a page shows is never let go. A workbook no page has open is let go IDLE after its last page left.
//
// A file changed (noticed): its catalog read again and its bytes hashed; the same bytes (a time touched) change nothing; others are
// the new version (every sheet read again as asked, the pages told "version"); a new version that does not read (Excel writing it
// half way, another program holding it) leaves the old one answering (`stale`, the pages told), tried again RETRY_AFTER later,
// RETRIES times (and on, while a page has it open, for one another program holds); a problem that stays (now encrypted, no workbook
// any more) is then the workbook's. A write of Gallery's own is no such change: the file's stat and hash are the ones it left (wrote), the
// cells it changed stand over the ones read (the store's put), nothing is read again; while it is under way (paused) no job of
// this workbook starts and no news of its file is looked at. A workbook that did not open has a version of its own (its stat's and the problem's), so that
// the version told once it reads is never the one its page saying so was served with (the same bytes, held by Excel a moment).

const MiB = 1024 * 1024;
/** How long a page's first window waits for its sheet's first batch (ms). */
export const FIRST_WAIT = 400;
/** The rows of a page's first window. */
export const FIRST_ROWS = 120;
/** The most rows and cells of one window. */
export const WINDOW_ROWS = 400;
export const WINDOW_CELLS = 40_000;
/** The characters of a cell's text a window carries (the rest its card's). */
const SHOWN_MOST = 1000;
/** The characters of a cell's value its card is given (Excel's own cell holds 32,767 at most). */
const RAW_MOST = 40_000;
/** A new version that did not read tried again after this (ms), this many times. */
export const RETRY_AFTER = 2000;
export const RETRIES = 5;
/** A view no stream holds and no request named for this long holds its sheet no longer (ms). */
const VIEW_FOR = 30_000;
/** The least bytes a sheet is read within (the budget spent: a few rows of it still shown), at most BYTES_MOST. */
const BUDGET_LEAST = 1 * MiB;
/** The most hits of a find, the time a request scans for (ms), the rows it scans between two looks at the time. */
export const FIND_MOST = 10_000;
const FIND_SLICE = 8;
const FIND_FOR = 150;
const FIND_ROWS = 256;
const FIND_ANSWER = 1000;
/**
 * A release that lets go of this many bytes together (a workbook's shared strings and its sheets: typed arrays, which go when V8
 * next collects, and an idle server may not for minutes: five million strings stayed 350 MB for half a minute after their page was
 * closed) is followed by the pool's idle workers ended and a collection COLLECT_WAIT later (ms; the releases of that moment together).
 */
export const COLLECT_AFTER = 64 * MiB;
export const COLLECT_WAIT = 1500;
/** The cells written over a sheet's read ones, at most: past them the sheet is let go, read again from the file as it is asked for. */
const WRITTEN_MOST = 200_000;
/** The cells of a window's rows (every column's) whose marks are worked out with it, about: a window with more goes without. */
const MARKED_CELLS = 100_000;
/** How often a window's marks are worked out again, where an edit was written as they were. */
const MARK_TRIES = 3;
/** A sheet's progress told at most this often (ms). */
const PROGRESS_EVERY = 250;
/** The problems that are the file's as it is (another try reads the same): what a new version that does not read comes to. */
const LASTING = new Set(["encrypted", "xls", "xlsb", "not-a-workbook", "empty", "text", "html", "large"]);

const statVersion = (stat) => createHash("sha256").update(`${stat.size} ${stat.mtimeMs} ${stat.ino}`).digest("hex").slice(0, 16);
// The version of a workbook that does not open (its page's): its stat's with the problem, never a version it has once it reads.
const problemVersion = (stat, problem) => createHash("sha256").update(`${stat.size} ${stat.mtimeMs} ${stat.ino} ${problem}`).digest("hex").slice(0, 16);
const sameStat = (a, b) => Boolean(a && b) && a.size === b.size && Math.abs(a.mtimeMs - b.mtimeMs) <= 1 && (!a.ino || !b.ino || a.ino === b.ino);
const statOf = async (file) => {
  const stat = file ? await fs.stat(file, { bigint: false }).catch(() => null) : null;
  return stat?.isFile() ? { size: stat.size, mtimeMs: stat.mtimeMs, ino: Number(stat.ino) || 0 } : null;
};
// The number of `sorted`'s values at most `value` (a binary search).
const upTo = (sorted, value) => {
  let low = 0;
  let high = sorted.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (sorted[mid] <= value) low = mid + 1;
    else high = mid;
  }
  return low;
};
/** The sheet's own row (from 0) of shown row `shown` (from 0), its hidden rows (`hidden`, sorted) left out. */
export function rowOfShown(hidden, shown) {
  let low = shown;
  let high = shown + hidden.length;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (mid + 1 - upTo(hidden, mid) >= shown + 1) high = mid;
    else low = mid + 1;
  }
  return low;
}
/** The rows shown of a sheet of `rows` rows (its extent) whose hidden rows are `hidden` (sorted). */
export const shownRowsOf = (hidden, rows) => Math.max(0, rows - upTo(hidden, rows - 1));
// A cell of column `c` as the pages have it, of what it shows (display.show); black words (what nearly every file says of its own) are
// the page's own, on a dark page too.
const cellOf = (c, shown) => ({ c, t: shown.text, y: shown.type, a: shown.align, ...(shown.valign !== "bottom" ? { v: shown.valign } : {}), ...(shown.wrap ? { w: 1 } : {}), ...(shown.bold ? { b: 1 } : {}), ...(shown.italic ? { i: 1 } : {}), ...(shown.ink && shown.ink !== "000000" ? { k: shown.ink } : {}), ...(shown.state ? { s: shown.state } : {}) });
// Whether column `col` (from 0) is hidden by the sheet's <cols> (`cols`: [{ min, max, hidden }], from 0, inclusive).
const hiddenColOf = (cols) => {
  const hidden = (cols ?? []).filter((each) => each.hidden);
  return (col) => hidden.some((each) => col >= each.min && col <= each.max);
};

// ---------- the budget ----------
// A sheet's bytes (one still being read at what it may grow to), a workbook's: its shared strings (and, while its catalog is read,
// what they may come to), its sheets'.
const sheetBytes = (sheet) => (sheet.state === "reading" ? Math.max(sheet.store.bytes, sheet.allowed) : sheet.store.bytes);
const bookBytes = (entry) => (entry.book ? entry.stringBytes : 0) + entry.stringsReading + (entry.edits ? entry.edits.bytes + entry.edits.stepBytes : 0) + [...entry.sheets.values()].reduce((sum, sheet) => sum + sheetBytes(sheet), 0);
// Whether an edit under way holds `it` (a workbook, one of its sheets): never let go of meanwhile.
const inUse = (it) => Boolean(it.holding && !it.holding.over);
const poolBytes = (pool) => (pool?.bytes?.byteLength ?? 0) + (pool?.ends?.byteLength ?? 0);
// Shared strings `pool` ({ bytes, ends, count }) cut to its first texts within `most` bytes (their UTF-8 and 4 bytes each of where
// they end), copied (the rest let go with the buffers it came in): the texts past them show ⋯ (`truncated`: ../formats/xlsx/display.mjs).
function cutStrings(pool, most) {
  let low = 0;
  let high = pool.count;
  while (low < high) {
    const mid = (low + high + 1) >> 1;
    if (pool.ends[mid - 1] + mid * 4 <= most) low = mid;
    else high = mid - 1;
  }
  return { bytes: pool.bytes.slice(0, low ? pool.ends[low - 1] : 0), ends: pool.ends.slice(0, low), count: low, truncated: true };
}

/**
 * A budget the workbooks of several folders share (LIMITS.HELD_BYTES: above): each createFolderSheets a member while it is open.
 * held({ entry, sheet }) what its members' workbooks hold, but workbook `entry` or sheet `sheet`; each() [member, workbook] of every
 * member. The thread's is THREAD_BUDGET; a test may give one of its own.
 */
export function createSheetBudget() {
  const members = new Set();
  return {
    join: (member) => void members.add(member),
    leave: (member) => void members.delete(member),
    *each() {
      for (const member of members) for (const entry of member.books.values()) yield [member, entry];
    },
    held({ entry = null, sheet = null } = {}) {
      let sum = 0;
      for (const member of members) {
        for (const each of member.books.values()) {
          if (each === entry) continue;
          sum += bookBytes(each) - (sheet && each.sheets.get(sheet.index) === sheet ? sheetBytes(sheet) : 0);
        }
      }
      return sum;
    },
  };
}
/** The thread's budget: every folder's workbooks (each runtime's createFolderSheets, a file opened by itself) within one HELD_BYTES. */
export const THREAD_BUDGET = createSheetBudget();

/**
 * The workbooks of a folder (above). `fileOf(docId)` its file's path, or a promise of it (null: none, or one not to be read); `say(docId, line)` its pages' stream; `lang()`
 * the reader's language ("zh" or "en": the built-in formats); `limits` (src/formats/xlsx/index.mjs limitsOf: GALLERY_SHEET_*);
 * `listening(docId)` whether a page's stream of it is open (the runtime's listeners); `budget` the one it shares (THREAD_BUDGET; a
 * test's own); `editing` { write(docId, plan, { file }) (the DocumentService's), data (the data folder), platform, marked (false: the
 * windows carry no row marks, for no page edits), originals (a
 * test's) } where its cells may be changed, null where it is only read; `run` the pool's runSheet (a test's); `collect`, `trim` (the pool's idle workers ended), `collectAfter` what follows a large release (a test's); `now`, `timers` the clock (a test's).
 */
export function createFolderSheets({ fileOf, say = () => {}, listening = () => false, lang = () => "zh", limits = limitsOf(process.env), budget = THREAD_BUDGET, editing = null, run = runSheet, logger = console, collect = collectGarbage, trim = trimSheetPool, collectAfter = COLLECT_AFTER, now = () => Date.now(), timers = { set: (fn, ms) => setTimeout(fn, ms), clear: (timer) => clearTimeout(timer) } }) {
  const books = new Map(); // doc id -> entry
  const views = new Map(); // view token -> { docId, sheet, at, live }
  let displays = null;

  const unref = (timer) => {
    timer?.unref?.();
    return timer;
  };
  // Bytes let go of (a sheet's, a catalog's strings): once COLLECT_AFTER of them are, COLLECT_WAIT later (the releases of that moment
  // together) the pool's idle workers ended (each holds its own heap, the strings it read among it) and a collection made (the typed
  // arrays go with it, and the process's memory with them).
  let freedBytes = 0;
  let collectTimer = 0;
  const freed = (bytes) => {
    freedBytes += bytes;
    if (freedBytes < collectAfter || collectTimer) return;
    collectTimer = unref(timers.set(() => {
      collectTimer = 0;
      freedBytes = 0;
      try {
        trim();
        collect();
      } catch (error) {
        logger.warn?.(`[gallery] the memory of a workbook let go of not given back: ${error.message}`);
      }
    }, COLLECT_WAIT));
  };
  // Whether a page has workbook `docId` open: its stream (the runtime's listeners, or a view a stream holds).
  const open = (docId) => listening(docId) || [...views.values()].some((view) => view.docId === docId && view.live);
  const tell = (docId, fields) => {
    try {
      say(docId, `sheet ${JSON.stringify(fields)}`);
    } catch (error) {
      logger.warn?.(`[gallery] a workbook's pages not told: ${error.message}`);
    }
  };

  // ---------- the budget (the thread's: THREAD_BUDGET) ----------
  const viewed = (docId, index) => {
    const at = now();
    for (const view of views.values()) if (view.docId === docId && view.sheet === index && (view.live || at - view.at < VIEW_FOR)) return true;
    return false;
  };
  function releaseSheet(entry, sheet) {
    if (entry.sheets.get(sheet.index) !== sheet) return;
    entry.sheets.delete(sheet.index);
    freed(sheet.store.bytes);
    sheet.job?.cancel();
    sheet.job = null;
    wake(sheet);
  }
  function releaseBook(docId) {
    const entry = books.get(docId);
    if (!entry) return;
    books.delete(docId);
    writes?.forget(docId);
    freed(entry.stringBytes);
    timers.clear(entry.idleTimer);
    timers.clear(entry.retryTimer);
    for (const sheet of [...entry.sheets.values()]) releaseSheet(entry, sheet);
    entry.hashJob?.cancel();
  }
  // What the thread holds but sheet `sheet` (one about to be read: counted at what it is given) or, `sheet` null, but workbook
  // `entry` (its catalog about to be read: its strings and sheets are the ones it replaces).
  const heldBut = (entry, sheet) => (sheet ? budget.held({ sheet }) : budget.held({ entry }));
  // What workbook `entry`'s shared strings may hold: what the thread has left but its own, less a sheet's least (its first sheet
  // read beside them within the budget), BUDGET_LEAST at least.
  const stringsRoom = (entry) => Math.max(BUDGET_LEAST, limits.HELD_BYTES - heldBut(entry, null) - BUDGET_LEAST);
  // Room for `want` bytes (a sheet's BYTES_MOST, a catalog's STRINGS_BYTES) in the thread's budget: the sheets no page shows let go,
  // any folder's (the one used longest ago first), then the workbooks no page has open (but one being read: a page waits for it);
  // never `entry`'s sheet `sheet`, nor (`sheet` null) `entry` and its sheets, nor a sheet shown.
  function makeRoom(entry, sheet, want) {
    const room = () => limits.HELD_BYTES - heldBut(entry, sheet);
    while (room() < want) {
      let victim = null;
      for (const [owner, each] of budget.each()) {
        if (!sheet && each === entry) continue;
        for (const other of each.sheets.values()) {
          if (other === sheet || inUse(other) || owner.viewed(each.docId, other.index)) continue;
          if (!victim || other.used < victim.sheet.used) victim = { owner, entry: each, sheet: other };
        }
      }
      if (!victim) break;
      victim.owner.releaseSheet(victim.entry, victim.sheet);
    }
    while (room() < want) {
      let idle = null;
      for (const [owner, each] of budget.each()) if (each !== entry && !each.loading && !inUse(each) && !owner.open(each.docId) && (!idle || each.used < idle.entry.used)) idle = { owner, entry: each };
      if (!idle) break;
      idle.owner.releaseBook(idle.entry.docId);
    }
  }
  // This folder's part of the thread's budget (its workbooks, as the others' let them go).
  const member = { books, viewed, open, releaseSheet, releaseBook };
  budget.join(member);

  // ---------- a workbook ----------
  const entryOf = (docId) => {
    let entry = books.get(docId);
    if (!entry) {
      entry = { docId, file: null, stat: null, hash: null, version: "", book: null, stringBytes: 0, stringsReading: 0, stringsCut: null, problem: null, display: null, sheets: new Map(), loading: null, loaded: false, changed: false, half: false, stale: false, staleWhy: null, retries: 0, retryTimer: 0, again: false, idleTimer: 0, used: now(), serial: 0, hashJob: null, edits: null, holding: null, pausing: null };
      books.set(docId, entry);
    }
    return entry;
  };
  // A workbook used now: let go IDLE after this when no page has it open.
  function touch(entry) {
    entry.used = now();
    timers.clear(entry.idleTimer);
    entry.idleTimer = 0;
    const idle = () => {
      entry.idleTimer = 0;
      if (books.get(entry.docId) !== entry) return;
      if (open(entry.docId) || inUse(entry) || now() - entry.used < limits.IDLE) entry.idleTimer = unref(timers.set(idle, limits.IDLE));
      else releaseBook(entry.docId);
    };
    entry.idleTimer = unref(timers.set(idle, limits.IDLE));
  }
  // The catalog as the pages have it: each sheet's name, state and kind; the active one; the file's size; whether it is an .xlsm's.
  const sheetsOf = (entry) => entry.book.sheets.map(({ name, state, kind, sheetId }) => ({ name, state, kind, id: sheetId })); // (its id stays as it is renamed)
  const catalogOf = (entry) => ({
    sheets: sheetsOf(entry),
    line: entry.edits?.began ?? versionNow(entry), // (the same as that of an earlier version: nobody but Gallery wrote between the two)
    active: entry.book.activeTab,
    ...(entry.book.calc?.mode === "manual" ? { manual: true } : {}), // (calculated when Excel is told to: F9)
    ...(entry.book.structure ? { structure: true } : {}), // (none may be added)
    macro: entry.book.macro === true,
    size: entry.stat?.size ?? null,
    // Its shared strings read in part (the rest shown ⋯): "budget" (what the thread had left), "most" (the reader's own limits).
    strings: entry.stringsCut,
  });
  const problemOf = (entry) => ({ problem: entry.problem.problem, ...(entry.problem.detail ? { detail: String(entry.problem.detail).slice(0, 200) } : {}) });
  const versionNow = (entry) => entry.version || (entry.stat ? statVersion(entry.stat) : "");

  // The workbook's file read (its catalog), or read again after the watcher said it changed (`entry.changed`).
  function load(entry) {
    if (entry.loading) return entry.loading;
    entry.loading = (async () => {
      do {
        while (entry.pausing) await entry.pausing;
        entry.again = false;
        await readBook(entry);
      } while (entry.again && books.get(entry.docId) === entry);
    })().finally(() => {
      entry.loading = null;
    });
    return entry.loading;
  }
  async function readBook(entry) {
    const reloading = entry.loaded && Boolean(entry.book);
    const wasProblem = Boolean(entry.problem);
    entry.changed = false;
    const file = await fileOf(entry.docId);
    const stat = await statOf(file);
    // Its shared strings read within what is left of the thread's budget once what no page shows is let go, less a sheet's least
    // (its first sheet read beside them within the budget too; STRINGS_BYTES at most, BUDGET_LEAST at least), counted at that while
    // they are read.
    let allowed = limits.STRINGS_BYTES;
    if (file && stat) {
      makeRoom(entry, null, limits.STRINGS_BYTES + BUDGET_LEAST);
      allowed = Math.min(limits.STRINGS_BYTES, stringsRoom(entry));
    }
    let answer;
    entry.stringsReading = file && stat ? allowed : 0;
    try {
      answer = !file ? { result: { ok: false, problem: "missing" } } : await run("book", { file }, { key: entry.docId, limits: { ...limits, STRINGS_BYTES: allowed } }).done;
    } finally {
      entry.stringsReading = 0;
    }
    if (books.get(entry.docId) !== entry) return;
    if (answer.cancelled) return;
    const result = answer.result ?? { ok: false, problem: "complex", detail: answer.timedOut ? "time" : answer.failed ?? "failed" };
    if (!result.ok) {
      if (!reloading) {
        entry.stat = stat;
        entry.version = stat ? problemVersion(stat, result.problem ?? "corrupt") : "";
      }
      return unread(entry, result, reloading);
    }
    // The same bytes as the version shown (its time touched, a copy put back): nothing changes but what the file's stat is.
    let hash = null;
    if (reloading && (entry.hash || entry.half)) {
      const hashed = await run("hash", { file, expect: { size: result.stat.size, mtimeMs: result.stat.mtimeMs } }, { key: entry.docId, limits }).done;
      if (books.get(entry.docId) !== entry) return;
      hash = hashed.result?.ok ? hashed.result.sha256 : null;
      if (hash && hash === entry.hash && !entry.half) {
        entry.stat = result.stat;
        entry.stale = false;
        entry.retries = 0;
        for (const sheet of [...entry.sheets.values()]) readAnew(entry, sheet);
        return;
      }
    }
    for (const sheet of [...entry.sheets.values()]) releaseSheet(entry, sheet);
    // Its strings past what is left of the budget (the 4 bytes of each one's end, a read of another catalog at the same time): room
    // made for them, else cut to what is left (a sheet's least kept beside them).
    let strings = result.book.strings ?? null;
    let cut = strings?.truncated ? (allowed < limits.STRINGS_BYTES ? "budget" : "most") : null;
    if (strings && poolBytes(strings) > stringsRoom(entry)) makeRoom(entry, null, poolBytes(strings) + BUDGET_LEAST);
    const room = stringsRoom(entry);
    if (strings && poolBytes(strings) > room) {
      strings = cutStrings(strings, room);
      cut = "budget";
    }
    entry.file = file;
    entry.edits = null; // what the edits knew of the file there was, its undo steps with it
    entry.half = false;
    entry.book = strings === result.book.strings ? result.book : { ...result.book, strings };
    entry.stat = result.stat ?? stat;
    freed(entry.stringBytes);
    entry.stringBytes = poolBytes(strings);
    entry.stringsCut = cut;
    entry.problem = null;
    entry.display = null;
    entry.hash = hash;
    entry.version = hash ? hash.slice(0, 16) : statVersion(entry.stat);
    entry.loaded = true;
    entry.stale = false;
    entry.retries = 0;
    entry.serial += 1;
    timers.clear(entry.retryTimer);
    if (!hash) hashOf(entry);
    if (reloading || wasProblem) tell(entry.docId, { kind: "version", version: versionNow(entry) });
  }
  // A read that did not come to a catalog: the workbook's problem (none shown before), or the old version kept while it is tried again.
  // Read again RETRY_AFTER from now (a new version that does not read yet, a file another program holds).
  function retryLater(entry) {
    timers.clear(entry.retryTimer);
    entry.retryTimer = unref(timers.set(() => {
      entry.retryTimer = 0;
      if (books.get(entry.docId) !== entry) return;
      entry.changed = true;
      void load(entry);
    }, RETRY_AFTER));
  }
  function unread(entry, result, reloading) {
    const problem = { problem: result.problem ?? "corrupt", detail: result.detail ?? null };
    // Held by another program (Excel saving it, a sync tool): tried on while a page has it open, else RETRIES times.
    const tryOn = problem.problem === "busy" && open(entry.docId);
    if (!reloading) {
      const told = entry.problem?.problem;
      entry.problem = problem;
      entry.loaded = true;
      entry.serial += 1;
      if (told && told !== problem.problem) tell(entry.docId, { kind: "problem", ...problemOf(entry) });
      // Held by another program: tried again, its pages told once it reads (a version its page was not served with).
      if (problem.problem === "busy" && (entry.retries < RETRIES || tryOn)) {
        entry.retries += 1;
        retryLater(entry);
      }
      return;
    }
    entry.retries += 1;
    if (entry.retries < RETRIES || tryOn) {
      if (!entry.stale) tell(entry.docId, { kind: "stale", stale: true, problem: problem.problem });
      entry.stale = true;
      entry.staleWhy = problem.problem;
      retryLater(entry);
      return;
    }
    // Tried RETRIES times: a problem that stays is the workbook's now; any other leaves the old version shown, stale.
    if (LASTING.has(problem.problem)) {
      for (const sheet of [...entry.sheets.values()]) releaseSheet(entry, sheet);
      entry.book = null;
      entry.edits = null;
      freed(entry.stringBytes);
      entry.stringBytes = 0;
      entry.stringsCut = null;
      entry.display = null;
      entry.problem = problem;
      entry.stale = false;
      entry.serial += 1;
      tell(entry.docId, { kind: "problem", ...problemOf(entry) });
    }
  }
  // The file's hash, its version from then on (a job after the others of the workbook: a page waits for none of it).
  function hashOf(entry) {
    const file = entry.file;
    const stat = entry.stat;
    if (!file || !stat) return;
    entry.hashJob?.cancel();
    const job = run("hash", { file, expect: { size: stat.size, mtimeMs: stat.mtimeMs } }, { key: entry.docId, limits });
    entry.hashJob = job;
    void job.done.then((answer) => {
      if (entry.hashJob === job) entry.hashJob = null;
      if (books.get(entry.docId) === entry && entry.stat === stat && answer.result?.ok) entry.hash = answer.result.sha256;
    });
  }
  // A workbook ready to answer (read if it was not, read again if the watcher said it changed): its entry, or null when it went.
  // `fresh`: a page served now waits for a version read again (it shows the new one); a window of a page open answers from the
  // version shown meanwhile (the old one stands until the new one has read).
  async function ensure(docId, { fresh = false } = {}) {
    const entry = entryOf(docId);
    touch(entry);
    // A workbook another program held as it was last read (busy, its tries spent): tried again as a page asks.
    if (entry.problem?.problem === "busy" && !entry.retryTimer && !entry.loading) entry.changed = true;
    if (!entry.loaded || entry.changed) {
      const loading = load(entry);
      if (fresh || !entry.book) await loading;
    } else if (entry.loading && (fresh || !entry.book)) await entry.loading;
    return books.get(docId) === entry ? entry : null;
  }
  const displayOf = async (entry) => {
    displays ??= await import("../formats/xlsx/display.mjs");
    return (entry.display ??= displays.createDisplay(entry.book, { lang: lang() }));
  };

  // ---------- a sheet ----------
  function wake(sheet) {
    for (const resolve of sheet.waiters.splice(0)) resolve();
  }
  // A sheet read as far as row `through` (or to its end), waited for `ms` at most: a small sheet's first window comes with it read
  // whole (its facts done), a large one's with its first rows.
  const waitFirst = (sheet, ms, through = 0) => {
    const enough = () => sheet.state !== "reading" || (sheet.store.count > 0 && sheet.store.rowsRead > through);
    if (enough()) return Promise.resolve();
    return new Promise((resolve) => {
      let over = false;
      const end = () => {
        over = true;
        resolve();
      };
      const timer = timers.set(end, ms);
      const check = () => {
        if (over) return;
        if (!enough()) return void sheet.waiters.push(check);
        timers.clear(timer);
        end();
      };
      sheet.waiters.push(check);
    });
  };
  // Sheet `index` of workbook `entry`, read if it is not (or not since its file changed).
  function sheetOf(entry, index) {
    const kept = entry.sheets.get(index);
    if (kept && kept.serial === entry.serial) return kept;
    if (kept) releaseSheet(entry, kept);
    const info = entry.book.sheets[index];
    const sheet = { index, serial: entry.serial, store: createSheetStore(), head: null, fullCalc: false, state: "reading", failure: null, holding: null, job: null, used: now(), allowed: 0, budgeted: false, waiters: [], toldAt: 0, toldTimer: 0 };
    entry.sheets.set(index, sheet);
    makeRoom(entry, sheet, limits.BYTES_MOST);
    const allowed = Math.min(limits.BYTES_MOST, Math.max(BUDGET_LEAST, limits.HELD_BYTES - heldBut(entry, sheet)));
    sheet.allowed = allowed;
    sheet.budgeted = allowed < limits.BYTES_MOST;
    const start = () => run("sheet", { file: entry.file, part: info.part, errors: entry.book.errors, grounds: groundsIn(entry.book.styles), expect: { size: entry.stat.size, mtimeMs: entry.stat.mtimeMs } }, {
      key: entry.docId,
      limits: { ...limits, BYTES_MOST: allowed },
      onEvent: (event, data) => {
        if (entry.sheets.get(index) !== sheet) return;
        if (event === "head") sheet.head = data;
        else if (event === "batch") {
          sheet.store.add(data);
          wake(sheet);
          progress(entry, sheet);
        }
      },
    });
    // (one asked for while a write is under way: read from the file that write leaves)
    void (async () => {
      while (entry.pausing) await entry.pausing;
      if (entry.sheets.get(index) !== sheet) return;
      sheet.job = start();
      finished(entry, sheet, await sheet.job.done);
    })();
    return sheet;
  }
  function finished(entry, sheet, answer) {
    if (entry.sheets.get(sheet.index) !== sheet) return;
    sheet.job = null;
    if (answer.cancelled) {
      releaseSheet(entry, sheet);
      return;
    }
    const result = answer.result;
    const read = sheet.store.rowsRead;
    let degraded = null;
    if (result?.ok) {
      sheet.head ??= result.meta.head ?? null;
      sheet.fullCalc = result.meta.fullCalc === true;
      degraded = result.meta.degraded ?? null;
      if (degraded && degraded.reason === "cells" && sheet.budgeted) degraded = { ...degraded, reason: "budget" };
      sheet.store.finish({ ...result.meta, degraded });
    } else {
      // The file changed under the read (half of one version and half of the next): what was read stands, the workbook read again.
      const reason = answer.timedOut ? "time" : answer.failed ? "failed" : result?.problem === "changed" ? "changed" : result?.problem ?? "failed";
      if (sheet.store.count === 0 && reason !== "time" && reason !== "changed") sheet.failure = reason;
      sheet.store.finish({ degraded: { reason, rows: read }, rows: read });
      if (reason === "changed") void noticed(entry.docId).then((news) => news === "same" && readAnew(entry, sheet));
    }
    sheet.state = "done";
    wake(sheet);
    progress(entry, sheet, true);
  }
  // A sheet whose read was broken off by the file changing, the file proving the same bytes after all (its time touched, a copy put back):
  // read again, for no new version comes that would.
  function readAnew(entry, sheet) {
    if (entry.sheets.get(sheet.index) !== sheet || sheet.store.degraded?.reason !== "changed") return;
    releaseSheet(entry, sheet);
    if (open(entry.docId)) sheetOf(entry, sheet.index);
  }
  // The pages told how far a sheet has read (at most every PROGRESS_EVERY ms; `now`: its end, at once).
  function progress(entry, sheet, at = false) {
    const send = () => {
      sheet.toldTimer = 0;
      if (entry.sheets.get(sheet.index) !== sheet) return;
      sheet.toldAt = now();
      tell(entry.docId, { kind: "progress", version: versionNow(entry), sheet: factsOf(entry, sheet) });
    };
    if (at) {
      timers.clear(sheet.toldTimer);
      return send();
    }
    if (sheet.toldTimer) return;
    const wait = Math.max(0, PROGRESS_EVERY - (now() - sheet.toldAt));
    if (!wait) return send();
    sheet.toldTimer = unref(timers.set(send, wait));
  }
  // What a page knows of a sheet: its head (its columns' widths and which are hidden, the digit they are counted in, its frozen pane), its extent, the rows it shows,
  // whether it is read to its end and how far (its <dimension>'s rows, when it says them), why it is shown in part, why not at all;
  // `filled` the part of it that holds something, where blank cells on a ground go on past that.
  function factsOf(entry, sheet) {
    const { store } = sheet;
    const extent = extentShown(store, entry.book.styles);
    const hidden = store.hiddenRows();
    const said = rangeOf(sheet.head?.dimension);
    const expected = said ? said[2] + 1 : 0;
    const head = sheet.head ? { cols: sheet.head.cols, frozen: sheet.head.frozen, defaultColWidth: sheet.head.defaultColWidth, baseColWidth: sheet.head.baseColWidth, digit: digitOf(entry.book.styles?.font) } : null;
    // Its formulas without a result, once it is read: { count, first: { row, col } } (the page's foot says how many).
    const lacking = sheet.state === "done" ? store.uncalculated(entry.book.fullCalc === true || sheet.fullCalc === true) : null;
    // The frozen pane's rows as the page counts them (shown rows: the hidden ones among them left out; its columns the page's to count).
    const frozenRows = sheet.head?.frozen?.rows ? Math.max(0, sheet.head.frozen.rows - upTo(hidden, sheet.head.frozen.rows - 1)) : 0;
    return {
      index: sheet.index,
      kind: "worksheet",
      head,
      frozenRows,
      extent,
      rows: shownRowsOf(hidden, extent.rows),
      ...(extent === store.extent ? {} : { filled: { rows: shownRowsOf(hidden, store.extent.rows), cols: store.extent.cols } }),
      done: sheet.state !== "reading",
      progress: sheet.state !== "reading" ? 1 : expected > 1 ? Math.min(0.99, store.rowsRead / expected) : null,
      degraded: store.degraded,
      failure: sheet.failure,
      ordered: store.ordered,
      ...(lacking?.count ? { uncalculated: lacking } : {}),
      ...(sheet.heads?.writes === store.writes ? { heads: sheet.heads.said } : {}),
    };
  }
  // The heads of a sheet read whole (./sheet-marks.mjs: which columns these are), worked out once and again after an edit; with its facts then.
  async function headsNow(entry, sheet) {
    while (sheet.heads?.writes !== sheet.store.writes) {
      const { writes: before } = sheet.store;
      sheet.heads = { writes: before, said: await inTurns(headsOf(sheet.store, entry.book.strings)) };
    }
    return sheet.heads.said;
  }

  // ---------- the views ----------
  // A page's view `token` on sheet `index` of `docId` now: the sheet it showed before, when it reads still and no page shows it, stopped.
  function viewIn(token, docId, index) {
    if (typeof token !== "string" || !token || token.length > 64) return;
    const before = views.get(token);
    views.set(token, { docId, sheet: index, at: now(), live: before?.live === true, find: before?.sheet === index && before?.docId === docId ? before.find : null });
    if (before && (before.docId !== docId || before.sheet !== index)) stopUnviewed(before.docId);
  }
  function stopUnviewed(docId) {
    const entry = books.get(docId);
    if (!entry) return;
    for (const sheet of [...entry.sheets.values()]) if (sheet.state === "reading" && !inUse(sheet) && !viewed(docId, sheet.index)) releaseSheet(entry, sheet);
  }
  const shownIndex = (entry, index) => {
    const at = Number(index);
    const info = Number.isInteger(at) ? entry.book.sheets[at] : null;
    return info && info.state === "visible" ? at : null;
  };
  // The sheet a page opens in: the one it names (by its name), else the file's active one, else the first shown; null when none shows.
  function chosen(entry, name) {
    const sheets = entry.book.sheets;
    const named = typeof name === "string" ? sheets.findIndex((sheet) => sheet.state === "visible" && sheet.name === name) : -1;
    if (named >= 0) return named;
    if (sheets[entry.book.activeTab]?.state === "visible") return entry.book.activeTab;
    const first = sheets.findIndex((sheet) => sheet.state === "visible");
    return first >= 0 ? first : null;
  }

  // ---------- a window ----------
  // The sheet's own rows of the shown ones from `first` to `to` (WINDOW_ROWS of them at most): the first found, the next ones by stepping
  // over the hidden ones.
  function shownRowsIn(entry, sheet, first, to) {
    const hidden = sheet.store.hiddenRows();
    const last = Math.min(shownRowsOf(hidden, extentShown(sheet.store, entry.book.styles).rows) - 1, first + WINDOW_ROWS - 1, Math.max(first, Math.floor(Number(to) || 0)));
    const rows = [];
    if (last < first) return rows;
    let r = rowOfShown(hidden, first);
    let skip = upTo(hidden, r - 1);
    for (let shown = first; shown <= last; shown += 1, r += 1) {
      while (skip < hidden.length && hidden[skip] < r) skip += 1;
      while (skip < hidden.length && hidden[skip] === r) {
        r += 1;
        skip += 1;
      }
      rows.push(r);
    }
    return rows;
  }
  // Where a sheet's cells may be changed: the marks of `rows` (./sheet-marks.mjs), sent back with an edit of one, and of the first row below
  // the sheet's last (every row under it has the same); none (an empty Map) of a sheet not read whole, or of rows that long.
  async function marksIn(entry, sheet, rows) {
    const { store } = sheet;
    if (!writes || editing.marked === false || sheet.state !== "done" || store.degraded || (store.count / Math.max(1, store.extent.rows)) * rows.length > MARKED_CELLS) return new Map();
    return inTurns(marksOf(store, entry.book.strings, [...rows, store.extent.rows]));
  }
  async function windowOf(entry, index, from, to, { c0 = 0, c1 = null, wait = 0 } = {}) {
    const info = entry.book.sheets[index];
    if (info.kind !== "worksheet") return { sheet: { index, kind: info.kind }, rows: [], merges: [] };
    const sheet = sheetOf(entry, index);
    sheet.used = now();
    if (wait) await waitFirst(sheet, wait, Math.max(0, Math.floor(Number(to) || 0)));
    const gone = { sheet: { index, kind: "worksheet", gone: true }, rows: [], merges: [] };
    if (entry.sheets.get(index) !== sheet) return gone;
    // Rows that came out of order are found only once the sheet is read and put in order: a window of them waits (`pending`).
    if (!sheet.store.ordered || sheet.failure) return { sheet: factsOf(entry, sheet), rows: [], merges: [], ...(sheet.failure ? {} : { pending: true }) };
    const display = await displayOf(entry);
    const first = Math.max(0, Math.floor(Number(from) || 0));
    // The marks of its rows before the rest: worked out in turns with what else waits, then what the window says of its cells at one go.
    let marks = null;
    for (let look = 0; look < MARK_TRIES && !marks; look += 1) {
      const { writes: before } = sheet.store;
      marks = await marksIn(entry, sheet, shownRowsIn(entry, sheet, first, to));
      if (writes && editing.marked !== false && sheet.state === "done" && !sheet.store.degraded) await headsNow(entry, sheet);
      if (entry.sheets.get(index) !== sheet) return gone;
      if (sheet.store.writes !== before) marks = null; // (an edit was written meanwhile: they may be of the rows there were)
    }
    const facts = factsOf(entry, sheet);
    const hidden = sheet.store.hiddenRows();
    const shownRows = shownRowsIn(entry, sheet, first, to);
    const last = first + shownRows.length - 1;
    const left = Math.max(0, Math.min(16383, Math.floor(Number(c0) || 0)));
    const width = Math.max(1, Math.floor(WINDOW_CELLS / Math.max(1, last - first + 1)));
    const right = Math.max(left, Math.min(16383, c1 === null || c1 === undefined || c1 === "" ? 255 : Math.floor(Number(c1) || 0), left + width - 1));
    const isHiddenCol = hiddenColOf(sheet.head?.cols);
    const rows = shownRows.map((r) => ({ r, ...(marks?.has(r) ? { h: marks.get(r) } : {}), cells: [] }));
    const painted = { styles: entry.book.styles, store: sheet.store, cols: sheet.head?.cols };
    const painter = createPainter(painted, shownRows, left, right);
    if (rows.length) {
      const byRow = new Map(rows.map((row) => [row.r, row]));
      sheet.store.each(rows[0].r, rows[rows.length - 1].r, (cell) => {
        painter?.cell(cell.row, cell.col, cell.xf);
        if (cell.col < left || cell.col > right || isHiddenCol(cell.col)) return;
        const row = byRow.get(cell.row);
        if (!row) return;
        const shown = display.show(cell, { most: SHOWN_MOST });
        if (shown.type === "empty" && shown.state === null) return;
        row.cells.push(cellOf(cell.col, shown));
      }, { most: SHOWN_MOST, left, right });
      for (const row of painter ? rows : []) {
        const runs = painter.runs(row.r);
        if (runs.length) row.g = runs;
      }
    }
    // The merged areas that meet the window (X3: drawn as one cell each): the sheet's own rows and columns (`area`: top, left, bottom,
    // right), the rows shown they cover (`rows`: the first and the last shown; none shown, none sent: a merge of hidden rows alone), and
    // the cell they show (their top left's, wherever it stands: a merge reaching into the window from rows above it), or null, on the
    // ground of that cell (`g`).
    const merges = [];
    if (rows.length && sheet.store.done) {
      for (const [top, from, bottom, to] of sheet.store.merges(rows[0].r, rows[rows.length - 1].r, left, right)) {
        const shownTop = top - upTo(hidden, top - 1);
        const shownBottom = bottom - upTo(hidden, bottom);
        if (shownBottom < shownTop) continue;
        const anchor = sheet.store.cell(top, from);
        const shown = anchor ? display.show(anchor, { most: SHOWN_MOST }) : null;
        const cell = shown && !(shown.type === "empty" && shown.state === null) ? cellOf(from, shown) : null;
        merges.push({ area: [top, from, bottom, to], rows: [shownTop, shownBottom], cell });
      }
      if (painter) {
        const away = merges.filter((merge) => {
          const ground = painter.at(merge.area[0], merge.area[1]);
          if (ground) merge.g = ground;
          return ground === undefined;
        });
        groundsAt(painted, away.map(({ area }) => [area[0], area[1]])).forEach((ground, i) => ground && (away[i].g = ground));
      }
    }
    // (`below`: the mark every row under the last with something in it has, those blank ones on a ground too)
    const end = sheet.store.extent.rows;
    return { sheet: facts, from: first, to: last, c0: left, c1: right, rows, merges, ...(marks?.has(end) ? { below: marks.get(end) } : {}) };
  }

  // ---------- the routes' answers ----------
  async function page(docId, { sheet: name = null, view = null } = {}) {
    const entry = await ensure(docId, { fresh: true });
    if (!entry) return null;
    if (entry.problem) return { version: versionNow(entry), problem: problemOf(entry) };
    const index = chosen(entry, name);
    if (index !== null) viewIn(view, docId, index);
    const shown = index === null ? null : await windowOf(entry, index, 0, FIRST_ROWS - 1, { wait: FIRST_WAIT });
    return { version: versionNow(entry), stale: entry.stale, book: catalogOf(entry), sheet: index, window: shown };
  }
  async function rows(docId, query = {}) {
    const entry = await ensure(docId);
    if (!entry) return [404, { ok: false, reason: "missing" }];
    if (entry.problem) return [200, { ok: true, version: versionNow(entry), problem: problemOf(entry) }];
    const index = shownIndex(entry, query.sheet);
    if (index === null) return [404, { ok: false, reason: "sheet" }];
    viewIn(query.view, docId, index);
    const shown = await windowOf(entry, index, query.from, query.to, { c0: query.c0, c1: query.c1, wait: FIRST_WAIT });
    return [200, { ok: true, version: versionNow(entry), stale: entry.stale, ...(query.catalog ? { book: catalogOf(entry) } : {}), ...shown }];
  }
  async function cell(docId, query = {}) {
    const entry = await ensure(docId);
    if (!entry || entry.problem) return [404, { ok: false, reason: "missing" }];
    const index = shownIndex(entry, query.sheet);
    if (index === null || entry.book.sheets[index].kind !== "worksheet") return [404, { ok: false, reason: "sheet" }];
    const r = Number(query.r);
    const c = Number(query.c);
    if (!Number.isInteger(r) || !Number.isInteger(c) || r < 0 || c < 0 || c > 16383 || r > 1_048_575) return [400, { ok: false, reason: "cell" }];
    const sheet = sheetOf(entry, index);
    await waitFirst(sheet, FIRST_WAIT);
    // Its row as shown (`shown`: the hidden ones before it left out; a page goes to a cell an address names by it: ?at=, X3).
    const hiddenRows = sheet.store.hiddenRows();
    const address = `${lettersOf(c)}${r + 1}`;
    const shownRow = r - upTo(hiddenRows, r - 1);
    // A hidden row's or column's cell is no cell a page shows (nor copies, nor finds).
    if (upTo(hiddenRows, r) !== upTo(hiddenRows, r - 1) || hiddenColOf(sheet.head?.cols)(c)) return [200, { ok: true, address, shown: shownRow, hidden: true }];
    if (!sheet.store.ordered) return [200, { ok: true, address, pending: true }];
    const found = sheet.store.cell(r, c);
    if (!found) return [200, { ok: true, address, shown: shownRow, empty: true, done: sheet.state !== "reading" }];
    const display = await displayOf(entry);
    const shown = display.show(found);
    // Another cell of an array's range (or a data table's): the array's formula, as Excel says it in every one of its cells.
    const own = found.formula;
    const formula = own?.type === "part" ? { ...(sheet.store.cell(own.anchor.row, own.anchor.col)?.formula ?? { type: "dropped", text: null, ref: null }), anchor: null } : own;
    const anchor = formula?.anchor ? `${lettersOf(formula.anchor.col)}${formula.anchor.row + 1}` : null;
    // Its formula as it is typed (a shared one's as it reads in this cell); not known where it is too long to be kept.
    const typed = formula ? typedTextOf(workbookOf(entry, entry.edits ?? {}), sheet.store, own.type === "part" ? sheet.store.cell(own.anchor.row, own.anchor.col) : found) : null;
    // Its value as Excel's bar writes it (display.raw: a number at 15 digits, a date as 2026-12-15), cut to RAW_MOST characters.
    const value = display.raw(found);
    return [200, { ok: true, address, shown: shownRow, text: shown.text, type: shown.type, state: shown.state, stored: shown.stored, value: value === null ? null : value.slice(0, RAW_MOST), cut: value !== null && value.length > RAW_MOST, code: display.codeOf(found.xf), formula: formula ? { type: formula.type, text: formula.text, ref: formula.ref, anchor, ...(typed ? { typed } : {}) } : null }];
  }
  // A find of a view (its query and how far it went kept with the view: a request goes on where the last one stopped).
  async function find(docId, query = {}) {
    const entry = await ensure(docId);
    if (!entry || entry.problem) return [404, { ok: false, reason: "missing" }];
    const index = shownIndex(entry, query.sheet);
    if (index === null || entry.book.sheets[index].kind !== "worksheet") return [404, { ok: false, reason: "sheet" }];
    const q = String(query.q ?? "").trim().toLowerCase().slice(0, 256);
    if (!q) return [200, { ok: true, hits: [], total: 0, done: true }];
    const token = typeof query.view === "string" && query.view ? query.view : null;
    viewIn(token, docId, index);
    const sheet = sheetOf(entry, index);
    await waitFirst(sheet, FIRST_WAIT);
    if (!sheet.store.ordered) return [200, { ok: true, hits: [], total: 0, done: false, pending: true }];
    const view = token ? views.get(token) : null;
    let state = view?.find;
    if (!state || state.q !== q || state.serial !== entry.serial || state.store !== sheet.store || state.writes !== sheet.store.writes) state = { q, serial: entry.serial, store: sheet.store, writes: sheet.store.writes, next: 0, hits: [], done: false };
    if (view) view.find = state;
    const display = await displayOf(entry);
    const hidden = sheet.store.hiddenRows();
    const isHiddenCol = hiddenColOf(sheet.head?.cols);
    const until = now() + FIND_FOR;
    let slice = now();
    while (!state.done && state.hits.length < FIND_MOST && now() < until) {
      const top = state.next;
      const bottom = top + FIND_ROWS - 1;
      const extent = sheet.store.extent.rows;
      if (top >= extent) {
        state.done = sheet.state !== "reading";
        break;
      }
      sheet.store.each(top, bottom, (cell) => {
        if (state.hits.length >= FIND_MOST || isHiddenCol(cell.col) || upTo(hidden, cell.row) !== upTo(hidden, cell.row - 1)) return;
        // A hit: the sheet's row and column, and the row as shown (the page's place: the hidden rows before it left out).
        if (display.show(cell, { most: 4096 }).text.toLowerCase().includes(q)) state.hits.push([cell.row, cell.col, cell.row - upTo(hidden, cell.row - 1)]);
      }, { most: 4096 });
      state.next = bottom + 1;
      if (now() - slice >= FIND_SLICE) {
        await new Promise((resolve) => setImmediate(resolve));
        slice = now();
        if (view && view.find !== state) return [200, { ok: true, hits: [], total: 0, done: false, superseded: true }];
      }
    }
    if (state.hits.length >= FIND_MOST) state.done = true;
    const after = Math.max(0, Math.floor(Number(query.after) || 0));
    return [200, { ok: true, hits: state.hits.slice(after, after + FIND_ANSWER), total: state.hits.length, done: state.done, capped: state.hits.length >= FIND_MOST }];
  }

  // ---------- the edits (./sheet-writes.mjs) ----------
  // `work` done with nothing of Gallery's own reading workbook `entry` (on Windows a file it has open is not replaced, and looks open in
  // another program): what is under way ends first, what is asked for meanwhile starts after.
  async function paused(entry, work) {
    for (;;) {
      const busy = entry.pausing ?? entry.loading ?? entry.hashJob?.done ?? [...entry.sheets.values()].find((sheet) => sheet.job)?.job.done;
      if (!busy) break;
      await busy;
      await null; // (what follows a job's end, done before the next look)
    }
    let go;
    entry.pausing = new Promise((resolve) => (go = resolve));
    try {
      return await work();
    } finally {
      entry.pausing = null;
      go();
      if (entry.changed && books.get(entry.docId) === entry && open(entry.docId)) void load(entry).catch((error) => logger.warn?.(`[gallery] a workbook not read again: ${error.message}`));
    }
  }
  // Sheet `index` read to its end, held by `holding` (inUse); null when it went (its file changed).
  async function wholeSheet(entry, index, holding) {
    const sheet = sheetOf(entry, index);
    sheet.holding = holding;
    sheet.used = now();
    while (sheet.state === "reading" && entry.sheets.get(index) === sheet) await new Promise((resolve) => sheet.waiters.push(resolve));
    return entry.sheets.get(index) === sheet && sheet.serial === entry.serial ? sheet : null;
  }
  // The file is the one an edit wrote (`made`: rewriteFile's answer): its stat, hash and version; `styles` its formats, `sheets` its
  // sheets, when they changed;
  // `cols` ({ index, is }) a sheet's columns, when they did; `records` (sheet → records of the store) the cells it holds now, the sheets of `release` let go, read again as they are asked for.
  async function wrote(entry, { made, styles, sheets, names = null, records, release, cols = null }) {
    const own = { size: made.size, mtimeMs: made.mtimeMs, ino: made.ino };
    const stat = await statOf(entry.file);
    entry.stat = stat && sameStat(stat, own) ? stat : own;
    if (entry.stat !== stat) entry.changed = true; // written again already, by another program
    entry.hash = made.digest;
    entry.version = made.digest.slice(0, 16);
    if (styles) {
      entry.book = { ...entry.book, styles };
      entry.display = null;
    }
    if (sheets) entry.book = { ...entry.book, sheets, ...(names ? { names } : {}) };
    for (const sheet of [...entry.sheets.values()]) {
      if (sheet.index >= entry.book.sheets.length) {
        releaseSheet(entry, sheet);
        continue;
      }
      if (sheet.state !== "done") continue; // (asked for meanwhile: read from the new file)
      if (cols?.index === sheet.index && sheet.head) sheet.head = { ...sheet.head, cols: cols.is };
      const cells = records.get(sheet.index);
      const whole = !sheet.failure && !sheet.store.degraded;
      if (cells && whole && !release.has(sheet.index)) sheet.store.put(cells);
      if (release.has(sheet.index) || (cells && !whole) || sheet.store.over > WRITTEN_MOST) releaseSheet(entry, sheet);
    }
  }
  // The file is the one an edit wrote (`made`), and what the pages have then was not all taken: the workbook is read again (paused's end
  // does it, or the next that asks), its sheets too, though its version is the file's already.
  function anew(entry, made) {
    entry.edits = null;
    entry.version = made.digest.slice(0, 16);
    entry.half = true;
    entry.changed = true;
  }
  const lookOf = (display, record) => {
    if (record.none) return null;
    const shown = display.show(record, { most: SHOWN_MOST });
    return shown.type === "empty" && shown.state === null ? null : cellOf(record.col, shown);
  };
  // The ground of a cell an edit wrote, as an answer says it: { g }, or {} for none.
  const groundOf = (entry, { xf }) => {
    const ground = groundOfFormat(entry.book.styles, xf);
    return ground ? { g: ground } : {};
  };
  const originals = editing ? editing.originals ?? createSheetOriginals({ data: editing.data, now }) : null;
  const writes = editing ? createSheetWrites({
    desk: {
      ensure: (docId) => ensure(docId, { fresh: true }), fileOf, lang, sameStat, paused, wrote, anew, displayOf, lookOf, groundOf, factsOf, sheetsOf,
      whole: wholeSheet,
      versionOf: versionNow,
      run: (entry, type, payload) => run(type, { file: entry.file, expect: { size: entry.stat.size, mtimeMs: entry.stat.mtimeMs }, ...payload }, { key: entry.docId, limits }).done,
      marksOf: (entry, sheet, rows) => inTurns(marksOf(sheet.store, entry.book.strings, rows)),
      rowsOfMarks: (entry, sheet, marks) => inTurns(rowsOfMarks(sheet.store, entry.book.strings, marks)),
      headsOf: headsNow,
      columnsTold: (entry, sheet, rows) => inTurns(columnsTold(sheet.store, entry.book.strings, rows)),
      tell: (entry, fields) => tell(entry.docId, fields),
    },
    write: editing.write, originals, limits, platform: editing.platform, logger, now, ...(editing.kept ?? {}),
  }) : null;
  const edit = async (docId, op) => (writes ? writes.edit(docId, op) : refused("format"));
  // Whether a workbook as it was is kept of it (「另存一份改之前的…」 has one to put beside it).
  const originalKept = async (docId) => (originals ? Boolean(await originals.offered(docId).catch(() => null)) : false);

  // ---------- the watcher, the streams ----------
  // The watcher's news of a workbook's file: "same" (nothing of it changed), "changed" (read again now, a page has it open; else as
  // the next page asks), "none" (not open).
  async function noticed(docId) {
    const entry = books.get(docId);
    if (!entry) return "none";
    while (entry.pausing) await entry.pausing;
    const stat = await statOf(await fileOf(docId));
    if (stat && sameStat(stat, entry.stat)) return "same";
    entry.changed = true;
    if (entry.loading) {
      entry.again = true;
      return "changed";
    }
    if (open(docId)) void load(entry).catch((error) => logger.warn?.(`[gallery] a workbook not read again: ${error.message}`));
    return "changed";
  }
  function joined(docId, token) {
    if (typeof token === "string" && token && token.length <= 64) views.set(token, { ...(views.get(token) ?? { sheet: null, find: null }), docId, at: now(), live: true });
    const entry = books.get(docId);
    if (!entry) return;
    touch(entry);
    // Its page (saying another program holds it) open once its tries were spent: tried again, on while the page stays.
    if (entry.problem?.problem === "busy" && !entry.retryTimer && !entry.loading) retryLater(entry);
  }
  function left(docId, token) {
    if (typeof token === "string") views.delete(token);
    const entry = books.get(docId);
    if (!entry) return;
    stopUnviewed(docId);
    touch(entry);
  }
  return {
    page,
    rows,
    cell,
    find,
    edit,
    originalKept,
    noticed,
    joined,
    left,
    version: (docId) => (books.has(docId) ? versionNow(books.get(docId)) : null),
    /** Whether the version shown is an old one kept while the new one does not read. */
    stale: (docId) => books.get(docId)?.stale === true,
    forget: (docId) => releaseBook(docId),
    /** What this folder's workbooks hold (the thread's: THREAD_BUDGET.held()). */
    held: () => [...books.values()].reduce((sum, entry) => sum + bookBytes(entry), 0),
    facts: () => ({ books: [...books.values()].map((entry) => ({ docId: entry.docId, open: open(entry.docId), stale: entry.stale, problem: entry.problem?.problem ?? null, strings: entry.stringBytes, sheets: [...entry.sheets.values()].map((sheet) => ({ index: sheet.index, state: sheet.state, bytes: sheet.store.bytes, allowed: sheet.allowed, viewed: viewed(entry.docId, sheet.index) })) })), views: views.size }),
    close() {
      for (const docId of [...books.keys()]) releaseBook(docId);
      views.clear();
      budget.leave(member);
    },
  };
}

/** An address (B12) as { row, col } from 0, for the routes' `cell` given as one; null when it is none. */
export const cellAt = (text) => addressOf(text);
