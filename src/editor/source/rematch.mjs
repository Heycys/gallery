import { scan } from "./blocks.mjs";
import { hashOf } from "./html.mjs";
import { likenessOf, pairsOf, wordsOf } from "./locate.mjs";
import { blockIdSpans, unitHash } from "./units.mjs";

// Matching the units of a new version of a document to those of the version before it, for a format whose file holds
// no block ids (a local folder's Markdown: shadow ids; docs/folders.md
// "Shadow ids"): someone else wrote the file (an Agent, Obsidian, an editor, git), and each unit of the new text that is
// one of the old text's keeps that one's id, so that a page open on the old one takes the write in where it stands
// (docs/editor.md "The pull": its units paired by their ids) and its commits find the blocks they name.
//
// In this order, each step on what the steps before left:
//   1. in one box (the page, a list, an item, a quote: the units of one parent unit, the parents paired), the units of
//      one kind and one hash (their source without ids: the same words and markup) in the order both have them: those
//      of a hash one box has as many times as the other, the first with the first, the longest such run of them in
//      order on both sides, and again in each gap between two so paired; a unit paired so pairs what it holds with it;
//   2. in each gap left between two units paired in a box, a unit with one of the other's kind, the same markup but for
//      the units in it (a list one item of which changed: `own`, sure) or words alike (Dice's coefficient of their pairs
//      of characters at least one half: `guessed`, the page's undo steps of its words refused once it shows the file's),
//      each the other's best by a clear margin both ways; what such a pair holds paired again from step 1;
//   3. across boxes, a hash one unit alone has on each side (moved, unchanged), with what it holds;
//   4. any other a new id.
// A tie pairs nothing: of two blocks the same, one of which went, neither keeps its id (no telling which went).

// What the units of a view are, by ordinal: { id, kind, parent (an ordinal, null for none), full (its hash without ids), own
// (its hash without ids and the units in it, its whitespace folded), words } each. `units`: the format's view's units
// [{ type, parent }] by ordinal, `ids` their ids, `text` the view; each found in it by its id.
export function unitFacts(text, { ids, units }) {
  const scanned = scan(text);
  const byId = new Map(scanned.units.filter((unit) => unit.blockId).map((unit) => [unit.blockId, unit]));
  const kids = new Map();
  for (const unit of scanned.units) if (unit.parent !== null) (kids.get(unit.parent) ?? kids.set(unit.parent, []).get(unit.parent)).push(unit);
  return ids.map((id, ordinal) => {
    const unit = byId.get(id);
    const { type: kind = null, parent = null } = units[ordinal] ?? {};
    if (!unit) return { id, kind, parent, full: null, own: null, words: "" };
    const inner = kids.get(unit.id) ?? [];
    const full = unitHash(text, unit);
    return { id, kind, parent, full, own: inner.length ? hashOf(ownSource(text, unit, inner)) : full, words: wordsOf(text.slice(unit.start, unit.end)) };
  });
}

// A unit's source without its ids and the units in it, its whitespace folded (a list's markup alone, an item's words).
function ownSource(text, unit, inner) {
  const cuts = [...blockIdSpans(text, unit.nodes), ...inner.map((each) => ({ start: each.start, end: each.end }))].sort((a, b) => a.start - b.start || b.end - a.end);
  let out = "";
  let at = unit.start;
  for (const cut of cuts) {
    if (cut.end <= at) continue;
    if (cut.start > at) out += text.slice(at, cut.start);
    at = Math.max(at, cut.end);
  }
  return (out + text.slice(at, unit.end)).replace(/\s+/g, " ");
}

const GAP_MOST = 40000; // pairs of units one gap compares by their words at most (step 2): a larger one is new ids

/**
 * The ids of the new version's units (`after`: unitFacts's, their ids not read) taken from those of the version before
 * (`before`: unitFacts's). Returns { ids: [an id or null] by ordinal of `after`, guessed: [ordinals of `after`
 * paired by their words alone], moved: [ordinals paired across boxes] }.
 */
