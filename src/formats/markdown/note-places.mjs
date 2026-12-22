import { parseFragment } from "parse5";
import { BLOCKS_QUOTE_MOST, cleanPlace, excerptOf, findQuote, squash, tidyLines, treeText } from "../../shared/annotations.mjs";
import { lineRange, lineSpan, lineStarts } from "./lines.mjs";
import { referenceValue } from "./parse.mjs";

// Where a Markdown file's 批注 are, by the lines of the .md (docs/editor.md "Annotations", "Finding them again"; docs/folders.md
// "Shadow ids"): what the reader's list and the copy for an Agent say of each, never what one is found by (D3: an anchor is found
// by its shadow block ids, its words and the words around them, shared/annotations.mjs locateAnchor; a note's lines are where it
// was the last time it was looked at, `place`, cleanPlace). Two kinds (D4), never a column:
//   exact  the lines from its words' first character to their last: its words found in its blocks' text as the check reads them
//          (findQuote) and each character mapped back to the source through the view's map (render.mjs: a text block's own
//          characters by its `from`/`to`; an atom's, a formula's and a line break's words by its item's source, `atomAt`);
//   whole  the lines of its blocks (render.mjs units[].start/end): a note on blocks; one whose first or last character the map does
//          not reach (a character the view made up, a formula's delimiters, a block whose HTML does not read as its map counts);
//          one whose blocks' text read here and the check's are not the same characters (an HTML block: the check reads its words,
//          the view has no text block of them); one whose lines would not hold its words.
// A place said exact always spans lines that hold its words' characters in their order, the source's character references read
// and a formula's \( \) \[ \] left out (holdsWords): any other is said whole (V10).
//   notePlaces    a view with its map (the worker's: bounded-jobs.mjs notePlaces) and the checked notes -> their places
//   blockPlaces   a view without it (a light one, bounded-jobs.mjs lightView: the worker past its time) -> their blocks' lines
//   sourceUnits   the blocks a selection of the source is in, as the page names a selection's (annotate/anchors.mjs unitsOfRange)
//   sourceAnchor  a selection of the source as an anchor, as the page makes one of a selection of its text (the source view's 批注)
//   rawPlaces     a file with no view (shown as its text: too large, too slow) -> each one's words looked for in its lines
// Pure but for parse5 (a block's HTML read as the check reads it): no file is read or written here, the .md least of all.

const BLANK = /[\s\u200b\ufeff]/;
// An element of a text block that is one item of its map's (atomAt, in order): an atom, an inline formula, a line break.
const ITEM_CLASS = /(?:^|\s)(?:doc-md-atom|doc-math-inline)(?:\s|$)/;
const classOf = (node) => node.attrs?.find((entry) => entry.name === "class")?.value ?? "";
const isItem = (node) => node.tagName === "br" || (node.tagName === "span" && ITEM_CLASS.test(classOf(node)));
// A cell's list (its tags items of the map's, each a line as treeText reads one) and a cell's picture (an item, no words):
// render.mjs cellWords and cellPictureOf, 052-md-table-cells.
const isCellList = (node) => node.tagName === "ul" || node.tagName === "ol";

/**
 * A text block of a view (render.mjs renderView's, its map and all) as the check reads it: { text, map }, `text` its characters
 * as shared/annotations.mjs treeText reads them (an atom's words, an inline formula's TeX in its delimiters, a line break a line),
 * `map[i]` the source character `i` is read from ([from, to) of the view's `md`) or null: the block's own characters by its map
 * (from, to: one for each, in order), an atom's, a formula's and a line break's by its item's source (atomAt: one for each, in
 * order). A block whose HTML does not read as its map counts (a character or an item more or fewer) maps nothing.
 */
