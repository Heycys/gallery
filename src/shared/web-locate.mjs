// Where a plain page's words are, one kernel for all who ask (docs/folders.md
// "Notes on a plain page"): a 批注's anchor found again in the page as it stands (the frame's script:
// src/server/web-notes-frame.mjs) and in the file as it is written (src/formats/web-html/notes.mjs sourcePlaces: the line an
// Agent is told), and the hint of where a selection is, taken as a note is made. Pure: no DOM, no Node. Every function here is
// self-contained (no name outside it but webAlign, which the frame carries beside locateText), so that the frame's script
// carries them as written (their source text put in the page): tests/unit/web-locate.mjs runs them so made.
//
// The first rule: a place said is never wrong. Where the words could be at several places and nothing tells which, the answer is
// that it cannot tell (`ambiguous`, the places listed), never the first; where none is plausible, `lost`. A note is never
// deleted or changed for it: the state is worked out each time, never kept as the note's.
//
//   found      one place: the words as they are, the one place they are, or the one whose context agrees most (and, where the
//              words were at several places as the note was made, agrees on both sides and more than any other place did then,
//              and no other place above that agrees further on either side), or the one the hint names
//   moved      the words not as they are: edited, found by alignment (webAlign) standing where they stood (the words around them
//              still beside them), one such place; a quote under 10 characters is never looked for so
//   ambiguous  several places equally plausible: as far as their context agrees, or one agreeing further before and another
//              further after, or one that cannot be told from another that was there; `count` of them, the first 20 in page
//              order; a page of more than 5000 places of the words is said so too
//   lost       none
//
// The hint (`anchor.hint`, taken by webHint as the note is made, the element's path by the caller): `of` how many places the
// words were at then, `rival` how much the context of the best other place agreed with the note's (-1: none), `reach` how much
// the context of another place could agree once what stood between it and the note's own were deleted (it slides into the
// place: the note's own deleted with the stretch, the other is left with the note's context on that side and its own on the
// other: -1, none could so on both sides at least 3 characters): on a page the hint was not taken on, a place is found only
// agreeing more than both, or wholly on both sides (as the note's own did: the page reads there as it read). `occurrence`
// (which of them it was) and `path` (its element's path from the body), given only where the page asked is the one the hint
// was taken on (its version), tell apart places whose context is the same: only when the page has as many places as then, the
// one named has its context whole, and its element is at the path (options.hintAt).

/**
 * The bounds the functions below keep (written into each, as the frame carries them alone). `marks`, `digests`, `features`,
 * `nodes`, `chars`: webMark's (the levels of a hint's marks, as many as a path's steps; the first of them that carry a digest;
 * the hashes of one element's tag and attributes; what one digest reads).
 */
export const LOCATE_LIMITS = Object.freeze({ hits: 5000, candidates: 20, short: 10, kept: 3, cells: 8_000_000, path: 64, marks: 64, digests: 16, features: 24, nodes: 2000, chars: 100_000 });

/**
 * ./annotations.mjs alignQuote, self-contained (its EXTRA written in): the stretch of `hay` (squashed) that keeps the most of
 * `needle`'s characters in their order, each character of the stretch that is not one of them costing 0.1: { start, end, kept }
 * or null. tests/unit/web-locate.mjs holds the two to the same answers.
 */
export function webAlign(needle, hay) {
  var m = needle.length;
  var n = hay.length;
  if (m === 0 || n === 0) return null;
  var score = new Float64Array(m + 1);
  var kept = new Int32Array(m + 1);
  var from = new Int32Array(m + 1);
  var nextScore = new Float64Array(m + 1);
  var nextKept = new Int32Array(m + 1);
  var nextFrom = new Int32Array(m + 1);
  var swap;
  var best = null;
  for (var j = 1; j <= n; j++) {
    var char = hay[j - 1];
    nextScore[0] = 0;
    nextKept[0] = 0;
    nextFrom[0] = j;
    for (var i = 1; i <= m; i++) {
      var s = nextScore[i - 1];
      var k = nextKept[i - 1];
      var f = nextFrom[i - 1];
      if (kept[i] > 0) {
        var extra = score[i] - 0.1;
        if (extra > s || (extra === s && from[i] > f)) { s = extra; k = kept[i]; f = from[i]; }
      }
      if (needle[i - 1] === char) {
        var start = kept[i - 1] > 0 ? from[i - 1] : j - 1;
        var both = score[i - 1] + 1;
        if (both > s || (both === s && start > f)) { s = both; k = kept[i - 1] + 1; f = start; }
      }
      nextScore[i] = s;
      nextKept[i] = k;
      nextFrom[i] = f;
    }
    if (nextKept[m] > 0 && (!best || nextScore[m] > best.score || (nextScore[m] === best.score && j - nextFrom[m] < best.end - best.start))) {
      best = { score: nextScore[m], kept: nextKept[m], start: nextFrom[m], end: j };
    }
    swap = score; score = nextScore; nextScore = swap;
    swap = kept; kept = nextKept; nextKept = swap;
    swap = from; from = nextFrom; nextFrom = swap;
  }
  return best && { start: best.start, end: best.end, kept: best.kept };
}

