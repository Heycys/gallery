import { attr, hasClass } from "./html-tree.mjs";
import { BLOCK_ID, randomId } from "./ids.mjs";
import { statusFields, statusOf } from "./note-status.mjs";

// 批注 (docs/workbench.md "Annotations", docs/editor.md "Annotations"): the reader's suggestions for a
// local Agent, each about a piece of a report: words of its text, or blocks taken whole. One has
// words: an item with none is none (cleanItem). Kept in <workspace>/<slug>/annotations.json, never in the document's HTML:
//
//   { v: 1, copied?, copiedVersion?, items: [{ id, created, updated, text, anchor, version?, place?, status, reviewAt?, reviewVersion?, resolvedAt?, again? }] }
//   place: a Markdown file's note's lines of the .md the last time it was looked at (cleanPlace), said and never found by.
//   status and the fields beside it: where it stands in being acted on (./note-status.mjs,
//         one rule with a plain page's notes): open, or resolved (已完成) once an Agent said it acted on it (gallery notes
//         done; reviewVersion the document's version then) or the reader marked it so; `again` the reader's word on sending it
//         back (before 2026-12-16). One of before in review (待你确认) and an item of 0.4 (done: true) read as resolved; `done`
//         is never written again.
//   version: the document's version (its file's: 16 hex, history's) as the note was made or placed again, what 待你确认's 对比
//         compares from (the server's own, never a page's word: editor/annotations.mjs).
//   copied: when 复制批注 last took them (ISO): the reader's own edits since then are copied with them (D10); copiedVersion the
//         version of the document's file it took them at (16 hex, history's: where the next copy's edits start, W7b's review).
//   anchor: { kind: "text", blocks: [data-block-id…], quote, prefix, suffix, hint? }
//         | { kind: "blocks", blocks: [data-block-id…], quote }
//   hint: { occurrence, of, before, after }: the quote was the occurrence-th (from 1) of its `of` places in its blocks' text, the
//         words around each of them alike (excerptOf writes it only then), `before` and `after` the CONTEXT characters further
//         out than its prefix and suffix (fewer at the text's edge): what tells them apart while they stay `of` and what is
//         around the one it names, out to twice CONTEXT, stays as it was (findQuote; the W7 review: never another of them).
//
// What the page and the server share, pure (no parser, no DOM): reading a block's text alike on both
// sides (the page from its DOM, editor/page/annotate/anchors.mjs; the server from the parsed file,
// treeText), finding an anchor's words again after edits (findQuote), the check that says where each
// annotation is, never deleting one (checkAnnotations: one whose words are gone
// or found in several places alike stays, lost or ambiguous), the Markdown 复制批注 hands an Agent
// (annotationsMarkdown), and the numbers of the page's markers and card (stackItems, RAIL; where the
// column goes is editor/page/margin.mjs's).
//
// Text is compared with its white space taken out (squash): the page and the file break lines and
// space words differently around tags, and a quote is the same words either way. A block's text is
// its words with formulas as their TeX, runs of spaces as one, blocks inside it a line each.

export const FILE = "annotations.json";
export const VERSION = 1;
/** The most of a selection a text anchor quotes, and of a block anchor's text (for the copy only). */
export const QUOTE_MOST = 2000;
export const BLOCKS_QUOTE_MOST = 200;
/** The words kept before and after a quote, to tell two places with the same words apart. */
export const CONTEXT = 32;
/** A quote shorter than this is found only as it is (a few characters found "half" would be anywhere). */
export const EXACT_UNDER = 10;
/** How much of its context a quote not found as it is must still have beside it, on each side (characters). */
export const CONTEXT_KEPT = 3;
/** The most a suggestion holds. */
export const TEXT_MOST = 20000;
/** The most of the places an anchor's words are found in alike that are said (an ambiguous one's: findQuote, findAmong). */
export const PLACES_MOST = 20;
/** The most places a hint counts (a quote found more often than this takes none). */
const HINT_MOST = 100000;

const BLANK = /[\s​﻿]/;
const FORMULA = /\\\(([\s\S]*?)\\\)|\\\[([\s\S]*?)\\\]|\$\$([\s\S]*?)\$\$/g;

/** Runs of white space as one space, the ends trimmed, zero-width characters out. */
export const tidy = (text) => String(text ?? "").replace(/[​﻿]/g, "").replace(/\s+/g, " ").trim();

/** Each line tidied, empty lines out, joined by line breaks: a text of several blocks. */
export const tidyLines = (text) => String(text ?? "").split("\n").map(tidy).filter(Boolean).join("\n");

/** `text` with all its white space out: how two texts are compared. */
export const squash = (text) => String(text ?? "").replace(/[\s​﻿]+/g, "");

/** `text` squashed, and where each of its characters is in `text`. */
export function glyphsOf(text) {
  const at = [];
  let squashed = "";
  for (let index = 0; index < text.length; index++) {
    if (BLANK.test(text[index])) continue;
    at.push(index);
    squashed += text[index];
  }
  return { squashed, at };
}

// ---------- reading a block's text (the server's side; the page's is anchors.mjs) ----------

const SKIP_TAGS = new Set(["script", "style", "template", "noscript", "svg", "head", "title"]);
/** Elements that are a line of their own in a block's text (the page reads the same ones). */
export const LINE_TAGS = new Set(["p", "li", "ul", "ol", "h1", "h2", "h3", "h4", "h5", "h6", "table", "tr", "td", "th", "caption", "summary", "details", "figure", "figcaption", "pre", "blockquote", "div", "section", "article", "aside", "dl", "dt", "dd", "hr", "br", "header", "footer", "nav", "main", "dialog"]);

/**
 * The text of a parsed element (parse5's tree, shared/html-tree.mjs) as a block's text is compared:
 * its words, a formula as its TeX, the lines of the blocks in it, no script, style or drawing.
 */
export function treeText(node) {
  let raw = "";
  const walk = (parent) => {
    for (const child of parent.childNodes ?? []) {
      if (child.nodeName === "#text") raw += child.value;
      if (!child.tagName || SKIP_TAGS.has(child.tagName)) continue;
      if (child.tagName === "button" && !hasClass(child, "doc-sheet-tab")) continue; // the page's own controls
      if (attr(child, "aria-hidden") === "true") continue;
      const line = LINE_TAGS.has(child.tagName);
      if (line) raw += "\n";
      walk(child.tagName === "template" ? child.content : child);
      if (line) raw += "\n";
    }
  };
  walk(node);
  // A formula as the page reads one (its TeX in \( \), or \[ \] for one shown apart: the page cannot
  // tell $$ from \[), so a quote of it is found on both sides and in the file by an Agent.
  return tidyLines(raw.replace(FORMULA, (_, inline, display, dollars) => (inline !== undefined ? ` \\(${inline}\\) ` : ` \\[${display ?? dollars}\\] `)));
}

