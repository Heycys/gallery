import { COL_LAST, ROW_LAST, lettersOf } from "../sheet.mjs";
import { parseFormula } from "./parse.mjs";
import { FormulaError } from "./tokens.mjs";
import { sheetText } from "./typed.mjs";

// A formula's text with its addresses moved, as Excel moves them when a formula is copied (docs/folders.md "Excel workbooks", "Its
// formulas"): what is fixed ($) stays, the rest goes by as many rows and columns; every other character stays as it is written. Used
// for a filled or pasted formula, and for the cells of a shared formula, whose text only its first cell has (./parse.mjs reads it).
//   - An address moved off the sheet: #REF! where a formula is copied; round to the sheet's other end where it is a shared formula's
//     (`wrap`: a cell of a shared formula is said by its distance, and Excel counts it round).
//   - A range whose corners change sides (B$5:B3 moved down three rows) is written with its first corner first, as Excel does.
//   - Cut and put elsewhere (takenFormula) it goes on reading the cells it read: those taken with it where they are now, the others where
//     they were, by their sheet's name once it stands on another.

/** An address as it is written: node `ref` of ./parse.mjs (its place r1, c1, r2, c2 and what of it is fixed). */
export function addressText({ r1, c1, r2, c2, ar1, ac1, ar2, ac2, whole, ranged }) {
  const row = (r, fixed) => `${fixed ? "$" : ""}${r + 1}`;
  const col = (c, fixed) => `${fixed ? "$" : ""}${lettersOf(c)}`;
  if (whole === "cols") return `${col(c1, ac1)}:${col(c2, ac2)}`;
  if (whole === "rows") return `${row(r1, ar1)}:${row(r2, ar2)}`;
  const first = `${col(c1, ac1)}${row(r1, ar1)}`;
  return ranged ? `${first}:${col(c2, ac2)}${row(r2, ar2)}` : first;
}

/** The formulas of one fill whose addresses are kept, at most. */
const KNOWN_MOST = 1_000;

const turned = (at, by, last) => (((at + by) % (last + 1)) + last + 1) % (last + 1);

/** Node `ref` moved by `rows` and `cols` (a new one), its corners in order; null where it leaves the sheet (never with `wrap`). */
export function moveRef(ref, rows, cols, { wrap = false } = {}) {
  const go = (at, fixed, by, last) => (fixed ? at : wrap ? turned(at, by, last) : at + by);
  const out = { ...ref, r1: go(ref.r1, ref.ar1, rows, ROW_LAST), r2: go(ref.r2, ref.ar2, rows, ROW_LAST), c1: go(ref.c1, ref.ac1, cols, COL_LAST), c2: go(ref.c2, ref.ac2, cols, COL_LAST) };
  if (Math.min(out.r1, out.r2, out.c1, out.c2) < 0 || Math.max(out.r1, out.r2) > ROW_LAST || Math.max(out.c1, out.c2) > COL_LAST) return null;
  if (out.r1 > out.r2) [out.r1, out.r2, out.ar1, out.ar2] = [out.r2, out.r1, out.ar2, out.ar1];
  if (out.c1 > out.c2) [out.c1, out.c2, out.ac1, out.ac2] = [out.c2, out.c1, out.ac2, out.ac1];
  return out;
}

/**
 * Formula `text` as it reads `rows` down and `cols` right of where it stands ("" and up and left: negative), or null when it is no
 * formula that can be read (what it means elsewhere is then not known: nothing is written for it). `known`: a Map of one fill's own, where
 * the addresses of a text it moves again and again are kept (KNOWN_MOST texts), so that it is read once.
 */
export function moveFormula(text, rows, cols, { wrap = false, known = null } = {}) {
  let refs = known?.get(text);
  try {
    refs ??= parseFormula(text).refs;
  } catch (error) {
    if (error instanceof FormulaError) return null;
    throw error;
  }
  if (known && known.size < KNOWN_MOST) known.set(text, refs);
  if (rows === 0 && cols === 0) return text;
  let out = "";
  let from = 0;
  for (const ref of refs) {
    if ((ref.ar1 && ref.ar2 && ref.ac1 && ref.ac2) || (ref.whole === "cols" && cols === 0) || (ref.whole === "rows" && rows === 0)) continue;
    const moved = moveRef(ref, rows, cols, { wrap });
    out += text.slice(from, ref.at) + (moved ? addressText(moved) : "#REF!");
    from = ref.end;
  }
  return out + text.slice(from);
}

/**
 * Formula `text` of a cell cut out of block `from` ({ sheet (its name), r1, c1, r2, c2 }) and put `rows` and `cols` further on, on sheet `to`
 * (its name). Null as moveFormula.
 */
export function takenFormula(text, { from: block, rows, cols, to }) {
  let refs;
  try {
    ({ refs } = parseFormula(text));
  } catch (error) {
    if (error instanceof FormulaError) return null;
    throw error;
  }
  const same = (a, b) => a.toLowerCase() === b.toLowerCase();
  let out = "";
  let from = 0;
  for (const ref of refs) {
    if (ref.book || ref.to || (ref.sheet !== null && !same(ref.sheet, block.sheet))) continue;
    const inside = !ref.whole && Math.min(ref.r1, ref.r2) >= block.r1 && Math.max(ref.r1, ref.r2) <= block.r2 && Math.min(ref.c1, ref.c2) >= block.c1 && Math.max(ref.c1, ref.c2) <= block.c2;
    const address = inside ? addressText({ ...ref, r1: ref.r1 + rows, r2: ref.r2 + rows, c1: ref.c1 + cols, c2: ref.c2 + cols }) : text.slice(ref.at, ref.end);
    const sheet = inside ? (ref.sheet === null ? null : to) : ref.sheet === null && !same(to, block.sheet) ? block.sheet : ref.sheet;
    const named = sheet === null ? "" : sheet === ref.sheet ? text.slice(ref.from, ref.at) : `${sheetText(sheet)}!`;
    out += `${text.slice(from, ref.from ?? ref.at)}${named}${address}`;
    from = ref.end;
  }
  return out + text.slice(from);
}

/** The formula of a shared formula's cell: `text` as its first cell `from` ({ row, col }) has it, at `to`. Null as moveFormula. */
export const sharedFormula = (text, from, to) => moveFormula(text, to.row - from.row, to.col - from.col, { wrap: true });
