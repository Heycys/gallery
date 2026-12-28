import { bookParts, BLANK_SHEET } from "../../formats/xlsx/blank.mjs";
import { formatValue, serialOfIso } from "../../formats/xlsx/display.mjs";
import { evaluate } from "../../formats/xlsx/formula/functions.mjs";
import { parseFormula } from "../../formats/xlsx/formula/index.mjs";
import { TEXT_MOST, formulaXml, valueXml } from "../../formats/xlsx/patch/cell.mjs";
import { COL_LAST, ROW_LAST, lettersOf } from "../../formats/xlsx/sheet.mjs";
import { fileLanguage } from "../../shared/file-language.mjs";
import { SAME_DIGITS, dateInForm, detectColumn, namesCode, valuesAreCodes, wordsWidth } from "../../shared/grid/detect.mjs";
import { formulaPlan } from "../../shared/grid/file-formula.mjs";
import { isOwn, withOwn } from "../../shared/grid/own-columns.mjs";
import { said } from "../../shared/i18n/index.mjs";
import { SHEET_NAME_MOST, sheetNameProblem } from "../../shared/sheet-names.mjs";
import { createZip } from "../zip.mjs";
import { csvRows } from "./data.mjs";

// A CSV as an Excel workbook (转换为 › Excel, docs/folders.md "Converting"): one sheet named after the file, its header bold and kept in
// view, its columns wide enough to read. Pure (no file, no clock), run in the conversion worker like the rest of the data group.
//
//   What a cell becomes: a number or a day only where Excel, given the cell's own format, shows the very words the CSV has (12.50 as
//     0.00, 1,234 as #,##0, 60%, ¥12.00, 2026/1/5); every other one is a text, as it is written: 007, 3E5, 1-2, +8613800138000, .5, a
//     number of more than 15 digits, anything that begins with = + - @ and is no number. No word of a CSV is ever a formula. A column
//     whose cells are codes (shared/grid/detect.mjs: a phone's numbers, postcodes, numbers with zeros first), or that the reader made
//     one of words, is text to its last cell, so that it sorts and is looked up as one kind of thing.
//   Gallery's own of the table (table.json, `table`): a column's kind, number format, width and hidden, and its formula columns, each a
//     real formula when it is one Excel has too and Excel's answer is Gallery's in every row (worked out by the workbook's own
//     calculator, src/formats/xlsx/formula/); else what it came to, counted by name (`csv-formula-values`: the dialog says so).
//   What a sheet cannot hold (more rows, more columns, a longer cell) is said before anything is made: unreadable.

/** The first rows a column's width is taken from (its numbers and days from all of them: Excel shows one wider than its column as ####), and the characters it is wide at least (Excel's own: none said) and at most. */
const WIDTH_ROWS = 1000;
const WIDTH = { least: 8.43, most: 60, room: 2 };
/** The rows a column's kind is guessed from (the table's own: src/server/folder-table.mjs SAMPLE_ROWS). */
const KIND_ROWS = 300;
/** The digits of a number that is always a phone's, a card's or an order's when most of its column are as long. */
const LONG_DIGITS = 11;
/** The longest text Excel shows in a cell formatted as text (a longer one it showed as ####, once). */
const AS_TEXT_MOST = 255;
/** The characters Excel's General shows of a number before it rounds or says it as 1.2E+11. */
const GENERAL_MOST = 11;

const NUMBER = /^(-?)([¥￥$]?)(0|[1-9]\d{0,2}(?:,\d{3})+|[1-9]\d*)(\.\d{1,20})?(%?)$/;
const DAY = /^(\d{4})([-/.])(\d{1,2})\2(\d{1,2})(?: (\d{2}):(\d{2})(?::(\d{2}))?)?$/;
const zeros = (n) => (n > 0 ? `.${"0".repeat(n)}` : "");

/** The number words `words` say and the format that shows them so ({ value, code (null: General), decimals }), or null: no number, or none Excel shows as it is written. */
function numberIn(words) {
  const found = NUMBER.exec(words);
  if (!found) return null;
  const [, sign, money, whole, part = "", percent] = found;
  const digits = `${whole.replaceAll(",", "")}${part.slice(1)}`.replace(/^0+/, "");
  if (digits.length > 15 || (sign && digits === "")) return null; // more than a number keeps; -0
  const bare = `${sign}${whole.replaceAll(",", "")}${part}`;
  const value = Number(`${bare}${percent ? "e-2" : ""}`);
  const decimals = Math.max(0, part.length - 1);
  const general = words === String(value) && words.length <= GENERAL_MOST;
  return { value, decimals, code: general ? null : `${money ? `"${money}"` : ""}${whole.includes(",") ? "#,##0" : "0"}${zeros(decimals)}${percent}` };
}