export function blockText(view, block) {
  const root = parseFragment(String(view.text ?? "").slice(block.at, block.end));
  let text = "";
  const map = [];
  let own = 0;
  let items = 0;
  const add = (words, place) => {
    text += words;
    for (let index = 0; index < words.length; index++) map.push(place);
  };
  const walk = (parent) => {
    for (const child of parent.childNodes ?? []) {
      if (child.nodeName === "#text") {
        for (let index = 0; index < child.value.length; index++, own++) {
          const [from, to] = [block.from?.[own], block.to?.[own]];
          add(child.value[index], Number.isInteger(from) && from >= 0 && to > from ? [from, to] : null);
        }
        continue;
      }
      if (!child.tagName) continue;
      if (isItem(child)) {
        const item = block.atomAt?.[items++];
        add(child.tagName === "br" ? "\n" : treeText(child), item && item.start >= 0 && item.end > item.start ? [item.start, item.end] : null);
        continue;
      }
      if (child.tagName === "img") {
        items++;
        continue;
      }
      if (isCellList(child)) {
        const tag = () => {
          const item = block.atomAt?.[items++];
          add("\n", item && item.start >= 0 && item.end > item.start ? [item.start, item.end] : null);
        };
        tag();
        for (const li of child.childNodes ?? []) {
          if (!li.tagName) continue;
          tag();
          walk(li);
          tag();
        }
        tag();
        continue;
      }
      walk(child);
    }
  };
  walk(root);
  if (own !== (block.from?.length ?? -1) || items !== (block.atomAt?.length ?? -1)) map.fill(null);
  return { text, map };
}

// The blocks of each unit (its own text blocks, by ordinal) and the units right inside each: what a unit's text is read from.
function unitIndex(view) {
  const own = new Map();
  const kids = new Map();
  const push = (map, key, value) => (map.get(key) ?? map.set(key, []).get(key)).push(value);
  (view.blocks ?? []).forEach((block, index) => { if (Number.isInteger(block.unit)) push(own, block.unit, index); });
  (view.units ?? []).forEach((unit, ordinal) => { if (Number.isInteger(unit.parent)) push(kids, unit.parent, ordinal); });
  return { own, kids };
}

// The text blocks of unit `ordinal` and of those in it, in the page's order (the view's blocks are).
function blocksOf(index, ordinal) {
  const out = [];
  const visit = (at) => {
    for (const block of index.own.get(at) ?? []) out.push(block);
    for (const kid of index.kids.get(at) ?? []) visit(kid);
  };
  visit(ordinal);
  return out.sort((a, b) => a - b);
}

// The text of units `ordinals` (each its blocks' and those of the units in it, a line between two) joined by line breaks, as the
// check joins its blocks' texts (locateAnchor): { text, map, parts: [{ ordinal, start, end }] (each unit's stretch of `text`) }.
function joinedText(view, index, ordinals, read) {
  let text = "";
  const map = [];
  const parts = [];
  const line = () => {
    text += "\n";
    map.push(null);
  };
  ordinals.forEach((ordinal, at) => {
    if (at > 0) line();
    const start = text.length;
    blocksOf(index, ordinal).forEach((block, k) => {
      if (k > 0) line();
      const one = read(block);
      text += one.text;
      for (const place of one.map) map.push(place);
    });
    parts.push({ ordinal, start, end: text.length });
  });
  return { text, map, parts };
}

// A reader of the view's text blocks, each read once.
const readerOf = (view) => {
  const read = new Map();
  return (block) => read.get(block) ?? read.set(block, blockText(view, view.blocks[block])).get(block);
};

const lookup = (table, key) => (table instanceof Map ? table.get(key) : table?.[key]);
const stateOf = (states, id) => lookup(states, id)?.state ?? null;

