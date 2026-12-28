import { CONTEXT, QUOTE_MOST, TEXT_MOST, VERSION, copiedIn, copyFields, copyIn, newAnnotationId, tidy, tidyLines } from "./annotations.mjs";
import { LOCATE_LIMITS, WEB_ELEMENT_ATTRS, locateText } from "./web-locate.mjs";
import { statusFields } from "./note-status.mjs";
import { cleanRun } from "./web-run.mjs";

// 批注 of a plain page (docs/folders.md "Notes on a plain page"): the
// reader's suggestions on words of a local folder's plain .html, made in its live preview (the page's own scripts running) and
// kept beside the file in the DocumentStateStore (documents/<file id>/annotations.json), never in the page. What the host page
// (src/editor/page/web-notes.mjs), the frame's script (src/server/content-source.mjs frameScript: this module's frameNotes), the
// server (src/server/web-notes.mjs) and the source's reading (src/formats/web-html/notes.mjs) agree on, pure (no DOM, no Node):
//
//   { v: 1, copied?, copiedVersion?, items: [{ id, created, updated, text, by: "reader", anchor, status, reviewAt?, reviewVersion?, resolvedAt?, again? }] }
//   anchor: { kind: "web", quote, prefix, suffix, hint, version, static, source: { line, column, offset, occurrence?, of? } | null,
//             ambiguous?, moved?, checked }
//
// `quote` the words as the page had them, `prefix` and `suffix` up to CONTEXT characters around them (white space as one);
// `hint` where they were among the page's words as the note was made (W2: ./web-locate.mjs webHint, the element's path, the
// version of the page it was taken on; cleanHint), only ever to tell apart places whose context is the same; `version` the file's
// version as it was made (the mount's source: "h:" and 16 hex of its bytes' SHA-256), `static` whether those words were in the
// file's own text then (else a script of the page's wrote them), `source` where they are in the file (1-based line and column,
// the offset in its text; which of how many places of the same words in the file, where there are several) as of version
// `checked`, null where they are not found there; `ambiguous` how many places of the file they could be at, where it cannot
// tell (no line then), `moved` that they were found edited (their line that of the words they became).
// `status` and the fields beside it where a note stands in being acted on (W6: ./note-status.mjs, open, or resolved once an Agent
// said it acted on it or the reader marked it so; `again` the reader's word on sending it back, before 2026-12-16), `copied` when 复制批注
// last took the notes (ISO: the reader's own edits since then are copied with them, D10), `copiedVersion` the version of the file
// it took them at (16 hex, the history's name of it: where the next copy's edits start, W7b's review).
//
// The page's words are read alike on both sides, the frame's DOM as it stands and the file parsed (`TEXT_SKIPPED`: no script,
// style, template, field or picker; `TEXT_LINES`: a line break where a block starts and ends, for the quote's lines alone), and
// compared with their white space out (webGlyphs; ./web-locate.mjs locateText, the one kernel both sides find words by: a quote is
// found as it is, of several the one whose context agrees most, never one whose context says it is elsewhere, and where it cannot
// tell which, it says so). webGlyphs is self-contained (no name outside it), so that the frame's script carries it as written.
//
// What the frame says is the page's own word, which a page can say whenever it likes: every message of it comes in through one of
// cleanSelect, cleanPlaces, cleanCandidates, cleanHit (each field checked, lengths and counts bounded, every number finite and
// bounded), and at most so many a second (createRate). What it says can draw the host's marks askew, and no more: no note is
// made, written or deleted by anything the frame says. The frame is told an anchor's quote and context alone (the page's own
// words, and the hint's numbers and path) by a key of the moment ("k1"…), never a note's text, its time or its id.

/** The words of a quote at most, the context kept on each side, the most notes of one page. */
export const WEB_NOTE_LIMITS = Object.freeze({ quote: QUOTE_MOST, context: CONTEXT, notes: 500, rects: 40, coordinate: 1_000_000, perSecond: 30, key: 12 });
/** The most characters of the one text a selection is in the frame says (select's `whole`, W3: the 改字 card's notice). */
export const SELECT_WHOLE_MOST = 4000;
/** The most characters of a text the frame changes as the file now has it (W3: retext, after a 改字 card's write). */
export const RETEXT_MOST = 200_000;
/** Elements whose words are never the page's text here (the frame's DOM and the file's parse alike). */
export const TEXT_SKIPPED = Object.freeze(["script", "style", "noscript", "template", "textarea", "select", "datalist", "iframe", "object", "embed", "title", "head"]);
/** Elements that start and end a line of the page's text (a quote's lines; white space is no part of what is compared). */
export const TEXT_LINES = Object.freeze(["p", "li", "ul", "ol", "h1", "h2", "h3", "h4", "h5", "h6", "table", "tr", "td", "th", "caption", "summary", "details", "figure", "figcaption", "pre", "blockquote", "div", "section", "article", "aside", "dl", "dt", "dd", "hr", "br", "header", "footer", "nav", "main", "dialog", "form", "fieldset", "legend", "address"]);
/**
 * What an element note (W5: 选取) says its element is, and the words it says it by: the frame tells the kind (it sees the page's
 * styles: a box with a border, a background or a shadow round other elements is a card), the host and 复制批注 say the word.
 */
