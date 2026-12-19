import { LOCATE_LIMITS, WEB_ELEMENT_ATTRS, locateText, samePath, webAlign, webAttrValue, webElementWords, webMark, webWordsRelation } from "../../shared/web-locate.mjs";
import { TEXT_LINES, TEXT_SKIPPED, WEB_ELEMENT_LIMITS, webGlyphs } from "../../shared/web-notes.mjs";
import { EDIT_MOST, parsePage, piecesOf } from "./projection.mjs";
import { TREE_READ, sameElement } from "./twins.mjs";

// Where a plain page's 批注 are in its file (MF-12; docs/folders.md "Notes on a plain page"): the file's text parsed as a browser
// parses it (parse5, within the guarded parse's bounds: parsePage), its words read in the order and by the rule the frame reads
// the page's DOM by (TEXT_SKIPPED, TEXT_LINES of ../../shared/web-notes.mjs), each anchor found there by the one kernel the frame
// finds it by (../../shared/web-locate.mjs locateText, W2: its quote as it is, of several the one whose context agrees most and
// the hint's place where the hint was taken on this version and its element's path is the same in the parse, its words edited;
// where it cannot tell which of several, it says so and no line; so too where the words are at several places and the element
// found is not told from another's, W3's review: ./twins.mjs sameElement), and its place said in the file's own text: the text node's source location, a
// character reference counted as the source writes it (piecesOf), the line and column (from 1; CRLF and CR one line break).
// Words a script of the page's wrote are in no text of the file: not found, null. Run in the folder's parse worker
// (./web-parse.mjs places), never on the server's thread: a page made to be slow to parse holds the worker alone. Each text
// node's pieces are read once however many anchors are in it, its words' places mapped by a table of its CRLFs, a line found by
// a table of the file's line starts (MF-12's review: a page of one text node of 650,000 CRLF lines and a few dozen notes took
// past the worker's time, each anchor reading the node and counting the lines again); anchors of the same words found once.

const SKIPPED = new Set(TEXT_SKIPPED);
const LINES = new Set(TEXT_LINES);

/** The page's words as the frame reads them (above), from parse5's tree: { text, nodes: [{ node, start }] }. ./target.mjs reads them so too. */
export function wordsOf(document) {
  const html = (document.childNodes ?? []).find((node) => node.tagName === "html");
  const body = html?.childNodes?.find((node) => node.tagName === "body" || node.tagName === "frameset") ?? html;
  let text = "";
  const nodes = [];
  const stack = body ? [body] : [];
  while (stack.length) {
    const node = stack.pop();
    if (node === 0) {
      text += "\n";
      continue;
    }
    if (node.nodeName === "#text") {
      nodes.push({ node, start: text.length });
      text += node.value;
      continue;
    }
    if (typeof node.tagName !== "string") continue;
    const name = node.tagName.toLowerCase();
    if (SKIPPED.has(name)) continue; // in any namespace, as the frame reads its DOM (by local name)
    if (LINES.has(name)) {
      text += "\n";
      stack.push(0);
    }
    const children = node.childNodes ?? [];
    for (let index = children.length - 1; index >= 0; index--) stack.push(children[index]);
  }
  return { text, nodes };
}

/**
 * A parse5 element's path from the body, as the frame's webElementPath says it of the DOM (its tag's local name and how many
 * of its earlier siblings have that tag, outermost first): [[tag, index]…], or null past LOCATE_LIMITS.path steps or a tag of no
 * plain name.
 */
export function treePath(element) {
  const steps = [];
  for (let node = element; node && typeof node.tagName === "string"; node = node.parentNode) {
    const name = node.tagName.toLowerCase();
    if (name === "body" || name === "html") break;
    if (!/^[a-z][a-z0-9._-]{0,63}$/.test(name)) return null;
    let index = 0;
    for (const sibling of node.parentNode?.childNodes ?? []) {
      if (sibling === node) break;
      if (typeof sibling.tagName === "string" && sibling.tagName.toLowerCase() === name) index++;
    }
    steps.push([name, index]);
    if (steps.length > LOCATE_LIMITS.path) return null;
  }
  return steps.reverse();
}