// ---------- finding a quote ----------

// The longest common end of two strings (`a`'s end with `b`'s end), and the longest common start.
const commonEnd = (a, b) => {
  let n = 0;
  while (n < a.length && n < b.length && a[a.length - 1 - n] === b[b.length - 1 - n]) n++;
  return n;
};
const commonStart = (a, b) => {
  let n = 0;
  while (n < a.length && n < b.length && a[n] === b[n]) n++;
  return n;
};

// The most cells the alignment below works through (the quote's characters times the text's): a
// quote of 200 characters in a text of 20000; beyond, a quote not found as it is stays as it was.
const ALIGN_MOST = 4_000_000;
// What a character of the text inside the stretch that is none of the quote's costs, against 1 for
// one of the quote's kept: a word typed into the quote is bridged, a far-off piece of it is not.
const EXTRA = 0.1;

/**
 * The stretch of `hay` (squashed) that keeps the most of `needle`'s characters in their order, each
 * character of the stretch that is not one of them costing EXTRA: { start, end, kept }, or null.
 * One pass over the text, two rows of the quote's length.
 */
export function alignQuote(needle, hay) {
  const m = needle.length;
  const n = hay.length;
  if (m === 0 || n === 0) return null;
  let score = new Float64Array(m + 1);
  let kept = new Int32Array(m + 1);
  let from = new Int32Array(m + 1);
  let nextScore = new Float64Array(m + 1);
  let nextKept = new Int32Array(m + 1);
  let nextFrom = new Int32Array(m + 1);
  // Column 0: nothing of the text taken, every character of the quote skipped.
  for (let i = 0; i <= m; i++) { score[i] = 0; kept[i] = 0; from[i] = 0; }
  let best = null;
  for (let j = 1; j <= n; j++) {
    const char = hay[j - 1];
    nextScore[0] = 0;
    nextKept[0] = 0;
    nextFrom[0] = j; // an empty stretch, starting here
    for (let i = 1; i <= m; i++) {
      // The quote's character skipped (not in the text).
      let s = nextScore[i - 1];
      let k = nextKept[i - 1];
      let f = nextFrom[i - 1];
      // The text's character taken as one the quote does not have (inside the stretch only).
      if (kept[i] > 0) {
        const extra = score[i] - EXTRA;
        if (extra > s || (extra === s && from[i] > f)) { s = extra; k = kept[i]; f = from[i]; }
      }
      // Both taken: the same character.
      if (needle[i - 1] === char) {
        const start = kept[i - 1] > 0 ? from[i - 1] : j - 1;
        const both = score[i - 1] + 1;
        if (both > s || (both === s && start > f)) { s = both; k = kept[i - 1] + 1; f = start; }
      }
      nextScore[i] = s;
      nextKept[i] = k;
      nextFrom[i] = f;
    }
    if (nextKept[m] > 0 && (!best || nextScore[m] > best.score || (nextScore[m] === best.score && j - nextFrom[m] < best.end - best.start))) {
      best = { score: nextScore[m], kept: nextKept[m], start: nextFrom[m], end: j };
    }
    [score, nextScore] = [nextScore, score];
    [kept, nextKept] = [nextKept, kept];
    [from, nextFrom] = [nextFrom, from];
  }
  return best && { start: best.start, end: best.end, kept: best.kept };
}

// Where `needle` is in `hay` (squashed) as it is, each place with how much of `before` ends right before it and of `after`
// starts right after it (squashed): [{ at, agree }], in order.
function exactHits(hay, needle, before, after) {
  const hits = [];
  for (let at = hay.indexOf(needle); at >= 0; at = hay.indexOf(needle, at + 1)) {
    hits.push({ at, agree: commonEnd(before, hay.slice(Math.max(0, at - before.length), at)) + commonStart(after, hay.slice(at + needle.length, at + needle.length + after.length)) });
  }
  return hits;
}

// Of the places `hits` (exactHits'), those whose words around agree most: the one, or { tied } when several agree as much.
// `hint` ({ occurrence, of }: excerptOf's) picks among the tied while the quote is still at `of` places, the one it names
// being among them and `stands` (what is around it as it was: wideStands); never otherwise (the places changed, or moved:
// which one it was is not told by counting).
function bestHit(hits, hint, stands = () => true) {
  const most = Math.max(...hits.map((hit) => hit.agree));
  const tied = hits.filter((hit) => hit.agree === most);
  if (tied.length === 1) return tied[0];
  const named = hint ? hits[hint.occurrence - 1] : null;
  if (named && hits.length === hint.of && tied.includes(named) && stands(named)) return named;
  return { tied };
}

// Whether what is around the place `at` (squashed) of a quote `length` long in `hay` (squashed) is what its anchor says was
// around it, out to twice CONTEXT on each side: its prefix and the hint's `before` right before it (and the text's start,
// where `before` is shorter than CONTEXT: the edge was that near), its suffix and the hint's `after` right after it (the end
// likewise). A hint without them (none written so) is not looked at so.
function wideStands(hay, at, length, { prefix = "", suffix = "", hint }) {
  if (typeof hint?.before !== "string" || typeof hint?.after !== "string") return true;
  const before = squash(hint.before) + squash(prefix);
  const after = squash(suffix) + squash(hint.after);
  const end = at + length;
  if (at < before.length || hay.slice(at - before.length, at) !== before) return false;
  if (hint.before.length < CONTEXT && at !== before.length) return false;
  if (hay.slice(end, end + after.length) !== after) return false;
  return hint.after.length >= CONTEXT || end + after.length === hay.length;
}

// Whether the place `at` (squashed) of a quote `length` long in `hay` (squashed) stands where it stood: the last
// CONTEXT_KEPT characters of `before` (its prefix, squashed) right before it and the first of `after` right after it; a side
// with nothing, at the text's edge.
function standsAt(hay, at, length, before, after) {
  const tail = before.slice(-CONTEXT_KEPT);
  const head = after.slice(0, CONTEXT_KEPT);
  const left = tail ? at >= tail.length && hay.slice(at - tail.length, at) === tail : at === 0;
  const right = head ? hay.slice(at + length, at + length + head.length) === head : at + length === hay.length;
  return left && right;
}