/**
 * Where an anchor's words are in a text (`glyphs`: webGlyphs of it, ./web-notes.mjs), by the rules above. anchor: { quote,
 * prefix, suffix, hint? }; options: { fuzzy (look for the words edited), hintAt(start, end) (true where the element of the
 * words at those places of `glyphs.hay` is at the hint's path), budget ({ cells }: what alignment may still cost, shared by the
 * anchors of one look) }. Returns { state, start, end, count, by, occurrence, of, candidates: [{ start, end }] } (places of the
 * text; start and end those of the place found or moved; by "only", "context", "hint" or "fuzzy"; occurrence and of, for one
 * found as it is, which of how many places of the words it is).
 */
export function locateText(glyphs, anchor, options) {
  var opts = options || {};
  var squash = function (value) { return String(value == null ? "" : value).replace(/[\s​﻿]+/g, ""); };
  var lost = { state: "lost", count: 0, candidates: [] };
  var hay = glyphs && typeof glyphs.hay === "string" ? glyphs.hay : "";
  var needle = squash(anchor && anchor.quote);
  if (!needle || !hay) return lost;
  var m = needle.length;
  var before = squash(anchor.prefix);
  var after = squash(anchor.suffix);
  var hint = anchor.hint && typeof anchor.hint === "object" ? anchor.hint : null;
  var floor = hint && typeof hint.rival === "number" ? hint.rival : -1;
  var here = Boolean(hint && typeof hint.occurrence === "number" && hint.occurrence >= 0);
  var reach = !here && hint && typeof hint.reach === "number" ? hint.reach : -1;
  var full = before.length + after.length;
  // Whether a place whose context agrees so far (left and right) is above what another place did then or could by sliding.
  var above = function (agree) { return agree > floor && (agree > reach || agree === full); };
  var span = function (a, b) { return { start: glyphs.at[a], end: glyphs.at[b - 1] + 1 }; };
  var leftAt = function (at) { var n = 0; while (n < before.length && n < at && before.charAt(before.length - 1 - n) === hay.charAt(at - 1 - n)) n++; return n; };
  var rightAt = function (end) { var n = 0; while (n < after.length && end + n < hay.length && after.charAt(n) === hay.charAt(end + n)) n++; return n; };
  var one = function (state, place, by, hits) {
    var where = span(place.at, place.end);
    var answer = { state: state, start: where.start, end: where.end, count: 1, by: by, candidates: [where] };
    if (hits) { answer.occurrence = hits.indexOf(place); answer.of = hits.length; }
    return answer;
  };
  var several = function (list) {
    var sorted = list.slice().sort(function (a, b) { return a.at - b.at; });
    return { state: "ambiguous", count: list.length, candidates: sorted.slice(0, 20).map(function (place) { return span(place.at, place.end); }) };
  };
  // Every place of the words as they are (white space aside), with how far its context agrees on each side.
  var hits = [];
  var capped = false;
  for (var at = hay.indexOf(needle); at >= 0; at = hay.indexOf(needle, at + 1)) {
    if (hits.length >= 5000) { capped = true; break; }
    hits.push({ at: at, end: at + m, left: leftAt(at), right: rightAt(at + m) });
  }
  if (capped) return several(hits);
  var strict = hits.length > 1 || Boolean(hint && hint.of > 1);
  var whole = function (place) { return place.left === before.length && place.right === after.length; };
  var sides = function (left, right) { return !strict || (left >= Math.min(3, before.length) && right >= Math.min(3, after.length)); };
  // 1. The hint, where it was taken on this page: as many places as then, the one it names whole, at its element's path.
  if (here && hint.of === hits.length && hint.occurrence < hits.length) {
    var named = hits[hint.occurrence];
    if (whole(named) && (!hint.path || (typeof opts.hintAt === "function" && opts.hintAt(named.at, named.end) === true))) return one("found", named, "hint", hits);
  }
  // 2. By the context: the places that agree on both sides (where the words were at several), more than any other did then.
  var fit = [];
  var top = -1;
  var leaning = [];
  for (var i = 0; i < hits.length; i++) {
    var place = hits[i];
    var agree = place.left + place.right;
    if (!above(agree)) continue;
    // One side whole enough, the other not: the note's own with that side edited, maybe; it is no answer, but where it agrees
    // further than the best on a side, it could be either.
    if (!sides(place.left, place.right)) { leaning.push(place); continue; }
    // Words found once, short, whose context agrees nowhere where they had some: gone, not moved (webMatch's rule).
    if (!strict && agree === 0 && (before || after) && m < 10) continue;
    fit.push(place);
    if (agree > top) top = agree;
  }
  if (fit.length) {
    var best = fit.filter(function (place) { return place.left + place.right === top; });
    if (best.length > 1) return several(best);
    // One best, unless another place above the bar agrees further on either side (the evidence split: the note's own with
    // that side edited, maybe). The note's own as it was agrees wholly on both: never beaten so.
    var winner = best[0];
    var beaten = fit.concat(leaning).filter(function (place) { return place !== winner && (place.left > winner.left || place.right > winner.right); });
    if (beaten.length) return several([winner].concat(beaten));
    return one("found", winner, hits.length === 1 ? "only" : "context", hits);
  }
  // 3. Two places alike as it was made (another's context as whole as its own), the hint not telling them apart here.
  if (hint && floor >= before.length + after.length) {
    var alike = hits.filter(whole);
    if (alike.length) return several(alike);
  }
  // 4. The words edited: a stretch keeping at least half of them in their order, no longer than one and a half times them,
  // standing where they stood (the prefix's last 3 characters before it and the suffix's first 3 after it, room between for
  // words that replaced their first or last ones; the page's edge where the anchor had nothing on that side).
  if (opts.fuzzy && m >= 10) {
    var budget = opts.budget && typeof opts.budget.cells === "number" ? opts.budget : { cells: 8000000 };
    var slack = Math.ceil(m / 2);
    var longest = Math.floor(m * 1.5);
    var tail = before.slice(-3);
    var head = after.slice(0, 3);
    // Where a stretch starting after `from`'s tail stands: how far its context agrees on each side, or null.
    var besides = function (a, b) {
      var left = -1;
      var right = -1;
      if (!tail) left = a <= slack ? 0 : -1;
      else for (var e = a; e >= Math.max(tail.length, a - slack); e--) if (hay.slice(e - tail.length, e) === tail) { left = leftAt(e); break; }
      if (left < 0) return null;
      if (!head) right = hay.length - b <= slack ? 0 : -1;
      else for (var s = b; s <= Math.min(hay.length - head.length, b + slack); s++) if (hay.slice(s, s + head.length) === head) { right = rightAt(s); break; }
      return right < 0 ? null : { left: left, right: right };
    };
    var starts = [];
    if (tail) for (var t = hay.indexOf(tail); t >= 0 && starts.length < 5000; t = hay.indexOf(tail, t + 1)) starts.push(t + tail.length);
    else starts.push(0);
    var reach = 2 * slack + longest;
    var moved = [];
    var seen = {};
    for (var w = 0; w < starts.length; w++) {
      var from = starts[w];
      var to = Math.min(hay.length, from + reach);
      if (head) { var near = hay.indexOf(head, from); if (near < 0 || near > to) continue; }
      else if (to !== hay.length) continue;
      budget.cells -= m * (to - from);
      if (budget.cells < 0) return lost;
      var got = webAlign(needle, hay.slice(from, to));
      if (!got || got.kept * 2 < m || got.end - got.start > longest) continue;
      var a = from + got.start;
      var b = from + got.end;
      if (seen[a + ":" + b]) continue;
      seen[a + ":" + b] = true;
      var stands = besides(a, b);
      if (!stands || !sides(stands.left, stands.right) || !above(stands.left + stands.right)) continue;
      moved.push({ at: a, end: b, agree: stands.left + stands.right });
    }
    // Overlapping stretches are one place: the one whose context agrees most.
    moved.sort(function (x, y) { return x.at - y.at; });
    var places = [];
    for (var p = 0; p < moved.length; p++) {
      var last = places[places.length - 1];
      if (last && moved[p].at < last.end) { if (moved[p].agree > last.agree) places[places.length - 1] = moved[p]; continue; }
      places.push(moved[p]);
    }
    if (places.length === 1) return one("moved", places[0], "fuzzy", null);
    if (places.length > 1) return several(places);
  }
  return lost;
}

