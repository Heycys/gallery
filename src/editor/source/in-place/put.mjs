import { parse, parseFragment } from "parse5";
import { OLD_NAMES, mayHoldOldNames, oldIdValue } from "../../../shared/old-names.mjs";
import { scan } from "../blocks.mjs";
import { shownSource } from "../natural.mjs";
import { tokenDiff } from "./diff.mjs";
import { fileRanges, mappedView } from "./map.mjs";

// A Gallery HTML document's commit written back in place (docs/editor.md "Writing back in place"). The engine commits on the view
// (the file's natural HTML made the kit's in memory, shownSource); writing the whole view would turn all of an Agent's file
// into the kit's markup at the reader's first edit. This writes only what the commit changed:
//   1. the hunks between the view before (`before.text`) and the view the commit made (`target`: finish(result), what
//      the whole put writes), by a diff of their tokens (diff.mjs);
//   2. each hunk mapped to the file through the origins of the view's characters (map.mjs): its edges moved out past
//      any character a pass of the view made (a tag naturalize put in), so that the range it replaces is the file's
//      own text between two characters the view copied;
//   3. the hunks' new text (the kit's markup the engine wrote: only of what changed) spliced into the file there;
//   4. checked: the new file's view must be `target`, byte for byte (the page then holds what the file says, its
//      version the same as the whole put's). The hunk to blame for the first difference takes the next step of its
//      ladder and the file is made again: its unit's frame (a container's own tags, its units as they are), the unit
//      whole, its parent's, up to its top unit, then the elements around that (a detail card's panel), up to main;
//      past that nothing is written (`refused`: the caller writes the rest and holds this unit on a card, reason
//      "html").
// Nothing outside the hunks' ranges changes: the bytes the commit did not touch are the file's. An id the file spells as an
// old name (id="report-note", which the view renames with everything naming it) keeps that spelling in the hunks' new text,
// and so does what the hunks name it by (keptIds): it and what names it in the rest of the file still meet.
//
// What it rests on: newNames and naturalize change the text by splices alone (map.mjs; tests/unit/html-put.mjs holds every
// rule and sample to it). A map that does not make the view the caller holds is refused ("stale"), never written.

export const LADDER = ["token", "tags", "frame", "unit", "top"];

/** The units of a view (scan's), each with its start tag's end; in the order scan finds them. */
function unitsOf(text) {
  const { units } = scan(text);
  return units.map((unit, index) => {
    const loc = unit.node.sourceCodeLocation;
    return {
      index,
      elStart: unit.elStart,
      start: Math.min(unit.start, unit.elStart),
      end: unit.end,
      tagEnd: loc.startTag.endOffset,
      endTag: loc.endTag ? { start: loc.endTag.startOffset, end: loc.endTag.endOffset } : null,
      parent: unit.parent,
    };
  });
}

// The innermost unit at a hunk's left edge `at` (its element holds `at`, or starts there: elStart <= at < end), or at its
// right edge (elStart < at <= end), or null.
function innermost(units, at, side = "left") {
  let best = null;
  for (const unit of units) {
    const holds = side === "left" ? unit.elStart <= at && at < unit.end : unit.elStart < at && at <= unit.end;
    if (holds && (!best || unit.elStart >= best.elStart)) best = unit;
  }
  return best;
}
// A unit's right edge moved past the units after it in its box that the view made of nothing (every character
// synthetic, blanks between them aside: a chart's card naturalize made of a table's caption, which goes with the table).
function withMadeSiblings(units, unit, end, origin, text) {
  let at = end;
  for (;;) {
    const next = units.find((each) => each.parent === unit.parent && each.elStart >= at && /^\s*$/.test(text.slice(at, each.elStart)));
    if (!next) return at;
    let made = true;
    for (let i = next.elStart; i < next.end && made; i++) if (origin[i] >= 0 && !/\s/.test(text[i])) made = false;
    if (!made) return at;
    at = next.end;
  }
}