export function rematch(before, after) {
  const pairs = new Map(); // after ordinal -> before ordinal
  const taken = new Set(); // before ordinals paired
  const guessed = new Set();
  const moved = new Set();
  const kidsOf = (list) => {
    const kids = new Map();
    list.forEach((unit, ordinal) => {
      const parent = unit.parent ?? -1;
      (kids.get(parent) ?? kids.set(parent, []).get(parent)).push(ordinal);
    });
    return kids;
  };
  const [kidsBefore, kidsAfter] = [kidsOf(before), kidsOf(after)];
  const keyOf = (unit) => (unit.full === null ? null : `${unit.kind}\u0000${unit.full}`);
  const keysBefore = before.map(keyOf);
  const keysAfter = after.map(keyOf);
  const link = (a, b) => {
    pairs.set(a, b);
    taken.add(b);
  };
  // The same unit, unchanged: what it holds in order too.
  const whole = (a, b) => {
    link(a, b);
    const [mine, theirs] = [kidsAfter.get(a) ?? [], kidsBefore.get(b) ?? []];
    if (mine.length !== theirs.length) return;
    mine.forEach((child, index) => {
      if (!pairs.has(child) && !taken.has(theirs[index])) whole(child, theirs[index]);
    });
  };
  // Words, and their pairs of characters, worked out once a unit.
  const pairsCache = new Map();
  const pairsFor = (side, ordinal, unit) => {
    const key = `${side}${ordinal}`;
    if (!pairsCache.has(key)) pairsCache.set(key, pairsOf(unit.words));
    return pairsCache.get(key);
  };

  const boxes = [[-1, -1]]; // [after parent, before parent]: -1 the page
  while (boxes.length > 0) {
    const [a, b] = boxes.shift();
    const mine = (kidsAfter.get(a) ?? []).filter((ordinal) => !pairs.has(ordinal));
    const theirs = (kidsBefore.get(b) ?? []).filter((ordinal) => !taken.has(ordinal));
    if (mine.length === 0 || theirs.length === 0) continue;
    // 1. Of one hash in order.
    const anchors = inOrder(theirs, mine, (ordinal) => keysBefore[ordinal], (ordinal) => keysAfter[ordinal]);
    for (const [one, other] of anchors) whole(other, one);
    // 2. In each gap, alike.
    for (const [gapBefore, gapAfter] of gapsOf(theirs, mine, anchors)) {
      for (const [one, other, sure] of alike(gapBefore, gapAfter, before, after, pairsFor)) {
        link(other, one);
        if (!sure) guessed.add(other);
        boxes.push([other, one]);
      }
    }
  }

  // 3. Across boxes: a hash one unit alone has on each side, both still unpaired (outer units first: before inner ones).
  const counted = (keys) => {
    const counts = new Map();
    keys.forEach((key, ordinal) => {
      if (key === null) return;
      const known = counts.get(key);
      counts.set(key, known ? { count: known.count + 1, ordinal } : { count: 1, ordinal });
    });
    return counts;
  };
  const [countsBefore, countsAfter] = [counted(keysBefore), counted(keysAfter)];
  keysBefore.forEach((key, b) => {
    if (key === null || taken.has(b) || countsBefore.get(key).count !== 1 || countsAfter.get(key)?.count !== 1) return;
    const a = countsAfter.get(key).ordinal;
    if (pairs.has(a)) return;
    whole(a, b);
    moved.add(a);
  });

  return {
    ids: after.map((_, ordinal) => (pairs.has(ordinal) ? before[pairs.get(ordinal)].id ?? null : null)),
    guessed: [...guessed].sort((x, y) => x - y),
    moved: [...moved].sort((x, y) => x - y),
  };
}

// The pairs [before, after] of units of one key in the order both lists have them: those of a key both have as many
// times as each other, the k-th with the k-th, the longest run of those in order on both sides; then again in each gap
// between two so paired (a key twice on one side and three times on the other may be once on each side of a gap).
function inOrder(theirs, mine, keyBefore, keyAfter) {
  const out = [];
  const stack = [[0, theirs.length, 0, mine.length]];
  const found = [];
  while (stack.length > 0) {
    const [fromBefore, toBefore, fromAfter, toAfter] = stack.pop();
    if (fromBefore >= toBefore || fromAfter >= toAfter) continue;
    const countOf = (list, from, to, keyOf) => {
      const counts = new Map();
      for (let at = from; at < to; at++) {
        const key = keyOf(list[at]);
        if (key !== null) counts.set(key, (counts.get(key) ?? 0) + 1);
      }
      return counts;
    };
    const [inBefore, inAfter] = [countOf(theirs, fromBefore, toBefore, keyBefore), countOf(mine, fromAfter, toAfter, keyAfter)];
    const places = new Map(); // key -> its places in `mine`, in order
    for (let at = fromAfter; at < toAfter; at++) {
      const key = keyAfter(mine[at]);
      if (key !== null && inBefore.get(key) === inAfter.get(key)) (places.get(key) ?? places.set(key, []).get(key)).push(at);
    }
    const seen = new Map();
    const candidates = []; // [place in theirs, place in mine], in the order of theirs
    for (let at = fromBefore; at < toBefore; at++) {
      const key = keyBefore(theirs[at]);
      if (key === null || !places.has(key)) continue;
      const count = seen.get(key) ?? 0;
      seen.set(key, count + 1);
      candidates.push([at, places.get(key)[count]]);
    }
    const run = longestRun(candidates);
    if (run.length === 0) continue;
    found.push(...run);
    // The gaps between them, each asked again.
    let [lastBefore, lastAfter] = [fromBefore - 1, fromAfter - 1];
    for (const [one, other] of [...run, [toBefore, toAfter]]) {
      stack.push([lastBefore + 1, one, lastAfter + 1, other]);
      [lastBefore, lastAfter] = [one, other];
    }
  }
  found.sort((x, y) => x[0] - y[0]);
  for (const [one, other] of found) out.push([theirs[one], mine[other]]);
  return out;
}

