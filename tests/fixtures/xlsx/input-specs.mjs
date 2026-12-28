// The words typed into a cell that tests/unit/xlsx-input.mjs puts to readInput (src/formats/xlsx/input.mjs), and that
// make-input.ps1 puts into a copy of Excel for its answers (answers/input/<set>.json).
//
//   node tests/fixtures/xlsx/input-specs.mjs --write <file.json>       the sets, for make-input.ps1
//   node tests/fixtures/xlsx/input-specs.mjs --answers <folder>        what make-input.ps1 left there (<set>.raw.json and
//                                                                      <set>.xlsx), made into answers/input/<set>.json
//
// Three sets: "zh" written through Range.FormulaLocal (the Chinese Excel of the machine that made them: a date is year, month, day),
// "en" through Range.Formula (the English way of Excel's object model: month, day, year; its format codes stay the machine's, so
// only the built-in ids are comparable), and "date1904" (FormulaLocal in a workbook of the 1904 date system). A case is the words,
// or [words, the number format the cell has before].
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readZip } from "../../../src/transfer/zip.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));

// Words typed into an empty General cell.
const ZH = [
  // numbers
  "0", "5", "-5", "+5", "5.", ".5", "-.5", "1.50", "007", "00123", "-007", "-0", "-0.0", "00", "-00.5", "+0012", "0.000001", "-0 1/2",
  // thousands
  "1,234", "1,234.5", "-1,234", "+1,234", "1,000,000", "1,23", "12,34", "1,2345", "12,345", ",5", "5,", "1,,000",
  "1234,567", "12,3456,789", "1,234,56", "1,23456", "1234,5678", "1,234.5,6", "1.234,5", ",,", "12,,345", "123,4567", "1,234567", "12345,678",
  // brackets, signs and spaces
  "(5)", "(1,234)", "( 5 )", "(-5)", "-(5)", "5-", " 5 ", "5 ", " 5", "- 5", "+ 5", "--5", "+-5", "-+5", "  -5  ", "1 000", "1_000",
  "　5", "5　", "　１２　", " 5", "5 ", "\t5", "5\t", "5\n", "a\n", "12\n34",
  "0x1F", "Infinity", "NaN", "1.2.3", "1..2", "+.5",
  // full-width
  "１２３", "１，２３４", "１２．５", "－５", "１２％", "（５）", "（１２％）", "－１，２３４．５", "１　１／２", "１．５％", "１ｅ３", "ＴＲＵＥ", "ｔｒｕｅ",
  "＃Ｎ／Ａ", "#Ｎ／Ａ", "１２：３０", "２０２６／１２／２７", "２０２６－１２－２７", "２０２６年１２月２７日", "￥５", "＄５", "Ｄｅｃ　５",
  // exponents
  "1e3", "1E3", "1e+3", "1e-3", "1.5e3", "2e-2", "-1.5E+10", "1.e3", "5E3 ", "0e0", "1E-7", "1e15", "1e16", "1,234e2", "1,000.5e2",
  "e3", ".e3", "1e", "1e+", "1e3.5", "9.99999999999999e307", "1e308", "1e309", "1e-308", "1e-320",
  // fifteen digits
  "123456789012345", "1234567890123456", "123456789012345678", "999999999999999999", "000000000000000000123",
  "-1234567890123456", "+8613800138000000", "0.1234567890123456789", "1234567.89012345678", "12345678901234567.8", "1234567890123456.5",
  "1234567890.123456789", "0.000000000000000000000000012345678901234567", "12,345,678,901,234,567", "1,234,567,890,123,456.78",
  // percent
  "12%", "12.5%", "-12%", "(12%)", "12 %", "%12", "1,234%", "12%%", "1e2%", ".5%", "0%", "100%", "12.345%", " 12%", "12% ", "12.%",
  "- 12%", "%-12", "-%12", "1/2%", "- 5%", "3.5e2%", "1e2 %", "5%%", "% 12", "12%-", "-12 %", "(-12%)", "(12)%", "%(12)",
  // money
  "¥1,200", "¥1200", "¥1,200.50", "¥-5", "-¥5", "¥ 5", "￥1,200.5", "$5", "$1,234.5", "-$5", "$-5", "($5)", "$(5)", "5$",
  "€5", "£5", "US$5", "5元", "RMB5", "¥12%", "$ 1,000", "¥0.5", "¥1e3", "$1e3", " ¥5", "¥5 ", "¥ -5", "- ¥5", "¥(5)", "¥5%",
  "$ -5", "¥1,23", "¥abc", "$$5", "¥¥5", "¥+5", "+¥5", "¥.5", "¥5.", "¥1 1/2", "(¥5)", "¥12345678901234567", "¥-1,234.5",
  "$(1,234.50)", "($1,234.50)", "-($5)", "( $5 )", "$ ( 5 )", "$5-", "¥-", "$0", "¥0.00",
  // fractions
  "1 1/2", "0 1/2", "1 3/16", "-1 1/2", "+1 1/2", "1 1/0", "1  1/2", "0 0/1", "5 5/5", "1 100/3", "1 1/100000", "1 1/ 2",
  "2 3/4", "1 1/100", "1 1/999", "1 1/32767", "1 1/32768", "0 5/0", "1 234/567", "12 0/1", "1 -1/2", "1 1/-2", "1.5 1/2",
  "1,000 1/2", "1 1/2%", "(1 1/2)", "$1 1/2", "1 1/2 ", "1e3 1/2",
  // true, false and errors
  "TRUE", "true", "True", "FALSE", "false", "tRuE", "对", "yes", "TRUE ", " TRUE", "True ", "FALSE!",
  "#N/A", "#DIV/0!", "#VALUE!", "#REF!", "#NAME?", "#NUM!", "#NULL!", "#n/a", "#ref!", "#SPILL!", "#CALC!", "#GETTING_DATA", " #N/A", "#N/A ",
  // dates
  "2026-12-27", "2026/12/27", "2026.12.27", "2026年12月27日", "2026年12月27号", "2026年12月", "2026年1月5日", "26年12月27日",
  "1900年1月1日", "9999年12月31日", "2026年13月1日", "2026年2月30日", "1月", "12月", "2026年", "12月32日", "12 月 27 日",
  "12月27日", "12月27号", "12月27", "12/27", "12-27", "27/12", "27-12", "13/45", "2/29", "2024/2/29", "2026/2/29", "1900/2/29",
  "1900/1/0", "1900-01-00", "1900-1-0", "1899/12/31", "1900/1/1", "1900/3/1", "9999/12/31", "10000/1/1", "27.12", "12.27",
  "2026-2-30", "2026-04-31", "31/4", "4/31", "0/5", "5/0", "13/5", "5/13", "31/1", "1/31", "12/0",
  "26/12/27", "12/27/26", "26-12-27", "30/1/1", "29/1/1", "0/1/1", "1/1/1", "99/1/1", "2026-1-5", "2026-01-05", "2026/1/5",
  "1/5", "01/05", "1-5", "2/28/2026", "1/2/3", "01/02/03", "3/2/1", "2026-00-10", "2026-10-00", "0000-01-01", "100/1/1",
  "1/1/100", "2026/001/01", "2026/01/001", "026/1/1", "12/027", "1-2-3-4", "1/2/3/4", "100-200",
  "2026/12", "12/2026", "2026 / 12", "2026 / 12 / 27", "2026/12-27", "12 / 27", "12 - 27", "1 /2",
  "2026-12-27 ", " 2026-12-27", " 12/27", "12/27 ", " 2026年12月27日", "2026年12月27日 ", " 12月27日", "　12月27日",
  // month names
  "27-Dec", "27-Dec-2026", "Dec 27, 2026", "December 27", "Dec 27", "Dec-26", "27 Dec 2026", "Dec-2026", "Dec 55", "Dec 32", "Dec-0",
  "Jan 1 26", "5-Jan-26", "5 Jan 2026", "Jan-5", "Ja 5", "Janx 5", "December-5", "dec 5", "DEC 5", "Dec,5", "Dec 5,2026",
  "Dec 5 , 2026", "5/Jan", "2026-Jan-5", "Feb 29", "29-Feb", "Feb 29 2024", "5 / Jan", "5/Jan/26", "5-Jan/26", "5/Jan-26", "Jan/5",
  "Jan-5-26", "Jan-5-2026", "5 Jan, 2026", "Jan 5,  2026", "Jan  5", "5  Jan", "Jan. 5", "5th Jan", "Jan 5th",
  // times
  "8:30", "08:30:00", "8:30:15", "8:30:15.5", "24:00", "25:00", "48:30:00", "8:60", "8:30:60", "8:30 AM", "8:30 PM", "8:30pm",
  "8:30 p", "8 AM", "0:00", "12:00 AM", "12:00 PM", "13:00 PM", "1:2", "8::30", ":30", "8:", "8:30 pm", "8:30 a.m.", "8:30AM",
  "12:60:00", "100:00", "9999:00", "10000:00", "1:30.5", "30:15.5", "8:30:15.123", "0:0:0", "23:59:59.999", "8:5", "08:05",
  "8:30 PM ", "8:30  PM", "12 AM", "0 AM", "13 AM", "8 a", "1:00:00 AM", "24:00 PM", "100:30 AM", "8:30 A", "8:30:15 pm",
  "8:30 Pm", "8:30 p.m.", "08:30 AM", "8:30 ＰＭ", "1:00.0", "90:00.5", "0.5:00", "8:30,5", "-8:30", "+8:30", "(8:30)", "8:30%",
  "12:00 %", "8:30 ", " 8:30", "  12:30",
  "上午8:30", "下午8:30", "8时30分", "8点30分", "下午8时30分15秒", "8时", "30分", "8时30分15秒", "上午8时30分", "下午8时", "下午8时30分 ",
  "下午 8时30分", "14时30分", "8时60分", "上午 8时30分", "下午12时0分", "下午13时30分", "下午0时30分",
  // dates with times
  "2026-12-27 8:30", "2026/12/27 8:30:15", "2026-12-27T08:30:00", "12/27 8:30", "2026年12月27日 8:30", "2026年12月27日 下午8时30分",
  "2026-12-27  8:30", "8:30 2026-12-27", "2026-12-27 8:30 PM", "2026-12-27 下午8:30", "12月27日 8:30", "2026-12-27 25:00", "2026-12-27 8:60",
  " 2026-12-27 8:30",
  // formulas, texts
  "=", "=1+1", "＝1+1", "+1+2", "-1-2", "+A1", "-A1", "@SUM(1)", "= 1", "==1", "=abc(", " =1+1",
  "'123", "''5", "'", "'abc", "'=1+1", "＇123", "abc", "- item", "  ", "a\nb", "12 apples", "+86 13800000000", "2+3",
];

