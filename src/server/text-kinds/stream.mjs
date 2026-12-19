import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import { bomOf, chosenEncoding, detectTextEncoding, unitOf } from "../../formats/text/encoding.mjs";
import { createOutlineScanner } from "../../formats/markdown/outline-lines.mjs";
import { TEXT_LINE_SHOWN } from "../../shared/text-tiers.mjs";
import { ROW_MOST, createRowIndex, rule, walk } from "../row-index.mjs";

// A plain text file past TEXT_LIMITED_LIMIT (20 MB), shown a window of its lines at a time (MF-9; docs/folders.md "Plain text"; the page: src/editor/page/text-view/stream.mjs):
// never read whole, never written, a 1 GB .log's first screen as fast as a small one's. What the text surface's runtime
// (../folder-text.mjs) asks of it:
//   opened(docId, { encoding })   the file's facts and its first window (read from the file's start before any index), its index
//                                 started in the background; null for a file that is not there
//   window(docId, { from, count, encoding })   lines from `from` (0-based), `count` of them at most (WINDOW_MOST): each { t (its
//                                 text, the first TEXT_LINE_SHOWN characters), m (the characters cut: with `a`, about) }
//   search(docId, { q, from, limit, matchCase, encoding, gen })   the lines that hold the words, from line `from` on, in the
//                                 order of the file, one scan of the file (a time budget a call: `next` says where to go on)
//   outline(docId, { encoding })  a Markdown's headings by its lines (src/formats/markdown/outline-lines.mjs), one scan of the file within
//                                 OUTLINE_BUDGET_MS (the raw view of a file Gallery does not read as a document: A6), kept for the file as it is
//   noticed(docId)                the watcher's news of the file: appended to (its first bytes the same) the index grows from its
//                                 last row, so that a log followed shows its new lines ("grown"); anything else it is read anew
//                                 ("reopened": the next window has another `gen`)
// Its lines are the rows of src/server/row-index.mjs with no quote (a line is a row; LF, CRLF alike, a CR alone for a file with no
// LF), read a chunk at a time, the index a checkpoint every 256 rows or 256 KB. Its encoding: found from the first 64 KB
// (src/formats/text/encoding.mjs: a UTF-16 mark, UTF-8, GB18030, Windows-1252) or the reader's choice; a byte that does not read
// in it is a replacement character (a 1 GB file is never read whole to be sure of it). A line is shown cut at TEXT_LINE_SHOWN
// characters, what was cut counted.

/** Lines a window asks for at most. */
export const WINDOW_MOST = 400;
/** Lines in the first window a page is served with (more than a screen's). */
export const FIRST_LINES = 120;
/** The first bytes the encoding is found from. */
export const SAMPLE = 64 * 1024;
/** Files kept open (their index) at most; the one used longest ago goes first. */
const OPEN_MOST = 4;
/** What a search shows of a line: the words with this many characters before and after them. */
const SNIPPET_BEFORE = 60;
const SNIPPET_AFTER = 160;
/** A search call scans for this long at most (the server answers between: the next call goes on from `next`). */
export const SEARCH_BUDGET_MS = 800;
/** Matches a search call gives at most. */
export const SEARCH_MOST = 100;
const QUERY_MOST = 200;
/** A Markdown outline's scan reads for this long at most (a file read to there: `partial`, its outline of the lines read). */
export const OUTLINE_BUDGET_MS = 6000;
const MARK = 4096;

const hashOf = (bytes) => createHash("sha256").update(bytes).digest("hex").slice(0, 16);