/**
 * The hint of the words of a text from place `start` (where the reader's selection starts: its first character the first one not
 * white at or after it), as they are made a note's: `quote`, and `prefix` and `suffix` as the note keeps them (tidied, CONTEXT
 * each side: webAround). { occurrence, of, rival, reach } (above), or null where the words are not there or at more than 5000
 * places. Self-contained.
 */
export function webHint(glyphs, start, quote, prefix, suffix) {
  var squash = function (value) { return String(value == null ? "" : value).replace(/[\s​﻿]+/g, ""); };
  var hay = glyphs && typeof glyphs.hay === "string" ? glyphs.hay : "";
  var places = glyphs && glyphs.at;
  var needle = squash(quote);
  if (!needle || !hay || !places) return null;
  var before = squash(prefix);
  var after = squash(suffix);
  var low = 0;
  var high = places.length;
  while (low < high) { var middle = (low + high) >> 1; if (places[middle] < start) low = middle + 1; else high = middle; }
  var own = low;
  if (hay.substr(own, needle.length) !== needle) return null;
  var hits = [];
  for (var at = hay.indexOf(needle); at >= 0; at = hay.indexOf(needle, at + 1)) {
    if (hits.length >= 5000) return null;
    hits.push(at);
  }
  var occurrence = hits.indexOf(own);
  if (occurrence < 0) return null;
  var rival = -1;
  var reach = -1;
  for (var i = 0; i < hits.length; i++) {
    var other = hits[i];
    if (other === own) continue;
    var left = 0;
    while (left < before.length && left < other && before.charAt(before.length - 1 - left) === hay.charAt(other - 1 - left)) left++;
    var end = other + needle.length;
    var right = 0;
    while (right < after.length && end + right < hay.length && after.charAt(right) === hay.charAt(end + right)) right++;
    if (left + right > rival) rival = left + right;
    // Slid into the note's place: one after it keeps its own right side and takes the note's left, one before the other way.
    if (other > own && right >= Math.min(3, after.length) && before.length + right > reach) reach = before.length + right;
    if (other < own && left >= Math.min(3, before.length) && left + after.length > reach) reach = left + after.length;
  }
  return { occurrence: occurrence, of: hits.length, rival: rival, reach: reach };
}