// ---------- an element's or an area's note (W5: 选取) ----------
// Where in the file the element an element note (or an area note's element) was made on is: the parse5 tree read as the frame
// reads the page (webElementWords, webAttrValue, webMark of ../../shared/web-locate.mjs), the elements of its tag looked at (none
// in a <template>'s content or a <script>; the body itself for an area noted over the whole page, W5's review #2), never the
// frame's selector (the page's word). A path says only where an element is, never which: a script that puts an element of the
// same tag before it (a carousel's clone, a pinned item, a sort) moves every path after it on, onto another element of the file
// (W5's review #0, as W3's review found of words: ./twins.mjs). So what it is tells it first, where it was only where nothing
// says the page holds other elements of the kind than the file does. By these, in order, the first that names one:
//   0. its id: the one element of its tag with that id (its words as below, or a script's all, or edited: `moved`).
//   Past ELEMENTS_MOST of its tag (a table of 250 rows of 4 cells), not each one's words read: on the version the hint was
//   taken on, the element at its path where it is the note's all through (its words, its attributes, and its mark and those
//   round it as far as they have a digest); else `unread` (not checked: never said to be a script's, W5's review #3).
//   1. its words: the elements whose words are the note's (`exact`) or hold them with a script's words beside (`partial`: one
//      of the two in the other in order, the shorter at least half the longer; the page's words the file does not have are
//      `scripted`), and whose attributes agree where both have one (a script may add one; an address, src or href, a script
//      may change: one whose address alone is another's but an attribute that names it, its id, alt, aria-label or title, is
//      the note's is found `moved`, `readdressed`: a picture a script loads late, W5's review #4). One: it. Several: those the
//      page's element is (its marks, level by level from its own up: the first level whose digest, else features, some of
//      them have and some not: those that have them, until one is left or a level tells nothing more); else, on the version
//      the hint was taken on and where the page has as many of them (its tag and words) as the file, the hint's `occurrence`
//      of them; else it cannot tell (`ambiguous`).
//   2. fresh, the element of its tag at the hint's path: found where the file's words of it are none (a script writes them all:
//      `scripted` the page's), or align with the note's (webAlign: most of them, `moved`).
//   3. those of its tag, 50 at most, one whose words align with the note's (edited since: `moved`).
// None: null (a script of the page's made it). Its place in the file is its start tag's (an element the parser implied, of no
// tag of its own: the first of what it holds that has one).
const ELEMENTS_MOST = 1000;
const NOT_IN = new Set(["script", "style", "template", "noscript", "title", "head", "textarea", "select"]);
const SKIP_WORDS = Object.freeze(Object.fromEntries(TEXT_SKIPPED.map((name) => [name, 1])));
// parse5's tree as webMark reads it, `style` none: what of an element's own attributes are still the page's where a script moved its style.
const UNSTYLED_READ = Object.freeze({ ...TREE_READ, attributes: (node) => TREE_READ.attributes(node).filter(([name]) => name !== "style") });
const squashWords = (value) => String(value ?? "").replace(/[\s​﻿]+/g, "");
const bodyOf = (document) => {
  const html = (document.childNodes ?? []).find((node) => node.tagName === "html");
  return html?.childNodes?.find((node) => node.tagName === "body" || node.tagName === "frameset") ?? html;
};
// One reading's lists and marks (a sourcePlaces' anchors share them): per parse5 document, its elements of each tag, and each
// element's digest and features as webMark makes them.
const readings = new WeakMap();
const readingOf = (document) => {
  let reading = readings.get(document);
  if (!reading) readings.set(document, (reading = { lists: new Map(), digests: new Map(), features: new Map(), unstyled: new Map() }));
  return reading;
};
/** The elements of tag `tag` in the body of parse5 tree `document`, in document order (the body itself where `tag` is "body"). */
function elementsOf(document, tag) {
  const reading = readingOf(document);
  if (reading.lists.has(tag)) return reading.lists.get(tag);
  const body = bodyOf(document);
  const out = [];
  if (tag === "body") {
    if (body?.tagName === "body") out.push(body);
  } else {
    const stack = body ? [...(body.childNodes ?? [])].reverse() : [];
    while (stack.length) {
      const node = stack.pop();
      if (typeof node.tagName !== "string") continue;
      const name = node.tagName.toLowerCase();
      if (name === tag) out.push(node);
      if (NOT_IN.has(name)) continue;
      const children = node.childNodes ?? [];
      for (let index = children.length - 1; index >= 0; index--) stack.push(children[index]);
    }
  }
  reading.lists.set(tag, out);
  return out;
}
const digestOf = (document, node) => {
  const { digests } = readingOf(document);
  if (!digests.has(node)) digests.set(node, webMark(node, TREE_READ, SKIP_WORDS, true)[0]);
  return digests.get(node);
};
const featuresOf = (document, node, unstyled = false) => {
  const memo = readingOf(document)[unstyled ? "unstyled" : "features"];
  if (!memo.has(node)) memo.set(node, webMark(node, unstyled ? UNSTYLED_READ : TREE_READ, SKIP_WORDS, false)[1]);
  return memo.get(node);
};
const sameList = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((value, index) => value === b[index]);
// The element `level` elements round `node` (0: itself), below the body; null past it.
const upOf = (node, level) => {
  let at = node;
  for (let step = 0; step < level && at; step++) at = at.parentNode;
  const name = typeof at?.tagName === "string" ? at.tagName.toLowerCase() : "";
  return name && name !== "body" && name !== "html" ? at : null;
};
// The element at the end of path `path` ([[tag, index]…] from the body, as treePath says it), or null.
const atPath = (document, path) => {
  let node = bodyOf(document);
  for (const [tag, index] of path) {
    let seen = -1;
    let next = null;
    for (const child of node?.childNodes ?? []) {
      if (typeof child.tagName !== "string" || child.tagName.toLowerCase() !== tag) continue;
      if (++seen === index) {
        next = child;
        break;
      }
    }
    if (!next) return null;
    node = next;
  }
  return node;
};
// An element's attribute (of those an element note keeps) as webAttrValue reads it, or null.
const attrOfNode = (node, name) => {
  const attr = (node.attrs ?? []).find((each) => !each.prefix && each.name.toLowerCase() === name);
  return attr ? webAttrValue(name, attr.value) : null;
};
// The attributes a script changes as it loads or sets an element (a picture's address late, a link's) and those that name it.
const ADDRESSES = new Set(["src", "href"]);
const NAMING = Object.freeze(["id", "alt", "aria-label", "title"]);
// Whether an element's attributes say it is another than the note's: one both have with another value (`which`: the names asked).
const attrsDiffer = (attrs, node, which = () => true) => Object.entries(attrs ?? {}).some(([name, value]) => {
  if (!which(name)) return false;
  const own = attrOfNode(node, name);
  return own !== null && own !== value;
});
const notAddress = (name) => !ADDRESSES.has(name);
const isAddress = (name) => ADDRESSES.has(name);
// Whether one of the attributes that name an element is the note's on it too.
const namedBy = (attrs, node) => NAMING.some((name) => attrs?.[name] && attrOfNode(node, name) === attrs[name]);
// Whether an element's words align with the note's (`page`, squashed): most of them kept in their order (webAlign), the two of a length.
const alike = (page, node) => {
  if (page.length < 4) return false;
  const file = webElementWords(node, TREE_READ, SKIP_WORDS, page.length * 2 + 2);
  if (file.more || file.squashed.length * 2 < page.length) return false;
  const kept = webAlign(page, file.squashed)?.kept ?? 0;
  return kept >= Math.max(page.length, file.squashed.length) * 0.6;
};
// What the page's element and those round it are, as the frame said (webMark's, its own first): the hint's marks, else its own.
const marksOf = (anchor) => {
  const marks = anchor.hint?.marks;
  if (Array.isArray(marks) && marks.length) return marks;
  return Array.isArray(anchor.element?.mark) ? [anchor.element.mark] : [];
};

