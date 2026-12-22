import { scan } from "../../editor/source/blocks.mjs";
import { hashText } from "./parse.mjs";
import { lineStart } from "./align.mjs";
import { classLook } from "./wraps.mjs";

// The runs of aligned blocks put.mjs writes (0.5.2's notes 6.5, 052-md-align). A Markdown file aligns and indents paragraphs and
// headings by wrapping a run of them, side by side and of one look, in `<div align="center">`, a blank line, their blocks, a blank line,
// `</div>` (`style="margin-left: 2em"` an indent: wraps.mjs); its page has no container there, each block of the run its look's
// classes (render.mjs aligned: doc-align-center, doc-indent-1). So that put writes such a run as the box it is in the file (its
// opening and closing lines as written while it stays, a block moved in or out of it, one of another look splitting it), it plans on
// two texts of its own: the view's and the engine's, each run a box of its own there (a blockquote marked `data-md-align`, which
// every box of the page holds: an item too, components/list HELD_TAGS), its blocks without their look's classes (the look the
// run's). In the view's the runs are the file's (`view.aligns`); in the engine's the runs of blocks side by side of one look (a block
// of another look, or of none, ends one; two the file wraps apart stay apart), each the box of the file's run it keeps the most
// blocks of (of its own look first), else one of its own. A run's id is made of its first block's: one the reader deleted and put
// back (undo) is the very run again, its bytes the store's (put.mjs `removed`). What put checks the new file by is the engine's
// result as it is.

/** The attribute that marks a run's box in the texts put plans by (its look: "left", "center", "right"). */
export const ALIGN_BOX = "data-md-align";
/** The run's indent there (levels, 0 to 8). */
export const INDENT_BOX = "data-md-indent";

const TEXT = /^(?:p|h[1-6])$/;
const LOOKS = /^doc-align-(?:left|center|right)$|^doc-indent-\d+$/;
const ANY_LOOK = /class="[^"]*\bdoc-(?:align-(?:center|right)|indent-[1-8])\b/;

/** Whether a unit of either tree (put.mjs's entries: { tag, scan }) is a run's box. */
export const isAlignBox = (entry) => entry?.tag === "blockquote" && (entry.scan?.node?.attrs ?? []).some((each) => each.name === ALIGN_BOX);

/** A run's box's look as its attributes say it: { align, indent }. */
export function boxLook(node) {
  const attrs = node?.attrs ?? [];
  const align = attrs.find((each) => each.name === ALIGN_BOX)?.value ?? "left";
  const indent = Number(attrs.find((each) => each.name === INDENT_BOX)?.value ?? 0);
  return { align: ["left", "center", "right"].includes(align) ? align : "left", indent: Number.isInteger(indent) && indent >= 0 && indent <= 8 ? indent : 0 };
}

// A paragraph's or a heading's look (its classes: components/align.mjs), or null for none.
const lookOf = (unit) => (TEXT.test(unit.tag) ? classLook(unit.classAttr?.value) : null);
const keyOf = (look) => `${look.align}:${look.indent}`;

// The ids, each a unit's: a scan's units' block ids.
const idsOf = (scanned) => new Set(scanned.units.map((unit) => unit.blockId).filter(Boolean));

// An id of a run, made of its first block's (`seed`), none of `taken`.
function runId(seed, taken) {
  for (let salt = 0; ; salt++) {
    const id = `ma${hashText(salt ? `${seed}#${salt}` : seed).slice(0, 10)}`;
    if (!taken.has(id)) {
      taken.add(id);
      return id;
    }
  }
}

// A text (`scanned` its scan) with each run a box of its own (`runs`: [{ id, look, members (scan's units, side by side, in order) }]) and its blocks'
// looks taken off: { text, shift } (`shift(at)`: where an offset of `text` before is in it).
function boxed(text, scanned, runs) {
  const edits = [];
  for (const run of runs) {
    const first = run.members[0];
    const last = run.members.at(-1);
    edits.push({ start: first.elStart, end: first.elStart, rank: 1, text: `<blockquote ${ALIGN_BOX}="${run.look.align}" ${INDENT_BOX}="${run.look.indent}" data-block-id="${run.id}">` });
    edits.push({ start: last.end, end: last.end, rank: 0, text: "</blockquote>" });
  }
  // Every look of a paragraph or a heading in it (a block of a run, one of no run: one the reader made whose look the file cannot
  // hold there is the run's anyway, put.mjs's check says so).
  for (const unit of scanned.units) {
    if (!TEXT.test(unit.tag) || !unit.classAttr) continue;
    const kept = unit.classAttr.value.split(/\s+/).filter((name) => name && !LOOKS.test(name));
    if (kept.length === unit.classAttr.value.split(/\s+/).filter(Boolean).length) continue;
    edits.push({ start: unit.classAttr.start, end: unit.classAttr.end, rank: 2, text: kept.length ? `class="${kept.join(" ")}"` : "" });
  }
  edits.sort((a, b) => a.start - b.start || a.rank - b.rank);
  let out = "";
  let cursor = 0;
  const marks = []; // [where an edit ends in the old text, how far what follows moved]
  let moved = 0;
  for (const edit of edits) {
    out += text.slice(cursor, edit.start) + edit.text;
    cursor = edit.end;
    moved += edit.text.length - (edit.end - edit.start);
    marks.push([edit.end, moved]);
  }
  out += text.slice(cursor);
  const shift = (at) => {
    let low = 0;
    let high = marks.length - 1;
    let found = 0;
    while (low <= high) {
      const middle = (low + high) >> 1;
      if (marks[middle][0] <= at) {
        found = marks[middle][1];
        low = middle + 1;
      } else high = middle - 1;
    }
    return at + found;
  };
  return { text: out, shift };
}