/**
 * Where an anchor's quote is in `text` (a block's text, or several blocks' joined by line breaks):
 * { start, end, exact } (offsets in `text`), null when it is gone, { unknown: true } when the
 * text is too long to look for a quote not found as it is (it is kept as it was), or { ambiguous: true, count, places }
 * when it is there as it is in several places the words around which tell nothing apart (`count` of them, `places` the
 * first PLACES_MOST as { start, end }): never the first of them taken for it (W7, the assessment's P1-5: a card pointing at
 * the wrong one of two alike leads the reader and the Agent to change the wrong one).
 * 1. The quote as it is (white space aside): of several, the one whose prefix and suffix agree most; of several that agree as
 *    much, the one its `hint` names (it was the occurrence-th of `of` places, and they are `of` still), else ambiguous.
 * 2. Not as it is (edited in part): the stretch keeping at least half of its characters in their
 *    order, no longer than one and a half times the quote (alignQuote), and standing where the quote
 *    stood: on each side what was around it is still right beside it (the last CONTEXT_KEPT
 *    characters of the prefix before it, the first of the suffix after it, with room between for
 *    words that replaced the quote's first or last ones), or, where it had nothing around it, the
 *    text's edge. So a quote deleted never moves onto other words that share its characters (a
 *    parallel sentence beside it), and one edited where what is around it was rewritten too is
 *    taken as gone. A quote under EXACT_UNDER characters is found only as it is.
 * With `exact`, only 1 (the page's first look, before it follows the reader's edit: editor/page/annotate/).
 */
export function findQuote(text, { quote, prefix = "", suffix = "", hint = null }, { exact = false } = {}) {
  const hay = glyphsOf(String(text ?? ""));
  const needle = squash(quote);
  if (!needle) return null;
  const span = (a, b, exact) => ({ start: hay.at[a], end: hay.at[b - 1] + 1, exact });
  const hits = exactHits(hay.squashed, needle, squash(prefix), squash(suffix));
  if (hits.length > 0) {
    const best = bestHit(hits, hint, (hit) => wideStands(hay.squashed, hit.at, needle.length, { prefix, suffix, hint }));
    if (best.tied) return { ambiguous: true, count: best.tied.length, places: best.tied.slice(0, PLACES_MOST).map((hit) => ({ start: hay.at[hit.at], end: hay.at[hit.at + needle.length - 1] + 1 })) };
    return span(best.at, best.at + needle.length, true);
  }
  if (exact || needle.length < EXACT_UNDER) return null;
  if (needle.length * hay.squashed.length > ALIGN_MOST) return { unknown: true };
  const found = alignQuote(needle, hay.squashed);
  if (!found || found.kept * 2 < needle.length || found.end - found.start > needle.length * 1.5) return null;
  if (!standsBetween(hay.squashed, found, squash(prefix), squash(suffix), Math.ceil(needle.length / 2))) return null;
  return span(found.start, found.end, false);
}

// Whether the stretch `found` of `hay` (squashed) stands where a quote with `before` and `after`
// around it stood: the end of `before` ends at most `slack` characters before it (what replaced the
// quote's first words), the start of `after` starts at most `slack` after it; for an empty side,
// the text's edge as near.
function standsBetween(hay, found, before, after, slack) {
  const tail = before.slice(-CONTEXT_KEPT);
  const head = after.slice(0, CONTEXT_KEPT);
  let left = !tail && found.start <= slack;
  for (let end = found.start; tail && !left && end >= Math.max(tail.length, found.start - slack); end--) {
    if (hay.slice(end - tail.length, end) === tail) left = true;
  }
  if (!left) return false;
  if (!head) return hay.length - found.end <= slack;
  for (let start = found.end; start <= Math.min(hay.length - head.length, found.end + slack); start++) {
    if (hay.slice(start, start + head.length) === head) return true;
  }
  return false;
}

/**
 * Where an anchor's quote is as it is in one of `texts` (several blocks' texts apart: those holding it, its own blocks gone),
 * as findQuote's first step, its places those of all of them: { index (of the text), start, end, exact }, null when none
 * has it, or { ambiguous: true, count, places: [{ index, start, end }] } when the words around tell several apart in none.
 * Only a place where the quote stands as it stood is one (standsAt: the last CONTEXT_KEPT characters of its prefix right
 * before it and the first of its suffix right after, a side with nothing at that text's edge): an annotation whose blocks are
 * gone, kept (W7) and looked for at every check, never moves onto the same words written later in other words around, nor
 * onto the one of several sharing a character of them (the W7 review; an Agent's rewrite without the ids keeps them).
 */
export function findAmong(texts, { quote, prefix = "", suffix = "" }) {
  const needle = squash(quote);
  if (!needle) return null;
  const before = squash(prefix);
  const after = squash(suffix);
  const hits = [];
  texts.forEach((text, index) => {
    const hay = glyphsOf(String(text ?? ""));
    for (const hit of exactHits(hay.squashed, needle, before, after)) if (standsAt(hay.squashed, hit.at, needle.length, before, after)) hits.push({ ...hit, index, start: hay.at[hit.at], end: hay.at[hit.at + needle.length - 1] + 1 });
  });
  if (hits.length === 0) return null;
  const best = bestHit(hits, null);
  if (best.tied) return { ambiguous: true, count: best.tied.length, places: best.tied.slice(0, PLACES_MOST).map(({ index, start, end }) => ({ index, start, end })) };
  return { index: best.index, start: best.start, end: best.end, exact: true };
}

/**
 * An anchor's quote, prefix and suffix as `text` has them from `start` to `end`; and, where the quote is in `text` as it is
 * at several places the words around which tell nothing apart (findQuote's ambiguous), which of them it is (`hint`:
 * { occurrence, of, before, after }, the place counted from 1 among all its places, and the CONTEXT characters further out than
 * its prefix and suffix), so that it is found there again while they stay so many and what is around it stays as it was.
 */
export function excerptOf(text, start, end) {
  const quote = tidyLines(text.slice(start, end)).slice(0, QUOTE_MOST);
  const before = tidy(text.slice(0, start).replace(/\n/g, " "));
  const after = tidy(text.slice(end).replace(/\n/g, " "));
  const excerpt = { quote, prefix: before.slice(Math.max(0, before.length - CONTEXT)), suffix: after.slice(0, CONTEXT) };
  const hint = hintOf(text, start, excerpt);
  // Further out than its prefix and suffix (wideStands): fewer than CONTEXT characters where the text's edge is that near.
  return hint ? { ...excerpt, hint: { ...hint, before: before.slice(Math.max(0, before.length - 2 * CONTEXT), Math.max(0, before.length - CONTEXT)), after: after.slice(CONTEXT, 2 * CONTEXT) } } : excerpt;
}

