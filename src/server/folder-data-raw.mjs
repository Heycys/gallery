import fs from "node:fs/promises";
import { cellsOf } from "../formats/csv/index.mjs";
import { lineOf } from "../formats/jsonl/index.mjs";
import { TEXT_LIMITED_LIMIT } from "../shared/text-tiers.mjs";
import { RAW_EDIT_MOST } from "./folder-data-source.mjs";
import { ROW_MOST, walk } from "./row-index.mjs";

// A data file's raw records (A7 of the workbench plan; docs/folders.md "Raw records"): a CSV's record or a JSONL's line as the file
// holds it, named by the record the page saw (its number as shown, `n`, and the hash of its bytes, `h`: never a sorted view's place),
// read through the file's own index (./folder-data.mjs rawOf: ./row-index.mjs, a CSV's line break inside quotes staying in its
// record). Two answers, both reads alone (nothing of the file, nor of what Gallery keeps of it, written):
//   - where it is: its bytes' range in the file (`start`, `end`: its line ending left out) and its lines as the source view's page
//     counts them (`line`, `endLine`, from 1): the text page up to TEXT_LIMITED_LIMIT (20 MB) counts a line break as CodeMirror
//     does (LF, CRLF and a CR alone each one), the stream's window past it as its index does (LF and CRLF, or a CR alone for a file
//     whose first 64 KB hold CRs and no LF: src/server/text-kinds/stream.mjs). A record of a CSV with a line break in a quoted
//     cell spans its lines; a byte order mark is no line's. Counted a chunk at a time, never the file whole in memory, each file's
//     counts kept every POINT_BYTES so that the next record is counted from the nearest one (a 200 MB JSONL's last record read
//     once, then those near it at once);
//   - its words (复制原始记录): the record's bytes as the file holds them, read in the file's encoding (a CSV's dialect's, a JSONL's
//     UTF-8, strictly: a line that is not is refused, never its replacement characters), several of them joined by the file's own
//     line ending, RAW_COPY_ROWS records and RAW_COPY_BYTES bytes at most.
//   - the records that do not read (B4: the raw lines are written as the reader typed them, a line that is no record all the same):
//     the first ones (BAD_SHOWN: each its number, its hash, its lines, as `place` has them, and the start of what it holds) and how
//     many there are, BAD_MOST at most: a CSV's
//     record whose quote never closes or runs on past its closing quote (src/formats/csv/index.mjs cellsOf's `loose`), a JSONL's line
//     that is not UTF-8 or no JSON (a blank one is no record, never bad); one past ROW_MOST too (read whole for it once the walk is
//     done: a quote typed and never closed takes the rest of the file into its record, a MB of it as often as not; its hash none, as
//     the page's rows past ROW_MOST have none, `place` taking the record at its number). Of a file
//     of RAW_EDIT_MOST at most (one the 原文 view edits), read once from its start; a larger one is never read whole for it (its rows
//     each say they do not read, as ever).
// A record is the row at `n` when its bytes still hash to `h` (the page's: a row past ROW_MOST has none, the row at `n` taken as
// it is); else the one row of those bytes among the NEARBY rows round it (rows put in or taken out above it since); else none:
// `changed` (the file another now: the page reads it again).

/** Records 复制原始记录 copies at once at most, and their bytes in all at most. */
export const RAW_COPY_ROWS = 1000;
export const RAW_COPY_BYTES = 4 * 1024 * 1024;
/** A record the page names is looked for this many rows above and below its number when its bytes are not at it. */
export const NEARBY = 64;
const CHUNK = 1 << 20;
/** The records that do not read a file's `bad` counts at most. */
export const BAD_MOST = 1000;
/** Those of them it tells one by one, and the characters of each one's words. */
export const BAD_SHOWN = 5;
const BAD_WORDS = 120;
/** A file's count of line breaks kept every this many bytes as it is read (the next record counted from the nearest). */
export const POINT_BYTES = 4 << 20;
/** The files whose counts are kept, at most: the one used longest ago goes first. */
const FILES_KEPT = 8;
const SAMPLE = 64 * 1024;
const CR = 13;
const LF = 10;

// The occurrences of byte `code` in buffer[from, to).
function countByte(buffer, code, from, to) {
  let count = 0;
  for (let at = buffer.indexOf(code, from); at >= 0 && at < to; at = buffer.indexOf(code, at + 1)) count++;
  return count;
}

