import { LOCATE_LIMITS, webMark } from "../../shared/web-locate.mjs";
import { TEXT_SKIPPED } from "../../shared/web-notes.mjs";

// Whether the element the kernel found a selection's words in, in the file, is the very one the reader selected them in, in the
// page (W3's review; docs/folders.md "Words changed where they
// stand"). The kernel (../../shared/web-locate.mjs locateText) tells places of the same words apart by their context and by the
// hint's `occurrence` and `path`, all of them where the words are, none what the element is: a page whose script puts another
// element of the same words in one's place (sorts a list of 点击下载 links by price, turns a carousel round, puts a featured
// card's button in the hero's) leaves the words, their context and the path as they were, the element another. So where the file
// has the words at another place too, the place found is taken only where nothing says the element shown there is that other
// one. Each other place, the elements round its words and round this one's, level by level from the words' own up (to where the
// two meet: a level past that holds both, and no element is put in a place inside itself):
//   - a level where the two are alike all through in the file (tag, every attribute, `style` too, every word and element, those
//     of a <script>, an <iframe>, a <select> or a <template> too; comments aside: parse5's trees compared, no bound) tells
//     nothing, nor needs to: either moved into the other's place shows the same;
//   - the first level where they differ says it: the frame's mark of the element shown there (`hint.marks`, webMark's: taken as
//     the selection was made, the words' own element first) is this one's all through (its digest, where the other's is another),
//     or it has of the attributes the two differ in this one's (at least one; past `style`, its `style` not asked: scripts move
//     it about) and none of the other's. That element is this one's, so none of the other's chain was put in its place at that
//     level or any round it, and those below it are alike: taken. A level that does not say it may still show it: the other's
//     element there in this one's place would make the context round the selection agree less with what the frame said than
//     this one's does (one side less, the other no more); then the next level up is asked. A level neither says nor shows: it
//     cannot tell;
//   - alike at every level (three <li>待定</li>): either is the one selected, but only as the frame shows them as the file has
//     them (each level's digest the file's, else its features): a script that marked each by its place (a data-os each) and then
//     moved them makes alike ones differ on the page, and which one a mark was given to the file cannot say;
//   - two texts of one element (the path the same, a script having moved an element from between them, say): the other text in
//     this one's place would show (as above), else the frame said which of the element's texts the selection is in (`hint.text`)
//     and it is this one.
// Anything else cannot tell: the caller says the words are at several places it cannot tell apart (改字 refused, a note
// `ambiguous`), never the first. What no mark can tell stays (docs/folders.md): elements alike all through that a script turns
// round or moves among places alike all through (a reload shows the words at the place the script then puts that element), and
// a script that gives a moved element the very attributes of the one whose place it took (ids numbered again by place).

const SKIP = Object.freeze(Object.fromEntries(TEXT_SKIPPED.map((name) => [name, 1])));
/** parse5's tree as webMark reads it, as the frame reads its DOM (tags and attribute names lowercased; a prefixed one "xlink:href"). */
export const TREE_READ = Object.freeze({
  tag: (node) => (node && typeof node.tagName === "string" ? node.tagName.toLowerCase() : null),
  text: (node) => (node && node.nodeName === "#text" ? node.value : null),
  attributes: (node) => (node.attrs ?? []).map((attr) => [(attr.prefix ? `${attr.prefix}:${attr.name}` : attr.name).toLowerCase(), attr.value]),
  children: (node) => node.childNodes ?? [],
});
// The same, its `style` none (an element's features but its style's).
const PLAIN_READ = Object.freeze({ ...TREE_READ, attributes: (node) => TREE_READ.attributes(node).filter(([name]) => name !== "style") });
const squash = (value) => String(value ?? "").replace(/[\s​﻿]+/g, "");

/** The first index of the sorted `list` whose value is at least `value` (list.length: none). */
function firstAtLeast(list, value) {
  let low = 0;
  let high = list.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (list[middle] < value) low = middle + 1;
    else high = middle;
  }
  return low;
}

