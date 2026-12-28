// Edits of a workbook in memory through every layer of the product at once, as a save goes through them: the words taken
// (src/formats/xlsx/input.mjs), the formulas they touch worked out (formula/), the change made of both (edit.mjs), the parts patched
// (patch/), the zip spliced and read back. For tests/unit/xlsx-edit.mjs and tests/probes/xlsx-edits.mjs.
import { calculate } from "../../../../src/formats/xlsx/formula/index.mjs";
import { changeOf, changedBy, editOf } from "../../../../src/formats/xlsx/edit.mjs";
import { createDisplay } from "../../../../src/formats/xlsx/display.mjs";
import { addressOf, lettersOf } from "../../../../src/formats/xlsx/index.mjs";
import { readInput } from "../../../../src/formats/xlsx/input.mjs";
import { PatchError } from "../../../../src/formats/xlsx/patch/index.mjs";
import { patched } from "../patched.mjs";
import { openWorkbook, valueOf } from "./calculator.mjs";

const ROWS = 1 << 20;
export const never = { pause: () => null, now: () => 0 };

/** "S!C2" → { sheet, row, col } in `book`, and back. */
export const cellAt = (book, ref) => {
  const cut = ref.lastIndexOf("!");
  return { sheet: book.sheets.findIndex(({ name }) => name === ref.slice(0, cut)), ...addressOf(ref.slice(cut + 1)) };
};
export const refOf = (book, { sheet, row, col }) => `${book.sheets[sheet].name}!${lettersOf(col)}${row + 1}`;

/** Words typed into cells ({ "S!C2": "50%" }) as edits of `book`. */
export function typed(book, words, options = { year: 2026 }) {
  const { codeOf } = createDisplay(book);
  return Object.entries(words).map(([ref, text]) => {
    const place = cellAt(book, ref);
    const { store } = book.sheets[place.sheet];
    const xf = store.look(place.row, place.col)?.xf ?? 0;
    return editOf(place, readInput(text, { code: codeOf(xf), date1904: book.date1904, ...options }));
  });
}

const FORMATS = { percent: { number: 9 }, date: { number: 14 }, bold: { bold: true } };
/** The `steps` of an edit of ./edits.mjs a person can make, as edits of `book` (each cell's last). */
export function editsOf(book, steps) {
  const edits = new Map();
  for (const { set, format, ...given } of steps) {
    if (!set) continue;
    const kind = given.clear ? "empty" : ["formula", "error", "text", "bool", "v"].find((name) => given[name] !== undefined);
    edits.set(set, { ...cellAt(book, set), ...(kind ? { kind: kind === "v" ? "number" : kind } : {}), ...(kind && kind !== "empty" ? { value: given[kind] } : {}), ...(format ? { format: FORMATS[format] } : {}) });
  }
  return [...edits.values()];
}

/**
 * `edits` (edit.mjs's; or a function of the open book giving them) made in workbook `bytes`: { bytes, made, change, edits, outcome,
 * book } (`book` as it was, open; `made` patchBook's). `add`: a sheet more.
 */
export async function edited(bytes, edits, { chunk, add = null, clock = never } = {}) {
  const book = await openWorkbook(bytes);
  const list = typeof edits === "function" ? edits(book) : edits;
  const outcome = await calculate({ book, changed: changedBy(list), ...clock });
  const change = { ...changeOf(book, list, outcome), add };
  return { ...(await patched(bytes, change, { chunk })), change, edits: list, outcome, book };
}

/** Every cell of the open `book`: Map of "S!C2" → { value, formula (whether one, a part of an array's too), part, xf, kind }. */
export function standing(book) {
  const cells = new Map();
  book.sheets.forEach(({ store }, sheet) => store.each(0, ROWS, (cell) => cells.set(refOf(book, { sheet, row: cell.row, col: cell.col }), { value: valueOf(book.strings, cell), formula: Boolean(cell.formula), part: cell.formula?.type === "part", xf: cell.xf, kind: cell.kind })));
  return cells;
}

const quoted = (name) => `'${name.replaceAll("'", "''")}'!`;
/**
 * A few edits of `book` at random (`next()` from 0 to 1), as a person makes them: words typed into cells that hold something, that a
 * formula stands in, and that are empty, formulas over the cells round them among the words, and formats. → the edits (each cell once).
 */
