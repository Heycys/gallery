import { LOCATE_LIMITS, locateText, samePath } from "../../shared/web-locate.mjs";
import { webGlyphs } from "../../shared/web-notes.mjs";
import { RUN_BOUNDS, webRun } from "../../shared/web-run.mjs";
import { titleOf } from "./index.mjs";
import { elementIn, samePicture, treePath, wordsOf } from "./notes.mjs";
import { paragraphOf } from "./paragraph.mjs";
import { readPage } from "./projection.mjs";
import { TREE_READ, sameElement } from "./twins.mjs";

// What words the reader selected in a plain page's live preview are in its file, and whether they edit there (docs/folders.md "Words changed where they stand"): the
// edit target. The live preview runs the page's own scripts, so what its frame says of the selection (its words, the context
// around them, the hint of which of several places they are and the element's path: the frame's select, as a 批注's anchor
// is made) is the page's word, never taken as the file's: the words are looked for in the file itself, read as a browser
// reads it (./projection.mjs readPage, the very reading put.mjs writes by), by the one kernel a note is found by
// (../../shared/web-locate.mjs locateText: as they are, never edited; of several the one the context or the hint tells, and
// where it cannot tell, it says so). Pure: no disk, no HTTP (the folder's parse worker runs it: ./web-parse.mjs target).
//
// Its first rule, the kernel's: the place it says is never another than the one selected. A place is taken only as the
// kernel finds the words as they are (never edited), and only where the file's text stands in the element at the very path the
// frame said the selection's does (the hint's path: a script's words copied or moved into another element are never taken for
// the file's there), and where the file has the words at another place too, only where nothing says the element shown there is
// that other place's (./twins.mjs sameElement, W3's review: a script that sorted a list of the same words leaves their context
// and path as they were; the frame's marks of the element say which it is, else it refuses rather than guesses). It answers a text node of the file
// that edits (`editable`: its ordinal in the projection's table, its words as the file has them, where in them the selection
// is, which of how many places of the same words it is, the heading it stands under, and the paragraph it stands in:
// ./paragraph.mjs paragraphOf, for the whole paragraph's card), or why not (`reason`).
//
// The whole paragraph's card (W4b): `card` "paragraph" where the paragraph is given whole (its texts through bold, links and
// line breaks, ../../shared/web-run.mjs), every text of it edits, it is more than one plain text, and the page shows it as the
// file has it: the frame's word of the paragraph the selection starts in (`anchor.run`: webRun's of the page's DOM, its
// signature and each element's tag and attributes) is the file's paragraph's (webRun's of the file's tree), so that no bold or
// link a script put in another's place, nor one whose attributes it changed, is taken for the file's (W3's rule: what cannot
// be told which element it is, is refused); `range` the selection in the paragraph's words (its texts one after another),
// `same` whether the page shows its words as the file has them (else the card says it holds the file's). Else `card` "text":
// the text alone. A selection across the texts of one paragraph (`across`) is taken as one in a text is (the element of its first
// words at the path the frame said, not another of the same words: sameElement), and only for the paragraph's card; where that
// card is none, why: `reshaped` (the page shows the paragraph otherwise), the paragraph's own reason (a text of it that does
// not edit), `mixed` (a paragraph too crowded to be given whole).
//   dynamic    the words are not in the file (a script of the page's wrote them, or changed them as they show), or not in
//              an element at the path the frame said (or it said none)
//   ambiguous  at several places of the file, none the hint or the context tells (`count` of them; none found at all with the
//              words at several places of the file too; or the one found, its element not told from another's: ./twins.mjs)
//   blocks     across two blocks of the page (a paragraph and the next): one at a time
//   mixed      across bold, a link or the like within one paragraph too crowded to be given whole (one text at a time)
//   reshaped   across bold, a link or the like within one paragraph the page shows otherwise than the file (above)
//   (the table's) foreign, context, title, select, attributes, parser, markup: the text's own reason (./projection.mjs REFUSALS)
//   (the page's) large, encoding, charset, interpretation, deep, costly, unstable: none of its words edits here
//   body       no anchor to look for

const HEADINGS = new Set(["h1", "h2", "h3", "h4", "h5", "h6"]);
const HTML = "http://www.w3.org/1999/xhtml";
/** The most characters of a heading the answer says (the card's line: 在「…」下面). */
export const HEADING_MOST = 40;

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

