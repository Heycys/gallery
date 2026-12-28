import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { BUTTONS, TOKENS } from "../editor/page/look.mjs";
import { DELIMITERS, ENCODINGS, QUOTES, SAMPLE, bomOf, cellText, cellsOf, csvReading, dialectOf, eolOf, lineEnding, numeric } from "../formats/csv/index.mjs";
import { encodeText } from "../formats/csv/encode.mjs";
import { lineOf } from "../formats/jsonl/index.mjs";
import { escapeAttribute, escapeText } from "../shared/escape.mjs";
import { detectColumn } from "../shared/grid/detect.mjs";
import { formulaPlan, formulaWords } from "../shared/grid/file-formula.mjs";
import { isOwn, ownId, ownKey } from "../shared/grid/own-columns.mjs";
import { compareFileKeys, fileColumn, fileFilter, fileSortKey } from "../shared/grid/query.mjs";
import { asciiStyle, cellOf, editWords, keysAt, keysOf, nodeAt, parseJson, quoteJson, respelt, scalarText, spanAt, typedNode, valuesOf } from "../shared/json-tree.mjs";
import { LIVE_QUIET_BLIND_MS, LIVE_QUIET_MS, readSpans } from "./document-writes.mjs";
import { createCalcs } from "./folder-calc.mjs";
import { RAW_EDIT_MOST, rawEditBody, rawEdited } from "./folder-data-source.mjs";
import { REWRITE_MOST, STRUCTURE_KINDS, csvRow, jsonlRow, patchOf, reverseOf, structureOp } from "./folder-data-structure.mjs";
import { SAMPLE_BYTES, SAMPLE_ROWS, applyTablePatch, currentColumns, reconcileTable, renamedInPlace, restructureTable } from "./folder-table.mjs";
import { ROW_MOST, createRowIndex, rule, walk } from "./row-index.mjs";

// A local folder's CSV and JSONL files (stage P7; docs/folders.md
// "CSV and JSONL"): shown, and since the reader's 2026-12-06 feedback written a cell at a time (docs/folders.md
// "Writing a data file": edit() below). What the folder's runtime (./folder-runtime.mjs) asks of them:
//   page(docId)          the document's page at /~fp-<id>/generated/<doc id>.html: a page of Gallery's whose module
//                        (src/editor/page/data-view/) draws the table (a CSV; a JSONL's keys) or the list of records (a
//                        JSONL), its first rows in it (read from the file's start before any index: a 1 GB file's first
//                        screen comes as fast as a small one's)
//   rows(docId, query)   GET /__gallery/folder/rows: a window of rows of what shows: the file as it is, or sorted and
//                        filtered (each query a scan of the file, kept for the next window; a sort waits for its scan,
//                        a filter shows what it found so far), never a byte written
//   setDialect(…)        POST /__gallery/folder/table-dialect: a CSV's delimiter, quote, header and encoding chosen
//                        (meta.json's `csv`, never the file), or detected again
//   noticed(docId)       the watcher's news of its file: appended to (its first bytes and the ones it ended with the
//                        same) and the index grows from its last row, so a log followed shows its new lines; anything
//                        else and it is read anew. Its pages are told (their stream) by the runtime.
//   edit(docId, body)    POST /__gallery/folder/data-edit: a cell, a value, a key, a line, a row put at the end or taken
//                        out, a column named (a CSV's header), or a step of the journal (撤销, 重做): the bytes of that
//                        one row replaced in the file and nothing else (a splice plan: the DocumentService writes it, in
//                        the file's queue, src/server/document-service.mjs; since 1c no longer the store), the index and the queries
//                        moved by what changed, never the file read whole, never JSON.parse or JSON.stringify of a line.
//   paste(docId, body)   POST /__gallery/folder/data-paste (MF-14): a block of a CSV's cells pasted, one write of many cuts
//                        and one step of the journal, or nothing written at all (docs/folders.md "Pasting a block").
//   setTable(docId, body) POST /__gallery/folder/data-table: a column's kind, options, width…, or the table's settings
//                        (./folder-table.mjs: table.json, never the file); the kinds guessed from the first rows as a file
//                        is opened, again when another program wrote it anew (docs/folders.md "Kinds of a column").
//   calc(docId, body)    POST /__gallery/folder/data-calc: the calculation row's counts of the rows that show (./folder-calc.mjs:
//                        a read of the file of its own, never a byte written; docs/folders.md "The calculation row").
// A query and a calculation read a column as its kind says (table.json's: shared/grid/query.mjs fileFilter, fileSortKey):
// a number by its value, a date by its day, a status by its option's place; one Gallery keeps no kind of, as before kinds.
// Each open file has a sparse index of where its rows start (./row-index.mjs), built in the background, and a window
// is read from the checkpoint before it. A CSV's dialect is detected from its first 64 KB (src/formats/csv/: its
// encoding, delimiter, quote, header) and kept in meta.json by its document's id, the detection again each time it is
// opened until the reader chooses one (`detected: false`). A JSONL's lines are read by shared/json-tree.mjs (a number's
// digits and a key written twice kept, a bad line shown as it is).

/** Rows in a page's first window (more than a screen's). */
export const FIRST_ROWS = 120;
/**
 * A file of at most WHOLE_BYTES is served whole with its page, up to WHOLE_ROWS rows (the user's 2026-12-17 of a 360-row
 * table: "这个表格也就360行"): nothing of it is fetched as it scrolls. A larger one has its first FIRST_ROWS rows in the
 * page and the rest in windows of 100 as they come into view.
 */
export const WHOLE_BYTES = 512 * 1024;
export const WHOLE_ROWS = 1000;
/** Rows a window asks for at most. */
export const WINDOW_MOST = 400;
/** A sort reads every row: not of a file larger than this, nor past this many rows. */
export const SORT_BYTES = 512 * 1024 * 1024;
export const SORT_MOST = 1_000_000;
/** A filter keeps this many rows found at most (said: 只显示前 N 行). */
export const MATCH_MOST = 2_000_000;
/** The words of a bad or cut line sent at most. */
const RAW_MOST = 4000;
// Files kept open (their index, their queries, their journal) are limited by the bytes they hold, not by how many there are
// (MF-15: a file's sorted or filtered view keeps three numbers a matched row,
// two more a sorted one, up to 1,000,000 and 2,000,000 rows of it, four views a file: a dozen such files would be a gigabyte,
// a hundred files of a few rows nothing). `weigh()` below says what an entry holds; when the entries kept hold more than OPEN_BYTES
// the one used longest ago of those that weigh SMALL_BYTES or more goes (a small one is never put out for the bytes: it frees
// none worth the reading again), and OPEN_MOST of them at most whatever they weigh, the one used longest ago going first.
/** Files kept open at most. */
export const OPEN_MOST = 64;
/** The bytes the files kept open may hold in all (as `weigh()` counts them). */
export const OPEN_BYTES = 192 * 1024 * 1024;
/** An entry that weighs less is put out by the count alone. */
const SMALL_BYTES = 64 * 1024;
/** The files put out whose journal and readings are kept for their next opening, at most, and the bytes of their journals. */
const LEFT_MOST = 48;
const LEFT_BYTES = 128 * 1024 * 1024;
// What `weigh()` counts, in bytes of the process's heap (measured).
const ENTRY_BYTES = 8192; // an entry's own: its dialect, its columns, its readings, its steady versions
const POINT_BYTES = 48; // a checkpoint of its row index: a row number and an offset
const MATCH_BYTES = 24; // a row a view kept: its number, where it starts and where it ends
const SORTED_BYTES = 16; // …and, in a sorted view, its key's slot and its place in the order (a key that is a string: KEY_BYTES and two bytes a character more)
const KEY_BYTES = 16;
const QUERIES_MOST = 4;
const QUERY_CHUNK = 256 * 1024;
/** How a filter compares a cell: what the page offers (data-view/query.mjs). */
export const OPS = Object.freeze(["contains", "not-contains", "is", "is-not", "empty", "not-empty", "gt", "lt"]);
/** A row edited is looked for this many rows above and below its place when the file moved it (a row put in above it outside). */
const NEARBY = 64;
/** The rows of its bytes an edit names as the page held them (judge()'s `twins`) this many at most. */
const TWINS_MOST = 300;
/** The journal (撤销, 重做) keeps this many steps of a file, and their rows' bytes up to this many in all; the oldest go first. */
const JOURNAL_MOST = 400;
// A file seen appended to by another program QUIET_MS ago or less (QUIET_BLIND_MS where no open can be told: macOS) is taken as
// one being written: ./document-writes.mjs LIVE_QUIET_MS, which a plain text file's writes go by too (MF-3).
const QUIET_MS = LIVE_QUIET_MS;
const QUIET_BLIND_MS = LIVE_QUIET_BLIND_MS;
/** A file's generations whose reading (a CSV's dialect) an edit may still name: the last ones. */
const DIALECTS_KEPT = 16;
/** The answers of written edits kept by their request's id (再试一次 of one whose answer was lost answered again). */
const RECEIPTS_MOST = 256;
const JOURNAL_BYTES = 32 * 1024 * 1024;
/** A paste (MF-14, D6): this many cells at most (the rows it puts after the last too)… */
export const PASTE_CELLS = 10_000;
/** …and this many bytes of words put into the file at most (its cells as the file writes them, its new rows whole). */
export const PASTE_BYTES = 4 * 1024 * 1024;
/** The rows a paste changes, as they were and as they become (and its new rows), this many bytes at most: the journal keeps them to undo it. */
export const PASTE_ROWS_BYTES = JOURNAL_BYTES;
// A paste's rows near one another (this many rows apart at most) read in one walk of the file.
const PASTE_RUN_GAP = 64;
// The bytes a walk of a paste's rows reads at a time (a few rows from the checkpoint before them: never the index's 256 KB).
const PASTE_CHUNK = 64 * 1024;
// The versions of a file kept as steady (settle() below) at most.
const STEADY_MOST = 64;
// The most rows one request puts in (插入几行).
const INSERT_MOST = 1000;
/** Why an edit was not written (the page says each in the reader's words): data-view/index.mjs refusedSaid; a paste's own
 * (data-view/paste.mjs): `cells` (some cells cannot be written: each named, with its reason; a cell's own besides edit()'s,
 * `empty-end`: the last row of a file of one column and no last line ending left empty where the dialect has no quote to
 * write it as "", the row would be gone), `many`, `much` and `rows` (past the limits above), `end` (rows put after the last
 * while the file's end moved on), `last-quoted` (rows put after a last row whose quotes break RFC 4180 or never close: they
 * would be read into it; a paste's and 新建一行's, `n` the row), `tail` (rows put after the last that did not read back as
 * rows once written: taken back out at once), `broken` (a write in place that failed half way and could not be put back:
 * `range`, the bytes of the file that may be damaged, Astra's review of 2026-12-12, High 3; one put back is `write`). */
export const EDIT_REFUSALS = Object.freeze(["missing", "changed", "moved-on", "busy", "locked", "held", "readonly", "torn", "write", "large", "bytes", "quoted", "bad", "encoding", "quote", "value", "object", "header", "line", "body", "cells", "many", "much", "rows", "end", "last-quoted", "tail", "tail-left", "empty-end", "broken", "file-large", "undo-large", "duplicate-key", "key-exists", "merge", "last-column", "empty-last"]);

const hash = (value) => createHash("sha256").update(value).digest("hex").slice(0, 16);
const later = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const collator = new Intl.Collator("zh-Hans-CN", { numeric: true, sensitivity: "base" });
const QUOTE_CODES = { '"': 34, "'": 39 };

async function readRange(file, start, length) {
  const handle = await fs.open(file, "r");
  try {
    const buffer = Buffer.alloc(Math.max(0, length));
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, start);
    return buffer.subarray(0, bytesRead);
  } finally {
    await handle.close().catch(() => {});
  }
}

// What tells an append from another write: a small file's bytes whole; a large one's first and last 64 KB.
async function markOf(file, size) {
  if (size <= 2 * 1024 * 1024) return { size, whole: hash(await readRange(file, 0, size)) };
  const [head, tail] = await Promise.all([readRange(file, 0, SAMPLE), readRange(file, size - SAMPLE, SAMPLE)]);
  return { size, head: hash(head), tail: hash(tail) };
}
async function stillStartsAs(file, mark) {
  if (mark.whole !== undefined) return hash(await readRange(file, 0, mark.size)) === mark.whole;
  const [head, tail] = await Promise.all([readRange(file, 0, SAMPLE), readRange(file, mark.size - SAMPLE, SAMPLE)]);
  return hash(head) === mark.head && hash(tail) === mark.tail;
}

// The line ending a file's rows end with, as it writes it: its sample's first outside quotes (`quote`, a CSV's: a line break
// in a quoted cell is the cell's; MF-14's review, its #9), "\r\n", "\n", or "\r" when it has no LF outside them; "\n" for none.
const lineEndingOf = (text, quote = "") => lineEnding(text, quote);

/** A query of what shows (the page's), made whole and safe: { sort: { col, desc } | null, filters: [{ col, op, value }], search }; `format` says what a column is (a CSV's number, a JSONL's key). */
export function querySpec(given, format) {
  let raw = given;
  if (typeof raw === "string") {
    try {
      raw = raw.length <= 8000 ? JSON.parse(raw) : null;
    } catch {
      raw = null;
    }
  }
  // (A formula column of Gallery's own named by its key, ../shared/grid/own-columns.mjs ownKey, of a CSV's as of a JSONL's.)
  const column = (col) => (typeof col === "string" && col.length <= 80 && ownId(col) !== null ? col : format === "csv" ? (Number.isInteger(col) && col >= 0 && col < 5000 ? col : null) : typeof col === "string" && col.length <= 300 ? col : null);
  const sort = raw?.sort && column(raw.sort.col) !== null ? { col: column(raw.sort.col), desc: raw.sort.desc === true } : null;
  const filters = (Array.isArray(raw?.filters) ? raw.filters : []).slice(0, 20)
    .map((each) => ({ col: column(each?.col), op: OPS.includes(each?.op) ? each.op : null, value: String(each?.value ?? "").slice(0, 500) }))
    .filter((each) => each.col !== null && each.op && (each.value !== "" || each.op === "empty" || each.op === "not-empty"));
  const search = String(raw?.search ?? "").slice(0, 500).trim();
  return { sort, filters, search };
}
const active = (spec) => Boolean(spec.sort || spec.filters.length || spec.search);

const numberOf = (words) => {
  const text = String(words ?? "").trim().replace(/,/g, "").replace(/%$/, "");
  return /^[+-]?\d{16,}$/.test(text) ? BigInt(text) : Number(text);
};
/**
 * Whether cell `value` passes filter `filter` ({ op, value }): its column's kind read (`ready`, shared/grid/query.mjs
 * fileColumn's: fileFilter), or, for a column Gallery keeps no kind of, contains and its kin ignoring case, gt and lt
 * comparing numbers.
 */
export function passes(filter, value, ready = null) {
  if (ready) return fileFilter(value, filter, ready);
  const words = String(value ?? "");
  const needle = filter.value;
  switch (filter.op) {
    case "contains": return words.toLowerCase().includes(needle.toLowerCase());
    case "not-contains": return !words.toLowerCase().includes(needle.toLowerCase());
    case "is": return words.trim() === needle.trim();
    case "is-not": return words.trim() !== needle.trim();
    case "empty": return words.trim() === "";
    case "not-empty": return words.trim() !== "";
    case "gt":
    case "lt": {
      if (!numeric(words) || !numeric(needle)) return false;
      const [a, b] = [numberOf(words), numberOf(needle)];
      return filter.op === "gt" ? a > b : a < b;
    }
    default: return true;
  }
}

/**
 * The order of `keys` (each a cell's words, or a JSONL value's: { number } or { words }) sorted, `desc` the other way:
 * numbers by value when nine in ten of the cells that are not empty read as numbers (an integer past 2^53 exactly, as a
 * BigInt), else words as a person reads them (2 before 10, Chinese by its pinyin); an empty cell last either way, rows
 * of one key in the file's order. `typed`: the keys a column's kind read (fileSortKey's: numbers, words, null), ordered
 * by compareFileKeys (its kind's values first either way, then words that read as none of it, an empty cell last). Returns
 * a Uint32Array of their places.
 */
export function sortOrder(keys, desc = false, typed = false) {
  if (typed) {
    const order = Uint32Array.from(keys, (_, at) => at);
    order.sort((a, b) => compareFileKeys(keys[a], keys[b], desc) || a - b);
    return order;
  }
  const filled = keys.filter((key) => key !== "" && key !== null && key !== undefined);
  const numbers = filled.length > 0 && filled.filter((key) => numeric(key)).length >= filled.length * 0.9;
  const made = keys.map((key) => (key === "" || key === null || key === undefined ? null : numbers ? (numeric(key) ? numberOf(key) : null) : String(key)));
  const order = Uint32Array.from(keys, (_, at) => at);
  const sign = desc ? -1 : 1;
  order.sort((a, b) => {
    const [x, y] = [made[a], made[b]];
    if (x === null || y === null) return x === null && y === null ? a - b : x === null ? 1 : -1;
    const compared = numbers ? (x < y ? -1 : x > y ? 1 : 0) : collator.compare(x, y);
    return compared ? compared * sign : a - b;
  });
  return order;
}

/**
 * The data files of a local folder (above): `fileOf(docId)`, `recordOf(docId)` (the FileRegistry's record: its path and
 * format), the store's; `write(docId, plan, { file })`, what an edit writes: a splice plan (src/core/formats.mjs: { kind:
 * "splice", splices: [{ start, end, bytes }], expect: { size, mtimeMs, around: [{ at, bytes }], live } }) the DocumentService
 * writes (the folder's mount's writePlan: its fence, the place and the grant checked, ./document-writes.mjs spliceFile's
 * branches): true, false (its fence did not hold), or an error with the disk's code; `receipts` ({ answered(docId, id,
 * digest), keep(docId, id, digest, answer) }: the DocumentService's, an edit sent again answered as it was; none: in memory);
 * `reached(file)` whether that file may be read at all (the runtime's: one behind a link never is; none given: any);
 * `meta` (./folder-meta.mjs: a CSV's dialect kept as `csv`); `say(docId, line)` a line to its pages' stream ("data
 * <json>": how far its index has read); `logger`; `limits` ({ most, bytes }: the files kept open, OPEN_MOST and OPEN_BYTES unless
 * the tests' own).
 */
