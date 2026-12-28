import { textOf } from "../strings.mjs";
import { parseFormula } from "./parse.mjs";
import { GROUP } from "./refs.mjs";
import { unknown } from "./values.mjs";

// The cells SUBTOTAL passes over (docs/folders.md "Excel workbooks", "Its formulas"): those whose own formula calls SUBTOTAL or AGGREGATE,
// wherever in it, so that a total of totals counts nothing twice; and the rows hidden. SUBTOTAL(101 …) to (111 …) pass over every one of
// those, SUBTOTAL(1 …) to (11 …) over none, but over all as soon as a filter of the sheet leaves something out: whether one does is not
// read here, so that a hidden row with anything in it is not known to them.
// Which cells call them is looked for once in the texts of the workbook's formulas (an index's do not change), when the first SUBTOTAL is
// worked out: a workbook without one is not gone through.

const PIECE = 1 << 16; // bytes of texts gone through between two looks at the clock
const CALLED = /SUBTOTAL|AGGREGATE/gi;
const latin = new TextDecoder("latin1");
const known = new WeakMap(); // index -> { at (the bytes gone through), texts (those that say one of the names), columns }

const lowest = (list, value, of = (each) => each) => {
  let [low, high] = [0, list.length];
  while (low < high) {
    const mid = (low + high) >> 1;
    if (of(list[mid]) < value) low = mid + 1;
    else high = mid;
  }
  return low;
};

// The cells of an index that call them: "sheet,col" -> [{ sheet, col, top, bottom, run, unsure (Excel's way with it was not asked) }], in
// their order.
function callersOf(index, spend) {
  let found = known.get(index);
  if (!found) known.set(index, (found = { at: 0, texts: new Set(), columns: null }));
  if (found.columns) return found.columns;
  const { bytes, ends } = index.texts;
  while (found.at < bytes.length) {
    const piece = latin.decode(bytes.subarray(found.at, found.at + PIECE + 8)); // a name cut in two is in this one
    for (const { index: at } of piece.matchAll(CALLED)) found.texts.add(lowest(ends, found.at + at + 1));
    found.at += PIECE;
    spend(PIECE >> 8);
  }
  const columns = new Map();
  const add = (sheet, col, top, bottom, run, unsure) => {
    const key = `${sheet},${col}`;
    if (!columns.has(key)) columns.set(key, []);
    columns.get(key).push({ sheet, col, top, bottom, run, unsure });
  };
  const { group, run } = index;
  for (let g = 0; g < index.count; g += 1) {
    if ((g & 0xffff) === 0) spend(PIECE >> 8);
    const kind = group.kind[g];
    const lost = kind === GROUP.LOST || group.text[g] < 0;
    if (!lost && !found.texts.has(group.text[g])) continue;
    const says = lost ? "unsure" : saysOf(textOf(index.texts, group.text[g]));
    if (says === null) continue;
    const [bottom, right] = [group.bottom[g], group.right[g]];
    const several = kind !== GROUP.PLAIN && kind !== GROUP.SHARED && (kind !== GROUP.ARRAY || bottom !== group.row[g] || right !== group.col[g]);
    if (several) for (let col = group.col[g]; col <= right; col += 1) add(group.sheet[g], col, group.row[g], bottom, -1, true);
    else for (let r = group.runs[g]; r < group.runs[g + 1]; r += 1) add(group.sheet[g], run.col[r], run.top[r], run.bottom[r], r, says === "unsure");
  }
  for (const list of columns.values()) list.sort((a, b) => a.top - b.top);
  found.columns = columns;
  return columns;
}
// Whether a formula's text calls one of them: "called", null, or "unsure" (AGGREGATE without its _xlfn. is no function to Excel).
function saysOf(text) {
  let calls;
  try {
    ({ calls } = parseFormula(text));
  } catch {
    return "unsure";
  }
  if (calls.has("SUBTOTAL")) return "called";
  if (!calls.has("AGGREGATE")) return null;
  return /_xlfn\.AGGREGATE *\(/.test(text) ? "called" : "unsure";
}

/**
 * The cells of workbook `book` SUBTOTAL goes over, its formulas as `depends` (./refs.mjs openDepends) has them: totalled(area, fn, { byHand
 * (it passes over every hidden row), scan, spend (./functions.mjs cx's) }) calls fn(value) of those of an area that are not blank, row by row.
 */
export const createTotalled = (book, depends) => (area, fn, { byHand, scan, spend }) => {
  const { s, r1, c1, r2, c2 } = area;
  const passed = new Map(); // row -> the columns passed over in it
  for (const { index, gone } of depends.parts) {
    for (const [, list] of callersOf(index, spend)) {
      if (list[0].sheet !== s || list[0].col < c1 || list[0].col > c2) continue;
      for (let i = lowest(list, r1, ({ bottom }) => bottom); i < list.length && list[i].top <= r2; i += 1) {
        const { col, top, bottom, run, unsure } = list[i];
        for (let row = Math.max(top, r1); row <= Math.min(bottom, r2); row += 1) {
          spend(1);
          if (run >= 0 && gone.size && gone.has(index.run.ord[run] + row - index.run.top[run])) continue;
          if (unsure) throw unknown("subtotal");
          if (!passed.has(row)) passed.set(row, []);
          passed.get(row).push(col);
        }
      }
    }
  }
  const all = book.sheets[s]?.store?.hiddenRows() ?? [];
  const hidden = new Set(all.subarray?.(lowest(all, r1), lowest(all, r2 + 1)));
  spend(hidden.size);
  let top = r1;
  for (const row of [...new Set([...passed.keys(), ...hidden])].sort((a, b) => a - b)) {
    if (row > top) scan({ s, r1: top, c1, r2: row - 1, c2 }, fn);
    top = row + 1;
    if (hidden.has(row) && byHand) continue;
    let left = c1;
    for (const col of [...(passed.get(row) ?? []).sort((a, b) => a - b), c2 + 1]) {
      if (col > left) scan({ s, r1: row, c1: left, r2: row, c2: col - 1 }, hidden.has(row) ? unclear : fn);
      left = col + 1;
    }
  }
  if (top <= r2) scan({ s, r1: top, c1, r2, c2 }, fn);
};
const unclear = () => {
  throw unknown("hidden");
};