// The words of an element (its texts in order, white space tidied), at most HEADING_MOST characters.
function wordsIn(element) {
  let out = "";
  const stack = [element];
  while (stack.length && out.length < HEADING_MOST * 4) {
    const node = stack.pop();
    if (node.nodeName === "#text") out += node.value;
    else for (let index = (node.childNodes ?? []).length - 1; index >= 0; index--) stack.push(node.childNodes[index]);
  }
  const tidied = out.replace(/\s+/g, " ").trim();
  return tidied.length > HEADING_MOST ? `${tidied.slice(0, HEADING_MOST - 1)}…` : tidied;
}

// How many places of the file's words (`hay`: squashed, as webGlyphs makes it) have `quote`'s, at most LOCATE_LIMITS.hits.
function placesOf(hay, quote) {
  const needle = String(quote).replace(/[\s\u200b\ufeff]+/g, "");
  if (!needle || typeof hay !== "string") return 0;
  let count = 0;
  for (let at = hay.indexOf(needle); at >= 0 && count < LOCATE_LIMITS.hits; at = hay.indexOf(needle, at + 1)) count++;
  return count;
}

// The heading a text node stands under: the last HTML <h1>–<h6> that starts before it in the file, not one it is in (a heading's
// own words stand under the one before it), or "".
function headingBefore(document, node) {
  const at = node.sourceCodeLocation?.startOffset;
  if (!Number.isInteger(at)) return "";
  const around = new Set();
  for (let each = node.parentNode; each; each = each.parentNode) around.add(each);
  let best = null;
  const stack = [document];
  while (stack.length) {
    const each = stack.pop();
    if (typeof each.tagName === "string" && each.namespaceURI === HTML && HEADINGS.has(each.tagName)) {
      const start = each.sourceCodeLocation?.startOffset;
      if (Number.isInteger(start) && start < at && !around.has(each) && (!best || start > best.start)) best = { start, element: each };
    }
    const children = each.childNodes ?? [];
    for (let index = children.length - 1; index >= 0; index--) stack.push(children[index]);
  }
  return best ? wordsIn(best.element) : "";
}

// The file's tree as webRun reads it (../../shared/web-run.mjs: the frame's DOM read alike).
const RUN_READ = Object.freeze({
  ...TREE_READ,
  html: (node) => node?.namespaceURI === HTML,
  parent: (node) => node?.parentNode ?? null,
});

// Whether paragraph `paragraph` (paragraphOf's, of page `page`) of text node `node` takes the whole paragraph's card (above),
// the page's word of it `run` (cleanRun's, or none): { same } or null.
function paragraphCard(page, paragraph, node, run) {
  if (!paragraph?.whole || !paragraph.editable || paragraph.signature === "#") return null;
  const file = webRun(node, RUN_READ, RUN_BOUNDS);
  if (!file || file.signature !== paragraph.signature || file.texts.length !== paragraph.texts.length) return null;
  if (file.texts.some((text, index) => page.texts[paragraph.texts[index].ordinal]?.node !== text)) return null;
  if (!run || run.signature !== file.signature || run.marks.length !== file.marks.length || run.marks.some((mark, index) => mark !== file.marks[index])) return null;
  return { same: run.words === file.words };
}

/**
 * The edit target of `anchor` ({ quote, prefix, suffix, hint, run? }: the frame's selection, its hint's `occurrence` and `path`
 * only where it was taken on the version of the file `input` is, `run` its word of the paragraph the selection starts in) in
 * page `input` (its text, or its bytes: readPage's), by the rules above: { editable: true, ordinal (of the text the selection
 * starts in), words, start, end (the selection's place in `words`; across texts, to their end), occurrence?, of? (which of how
 * many places of the same words in the file), heading, paragraph, card ("paragraph" | "text"), range? and same? (a paragraph's
 * card's), across? } or { editable: false, reason, count? }.
 */