// Which of the places alike `excerpt` stands at in `text`, from `start` (excerptOf's): { occurrence, of }, or null where its
// words around tell it apart, or it is found once.
function hintOf(text, start, excerpt) {
  const hay = glyphsOf(String(text ?? ""));
  const needle = squash(excerpt.quote);
  if (!needle) return null;
  const hits = exactHits(hay.squashed, needle, squash(excerpt.prefix), squash(excerpt.suffix));
  if (hits.length < 2 || hits.length > HINT_MOST) return null;
  if (!bestHit(hits, null).tied) return null;
  // The squashed place of `start`: its first character not white space at or after it.
  const at = hay.at.findIndex((place) => place >= start);
  if (at < 0) return null;
  const occurrence = hits.findIndex((hit) => hit.at === at) + 1;
  return occurrence > 0 ? { occurrence, of: hits.length } : null;
}

// ---------- the check: an annotation goes with its text ----------

/**
 * Where an anchor is in a report's units (`units`: [{ id (its data-block-id, or null), text, parent
 * (its index in units, or null) }], in page order): { at (the index of its first unit), offset,
 * anchor (as the file has it now: its blocks, its quote and what is around it) } or null when it is
 * gone, { unknown: true, at } when it cannot be told (kept as it is), { ambiguous: true, count, at } when its words are
 * there as they are in `count` places the words around which tell nothing apart (kept as it is: the reader says which).
 * - text: the quote in its blocks' text (findQuote); none of its blocks there, the quote as it is
 *   found in the innermost blocks holding it where it stands as it stood, the one whose words around agree most (findAmong:
 *   several as much, ambiguous;
 *   a block without an id yet: its blocks stay as they were, the page names it).
 * - blocks: kept while at least one of its blocks is there; its quote their text now.
 * `searchAll` (a Markdown file's, whose block ids are shadow ids worked out by their words: editor/formats.mjs markdownFormat,
 * D2 of md-annotate): a text anchor whose blocks are there but whose words are not in them as they are or edited is looked for
 * as one none of whose blocks are there (an id matched to another block by its words, a section an Agent moved and rewrote
 * around): found where its words stand as they stood, or ambiguous, or gone; never taken onto other words by a line number.
 */
export function locateAnchor(anchor, units, { searchAll = false } = {}) {
  const index = new Map(units.map((unit, at) => [unit.id, at]).filter(([id]) => id));
  const present = [...new Set((anchor.blocks ?? []).filter((id) => index.has(id)))].sort((a, b) => index.get(a) - index.get(b));
  if (anchor.kind === "blocks") {
    if (present.length === 0) return null;
    const text = present.map((id) => units[index.get(id)].text).join("\n");
    return { at: index.get(present[0]), offset: 0, anchor: { kind: "blocks", blocks: present, quote: tidyLines(text).slice(0, BLOCKS_QUOTE_MOST) } };
  }
  if (present.length > 0) {
    let texts = present.map((id) => units[index.get(id)].text);
    let found = findQuote(texts.join("\n"), anchor);
    // Split by Enter in its middle: the words as they are, across its blocks and the one right after
    // them (begun in its own, gone on in that one: not words of their own further on).
    if (!found) {
      const next = unitAfter(units, index.get(present.at(-1)));
      const more = next === null || !units[next].id ? null : [...texts, units[next].text];
      const own = texts.join("\n").length;
      const split = more ? findQuote(more.join("\n"), anchor, { exact: true }) : null;
      if (split && split.start < own && split.end > own) {
        present.push(units[next].id);
        texts = more;
        found = split;
      }
    }
    const text = texts.join("\n");
    if (found?.unknown) return { unknown: true, at: index.get(present[0]) };
    if (found?.ambiguous) return { ambiguous: true, count: found.count, at: index.get(present[0]) };
    if (found) {
      // The blocks the words are in now: those of the joined text the stretch reaches.
      const blocks = [];
      let start = 0;
      texts.forEach((part, k) => {
        const end = start + part.length;
        if (found.start < end && found.end > start) blocks.push(present[k]);
        start = end + 1;
      });
      const first = present.indexOf(blocks[0]);
      const offset = found.start - texts.slice(0, first).reduce((sum, part) => sum + part.length + 1, 0);
      return { at: index.get(blocks[0]), offset, anchor: { kind: "text", blocks, ...excerptOf(text, found.start, found.end) } };
    }
    if (!searchAll) return null;
  }
  // None of its blocks (or, `searchAll`, its words gone from them): the words as they are, in the innermost blocks holding them,
  // where they stand as they stood and the words around agree most (findAmong). A Markdown file's: so too without the callouts' marks
  // that stood around them (unmarked), in a block's whole text or in its first line, which a callout's title is, or (a title and the words
  // under it one paragraph before) in that of the one right around the innermost.
  const among = (excerpt, read = (text) => text, around = false) => {
    const needle = squash(excerpt.quote);
    if (!needle) return {};
    const holding = [];
    units.forEach((unit, at) => { if (squash(read(unit.text)).includes(needle)) holding.push(at); });
    const least = (places) => places.filter((at) => !places.some((other) => other !== at && isInside(units, other, at)));
    let innermost = least(holding);
    if (around) innermost = least(holding.filter((at) => !innermost.includes(at)));
    return { innermost, found: findAmong(innermost.map((at) => read(units[at].text)), excerpt) };
  };
  let { innermost, found } = among(anchor);
  if (!found && searchAll && [anchor.quote, anchor.prefix, anchor.suffix].some((words) => words && /\[!|:::|!!!|\?\?\?/.test(words))) {
    ({ innermost, found } = among(unmarked(anchor)));
    if (!found) ({ innermost, found } = among(unmarked(anchor), (text) => text.split("\n", 1)[0]));
    if (!found) ({ innermost, found } = among(unmarked(anchor), undefined, true));
  }
  if (!found) return null;
  if (found.ambiguous) return { ambiguous: true, count: found.count, at: innermost[found.places[0].index] };
  const at = innermost[found.index];
  const unit = units[at];
  return { at, offset: found.start, anchor: { kind: "text", blocks: unit.id ? [unit.id] : [...(anchor.blocks ?? [])], ...excerptOf(unit.text, found.start, found.end) } };
}

// An anchor on words of a callout with a title, made while Gallery showed such a one of a folder that is no Obsidian vault as the quote it
// is by GitHub (`[!WARNING]- 标题` its first words; before 0.5.5), as its blocks' texts are now: its mark, which says its type, in none of
// them, its title apart from the paragraph under it. So too on words of a container between two lines of colons (`::: tip 标题`, `:::`:
// markdown-forms.mjs), which showed as the words they are, and of one written by its indentation (`!!! note "标题"`, `??? note`).
const MARK = /(^|\s)\[![^\s\]][^\]\n]{0,60}\][+-]?(?=\s|$)/g;
const COLONS = /(^|\s):{3,}(?:[ \t]*[A-Za-z]+(?:\[([^\]\n]*)\]|(?=\s|$)))?(?=\s|$)/g;
const OPENS = /(^|\s):{3,}[ \t]*[A-Za-z]+\[(?=[^\]\n]*$)/;
const TYPED = "(^|\\s)(?:!!!|\\?\\?\\?\\+?)[ \\t]+[A-Za-z][\\w-]*(?:[ \\t]+inline)?(?:[ \\t]+end)?";
const MARKED = new RegExp(`${TYPED}(?:[ \\t]+"([^\\n]*?)")?(?=\\s|$)`, "g");
const QUOTED = new RegExp(`${TYPED}[ \\t]+"(?=[^"\\n]*$)`);
const unmarked = ({ quote: said = "", prefix: before = "", suffix: after = "" }) => {
  // (On words within the brackets, or the quotes, of a title: the one before them, and the one after.)
  for (const [opens, close] of [[OPENS, "]"], [QUOTED, '"']]) {
    if (!opens.test(before)) continue;
    before = before.replace(opens, "$1");
    if (said.includes(close)) said = said.replace(close, "");
    else after = after.replace(close, "");
  }
  const [quote, prefix, suffix] = [said, before, after].map((words) => words.replace(COLONS, "$1$2").replace(MARKED, "$1$2"));
  const at = [...prefix.matchAll(MARK)].at(-1);
  return { quote: quote.replace(MARK, "$1"), prefix: at ? prefix.slice(at.index + at[0].length) : prefix, suffix: suffix.replace(new RegExp(`${MARK.source}[^]*`), "$1") };
};