// Sibling units of a scan, by parent (null the page's), each list in the document's order.
function siblings(scanned) {
  const byParent = new Map();
  for (const unit of [...scanned.units].sort((a, b) => a.elStart - b.elStart)) {
    const key = unit.parent === null ? null : unit.parent;
    if (!byParent.has(key)) byParent.set(key, []);
    byParent.get(key).push(unit);
  }
  return byParent;
}

/**
 * The texts and the view put plans a write by where either side has a run of aligned blocks (the view's `aligns`, the engine's
 * blocks of a look): { view (the view with each run a unit of its own: type "wrap", `wrap.tag` "div", its look; its blocks' map
 * where they are in its text), was, now (scan's of the two texts), before, result (the two texts), blockOf (a run's id -> its first
 * block's) }; null where neither has one
 * (put plans on its own texts), { reason } where the view's runs are not where its text has them.
 */
export function alignPlan(view, was, now, before, result) {
  const fileRuns = view.aligns ?? [];
  if (fileRuns.length === 0 && !ANY_LOOK.test(result)) return null;
  const taken = new Set([...idsOf(was), ...idsOf(now)]);
  const md = view.md;
  // The view's runs: each the file's, its box's id made of its first block's.
  const wasUnits = new Map(was.units.filter((unit) => unit.blockId).map((unit) => [unit.blockId, unit]));
  const oldRuns = [];
  const runOf = new Map(); // a block's id -> its run in the file
  for (const run of fileRuns) {
    const members = run.members.map((ordinal) => wasUnits.get(view.units[ordinal]?.id));
    if (members.some((unit) => !unit)) return { reason: "map" };
    const id = runId(members[0].blockId, taken);
    const entry = { id, look: { align: run.align, indent: run.indent }, members, run, first: view.units[run.members[0]] };
    oldRuns.push(entry);
    for (const unit of members) runOf.set(unit.blockId, entry);
  }
  // The engine's runs: blocks side by side of one look, two of the file's runs apart (where one block of the one meets one of the
  // other) while neither block took its look now (of no run of the file's, or of its run's but another look). One that did joins
  // the run beside it: a run split (a block of it given another look) and undone is one run again, the file's bytes as they were
  // (052-md-align's review).
  const newRuns = [];
  for (const kids of siblings(now).values()) {
    let current = null;
    for (const unit of kids) {
      const look = lookOf(unit);
      const from = runOf.get(unit.blockId) ?? null;
      if (!look) {
        current = null;
        continue;
      }
      const took = !from || keyOf(from.look) !== keyOf(look);
      if (current && keyOf(current.look) === keyOf(look) && !(from !== current.last && !took && !current.took)) {
        current.members.push(unit);
        Object.assign(current, { last: from, took });
        continue;
      }
      current = { look, members: [unit], last: from, id: null, took };
      newRuns.push(current);
    }
  }
  // None on either side (the result's looks a table's, its columns' or its frame's: table-looks.mjs): put plans on its own texts.
  if (oldRuns.length === 0 && newRuns.length === 0) return null;
  // Each run of the file's the box of the run it keeps the most blocks of, of its own look first.
  const pairs = [];
  newRuns.forEach((run, index) => {
    const counts = new Map();
    for (const unit of run.members) {
      const from = runOf.get(unit.blockId);
      if (from) counts.set(from, (counts.get(from) ?? 0) + 1);
    }
    for (const [from, count] of counts) pairs.push({ from, run, index, same: keyOf(from.look) === keyOf(run.look), count });
  });
  pairs.sort((a, b) => Number(b.same) - Number(a.same) || b.count - a.count || a.index - b.index);
  const given = new Set();
  for (const pair of pairs) {
    if (given.has(pair.from) || pair.run.id) continue;
    pair.run.id = pair.from.id;
    given.add(pair.from);
  }
  for (const run of newRuns) run.id ??= runId(run.members[0].blockId ?? `#${run.members[0].id}`, taken);

  const plannedBefore = boxed(before, was, oldRuns);
  const plannedResult = boxed(result, now, newRuns);
  const planWas = scan(plannedBefore.text);
  const planNow = scan(plannedResult.text);
  // The view's runs as units of its own (after its units: a unit's ordinal its place in the list), each spanning its two HTML
  // blocks and all between, under the prefixes its blocks stand in.
  const units = [...view.units];
  for (const entry of oldRuns) {
    const [open, close] = [entry.run.open, entry.run.close];
    const record = { id: entry.id, type: "wrap", start: open[0], end: close[1], prefix: md.slice(lineStart(md, open[0]), open[0]), parent: entry.first.parent, containers: entry.first.containers, inside: entry.first.containers, wrap: { tag: "div", open, close, align: entry.look.align, indent: entry.look.indent } };
    Object.defineProperty(record, "node", { value: { type: "alignRun", position: { start: { offset: open[0] }, end: { offset: close[1] } }, children: entry.run.members.map((ordinal) => view.units[ordinal].node) }, enumerable: false });
    units.push(record);
  }
  const blocks = view.blocks.map((block) => ({ ...block, at: plannedBefore.shift(block.at), end: plannedBefore.shift(block.end) }));
  const planned = { ...view, text: plannedBefore.text, units, blocks };
  Object.defineProperty(planned, "parsed", { value: view.parsed, enumerable: false });
  const blockOf = new Map([...oldRuns, ...newRuns].map((run) => [run.id, run.members[0].blockId]));
  return { view: planned, was: planWas, now: planNow, before: plannedBefore.text, result: plannedResult.text, blockOf };
}