// The longest run of `candidates` ([x, y], x increasing) whose y increase too (patience: n log n).
function longestRun(candidates) {
  const tails = []; // index of the candidate ending a run of each length
  const previous = new Array(candidates.length).fill(-1);
  candidates.forEach(([, y], index) => {
    let low = 0;
    let high = tails.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (candidates[tails[middle]][1] < y) low = middle + 1;
      else high = middle;
    }
    if (low > 0) previous[index] = tails[low - 1];
    tails[low] = index;
  });
  const run = [];
  for (let at = tails.length ? tails[tails.length - 1] : -1; at >= 0; at = previous[at]) run.push(candidates[at]);
  return run.reverse();
}

// The units of each side between two pairs in a box ([before units, after units] each, both in order).
function gapsOf(theirs, mine, anchors) {
  const gaps = [];
  let [atBefore, atAfter] = [0, 0];
  for (const [one, other] of [...anchors, [null, null]]) {
    const endBefore = one === null ? theirs.length : theirs.indexOf(one, atBefore);
    const endAfter = other === null ? mine.length : mine.indexOf(other, atAfter);
    const gap = [theirs.slice(atBefore, endBefore), mine.slice(atAfter, endAfter)];
    if (gap[0].length > 0 && gap[1].length > 0) gaps.push(gap);
    [atBefore, atAfter] = [endBefore + 1, endAfter + 1];
  }
  return gaps;
}

// Step 2 in one gap: [before, after, sure] for each unit the other's best by a clear margin both ways, of one kind,
// the same markup but for the units in it (sure: scored above any likeness) or words at least half alike (a guess).
function alike(gapBefore, gapAfter, before, after, pairsFor) {
  if (gapBefore.length * gapAfter.length > GAP_MOST) return [];
  const scores = [];
  for (const b of gapBefore) {
    for (const a of gapAfter) {
      const [one, other] = [before[b], after[a]];
      if (one.kind !== other.kind || one.full === null || other.full === null) continue;
      const sure = one.own === other.own;
      const like = likenessOf(other.words, one.words, pairsFor("a", a, other), pairsFor("b", b, one));
      if (!sure && like < 0.5) continue;
      scores.push({ b, a, score: (sure ? 2 : 0) + like, sure });
    }
  }
  const out = [];
  let open = scores;
  for (;;) {
    // Each unit's best and the margin to its second best, on each side.
    const bests = { b: new Map(), a: new Map() };
    for (const entry of open) {
      for (const side of ["b", "a"]) {
        const known = bests[side].get(entry[side]);
        if (!known) bests[side].set(entry[side], { top: entry, second: -Infinity });
        else if (entry.score > known.top.score) bests[side].set(entry[side], { top: entry, second: known.top.score });
        else known.second = Math.max(known.second, entry.score);
      }
    }
    const clear = (side, entry) => {
      const known = bests[side].get(entry[side]);
      return known.top === entry && known.top.score > known.second;
    };
    const chosen = open.filter((entry) => clear("b", entry) && clear("a", entry));
    if (chosen.length === 0) break;
    const done = { b: new Set(), a: new Set() };
    for (const entry of chosen) {
      done.b.add(entry.b);
      done.a.add(entry.a);
      out.push([entry.b, entry.a, entry.sure]);
    }
    open = open.filter((entry) => !done.b.has(entry.b) && !done.a.has(entry.a));
  }
  return out;
}
