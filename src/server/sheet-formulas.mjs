import { FormulaError, calculates, checkFormula, fileFormula, formatOfFormula, moveFormula, parseFormula, sharedFormula, takenFormula, typedFormula, typedFunctions } from "../formats/xlsx/formula/index.mjs";
import { KIND } from "../formats/xlsx/index.mjs";

// The formulas of a workbook's edits (docs/folders.md "Editing a workbook"), for ./sheet-writes.mjs, which writes them: what a typed one
// is in the file, or why it is none; a cell's own as it is typed, and as the file has it; one moved to another cell.
//   - A cell of an edit says a formula by its words ("=SUM(A1:A9)") or, copied from the workbook, by the file's own text besides (`file`):
//     nothing of that is read another way, and it is held to what Excel opens all the same (checkFormula).
//   - Words pasted from elsewhere that are no formula Gallery writes (another workbook's cells, a program called) are a text.
//   - A copied formula may name another workbook ("[1]") only where this workbook lists one: those Gallery itself gave out (`books`).

/** What a formula may name in the workbook of `entry`; `edits` what its edits know (editsOf), `coming` the sheets a page is about to put in. */
export const workbookOf = (entry, edits, coming = null) => ({
  sheets: [...entry.book.sheets.map(({ name }) => name), ...(Array.isArray(coming) ? coming.slice(0, 100).filter((name) => typeof name === "string") : [])],
  names: entry.book.names ?? [], tables: edits.tables ?? [],
});

/** The names, and the tables and columns of each, an answer says at most. */
const NAMED_MOST = 1_000;

const booksIn = (text) => {
  try {
    const { refs, names } = parseFormula(text);
    return [...refs, ...names].map(({ book }) => book).filter((book) => /^\[\d+\]$/.test(book));
  } catch (error) {
    if (error instanceof FormulaError) return [];
    throw error;
  }
};
const failed = (error, before) => {
  if (!(error instanceof FormulaError)) throw error;
  return { why: error.reason, at: error.at + before, what: error.what };
};

/**
 * What the formula given to a cell is: `each` the cell of the edit ({ text, file, pasted }), `value` its words after "=", `place`
 * ({ sheet, row, col }) → { input } (as readInput gives one, for editOf) or { wrong: { why, at (in the words, with their "="), what } }.
 */
export function formulaInput({ workbook, edits }, place, each, value) {
  if (each.file !== undefined) {
    try {
      checkFormula(each.file, { books: edits.books, isName: () => false });
      return { input: { kind: "formula", value: each.file, books: edits.books } };
    } catch (error) {
      return { wrong: { ...failed(error, 1), at: null } };
    }
  }
  try {
    return { input: { kind: "formula", value: fileFormula(value, { ...workbook, place }) } };
  } catch (error) {
    const wrong = failed(error, 1);
    return each.pasted === true ? { input: { kind: "text", value: each.text }, asText: true } : { wrong };
  }
}

/**
 * The number format the formula of `input` gives a cell that has none, for editOf ({ formatId }, or nothing): of the cell it was copied
 * from (`each.format`), else as Excel does when one is typed. `store` the cells of its sheet, `display` what their formats say,
 * `brought(row, col)` the format the same edit gave a cell before this one ({ id, code }, or nothing).
 */
export function formatGiven(styles, display, store, brought, each, { kind, value }) {
  if (kind !== "formula") return {};
  if (each.format !== undefined) return each.format > 0 && (each.format < 164 || styles?.formats?.some(([id]) => id === each.format)) ? { formatId: each.format } : {};
  const found = formatOfFormula(parseFormula(value).tree, (row, col) => {
    const given = brought(row, col);
    if (given) return given;
    const xf = store.cell(row, col)?.xf ?? store.styleAt(row, col);
    return xf === undefined || xf === null ? null : { id: styles?.xfs?.[xf]?.format ?? 0, code: display.codeOf(xf) };
  });
  return !found ? {} : found.id !== undefined ? { formatId: found.id } : { format: found.code };
}