// The same in English, for what gallery notes prints on a system of another language (src/cli/notes.mjs; the page's are t()'s).
export const WEB_ELEMENT_KINDS_EN = Object.freeze({ card: "card", group: "section", image: "picture", video: "video", button: "button", link: "link", heading: "heading", paragraph: "paragraph", list: "list", item: "list item", table: "table", cell: "cell", code: "code", quote: "quote", field: "field", element: "element" });
export const WEB_ELEMENT_KINDS = Object.freeze({ card: "卡片", group: "区块", image: "图片", video: "视频", button: "按钮", link: "链接", heading: "标题", paragraph: "段落", list: "列表", item: "列表项", table: "表格", cell: "单元格", code: "代码", quote: "引用", field: "输入框", element: "元素" });
/** The most of an element note's words kept (white space out: the frame's webElementWords), of its selector, of an attribute's value. */
export const WEB_ELEMENT_LIMITS = Object.freeze({ words: 200, selector: 256, attr: 120, levels: 24, serial: 1_000_000_000 });

/** `text` without its white space, and where each of its characters is in `text`: { hay, at }. Self-contained (the frame carries it). */
export function webGlyphs(text) {
  var blank = /[\s​﻿]/;
  var hay = "";
  var at = [];
  for (var index = 0; index < text.length; index++) {
    var char = text.charAt(index);
    if (blank.test(char)) continue;
    at.push(index);
    hay += char;
  }
  return { hay: hay, at: at };
}

/**
 * Where an anchor's `quote` is in a text (`glyphs`: webGlyphs of it), white space aside, as it is: { start, end } (places of the
 * text), or null. Of several, the one whose `prefix` and `suffix` agree most with what is around it, and none where two agree as
 * much (W2: it cannot tell them apart, never the first); none whose context agrees at all, where the anchor had some, is taken
 * when there are several or the quote is short (under 10 characters): its place is gone, not moved. ./web-locate.mjs locateText
 * with no hint and no alignment, for those who ask for a place alone.
 */
export function webMatch(glyphs, quote, prefix, suffix) {
  const found = locateText(glyphs, { quote, prefix, suffix });
  return found.state === "found" ? { start: found.start, end: found.end } : null;
}

/** An anchor's quote, prefix and suffix as a page's `text` has them from `start` to `end` (the frame's selection, the tests'). */
export function webExcerpt(text, start, end) {
  const quote = tidyLines(text.slice(start, end)).slice(0, QUOTE_MOST);
  const before = tidy(text.slice(Math.max(0, start - CONTEXT * 8), start));
  const after = tidy(text.slice(end, end + CONTEXT * 8));
  return { quote, prefix: before.slice(Math.max(0, before.length - CONTEXT)), suffix: after.slice(0, CONTEXT) };
}

// ---------- what the frame says: one door each ----------

const bounded = (value) => typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= WEB_NOTE_LIMITS.coordinate;

/** A list of rects as the frame says them ([[x, y, w, h]…], at most `most`), each a finite, bounded number, w and h not negative: [{ x, y, w, h }], or null. */
export function cleanRects(raw, most = WEB_NOTE_LIMITS.rects) {
  if (!Array.isArray(raw) || raw.length > most) return null;
  const rects = [];
  for (const rect of raw) {
    if (!Array.isArray(rect) || rect.length !== 4 || !rect.every(bounded) || rect[2] < 0 || rect[3] < 0) return null;
    rects.push({ x: rect[0], y: rect[1], w: rect[2], h: rect[3] });
  }
  return rects;
}

/** The size of the frame's view the frame says ({ w, h }), each a finite, bounded number not negative, or null. */
function cleanView(raw) {
  if (!raw || typeof raw !== "object" || !bounded(raw.w) || !bounded(raw.h) || raw.w < 0 || raw.h < 0) return null;
  return { w: raw.w, h: raw.h };
}

const words = (value, most) => typeof value === "string" && value.length <= most;
const whole = (value, low, high) => Number.isSafeInteger(value) && value >= low && value <= high;
const PATH_TAG = /^[a-z][a-z0-9._-]{0,63}$/;

/** An element's path ([[tag, index]…], ./web-locate.mjs webElementPath: LOCATE_LIMITS.path steps at most), or null (none, or bad). */
export function cleanPath(raw) {
  if (!Array.isArray(raw) || raw.length > LOCATE_LIMITS.path) return null;
  const steps = [];
  for (const step of raw) {
    if (!Array.isArray(step) || step.length !== 2 || typeof step[0] !== "string" || !PATH_TAG.test(step[0]) || !whole(step[1], 0, 1_000_000)) return null;
    steps.push([step[0], step[1]]);
  }
  return steps;
}

const HASH = (value) => whole(value, 0, 0xffffffff);
/**
 * What the element of a hint's path and those round it are (./web-locate.mjs webMark, the element's own first: W3's review),
 * [[digest | null, features | null]…] (LOCATE_LIMITS.marks at most; features sorted, LOCATE_LIMITS.features at most), or null
 * (bad).
 */
export function cleanMarks(raw) {
  if (!Array.isArray(raw) || raw.length > LOCATE_LIMITS.marks) return null;
  const marks = [];
  for (const mark of raw) {
    if (!Array.isArray(mark) || mark.length !== 2) return null;
    const [digest, features] = mark;
    if (digest !== null && !HASH(digest)) return null;
    if (features !== null && (!Array.isArray(features) || features.length > LOCATE_LIMITS.features || !features.every(HASH) || features.some((value, index) => index > 0 && value <= features[index - 1]))) return null;
    marks.push([digest, features === null ? null : [...features]]);
  }
  return marks;
}