// The innermost element of the view `text` (in main, never main itself) holding [from, to) whose start is not in `done`
// and that holds more than [from, to): { start, end }, or null.
const treeCache = new Map();
function enclosing(text, from, to, done) {
  let tree = treeCache.get(text);
  if (!tree) {
    treeCache.clear();
    tree = parse(text, { sourceCodeLocationInfo: true });
    treeCache.set(text, tree);
  }
  let best = null;
  const walk = (node) => {
    for (const child of node.childNodes ?? []) {
      const loc = child.sourceCodeLocation;
      if (!child.tagName || !loc) continue;
      if (loc.startOffset <= from && to <= loc.endOffset) {
        if (child.tagName !== "main" && child.tagName !== "body" && child.tagName !== "html" && !done.has(loc.startOffset) && (loc.startOffset < from || loc.endOffset > to)) best = { start: loc.startOffset, end: loc.endOffset };
        walk(child);
      }
    }
  };
  walk(tree);
  return best;
}

// The innermost element of the view `text` in main (never main itself) that holds [from, to): { start, end }, or null.
function innermostElement(text, from, to) {
  let tree = treeCache.get(text);
  if (!tree) {
    treeCache.clear();
    tree = parse(text, { sourceCodeLocationInfo: true });
    treeCache.set(text, tree);
  }
  let best = null;
  const walk = (node, inMain) => {
    for (const child of node.childNodes ?? []) {
      const loc = child.sourceCodeLocation;
      if (!child.tagName || !loc || !(loc.startOffset <= from && to <= loc.endOffset)) continue;
      if (inMain) best = { start: loc.startOffset, end: loc.endOffset };
      walk(child.tagName === "template" ? child.content : child, inMain || child.tagName === "main");
    }
  };
  walk(tree, false);
  return best;
}

/**
 * The alignment of `a` and `b` (the diff's hunks, `base`): a range of `a` whose edges stand outside every hunk's inside
 * maps to `b` by the growth of the hunks before it. Working hunks are ranges of `a` ({ aStart, aEnd, step }): each
 * takes in every base hunk it reaches, and its `b` range follows.
 */
function aligner(base) {
  const toBStart = (x) => {
    let delta = 0;
    for (const h of base) if (h.aEnd <= x && h.aStart < x) delta += (h.bEnd - h.bStart) - (h.aEnd - h.aStart);
    return x + delta;
  };
  const toBEnd = (x) => {
    let delta = 0;
    for (const h of base) if (h.aEnd <= x) delta += (h.bEnd - h.bStart) - (h.aEnd - h.aStart);
    return x + delta;
  };
  // A list of working hunks made whole: each grown over the base hunks its edges fall inside, overlapping ones merged.
  const settle = (list) => {
    const grown = list.map((hunk) => {
      let { aStart, aEnd } = hunk;
      for (const h of base) {
        if (h.aStart < aStart && aStart < h.aEnd) aStart = h.aStart;
        if (h.aStart < aEnd && aEnd < h.aEnd) aEnd = h.aEnd;
      }
      return { ...hunk, aStart, aEnd };
    }).sort((x, y) => x.aStart - y.aStart || x.aEnd - y.aEnd);
    const merged = [];
    for (const hunk of grown) {
      const last = merged.at(-1);
      if (last && hunk.aStart <= last.aEnd) { // touching ones too: an insertion at a hunk's end is in both b ranges
        last.aEnd = Math.max(last.aEnd, hunk.aEnd);
        last.step = Math.max(last.step, hunk.step);
      } else merged.push({ ...hunk });
    }
    for (const hunk of merged) Object.assign(hunk, { bStart: toBStart(hunk.aStart), bEnd: toBEnd(hunk.aEnd) });
    return merged;
  };
  return { settle };
}

