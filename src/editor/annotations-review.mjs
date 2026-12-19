import { squash } from "../shared/annotations.mjs";
import { align } from "./source/changes.mjs";
import { fileLines, fileSteps } from "./source/lines.mjs";

// What the reader is shown and the Agent told of a Gallery document changing around its 批注 (W7; docs/editor.md "Where each stands"), of two
// of its versions as their pages see them, block by block (./source/changes.mjs blockWords: the words of each block that has
// some of its own, with its data-block-id), as a plain page's are line by line (../server/web-notes-review.mjs): pure.
//   noteReview   待你确认's 对比: the blocks around a note's, the version it was made at against the one an Agent said it acted
//                on at; by the note's blocks' ids, else by its words, else (neither found) the files' lines around its words.
//   blockEdits   what the reader changed in Gallery since the notes were last copied, block by block: copied to the Agent
//                first (我已经直接改过的), so that it does not change them back from an old copy of the file (D10).
//   reviewRows   the same 对比 of two texts' lines (a plain page's, W6: ../server/web-notes-review.mjs says it; a Gallery
//                document's note placed by neither its blocks nor its words, lineReview), by ./source/lines.mjs' steps.
//   editsFrom    where among a document's versions the reader's own edits since the last copy start (W7b's review: the
//                copy's version, or an Agent's write after it; never past what history may have thinned away), either kind's.
//   writers      who wrote between two of its versions (W7b's review: 待你确认's rows the reader changed themselves said so).
// A Markdown file's notes (md-notes-review, D8 of md-annotate; docs/folders.md "Notes on a Markdown file") take the same, on its
// view, and three more of its .md's own lines:
//   marksReview  待你确认's 对比 where its words show no change around the note and its file is another (marks changed: `**x**`
//                to `__x__`, a link put on words): the .md's lines around the note's (reviewRows), its words' 对比 otherwise.
//   lineBefore   the line of one version standing where a line of the next does (a note's place said of the later one).
//   linesTouchedBy  the lines an Agent's writes changed, for those rows the reader changed themselves (`mine`, W7b's review).
//   readerEdits  what the reader changed since the notes were last copied, line by line of the file (a plain page's, W6: shared
//                with ../server/web-notes-review.mjs): the Agent edits the .md by its lines, which have no block ids, and marks
//                changed alone are a change there.
//
// Blocks are matched by their ids where both versions have them, else by their words: a block whose words changed is one row
// taken out and one put in, side by side; one that has an id on one side only (an Agent's block given its id by the reader's
// first edit or note there, docs/editor.md "Ids"; one whose id an Agent dropped) is the same block while its words are, and
// one whose words changed as it was given its id is the change of that block (paired).

/** The blocks shown each side of a note's own. */
export const BLOCKS_AROUND = 1;
/** The lines shown each side of a note's own line (reviewRows). */
export const REVIEW_AROUND = 5;
/** The most characters of a block's words a row shows (around where it changed). */
export const ROW_WIDTH = 160;
/** The most of the reader's changes listed (the rest counted). */
export const EDITS_MOST = 20;
// The most characters either side of a change an edit says, and of what changed itself.
const EDIT_AROUND = 10;
const EDIT_WIDTH = 200;

// How many characters `a` and `b` share at their start, and at their end beyond that.
function shared(a, b) {
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let end = 0;
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  return { start, end };
}
// `text` cut to `width` characters from about `at` (a little before it), "…" where it was cut.
function cut(text, at = 0, width = ROW_WIDTH) {
  if (text.length <= width) return text;
  const from = Math.max(0, Math.min(at - 24, text.length - width));
  return `${from > 0 ? "…" : ""}${text.slice(from, from + width)}${from + width < text.length ? "…" : ""}`;
}
const oneLine = (text) => String(text ?? "").replace(/\s+/g, " ").trim();

