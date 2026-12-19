import { naturalizeMapped } from "../natural.mjs";
import { tokenDiff } from "./diff.mjs";

// Where each character of a Gallery HTML document's view comes
// from in its file. The view (what its pages see and the engine commits on) is the file with three passes made in
// it, each of them splices of the text before it:
//   1. newNames: the format's old names made new (report-* -> doc-*), edits of attribute values, styles and scripts;
//   2. naturalize: the rules of natural HTML (source/natural.mjs), start and end tags rewritten, elements put around
//      text, a stray card moved to main's end;
//   3. finish: the kit tags its blocks need (render/assets.mjs withNeededKitTags), inserted in the head of an older
//      source that writes kit tags of that kind.
// The first two say their splices (naturalize returns `named` and `splices`); the third is worked out by a diff
// (it only inserts). `origin[i]` is the offset in the file of the view's character i, or -1 for a character a pass
// made (synthetic). A stretch of the view whose characters all have origins that follow one another is the file's
// own bytes there; a splice of the view between two copied characters maps to the file's text between their origins.
// (docs/editor.md "Writing back in place".)

// The order spliced() (source/natural.mjs) puts text inserted at one place in: closing tags first, the innermost
// first, then what is neither, then opening tags, the outermost first (each in the order asked for).
function textOrder(splices) {
  const rank = (at) => (at.closes !== null && at.closes !== undefined ? 0 : at.opens !== null && at.opens !== undefined ? 2 : 1);
  const inText = (a, b) => rank(a) - rank(b)
    || (rank(a) === 0 ? b.closes - a.closes || b.order - a.order : 0)
    || (rank(a) === 2 ? b.opens - a.opens : 0)
    || a.order - b.order;
  // spliced() applies from the end of the text back; at one place what comes last in the text first. Its order
  // reversed is the order of the text.
  const applied = [...splices].sort((a, b) => b.start - a.start || b.end - a.end || (a.start === a.end ? inText(b, a) : b.order - a.order));
  return applied.reverse();
}

// A stage's map: `after` (= `before` with `ordered` splices made, in text order) character by character: `origin` its
// offset in `before` (-1 for one a splice put in), and for one a splice put in, `run` (the splice's number, from
// `firstRun`) and `from`/`to` (the range of `before` the splice replaced: where the text it made stands in it).
function stageMap(before, after, ordered, firstRun = 1) {
  const origin = new Int32Array(after.length);
  const run = new Int32Array(after.length);
  const from = new Int32Array(after.length);
  const to = new Int32Array(after.length);
  let nextRun = firstRun;
  let b = 0; // in `before`
  let a = 0; // in `after`
  for (const { start, end, text, moved = null } of ordered) {
    if (start < b) throw new Error(`overlapping splices at ${start}`);
    for (; b < start; b++, a++) origin[a] = b;
    const base = a;
    const id = nextRun++;
    for (let k = 0; k < text.length; k++, a++) {
      origin[a] = -1;
      run[a] = id;
      from[a] = start;
      to[a] = end;
    }
    // Text a rule moved here (a card outside main, at main's end): its characters come from where it was written, and
    // what the rules made in it stands where they made it there.
    const at = moved ? text.indexOf(moved.text) : -1;
    if (at >= 0) {
      const shift = moved.from;
      const inner = stageMap(before.slice(moved.from, moved.to), moved.text, textOrder(moved.inside.map((each) => ({ ...each, start: each.start - shift, end: each.end - shift }))), nextRun);
      for (let k = 0; k < moved.text.length; k++) {
        const i = base + at + k;
        if (inner.origin[k] >= 0) {
          origin[i] = inner.origin[k] + shift;
          run[i] = 0;
        } else {
          run[i] = inner.run[k];
          from[i] = inner.from[k] + shift;
          to[i] = inner.to[k] + shift;
          nextRun = Math.max(nextRun, inner.run[k] + 1);
        }
      }
    }
    b = end;
  }
  for (; b < before.length; b++, a++) origin[a] = b;
  if (a !== after.length) throw new Error(`the splices do not make the text (${a} of ${after.length})`);
  return { origin, run, from, to, length: after.length, beforeLength: before.length, runs: nextRun };
}

// The stage that changes nothing.
const sameMap = (length) => {
  const origin = Int32Array.from({ length }, (_, i) => i);
  return { origin, run: new Int32Array(length), from: new Int32Array(length), to: new Int32Array(length), length, beforeLength: length, runs: 1 };
};