/**
 * The hint of where a note's words were among the page's (./web-locate.mjs webHint, the element's `path`, and W3's review: its
 * `marks`, `text` which of the element's texts it is): { occurrence, of, rival, reach, path, marks?, text? } (`version`, the
 * page's it was taken on, as the server keeps it: `stored`), or null for none or one that is not one (a number out of its
 * bounds, a path that is no path, marks that are none).
 */
export function cleanHint(raw, { stored = false } = {}) {
  if (!raw || typeof raw !== "object") return null;
  const { occurrence, of, rival, reach = -1 } = raw;
  if (!whole(of, 1, LOCATE_LIMITS.hits) || !whole(occurrence, 0, of - 1) || !whole(rival, -1, CONTEXT * 2) || !whole(reach, -1, CONTEXT * 2)) return null;
  const path = raw.path === null || raw.path === undefined ? null : cleanPath(raw.path);
  if (raw.path != null && !path) return null;
  const marks = raw.marks === null || raw.marks === undefined ? null : cleanMarks(raw.marks);
  if (raw.marks != null && !marks) return null;
  if (raw.text != null && !whole(raw.text, 0, 1_000_000)) return null;
  const hint = { occurrence, of, rival, reach, path, ...(marks ? { marks } : {}), ...(raw.text != null ? { text: raw.text } : {}) };
  if (stored) hint.version = typeof raw.version === "string" && VERSION_WORD.test(raw.version) ? raw.version : "";
  return hint;
}

/**
 * The frame's word of what the reader selected in the page (`select`): { quote, prefix, suffix, hint?, rects, view, whole?, run? } with the
 * quote's lines tidied (at most QUOTE_MOST), the context cut to CONTEXT, the hint as cleanHint takes it (none: left out), `whole`
 * the words of the one text the selection is in, as they are (W3: SELECT_WHOLE_MOST at most; else left out), `run` the
 * paragraph the selection starts in as the page shows it (W4b: ./web-run.mjs cleanRun; one that is none left out), `{ quote: "" }`
 * for nothing selected, or null when it is no such message (a field of another kind, words past their bound before they are
 * tidied, a rect that is no finite number, a hint that is none).
 */
export function cleanSelect(raw) {
  if (!raw || typeof raw !== "object") return null;
  if (raw.quote === "") return { quote: "" };
  if (!words(raw.quote, QUOTE_MOST * 4) || !words(raw.prefix ?? "", CONTEXT * 16) || !words(raw.suffix ?? "", CONTEXT * 16)) return null;
  const quote = tidyLines(raw.quote);
  if (!quote || quote.length > QUOTE_MOST) return null;
  const rects = cleanRects(raw.rects);
  const view = cleanView(raw.view);
  if (!rects || rects.length === 0 || !view) return null;
  const hint = cleanHint(raw.hint);
  if (raw.hint != null && !hint) return null;
  const prefix = tidy(raw.prefix ?? "");
  const whole = typeof raw.whole === "string" && raw.whole.length <= SELECT_WHOLE_MOST ? { whole: raw.whole } : {};
  const run = cleanRun(raw.run);
  return { quote, prefix: prefix.slice(Math.max(0, prefix.length - CONTEXT)), suffix: tidy(raw.suffix ?? "").slice(0, CONTEXT), ...(hint ? { hint } : {}), rects, view, ...whole, ...(run ? { run } : {}), ...(raw.done === true ? { done: true } : {}) };
}

// ---------- 选取 (W5): what the frame says of an element or an area ----------

const KIND_NAMES = new Set(Object.keys(WEB_ELEMENT_KINDS));
const ATTR_NAMES = new Set(WEB_ELEMENT_ATTRS);
/**
 * What an element note keeps of its element (W5, 3.3 of the plan): { tag, kind, selector (a CSS selector the frame found to be
 * the element's alone as it was made, WEB_ELEMENT_LIMITS.selector at most, no backtick or line break; or null), attrs ({ name:
 * value } of WEB_ELEMENT_ATTRS, each cut to WEB_ELEMENT_LIMITS.attr; one of another name refuses it), more? (its words go on
 * past the quote), mark? (./web-locate.mjs webMark of it: [digest, features]) }, or null. The selector is only ever the frame's
 * to try again (the host never runs it, the server never reads it): 复制批注 says it to the Agent as a hint.
 */