/**
 * The line breaks in buffer[from, to) by rule `mode`: "any" (CodeMirror's: LF, CRLF and a CR alone each one), "lf" (LF, a CRLF
 * one, a CR alone none), "cr" (a CR alone each one, the stream's for a file of CRs). `unit` 1 (UTF-8, GB18030, a single-byte code)
 * or 2 (UTF-16, `big` for big-endian: a unit's boundary from `from`). `state.cr`: the unit before `from` was a CR (a CRLF split
 * between two reads counted once), carried on to the next read.
 */
export function countBreaks(buffer, from, to, { unit = 1, big = false, mode = "any" } = {}, state = { cr: false }) {
  if (to <= from) return 0;
  if (unit === 1) {
    if (mode === "lf") return countByte(buffer, LF, from, to);
    if (mode === "cr") return countByte(buffer, CR, from, to);
    let pairs = state.cr && buffer[from] === LF ? 1 : 0;
    let crs = 0;
    for (let at = buffer.indexOf(CR, from); at >= 0 && at < to; at = buffer.indexOf(CR, at + 1)) {
      crs++;
      if (at + 1 < to && buffer[at + 1] === LF) pairs++;
    }
    state.cr = buffer[to - 1] === CR;
    return crs + countByte(buffer, LF, from, to) - pairs;
  }
  let count = 0;
  let cr = state.cr;
  for (let at = from; at + 1 < to; at += 2) {
    const code = big ? (buffer[at] << 8) | buffer[at + 1] : buffer[at] | (buffer[at + 1] << 8);
    if (code === LF) {
      if (mode === "lf" || (mode === "any" && !cr)) count++;
    } else if (code === CR && mode !== "lf") count++;
    cr = code === CR;
  }
  state.cr = cr;
  return count;
}

/**
 * How the source view's page counts the lines of a file of `size` bytes whose first bytes are `sample` (after its byte order mark of
 * `bom` bytes), read in units of `unit`: "any" up to TEXT_LIMITED_LIMIT (the text page's CodeMirror), past it the stream's rule,
 * "cr" for a sample with a CR and no LF, else "lf".
 */
export function lineRule(size, sample, { unit = 1, big = false, bom = 0 } = {}) {
  if (size <= TEXT_LIMITED_LIMIT) return "any";
  const lf = countBreaks(sample, bom, sample.length - ((sample.length - bom) % unit), { unit, big, mode: "lf" });
  if (lf > 0) return "lf";
  return countBreaks(sample, bom, sample.length - ((sample.length - bom) % unit), { unit, big, mode: "cr" }) > 0 ? "cr" : "lf";
}

// The line breaks of file `handle` in [from, to), a chunk at a time; `onChunk(pos, count, state)` after each (pos: the bytes read to).
async function breaksIn(handle, from, to, rule, state, onChunk = null) {
  const buffer = Buffer.allocUnsafe(CHUNK);
  let pos = from;
  let count = 0;
  while (pos < to) {
    const { bytesRead } = await handle.read(buffer, 0, Math.min(CHUNK, to - pos), pos);
    if (bytesRead <= 0) break;
    const limit = rule.unit === 2 ? bytesRead & ~1 : bytesRead;
    if (limit <= 0) break;
    count += countBreaks(buffer, 0, limit, rule, state);
    pos += limit;
    onChunk?.(pos, count, state);
  }
  return count;
}

/**
 * The raw records of a folder's data files: `rawOf(docId)` (./folder-data.mjs's: the file, its format, encoding, unit, byte order
 * mark, line ending and header, `read(row, count)` its rows from file row `row`, `hash(bytes)` a row's as the page has it), or null.
 * Returns { answer(docId, body) -> [status, answer], place(docId, record), words(docId, records), forget(docId) }.
 */