// The unit right after unit `at` and what it holds (the next in page order not inside it), or null.
function unitAfter(units, at) {
  for (let next = at + 1; next < units.length; next++) if (!isInside(units, next, at)) return next;
  return null;
}

// Whether unit `inner` is inside unit `outer` (by their parents).
const isInside = (units, inner, outer) => {
  for (let at = units[inner].parent; at !== null && at !== undefined; at = units[at]?.parent) if (at === outer) return true;
  return false;
};

const sameAnchor = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/**
 * The check (docs/editor.md "Annotations"): each annotation against the report's units (locateAnchor), those found otherwise
 * than they were rewritten to what the report holds now, all in page order. None is ever deleted for not being found (W7,
 * the user's D7 of 2026-12-14: an Agent rewriting the words a reader's suggestion is on took it from the reader's sight, said
 * once to the Agent alone, before the reader could see whether it was carried out): one whose words or blocks are gone
 * stays as it was, `lost`, after those placed (by the first of its blocks still there, else at the end), and one whose words
 * are in several places alike stays as it was, `ambiguous`, by its blocks; the reader places either again, or deletes it.
 * `keep`: the ids of those a page has and the file may not hold yet (its words, a block's id: the commit that writes them is
 * on its way): each stands as it was sent, placed by what is found of it, until the report has its words and all its blocks,
 * and `waiting` in the answer says which still stand so. `searchAll`: locateAnchor's (a Markdown file's). Returns { items,
 * changed (whether the file is to be written), places (id -> { at, offset }), waiting, states (id -> { state: "lost" } |
 * { state: "ambiguous", count }: those not placed) }.
 */
export function checkAnnotations(items, units, { keep = new Set(), searchAll = false } = {}) {
  const named = new Set(units.map((unit) => unit.id));
  const index = new Map(units.map((unit, at) => [unit.id, at]).filter(([id]) => id));
  // Where one not found stands: by the first of its blocks still there, else after all.
  const nearest = (anchor) => Math.min(Infinity, ...(anchor.blocks ?? []).filter((id) => index.has(id)).map((id) => index.get(id)));
  const placed = [];
  const waiting = new Set();
  const states = new Map();
  let changed = false;
  items.forEach((item, order) => {
    const found = locateAnchor(item.anchor, units, { searchAll });
    if (keep.has(item.id) && (!found || found.unknown || found.ambiguous || !(item.anchor.blocks ?? []).every((id) => named.has(id)))) {
      waiting.add(item.id);
      placed.push({ item, at: found?.at ?? Infinity, offset: found?.offset ?? 0, order });
      return;
    }
    if (!found) {
      states.set(item.id, { state: "lost" });
      placed.push({ item, at: nearest(item.anchor), offset: Infinity, order });
      return;
    }
    if (found.ambiguous) {
      states.set(item.id, { state: "ambiguous", count: found.count });
      placed.push({ item, at: found.at, offset: Infinity, order });
      return;
    }
    if (found.unknown) {
      placed.push({ item, at: found.at, offset: 0, order });
      return;
    }
    const next = sameAnchor(found.anchor, item.anchor) ? item : { ...item, anchor: found.anchor };
    if (next !== item) changed = true;
    placed.push({ item: next, at: found.at, offset: found.offset, order });
  });
  placed.sort((a, b) => a.at - b.at || a.offset - b.offset || a.order - b.order);
  if (placed.some((entry, index) => entry.order !== index)) changed = true;
  return {
    items: placed.map((entry) => entry.item),
    changed,
    places: new Map(placed.map((entry) => [entry.item.id, { at: entry.at, offset: entry.offset }])),
    waiting,
    states,
  };
}

// ---------- what the file holds ----------

const ID = /^[a-z0-9]{8}$/;

/** A new annotation's id: eight letters and digits. */
export const newAnnotationId = () => randomId(8);

const strings = (list) => Array.isArray(list) && list.every((value) => typeof value === "string");

/** An anchor as the file keeps it, from what was sent, or null when it is none. */
export function cleanAnchor(anchor) {
  if (!anchor || (anchor.kind !== "text" && anchor.kind !== "blocks") || !strings(anchor.blocks ?? []) || typeof anchor.quote !== "string") return null;
  const blocks = [...new Set(anchor.blocks ?? [])].filter((id) => BLOCK_ID.test(id));
  const quote = anchor.kind === "text" ? tidyLines(anchor.quote).slice(0, QUOTE_MOST) : tidyLines(anchor.quote).slice(0, BLOCKS_QUOTE_MOST);
  if (anchor.kind === "text" && !squash(quote)) return null;
  if (anchor.kind !== "text") return { kind: "blocks", blocks, quote };
  const hint = cleanHint(anchor.hint);
  return { kind: "text", blocks, quote, prefix: tidy(anchor.prefix ?? "").slice(-CONTEXT), suffix: tidy(anchor.suffix ?? "").slice(0, CONTEXT), ...(hint ? { hint } : {}) };
}