// Words typed into a cell that has a format already: [words, the format].
const WITH_FORMAT = [
  ["123", "@"], ["'123", "@"], ["=1+1", "@"], ["TRUE", "@"], ["2026-12-27", "@"], ["12%", "@"], ["abc", "@"],
  ["12", "0%"], ["0.5", "0%"], ["0.12", "0%"], ["1", "0%"], ["-3", "0%"], ["-0.5", "0%"], ["12%", "0%"], ["0.05", "0%"], ["100", "0%"],
  ["1,234", "0%"], ["1e3", "0%"], ["$5", "0%"], ["abc", "0%"], ["=1+1", "0%"], ["2026-12-27", "0%"], ["8:30", "0%"], ["TRUE", "0%"],
  ["(5)", "0%"], ["#N/A", "0%"], ["+5", "0%"], ["5", "0.00%"], ["0.0005", "0.00%"],
  ["12%", "0.00"], ["2026-12-27", "0.00"], ["1,234", "0.00"], ["$5", "0.00"], ["TRUE", "0.00"], ["1e3", "0.00"], ["8:30", "0.00"], ["1 1/2", "0.00"], ["¥5", "0.00"],
  ["5", "yyyy/m/d"], ["12/27", "yyyy/m/d"], ["8:30", "yyyy/m/d"], ["12%", "yyyy/m/d"], ["1,234", "yyyy/m/d"], ["2026-12-27", "yyyy/m/d"], ["abc", "yyyy/m/d"], ["$5", "yyyy/m/d"],
  ["2026-12-27", "h:mm"], ["5", "h:mm"], ["8:30:15", "h:mm"],
  ["12%", "¥#,##0"], ["1e3", "¥#,##0"], ["2026-12-27", "¥#,##0"], ["5", "¥#,##0"], ["$5", "¥#,##0"], ["12.5%", "#,##0"], ["5", "#,##0"],
  ["5", '"x"@'], ["5", "#;@"], ["abc", "#;@"], ["abc", "0.00;-0.00;;@"], ["5", "0.00;-0.00;;@"], ["5", '@" 元"'],
];