export function cleanElement(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  if (typeof raw.tag !== "string" || !PATH_TAG.test(raw.tag) || !KIND_NAMES.has(raw.kind)) return null;
  let selector = null;
  if (raw.selector != null) {
    if (typeof raw.selector !== "string" || raw.selector.length > WEB_ELEMENT_LIMITS.selector || /[`\r\n]/.test(raw.selector) || !raw.selector.trim()) return null;
    selector = raw.selector;
  }
  const attrs = {};
  if (raw.attrs != null) {
    if (typeof raw.attrs !== "object" || Array.isArray(raw.attrs)) return null;
    for (const [name, value] of Object.entries(raw.attrs)) {
      if (!ATTR_NAMES.has(name) || typeof value !== "string" || value.length > WEB_ELEMENT_LIMITS.attr * 4) return null;
      const cut = value.replace(/\s+/g, " ").trim().slice(0, WEB_ELEMENT_LIMITS.attr);
      if (cut) attrs[name] = cut;
    }
  }
  let mark = null;
  if (raw.mark != null) {
    mark = cleanMarks([raw.mark])?.[0] ?? null;
    if (!mark) return null;
  }
  return { tag: raw.tag, kind: raw.kind, selector, attrs, ...(raw.more === true ? { more: true } : {}), ...(mark ? { mark } : {}) };
}

const RATIO = (value, low, high) => typeof value === "number" && Number.isFinite(value) && value >= low && value <= high;
const ratio = (value) => Math.round(value * 10000) / 10000;
/** An area note's place in its element's box (W5): { x, y, w, h } as parts of the box's width and height (x, y within -1 to 2, w, h above 0, 2 at most), or null. */
export function cleanArea(raw) {
  if (!raw || typeof raw !== "object" || !RATIO(raw.x, -1, 2) || !RATIO(raw.y, -1, 2) || !RATIO(raw.w, 0, 2) || !RATIO(raw.h, 0, 2) || raw.w <= 0 || raw.h <= 0) return null;
  return { x: ratio(raw.x), y: ratio(raw.y), w: ratio(raw.w), h: ratio(raw.h) };
}

// One rect of the frame's ([x, y, w, h]), or null.
const oneRect = (raw) => {
  const rects = cleanRects([raw], 1);
  return rects && rects[0].w > 0 && rects[0].h > 0 ? rects[0] : null;
};
// An element's anchor of the frame's word (its words, the context, the hint, the element; an area's place): cleanWebAnchor's, or null.
const pickedAnchor = (raw, target) => {
  if (!words(raw.quote ?? "", WEB_ELEMENT_LIMITS.words * 8) || !words(raw.prefix ?? "", CONTEXT * 16) || !words(raw.suffix ?? "", CONTEXT * 16)) return null;
  if (raw.hint != null && !cleanHint(raw.hint)) return null; // a hint that is none: no such message (as a select's)
  return cleanWebAnchor({ kind: "web", target, quote: raw.quote ?? "", prefix: raw.prefix ?? "", suffix: raw.suffix ?? "", hint: raw.hint, element: raw.element, ...(target === "area" ? { area: raw.area } : {}) }, { page: true });
};

/**
 * The frame's word of the element under the pointer while the reader picks (`hover`): { rect, kind, tag }, { rect: null } for
 * none, or null when it is no such message.
 */
export function cleanHover(raw) {
  if (!raw || typeof raw !== "object") return null;
  if (raw.rect === null) return { rect: null };
  const rect = oneRect(raw.rect);
  if (!rect || !KIND_NAMES.has(raw.kind) || typeof raw.tag !== "string" || !PATH_TAG.test(raw.tag)) return null;
  return { rect, kind: raw.kind, tag: raw.tag };
}

/**
 * The frame's word of the element the reader picked (`pick`): { id (the frame's serial: the same element said again as it moves),
 * rect, view, anchor (an element's: cleanWebAnchor's), level, levels (which of how many boxes round the pointer it is), words?
 * (cleanSelect's of its words, where they are text alone: the 改字 card's), image (an <img>: 换图), link (an <a> of an href:
 * 改链接, hi-pick) }, { id: 0 } for none picked
 * any more, or null when it is no such message (a field past its bound, a number out of its bounds, an element that is none).
 */
export function cleanPick(raw) {
  if (raw && typeof raw === "object" && raw.id === 0) return { id: 0 };
  if (!raw || typeof raw !== "object" || !whole(raw.id, 1, WEB_ELEMENT_LIMITS.serial)) return null;
  const rect = oneRect(raw.rect);
  const view = cleanView(raw.view);
  if (!rect || !view || !whole(raw.levels, 1, WEB_ELEMENT_LIMITS.levels) || !whole(raw.level, 0, raw.levels - 1)) return null;
  const anchor = pickedAnchor(raw, "element");
  if (!anchor) return null;
  let text = null;
  if (raw.words != null) {
    text = cleanSelect(raw.words);
    if (!text || !text.quote) return null;
  }
  return { id: raw.id, rect, view, anchor, level: raw.level, levels: raw.levels, words: text, image: raw.image === true && anchor.element.tag === "img", link: raw.link === true && anchor.element.tag === "a" };
}

/**
 * The frame's word of an area the reader draws (`area`): { rect, done: false } while it is drawn, { id, rect, view, done: true,
 * anchor (an area's: the element round it, the area's place in its box) } once let go (said again as it moves: the same id), or
 * null when it is no such message.
 */
export function cleanAreaMessage(raw) {
  if (!raw || typeof raw !== "object") return null;
  const rect = oneRect(raw.rect);
  if (!rect) return null;
  if (raw.done !== true) return { rect, done: false };
  const view = cleanView(raw.view);
  const anchor = view && whole(raw.id, 1, WEB_ELEMENT_LIMITS.serial) ? pickedAnchor(raw, "area") : null;
  return anchor ? { id: raw.id, rect, view, done: true, anchor } : null;
}

/** How the frame says it found an anchor in `places`: as it is, edited (W2: ./web-locate.mjs), at places it cannot tell apart. */
const PLACE_STATES = new Set(["found", "moved", "ambiguous"]);

/**
 * The frame's word of where the anchors it was told are now (`places`): `gen` the host's last `find` (another: null, an answer to
 * one gone), `places` [[key, at, rects, state?, count?]] for those found (`key` one of `keys`, each once; `at` where it starts in
 * the page's text, for page order; `state` "found" (the default), "moved" or "ambiguous", W2; `count` how many places an
 * ambiguous one could be at, its rects none: drawn nowhere), `view`. Returns { gen, view, places: Map(key -> { at, rects,
 * state, count }) } or null.
 */
export function cleanPlaces(raw, keys, gen) {
  if (!raw || typeof raw !== "object" || raw.gen !== gen || !Number.isInteger(gen)) return null;
  const view = cleanView(raw.view);
  if (!view || !Array.isArray(raw.places) || raw.places.length > keys.size) return null;
  const places = new Map();
  for (const place of raw.places) {
    if (!Array.isArray(place) || place.length < 3 || place.length > 5) return null;
    const [key, at, rectsRaw, state = "found", count = 1] = place;
    if (typeof key !== "string" || !keys.has(key) || places.has(key) || !Number.isSafeInteger(at) || at < 0) return null;
    if (!PLACE_STATES.has(state) || !whole(count, 1, LOCATE_LIMITS.hits)) return null;
    const rects = cleanRects(rectsRaw);
    if (!rects || (state === "ambiguous" ? rects.length !== 0 : rects.length === 0 || count !== 1)) return null;
    places.set(key, { at, rects, state, count });
  }
  return { gen, view, places };
}

/** The most places of one anchor `candidates` says, of all its anchors, and the rects of each. */
const CANDIDATES_MOST = Object.freeze({ each: LOCATE_LIMITS.candidates, all: 200, rects: 8 });

/**
 * The frame's word of the places an anchor it was told could be at (`candidates`, W2: those `places` said ambiguous, and the one
 * a moved one is at): `gen` the host's last `find`, `list` [[key, [[at, rects, prefix, suffix, quote, hint]…]]] (`key` one of
 * `keys`, each once; at most 20 places each, 200 in all; each place's words as the page has them there and the hint of them
 * there, what the note is moved to when the reader says it is that one). Returns Map(key -> [{ at, rects, prefix, suffix, quote,
 * hint }]) or null.
 */
export function cleanCandidates(raw, keys, gen) {
  if (!raw || typeof raw !== "object" || raw.gen !== gen || !Number.isInteger(gen) || !Array.isArray(raw.list) || raw.list.length > keys.size) return null;
  const out = new Map();
  let all = 0;
  for (const entry of raw.list) {
    if (!Array.isArray(entry) || entry.length !== 2) return null;
    const [key, list] = entry;
    if (typeof key !== "string" || !keys.has(key) || out.has(key) || !Array.isArray(list) || list.length > CANDIDATES_MOST.each) return null;
    all += list.length;
    if (all > CANDIDATES_MOST.all) return null;
    const places = [];
    for (const place of list) {
      if (!Array.isArray(place) || place.length !== 6) return null;
      const [at, rectsRaw, prefix, suffix, quoteRaw, hintRaw] = place;
      if (!Number.isSafeInteger(at) || at < 0 || !words(prefix, CONTEXT * 16) || !words(suffix, CONTEXT * 16) || !words(quoteRaw, QUOTE_MOST * 4)) return null;
      const rects = cleanRects(rectsRaw, CANDIDATES_MOST.rects);
      const quote = tidyLines(quoteRaw);
      const hint = cleanHint(hintRaw);
      if (!rects || !quote || quote.length > QUOTE_MOST || (hintRaw != null && !hint)) return null;
      const before = tidy(prefix);
      places.push({ at, rects, prefix: before.slice(Math.max(0, before.length - CONTEXT)), suffix: tidy(suffix).slice(0, CONTEXT), quote, hint });
    }
    out.set(key, places);
  }
  return out;
}

/** The frame's word that the reader pressed an anchor's marked words (`hit`): its key, one of `keys`; "" a press elsewhere; else null. */
/**
 * The frame's word of a note's bubble (hi-pick, 82 of the user's 2026-12-18: drawn in the page): { key, rect, on } as the pointer goes
 * over it (on) or off it, { key, rect, press: true } as it is pressed; key one of the last find's, rect its box in the frame's view.
 * Null for anything else.
 */
export function cleanBubble(raw, keys) {
  if (!raw || typeof raw !== "object" || typeof raw.key !== "string" || !keys.has(raw.key)) return null;
  const rect = oneRect(raw.rect);
  if (!rect) return null;
  if (raw.press === true) return { key: raw.key, rect, press: true };
  return typeof raw.on === "boolean" ? { key: raw.key, rect, on: raw.on } : null;
}
export const cleanHit = (raw, keys) => (raw && typeof raw === "object" && typeof raw.key === "string" && (raw.key === "" || keys.has(raw.key)) ? raw.key : null);

/** At most `perSecond` of something a second: { take() -> whether one more may go now }. */
export function createRate(perSecond = WEB_NOTE_LIMITS.perSecond, now = () => Date.now()) {
  let start = now();
  let count = 0;
  return {
    take() {
      const at = now();
      if (at - start >= 1000) {
        start = at;
        count = 0;
      }
      count += 1;
      return count <= perSecond;
    },
  };
}

// ---------- the notes as the file keeps them ----------

const ID = /^[a-z0-9]{8}$/;
const VERSION_WORD = /^[\w:.-]{1,80}$/;
export { newAnnotationId };
/** Whether `id` is a note's id as the page makes it (newAnnotationId: eight letters and digits) and the store keeps it. */
export const webNoteId = (id) => typeof id === "string" && ID.test(id);

/**
 * Where an anchor's words are in the file: { line, column, offset } (whole numbers, line and column from 1), with { occurrence, of }
 * where the file has the same words at several places (which of them, from 0: W2), or null.
 */
export function cleanSource(raw) {
  if (!raw || typeof raw !== "object") return null;
  const { line, column, offset } = raw;
  if (![line, column, offset].every(Number.isSafeInteger) || line < 1 || column < 1 || offset < 0) return null;
  const several = whole(raw.of, 2, LOCATE_LIMITS.hits) && whole(raw.occurrence, 0, raw.of - 1);
  return { line, column, offset, ...(several ? { occurrence: raw.occurrence, of: raw.of } : {}) };
}

/**
 * An anchor of a plain page's note: what a page sends (`kind`, `quote`, `prefix`, `suffix` and its `hint`, its version
 * left out: the rest is the server's, `page`) or what the file keeps (all of it). Null when it is none; a hint that is none
 * dropped (the note kept). An element's or an area's (W5: `target` "element" or "area") keeps its element (cleanElement), an
 * area its place in the element's box (cleanArea); its quote the words the element starts with as one line (none for an element
 * of no words: a picture), its hint's `occurrence` and `of` which of how many elements of its tag and words it was, and, as
 * the server keeps it, `scripted` the words of the page's element the file's does not have (3 at most: a script's) and
 * `readdressed` that it was found with its address (src, href) a script's (W5's review #4).
 */
export function cleanWebAnchor(anchor, { page = false } = {}) {
  if (!anchor || typeof anchor !== "object" || anchor.kind !== "web" || typeof anchor.quote !== "string") return null;
  if (typeof (anchor.prefix ?? "") !== "string" || typeof (anchor.suffix ?? "") !== "string") return null;
  const target = anchor.target === "element" || anchor.target === "area" ? anchor.target : null;
  if (anchor.target !== undefined && !target) return null;
  const quote = target ? tidy(anchor.quote).slice(0, WEB_ELEMENT_LIMITS.words * 2) : tidyLines(anchor.quote).slice(0, QUOTE_MOST);
  if (!target && !quote.replace(/\s+/g, "")) return null;
  let shape = {};
  if (target) {
    const element = cleanElement(anchor.element);
    const area = target === "area" ? cleanArea(anchor.area) : null;
    if (!element || (target === "area" && !area)) return null;
    shape = { target, element, ...(area ? { area } : {}) };
  }
  const prefix = tidy(anchor.prefix ?? "");
  const hint = cleanHint(anchor.hint, { stored: !page });
  const words = { kind: "web", quote, prefix: prefix.slice(Math.max(0, prefix.length - CONTEXT)), suffix: tidy(anchor.suffix ?? "").slice(0, CONTEXT), ...(hint ? { hint } : {}), ...shape };
  if (page) return words;
  const scripted = target && Array.isArray(anchor.scripted) ? anchor.scripted.filter((each) => typeof each === "string" && each.trim()).slice(0, 3).map((each) => each.slice(0, 40)) : [];
  const version = typeof anchor.version === "string" && VERSION_WORD.test(anchor.version) ? anchor.version : "";
  const checked = typeof anchor.checked === "string" && VERSION_WORD.test(anchor.checked) ? anchor.checked : "";
  const source = cleanSource(anchor.source);
  const ambiguous = !source && whole(anchor.ambiguous, 1, LOCATE_LIMITS.hits) ? { ambiguous: anchor.ambiguous } : {};
  return { ...words, version, static: anchor.static === true, source, ...ambiguous, ...(source && anchor.moved === true ? { moved: true } : {}), ...(scripted.length ? { scripted } : {}), ...(target && source && anchor.readdressed === true ? { readdressed: true } : {}), checked, ...(anchor.unread === true ? { unread: true } : {}) };
}

/** A note as it is kept (`page`: as a page sends it, its anchor's server fields left out), or null: it has words, an id, a web anchor. */
export function cleanWebItem(item, now = new Date().toISOString(), { page = false } = {}) {
  if (!item || typeof item !== "object" || !webNoteId(item.id) || typeof item.text !== "string") return null;
  const anchor = cleanWebAnchor(item.anchor, { page });
  if (!anchor) return null;
  const text = item.text.replace(/\r\n?/g, "\n").slice(0, TEXT_MOST);
  if (!text.trim()) return null;
  return { id: item.id, created: typeof item.created === "string" ? item.created : now, updated: now, text, by: "reader", anchor, ...statusFields(item) };
}

/** The notes of a file's text (annotations.json), each once, those that are none left out. */
export function readWebItems(text) {
  let data = null;
  try {
    data = JSON.parse(text);
  } catch {}
  if (!data || typeof data !== "object" || !Array.isArray(data.items)) return [];
  const seen = new Set();
  const items = [];
  for (const raw of data.items) {
    const item = cleanWebItem(raw, raw?.updated);
    if (!item || seen.has(item.id)) continue;
    seen.add(item.id);
    items.push(item);
  }
  return items;
}

/**
 * The file's text for `items` (none: no file, null), `aside` after them: what the file holds of another kind of document's (a
 * Gallery document's 批注, kept as they are while the file reads as a plain page: asideOf of ./annotations.mjs).
 */
export const webItemsText = (items, aside = [], copy = {}) => (items.length + aside.length === 0 ? null : `${JSON.stringify({ v: VERSION, ...copyFields(copy), items: [...items, ...aside] }, null, 2)}\n`);

/** When 复制批注 last took a file's notes and of which version (copyIn: { copied, copiedVersion }; copiedIn the time): ./annotations.mjs's, one for both kinds. */
export { copiedIn, copyIn };

/**
 * What a note's place in the file is, in a word: "found" (a line), "moved" (a line: its words found edited, W2), "ambiguous" (the
 * file has them at several places and nothing tells which: no line, W2), "unread" (the file not read for it at this version: past
 * 2 MB, not UTF-8, or too costly to parse in time), "dynamic" (a script of the page's wrote its words), "gone" (the file changed and
 * no longer has them).
 */
export const sourceState = (anchor) => (anchor?.source ? (anchor.moved ? "moved" : "found") : anchor?.unread ? "unread" : anchor?.ambiguous ? "ambiguous" : anchor?.static ? "gone" : "dynamic");

// ---------- 复制批注 of a plain page ----------

/** What the Markdown says, in the UI's language (the workbench passes them through t()). */
export const WEB_MARKDOWN_WORDS = {
  head: "以下是我对这个网页的批注，共 {0} 条。请逐条按“建议”修改源文件；每条给出批注的原文、它在源文件里的行号（页面脚本生成的字没有行号，按原文和前后文找）和批注 id。改好以后，用一条 `gallery notes done <文件> <批注 id>…` 把改好的一起标为已完成。",
  headOne: "以下是我对这个网页的一条批注。请按“建议”修改源文件；它给出批注的原文、它在源文件里的行号（页面脚本生成的字没有行号，按原文和前后文找）和批注 id。改完运行 `gallery notes done <文件> <批注 id>`。",
  page: "网页",
  source: "源文件",
  line: "第 {0} 行",
  several: "（源文件里有 {0} 处一样的字，这是第 {1} 处）",
  moved: "（这段字改过，按原文和前后文核对）",
  ambiguous: "源文件里有 {0} 处一样的字，分不清是哪一处（没有行号，按原文和前后文找）",
  dynamic: "页面脚本生成的字（源文件里没有）",
  gone: "源文件改过，里面找不到这段字了",
  unread: "源文件没有读（超过 2 MB、不是 UTF-8 或太费时），按原文和前后文找",
  context: "前后文",
  suggestion: "建议",
  noteId: "批注 id",
  again: "上次没改好，我补充",
  edited: "我已经直接改过的（不用再改，也不要改回去）",
  editedLine: "第 {0} 行：「{1}」→「{2}」",
  editedMore: "还有 {0} 处，见源文件",
  editedUnsure: "我在 Gallery 里直接改过一些字，但这段时间的历史版本没有留全，说不准改了哪些，没有列出。改之前先读源文件现在的样子，不要按你手上的旧内容改回去。",
  colon: "：",
  // An element's or an area's note (W5).
  element: "元素：{0}",
  area: "区域：{0}里的一块（从左边 {1}、上边 {2} 起，宽 {3}、高 {4}）",
  pagePath: "（页面上的路径 {0}）",
  sourceLine: "源文件第 {0} 行",
  comma: "，",
  and: "、",
  elementWords: "文字开头",
  elementMoved: "（这个元素的字改过，按文字核对）",
  elementReaddressed: "（页面脚本改过它的地址，按其他属性核对）",
  elementUnread: "没有在源文件里核对这个元素（页面上同类的元素太多、文件超过 2 MB、不是 UTF-8 或太费时），按选择器和文字找",
  elementAmbiguous: "源文件里有 {0} 个一样的元素，分不清是哪一个（没有行号，按选择器和文字找）",
  elementDynamic: "这个元素是页面脚本生成的，源文件里没有（按选择器和文字找）",
  elementGone: "源文件改过，里面找不到这个元素了",
  scripted: "其中{0}是页面脚本写的，源文件里没有",
  ...Object.fromEntries(Object.entries(WEB_ELEMENT_KINDS).map(([kind, word]) => [`kind:${kind}`, word])),
};

/** An element's path as 复制批注 says it (W5): "body › section[2] › p[1]". */
export const webPathWords = (path) => ["body", ...(Array.isArray(path) ? path : []).map(([tag, index]) => `${tag}[${index + 1}]`)].join(" › ");
const percent = (value) => `${Math.round(value * 100)}%`;
/** What an element's or an area's note is, in words (W5): its kind, its selector, the path it was at on the page. */
function elementSaid(item, w) {
  const element = item.element ?? {};
  const named = `${w[`kind:${element.kind}`] ?? WEB_ELEMENT_KINDS[element.kind] ?? WEB_ELEMENT_KINDS.element}${element.selector ? ` \`${element.selector}\`` : ""}`;
  const path = Array.isArray(item.path) && item.path.length ? fill(w.pagePath, webPathWords(item.path)) : "";
  if (item.target === "area" && item.area) return fill(w.area, `${named}${path}`, percent(item.area.x), percent(item.area.y), percent(item.area.w), percent(item.area.h));
  return fill(w.element, `${named}${path}`);
}

const fill = (text, ...values) => text.replace(/\{(\d+)\}/g, (whole, index) => (index < values.length ? String(values[index]) : whole));

/**
 * 复制批注's Markdown of a plain page for a local Agent: a line saying what it is, the page's title and file, then each note:
 * where it is in the file (its line, which of the places the file has the same words at and that the words were edited where so,
 * or why it has none: of several places it cannot tell which, W2), the quote, the words around it where it has no line, is one
 * of several or was edited, and the suggestion, with what the reader added as they sent it back (W6: `again`). Before the
 * notes, the words the reader changed in Gallery since the notes were last copied (W6, D10: `edited`, [{ line, before, after }]:
 * the Agent is not to change them back; `editedMore` how many more), none: no such part; `editedUnsure` (the versions between
 * not all kept, W7b's review) that part says so in their place. data: { title, path, items: [{ quote, prefix, suffix, line, state,
 * count, occurrence, of, text, again? }], edited?, editedMore?, editedUnsure? }.
 * @param {{ title: string, path: string, items: any[], edited?: { line: number, before: string, after: string }[], editedMore?: number, editedUnsure?: boolean }} data
 * @param {Record<string, string>} [words]
 */
export function webNotesMarkdown({ title, path, items, edited = [], editedMore = 0, editedUnsure = false }, words = WEB_MARKDOWN_WORDS) {
  const w = { ...WEB_MARKDOWN_WORDS, ...words };
  const head = items.length === 1 && w.headOne ? w.headOne : fill(w.head, items.length);
  // The suggestion and what the reader added as they sent it back.
  const said = (item) => {
    const told = String(item.text ?? "").replace(/\r\n?/g, "\n").split("\n").map((line) => line.trim()).filter(Boolean);
    lines.push("", `${w.suggestion}${w.colon}${told[0] ?? ""}`);
    for (const line of told.slice(1)) lines.push("", line);
    const added = String(item.again ?? "").replace(/\r\n?/g, "\n").split("\n").map((line) => line.trim()).filter(Boolean);
    if (added.length > 0) lines.push("", `${w.again}${w.colon}${added[0]}`, ...added.slice(1).flatMap((line) => ["", line]));
  };
  const lines = [head, "", `- ${w.page}${w.colon}${title}`, `- ${w.source}${w.colon}${path}`];
  if (editedUnsure && edited.length === 0) lines.push("", `## ${w.edited}`, "", w.editedUnsure);
  else if (edited.length > 0) {
    lines.push("", `## ${w.edited}`, "");
    for (const edit of edited) lines.push(`- ${fill(w.editedLine, edit.line, oneLine(edit.before), oneLine(edit.after))}`);
    if (editedMore > 0) lines.push(`- ${fill(w.editedMore, editedMore)}`);
  }
  items.forEach((item, index) => {
    if (item.target === "element" || item.target === "area") {
      // An element's or an area's (W5): what it is and where on the page, its line, the words it starts with, a script's among them.
      const line = item.line ? `${fill(w.sourceLine, item.line)}${item.state === "moved" ? (item.readdressed ? w.elementReaddressed : w.elementMoved) : ""}` : "";
      lines.push("", `## ${index + 1}. ${elementSaid(item, w)}${line ? `${w.comma}${line}` : ""}`);
      const body = [];
      if (item.id) body.push(`${w.noteId}${w.colon}${item.id}`);
      if (!item.line) body.push(item.state === "ambiguous" ? fill(w.elementAmbiguous, item.count ?? 2) : item.state === "gone" ? w.elementGone : item.state === "unread" ? w.elementUnread : w.elementDynamic);
      if (item.quote) body.push(`> ${w.elementWords}${w.colon}${oneLine(item.quote)}${item.more ? "…" : ""}`);
      if (Array.isArray(item.scripted) && item.scripted.length) body.push(fill(w.scripted, item.scripted.map((each) => `「${each}」`).join(w.and)));
      for (const each of body) lines.push("", each);
      said(item);
      return;
    }
    const several = item.line && item.of > 1 && Number.isInteger(item.occurrence);
    const moved = item.line && item.state === "moved";
    const where = item.line ? `${fill(w.line, item.line)}${several ? fill(w.several, item.of, item.occurrence + 1) : ""}${moved ? w.moved : ""}`
      : item.state === "ambiguous" ? fill(w.ambiguous, item.count ?? 2) : item.state === "gone" ? w.gone : item.state === "unread" ? w.unread : w.dynamic;
    lines.push("", `## ${index + 1}. ${where}`);
    // Its own id, for the Agent's gallery notes done once it acted on it (as a Gallery document's and a Markdown file's say theirs).
    if (item.id) lines.push("", `${w.noteId}${w.colon}${item.id}`);
    lines.push("");
    for (const line of String(item.quote ?? "").split("\n")) lines.push(`> ${line}`);
    if ((!item.line || several || moved) && (item.prefix || item.suffix)) lines.push("", `${w.context}${w.colon}…${item.prefix ?? ""}【${String(item.quote ?? "").replace(/\n/g, " ")}】${item.suffix ?? ""}…`);
    said(item);
  });
  return `${lines.join("\n")}\n`;
}

const oneLine = (text) => String(text ?? "").replace(/\s+/g, " ");
