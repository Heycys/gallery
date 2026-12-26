import { MIN_COLUMN_WIDTH } from "../../components/table/index.mjs";

// What the tools that size a table's columns (widths.mjs) write where the page shows the table narrower than its widths
// (the kit's render/kit/tables/given.js: in a text the outline, a scrollbar or a small window narrows, its columns narrow with
// it). The file keeps the widths at the text's full width, so a column dragged there is given the width that shows its edge
// where the pointer holds it, the others left as the file has them. Found by asking the kit's own rule (`sizing.shown`), so
// that letting go moves nothing.

const NEAR = 0.05; // px
const NEARLY = 8; // px
const WIDEST = 100000; // px: no column is dragged past it
const sum = (widths) => widths.reduce((total, width) => total + width, 0);
const rounded = (width) => Math.round(width * 100) / 100;
const down = (width) => Math.floor(width * 100) / 100;

// The point between `from` (where `holds` is true) and `to` (where it is not) at which it stops holding.
function lastHeld(from, to, holds) {
  for (let step = 0; step < 40 && Math.abs(to - from) > 0.004; step++) {
    const middle = (from + to) / 2;
    if (holds(middle)) from = middle;
    else to = middle;
  }
  return from;
}

/**
 * The widths that show column `index` as `wanted` px, `read` of the widths shown ("edge": its right edge from the table's
 * left one; "width": its own width), the others `widths` (px each: what the file has). `sizing`: the kit's
 * (components/table/page.mjs tableSizing). Where they show as they are (they fit the text, or it has its full width) the
 * column takes the way itself, in whole pixels; else the width nearest the one it has at which it shows as wanted.
 */
export function columnShown(sizing, widths, index, wanted, read = "edge") {
  const before = read === "edge" ? sum(widths.slice(0, index)) : 0;
  const own = (width) => widths.map((other, c) => (c === index ? width : other));
  const plain = own(Math.max(MIN_COLUMN_WIDTH, Math.round(wanted - before)));
  if (!sizing || sizing.full <= sizing.room || sum(plain) <= sizing.room) return plain;
  const at = (width) => { const shown = sizing.shown(own(width)); return read === "edge" ? sum(shown.slice(0, index + 1)) : shown[index]; };
  const now = Math.max(widths[index], MIN_COLUMN_WIDTH);
  const off = at(now) - wanted;
  if (Math.abs(off) <= NEAR) return own(now);
  if (off > 0) return own(at(MIN_COLUMN_WIDTH) > wanted ? MIN_COLUMN_WIDTH : rounded(lastHeld(MIN_COLUMN_WIDTH, now, (width) => at(width) <= wanted)));
  let most = now + (wanted - at(now));
  while (at(most) < wanted && most < WIDEST) most = now + (most - now) * 2;
  return own(rounded(lastHeld(most, now, (width) => at(width) >= wanted)));
}

/**
 * The widths at which the table fills the text by its last column, the others showing as they do (`now`: the widths shown;
 * `given`: the file's), or null where they leave it too little. In a text narrower than its full width a table sized to that
 * (or NEARLY) or past it keeps the others' widths in the file; one that fills the text at less, or is narrower than it, is
 * given all of them anew, each in what shows of the text now.
 */
export function filledByLast(sizing, now, given) {
  const last = now.length - 1;
  const rest = (widths) => sum(widths.slice(0, -1));
  const ending = (widths, width) => (width < MIN_COLUMN_WIDTH ? null : widths.map((other, c) => (c === last ? down(width) : other)));
  if (sizing.full > sizing.room && sum(now) > sizing.room - 1) return sum(given) > sizing.full - NEARLY ? ending(given, sizing.full - rest(given)) : sizing.showing(now);
  const filled = ending(now, sizing.room - rest(now));
  return filled && sizing.showing(filled);
}

/**
 * The widths that show the table's right edge `edge` px from its left one, dragged by its last column from where it `filled`
 * the text (filledByLast): past the text the column takes the way, short of it the others stay as they show there, and what
 * shows is what is given.
 */
export function lastShown(sizing, filled, edge) {
  if (edge >= sizing.room) return columnShown(sizing, filled, filled.length - 1, edge);
  const others = sizing.shown(filled).slice(0, -1).map(rounded);
  return [...others, Math.max(MIN_COLUMN_WIDTH, Math.round(edge - sum(others)))];
}