/**
 * The blocks of two versions (blockWords') kept, changed, taken out or added, in order: [{ kind: "same" | "del" | "add", was?,
 * is?, a?, b? }] (`was` the block of `before`, `is` of `after`; a, b their places from 1). A block of one id on both sides is
 * one block: its words the same, "same"; else "del" then "add". A block whose id the other side does not have (none, or given
 * or dropped since) is matched by its words: the same words, "same" (an id written into its tag alone is no change).
 */
export function blockSteps(before, after) {
  const idsOf = (blocks) => new Set(blocks.map((block) => block.id).filter(Boolean));
  const keyIn = (other) => (block) => (block.id && other.has(block.id) ? `#${block.id}` : `=${squash(block.text)}`);
  const xs = before.map(keyIn(idsOf(after)));
  const ys = after.map(keyIn(idsOf(before)));
  const steps = [];
  let [i, j] = [0, 0];
  for (const [x, y] of [...align(xs, ys), [xs.length, ys.length]]) {
    while (i < x) steps.push({ kind: "del", was: before[i], a: ++i });
    while (j < y) steps.push({ kind: "add", is: after[j], b: ++j });
    if (x < xs.length && y < ys.length) {
      const [was, is] = [before[x], after[y]];
      if (oneLine(was.text) === oneLine(is.text)) steps.push({ kind: "same", was, is, a: ++i, b: ++j });
      else steps.push({ kind: "del", was, a: ++i }, { kind: "add", is, b: ++j });
    }
  }
  return steps;
}

/**
 * The steps of blockSteps that are one block changed: a "del" and the "add" right after it, of one id, or the del of a block with
 * no id and the add of one whose id `before` does not have (its words changed as it was given its id: the reader's edit of an
 * Agent's block, docs/editor.md "Ids"). A Set of the places of those dels in `steps`.
 */
export function changedPairs(steps) {
  const given = new Set(steps.filter((step) => step.was?.id).map((step) => step.was.id));
  const pairs = new Set();
  steps.forEach((step, at) => {
    const next = steps[at + 1];
    if (step.kind !== "del" || next?.kind !== "add") return;
    if (step.was.id ? next.is.id === step.was.id : Boolean(next.is.id) && !given.has(next.is.id)) pairs.add(at);
  });
  return pairs;
}

// Whether `block` is (or is in) one of the blocks `ids` names.
const holds = (ids, block) => Boolean(block) && (ids.has(block.id) || (block.within ?? []).some((id) => ids.has(id)));

/**
 * Where the reader's own edits since 复制批注 last took the notes start among a document's `versions` (its history's list,
 * oldest first: { version, time, by }; its last the file now), walking back from the last: the last not the reader's (an Agent's
 * write, the first kept: by null), or the one that copy was of (`copiedVersion`, kept by `copied`, ISO; a file that keeps only
 * when: the last kept by then). `whole` the first of them kept with none thinned away between (history.mjs wholeFrom): a walk
 * that reaches it with neither found may have passed an Agent's version gone from the history, which the reader's edits would
 * then be told with. { from } (its place; -1: none before them, nothing to say) or { unsure: true } (W7b's review).
 */
export function editsFrom(versions, { copied = "", copiedVersion = "", whole = 0 } = {}) {
  const since = copied ? Date.parse(copied) : -Infinity;
  for (let at = versions.length - 1; at >= 0; at--) {
    const version = versions[at];
    const then = Date.parse(version.time) <= since;
    if (version.by !== "reader" || (then && (!copiedVersion || version.version === copiedVersion))) return { from: at };
    if (at === whole && whole > 0) return { unsure: true };
  }
  return { from: -1 };
}

/**
 * Who wrote between two of a document's `versions` (history's list, oldest first: { version, time, by }), from the one at `from`
 * to the one at `to` (places in it; `to` past the last: the file now, not kept), `whole` as editsFrom's: { agent: [the places of
 * those not the reader's after `from`, to `to`], reader (whether one is the reader's) }, or null where it cannot be told (a place
 * not kept, `to` before `from`, or a stretch reaching before `whole`: a version gone there may be anyone's).
 */
