import { READABLE, columnKind } from "./auto-column-widths.ts";
import { READING_WIDTH } from "../../../shared/media.mjs";
import { contentBox } from "../../../shared/table-across.mjs";
import { columnCells } from "../../../shared/table-slots.mjs";
import { cellText } from "./cells.js";

// Columns at the widths the reader gave them (--doc-column-width; layout.js manualLayout) where the text is narrower
// than they are together (docs/render.md, "Table layout internals"; the user's 2026-12-26: 明明可以刚好铺满放得下，
// 不知道为什么就是触发了宽表的左右滚动). The widths were given against the document's text at its full width (its 正文宽度,
// --doc-content-max-width: 712px, 648 or 776; in a column of a 分栏 its share of that). When the outline, the page's
// scrollbar, a small window or a split view takes some of the text, the columns narrow in proportion by as much: a table
// that fitted the text fills what is left of it, one made wider goes past it by as much as it did, and scrolls (or is
// placed past the text, 宽表格, across.js). None narrows below what it holds still reads well at (floorsOf): a table all at
// its floors is as wide as they are, and scrolls. What shows alone is narrowed: the file keeps the widths, and they are
// back once the text has the room. How wide a table comes out follows the text, and the widths given, without a step:
// a column dragged wider in a narrowed table takes it past the text by as much as the pointer went.

const sum = (values) => values.reduce((total, value) => total + value, 0);

/**
 * The room a table's frame has once the document's text has its full width, px, from the `room` it has now. What holds the
 * table takes as much of the text whatever its width (a callout, a list item), but a column of a 分栏 has its share of the row,
 * less the gaps (columns.css; beside the others at that width, stacked as they may be now).
 */
export function fullRoom(wrapper, room) {
  const page = wrapper.closest(".doc-page");
  const text = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--doc-content-max-width")) || READING_WIDTH;
  const inside = (element) => contentBox(element).width;
  if (!page || !(inside(page) > 0)) return Math.max(text, room); // no page laid out
  const ratioOf = (column) => parseFloat(getComputedStyle(column).getPropertyValue("--doc-column-ratio")) || 1;
  const full = (element) => {
    if (element === page) return Math.max(text, inside(page));
    const row = element.parentElement;
    if (!element.classList.contains("doc-column")) return full(row) - (inside(row) - inside(element));
    const columns = [...row.children].filter((each) => each.classList.contains("doc-column"));
    const gaps = (parseFloat(getComputedStyle(row).columnGap) || 0) * (columns.length - 1);
    return (full(row) - gaps) * ratioOf(element) / sum(columns.map(ratioOf)) - (element.getBoundingClientRect().width - inside(element));
  };
  return full(wrapper.parentElement) - (inside(wrapper.parentElement) - room);
}

// `widths` brought down to `room` px together (between the floors' sum and their own), each in the same proportion, one
// that would go below its floor at it.
function scaledTo(widths, floors, room) {
  const held = new Set();
  for (;;) {
    const free = widths.map((_, index) => index).filter((index) => !held.has(index));
    const factor = (room - sum([...held].map((index) => floors[index]))) / sum(free.map((index) => widths[index]));
    const low = free.filter((index) => widths[index] * factor < floors[index]);
    if (low.length === 0) return widths.map((width, index) => (held.has(index) ? floors[index] : width * factor));
    for (const index of low) held.add(index);
  }
}

// How far widths `total` px together go past a text that is `full` px at its full width; under a pixel is none.
const past = (total, full) => (total < full + 1 ? 0 : total - full);

/**
 * The columns `widths` (px each) in a text of `room` px, `full` px at its full width: as they are where they fit it, else
 * narrowed to fill it, or to go past it by as much as they do at its full width; none below its floor. floors(widths) → px
 * each, read only for a table that narrows.
 */
export function givenWidths(widths, room, full, floors) {
  const total = sum(widths);
  const over = past(total, full);
  if (!(room > 0) || total <= room || (over > 0 && full <= room)) return widths;
  const least = floors(widths);
  const wanted = Math.max(room, sum(least)) + over;
  if (wanted >= total) return widths;
  return wanted <= sum(least) ? least : scaledTo(widths, least, wanted);
}

/**
 * The other way: the widths to give columns that are to show as `shown` (px each, filling the text or going past it) in it,
 * for the page editor's tools: those that fill the text, or go as far past it, at its full width too.
 */
