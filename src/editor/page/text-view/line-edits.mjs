import { linesAnchored } from "../../../shared/text-units.mjs";

// What another program changed of a text, line by line (docs/folders.md "Someone else's write"): the pure part of what a plain
// text page does with a write of the file (./saving.mjs overOf, ./index.mjs onAdopt). Two texts are aligned in steps, each on what
// the one before left between two lines it paired (`linePairs`): the lines alike; the lines alike but for the spaces at their ends
// (indented again); the lines most like each other (`likeLines`: a paragraph reworded, with new ones after it); as many lines left on
// either side, one for one. What is left then, lines of both sides that stand for none of the other, cannot be told apart: one
// change of them all (`whole`), and whoever writes over it says so (the conflict's card). The finer, the less of the other program's
// write the reader's own words take with them, and the less the caret moves (the review of the merge, 2026-12-15: runs of lines next
// to each other were one change, so that 保留我的 took away lines the reader never touched while the card said they stay, and the
// caret in the middle of one went to its start). No DOM, no CodeMirror: tests/unit/text-surface.mjs drives it in Node.

/** The least change from text `a` to text `b`: { from, to, insert } (to and from of `a`), or null for the same text. */
export function changeBetween(a, b) {
  if (a === b) return null;
  let start = 0;
  const most = Math.min(a.length, b.length);
  while (start < most && a.charCodeAt(start) === b.charCodeAt(start)) start++;
  let end = 0;
  while (end < most - start && a.charCodeAt(a.length - 1 - end) === b.charCodeAt(b.length - 1 - end)) end++;
  // Never a pair beyond the BMP cut at either edge (CodeMirror counts UTF-16 units: the change takes the whole character).
  const high = (text, at) => at > 0 && at <= text.length && (text.charCodeAt(at - 1) & 0xfc00) === 0xd800;
  while (start > 0 && (high(a, start) || high(b, start))) start--;
  const low = (text, at) => at < text.length && (text.charCodeAt(at) & 0xfc00) === 0xdc00;
  while (end > 0 && (low(a, a.length - end) || low(b, b.length - end))) end--;
  return { from: start, to: a.length - end, insert: b.slice(start, b.length - end) };
}

const startsOf = (lines) => {
  const starts = [0];
  for (const line of lines) starts.push(starts.at(-1) + line.length + 1);
  return starts;
};

/** Where each line of text `text` starts, and the line (from 0) place `at` is in: { starts, lineOf }. */
export function linesOfText(text) {
  const starts = [0];
  for (let at = text.indexOf("\n"); at >= 0; at = text.indexOf("\n", at + 1)) starts.push(at + 1);
  const lineOf = (at) => {
    let low = 0;
    let high = starts.length - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (starts[middle] <= at) low = middle;
      else high = middle - 1;
    }
    return low;
  };
  return { starts, lineOf };
}

/**
 * Text `a` made text `b`, by runs of whole lines: the lines of the two aligned (text-units.mjs linesAnchored; a last line, no break
 * after it, alike only another last line: lines are paired with their breaks), each run of lines between lines alike one change of
 * those whole lines, their breaks with them. [{ from, to, insert, first, last }] (of `a`, in order; `first` to `last` the lines of
 * `a` it replaces, counted from 0, `last` first - 1 for lines put in before line `first` alone), [] for the same text, null when the
 * lines are not aligned (never expected: the recheck's second round, its #0, a stack overflowed there). What the reader's whole text
 * is put over a file's by (./saving.mjs linewise).
 */
export function lineRuns(a, b) {
  if (a === b) return [];
  const aLines = a.split("\n");
  const bLines = b.split("\n");
  const aStarts = startsOf(aLines);
  const bStarts = startsOf(bLines);
  let pairs;
  try {
    pairs = linesAnchored(aLines, bLines).filter(([i, j]) => (i === aLines.length - 1) === (j === bLines.length - 1));
  } catch {
    return null;
  }
  const runs = [];
  let ai = 0;
  let bi = 0;
  for (const [i, j] of [...pairs, [aLines.length, bLines.length]]) {
    if (i > ai || j > bi) {
      const end = i === aLines.length;
      runs.push({ from: aStarts[ai], to: end ? a.length : aStarts[i], insert: b.slice(bStarts[bi], end ? b.length : bStarts[j]), first: ai, last: i - 1 });
    }
    ai = i + 1;
    bi = j + 1;
  }
  return runs;
}

// ---------- which line stands for which ----------
const LIKE_MOST = 10_000; // pairs of lines compared by their letters, at most, for two texts together
const LETTERS = 200; // of a line's beginning and of its end, what is compared
const ALIKE = 0.5; // the letters two lines share, of the letters of both
const WITHIN = 0.8; // or of the letters of the shorter (a short line gone on with)
const WITHIN_LEAST = 3;
// An empty last line (the text ends with a line break) is alike another's alone, never a blank line in the middle: it stands for the
// end of the text. Said by what no line can be.
const END = "\n";
const trimmed = (line) => (line === END ? END : line.trim());

