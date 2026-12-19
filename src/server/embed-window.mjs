import { createHash } from "node:crypto";
import { EMBED_LIMITS } from "../shared/host-capabilities.mjs";
import { TEXT_LINE_SHOWN } from "../shared/text-tiers.mjs";
import { snapshotViews } from "./snapshot-page.mjs";

// A large text in an embedded panel, a window of its lines at a time (docs/folders.md "A large text in the embed"; the multi-host
// plan's H17, 3.8): a text past EMBED_LIMITS.edit (2 MB) and up to EMBED_LIMITS.window (20 MB) is shown read only by the panel's
// windowed page (src/editor/page/embed-stream.mjs: the folders' stream page over the embed's window), never sent whole: the embed
// source (./embed-source.mjs) asks this module for the lines of a window as the page scrolls (/e/<capability>/window). Of each
// version it keeps an index alone, never the words: where every STEP-th line starts (its byte, and its offset in UTF-16 units of
// the text without its byte order mark), how many lines there are, how long the text is. The words of a window are read again of
// the panel's own content source at each ask (./embed-content.mjs):
//   - a source whose words are in memory (`text()`: a host's buffer) is read in place, nothing copied;
//   - any other by its bytes, a part at a time (`bytes(start, end)`: a snapshot's object read off the disk, ./snapshot-store.mjs
//     range; a file's where it is, ./embed-file.mjs), never the whole in memory: its index made of parts of CHUNK bytes in turn, hashed as they come (bytes that are not
//     the version's hash are no version of it: "missing"); a part whose `stamp` is not the one the index was made at (the object
//     changed on the disk) is "changed", and the index is made again at the next ask.
// Lines are the embed's (src/shared/text-lines.mjs): LF, CRLF and a CR alone each end one, a final line ending starts none, an empty
// text has one line; offsets are UTF-16 units of the text without its byte order mark. A line of a window is { t, m?, e? }: `t` its
// words, its first TEXT_LINE_SHOWN characters (a window of whole lines, `whole`: all of them, the window's lines WHOLE_MOST
// characters in all), `m` the characters cut (exactly), `e` its ending where it is not LF (2 CRLF, 3 a CR alone, 0 none: the
// last line). Indexes are kept by version (the way it is read, the kind of its source, its hash, its size), INDEXES_MOST at most,
// the one used longest ago let go first: the panels of one version share one (of one kind of source: a snapshot's parts are stamped
// by its object's time, a file's by its hash, so that an index made of one is never read by the other's); a panel's own source is
// what each window reads, never another's.

/** The lines a window gives at most. */
export const WINDOW_MOST = 400;
/** The lines a windowed page is sent with (more than a screen's). */
export const WINDOW_FIRST = 100;
/** The characters a window of whole lines (`whole`: a quote's) gives at most, all its lines together. */
export const WHOLE_MOST = 1_000_000;
/** The versions whose index is kept at most. */
export const INDEXES_MOST = 8;
/** A checkpoint every this many lines. */
const STEP = 128;
/** Bytes read at a time to make an index. */
const CHUNK = 1 << 20;
/** Bytes read at a time for a window, first (twice as many each time after, CHUNK at most). */
const PART = 64 * 1024;
const LF = 10;
const CR = 13;

/**
 * Whether a document `meta` ({ size, format }: a content source's meta) is shown by the windowed page (above): a text's source or a
 * data file's raw lines (a format of a source view or a raw one; not a picture), past EMBED_LIMITS.edit and up to
 * EMBED_LIMITS.window. A Markdown document past 2 MB is never rendered in the embed (its source alone, src/shared/host-capabilities.mjs),
 * so the page any of its views is shown as is its source's.
 */
export function windowedOf(meta) {
  if (!meta || !Number.isSafeInteger(meta.size) || meta.size <= EMBED_LIMITS.edit || meta.size > EMBED_LIMITS.window) return false;
  // (A picture's view is its own alone: neither of these.)
  const views = snapshotViews(meta.format);
  return views.includes("raw") || views.includes("source");
}