export function widthsShowing(shown, room, full, floors) {
  const total = sum(shown);
  if (!(room > 0) || full <= room || total < room - 0.5) return shown;
  const low = new Set(); // narrower than what they hold: at such a floor whatever the text
  let widths = shown;
  for (let round = 0; round <= shown.length; round++) {
    const wanted = full + Math.max(0, total - Math.max(room, sum(floors(widths))));
    const kept = sum([...low].map((index) => shown[index]));
    const factor = (total - kept) / (wanted - kept);
    if (!(factor > 0 && factor < 1)) return low.size === 0 || round > 0 ? widths : shown;
    widths = shown.map((width, index) => (low.has(index) ? width : width / factor));
    const least = floors(widths);
    const lower = shown.map((_, index) => index).filter((index) => !low.has(index) && least[index] > shown[index] + 0.01);
    if (lower.length === 0) return widths;
    for (const index of lower) low.add(index);
  }
  return widths;
}

const PICTURE = 120; // px: a column holding a picture stays this wide (or as wide as the picture), the kit's own column's least
const GIVES = 4; // px less kept for each px a column was given too few to hold something whole

/**
 * The floors of a table's columns by what their cells hold (`slots`: its cells; `measure`: layout.js createCellMeasurer;
 * `measureText`: a text's width in the table's font), for givenWidths: floors(widths) → px each. They are the allocator's
 * (auto-column-widths.ts): a number whole on its line, a short field too (up to READABLE.compactMaxProtectedWidth, past it
 * its longest word), a header its longest word; prose READABLE.narrativeMinWidth, or its longest word; paths or long
 * identifiers READABLE.tokenHeavyMinWidth; a run of inline code or a number range whole. Prose and paths ask for no more
 * than a third of the room (`room`: a narrow screen's), so that two or three such columns wrap before they scroll. A cell
 * merged over several columns keeps its longest word in what they come to. No floor is wider than the width given, and what
 * the column breaks at that width already holds it the less the more it lacks (GIVES), so that a floor follows the width
 * given without a step.
 */
export function floorsOf(slots, room, measure, measureText) {
  const share = room / 3;
  const longest = READABLE.compactMaxProtectedWidth; // a longer word is a run that breaks anywhere (styles/page.css)
  const columns = Array.from({ length: slots.columns }, (_, c) => {
    const cells = columnCells(slots, c).map((cell) => ({
      header: cell.tagName === "TH" && cell.getAttribute("scope") !== "row",
      text: cellText(cell),
      number: cell.classList.contains("number"),
      width: measure(cell), word: measure.word(cell), piece: measure.piece(cell), run: measure.run(cell),
      picture: Math.max(0, ...[...cell.querySelectorAll("img:not(.doc-link-mention-icon)")].map((image) => Math.min(PICTURE, (Number(image.getAttribute("width")) || PICTURE) + READABLE.cellPadding))),
    }));
    const body = cells.filter((cell) => !cell.header);
    const read = columnKind(cells.find((cell) => cell.header)?.text ?? "", body.map((cell) => cell.text).filter(Boolean), measureText);
    const kind = cells.some((cell) => cell.number) ? "number" : read;
    const words = body.map((cell) => (kind === "number" || (kind === "compact" && cell.width <= longest) ? cell.width
      : kind === "compact" && cell.word <= longest ? cell.word
        : kind !== "token-heavy" && cell.piece <= longest ? cell.piece : 0));
    // What the column is to hold on a line, px each, and the least it is wide.
    return {
      whole: [...cells.map((cell) => cell.run), ...words, ...cells.filter((cell) => cell.header).map((cell) => cell.word)].filter(Boolean),
      least: Math.max(READABLE.hardMinWidth, ...cells.map((cell) => cell.picture), kind === "narrative" ? Math.min(READABLE.narrativeMinWidth, share) : kind === "token-heavy" ? Math.min(READABLE.tokenHeavyMinWidth, share) : 0),
    };
  });
  const merged = [...slots.places].filter(([, { cols }]) => cols > 1).map(([cell, { c, cols }]) => ({ c, cols, word: measure.word(cell) }));
  const kept = (width, given) => (width <= given ? width : given - (width - given) * GIVES);
  return (widths) => {
    const floors = columns.map(({ whole, least }, c) => Math.min(widths[c], Math.max(least, ...whole.map((width) => kept(width, widths[c])))));
    for (const { c, cols, word } of merged) {
      const over = Array.from({ length: cols }, (_, index) => c + index);
      const given = sum(over.map((index) => widths[index]));
      const held = sum(over.map((index) => floors[index]));
      const lacks = kept(word, given) - held;
      if (lacks > 0) for (const index of over) floors[index] += (widths[index] - floors[index]) * (lacks / (given - held));
    }
    return floors;
  };
}
