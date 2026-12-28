// The calculator held to Excel (tests/unit/xlsx-calculate.mjs, and ./calculations.mjs --check): a workbook opened from its bytes the way
// Gallery opens one, its formulas read, and what calculate() says of changes compared with what Excel made of them.
import { Readable } from "node:stream";
import { LIMITS, createSheetStore, lettersOf, openPackage, readBook, readSheet, KIND, textOf } from "../../../../src/formats/xlsx/index.mjs";
import { calculate, formulasOf, readFormulas } from "../../../../src/formats/xlsx/formula/index.mjs";
import { sameResult } from "../../../../src/formats/xlsx/formula/values.mjs";
import { readZip } from "../../../../src/transfer/zip.mjs";

const ROWS = 1 << 20;
const at = (row, col) => `${lettersOf(col)}${row + 1}`;

// The package of a workbook in memory.
function packageOf(bytes) {
  const entries = readZip(bytes).map(({ name, data }) => ({ name, size: data.length, data }));
  return openPackage({ entries, read: ({ data }) => data, stream: ({ data }) => Readable.from([data]) }, { inflated: 0, most: 2 ** 30, check() {} });
}

/** Workbook `bytes` as calculate() takes it: { date1904, fullCalc, calc, strings, sheets: [{ name, store, fullCalc, transition }], depends }. */
export async function openWorkbook(bytes, { formulas = true } = {}) {
  const pkg = packageOf(bytes);
  const book = await readBook(pkg, { limits: LIMITS });
  const sheets = [];
  for (const sheet of book.sheets) {
    const store = createSheetStore();
    let head = {};
    const meta = sheet.part ? await readSheet(pkg, sheet.part, { limits: LIMITS, errors: book.errors, onHead: (said) => (head = said), onBatch: (batch) => store.add(batch) }) : {};
    store.finish(meta);
    sheets.push({ ...sheet, store, fullCalc: Boolean(meta.fullCalc), transition: Boolean(head.transition) });
  }
  const open = { ...book, sheets };
  if (!formulas) return open;
  const read = await readFormulas(pkg, book, { limits: LIMITS });
  if (!read.ok) throw new Error(read.problem);
  return { ...open, depends: formulasOf(book, read), tables: read.tables };
}

/** A cell's value: a number, a text, a boolean, { error }, null (blank, or a formula with no result). */
export const valueOf = (strings, cell) => {
  switch (cell?.kind) {
    case KIND.NUMBER:
      return cell.num;
    case KIND.SHARED:
      return textOf(strings, cell.num);
    case KIND.BOOL:
      return cell.num === 1;
    case KIND.ERROR:
      return { error: cell.text };
    case KIND.TEXT:
      return cell.text;
    default:
      return null;
  }
};

/** What stands in workbook `bytes`: { sheet: { address: { value, formula (its text, or null) } } }. */
export async function valuesOf(bytes) {
  const { sheets, strings } = await openWorkbook(bytes, { formulas: false });
  return Object.fromEntries(sheets.map(({ name, store }) => {
    const cells = {};
    store.each(0, ROWS, (cell) => (cells[at(cell.row, cell.col)] = { value: valueOf(strings, cell), formula: cell.formula?.text ?? null }));
    return [name, cells];
  }));
}

const shown = (value) => JSON.stringify(value);
const place = (book, ref) => {
  const [name, address] = ref.split("!");
  const sheet = book.sheets.findIndex((each) => each.name === name);
  const [, letters, row] = /^([A-Z]+)(\d+)$/.exec(address);
  return { sheet, row: Number(row) - 1, col: [...letters].reduce((sum, letter) => sum * 26 + letter.charCodeAt(0) - 64, 0) - 1 };
};
const never = { pause: () => null, now: () => 0 };

/**
 * Every plain formula (no array) of column `col` of sheet `sheet` of workbook `bytes`, taken as written anew and held to the result the file has, or
 * to the one `answers` (a Map of a row's) has: { tally: { same, unknown, wrong }, why (how many are unknown, by why), wrong (a line
 * for each) }.
 */
