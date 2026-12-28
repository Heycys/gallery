import "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createDisplay } from "../../src/formats/xlsx/display.mjs";
import { TEXT_MOST, dateOrder, readInput, textWords } from "../../src/formats/xlsx/input.mjs";
import { KIND } from "../../src/formats/xlsx/sheet.mjs";
import { ANSWERS_DIR } from "../fixtures/xlsx/index.mjs";
import { SETS } from "../fixtures/xlsx/input-specs.mjs";

// How the words typed into a cell are taken (src/formats/xlsx/input.mjs; docs/folders.md "Excel workbooks", "Typed words"):
// against what a copy of Excel made of the same words (answers/input/, made by make-input.ps1 from input-specs.mjs, a Chinese
// Excel's two ways of writing), each difference from it named here with its reason; then what Excel cannot be asked (the day-first
// order, what a person typing gets and its object model does not), and that what the page shows of a cell for editing
// (display.mjs raw) reads back as the value it shows.

const answers = (name) => JSON.parse(fs.readFileSync(path.join(ANSWERS_DIR, "input", `${name}.json`), "utf8"));
const SERIAL = 46383; // 2026-12-27

// ---------- Excel's answers ----------
const MONEY_IDS = new Set([5, 6, 7, 8, 23, 24, 25, 26]);
const bare = (code) => String(code).replace(/["\\]/g, "");
const kindOf = (c) => (c.f !== undefined ? "formula" : c.t === null ? "empty" : c.t === "string" ? "text" : c.t);

// One line of what a cell holds: the kind, the value and, where the cell had no format of its own, the format the words brought.
function excelSays(c, set) {
  const kind = kindOf(c);
  if (kind === "formula" || kind === "empty") return kind;
  if (kind !== "number") return `${kind} ${JSON.stringify(c.v)}`;
  if (c.format !== undefined) return `number ${c.v} (the cell keeps its format)`;
  let id = c.id;
  // (a Chinese Windows gives the English way its short month and day, 58; an English one d-mmm, 16)
  if (set === "en" && id === 58 && !c.words.includes("月")) id = 16;
  if (MONEY_IDS.has(id)) return `number ${c.v} money ${set === "en" ? "" : bare(c.nf)}`;
  return `number ${c.v} id ${id}${set === "en" || id === 0 ? "" : ` ${bare(c.nf)}`}`;
}
function gallerySays(result, c, set) {
  if (result.kind === "formula" || result.kind === "empty") return result.kind;
  if (result.kind !== "number") return `${result.kind} ${JSON.stringify(result.value)}`;
  if (c.format !== undefined) return `number ${result.value} (the cell keeps its format)${result.format === undefined ? "" : ` BUT ${result.format}`}`;
  if (result.format !== undefined && result.formatId === undefined) return `number ${result.value} money ${set === "en" ? "" : bare(result.format)}`;
  const id = result.formatId ?? 0;
  return `number ${result.value} id ${id}${set === "en" || id === 0 ? "" : ` ${bare(result.format)}`}`;
}

const text = (value) => ({ kind: "text", value });
const number = (value, format, formatId) => ({ kind: "number", value, ...(format === undefined ? {} : { format }), ...(formatId === undefined ? {} : { formatId }) });
const YUAN = '"¥"#,##0;[Red]"¥"\\-#,##0';

/** Where Gallery does not do as Excel did: [set, words, the cell's format, what Gallery does], by reason. */
const DIFFERENCES = [
  // more than 15 digits and nothing else (an identity card, an order number): Excel writes zeros for those past the 15th
  ...["1234567890123456", "123456789012345678", "999999999999999999", "000000000000000000123", "-1234567890123456", "+8613800138000000"].map((words) => ["zh", words, undefined, text(words)]),
  ["en", "123456789012345678", undefined, text("123456789012345678")],
  // a number too small to hold in full (Excel makes it 0)
  ["zh", "1e-308", undefined, text("1e-308")],
  // money of another currency (Excel drops the € and keeps the 5)
  ["zh", "€5", undefined, text("€5")],
  ["en", "€5", undefined, text("€5")],
  ["zh", "US$5", undefined, text("US$5")],
  // read only by stretching: a number that is no day read as a year (April 1931, December 1955), 60 minutes carried into an hour
  ...["31/4", "Dec 55", "Dec 32", "Dec-0", "Feb 29", "8:60", "8:30:60", "8:", "12:60:00", "2026-12-27 25:00", "2026-12-27 8:60"].map((words) => ["zh", words, undefined, text(words)]),
  ["en", "Dec-55", undefined, text("Dec-55")],
  ["en", "2/29", undefined, text("2/29")],
  // Excel refuses a formula it cannot read: here the formula's own check says so (XE6)
  ["zh", "==1", undefined, { kind: "formula", value: "=1" }],
  // what the page shows of a midnight in a date's cell, read back
  ["zh", "1900-01-00", undefined, number(0, "yyyy/m/d", 14)],
  // what a Chinese Excel takes and an English one keeps as text: taken in every language
  ["en", "¥5", undefined, number(5, YUAN)],
  ["en", "2026年12月27日", undefined, number(SERIAL, "m/d/yyyy", 31)],
  // a percent cell as a person types into it (Excel does it for the keyboard alone, not for its object model): 12 is 12%
  ...[["12", 0.12], ["1", 0.01], ["-3", -0.03], ["100", 1], ["1,234", 12.34], ["(5)", -0.05], ["+5", 0.05]].map(([words, value]) => ["zh", words, "0%", number(value)]),
  ["zh", "5", "0.00%", number(0.05)],
];

{
  const differences = new Map(DIFFERENCES.map(([set, words, format, result]) => [JSON.stringify([set, words, format ?? null]), result]));
  assert.equal(differences.size, DIFFERENCES.length, "no difference is listed twice");
  const used = new Set();
  const problems = [];
  let cases = 0;
  for (const spec of SETS) {
    const made = answers(spec.name);
    assert.deepEqual(made.cases.map((c) => [c.words, c.format ?? null]), spec.cases.map((c) => [c.words, c.format ?? null]), `answers/input/${spec.name}.json answers input-specs.mjs as it is (make it again: tests/fixtures/xlsx/make-input.ps1)`);
    assert.equal(made.date1904, spec.date1904);
    for (const c of made.cases) {
      cases += 1;
      const en = spec.name === "en";
      const result = readInput(c.words, { code: c.format ?? "General", date1904: made.date1904, order: en ? "mdy" : "ymd", lang: en ? "en" : "zh", year: made.year });
      const key = JSON.stringify([spec.name, c.words, c.format ?? null]);
      const [mine, excel] = [gallerySays(result, c, spec.name), excelSays(c, spec.name)];
      if (differences.has(key)) {
        used.add(key);
        assert.deepEqual(result, differences.get(key), `${key}: the difference as listed`);
        if (mine === excel) problems.push(`${key} is listed as a difference and is none`);
      } else if (mine !== excel) problems.push(`${spec.name} ${JSON.stringify(c.words)}${c.format ? ` in ${c.format}` : ""}: Gallery ${mine} | Excel ${excel}`);
    }
  }
  assert.deepEqual(problems, [], problems.join("\n"));
  assert.equal(used.size, differences.size, "every listed difference is in the answers");
  assert.ok(cases > 600, `${cases} cases`);
}

// ---------- the day-first order (no Excel of that setting to ask) ----------
{
  const day = (words) => readInput(words, { order: "dmy", lang: "en", year: 2026 });
  assert.deepEqual(day("27/12"), number(SERIAL, "d-mmm", 16));
  assert.deepEqual(day("27/12/2026"), number(SERIAL, "m/d/yyyy", 14));
  assert.deepEqual(day("27-12-26"), number(SERIAL, "m/d/yyyy", 14));
  assert.deepEqual(day("2026-12-27"), number(SERIAL, "m/d/yyyy", 14), "the year first is read in any order");
  assert.deepEqual(day("1/2/26"), number(46054, "m/d/yyyy", 14), "1 February");
  assert.deepEqual(day("12/2026"), number(46357, "mmm-yy", 17));
  assert.deepEqual(day("27/12 8:30"), number(SERIAL + 8.5 / 24, "m/d/yyyy h:mm", 22));
  for (const words of ["12/27", "12/27/2026", "2026/12"]) assert.deepEqual(day(words), text(words), words);
}

// ---------- what the options change ----------
{
  assert.deepEqual(readInput("12月27日", { year: 2024 }), number(45653, 'm"月"d"日"', 58));
  assert.deepEqual(readInput("2/29", { year: 2024 }), number(45351, 'm"月"d"日"', 58), "a leap year has the day");
  const thisYear = new Date().getFullYear();
  assert.equal(readInput("12/27").value, readInput(`${thisYear}-12-27`).value, "a date without a year is of this year");
  assert.deepEqual(readInput("2026-12-27", { lang: "en" }), number(SERIAL, "m/d/yyyy", 14));
  assert.deepEqual(readInput("2026-12-27", { date1904: true }), number(SERIAL - 1462, "yyyy/m/d", 14));
  assert.deepEqual(readInput("1900-01-00", { date1904: true }), text("1900-01-00"), "the 1904 system has no day 0 of 1900");
  // a format only where the cell is General; a format the cell has is never given another
  for (const code of ["General", "general", "[$-409]General", null, undefined, ""]) assert.deepEqual(readInput("12%", { code }), number(0.12, "0%", 9), String(code));
  for (const code of ["0", "0.00", "#,##0", "yyyy/m/d", "h:mm", '"¥"#,##0', "0.0.0\"", "[未知]0"]) assert.deepEqual(readInput("12%", { code }), number(0.12), code);
  // a percent cell: a plain number of 1 or more is so many percent, under 1 as typed; anything that says its kind as it says
  for (const [words, value] of [["12", 0.12], ["1", 0.01], ["0.5", 0.5], ["0.05", 0.05], ["-0.5", -0.5], ["-12", -0.12], ["0", 0], ["12%", 0.12], ["1e2", 100], ["$5", 5], ["1 1/2", 1.5], ["12/27", SERIAL]]) assert.equal(readInput(words, { code: "0%", year: 2026 }).value, value, `${words} in a percent cell`);
  assert.equal(readInput("12", { code: "0.00%;[Red]-0.00%" }).value, 0.12, "a percent format in sections");
  assert.equal(readInput("12", { code: '"%"0' }).value, 12, "a percent sign in quotes is no percent");
  // a text cell keeps the words
  for (const code of ["@", '"x"@', '@" 元"']) for (const words of ["00123", "=1+1", "2026-12-27", "TRUE", "#N/A", "12%"]) assert.deepEqual(readInput(words, { code }), text(words), `${words} in ${code}`);
  assert.deepEqual(readInput("'x", { code: "@" }), text("x"));
}

// ---------- the words as they are ----------
{
  assert.deepEqual(readInput(""), { kind: "empty" });
  assert.deepEqual(readInput(null), { kind: "empty" });
  assert.deepEqual(readInput("a\r\nb\rc"), text("a\nb\nc"), "line breaks are \\n");
  assert.deepEqual(readInput("'00123"), text("00123"));
  assert.deepEqual(readInput("'"), text(""));
  assert.deepEqual(readInput("=SUM(A1:A3)"), { kind: "formula", value: "SUM(A1:A3)" });
  assert.deepEqual(readInput("＝A1"), { kind: "formula", value: "A1" });
  for (const words of ["=", "＝", " =A1", "+A1", "-A1", "@A1", "+1+2", "a=b"]) assert.deepEqual(readInput(words), text(words), words);
  // what a cell holds, and what it does not
  assert.deepEqual(readInput("x".repeat(TEXT_MOST)), text("x".repeat(TEXT_MOST)));
  assert.deepEqual(readInput(`'${"x".repeat(TEXT_MOST)}`), text("x".repeat(TEXT_MOST)));
  for (const [words, code] of [["x".repeat(TEXT_MOST + 1)], ["1".repeat(TEXT_MOST + 1)], ["x".repeat(TEXT_MOST + 1), "@"]]) assert.deepEqual(readInput(words, { code }), { kind: "refused", why: "long" });
  // long words are read at once (no pattern meets them), and none is a number
  for (const words of [`${" ".repeat(30000)}x`, `a${" ".repeat(30000)}8:30`, `8:30${" ".repeat(30000)}x`, "1,".repeat(16000), "1".repeat(30000), `${"1 ".repeat(15000)}`, `${"$".repeat(20000)}5`]) assert.equal(readInput(words).kind, "text");
  for (const words of ["9".repeat(100) + ".5", `1e${"9".repeat(30)}`, `-1e-${"9".repeat(30)}`, `${"9".repeat(200)} 1/2`, "1".repeat(16) + ".0"]) {
    const read = readInput(words);
    assert.ok(read.kind === "text" || Number.isFinite(read.value), `${words.slice(0, 20)}: ${JSON.stringify(read).slice(0, 60)}`);
  }
  for (const junk of ["(", ")", "()", "%", "¥", "$", "-", "+", ".", ",", "/", ":", "年", "月", "日", "时分", "AM", "Jan", "1-2-", "-/-", "::", "8:30:", "1//2", "((5))", "(5", "5)", "%5%", "++5", "5..", "0x10", "１２／"]) assert.deepEqual(readInput(junk), text(junk), junk);
}

// ---------- what the page shows for editing reads back ----------
{
  const codes = [null, "0%", "0.00%", "yyyy/m/d", "h:mm", "yyyy/m/d h:mm", "[h]:mm:ss", "0.00", "@", "#,##0"];
  const book = (date1904) => ({ date1904, styles: { formats: codes.flatMap((code, at) => (code === null ? [] : [[200 + at, code]])), xfs: codes.map((code, at) => ({ format: code === null ? 0 : 200 + at })) } });
  const cell = (xf, kind, num, words = null) => ({ row: 0, col: 0, kind, num, text: words, xf, formula: null });
  const check = (date1904, xf, value) => {
    const shown = createDisplay(book(date1904)).raw(cell(xf, KIND.NUMBER, value));
    const read = readInput(shown, { code: codes[xf] ?? "General", date1904 });
    assert.equal(read.kind, "number", `${value} in ${codes[xf]}: ${shown} → ${JSON.stringify(read)}`);
    assert.ok(Math.abs(read.value - value) <= 1e-9 * Math.max(1, Math.abs(value)), `${value} in ${codes[xf]}: ${shown} reads back ${read.value}`);
  };
  for (const value of [0, 5, -5, 1234.5, -1234.5, 0.1 + 0.2, 1e21, 1.5e-7, 123456789012345, -0.000001]) check(false, 0, value);
  for (const value of [0, 0.125, 0.000001, -0.5, 1, 12.5, 1e-9]) check(false, 1, value);
  for (const value of [0, 0.5, -2]) check(false, 2, value);
  for (const value of [0, 1, 59, 60, 61, SERIAL, SERIAL + 8.5 / 24, -1]) check(false, 3, value);
  for (const value of [0, 0.5, (8 * 3600 + 30 * 60 + 15) / 86_400, 1.25]) check(false, 4, value);
  for (const value of [SERIAL + 8.5 / 24, 60.5]) check(false, 5, value);
  for (const value of [4.1875, 1, 0.75]) check(false, 6, value);
  for (const value of [0, 1, SERIAL - 1462, SERIAL - 1462 + 0.5]) check(true, 3, value);
  // texts, booleans and errors: what is shown, a ' before it where typing it would make another thing of it
  for (const words of ["abc", "00123", "12/27", "=1+1", "'x", "TRUE", "#N/A", "1,234", "", " 5", "a\nb", "华东"]) {
    for (const code of ["General", "@", "0%"]) assert.deepEqual(readInput(textWords(words, { code }), { code }), words === "" && code === "General" ? text("") : text(words), `${JSON.stringify(words)} in ${code}`);
  }
  assert.equal(textWords("abc"), "abc");
  assert.equal(textWords("00123"), "'00123");
  assert.equal(textWords("00123", { code: "@" }), "00123");
  const shown = createDisplay(book(false));
  assert.deepEqual(readInput(shown.raw(cell(0, KIND.BOOL, 1))), { kind: "bool", value: true });
  assert.deepEqual(readInput(shown.raw(cell(0, KIND.ERROR, 0, "#DIV/0!"))), { kind: "error", value: "#DIV/0!" });
}

// ---------- the order of a locale ----------
for (const [locale, order] of [["zh-CN", "ymd"], ["zh-TW", "ymd"], ["ja-JP", "ymd"], ["en-US", "mdy"], ["en-GB", "dmy"], ["de-DE", "dmy"], ["fr-FR", "dmy"], ["", "ymd"], ["!!", "ymd"]]) assert.equal(dateOrder(locale), order, locale);

console.log(`xlsx-input: ${SETS.reduce((sum, set) => sum + set.cases.length, 0)} cases against Excel's answers, ${DIFFERENCES.length} named differences.`);