const EN = [
  "12/27/26", "12/27/2026", "12/27/2026 8:30", "12/27 8:30 PM", "27/12", "13/5", "5/13", "1/2", "12/27", "12-27", "12 / 27",
  "Dec 27", "27-Dec", "December 27, 2026", "Dec-26", "Dec 26", "26 Dec", "Dec-55", "27-Dec-26", "2026-12-27", "2026/12/27",
  "2026/12", "12/2026", "12/26", "13/2026", "$1,234.50", "$5", "-$5", "($1,234)", "€5", "£5", "¥5", "2026年12月27日", "12月27日",
  "8:30", "8:30 PM", "1,234", "1,23", "12%", "1e3", "TRUE", "#N/A", "(5)", "1 1/2", "00123", "123456789012345678", "'123",
  "=1+1", "abc", "12,345,6", "1/2/3", "2/29", "2/29/2024", "1-Jan-1900", "Jan 1, 1900", "5:00 AM", "May 5", "sept 5", "Sept 5",
  "Septem 5", "Jan", "January 2026", "Jan 2026", "2026 Jan 5", "5 January", "Jan 5 8:30", "Monday, January 5, 2026", "Mon 5",
  "12.27.2026", "27.12.2026", "12/27/1899", "12/31/9999", "1/1/10000", "Jan/5", "5/Jan/26", "Jan-5-26", "27 Dec, 2026",
  "December 27 2026", "2026-12-27 08:30", "12/27/2026 8:30 PM", "8:30 PM 12/27/2026", "1/2/26", "2/1/2026", "13/1/2026",
  "1/13/2026", "Jan 5 2026", "12-27-2026", "12-27-26", "5 Jan 26", "Jan 5, 26",
];

