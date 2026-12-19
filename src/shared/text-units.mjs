// A file's text and the places in it, the same on the server and on a page (src/core/formats.mjs says
// the contract these serve and exports them again; the browser never loads src/core/, so they live here).
//
// The first part was the core's (1c): the strict reading (STRICT_UTF8, strictText), the baseline a save is made against
// (textBaseline: the bytes, their text, the byte-order mark, the line endings, a place's byte and back), a units plan's bytes
// (bytesWithUnits), what changed between two texts (unitsBetween) and an edit surface's batches (createEditBatches).
//
// The second is the text surface's (MF-3, src/editor/page/text-view/): the text an editor shows of a file and the way back to
// the file's own (textLayout, unitsOfChanges). CodeMirror holds a text with no byte-order mark and every line ending one "\n"
// (its own lines, split at "\r\n", "\r" and "\n"); the file keeps its mark and each line's own ending. textLayout keeps, line by
// line, where the line starts in both and how it ends in the file; unitsOfChanges turns the editor's changes (places of the text it
// shows, "\n" for a line break) into a units plan of the file's text: every place moved back by the lines before it, a line break
// typed written as the file's (all its lines alike: theirs; none: "\n"; mixed: that of the line it was typed on, the one before
// when that line is the last), never so that a CR and an LF the edit put side by side read as one line ending ("\r" + "\n" would
// be one CRLF: the break the reader typed would be lost), never inside a pair of a character beyond the BMP (a range cutting one
// takes the whole character), the mark never touched. What it makes is checked before it is given: the file's text with the
// units put in, shown again, must be the editor's text, else no units at all (an error with code "UNFIT": the page says it saved
// nothing and keeps the reader's text).

/** How a SourceHandle reads text: UTF-8, a byte-order mark kept (U+FEFF), a byte that is none an error (TextDecoder's options). */
export const STRICT_UTF8 = Object.freeze({ fatal: true, ignoreBOM: true });

/** The text of `bytes` (a Uint8Array) read strictly (STRICT_UTF8); an error with code "ENCODING" for bytes that are no UTF-8. */
export function strictText(bytes) {
  try {
    return new TextDecoder("utf-8", STRICT_UTF8).decode(bytes);
  } catch {
    throw Object.assign(new Error("its bytes are not UTF-8: read as bytes, never as a text made of replacement characters"), { code: "ENCODING" });
  }
}

// The UTF-8 bytes of the code unit at `index` of `text` (a pair's high half counts the four of the character, its low half
// none): what byteOf and indexOf count by.
const unitBytes = (text, index) => {
  const code = text.charCodeAt(index);
  if (code < 0x80) return 1;
  if (code < 0x800) return 2;
  if (code >= 0xd800 && code <= 0xdbff) return 4;
  if (code >= 0xdc00 && code <= 0xdfff) return 0;
  return 3;
};
/** Whether place `index` of `text` is before the low half of a character beyond the BMP (inside its pair, in a strict text). */
export const lowHalf = (text, index) => index > 0 && index < text.length && text.charCodeAt(index) >= 0xdc00 && text.charCodeAt(index) <= 0xdfff;
const MARK_EVERY = 1024; // code units between two places textBaseline keeps the byte of

/**
 * The baseline a save of `bytes` (a Uint8Array, or a string as UTF-8) is made against (above): { bytes, text (strict: a
 * byte-order mark kept as U+FEFF; an error with code "ENCODING" for bytes that are no UTF-8), bom, eol ("lf", "crlf",
 * "cr", "mixed", "none"), lines ({ lf, crlf, cr }: how many of each), finalNewline, byteOf(index) (the byte a place of the
 * text starts at; a RangeError for one inside a pair), indexOf(byte) (the place a byte starts; a RangeError for one inside
 * a character) }. Pure.
 */