const DIGITS = /^\d{1,10}$/;
const HASH = /^[0-9a-f]{64}$/;
const KEYS = new Set(["from", "count", "whole", "offset", "v"]);
/**
 * What a window's request asks (`query`: its URLSearchParams), held to index `index` ({ total, length }): { ok: true, kind: "lines",
 * from, count, whole, version } (`from` from 0, `count` cut to the lines left), { ok: true, kind: "offset", offset, version } (the
 * line an offset is on), or { ok: false, reason: "shape" (a key of no window, one twice, a value of no such number) | "range" (a line
 * past the last, a count of none or past WINDOW_MOST, an offset past the text's end) }. Every number is written in decimal digits
 * alone; `v`, the version the page shows (its SHA-256, lowercase hex: `version`, null where none is said), is the one the lines
 * must be of.
 */
export function windowAsk(query, { total, length }) {
  const seen = new Set();
  for (const key of query.keys()) {
    if (!KEYS.has(key) || seen.has(key)) return { ok: false, reason: "shape" };
    seen.add(key);
  }
  const number = (key) => {
    const value = query.get(key);
    return DIGITS.test(value ?? "") ? Number(value) : null;
  };
  if (seen.has("v") && !HASH.test(query.get("v"))) return { ok: false, reason: "shape" };
  const version = seen.has("v") ? query.get("v") : null;
  if (seen.has("offset")) {
    if (seen.size !== (version === null ? 1 : 2)) return { ok: false, reason: "shape" };
    const offset = number("offset");
    if (offset === null) return { ok: false, reason: "shape" };
    return offset > length ? { ok: false, reason: "range" } : { ok: true, kind: "offset", offset, version };
  }
  if (!seen.has("from")) return { ok: false, reason: "shape" };
  const from = number("from");
  const count = seen.has("count") ? number("count") : WINDOW_FIRST;
  if (from === null || count === null) return { ok: false, reason: "shape" };
  if (seen.has("whole") && query.get("whole") !== "1") return { ok: false, reason: "shape" };
  if (from >= total || count < 1 || count > WINDOW_MOST) return { ok: false, reason: "range" };
  return { ok: true, kind: "lines", from, count: Math.min(count, total - from), whole: seen.has("whole"), version };
}

// ---------- the lines of a text ----------

// The words of `bytes` (a line's first ones, perhaps cut inside a character: what is not whole at its end left out).
const decodeHead = (bytes) => new TextDecoder("utf-8").decode(bytes, { stream: true });
// `text` cut at `most` UTF-16 units, never between a surrogate pair's two halves.
function cutUnits(text, most) {
  if (text.length <= most) return text;
  let stop = most;
  const code = text.charCodeAt(stop - 1);
  if (code >= 0xd800 && code <= 0xdbff) stop--;
  return text.slice(0, stop);
}
const endingOf = (found) => (found === "\r\n" ? 2 : found === "\r" ? 3 : 1);
/** The UTF-16 units of a line's ending (a window's `e`: 0 none, 1 LF, 2 CRLF, 3 CR). */
export const endingUnits = (ending) => (ending === 2 ? 2 : ending === 0 ? 0 : 1);
// The UTF-16 units a UTF-8 byte adds: its lead byte's (two for a character past the BMP), none for a following byte.
const unitsOf = (byte) => (byte < 0x80 ? 1 : byte < 0xc0 ? 0 : byte < 0xf0 ? 1 : 2);

// The index of a text in memory: its checkpoints' UTF-16 offsets alone.
function indexText(text) {
  const bom = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  const units = [0];
  let lines = 1; // lines started
  let last = bom; // where the last one started
  const ending = /\r\n|\r|\n/g;
  ending.lastIndex = bom;
  for (let found = ending.exec(text); found; found = ending.exec(text)) {
    last = found.index + found[0].length;
    if (lines % STEP === 0) units.push(last - bom);
    lines++;
  }
  // (A final line ending starts no line; an empty text has one.)
  const total = lines > 1 && last === text.length ? lines - 1 : lines;
  return { total, length: text.length - bom, bom, units: Float64Array.from(units.slice(0, Math.ceil(total / STEP))), bytes: null, stamp: null };
}

/**
 * The index of a source read by its bytes (`read(start, end)` → { ok, bytes, stamp? }, `size` its bytes in all), hashed as it is
 * read (`sha256`, when said, the version's: bytes of another hash, null). { total, length, bom (its bytes), units, bytes, stamp } or
 * null (a part not read, of another stamp, or another hash).
 */