const DATE1904 = ["2026-12-27", "12月27日", "8:30", "2026-12-27 8:30", "1904/1/1", "1903/12/31", "1900/1/1", "1/1", "27/12"];

/** The sets: { name, property (how make-input.ps1 writes the words), date1904, cases: [{ words, format? }] }. */
export const SETS = [
  { name: "zh", property: "FormulaLocal", date1904: false, cases: [...ZH.map((words) => ({ words })), ...WITH_FORMAT.map(([words, format]) => ({ words, format }))] },
  { name: "en", property: "Formula", date1904: false, cases: EN.map((words) => ({ words })) },
  { name: "date1904", property: "FormulaLocal", date1904: true, cases: DATE1904.map((words) => ({ words })) },
];

// Excel's codes of an error value (what Value2 gives through COM).
const ERROR_CODES = { "-2146826288": "#NULL!", "-2146826281": "#DIV/0!", "-2146826273": "#VALUE!", "-2146826265": "#REF!", "-2146826259": "#NAME?", "-2146826252": "#NUM!", "-2146826246": "#N/A", "-2146826245": "#GETTING_DATA" };

// The built-in id of each cell of column A of the saved workbook (the number format Excel wrote), by row.
function formatIds(file) {
  const parts = new Map(readZip(fs.readFileSync(file)).map((entry) => [entry.name, entry.data.toString("utf8")]));
  const xfs = [...(/<cellXfs[^>]*>([\s\S]*?)<\/cellXfs>/.exec(parts.get("xl/styles.xml"))?.[1] ?? "").matchAll(/<xf [^>]*?numFmtId="(\d+)"/g)].map((found) => Number(found[1]));
  const ids = new Map();
  for (const found of parts.get("xl/worksheets/sheet1.xml").matchAll(/<c r="A(\d+)"(?: s="(\d+)")?/g)) ids.set(Number(found[1]), xfs[Number(found[2] ?? 0)] ?? 0);
  return ids;
}

function answersFrom(folder) {
  for (const set of SETS) {
    const raw = JSON.parse(fs.readFileSync(path.join(folder, `${set.name}.raw.json`), "utf8").replace(/^\uFEFF/, ""));
    if (raw.length !== set.cases.length) throw new Error(`${set.name}: ${raw.length} answers for ${set.cases.length} cases`);
    const ids = formatIds(path.join(folder, `${set.name}.xlsx`));
    const cases = raw.map((each, index) => {
      const spec = set.cases[index];
      if (each.words !== spec.words) throw new Error(`${set.name} ${index}: the answer is of ${JSON.stringify(each.words)}`);
      const made = { words: spec.words, ...(spec.format === undefined ? {} : { format: spec.format }) };
      made.t = each.t;
      if (each.t === "number") made.v = Number(each.v);
      else if (each.t === "bool") made.v = each.v === "True";
      else if (each.t === "error") made.v = ERROR_CODES[each.v] ?? each.v;
      else if (each.t === "string") made.v = each.v;
      made.id = ids.get(index + 1) ?? 0;
      made.nf = each.nf.replace("G/通用格式", "General").replace(/\[红色\]/g, "[Red]");
      if (each.has) made.f = each.f;
      return made;
    });
    const head = { made: "tests/fixtures/xlsx/make-input.ps1", property: set.property, date1904: set.date1904, year: new Date().getFullYear() };
    const lines = cases.map((each) => `  ${JSON.stringify(each)}`).join(",\n");
    const directory = path.join(here, "answers", "input");
    fs.mkdirSync(directory, { recursive: true });
    fs.writeFileSync(path.join(directory, `${set.name}.json`), `{\n ${JSON.stringify(head).slice(1, -1)},\n "cases": [\n${lines}\n ]\n}\n`);
    console.log(`answers/input/${set.name}.json: ${cases.length} cases`);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [flag, target] = process.argv.slice(2);
  if (flag === "--write" && target) fs.writeFileSync(target, JSON.stringify(SETS));
  else if (flag === "--answers" && target) answersFrom(target);
  else {
    console.error("usage: node tests/fixtures/xlsx/input-specs.mjs --write <file.json> | --answers <folder>");
    process.exit(2);
  }
}
