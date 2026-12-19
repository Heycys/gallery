// 固定前几列 of a table (docs/render.md "A table's columns that stay"; docs/folders.md "CSV and JSONL"): a database's table
// (render/kit/database/table.js) and a CSV's or a JSONL's (editor/page/data-view), the same rules for both. The first `count`
// columns the table shows stand still as it scrolls sideways, each sticky at its place past what stands at their left (a
// database's 32px of row handles, a data file's row numbers: `lead`) and the frozen columns before it, the others passing
// under them.
// - How many is a count, of the columns shown (hidden ones are not counted: whoever asks gives the widths of the columns it
//   draws, in their order): Notion keeps an index (table_frozen_column_index); a count needs no change as columns are
//   renamed or moved.
// - They leave the view at least FROZEN_ROOM px for the columns that scroll, else none stands still (Notion's "Insufficient
//   space to freeze columns"); said again as the view is resized, so that a narrower window shows them scrolling.
// - What they cover is the scroll's padding at the left (frozenEdge): a cell brought into view by the keys clears them.
// Pure: no DOM; the widths are px.

/** The px of the view the frozen columns leave at least to those that scroll; more frozen than that: none stands still. */
export const FROZEN_ROOM = 120;

// The first `count` of `widths` added up.
function sumOf(widths, count) {
  let sum = 0;
  for (let at = 0; at < count && at < widths.length; at++) sum += Number(widths[at]) || 0;
  return sum;
}

/** How far the first `count` columns of `widths` reach from the view's left, `lead` px standing before them: what stands still. */
export const frozenEdge = (count, { widths, lead = 0 }) => lead + sumOf(widths, Math.max(0, count));

/**
 * Whether `count` frozen columns of `widths` (`lead` px before them) leave a view `room` px wide at least FROZEN_ROOM for
 * the rest. None always fits; so do any in a view of no width known (not laid out yet: 0).
 */
export function frozenFits(count, { widths, lead = 0, room = 0 }) {
  if (!room || count <= 0) return true;
  return frozenEdge(Math.min(count, widths.length), { widths, lead }) <= room - FROZEN_ROOM;
}

/**
 * How many columns stand still: `wanted` (a whole number; no more than there are columns), or none where that many do
 * not fit in a view `room` px wide.
 */
export function frozenCount(wanted, { widths, lead = 0, room = 0 }) {
  const count = Math.max(0, Math.min(Math.floor(Number(wanted)) || 0, widths.length));
  return count > 0 && frozenFits(count, { widths, lead, room }) ? count : 0;
}

/** Where each of the first `count` columns sticks: its left from the view's, past the lead and the frozen ones before it. */
export function frozenLefts(count, { widths, lead = 0 }) {
  const lefts = [];
  let left = lead;
  for (let at = 0; at < count && at < widths.length; at++) {
    lefts.push(left);
    left += Number(widths[at]) || 0;
  }
  return lefts;
}

/**
 * The widest the frozen column `at` may be dragged to with the `count` frozen ones still fitting in a view `room` px wide,
 * `least` at the least (floored: a lead of a fractional width, a data file's row numbers' 44.5px, rounded up would unfreeze
 * them).
 */
export function frozenMost(at, count, { widths, lead = 0, room = 0, least = 0 }) {
  return Math.max(least, Math.floor(room - FROZEN_ROOM - lead - (sumOf(widths, count) - (Number(widths[at]) || 0))));
}