// A text anchor's hint as the file keeps it ({ occurrence, of }: whole numbers, 1 ≤ occurrence ≤ of, 2 ≤ of; and `before`,
// `after` as excerptOf wrote them, never tidied again: how long they are says whether the text's edge was near), else null.
const cleanHint = (hint) => {
  const { occurrence, of, before, after } = hint ?? {};
  if (!(Number.isInteger(occurrence) && Number.isInteger(of) && occurrence >= 1 && occurrence <= of && of >= 2 && of <= HINT_MOST)) return null;
  const wide = typeof before === "string" && typeof after === "string" && before.length <= CONTEXT && after.length <= CONTEXT;
  return wide ? { occurrence, of, before, after } : { occurrence, of };
};

/**
 * Whether two anchors say the same for finding them again (their blocks, their quote, the ends
 * of their context the check looks at, and which of several places alike it is: `hint`), white space aside: the page tells
 * the server of an anchor that followed the reader's edit only when it says something else.
 */
export const sameWords = (a, b) => Boolean(a && b) && a.kind === b.kind && (a.blocks ?? []).join() === (b.blocks ?? []).join() && squash(a.quote) === squash(b.quote)
  && squash(a.prefix).slice(-CONTEXT_KEPT) === squash(b.prefix).slice(-CONTEXT_KEPT) && squash(a.suffix).slice(0, CONTEXT_KEPT) === squash(b.suffix).slice(0, CONTEXT_KEPT)
  && `${a.hint?.occurrence ?? ""}/${a.hint?.of ?? ""}` === `${b.hint?.occurrence ?? ""}/${b.hint?.of ?? ""}`
  && squash(a.hint?.before) === squash(b.hint?.before) && squash(a.hint?.after) === squash(b.hint?.after);

/** A document's version as a note keeps it (its file's: the hash history names a version by, 16 hex). */
export const DOC_VERSION = /^[a-f0-9]{16}$/;

/**
 * A Markdown file's note's place as the file keeps it (`place`: { startLine, endLine, exact, version? }, the lines of the .md it
 * was on the last time it was looked at, from 1, both held, its words' own or its blocks' whole, and the document's version they
 * are of: src/formats/markdown/note-places.mjs), else null. What the list and the copy say where its words are not found now, and
 * a file shown as its text alone has (D3, D6 of md-annotate): never what an anchor is found by.
 */
export function cleanPlace(place) {
  if (!place || typeof place !== "object") return null;
  const { startLine, endLine, exact, version } = place;
  if (!Number.isInteger(startLine) || !Number.isInteger(endLine) || startLine < 1 || endLine < startLine) return null;
  return { startLine, endLine, exact: exact === true, ...(typeof version === "string" && DOC_VERSION.test(version) ? { version } : {}) };
}

/**
 * An annotation as the file keeps it, from what was sent (`now`: when it is saved), or null when it is none (no id, no anchor,
 * no words): where it stands (`status` and the fields beside it, ./note-status.mjs statusFields: an item of 0.4's done: true
 * resolved, `done` never written), its `version` (the document's as it was made) and, a Markdown file's, its `place` (cleanPlace)
 * as it holds them.
 */
export function cleanItem(item, now = new Date().toISOString()) {
  if (!item || typeof item !== "object" || typeof item.id !== "string" || !ID.test(item.id) || typeof item.text !== "string") return null;
  const anchor = cleanAnchor(item.anchor);
  if (!anchor) return null;
  const text = item.text.replace(/\r\n?/g, "\n").slice(0, TEXT_MOST);
  if (!text.trim()) return null;
  const version = typeof item.version === "string" && DOC_VERSION.test(item.version) ? { version: item.version } : {};
  const place = cleanPlace(item.place);
  return { id: item.id, created: typeof item.created === "string" ? item.created : now, updated: now, text, anchor, ...version, ...(place ? { place } : {}), ...statusFields(item) };
}

/**
 * `items` without those a request takes out: `ids` (those ids), `done` (every one resolved: 删除已完成, W7; a 0.4 item's done:
 * true reads so), `all`: { items (the rest), removed (those taken out, as they were, for 撤销) }.
 */
export function withoutItems(items, { ids = [], done = false, all = false } = {}) {
  const named = new Set(ids);
  const takes = (item) => all || named.has(item.id) || (done && statusOf(item) === "resolved");
  return { items: items.filter((item) => !takes(item)), removed: items.filter(takes) };
}

/** The ids of `ids` that no item of `items` has. */
export const unknownIds = (items, ids) => ids.filter((id) => !items.some((item) => item.id === id));

/** The annotations of a file's text (annotations.json), those it holds that are not annotations left out. */
export function readItems(text) {
  let data = null;
  try { data = JSON.parse(text); } catch {}
  if (!data || typeof data !== "object" || !Array.isArray(data.items)) return [];
  const seen = new Set();
  return data.items.filter((item) => {
    const clean = cleanItem(item, item?.updated);
    if (!clean || seen.has(clean.id)) return false;
    seen.add(clean.id);
    return true;
  }).map((item) => cleanItem(item, item.updated));
}

/**
 * The file's text for `items` (none: no file, null), `aside` after them: what the file holds of another kind of document's (a
 * plain page's 批注, kept as they are while the file reads as a Gallery document: asideOf).
 */
export const itemsText = (items, aside = [], copy = {}) => (items.length + aside.length === 0 ? null : `${JSON.stringify({ v: VERSION, ...copyFields(copy), items: [...items, ...aside] }, null, 2)}\n`);

/** A file's `copied` and `copiedVersion` as written (each checked; a version with no time none), either kind's (W6, W7). */
export const copyFields = ({ copied = "", copiedVersion = "" } = {}) => {
  const when = typeof copied === "string" && /^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/.test(copied) ? copied : "";
  return when ? { copied: when, ...(typeof copiedVersion === "string" && /^[a-f0-9]{16}$/.test(copiedVersion) ? { copiedVersion } : {}) } : {};
};

/**
 * When 复制批注 last took a file's notes and of which version of the document (its text's `copied`: ISO, `copiedVersion`: 16 hex,
 * the version of the document's file that copy described): { copied, copiedVersion }, each "" for none (never, a file that is
 * none, one copied before W7b's review kept no version); either kind's (W6, W7).
 */