async function indexBytes(read, size, sha256) {
  const hash = createHash("sha256");
  const units = [0];
  const bytes = [0];
  let stamp;
  let lines = 1; // lines started
  let unit = 0; // UTF-16 units so far, of the text past its byte order mark
  let at = 0; // the byte the next part starts at
  let bom = 0;
  let cr = false; // the byte before was a CR (an LF now is the same ending)
  let last = 0; // the byte the last line started at
  // A line started at byte `start`, at offset `unit`: a checkpoint where it is one.
  const started = (start) => {
    last = start;
    if (lines % STEP === 0) {
      bytes.push(start);
      units.push(unit);
    }
    lines++;
  };
  while (at < size) {
    const part = await read(at, Math.min(size, at + CHUNK));
    if (!part?.ok || !(part.bytes instanceof Uint8Array) || part.bytes.length === 0) return null;
    if (stamp === undefined) stamp = part.stamp ?? null;
    else if ((part.stamp ?? null) !== stamp) return null;
    const chunk = part.bytes;
    hash.update(chunk);
    let index = 0;
    if (at === 0 && chunk[0] === 0xef && chunk[1] === 0xbb && chunk[2] === 0xbf) {
      bom = 3;
      index = 3;
      last = 3;
      bytes[0] = 3;
    }
    for (const length = chunk.length; index < length; index++) {
      const byte = chunk[index];
      unit += unitsOf(byte);
      if (byte === LF) {
        if (cr) {
          // (The LF of a CRLF: the line the CR started starts after it.)
          cr = false;
          last = at + index + 1;
          if ((lines - 1) % STEP === 0) {
            bytes[bytes.length - 1] = last;
            units[units.length - 1] = unit;
          }
          continue;
        }
        started(at + index + 1);
      } else if (byte === CR) {
        started(at + index + 1);
        cr = true;
        continue;
      }
      cr = false;
    }
    at += chunk.length;
  }
  if (sha256 && hash.digest("hex") !== sha256) return null;
  const total = lines > 1 && last === size ? lines - 1 : lines;
  const kept = Math.ceil(total / STEP);
  return { total, length: unit, bom, units: Float64Array.from(units.slice(0, kept)), bytes: Float64Array.from(bytes.slice(0, kept)), stamp: stamp ?? null };
}

/**
 * The lines of a source read by its bytes from checkpoint `point` ({ line, byte, unit }), each told to `visit({ line, start (its
 * offset), length (its UTF-16 units), ending (0 none, 1 LF, 2 CRLF, 3 CR), head (its first `keep` bytes, from line `keepFrom` on) })`
 * till it says false or the text ends. Resolves true, or false where a part could not be read (or its stamp is not `stamp`).
 */
async function walkBytes({ read, size, stamp, point, keep, keepFrom, visit }) {
  let at = point.byte;
  let step = PART;
  let line = point.line;
  let start = point.unit;
  let length = 0; // the line's UTF-16 units so far
  let head = []; // its first bytes kept
  let held = 0;
  let any = false; // the line has a byte
  let cr = false; // the part before ended in a CR
  let stopped = false;
  const emit = (ending) => {
    const going = visit({ line, start, length, ending, head: head.length === 1 ? head[0] : Buffer.concat(head) });
    start += length + endingUnits(ending);
    line++;
    length = 0;
    head = [];
    held = 0;
    any = false;
    if (going === false) stopped = true;
  };
  // The bytes `from` to `to` of `chunk` the line's.
  const take = (chunk, from, to) => {
    if (to <= from) return;
    any = true;
    if (line >= keepFrom && held < keep) {
      const taken = chunk.subarray(from, Math.min(to, from + (keep - held)));
      head.push(Buffer.from(taken));
      held += taken.length;
    }
  };
  while (at < size && !stopped) {
    const part = await read(at, Math.min(size, at + step));
    if (!part?.ok || !(part.bytes instanceof Uint8Array) || part.bytes.length === 0) return false;
    if (stamp !== null && (part.stamp ?? null) !== stamp) return false;
    step = Math.min(CHUNK, step * 2);
    const chunk = part.bytes;
    const end = chunk.length;
    let index = 0;
    if (cr) {
      cr = false;
      if (chunk[0] === LF) {
        emit(2);
        index = 1;
      } else emit(3);
      if (stopped) break;
    }
    let from = index;
    for (; index < end && !stopped; index++) {
      const byte = chunk[index];
      if (byte === LF || byte === CR) {
        take(chunk, from, index);
        if (byte === LF) emit(1);
        else if (index + 1 === end) {
          // (A CR at the part's end: what the next part starts with says whether it is a CRLF.)
          cr = true;
          from = end;
          break;
        } else if (chunk[index + 1] === LF) {
          index++;
          emit(2);
        } else emit(3);
        from = index + 1;
        continue;
      }
      length += unitsOf(byte);
    }
    if (stopped) break;
    take(chunk, from, end);
    at += end;
  }
  if (stopped) return true;
  // The text's end: a CR there ends its line; words after the last ending are a line; nothing after a final ending is none (but an
  // empty text's one line).
  if (cr) emit(3);
  else if (any || (line === 0 && start === 0)) emit(0);
  return true;
}