// Each hunk's edges moved out of the text one splice of a pass made (the same splice on both sides of the edge: inside a
// tag naturalize wrote): a splice's text is written whole or not at all. Each edge then has beside it a copied character,
// or the edge of a splice's text, either of which places it in the file (map.mjs fileRange).
function anchoredList(list, map) {
  const { run } = map;
  return list.map((hunk) => {
    let { aStart, aEnd } = hunk;
    // An edge between two characters a pass made (inside a tag naturalize wrote) moves out; one beside a copied character stays.
    const inside = (x) => x > 0 && x < run.length && run[x - 1] !== 0 && run[x - 1] === run[x];
    while (inside(aStart)) aStart--;
    while (inside(aEnd)) aEnd++;
    return { ...hunk, aStart, aEnd };
  });
}

// The ids (data-block-id) of the units of view `text` a refusal at [from, to) of it names: the innermost unit with an id
// around each of its edges (a unit the commit touched has one: the engine gave it), none for none.
function blamed(text, from, to) {
  let units;
  try {
    units = scan(text).units;
  } catch {
    return [];
  }
  const ids = new Set();
  for (const at of new Set([from, Math.max(from, to - 1)])) {
    let best = null;
    for (const unit of units) if (unit.blockId && Math.min(unit.start, unit.elStart) <= at && at < unit.end && (!best || unit.elStart >= best.elStart)) best = unit;
    if (best) ids.add(best.blockId);
  }
  return [...ids];
}

// A refusal of the commit (src/editor/service.mjs withoutRefused reads it as Markdown's): each unit it names by its id, or
// none (the whole commit held), reason "html" (the card's: editor/page/conflicts.mjs), `why` the step that failed:
// "stale" (the map is not of the view the caller holds: a rule that changed the text by no splice, a bug), "map" (a hunk
// with no place in the file), "overlap", "verify" (past main the new view is still not the target), "rounds".
const refusal = (why, ids, rounds) => ({ refused: ids.length ? ids.map((unit) => ({ block: null, unit, reason: "html", why })) : [{ block: null, unit: null, reason: "html", why }], rounds });