/** A cell's formula as the file has it where the cell stands (a shared one's moved there), or null: none, an array's, one not kept. */
export function fileTextOf(store, cell) {
  const formula = cell?.formula;
  if (formula?.type === "normal" || formula?.type === "shared") return typeof formula.text === "string" ? formula.text : null;
  if (formula?.type !== "child" || !formula.anchor) return null;
  const first = store.cell(formula.anchor.row, formula.anchor.col)?.formula?.text;
  return typeof first === "string" ? sharedFormula(first, formula.anchor, cell) : null;
}
/** The same as it is typed, with its "=" (an array's too), or null. */
export function typedTextOf(workbook, store, cell) {
  const array = cell?.formula?.type === "array";
  const text = array ? cell.formula.text : fileTextOf(store, cell);
  return typeof text === "string" ? `=${typedFormula(text, workbook, { array })}` : null;
}
/** A formula of the file remembered as one Gallery gave out (`books` above). */
export function gaveOut(edits, text) {
  for (const book of booksIn(text)) (edits.books ??= new Set()).add(book);
}

/** Whether `words` ("=…") say the formula `cell` holds, `typed` its own as it is typed: as that, or as the file writes it. */
export function looksLike(words, cell, typed) {
  const plain = (text) => text.replace(/_xl(fn|ws|udf|pm)\./g, "");
  return words === typed || (typeof cell.formula.text === "string" && plain(words) === `=${plain(cell.formula.text)}`);
}

/**
 * What a formula typed in a workbook may say, for the page to offer: { sheets, names, tables: [{ name, columns }], functions: [[name, whether
 * Gallery calculates it]] }.
 */
export const namesOf = ({ sheets, names, tables }) => ({
  sheets,
  names: [...new Set(names.filter(({ name, text }) => !/^_xl/i.test(name) && text && !text.includes("#REF!")).map(({ name }) => name))].slice(0, NAMED_MOST),
  tables: tables.slice(0, NAMED_MOST).map(({ name, columns }) => ({ name, columns: columns.slice(0, NAMED_MOST) })),
  functions: typedFunctions().map((name) => [name, calculates(name)]),
});

/** The record the store keeps of a formula written. */
export const formulaRecord = (text) => ({ type: "normal", text, ref: null, anchor: null });
/** Whether `cell` holds formula `edit` (editOf's) already. */
export const holdsFormula = (cell, edit) => edit.kind === "formula" && Boolean(cell) && cell.kind !== KIND.NONE && cell.formula?.type === "normal" && cell.formula.text === edit.value;

/**
 * The formulas of cells copied, as they read where they go: op { from: { sheet, rows, cols }, to: { sheet, rows, cols }, cells: [{ i, j (which
 * of `from`'s rows and columns), file | text }], cut }, over `to` as often as it goes. `cut`: they are taken there, not copied (takenFormula). → { cells: [{ i, j (of `to`'s), text, file }] }, or
 * { wrong } where one cannot be moved. (A generator: there may be ten thousand.)
 */
export function* movedFormulas({ workbook }, { from, to, cells, cut = false }, placeOf) {
  const sources = new Map();
  for (const { i, j, file, text } of cells) {
    let own = file;
    if (own === undefined) {
      try {
        own = fileFormula(text.slice(1), { ...workbook, place: { sheet: placeOf(from.sheet), row: from.rows[i], col: from.cols[j] } });
      } catch (error) {
        return { wrong: { ...failed(error, 1), i, j } };
      }
    }
    sources.set(i * from.cols.length + j, own);
  }
  const block = { sheet: from.sheet, r1: from.rows[0], c1: from.cols[0], r2: from.rows.at(-1), c2: from.cols.at(-1) };
  const out = [];
  const place = placeOf(to.sheet);
  const known = new Map(); // (this fill's alone: moveFormula)
  for (const [i, row] of to.rows.entries()) {
    for (const [j, col] of to.cols.entries()) {
      const [si, sj] = [i % from.rows.length, j % from.cols.length];
      const own = sources.get(si * from.cols.length + sj);
      if (own === undefined) continue;
      const [rows, cols] = [row - from.rows[si], col - from.cols[sj]];
      const file = cut ? takenFormula(own, { from: block, rows, cols, to: to.sheet }) : moveFormula(own, rows, cols, { known });
      if (file === null) return { wrong: { why: "operand", at: 0, what: "", i: si, j: sj } };
      out.push({ i, j, text: `=${typedFormula(file, { ...workbook, place: { sheet: place, row, col } })}`, file });
      if (out.length % 32 === 0) yield;
    }
  }
  return { cells: out };
}