export function randomEdits(next, book) {
  const pick = (list) => list[Math.floor(next() * list.length)];
  const upTo = (n) => Math.floor(next() * n);
  const { codeOf } = createDisplay(book);
  const sheets = book.sheets.flatMap(({ kind, part, store }, sheet) => (kind === "worksheet" && part ? [{ sheet, store }] : []));
  const { sheet, store } = pick(sheets);
  const held = [];
  store.each(0, ROWS, (cell) => held.push(cell));
  const formulas = held.filter((cell) => cell.formula);
  const bottom = Math.min(ROWS - 40, held.reduce((most, { row }) => Math.max(most, row), 0));
  const right = Math.min(16_000, held.reduce((most, { col }) => Math.max(most, col), 0));
  const near = () => (held.length && next() < 0.8 ? pick(held) : { row: upTo(bottom + 6), col: upTo(right + 4) });
  const cell = (place) => `${pick(["", "", "$"])}${lettersOf(place.col)}${pick(["", "", "$"])}${place.row + 1}`;
  const other = next() < 0.15 ? pick(sheets).sheet : sheet;
  const from = other === sheet ? "" : quoted(book.sheets[other].name);
  const one = () => from + cell(near());
  const area = (rows = 1 + upTo(8), cols = 1 + upTo(2)) => {
    const { row, col } = near();
    return `${from}${lettersOf(col)}${row + 1}:${lettersOf(col + cols - 1)}${row + rows}`;
  };
  const number = () => String(pick([upTo(100), upTo(1e6) / 100, 0, -upTo(50), upTo(20)]));
  const FORMULAS = [
    () => `${one()}${pick(["+", "-", "*", "/"])}${one()}`, () => `${one()}*${number()}%`, () => `${one()}&"-"&${one()}`, () => `(${one()}+${number()})/${one()}`, () => `-${one()}^2`,
    () => `${pick(["SUM", "AVERAGE", "MAX", "MIN", "COUNT", "COUNTA"])}(${area()}${pick(["", `,${one()}`, `,${number()}`])})`, () => `${pick(["sum", "Sum"])}( ${area()} )`,
    () => `IF(${one()}${pick([">", "=", "<>", "<="])}${number()},"有",${one()})`, () => `IFERROR(${one()}/${one()},"-")`, () => `ROUND(${one()},${upTo(3)})`,
    () => `${pick(["LEFT", "RIGHT"])}(${one()},2)`, () => `LEN(${one()})`, () => `SUMIF(${area(6, 1)},">${upTo(30)}")`, () => `COUNTIF(${area(6, 1)},${one()})`,
    () => `VLOOKUP(${one()},${area(8, 2)},2,FALSE)`, () => `INDEX(${area(5, 2)},${1 + upTo(5)},1)`, () => `AND(${one()}>1,${one()}<>"")`, () => `"_x0041_"&${one()}`,
    () => `SUBTOTAL(9,${area()})`, () => `SUMPRODUCT(${area(4, 1)})`, () => `TODAY()-${one()}`, () => `_xlfn.CONCAT(${area(3, 2)})`, () => `INDIRECT("A"&${1 + upTo(9)})`, () => `NoSuchName+${one()}`,
    ...book.names.filter(({ sheet: own, text }) => own === null && text).slice(0, 3).map(({ name }) => () => `${name}`),
  ];
  const WORDS = [
    number, number, number, () => `${upTo(1000) / 10}%`, () => `¥${upTo(5000)}.5`, () => `$${1 + upTo(9)},${100 + upTo(800)}`, () => `2026-${1 + upTo(12)}-${1 + upTo(28)}`, () => `${1 + upTo(12)}月${1 + upTo(28)}日`,
    () => `${upTo(24)}:${10 + upTo(50)}`, () => "2026/12/27 8:30", () => "1.5e10", () => "1 1/2", () => `${1 + upTo(9)},${100 + upTo(800)}`, () => pick(["TRUE", "false", "#N/A", "#div/0!"]),
    () => pick(["新的字", " 前后有空格 ", "a\nb", "_x0041_", "<&>\"'", "'0012", "110101199003077758", "\u{1F600}", "=", "'=1+1"]), () => "", () => "",
  ];
  const edits = new Map();
  const put = ({ row, col }, given) => edits.set(row * 16384 + col, { sheet, row, col, ...given });
  const words = (place, text) => {
    const look = store.look(place.row, place.col);
    put(place, editOf({ sheet, ...place }, readInput(text, { code: codeOf(look?.xf ?? 0), date1904: book.date1904, year: 2026 })));
  };
  const write = () => (next() < 0.35 ? `=${pick(FORMULAS)()}` : pick(WORDS)());
  for (let left = 1 + upTo(3); left > 0; left -= 1) words(near(), write());
  if (formulas.length && next() < 0.4) words(pick(formulas), write());
  if (next() < 0.5) words({ row: upTo(bottom + 6), col: upTo(right + 4) }, write());
  if (book.styles.xfs.length && next() < 0.3) {
    const place = near();
    if (!edits.has(place.row * 16384 + place.col)) put(place, { format: pick([{ bold: true }, { number: 9 }, { number: 14 }, { italic: true, number: "0.000" }, { number: "#,##0.00" }]) });
  }
  return [...edits.values()];
}

/** `edits` made in `bytes`, those a cell of which may not be changed left out: { …edited(), refused: [reason] } (made null: none left). */
export async function editedWhere(bytes, edits, options) {
  const refused = [];
  let list = edits;
  while (list.length) {
    try {
      return { ...(await edited(bytes, list, options)), refused };
    } catch (error) {
      const { row, col } = error.detail ?? {};
      const rest = list.filter((each) => each.row !== row || each.col !== col);
      if (!(error instanceof PatchError) || error.reason === "check" || rest.length === list.length) throw error;
      refused.push(error.reason);
      list = rest;
    }
  }
  return { made: null, refused };
}