export function textBaseline(bytes) {
  const held = typeof bytes === "string" ? new TextEncoder().encode(bytes) : bytes;
  const text = strictText(held);
  const crlf = (text.match(/\r\n/g) ?? []).length;
  const lf = (text.match(/\n/g) ?? []).length - crlf;
  const cr = (text.match(/\r/g) ?? []).length - crlf;
  const kinds = [["lf", lf], ["crlf", crlf], ["cr", cr]].filter(([, count]) => count > 0).map(([kind]) => kind);
  const marks = [0];
  let total = 0;
  for (let index = 0; index < text.length; index++) {
    if (index > 0 && index % MARK_EVERY === 0) marks.push(total);
    total += unitBytes(text, index);
  }
  if (text.length > 0 && text.length % MARK_EVERY === 0) marks.push(total); // the end of a text a whole number of marks long
  const byteOf = (index) => {
    if (!Number.isInteger(index) || index < 0 || index > text.length) throw new RangeError(`no place ${index} in a text of ${text.length}`);
    if (lowHalf(text, index)) throw new RangeError(`place ${index} is inside a character beyond the BMP`);
    const from = Math.floor(index / MARK_EVERY);
    let at = marks[from];
    for (let unit = from * MARK_EVERY; unit < index; unit++) at += unitBytes(text, unit);
    return at;
  };
  const indexOf = (byte) => {
    if (!Number.isInteger(byte) || byte < 0 || byte > held.length) throw new RangeError(`no byte ${byte} in ${held.length}`);
    let low = 0;
    let high = marks.length - 1;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if (marks[middle] <= byte) low = middle;
      else high = middle - 1;
    }
    let at = marks[low];
    let index = low * MARK_EVERY;
    while (at < byte && index < text.length) at += unitBytes(text, index++);
    if (at === byte && lowHalf(text, index)) index += 1; // the bytes of a pair counted on its high half: past its low one
    if (at !== byte) throw new RangeError(`byte ${byte} is inside a character`);
    return index;
  };
  return Object.freeze({ bytes: held, text, bom: text.charCodeAt(0) === 0xfeff, eol: kinds.length === 0 ? "none" : kinds.length === 1 ? kinds[0] : "mixed", lines: Object.freeze({ lf, crlf, cr }), finalNewline: /[\r\n]$/.test(text), byteOf, indexOf });
}

/**
 * The bytes of baseline `baseline` (textBaseline's) with "units" edits `edits` ([{ start, end, text }], places of its text,
 * in order and apart) put in: every byte outside them the baseline's own, each edit's text as UTF-8. Pure.
 */
export function bytesWithUnits(baseline, edits) {
  const parts = [];
  let at = 0;
  for (const { start, end, text } of edits) {
    if (typeof text.isWellFormed === "function" && !text.isWellFormed()) throw new RangeError("an edit's text holds half of a character beyond the BMP: never written as a replacement character");
    const from = baseline.byteOf(start);
    const to = baseline.byteOf(end);
    if (from < at || to < from) throw new RangeError("the edits are not in order and apart");
    parts.push(baseline.bytes.subarray(at, from), new TextEncoder().encode(text));
    at = to;
  }
  parts.push(baseline.bytes.subarray(at));
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

/**
 * What changed of text `from` to make text `to`, as "units" edits of `from` ([] for none, else one: the span between
 * what they begin and end with alike, never cutting a pair of a character beyond the BMP). Pure.
 */
export function unitsBetween(from, to) {
  if (from === to) return [];
  let start = 0;
  const most = Math.min(from.length, to.length);
  while (start < most && from.charCodeAt(start) === to.charCodeAt(start)) start++;
  if (lowHalf(from, start) || lowHalf(to, start)) start--;
  let tail = 0;
  while (tail < most - start && from.charCodeAt(from.length - 1 - tail) === to.charCodeAt(to.length - 1 - tail)) tail++;
  if (lowHalf(from, from.length - tail) || lowHalf(to, to.length - tail)) tail--;
  return [{ start, end: from.length - tail, text: to.slice(start, to.length - tail) }];
}

/**
 * The batches of an edit surface on text `confirmed` (the file's as last confirmed: a baseline's text): `edit({ start,
 * end, text })` (places of the text the surface shows now) changes what it shows; `take()` the batch to send now ({ id,
 * base (the text its units are of), text (what it makes), units }), null while one is out or nothing changed; `confirm(batch)`
 * its receipt came: the batch's text is the file's, what was typed since stays to send (`pending()`, units of it); `refuse(
 * batch)` it was not written: what it carried stays to send with the rest. Never two batches out at once. Pure.
 */
export function createEditBatches(confirmed) {
  let base = confirmed;
  let current = confirmed;
  let out = null;
  let made = 0;
  return {
    get base() { return base; },
    get current() { return current; },
    get out() { return out; },
    edit({ start, end, text }) {
      if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end < start || end > current.length || typeof text !== "string") throw new RangeError("an edit is a range of the text shown and its new text");
      current = current.slice(0, start) + text + current.slice(end);
      return current;
    },
    take() {
      if (out || current === base) return null;
      out = Object.freeze({ id: ++made, base, text: current, units: unitsBetween(base, current) });
      return out;
    },
    confirm(batch) {
      if (batch !== out) throw new Error("a receipt confirms the batch that is out, and that one alone");
      base = batch.text;
      out = null;
      return unitsBetween(base, current);
    },
    refuse(batch) {
      if (batch !== out) throw new Error("only the batch that is out is refused");
      out = null;
      return unitsBetween(base, current);
    },
    pending: () => unitsBetween(out ? out.text : base, current),
  };
}