// The source's character references read (CommonMark's, as the parser reads them: parse.mjs referenceValue), the rest as it is.
const REFERENCE = /&(?:#[0-9]{1,7}|#[xX][0-9a-fA-F]{1,6}|[A-Za-z][A-Za-z0-9]{0,31});/g;
const readReferences = (text) => text.replace(REFERENCE, (reference) => referenceValue(reference) ?? reference);
// A formula's delimiters as the check reads it (\( \), \[ \]: the view's, never the file's $).
const FORMULA_MARKS = /\\[()[\]]/g;

/**
 * Whether `source` (lines of a Markdown file) holds the characters of `words` (a note's quote, as the check reads it) in their order,
 * white space aside, its character references read and a formula's delimiters left out of `words`: what a place said exact always
 * is (its marks and escapes are characters more of the source's, never fewer).
 */
export function holdsWords(source, words) {
  const wanted = squash(String(words ?? "").replace(FORMULA_MARKS, ""));
  const have = squash(readReferences(String(source ?? "")));
  let at = 0;
  for (let index = 0; index < wanted.length; index++) {
    at = have.indexOf(wanted[index], at);
    if (at < 0) return false;
    at++;
  }
  return true;
}

// The lines of units `ordinals` whole (from the first's start to the last's end): { startLine, endLine, exact: false }, or null.
function wholeLines(view, starts, ordinals) {
  const spans = ordinals.map((ordinal) => view.units?.[ordinal]).filter((unit) => unit && Number.isInteger(unit.start) && Number.isInteger(unit.end) && unit.end >= unit.start);
  if (spans.length === 0) return null;
  const { line, endLine } = lineRange(starts, Math.min(...spans.map((unit) => unit.start)), Math.max(...spans.map((unit) => unit.end)));
  return { startLine: line, endLine, exact: false };
}

// The ordinals of an anchor's blocks in the view (those it has now), in the page's order.
const ordinalsOf = (view, anchor) => {
  const ordinal = new Map((view.ids ?? []).map((id, at) => [id, at]));
  return [...new Set((anchor?.blocks ?? []).map((id) => ordinal.get(id)).filter((at) => at !== undefined))].sort((a, b) => a - b);
};

/**
 * The places of notes `items` (a check's: shared/annotations.mjs checkAnnotations, each anchor as the file holds it now) in the
 * .md of `view` (render.mjs renderView's, its blocks' maps and all: the worker's), by id: { startLine, endLine, exact, version? }
 * (lines from 1, both held; `version`, the document's they are of, where given), or null for one not placed (`states`, the
 * check's, a Map or an object of id -> { state }: lost, ambiguous; one none of whose blocks the view has). `texts` (id -> a
 * unit's text as the check read it: a Map or an object; optional): a note whose blocks' text read here is not those characters
 * is said whole.
 */
export function notePlaces({ view, items, states = null, texts = null, version = "" }) {
  const md = String(view?.md ?? "");
  const starts = lineStarts(md);
  const index = unitIndex(view);
  const read = readerOf(view);
  const stamp = (place) => (place && version ? { ...place, version } : place);
  const exactLines = (item, ordinals) => {
    const joined = joinedText(view, index, ordinals, read);
    if (texts) {
      const theirs = ordinals.map((ordinal) => lookup(texts, view.ids[ordinal]));
      if (theirs.some((text) => typeof text !== "string") || squash(theirs.join("\n")) !== squash(joined.text)) return null;
    }
    const found = findQuote(joined.text, item.anchor);
    if (!found || found.ambiguous || found.unknown) return null;
    let first = found.start;
    while (first < found.end && BLANK.test(joined.text[first])) first++;
    let last = found.end - 1;
    while (last > first && BLANK.test(joined.text[last])) last--;
    if (first >= found.end || !joined.map[first] || !joined.map[last]) return null;
    let [low, high] = [Infinity, -Infinity];
    for (let at = first; at <= last; at++) {
      const place = joined.map[at];
      if (!place || BLANK.test(joined.text[at])) continue;
      low = Math.min(low, place[0]);
      high = Math.max(high, place[1]);
    }
    const { line, endLine } = lineRange(starts, low, high);
    const span = lineSpan(md, line, endLine, starts);
    if (!holdsWords(md.slice(span.start, span.end), joined.text.slice(first, last + 1))) return null;
    return { startLine: line, endLine, exact: true };
  };
  const out = {};
  for (const item of items ?? []) {
    const state = stateOf(states, item.id);
    const ordinals = state === "lost" || state === "ambiguous" ? [] : ordinalsOf(view, item.anchor);
    if (ordinals.length === 0) {
      out[item.id] = null;
      continue;
    }
    const exact = item.anchor?.kind === "text" && state !== "unknown" ? exactLines(item, ordinals) : null;
    out[item.id] = stamp(exact ?? wholeLines(view, starts, ordinals));
  }
  return out;
}

/**
 * notePlaces' with no map (a light view: its units and ids; the worker past its time, a file too costly): each note's blocks'
 * lines whole, null for one not placed.
 */
export function blockPlaces({ view, items, states = null, version = "" }) {
  const starts = lineStarts(String(view?.md ?? ""));
  const out = {};
  for (const item of items ?? []) {
    const state = stateOf(states, item.id);
    const place = state === "lost" || state === "ambiguous" ? null : wholeLines(view, starts, ordinalsOf(view, item.anchor));
    out[item.id] = place && version ? { ...place, version } : place;
  }
  return out;
}

// ---------- a selection of the source ----------

const parentOf = (units, ordinal) => (Number.isInteger(units[ordinal]?.parent) ? units[ordinal].parent : null);
const depthOf = (units, ordinal) => {
  let depth = 0;
  for (let at = parentOf(units, ordinal); at !== null; at = parentOf(units, at)) depth++;
  return depth;
};
// The innermost unit holding offset `at` (`touch`: one ending right there too, for a caret), or -1.
function innermost(units, at, touch = false) {
  let best = -1;
  let deepest = -1;
  units.forEach((unit, ordinal) => {
    if (!(unit.start <= at && (at < unit.end || (touch && at === unit.end)))) return;
    const depth = depthOf(units, ordinal);
    if (depth > deepest) [best, deepest] = [ordinal, depth];
  });
  return best;
}
// The innermost unit holding both `a` and `b` (each one's own counted), or null.
function commonOf(units, a, b) {
  const around = new Set();
  for (let at = a; at !== null; at = parentOf(units, at)) around.add(at);
  for (let at = b; at !== null; at = parentOf(units, at)) if (around.has(at)) return at;
  return null;
}

// The ordinals of the blocks a selection [start, end) of the view's .md is in (sourceUnits').
function unitsOfSource(view, start, end) {
  const units = view?.units ?? [];
  const md = String(view?.md ?? "");
  if (!Number.isInteger(start) || !Number.isInteger(end)) return [];
  const [from, to] = [Math.max(0, Math.min(start, end, md.length)), Math.min(md.length, Math.max(start, end, 0))];
  if (from === to) {
    const at = innermost(units, from, true);
    return at < 0 ? [] : [at];
  }
  const touching = [];
  units.forEach((unit, ordinal) => { if (unit.start < to && unit.end > from) touching.push(ordinal); });
  if (touching.length === 0) return [];
  const first = Math.max(from, Math.min(...touching.map((ordinal) => units[ordinal].start)));
  const last = Math.min(to, Math.max(...touching.map((ordinal) => units[ordinal].end))) - 1;
  const [a, b] = [innermost(units, first), innermost(units, Math.max(first, last))];
  if (a < 0 || b < 0) return [];
  if (a === b) return [a];
  const common = commonOf(units, a, b);
  if (common === a || common === b) return [common];
  return touching.filter((ordinal) => parentOf(units, ordinal) === common);
}

/**
 * The blocks (their ids, in the page's order) a selection of the source is in, as the page names a selection's
 * (annotate/anchors.mjs unitsOfRange): offsets `start` to `end` of the view's `md` (its text without its byte order mark); the one
 * block holding it, else the blocks right inside the one holding both its ends (or the page's) that it reaches. Where it touches
 * no block (the front matter, the blank lines between blocks), none; a caret (start = end), the block it stands in. A light view
 * does (its units and ids): what sourceAnchor's caller reads the check's texts of.
 */
export function sourceUnits({ view, start, end }) {
  return unitsOfSource(view, start, end).map((ordinal) => view.ids?.[ordinal]).filter(Boolean);
}

/**
 * A selection of the source (offsets `start` to `end` of the view's `md`) as a note's anchor (shared/annotations.mjs: what the
 * page makes of a selection of its text, D7): { kind: "text", blocks, quote, prefix, suffix, hint? } for the characters of its
 * blocks' text whose source it reaches (sourceUnits' blocks, those the words reach), white space aside; on its blocks' marks
 * alone (`#`, `---`, a fence, a blank line in a block) or a caret, { kind: "blocks", blocks, quote } of the blocks it is in; in
 * no block (the front matter, the blank lines between blocks, past the last), { reason: "none" }. `view` with its map (the
 * worker's); `texts` (id -> a unit's text as the check read it; optional): blocks whose text read here is not those characters
 * are taken whole.
 */
export function sourceAnchor({ view, start, end, texts = null }) {
  const ordinals = unitsOfSource(view, start, end);
  if (ordinals.length === 0) return { reason: "none" };
  const md = String(view.md ?? "");
  const [from, to] = [Math.max(0, Math.min(start, end, md.length)), Math.min(md.length, Math.max(start, end, 0))];
  const joined = joinedText(view, unitIndex(view), ordinals, readerOf(view));
  const ids = ordinals.map((ordinal) => view.ids[ordinal]);
  const theirs = texts ? ids.map((id) => lookup(texts, id)) : null;
  const known = theirs && theirs.every((text) => typeof text === "string");
  const whole = () => ({ kind: "blocks", blocks: ids, quote: tidyLines(known ? theirs.join("\n") : joined.text).slice(0, BLOCKS_QUOTE_MOST) });
  if (from === to || (theirs && (!known || squash(theirs.join("\n")) !== squash(joined.text)))) return whole();
  let [first, last] = [-1, -1];
  joined.map.forEach((place, at) => {
    if (!place || BLANK.test(joined.text[at]) || !(place[0] < to && place[1] > from)) return;
    if (first < 0) first = at;
    last = at;
  });
  if (first < 0) return whole();
  // The blocks its words reach (one of the blocks the selection is in that it reaches only by its marks is none of them).
  const reached = joined.parts.filter((part) => part.start <= last && part.end > first);
  const shift = reached[0].start;
  const text = joined.text.slice(shift, reached.at(-1).end);
  const excerpt = excerptOf(text, first - shift, last + 1 - shift);
  if (!squash(excerpt.quote)) return whole();
  return { kind: "text", blocks: reached.map((part) => view.ids[part.ordinal]), ...excerpt };
}

// ---------- a file shown as its text ----------

// What rawPlaces leaves out of the file and of a quote alike: white space, and the characters Markdown marks with (emphasis,
// code, links, headings, quotes, tables, lists, formulas, highlights).
const RAW_MARKS = /[\s​﻿\\*_~`#>|[\]()!$<=^:+-]/;
// An HTML tag or comment of the file's (never an autolink: <https://…>), and a link's or a picture's address after its words.
const RAW_TAG = /<!--[\s\S]*?-->|<\/?[A-Za-z][A-Za-z0-9-]*(?:\s[^<>]*)?\/?>/y;
const RAW_ADDRESS = /\]\([^()\n]*(?:\([^()\n]*\)[^()\n]*)*\)|\]\[[^\]\n]*\]/y;
const RAW_REFERENCE = /&(?:#[0-9]{1,7}|#[xX][0-9a-fA-F]{1,6}|[A-Za-z][A-Za-z0-9]{0,31});/y;
// A line's container and block marks (a quote's >, a list item's marker and its task box, a heading's #s), at its start.
const RAW_PREFIX = /[ \t]*(?:>|(?:[-+*]|\d{1,9}[.)])(?=[ \t\r\n]|$)|\[[ xX]\](?=[ \t])|#{1,6}(?=[ \t\r\n]|$))/y;

/** The characters of a file a stretch of it is scanned for at most before it is scanned whatever it holds (createRawSearch). */
export const RAW_HOLD = 4_000_000;

// RAW_MARKS by UTF-16 code unit (none of them a character past U+FFFF nor half of one), made at the first scan.
let leftOut = null;
function leftOutTable() {
  if (leftOut) return leftOut;
  leftOut = new Uint8Array(65536);
  for (let code = 0; code < 65536; code++) if (RAW_MARKS.test(String.fromCharCode(code))) leftOut[code] = 1;
  return leftOut;
}

// The line breaks in `words` (a CR, an LF, a CRLF each one).
function breaksIn(words) {
  let breaks = 0;
  for (let at = 0; at < words.length; at++) {
    const code = words.charCodeAt(at);
    if (code === 13 || (code === 10 && words.charCodeAt(at - 1) !== 13)) breaks++;
  }
  return breaks;
}

/**
 * The characters rawPlaces looks in of `text`, a stretch of a file (all of it, or a window of its lines: createRawSearch), from
 * where `state` ({ line (from 1), lineStart, cr: the stretch before ended with a CR }) says the one before left off, which it is
 * left saying for the next: { chars (a string: RAW_MARKS, tags, comments, links' addresses and the marks a line starts with left
 * out, character references read), lines (Int32Array: the line of each of `chars`), stopped }. `open`: more of the file comes
 * after `text`, so an HTML comment or tag not closed in it (RAW_TAG reads one whole, its line breaks and all) stops the scan where
 * it starts (`stopped`, its offset; else text.length), the rest scanned with what comes next as the whole file is.
 */
function rawGlyphs(text, state, open = false) {
  const table = leftOutTable();
  const codes = new Uint16Array(text.length);
  const lines = new Int32Array(text.length);
  let count = 0;
  let { line, lineStart, cr } = state;
  // (A tag may go on past the end only from the last `<`, with no `>` after it: a `<` or a `>` ends one either way.)
  const lastOpen = open ? text.lastIndexOf("<") : -1;
  const lastClose = open ? text.lastIndexOf(">") : -1;
  let stopped = text.length;
  for (let at = 0; at < text.length;) {
    const code = text.charCodeAt(at);
    if (code === 10 || code === 13) {
      if (code === 13 || !cr) line++;
      cr = code === 13;
      lineStart = true;
      at++;
      continue;
    }
    cr = false;
    if (lineStart) {
      lineStart = false;
      for (;;) {
        RAW_PREFIX.lastIndex = at;
        const found = RAW_PREFIX.exec(text);
        if (!found || found[0].length === 0) break;
        at += found[0].length;
      }
      continue;
    }
    if (code === 60 || code === 93 || code === 38) {
      const pattern = code === 60 ? RAW_TAG : code === 93 ? RAW_ADDRESS : RAW_REFERENCE;
      pattern.lastIndex = at;
      const found = pattern.exec(text);
      if (found) {
        if (code === 38) {
          const words = referenceValue(found[0]) ?? found[0];
          for (let unit = 0; unit < words.length; unit++) {
            const kept = words.charCodeAt(unit);
            if (table[kept]) continue;
            codes[count] = kept;
            lines[count++] = line;
          }
        } else line += breaksIn(found[0]); // (a tag or a comment over several lines; a CR alone in an address)
        at += found[0].length;
        continue;
      }
      if (open && code === 60 && (text.startsWith("<!--", at) || (at === lastOpen && lastClose < at))) {
        stopped = at;
        break;
      }
    }
    if (!table[code]) {
      codes[count] = code;
      lines[count++] = line;
    }
    at++;
  }
  Object.assign(state, { line, lineStart, cr });
  let chars = "";
  for (let at = 0; at < count; at += 8192) chars += String.fromCharCode.apply(null, codes.subarray(at, Math.min(count, at + 8192)));
  return { chars, lines: lines.subarray(0, count), stopped };
}

// A quote's characters as rawPlaces looks for them (RAW_MARKS left out, a formula's delimiters with them).
const rawWords = (quote) => [...String(quote ?? "")].filter((char) => !RAW_MARKS.test(char)).join("");

/**
 * A search of a file shown as its text for the words of notes `items` (rawPlaces's, by what it is given of the file in order: a
 * file past 2 MB read a window of its lines at a time, never held whole, ./bounded-jobs.mjs rawPlaces). `feed(text)` the next
 * characters of the file (from its first, its byte order mark and all), scanned by whole lines as they come (createRawSearch keeps
 * the last characters of each stretch, as many as the longest quote, so that words across two are found as in one); `whole(text)`
 * the whole file at once (rawPlaces); `end(version)` the places by id, as rawPlaces answers them (`version`: the file's now).
 * Each stretch ends after a line feed (an address, a reference, a line's marks never go past one) and before an HTML comment or tag
 * not closed in it (rawGlyphs' `open`), so that it is read as in the whole file; one without such an end is scanned as it is only
 * past `hold` characters (a line that long, a comment never closed: what goes on past it may then be read otherwise than in one).
 */
export function createRawSearch(items, { hold = RAW_HOLD } = {}) {
  const wanted = (items ?? []).map((item) => ({ item, words: rawWords(item?.anchor?.quote), count: 0, line: 0, endLine: 0 }));
  const longest = wanted.reduce((most, each) => Math.max(most, each.words.length), 0);
  const state = { line: 1, lineStart: true, cr: false };
  let pending = "";
  let tail = ""; // the last characters scanned (as many as the longest quote less one), and their lines
  let tailLines = new Int32Array(0);
  // `text` scanned and its words looked for (`open`: more of the file comes after it); answers where it stopped (rawGlyphs').
  function scan(text, open = false) {
    if (!text || longest === 0) return text.length;
    const { chars, lines, stopped } = rawGlyphs(text, state, open);
    const all = tail + chars;
    let allLines = lines;
    if (tail.length) {
      allLines = new Int32Array(tailLines.length + lines.length);
      allLines.set(tailLines);
      allLines.set(lines, tailLines.length);
    }
    for (const each of wanted) {
      const length = each.words.length;
      if (length === 0 || each.count > 1) continue;
      // Those that end in what came now (one wholly in the tail was found before).
      let from = Math.max(0, tail.length - length + 1);
      for (;;) {
        const found = all.indexOf(each.words, from);
        if (found < 0) break;
        if (++each.count > 1) break;
        each.line = allLines[found];
        each.endLine = allLines[found + length - 1];
        from = found + 1;
      }
    }
    const keep = Math.min(all.length, longest - 1);
    tail = keep > 0 ? all.slice(all.length - keep) : "";
    tailLines = keep > 0 ? allLines.slice(allLines.length - keep) : new Int32Array(0);
    return stopped;
  }
  return {
    feed(text) {
      pending += String(text ?? "");
      const cut = pending.lastIndexOf("\n") + 1;
      if (cut > 0) {
        const stopped = scan(pending.slice(0, cut), true);
        pending = pending.slice(stopped);
      }
      if (pending.length < hold) return;
      // A stretch that long with no end to scan it to: scanned as it is (a CR or half a character at its end left for the next).
      let most = pending.length;
      const last = pending.charCodeAt(most - 1);
      if (last === 13 || (last >= 0xd800 && last <= 0xdbff)) most--;
      scan(pending.slice(0, most));
      pending = pending.slice(most);
    },
    whole(text) {
      scan(pending + String(text ?? ""));
      pending = "";
    },
    end(version = "") {
      scan(pending);
      pending = "";
      const out = {};
      for (const { item, count, line, endLine } of wanted) {
        let place = count === 1 ? { startLine: line, endLine, exact: false, raw: true, ...(version ? { version } : {}) } : null;
        if (!place) {
          const kept = cleanPlace(item?.place);
          place = kept ? { ...kept, stale: !(kept.version && version && kept.version === version) } : null;
        }
        out[item?.id] = place;
      }
      return out;
    },
  };
}

/**
 * The places of notes `items` in Markdown text `md` with no view of it (a file shown as its text: too large, too slow, A6), by id:
 * each one's quote looked for in the file's characters, white space, marks, tags, links' addresses left out of both and the
 * file's character references read (rawGlyphs): found once, the lines it spans, { startLine, endLine, exact: false, raw: true,
 * version? }; else its `place` as it was kept (cleanPlace: where it was when last looked at), `stale` unless that is of `version`
 * (the document's now); else null. Never a place another note's words or another version's line numbers make up (D3). The text
 * whole here; a file read a window at a time: createRawSearch, the same answer.
 */
export function rawPlaces({ md, items, version = "" }) {
  const search = createRawSearch(items);
  search.whole(md);
  return search.end(version);
}