/**
 * Whether element `node` of parse5 tree `document` is the page's picture of mark `mark` (webMark's: [digest, features]), as 换图
 * writes it (W5's review #0): the same all through (its digest), or its own attributes all still the page's element's, each
 * with its value (its features: a script that added a class or changed its style aside; another address, another picture).
 */
export function samePicture(document, node, mark) {
  if (!Array.isArray(mark)) return false;
  if (mark[0] !== null && mark[0] !== undefined && digestOf(document, node) === mark[0]) return true;
  const page = Array.isArray(mark[1]) ? mark[1] : null;
  const file = featuresOf(document, node, true);
  return Boolean(page && file) && file.every((value) => page.includes(value));
}

/**
 * The element an element note's anchor (`anchor`: { quote, element, hint, fresh }) is in parse5 tree `document` (above):
 * { node, occurrence?, of?, scripted?, moved?, readdressed? }, { ambiguous: n }, { unread: true } (past ELEMENTS_MOST of its
 * tag, not checked), or null.
 */
export function elementIn(document, anchor) {
  const element = anchor?.element;
  if (!element || typeof element.tag !== "string") return null;
  const list = elementsOf(document, element.tag);
  const page = squashWords(anchor.quote).slice(0, WEB_ELEMENT_LIMITS.words);
  const more = element.more === true;
  const hint = anchor.hint && typeof anchor.hint === "object" ? anchor.hint : null;
  const fresh = anchor.fresh === true && Array.isArray(hint?.path);
  const marks = marksOf(anchor);
  const relationOf = (node) => webWordsRelation(page, more, webElementWords(node, TREE_READ, SKIP_WORDS, more ? page.length : page.length * 2 + 2));
  // Its words none of the file's (a script writes them all), or edited.
  const wordsGone = (node) => {
    if (!webElementWords(node, TREE_READ, SKIP_WORDS, 1).squashed) return { node, ...(page ? { scripted: [page.slice(0, 40)] } : {}) };
    return alike(page, node) ? { node, moved: true } : null;
  };
  if (element.attrs?.id) {
    const byId = list.filter((node) => attrOfNode(node, "id") === element.attrs.id);
    if (byId.length === 1) {
      const said = relationOf(byId[0]);
      if (said.relation !== "none") return { node: byId[0], ...(said.scripted.length ? { scripted: said.scripted } : {}) };
      return wordsGone(byId[0]) ?? { node: byId[0], moved: true };
    }
  }
  // An area over the whole page (W5's review #2): the body, there is one; its words a script's in part or all, moved.
  if (element.tag === "body") {
    if (!list.length) return null;
    const said = relationOf(list[0]);
    return said.relation === "none" ? { node: list[0], moved: true } : { node: list[0], ...(said.scripted.length ? { scripted: said.scripted } : {}) };
  }
  if (list.length > ELEMENTS_MOST) {
    // Many of its tag: the one at its path, where it is the note's all through as far as its marks say (its own digest at
    // least); else not checked.
    const node = fresh ? atPath(document, hint.path) : null;
    if (!node || node.tagName.toLowerCase() !== element.tag || attrsDiffer(element.attrs, node) || marks[0]?.[0] == null) return { unread: true };
    const said = relationOf(node);
    if (said.relation === "none") return { unread: true };
    for (let level = 0; level < marks.length && marks[level]?.[0] != null; level++) {
      const up = upOf(node, level);
      if (!up || digestOf(document, up) !== marks[level][0]) return { unread: true };
    }
    return { node, ...(said.scripted.length ? { scripted: said.scripted } : {}) };
  }
  const exact = [];
  const partial = [];
  const readdressed = [];
  const peers = { exact: [], partial: [] }; // those of its words, whatever their attributes: as the frame counts the hint's `of`
  for (const node of list) {
    const said = relationOf(node);
    if (said.relation === "none") continue;
    peers[said.relation].push(node);
    if (attrsDiffer(element.attrs, node, notAddress)) continue;
    const one = { node, scripted: said.scripted };
    if (attrsDiffer(element.attrs, node, isAddress)) {
      if (namedBy(element.attrs, node)) readdressed.push(one);
      continue;
    }
    (said.relation === "exact" ? exact : partial).push(one);
  }
  // Of several, the one what the page's element is names (its marks), else where it was (above), or none.
  const told = (several, alikeOnes) => {
    let pool = several;
    for (let level = 0; level < marks.length && pool.length > 1; level++) {
      const [digest, features] = marks[level] ?? [null, null];
      if (digest === null && features === null) break;
      const ups = pool.map((each) => upOf(each.node, level));
      // One element round them all: nothing at this level or above tells them apart.
      if (ups[0] && ups.every((up) => up === ups[0])) break;
      const same = pool.filter((each, index) => ups[index] && (digest !== null ? digestOf(document, ups[index]) === digest : sameList(featuresOf(document, ups[index]), features)));
      // None is the page's at this level (a script changed it): none above is either.
      if (same.length === 0) break;
      pool = same;
    }
    if (pool.length === 1) return pool[0];
    if (!fresh || hint.of !== alikeOnes.length || !Number.isSafeInteger(hint.occurrence)) return null;
    const at = alikeOnes[hint.occurrence];
    return pool.find((each) => each.node === at) ?? null;
  };
  for (const [found, alikeOnes] of [[exact, peers.exact], [partial, peers.partial]]) {
    if (found.length === 0) continue;
    const one = found.length === 1 ? found[0] : told(found, alikeOnes);
    if (!one) return { ambiguous: Math.min(found.length, LOCATE_LIMITS.hits) };
    return { node: one.node, ...(found.length > 1 ? { occurrence: found.indexOf(one), of: found.length } : {}), ...(one.scripted.length ? { scripted: one.scripted } : {}) };
  }
  // Its address alone another's (a script's), an attribute that names it the note's.
  if (readdressed.length === 1) return { node: readdressed[0].node, moved: true, readdressed: true, ...(readdressed[0].scripted.length ? { scripted: readdressed[0].scripted } : {}) };
  if (readdressed.length > 1) return { ambiguous: Math.min(readdressed.length, LOCATE_LIMITS.hits) };
  // Its words none of the file's: at its path (fresh), of its tag; its words a script's all, or edited.
  if (fresh) {
    const there = list.filter((node) => samePath(treePath(node), hint.path) && !attrsDiffer(element.attrs, node));
    const got = there.length === 1 ? wordsGone(there[0]) : null;
    if (got) return got;
  }
  if (list.length <= 50) {
    const near = list.filter((node) => !attrsDiffer(element.attrs, node) && alike(page, node));
    if (near.length === 1) return { node: near[0], moved: true };
  }
  return null;
}