// ---------- the text an editor shows, and the way back to the file's ----------
const BREAK = /\r\n|\r|\n/g;
const ENDING_OF = Object.freeze({ lf: "\n", crlf: "\r\n", cr: "\r" });

/** Text `text` as an editor shows it: no byte-order mark at its start, every line ending "\n". Pure. */
export const shownText = (text) => (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text).replace(/\r\n?/g, "\n");

/** Text `text` with units edits `units` ([{ start, end, text }], in order and apart) put in. Pure. */
export function withUnits(text, units) {
  let out = "";
  let at = 0;
  for (const { start, end, text: put } of units) {
    out += text.slice(at, start) + put;
    at = end;
  }
  return out + text.slice(at);
}

/**
 * The layout of a file's text `original` (strict: a byte-order mark as U+FEFF at 0) as an editor shows it: { original, shown
 * (shownText's), bom, eol ("lf", "crlf", "cr", "mixed", "none": textBaseline's), lines (how many: shown's), lineAt(at) (the line
 * a place of `shown` is on, from 0), originOf(at) (the place of `original` a place of `shown` stands for: never inside a CRLF,
 * after the mark), endingOf(line) (the ending of a line in the file: "\n", "\r\n", "\r"; "" for the last), breakFor(line) (the
 * ending a line break typed on line `line` is written with: above) }. Pure.
 */
export function textLayout(original) {
  const bom = original.charCodeAt(0) === 0xfeff;
  const body = bom ? 1 : 0;
  const origins = [body]; // where each line starts in the file's text
  const starts = [0]; // where each line starts in the shown text
  const ends = []; // each line's ending in the file's text; the last line's ""
  const counts = { lf: 0, crlf: 0, cr: 0 };
  BREAK.lastIndex = body;
  let match;
  let removed = body; // how many code units the shown text has fewer than the file's, up to here
  while ((match = BREAK.exec(original))) {
    const ending = match[0];
    ends.push(ending);
    counts[ending === "\n" ? "lf" : ending === "\r\n" ? "crlf" : "cr"] += 1;
    removed += ending.length - 1;
    const next = match.index + ending.length;
    origins.push(next);
    starts.push(next - removed);
  }
  ends.push("");
  const kinds = Object.keys(counts).filter((kind) => counts[kind] > 0);
  const eol = kinds.length === 0 ? "none" : kinds.length === 1 ? kinds[0] : "mixed";
  const shown = shownText(original);
  const lineAt = (at) => {
    if (!Number.isInteger(at) || at < 0 || at > shown.length) throw new RangeError(`no place ${at} in a text of ${shown.length}`);
    let low = 0;
    let high = starts.length - 1;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if (starts[middle] <= at) low = middle;
      else high = middle - 1;
    }
    return low;
  };
  const originOf = (at) => {
    const line = lineAt(at);
    return origins[line] + (at - starts[line]);
  };
  const endingOf = (line) => ends[line] ?? "";
  const breakFor = (line) => {
    if (eol === "none") return "\n";
    if (eol !== "mixed") return ENDING_OF[eol];
    for (let at = Math.min(line, ends.length - 1); at >= 0; at--) if (ends[at]) return ends[at];
    return "\n";
  };
  return Object.freeze({ original, shown, bom, eol, lines: starts.length, lineAt, originOf, endingOf, breakFor });
}

const unfit = (why) => Object.assign(new Error(`the edit is not written: ${why}`), { code: "UNFIT" });
const highHalf = (code) => code >= 0xd800 && code <= 0xdbff;