export function webTarget(input, anchor) {
  if (anchor?.target === "element") return webElementTarget(input, anchor);
  if (anchor?.target === "title") return webTitleTarget(input);
  if (!anchor || typeof anchor.quote !== "string" || !anchor.quote.trim()) return { editable: false, reason: "body" };
  const page = readPage(input);
  if (!page.ok) return { editable: false, reason: page.reason };
  const { document } = page;
  const words = wordsOf(document);
  const glyphs = webGlyphs(words.text);
  const starts = words.nodes.map((entry) => entry.start);
  const nodeAt = (index) => {
    const pick = lastAtMost(starts, index);
    return pick < 0 ? null : words.nodes[pick];
  };
  const hint = anchor.hint && typeof anchor.hint === "object" ? anchor.hint : null;
  const pathAt = (index) => {
    const entry = nodeAt(index);
    return entry ? treePath(entry.node.parentNode) : null;
  };
  const hintAt = hint?.path ? (start) => samePath(pathAt(glyphs.at[start]), hint.path) : null;
  // As they are, never edited (no alignment): words that are not in the file as they were selected were written by a script.
  const found = locateText(glyphs, { quote: anchor.quote, prefix: anchor.prefix ?? "", suffix: anchor.suffix ?? "", hint }, { fuzzy: false, hintAt });
  if (found.state === "ambiguous") return { editable: false, reason: "ambiguous", count: Math.min(found.count, LOCATE_LIMITS.hits) };
  if (found.state !== "found") {
    // None found where the file has the words at several places (their context round none of them, a script's words beside
    // them): it cannot tell which, not a script's words.
    const several = placesOf(glyphs.hay, anchor.quote);
    return several >= 2 ? { editable: false, reason: "ambiguous", count: several } : { editable: false, reason: "dynamic" };
  }
  const first = nodeAt(found.start);
  const last = nodeAt(found.end - 1);
  if (!first || !last || found.start >= first.start + first.node.value.length) return { editable: false, reason: "dynamic" };
  if (found.end <= last.start || found.end > last.start + last.node.value.length) return { editable: false, reason: "dynamic" };
  const ordinals = new Map(page.texts.map((entry) => [entry.node, entry.ordinal]));
  const ordinal = ordinals.get(first.node);
  const across = first !== last;
  let paragraph = null;
  if (across) {
    // Across texts: of one paragraph (bold, a link between them), or of two blocks.
    const to = ordinals.get(last.node);
    paragraph = Number.isInteger(ordinal) ? paragraphOf(page, ordinal) : null;
    const within = Boolean(paragraph?.whole && Number.isInteger(to) && paragraph.texts.some((text) => text.ordinal === to));
    if (!within) return { editable: false, reason: paragraph?.cut === "crowded" ? "mixed" : "blocks" };
  }
  // The element the words stand in (their first's), at the path the frame said (above).
  if (!hint?.path || !samePath(treePath(first.node.parentNode), hint.path)) return { editable: false, reason: "dynamic" };
  // And the very element, not another of the same words a script put at its place (./twins.mjs).
  if (!sameElement({ words, glyphs, nodeAt }, anchor, found)) return { editable: false, reason: "ambiguous", count: Math.max(2, Math.min(found.of ?? 2, LOCATE_LIMITS.hits)) };
  // A text of the page's words that the table does not count (in an element the projection takes out whole): not the page's.
  if (!Number.isInteger(ordinal)) return { editable: false, reason: "context" };
  const entry = page.texts[ordinal];
  paragraph ??= paragraphOf(page, ordinal);
  const card = paragraphCard(page, paragraph, first.node, anchor.run ?? null);
  if (across) {
    if (!paragraph.editable) return { editable: false, reason: paragraph.reason ?? "parser" };
    if (!card) return { editable: false, reason: "reshaped" };
  } else if (!entry.editable) return { editable: false, reason: entry.reason ?? "parser" };
  // The selection in the paragraph's words (its texts one after another): where the card selects them.
  let range = null;
  if (card) {
    const offsets = new Map();
    let at = 0;
    for (const text of paragraph.texts) {
      offsets.set(text.ordinal, at);
      at += text.words.length;
    }
    range = [offsets.get(ordinal) + found.start - first.start, offsets.get(ordinals.get(last.node)) + found.end - last.start];
  }
  return {
    editable: true,
    ordinal,
    words: entry.value,
    start: found.start - first.start,
    end: across ? entry.value.length : found.end - first.start,
    ...(found.of > 1 ? { occurrence: found.occurrence, of: found.of } : {}),
    heading: headingBefore(document, entry.node),
    paragraph,
    card: card ? "paragraph" : "text",
    ...(card ? { range, same: card.same } : {}),
    ...(across ? { across: true } : {}),
  };
}

/**
 * The page's <title> (hi-title: the top bar's 「···」 › 修改网页标题, the breadcrumb edited where it stands): whether it edits and its
 * words as the file has them (./projection.mjs readPage's title, the very one put.mjs writes by: the first HTML <title> of the
 * document, its character references read, its line ends LF), never the title the breadcrumb shows (its white space folded, the
 * file's name where it has none), which a write would take for words the file does not have. Of the file alone: nothing of the
 * frame's is asked or taken. Answers { kind: "title", editable: true, value, fixed } or { kind: "title", editable: false, reason }:
 * `notitle` none in the page; the title's own reason (./projection.mjs: parser, attributes, select, foreign, ...); the page's
 * (deep, costly, unstable, interpretation, ...); `elsewhere` where it is not the title the breadcrumb shows (./index.mjs titleOf:
 * the head's, read up to where the head closes; a <title> right after </head>, in the body, or after words with no <head> is the
 * browser tab's and readPage's but not the breadcrumb's, and the breadcrumb's words would never fold from it: hi-title's review).
 * `fixed`: where in `value` the file writes a character as a reference a change may not touch ([start, end) pairs: every one
 * but an escaped &, < or >, put.mjs ESCAPED), so that the page refuses such a change before it asks for a write.
 */