// The letters of a line two by two, and how many there are of each.
function lettersOf(line) {
  let text = trimmed(line);
  if (text.length > 2 * LETTERS) text = text.slice(0, LETTERS) + text.slice(-LETTERS);
  const counts = new Map();
  for (let at = 1; at < text.length; at++) {
    const two = text.charCodeAt(at - 1) * 65536 + text.charCodeAt(at);
    counts.set(two, (counts.get(two) ?? 0) + 1);
  }
  return { size: Math.max(0, text.length - 1), counts };
}
// How alike two lines are (lettersOf's), 0 to 1; 0 for two that do not stand for each other.
function likeness(a, b) {
  const [less, more] = a.counts.size <= b.counts.size ? [a, b] : [b, a];
  let shared = 0;
  for (const [two, count] of less.counts) shared += Math.min(count, more.counts.get(two) ?? 0);
  const both = (2 * shared) / (a.size + b.size || 1);
  const least = Math.min(a.size, b.size);
  return both >= ALIKE || (least >= WITHIN_LEAST && shared / least >= WITHIN) ? both : 0;
}
// The lines of `a` and `b` that stand for each other by their letters: in order, the most alike taken together. None when there are
// more of them than `budget` has left.
function likeLines(a, b, budget) {
  if (a.length * b.length > budget.left) return [];
  budget.left -= a.length * b.length;
  const [as, bs] = [a.map(lettersOf), b.map(lettersOf)];
  const wide = b.length + 1;
  const like = new Float64Array(a.length * b.length);
  const best = new Float64Array((a.length + 1) * wide); // of the lines from i of `a` and from j of `b`
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      const each = (like[i * b.length + j] = likeness(as[i], bs[j]));
      best[i * wide + j] = Math.max(best[(i + 1) * wide + j], best[i * wide + j + 1], each && each + best[(i + 1) * wide + j + 1]);
    }
  }
  const pairs = [];
  for (let i = 0, j = 0; i < a.length && j < b.length; ) {
    const each = like[i * b.length + j];
    if (each && best[i * wide + j] === each + best[(i + 1) * wide + j + 1]) pairs.push([i++, j++]);
    else if (best[i * wide + j] === best[(i + 1) * wide + j]) i++;
    else j++;
  }
  return pairs;
}
const STEPS = [
  (a, b) => linesAnchored(a, b),
  (a, b) => linesAnchored(a.map(trimmed), b.map(trimmed)),
  likeLines,
  (a, b) => (a.length === b.length ? a.map((_, at) => [at, at]) : []),
];
function pairsOf(step, a, b, budget) {
  if (a.length === 1 && b.length === 1) return [[0, 0]];
  const pairs = [];
  let [x, y] = [0, 0];
  const between = (i, j) => {
    if (i > x && j > y && step + 1 < STEPS.length) for (const [p, q] of pairsOf(step + 1, a.slice(x, i), b.slice(y, j), budget)) pairs.push([x + p, y + q]);
  };
  for (const [i, j] of STEPS[step](a, b, budget)) {
    between(i, j);
    pairs.push([i, j]);
    [x, y] = [i + 1, j + 1];
  }
  between(a.length, b.length);
  return pairs;
}
/**
 * The lines of `a` (an array of a text's lines) that stand for a line of `b`, unchanged or changed: [[i, j]] in order. Lines of `a`
 * between two pairs with none of `b` there were taken away, lines of `b` with none of `a` put in; both, they cannot be told apart.
 */
export function linePairs(a, b) {
  const ended = (lines) => (lines.at(-1) === "" ? [...lines.slice(0, -1), END] : lines);
  return pairsOf(0, ended(a), ended(b), { left: LIKE_MOST });
}

/**
 * Text `a` made text `b` by what became of each line (linePairs): [{ from, to, insert, first, last }] of `a`, in order and apart, each
 *   - a line changed: its least change (changeBetween; its break is no part of it), `first` and `last` that line, counted from 0;
 *     its indentation changed too, two: the spaces and tabs it begins with, then the least change of the rest (a line indented
 *     again keeps the caret on the word it was at, the review's caret2 #5);
 *   - a line taken away, each by itself, its break with it (the break before it, for the lines the text ends with);
 *   - lines put in before line `first`: `from` and `to` where that line starts, `last` first - 1. After a last line that has no break
 *     (`after`: true): at the end of the text, a break first, `first` one past the last line. The last line is then no part of the
 *     change though its break is new (a log appended to: what the reader types on that line stays theirs);
 *   - lines that cannot be told apart (`whole`: true): `first` to `last` replaced by others, the least change of them all.
 * Where two stand at one place the lines put in come first. [] for the same text. Pure.
 */