async function readRange(file, start, length) {
  const handle = await fs.open(file, "r");
  try {
    const buffer = Buffer.alloc(length);
    const { bytesRead } = await handle.read(buffer, 0, length, start);
    return buffer.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}
const markOf = async (file, size) => hashOf(await readRange(file, 0, Math.min(size, MARK)));
// Whether the file still starts with what `mark` (a hash of its first bytes) says: it was appended to, not written anew.
async function stillStartsAs(file, mark, size) {
  try {
    return (await markOf(file, size)) === mark;
  } catch {
    return false;
  }
}

/**
 * The window of the files of a folder (above): `fileOf(docId)` the file's path, `logger`. Returns { opened, window, search, noticed,
 * forget, open (the entries kept open, the tests') }.
 */
export function createTextStream({ fileOf, logger = console }) {
  const open = new Map(); // doc id -> entry (the one used last at the end)
  let gens = 0;

  const progressOf = (entry) => (entry.index.done ? 1 : entry.size > 0 ? Math.min(1, entry.index.scanned / entry.size) : 1);
  const facts = (entry) => ({ gen: entry.gen, size: entry.size, total: entry.index.count, done: entry.index.done, progress: progressOf(entry), encoding: entry.encoding, guessed: entry.chosen ? false : entry.detected.guessed, chosen: Boolean(entry.chosen), bom: entry.bom });

  // A file opened: its encoding, its rule, its index (started in the background).
  async function configure(entry, chosen) {
    const stat = await fs.stat(entry.file);
    const sample = await readRange(entry.file, 0, SAMPLE);
    entry.size = stat.size;
    entry.mtime = stat.mtimeMs;
    entry.gen = ++gens;
    entry.detected = detectTextEncoding(sample, { cut: stat.size > SAMPLE });
    entry.chosen = chosenEncoding(chosen);
    entry.encoding = entry.chosen ?? entry.detected.encoding;
    entry.bom = bomOf(sample, entry.encoding);
    entry.decoder = new TextDecoder(entry.encoding, { ignoreBOM: true });
    const unit = unitOf(entry.encoding);
    const looks = new TextDecoder(entry.encoding, { ignoreBOM: true }).decode(sample.subarray(entry.bom, Math.min(sample.length, SAMPLE)));
    // A file of CRs alone (an old Mac's): a line ends at a CR.
    const cr = looks.includes("\r") && !looks.includes("\n");
    entry.cut = rule({ unit, big: entry.encoding === "utf-16be", quote: null, eol: cr ? 13 : 10 });
    entry.mark = await markOf(entry.file, stat.size);
    entry.index = createRowIndex({ file: entry.file, cut: entry.cut, start: entry.bom });
    entry.index.run().catch((error) => logger.warn?.(`[gallery] ${entry.file}: not indexed (${error.message})`));
  }

  async function entryOf(docId, chosen = null) {
    const wanted = chosenEncoding(chosen);
    const kept = open.get(docId);
    if (kept) {
      if (kept.chosen === wanted) {
        open.delete(docId);
        open.set(docId, kept); // used now
        return kept;
      }
      kept.index.stop();
      open.delete(docId);
    }
    const file = fileOf(docId);
    if (!file) return null;
    const entry = { docId, file };
    try {
      await configure(entry, wanted);
    } catch {
      return null;
    }
    open.set(docId, entry);
    while (open.size > OPEN_MOST) {
      const [oldId, old] = open.entries().next().value;
      old.index.stop();
      open.delete(oldId);
    }
    return entry;
  }

  // A row's line: its text cut at TEXT_LINE_SHOWN characters, what was cut counted (about, for a row past ROW_MOST bytes).
  function lineOf(entry, found) {
    let text = entry.decoder.decode(found.bytes);
    const size = found.size;
    const long = size > found.bytes.length; // the row's bytes were cut at ROW_MOST: its end not read
    if (text.length <= TEXT_LINE_SHOWN && !long) return { t: text };
    let stop = Math.min(text.length, TEXT_LINE_SHOWN);
    if (stop < text.length && text.charCodeAt(stop - 1) >= 0xd800 && text.charCodeAt(stop - 1) <= 0xdbff) stop--;
    const more = long ? Math.max(0, Math.round((size - found.bytes.length) / unitOf(entry.encoding))) + (text.length - stop) : text.length - stop;
    text = text.slice(0, stop);
    return more > 0 ? { t: text, m: more, ...(long ? { a: true } : {}) } : { t: text };
  }

  /** The file's facts and its first window (null: no such file). */
  async function opened(docId, { encoding = null } = {}) {
    const entry = await entryOf(docId, encoding);
    if (!entry) return null;
    const found = await entry.index.read(0, FIRST_LINES);
    return { ...facts(entry), from: 0, lines: found.map((row) => lineOf(entry, row)) };
  }

  /** Lines `from` to `from + count` (null: no such file). */
  async function window(docId, { from = 0, count = 100, encoding = null } = {}) {
    const entry = await entryOf(docId, encoding);
    if (!entry) return null;
    const start = Math.max(0, Math.floor(Number(from) || 0));
    const many = Math.max(1, Math.min(WINDOW_MOST, Math.floor(Number(count) || 100)));
    const found = await entry.index.read(start, many);
    return { ...facts(entry), from: start, lines: found.map((row) => lineOf(entry, row)) };
  }

  /**
   * The lines holding `q` (a word or a phrase as it is written, case alike unless `matchCase`) from line `from` on: { ok, gen,
   * found ([{ n (the line, from 1), t (its words around the match), at (where the match starts in t), length (its length) }]),
   * next (the line to go on from), done (the file's end reached), scanned (the lines read this call) } — or { ok: false, reason
   * "changed" } when the file was read anew since `gen` (the lines are others now).
   */
  async function search(docId, { q, from = 0, limit = SEARCH_MOST, matchCase = false, encoding = null, gen = null }) {
    const entry = await entryOf(docId, encoding);
    if (!entry) return null;
    const words = String(q ?? "").slice(0, QUERY_MOST);
    if (!words) return { ok: false, reason: "empty", gen: entry.gen };
    if (gen !== null && gen !== entry.gen) return { ok: false, reason: "changed", gen: entry.gen };
    const start = Math.max(0, Math.floor(Number(from) || 0));
    const most = Math.max(1, Math.min(SEARCH_MOST, Math.floor(Number(limit) || SEARCH_MOST)));
    const needle = matchCase ? words : words.toLowerCase();
    const offset = start === 0 ? entry.bom : await entry.index.startOf(start);
    const found = [];
    if (offset === null || offset === undefined) return { ok: true, gen: entry.gen, found, next: start, done: true, scanned: 0 };
    const began = Date.now();
    let scanned = 0;
    let stopped = false; // we ended the scan (enough matches, the budget): not the file's end
    const result = await walk(entry.file, {
      offset,
      row: start,
      cut: entry.cut,
      visit: (row, rowStart, end, bytes) => {
        scanned++;
        const text = entry.decoder.decode(bytes);
        const at = (matchCase ? text : text.toLowerCase()).indexOf(needle);
        if (at >= 0) {
          const from = Math.max(0, at - SNIPPET_BEFORE);
          const snippet = text.slice(from, at + needle.length + SNIPPET_AFTER);
          found.push({ n: row + 1, t: snippet, at: at - from, length: needle.length, ...(from > 0 ? { head: true } : {}), ...(from + snippet.length < text.length ? { tail: true } : {}) });
          if (found.length >= most) {
            stopped = true;
            return false;
          }
        }
        if (Date.now() - began < SEARCH_BUDGET_MS) return true;
        stopped = true;
        return false;
      },
    });
    return { ok: true, gen: entry.gen, found, next: result.row, done: !stopped, scanned };
  }

  /**
   * The headings of Markdown file `docId` by its lines (outline-lines.mjs): { ok, gen, headings, truncated, partial (the scan ended
   * at OUTLINE_BUDGET_MS, before the file's end), lines (read) } — one scan, kept while the file is as it was (its size and time).
   */
  async function outline(docId, { encoding = null } = {}) {
    const entry = await entryOf(docId, encoding);
    if (!entry) return null;
    const known = entry.outline;
    if (known && known.size === entry.size && known.mtime === entry.mtime && known.gen === entry.gen) return known.answer;
    const scanner = createOutlineScanner();
    const began = Date.now();
    let partial = false;
    await walk(entry.file, {
      offset: entry.bom,
      row: 0,
      cut: entry.cut,
      visit: (_row, _start, _end, bytes) => {
        scanner.push(entry.decoder.decode(bytes));
        if (scanner.done) return false;
        if (Date.now() - began < OUTLINE_BUDGET_MS) return true;
        partial = true;
        return false;
      },
    });
    const answer = { ok: true, gen: entry.gen, ...scanner.finish(), partial, lines: scanner.lines };
    // Kept only for a scan that finished (a file read in part is read again by the next ask, the machine perhaps less busy).
    entry.outline = partial ? null : { size: entry.size, mtime: entry.mtime, gen: entry.gen, answer };
    return answer;
  }

  /** The watcher's news of doc `docId`'s file: "same" (nothing), "grown" (appended to), "reopened" (written anew), or "none" (never opened). */
  async function noticed(docId) {
    const entry = open.get(docId);
    if (!entry) return "none";
    const stat = await fs.stat(entry.file).catch(() => null);
    if (!stat) {
      entry.index.stop();
      open.delete(docId);
      return "reopened";
    }
    if (stat.size === entry.size && stat.mtimeMs === entry.mtime) return "same";
    if (stat.size > entry.size && (await stillStartsAs(entry.file, entry.mark, Math.min(entry.size, stat.size)))) {
      entry.size = stat.size;
      entry.mtime = stat.mtimeMs;
      entry.index.grow();
      return "grown";
    }
    entry.index.stop();
    open.delete(docId);
    return "reopened";
  }

  function forget(docId) {
    open.get(docId)?.index.stop();
    open.delete(docId);
  }

  return { opened, window, search, outline, noticed, forget, open };
}