export function copyIn(text) {
  let data = null;
  try { data = JSON.parse(text ?? ""); } catch {}
  const fields = copyFields({ copied: data?.copied ?? "", copiedVersion: data?.copiedVersion ?? "" });
  return { copied: fields.copied ?? "", copiedVersion: fields.copiedVersion ?? "" };
}
/** When 复制批注 last took a file's notes (its text's `copied`: ISO), or "": copyIn's time. */
export const copiedIn = (text) => copyIn(text).copied;

/**
 * What an annotations.json's text `before` holds of another kind of document's 批注: those `clean` (that kind's own reader:
 * cleanWebItem of ./web-notes.mjs for a plain page's, cleanItem for a Gallery document's) takes, as it reads them, each id once
 * and none of `items`' ids. One file is a document's whatever its format reads as now (MF-12's review: a Gallery document whose
 * declaration an Agent dropped reads as a plain page until it is put back), so each kind's store keeps the other's as it found
 * them, never deleting the file while they are there.
 */
export function asideOf(before, clean, items = []) {
  if (typeof before !== "string") return [];
  let data = null;
  try { data = JSON.parse(before); } catch {}
  if (!data || typeof data !== "object" || !Array.isArray(data.items)) return [];
  const seen = new Set(items.map((item) => item.id));
  const aside = [];
  for (const raw of data.items) {
    const item = clean(raw, raw?.updated);
    if (!item || seen.has(item.id)) continue;
    seen.add(item.id);
    aside.push(item);
  }
  return aside;
}

// ---------- 复制批注 ----------

/** What the Markdown says, in the UI's language (the workbench passes them through t()). */
export const MARKDOWN_WORDS = {
  head: "以下是我对这份文档的批注，共 {0} 条。请逐条按“建议”修改底稿；每条给出它在文档里的位置、块的 data-block-id、批注的原文和批注 id。改好以后，用一条 `gallery notes done <文件> <批注 id>…` 把改好的一起标为已完成。",
  headOne: "以下是我对这份文档的一条批注。请按“建议”修改底稿；它给出在文档里的位置、块的 data-block-id、批注的原文和批注 id。改完运行 `gallery notes done <文件> <批注 id>`。",
  report: "文档",
  source: "底稿",
  block: "块",
  whole: "（整块）",
  noId: "（还没有 id，按原文找）",
  noteId: "批注 id",
  suggestion: "建议",
  body: "正文",
  top: "页首",
  lost: "（找不到原来的位置了：这段原文已经改过或删掉，下面是批注时的原文）",
  ambiguous: "（文档里有 {0} 处一样的字，分不清是哪一处）",
  again: "上次没改好，我补充",
  edited: "我已经直接改过的（不用再改，也不要改回去）",
  editedBlock: "块 {0}：「{1}」→「{2}」",
  editedMore: "还有 {0} 处，见底稿",
  editedUnsure: "我在 Gallery 里直接改过一些字，但这段时间的历史版本没有留全，说不准改了哪些，没有列出。改之前先读底稿现在的样子，不要按你手上的旧内容改回去。",
  colon: "：",
  comma: "，",
};

const fill = (text, ...values) => text.replace(/\{(\d+)\}/g, (whole, index) => (index < values.length ? String(values[index]) : whole));

/**
 * 复制批注's Markdown for a local Agent: a line saying what it is, the report's title and source path,
 * then each annotation in page order: where it is (`where`: the tab, the headings above it, the
 * disclosure it is in; `top`: before the report's first heading, said 页首, which no tab or heading
 * named 正文 is taken for), its blocks' ids (as the file has them), its quote and the suggestion, each
 * of its lines a paragraph (blank lines in it make no more of them). One whose words are gone (`state` "lost": W7) says so
 * in place of its blocks, its quote the words it was on; one whose words are in several places alike ("ambiguous", `count`
 * of them) says so after its blocks. What the reader added as they sent one back (`again`, W7 as W6) follows its suggestion
 * (上次没改好，我补充); before the notes, the words the reader changed in Gallery since the notes were last copied (`edited`, [{
 * block (its data-block-id, "" for one with none), before, after }], `editedMore` how many more: D10, the Agent is not to change
 * them back), none: no such part; `editedUnsure` (the versions between not all kept: which they were cannot be told, W7b's
 * review) that part says so in their place.
 * data: { title, path, items: [{ where: [text], top, blocks: [id], whole, quote, text, state?, count?, again? }], edited?, editedMore?, editedUnsure? }.
 */
export function annotationsMarkdown({ title, path, items, edited = /** @type {{ block: string, before: string, after: string }[]} */ ([]), editedMore = 0, editedUnsure = false }, words = MARKDOWN_WORDS) {
  const w = { ...MARKDOWN_WORDS, ...words };
  const head = items.length === 1 && w.headOne ? w.headOne : fill(w.head, items.length);
  const lines = [head, "", `- ${w.report}${w.colon}${title}`, `- ${w.source}${w.colon}${path}`];
  if (editedUnsure && edited.length === 0) lines.push("", `## ${w.edited}`, "", w.editedUnsure);
  else if (edited.length > 0) {
    const one = (text) => String(text ?? "").replace(/\s+/g, " ");
    lines.push("", `## ${w.edited}`, "");
    for (const edit of edited) lines.push(`- ${fill(w.editedBlock, edit.block ? `\`data-block-id="${edit.block}"\`` : w.noId, one(edit.before), one(edit.after))}`);
    if (editedMore > 0) lines.push(`- ${fill(w.editedMore, editedMore)}`);
  }
  items.forEach((item, index) => {
    const where = item.where?.length ? item.where.join(" › ") : item.top ? w.top : w.body;
    const ids = item.state === "lost" ? w.lost
      : (item.blocks?.length ? item.blocks.map((id) => `\`data-block-id="${id}"\``).join(w.comma) + (item.whole ? w.whole : "") : w.noId) + (item.state === "ambiguous" ? fill(w.ambiguous, item.count ?? 2) : "");
    lines.push("", `## ${index + 1}. ${where}`, "", `${w.block}${w.colon}${ids}`);
    // Its own id, for the Agent's gallery notes done once it acted on it (the 2026-12-16 visual check: the copy of a Markdown file's
    // said it, a Gallery document's never did, and an Agent with no skill left them open).
    if (item.id) lines.push("", `${w.noteId}${w.colon}${item.id}`);
    lines.push("");
    for (const line of String(item.quote ?? "").split("\n")) lines.push(`> ${line}`);
    const said = String(item.text ?? "").replace(/\r\n?/g, "\n").split("\n").map((line) => line.trim()).filter(Boolean);
    lines.push("", `${w.suggestion}${w.colon}${said[0] ?? ""}`);
    for (const line of said.slice(1)) lines.push("", line);
    const added = String(item.again ?? "").replace(/\r\n?/g, "\n").split("\n").map((line) => line.trim()).filter(Boolean);
    if (added.length > 0) lines.push("", `${w.again}${w.colon}${added[0]}`, ...added.slice(1).flatMap((line) => ["", line]));
  });
  return `${lines.join("\n")}\n`;
}