/**
 * The context a note keeps of the words from `start` to `end` of a text: the 32 characters before and after them once their white
 * space is tidied (runs as one space, the ends trimmed, zero-width characters out), as cleanSelect and webExcerpt of
 * ./web-notes.mjs cut them: { prefix, suffix }. Self-contained.
 */
export function webAround(text, start, end) {
  var tidy = function (value) { return String(value == null ? "" : value).replace(/[​﻿]/g, "").replace(/\s+/g, " ").trim(); };
  var before = tidy(text.slice(Math.max(0, start - 256), start));
  return { prefix: before.slice(Math.max(0, before.length - 32)), suffix: tidy(text.slice(end, end + 256)).slice(0, 32) };
}

/**
 * An element's path from the page's body (`element` a DOM element; its tag's local name and how many of its earlier siblings have
 * that tag, outermost first): [[tag, index]…], [] for the body itself, or null past 64 steps or for a tag of no plain name.
 * Self-contained (the frame's).
 */
export function webElementPath(element) {
  var steps = [];
  for (var node = element; node && node.nodeType === 1; node = node.parentElement) {
    var name = String(node.localName || "").toLowerCase();
    if (name === "body" || name === "html") break;
    if (!/^[a-z][a-z0-9._-]{0,63}$/.test(name)) return null;
    var index = 0;
    for (var sibling = node.previousElementSibling; sibling; sibling = sibling.previousElementSibling) if (String(sibling.localName || "").toLowerCase() === name) index++;
    steps.push([name, index]);
    if (steps.length > 64) return null;
  }
  return steps.reverse();
}

/** Whether two element paths ([[tag, index]…]) are the same. Self-contained. */
export function samePath(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  for (var i = 0; i < a.length; i++) if (!a[i] || !b[i] || a[i][0] !== b[i][0] || a[i][1] !== b[i][1]) return false;
  return true;
}