export function createDataDocs({ fileOf, recordOf, reached = null, meta, tables = null, write = null, receipts: given = null, say = () => {}, logger = console, platform = process.platform, limits = {} }) {
  const { most: openMost = OPEN_MOST, bytes: openBytes = OPEN_BYTES, rewrite: rewriteMost = REWRITE_MOST } = limits; // the tests' (smaller) own
  const open = new Map(); // doc id -> entry (the one used last at the end)
  // What an entry put out of those kept open (above) leaves for the next one of its file: each generation's reading (an
  // edit opened before still names its gen), the journal (撤销), when it was last seen appended to.
  const left = new Map(); // doc id -> { dialects, journal, journalBytes, appendedAt }
  // How long a file another program wrote is taken as being written still (above).
  const quietFor = platform === "win32" || platform === "linux" ? QUIET_MS : QUIET_BLIND_MS;
  const live = (entry) => Date.now() - (entry.appendedAt ?? -Infinity) < quietFor;
  // The receipts of edits sent with an id: the DocumentService's (`given`), else in memory, a doc's last RECEIPTS_MOST.
  const memory = new Map(); // doc id -> Map(request id -> the answer of the edit written)
  const receipts = given ?? {
    answered: async (docId, id) => {
      const kept = memory.get(docId)?.get(id);
      return kept ? { again: { ...kept, again: true } } : null;
    },
    keep: (docId, id, digest, answer) => {
      const mine = memory.get(docId) ?? new Map();
      memory.set(docId, mine);
      mine.set(id, answer);
      while (mine.size > RECEIPTS_MOST) mine.delete(mine.keys().next().value);
    },
  };
  let gens = 0;

  const header = (entry) => (entry.format === "csv" && entry.dialect.header ? 1 : 0);
  const shownTotal = (entry) => Math.max(0, entry.index.count - header(entry));
  // The calculation rows (./folder-calc.mjs): each a read of the file of its own, by the rows a query's filters and search leave.
  const calcs = createCalcs({ header: (entry) => header(entry), total: (entry) => shownTotal(entry), logger, limits: limits.calc, extraOf: (entry, place) => formulaOf(entry, place)?.sig ?? "", matcher: (entry, spec) => {
    const reading = readingOf(entry, { ...spec, sort: null });
    return { key: reading.key, pass: (bytes) => passOf(entry, spec, reading, bytes) };
  } });
  const versionOf = (entry) => hash(`${entry.gen}:${entry.size}:${entry.mtime}`);
  const progressOf = (entry) => (entry.index.done ? 1 : entry.size > 0 ? Math.min(1, entry.index.scanned / entry.size) : 1);
  // The entry's version now one of its steady ones (configure()'s `steady`), the others gone when rows moved (`moved`: a row put
  // in or taken out before others); the last STEADY_MOST kept.
  const settle = (entry, moved) => {
    if (moved || !entry.steady) entry.steady = new Set();
    entry.steady.add(versionOf(entry));
    for (const version of entry.steady) if (entry.steady.size > STEADY_MOST) entry.steady.delete(version);
  };

  // A row's bytes read for the page: a CSV's cells (`loose`: a quote closed before something other than the delimiter,
  // or never), a JSONL's tree (`bad`: a line that does not read, its words as they are; `blank`: white space alone);
  // `cut`: a row longer than ROW_MOST bytes, its start alone. `n`: its number as shown (a CSV's data row from 1, a JSONL's line).
  // `h`: the hash of its bytes, which an edit of it names (the row the page saw: edit() below); none for a row cut.
  function decode(entry, found) {
    const n = found.row - header(entry) + 1;
    const cut = found.size > ROW_MOST ? { cut: true, size: found.size } : {};
    const h = cut.cut ? {} : { h: hash(found.bytes) };
    if (entry.format === "csv") {
      const text = entry.decoder.decode(found.bytes).replace(/\r$/, "");
      const { cells, loose, spans } = cellsOf(text, entry.dialect, { spans: true });
      if (cells.length > entry.width) entry.width = Math.min(cells.length, 5000);
      // `odd`: its quotes break RFC 4180 (loose, or a quote inside an unquoted cell): shown as read, never written.
      return { n, cells, ...(loose ? { loose: true } : {}), ...(oddQuotes(entry, text, spans, loose) ? { odd: true } : {}), ...cut, ...h };
    }
    let text;
    try {
      text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(found.bytes);
    } catch {
      return { n, bad: { reason: "bytes", at: 0, char: "" }, raw: new TextDecoder("utf-8").decode(found.bytes).slice(0, RAW_MOST), ...cut, ...h };
    }
    if (cut.cut) return { n, raw: text.slice(0, RAW_MOST), ...cut };
    const read = lineOf(text);
    if (read.blank) return { n, blank: true, ...h };
    if (read.error) return { n, bad: read.error, raw: text.replace(/\r$/, "").slice(0, RAW_MOST), ...(text.length > RAW_MOST ? { rawCut: true } : {}), ...h };
    if (read.value[0] === "o" && entry.keys.size < 500) for (const key of keysOf(read.value)) if (!entry.keys.has(key) && entry.keys.size < 500) entry.keys.set(key, true);
    return { n, tree: read.value, ...h };
  }

  // How a query reads a row (lazily: a search needs its words alone): its words, a column's words.
  function rowReader(entry, bytes) {
    let text = null;
    let cells = null;
    let tree;
    const words = () => (text ??= entry.format === "csv" ? entry.decoder.decode(bytes).replace(/\r$/, "") : new TextDecoder("utf-8").decode(bytes).replace(/\r$/, ""));
    const valueOf = (key) => {
      if (tree === undefined) {
        const read = lineOf(words());
        tree = read.value ?? null;
      }
      return valuesOf(tree, key)[0];
    };
    const key = (col) => {
      if (entry.format === "csv") return (cells ??= cellsOf(words(), entry.dialect).cells)[col] ?? "";
      const value = valueOf(col);
      return value === undefined || value[0] === "z" ? "" : value[0] === "n" ? value[1] : cellOf(value);
    };
    // A formula column's: its result in this row, worked out from the row's cells as its columns' kinds read them (once a row).
    let results = null;
    const own = (formula) => {
      results ??= new Map();
      if (!results.has(formula.id)) results.set(formula.id, formulaWords(entry.formulas.value(formula.id, key)));
      return results.get(formula.id);
    };
    return {
      words,
      cell: (col) => {
        const formula = formulaOf(entry, col);
        if (formula) return own(formula);
        if (entry.format === "csv") return (cells ??= cellsOf(words(), entry.dialect).cells)[col] ?? "";
        const value = valueOf(col);
        return value === undefined ? "" : cellOf(value);
      },
      key: (col) => {
        const formula = formulaOf(entry, col);
        return formula ? own(formula) : key(col);
      },
    };
  }
  // The formula column of Gallery's own query column `col` names (ownKey), or null: { id, sig }.
  function formulaOf(entry, col) {
    const id = ownId(col);
    if (id === null || !entry.formulas?.has(id)) return null;
    return { id, sig: entry.formulas.sig(id) };
  }

  // A file opened: its dialect (a CSV's: kept, else detected), its rule, its index (not built yet: run() as its first
  // window is read), its header's cells, its columns' kinds (`reason`: "open", or why it is read anew: "rewritten" by
  // another program, its "dialect" chosen; the kinds Gallery guessed are guessed again then).
  async function configure(entry, reason = "open") {
    // Gallery's own structure change (a column put in, a key renamed: below): the file read anew under the dialect it was
    // read with (never detected again: its rows were written by it), its columns' settings moved by the change itself, a
    // JSONL's as a CSV's (never matched with the file here first: a key renamed would leave a column of the new key behind in
    // the step's table.json patch, put back by its 撤销; a key taken out and put back by 撤销, a second column of that key).
    // The reader's raw lines written (B4, rawEditNow below): the file read anew as another program's rewrite is (its dialect
    // detected again unless the reader chose one), its columns' settings matched there (a CSV's header renamed in place followed first).
    const keep = reason === "structure" && entry.dialect !== undefined;
    const ours = reason === "structure" || reason === "raw";
    const stat = await fs.stat(entry.file);
    const sample = await readRange(entry.file, 0, SAMPLE);
    entry.size = stat.size;
    entry.mtime = stat.mtimeMs;
    entry.gen = ++gens;
    entry.width = 0;
    entry.keys = new Map();
    entry.queries = new Map();
    calcs.drop(entry);
    entry.headerCells = null;
    if (keep) {
      // (the dialect, its rule, its BOM and line ending as they were)
    } else if (entry.format === "csv") {
      const stored = (await meta.read([entry.docId]).catch(() => ({})))[entry.docId]?.csv ?? null;
      const reading = csvReading(sample, { size: stat.size, name: entry.name, held: stored?.detected === false ? stored : null });
      const { detected: found, sample: decoded } = reading;
      entry.detected = found;
      entry.dialect = reading.dialect;
      if (entry.dialect.detected && (!stored || JSON.stringify(dialectOf(stored)) !== JSON.stringify(found))) {
        await meta.change(entry.docId, { csv: found }).catch((error) => logger.warn?.(`[gallery] meta.json not written: ${error.message}`));
      }
      const { encoding: chosen, quote } = entry.dialect;
      entry.bom = reading.bom;
      entry.decoder = new TextDecoder(chosen, { ignoreBOM: true });
      entry.cut = rule({ unit: chosen.startsWith("utf-16") ? 2 : 1, big: chosen === "utf-16be", quote: quote ? QUOTE_CODES[quote] : null, eol: eolOf(decoded, quote) === "\r" ? 13 : 10 });
      entry.eol = encodeText(lineEndingOf(decoded, quote), chosen) ?? Buffer.from("\n");
      // Whether the rule's line ending was seen (none outside quotes: an empty file, one row of none, "\n" taken): rows
      // appended after may end with CRs alone, which it cannot cut (noticedNow() reads the file anew then).
      entry.eolSeen = lineEnding(decoded, quote, null) !== null;
    } else {
      entry.bom = bomOf(sample, "utf-8");
      entry.cut = rule({ quote: null });
      entry.eol = Buffer.from(lineEndingOf(new TextDecoder("utf-8").decode(sample)));
    }
    entry.encoding = entry.format === "csv" ? entry.dialect.encoding : "utf-8";
    entry.headerHash = null;
    // What each generation read the file as (an edit made on an older one whose dialect differs is refused: its rows are others).
    entry.dialects ??= new Map();
    entry.dialects.set(entry.gen, entry.format === "csv" ? [entry.dialect.delimiter, entry.dialect.quote, entry.dialect.header, entry.dialect.encoding].join("|") : "jsonl");
    for (const gen of entry.dialects.keys()) if (entry.dialects.size > DIALECTS_KEPT) entry.dialects.delete(gen); // an older one: refused (changed)
    entry.mark = await markOf(entry.file, stat.size);
    // The versions since which no row has moved (only rows written where they stand, rows put after the last): a paste's
    // row named by one of them is the row at its number while that row's bytes are still the ones the page saw (MF-14's
    // review, its #11: a version gone stale by another tab's write or a logger's line no longer looks for each row among
    // its neighbours). A file read anew: its own alone.
    entry.steady = new Set([versionOf(entry)]);
    entry.writes ??= 0;
    const gen = entry.gen;
    let told = 0;
    entry.index = createRowIndex({
      file: entry.file, cut: entry.cut, start: entry.bom,
      onProgress: ({ done }) => {
        if (entry.gen !== gen) return;
        const now = Date.now();
        if (!done && now - told < 250) return;
        told = now;
        say(entry.docId, `data ${JSON.stringify({ gen, total: shownTotal(entry), done, progress: progressOf(entry) })}`);
      },
    });
    if (header(entry)) {
      const [first] = await entry.index.read(0, 1);
      learnHeader(entry, first?.bytes ?? null);
    }
    if (tables && !ours) await tableOf(entry, { again: reason !== "open" });
  }

  // ---------- the columns' kinds (./folder-table.mjs) ----------
  // The first rows a kind is guessed from: the first screen's (FIRST_ROWS), then on to SAMPLE_ROWS while the rows past the
  // first screen hold SAMPLE_BYTES at most; a row past ROW_MOST left out. A CSV's rows as their cells, a JSONL's lines as their
  // trees (a blank or a bad line left out). Its widest row widens the entry (a CSV's), its keys in the order they come (a JSONL's).
  async function sampleOf(entry) {
    const skip = header(entry);
    const rows = [];
    let past = 0;
    await walk(entry.file, {
      offset: entry.bom, row: 0, cut: entry.cut, chunk: 256 * 1024,
      visit: (row, start, end, bytes, facts) => {
        if (row < skip) return true;
        if (rows.length >= FIRST_ROWS) {
          past += end - start;
          if (past > SAMPLE_BYTES) return false;
        }
        if (bytes && facts.size <= ROW_MOST) {
          if (entry.format === "csv") rows.push(cellsOf(entry.decoder.decode(bytes).replace(/\r$/, ""), entry.dialect).cells);
          else {
            const read = lineOf(new TextDecoder("utf-8").decode(bytes));
            if (read.value) rows.push(read.value);
          }
        } else rows.push(null);
        return rows.length < SAMPLE_ROWS;
      },
    });
    const kept = rows.filter(Boolean);
    if (entry.format === "csv") {
      for (const cells of kept) entry.width = Math.max(entry.width, Math.min(cells.length, 5000));
      return { rows: kept };
    }
    const keys = new Set();
    for (const tree of kept) for (const key of keysOf(tree)) if (keys.size < 500) keys.add(key);
    return { rows: kept, keys: [...keys] };
  }
  // What table.json is matched with now: the columns the file has (a CSV's header and widest row, a JSONL's keys of its first
  // rows), each one's kind guessed from `sample`'s rows when it is new or guessed again.
  function tableFacts(entry, sample) {
    const csv = entry.format === "csv";
    const current = csv
      ? currentColumns({ format: "csv", header: Boolean(header(entry)), names: entry.headerCells, width: entry.width })
      : currentColumns({ format: "jsonl", keys: [...new Set([...(sample?.keys ?? []), ...entry.keys.keys()])] });
    const guess = (now) => {
      if (!sample) return { type: "text" };
      const values = csv ? sample.rows.map((cells) => cells[now.at]) : sample.rows.map((tree) => valuesOf(tree, now.key)[0]);
      return detectColumn(values, { name: csv ? (now.match.name ?? "") : now.key, format: entry.format });
    };
    return { format: entry.format, header: Boolean(header(entry)), current, guess };
  }
  // Table.json matched with the file as it is now (its first rows read), kept on the entry as its page shows it; its pages
  // told when it changed (`table` on their stream). `again`: the kinds Gallery guessed guessed again.
  async function tableOf(entry, { again = false } = {}) {
    try {
      const sample = await sampleOf(entry);
      entry.sampleKeys = sample.keys ?? null;
      const made = await tables.reconcile(entry.docId, { ...tableFacts(entry, sample), again });
      tableIs(entry, made.shown);
      if (made.changed) say(entry.docId, `table ${JSON.stringify(made.shown)}`);
    } catch (error) {
      logger.warn?.(`[gallery] ${entry.file}: its columns' kinds not read: ${error.message}`);
    }
  }
  // A CSV's header Gallery wrote (a column renamed, its 撤销 and 重做; a column named after the last): each column's settings
  // after the name now at its place (./folder-table.mjs followHeader), its pages told.
  async function followTable(entry, before) {
    if (!tables) return;
    try {
      const made = await tables.follow(entry.docId, { before, after: entry.headerCells, facts: { ...tableFacts(entry, null), again: false } });
      tableIs(entry, made.shown);
      if (made.changed) say(entry.docId, `table ${JSON.stringify(made.shown)}`);
    } catch (error) {
      logger.warn?.(`[gallery] ${entry.file}: its columns' settings not moved: ${error.message}`);
    }
  }
  // Table.json as the entry's page shows it now (`shown`): a query whose columns' kinds it reads otherwise now stopped (the next
  // window asks for another, read as they are now; its pages read their view again, told `table`), and a calculation's so.
  function tableIs(entry, shown) {
    entry.table = shown;
    // Its formula columns ready to be worked out (../shared/grid/file-formula.mjs: each formula parsed once), by the place of
    // each column a formula reads (a CSV's, a JSONL's key).
    entry.formulas = shown?.columns?.some(isOwn) ? formulaPlan(shown.columns, (column) => (entry.format === "csv" ? column.at : column.key)) : null;
    for (const [key, query] of entry.queries ?? []) {
      if (readingOf(entry, query.spec).key === query.reading.key) continue;
      query.stopped = true;
      entry.queries.delete(key);
    }
    calcs.retyped(entry);
  }
  // A CSV's header row: its cells (what the columns are named), the hash its rename names.
  function learnHeader(entry, bytes) {
    entry.headerCells = bytes ? cellsOf(entry.decoder.decode(bytes).replace(/\r$/, ""), entry.dialect).cells : [];
    entry.headerHash = bytes ? hash(bytes) : null;
    entry.width = Math.max(entry.width, entry.headerCells.length);
  }

  // What an entry holds, in bytes of the heap (its index's checkpoints, its views' rows, its journal's bytes).
  function weigh(entry) {
    let bytes = ENTRY_BYTES + (entry.index?.checkpoints ?? 0) * POINT_BYTES + (entry.journalBytes ?? 0) + calcs.weigh(entry);
    for (const query of entry.queries?.values() ?? []) bytes += query.rows.length * (MATCH_BYTES + (query.spec?.sort ? SORTED_BYTES : 0)) + (query.spec?.sort ? keyBytesOf(query) : 0);
    return bytes;
  }
  // The bytes the strings of a sorted view's keys hold, counted once for each key (a key array replaced by an edit counted again).
  function keyBytesOf(query) {
    const seen = (query.keyWeight ??= { keys: query.keys, at: 0, bytes: 0 });
    if (seen.keys !== query.keys || seen.at > query.keys.length) Object.assign(seen, { keys: query.keys, at: 0, bytes: 0 });
    for (; seen.at < query.keys.length; seen.at++) {
      const key = query.keys[seen.at];
      if (typeof key === "string") seen.bytes += KEY_BYTES + 2 * key.length;
    }
    return seen.bytes;
  }
  // The entry put out: its index stopped, its views stopped, what the next one of its file starts from kept (each generation's
  // reading: an edit opened before still names its gen; the journal: 撤销; when it was last seen appended to).
  function putOut(docId, gone) {
    open.delete(docId);
    gone.index?.stop();
    for (const query of gone.queries?.values() ?? []) query.stopped = true;
    calcs.drop(gone);
    left.set(docId, { dialects: gone.dialects, journal: gone.journal, journalBytes: gone.journalBytes, appendedAt: gone.appendedAt });
    let kept = 0;
    for (const each of left.values()) kept += each.journalBytes ?? 0;
    for (const oldest of left.keys()) {
      if (left.size <= LEFT_MOST && kept <= LEFT_BYTES) break;
      kept -= left.get(oldest).journalBytes ?? 0;
      left.delete(oldest);
    }
  }
  // The entries kept open held to their limits (above), at each one's coming and as a view of one grows (a scan's end): the
  // one used longest ago first. `keep`, the file being opened or the one whose view was just read, is never put out (a file
  // that alone holds more than the limit stays open: it is the one the reader is at).
  function trim(keep) {
    for (const [docId, entry] of open) {
      if (open.size <= openMost) break;
      if (docId !== keep) putOut(docId, entry);
    }
    const weights = new Map();
    let total = 0;
    for (const [docId, entry] of open) {
      const weight = weigh(entry);
      weights.set(docId, weight);
      total += weight;
    }
    for (const [docId, entry] of open) {
      if (total <= openBytes) break;
      if (docId === keep || weights.get(docId) < SMALL_BYTES) continue;
      total -= weights.get(docId);
      putOut(docId, entry);
    }
  }

  async function entryOf(docId) {
    // Reached through a link now (a folder on its way swapped for a junction to one outside, before the watcher's batch): none, one open
    // before too, as a text there is none (the runtime's textOf).
    const way = reached ? fileOf(docId) : null;
    if (way && !(await reached(way))) return null;
    if (open.has(docId)) {
      const entry = open.get(docId);
      open.delete(docId);
      open.set(docId, entry);
      await entry.ready;
      await entry.writing; // a window read while an edit writes the file would read its rows where they were
      return entry;
    }
    const record = recordOf(docId);
    const file = fileOf(docId);
    if (!record || !file || (record.format !== "csv" && record.format !== "jsonl")) return null;
    if (!(await fs.stat(file).catch(() => null))?.isFile()) return null;
    const entry = { docId, file, format: record.format, name: path.basename(record.path), ...(left.get(docId) ?? {}) };
    left.delete(docId);
    entry.ready = configure(entry);
    open.set(docId, entry);
    trim(docId);
    try {
      await entry.ready;
    } catch (error) {
      open.delete(docId);
      throw error;
    }
    return entry;
  }
  const started = (entry) => {
    if (!entry.index.done && !entry.index.running) void entry.index.run().catch((error) => logger.warn?.(`[gallery] ${entry.file}: not indexed: ${error.message}`));
  };

  // What the page needs of its columns: a CSV's header cells (null with no header) and how many cells its widest row
  // has had; a JSONL's keys, in the order they came.
  const columnsOf = (entry) => (entry.format === "csv" ? { header: entry.headerCells, width: entry.width, hh: entry.headerHash } : { keys: [...entry.keys.keys()] });

  // ---------- queries: sorted, filtered ----------
  // The column of table.json a query's column (a CSV's place, a JSONL's key) is as its page shows it, ready to read cells by
  // (shared/grid/query.mjs fileColumn), or null: Gallery keeps no kind of it (a JSONL's key past its first rows' sample).
  function columnAt(entry, col) {
    // A formula column's (its results read as a formula's: numbers by value), its reading another once its formula or a column
    // it reads is read otherwise.
    const formula = formulaOf(entry, col);
    if (formula) {
      const ready = fileColumn({ type: "formula" });
      return { ...ready, sig: JSON.stringify(["formula", formula.sig]) };
    }
    const found = entry.table?.columns?.find((each) => !isOwn(each) && (entry.format === "csv" ? each.at === col : each.key === col));
    return found?.type ? fileColumn(found) : null;
  }
  // How spec `spec` reads its columns now: each filter's column and the sort's (columnAt's), and `key`, what that reading
  // depends on (their kinds, a status's options, a percent): a query (a calculation) of another key is another one.
  function readingOf(entry, spec) {
    const filters = spec.filters.map((filter) => columnAt(entry, filter.col));
    const sort = spec.sort ? columnAt(entry, spec.sort.col) : null;
    return { filters, sort, key: JSON.stringify([filters.map((each) => each?.sig ?? null), sort?.sig ?? null]) };
  }
  function queryOf(entry, spec) {
    const reading = readingOf(entry, spec);
    const key = `${JSON.stringify(spec)}|${reading.key}`;
    let query = entry.queries.get(key);
    if (query && query.gen !== entry.gen) query = null;
    if (query) entry.queries.delete(key);
    else {
      query = { key, spec, reading, gen: entry.gen, row: 0, offset: entry.bom, scanned: entry.bom, rows: [], starts: [], ends: [], keys: [], done: false, running: null, order: null, refused: null, capped: false, hadTail: false, again: false };
      if (spec.sort && entry.size > SORT_BYTES) {
        query.refused = "large";
        query.done = true;
      }
    }
    entry.queries.set(key, query);
    while (entry.queries.size > QUERIES_MOST) {
      const [oldest, gone] = entry.queries.entries().next().value;
      entry.queries.delete(oldest);
      gone.stopped = true;
    }
    if (!query.done && !query.running) query.running = scan(entry, query).catch((error) => logger.warn?.(`[gallery] ${entry.file}: query not read: ${error.message}`)).finally(() => {
      query.running = null;
    });
    return query;
  }

  // Whether a row's bytes pass spec `spec`'s search and filters (read as `reading` says: readingOf's): null when not, else
  // its reader. A filter of a column of a kind reads it as a key (a JSONL's null empty), else as its cell's words as before.
  function passOf(entry, spec, reading, bytes) {
    const read = rowReader(entry, bytes);
    const needle = spec.search.toLowerCase();
    if (needle && !read.words().toLowerCase().includes(needle)) return null;
    for (let at = 0; at < spec.filters.length; at++) {
      const filter = spec.filters[at];
      const ready = reading.filters[at];
      if (!passes(filter, ready ? read.key(filter.col) : read.cell(filter.col), ready)) return null;
    }
    return read;
  }
  // Whether a row's bytes pass a query's search and filters: null when not, else what it is sorted by (its key, its column's
  // kind read: fileSortKey; true unsorted).
  function matchOf(entry, query, bytes) {
    const { spec, reading } = query;
    const read = passOf(entry, spec, reading, bytes);
    if (!read) return null;
    if (!spec.sort) return true;
    // (An empty cell's key undefined, never null: null is a row that does not show.)
    return reading.sort ? fileSortKey(read.key(spec.sort.col), reading.sort) ?? undefined : read.key(spec.sort.col);
  }
  // A query's order of its keys (sortOrder's: typed where its column has a kind).
  const orderOf = (query) => sortOrder(query.keys, query.spec.sort.desc, Boolean(query.reading.sort));

  async function scan(entry, query) {
    const { spec } = query;
    const skip = header(entry);
    do {
      query.again = false;
      const result = await walk(entry.file, {
        offset: query.offset, row: query.row, cut: entry.cut, chunk: QUERY_CHUNK,
        stopped: () => query.stopped || query.gen !== entry.gen,
        onChunk: (pos) => {
          query.scanned = pos;
        },
        visit: (row, start, end, bytes) => {
          if (row < skip) return true;
          const key = matchOf(entry, query, bytes);
          if (key === null) return true;
          query.rows.push(row);
          query.starts.push(start);
          query.ends.push(end);
          if (spec.sort) query.keys.push(key);
          if (spec.sort && query.rows.length > SORT_MOST) {
            query.refused = "rows";
            return false;
          }
          if (query.rows.length >= MATCH_MOST) {
            query.capped = true;
            return false;
          }
          return true;
        },
      });
      if (query.stopped || query.gen !== entry.gen) return;
      query.row = result.tail ? result.row - 1 : result.row;
      query.offset = result.next;
      query.hadTail = Boolean(result.tail);
      query.scanned = result.eof;
    } while (query.again && !query.refused && !query.capped);
    if (spec.sort && !query.refused) query.order = orderOf(query);
    query.done = true;
    trim(entry.docId); // its rows count now
  }

  // The file was appended to: each query goes on from its last row (a last row with no line ending read again).
  function resume(entry) {
    for (const query of entry.queries.values()) {
      if (query.refused || query.capped) continue; // too large to sort, or as many rows found as are kept: as it was
      if (query.running) {
        query.again = true;
        continue;
      }
      if (query.hadTail && query.rows.at(-1) === query.row) {
        query.rows.pop();
        query.starts.pop();
        query.ends.pop();
        if (query.spec.sort) query.keys.pop();
      }
      query.hadTail = false;
      query.done = false;
      query.order = null;
    }
  }

  async function readMatches(entry, query, from, count) {
    const total = query.rows.length;
    const places = [];
    for (let at = from; at < Math.min(total, from + count); at++) places.push(query.order ? query.order[at] : at);
    if (!places.length) return [];
    const handle = await fs.open(entry.file, "r");
    try {
      const rows = [];
      for (const place of places) {
        const size = query.ends[place] - query.starts[place];
        const buffer = Buffer.alloc(Math.min(size, ROW_MOST));
        const { bytesRead } = await handle.read(buffer, 0, buffer.length, query.starts[place]);
        rows.push(decode(entry, { row: query.rows[place], bytes: buffer.subarray(0, bytesRead), size }));
      }
      return rows;
    } finally {
      await handle.close().catch(() => {});
    }
  }

  // ---------- the answers ----------
  /**
   * A window of what shows of document `docId`: { from, count, view (querySpec's, or its JSON) } -> { ok, gen, version,
   * total (rows that show: known so far while the index or a filter reads), done (the index read the whole file),
   * progress (how far, 0–1), pending (a query still reading), refused ("large" | "rows": too large to sort), capped,
   * rows, header, width (a CSV's), keys (a JSONL's) }, or null for no such data file.
   */
  async function rows(docId, { from = 0, count = 100, view = null } = {}) {
    const entry = await entryOf(docId);
    if (!entry) return null;
    started(entry);
    const first = Math.max(0, Math.floor(Number(from) || 0));
    const many = Math.max(0, Math.min(WINDOW_MOST, Math.floor(Number(count) || 0)));
    const spec = querySpec(view, entry.format);
    const facts = { ok: true, gen: entry.gen, version: versionOf(entry), done: entry.index.done, progress: progressOf(entry) };
    if (!active(spec)) {
      const found = await entry.index.read(first + header(entry), many);
      const shown = found.map((each) => decode(entry, each));
      // A window past the rows (asked for before rows were taken out) counts no row it does not hold.
      const total = shown.length ? Math.max(shownTotal(entry), first + shown.length) : shownTotal(entry);
      return { ...facts, total, rows: shown, ...columnsOf(entry) };
    }
    const query = queryOf(entry, spec);
    if (query.running) await Promise.race([query.running, later(150)]);
    const waiting = !query.done && Boolean(spec.sort);
    const shown = query.refused || waiting ? [] : await readMatches(entry, query, first, many);
    return {
      ...facts,
      total: query.refused || waiting ? 0 : query.rows.length,
      pending: !query.done,
      queried: entry.size > 0 ? Math.min(1, (query.scanned - entry.bom) / Math.max(1, entry.size - entry.bom)) : 1,
      ...(query.refused ? { refused: query.refused } : {}),
      ...(query.capped ? { capped: MATCH_MOST } : {}),
      rows: shown,
      ...columnsOf(entry),
    };
  }

  /**
   * What document `docId`'s page is served with: { name, format, version, gen, size, dialect, detected (a CSV's), first:
   * the first window (rows(…)'s answer at 0) }, or null. Its index starts right after.
   */
  async function opened(docId) {
    const entry = await entryOf(docId);
    if (!entry) return null;
    const most = entry.size <= WHOLE_BYTES ? WHOLE_ROWS : FIRST_ROWS;
    const found = await entry.index.read(header(entry), most);
    const shown = found.map((each) => decode(entry, each));
    setImmediate(() => started(entry));
    // Fewer rows than asked: the read reached the file's end, so this is all of it (a small file needs no index to say so).
    const whole = found.length < most;
    const total = whole ? shown.length : Math.max(shownTotal(entry), shown.length);
    return {
      name: entry.name, format: entry.format, version: versionOf(entry), gen: entry.gen, size: entry.size,
      ...(entry.format === "csv" ? { dialect: entry.dialect, detected: entry.detected } : {}),
      ...(tables ? { table: entry.table ?? null } : {}),
      first: { ok: true, gen: entry.gen, version: versionOf(entry), done: whole || entry.index.done, progress: whole ? 1 : progressOf(entry), total, rows: shown, ...columnsOf(entry) },
    };
  }

  /** A CSV's dialect chosen ({ delimiter, quote, header, encoding }: the reader's, kept) or null (detected again): the document read anew. */
  async function setDialect(docId, chosen) {
    const entry = await entryOf(docId);
    if (!entry || entry.format !== "csv") return null;
    const csv = chosen === null ? { ...entry.detected, detected: true } : { ...dialectOf({ ...entry.dialect, ...chosen }), detected: false };
    await meta.change(docId, { csv });
    await reopen(entry, "dialect");
    return { gen: entry.gen, version: versionOf(entry), dialect: entry.dialect, detected: entry.detected, ...(tables ? { table: entry.table ?? null } : {}) };
  }

  /**
   * Document `docId`'s table.json changed by a page (POST /__gallery/folder/data-table, ./folder-table.mjs applySetting; or
   * `redetect`: the kinds Gallery guessed guessed again from its first rows, 重新识别类型). Resolves to { ok: true, table }
   * (what a page shows of it; its other pages told) or { ok: false, reason: "bad", detail }, or null for no such data file.
   */
  async function setTable(docId, body) {
    if (!tables) return null;
    const entry = await entryOf(docId);
    if (!entry) return null;
    if (body?.redetect === true) {
      await tableOf(entry, { again: true });
      return { ok: true, table: entry.table ?? null };
    }
    const facts = tableFacts(entry, entry.sampleKeys ? { rows: [], keys: entry.sampleKeys } : null);
    const made = await tables.set(docId, body, { format: entry.format, header: facts.header, known: facts.current });
    if (!made.ok) return made;
    tableIs(entry, made.shown);
    say(docId, `table ${JSON.stringify(made.shown)}`);
    return { ok: true, table: made.shown };
  }

  /**
   * The calculation row of document `docId` (POST /__gallery/folder/data-calc, ./folder-calc.mjs; docs/folders.md "The
   * calculation row"): { view (querySpec's, or its JSON: the rows its filters and search leave), calc ({ <column id>: kind }:
   * those asked for; table.json's view.calc when none), go (the reader's ask: a file past CALC_BYTES or CALC_ROWS, a value
   * counted again now) } -> { ok, gen, version, rows, pending, scanned, needs?, quietIn?, results } (folder-calc.mjs ask's),
   * or null for no such data file. A read of the file, never a write: answered while Gallery writes, its next ask going on.
   */
  async function calc(docId, body = {}) {
    const entry = await entryOf(docId);
    if (!entry) return null;
    started(entry);
    const spec = querySpec(body?.view ?? null, entry.format);
    const given = body?.calc && typeof body.calc === "object" && !Array.isArray(body.calc) ? body.calc : entry.table?.view?.calc ?? {};
    const wanted = [];
    for (const [id, kind] of Object.entries(given).slice(0, CALC_COLUMNS)) {
      const column = entry.table?.columns?.find((each) => each.id === id);
      if (column && typeof kind === "string") wanted.push({ id, column, kind, ...(isOwn(column) ? { place: ownKey(id) } : {}) });
    }
    const quiet = entry.wroteAt ? Date.now() - entry.wroteAt : Infinity;
    const answer = await calcs.ask(entry, { spec, wanted, go: body?.go === true, quiet });
    return { ok: true, version: versionOf(entry), ...answer };
  }

  async function reopen(entry, reason = "rewritten") {
    entry.index?.stop();
    for (const query of entry.queries?.values() ?? []) query.stopped = true;
    entry.ready = configure(entry, reason);
    await entry.ready;
  }

  /**
   * The watcher's news of document `docId`'s file: "same" (nothing changed), "appended" (its index and queries go on),
   * "rewritten" (read anew), "gone", or null (not open: nothing kept of it).
   */
  async function noticed(docId) {
    const entry = open.get(docId);
    if (!entry) return null;
    await entry.ready.catch(() => {});
    await entry.writing; // an edit of Gallery's own writing it: its news is its own (the entry knows the file as written)
    const now = await noticedNow(entry);
    // Another program's write an edit took in (in the moment after its own write, or one that kept the size and time):
    // its news still told (the runtime keeps it among the versions as that program's and tells the pages).
    const unsaid = entry.unsaid;
    entry.unsaid = null;
    return now === "same" && unsaid ? unsaid : now;
  }
  async function noticedNow(entry) {
    const { docId } = entry;
    const stat = !reached || (await reached(entry.file)) ? await fs.stat(entry.file).catch(() => null) : null; // (behind a link now: gone)
    if (!stat?.isFile()) {
      entry.index?.stop();
      open.delete(docId);
      return "gone";
    }
    if (stat.size === entry.size && stat.mtimeMs === entry.mtime) {
      // The same size and time, yet the watcher saw a write (a FAT volume's 2 s stamps, a tool that sets the time back, a
      // write in the same tick): its bytes (a small file's whole, a large one's first and last 64 KB) still the entry's?
      if (!entry.mark || (await stillStartsAs(entry.file, entry.mark).catch(() => true))) return "same";
      await reopen(entry);
      return "rewritten";
    }
    // Grown, its start as it was: appended (the index and the queries go on), unless the CSV's line ending was never seen (an
    // empty file, one row with none outside its quotes: the rows appended to it may end with CRs alone, which the rule read
    // before would not cut; MF-14's review's fuzz, seed 23): read anew.
    if (stat.size > entry.size && entry.mark && (entry.format !== "csv" || entry.eolSeen) && (await stillStartsAs(entry.file, entry.mark).catch(() => false))) {
      entry.size = stat.size;
      entry.mtime = stat.mtimeMs;
      entry.mark = await markOf(entry.file, stat.size);
      entry.appendedAt = Date.now();
      entry.index.grow();
      resume(entry);
      calcs.appended(entry);
      settle(entry, false); // its rows where they were
      return "appended";
    }
    await reopen(entry);
    return "rewritten";
  }

  // ---------- writing: a cell, a value, a row (docs/folders.md "Writing a data file") ----------
  // An edit names its row by the page's number `n` (a CSV's data row from 1, its header 0; a JSONL's line), the hash of the
  // bytes the page saw as its field opened (`h`: decode()'s, carried on by the page through its own writes' answers alone,
  // never taken from rows the page read again since), the hashes of the rows above and below it then (`prev`, `next`; ""
  // or none: not known), the version the page knew of the file then (`version`, carried on the same way), the generation
  // (`gen`: a CSV's dialect read anew since refuses it), and what the cell, value or key held (`seen`; a JSONL's `keys` on
  // the way to its value). locate() finds the record the page meant, or says it cannot. The row's bytes are rewritten whole
  // from their text (a CSV's in its encoding, a JSONL's as UTF-8), only the cell, the value or the key changed in it: a
  // CSV's cell the words it had in the record replaced by the new ones as the dialect writes them (cellText), a JSONL's
  // value the characters of that value in the line replaced (parseJson's spans), a row that would not read back byte for
  // byte, a CSV record whose quotes break RFC 4180, a JSONL line not UTF-8 left alone. What is written is one splice of the
  // file (the store's: never the file read whole; the bytes around the cut checked unchanged before the copy and before
  // the rename), a step of the journal kept to undo it (撤销: the page's Ctrl+Z, its inverse's step; 重做 the inverse's
  // inverse), the row index and the queries moved by it, the version told the page in the answer.
  const rowOf = (entry, n) => n - 1 + header(entry);
  const nOf = (entry, row) => row - header(entry) + 1;
  const EMPTY = Buffer.alloc(0);
  const CR = 13;
  const LF = 10;
  const BUSY_CODES = ["EBUSY", "EPERM", "EACCES"];

  async function readRow(entry, row) {
    if (!Number.isInteger(row) || row < 0) return null;
    const [found] = await entry.index.read(row, 1);
    return found && found.row === row ? found : null;
  }
  // The unit at `at` of `buffer` in the file's encoding is the character `code` (an ASCII one).
  function isCode(entry, buffer, at, code) {
    const { unit } = entry.cut;
    if (at + unit > buffer.length) return false;
    if (unit === 1) return buffer[at] === code;
    return entry.encoding === "utf-16be" ? buffer[at] === 0 && buffer[at + 1] === code : buffer[at] === code && buffer[at + 1] === 0;
  }
  const known = (given) => typeof given === "string" && given !== "";

  // The record op `op` names, as the file holds it now (above):
  //   - the file as the page knew it (`version`, the entry's now) and the row at `n` holding the bytes the page saw: that row;
  //   - else (another program's write, or the page's own row put in or taken out above it) the rows of those bytes among
  //     the NEARBY rows above and below: the one at `n`, when no other holds them (its neighbours changed: N2) or every
  //     neighbour the page saw is beside it (rows alike: R4c, R4d); else the one beside a neighbour the page saw (`prev`,
  //     `next`), when exactly one (moved: rows put in above it); several such, or those bytes near beside none of them
  //     while the row at `n` holds others (swapped with a row near, or a record alike near): none can be told apart;
  //   - else the row at `n` changed in place (every neighbour the page saw beside it: R4a), or the one row near whose both
  //     neighbours are those the page saw (moved and changed: R3-6): `inPlace`, written only while what the edit changes
  //     is as the page saw it (seenHolds: another cell, another value written outside is kept; else `changed` with that
  //     row, the record, for the card), a CSV's other cells too as the page saw them but one at most (`orig`: origHolds);
  //   - else the record is not found: `changed` with no row (the card says so, no 保留我的: never another record's).
  // The rows near op's row read (the index), each with its bytes' hash; judged (judge() below).
  async function locate(entry, op) {
    const row = rowOf(entry, opNumber(op));
    const [from, count] = nearOf(row);
    const near = new Map();
    for (const each of await entry.index.read(from, count)) near.set(each.row, nearRow(each));
    return judge(entry, op, (place) => near.get(place) ?? null, from, from + count - 1);
  }
  // The row number op names (a column's: the header's, 0).
  const opNumber = (op) => (op.kind === "column" ? 0 : op.n);
  // The rows judge() reads round row `row`: [the first, how many] (the NEARBY above and below it, the window kept whole
  // at the file's start).
  const nearOf = (row) => [Math.max(0, row - NEARBY - 1), NEARBY * 2 + 3];
  // A row read ({ row, start, end, bytes, size, tail }) as judge() reads it: its hash taken once, when first asked for.
  function nearRow(read) {
    let made = null;
    return { ...read, get h() {
      made ??= read.size > ROW_MOST ? "cut" : hash(read.bytes);
      return made;
    } };
  }
  // Where op's record stands (locate() above), the rows from `low` to `high` round it as `at(place)` gives them (null: none
  // there, past the file's end). Rows alike (MF-14's review of its fixes, its #1, #3):
  //   - its bytes near and other bytes where it stood, both neighbours the page saw still round that place: the record
  //     changed in place (another program wrote another of its cells), or it moved and another came where it stood, its
  //     neighbours the same; changed in place when every row near of its bytes stands where the page saw one of them (op's
  //     `twins`: the numbers of the rows the page held of those bytes, its neighbours among them; a CSV's, its cells as the
  //     page saw them told, `orig`, which origHolds() holds the row to), else none told apart (a row of its bytes beside one
  //     of its neighbours there, tens of rows away, is never taken for it: the review's #1);
  //   - one row of its bytes beside a neighbour the page saw (moved: rows put in above it), while another row near of other
  //     bytes stands between both of them (moved and changed, the row of its bytes beside one of them another record alike):
  //     none told apart.
  function judge(entry, op, at, low, high) {
    const n = opNumber(op);
    const removing = op.kind === "delete";
    const row = rowOf(entry, n);
    const hashAt = (place) => at(place)?.h ?? null;
    const found = at(row);
    // The record cannot be found (gone, moved and changed, or one of rows alike): no row of another record offered for
    // the card (its 保留我的 would write the reader's words into that one).
    const lost = () => ({ changed: null, line: null });
    const h = typeof op.h === "string" ? op.h : "";
    if (typeof op.version === "string" && op.version === versionOf(entry) && found && found.h === h) return { found };
    const first = n === 0 ? 0 : header(entry);
    const fits = (each) => each && each.size <= ROW_MOST && (n === 0 ? each.row === 0 : each.row >= first);
    // One neighbour at least known and the same (none known: no word of where it stood); every one known the same (one at
    // least known: the last row's next is none); both known and the same.
    const beside = (place) => (known(op.prev) && hashAt(place - 1) === op.prev) || (known(op.next) && hashAt(place + 1) === op.next);
    const besideAll = (place) => (known(op.prev) || known(op.next)) && (!known(op.prev) || hashAt(place - 1) === op.prev) && (!known(op.next) || hashAt(place + 1) === op.next);
    const between = (place) => known(op.prev) && known(op.next) && hashAt(place - 1) === op.prev && hashAt(place + 1) === op.next;
    const rows = [];
    for (let place = low; place <= high; place++) {
      const each = at(place);
      if (each) rows.push(each);
    }
    // Bytes of one length alone can be those bytes: the others' never hashed (a sorted view's ten thousand rows judged at once).
    const size = found && found.size <= ROW_MOST && found.h === h ? found.size : null;
    const holding = h ? rows.filter((each) => fits(each) && (size === null || each.size === size) && each.h === h) : [];
    // Those bytes where it stood: the record, when no other row near holds them (its neighbours changed outside: N2), or
    // when every neighbour the page saw is still beside it (a run of rows alike, the file written elsewhere: R4c, R4d) for
    // a write into it (into which of records alike is no record's loss); a row taken out is not taken so (another program
    // taking out the same one of four alike, the reader's would take out a second: R5c), none told apart.
    const there = holding.find((each) => each.row === row);
    if (there && (holding.length === 1 || (!removing && besideAll(row)))) return { found: there };
    // A neighbour the page saw holding those very bytes where it saw it (the row above or below the reader's alike) is
    // that neighbour, no sign of a move; so is any row near the page held of those bytes where it holds them (`twins`).
    const seenThere = (each) => (each.row === row - 1 && op.prev === h) || (each.row === row + 1 && op.next === h);
    if (!there && holding.length && fits(found) && besideAll(row)) {
      const twins = new Set(Array.isArray(op.twins) ? op.twins.slice(0, TWINS_MOST) : []);
      const seen = (each) => seenThere(each) || twins.has(nOf(entry, each.row));
      if (!removing && (holding.every(seenThere) || (entry.format === "csv" && Array.isArray(op.orig) && holding.every(seen)))) return { inPlace: found };
      if (known(op.prev) && known(op.next)) return lost();
    }
    // Elsewhere (moved), or rows alike: the one beside a neighbour the page saw, when exactly one; a lone row of those
    // bytes beside none of them is another record alike (a blank todo row, a new row's {}: R3-1), never taken for it.
    const passing = holding.filter((each) => beside(each.row));
    if (passing.length === 1) {
      if (rows.some((each) => fits(each) && each.row !== passing[0].row && each.h !== h && between(each.row))) return lost();
      return { found: passing[0] };
    }
    if (passing.length > 1) return lost();
    // Those bytes near, beside none of the neighbours the page saw, and other bytes where it stood: the record moved (another
    // program swapped it with a row near, the one now where it stood another record, its cell the same: MF-14's fuzz), or a
    // record alike stands near while it changed (R3-1); which, none can tell: never taken as changed in place, nor moved.
    if (!there && holding.some((each) => !seenThere(each))) return lost();
    // Changed in place where it stood (every neighbour the page saw beside it: the row after the reader's slid into its
    // place, the one above unmoved, is not it, R4a, R4b), or moved and changed (both neighbours the page saw round one row
    // near, exactly one: R3-6): written only while what the edit changes is as the page saw it.
    if (fits(found) && besideAll(row)) return { inPlace: found };
    const moved = rows.filter((each) => fits(each) && each.row !== row && between(each.row));
    if (moved.length === 1) return { inPlace: moved[0] };
    return lost();
  }
  // A CSV's row changed in place (judge()'s `inPlace`): its cells as the page saw them (`orig`; none told: yes), all but the
  // ones written (`cols`) the same now, or all but one (another program wrote one cell of it: a status, a flag). Two or more
  // others changed: another record may stand there (one swapped in from past the rows near; rows alike: MF-14's review of
  // its fixes, its #3), never written.
  function origHolds(entry, found, orig, cols) {
    if (!Array.isArray(orig) || entry.format !== "csv") return true;
    let now;
    try {
      now = cellsOf(entry.decoder.decode(found.bytes).replace(/\r$/, ""), entry.dialect).cells;
    } catch {
      return false;
    }
    const written = new Set(cols);
    let other = 0;
    for (let col = 0; col < Math.max(now.length, orig.length); col++) {
      if (written.has(col)) continue;
      if ((now[col] ?? "") !== (typeof orig[col] === "string" ? orig[col] : "")) other++;
    }
    return other <= 1;
  }
  // A row's words as the conflict card shows the file's (a CSV's record, a JSONL's line), 2000 characters at most.
  function lineText(entry, bytes) {
    try {
      const text = entry.format === "csv" ? entry.decoder.decode(bytes) : new TextDecoder("utf-8").decode(bytes);
      return text.length > 2000 ? `${text.slice(0, 2000)}…` : text;
    } catch {
      return null;
    }
  }
  // Whether the keys on the way to a JSONL value are still those the edit names (`keys`, keysAt's; none named: yes).
  const keysHold = (tree, path, keys) => !Array.isArray(keys) || JSON.stringify(keysAt(tree, path)) === JSON.stringify(keys);
  // A row changed in place (locate's inPlace): what op changes is as the page saw it, so another program's write of the
  // row's other cells or values is kept and the edit written over it. A CSV's cell its words (`seen`; null: no such cell
  // then); a JSONL's value its keys and words, a key put in not there yet, a key renamed its keys.
  function seenHolds(entry, found, op) {
    if (op.seen === undefined) return false;
    let text;
    try {
      text = entry.format === "csv" ? entry.decoder.decode(found.bytes) : new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(found.bytes);
    } catch {
      return false;
    }
    if (entry.format === "csv") {
      if (op.kind !== "cell") return false;
      const now = cellsOf(text, entry.dialect).cells[op.col];
      return op.seen === null ? now === undefined || now === "" : now === op.seen;
    }
    if (op.kind !== "cell" && op.kind !== "key") return false;
    const read = parseJson(text);
    if (!read.value || !Array.isArray(op.path) || !keysHold(read.value, op.path, op.keys)) return false;
    if (op.kind === "key") return Array.isArray(op.keys);
    const node = nodeAt(read.value, op.path);
    if (typeof op.add === "string") return node?.[0] === "o" && !node[1].some(([key]) => key === op.add);
    return Boolean(node) && node[0] !== "o" && node[0] !== "a" && editWords(node) === op.seen;
  }

  // What op `op` makes of row `found`'s bytes: { to } (the row's new bytes), { same } (nothing to write) or { refused }.
  function rewrite(entry, found, op) {
    if (found.size > ROW_MOST) return { refused: "large" };
    let text = null;
    try {
      text = entry.format === "csv" ? entry.decoder.decode(found.bytes) : new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(found.bytes);
    } catch {
      return { refused: "bytes" }; // a JSONL line not UTF-8 is not written as words either: its bytes would not come back
    }
    const words = String(op.words ?? "");
    if (entry.format === "csv") {
      const back = encodeText(text, entry.encoding);
      if (!back || !back.equals(found.bytes)) return { refused: "bytes" }; // a byte that does not read: the row left as it is
      const { spans, loose } = cellsOf(text, entry.dialect, { spans: true });
      // A record whose quotes break RFC 4180 (one closed before something other than the delimiter, one inside an unquoted
      // cell): the rows the index finds after it hang on its quotes' count, which a write of it would change.
      if (oddQuotes(entry, text, spans, loose)) return { refused: "quoted" };
      let next;
      if (op.kind === "column") {
        const name = cellText(words, entry.dialect);
        if (name === null) return { refused: "quote" };
        next = `${text}${entry.dialect.delimiter.repeat(Math.max(0, entry.width - spans.length) + 1)}${name}`;
      } else if (op.kind === "cell") {
        const col = op.col;
        if (!Number.isInteger(col) || col < 0 || col >= 5000) return { refused: "body" };
        const span = spans[col];
        const made = cellText(words, entry.dialect, { quoted: Boolean(span?.quoted) });
        if (made === null) return { refused: "quote" };
        if (span) next = text.slice(0, span.start) + made + text.slice(span.end);
        else if (words === "") return { same: true };
        else next = `${text}${entry.dialect.delimiter.repeat(col - spans.length + 1)}${made}`;
      } else return { refused: "body" };
      if (next === text) return { same: true };
      next = lastRowText(entry, found, next);
      if (next === null) return { refused: "empty-end" };
      const to = encodeText(next, entry.encoding);
      if (to && to.length > ROW_MOST) return { refused: "large" }; // a row no edit, no 撤销 could take again (MF-14's review, its #3)
      return to ? { to } : { refused: "encoding" };
    }
    if (op.kind === "line") {
      if (/[\r\n]/.test(words)) return { refused: "line" };
      return words === text ? { same: true } : { to: Buffer.from(words, "utf8") };
    }
    const read = parseJson(text, { spans: true });
    if (!read.value) return { refused: "bad" };
    // A line that spells what is not ASCII as \u escapes (Python's json.dumps) has what is written spelt so too.
    const ascii = asciiStyle(text);
    const path = Array.isArray(op.path) ? op.path : [];
    if (path.length > 400 || !path.every((step) => Number.isInteger(step) && step >= 0)) return { refused: "body" };
    if (!keysHold(read.value, path, op.keys)) return { refused: "changed" };
    let start;
    let end;
    let made;
    if (op.kind === "cell" && typeof op.add === "string") {
      // A key the object has not: put after its last entry, with the separators its last entries are written with.
      const holder = nodeAt(read.value, path);
      const at = spanAt(read.spans, path);
      if (holder?.[0] !== "o" || !at) return { refused: "object" };
      const node = typedNode(words, null);
      if (node[0] === "s" && node[1] === "") return { same: true };
      const key = quoteJson(op.add, { ascii });
      const value = scalarText(node, { ascii });
      if (at.entries.length) {
        const last = at.entries.at(-1);
        const colon = text.slice(last.key[1], last.value.at[0]);
        const comma = at.entries.length > 1 ? text.slice(at.entries.at(-2).value.at[1], last.key[0]) : colon.endsWith(" ") ? ", " : ",";
        start = end = last.value.at[1];
        made = `${comma}${key}${colon}${value}`;
      } else {
        start = end = at.at[0] + 1;
        made = `${key}:${value}`;
      }
    } else if (op.kind === "cell") {
      const node = nodeAt(read.value, path);
      const at = spanAt(read.spans, path);
      if (!node || !at) return { refused: "body" };
      if (node[0] === "o" || node[0] === "a") return { refused: "value" };
      const raw = text.slice(at.at[0], at.at[1]);
      const typed = typedNode(words, node);
      // A string that stays a string: its characters that change alone, the others as the line spells them (Astra's review
      // of 2026-12-12, Medium 2: an escape such as \u0062 written as b); read as the same words, nothing to write. What it
      // makes read again below: that string at that place, else the whole value written as before.
      if (node[0] === "s" && typed[0] === "s") {
        if (typed[1] === node[1]) return { same: true };
        made = respelt(raw, typed[1], { ascii });
        const again = made === null ? null : parseJson(text.slice(0, at.at[0]) + made + text.slice(at.at[1])).value;
        if (!again || JSON.stringify(nodeAt(again, path)) !== JSON.stringify(typed)) made = null;
      }
      made ??= scalarText(typed, { ascii });
      if (made === raw) return { same: true };
      [start, end] = at.at;
    } else if (op.kind === "key") {
      const at = path.length ? spanAt(read.spans, path, { entry: true }) : null;
      if (!at) return { refused: "body" };
      const raw = text.slice(at.key[0], at.key[1]);
      // Its characters that change alone (Medium 2), as a string value's.
      let now = null;
      try {
        now = JSON.parse(raw);
      } catch {}
      if (now === words) return { same: true };
      made = respelt(raw, words, { ascii });
      let again = null;
      try {
        again = made === null ? null : JSON.parse(made);
      } catch {}
      if (again !== words) made = quoteJson(words, { ascii });
      if (made === raw) return { same: true };
      [start, end] = at.key;
    } else return { refused: "body" };
    const next = text.slice(0, start) + made + text.slice(end);
    if (!parseJson(next).value) return { refused: "bad" };
    const to = Buffer.from(next, "utf8");
    return to.length > ROW_MOST ? { refused: "large" } : { to };
  }
  // Whether the file ends with a line ending, or holds nothing past its BOM (rows put after its last: one after each; else
  // one before each, none after the last, as it was).
  async function endedOf(entry) {
    if (entry.size <= entry.bom) return true;
    const tail = await readRange(entry.file, entry.size - entry.cut.unit, entry.cut.unit);
    return isCode(entry, tail, 0, LF) || (entry.cut.eol === CR && isCode(entry, tail, 0, CR));
  }
  // Whether rows put after a CSV's last row `last` (the index built) would be read into it: the index reached the file's end
  // inside a quote (one never closed), or its quotes break RFC 4180 (decode()'s `odd`, `loose`). MF-14's review, its #6.
  function openEnd(entry, last) {
    if (entry.format !== "csv" || !entry.dialect.quote) return false;
    if (entry.index.open) return true;
    if (!last || last.size > ROW_MOST) return false;
    const text = entry.decoder.decode(last.bytes).replace(/\r$/, "");
    const { spans, loose } = cellsOf(text, entry.dialect, { spans: true });
    return oddQuotes(entry, text, spans, loose);
  }
  // A CSV row's new text as the file can hold it: the last row, no line ending after it, left empty (a file of one column)
  // written as an empty quoted cell where the dialect has a quote (its 0 bytes would be no row at all, the rows' count and
  // the journal's step wrong: MF-14's review, its #7), else null (`empty-end`); any other as it is.
  function lastRowText(entry, found, next) {
    if (next !== "" || found.end < entry.size || entry.format !== "csv") return next;
    return entry.dialect.quote ? entry.dialect.quote.repeat(2) : null;
  }
  // Whether a CSV record's quotes break RFC 4180 (decode() says so of a row, `odd`, and the page writes none of it).
  function oddQuotes(entry, text, spans, loose) {
    if (loose) return true;
    const { quote } = entry.dialect;
    return Boolean(quote) && spans.some((span) => !span.quoted && text.slice(span.start, span.end).includes(quote));
  }

  // Where an insert of the journal (撤销 of a row taken out) goes: after the row it followed (`before`, its bytes; null: it
  // was the first) and before the row that followed it (`after`; null: it was the last), found among the rows near where
  // it was; one place both say, else the one place either alone says; none or several: null.
  async function placeOf(entry, step) {
    const guess = step.row;
    const from = Math.max(0, guess - NEARBY - 1);
    const rows = await entry.index.read(from, NEARBY * 2 + 3);
    const count = entry.index.count;
    const bytesAt = (place) => (rows[place - from]?.row === place ? rows[place - from].bytes : null);
    const fitsBefore = (place) => (step.before === null ? place === header(entry) : place > 0 && Boolean(bytesAt(place - 1)?.equals(step.before)));
    const fitsAfter = (place) => (step.after === null ? place === count : Boolean(bytesAt(place)?.equals(step.after)));
    const places = [];
    for (let place = from; place <= Math.min(count, from + rows.length); place++) places.push(place);
    const both = places.filter((place) => fitsBefore(place) && fitsAfter(place));
    if (both.length === 1) return both[0];
    if (both.length > 1) return both.includes(guess) ? guess : null;
    const before = places.filter(fitsBefore);
    const after = places.filter(fitsAfter);
    if (before.length === 1 && !after.length) return before[0];
    if (after.length === 1 && !before.length) return after[0];
    return null;
  }

  // Where step `step` writes and what: { step, cut: { start, end, bytes }, known (the bytes the cut replaces, as read), at,
  // delta, rows (the index's edited()) or rewind ([row, offset]: the end read again) } or { refused }. A step: { type:
  // "replace", row, from, to } (from: the bytes the row must still hold), { type: "insert", row, to, eol?, before?, after? }
  // (before row `row`, or after the last; the journal's carries the line ending the row had and the rows beside it, by
  // which it finds its place again), { type: "remove", row, from }.
  async function cutOf(entry, step) {
    if (step.type === "batch") return batchCutsOf(entry, step); // a paste's undoing, its redoing
    if (step.type === "removeMany") return removeManyCuts(entry, step);
    if (step.type === "insertMany") return insertManyCuts(entry, step);
    if (step.type === "move") return moveCuts(entry, step);
    const { unit } = entry.cut;
    if (step.type === "insert") {
      if (!entry.index.done) await entry.index.run(); // where the rows are: a file read anew has no index yet
      if (step.before !== undefined) {
        const place = await placeOf(entry, step);
        if (place === null) return { refused: "moved-on" };
        step = { ...step, row: place };
      }
      const eol = step.eol ?? entry.eol;
      const count = entry.index.count;
      if (step.row < count) {
        const found = await readRow(entry, step.row);
        if (!found) return { refused: "missing" };
        const bytes = Buffer.concat([step.to, eol]);
        const plan = { step, cut: { start: found.start, end: found.start, bytes }, known: EMPTY, at: step.row, delta: bytes.length, rows: step.rows ?? 1 };
        return found.tail ? { ...plan, rewind: [step.row, found.start] } : plan;
      }
      if (step.row !== count) return { refused: "moved-on" };
      // After the last row: the file's last line ending kept as it was (one after the new row, or none); never after a last
      // row whose quotes are open (it would be read into that row: MF-14's review, its #6).
      const last = count > 0 ? await readRow(entry, count - 1) : null;
      if (openEnd(entry, last)) return { refused: "last-quoted", n: nOf(entry, count - 1) };
      const ended = await endedOf(entry);
      // A row of no bytes after a last line ending of none (a file of one column) would be no row: written as "" (lastRowText).
      if (!ended && entry.format === "csv" && !step.to.length) {
        const made = lastRowText(entry, { end: entry.size }, "");
        if (made === null) return { refused: "empty-end" };
        step = { ...step, to: encodeText(made, entry.encoding) };
      }
      const bytes = ended ? Buffer.concat([step.to, eol]) : Buffer.concat([eol, step.to]);
      return { step, cut: { start: entry.size, end: entry.size, bytes }, known: EMPTY, rewind: last ? [count - 1, last.start] : [0, entry.bom] };
    }
    // Rows taken out together (k rows put in, undone: `rows` k): their bytes from the first's start to the last's end, the
    // line endings between them in, the step's own.
    const k = step.type === "remove" ? step.rows ?? 1 : 1;
    let found;
    if (k > 1) {
      if (!entry.index.done) await entry.index.run(); // edited() moves rows the build has read alone
      const got = await entry.index.read(step.row, k);
      if (got.length !== k || got[0].row !== step.row) return { refused: "moved-on" };
      if (got.some((each) => each.size > ROW_MOST)) return { refused: "large" };
      const [first, last] = [got[0], got.at(-1)];
      const bytes = await readRange(entry.file, first.start, last.end - first.start);
      if (!bytes.equals(step.from)) return { refused: "moved-on" };
      found = { row: step.row, start: first.start, end: last.end, bytes, size: bytes.length, tail: last.tail };
    } else found = await readRow(entry, step.row);
    if (!found || found.size > ROW_MOST) return { refused: found ? "large" : "moved-on" };
    if (step.from && !found.bytes.equals(step.from)) return { refused: "moved-on" };
    if (step.type === "replace") return { step, cut: { start: found.start, end: found.end, bytes: step.to }, known: found.bytes, at: step.row, delta: step.to.length - (found.end - found.start), rows: 0, found };
    // A row taken out: its line ending and the rows beside it kept with it (the journal's undoing puts it back by them).
    const neighbour = async (place) => (place >= 0 ? (await readRow(entry, place))?.bytes ?? null : null);
    const beside = { before: step.row > 0 ? await neighbour(step.row - 1) : null, after: found.tail ? null : await neighbour(step.row + k) };
    if (!found.tail) {
      const after = await readRange(entry.file, found.end, 2 * unit);
      const length = isCode(entry, after, 0, CR) && isCode(entry, after, unit, LF) ? 2 * unit : unit;
      const eol = after.subarray(0, length);
      const plan = { step: { ...step, eol, ...beside }, cut: { start: found.start, end: found.end + length, bytes: EMPTY }, known: Buffer.concat([found.bytes, eol]), at: step.row, delta: -(found.end + length - found.start), rows: -k };
      // The row before the last one taken out: the end read again (it is the last now).
      return step.row + k + 1 >= entry.index.count ? { ...plan, rewind: [step.row, found.start] } : plan;
    }
    if (step.row === 0) return { step: { ...step, eol: entry.eol, ...beside }, cut: { start: found.start, end: found.end, bytes: EMPTY }, known: found.bytes, rewind: [0, found.start] };
    const before = await readRow(entry, step.row - 1);
    const eol = await readRange(entry.file, before.end, found.start - before.end);
    return { step: { ...step, eol, ...beside }, cut: { start: before.end, end: found.end, bytes: EMPTY }, known: Buffer.concat([eol, found.bytes]), rewind: [step.row - 1, before.start] };
  }

  // The journal: each step written keeps the step that undoes it, by an id the page holds (its Ctrl+Z, then its Ctrl+Shift+Z).
  // A row taken out comes back with its own line ending, after the row it followed (`before`, `after`). A paste's (MF-14):
  // { type: "batch", replaces: [{ row, from, to }] (in the order of their rows), tail: null | { put, row, block, rows, lead } }
  // (its rows put after the last: `block` the bytes the file ends with once they are, `rows` each one's bytes, `row` the
  // number of the first, `lead` the line ending before them, the file having ended with none; `put` false: taken away),
  // undone as one step: each row back to what it was, the rows put after the last taken away (and put again by 重做).
  // Rows taken out at several places (removeMany: each run of rows next to one another, `row` its first, `bytes` what was cut
  // of the file, `lead` the line ending before it rather than after it: the file's last rows) come back by insertMany, each
  // run where it stood among the rows left (`row` its place then: the rows of the runs before it not counted), and go again
  // by removeMany. A move's undoing moves the rows back (moveCuts below).
  const runsShifted = (runs, by) => {
    let gone = 0;
    return runs.map((run) => {
      const moved = { ...run, row: run.row + by * gone };
      gone += run.count;
      return moved;
    });
  };
  const inverse = (step) => (step.type === "batch" ? { type: "batch", replaces: step.replaces.map(({ row, from, to }) => ({ row, from: to, to: from })), tail: step.tail ? { ...step.tail, put: !step.tail.put } : null }
    : step.type === "replace" ? { type: "replace", row: step.row, from: step.to, to: step.from }
    : step.type === "insert" ? { type: "remove", row: step.row, from: step.to, ...(step.rows > 1 ? { rows: step.rows } : {}) }
    : step.type === "removeMany" ? { type: "insertMany", runs: runsShifted(step.runs, -1) }
    : step.type === "insertMany" ? { type: "removeMany", runs: runsShifted(step.runs, 1) }
    : step.type === "move" ? { type: "move", row: step.to < step.row ? step.to : step.to - step.count, count: step.count, to: step.to < step.row ? step.row + step.count : step.row, bytes: step.bytes, dest: step.after ?? null, after: step.dest ?? null }
    : { type: "insert", row: step.row, to: step.from, eol: step.eol, before: step.before ?? null, after: step.after ?? null, ...(step.rows > 1 ? { rows: step.rows } : {}) });
  const stepBytes = (step) => (step.type === "batch"
    ? step.replaces.reduce((sum, each) => sum + each.from.length + each.to.length, 0) + (step.tail ? 2 * step.tail.block.length : 0)
    : step.type === "removeMany" || step.type === "insertMany" ? step.runs.reduce((sum, run) => sum + run.bytes.length + 64, 0)
    : step.type === "move" ? step.bytes.length + 64
    : step.type === "rewrite" ? step.weight ?? 0
    : (step.from?.length ?? 0) + (step.to?.length ?? 0) + (step.before?.length ?? 0) + (step.after?.length ?? 0));
  function journal(entry, step) {
    entry.journal ??= new Map();
    entry.journalBytes ??= 0;
    const id = randomBytes(6).toString("hex");
    entry.journal.set(id, step);
    entry.journalBytes += stepBytes(step);
    while (entry.journal.size > JOURNAL_MOST || entry.journalBytes > JOURNAL_BYTES) {
      const [oldest, gone] = entry.journal.entries().next().value;
      entry.journal.delete(oldest);
      entry.journalBytes -= stepBytes(gone);
    }
    return id;
  }

  // A cell's row changed in place: each query's rows after it moved by its bytes, the row itself in or out of it as its
  // new bytes pass or not, a sort's order made again. A query still reading was stopped before the write (it goes).
  function patchQueries(entry, row, start, delta, bytes) {
    for (const [key, query] of entry.queries) {
      if (query.gen !== entry.gen || !query.done || query.refused) {
        query.stopped = true;
        entry.queries.delete(key);
        continue;
      }
      let low = 0;
      let high = query.rows.length;
      while (low < high) {
        const middle = (low + high) >> 1;
        if (query.rows[middle] < row) low = middle + 1;
        else high = middle;
      }
      const here = query.rows[low] === row;
      for (let at = here ? low + 1 : low; at < query.rows.length; at++) {
        query.starts[at] += delta;
        query.ends[at] += delta;
      }
      if (here) query.ends[low] += delta;
      if (query.offset > start) query.offset += delta;
      if (query.scanned > start) query.scanned += delta;
      if (row < header(entry)) continue; // a CSV's header renamed: no row of any query's, the rows after it moved alone
      const match = matchOf(entry, query, bytes);
      let changed = false;
      if (here && match === null) {
        query.rows.splice(low, 1);
        query.starts.splice(low, 1);
        query.ends.splice(low, 1);
        if (query.spec.sort) query.keys.splice(low, 1);
        changed = true;
      } else if (!here && match !== null && !query.capped) {
        query.rows.splice(low, 0, row);
        query.starts.splice(low, 0, start);
        query.ends.splice(low, 0, start + bytes.length);
        if (query.spec.sort) query.keys.splice(low, 0, match);
        changed = true;
      } else if (here && query.spec.sort && query.keys[low] !== match) {
        query.keys[low] = match;
        changed = true;
      }
      if (changed && query.spec.sort) query.order = orderOf(query);
    }
  }
  function dropQueries(entry) {
    for (const query of entry.queries.values()) query.stopped = true;
    entry.queries.clear();
  }
  // A paste's rows changed in place (`patches` [{ row, start, delta, bytes }] in the order of their rows: where each started,
  // how much longer it is, its new bytes): patchQueries() of them all in one pass over each query's rows (never once a row:
  // 10,000 rows of a query of a million), a sort's order made again once.
  function patchQueriesMany(entry, patches) {
    if (!patches.length) return;
    const first = header(entry);
    for (const [key, query] of entry.queries) {
      if (query.gen !== entry.gen || !query.done || query.refused) {
        query.stopped = true;
        entry.queries.delete(key);
        continue;
      }
      const sorted = Boolean(query.spec.sort);
      const rows = [];
      const starts = [];
      const ends = [];
      const keys = [];
      const keep = (row, start, end, sortKey) => {
        rows.push(row);
        starts.push(start);
        ends.push(end);
        if (sorted) keys.push(sortKey);
      };
      let at = 0;
      let shift = 0; // the deltas of the patched rows before
      let changed = false;
      for (const patch of patches) {
        while (at < query.rows.length && query.rows[at] < patch.row) {
          keep(query.rows[at], query.starts[at] + shift, query.ends[at] + shift, query.keys[at]);
          at++;
        }
        const here = query.rows[at] === patch.row;
        if (patch.row < first) {
          // A CSV's header: no row of any query's (the rows after it moved alone).
          if (here) keep(query.rows[at], query.starts[at] + shift, query.ends[at] + shift + patch.delta, query.keys[at]);
        } else {
          const match = matchOf(entry, query, patch.bytes);
          if (here) {
            if (match !== null) keep(patch.row, query.starts[at] + shift, query.ends[at] + shift + patch.delta, match);
            if (match === null || (sorted && query.keys[at] !== match)) changed = true;
          } else if (match !== null && !query.capped) {
            keep(patch.row, patch.start + shift, patch.start + shift + patch.bytes.length, match);
            changed = true;
          }
        }
        if (here) at++;
        shift += patch.delta;
      }
      for (; at < query.rows.length; at++) keep(query.rows[at], query.starts[at] + shift, query.ends[at] + shift, query.keys[at]);
      // Where it goes on reading (a file appended to later) moved by every row before it, each compared where it stood before
      // the write (never with the place an earlier row's delta already moved it to: MF-14's review, its #4).
      const [offset, scanned] = [query.offset, query.scanned];
      for (const patch of patches) {
        if (offset > patch.start) query.offset += patch.delta;
        if (scanned > patch.start) query.scanned += patch.delta;
      }
      query.rows = rows;
      query.starts = starts;
      query.ends = ends;
      if (sorted) query.keys = keys;
      if (changed && sorted) query.order = orderOf(query);
    }
  }

  // ---------- a paste (MF-14; docs/folders.md "Pasting a block") ----------
  // The bytes round `cuts` (in order) as a write's `around` names them: each cut and 2 units either side, those that touch
  // or overlap one region (a block of rows one after another: one), all read through one handle, those close together in
  // one read (readSpans). [{ low, high, bytes }].
  async function regionsOf(entry, cuts) {
    const margin = 2 * entry.cut.unit;
    const regions = [];
    for (const cut of cuts) {
      const low = Math.max(entry.bom, cut.start - margin);
      const high = Math.min(entry.size, cut.end + margin);
      const last = regions.at(-1);
      if (last && low <= last.high) last.high = Math.max(last.high, high);
      else regions.push({ low, high });
    }
    const handle = await fs.open(entry.file, "r");
    try {
      const read = await readSpans(handle, regions.map(({ low, high }) => ({ at: low, length: Math.max(0, high - low) })));
      regions.forEach((region, at) => (region.bytes = read[at]));
    } finally {
      await handle.close().catch(() => {});
    }
    return regions;
  }
  // The bytes of cut `cut` as regionsOf() read them (the region it lies in: the last one starting at or before it).
  function inRegion(regions, cut) {
    let low = 0;
    let high = regions.length - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (regions[middle].low <= cut.start) low = middle;
      else high = middle - 1;
    }
    const region = regions[low];
    return region ? region.bytes.subarray(cut.start - region.low, cut.end - region.low) : EMPTY;
  }
  // How far a write that copies the file has gone, told to its pages (their stream: "writing { done, total }", bytes of the
  // new file; data-view/paste.mjs shows it), at most every 150 ms, and the last.
  function writingOf(entry) {
    let last = 0;
    return ({ done, total }) => {
      const now = Date.now();
      if (done < total && now - last < 150) return;
      last = now;
      say(entry.docId, `writing ${JSON.stringify({ gen: entry.gen, done, total })}`);
    };
  }
  // Where row `row` stands in a query of the file (`queries`: those of this generation read whole; a sorted or filtered
  // view's rows are in the file's order, each with where it starts and ends): { query, at } or null.
  function placeIn(queries, row) {
    for (const query of queries) {
      let low = 0;
      let high = query.rows.length;
      while (low < high) {
        const middle = (low + high) >> 1;
        if (query.rows[middle] < row) low = middle + 1;
        else high = middle;
      }
      if (query.rows[low] === row) return { query, at: low };
    }
    return null;
  }
  // Rows `wanted` (their numbers, ascending, none twice) and the rows beside each: Map(row -> { row, start, end, bytes, size,
  // tail, h } (a wanted row: its bytes, ROW_MOST of them at most, the hash `h` of them) | { row, size, h } (a row beside
  // alone)), or null when the wanted rows' bytes come to more than `most` (counted as they are read, the reading stopped
  // there). All through one handle (MF-14's review, its #1, #2, #11): a row a query of the file holds (a sorted or filtered
  // view's, which knows where each of its rows starts and ends) read where it stands, the rows beside it not (a view's
  // neighbours are none the page knows); the rest a run of rows near one another (PASTE_RUN_GAP apart at most) at a time, one
  // walk from the index's checkpoint before it, PASTE_CHUNK at a time, the rows between them passed over (never copied,
  // never hashed: a run's every row copied held a filtered view's whole span in memory; each run's own open and 256 KB read
  // took a sorted view's 10,000 rows seconds).
  async function rowsNear(entry, wanted, most) {
    const got = new Map();
    let bytes = 0;
    const handle = await fs.open(entry.file, "r");
    try {
      const queries = [...entry.queries.values()].filter((query) => query.gen === entry.gen && query.done && !query.refused && query.rows.length);
      const rest = [];
      const placed = [];
      for (const row of wanted) {
        const place = queries.length ? placeIn(queries, row) : null;
        if (!place) {
          rest.push(row);
          continue;
        }
        const { query, at } = place;
        const [start, end] = [query.starts[at], query.ends[at]];
        bytes += end - start;
        if (bytes > most) return null;
        placed.push({ row, start, end });
      }
      // In the file's order, those close together in one read (readSpans): a sorted view's ten thousand rows, a few reads.
      placed.sort((a, b) => a.start - b.start);
      const read = await readSpans(handle, placed.map(({ start, end }) => ({ at: start, length: Math.min(end - start, ROW_MOST) })));
      placed.forEach(({ row, start, end }, at) => {
        const own = read[at];
        got.set(row, { row, start, end, bytes: own, size: end - start, tail: end >= entry.size, h: end - start > ROW_MOST ? "cut" : hash(own) });
      });
      const need = new Set(rest);
      for (let at = 0; at < rest.length;) {
        const first = Math.max(0, rest[at] - 1);
        let last = rest[at] + 1;
        let end = at + 1;
        while (end < rest.length && rest[end] - 1 <= last + PASTE_RUN_GAP) last = rest[end++] + 1;
        const [row, offset] = entry.index.checkpoint(first);
        let over = false;
        await walk(entry.file, {
          handle, offset, row, cut: entry.cut, chunk: PASTE_CHUNK,
          visit: (each, start, stop, made, facts) => {
            if (each < first) return true;
            const wantedRow = need.has(each);
            if (wantedRow || (!got.has(each) && (need.has(each - 1) || need.has(each + 1)))) {
              const h = facts.size > ROW_MOST ? "cut" : hash(made);
              if (!wantedRow) got.set(each, { row: each, size: facts.size, h });
              else {
                bytes += facts.size;
                if (bytes > most) {
                  over = true;
                  return false;
                }
                got.set(each, { row: each, start, end: stop, bytes: Buffer.from(made), size: facts.size, tail: facts.tail, h });
              }
            }
            return each < last;
          },
        });
        if (over) return null;
        at = end;
      }
      return got;
    } finally {
      await handle.close().catch(() => {});
    }
  }
  // A pasted cell's words as the file writes them (`quoted`: the cell was): { cell, bytes } or { reason } (`quote`: a
  // delimiter or a line break where the dialect has no quote; `encoding`: a character the file's encoding has no bytes for).
  function pastedCell(entry, words, quoted = false) {
    const cell = cellText(words, entry.dialect, { quoted });
    if (cell === null) return { reason: "quote" };
    const bytes = encodeText(cell, entry.encoding);
    return bytes ? { cell, bytes } : { reason: "encoding" };
  }
  // Bytes `bytes` `count` times over (a delimiter's: the empty cells of a row put after the last).
  const repeated = (bytes, count) => (count > 0 ? Buffer.alloc(bytes.length * count, bytes) : EMPTY);
  // What a paste's cells `cells` ([{ col, words }], none twice) make of a CSV's row `found`: { to } (its new bytes, every
  // cell put in: one past the row's last by the delimiters before it, those of no words past the last left out), { same },
  // or { failed: [{ col, reason }] } (rewrite()'s reasons, each cell its own: `quote`, `encoding`; the row's: `large` (as it
  // was, or as it would be: MF-14's review, its #3), `bytes`, `quoted`, `empty-end`). `added`: how many bytes longer the row
  // becomes (none when shorter: "新增 4 MiB" counts what the file grows by, the delimiters that reach a cell past the row's
  // last too: the review's #5).
  function rewriteCells(entry, found, cells) {
    const all = (reason) => ({ failed: cells.map(({ col }) => ({ col, reason })) });
    if (found.size > ROW_MOST) return all("large");
    const text = entry.decoder.decode(found.bytes);
    const back = encodeText(text, entry.encoding);
    if (!back || !back.equals(found.bytes)) return all("bytes");
    const { spans, loose } = cellsOf(text, entry.dialect, { spans: true });
    if (oddQuotes(entry, text, spans, loose)) return all("quoted");
    const failed = [];
    const made = new Map();
    for (const { col, words } of cells) {
      const one = pastedCell(entry, words, Boolean(spans[col]?.quoted));
      if (one.reason) failed.push({ col, reason: one.reason });
      else made.set(col, one.cell);
    }
    if (failed.length) return { failed };
    // Past the row's last cell: the delimiters up to the last one of words, each one between of the paste's own (or none).
    const past = [...made.keys()].filter((col) => col >= spans.length && made.get(col) !== "");
    let next = text;
    if (past.length) {
      const furthest = Math.max(...past);
      for (let col = spans.length; col <= furthest; col++) next += `${entry.dialect.delimiter}${made.get(col) ?? ""}`;
    }
    // Inside it: from the last cell to the first (each one's place as the row read).
    for (const col of [...made.keys()].filter((each) => each < spans.length).sort((a, b) => b - a)) {
      const span = spans[col];
      next = next.slice(0, span.start) + made.get(col) + next.slice(span.end);
    }
    if (next === text) return { same: true, added: 0 };
    next = lastRowText(entry, found, next);
    if (next === null) return all("empty-end");
    const to = encodeText(next, entry.encoding);
    if (!to) return all("encoding");
    if (to.length > ROW_MOST) return all("large");
    return { to, added: Math.max(0, to.length - found.bytes.length) };
  }
  // The rows a batch step names (its undoing, its redoing), as edit() reads a row: where the step says each starts when no
  // write and no new reading of the file came since it was kept (`mark`: the generation and the count of writes then; a
  // logger's lines appended since move none), each read through one handle from there to its line ending and held to the
  // bytes the step says it holds (MF-14's review, its #11: no row looked for by its number again); else (or any of them not
  // so) by their numbers, rowsNear().
  async function stepRows(entry, step) {
    const replaces = step.replaces;
    if (step.mark && step.mark.gen === entry.gen && step.mark.writes === entry.writes && replaces.every((each) => Number.isInteger(each.start))) {
      const got = new Map();
      const handle = await fs.open(entry.file, "r");
      try {
        // Each row's bytes and its line ending (a CR and an LF at most), those close together in one read (readSpans).
        const unit = entry.cut.unit;
        const read = await readSpans(handle, replaces.map((each) => ({ at: each.start, length: each.from.length + 2 * unit })));
        for (const [at, each] of replaces.entries()) {
          const bytes = read[at];
          const limit = bytes.length - (bytes.length % unit);
          // Where the rule ends the row from its start (no quote open there: a row starts there); none in what was read: the
          // file's last row, no line ending after it, read to the file's end.
          const end = entry.cut.endOf(bytes, 0, limit, { inQuote: false });
          const stop = end >= 0 ? entry.cut.content(bytes, 0, end) : limit;
          const tail = end < 0;
          if ((tail && each.start + limit !== entry.size) || stop !== each.from.length || !bytes.subarray(0, stop).equals(each.from)) {
            got.clear();
            break;
          }
          const own = Buffer.from(bytes.subarray(0, stop));
          got.set(each.row, { row: each.row, start: each.start, end: each.start + stop, bytes: own, size: stop, tail, h: hash(own) });
        }
      } finally {
        await handle.close().catch(() => {});
      }
      if (got.size === replaces.length) return got;
    }
    if (replaces.length && !entry.index.done) await entry.index.run(); // where its rows are: a file read anew has no index yet
    return (await rowsNear(entry, replaces.map(({ row }) => row), Infinity)) ?? new Map();
  }
  // Where batch step `step` writes (a paste, its undoing, its redoing): { step, cuts, knowns (the bytes each cut replaces,
  // as read), changes (the index's editedMany), patches (the queries'), starts (where each of its rows starts once written:
  // the step that undoes it reads them there), rewind (the file's end read again: rows put after the last or taken away) }
  // or { refused: "moved-on" } (a row no longer what the step left it, the file's end moved on), `large` (a row now longer
  // than ROW_MOST, which a step cannot hold to its bytes: MF-14's review, its #3). `found`: the rows as a paste read them
  // (Map row -> row), else read here. `taking`: the rows put after the last taken back out by their bytes alone (a paste whose
  // rows did not read back as rows: their count is the wrong one).
  async function batchCutsOf(entry, step, found = null, { taking = false } = {}) {
    const { tail } = step;
    if (tail && !entry.index.done) await entry.index.run(); // where the last row is
    const rows = found ?? (await stepRows(entry, step));
    const cuts = [];
    const knowns = [];
    const changes = [];
    const patches = [];
    const starts = [];
    let shift = 0;
    for (const each of step.replaces) {
      const at = rows.get(each.row);
      if (at && at.size > ROW_MOST) return { refused: "large" };
      if (!at?.bytes || !at.bytes.equals(each.from)) return { refused: "moved-on" };
      const delta = each.to.length - at.bytes.length;
      cuts.push({ start: at.start, end: at.end, bytes: each.to });
      knowns.push(at.bytes);
      changes.push({ row: each.row, delta });
      patches.push({ row: each.row, start: at.start, delta, bytes: each.to });
      starts.push(at.start + shift);
      shift += delta;
    }
    let rewind = null;
    if (tail) {
      const count = entry.index.count;
      // The last row before the paste's (its start in the file as the write leaves it: moved by the rows before it written).
      const lastRow = tail.row - 1;
      const shifted = (start) => start + changes.reduce((sum, change) => sum + (change.row < lastRow ? change.delta : 0), 0);
      const last = lastRow >= 0 ? (rows.get(lastRow)?.bytes ? rows.get(lastRow) : await readRow(entry, lastRow)) : null;
      if (lastRow >= 0 && !last) return { refused: "moved-on" };
      rewind = last ? [lastRow, shifted(last.start)] : [0, entry.bom];
      if (tail.put) {
        if (count !== tail.row) return { refused: "moved-on" };
        if ((await endedOf(entry)) === Boolean(tail.lead)) return { refused: "moved-on" };
        if (openEnd(entry, last)) return { refused: "last-quoted", n: nOf(entry, lastRow) };
        cuts.push({ start: entry.size, end: entry.size, bytes: tail.block });
        knowns.push(EMPTY);
      } else {
        if ((!taking && count !== tail.row + tail.rows.length) || entry.size - tail.block.length < entry.bom) return { refused: "moved-on" };
        const end = await readRange(entry.file, entry.size - tail.block.length, tail.block.length);
        if (!end.equals(tail.block)) return { refused: "moved-on" };
        cuts.push({ start: entry.size - tail.block.length, end: entry.size, bytes: EMPTY });
        knowns.push(tail.block);
      }
      if (cuts.length > 1 && cuts.at(-1).start < cuts.at(-2).end) return { refused: "moved-on" };
    }
    return { step, cuts, knowns, changes, patches, starts, rewind };
  }

  // Where the records of a paste's rows `list` stand that the quick look did not find (judge() each, as locate() would): the
  // rows round them read in runs (windows that meet or lie PASTE_RUN_GAP rows apart at most), one walk of a run from the
  // index's checkpoint before it, through one handle, PASTE_CHUNK at a time; the rows a window needs kept while the walk
  // passes it, never a run's whole (a sorted view's ten thousand rows on a file another program wrote since the page read it
  // took eleven seconds read 131 rows at a time each: the review of MF-14's fixes, its #4). Map(a row of the paste -> judge()'s).
  async function locateMany(entry, list) {
    const out = new Map();
    const items = list.map((each) => {
      const [from, count] = nearOf(rowOf(entry, each.n));
      return { each, from, to: from + count - 1 };
    }).sort((a, b) => a.from - b.from);
    const handle = await fs.open(entry.file, "r");
    try {
      for (let at = 0; at < items.length;) {
        let end = at + 1;
        let to = items[at].to;
        while (end < items.length && items[end].from <= to + PASTE_RUN_GAP) to = Math.max(to, items[end++].to);
        const run = items.slice(at, end);
        const kept = new Map(); // row -> nearRow(): those the windows not judged yet reach
        let next = 0;
        // Each window the walk has passed the end of (`reached`; Infinity: the file's end) judged, the rows no window left
        // needs let go.
        const judgeTo = (reached) => {
          while (next < run.length && run[next].to <= reached) {
            const item = run[next++];
            out.set(item.each, judge(entry, item.each, (place) => kept.get(place) ?? null, item.from, item.to));
            const keep = next < run.length ? run[next].from : Infinity;
            for (const place of kept.keys()) {
              if (place >= keep) break;
              kept.delete(place);
            }
          }
        };
        const first = run[0].from;
        const [row, offset] = entry.index.checkpoint(first);
        await walk(entry.file, {
          handle, offset, row, cut: entry.cut, chunk: PASTE_CHUNK,
          visit: (place, start, stop, made, facts) => {
            if (place < first) return true;
            kept.set(place, nearRow({ row: place, start, end: stop, size: facts.size, tail: facts.tail, bytes: facts.size <= ROW_MOST && made ? Buffer.from(made) : null }));
            judgeTo(place);
            return place < to;
          },
        });
        judgeTo(Infinity);
        at = end;
      }
    } finally {
      await handle.close().catch(() => {});
    }
    return out;
  }

  // The paste of body `body` (paste() below) on `entry`: every cell checked first (its row found as edit() finds one, its
  // words written as the file can: its encoding, its quotes), the limits; any cell that cannot be written, none is (the
  // answer names each, and why). Else one splice of all its rows (and its rows put after the last), one step of the journal.
  async function pasteNow(entry, body) {
    const op = body?.op;
    if (!op || op.kind !== "paste" || !Array.isArray(op.rows) || op.rows.length > PASTE_CELLS) return { ok: false, reason: "body" };
    // A JSONL's (T4 U7): each row's values by their top-level keys ({ key, words, seen }), no rows after the last.
    const csv = entry.format === "csv";
    if (!csv && op.append !== undefined && op.append !== null) return { ok: false, reason: "body" };
    const given = [];
    let count = 0;
    const seenRows = new Set();
    for (const row of op.rows) {
      const n = row?.n;
      if (!Number.isInteger(n) || n < 1 || seenRows.has(n) || !Array.isArray(row.cells) || !row.cells.length) return { ok: false, reason: "body" };
      seenRows.add(n);
      const cols = new Set();
      const cells = [];
      for (const cell of row.cells) {
        const col = csv ? cell?.col : cell?.key;
        const fine = csv ? Number.isInteger(col) && col >= 0 && col < 5000 : typeof col === "string" && col.length <= 300;
        if (!fine || cols.has(col) || typeof cell.words !== "string") return { ok: false, reason: "body" };
        if (cell.seen !== undefined && cell.seen !== null && typeof cell.seen !== "string") return { ok: false, reason: "body" };
        cols.add(col);
        cells.push(csv ? { col, words: cell.words, seen: cell.seen } : { key: col, col, words: cell.words, seen: cell.seen });
      }
      count += cells.length;
      const text = (value) => (typeof value === "string" ? value : "");
      // The rows of its bytes the page held near it, its cells as the page saw them (judge()'s twins, origHolds()).
      const twins = Array.isArray(row.twins) ? row.twins.filter(Number.isInteger).slice(0, TWINS_MOST) : null;
      const orig = Array.isArray(row.orig) && row.orig.length <= 5000 && row.orig.every((each) => typeof each === "string") ? row.orig : null;
      given.push({ n, h: text(row.h), prev: text(row.prev), next: text(row.next), version: typeof row.version === "string" ? row.version : null, twins, orig, cells });
    }
    // Rows after the last: { after: { n, h } (the last row the page knew; null: none), col (the column of the block's
    // first), rows: [[words]] }.
    const append = op.append ?? null;
    if (append !== null) {
      const fine = typeof append === "object" && Number.isInteger(append.col) && append.col >= 0 && append.col < 5000 && Array.isArray(append.rows) && append.rows.length > 0
        && append.rows.every((words) => Array.isArray(words) && words.length > 0 && append.col + words.length <= 5000 && words.every((each) => typeof each === "string"))
        && (append.after === null || (typeof append.after === "object" && Number.isInteger(append.after.n) && typeof append.after.h === "string"));
      if (!fine) return { ok: false, reason: "body" };
      for (const words of append.rows) count += words.length;
    }
    if (!given.length && !append) return { ok: false, reason: "body" };
    if (count > PASTE_CELLS) return { ok: false, reason: "many", count };
    given.sort((a, b) => a.n - b.n);
    const plan = await change(entry, async () => {
      // A CSV read anew under another dialect since the page read it: its rows are others now.
      if (Number.isInteger(op.gen) && entry.dialects.get(op.gen) !== entry.dialects.get(entry.gen)) return { refused: "changed" };
      // A file being appended to takes one row's bytes of the same length alone (spliceFile: several cuts HELD, MF-14's
      // review, its #0): said before any row is looked for.
      if (live(entry) && given.length + (append ? 1 : 0) > 1) return { refused: "held" };
      // Its rows past what the index has read (a file read anew a moment ago has none): the index built first, so that each
      // row is found from the checkpoint before it, never from the file's start (MF-14's review, its #1).
      if (given.length && !entry.index.done && rowOf(entry, given.at(-1).n) >= entry.index.count) await entry.index.run();
      const failed = [];
      // Each row where the file holds it now: the one at its number holding the bytes the page saw, the file as the page
      // knew it (or no row moved since: `steady`) or every neighbour it saw beside it; else edit()'s locate() (moved, changed in place).
      const near = await rowsNear(entry, given.map(({ n }) => rowOf(entry, n)), PASTE_ROWS_BYTES);
      if (!near) return { refused: "rows" };
      const hashAt = (place) => near.get(place)?.h ?? null;
      const besideAll = (place, each) => (known(each.prev) || known(each.next)) && (!known(each.prev) || hashAt(place - 1) === each.prev) && (!known(each.next) || hashAt(place + 1) === each.next);
      const rows = new Map(near);
      const targets = [];
      const taken = new Set();
      // The quick look: the row at its number; the rest judged at once (locateMany()).
      const quick = new Map();
      const stale = [];
      for (const each of given) {
        const place = rowOf(entry, each.n);
        const there = near.get(place);
        if (there?.bytes && there.size <= ROW_MOST && place >= header(entry) && each.h && there.h === each.h && (each.version === versionOf(entry) || entry.steady.has(each.version) || besideAll(place, each))) quick.set(each, there);
        else stale.push(each);
      }
      const judged = stale.length ? await locateMany(entry, stale) : new Map();
      for (const each of given) {
        let row = quick.get(each) ?? null;
        if (!row) {
          const where = judged.get(each) ?? { changed: null };
          row = where.found ?? null;
          if (!row && where.inPlace) {
            // Changed in place: written while every cell the paste writes is as the page saw it (among rows alike, its other
            // cells too but one at most).
            const now = (() => {
              try {
                if (csv) return cellsOf(entry.decoder.decode(where.inPlace.bytes), entry.dialect).cells;
                // A JSONL's values by key, as its edit says one (editWords; an object or an array: none to compare).
                const tree = lineOf(strict.decode(where.inPlace.bytes)).value;
                if (tree?.[0] !== "o") return null;
                const values = {};
                for (const [key, node] of tree[1]) values[key] = key in values ? undefined : node[0] === "o" || node[0] === "a" ? undefined : editWords(node);
                return values;
              } catch {
                return null;
              }
            })();
            const moved = !now || !origHolds(entry, where.inPlace, each.orig, each.cells.map(({ col }) => col)) ? each.cells
              : each.cells.filter(({ col, seen }) => (seen === undefined ? true : seen === null ? !(now[col] === undefined || now[col] === "") : now[col] !== seen));
            if (moved.length) for (const { col } of moved) failed.push({ n: each.n, ...(csv ? { col } : { key: col }), reason: "changed" });
            else row = where.inPlace;
          } else if (!row) for (const { col } of each.cells) failed.push({ n: each.n, ...(csv ? { col } : { key: col }), reason: "changed" });
        }
        if (!row) continue;
        if (taken.has(row.row)) {
          for (const { col } of each.cells) failed.push({ n: each.n, ...(csv ? { col } : { key: col }), reason: "changed" });
          continue;
        }
        taken.add(row.row);
        rows.set(row.row, { ...row, h: row.h ?? hash(row.bytes) });
        targets.push({ each, row });
      }
      // What each row becomes.
      let added = 0;
      const replaces = [];
      for (const { each, row } of targets) {
        const made = csv ? rewriteCells(entry, row, each.cells) : rewriteKeys(entry, row, each.cells);
        if (made.failed) {
          for (const { col, key, reason } of made.failed) failed.push({ n: each.n, ...(csv ? { col } : { key }), reason });
          continue;
        }
        added += made.added;
        // `asked`: the number the page named it by (its answer says it: the page's next edits of the record carried on by it).
        if (made.to) replaces.push({ row: row.row, from: Buffer.from(row.bytes), to: made.to, asked: each.n });
      }
      // The rows put after the last: each as wide as the header (none: as the file's last row), the block's right edge at
      // least (MF-14's review, its #12: never the widest row ever seen, a row of odd quotes read as one with the rows after
      // it among them), its cells before and after the block's empty.
      let tail = null;
      if (append) {
        if (!entry.index.done) await entry.index.run();
        const total = entry.index.count;
        const lastRow = total - 1;
        const last = lastRow >= 0 ? await readRow(entry, lastRow) : null;
        const fits = append.after === null ? lastRow < header(entry) : lastRow >= header(entry) && Boolean(last) && nOf(entry, lastRow) === append.after.n && last.size <= ROW_MOST && hash(last.bytes) === append.after.h;
        if (!fits) return { refused: "end" };
        // Never after a last row (the header too) whose quotes are open or break RFC 4180: the new rows would be read into it.
        if (openEnd(entry, last)) return { refused: "last-quoted", n: nOf(entry, lastRow) };
        const base = header(entry) ? entry.headerCells.length : last && last.size <= ROW_MOST ? cellsOf(entry.decoder.decode(last.bytes).replace(/\r$/, ""), entry.dialect).cells.length : 1;
        const widthOf = (words) => Math.max(base, append.col + words.length, 1);
        const delimiter = encodeText(entry.dialect.delimiter, entry.encoding);
        const unit = entry.cut.unit === 2 ? 2 : 1;
        // How large before anything is spelt (the delimiters of the empty cells, the line endings, the words' least bytes):
        // past PASTE_BYTES refused at once (a wide file's 10,000 rows held the server's one thread for seconds first).
        let least = added;
        for (const words of append.rows) least += (widthOf(words) - 1) * delimiter.length + entry.eol.length + words.reduce((sum, each) => sum + each.length * unit, 0);
        if (least > PASTE_BYTES) return { refused: "much", added: least };
        const ends = await endedOf(entry);
        const made = [];
        append.rows.forEach((words, index) => {
          const n = nOf(entry, total + index);
          const width = widthOf(words);
          const pieces = [repeated(delimiter, append.col)];
          let fine = true;
          words.forEach((each, at) => {
            const one = pastedCell(entry, each);
            if (one.reason) {
              failed.push({ n, col: append.col + at, reason: one.reason });
              fine = false;
            } else pieces.push(at ? delimiter : EMPTY, one.bytes);
          });
          if (!fine) return;
          pieces.push(repeated(delimiter, width - append.col - words.length));
          let bytes = Buffer.concat(pieces);
          if (!bytes.length && !ends && index === append.rows.length - 1) {
            // The last of them empty, no line ending after it (a file of one column): "" (lastRowText), or not written.
            const said = lastRowText(entry, { end: entry.size }, "");
            if (said === null) return void failed.push({ n, col: append.col, reason: "empty-end" });
            bytes = encodeText(said, entry.encoding);
          }
          if (bytes.length > ROW_MOST) return void words.forEach((_, at) => failed.push({ n, col: append.col + at, reason: "large" }));
          made.push(bytes);
        });
        if (made.length === append.rows.length) {
          // The file's last line ending kept as it was: one after each new row, or (none after its last) one before each.
          const parts = [];
          for (const bytes of made) parts.push(...(ends ? [bytes, entry.eol] : [entry.eol, bytes]));
          const block = Buffer.concat(parts);
          added += block.length;
          tail = { put: true, row: total, block, rows: made, lead: !ends };
        }
      }
      if (failed.length) return { refused: "cells", cells: failed };
      if (added > PASTE_BYTES) return { refused: "much", added };
      const step = { type: "batch", replaces: replaces.sort((a, b) => a.row - b.row), tail };
      if (stepBytes(step) > PASTE_ROWS_BYTES) return { refused: "rows" };
      if (!replaces.length && !tail) return { same: true };
      return batchCutsOf(entry, step, rows);
    });
    if (plan.refused) return { ok: false, reason: plan.refused, ...(plan.range ? { range: plan.range } : {}), ...(plan.cells ? { cells: plan.cells.slice(0, PASTE_CELLS) } : {}), ...(plan.added !== undefined ? { added: plan.added } : {}), ...(plan.n !== undefined ? { n: plan.n } : {}) };
    if (plan.same) return { ok: true, same: true, gen: entry.gen, version: versionOf(entry), total: shownTotal(entry), size: entry.size, done: entry.index.done, ...columnsOf(entry) };
    // Its rows put after the last read back as that many rows (the index read the end again): else (a quote of the file's
    // that the checks before did not see) taken back out at once, the whole paste, nothing of it left (MF-14's review, its #6, #7).
    const { tail } = plan.step;
    if (tail?.put && !plan.foreign && entry.index.done && entry.index.count !== tail.row + tail.rows.length) {
      logger.warn?.(`[gallery] ${entry.file}: a paste's ${tail.rows.length} rows read back as ${entry.index.count - tail.row}: taken back out`);
      const back = { ...inverse(plan.step), mark: plan.mark };
      back.replaces = back.replaces.map((each, at) => ({ ...each, start: plan.starts[at] }));
      const undone = await change(entry, () => batchCutsOf(entry, back, null, { taking: true }));
      if (!undone.refused) return { ok: false, reason: "tail" };
      // Not to be taken back out (the file changed again meanwhile): never answered as written, no step kept to undo it.
      logger.warn?.(`[gallery] ${entry.file}: a paste's rows put after the last could not be taken back out (${undone.refused})`);
      return { ok: false, reason: "tail-left" };
    }
    return written(entry, plan);
  }

  // What write `plan` changed of the rows, as a calculation counts them (./folder-calc.mjs wrote): rows written where they stand
  // (a cell's, a paste's: what each held and holds, where it starts and how much longer it is), or the rows taken out and put
  // in (a row put in, taken out, several, a paste's rows after the last, moved: none), each of a block's rows cut by the
  // file's rule (null when they do not come to the count the step says: each calculation read again).
  function calcChange(entry, plan) {
    const { step } = plan;
    if (step.type === "replace" && !plan.cuts) return { rows: [{ row: step.row, start: plan.cut.start, delta: plan.delta, from: plan.known, to: step.to }] };
    if (step.type === "batch" && !step.tail) return { rows: step.replaces.map(({ row, from, to }, at) => ({ row, start: plan.patches[at].start, delta: plan.patches[at].delta, from, to })) };
    // A CSV's header row moved, put in or taken out (the rows the header is): each calculation read again.
    const skip = header(entry);
    if (skip) {
      const first = step.type === "batch" ? step.replaces[0]?.row ?? Infinity : step.type === "move" ? Math.min(step.row, step.to) : step.runs ? Math.min(...step.runs.map((run) => run.row)) : step.row;
      if (first < skip) return null;
    }
    const out = [];
    const put = [];
    const rowsOf = (bytes, count, lead = false) => {
      const found = rowsIn(entry, bytes, count, lead);
      if (!found) throw new Error("rows");
      return found;
    };
    try {
      if (step.type === "batch") {
        for (const { from, to } of step.replaces) out.push(from), put.push(to);
        (step.tail.put ? put : out).push(...step.tail.rows);
      } else if (step.type === "insert") put.push(...rowsOf(step.to, step.rows ?? 1));
      else if (step.type === "remove") {
        if (!step.from) return null;
        out.push(...rowsOf(step.from, step.rows ?? 1));
      }
      else if (step.type === "removeMany") for (const run of step.runs) out.push(...rowsOf(run.bytes, run.count, run.lead));
      else if (step.type === "insertMany") for (const run of step.runs) put.push(...rowsOf(run.bytes, run.count, run.lead));
      else if (step.type !== "move") return null;
    } catch {
      return null;
    }
    return { out, in: put };
  }
  // The rows of block `bytes` (a step's: rows and the line endings between them, `lead` one before them), cut by the file's
  // rule (a line break in a quoted cell its cell's), `count` of them, or null when they come to another count.
  function rowsIn(entry, bytes, count, lead = false) {
    const rows = [];
    const state = { inQuote: false };
    let from = 0;
    for (;;) {
      const end = entry.cut.endOf(bytes, from, bytes.length, state);
      if (end < 0) break;
      rows.push(bytes.subarray(from, entry.cut.content(bytes, from, end)));
      from = end + entry.cut.unit;
    }
    if (from < bytes.length || rows.length + (lead ? 0 : 1) === count) rows.push(bytes.subarray(from));
    if (lead) rows.shift();
    return rows.length === count ? rows : null;
  }

  // One write: the entry made the file as it is (another program's write taken first), `make()` says what to write
  // (cutOf's plan, or an answer with nothing to write), the bytes around the cut read and held to what the plan read of
  // them, the index halted, the splice (the store checks those bytes again before the copy and before the rename, and the
  // size and time), then the entry, its index and its queries moved by it. A file changed under the write (the store refused
  // it): taken in, and tried again, twice. A file another program holds (Excel keeps a CSV it has open so): `locked`.
  async function change(entry, make) {
    for (let attempt = 0; attempt < 3; attempt++) {
      // Read where the file is now (renamed or moved since the entry was made: by its id, as the DocumentService writes it,
      // so that what is read and what is written are one file: the review's L3).
      const where = fileOf(entry.docId);
      if (where && where !== entry.file) entry.file = where;
      const stat = await fs.stat(entry.file).catch(() => null);
      if (!stat?.isFile()) return { refused: "missing" };
      if (stat.size !== entry.size || stat.mtimeMs !== entry.mtime) {
        const news = await noticedNow(entry);
        if (news === "gone") return { refused: "missing" };
        entry.unsaid = news;
        await entry.ready;
      } else if (entry.mark && !(await stillStartsAs(entry.file, entry.mark).catch(() => true))) {
        // Another program's write that kept the size and the time, before this edit: the file read anew first.
        await reopen(entry);
        entry.unsaid = "rewritten";
      }
      const plan = await make();
      if (!plan.cut && !plan.cuts) return plan;
      // One cut (a cell, a row), or several in the file's order (a paste's, MF-14: each with the bytes it read of its row).
      const cuts = plan.cuts ?? [plan.cut];
      const knowns = plan.cuts ? plan.knowns : [plan.known];
      const regions = await regionsOf(entry, cuts);
      if (cuts.some((cut, at) => knowns[at] && !inRegion(regions, cut).equals(knowns[at]))) continue; // changed since it was read
      await entry.index.halt();
      for (const [key, query] of entry.queries) if (query.running) {
        query.stopped = true;
        entry.queries.delete(key);
      }
      await calcs.halt(entry); // (each goes on from its row once asked again, what the write changed before it counted)
      plan.was = versionOf(entry); // the version just before (the page's next edits carried on from it to the one after)
      // Being written by another program (seen appended to in the last QUIET_MS: a logger opening the file for each line holds
      // no open to be told; QUIET_BLIND_MS where no open can be told at all).
      let written;
      const progress = writingOf(entry);
      try {
        written = await write(entry.docId, { kind: "splice", splices: cuts, expect: { size: entry.size, mtimeMs: entry.mtime, around: regions.map(({ low, bytes }) => ({ at: low, bytes })), live: live(entry) } }, { file: entry.file, progress });
      } catch (error) {
        started(entry);
        logger.warn?.(`[gallery] ${entry.file}: not written (${error.code ?? error.message})`);
        if (error.code === "TORN" || error.code === "BROKEN") {
          // Cut or rewritten by another program while the bytes went in, or a write in place that failed half way and could
          // not be put back (High 3: its range said, the reader to look): the file read anew next, said as it is.
          entry.mtime = Number.NaN;
          entry.mark = null;
          entry.unsaid = "rewritten";
          return error.code === "TORN" ? { refused: "torn" } : { refused: "broken", range: error.range };
        }
        return { refused: error.code === "HELD" ? "held" : error.code === "READONLY" ? "readonly" : BUSY_CODES.includes(error.code) ? "locked" : "write" };
      }
      if (!written) {
        // Refused by the bytes alone (the size and the time as they were: a FAT volume's write, a tool's that sets the
        // time back): the entry read anew, its index and the rows' places being another program's now.
        const again = await fs.stat(entry.file).catch(() => null);
        if (again && again.size === entry.size && again.mtimeMs === entry.mtime) await reopen(entry);
        started(entry);
        continue;
      }
      const done = entry.index.done;
      // The entry as this write left the file: its size the one it must have; another program's write in the moment after
      // it (a line a logger appended) is that program's, taken in below, never this write's.
      // (Not to be read just now, another program holding it right after: the entry's time and mark unknown, taken in next.)
      const size = cuts.reduce((total, cut) => total - (cut.end - cut.start) + cut.bytes.length, entry.size);
      const now = await fs.stat(entry.file).catch(() => null);
      const mark = await markOf(entry.file, size).catch(() => null);
      const foreign = now?.size !== size;
      entry.size = size;
      entry.mtime = foreign || !mark ? Number.NaN : now.mtimeMs;
      entry.mark = mark;
      if (plan.cuts) {
        // A paste's (its undoing's): its rows changed in place, its rows after the last read again.
        entry.index.editedMany(plan.changes);
        if (plan.rewind) {
          entry.index.rewind(...plan.rewind);
          if (done) await entry.index.run();
        }
      } else if (plan.rewind) {
        if (plan.rows) entry.index.edited({ row: plan.at, delta: plan.delta, rows: plan.rows });
        entry.index.rewind(...plan.rewind);
        if (done) await entry.index.run();
      } else entry.index.edited({ row: plan.at, delta: plan.delta, rows: plan.rows });
      // One write more (a batch step's undoing reads its rows where it left them while no other came: stepRows()); the
      // version steady while no row moved (a paste's rows, a cell's: where they were; a row put in or taken out: not).
      entry.writes = (entry.writes ?? 0) + 1;
      settle(entry, plan.moved || (!plan.cuts && plan.step.type !== "replace"));
      // The file as this write left it (another program's write in the moment after, taken in below, read anew: another
      // generation), and whether another program's came.
      plan.mark = { gen: entry.gen, writes: entry.writes };
      plan.foreign = foreign;
      started(entry);
      if (plan.cuts && !plan.rewind) patchQueriesMany(entry, plan.patches);
      else if (!plan.cuts && plan.step.type === "replace" && !plan.rewind) patchQueries(entry, plan.step.row, plan.cut.start, plan.delta, plan.step.to);
      else dropQueries(entry);
      calcs.wrote(entry, calcChange(entry, plan));
      entry.wroteAt = Date.now();
      if (!plan.cuts && header(entry) && plan.step.row === 0) {
        const before = entry.headerCells;
        const [first] = await entry.index.read(0, 1);
        learnHeader(entry, first?.bytes ?? null);
        await followTable(entry, before);
      }
      if (foreign && now) {
        // Taken in now (appended: the index grows, read to its end when it was; else read anew), its news still told.
        const news = await noticedNow(entry).catch(() => null);
        entry.unsaid = news === "same" ? null : news;
        if (news === "appended" && done) await entry.index.run().catch(() => {});
        await entry.ready.catch(() => {});
      }
      return plan;
    }
    started(entry);
    return { refused: "busy" };
  }

  // The answer of a write: the facts of the file now, the row written as it reads now (none for a row taken out, nor
  // for a CSV's header, which `header` says), its number, and the journal's step that undoes it.
  function written(entry, plan) {
    const { step } = plan;
    const facts = { ok: true, gen: entry.gen, version: versionOf(entry), total: shownTotal(entry), size: entry.size, done: entry.index.done, ...columnsOf(entry) };
    const undo = inverse(step);
    if (step.type === "batch" && plan.starts) {
      // Its undoing reads its rows where this write left them (stepRows(): no other write since, the same generation).
      undo.replaces = undo.replaces.map((each, at) => ({ ...each, start: plan.starts[at] }));
      undo.mark = plan.mark;
    }
    const back = journal(entry, undo);
    if (step.type === "batch") {
      // A paste's: each row it wrote as it reads now, its rows put after the last too (`put`: from which number, how many;
      // `taken`: those taken away, its undoing's).
      // Each with the number the page named it by (`asked`: a paste's, its rows found elsewhere than their numbers said).
      const shown = step.replaces.map(({ row, to, asked }) => ({ ...decode(entry, { row, bytes: to, size: to.length }), ...(Number.isInteger(asked) ? { asked } : {}) }));
      const { tail } = step;
      if (tail?.put) tail.rows.forEach((bytes, index) => shown.push(decode(entry, { row: tail.row + index, bytes, size: bytes.length })));
      const ends = tail ? { [tail.put ? "put" : "taken"]: { n: nOf(entry, tail.row), count: tail.rows.length } } : {};
      return { ...facts, was: plan.was, type: "batch", rows: shown, ...ends, back };
    }
    if (step.type === "removeMany" || step.type === "insertMany") {
      // Rows taken out at several places, or put back: each run's first number and how many (the page reads its rows again).
      return { ...facts, was: plan.was, type: step.type, n: nOf(entry, step.runs[0].row), runs: step.runs.map((run) => ({ n: nOf(entry, run.row), count: run.count })), rows: [], back };
    }
    if (step.type === "move") {
      // Rows moved: where they stand now (the page reads its rows again).
      const at = step.to < step.row ? step.to : step.to - step.count;
      return { ...facts, was: plan.was, type: "move", n: nOf(entry, at), count: step.count, rows: [], back };
    }
    const many = step.rows > 1 ? step.rows : 1;
    const own = step.type !== "remove" && many === 1 && !(header(entry) && step.row === 0);
    return { ...facts, was: plan.was, type: step.type, n: nOf(entry, step.row), ...(many > 1 ? { count: many } : {}), rows: own ? [decode(entry, { row: step.row, bytes: step.to, size: step.to.length })] : [], back };
  }

  // ---------- rows put in, taken out at several places, moved (T4 U7; docs/folders.md "Writing a data file") ----------
  // A row's hash as judge() takes it (a row past ROW_MOST: "cut").
  const rowHash = (found) => (found.size > ROW_MOST ? "cut" : hash(found.bytes));
  // The rows from `first` to `last` and the one either side of them (the index read from the checkpoint before): Map(row -> row).
  async function rowsAround(entry, first, last) {
    const got = await entry.index.read(Math.max(0, first - 1), last - Math.max(0, first - 1) + 2);
    return new Map(got.map((each) => [each.row, each]));
  }
  // The rewind of the index from the row before `row` (the rows from there on read again: rows moved or taken out after it).
  const rewindFrom = (rows, row, entry) => {
    const at = Math.max(0, row - 1);
    return [at, rows.get(at)?.start ?? entry.bom];
  };

  // Where step removeMany writes: each run of rows cut out with the line ending after it (the file's last rows: the one
  // before them), the bytes cut held to what the step says (its 重做) or read here (the page's), the rows beside each run held
  // to the hashes the step says (none said: the page's, its rows found already: strictRows()).
  async function removeManyCuts(entry, step) {
    if (!entry.index.done) await entry.index.run();
    const count = entry.index.count;
    const cuts = [];
    const knowns = [];
    const runs = [];
    let rewind = null;
    for (const run of step.runs) {
      const first = run.row;
      const last = run.row + run.count - 1;
      if (run.count < 1 || first < header(entry) || last >= count) return { refused: "moved-on" };
      const rows = await rowsAround(entry, first, last);
      for (let place = first; place <= last; place++) if (!rows.has(place)) return { refused: "moved-on" };
      const [a, z] = [rows.get(first), rows.get(last)];
      const prev = rows.get(first - 1) ?? null;
      const next = rows.get(last + 1) ?? null;
      const before = prev ? rowHash(prev) : null;
      const after = next ? rowHash(next) : null;
      if ((run.before !== undefined && run.before !== before) || (run.after !== undefined && run.after !== after)) return { refused: "moved-on" };
      let start;
      let end;
      let lead = false;
      if (!z.tail) [start, end] = [a.start, next ? next.start : entry.size];
      // The file's last rows, of no line ending after them, taken out with the one before them: the row before them the
      // last, of no line ending either (an empty one would be no row then: refused).
      else if (prev && prev.end === prev.start) return { refused: "empty-last" };
      else if (prev) [start, end, lead] = [prev.end, z.end, true];
      else [start, end] = [a.start, z.end];
      if (end - start > PASTE_ROWS_BYTES) return { refused: "rows" };
      const bytes = await readRange(entry.file, start, end - start);
      if (run.bytes && !bytes.equals(run.bytes)) return { refused: "moved-on" };
      if (cuts.length && start < cuts.at(-1).end) return { refused: "moved-on" };
      cuts.push({ start, end, bytes: EMPTY });
      knowns.push(bytes);
      runs.push({ row: first, count: run.count, bytes, lead, before, after });
      rewind ??= rewindFrom(rows, first, entry);
    }
    if (!runs.length) return { same: true };
    return { step: { type: "removeMany", runs }, cuts, knowns, changes: [], patches: [], rewind, moved: true };
  }
  // Where step insertMany writes (removeMany's undoing): each run put back where it stood, the rows beside its place the ones
  // that were beside it (their hashes), the file's last rows after the line ending they had before them.
  async function insertManyCuts(entry, step) {
    if (!entry.index.done) await entry.index.run();
    const count = entry.index.count;
    const cuts = [];
    const knowns = [];
    let rewind = null;
    for (const run of step.runs) {
      const place = run.row;
      if (place < header(entry) || place > count) return { refused: "moved-on" };
      const rows = await rowsAround(entry, place, place - 1);
      const prev = rows.get(place - 1) ?? null;
      const next = rows.get(place) ?? null;
      if ((prev ? rowHash(prev) : null) !== run.before || (next ? rowHash(next) : null) !== run.after) return { refused: "moved-on" };
      let start;
      if (run.lead) {
        if (next || !prev?.tail) return { refused: "moved-on" };
        start = entry.size;
      } else {
        if (!next && prev?.tail) return { refused: "moved-on" };
        start = next ? next.start : entry.size;
      }
      if (cuts.length && start < cuts.at(-1).end) return { refused: "moved-on" };
      cuts.push({ start, end: start, bytes: run.bytes });
      knowns.push(EMPTY);
      rewind ??= rewindFrom(rows, place, entry);
    }
    if (!cuts.length) return { same: true };
    return { step, cuts, knowns, changes: [], patches: [], rewind, moved: true };
  }
  // Where step move writes: rows `row` to `row` + `count` - 1 taken out with the line ending after them (the file's last rows:
  // the one before them) and put before row `to` (the file's end: `to` its count of rows) with it (at a file's end of no line
  // ending, before them). Their bytes held to the step's (its undoing, its redoing; the page's: read here), the row at `to`
  // to the hash `dest` (none said: the page's, found already).
  async function moveCuts(entry, step) {
    if (!entry.index.done) await entry.index.run();
    const count = entry.index.count;
    const { row: first, count: many, to } = step;
    const last = first + many - 1;
    if (many < 1 || first < header(entry) || last >= count || to < header(entry) || to > count || (to >= first && to <= last + 1)) return { refused: "moved-on" };
    const rows = await rowsAround(entry, first, last);
    for (let place = first; place <= last; place++) if (!rows.has(place)) return { refused: "moved-on" };
    const [a, z] = [rows.get(first), rows.get(last)];
    const prev = rows.get(first - 1) ?? null;
    const next = rows.get(last + 1) ?? null;
    if (z.end - a.start > PASTE_ROWS_BYTES) return { refused: "rows" };
    const block = await readRange(entry.file, a.start, z.end - a.start);
    if (step.bytes && !block.equals(step.bytes)) return { refused: "moved-on" };
    const target = to < count ? await readRow(entry, to) : null;
    if (to < count && !target) return { refused: "moved-on" };
    const dest = target ? rowHash(target) : null;
    if (step.dest !== undefined && step.dest !== dest) return { refused: "moved-on" };
    // A move that leaves an empty row the file's last of no line ending after it (the file has none at its end): no row then.
    const ended = await endedOf(entry);
    if (!ended && ((z.tail && prev && prev.end === prev.start) || (to >= count && z.end === z.start))) return { refused: "empty-last" };
    let taken;
    let eol;
    if (!z.tail) {
      const end = next ? next.start : entry.size;
      eol = await readRange(entry.file, z.end, end - z.end);
      taken = { start: a.start, end, bytes: EMPTY };
    } else {
      if (!prev) return { refused: "moved-on" };
      eol = await readRange(entry.file, prev.end, a.start - prev.end);
      taken = { start: prev.end, end: z.end, bytes: EMPTY };
    }
    const known = await readRange(entry.file, taken.start, taken.end - taken.start);
    const put = target ? { start: target.start, end: target.start, bytes: Buffer.concat([block, eol]) }
      : { start: entry.size, end: entry.size, bytes: ended ? Buffer.concat([block, eol]) : Buffer.concat([eol, block]) };
    // (Put in where the bytes taken out start: before them, the splices in order.)
    const [cuts, knowns] = put.start <= taken.start ? [[put, taken], [EMPTY, known]] : [[taken, put], [known, EMPTY]];
    const around = await rowsAround(entry, Math.min(first, to), Math.min(first, to));
    return { step: { type: "move", row: first, count: many, to, bytes: block, dest, after: next ? rowHash(next) : null }, cuts, knowns, changes: [], patches: [], rewind: rewindFrom(around, Math.min(first, to), entry), moved: true };
  }
  // The rows a page names (removeMany's, a move's: [{ n, h, prev, next, version }]) where it saw them: each at its number,
  // holding the bytes the page saw, the file as the page knew it (or no row moved since: \`steady\`) or every neighbour it saw
  // beside it; else \`changed\` (another program put a row in above them, changed one: never another row taken out or moved).
  // `removing` (removeMany's): a row found by its neighbours alone (the file not as the page knew it) is taken out only where
  // the single delete would take it (judge(), through locateMany()): one of records alike near it never is, as another program
  // may have taken out the very one the reader saw and one alike slid into its place, its neighbours alike too (R5c: the
  // reader's would take out a second one). A move of one of them is no record's loss: moved.
  async function strictRows(entry, list, { removing = false } = {}) {
    if (!entry.index.done) await entry.index.run();
    const places = list.map((each) => rowOf(entry, each.n)).sort((a, b) => a - b);
    const near = await rowsNear(entry, places, PASTE_ROWS_BYTES);
    if (!near) return { refused: "rows" };
    const hashAt = (place) => near.get(place)?.h ?? null;
    const judged = [];
    for (const each of list) {
      const place = rowOf(entry, each.n);
      const there = near.get(place);
      const beside = (known(each.prev) || known(each.next)) && (!known(each.prev) || hashAt(place - 1) === each.prev) && (!known(each.next) || hashAt(place + 1) === each.next);
      const knew = each.version === versionOf(entry) || entry.steady.has(each.version);
      const fine = there?.bytes && there.size <= ROW_MOST && place >= header(entry) && place < entry.index.count && known(each.h) && there.h === each.h && (knew || beside);
      if (!fine) return { refused: "changed" };
      if (removing && !knew) judged.push({ ...each, kind: "delete" });
    }
    if (judged.length) {
      const found = await locateMany(entry, judged);
      for (const op of judged) if (found.get(op)?.found?.row !== rowOf(entry, op.n)) return { refused: "changed" };
    }
    return { rows: near };
  }
  // A page's rows (removeMany's, a move's) checked: [{ n, h, prev, next, version }] of numbers from 1, none twice, or null.
  function rowsGiven(list, most = PASTE_CELLS) {
    if (!Array.isArray(list) || !list.length || list.length > most) return null;
    const text = (value) => (typeof value === "string" ? value : "");
    const seen = new Set();
    const out = [];
    for (const each of list) {
      if (!Number.isInteger(each?.n) || each.n < 1 || seen.has(each.n)) return null;
      seen.add(each.n);
      out.push({ n: each.n, h: text(each.h), prev: text(each.prev), next: text(each.next), version: typeof each.version === "string" ? each.version : null });
    }
    return out.sort((a, b) => a.n - b.n);
  }
  // Rows `rows` (each its bytes) put in before row `row` (the file's end: its count of rows) as one insert step, the line
  // endings between them the file's; at a file's end of no line ending, its last one written as an empty cell where it is
  // empty (lastRowText: else it would be no row).
  async function insertRows(entry, row, rows) {
    const count = entry.index.count;
    let made = rows;
    if (row >= count && !(await endedOf(entry)) && entry.format !== "csv" && !rows.at(-1).length) return { refused: "empty-last" };
    if (row >= count && !(await endedOf(entry)) && entry.format === "csv" && !rows.at(-1).length) {
      const said = lastRowText(entry, { end: entry.size }, "");
      if (said === null) return { refused: "empty-end" };
      made = [...rows.slice(0, -1), encodeText(said, entry.encoding)];
    }
    const to = Buffer.concat(made.flatMap((bytes, at) => (at ? [entry.eol, bytes] : [bytes])));
    if (to.length > PASTE_ROWS_BYTES) return { refused: "rows" };
    return cutOf(entry, { type: "insert", row: Math.min(row, count), to, ...(made.length > 1 ? { rows: made.length } : {}) });
  }

  // ---------- a data file's structure (T4 U7; docs/folders.md "Changing a data file's structure") ----------
  // A CSV's column put in, moved or taken out, a JSONL's key renamed or taken out, an option renamed: every row read in order
  // and written again (./folder-data-structure.mjs says what each becomes; ./document-writes.mjs rewriteFile copies the file,
  // checks it and renames the copy over it), as one step of the journal. A step: { type: "rewrite", how: { op } (each row
  // as the change makes it, `exceptions` Map(row -> its bytes) where that would not give them back) | { patches } (bytes put
  // back where the change took them: a column's cells taken out, an option's cells renamed), back: { op } | "patches" (what
  // its undoing is: worked out again, each row checked to come back to its bytes, a row that would not kept whole; or the
  // bytes it takes away kept), expect: { size, digest } (the file the step is for: the one the write it undoes left), dialect,
  // table: { apply, other } (table.json's side the step puts in, and the other: a tablePatch's), what (the change's kind) }.
  // What a step keeps of the file past JOURNAL_BYTES: refused (`undo-large`) before the file is renamed.
  const LOG_CHUNK = 1024 * 1024;
  const REWRITE_BATCH = 4 * 1024 * 1024; // the rows judged between two copies of the file's bytes
  const refusal = (reason) => Object.assign(new Error(`not written (${reason})`), { refusal: reason });
  const strict = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
  // Bytes kept for a step's undoing, a row's at a time ({ row, at, cut, bytes }: from byte `at` of the row as written, `cut`
  // bytes replaced by `bytes`), in chunks of LOG_CHUNK (never a Buffer each: a column of a million rows).
  function byteLog() {
    const chunks = [];
    const rows = [];
    const at = [];
    const cut = [];
    const where = [];
    let chunk = null;
    let used = 0;
    let weight = 0;
    return {
      add(row, from, length, bytes) {
        if (!chunk || used + bytes.length > chunk.length) {
          chunk = Buffer.allocUnsafe(Math.max(LOG_CHUNK, bytes.length));
          chunks.push(chunk);
          used = 0;
        }
        bytes.copy(chunk, used);
        rows.push(row);
        at.push(from);
        cut.push(length);
        where.push(chunks.length - 1, used, bytes.length);
        used += bytes.length;
        weight += bytes.length + 40;
      },
      get weight() {
        return weight;
      },
      seal: () => ({ rows, at, cut, where, chunks: chunks.map((each, index) => (index === chunks.length - 1 ? Buffer.from(each.subarray(0, used)) : each)), weight }),
    };
  }
  const patchBytes = (patches, index) => patches.chunks[patches.where[3 * index]].subarray(patches.where[3 * index + 1], patches.where[3 * index + 1] + patches.where[3 * index + 2]);

  // What change `op` makes of row `row`'s bytes `bytes` (null: none), as the file writes it (its encoding; a CSV's row that does
  // not read back as its bytes is never written: `bytes`).
  function changedRow(entry, op, bytes, row) {
    if (entry.format === "csv") {
      let text = entry.decoder.decode(bytes);
      const cr = text.endsWith("\r") ? "\r" : ""; // the last row's CR with no LF after it: kept after the cells
      if (cr) text = text.slice(0, -1);
      const next = csvRow(op, text, { dialect: entry.dialect, header: Boolean(header(entry)) && row === 0 });
      if (next === null) return null;
      const back = encodeText(text + cr, entry.encoding);
      if (!back || !back.equals(bytes)) throw refusal("bytes");
      const out = encodeText(next + cr, entry.encoding);
      if (!out) throw refusal("encoding");
      return out;
    }
    let text;
    try {
      text = strict.decode(bytes);
    } catch {
      return null; // a line that is not UTF-8: no record, no key of it
    }
    const next = jsonlRow(op, text);
    return next === null ? null : Buffer.from(next, "utf8");
  }

  // Step `step` written (structureNow()'s, or the journal's: 撤销, 重做), `check()` asked once the file is as the entry knows it
  // (a reason it is refused, or null). Resolves the answer: { ok, type: "rewrite", what, gen (one more: the page reads it
  // anew), version, total, size, done, columns, table, back } or { ok: false, reason }.
  async function rewriteNow(entry, step, { check = () => null } = {}) {
    for (let attempt = 0; attempt < 3; attempt++) {
      const where = fileOf(entry.docId);
      if (where && where !== entry.file) entry.file = where;
      const stat = await fs.stat(entry.file).catch(() => null);
      if (!stat?.isFile()) return { ok: false, reason: "missing" };
      if (stat.size !== entry.size || stat.mtimeMs !== entry.mtime) {
        const news = await noticedNow(entry);
        if (news === "gone") return { ok: false, reason: "missing" };
        entry.unsaid = news;
        await entry.ready;
      } else if (entry.mark && !(await stillStartsAs(entry.file, entry.mark).catch(() => true))) {
        await reopen(entry);
        entry.unsaid = "rewritten";
      }
      if (step.dialect !== undefined && entry.dialects.get(entry.gen) !== step.dialect) return { ok: false, reason: "changed" };
      if (step.expect && entry.size !== step.expect.size) return { ok: false, reason: "moved-on" };
      const said = check();
      if (said) return { ok: false, reason: said };
      if (entry.size > rewriteMost) return { ok: false, reason: "file-large" };
      if (live(entry)) return { ok: false, reason: "held" };
      await entry.index.halt();
      for (const [key, query] of entry.queries) if (query.running) {
        query.stopped = true;
        entry.queries.delete(key);
      }
      await calcs.halt(entry); // (the file read anew after: counted again)
      const was = versionOf(entry);
      const backOp = step.back === "patches" ? null : step.back.op;
      const log = backOp ? null : byteLog();
      const exceptions = new Map();
      let exceptionWeight = 0;
      const { patches = null } = step.how;
      const own = step.exceptions ?? null;
      let patchAt = 0;
      const emptyCell = entry.format === "csv" && entry.dialect.quote ? encodeText(entry.dialect.quote.repeat(2), entry.encoding) : null;
      // Each row as the step makes it, what undoes it kept.
      const visit = (row, bytes, facts) => {
        let next = null;
        if (own?.has(row)) next = own.get(row);
        else if (patches) {
          if (patchAt < patches.rows.length && patches.rows[patchAt] === row) {
            const index = patchAt++;
            const [from, cut] = [patches.at[index], patches.cut[index]];
            if (from + cut > bytes.length) throw refusal("moved-on");
            next = Buffer.concat([bytes.subarray(0, from), patchBytes(patches, index), bytes.subarray(from + cut)]);
          }
        } else next = changedRow(entry, step.how.op, bytes, row);
        if (next && next.equals(bytes)) next = null;
        if (next && !next.length && facts.tail) {
          // The last row left of no byte (a CSV's one cell taken out) with no line ending after it: no row at all, unless
          // written as an empty quoted cell.
          if (!emptyCell) throw refusal("empty-end");
          next = emptyCell;
        }
        if (backOp) {
          const after = next ?? bytes;
          let undone = null;
          try {
            undone = changedRow(entry, backOp, after, row) ?? after;
          } catch {}
          if (!undone || !undone.equals(bytes)) {
            exceptions.set(row, Buffer.from(bytes));
            exceptionWeight += bytes.length + 64;
          }
        } else if (next) {
          const patch = patchOf(bytes, next);
          log.add(row, patch.at, patch.cut, patch.bytes);
        }
        if (exceptionWeight + (log?.weight ?? 0) > JOURNAL_BYTES) throw refusal("undo-large");
        return next;
      };
      // A batch of rows at a time (REWRITE_BATCH of the file's bytes): where they are found by a walk, their bytes read
      // through rewriteFile (the bytes its digest has: what the changes are worked out from), the batch written at once.
      const edit = async ({ handle, size, read, put }) => {
        let at = 0;
        let offset = entry.bom;
        let row = 0;
        const rows = [];
        for (;;) {
          rows.length = 0;
          let taken = 0;
          let more = false;
          const result = await walk(entry.file, {
            handle, offset, row, cut: entry.cut, chunk: 1024 * 1024, bytes: false,
            visit: (each, start, end, bytes, facts) => {
              if (facts.size > ROW_MOST) throw refusal("large"); // a row not read whole is never cut into cells
              rows.push(each, start, end, facts.tail ? 1 : 0);
              taken += end - start + 2;
              if (taken >= REWRITE_BATCH && !facts.tail) {
                more = true;
                return false;
              }
              return true;
            },
          });
          const last = more ? result.next : size;
          const region = await read(at, last);
          const parts = [];
          let from = at;
          for (let index = 0; index < rows.length; index += 4) {
            const [each, start, end, tail] = [rows[index], rows[index + 1], rows[index + 2], rows[index + 3]];
            const next = visit(each, region.subarray(start - at, end - at), { tail: tail === 1, size: end - start });
            if (!next) continue;
            if (start > from) parts.push(region.subarray(from - at, start - at));
            parts.push(next);
            from = end;
          }
          if (last > from) parts.push(region.subarray(from - at, last - at));
          await put(parts.length === 1 ? parts[0] : Buffer.concat(parts));
          at = last;
          if (!more) break;
          offset = result.next;
          row = result.row;
        }
        if (patches && patchAt < patches.rows.length) throw refusal("moved-on");
      };
      let made = null;
      let done;
      try {
        done = await write(entry.docId, { kind: "rewrite", edit, expect: { size: entry.size, mtimeMs: entry.mtime, ...(step.expect ? { digest: step.expect.digest } : {}), live: live(entry) }, written: (info) => (made = info) }, { file: entry.file, progress: writingOf(entry) });
      } catch (error) {
        started(entry);
        if (error.refusal) return { ok: false, reason: error.refusal };
        logger.warn?.(`[gallery] ${entry.file}: not rewritten (${error.code ?? error.message})`);
        return { ok: false, reason: error.code === "HELD" ? "held" : error.code === "READONLY" ? "readonly" : BUSY_CODES.includes(error.code) ? "locked" : "write" };
      }
      if (!done || !made) {
        started(entry);
        // A journal's step on a file other than the one it was kept for (its digest): not to be written by trying again.
        if (step.expect) return { ok: false, reason: "moved-on" };
        const again = await fs.stat(entry.file).catch(() => null);
        if (again && again.size === entry.size && again.mtimeMs === entry.mtime) await reopen(entry);
        continue;
      }
      // The file read anew (one generation more: its rows' places, its columns are others), under the dialect it had.
      entry.writes = (entry.writes ?? 0) + 1;
      const now = await fs.stat(entry.file).catch(() => null);
      entry.index.stop();
      dropQueries(entry);
      entry.ready = configure(entry, "structure");
      await entry.ready;
      if (now?.size !== made.size) entry.unsaid = "rewritten"; // another program's write in the moment after: its own
      started(entry);
      // Table.json moved with it: the change's (a page's: worked out), or the side the step keeps (its undoing, its redoing).
      let table = null;
      if (tables) {
        try {
          const sample = await sampleOf(entry);
          entry.sampleKeys = sample.keys ?? null;
          const facts = tableFacts(entry, sample);
          const moved = await tables.change(entry.docId, (stored) => (step.table !== undefined
            ? step.table ? applyTablePatch(stored, step.table.apply) : null
            : reconcileTable(restructureTable(stored, step.how.op, { format: entry.format, header: header(entry) ? entry.headerCells : null }), { ...facts, again: false })));
          tableIs(entry, moved.shown);
          if (moved.changed) say(entry.docId, `table ${JSON.stringify(moved.shown)}`);
          table = step.table !== undefined ? (step.table ? { apply: step.table.other, other: step.table.apply } : null) : moved.patch ? { apply: moved.patch.before, other: moved.patch.after } : null;
        } catch (error) {
          logger.warn?.(`[gallery] ${entry.file}: its columns' settings not moved: ${error.message}`);
        }
      }
      const undo = backOp
        ? { type: "rewrite", how: { op: backOp }, exceptions, back: step.how.op ? { op: step.how.op } : "patches", weight: exceptionWeight + 256 }
        : { type: "rewrite", how: { patches: log.seal() }, exceptions: null, back: { op: step.how.op }, weight: log.weight + 256 };
      Object.assign(undo, { expect: { size: made.size, digest: made.digest }, dialect: entry.dialects.get(entry.gen), table, what: step.what });
      const back = journal(entry, undo);
      return { ok: true, gen: entry.gen, version: versionOf(entry), total: shownTotal(entry), size: entry.size, done: entry.index.done, ...columnsOf(entry), was, type: "rewrite", what: step.what, back, table: entry.table ?? null };
    }
    started(entry);
    return { ok: false, reason: "busy" };
  }

  // ---------- the raw lines written (B4 of the workbench plan; docs/folders.md "Editing the raw lines") ----------
  // The 原文 view's batch (./folder-data-source.mjs rawEdited: its units put into the bytes read now, their hash its base) written
  // as the whole file, through the DocumentService's rewrite plan (its digest the bytes read: another program's write after them,
  // nothing written; read again and tried again, its base then holding the batch to them). A UTF-8 file of RAW_EDIT_MOST at most (a
  // CSV whose dialect reads it as another encoding refused: `format`). Written: the file read anew (`configure` "raw": its row index,
  // its queries and its calculations made again, its dialect detected again unless the reader chose one), its columns' settings
  // matched with it (a CSV's header of as many cells, a name renamed in place: that column's settings follow it by its place,
  // ./folder-table.mjs renamedInPlace and followHeader; columns put in another order, or one taken out and another put in: by their
  // names; the kinds the reader did not choose guessed again: U3a's "rewritten anew"), no step of the table's 撤销 (the plan's
  // Q13: an undo across the two views is the versions'; the page's stacks go with its generation). Answered { ok, wrote, same, hash
  // (the new bytes'), text (their text: the source-edit route answers its page by it, ./folder-source.mjs), size, long, editable, why }
  // or { ok: false, reason }.
  async function rawEditNow(entry, given) {
    const batch = rawEditBody(given);
    if (!batch) return { ok: false, reason: "body" };
    for (let attempt = 0; attempt < 3; attempt++) {
      const where = fileOf(entry.docId);
      if (where && where !== entry.file) entry.file = where;
      const stat = await fs.stat(entry.file).catch(() => null);
      if (!stat?.isFile()) return { ok: false, reason: "missing" };
      if (stat.size !== entry.size || stat.mtimeMs !== entry.mtime) {
        const news = await noticedNow(entry);
        if (news === "gone") return { ok: false, reason: "missing" };
        entry.unsaid = news;
        await entry.ready;
      }
      // (Past RAW_EDIT_MOST now: never the bytes the page's base is of, whose file it showed edited.)
      if (stat.size > RAW_EDIT_MOST) return { ok: false, reason: "changed" };
      if (entry.encoding !== "utf-8") return { ok: false, reason: "format" };
      if (live(entry)) return { ok: false, reason: "held" };
      const bytes = await fs.readFile(entry.file);
      const made = rawEdited(bytes, batch);
      if (!made.ok) return made;
      if (made.same) return { ok: true, same: true, wrote: false, hash: made.hash, text: made.text, size: bytes.length, long: made.long, editable: !made.long, why: made.long ? "long-line" : null };
      await entry.index.halt();
      for (const [key, query] of entry.queries) if (query.running) {
        query.stopped = true;
        entry.queries.delete(key);
      }
      await calcs.halt(entry);
      const digest = createHash("sha256").update(bytes).digest("hex");
      // The bytes the rewrite reads are the ones the batch was put into (their digest; its base checked against them again here).
      const edit = async ({ size, read, put }) => {
        const old = await read(0, size);
        if (!old.equals(bytes)) throw refusal("changed");
        await put(made.bytes);
      };
      let written = null;
      let done;
      try {
        done = await write(entry.docId, { kind: "rewrite", edit, expect: { size: bytes.length, mtimeMs: stat.mtimeMs, digest, live: false }, written: (info) => (written = info) }, { file: entry.file, progress: writingOf(entry) });
      } catch (error) {
        started(entry);
        if (error.refusal) return { ok: false, reason: error.refusal };
        logger.warn?.(`[gallery] ${entry.file}: its raw lines not written (${error.code ?? error.message})`);
        return { ok: false, reason: error.code === "HELD" ? "held" : error.code === "READONLY" ? "readonly" : BUSY_CODES.includes(error.code) ? "locked" : "write" };
      }
      if (!done || !written) {
        // Another program's write between the read and the rename: read again (its base then says whether the batch is of it).
        started(entry);
        continue;
      }
      entry.writes = (entry.writes ?? 0) + 1;
      const now = await fs.stat(entry.file).catch(() => null);
      const before = header(entry) ? entry.headerCells : null;
      entry.index.stop();
      dropQueries(entry);
      entry.ready = configure(entry, "raw");
      await entry.ready;
      if (now?.size !== written.size) entry.unsaid = "rewritten"; // another program's write in the moment after: its own
      started(entry);
      if (tables) {
        try {
          const sample = await sampleOf(entry);
          entry.sampleKeys = sample.keys ?? null;
          const facts = { ...tableFacts(entry, sample), again: true };
          const after = header(entry) ? entry.headerCells : null;
          const places = before && after ? renamedInPlace(before, after) : null;
          const made = places ? await tables.follow(entry.docId, { before, after, facts, places }) : await tables.reconcile(entry.docId, facts);
          tableIs(entry, made.shown);
          if (made.changed) say(entry.docId, `table ${JSON.stringify(made.shown)}`);
        } catch (error) {
          logger.warn?.(`[gallery] ${entry.file}: its columns' settings not matched: ${error.message}`);
        }
      }
      return { ok: true, wrote: true, hash: made.hash, text: made.text, size: entry.size, gen: entry.gen, long: made.long, editable: !made.long, why: made.long ? "long-line" : null };
    }
    started(entry);
    return { ok: false, reason: "busy" };
  }

  // A page's structure change (edit()'s op of a kind of STRUCTURE_KINDS): its fields checked, the file the page read (its
  // dialect, by `gen`; a CSV's header, by `hh`, the places its columns are at; a CSV of no header, whose columns nothing but
  // their places tells apart, by `gen` itself: another tab's column put in, another program's write since, and the place the
  // page names is another column's), then rewriteNow() (which checks again after reading a file changed since).
  async function structureNow(entry, given) {
    const op = structureOp(given, entry.format);
    if (!op) return { ok: false, reason: "body" };
    const csv = entry.format === "csv";
    const check = () => {
      if (Number.isInteger(given.gen) && entry.dialects.get(given.gen) !== entry.dialects.get(entry.gen)) return "changed";
      if (csv && header(entry) && given.hh !== entry.headerHash) return "changed";
      if (csv && !header(entry) && given.gen !== entry.gen) return "changed";
      if (op.kind === "column-delete" && Math.max(entry.width, entry.headerCells?.length ?? 0) <= 1) return "last-column";
      if (op.kind === "option-rename" && given.merge !== true) {
        const column = (entry.table?.columns ?? []).find((each) => (csv ? each.at === op.at : each.key === op.key));
        if (column?.options?.some((option) => option.name === op.to)) return "merge";
      }
      return null;
    };
    return rewriteNow(entry, { type: "rewrite", how: { op }, exceptions: null, back: reverseOf(op) ? { op: reverseOf(op) } : "patches", what: op.kind }, { check });
  }

  // ---------- a JSONL's block of values (T4 U7: a paste, a range cleared, Ctrl+D) ----------
  // What a paste's values `cells` ([{ key, words }], none twice) make of a JSONL line `found`: { to } (each top-level key's
  // value written as the line's edit of one value writes it: typedNode's, a string stays a string, a number, true, false or
  // null takes what reads as one, emptied null; a key the line has not put after its last entry as the edit adds one, a
  // number, true, false or null when the words read as one, else a string; no words: none put), { same }, or { failed:
  // [{ key, reason }] } (bytes, bad, object, value, duplicate-key, large).
  function rewriteKeys(entry, found, cells) {
    const all = (reason) => ({ failed: cells.map(({ key }) => ({ key, reason })) });
    if (found.size > ROW_MOST) return all("large");
    let text;
    try {
      text = strict.decode(found.bytes);
    } catch {
      return all("bytes");
    }
    const read = parseJson(text, { spans: true });
    if (!read.value) return all("bad");
    if (read.value[0] !== "o") return all("object");
    const ascii = asciiStyle(text);
    const entries = read.value[1];
    const failed = [];
    const edits = [];
    const adds = [];
    for (const { key, words } of cells) {
      const at = entries.map(([name], index) => (name === key ? index : -1)).filter((index) => index >= 0);
      if (at.length > 1) {
        failed.push({ key, reason: "duplicate-key" });
        continue;
      }
      if (!at.length) {
        if (words === "") continue;
        adds.push([quoteJson(key, { ascii }), scalarText(typedNode(words, null), { ascii })]);
        continue;
      }
      const node = entries[at[0]][1];
      if (node[0] === "o" || node[0] === "a") {
        failed.push({ key, reason: "value" });
        continue;
      }
      const span = read.spans.entries[at[0]].value.at;
      const raw = text.slice(span[0], span[1]);
      const typed = typedNode(words, node);
      let made = null;
      if (node[0] === "s" && typed[0] === "s") {
        if (typed[1] === node[1]) continue;
        made = respelt(raw, typed[1], { ascii });
        const again = made === null ? null : parseJson(text.slice(0, span[0]) + made + text.slice(span[1])).value;
        if (!again || JSON.stringify(again[1][at[0]][1]) !== JSON.stringify(typed)) made = null;
      }
      made ??= scalarText(typed, { ascii });
      if (made !== raw) edits.push({ start: span[0], end: span[1], text: made });
    }
    if (failed.length) return { failed };
    let next = text;
    if (adds.length) {
      const spans = read.spans.entries;
      if (spans.length) {
        const last = spans.at(-1);
        // The separators its last entries are written with (the line's own edit of one key put in: rewrite()).
        const colon = text.slice(last.key[1], last.value.at[0]);
        const comma = spans.length > 1 ? text.slice(spans.at(-2).value.at[1], last.key[0]) : colon.endsWith(" ") ? ", " : ",";
        edits.push({ start: last.value.at[1], end: last.value.at[1], text: adds.map(([key, value]) => `${comma}${key}${colon}${value}`).join("") });
      } else {
        const open = read.spans.at[0] + 1;
        edits.push({ start: open, end: open, text: adds.map(([key, value]) => `${key}:${value}`).join(",") });
      }
    }
    for (const edit of edits.sort((a, b) => b.start - a.start || b.end - a.end)) next = next.slice(0, edit.start) + edit.text + next.slice(edit.end);
    if (next === text) return { same: true, added: 0 };
    if (!parseJson(next).value) return all("bad");
    const to = Buffer.from(next, "utf8");
    if (to.length > ROW_MOST) return all("large");
    return { to, added: Math.max(0, to.length - found.bytes.length) };
  }

  async function editNow(entry, body) {
    if (typeof body?.step === "string") {
      // 撤销, 重做: the journal's step (it goes once taken), while the row is still what the write made it.
      const step = entry.journal?.get(body.step);
      if (!step) return { ok: false, reason: "moved-on" };
      if (step.type === "rewrite") {
        // A structure change's undoing or redoing: the whole file written again, while it is the one that step left.
        const answer = await rewriteNow(entry, step);
        if (answer.ok && entry.journal.get(body.step) === step) {
          entry.journal.delete(body.step);
          entry.journalBytes -= stepBytes(step);
        }
        return answer;
      }
      const plan = await change(entry, () => cutOf(entry, step));
      if (plan.refused) return { ok: false, reason: plan.refused, ...(plan.range ? { range: plan.range } : {}) };
      entry.journal.delete(body.step);
      entry.journalBytes -= stepBytes(step);
      return written(entry, plan);
    }
    const op = body?.op;
    if (op && typeof op === "object" && op.kind in STRUCTURE_KINDS) return structureNow(entry, op);
    if (!op || typeof op !== "object" || !["cell", "key", "line", "insert", "delete", "column", "duplicate", "move"].includes(op.kind)) return { ok: false, reason: "body" };
    if (entry.format === "csv" ? ["key", "line"].includes(op.kind) : op.kind === "column") return { ok: false, reason: "body" };
    if (op.kind === "column" && !header(entry)) return { ok: false, reason: "header" };
    const plan = await change(entry, async () => {
      // A CSV read anew under another dialect since the page read it (its header, delimiter, quote, encoding): its rows are
      // others now.
      if (Number.isInteger(op.gen) && entry.dialects.get(op.gen) !== entry.dialects.get(entry.gen)) return { refused: "changed", row: null };
      if (op.kind === "insert") {
        if (!entry.index.done) await entry.index.run();
        // `count` rows (1 when none said), each as wide as the widest row (a JSONL's: {}): after the last, or above or
        // `below` row `n` where it stands now (found as an edit finds its row; changed in place: the place is still its).
        const many = op.count === undefined ? 1 : op.count;
        if (!Number.isInteger(many) || many < 1 || many > INSERT_MOST) return { refused: "body" };
        const words = entry.format === "csv" ? entry.dialect.delimiter.repeat(Math.max(1, entry.width) - 1) : "{}";
        const to = encodeText(words, entry.encoding);
        if (!to) return { refused: "encoding" };
        let row = entry.index.count;
        if (op.n !== undefined) {
          if (!Number.isInteger(op.n) || op.n < 1) return { refused: "body" };
          const where = await locate(entry, op);
          const found = where.found ?? where.inPlace;
          if (!found) return { refused: "changed", row: null, line: null };
          row = found.row + (op.below === true ? 1 : 0);
        }
        return insertRows(entry, row, Array(many).fill(to));
      }
      if (op.kind === "duplicate") {
        // 创建副本: the row's bytes put after it, whatever view the page shows (its place the row's own).
        if (!Number.isInteger(op.n) || op.n < 1) return { refused: "body" };
        if (!entry.index.done) await entry.index.run();
        const where = await locate(entry, op);
        if (!where.found) {
          const row = where.inPlace;
          return { refused: "changed", row: row ? decode(entry, row) : null, line: row ? lineText(entry, row.bytes) : null };
        }
        const found = where.found;
        if (found.size > ROW_MOST) return { refused: "large" };
        const read = decode(entry, found);
        if (read.odd || read.loose) return { refused: "quoted" }; // its open quotes would take the rows after its copy in
        return insertRows(entry, found.row + 1, [Buffer.from(found.bytes)]);
      }
      if (op.kind === "delete" && op.rows !== undefined) {
        // Rows taken out at several places (none of them next to one another, or some): each where the page saw it, else none.
        const list = rowsGiven(op.rows);
        if (!list) return { refused: "body" };
        const where = await strictRows(entry, list, { removing: true });
        if (where.refused) return { refused: where.refused, row: null, line: null };
        const runs = [];
        for (const each of list) {
          const row = rowOf(entry, each.n);
          const last = runs.at(-1);
          if (last && last.row + last.count === row) last.count++;
          else runs.push({ row, count: 1 });
        }
        return removeManyCuts(entry, { type: "removeMany", runs });
      }
      if (op.kind === "move") {
        // Rows next to one another moved before row `to` ({ n, h }: where the page saw it; null: after the last).
        const list = rowsGiven(op.rows);
        if (!list || list.some((each, at) => at && each.n !== list[at - 1].n + 1)) return { refused: "body" };
        const dest = op.to ?? null;
        if (dest !== null && (typeof dest !== "object" || !Number.isInteger(dest.n) || dest.n < 1 || typeof dest.h !== "string")) return { refused: "body" };
        const where = await strictRows(entry, dest ? [...list.filter((each) => each.n !== dest.n), { n: dest.n, h: dest.h, prev: "", next: "", version: list[0].version }] : list);
        if (where.refused) return { refused: where.refused, row: null, line: null };
        const first = rowOf(entry, list[0].n);
        const to = dest ? rowOf(entry, dest.n) : entry.index.count;
        if (to === first || to === first + list.length) return { same: true };
        if (to > first && to < first + list.length) return { refused: "body" };
        return moveCuts(entry, { type: "move", row: first, count: list.length, to });
      }
      const n = op.kind === "column" ? 0 : Number(op.n);
      const cell = op.kind === "cell";
      const least = entry.format === "csv" && header(entry) && (cell || op.kind === "column") ? 0 : 1;
      if (!Number.isInteger(n) || n < least) return { refused: "body" };
      const where = await locate(entry, { ...op, n });
      // Changed in place (or moved and changed): its other cells as the page saw them but one at most, else another record
      // may stand there (one swapped in from past the rows near, rows alike): none told apart, no row for the card.
      if (where.inPlace && cell && !origHolds(entry, where.inPlace, op.orig, [op.col])) return { refused: "changed", row: null, line: null };
      let found = where.found;
      if (!found && where.inPlace && seenHolds(entry, where.inPlace, op)) found = where.inPlace;
      if (!found) {
        const row = where.found ?? where.inPlace;
        return { refused: "changed", row: where.changed ?? (row ? decode(entry, row) : null), line: where.line ?? (row ? lineText(entry, row.bytes) : null) };
      }
      const from = Buffer.from(found.bytes);
      if (op.kind === "delete") return cutOf(entry, { type: "remove", row: found.row, from });
      const made = rewrite(entry, found, op);
      if (made.refused === "changed") return { refused: "changed", row: decode(entry, found), line: lineText(entry, found.bytes) };
      if (!made.to) return made;
      return cutOf(entry, { type: "replace", row: found.row, from, to: made.to });
    });
    if (plan.refused) return { ok: false, reason: plan.refused, ...(plan.range ? { range: plan.range } : {}), ...(plan.row !== undefined ? { row: plan.row } : {}), ...(plan.line !== undefined ? { line: plan.line } : {}) };
    if (plan.same) return { ok: true, same: true, gen: entry.gen, version: versionOf(entry), total: shownTotal(entry), size: entry.size, done: entry.index.done, ...columnsOf(entry) };
    return written(entry, plan);
  }

  /**
   * An edit of document `docId`'s file (POST /__gallery/folder/data-edit's body, above): { op: { kind: "cell", n, h, col,
   * words } (a CSV's; n 0 its header's cell) | { kind: "cell", n, h, path, keys, words, add? } (a JSONL's value at `path`,
   * its entries by place, `keys` the keys on its way; `add`: a key put in the object at `path`) | { kind: "key", n, h,
   * path, keys, words } | { kind: "line", n, h, words } (a JSONL line's words whole) | { kind: "insert" } (a row after the
   * last) | { kind: "delete", n, h } | { kind: "column", h, words } (a CSV's header: a column named after the last); each
   * that names a row also `prev`, `next`, `version`, `gen` and `seen` (locate, seenHolds) } or { step } (the journal's:
   * 撤销, 重做). Resolves { ok, gen, version, total, size, done, type, n, rows, back, header, width, hh | keys } or { ok:
   * false, reason (EDIT_REFUSALS), row?, line? (changed: the row at n now, its words) }. Edits of one file one after another.
   */
  async function edit(docId, body) {
    return queued(docId, body, editNow);
  }
  /**
   * A paste of document `docId`'s CSV (POST /__gallery/folder/data-paste's body, MF-14; docs/folders.md "Pasting a block"):
   * { op: { kind: "paste", request, gen, rows: [{ n, h, prev, next, version, cells: [{ col, words, seen }] }] (each row the
   * page shows that the block covers, named as an edit names one), append: null | { after: { n, h } | null (the last row the
   * page knew), col, rows: [[words]] } (rows put after the last) } }. All its cells written in one write and one step of the
   * journal (撤销 and 重做 take it whole: edit()'s { step }), or none: { ok: false, reason: "cells", cells: [{ n, col, reason }] }
   * (each cell that cannot be written, and why: changed, encoding, quote, quoted, bytes, large), "many" (more than PASTE_CELLS
   * cells), "much" (more than PASTE_BYTES bytes put in), "rows" (its rows too large for the journal), "end" (rows put after
   * the last while the file's end moved on), or edit()'s. Resolves as edit() does, `type: "batch"`, `rows` each row written,
   * `put` or `taken` ({ n, count }: rows after the last). One after another with the file's edits.
   */
  async function paste(docId, body) {
    return queued(docId, body, pasteNow, (answer) => ({ ...answer, rows: [], slim: true }));
  }
  // An edit or a paste in the file's queue, answered again as it was when its request id comes again; `slim`: what of its
  // answer a receipt keeps (a paste's rows not: the page reads them again).
  async function queued(docId, body, now, slim = (answer) => answer) {
    const entry = await entryOf(docId);
    if (!entry) return { ok: false, reason: "missing" };
    if (!write) return { ok: false, reason: "busy" };
    // `op.request`: the page's id of this edit, the same when it is sent again (再试一次 of one whose answer was lost: the
    // server wrote it): an edit written once is answered again as it was, never written twice.
    const request = typeof body?.op?.request === "string" && /^[\w-]{8,64}$/.test(body.op.request) ? body.op.request : null;
    // Its receipt is kept by the id alone, as before 1c (the page sends an edit again as it was; what it carries besides, its
    // version, may have moved on meanwhile).
    const digest = request;
    const run = (entry.writing ?? Promise.resolve()).then(async () => {
      // (A calculation not started while it runs: ./folder-calc.mjs reads none of the file a write is changing.)
      entry.inWrite = (entry.inWrite ?? 0) + 1;
      try {
        return await answerOf();
      } finally {
        entry.inWrite--;
      }
    });
    const answerOf = async () => {
      const kept = request ? await receipts.answered(docId, request, digest) : null;
      if (kept?.again) return kept.again;
      // The file not to be read or written now (another program holds it so: FileShare.None): held, said so (locked).
      const answer = await now(entry, body).catch((error) => {
        if (!BUSY_CODES.includes(error.code)) throw error;
        started(entry);
        return { ok: false, reason: "locked" };
      });
      if (request && answer.ok) receipts.keep(docId, request, digest, slim(answer));
      return answer;
    };
    entry.writing = run.then(() => {}, () => {});
    return run;
  }

  return {
    rows,
    opened,
    /**
     * Document `docId`'s raw lines written from its 原文 view (B4, rawEditNow above), in the queue its edits run in, a request sent
     * again answered as it was where it has an id (its receipt without the text): { slug, request?, base, units } (the text page's
     * batch). The source-edit route's writer gives none (./folder-data-source.mjs rawSourceEditor: the route keeps the page's receipt).
     */
    rawEdit: (docId, body) => queued(docId, { op: { request: body?.request } }, (entry) => rawEditNow(entry, body), ({ text: _text, ...rest }) => rest),
    /**
     * Why document `docId`'s raw lines do not edit in its 原文 view though its text is UTF-8 (B4): "encoding" (a CSV whose dialect
     * reads it as another encoding), "missing"; null when they do (its size and the rest are the text page's: ./folder-text.mjs).
     */
    async rawEditable(docId) {
      const entry = await entryOf(docId);
      if (!entry) return "missing";
      return entry.encoding === "utf-8" ? null : "encoding";
    },
    setDialect,
    setTable,
    calc,
    noticed,
    edit,
    paste,
    /**
     * Document `docId`'s file as its raw records are read (A7, ./folder-data-raw.mjs): { file, format, encoding, unit, big, bom, eol
     * (its line ending's bytes), header (1: a CSV's header row), dialect (a CSV's: B4's `bad` reads its rows' cells by it), cut (its rows' rule: ./row-index.mjs), size,
     * version, read(row, count) (its index's rows from file row `row`),
     * hash(bytes) (a row's, as its page has it) }, or null for no such data file. A read alone: nothing written.
     */
    async rawOf(docId) {
      const entry = await entryOf(docId);
      if (!entry) return null;
      return { file: entry.file, format: entry.format, encoding: entry.encoding, unit: entry.cut.unit, big: entry.encoding === "utf-16be", bom: entry.bom, eol: entry.eol, header: header(entry), dialect: entry.format === "csv" ? entry.dialect : null, cut: entry.cut, size: entry.size, version: versionOf(entry), read: (row, count) => entry.index.read(row, count), hash };
    },
    /** How far document `docId`'s index has read, as its pages' stream says it ("data <json>"), or null when it is not open. */
    reading(docId) {
      const entry = open.get(docId);
      if (!entry?.index) return null;
      return `data ${JSON.stringify({ gen: entry.gen, total: shownTotal(entry), done: entry.index.done, progress: progressOf(entry) })}`;
    },
    /** The version document `docId`'s pages know it at (its generation, size and time), or null when it is not open. */
    version: (docId) => (open.has(docId) && open.get(docId).size !== undefined ? versionOf(open.get(docId)) : null),
    /** The document's file closed (gone, renamed): nothing kept of it. */
    forget(docId) {
      open.get(docId)?.index?.stop();
      open.delete(docId);
      left.delete(docId);
    },
    /** The open file of document `docId` (the tests'). */
    entry: (docId) => open.get(docId) ?? null,
    /** What the files kept open hold in all as `weigh()` counts it, and how many (the tests'). */
    held: () => ({ files: open.size, bytes: [...open.values()].reduce((sum, entry) => sum + weigh(entry), 0), left: left.size }),
    /** What document `docId`'s entry holds as `weigh()` counts it, or null when it is not open (the tests'). */
    weight: (docId) => (open.has(docId) ? weigh(open.get(docId)) : null),
    close() {
      for (const entry of open.values()) {
        entry.index?.stop();
        for (const query of entry.queries?.values() ?? []) query.stopped = true;
        calcs.drop(entry);
      }
      open.clear();
    },
  };
}

