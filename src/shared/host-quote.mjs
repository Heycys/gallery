import { QUOTE_MOST, squash, tidyLines } from "./annotations.mjs";
import { quoteShapeProblems } from "./embed.mjs";
import { t } from "./i18n/index.mjs";
import { fenceTagOf, placesAlone, referenceText } from "./line-reference.mjs";
import { EXCERPT_MOST, codePoints, countedText, cutText, lineCount, lineRange, lineSpan, lineStarts, plainEndings } from "./text-lines.mjs";
import { locateText } from "./web-locate.mjs";
import { webExcerpt } from "./web-notes.mjs";

// A quote of a document for a host (docs/folders.md "Lines and quotes"; the embed's second protocol carries it): the words the reader
// selected and nothing more, where they are, and which version they are of. The first protocol's quote (src/formats/markdown/
// lines.mjs: { artifact, anchor, excerpt, locate }) says a selection of the rendered page by its blocks' whole lines; this one keeps
// the two apart, the words for the conversation and the lines to find them by. Pure: no DOM, no Node, no disk; the embed's page
// makes it, a host's bundle and the server read it. Lines, offsets and cuts are ./text-lines.mjs's.
//
// A quote: {
//   doc:      { provider, id, path, version, sha256? }   the document and its version: `provider` "snapshot", "buffer" (the host's) or
//                                           "file" (Gallery's); the others as whoever gives the document says them
//   view:     "rendered" | "source" | "raw" | "image"
//   text,                                   the words selected, as shown, their lines ended by "\n", no line ending at either end
//   cut?:     { total },                    the words cut (cutText): how many characters (code points) they were; total null: more than
//                                           these, how many not known (one read from a quote of the first protocol)
//   lines:    { start, end },               from 1, both held: to find the words by, never to say what was selected
//   source?:  { start, end, text, cut? },   the file's own characters they are: offsets and the text as written; only where they are the
//                                           words character for character, white space aside, and it is sure which place they are of
//   context?: { lines: { start, end }, text, cut? },   the whole lines around them as written (a selection of the rendered page: its
//                                           blocks'), only where asked for
//   record?:  { index },                    a data file's own record (from 1)
//   image?:   { path, width, height },      a whole picture (view "image": no lines, no locate, `text` "")
//   whole?:   true,                         the whole document
//   locate:   { start, end, quote, prefix, suffix }   to find the words again in another version (relocateQuote), as a note's anchor
//                                           keeps them (./web-notes.mjs webExcerpt): offsets of `source`, else of the lines
// }
//
// Found again (relocateQuote): a quote is of its version; in another one its lines may be another's. The words are looked for, by
// ./web-locate.mjs's one kernel: at one place (the only one, or the one of several whose words around it agree), "relocated"; at
// several that cannot be told apart, "ambiguous", the places listed for the reader to choose; gone, or not as they were, "lost". Never
// another place without a word.

/** Who a quoted document is given by. */
export const QUOTE_PROVIDERS = Object.freeze(["snapshot", "buffer", "file"]);
/** The views a quote is made in. */
export const QUOTE_VIEWS = Object.freeze(["rendered", "source", "raw", "image"]);

const HASH = /^[0-9a-f]{64}$/;
const plain = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);

// The document as a quote carries it: the fields it knows alone.
function docOf(doc) {
  const out = {};
  if (QUOTE_PROVIDERS.includes(doc?.provider)) out.provider = doc.provider;
  for (const key of ["id", "path", "version"]) if (typeof doc?.[key] === "string" || Number.isFinite(doc?.[key])) out[key] = doc[key];
  if (typeof doc?.sha256 === "string" && HASH.test(doc.sha256)) out.sha256 = doc.sha256;
  return out;
}

// The words of a selection to find them by: ./web-notes.mjs webExcerpt's, no half of a surrogate pair left at a cut.
const anchorWords = (text, start, end) => {
  const whole = (value) => value.replace(/^[\udc00-\udfff]|[\ud800-\udbff]$/g, "");
  const { quote, prefix, suffix } = webExcerpt(text, start, end);
  return { quote: whole(quote), prefix: whole(prefix), suffix: whole(suffix) };
};
const withoutEnds = (text) => plainEndings(text).replace(/^\n+|\n+$/g, "");
const isEnding = (md, at) => md.charCodeAt(at) === 10 || md.charCodeAt(at) === 13;
const spanOf = ({ line, endLine }) => ({ start: line, end: endLine });