export function createDataRaw({ rawOf }) {
  const kept = new Map(); // doc id -> { key, points: [{ at, lines, cr }] } (the one used last at the end)

  // The row the page's record { n, h } is in the file now (above), or null.
  async function findRow(raw, { n, h }) {
    const row = n - 1 + raw.header;
    const holds = (found) => found.size <= ROW_MOST && raw.hash(found.bytes) === h;
    const [at] = await raw.read(row, 1);
    if (at && at.row === row && (!h || holds(at))) return at;
    if (!h) return null;
    const from = Math.max(raw.header, row - NEARBY);
    const same = (await raw.read(from, row - from + NEARBY + 1)).filter(holds);
    return same.length === 1 ? same[0] : null;
  }

  // The counts kept of doc `docId`'s file as it is now (`key`: its version, size, time and rule), a new list for another.
  function pointsOf(docId, key) {
    let entry = kept.get(docId);
    if (entry) kept.delete(docId);
    if (!entry || entry.key !== key) entry = { key, points: [{ at: 0, lines: 0, cr: false }] };
    kept.set(docId, entry);
    while (kept.size > FILES_KEPT) kept.delete(kept.keys().next().value);
    return entry.points;
  }

  // The line breaks before byte `offset` of the file (`rule`'s), from the nearest count kept at or before it, the counts on the way kept.
  async function breaksBefore(points, handle, offset, rule) {
    let low = 0;
    for (let at = 1; at < points.length; at++) if (points[at].at <= offset) low = at;
    const from = points[low];
    const state = { cr: from.cr };
    let last = from.at;
    const made = [];
    const count = await breaksIn(handle, from.at, offset, rule, state, (pos, sofar, now) => {
      if (pos - last >= POINT_BYTES && pos < offset) {
        made.push({ at: pos, lines: from.lines + sofar, cr: now.cr });
        last = pos;
      }
    });
    if (made.length) points.splice(low + 1, 0, ...made);
    return { lines: from.lines + count, cr: state.cr };
  }

  /** Where the record { n, h } is in doc `docId`'s file: [status, answer] (above). */
  async function place(docId, record) {
    const raw = await rawOf(docId);
    if (!raw) return [404, { ok: false, reason: "missing" }];
    const found = await findRow(raw, record);
    if (!found) return [409, { ok: false, reason: "changed" }];
    const handle = await fs.open(raw.file, "r");
    try {
      const stat = await handle.stat();
      const sample = Buffer.alloc(Math.min(SAMPLE, stat.size));
      const { bytesRead } = await handle.read(sample, 0, sample.length, 0);
      const unit = { unit: raw.unit, big: raw.big };
      const mode = lineRule(stat.size, sample.subarray(0, bytesRead), { ...unit, bom: raw.bom });
      const rule = { ...unit, mode };
      // A JSONL past 20 MB: the stream's lines are its rows (both LF and CRLF, a CR alone neither), its record the line of its row.
      if (raw.format === "jsonl" && mode === "lf") return [200, { ok: true, n: found.row + 1, start: found.start, end: found.end, size: found.size, line: found.row + 1, endLine: found.row + 1, lines: "stream" }];
      const points = pointsOf(docId, `${raw.version}|${stat.size}|${stat.mtimeMs}|${mode}`);
      const before = await breaksBefore(points, handle, found.start, rule);
      const within = await breaksIn(handle, found.start, found.end, rule, { cr: before.cr });
      const line = before.lines + 1;
      return [200, { ok: true, n: found.row - raw.header + 1, start: found.start, end: found.end, size: found.size, line, endLine: line + within, lines: mode === "any" ? "text" : "stream" }];
    } finally {
      await handle.close().catch(() => {});
    }
  }

  /** The words of records `records` (each { n, h }) as doc `docId`'s file holds them, joined by its line ending: [status, answer]. */
  async function words(docId, records) {
    const raw = await rawOf(docId);
    if (!raw) return [404, { ok: false, reason: "missing" }];
    const decoder = raw.format === "csv" ? new TextDecoder(raw.encoding, { ignoreBOM: true }) : new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
    const handle = await fs.open(raw.file, "r");
    try {
      const texts = [];
      let bytes = 0;
      for (const record of records) {
        const found = await findRow(raw, record);
        if (!found) return [409, { ok: false, reason: "changed", n: record.n }];
        bytes += found.size;
        if (bytes > RAW_COPY_BYTES) return [413, { ok: false, reason: "large", most: RAW_COPY_BYTES }];
        let own = found.bytes;
        if (own.length < found.size) {
          own = Buffer.alloc(found.size);
          const { bytesRead } = await handle.read(own, 0, found.size, found.start);
          own = own.subarray(0, bytesRead);
        }
        try {
          texts.push(decoder.decode(own));
        } catch {
          return [422, { ok: false, reason: "encoding", n: record.n }];
        }
      }
      const eol = raw.format === "csv" ? new TextDecoder(raw.encoding, { ignoreBOM: true }).decode(raw.eol) : raw.eol.toString("utf8");
      return [200, { ok: true, text: texts.join(eol || "\n"), count: texts.length, bytes }];
    } finally {
      await handle.close().catch(() => {});
    }
  }

  /** The records of doc `docId`'s file that do not read (above): [status, { ok, checked, bad: { n, h, line, endLine, text, count, more, rows } | null }], `rows` the first ones, each { n, h, line, endLine, text }. */
  async function bad(docId) {
    const raw = await rawOf(docId);
    if (!raw) return [404, { ok: false, reason: "missing" }];
    if (!(raw.size <= RAW_EDIT_MOST) || !raw.cut) return [200, { ok: true, checked: false, bad: null }];
    const csv = raw.format === "csv";
    const decoder = new TextDecoder(csv ? raw.encoding : "utf-8", { fatal: !csv, ignoreBOM: true });
    const fails = (bytes) => {
      if (csv) return Boolean(raw.dialect && cellsOf(decoder.decode(bytes).replace(/\r$/, ""), raw.dialect).loose);
      let text;
      try {
        text = decoder.decode(bytes);
      } catch {
        return true;
      }
      return Boolean(lineOf(text).error);
    };
    // The start of a record's words, on one line (a byte cut in the middle of a character left out).
    const loose = new TextDecoder(csv ? raw.encoding : "utf-8", { ignoreBOM: true });
    const wordsOf = (bytes) => {
      const text = loose.decode(bytes.subarray(0, BAD_WORDS * 4), { stream: true }).replace(/\s+/g, " ").trim();
      return text.length > BAD_WORDS || bytes.length > BAD_WORDS * 4 ? `${text.slice(0, BAD_WORDS)}…` : text;
    };
    const first = []; // the first ones, by their numbers
    let count = 0;
    const long = []; // the records past ROW_MOST: [start, end, n] (in a file of RAW_EDIT_MOST, one at most)
    await walk(raw.file, {
      offset: raw.bom, row: 0, cut: raw.cut, chunk: 256 * 1024,
      visit: (row, start, end, bytes, facts) => {
        if (row < raw.header || !bytes) return true;
        if (facts.size > ROW_MOST) {
          long.push([start, end, row - raw.header + 1]);
          return true;
        }
        if (!fails(bytes)) return true;
        count++;
        if (first.length < BAD_SHOWN) first.push({ n: row - raw.header + 1, h: raw.hash(bytes), text: wordsOf(bytes) });
        return count < BAD_MOST;
      },
    });
    if (long.length) {
      const handle = await fs.open(raw.file, "r");
      try {
        for (const [start, end, n] of long) {
          const bytes = Buffer.alloc(end - start);
          const { bytesRead } = await handle.read(bytes, 0, bytes.length, start);
          if (!fails(bytes.subarray(0, bytesRead))) continue;
          count = Math.min(count + 1, BAD_MOST);
          first.push({ n, h: null, text: wordsOf(bytes.subarray(0, bytesRead)) });
        }
      } finally {
        await handle.close().catch(() => {});
      }
    }
    if (!first.length) return [200, { ok: true, checked: true, bad: null }];
    const rows = [];
    for (const each of first.sort((one, other) => one.n - other.n).slice(0, BAD_SHOWN)) {
      const [, where] = await place(docId, each);
      rows.push({ n: each.n, h: each.h, line: where.ok ? where.line : null, endLine: where.ok ? where.endLine : null, text: each.text });
    }
    return [200, { ok: true, checked: true, bad: { ...rows[0], count, more: count >= BAD_MOST, rows } }];
  }

  // A record as a request names it: { n (a whole number from 1), h (a hash, or none) }, or null.
  const recordOf = (given) => {
    if (!given || typeof given !== "object" || Array.isArray(given)) return null;
    const { n, h } = given;
    if (!Number.isSafeInteger(n) || n < 1) return null;
    if (h !== undefined && h !== null && (typeof h !== "string" || h.length > 64)) return null;
    return { n, h: typeof h === "string" ? h : "" };
  };

  return {
    /**
     * POST /__gallery/folder/data-raw { slug, rows: [{ n, h }], want: "place" | "words" }: where the first record is ({ ok, n,
     * start, end, size, line, endLine, lines }) or the words of every one ({ ok, text, count, bytes }); refused `body`, `missing`,
     * `changed` (with the record's `n` for words), `many`, `large`, `encoding` (a JSONL's line that is not UTF-8, its `n`). { slug,
     * want: "bad" } (B4): the records that do not read (bad above), no rows named.
     */
    async answer(docId, body) {
      if (body?.want === "bad") return bad(docId);
      const given = Array.isArray(body?.rows) ? body.rows : null;
      if (!given?.length) return [400, { ok: false, reason: "body" }];
      if (given.length > RAW_COPY_ROWS) return [413, { ok: false, reason: "many", most: RAW_COPY_ROWS }];
      const records = given.map(recordOf);
      if (records.some((record) => !record)) return [400, { ok: false, reason: "body" }];
      if (body.want === "words") return words(docId, records);
      if (body.want !== undefined && body.want !== "place") return [400, { ok: false, reason: "body" }];
      return place(docId, records[0]);
    },
    place,
    words,
    bad,
    /** Doc `docId`'s counts forgotten (its file gone). */
    forget: (docId) => kept.delete(docId),
  };
}