/** The columns a calculation counts at most in one ask. */
const CALC_COLUMNS = 500;

/** The choices a CSV's dialect offers (the page's 文件格式 card names them). */
export const DIALECT_CHOICES = Object.freeze({ delimiters: DELIMITERS, quotes: QUOTES, encodings: ENCODINGS });

/**
 * The document's page (above): `config` (what its module draws: the slug, its name, format, version, icon, first window,
 * the token its 文件格式 card writes with, the folder's address) and `module` (the address of data-view/index.mjs, or of
 * table.mjs, which fetches a table's parts with it).
 * A page of Gallery's origin with no content of the file's in its markup: the module draws every word of it as text.
 */
export function dataPage({ config, module, lang = "zh-CN" }) {
  const json = JSON.stringify(config).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
  return `<!doctype html>
<html lang="${escapeAttribute(lang)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeText(config.name ?? "")}</title>
<script type="application/json" id="gallery-data">${json}</script>
<style>
${TOKENS}
${BUTTONS}
  :root { color-scheme: light dark; }
  :root[data-theme="light"] { color-scheme: light; }
  :root[data-theme="dark"] { color-scheme: dark; }
  /* The page's own background, a document's (the kit's --doc-bg; data-view/style.mjs PAGE_BG), not the cards' gray; it
     never bounces nor passes a swipe on to the window (the table's scroller neither: data-view/style.mjs). */
  html, body { margin: 0; height: 100%; overflow: hidden; overscroll-behavior: none; background: light-dark(#ffffff, #181818); color: var(--ge-tx); }
</style>
<script type="module" src="${escapeAttribute(module)}" data-doc-dev></script>
</head>
<body class="dv-body"></body>
</html>
`;
}
