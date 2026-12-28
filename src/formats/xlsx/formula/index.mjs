import { FORMULA_DROPPED, readSheet } from "../sheet.mjs";
import { formulaOf } from "../store.mjs";
import { textOf } from "../strings.mjs";
import { readTables } from "../tables.mjs";
import { createContext } from "./context.mjs";
import { isExcels } from "./names.mjs";
import { createFormulaIndex, openDepends } from "./refs.mjs";

// The formulas of an Excel workbook (docs/folders.md "Excel workbooks", "Its formulas"): read, their references moved, what a change
// touches, and the results Gallery is sure of. Pure, as the reader is; the index is made in a worker, the rest is asked on the
// server's thread.
//   ./tokens.mjs    a formula cut into its pieces      ./parse.mjs      the pieces read into a tree
//   ./move.mjs      a formula as it reads elsewhere    ./context.mjs    what its names, tables and sheets stand for
//   ./refs.mjs      the index of what every formula reads, and the formulas a change touches
//   ./values.mjs    Excel's values and how one is made into another    ./functions.mjs   one formula worked out
//   ./names.mjs     Excel's own functions, their arguments and prefixes (names.json)
//   ./check.mjs     whether a file may hold a formula: Excel opens none it does not take
//   ./format.mjs    the number format a formula gives a cell that has none
//   ./typed.mjs     a formula as a person types it, and as a file writes it: the one made into the other
//   ./calculate.mjs what a change makes of the workbook: the new results, and the cells no result is known of

export { calculate } from "./calculate.mjs";
export { calculates } from "./functions.mjs";
export { checkFormula } from "./check.mjs";
export { moveFormula, sharedFormula, takenFormula } from "./move.mjs";
export { parseFormula } from "./parse.mjs";
export { createFormulaIndex, indexBuffers, indexBytes, openDepends } from "./refs.mjs";
export { excelFunction } from "./names.mjs";
export { FormulaError, readTokens } from "./tokens.mjs";
export { fileFormula, typedFormula, typedFunctions } from "./typed.mjs";
export { formatOfFormula } from "./format.mjs";

/** The formulas of a text of their own a workbook may have to be edited (a shared formula is one, however many cells it has). */
export const FORMULAS_MOST = 200_000;

/**
 * The formulas of workbook `book` (../index.mjs readBook's, of package `pkg`) read, every sheet's: { ok: true, index (./refs.mjs: its
 * buffers, indexBuffers, may cross to another thread), tables, count } or { ok: false, problem }: "formulas" (more than FORMULAS_MOST),
 * "part" (a sheet read only in part: which formulas there are is not known).
 */
export async function readFormulas(pkg, book, { limits, most = FORMULAS_MOST } = {}) {
  const tables = (await readTables(pkg, book.sheets)) ?? [];
  const index = createFormulaIndex(contextOf(book, tables));
  for (let sheet = 0; sheet < book.sheets.length; sheet += 1) {
    const { kind, part } = book.sheets[sheet];
    if (kind !== "worksheet" || !part) continue;
    const meta = await readSheet(pkg, part, {
      limits,
      errors: book.errors,
      onBatch(batch) {
        for (let at = 0; at < batch.count; at += 1) {
          const f = batch.f[at];
          if (f === 0 || index.count > most) continue;
          const formula = f === FORMULA_DROPPED ? { type: "dropped", text: null, ref: null, anchor: null } : formulaOf(textOf(batch.formulas, f - 1));
          index.add(sheet, { row: batch.row[at], col: batch.col[at], kind: batch.kind[at], text: null, formula });
        }
      },
    });
    if (index.count > most) return { ok: false, problem: "formulas" };
    if (meta.degraded && meta.degraded.reason !== "merges") return { ok: false, problem: "part" };
  }
  return { ok: true, index: index.finish(), tables, count: index.count };
}

const contextOf = (book, tables) => createContext({ sheets: book.sheets.map((sheet) => sheet.name), names: book.names ?? [], tables, builtin: isExcels });

/** The formulas of `book` asked: the index and tables readFormulas gave (./refs.mjs openDepends), for calculate's `book.depends`. */
export const formulasOf = (book, { index, tables }) => openDepends(index, contextOf(book, tables));