// ---------- the margin ----------

/**
 * The margin: items stacked without overlapping, the active one at its own line, the others
 * pushed up above it and down below it. items: [{ ideal (top), height, marker (a 24px marker, else a
 * card), active }], in page order. Gaps: `markers` between two markers, `cards` next to a card;
 * nothing above `top` and nothing past `bottom` (the page's end: what would pass it goes up, so a
 * card near the end never makes the page longer; the top wins where both cannot hold); `obstacles`
 * ([{ top, bottom }]: the format bar's box where it reaches into the margin) are stepped over, on the
 * side nearer the item's line. Returns the tops, in the order given.
 */
export function stackItems(items, { markers = 4, cards = 8, top = 52, bottom = Infinity, obstacles = [] } = {}) {
  const order = items.map((item, index) => ({ ...item, index })).sort((a, b) => a.ideal - b.ideal || a.index - b.index);
  if (order.length === 0) return [];
  const gap = (a, b) => (a.marker && b.marker ? markers : cards);
  let k = order.findIndex((item) => item.active);
  if (k < 0) k = 0;
  order[k].top = order[k].ideal;
  for (let i = k + 1; i < order.length; i++) order[i].top = Math.max(order[i].ideal, order[i - 1].top + order[i - 1].height + gap(order[i - 1], order[i]));
  for (let i = k - 1; i >= 0; i--) order[i].top = Math.min(order[i].ideal, order[i + 1].top - gap(order[i], order[i + 1]) - order[i].height);
  // What would pass the page's end goes up (and what comes before it with it).
  let ceiling = bottom;
  for (let i = order.length - 1; i >= 0; i--) {
    order[i].top = Math.min(order[i].top, ceiling - order[i].height);
    ceiling = order[i].top - (i > 0 ? gap(order[i - 1], order[i]) : 0);
  }
  // What would go above the page's top room goes down instead, and what meets an obstacle goes to its
  // nearer side (above it only where that keeps clear of the item before); what follows goes with it.
  let floor = top;
  for (let i = 0; i < order.length; i++) {
    let at = Math.max(order[i].top, floor);
    for (const box of obstacles) {
      if (!(at < box.bottom && at + order[i].height > box.top)) continue;
      const above = box.top - cards - order[i].height;
      const below = box.bottom + cards;
      at = above >= floor && Math.abs(above - order[i].ideal) < Math.abs(below - order[i].ideal) ? above : below;
    }
    order[i].top = at;
    floor = at + order[i].height + (order[i + 1] ? gap(order[i], order[i + 1]) : 0);
  }
  const tops = new Array(items.length);
  for (const item of order) tops[item.index] = item.top;
  return tops;
}

/**
 * The measures of the cards standing beside the page: how far under a card's top the middle of its first line is (its face's 8px, half
 * a line of 22), the gap under each, the room under the last, to scroll it up to.
 */
export const CARD = Object.freeze({ line: 19, gap: 10, end: 50 });

/** Where a card's top is, its first line level with `line` (the middle of the first line of what it is on, down the page): never above the page's top. */
export const cardTop = (line) => Math.max(0, line - CARD.line);

/**
 * Where the cards stand, given [{ id, line (the middle of the first line of what it is on), height, created }] and the id of the one
 * in front (or null). In page order (those level with each other, the one made first first), each with its first line level with
 * that (cardTop), pushed down by the one above it with CARD.gap between them. The one in front, pushed down, comes back beside its anchor, and
 * only what it would meet makes way (the user's 2026-12-17: "只把上一个的批注往上顶着移动就好了，而不是全部批注都
 * 平移"): the one right before it goes up just as far as clears it, then the one before that if it meets
 * that one, and so on, the first with room enough staying and all before it; one after it it would meet
 * goes down just as far, and so on; all others stay where they were. Returns [{ id, top }] in that order.
 */
export function cardTops(items, front = null) {
  const order = items.map((item) => ({ ...item, top: cardTop(item.line) })).sort((a, b) => a.line - b.line || (a.created < b.created ? -1 : a.created > b.created ? 1 : 0) || (a.id < b.id ? -1 : 1));
  let floor = 0;
  let at = -1;
  let own = 0;
  order.forEach((item, index) => {
    if (item.id === front) {
      at = index;
      own = item.top;
    }
    item.top = Math.max(item.top, floor);
    floor = item.top + item.height + CARD.gap;
  });
  if (at >= 0 && order[at].top !== own) {
    order[at].top = own;
    for (let index = at - 1; index >= 0; index--) {
      const most = order[index + 1].top - CARD.gap - order[index].height;
      if (order[index].top <= most) break;
      order[index].top = most;
    }
    for (let index = at + 1; index < order.length; index++) {
      const least = order[index - 1].top + order[index - 1].height + CARD.gap;
      if (order[index].top >= least) break;
      order[index].top = least;
    }
  }
  return order.map(({ id, top }) => ({ id, top }));
}

/**
 * The numbers of 批注 on the page (docs/editor.md "Annotations"): a marker's size; where the markers
 * stand, from the column's right edge, in its own 64px gutter (level with a table's corner + at +2 to
 * +20, which stands under the table); the card's width by its words or blocks, in the column, where
 * the margin has no room for cards (those are margin.mjs's: MARGIN.card). A block anchor's bar stands
 * left of its blocks since 2026-12-16, where an Agent's changes' bars do (editor/page/fills.mjs SIDE_BAR).
 */
export const RAIL = Object.freeze({ marker: 24, markerAt: 10, card: 280 });

/**
 * Where a marker stands across a window `width` wide, the column's right edge being `right`: `markerAt`
 * right of it, or at `clear` where that is further right (past a section's strip, for what is in that
 * section), inside the window (at the column's edge, in it, where the gutter is too narrow). The button
 * beside a block stands here too (handle/): it and the marker it becomes are one place.
 */
export const markerLeft = (right, width, clear = 0) => Math.max(right - RAIL.marker, Math.min(Math.max(right + RAIL.markerAt, clear), width - RAIL.marker - 2));

/** The top of a marker in the middle of `line` ({ top, height }): a block's first line, or several blocks. */
export const markerTop = (line) => line.top + (line.height - RAIL.marker) / 2;