// The ids the file spells as old names (id="report-note": src/shared/old-names.mjs, which renames such an id in the view
// with everything naming it): their <name>s, those the file spells doc-<name> too left out; none for a file of no such id.
const OLD_ID = /\sid\s*=\s*["']?\s*report-/i;
function oldSpelledIds(file) {
  const old = new Set();
  if (!mayHoldOldNames(file) || !OLD_ID.test(file)) return old;
  const fresh = new Set();
  const walk = (node) => {
    for (const child of node.childNodes ?? []) {
      const id = child.attrs?.find(({ name }) => name === "id")?.value.trim();
      const match = id && /^(report|doc)-([a-z0-9]+(?:-{1,2}[a-z0-9]+)*-{0,2})$/.exec(id);
      if (match && OLD_NAMES.has(match[2])) (match[1] === "report" ? old : fresh).add(match[2]);
      walk(child.tagName === "template" && child.content ? child.content : child);
    }
  };
  walk(parse(file));
  for (const name of fresh) old.delete(name);
  return old;
}
// A splice's text (the view's, in the new names) with the ids of `ids` spelled as the file spells them where its tags name
// them (an element's id, for, aria-*, href="#…": old-names.mjs oldIdValue); every other name as the view has it.
function spelledAsFile(text, ids) {
  if (!text.includes("doc-")) return text;
  const edits = [];
  const visit = (node) => {
    for (const child of node.childNodes ?? []) {
      const places = child.sourceCodeLocation?.attrs;
      if (child.tagName && places) {
        for (const { name } of child.attrs) {
          const place = places[name];
          if (!place) continue;
          const written = text.slice(place.startOffset, place.endOffset);
          const equals = written.indexOf("=");
          if (equals < 0) continue;
          const value = written.slice(equals);
          const next = oldIdValue(name, value, ids, child.tagName);
          if (next !== value) edits.push({ start: place.startOffset + equals, end: place.endOffset, text: next });
        }
      }
      visit(child.tagName === "template" && child.content ? child.content : child);
    }
  };
  visit(parseFragment(text, { sourceCodeLocationInfo: true }));
  let out = text;
  for (const edit of edits.sort((a, b) => b.start - a.start)) out = out.slice(0, edit.start) + edit.text + out.slice(edit.end);
  return out;
}
// The write (`splices` of `current`, whose new view is `target`) with the ids the file spells as old names spelled so where
// the hunks' new text names them (the view writes them new: an edited block's id="report-note" would come out doc-note while
// href="#report-note" in a block not touched stays, and they would no longer meet; 2a keeps old names outside what changed):
// { file, made (its view), splices }, or null when it has none to keep or the file so spelled would not show as `target`
// (oldIdValue is newAttributeValue's inverse, so it always does: checked all the same, never written unchecked).
function keptIds(current, splices, target, finish) {
  if (!splices.some(({ text }) => text.includes("doc-"))) return null;
  const ids = oldSpelledIds(current);
  if (!ids.size) return null;
  const spelled = splices.map((splice) => ({ ...splice, text: spelledAsFile(splice.text, ids) }));
  if (spelled.every((splice, k) => splice.text === splices[k].text)) return null;
  let file = current;
  for (const splice of [...spelled].reverse()) file = file.slice(0, splice.start) + splice.text + file.slice(splice.end);
  const made = shownSource(file, { finish });
  return made.text === target ? { file, made, splices: spelled } : null;
}

/**
 * The file `current` with the commit the engine made of its view `before` (`before.text`) into `result`, written in
 * place. `finish`: the render's withNeededKitTags (the service's); `mapped`: mappedView(current)'s, when the caller
 * keeps it. Returns { file, view: { text, changes } (the new file's view: `target`, and what naturalize makes of it),
 * same (nothing to write), steps (each hunk's last step, LADDER's), splices ([{ start, end, text }] of `current`), rounds }
 * or { refused: [{ block, unit, reason: "html", why }], rounds } (above). A file that is its view (the kit's markup, no
 * old name: whatever Gallery made) is the target itself, as the whole put writes it.
 */
export function inPlacePut(current, before, result, { finish = (text) => text, maxRounds = 32, mapped = null, trace = null } = {}) {
  if (result === before.text) return { file: current, view: { text: before.text, changes: before.changes ?? [] }, same: true, steps: [], splices: [], rounds: 0 };
  const target = finish(result);
  if (current === before.text) return { file: target, view: { text: target, changes: [] }, same: target === current, steps: ["token"], splices: target === current ? [] : [{ start: 0, end: current.length, text: target }], rounds: 1, whole: true };
  mapped ??= mappedView(current, { finish });
  if (mapped.text !== before.text) return refusal("stale", [], 0); // the view is not this file's
  const { origin } = mapped;
  const a = before.text;
  let units = null;
  const unitsBefore = () => (units ??= unitsOf(a));
  const base = tokenDiff(a, target);
  const { settle } = aligner(base);
  // A place of the target as a place of the view before: moved back by the growth of the hunks before it, a place in a hunk its start.
  const toA = (x) => {
    let delta = 0;
    for (const h of base) {
      if (h.bEnd <= x && !(h.bStart === h.bEnd && h.bStart === x)) delta += (h.bEnd - h.bStart) - (h.aEnd - h.aStart);
      else if (h.bStart <= x && x < h.bEnd) return h.aStart;
    }
    return x - delta;
  };
  // The view's character each character of the file is shown as (-1: shown nowhere), made when first asked.
  let shownAt = null;
  const inverse = () => {
    if (shownAt) return shownAt;
    shownAt = new Int32Array(current.length).fill(-1);
    for (let i = 0; i < origin.length; i++) if (origin[i] >= 0) shownAt[origin[i]] = i;
    return shownAt;
  };
  const levels = new Map(); // unit index -> 1 (its frame written) or 2 (all of it)
  const wholeElements = new Set(); // the starts of elements written whole past every unit
  // Anchoring and settling until neither moves an edge (merging may bring a synthetic character to an edge again).
  const fix = (list) => {
    for (let pass = 0; pass < 8; pass++) {
      const next = settle(anchoredList(list, mapped));
      if (next.length === list.length && next.every((h, i) => h.aStart === list[i].aStart && h.aEnd === list[i].aEnd)) return next;
      list = next;
    }
    return list;
  };
  let hunks = fix(base.map((h) => ({ aStart: h.aStart, aEnd: h.aEnd, step: 0 })));
  for (let round = 0; round < maxRounds; round++) {
    const splices = [];
    let bad = null;
    for (const [index, hunk] of hunks.entries()) {
      // The file's range: of the places each edge may have (map.mjs fileRange's, then the other side's: they differ beside
      // a moved text), the first pair whose every character the view shows stands in the hunk.
      const shown = inverse();
      const range = fileRanges(mapped, current.length, hunk.aStart, hunk.aEnd).find((each) => {
        for (let o = each.start; o < each.end; o++) if (shown[o] >= 0 && (shown[o] < hunk.aStart || shown[o] >= hunk.aEnd)) return false;
        return true;
      });
      if (!range) { bad = { index, reason: "map" }; break; }
      splices.push({ start: range.start, end: range.end, text: target.slice(hunk.bStart, hunk.bEnd), hunk: index });
      // Characters of the hunk the view shows here that the file writes elsewhere (a card a rule moved to main's end): their
      // text goes from there too, with what the move cut beside it (characters of the file the view shows nowhere).
      const away = [];
      for (let i = hunk.aStart; i < hunk.aEnd; i++) if (origin[i] >= 0 && (origin[i] < range.start || origin[i] >= range.end)) away.push(origin[i]);
      away.sort((x, y) => x - y);
      for (let k = 0; k < away.length;) {
        let start = away[k];
        let end = away[k] + 1;
        k++;
        while (k < away.length && (away[k] === end || [...Array(away[k] - end).keys()].every((d) => shown[end + d] < 0))) end = away[k++] + 1;
        while (start > 0 && shown[start - 1] < 0) start--;
        while (end < current.length && shown[end] < 0) end++;
        splices.push({ start, end, text: "", hunk: index });
      }
    }
    splices.sort((x, y) => x.start - y.start || x.end - y.end);
    if (!bad) for (let k = 1; k < splices.length; k++) if (splices[k].start < splices[k - 1].end) { bad = { index: splices[k].hunk, reason: "overlap" }; break; }
    if (!bad) {
      let file = current;
      for (const splice of [...splices].reverse()) file = file.slice(0, splice.start) + splice.text + file.slice(splice.end);
      const made = shownSource(file, { finish });
      const view = made.text;
      if (view === target) {
        const kept = keptIds(current, splices, target, finish) ?? { file, made, splices };
        return { file: kept.file, view: { text: view, changes: kept.made.changes }, same: kept.file === current, steps: hunks.map((hunk) => LADDER[hunk.step]), hunks, splices: kept.splices.filter(({ start, end, text }) => current.slice(start, end) !== text).map(({ start, end, text }) => ({ start, end, text })), rounds: round + 1 };
      }
      // The first place the new view differs from the target.
      let p = 0;
      while (p < view.length && p < target.length && view.charCodeAt(p) === target.charCodeAt(p)) p++;
      bad = { reason: "verify", at: p, ...(trace ? { mine: view.slice(Math.max(0, p - 160), p + 160), theirs: target.slice(Math.max(0, p - 160), p + 160) } : {}) };
    }
    trace?.({ round, bad, hunks: hunks.map((h) => ({ ...h, step: LADDER[h.step], a: a.slice(h.aStart, h.aEnd).slice(0, 160), b: target.slice(h.bStart, h.bEnd).slice(0, 160) })) });
    // The unit to blame: the one where the view differs (its offset in the view before: toA), when a hunk stands in it;
    // else the one the hunk nearest before it stands in (a hunk that left an element open shows past its own unit).
    const all = unitsBefore();
    const atA = bad.at !== undefined ? toA(bad.at) : hunks[bad.index].aStart;
    let unit = innermost(all, atA, "left");
    const holdsHunk = (each) => each && hunks.some((h) => h.aStart < each.end && h.aEnd > each.elStart);
    const near = hunks.find((h) => h.aStart <= atA && atA < h.aEnd) ?? [...hunks].reverse().find((h) => h.aStart <= atA) ?? hunks[0];
    if (!holdsHunk(unit)) unit = near ? innermost(all, near.aStart, "left") ?? innermost(all, near.aEnd, "right") : null;
    // An element that is no unit, inside the unit to blame, holding both the difference and the hunk nearest it (a detail
    // card of the older form, its header and its title, in a section): that element whole first, not the unit around it.
    if (near) {
      const element = innermostElement(a, Math.min(atA, near.aStart), Math.max(atA + 1, near.aEnd));
      const inside = element && (!unit || (element.start > unit.elStart && element.end <= unit.end));
      if (inside && !wholeElements.has(element.start) && !all.some((each) => each.elStart === element.start)) {
        wholeElements.add(element.start);
        hunks = fix([...hunks.map((each) => ({ ...each })), { aStart: element.start, aEnd: element.end, step: 3 }]);
        continue;
      }
    }
    // Its next step: its frame (a container: its element less its units), then all of it, then its parent's.
    let level = null;
    let top = null; // the last unit climbed (no parent unit): the elements around it come next
    while (unit) {
      const kids = all.some((each) => each.parent === unit.index);
      const now = levels.get(unit.index) ?? 0; // 0 none, 1 frame, 2 whole
      if (kids && now < 1) { level = 1; break; }
      if (now < 2) { level = 2; break; }
      top = unit;
      unit = unit.parent === null ? null : all[unit.parent];
    }
    if (!unit) {
      // Past its top unit: the element around it (a detail card's panel, which is no unit), whole, then the one around that, up to main.
      const from = top ?? { elStart: atA, end: atA };
      const outer = enclosing(a, Math.min(from.elStart, ...hunks.filter((h) => h.aStart < from.end && h.aEnd > from.elStart).map((h) => h.aStart)), Math.max(from.end, ...hunks.filter((h) => h.aStart < from.end && h.aEnd > from.elStart).map((h) => h.aEnd)), wholeElements);
      if (!outer) {
        const hunk = bad.index !== undefined ? hunks[bad.index] : near;
        const [from, to] = bad.at !== undefined ? [bad.at, bad.at + 1] : hunk ? [hunk.bStart, Math.max(hunk.bStart + 1, hunk.bEnd)] : [0, 0];
        return { ...refusal(bad.reason, blamed(target, from, to), round + 1), at: bad.at ?? null, hunk: hunk ? { aStart: hunk.aStart, aEnd: hunk.aEnd } : null };
      }
      wholeElements.add(outer.start);
      hunks = fix([...hunks.map((each) => ({ ...each })), { aStart: outer.start, aEnd: outer.end, step: 4 }]);
      continue;
    }
    levels.set(unit.index, level);
    const list = hunks.map((each) => ({ ...each }));
    if (level === 1) {
      const kids = all.filter((each) => each.parent === unit.index).sort((x, y) => x.start - y.start);
      let at = unit.elStart;
      for (const kid of kids) {
        if (kid.start > at) list.push({ aStart: at, aEnd: kid.start, step: 2 });
        at = Math.max(at, kid.end);
      }
      if (unit.end > at) list.push({ aStart: at, aEnd: unit.end, step: 2 });
    } else {
      list.push({ aStart: unit.start, aEnd: withMadeSiblings(all, unit, unit.end, origin, a), step: unit.parent === null ? 4 : 3 });
    }
    hunks = fix(list);
  }
  return refusal("rounds", [], maxRounds);
}

/** The whole put: the whole view, finished (what a commit wrote before 2a, and what the in-place put is checked against). */
export function wholePut(current, before, result, { finish = (text) => text } = {}) {
  const file = result === before.text ? before.text : finish(result);
  return { file, view: { text: file }, same: file === before.text };
}