const ALIGN_MOST = 256;
// Myers' diff of lines x0 to x1 of `a` and y0 to y1 of `b`: the lines alike, [[i, j]] in order, null past `most` differences.
function myersAlike(a, b, x0, x1, y0, y1, most) {
  const n = x1 - x0;
  const m = y1 - y0;
  const v = new Int32Array(2 * most + 3);
  const trace = [];
  let found = false;
  search: for (let d = 0; d <= Math.min(most, n + m); d++) {
    trace.push(v.slice());
    for (let k = -d; k <= d; k += 2) {
      const at = k + most + 1;
      let x = k === -d || (k !== d && v[at - 1] < v[at + 1]) ? v[at + 1] : v[at - 1] + 1;
      let y = x - k;
      while (x < n && y < m && a[x0 + x] === b[y0 + y]) {
        x++;
        y++;
      }
      v[at] = x;
      if (x >= n && y >= m) {
        found = true;
        break search;
      }
    }
  }
  if (!found) return null;
  const pairs = [];
  let x = n;
  let y = m;
  for (let d = trace.length - 1; d >= 0; d--) {
    const back = trace[d];
    const k = x - y;
    const at = k + most + 1;
    const before = k === -d || (k !== d && back[at - 1] < back[at + 1]) ? k + 1 : k - 1;
    const fromX = back[before + most + 1];
    const fromY = fromX - before;
    while (x > fromX && y > fromY) pairs.push([x0 + --x, y0 + --y]);
    x = fromX;
    y = fromY;
  }
  return pairs.reverse();
}
// The lines that stand once in lines x0 to x1 of `a` and once in lines y0 to y1 of `b`, the most of them in one order (the longest
// run of them rising in both): [[i, j]] in order.
function onceAlike(a, b, x0, x1, y0, y1) {
  const seen = new Map();
  for (let i = x0; i < x1; i++) seen.set(a[i], seen.has(a[i]) ? null : [i, -1]);
  for (let j = y0; j < y1; j++) {
    const each = seen.get(b[j]);
    if (each) each[1] = each[1] === -1 ? j : -2;
  }
  const ends = []; // the pair each length of run ends with, its place in `b` the least
  const before = new Map();
  for (const pair of seen.values()) {
    if (!pair || pair[1] < 0) continue;
    let low = 0;
    let high = ends.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (ends[middle][1] < pair[1]) low = middle + 1;
      else high = middle;
    }
    before.set(pair, low > 0 ? ends[low - 1] : null);
    ends[low] = pair;
  }
  const pairs = [];
  for (let pair = ends[ends.length - 1] ?? null; pair; pair = before.get(pair)) pairs.push(pair);
  return pairs.reverse();
}
const ANCHOR_DEEP = 6; // how often linesAnchored cuts what lies between two anchors again
function alignLines(a, b, most, deep) {
  // A pair at a time: spread as arguments, a hundred thousand lines alike between two changes overflowed the stack (RangeError, the
  // recheck's second round, its #0).
  const pairs = [];
  const between = (x0, x1, y0, y1, left) => {
    while (x0 < x1 && y0 < y1 && a[x0] === b[y0]) pairs.push([x0++, y0++]);
    let tail = 0;
    while (x0 < x1 - tail && y0 < y1 - tail && a[x1 - 1 - tail] === b[y1 - 1 - tail]) tail++;
    const endX = x1 - tail;
    const endY = y1 - tail;
    if (x0 < endX && y0 < endY) {
      const found = myersAlike(a, b, x0, endX, y0, endY, most);
      if (found) for (const pair of found) pairs.push(pair);
      else if (left > 0) {
        let [x, y] = [x0, y0];
        const anchors = onceAlike(a, b, x0, endX, y0, endY);
        for (const [i, j] of anchors) {
          between(x, i, y, j, left - 1);
          pairs.push([i, j]);
          [x, y] = [i + 1, j + 1];
        }
        if (anchors.length) between(x, endX, y, endY, left - 1);
      }
    }
    for (let at = tail; at > 0; at--) pairs.push([x1 - at, y1 - at]);
  };
  between(0, a.length, 0, b.length, deep);
  return pairs;
}