/**
 * Where an element starts in the file: its start tag; one the parser implied (a <tbody>, a <body> of no tag: no tag of its own
 * in the file), the first element or text it holds that has a place; else null.
 */
function startOf(element) {
  const stack = [element];
  for (let seen = 0; stack.length && seen < 10_000; seen++) {
    const node = stack.shift();
    const location = node.sourceCodeLocation;
    const at = location?.startTag?.startOffset ?? location?.startOffset;
    if (Number.isSafeInteger(at)) return at;
    if (typeof node.tagName === "string") stack.push(...(node.childNodes ?? []).filter((child) => typeof child.tagName === "string" || (child.nodeName === "#text" && child.value.trim())));
  }
  return null;
}

/** The last index of the sorted `list` whose value is at most `value` (-1: none). */
function lastAtMost(list, value) {
  let low = 0;
  let high = list.length - 1;
  let pick = -1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    if (list[middle] <= value) {
      pick = middle;
      low = middle + 1;
    } else high = middle - 1;
  }
  return pick;
}

/**
 * A text node's pieces as `source` writes them (piecesOf), read once: `{ pieces, crlf }`, `crlf` for each "text" piece the
 * places in its words (from its start) where a CRLF of the source stands (one character of the words, two of the source).
 */
function readNode(source, node, cache) {
  let read = cache.get(node);
  if (read) return read;
  const location = node.sourceCodeLocation;
  if (!location) read = { start: null };
  else {
    const { startOffset: start, endOffset: end } = location;
    const got = piecesOf(source, start, end, node.value, { dropsNewline: true });
    read = { start, end, pieces: got.pieces ?? null, crlf: new Map() };
    for (const piece of read.pieces ?? []) {
      if (piece.kind !== "text") continue;
      const places = [];
      for (let at = source.indexOf("\r\n", piece.from); at >= 0 && at < piece.to; at = source.indexOf("\r\n", at + 2)) places.push(at - piece.from - places.length);
      if (places.length) read.crlf.set(piece, places);
    }
  }
  cache.set(node, read);
  return read;
}

