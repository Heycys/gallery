import { align } from "./changes.mjs";

// A file's lines compared (the page of a local folder's
// Markdown document under review shows what changed of the file that shows nowhere on the page, a front matter's line,
// a comment, a link's definition, line endings, as its lines: docs/folders.md "The review"). Plain: the lines of each
// text without their endings, aligned as the review aligns its rows (changes.mjs align: the longest run of lines in
// order, past ALIGN_MOST the lines each side holds once first), each line kept, taken out or added; a run of kept lines
// longer than twice CONTEXT between changes, and those before the first and after the last beyond CONTEXT, one row
// saying how many. What a line cannot say is said apart: the byte order mark, the line endings, the newline at the end.

const CONTEXT = 3; // kept lines shown around a change
const ROWS_MOST = 2000; // rows answered at most (the rest counted: `more`)

// A text's lines without their endings (a final newline ending its last line, not starting one more), and its facts.
function linesOf(text) {
  const body = text.startsWith("﻿") ? text.slice(1) : text;
  const lines = body.split(/\r\n|\n|\r/);
  if (lines.length > 1 && lines.at(-1) === "") lines.pop();
  const crlf = (body.match(/\r\n/g) ?? []).length;
  const lf = (body.match(/(?<!\r)\n/g) ?? []).length;
  const cr = (body.match(/\r(?!\n)/g) ?? []).length;
  const most = Math.max(crlf, lf, cr);
  const eol = most === 0 ? null : [crlf, lf, cr].filter((count) => count > 0).length > 1 ? "mixed" : crlf === most ? "crlf" : cr === most ? "cr" : "lf";
  return { lines, bom: text.startsWith("﻿"), eol, finalNewline: /[\r\n]$/.test(body) };
}

// Each line of `xs` and `ys` (two files' lines) kept, taken out or added, in order: [{ kind, text, a?, b? }].
function stepsOf(xs, ys) {
  const steps = [];
  let [i, j] = [0, 0];
  for (const [x, y] of [...align(xs, ys), [xs.length, ys.length]]) {
    while (i < x) steps.push({ kind: "del", text: xs[i], a: ++i });
    while (j < y) steps.push({ kind: "add", text: ys[j], b: ++j });
    if (x < xs.length && y < ys.length) steps.push({ kind: "same", text: xs[x], a: ++i, b: ++j });
  }
  return steps;
}

/**
 * Every line of `after`, in order, with the lines of `before` it took out where they were (a plain page's version shown
 * whole in 历史版本, stage P5): [{ kind: "same" | "del" | "add", text, a?, b? }], nothing folded; `before` null: each line of
 * `after` kept.
 */
export function fileSteps(before, after) {
  const b = linesOf(after).lines;
  return before === null ? b.map((text, at) => ({ kind: "same", text, b: at + 1 })) : stepsOf(linesOf(before).lines, b);
}

// What a line cannot say about itself, of two already-read texts' facts (`linesOf`'s): { bom?, eol?, finalNewline? },
// each only where it changed, [before's, after's].
function factsFrom(a, b) {
  const file = {};
  if (a.bom !== b.bom) file.bom = [a.bom, b.bom];
  if (a.eol !== b.eol && a.eol && b.eol) file.eol = [a.eol, b.eol];
  if (a.finalNewline !== b.finalNewline) file.finalNewline = [a.finalNewline, b.finalNewline];
  return file;
}

/**
 * What a line cannot say about itself, `before`'s and `after`'s compared (the byte order mark, the line endings, the
 * newline at the end): { bom?, eol?, finalNewline? }, as fileLines' own `file`, each only where it changed. Cheaper than
 * fileLines (no lines compared, no rows): a history list of many versions (editor/service.mjs listHistory, 历史版本) that
 * already reads two versions' whole text for its block-level counts can add this beside them, at no more than the one
 * pass `linesOf` makes over each text.
 */
export function fileFacts(before, after) {
  return factsFrom(linesOf(before), linesOf(after));
}

/**
 * The lines of `before` and `after` compared: { rows: [{ kind: "same" | "del" | "add", text, a?, b? } | { kind: "skip",
 * count }] (a, b: the line's number in `before`, in `after`, from 1), file: { bom?, eol?, finalNewline? } (each that
 * changed, [before's, after's]), changed (how many lines were taken out or added), added, removed (how many of each: a
 * plain page's 历史版本 counts them, stage P5), more? (rows past ROWS_MOST left out) }.
 */
export function fileLines(before, after) {
  const a = linesOf(before);
  const b = linesOf(after);
  const steps = stepsOf(a.lines, b.lines);
  const added = steps.filter((step) => step.kind === "add").length;
  const removed = steps.filter((step) => step.kind === "del").length;
  const changed = added + removed;
  // Kept lines far from any change, one row saying how many.
  const near = new Array(steps.length).fill(false);
  steps.forEach((step, at) => {
    if (step.kind === "same") return;
    for (let k = Math.max(0, at - CONTEXT); k <= Math.min(steps.length - 1, at + CONTEXT); k++) near[k] = true;
  });
  const rows = [];
  let skipped = 0;
  steps.forEach((step, at) => {
    if (near[at]) {
      if (skipped) rows.push({ kind: "skip", count: skipped });
      skipped = 0;
      rows.push(step);
    } else skipped += 1;
  });
  if (skipped && rows.length) rows.push({ kind: "skip", count: skipped });
  return { rows: rows.slice(0, ROWS_MOST), file: factsFrom(a, b), changed, added, removed, ...(rows.length > ROWS_MOST ? { more: rows.length - ROWS_MOST } : {}) };
}
