import { createDisplay, formatValue, prepareFormat, serialOfIso } from "../../formats/xlsx/display.mjs";
import { KIND } from "../../formats/xlsx/sheet.mjs";
import { cellOf } from "./data.mjs";

// A sheet of an Excel workbook as a CSV (转换为 › CSV, docs/folders.md "Converting"): what its cells hold, not how they look. Pure;
// run in the workbook's own worker (src/server/sheet-worker.mjs, its csv job) over a sheet read whole.
//   - From A1 to the last row and the last column with something in them, hidden ones too, a merged area's words in its first cell.
//   - A number in full, as Excel's own bar has it (15 digits, no thousands' comma, no currency), but a percent as one (12.5%) and a number
//     whose format only puts zeros before it (00000, a postcode's) with them; a day as 2026-12-28, with its time where it has one, a time
//     alone as 08:30:00, a length of time ([h]:mm) as 36:00:00, a number that is no day Excel has (it shows ########) as the number;
//     TRUE and FALSE; an error as it is; a formula's result.
//   - A formula with no result in the file (or in a workbook that asks to be calculated anew, whose results Excel does not trust either) is
//     an empty cell: the page shows it as not calculated too. `uncalculated` counts such formulas, as the page's foot does: an array's
//     one, however many cells it fills.
//   - Commas, LF, no BOM, quotes where a cell needs them (./data.mjs cellOf): as Gallery writes every CSV it makes.

/** A CSV made of a sheet is this large at most (bytes): two cells at the far corners of a sheet are commas by the gigabyte. */
export const CSV_MOST = 200 * 1024 * 1024;
const ELAPSED = /\[(?:h+|m+|s+)\]/i;

// A number without an exponent where Excel's bar has none either: 1e-7 is 0.0000001; a very large or very small one 1E+21.
function digitsOf(number) {
  const words = String(Number(Number(number).toPrecision(15)));
  if (!words.includes("e")) return words;
  const [mantissa, power] = words.split("e");
  if (Number(power) > 0 || Number(power) < -15) return words.replace("e", "E");
  const sign = mantissa.startsWith("-") ? "-" : "";
  return `${sign}0.${"0".repeat(-Number(power) - 1)}${mantissa.replace(/[-.]/g, "")}`;
}

/**
 * Sheet `store` (../../formats/xlsx/store.mjs, read to its end) of workbook `book` (its catalog) as a CSV: { bytes, rows, cols, uncalculated }, or
 * { problem }: "csv-large" (past `most`), "unread" (a text of it is not there to be written). `fullCalc`: the sheet asks to be calculated anew.
 */
export function sheetCsv(store, book, { fullCalc = false, most = CSV_MOST } = {}) {
  const display = createDisplay(book);
  const { date1904 } = book;
  const anew = fullCalc || book.fullCalc === true;
  let uncalculated = 0;
  let missing = false;

  const orNumber = (words, counted) => (/^#+$/.test(words) ? digitsOf(counted) : words); // (past the days Excel has)
  const dayOf = (counted, code, options = { date1904 }) => {
    if (!(counted >= 0)) return digitsOf(counted);
    const ms = Math.round(counted * 86_400_000);
    const serial = ms / 86_400_000;
    const parts = ms % 1000 ? ".000" : "";
    if (ELAPSED.test(code)) return orNumber(formatValue(`[h]:mm:ss${parts}`, serial), counted);
    const time = ms % 86_400_000 !== 0;
    const alone = serial < 1 && (time || !/[yde]/i.test(code.replace(/"[^"]*"|\[[^\]]*\]|\\./g, "")));
    return orNumber(formatValue(alone ? `hh:mm:ss${parts}` : time ? `yyyy-mm-dd hh:mm:ss${parts}` : "yyyy-mm-dd", serial, options), counted);
  };
  const wordsOf = (cell) => {
    if (cell.formula && (anew || cell.kind === KIND.NONE)) {
      if (cell.formula.type !== "part") uncalculated += 1;
      return "";
    }
    if (cell.kind === KIND.NUMBER || cell.kind === KIND.ISO) {
      const code = display.codeOf(cell.xf);
      const serial = cell.kind === KIND.NUMBER ? cell.num : serialOfIso(cell.text);
      if (serial === null) return cell.text ?? "";
      if (cell.kind === KIND.ISO) return dayOf(serial, "yyyy", {}); // (always of the 1900 system: serialOfIso)
      if (prepareFormat(code).date) return dayOf(serial, code);
      if (/^0{2,}$/.test(code) && Number.isInteger(serial) && serial >= 0) return digitsOf(serial).padStart(code.length, "0");
      const raw = display.raw(cell);
      return raw.endsWith("%") ? raw : digitsOf(serial);
    }
    const raw = display.raw(cell);
    if (raw === null) missing = true;
    return raw ?? "";
  };

  // What there is of it first: a cell of nothing but a look, a formula that gives "", past the last word are no part of it.
  let rows = 0;
  let cols = 0;
  store.each(0, store.extent.rows - 1, (cell) => {
    if (wordsOf(cell) === "") return;
    rows = Math.max(rows, cell.row + 1);
    cols = Math.max(cols, cell.col + 1);
  });
  if (missing) return { problem: "unread" };
  if (rows * cols > most) return { problem: "csv-large" };
  uncalculated = 0;
  const chunks = [];
  let size = 0;
  let line = "";
  let row = 0;
  let col = 0;
  let text = "";
  const alone = cols === 1;
  const end = () => {
    text += `${line}${",".repeat(Math.max(0, cols - 1 - Math.max(0, col)))}\n`;
    line = "";
    col = 0;
    row += 1;
    if (text.length < 1 << 20) return;
    const chunk = Buffer.from(text);
    size += chunk.length;
    chunks.push(chunk);
    text = "";
  };
  const upTo = (next) => {
    while (row < next && size <= most) {
      if (alone && line === "") line = '""'; // (a blank line would be no row)
      end();
    }
  };
  store.each(0, store.extent.rows - 1, (cell) => {
    const words = wordsOf(cell);
    if (words === "" || cell.row >= rows || size > most) return;
    upTo(cell.row);
    line += ",".repeat(cell.col - col) + cellOf(words, alone);
    col = cell.col;
  });
  upTo(rows);
  if (size > most) return { problem: "csv-large" };
  chunks.push(Buffer.from(text));
  return { bytes: Buffer.concat(chunks), rows, cols, uncalculated };
}