/** The place in `source` of the `offset`-th character of a text node's words (its source location's, its pieces'). */
function placeIn(source, node, offset, cache) {
  const read = readNode(source, node, cache);
  if (read.start === null) return null;
  if (!read.pieces) return read.start;
  for (const piece of read.pieces) {
    if (piece.kind === "dropped") continue;
    if (offset >= piece.at + piece.length) continue;
    if (piece.kind === "reference") return piece.from;
    // Words as written: a CRLF one character of them, two of the source.
    const left = offset - piece.at;
    const crlf = read.crlf.get(piece);
    return Math.min(piece.to, piece.from + left + (crlf ? lastAtMost(crlf, left - 1) + 1 : 0));
  }
  return read.end;
}

/** Where each line of `source` starts (a CRLF, a CR and an LF each one line break): for lineOf. */
export function lineStarts(source) {
  const starts = [0];
  for (let index = 0; index < source.length; index++) {
    const code = source.charCodeAt(index);
    if (code === 10 || (code === 13 && source.charCodeAt(index + 1) !== 10)) starts.push(index + 1);
  }
  return starts;
}

/** The line and column (from 1) of place `offset` of `source` (`starts`: its lineStarts, made once for many). */
export function lineOf(source, offset, starts = lineStarts(source)) {
  const index = Math.max(0, lastAtMost(starts, Math.min(offset, source.length)));
  return { line: index + 1, column: offset - starts[index] + 1 };
}