const fnv = (hash, value) => {
  let h = hash;
  for (let index = 0; index < value.length; index++) {
    h ^= value.charCodeAt(index);
    h = Math.imul(h, 16777619);
  }
  return h;
};
// What an element holds that its likeness counts: its texts and elements in order, a <template>'s content after them (no comment).
const heldOf = (node) => {
  const out = [];
  for (const child of node.childNodes ?? []) if (child.nodeName === "#text" || typeof child.tagName === "string") out.push(child);
  for (const child of node.content?.childNodes ?? []) if (child.nodeName === "#text" || typeof child.tagName === "string") out.push(child);
  return out;
};
// An element's own attributes, every one (`style` too), each one string, sorted.
const attributesOf = (node) => (node.attrs ?? []).map((attr) => `${attr.namespace ?? ""}\u0001${attr.prefix ?? ""}\u0001${attr.name}\u0001${attr.value}`).sort();

// The readings' memos (one reading of a file serves all a sourcePlaces' anchors): an element's hash all through, its digest, its
// features with its style and without.
const memos = new WeakMap();
function memoOf(words) {
  let memo = memos.get(words);
  if (!memo) memos.set(words, (memo = { whole: new Map(), digests: new Map(), features: new Map(), plain: new Map() }));
  return memo;
}

// A hash of all an element holds (as heldOf and attributesOf read it), each element of it once a reading.
function wholeOf(root, whole) {
  if (whole.has(root)) return whole.get(root);
  const stack = [root];
  while (stack.length) {
    const node = stack[stack.length - 1];
    if (whole.has(node)) {
      stack.pop();
      continue;
    }
    const held = heldOf(node);
    let ready = true;
    for (const child of held) {
      if (typeof child.tagName === "string" && !whole.has(child)) {
        ready = false;
        stack.push(child);
      }
    }
    if (!ready) continue;
    stack.pop();
    let h = fnv(0x811c9dc5, `\u0001${node.namespaceURI ?? ""}\u0001${node.tagName}`);
    for (const attribute of attributesOf(node)) h = fnv(fnv(h, "\u0004"), attribute);
    for (const child of held) h = child.nodeName === "#text" ? fnv(fnv(h, "\u0002"), child.value) : fnv(h, `\u0003${whole.get(child)}`);
    whole.set(node, h >>> 0);
  }
  return whole.get(root);
}

// Whether two elements of the file are alike all through (their hashes first; alike, then each node of them compared).
function alikeAll(one, other, whole) {
  if (one === other) return true;
  if (wholeOf(one, whole) !== wholeOf(other, whole)) return false;
  const stack = [[one, other]];
  while (stack.length) {
    const [a, b] = stack.pop();
    if (a.nodeName === "#text" || b.nodeName === "#text") {
      if (a.nodeName !== b.nodeName || a.value !== b.value) return false;
      continue;
    }
    if (a.tagName !== b.tagName || a.namespaceURI !== b.namespaceURI) return false;
    const ours = attributesOf(a);
    const theirs = attributesOf(b);
    if (ours.length !== theirs.length || ours.some((value, index) => value !== theirs[index])) return false;
    const heldA = heldOf(a);
    const heldB = heldOf(b);
    if (heldA.length !== heldB.length) return false;
    for (let index = 0; index < heldA.length; index++) stack.push([heldA[index], heldB[index]]);
  }
  return true;
}

/**
 * Whether the element of `found` ({ start, end }: the kernel's place of `anchor`'s words, found as they are, in `reading.words`'
 * text) is the one the frame said the selection is in, as far as anything tells (above): true, or false (it cannot tell).
 * `reading`: { words (./notes.mjs wordsOf of the file's parse), glyphs (webGlyphs of its text), nodeAt(index) (the entry of
 * words.nodes whose text holds place `index`) }; `anchor`: { quote, prefix, suffix, hint? } as the frame said them.
 */