// A boundary `x` of a stage's `after` as a place in its `before`, by the character on the side `side` says first (the
// left: after the one before it; the right: at the one after it), else by the other side's.
function placeIn(map, x, side) {
  const { origin, run, from, to, length, beforeLength } = map;
  const leftOf = () => (x === 0 ? 0 : origin[x - 1] >= 0 ? origin[x - 1] + 1 : to[x - 1]);
  const rightOf = () => (x === length ? beforeLength : origin[x] >= 0 ? origin[x] : from[x]);
  return side === "left" ? leftOf() : rightOf();
}

// Two stages composed: `second` (B -> C) after `first` (A -> B), as one map of C in A.
function composed(first, second) {
  const n = second.length;
  const origin = new Int32Array(n);
  const run = new Int32Array(n);
  const from = new Int32Array(n);
  const to = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    const at = second.origin[i];
    if (at >= 0) {
      if (first.origin[at] >= 0) { origin[i] = first.origin[at]; continue; }
      origin[i] = -1;
      run[i] = first.run[at]; // a character the first stage made, copied by the second
      from[i] = first.from[at];
      to[i] = first.to[at];
      continue;
    }
    origin[i] = -1;
    run[i] = first.runs + second.run[i];
    from[i] = placeIn(first, second.from[i], "right");
    to[i] = placeIn(first, second.to[i], "left");
    if (to[i] < from[i]) to[i] = from[i];
  }
  return { origin, run, from, to, length: n, beforeLength: first.beforeLength, runs: first.runs + second.runs };
}

// Splices of `before` that make `after`, by a diff of their tokens (finish only inserts tags).
function splicesBetween(before, after) {
  if (before === after) return [];
  return tokenDiff(before, after).map((hunk) => ({ start: hunk.aStart, end: hunk.aEnd, text: after.slice(hunk.bStart, hunk.bEnd) }));
}

/**
 * The view of `file` (shownSource's text: naturalize, then `finish` when it changed anything) with where each of its
 * characters stands in `file`: { text, changes, origin, run, from, to } (`origin` a copied character's offset in the file,
 * -1 for one a pass made; for those, `run` the splice that made it and `from`/`to` the range of the file it stands for).
 */
export function mappedView(file, { finish = (text) => text } = {}) {
  const natural = naturalizeMapped(file);
  const named = natural.named ?? [];
  const source = named.length ? applyEdits(file, named) : file;
  const ordered = textOrder(natural.splices ?? []);
  const text = natural.changes.length ? finish(natural.text) : natural.text;
  let map = named.length ? stageMap(file, source, [...named].sort((a, b) => a.start - b.start)) : sameMap(file.length);
  if (ordered.length) map = composed(map, stageMap(source, natural.text, ordered));
  if (text !== natural.text) map = composed(map, stageMap(natural.text, text, splicesBetween(natural.text, text)));
  return { text, changes: natural.changes, ...map };
}

function applyEdits(text, edits) {
  let result = text;
  for (const { start, end, text: put } of [...edits].sort((a, b) => b.start - a.start)) result = result.slice(0, start) + put + result.slice(end);
  return result;
}

/**
 * The file's range a range [start, end) of the view stands for (`map`: mappedView's): each edge placed by the character
 * beside it outside the range (the left one after the character before it, the right one at the character after it; a
 * character a pass made by the range of the file its splice stands for), null when an edge is inside the text one
 * splice made (the range would cut what it made) or the edges cross.
 */
export function fileRange(map, fileLength, start, end) {
  const { run } = map;
  const n = map.length;
  if ((start > 0 && start < n && run[start - 1] !== 0 && run[start - 1] === run[start]) || (end > 0 && end < n && run[end - 1] !== 0 && run[end - 1] === run[end])) return null;
  const left = placeIn({ ...map, beforeLength: fileLength }, start, "left");
  const right = placeIn({ ...map, beforeLength: fileLength }, end, "right");
  if (left > right) return null;
  return { start: left, end: right };
}

/** fileRange's places, then the other places each edge may have (by the character on its other side): every pair that does not cross. */
export function fileRanges(map, fileLength, start, end) {
  const first = fileRange(map, fileLength, start, end);
  if (first === null && ((start > 0 && start < map.length && map.run[start - 1] !== 0 && map.run[start - 1] === map.run[start]) || (end > 0 && end < map.length && map.run[end - 1] !== 0 && map.run[end - 1] === map.run[end]))) return [];
  const sized = { ...map, beforeLength: fileLength };
  const lefts = [...new Set([placeIn(sized, start, "left"), ...(start < map.length ? [placeIn(sized, start, "right")] : [])])];
  const rights = [...new Set([placeIn(sized, end, "right"), ...(end > 0 ? [placeIn(sized, end, "left")] : [])])];
  const pairs = [];
  if (first) pairs.push(first);
  for (const left of lefts) for (const right of rights) if (left <= right && !pairs.some((p) => p.start === left && p.end === right)) pairs.push({ start: left, end: right });
  return pairs;
}