/**
 * What an element is, beside where it is (W3's review: a path says only where, and a script that put another element of the same
 * words in its place leaves the path as it was): [digest, features]. `features` the sorted hashes (32-bit FNV-1a) of its tag
 * ("t:" and its local name) and its own attributes ("a:" name "=" value, `style` too: the second review, slides told apart by
 * their pictures alone; each word of its class one, "c:" and the word), null past 24; `digest` one hash of all it holds (its
 * tags, attributes but `style` (scripts move it about) and words in order, those of the elements of `skip` too: an <iframe>'s
 * address, a <select>'s options, a <textarea>'s words; comments none, a <script>'s or a <style>'s tag and attributes alone, a
 * <template> or <noscript> none: a browser and a parser may read them otherwise), null past 2000 nodes or 100,000 characters, or
 * where `digest` is false. `read` reads a tree,
 * the frame's DOM or the file's parse5 alike: { tag(node) (an element's local name lowercased, else null), text(node) (a text's
 * words, else null), attributes(element) ([[name lowercased, value]…]), children(node) (an array-like) }; `skip` an object whose
 * keys are tags. Self-contained (the frame carries it).
 */
export function webMark(element, read, skip, digest) {
  var hash = function (h, value) { for (var i = 0; i < value.length; i++) { h ^= value.charCodeAt(i); h = Math.imul(h, 16777619); } return h; };
  var has = function (name) { return Object.prototype.hasOwnProperty.call(skip, name); };
  var own = function (node, all) {
    var list = read.attributes(node) || [];
    var out = [];
    for (var i = 0; i < list.length; i++) if (all || list[i][0] !== "style") out.push([String(list[i][0]), String(list[i][1])]);
    return out.sort(function (a, b) { return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0; });
  };
  var tag = read.tag(element);
  if (tag === null) return [null, null];
  var attributes = own(element, true);
  var seen = {};
  var features = [];
  var add = function (value) { var h = hash(0x811c9dc5, value) >>> 0; if (!seen[h]) { seen[h] = true; features.push(h); } };
  add("t:" + tag);
  for (var a = 0; a < attributes.length; a++) {
    if (attributes[a][0] === "class") { var words = attributes[a][1].split(/[\t\n\f\r ]+/); for (var w = 0; w < words.length; w++) if (words[w]) add("c:" + words[w]); }
    else add("a:" + attributes[a][0] + "=" + attributes[a][1]);
  }
  features.sort(function (x, y) { return x - y; });
  var sum = null;
  if (digest !== false) {
    var h = 0x811c9dc5;
    var nodes = 0;
    var chars = 0;
    var stack = [element];
    while (stack.length) {
      var node = stack.pop();
      if (node === 0) { h = hash(h, "\u0003"); continue; }
      if (++nodes > 2000) { h = null; break; }
      var words2 = read.text(node);
      if (words2 !== null) { chars += words2.length; if (chars > 100000) { h = null; break; } h = hash(hash(h, "\u0002"), words2); continue; }
      var name = read.tag(node);
      var skipped = node !== element && name !== null && has(name);
      if (name === null || (skipped && (name === "template" || name === "noscript" || name === "head"))) continue;
      h = hash(hash(h, "\u0001"), name);
      var list = own(node, false);
      for (var b = 0; b < list.length; b++) { chars += list[b][0].length + list[b][1].length; h = hash(hash(hash(h, "\u0004"), list[b][0]), "=" + list[b][1]); }
      if (chars > 100000) { h = null; break; }
      stack.push(0);
      if (skipped && (name === "script" || name === "style")) continue;
      var children = read.children(node) || [];
      for (var c = children.length - 1; c >= 0; c--) stack.push(children[c]);
    }
    if (h !== null) sum = h >>> 0;
  }
  return [sum, features.length > 24 ? null : features];
}

// ---------- elements (W5: 选取, an element's or an area's note) ----------
// An element note keeps what the element is beside where it is (src/shared/web-notes.mjs cleanElement): its tag, the words it
// starts with (webElementWords), a few of its attributes as webAttrValue reads them, and the path. Both sides read them alike: the
// frame (src/server/web-notes-frame.mjs) in the page as it stands, the file's reading (src/formats/web-html/notes.mjs) in its
// parse5 tree; webLeftOver says which of the page's words the file does not have (a script's).

/** The attributes an element note keeps (each at most 120 characters, as webAttrValue reads it). */
export const WEB_ELEMENT_ATTRS = Object.freeze(["id", "role", "aria-label", "alt", "title", "href", "src"]);

