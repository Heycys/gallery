import { FormulaError, checkFormula } from "./formula/index.mjs";
import { ERRORS, PatchError, createResults } from "./patch/index.mjs";

// The way from words typed into cells to one change of the workbook (docs/folders.md "Editing a workbook"), the layers between them
// joined and nothing else: an edit is what a cell is given, { sheet (its place in the workbook), row, col, kind?, value?, format? },
// the cell of ./patch/index.mjs with its sheet.
//   editOf(place, input)         what ./input.mjs readInput made of the words → the edit
//   changedBy(edits)             what ./formula/calculate.mjs is told of them
//   changeOf(book, edits, outcome)   the change ./patch/ makes: the edits and, with them, every result they make another (`outcome`,
//                                calculate's answer): the new one where it is known, none where it is not. No formula the edits touch
//                                keeps its old result. Where calculate could not tell which they are ("many"), nothing is written.
//                                changing(…) is the same as a generator: there may be a million of them, and others are to have their turn
// A formula is the file's own text (./formula/typed.mjs makes it of what somebody typed), and one Excel does not open a file with is
// refused here, the last place there is before a file is made ("formula", with the reason and place of ./formula/check.mjs).
// Pure: no file, no Node.

/** What `input` (readInput's) gives the cell at `place` ({ sheet, row, col }). Throws PatchError ("long", "formula"). */
export function editOf({ sheet, row, col }, input) {
  if (input.kind === "refused") throw new PatchError(input.why, { row, col });
  if (input.kind === "formula") {
    try {
      checkFormula(input.value, { books: input.books });
    } catch (error) {
      if (!(error instanceof FormulaError)) throw error;
      throw new PatchError("formula", { row, col, why: error.reason, at: error.at, what: error.what });
    }
  }
  const number = input.formatId ?? input.format;
  return { sheet, row, col, kind: input.kind, ...(input.kind === "empty" ? {} : { value: input.value }), ...(number === undefined ? {} : { format: { number } }) };
}

/** `edits` as calculate takes them (`changed`): a format alone changes no value. */
export const changedBy = (edits) =>
  edits.filter(({ kind }) => kind !== undefined).map(({ sheet, row, col, kind, value }) => ({ sheet, row, col, ...(kind === "formula" ? { formula: value } : { value: kind === "empty" ? null : kind === "error" ? { error: value } : value }) }));

// A formula's result as its cell holds it; none for an error no cell says by itself (#CALC!, read from an array's cell).
const resultOf = (value) => {
  switch (typeof value) {
    case "number":
      return { kind: "number", value };
    case "boolean":
      return { kind: "bool", value };
    case "string":
      return { kind: "text", value };
    default:
      return ERRORS.has(value.error) ? { kind: "error", value: value.error } : null;
  }
};

/** How many results are gone through between two moments others may have (a generator's yield). */
const STRETCH = 1_024;

/**
 * The change (patchBook's) that `edits` and their `outcome` (calculate's, of changedBy(edits)) are in `book` (readBook's): { sheets:
 * [{ part, cells (the edits of that sheet), results (every other formula's new one, in columns: patch/pack.mjs) }] }.
 */
export function* changing(book, edits, outcome) {
  if (outcome.refused) throw new PatchError(outcome.refused);
  const sheets = new Map(); // a sheet's place → { cells (its edits by their places), results }
  const sheetAt = (sheet) => {
    if (!sheets.has(sheet)) sheets.set(sheet, { cells: new Map(), results: createResults() });
    return sheets.get(sheet);
  };
  for (const { sheet, row, col, ...given } of edits) {
    const { cells } = sheetAt(sheet);
    const key = row * 16384 + col;
    cells.set(key, Object.assign(cells.get(key) ?? { row, col }, given, given.kind === "formula" ? { result: null } : {}));
  }
  const put = ({ sheet, row, col }, result) => {
    const { cells, results } = sheetAt(sheet);
    const cell = cells.size ? cells.get(row * 16384 + col) : undefined;
    if (!cell) results.add(row, col, result);
    else if (cell.kind === undefined) Object.assign(cell, { kind: "result", result });
    else if (cell.kind === "formula") cell.result = result; // (else no formula any more)
  };
  const { values, unknown } = outcome;
  for (let at = 0; at < values.length; at += 1) {
    put(values[at], resultOf(values[at].value));
    if (at % STRETCH === STRETCH - 1) yield;
  }
  for (let at = 0; at < unknown.length; at += 1) {
    put(unknown[at], null);
    if (at % STRETCH === STRETCH - 1) yield;
  }
  return { sheets: [...sheets].map(([sheet, { cells, results }]) => ({ part: book.sheets[sheet].part, cells: [...cells.values()], results: results.done() })) };
}

/** The same at one go. */
export function changeOf(book, edits, outcome) {
  const work = changing(book, edits, outcome);
  for (;;) {
    const step = work.next();
    if (step.done) return step.value;
  }
}