/**
 * The lines of `a` and `b` (arrays of strings) alike, by Myers' diff (the shortest edit script): [[i, j]] in order, a[i] === b[j];
 * none past `most` differences (the lines between then told by their count alone: none of them paired). The common head and tail
 * first, cheaply. Pure; exported for the server's writer of a Markdown's source (src/server/markdown-source-edit.mjs).
 */
export const linesAlike = (a, b, most = ALIGN_MOST) => alignLines(a, b, most, 0);

/**
 * The same, past `most` differences too: the lines between are then cut at those that stand once on either side (in one order, the
 * most of them) and each part aligned by itself, as long as one is past `most` (a macro renamed on hundreds of lines, a list put in
 * another order: what a text page aligns another program's write by, src/editor/page/text-view/line-edits.mjs). Pure.
 */
export const linesAnchored = (a, b, most = ALIGN_MOST) => alignLines(a, b, most, ANCHOR_DEEP);

/**
 * The ending each line break of a change's text is written with (the review of MF-3, its fifth: a change across lines the reader
 * never touched, 保留我的's, 找回's, a deletion taken back by 撤销 before it was saved, wrote every one of them with one ending):
 * the change replaces the text shown from `from` to `to` (lines line0 to line0 + k, its k breaks each a line's own ending in the
 * file) by `text` (its m breaks). Its first line is the line it begins in (its ending kept), its last the line it ends in; the
 * lines between alike on either side (linesAlike) keep theirs; between two such, the lines made take those of the lines they
 * replace in order (a line changed in place keeps its own), those past them the ending of the last of them (lines put in); a
 * change of none of the file's breaks (typed inside a line) the ending breakFor gives the line it was typed on, as ever.
 * `extended` (unitsOfChanges took the change to the end of the line it ended in, that line's break with it): the last line it
 * makes holds the rest of that line and stands before that break, which the change as the reader made it never touched, so it
 * keeps that line's ending (the recheck of MF-3, its eighth: lines counted from the first gave it the ending of a line further
 * up, a selection ending inside a line and a paste of fewer lines changed the ending of a line outside it), unless it is alike
 * a line the change replaced (alike lines keep theirs, the last one too).
 */
function endingsOf(layout, from, to, text, extended = false) {
  const made = text.split("\n");
  const m = made.length - 1;
  if (m === 0) return [];
  const line0 = layout.lineAt(from);
  const typed = layout.breakFor(line0);
  const was = layout.shown.slice(from, to).split("\n");
  const k = was.length - 1;
  if (k === 0) return new Array(m).fill(typed);
  // The first line whole on either side (what comes before the change on its line, the same), so that lines alike are whole lines.
  const head = layout.shown.slice(layout.shown.lastIndexOf("\n", from - 1) + 1, from);
  was[0] = head + was[0];
  made[0] = head + made[0];
  const ending = (i) => layout.endingOf(line0 + i) || typed;
  const endings = new Array(m);
  let [i0, j0] = [-1, -1];
  // The lines alike, the last line made and the line it ended in when the change was taken to its end (above), then the last (the
  // rest of the line the change ends in, after it the same: its ending outside the change).
  const anchors = linesAlike(was.slice(0, k), made.slice(0, m));
  const lastAlike = anchors[anchors.length - 1];
  if (extended && k > 1 && m > 1 && (!lastAlike || (lastAlike[0] < k - 1 && lastAlike[1] < m - 1))) anchors.push([k - 1, m - 1]);
  for (const [i1, j1] of [...anchors, [k, m]]) {
    if (j1 < m) endings[j1] = ending(i1);
    for (let j = j0 + 1; j < j1; j++) {
      const i = Math.min(i0 + (j - j0), i1 - 1);
      endings[j] = i >= 0 ? ending(i) : typed;
    }
    [i0, j0] = [i1, j1];
  }
  return endings;
}

/**
 * The units plan of layout `layout`'s file (textLayout's) that makes the editor's changes `changes` ([{ from, to, text }]: places
 * of `layout.shown` in order and apart, each range's new text with "\n" for a line break, CodeMirror's iterChanges): { units
 * ([{ start, end, text }], places of `layout.original`, in order and apart), text (the file's text they make), shown (the editor's
 * text they make) }. An error with code "UNFIT" when the file's text they would make is not the editor's text shown again (above).
 * Made a second way before it is refused (the recheck of MF-3, its eleventh): each change kept to its own range and its breaks the
 * line's (breakFor), as before the fifth review; what that makes is checked the same. Pure.
 */