/**
 * An attribute's value as an element note keeps it (W5): white space as one, an address's query and fragment none (they can
 * carry a visit's state: a token), a picture's address its file's name alone (`data:` and `blob:` none but that), a link to a
 * place of the page (`#…`) as written; 120 characters at most. Self-contained (the frame's).
 */
export function webAttrValue(name, raw) {
  var value = String(raw == null ? "" : raw).replace(/\s+/g, " ").trim();
  if (name === "href" && value.charAt(0) !== "#") value = value.replace(/[?#][\s\S]*$/, "");
  else if (name === "src") {
    if (/^(data|blob):/i.test(value)) value = value.slice(0, 5).toLowerCase();
    else {
      value = value.replace(/[?#][\s\S]*$/, "");
      value = value.slice(value.lastIndexOf("/") + 1);
    }
  }
  return value.slice(0, 120);
}

/**
 * An element's words as an element note keeps them (W5): its texts in order (none in an element of `skip` within it), white
 * space out (`squashed`, `most` characters at most: `more` whether it holds more) and as one space each (`display`, the same
 * characters with the spaces between). `read` reads a tree as webMark's. At most 20,000 nodes read (`more` past them).
 * Self-contained (the frame's).
 */
export function webElementWords(element, read, skip, most) {
  var has = function (name) { return Object.prototype.hasOwnProperty.call(skip, name); };
  var squashed = "", display = "", space = false, more = false, nodes = 0;
  var stack = [element];
  while (stack.length && !more) {
    var node = stack.pop();
    if (++nodes > 20000) { more = true; break; }
    var text = read.text(node);
    if (text !== null) {
      for (var i = 0; i < text.length; i++) {
        var c = text.charAt(i);
        if (/[\s​﻿]/.test(c)) { if (display) space = true; continue; }
        if (squashed.length >= most) { more = true; break; }
        squashed += c;
        display += (space ? " " : "") + c;
        space = false;
      }
      continue;
    }
    var name = read.tag(node);
    if (name === null || (node !== element && has(name))) continue;
    var children = read.children(node) || [];
    for (var k = children.length - 1; k >= 0; k--) stack.push(children[k]);
  }
  return { squashed: squashed, display: display, more: more };
}

/**
 * Whether `b` is in `a` character by character in order (each of its characters, the first that can be taken each time): the
 * stretches of `a` left over ([[start, end]…]: words of the page's the file does not have), or null where it is not. Self-contained.
 */
export function webLeftOver(a, b) {
  var runs = [], j = 0, start = -1;
  for (var i = 0; i < a.length; i++) {
    if (j < b.length && a.charCodeAt(i) === b.charCodeAt(j)) {
      j++;
      if (start >= 0) { runs.push([start, i]); start = -1; }
    } else if (start < 0) start = i;
  }
  if (j < b.length) return null;
  if (start >= 0) runs.push([start, a.length]);
  return runs;
}

/**
 * How an element's words in the file (`file`: webElementWords') stand to an element note's (`quote`'s squashed words, `more`
 * whether the page's element held more than them), W5: "exact" (the same words; where the page held more, the file's start with
 * them), "partial" (one of the two in the other, in order, each character of the shorter one, and the shorter at least half the
 * longer and 8 characters: a script added or took words; `scripted` the page's stretches the file has not; a shorter one could be
 * in another's by chance, ¥99/月 in ¥299/月), or "none".
 * Self-contained.
 */
export function webWordsRelation(page, more, file) {
  if (more ? file.squashed.indexOf(page) === 0 : !file.more && file.squashed === page) return { relation: "exact", scripted: [] };
  // (The caller reads the file's at least twice the page's words, where the page's are all of its element's: more than that, none.)
  if (!more && file.more) return { relation: "none", scripted: [] };
  var theirs = more ? file.squashed.slice(0, page.length) : file.squashed;
  var shorter = Math.min(page.length, theirs.length), longer = Math.max(page.length, theirs.length);
  if (shorter < 8 || shorter * 2 < longer) return { relation: "none", scripted: [] };
  var left = webLeftOver(page, theirs);
  if (left) {
    var scripted = [];
    for (var i = 0; i < left.length && scripted.length < 3; i++) scripted.push(page.slice(left[i][0], Math.min(left[i][1], left[i][0] + 40)));
    return { relation: "partial", scripted: scripted };
  }
  return webLeftOver(theirs, page) ? { relation: "partial", scripted: [] } : { relation: "none", scripted: [] };
}