export function sameElement(reading, anchor, found) {
  const { words, glyphs, nodeAt } = reading;
  const hay = glyphs.hay;
  const needle = squash(anchor?.quote);
  const m = needle.length;
  const own = firstAtLeast(glyphs.at, found.start);
  if (!m || hay.slice(own, own + m) !== needle) return false;
  const hits = [];
  for (let at = hay.indexOf(needle); at >= 0; at = hay.indexOf(needle, at + 1)) {
    if (hits.length >= LOCATE_LIMITS.hits) return false;
    hits.push(at);
  }
  if (hits.length < 2) return true;
  const memo = memoOf(words);
  // An element's chain: it and those round it up to the body, its own first.
  const chainOf = (index) => {
    const chain = [];
    for (let node = nodeAt(index)?.node.parentNode; node && typeof node.tagName === "string"; node = node.parentNode) {
      const name = node.tagName.toLowerCase();
      if (name === "body" || name === "html") break;
      chain.push(node);
    }
    return chain;
  };
  const mine = chainOf(found.start);
  const ownText = nodeAt(found.start)?.node;
  // Which of its element's texts a text is.
  const textIndex = (node) => {
    let index = 0;
    for (const child of node.parentNode?.childNodes ?? []) {
      if (child === node) return index;
      if (child.nodeName === "#text") index++;
    }
    return -1;
  };
  const toldText = Number.isSafeInteger(anchor.hint?.text) ? anchor.hint.text : null;
  const levelOf = new Map(mine.map((element, index) => [element, index]));
  // The places of the glyphs an element's words take ([from, to) of `hay`), or null for none.
  let order = null;
  const ranges = new Map();
  const edge = (element, last) => {
    const stack = [element];
    while (stack.length) {
      const node = stack.pop();
      if (node.nodeName === "#text") {
        if (order.has(node)) return order.get(node);
        continue;
      }
      if (typeof node.tagName !== "string" || (node !== element && SKIP[node.tagName.toLowerCase()])) continue;
      const children = node.childNodes ?? [];
      if (last) for (let index = 0; index < children.length; index++) stack.push(children[index]);
      else for (let index = children.length - 1; index >= 0; index--) stack.push(children[index]);
    }
    return -1;
  };
  const rangeOf = (element) => {
    if (ranges.has(element)) return ranges.get(element);
    order ??= new Map(words.nodes.map((entry, index) => [entry.node, index]));
    const first = element.nodeName === "#text" ? order.get(element) ?? -1 : edge(element, false);
    const last = element.nodeName === "#text" ? first : edge(element, true);
    let range = null;
    if (first >= 0 && last >= first) {
      const end = words.nodes[last].start + words.nodes[last].node.value.length;
      range = [firstAtLeast(glyphs.at, words.nodes[first].start), firstAtLeast(glyphs.at, end)];
    }
    ranges.set(element, range);
    return range;
  };
  // How far the selection's context (as the frame said it, white space out) agrees with the glyphs of `pieces` ([from, to) of
  // `hay`), read away from the words: leftwards for the prefix (the last piece's first), rightwards for the suffix.
  const before = squash(anchor.prefix);
  const after = squash(anchor.suffix);
  const leftOf = (pieces) => {
    let agreed = 0;
    for (const [from, to] of pieces) {
      for (let index = to - 1; index >= from; index--) {
        if (agreed >= before.length || before.charAt(before.length - 1 - agreed) !== hay.charAt(index)) return agreed;
        agreed++;
      }
    }
    return agreed;
  };
  const rightOf = (pieces) => {
    let agreed = 0;
    for (const [from, to] of pieces) {
      for (let index = from; index < to; index++) {
        if (agreed >= after.length || after.charAt(agreed) !== hay.charAt(index)) return agreed;
        agreed++;
      }
    }
    return agreed;
  };
  const left = leftOf([[0, own]]);
  const right = rightOf([[own + m, hay.length]]);
  // An element's mark (webMark's, as the frame's are made), its digest only where asked; its features without its style.
  const featuresOf = (element) => {
    if (!memo.features.has(element)) memo.features.set(element, webMark(element, TREE_READ, SKIP, false)[1]);
    return memo.features.get(element);
  };
  const plainOf = (element) => {
    if (!memo.plain.has(element)) memo.plain.set(element, webMark(element, PLAIN_READ, SKIP, false)[1]);
    return memo.plain.get(element);
  };
  const digestOf = (element) => {
    if (!memo.digests.has(element)) memo.digests.set(element, webMark(element, TREE_READ, SKIP, true)[0]);
    return memo.digests.get(element);
  };
  const marks = Array.isArray(anchor.hint?.marks) ? anchor.hint.marks : [];
  // Whether the frame's mark at `level` says the element shown there is this place's `element`, not the other's `other` (the
  // first level where the two differ in the file).
  const says = (level, element, other) => {
    const seen = marks[level];
    if (!seen) return false;
    const digest = digestOf(element);
    if (seen[0] !== null && seen[0] === digest && digest !== digestOf(other)) return true;
    const ours = featuresOf(element);
    const theirs = featuresOf(other);
    if (!seen[1] || !ours || !theirs) return false;
    const shown = new Set(seen[1]);
    const oursSet = new Set(ours);
    const theirsSet = new Set(theirs);
    const onlyOurs = ours.filter((value) => !theirsSet.has(value));
    const onlyTheirs = theirs.filter((value) => !oursSet.has(value));
    if (onlyTheirs.some((value) => shown.has(value))) return false;
    // Of this one's own, those but its style asked (a script may have moved its style about), its style alone where nothing else
    // of its own tells it; at least one of them there.
    const plain = new Set(plainOf(element) ?? []);
    const asked = onlyOurs.some((value) => plain.has(value)) ? onlyOurs.filter((value) => plain.has(value)) : onlyOurs;
    return asked.length > 0 && asked.every((value) => shown.has(value));
  };
  // Whether the frame's mark at `level` says the element shown there is not as the file has `element` (a script changed it).
  const changed = (level, element) => {
    const seen = marks[level];
    if (!seen) return false;
    if (level < LOCATE_LIMITS.digests) {
      if (seen[0] !== digestOf(element)) return true;
      if (seen[0] !== null) return false;
    }
    const ours = featuresOf(element);
    return Boolean(seen[1] && ours && (seen[1].length !== ours.length || seen[1].some((value, index) => value !== ours[index])));
  };
  // Whether two elements at `level` are alike all through in the file (this place's at that level, the other's).
  const alike = new Map();
  const alikeAt = (level, element, other) => {
    const key = `${level}`;
    let known = alike.get(key);
    if (!known) alike.set(key, (known = new Map()));
    if (!known.has(other)) known.set(other, alikeAll(element, other, memo.whole));
    return known.get(other);
  };
  for (const at of hits) {
    if (at === own) continue;
    const theirs = chainOf(glyphs.at[at]);
    // Their common element: the first of theirs that is one of mine (none: the body).
    let ours = mine.length;
    let levels = theirs.length;
    for (let index = 0; index < theirs.length; index++) {
      const level = levelOf.get(theirs[index]);
      if (level !== undefined) {
        ours = level;
        levels = index;
        break;
      }
    }
    // The other's element (or text) in this one's place would show: its context agrees less on one side, not more on the other.
    const shows = (ourBranch, theirBranch) => {
      const mineRange = rangeOf(ourBranch);
      const theirsRange = rangeOf(theirBranch);
      if (!mineRange || !theirsRange) return false;
      const swappedLeft = leftOf([[theirsRange[0], at], [0, mineRange[0]]]);
      const swappedRight = rightOf([[at + m, theirsRange[1]], [mineRange[1], hay.length]]);
      return swappedLeft <= left && swappedRight <= right && (swappedLeft < left || swappedRight < right);
    };
    // Two texts of one element: the other in this one's place would show, else the frame said this one.
    if (ours === 0 && levels === 0) {
      const theirText = nodeAt(glyphs.at[at])?.node;
      if (!theirText || !ownText || theirText === ownText || shows(ownText, theirText)) continue;
      if (toldText === null || toldText !== textIndex(ownText)) return false;
      continue;
    }
    // The levels at which an element of theirs could stand in this one's place: each of theirs below where the two meet (one
    // round both, or round this one, holds this one's: never put inside itself), none past the body.
    const top = Math.min(levels, mine.length);
    let alikeThrough = true;
    let told = false;
    for (let level = 0; level < top && !told; level++) {
      if (alikeAt(level, mine[level], theirs[level])) continue;
      alikeThrough = false;
      if (says(level, mine[level], theirs[level])) told = true;
      else if (!shows(mine[level], theirs[level])) return false;
    }
    // Alike all through: as the frame shows them, as the file has them.
    if (alikeThrough) for (let level = 0; level < top; level++) if (changed(level, mine[level])) return false;
  }
  return true;
}