export function webTitleTarget(input) {
  const page = readPage(input);
  if (!page.ok) return { kind: "title", editable: false, reason: page.reason };
  if (!page.title) return { kind: "title", editable: false, reason: "notitle" };
  if (!page.title.editable) return { kind: "title", editable: false, reason: page.title.reason ?? "parser" };
  const { value, pieces = [] } = page.title;
  if (foldWords(value) !== titleOf(page.text)) return { kind: "title", editable: false, reason: "elsewhere" };
  const fixed = pieces.filter((piece) => piece.kind === "reference" && !ESCAPED_ONES.has(value.slice(piece.at, piece.at + piece.length))).map((piece) => [piece.at, piece.at + piece.length]);
  return { kind: "title", editable: true, value, fixed };
}
// The breadcrumb's folding of a title (./index.mjs titleOf's), and the characters whose references a change may take whole (put.mjs ESCAPED).
const foldWords = (words) => words.replace(/\s+/g, " ").trim();
const ESCAPED_ONES = new Set(["&", "<", ">"]);

/**
 * 换图 and 改链接 (W5 of the plan, 3.1; hi-pick, its 7.5): which picture (an <img>) or link (an <a>) of the file an element picked
 * in the live preview is, and whether its address edits there. `anchor` the pick's (an element anchor: ../../shared/web-notes.mjs cleanElement, of the version of the file the page
 * shows: its path and which of several it is told, as fresh), looked for in the file by ./notes.mjs elementIn (its attributes, its
 * id, the marks of it and of the boxes round it, its place only where the page holds as many of its kind as the file; never the
 * selector, never the page's word alone); of several it cannot tell apart, or found otherwise than as it was (moved: its
 * attributes or its place another), it refuses rather than guesses. The one found is written only where it is the page's
 * picture (W5's review #0: notes.mjs samePicture, its digest or its own attributes all still on the page's, each with its
 * value): a script's picture of the same file name in another folder put before it, or where the file has one, is another.
 * Answers { editable: true, kind: "image" | "link", ordinal (among the file's pictures or links: put.mjs's attribute operation),
 * value (its address as the file has it: what 改链接's field holds, never the page's) } or { editable: false, reason } (body: no
 * picture or link; dynamic: a script's, or not found; ambiguous with `count`; readdressed: a script changed its address, W5's
 * review #4; altered: the page's element is not the file's one found, a script put it there or changed it; the element's own
 * reason of ./projection.mjs: srcset, based, scripted, unaddressed, projected, …).
 */
export function webElementTarget(input, anchor) {
  const tag = anchor?.target === "element" ? anchor.element?.tag : null;
  const kind = tag === "img" ? "image" : tag === "a" ? "link" : null;
  if (!kind) return { editable: false, reason: "body" };
  const page = readPage(input);
  if (!page.ok) return { editable: false, reason: page.reason };
  const got = elementIn(page.document, { ...anchor, fresh: true });
  if (!got) return { editable: false, reason: "dynamic" };
  if (got.ambiguous) return { editable: false, reason: "ambiguous", count: Math.min(got.ambiguous, LOCATE_LIMITS.hits) };
  if (got.unread) return { editable: false, reason: "many" };
  if (got.readdressed) return { editable: false, reason: "readdressed" };
  if (got.moved) return { editable: false, reason: "dynamic" };
  if (!samePicture(page.document, got.node, anchor.element.mark)) return { editable: false, reason: "altered" };
  const entry = ((kind === "image" ? page.images : page.links) ?? []).find((each) => each.element === got.node);
  if (!entry) return { editable: false, reason: "dynamic" };
  if (!entry.editable) return { editable: false, reason: entry.reason ?? "parser" };
  return { editable: true, kind, ordinal: entry.ordinal, value: entry.value };
}
/** 换图's alone (W5): webElementTarget of an <img>, none of another element. */
export function webImageTarget(input, anchor) {
  if (!anchor || anchor.target !== "element" || anchor.element?.tag !== "img") return { editable: false, reason: "body" };
  return webElementTarget(input, anchor);
}