export function writers(versions, from, to, { whole = 0 } = {}) {
  if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < 0 || to < from || to >= versions.length || from < whole) return null;
  const agent = [];
  let reader = false;
  for (let at = from + 1; at <= to; at++) {
    if (versions[at].by === "reader") reader = true;
    else agent.push(at);
  }
  return { agent, reader };
}

/**
 * Whether a block was touched by an Agent's writes: `steps` blockSteps' of each of them (the version before it against it), a
 * block of those changed (taken out, put in) by its id or its words. A function of a block (blockWords'), true where it was.
 */
export function touchedBy(stepsOfEach) {
  const keys = new Set();
  for (const steps of stepsOfEach) {
    for (const step of steps) {
      if (step.kind === "same") continue;
      const block = step.kind === "add" ? step.is : step.was;
      if (block.id) keys.add(`#${block.id}`);
      keys.add(`=${squash(block.text)}`);
    }
  }
  return (block) => Boolean(block) && ((Boolean(block.id) && keys.has(`#${block.id}`)) || keys.has(`=${squash(block.text)}`));
}

/**
 * The rows of 待你确认's 对比 by lines: `before` and `after` compared line by line, the rows whose line of `before` is within
 * REVIEW_AROUND of `line` (the line of `before` the note's words are on; the lines `after` put in their place among them), or,
 * `line` null (its words are no line of the file: a script of the page's wrote them), the first rows of what changed. Each row {
 * kind: "same" | "del" | "add" | "skip", text, a?, b?, count? }, its text cut to ROW_WIDTH around where it changed (a line taken
 * out and the one put in its place cut alike). Returns { rows, near (whether a row is a change), changed (lines taken out or
 * added in the whole file) }. `agent` (linesTouchedBy's, of the Agent's writes between the two: a Markdown file's; none: not
 * known) marks a change the Agent did not touch `mine` (the reader's own edit): a line taken out and the one put in its place
 * are the Agent's where either was touched, as noteReview's blocks.
 */
export function reviewRows(before, after, line, { agent = null } = {}) {
  const whole = fileLines(before, after);
  let rows;
  if (Number.isSafeInteger(line) && line >= 1) {
    const steps = fileSteps(before, after);
    let last = 0;
    rows = steps.filter((step) => {
      const at = step.kind === "add" ? last + 0.5 : step.a;
      if (step.kind !== "add") last = step.a;
      return at >= line - REVIEW_AROUND && at <= line + REVIEW_AROUND + 0.5;
    });
  } else rows = whole.rows.slice(0, REVIEW_AROUND * 2 + 2);
  // Whose a change is (`agent`): its own line's and its partner's, in a run of lines taken out then put in the one at its place
  // among the others where the run takes out as many as it puts in (each line changed), else the last taken out and the first put in.
  const partner = new Map();
  if (agent) {
    for (let index = 0; index < rows.length;) {
      const run = [];
      while (index < rows.length && (rows[index].kind === "del" || rows[index].kind === "add")) run.push(index++);
      if (run.length === 0) index++;
      const dels = run.filter((at) => rows[at].kind === "del");
      const adds = run.filter((at) => rows[at].kind === "add");
      const pairs = dels.length === adds.length ? dels.map((at, n) => [at, adds[n]]) : dels.length && adds.length ? [[dels.at(-1), adds[0]]] : [];
      for (const [del, add] of pairs) partner.set(del, add).set(add, del);
    }
  }
  // A line taken out right before the one put in its place: both cut from where they part.
  const shown = rows.map((row, index) => {
    if (row.kind === "skip") return { kind: "skip", count: row.count };
    const pair = row.kind === "del" && rows[index + 1]?.kind === "add" ? rows[index + 1] : row.kind === "add" && rows[index - 1]?.kind === "del" ? rows[index - 1] : null;
    const at = pair ? shared(row.text, pair.text).start : 0;
    const own = Boolean(agent) && row.kind !== "same" && !agent(row.text) && !(partner.has(index) && agent(rows[partner.get(index)].text));
    return { kind: row.kind, text: cut(row.text, at), ...(row.a ? { a: row.a } : {}), ...(row.b ? { b: row.b } : {}), ...(own ? { mine: true } : {}) };
  });
  return { rows: shown, near: shown.some((row) => row.kind === "del" || row.kind === "add"), changed: whole.changed };
}