// ---------- words read without what Markdown marks them with ----------
// A page shows a Markdown file's words without its marks: `看**目标**` is 看目标. Both are read alike here to be held against each other:
// white space out, the characters Markdown marks with out (of the page's words too: a `*` it shows is written `\*`), and of the file
// its lines' own marks (a quote's >, a list's number, a fence's line), its tags, its pictures, a link's address, and its character
// references read; a comment in a line the page shows as it is written.
// (src/formats/markdown/note-places.mjs rawPlaces reads a file with no view of it so, with every named reference; this one is for a
// page and a host, and knows the few that are common: one it does not know makes the words not found, never found elsewhere.) A code
// block's words are as they are written, what reads as a tag or a number elsewhere too: the second way to read a file ("code"), its
// fences' lines alone left out.

const BLANK = 1;
const MARK = 2;
let kinds = null;
const kindsOf = () => {
  if (kinds) return kinds;
  kinds = new Uint8Array(0x10000);
  for (let code = 0; code < kinds.length; code++) if (/[\s​﻿]/.test(String.fromCharCode(code))) kinds[code] = BLANK;
  for (const mark of "\\*_~`#>|[]()!$<=^:+-") kinds[mark.charCodeAt(0)] = MARK;
  return kinds;
};
const TAG = /<\/?[A-Za-z][A-Za-z0-9-]*(?:\s[^<>]*)?\/?>/y;
const ADDRESS = /\]\([^()\n]*(?:\([^()\n]*\)[^()\n]*)*\)|\]\[[^\]\n]*\](?!\()/y;
const PICTURE = /!\[[^\]\n]*\](?:\([^()\n]*(?:\([^()\n]*\)[^()\n]*)*\)|\[[^\]\n]*\])/y;
const REFERENCE = /&(?:#([0-9]{1,7})|#[xX]([0-9a-fA-F]{1,6})|(amp|lt|gt|quot|apos|nbsp));/y;
const NAMED = Object.freeze({ amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", nbsp: " " });
// What starts at each of these characters (their codes) in prose.
const STARTS = Object.freeze({ 33: PICTURE, 38: REFERENCE, 60: TAG, 93: ADDRESS });
// A line's own marks at its start: a quote's >, a list item's marker and its task box, a heading's #s; and a fence's line, whole.
const LINE_MARKS = /[ \t]*(?:>|(?:[-+*]|\d{1,9}[.)])(?=[ \t\r\n]|$)|\[[ xX]\](?=[ \t])|#{1,6}(?=[ \t\r\n]|$))/y;
const FENCE_LINE = /[ \t>]*(?:`{3,}[^`\r\n]*|~{3,}[^\r\n]*)(?=[\r\n]|$)/y;

const matchAt = (pattern, text, at) => {
  pattern.lastIndex = at;
  return pattern.exec(text);
};
const referenceRead = (found) => {
  if (found[3]) return NAMED[found[3]];
  const point = found[1] ? Number(found[1]) : Number.parseInt(found[2], 16);
  return point > 0 && point <= 0x10ffff && !(point >= 0xd800 && point <= 0xdfff) ? String.fromCodePoint(point) : "�";
};

/**
 * The characters of `text` words are looked for in: { hay, from, to }, `hay` them joined, character `i` the text's from[i] to to[i].
 * White space out; `marks` false: what Markdown marks with out; `file`: `text` is a Markdown file's, read as "prose" or as "code"
 * (above).
 */
function glyphsOf(text, { marks = true, file = null } = {}) {
  const kind = kindsOf();
  const codes = new Uint16Array(text.length);
  const from = new Uint32Array(text.length);
  const to = new Uint32Array(text.length);
  let count = 0;
  const keep = (code, start, end) => {
    if (kind[code] === BLANK || (kind[code] === MARK && !marks)) return;
    codes[count] = code;
    from[count] = start;
    to[count++] = end;
  };
  let lineStart = file !== null;
  for (let at = 0; at < text.length;) {
    const code = text.charCodeAt(at);
    if (file) {
      if (code === 10 || code === 13) {
        lineStart = true;
        at++;
        continue;
      }
      if (lineStart) {
        const found = matchAt(FENCE_LINE, text, at) ?? (file === "prose" ? matchAt(LINE_MARKS, text, at) : null);
        if (found) at += found[0].length;
        else lineStart = false;
        continue;
      }
      if (file === "prose" && code === 92 && kind[text.charCodeAt(at + 1)] === MARK) {
        at += 2; // a mark written as itself: it starts nothing
        continue;
      }
      const pattern = file === "prose" ? STARTS[code] : null;
      const found = pattern ? matchAt(pattern, text, at) : null;
      if (found) {
        const end = at + found[0].length;
        if (pattern === REFERENCE) for (const unit of referenceRead(found).split("")) keep(unit.charCodeAt(0), at, end);
        at = end;
        continue;
      }
    }
    keep(code, at, ++at);
  }
  let hay = "";
  for (let at = 0; at < count; at += 8192) hay += String.fromCharCode.apply(null, codes.subarray(at, Math.min(count, at + 8192)));
  return { hay, from: from.subarray(0, count), to: to.subarray(0, count) };
}

// The first index of `list` (a rising Uint32Array) whose value is `value` or more.
const indexAt = (list, value) => {
  let [low, high] = [0, list.length];
  while (low < high) {
    const middle = (low + high) >> 1;
    if (list[middle] < value) low = middle + 1;
    else high = middle;
  }
  return low;
};

const isBlank = (text, at) => kindsOf()[text.charCodeAt(at)] === BLANK;
const isMark = (text, at) => kindsOf()[text.charCodeAt(at)] === MARK;

// How many of `wanted` (words squashed) at its start and at its end Markdown marks with: [lead, tail], its first character that is none
// and the one past its last.
const markedEnds = (wanted) => {
  let lead = 0;
  while (lead < wanted.length && isMark(wanted, lead)) lead++;
  let tail = wanted.length;
  while (tail > lead && isMark(wanted, tail - 1)) tail--;
  return [lead, tail];
};

/**
 * Offsets `start` to `end` of `text` (the words `wanted`, squashed, less the marks at their two ends) with those marks taken in: where
 * the text's own characters there are `wanted`'s, white space aside, { start, end }; else null. `oneLine`: the marks on the same lines
 * as the words beside them alone.
 */
function exactly(text, start, end, wanted, { oneLine = false } = {}) {
  const [lead, tail] = markedEnds(wanted);
  if (squash(text.slice(start, end)) !== wanted.slice(lead, tail)) return null;
  const passed = (at) => isBlank(text, at) && !(oneLine && isEnding(text, at));
  let [from, to] = [start, end];
  for (let at = lead - 1; at >= 0; at--) {
    do from--; while (from >= 0 && passed(from));
    if (from < 0 || text[from] !== wanted[at]) return null;
  }
  for (let at = tail; at < wanted.length; at++) {
    while (to < text.length && passed(to)) to++;
    if (to >= text.length || text[to] !== wanted[at]) return null;
    to++;
  }
  return { start: from, end: to };
}

/** The words of a selection past this many characters around them are said by their lines alone (no `source`). */
const SOURCE_SOUGHT_MOST = 1_000_000;
/** How many characters each side of the words the page and the file must have alike for their place to be sure. */
const NEAR = 8;

// Where characters [a, b) of `shown` (the page's) are in `written` (the file's): its first character and the one past its last, or null
// where it is not sure. Both texts alike, the same place in both; else the only place of the words in each, where the characters beside
// them are alike on both sides too (NEAR of them, or both ending there).
function sameWords(shown, a, b, written) {
  if (written.hay === shown.hay) return [a, b];
  const needle = shown.hay.slice(a, b);
  const only = (hay) => {
    const at = hay.indexOf(needle);
    return at >= 0 && hay.indexOf(needle, at + 1) < 0 ? at : -1;
  };
  const start = only(shown.hay) >= 0 ? only(written.hay) : -1;
  if (start < 0) return null;
  const end = start + needle.length;
  for (let step = 1; step <= NEAR; step++) {
    if (a - step < 0 && start - step < 0) break;
    if (shown.hay[a - step] !== written.hay[start - step]) return null;
  }
  for (let step = 0; step < NEAR; step++) {
    if (b + step >= shown.hay.length && end + step >= written.hay.length) break;
    if (shown.hay[b + step] !== written.hay[end + step]) return null;
  }
  return [start, end];
}

// What stands in `text` right before character `at` of its `glyphs` (`after`: right after it), up to the next character: marks, and
// white space (out).
const marksBeside = (text, glyphs, at, after) => {
  const [from, to] = after ? [glyphs.to[at], at + 1 < glyphs.from.length ? glyphs.from[at + 1] : text.length] : [at > 0 ? glyphs.to[at - 1] : 0, glyphs.from[at]];
  return text.slice(from, to);
};
const OPENING_FENCE = /^[ \t>]*(?:`{3,}[^`\r\n]*|~{3,}[^\r\n]*)(?=[\r\n])/;
const CLOSING_FENCE = /[\r\n][ \t>]*(?:`{3,}|~{3,})\s*$/;

// The file's own characters a selection of the rendered page is (`words`: { text, start, end }, the text of its blocks as the page shows
// them; `start` to `end` of `md` the same blocks'): { start, end }, or null where they are not the words character for character, or where
// it is not sure which place they are of.
function sourceOf(md, start, end, words) {
  if (end - start > SOURCE_SOUGHT_MOST || words.text.length > SOURCE_SOUGHT_MOST) return null;
  const written = md.slice(start, end);
  const shown = glyphsOf(words.text, { marks: false });
  const [first, last] = [indexAt(shown.from, words.start), indexAt(shown.from, words.end)];
  if (last <= first) return null;
  for (const file of ["prose", "code"]) {
    const glyphs = glyphsOf(written, { marks: false, file });
    const found = sameWords(shown, first, last, glyphs);
    if (!found) continue;
    const wanted = squash(words.text.slice(words.start, words.end));
    // Marks at the selection's ends are sure only where the file has the same ones there as the page shows (none of its own beside
    // them; the fences of the block's own, at its two ends, aside).
    const [lead, tail] = markedEnds(wanted);
    if (lead > 0) {
      const beside = marksBeside(written, glyphs, found[0], false);
      if (squash(found[0] ? beside : beside.replace(OPENING_FENCE, "")) !== squash(marksBeside(words.text, shown, first, false))) return null;
    }
    if (tail < wanted.length) {
      const beside = marksBeside(written, glyphs, found[1] - 1, true);
      if (squash(found[1] < glyphs.from.length ? beside : beside.replace(CLOSING_FENCE, "")) !== squash(marksBeside(words.text, shown, last - 1, true))) return null;
    }
    const span = exactly(written, glyphs.from[found[0]], glyphs.to[found[1] - 1], wanted);
    return span && { start: start + span.start, end: start + span.end };
  }
  return null;
}

// ---------- a quote made ----------

/**
 * A selection of `md` (a document's text without its byte order mark) as a quote (above). `selection`:
 *   - of the source or the raw text: { start, end }, offsets of `md` (either way round);
 *   - of the rendered page: { units, words }, the blocks it spans ([{ start, end }…], offsets of `md`) and the page's words, { text,
 *     start, end }: the text those blocks show and the selection in it.
 * null for a selection of nothing but white space. Options: `doc` (above), `view` ("rendered" for a selection with units, "source" for
 * the others, unless given), `context` ("lines": the whole lines too), `most` and `unit` (cutText's, for each text it carries),
 * `record` (a data file's record the selection is in, from 1), `starts` (lineStarts', kept by a caller that quotes often).
 */
export function selectionQuote(md, selection, { doc = null, view = null, context = "none", most = EXCERPT_MOST, unit = "cp", record = null, starts = lineStarts(md) } = {}) {
  const cut = (text) => cutText(text, { most, unit });
  const made = (kind, text, { lines, around, source, locate }) => ({
    doc: docOf(doc),
    view: view ?? kind,
    ...cut(text),
    lines: spanOf(lines),
    ...(source ? { source: { ...source, ...cut(md.slice(source.start, source.end)) } } : {}),
    ...(context === "lines" ? { context: { lines: spanOf(around), ...cut(wholeLines(around)) } } : {}),
    ...(Number.isInteger(record) && record > 0 ? { record: { index: record } } : {}),
    locate,
  });
  const wholeLines = ({ line, endLine }) => {
    const span = lineSpan(md, line, endLine, starts);
    return md.slice(span.start, span.end);
  };

  if (Array.isArray(selection?.units)) {
    const units = selection.units.filter((each) => Number.isInteger(each?.start) && Number.isInteger(each.end) && each.end >= each.start);
    const { words } = selection;
    if (!units.length || typeof words?.text !== "string" || !Number.isInteger(words.start) || !Number.isInteger(words.end)) return null;
    const at = (value) => Math.max(0, Math.min(value, words.text.length));
    const said = { text: words.text, start: at(Math.min(words.start, words.end)), end: at(Math.max(words.start, words.end)) };
    const text = withoutEnds(said.text.slice(said.start, said.end));
    if (!squash(text)) return null;
    const start = Math.min(md.length, ...units.map((each) => Math.max(0, each.start)));
    const end = Math.max(start, ...units.map((each) => Math.min(md.length, each.end)));
    const around = lineRange(starts, start, end);
    const source = sourceOf(md, start, end, said);
    const span = source ?? lineSpan(md, around.line, around.endLine, starts);
    return made("rendered", text, { lines: source ? lineRange(starts, source.start, source.end) : around, around, source, locate: { start: span.start, end: span.end, ...anchorWords(said.text, said.start, said.end) } });
  }

  if (!Number.isInteger(selection?.start) || !Number.isInteger(selection.end)) return null;
  let [from, to] = [Math.max(0, Math.min(selection.start, selection.end, md.length)), Math.min(md.length, Math.max(selection.start, selection.end, 0))];
  while (from < to && isEnding(md, from)) from++;
  while (to > from && isEnding(md, to - 1)) to--;
  const words = md.slice(from, to);
  if (!squash(words)) return null;
  const lines = lineRange(starts, from, to);
  return made("source", plainEndings(words), { lines, around: lines, source: { start: from, end: to }, locate: { start: from, end: to, ...anchorWords(md, from, to) } });
}

/**
 * The whole document quoted: its text (`md`, cut as selectionQuote's), every line, `whole`. A picture (view "image"; `md` null):
 * `image`, { path, width, height }, no words. Options as selectionQuote's. (The first protocol's is lines.mjs wholeQuote.)
 */
export function wholeQuote2(md, { doc = null, view = "source", image = null, most = EXCERPT_MOST, unit = "cp", starts = null } = {}) {
  if (view === "image") {
    const size = (value) => (Number.isFinite(value) && value > 0 ? value : null);
    return { doc: docOf(doc), view, text: "", image: { path: String(image?.path ?? doc?.path ?? ""), width: size(image?.width), height: size(image?.height) }, whole: true };
  }
  const text = String(md ?? "");
  const cut = (value) => cutText(value, { most, unit });
  return {
    doc: docOf(doc),
    view,
    ...cut(plainEndings(text).replace(/\n$/, "")),
    lines: { start: 1, end: lineCount(text, starts ?? lineStarts(text)) },
    source: { start: 0, end: text.length, ...cut(text) },
    whole: true,
    locate: { start: 0, end: text.length, ...anchorWords(text, 0, Math.min(text.length, 4000)) },
  };
}

// ---------- a quote found again ----------

// Whether `wanted` (words squashed) is in `text` character by character in order.
const holds = (text, wanted) => {
  const have = squash(text);
  let at = 0;
  for (let index = 0; index < wanted.length; index++) {
    at = have.indexOf(wanted[index], at) + 1;
    if (at === 0) return false;
  }
  return true;
};

// The words of `anchor` ({ quote, prefix, suffix }) in `md` by one reading of both (glyphsOf's options): { state, places, count }.
function look(md, anchor, reading) {
  const glyphs = glyphsOf(md, reading);
  const read = (words) => glyphsOf(words, { marks: reading.marks }).hay;
  const found = locateText({ hay: glyphs.hay, at: glyphs.from }, { quote: read(anchor.quote), prefix: read(anchor.prefix), suffix: read(anchor.suffix) });
  if (found.state === "lost") return found;
  const wanted = squash(anchor.quote);
  // Each place with its last character whole (a reference is several of the file's), and, the marks left out, only where what is written
  // there (with the marks beside it) holds the words' own: "C++" is not every C.
  const placed = found.candidates.map((place) => {
    const first = indexAt(glyphs.from, place.start);
    const last = indexAt(glyphs.from, place.end) - 1;
    const span = { start: place.start, end: glyphs.to[last] };
    if (reading.marks) return span;
    const around = md.slice(first > 0 ? glyphs.to[first - 1] : 0, last + 1 < glyphs.from.length ? glyphs.from[last + 1] : md.length);
    const written = reading.file === "prose" ? around.replace(new RegExp(REFERENCE.source, "g"), (...found) => referenceRead(found)) : around;
    return holds(written, wanted) ? exactly(md, span.start, span.end, wanted, { oneLine: true }) ?? span : null;
  }).filter(Boolean);
  const listed = found.count <= found.candidates.length; // every place there is, not the first of many
  if (!placed.length && listed) return { state: "lost" };
  if (placed.length === 1 && listed) return { state: "relocated", places: placed };
  return { state: "ambiguous", places: placed, count: listed ? placed.length : found.count };
}

/**
 * Where the words of `quote` (above) are in `text`, the text of another version of its document (its byte order mark no character):
 *   { state: "relocated", lines: { start, end }, start, end, cut? }        one place (offsets as everywhere here)
 *   { state: "ambiguous", count, candidates: [{ lines, start, end }…] }    several, the first 20 in the text's order: the reader chooses
 *   { state: "lost" }                                                      none: gone, edited, or a word or two found where nothing
 *                                                                          around it is as it was
 * The words as they were, white space aside (a selection of the rendered page: the file's marks aside, too), told apart by the words
 * around them. A quote of words that were cut is found by those it keeps, the place theirs alone (`cut`); one of the whole document is
 * the whole of the other; a picture is of no text (lost).
 */
export function relocateQuote(quote, text) {
  const { md } = countedText(text);
  if (!plain(quote) || quote.view === "image") return { state: "lost" };
  const starts = lineStarts(md);
  if (quote.whole) return { state: "relocated", lines: { start: 1, end: lineCount(md, starts) }, start: 0, end: md.length };
  const words = String(quote.text ?? "");
  const { prefix = "", suffix = "" } = quote.locate ?? {};
  const anchor = { quote: words, prefix: String(prefix), suffix: quote.cut ? "" : String(suffix) };
  const bare = quote.view === "rendered" && glyphsOf(words, { marks: false }).hay;
  const placed = ({ start, end }) => ({ lines: spanOf(lineRange(starts, start, end)), start, end });
  for (const reading of bare ? [{ marks: false, file: "prose" }, { marks: false, file: "code" }] : [{ marks: true }]) {
    const found = look(md, anchor, reading);
    if (found.state === "relocated") return { state: "relocated", ...placed(found.places[0]), ...(quote.cut ? { cut: true } : {}) };
    if (found.state === "ambiguous") return { state: "ambiguous", count: found.count, candidates: found.places.map(placed) };
  }
  return { state: "lost" };
}

// ---------- the first protocol's quote, both ways ----------

/**
 * Quote `q` as the first protocol's, { artifact, anchor, excerpt?, locate } (src/formats/markdown/lines.mjs; ./embed.mjs
 * quoteShapeProblems finds nothing wrong with it), or null for a picture's. Its anchor the whole lines' where `q` carries them
 * (`context`: what that protocol says of a selection of the rendered page), its excerpt the file's own text there; else the words'.
 * `artifact`: the host's reference of the version (else { id, sha256 }, the document's version and hash, those it has; none: null).
 */
export function v1Quote(q, { artifact = null } = {}) {
  if (!plain(q) || q.view === "image" || !q.lines) return null;
  const reference = artifact ?? { ...(q.doc?.version === undefined ? {} : { id: q.doc.version }), ...(q.doc?.sha256 ? { sha256: q.doc.sha256 } : {}) };
  const rendered = q.view === "rendered" && q.context;
  const lines = rendered ? q.context.lines : q.lines;
  const { text: excerpt } = cutText(rendered ? q.context.text : q.source?.text ?? q.text);
  const { start, end, quote, prefix, suffix } = q.locate;
  return {
    artifact: Object.keys(reference).length ? { ...reference } : null,
    anchor: q.whole ? { kind: "whole" } : { kind: "text_range", startLine: lines.start, endLine: lines.end },
    ...(excerpt ? { excerpt } : {}),
    locate: { start, end, quote, prefix, suffix },
  };
}

/**
 * The first protocol's `quote` (a host takes the one its page says on every selection as what the reader may quote) as a quote above,
 * or null where its shape is wrong. Its words are those selected: the excerpt where it is them; where it is their whole lines (a
 * selection of the rendered page) `locate.quote`, their white space tidied, at most 2,000 characters of them, and the excerpt its
 * `context`. Options: `doc` (what the first protocol does not say: the provider, "snapshot" unless given, the id and the path; the
 * version and hash else the artifact's), `view` (the panel's: a selection of 2,000 characters or more is taken for one of whole lines
 * unless it says "source" or "raw", as nothing else tells the two apart; not given: "source" where the excerpt is the words,
 * "rendered" where not), `lines` (how many the document has: `ready` says it; a whole quote's else those of its excerpt).
 */
export function fromV1(quote, { doc = null, view = null, lines = null } = {}) {
  if (quoteShapeProblems(quote).length) return null;
  const { artifact, anchor, excerpt = "", locate } = quote;
  const whole = anchor.kind === "whole";
  const told = locate.quote.length < QUOTE_MOST || view === "source" || view === "raw";
  const asWritten = whole || (told && tidyLines(excerpt).slice(0, QUOTE_MOST) === locate.quote);
  const range = whole ? { start: 1, end: Number.isInteger(lines) && lines > 0 ? lines : lineCount(excerpt) } : { start: anchor.startLine, end: anchor.endLine };
  const unknown = { cut: { total: null } };
  const short = excerpt.length < locate.end - locate.start ? unknown : {}; // an excerpt is cut at 20,000 characters
  return {
    doc: docOf({ provider: "snapshot", version: artifact?.id, sha256: artifact?.sha256, ...doc }),
    view: view ?? (asWritten ? "source" : "rendered"),
    ...(asWritten ? { text: whole ? plainEndings(excerpt).replace(/\n$/, "") : withoutEnds(excerpt), ...short } : { text: locate.quote, ...(locate.quote.length >= QUOTE_MOST ? unknown : {}) }),
    lines: range,
    ...(asWritten ? { source: { start: locate.start, end: locate.end, text: excerpt, ...short } } : { context: { lines: { ...range }, text: excerpt, ...short } }),
    ...(whole ? { whole: true } : {}),
    locate: { ...locate },
  };
}

// ---------- a quote as plain text ----------

/**
 * Quote `q` as text, for a host that takes nothing but text, in the UI's language: written as 复制引用给 Agent writes lines
 * (./line-reference.mjs referenceText), `path:start-end · 版本 <8>`, the words in a fence (its word the file's), a line under it where
 * they were cut, the note. Options: `label` (the path as the host says it, else the document's), `version` (the hash the first 8 of
 * which are said: the document's sha256 unless given; null: none), `note` (the reader's words), `most` and `unit` (cutText's, of the
 * words: the head and the note are never cut). A picture: its path and size. Lines end in "\n", none after the last.
 */
export function quoteText(q, { label = null, version, note = "", most = EXCERPT_MOST, unit = "cp" } = {}) {
  const path = String(label ?? (q.view === "image" ? q.image?.path : null) ?? q.doc?.path ?? "");
  const hash = version === undefined ? q.doc?.sha256 ?? null : version;
  if (q.view === "image") {
    const size = q.image?.width && q.image?.height ? ` ${q.image.width}×${q.image.height}` : "";
    const said = String(note ?? "").replace(/\s+$/, "");
    return `${[path, `${t("整张图片")}${size}`, ...(hash ? [t("版本 {0}", String(hash).slice(0, 8))] : [])].join(" · ")}${said.trim() ? `\n${said}` : ""}`;
  }
  const words = cutText(q.text, { most, unit });
  const range = { startLine: q.lines.start, endLine: q.lines.end, excerpt: words.text, cut: [] };
  const cut = words.text && (q.cut ?? words.cut);
  const counted = (count) => count.toLocaleString("en-US");
  const shown = cut ? counted(codePoints(words.text)) : "";
  const short = !cut ? "" : cut.total === null ? t("（只带了前 {0} 字，后面的没带）", shown) : t("（只带了前 {0} 字，共 {1} 字）", shown, counted(cut.total));
  return referenceText({
    path,
    ranges: words.text ? [range] : placesAlone([range]),
    language: fenceTagOf(q.doc?.path ?? path),
    version: hash,
    draft: null,
    extra: null,
    note: [short, String(note ?? "")].filter((line) => line.trim()).join("\n"),
  });
}