export async function checkCases(bytes, { sheet = 0, col = 0, answers = null } = {}) {
  const book = await openWorkbook(bytes);
  const { store } = book.sheets[sheet];
  const cases = [];
  store.each(0, ROWS, (cell) => {
    if (cell.col !== col || cell.formula?.type !== "normal" || (answers && !answers.has(cell.row))) return;
    cases.push({ sheet, row: cell.row, col, formula: cell.formula.text, said: answers ? answers.get(cell.row) : valueOf(book.strings, cell) });
  });
  const got = await calculate({ book, changed: cases.map(({ said, ...each }) => each), ...never });
  const values = new Map(got.values.map(({ row, value }) => [row, value]));
  const unknown = new Map(got.unknown.map(({ row, why }) => [row, why]));
  const out = { tally: { same: 0, unknown: 0, wrong: 0 }, why: {}, wrong: [], cases: cases.length };
  for (const { row, formula, said } of cases) {
    if (unknown.has(row)) {
      out.tally.unknown += 1;
      out.why[unknown.get(row)] = (out.why[unknown.get(row)] ?? 0) + 1;
    } else if (values.has(row) && sameResult(values.get(row), said ?? 0)) out.tally.same += 1;
    else {
      out.tally.wrong += 1;
      out.wrong.push(`${at(row, col)} =${formula}: ${shown(values.get(row))}, Excel ${shown(said)}`);
    }
  }
  return out;
}

/**
 * Changes to workbook `bytes`, each alone: `changes` [{ changed: { "S!D3": value or { f } or null }, results: { "S!D9": value } (every
 * formula whose result is another one afterwards, as Excel has it) }]. → { tally: { changed (results said, and right), same (formulas
 * that Gallery says stay), unknown, wrong (said, and not Excel's), missed (another result, and Gallery says nothing of it) }, wrong }.
 */
export async function checkBook(bytes, changes) {
  const book = await openWorkbook(bytes);
  const out = { tally: { changed: 0, same: 0, unknown: 0, wrong: 0, missed: 0 }, wrong: [] };
  for (const { changed, results } of changes) {
    const list = Object.entries(changed).map(([ref, value]) => ({ ...place(book, ref), ...(value?.f === undefined ? { value } : { formula: value.f }) }));
    const got = await calculate({ book, changed: list, ...never });
    const key = ({ sheet, row, col }) => `${book.sheets[sheet].name}!${at(row, col)}`;
    const unknown = new Map(got.unknown.map((each) => [key(each), each.why]));
    const values = new Map(got.values.map((each) => [key(each), each.value]));
    const formulas = new Set(Object.keys(results));
    book.sheets.forEach(({ store }, sheet) => store.each(0, ROWS, (cell) => cell.formula && formulas.add(key({ sheet, row: cell.row, col: cell.col }))));
    for (const [ref, value] of Object.entries(changed)) if (value?.f === undefined) formulas.delete(ref);
    for (const ref of formulas) {
      const { sheet, row, col } = place(book, ref);
      const said = ref in results ? results[ref] : valueOf(book.strings, book.sheets[sheet].store.look(row, col));
      if (unknown.has(ref)) {
        out.tally.unknown += 1;
        if (unknown.get(ref) === "differs") out.wrong.push(`${ref}: its result now is not the one worked out`);
      } else if (values.has(ref)) {
        if (sameResult(values.get(ref), said)) out.tally.changed += 1;
        else {
          out.tally.wrong += 1;
          out.wrong.push(`${ref}: ${shown(values.get(ref))}, Excel ${shown(said)} after ${shown(changed)}`);
        }
      } else if (ref in results) {
        out.tally.missed += 1;
        out.wrong.push(`${ref}: missed, Excel ${shown(said)} after ${shown(changed)}`);
      } else out.tally.same += 1;
      values.delete(ref);
    }
    for (const ref of values.keys()) out.wrong.push(`${ref}: said, and no formula`);
  }
  return out;
}