/**
 * The line of `before` standing where line `line` of `after` does (two texts of a file): a line kept, its own number there; one
 * put in, the last line of `before` kept or taken out before it (1 at least), which reviewRows' rows of `before` around it hold.
 * Null for no such line of `after`.
 */
export function lineBefore(before, after, line) {
  if (!Number.isSafeInteger(line) || line < 1) return null;
  let last = 0;
  for (const step of fileSteps(before, after)) {
    if (step.b === line) return step.kind === "same" ? step.a : Math.max(1, last);
    if (step.kind !== "add") last = step.a;
  }
  return null;
}

/**
 * The lines an Agent's writes changed: `writes` [[the file before one, after it]] (two texts each); a function of a line's text
 * (without its ending), true where one of them took such a line out or put one in.
 */
export function linesTouchedBy(writes) {
  const keys = new Set();
  for (const [was, is] of writes) for (const step of fileSteps(was, is)) if (step.kind !== "same") keys.add(step.text);
  return (text) => keys.has(String(text ?? ""));
}

/**
 * 待你确认's 对比 of a Markdown file's note (D8 of md-annotate): its words first (`blocks`, noteReview's of the two versions'
 * views), and where those show no change around the note while the .md is another (its marks changed alone: `**x**` to `__x__`,
 * a link put on words, a heading's level; its words the same), the file's own lines (`beforeSource`, `afterSource`) around the
 * note's line in `beforeSource` (`line`; null: none known) instead: { unit: "line", line, rows, near, changed } (reviewRows,
 * `agent` its rows the Agent did not touch), where those lines changed, or where no block's words changed anywhere (what changed
 * then is lines elsewhere: said by how many; with no line known, the first rows of it). Else `blocks` as they are: a change of
 * words elsewhere said by blocks, no change at all said so. Null `blocks` (neither version has its blocks or words): null
 * (lineReview then).
 */
export function marksReview(beforeSource, afterSource, blocks, { line = null, agent = null } = {}) {
  if (!blocks || blocks.near || beforeSource === afterSource) return blocks;
  const known = Number.isSafeInteger(line) && line >= 1 ? line : null;
  if (known === null && blocks.changed > 0) return blocks;
  const lines = reviewRows(beforeSource, afterSource, known, { agent });
  if (!lines.near && blocks.changed > 0) return blocks;
  return { unit: "line", line: known, ...lines };
}

/**
 * 待你确认's 对比 of a Gallery document's note: `before` and `after` its versions' words (blockWords), `anchor` the note's
 * ({ blocks, quote }). The rows of the blocks around its own: those its blocks' ids name (in either version), else the first
 * whose words hold its quote's, BLOCKS_AROUND rows each side; a row { kind: "same" | "del" | "add", text } cut to ROW_WIDTH
 * around where it changed (a block taken out and the one put in its place cut alike). Returns { unit: "block", rows, near
 * (whether a row is a change), changed (blocks taken out, added or changed in the whole document) }, or null where neither
 * version has its blocks or its words (lineReview then). `agent` (W7b's review: touchedBy's, of the Agent's writes between the
 * two; none: not known) marks a change of rows the Agent did not touch `mine` (the reader's own edits, said so): a block changed
 * (taken out and put in) is the Agent's when either side of it was touched.
 */