export function unitsOfChanges(layout, changes) {
  try {
    return mappedChanges(layout, changes, true);
  } catch (error) {
    if (error.code !== "UNFIT") throw error;
    try {
      return mappedChanges(layout, changes, false);
    } catch {
      throw error;
    }
  }
}

// unitsOfChanges's one way: `lines` each line break with the ending of the line it stands for (endingsOf, a change across lines
// taken to the end of the line it ends in), else each with breakFor's and each change kept to its own range.
function mappedChanges(layout, changes, lines) {
  const { original } = layout;
  const made = [];
  let shownAfter = "";
  let shownAt = 0;
  // The character the file's text has before place `start` once the units so far are in: the last a unit put when it ends there
  // (the recheck of MF-3, its eleventh: a unit taken to the end of its line ended in a CR, the next began with an LF right there,
  // and the two read as one CRLF though the file's own text between them, which that unit had replaced, was looked at).
  let lastEnd = -1;
  let lastOut = "";
  const charBefore = (start) => (start === lastEnd ? lastOut : original[start - 1] ?? "");
  for (let index = 0; index < changes.length; index++) {
    let { from, to, text } = changes[index];
    if (!Number.isInteger(from) || !Number.isInteger(to) || from < shownAt || to < from || to > layout.shown.length || typeof text !== "string") throw unfit("the changes are not ranges of the text shown, in order and apart");
    // A change across lines that puts line breaks in (保留我的's, 找回's, a deletion taken back): taken to the end of the line it
    // ends in, that line's ending with it (what follows it in the text shown, the same either side), so that the line it makes
    // last takes the ending of the line it stands for (endingsOf) and not that of the line after (unless the next change begins
    // before that line's end).
    let extended = false;
    if (lines && text.includes("\n") && layout.lineAt(from) !== layout.lineAt(to)) {
      const lineEnd = layout.shown.indexOf("\n", to);
      const next = changes[index + 1];
      if (lineEnd >= 0 && (!next || next.from > lineEnd)) {
        text += layout.shown.slice(to, lineEnd + 1);
        to = lineEnd + 1;
        extended = true;
      }
    }
    shownAfter += layout.shown.slice(shownAt, from) + text;
    shownAt = to;
    let start = layout.originOf(from);
    let end = layout.originOf(to);
    // Each line break with its ending (endingsOf; breakFor's the second way); one that would make a CR before it and its LF one
    // line ending (the line between them empty) written CRLF, so that the two stay two. The pieces joined once at the end (the
    // recheck of MF-3, its seventh: a string grown and read at its end each line was copied whole each line, seconds for a paste
    // of thousands of lines on the page's thread).
    let put = text;
    if (text.includes("\n")) {
      const pieces = text.split("\n");
      const endings = lines ? endingsOf(layout, from, to, text, extended) : new Array(pieces.length - 1).fill(layout.breakFor(layout.lineAt(from)));
      const out = [pieces[0]];
      let tail = pieces[0] ? pieces[0][pieces[0].length - 1] : charBefore(start);
      for (let at = 1; at < pieces.length; at++) {
        const ending = endings[at - 1] === "\n" && tail === "\r" ? "\r\n" : endings[at - 1];
        out.push(ending, pieces[at]);
        tail = pieces[at] ? pieces[at][pieces[at].length - 1] : ending[ending.length - 1];
      }
      put = out.join("");
    }
    // A range that cuts a character beyond the BMP takes the whole character (its other half put again as it was): what it makes
    // then holds half of one unless the change's own text completes it, and is refused below (CodeMirror never cuts a pair).
    if (start > 0 && highHalf(original.charCodeAt(start - 1)) && lowHalf(original, start)) put = original[--start] + put;
    if (lowHalf(original, end)) put += original[end++];
    // A CR the file ends a line with before the range, and the LF the text begins with: one CRLF, a line break lost.
    if (put.startsWith("\n") && charBefore(start) === "\r") put = `\r${put}`;
    // A CR the text ends with, and the LF after the range: the same.
    if (put.endsWith("\r") && original[end] === "\n") put += "\n";
    // Nothing put between a CR before the range and an LF after it (the line between them taken away, the LF the ending of a line
    // that stays): that line's ending written CRLF, so that the two stay two line endings.
    if (!put && charBefore(start) === "\r" && original[end] === "\n") {
      put = "\r\n";
      end += 1;
    }
    const last = made[made.length - 1];
    if (last && start < last.end) throw unfit("two changes meet in one place of the file");
    lastOut = put ? put[put.length - 1] : charBefore(start);
    lastEnd = end;
    made.push({ start, end, text: put });
  }
  shownAfter += layout.shown.slice(shownAt);
  // A unit that puts back what is there (a deletion taken back by 撤销 before it was saved, its lines' endings their own) is none.
  const units = made.filter((unit) => original.slice(unit.start, unit.end) !== unit.text);
  for (const unit of units) {
    if (typeof unit.text.isWellFormed === "function" && !unit.text.isWellFormed()) throw unfit("a change holds half of a character beyond the BMP");
    if (layout.bom && unit.start === 0) throw unfit("a change touches the byte-order mark");
  }
  const after = withUnits(original, units);
  if (layout.bom !== (after.charCodeAt(0) === 0xfeff) || shownText(after) !== shownAfter) throw unfit("the file's text it makes does not read back as the text shown");
  return { units, text: after, shown: shownAfter };
}