/**
 * Where each anchor ({ quote, prefix, suffix, hint }: the hint's `occurrence` and `path` only where it was taken on this
 * version of the file) of `anchors` is in the file's text `text` (a BOM aside), in their order: { line, column, offset } (with
 * { occurrence, of } where the words are at several places of it, which of them), { line, column, offset, moved: true } (the
 * words found edited: the place of what they became), { ambiguous: n } (at n places it cannot tell apart: no line), or null
 * (lost); { reason } where the page is not read (large: past EDIT_MOST; costly, deep: the guarded parse's). Edited words are
 * aligned within one budget for all the anchors (past it, those left lost).
 */
export function sourcePlaces(text, anchors) {
  if (typeof text !== "string" || !Array.isArray(anchors)) return { reason: "body" };
  if (text.length > EDIT_MOST) return { reason: "large" };
  const bom = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  const source = bom ? text.slice(1) : text;
  const parsed = parsePage(source, { sourceCodeLocationInfo: true });
  if (parsed.reason) return { reason: parsed.reason };
  const words = wordsOf(parsed.document);
  const glyphs = webGlyphs(words.text);
  const starts = words.nodes.map((entry) => entry.start);
  const nodeAt = (index) => {
    const pick = lastAtMost(starts, index);
    return pick < 0 ? null : words.nodes[pick];
  };
  const nodes = new Map(); // a text node -> its pieces, read once
  let lines = null; // the file's line starts, made at the first place found
  const done = new Map(); // an anchor's words and hint -> its place (the same found once)
  const budget = { cells: LOCATE_LIMITS.cells * 5 };
  const pathAt = (index) => {
    const entry = nodeAt(index);
    return entry ? treePath(entry.node.parentNode) : null;
  };
  // An element's or an area's (W5): its element's start tag.
  const elementPlace = (anchor) => {
    const got = elementIn(parsed.document, anchor);
    if (!got || got.ambiguous) return got ? { ambiguous: got.ambiguous } : null;
    if (got.unread) return { unread: true };
    const at = startOf(got.node);
    if (at === null) return null;
    lines ??= lineStarts(source);
    return { ...lineOf(source, at, lines), offset: at + bom, ...(got.of > 1 ? { occurrence: got.occurrence, of: got.of } : {}), ...(got.scripted ? { scripted: got.scripted } : {}), ...(got.moved ? { moved: true } : {}), ...(got.readdressed ? { readdressed: true } : {}) };
  };
  const placeOf = (anchor) => {
    if (!anchor || typeof anchor.quote !== "string") return null;
    if (anchor.target === "element" || anchor.target === "area") return elementPlace(anchor);
    const hint = anchor.hint && typeof anchor.hint === "object" ? anchor.hint : null;
    const hintAt = hint?.path ? (start) => samePath(pathAt(glyphs.at[start]), hint.path) : null;
    const found = locateText(glyphs, { quote: anchor.quote, prefix: anchor.prefix ?? "", suffix: anchor.suffix ?? "", hint }, { fuzzy: true, hintAt, budget });
    if (found.state === "ambiguous") return { ambiguous: Math.min(found.count, LOCATE_LIMITS.hits) };
    if (found.state !== "found" && found.state !== "moved") return null;
    // Found as they are at one of several places: its element the one the note was made on, not another of the same words a
    // script showed in its place (./twins.mjs), else it cannot tell.
    if (found.state === "found" && found.of > 1 && !sameElement({ words, glyphs, nodeAt }, anchor, found)) return { ambiguous: Math.min(found.of, LOCATE_LIMITS.hits) };
    const entry = nodeAt(found.start);
    if (!entry || found.start >= entry.start + entry.node.value.length) return null;
    const at = placeIn(source, entry.node, found.start - entry.start, nodes);
    if (at === null) return null;
    lines ??= lineStarts(source);
    const several = found.state === "found" && found.of > 1 ? { occurrence: found.occurrence, of: found.of } : {};
    return { ...lineOf(source, at, lines), offset: at + bom, ...several, ...(found.state === "moved" ? { moved: true } : {}) };
  };
  return {
    places: anchors.map((anchor) => {
      const key = anchor && typeof anchor.quote === "string" ? JSON.stringify([anchor.quote, anchor.prefix ?? "", anchor.suffix ?? "", anchor.hint ?? null, anchor.target ?? null, anchor.element ?? null, anchor.fresh === true]) : "";
      if (!done.has(key)) done.set(key, placeOf(anchor));
      const place = done.get(key);
      return place ? { ...place } : null;
    }),
  };
}