export function noteReview(before, after, anchor, { agent = null } = {}) {
  const steps = blockSteps(before, after);
  const pairs = changedPairs(steps);
  const ids = new Set(anchor?.blocks ?? []);
  // Its blocks, and the other side of a block of theirs changed as it was given its id (paired: changedPairs).
  let mine = steps.map((step, at) => (holds(ids, step.was) || holds(ids, step.is) || (pairs.has(at) && holds(ids, steps[at + 1].is)) || (pairs.has(at - 1) && holds(ids, steps[at - 1].was)) ? at : -1)).filter((at) => at >= 0);
  if (mine.length === 0) {
    const words = squash(anchor?.quote ?? "").slice(0, 40);
    if (words) mine = steps.map((step, at) => ([step.was, step.is].some((block) => block && squash(block.text).includes(words)) ? at : -1)).filter((at) => at >= 0).slice(0, 1);
  }
  if (mine.length === 0) return null;
  let first = Math.max(0, mine[0] - BLOCKS_AROUND);
  let last = Math.min(steps.length - 1, mine.at(-1) + BLOCKS_AROUND);
  // A block's words changed (taken out, put in) shown whole: both sides of it, never one at the window's edge.
  if (steps[first].kind === "add" && steps[first - 1]?.kind === "del") first -= 1;
  if (steps[last].kind === "del" && steps[last + 1]?.kind === "add") last += 1;
  // Of the Agent's (agent): a change whose block, or the other side of the block it is a change of, an Agent's write touched.
  const theirs = (at) => {
    const step = steps[at];
    const side = (each) => (each.kind === "add" ? each.is : each.was);
    const other = pairs.has(at) ? steps[at + 1] : pairs.has(at - 1) ? steps[at - 1] : null;
    return agent(side(step)) || (other ? agent(side(other)) : false);
  };
  const window = steps.slice(first, last + 1);
  const rows = window.map((step, index) => {
    const text = oneLine((step.kind === "add" ? step.is : step.was).text);
    const pair = step.kind === "del" && window[index + 1]?.kind === "add" ? window[index + 1] : step.kind === "add" && window[index - 1]?.kind === "del" ? window[index - 1] : null;
    const at = pair ? shared(text, oneLine((pair.kind === "add" ? pair.is : pair.was).text)).start : 0;
    const own = agent && step.kind !== "same" && !theirs(first + index);
    return { kind: step.kind, text: cut(text, at), ...(own ? { mine: true } : {}) };
  });
  const changed = steps.filter((step, at) => step.kind === "add" || (step.kind === "del" && !pairs.has(at))).length;
  return { unit: "block", rows, near: rows.some((row) => row.kind !== "same"), changed };
}

/**
 * The same of a note neither version places by its blocks or its words (no id, words gone): the files' own lines
 * (`beforeSource`, `afterSource`) around the first line of `beforeSource` holding the first words of its quote (none: the first
 * rows of what changed), as a plain page's (../server/web-notes-review.mjs reviewRows): { unit: "line", line, rows, near, changed }.
 * `line` (a Markdown file's: where its note was in `beforeSource`, the lines it was last placed on, whose words may be written
 * with marks between them there) takes the place of the first words' line; `agent` is reviewRows'.
 */
export function lineReview(beforeSource, afterSource, anchor, { line: given = null, agent = null } = {}) {
  let line = Number.isSafeInteger(given) && given >= 1 ? given : null;
  if (line === null) {
    const first = String(anchor?.quote ?? "").split("\n")[0].trim().slice(0, 12);
    const at = first ? beforeSource.indexOf(first) : -1;
    line = at < 0 ? null : beforeSource.slice(0, at).split("\n").length;
  }
  return { unit: "line", line, ...reviewRows(beforeSource, afterSource, line, { agent }) };
}