/**
 * Why units `units` ([{ start, end, text }]) are no edit of text `text` a surface may write (null: they are): out of order or
 * outside it, a place inside a pair of a character beyond the BMP or a text holding half of one, the byte-order mark touched, or a
 * CR and an LF set side by side across a unit's edge (one line ending of two: never what an editor meant). What a units plan of a
 * text file is checked by on the server (src/formats/registry.mjs) as well as on the page. Pure.
 */
export function unitsProblem(text, units) {
  if (!Array.isArray(units) || units.length === 0) return "no units";
  const insideCrlf = (at) => text[at - 1] === "\r" && text[at] === "\n";
  let at = 0;
  let out = "";
  const edges = [];
  for (const unit of units) {
    const { start, end } = unit ?? {};
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < at || end < start || end > text.length || typeof unit.text !== "string") return "the units are not ranges of the text, in order and apart";
    if (lowHalf(text, start) || lowHalf(text, end)) return "a unit's edge is inside a character beyond the BMP";
    if (typeof unit.text.isWellFormed === "function" && !unit.text.isWellFormed()) return "a unit's text holds half of a character beyond the BMP";
    if (start === 0 && text.charCodeAt(0) === 0xfeff) return "a unit touches the byte-order mark";
    if (start === 0 && unit.text.charCodeAt(0) === 0xfeff) return "a unit puts a byte-order mark at the start";
    if ((start < end || unit.text) && (insideCrlf(start) || insideCrlf(end))) return "a unit's edge is inside a CRLF";
    out += text.slice(at, start);
    edges.push(out.length);
    out += unit.text;
    edges.push(out.length);
    at = end;
  }
  out += text.slice(at);
  if (edges.some((edge) => out[edge - 1] === "\r" && out[edge] === "\n")) return "a unit sets a CR and an LF side by side (one line ending of two)";
  return null;
}

/**
 * How many bytes `text` is in UTF-8 (a pair of surrogates 4, a lone one 3: U+FFFD's, as TextEncoder writes it), never encoding
 * it: the size a plan's units leave worked out from the file's size and what they put in and take out (the size tiers of
 * 2026-12-12: a 20 MB text never built and encoded again to be measured).
 */
export function utf8Length(text) {
  let bytes = 0;
  for (let at = 0; at < text.length; at++) {
    const code = text.charCodeAt(at);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff && at + 1 < text.length && (text.charCodeAt(at + 1) & 0xfc00) === 0xdc00) {
      bytes += 4;
      at++;
    } else bytes += 3;
  }
  return bytes;
}

/**
 * The bytes text `text` (`size` of them, its UTF-8; null: measured) is once units `edits` are put in (units that cut no pair of
 * surrogates: unitsProblem's), worked out from what each takes out and puts in.
 */
export function sizeWithUnits(text, edits, size = null) {
  let bytes = size ?? utf8Length(text);
  for (const edit of edits) bytes += utf8Length(edit.text) - utf8Length(text.slice(edit.start, edit.end));
  return bytes;
}

/** The first 16 hex of the SHA-256 of `text`'s UTF-8 bytes: a source version's hash (the DocumentService's digestOf), by WebCrypto. */
export async function textDigest(text) {
  const digest = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest, 0, 8)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