/** The day (and time) words `words` say, as Excel counts it, and the format that shows them so; `form`: the column's (shared/grid/detect.mjs DATE_FORMS), `dots`: 2026.1.5 is one. Or null. */
function dayIn(words, form, dots) {
  const found = DAY.exec(words);
  if (!found || (found[2] === "." && !dots)) return null;
  const [, year, sep, month, day, hour, minute, second = "00"] = found;
  const iso = `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
  if (hour !== undefined && (Number(hour) > 23 || Number(minute) > 59 || Number(second) > 59)) return null;
  const value = serialOfIso(hour === undefined ? iso : `${iso}T${hour}:${minute}:${second}`);
  if (value === null || value < 1) return null;
  const date = words.split(" ")[0];
  const code = form && dateInForm(iso, form) === date ? form.toLowerCase() : `yyyy${sep}${month.length === 2 ? "mm" : "m"}${sep}${day.length === 2 ? "dd" : "d"}`;
  return { value, code: `${code}${hour === undefined ? "" : ` hh:mm${found[7] === undefined ? "" : ":ss"}`}` };
}

// The format a number column's numberFormat (Gallery's: { format, decimals }) is in Excel, a number of `own` decimals in it; null where it says nothing.
function codeOf(format, own) {
  if (!format || ((format.format ?? "number") === "number" && (format.decimals ?? null) === null)) return null;
  const money = { cny: '"¥"', usd: '"$"' }[format.format] ?? "";
  const percent = format.format === "percent";
  const decimals = format.decimals ?? (money ? 2 : percent ? Math.max(0, own - 2) : own);
  return `${money}${money || format.format === "thousands" ? "#,##0" : "0"}${zeros(decimals)}${percent ? "%" : ""}`;
}

// ---------- a formula column ----------
const LEVEL = { "=": 1, "!=": 1, "<": 1, ">": 1, "<=": 1, ">=": 1, "&": 2, "+": 3, "-": 3, "*": 4, "/": 4 };
const SAME_IN_EXCEL = new Set(["ROUND", "ABS", "MIN", "MAX", "SUM", "LEN", "YEAR", "MONTH", "DAY", "AND", "OR", "NOT"]);
const levelOf = (node) => (node.k === "bin" ? LEVEL[node.op] : 9);
// A formula of Gallery's (its parse: shared/grid/formula.mjs) as Excel writes it, `cellAt(id)` a column's cell in the row; null for one Excel has not.
function excelFormula(node, cellAt) {
  const say = (each) => excelFormula(each, cellAt);
  const all = (list, join) => {
    const words = list.map(say);
    return words.includes(null) ? null : join(words);
  };
  const within = (each, level) => {
    const words = say(each);
    return words !== null && levelOf(each) < level ? `(${words})` : words;
  };
  switch (node.k) {
    case "lit":
      return typeof node.v === "string" ? `"${node.v.replaceAll('"', '""')}"` : typeof node.v === "number" ? (Number.isFinite(node.v) ? String(node.v) : null) : node.v ? "TRUE" : "FALSE";
    case "ref":
      return cellAt(node.id);
    case "un": {
      const words = within(node.a, 9);
      return words === null ? null : `-${words}`;
    }
    case "bin": {
      const left = within(node.a, LEVEL[node.op]);
      const right = within(node.b, LEVEL[node.op] + 1);
      return left === null || right === null ? null : `${left}${node.op === "!=" ? "<>" : node.op}${right}`;
    }
    case "call":
      if (SAME_IN_EXCEL.has(node.fn) && node.args.length) return all(node.args, (words) => `${node.fn}(${words.join(",")}${node.fn === "ROUND" && words.length === 1 ? ",0" : ""})`);
      if (node.fn === "IF" && node.args.length >= 2) return all(node.args.slice(0, 3), (words) => `IF(${[...words, '""'].slice(0, 3).join(",")})`);
      if (node.fn === "CONCAT" && node.args.length) {
        const words = node.args.map((each) => within(each, 3));
        return words.includes(null) ? null : `(${words.join("&")})`;
      }
      if (node.fn === "DAYS" && node.args.length === 2) return excelFormula({ k: "bin", op: "-", a: node.args[0], b: node.args[1] }, cellAt);
      return null; // TODAY among them: what it says is another day's tomorrow
    default:
      return null;
  }
}
const failed = (value) => value !== null && typeof value === "object" && value.error !== undefined;
// Whether what Excel says (`excel`) is what Gallery said (`own`).
function sameAnswer(own, excel) {
  if (failed(own) || failed(excel)) return failed(own) && failed(excel);
  if (own === null || own === undefined || own === "") return excel === "";
  if (typeof own === "number" && typeof excel === "number") return Math.abs(own - excel) <= Math.max(Math.abs(own) * 1e-12, 1e-9);
  return own === excel;
}
// Formula text `text` (of the sheet's row `first`) worked out in row `row`, `read(row, col)` a cell's value; undefined where Gallery's calculator is not sure.
function answerOf(tree, { row, first, col, read, size }) {
  const cell = (_, r, c) => read(r, c);
  try {
    return evaluate(tree, {
      sheet: 0, row, col, down: row - first, over: 0, date1904: false, spend() {}, used: () => size, read: cell,
      scan(area, fn) {
        for (let r = area.r1; r <= area.r2; r += 1) for (let c = area.c1; c <= area.c2; c += 1) if (read(r, c) !== null) fn(read(r, c));
      },
    });
  } catch (thrown) {
    if (thrown?.unknown) return undefined;
    throw thrown;
  }
}