// One change of the reader's in a block, as an edit says it: the part of `was` and of `now` that differ, EDIT_AROUND characters
// of what they share either side.
function changeOf(was, now) {
  const { start, end } = shared(was, now);
  const from = Math.max(0, start - EDIT_AROUND);
  const part = (text) => {
    const to = Math.min(text.length, text.length - end + EDIT_AROUND);
    const middle = text.slice(from, to);
    return `${from > 0 ? "…" : ""}${middle.length > EDIT_WIDTH ? `${middle.slice(0, EDIT_WIDTH)}…` : middle}${to < text.length ? "…" : ""}`;
  };
  return { before: part(was), after: part(now) };
}
const whole = (text) => {
  const line = oneLine(text);
  return line.length > EDIT_WIDTH ? `${line.slice(0, EDIT_WIDTH)}…` : line;
};

/**
 * What the reader changed of `before` into `after` (two versions' words, blockWords': the one before their edits, and the last
 * of them), block by block: a block whose words changed as the part of them that changed (with a few characters around it), a
 * block taken out or added as it is (EDIT_WIDTH at most), each with its id. Returns { edited: [{ block (its data-block-id, ""
 * for none), before, after }], more (how many past EDITS_MOST) }.
 */
export function blockEdits(before, after) {
  const steps = blockSteps(before, after);
  const pairs = changedPairs(steps);
  const edits = [];
  for (let index = 0; index < steps.length; index++) {
    const step = steps[index];
    if (step.kind === "same") continue;
    const next = steps[index + 1];
    if (pairs.has(index)) {
      edits.push({ block: next.is.id, ...changeOf(oneLine(step.was.text), oneLine(next.is.text)) });
      index++;
    } else if (step.kind === "del") edits.push({ block: step.was.id ?? "", before: whole(step.was.text), after: "" });
    else edits.push({ block: step.is.id ?? "", before: "", after: whole(step.is.text) });
  }
  const said = edits.filter((edit) => edit.before || edit.after);
  return { edited: said.slice(0, EDITS_MOST), more: Math.max(0, said.length - EDITS_MOST) };
}

/**
 * What the reader changed of `before` into `after` (two versions of the file: the one before their edits, and the last of
 * them), each run of lines taken out and put in its place: a line changed into one line as the part of it that changed (with a
 * few characters around it); lines taken out or added as they are (EDIT_WIDTH at most). Returns { edited: [{ line (of `after`),
 * before, after }], more (how many past EDITS_MOST) }. A plain page's (W6, ../server/web-notes-review.mjs says it) and a Markdown
 * file's (its .md's lines: the Agent edits it by them, a block's shadow id is none of the file's, and a change of marks alone is
 * one of its lines).
 */
export function readerEdits(before, after) {
  if (before === after) return { edited: [], more: 0 };
  const steps = fileSteps(before, after);
  const edits = [];
  let lastB = 0;
  for (let index = 0; index < steps.length;) {
    if (steps[index].kind === "same") {
      lastB = steps[index].b;
      index++;
      continue;
    }
    const dels = [];
    const adds = [];
    for (; index < steps.length && steps[index].kind !== "same"; index++) (steps[index].kind === "del" ? dels : adds).push(steps[index]);
    if (dels.length === adds.length) {
      dels.forEach((was, at) => { if (was.text !== adds[at].text) edits.push({ line: adds[at].b, ...changeOf(was.text, adds[at].text) }); });
    } else {
      const joined = (list) => {
        const text = list.map((step) => step.text.trim()).join(" ⏎ ");
        return text.length > EDIT_WIDTH ? `${text.slice(0, EDIT_WIDTH)}…` : text;
      };
      edits.push({ line: adds[0]?.b ?? lastB + 1, before: joined(dels), after: joined(adds) });
    }
    if (adds.length) lastB = adds.at(-1).b;
  }
  return { edited: edits.slice(0, EDITS_MOST), more: Math.max(0, edits.length - EDITS_MOST) };
}