export function lineEdits(a, b) {
  if (a === b) return [];
  const aLines = a.split("\n");
  const bLines = b.split("\n");
  const all = () => [{ ...changeBetween(a, b), first: 0, last: aLines.length - 1, whole: true }];
  let pairs;
  try {
    pairs = linePairs(aLines, bLines);
  } catch {
    return all(); // not aligned (never expected)
  }
  const aStarts = startsOf(aLines);
  const bStarts = startsOf(bLines);
  const edits = [];
  const put = (from, to, insert, first, last, more = null) => {
    const least = changeBetween(a.slice(from, to), insert);
    if (least) edits.push({ from: from + least.from, to: from + least.to, insert: least.insert, first, last, ...more });
  };
  let [x, y] = [0, 0];
  const between = (i, j) => {
    const end = i === aLines.length;
    const [from, to] = [aStarts[x], end ? a.length : aStarts[i]];
    const insert = () => b.slice(bStarts[y], end ? b.length : bStarts[j]);
    if (i > x && j > y) put(from, to, insert(), x, i - 1, { whole: true });
    else if (i > x) for (let line = x; line < i; line++) put(end ? aStarts[line] - 1 : aStarts[line], end ? aStarts[line + 1] - 1 : aStarts[line + 1], "", line, line);
    else if (j > y && end) put(a.length, a.length, `\n${insert()}`, x, x - 1, { after: true });
    else if (j > y) put(from, from, insert(), x, x - 1);
  };
  for (const [i, j] of pairs) {
    between(i, j);
    if (aLines[i] !== bLines[j]) {
      const [line, now, at] = [aLines[i], bLines[j], aStarts[i]];
      const [was, is] = [indentOf(line), indentOf(now)];
      if (line.slice(0, was) !== now.slice(0, is) && was < line.length && is < now.length) {
        put(at, at + was, now.slice(0, is), i, i);
        put(at + was, at + line.length, now.slice(is), i, i);
      } else put(at, at + line.length, now, i, i);
    }
    [x, y] = [i + 1, j + 1];
  }
  between(aLines.length, bLines.length);
  return withEdits(a, edits) === b ? edits : all(); // what they make is the text itself, or they are none (never expected)
}

const indentOf = (line) => /^[ \t]*/.exec(line)[0].length;

/** Text `text` with `edits` ([{ from, to, insert }], in order and apart) put in. Pure. */
export function withEdits(text, edits) {
  const parts = [];
  let at = 0;
  for (const { from, to, insert } of edits) {
    parts.push(text.slice(at, from), insert);
    at = to;
  }
  parts.push(text.slice(at));
  return parts.join("");
}

/**
 * Text `a` (the editor's) made text `b` (the file's: another program's write taken in) as lineEdits' changes, so that the caret and
 * the selection, where the view stands and the reader's undo stay where they are on every line it did not change, and on their own
 * line of those it did (one least change across two places took the caret to its start, and the key typed next went into the other
 * program's line: the LaTeX acceptance's first finding of 2026-12-15). [{ from, to, insert }] (of `a`, in order), [] for the same text.
 */
export const followChanges = (a, b) => lineEdits(a, b).map(({ from, to, insert }) => ({ from, to, insert }));

/**
 * The changes of `edits` (lineEdits' of text `a`, or lineRuns') that changes `mine` (the reader's, a ChangeSet of `a`; null for none)
 * touch: one of a line theirs is on (from the line it begins in to the line it ends in: a line break taken away joins two lines, both
 * touched), or lines put in between two lines one of theirs spans. Lines put in right before the line one of theirs begins in touch
 * nothing (they go before it, theirs stays on its line); neither do two changes on lines next to each other. What another program
 * changed is put under the reader's without a card only when none is touched (the text page's merge: docs/folders.md "Plain text";
 * the LaTeX acceptance's third finding: two places changed far apart, a card every time).
 */
export function runsTouched(a, edits, mine) {
  if (!mine || mine.empty || !edits?.length) return [];
  const { lineOf } = linesOfText(a);
  const spans = [];
  mine.iterChangedRanges((fromA, toA) => spans.push([lineOf(fromA), lineOf(toA)]));
  let at = 0; // the first of theirs that ends on this edit's line or after it: none before it touches it, or any edit after
  return edits.filter(({ first, last }) => {
    while (at < spans.length && spans[at][1] < first) at++;
    if (at === spans.length) return false;
    return last >= first ? spans[at][0] <= last : spans[at][0] < first;
  });
}