// The name of the sheet a file named `stem` becomes: what a sheet's name cannot hold is a _, 31 characters at most.
function sheetNameOf(stem) {
  const name = [...stem.replace(/[\\/?*[\]:\u0000-\u001f]/g, "_").replace(/^'+|'+$/g, "").trim()].reduce((kept, char) => (kept.length + char.length <= SHEET_NAME_MOST ? kept + char : kept), "").replace(/'+$/, "");
  return name && !sheetNameProblem(name) ? name : sheetNameProblem(`${name}_`) ? BLANK_SHEET : `${name}_`;
}

const unreadable = (message) => ({ unreadable: message, counts: [] });
const counted = (n) => n.toLocaleString("en-US");

/**
 * CSV `text` (a file named `name`, its stem `stem`; `dialect` the one the reader chose, or null; `table` what Gallery keeps of its
 * columns, src/server/folder-table.mjs's, or null) as a workbook: { bytes (the .xlsx), counts } or { unreadable }.
 */
export function csvToWorkbook(text, { name = "", stem = "", dialect = null, table = null, language = fileLanguage() } = {}) {
  const read = csvRows(text, { name, dialect });
  if (read.bad) return unreadable(said("第 {0} 行的引号不成对，没有转换", read.bad));
  const { rows } = read;
  const head = read.header && rows.length ? rows[0] : null;
  const from = head ? 1 : 0; // the first row that is data, in the sheet as in the file
  let width = 0;
  for (let at = 0; at < rows.length; at += 1) {
    width = Math.max(width, rows[at].length);
    const long = rows[at].findIndex((words) => words.length > TEXT_MOST);
    if (long >= 0) return unreadable(said("第 {0} 行有一格超过 {1} 个字符，Excel 的一格放不下，没有转换", at + 1, counted(TEXT_MOST)));
  }
  if (rows.length > ROW_LAST + 1) return unreadable(said("这个表格有 {0} 行，Excel 的一个工作表最多 {1} 行，没有转换", counted(rows.length), counted(ROW_LAST + 1)));

  // ---------- the columns: the file's, Gallery's formula columns among them where the table shows them ----------
  const kept = (table?.columns ?? []).filter((column) => !column.gone);
  const nth = new Map();
  const placed = new Map(); // a column's place in the file -> table.json's of it
  for (let at = 0; at < width; at += 1) {
    const called = head ? (head[at] ?? "").trim() : null;
    const before = nth.get(called) ?? 0;
    nth.set(called, before + 1);
    const found = kept.find((column) => !isOwn(column) && (called !== null && at < head.length ? column.match?.name === called && (column.match.nth ?? 0) === before : column.match?.name === undefined && column.match?.at === at));
    if (found) placed.set(at, found);
  }
  const files = Array.from({ length: width }, (_, at) => ({ at }));
  const columns = withOwn(files, { columns: kept }, ({ at }) => placed.get(at)?.id ?? null);
  if (columns.length > COL_LAST + 1) return unreadable(said("这个表格有 {0} 列，Excel 的一个工作表最多 {1} 列，没有转换", counted(columns.length), counted(COL_LAST + 1)));
  const sheetCol = new Map(); // a column's id -> where it is in the sheet
  columns.forEach((column, col) => {
    const id = column.own ?? placed.get(column.at)?.id;
    if (id !== undefined) sheetCol.set(id, col);
  });
  const plans = columns.map((column) => {
    if (column.own !== undefined) return { own: kept.find((each) => each.id === column.own), called: column.name };
    const settings = placed.get(column.at) ?? null;
    const called = head?.[column.at] ?? "";
    const chosen = settings?.detected === false ? settings.type : null;
    const filled = [];
    for (let row = from; row < rows.length; row += 1) if ((rows[row][column.at] ?? "").trim() !== "") filled.push(rows[row][column.at].trim());
    const long = (least) => filled.filter((words) => /^\d+$/.test(words) && words.length >= least).length;
    const codes = valuesAreCodes(filled) || (filled.length > 0 && long(LONG_DIGITS) * 2 >= filled.length) || (namesCode(called) && long(SAME_DIGITS) > 0);
    const guess = detectColumn(filled.slice(0, KIND_ROWS), { name: called });
    const form = (chosen === "date" ? settings.dateForm : null) ?? (guess.type === "date" ? guess.dateForm : null);
    return { at: column.at, called, words: chosen ? chosen !== "number" && chosen !== "date" : codes, form, dots: chosen === "date" || guess.type === "date", format: settings?.type === "number" ? settings.numberFormat : null, settings };
  });

  /** What the cell of column `plan` in row `row` holds: { value (a number, a text), code } or null. */
  const cellOf = (plan, row) => {
    const words = rows[row][plan.at] ?? "";
    if (words === "") return null;
    if (!plan.words) {
      const bare = words.trim();
      const number = numberIn(bare);
      if (number) return { value: number.value, code: codeOf(plan.format, number.decimals) ?? number.code };
      const day = dayIn(bare, plan.form, plan.dots);
      if (day) return day;
    }
    // A text Excel would read as something else were it typed again (a double click, Enter) is kept one by the cell's format.
    const guarded = plan.words || /^\s*[-+=@'(]|^\s*[¥￥$.]?\d|^\s*(?:true|false)\s*$/i.test(words);
    return { value: words.replace(/\r\n?/g, "\n"), code: guarded && words.length <= AS_TEXT_MOST ? "@" : null };
  };

  // ---------- the formula columns: formulas where Excel says the same in every row, else what they came to ----------
  const formulas = formulaPlan(kept.map((column) => (isOwn(column) ? column : { ...column, at: [...placed].find(([, each]) => each === column)?.[0] })), (column) => column.at);
  const answers = new Map(); // where a formula column is in the sheet -> its rows' values
  const valued = [];
  const settle = (col) => {
    const { own } = plans[col];
    if (answers.has(col)) return;
    answers.set(col, []); // (formulas naming one another round are none of a table's; were they, blank here)
    const parsed = formulas.parsed.get(own.id);
    const reads = new Set();
    const textAt = (row) => (parsed?.k ? excelFormula(parsed, (id) => (sheetCol.has(id) ? (reads.add(sheetCol.get(id)), `${lettersOf(sheetCol.get(id))}${row + 1}`) : null)) : null);
    let written = rows.length > from ? textAt(from) : null;
    for (const each of reads) if (plans[each].own) settle(each);
    const read = (row, at) => (plans[at].own ? answers.get(at)[row] ?? null : cellOf(plans[at], row)?.value ?? null);
    const gallery = (row) => {
      const value = formulas.value(own.id, (at) => rows[row][at] ?? "");
      return typeof value === "bigint" ? String(value) : Array.isArray(value) ? value.join(", ") : value;
    };
    const values = [];
    let tree = null;
    if (written !== null) {
      const { tree: made, refs } = parseFormula(written);
      for (const ref of refs) ref.s = 0;
      tree = made;
    }
    for (let row = from; row < rows.length; row += 1) {
      const own = gallery(row);
      if (tree) {
        const excel = answerOf(tree, { row, first: from, col, read, size: { rows: rows.length, cols: columns.length } });
        if (excel === undefined || !sameAnswer(own, excel)) tree = null;
        else values[row] = excel;
      }
      if (!tree) break;
    }
    if (!tree) {
      written = null;
      for (let row = from; row < rows.length; row += 1) {
        const own = gallery(row);
        values[row] = failed(own) ? { error: "#VALUE!" } : own === "" || own === undefined ? null : own;
      }
      if (rows.length > from) valued.push(plans[col].called);
    }
    answers.set(col, values);
    plans[col].textAt = written === null ? null : textAt;
  };
  plans.forEach((plan, col) => {
    if (plan.own) settle(col);
  });

  // ---------- the sheet ----------
  const looks = []; // a cell's look -> its style
  const styles = new Map();
  const styleOf = (code, { bold = false, wrap = false } = {}) => {
    if (!code && !bold && !wrap) return 0;
    const key = `${code ?? ""}\u0000${bold}${wrap}`;
    if (!styles.has(key)) styles.set(key, looks.push({ code, bold, wrap }));
    return styles.get(key);
  };
  const kindOf = (value) => (typeof value === "number" ? { kind: "number", value } : typeof value === "boolean" ? { kind: "bool", value } : failed(value) ? { kind: "error", value: value.error } : { kind: "text", value });
  const cellXml = (row, col, value, style, formula = null) => {
    const { type, xml } = valueXml(kindOf(value), "", formula !== null);
    return `<c r="${lettersOf(col)}${row + 1}"${style ? ` s="${style}"` : ""}${type ? ` t="${type}"` : ""}>${formula === null ? "" : formulaXml(formula, "")}${xml}</c>`;
  };
  const widths = plans.map(() => 0);
  const digits = new Set(); // the columns with numbers kept as text: no green corner on each
  const chunks = [];
  let chunk = [];
  const look = (row, col, words, number = false) => {
    if (row <= WIDTH_ROWS || (number && words.length >= widths[col])) for (const line of words.slice(0, 200).split("\n")) widths[col] = Math.max(widths[col], wordsWidth(line));
  };
  for (let row = 0; row < rows.length; row += 1) {
    let cells = "";
    for (let col = 0; col < plans.length; col += 1) {
      const plan = plans[col];
      if (row < from) {
        if (plan.called === "") continue;
        const words = plan.called.replace(/\r\n?/g, "\n");
        look(row, col, words);
        cells += cellXml(row, col, words, styleOf(/^\s*[-+=@'\d]/.test(words) ? "@" : null, { bold: true, wrap: words.includes("\n") }));
        continue;
      }
      if (plan.own) {
        const value = answers.get(col)[row] ?? null;
        const formula = plan.textAt?.(row) ?? null;
        if (value === null && formula === null) continue;
        const code = typeof value === "number" ? codeOf(plan.own.numberFormat, 2) : null;
        look(row, col, code ? formatValue(code, value) : typeof value === "number" ? String(Math.round(value * 100) / 100) : String(value ?? ""), typeof value === "number");
        cells += cellXml(row, col, value ?? "", styleOf(code), formula);
        continue;
      }
      const cell = cellOf(plan, row);
      if (!cell) continue;
      const number = typeof cell.value === "number";
      look(row, col, number && plan.format && cell.code ? formatValue(cell.code, cell.value) : rows[row][plan.at], number); // (as the column's format shows it)
      if (cell.code === "@" && /^\s*[-+]?[\d.,]+%?\s*$/.test(cell.value)) digits.add(col);
      cells += cellXml(row, col, cell.value, styleOf(cell.code, { wrap: typeof cell.value === "string" && cell.value.includes("\n") }));
    }
    if (cells) chunk.push(`<row r="${row + 1}">${cells}</row>`);
    if (chunk.length >= 5000) {
      chunks.push(Buffer.from(chunk.join("")));
      chunk = [];
    }
  }
  chunks.push(Buffer.from(chunk.join("")));
  const cols = plans.map((plan, col) => {
    const own = plan.own ?? plan.settings;
    const wide = own?.width ? Math.round(((own.width - 5) / 7) * 100) / 100 : Math.min(WIDTH.most, widths[col] + WIDTH.room);
    const hidden = own?.hidden === true;
    return wide > WIDTH.least || own?.width || hidden ? `<col min="${col + 1}" max="${col + 1}" width="${Math.max(1, Math.min(255, wide || WIDTH.least))}" customWidth="1"${hidden ? ' hidden="1"' : ""}/>` : "";
  }).join("");
  const pane = head && rows.length > 1 ? '<sheetViews><sheetView tabSelected="1" workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A2" sqref="A2"/></sheetView></sheetViews>' : "";
  const ignored = [...digits].map((col) => `${lettersOf(col)}${from + 1}:${lettersOf(col)}${rows.length}`).join(" ");
  const sheet = Buffer.concat([
    Buffer.from(`${pane}${cols ? `<cols>${cols}</cols>` : ""}<sheetData>`), ...chunks,
    Buffer.from(`</sheetData>${ignored ? `<ignoredErrors><ignoredError sqref="${ignored}" numberStoredAsText="1"/></ignoredErrors>` : ""}`),
  ]);
  const bytes = createZip(bookParts({ name: sheetNameOf(stem), sheet, looks, view: Boolean(pane) }, language), { at: new Date(1980, 0, 1) });
  return { bytes, counts: valued.length ? [["csv-formula-values", valued.length, valued]] : [] };
}