/** The lines of text `text` (in memory, its byte order mark `bom` units) from checkpoint `point`, told to `visit` as walkBytes does, `words` (its first `keep` units) for `head`. */
function walkText({ text, bom, point, keep, keepFrom, visit }) {
  const ending = /\r\n|\r|\n/g;
  let at = point.unit + bom;
  let line = point.line;
  ending.lastIndex = at;
  for (;;) {
    const found = ending.exec(text);
    const end = found ? found.index : text.length;
    if (!found && end === at && line > 0) return true; // nothing after a final ending
    const words = line >= keepFrom && keep > 0 ? text.slice(at, Math.min(end, at + keep)) : "";
    const going = visit({ line, start: at - bom, length: end - at, ending: found ? endingOf(found[0]) : 0, words });
    if (going === false || !found) return true;
    at = found.index + found[0].length;
    line++;
  }
}

/**
 * The windows of large texts (above): { of(content, { meta }), lines(content, index, ask), lineAt(content, index, offset), kept()
 * (the indexes held: the tests'), forget() }. `most` the indexes kept (INDEXES_MOST).
 */
export function createTextWindows({ most = INDEXES_MOST } = {}) {
  const indexes = new Map(); // key -> index (the one used last, last)
  const making = new Map(); // key -> the index being made (panels of one version opened at once: one read of it)
  let gens = 0;
  const keep = (key, made) => {
    indexes.delete(key);
    indexes.set(key, made);
    while (indexes.size > most) indexes.delete(indexes.keys().next().value);
    return made;
  };
  const kindOf = (content) => (typeof content.text === "function" ? "text" : "bytes");

  /**
   * The index of `content`'s words as they are now (`meta` its meta() of now, asked when not given): { ok: true, index: { key, kind,
   * gen, total, length, size, bom, sha256, version, units, bytes, stamp } } or { ok: false, reason } (the source's; "missing" for
   * bytes that are not the version's hash, "changed" for words that changed as they were read). Its `gen` the index's own, made
   * anew with it (the embed source's pages and windows say the panel's own instead: an index is shared, and kept by version).
   */
  async function of(content, { meta = null } = {}) {
    const now = meta ?? (await content.meta());
    if (!now?.ok) return { ok: false, reason: now?.reason ?? "missing" };
    const kind = kindOf(content);
    // (Its source's kind too: the stamps of one kind's parts are never another's, ./embed-file.mjs and ./snapshot-store.mjs range.)
    const key = `${kind} ${content.kind ?? ""} ${now.sha256} ${now.size}`;
    const known = indexes.get(key);
    if (known) return { ok: true, index: keep(key, known) };
    if (making.has(key)) return making.get(key);
    const being = (async () => {
      let made;
      if (kind === "text") {
        const read = await content.text();
        if (!read?.ok || typeof read.text !== "string") return { ok: false, reason: read?.reason ?? "missing" };
        if (read.meta?.sha256 !== now.sha256) return { ok: false, reason: "changed" };
        made = indexText(read.text);
      } else {
        made = await indexBytes((start, end) => content.bytes(start, end), now.size, typeof now.sha256 === "string" ? now.sha256 : null);
        if (!made) return { ok: false, reason: "missing" };
      }
      return { ok: true, index: keep(key, Object.freeze({ ...made, key, kind, gen: ++gens, size: now.size, sha256: now.sha256 ?? null, version: now.version ?? null })) };
    })();
    making.set(key, being);
    try {
      return await being;
    } finally {
      making.delete(key);
    }
  }

  // The checkpoint at or before line `line` (from 0); the one at or before offset `offset`.
  const pointAt = (index, line) => {
    const step = Math.min(index.units.length - 1, Math.floor(line / STEP));
    return { line: step * STEP, unit: index.units[step], byte: index.bytes ? index.bytes[step] : 0 };
  };
  const pointBefore = (index, offset) => {
    let [low, high] = [0, index.units.length - 1];
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (index.units[middle] <= offset) low = middle;
      else high = middle - 1;
    }
    return { line: low * STEP, unit: index.units[low], byte: index.bytes ? index.bytes[low] : 0 };
  };
  // Walk `content`'s lines of `index` from `point`, their words kept (`keepUnits` characters) from line `keepFrom`.
  async function walk(content, index, point, keepUnits, keepFrom, visit) {
    if (index.kind === "text") {
      const read = await content.text();
      if (!read?.ok || read.meta?.sha256 !== index.sha256) return false;
      return walkText({ text: read.text, bom: index.bom, point, keep: keepUnits, keepFrom, visit });
    }
    // (Bytes enough for `keepUnits` characters: three a unit at most, four for a character of two.)
    const ok = await walkBytes({ read: (start, end) => content.bytes(start, end), size: index.size, stamp: index.stamp, point, keep: keepUnits * 3 + 4, keepFrom, visit });
    // (An object that changed on the disk: its index made again at the next ask.)
    if (!ok) indexes.delete(index.key);
    return ok;
  }

  /**
   * Lines `from` to `from + count` (windowAsk's) of `content`'s version `index`: { ok: true, gen, total, size, length, from, at (the
   * first line's offset), lines } (above), or { ok: false, reason: "changed" } (its words are not that version's now).
   */
  async function lines(content, index, { from, count, whole = false }) {
    const out = [];
    let at = null;
    let budget = WHOLE_MOST;
    const ok = await walk(content, index, pointAt(index, from), whole ? WHOLE_MOST : TEXT_LINE_SHOWN, from, ({ line, start, length, ending, head, words }) => {
      if (line < from) return true;
      // (A window of whole lines stops before a line its budget cannot hold whole; its first line is cut where it must be.)
      if (whole && out.length > 0 && length > budget) return false;
      const text = cutUnits(words ?? decodeHead(head), whole ? budget : TEXT_LINE_SHOWN);
      if (at === null) at = start;
      budget -= text.length;
      const row = { t: text };
      if (length > text.length) row.m = length - text.length;
      if (ending !== 1) row.e = ending;
      out.push(row);
      return out.length < count;
    });
    if (!ok || out.length === 0) return { ok: false, reason: "changed" };
    return { ok: true, gen: index.gen, total: index.total, size: index.size, length: index.length, from, at, lines: out };
  }

  /** The line (from 1) offset `offset` of `content`'s version `index` is on (a line's ending its line's): { ok, gen, line, start } or { ok: false, reason: "changed" }. */
  async function lineAt(content, index, offset) {
    let found = null;
    const ok = await walk(content, index, pointBefore(index, offset), 0, Infinity, ({ line, start, length, ending }) => {
      if (ending === 0 || offset < start + length + endingUnits(ending)) {
        found = { line: line + 1, start };
        return false;
      }
      return true;
    });
    if (!ok) return { ok: false, reason: "changed" };
    // (Right after a final line ending: the last line's, as textDoc says.)
    if (found === null) return { ok: true, gen: index.gen, line: index.total, start: null };
    return { ok: true, gen: index.gen, line: Math.min(found.line, index.total), start: found.start };
  }

  return { of, lines, lineAt, kept: () => [...indexes.keys()], forget: () => indexes.clear() };
}
