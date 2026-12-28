import "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import { BUILTIN_EN, BUILTIN_ZH, createDisplay, formatValue, prepareFormat, serialOfIso } from "../../src/formats/xlsx/display.mjs";
import { KIND } from "../../src/formats/xlsx/index.mjs";
import { createTextPool } from "../../src/formats/xlsx/strings.mjs";
import { projectRoot } from "../../src/shared/paths.mjs";
import { answerOf } from "../fixtures/xlsx/index.mjs";
import path from "node:path";

// What a cell shows (src/formats/xlsx/display.mjs; docs/folders.md "Excel workbooks"), beside what xlsx-read holds to Excel's answers:
// the built-in formats in Chinese (Excel's own answer of each id) and in English, Chinese numerals by the group, 上午/下午, the 1904
// date system, ISO dates, a format's fill, a format code that is none, values without one (booleans, errors), a formula with no
// result, the alignment a cell has when it says none, and a cell never throwing.

// ---------- the built-in formats ----------
{
  const cells = new Map(answerOf("samples/builtin-formats.xlsx").sheets[0].cells.map((cell) => [cell.a, cell]));
  for (let id = 0; id < 59; id += 1) {
    const nf = cells.get(`B${id + 1}`).nf.replace(/\[红色\]/g, "[Red]").replace("G/通用格式", "General");
    assert.equal(BUILTIN_ZH[id], nf, `built-in ${id} as a Chinese Excel says it`);
  }
  assert.equal(BUILTIN_ZH.length, 59);
  assert.equal(BUILTIN_EN[0], "General");
  assert.equal(BUILTIN_EN[14], "m/d/yyyy");
  assert.equal(BUILTIN_EN[23], BUILTIN_ZH[23], "an id an English Excel has no meaning for: the Chinese one's");
  assert.ok(BUILTIN_EN.every((code, id) => typeof code === "string" && (id === 0 || code !== "General")), "every id of the English table has a format");
  const book = (lang) => createDisplay({ styles: { formats: [], xfs: [{ format: 14 }, { format: 34 }, { format: 58 }, { format: 300 }] } }, { lang });
  const number = (xf, num = 46371.354166666664) => ({ row: 0, col: 0, kind: KIND.NUMBER, num, xf, formula: null });
  assert.deepEqual([0, 1, 2, 3].map((xf) => book("zh").show(number(xf)).text), ["2026/12/15", "上午8时30分", "12月15日", "46371.35417"], "the built-in ids in Chinese, one past them General");
  assert.equal(book("en").show(number(0)).text, "12/15/2026", "in English");
}

// ---------- number formats ----------
const shows = (code, value, text, options) => assert.equal(formatValue(code, value, options), text, `${code} of ${value}`);
shows("[DBNum1][$-804]General", 10010, "一万○一十");
shows("[DBNum1][$-804]General", 12003000, "一千二百万三千");
shows("[DBNum1][$-804]General", 105000000, "一亿○五百万");
shows("[DBNum1][$-804]General", 100000001, "一亿○一");
shows("[DBNum2][$-804]General", -20, "-贰拾");
shows("[DBNum1][$-804]0.00", 12.5, "一二.五○");
shows('[DBNum1][$-804]yyyy"年"m"月"', 46371, "二○二六年十二月");
shows('上午/下午h"时"mm"分"', 0.75, "下午6时00分");
shows('yyyy/m/d 上午/下午h:mm', 46371.25, "2026/12/15 上午6:00");
shows("yyyy/m/d", 0, "1904/1/1", { date1904: true });
shows("General", 0, "0", { date1904: true });
shows("0.00", 0, "0.00", { date1904: true });
shows("yyyy/m/d", 3000000, "########"); // past 9999-12-31
shows("yyyy/m/d", -1, "########"); // before 1900 in the 1900 system
shows("* #,##0", 1234, " 1,234"); // a fill shown once
shows("0.0.0\"", 5, "5"); // a code that is none: General
shows("[未知]0", 5, "5");
shows("@", "文本", "文本");
shows('"前缀"@', "文本", "前缀文本");
assert.equal(prepareFormat("no such \"").valid, false);
{
  let threw = 0;
  for (const code of ["", "[", "]", "\"", "\\", "_", "*", "0*", "[$-", "[DBNum9]0", "[>1", ";;;", "@@@@", "y".repeat(300), "[h]:mm:ss.000000", "# ?/?/?", "e", "E+", "[$€-407]#,##0.00"]) {
    for (const value of [0, -1, 1e300, NaN, Infinity, 0.1 + 0.2, "", "x"]) {
      try {
        assert.equal(typeof formatValue(code, value), "string");
      } catch {
        threw += 1;
      }
    }
  }
  assert.equal(threw, 0, "a format code never throws");
}

// ---------- ISO dates ----------
assert.equal(serialOfIso("2026-12-15"), 46371);
assert.equal(serialOfIso("2026-12-15T08:30:00"), 46371 + 8.5 / 24);
assert.equal(serialOfIso("08:30:00"), 8.5 / 24);
assert.equal(serialOfIso("1900-01-01"), 1);
assert.equal(serialOfIso("1900-03-01"), 61);
for (const not of ["", "yesterday", "2026-12", "T", "2026/12/15", "2026-02-30", "2026-13-01", "1899-12-31", "0001-01-01"]) assert.equal(serialOfIso(not), null, not);

// ---------- cells ----------
{
  const pool = createTextPool();
  for (const text of ["甲", "乙"]) pool.add(text);
  const strings = { ...pool.done(), truncated: false };
  const styles = { formats: [[200, "0.00"]], xfs: [{ format: 0 }, { format: 200, bold: true, italic: true, align: "center" }, { format: 0, align: "fill" }, { format: 0, valign: "top" }, { format: 0, valign: "center" }, { format: 0, wrap: true }, { format: 0, align: "justify" }, { format: 0, valign: "distributed" }] };
  const display = createDisplay({ styles, strings }, { lang: "zh" });
  const cell = (kind, fields = {}) => ({ row: 0, col: 0, kind, num: 0, text: null, xf: 0, formula: null, ...fields });
  const show = (kind, fields) => {
    const { text, type, state, align, bold, italic, stored } = display.show(cell(kind, fields));
    return { text, type, state, align, bold, italic, stored };
  };
  const plain = { state: null, bold: false, italic: false, stored: null };
  assert.deepEqual(show(KIND.NUMBER, { num: 1.5 }), { ...plain, text: "1.5", type: "number", align: "right" });
  assert.deepEqual(show(KIND.NUMBER, { num: 1.5, xf: 1 }), { ...plain, text: "1.50", type: "number", align: "center", bold: true, italic: true });
  assert.deepEqual(show(KIND.SHARED, { num: 1 }), { ...plain, text: "乙", type: "text", align: "left" });
  assert.deepEqual(show(KIND.SHARED, { num: 1, xf: 2 }).align, "fill", "the file's alignment");
  assert.deepEqual([0, 3, 4].map((xf) => display.show(cell(KIND.SHARED, { num: 1, xf })).valign), ["bottom", "top", "center"], "the file's vertical alignment, Excel's bottom where it says none");
  assert.deepEqual([0, 2, 3, 5, 6, 7].map((xf) => display.show(cell(KIND.SHARED, { num: 1, xf })).wrap), [false, false, false, true, true, true], "its line breaks lines where the file wraps it (wrapText), or aligns it justify or distributed either way; else on one line");
  assert.deepEqual(show(KIND.TEXT, { text: "字" }), { ...plain, text: "字", type: "text", align: "left" });
  assert.deepEqual(show(KIND.BOOL, { num: 1 }), { ...plain, text: "TRUE", type: "bool", align: "center" });
  assert.deepEqual(show(KIND.ERROR, { text: "#N/A" }), { ...plain, text: "#N/A", type: "error", align: "center" });
  assert.deepEqual(show(KIND.ISO, { text: "2026-12-15" }).text, "46371", "an ISO date through General: its serial, as Excel shows it");
  assert.deepEqual(show(KIND.ISO, { text: "not a date" }), { ...plain, text: "not a date", type: "text", align: "left" });
  assert.deepEqual(show(KIND.SHARED, { num: 7 }), { ...plain, text: "⋯", type: "text", align: "left", state: "missing" });
  assert.deepEqual(show(KIND.NONE, { formula: { type: "normal", text: "A1" } }), { ...plain, text: "", type: "empty", align: "left", state: "uncalculated" });
  // a table cut at its limit: what it does not have was not read, not missing
  const cut = createDisplay({ styles, strings: { ...strings, truncated: true } }, {});
  assert.equal(cut.show(cell(KIND.SHARED, { num: 5 })).state, "unread");
  assert.equal(cut.show(cell(KIND.SHARED, { num: 1 })).text, "乙");
  // a workbook that asks for its formulas to be calculated again: the cached value is for the cell bar only
  const stale = createDisplay({ styles, strings, fullCalc: true }, {});
  const formula = { type: "normal", text: "A1" };
  assert.deepEqual([stale.show(cell(KIND.NUMBER, { num: 3, formula })).text, stale.show(cell(KIND.NUMBER, { num: 3, formula })).stored, stale.show(cell(KIND.NUMBER, { num: 3 })).text], ["", "3", "3"]);
}
// ---------- a window's first characters of a cell, and a format that says a text a thousand times ----------
{
  const pool = createTextPool();
  for (const text of ["长".repeat(5000), "a😀b", "短"]) pool.add(text);
  const strings = { ...pool.done(), truncated: false };
  const display = createDisplay({ styles: { formats: [[200, '"前"@'], [201, "@".repeat(1000)]], xfs: [{ format: 0 }, { format: 200 }, { format: 201 }] }, strings }, {});
  const at = (num, xf = 0) => ({ row: 0, col: 0, kind: KIND.SHARED, num, text: null, xf, formula: null });
  assert.equal(display.show(at(0), { most: 10 }).text, "长".repeat(10));
  assert.equal(display.show(at(0)).text.length, 5000, "whole when asked for whole, after it was asked for in part");
  assert.deepEqual([display.show(at(1), { most: 2 }).text, display.show(at(1), { most: 3 }).text, display.show(at(1)).text], ["a", "a😀", "a😀b"], "a pair never cut in two");
  assert.equal(display.show(at(0, 1), { most: 10 }).text, `前${"长".repeat(9)}`, "through its format too");
  assert.equal(display.show(at(2, 1), { most: 10 }).text, "前短");
  assert.equal(display.show(at(0, 2)).text.length, 5000, "a format of a thousand @ is not followed");
  assert.deepEqual([display.string(0, 4), display.string(2), display.string(3)], ["长长长长", "短", null]);
}

// ---------- the colour of its words: its number format's (as Excel has it, before the font's), else its font's ----------
{
  const codes = [[164, "#,##0;[Red]-#,##0"], [165, "[Blue]0;[Color 3]-0;[Yellow]0;[Green]@"], [166, "[Red][>100]0;0"], [167, "[Magenta"], [168, "[h]:mm;@"]];
  const display = createDisplay({ styles: { formats: codes, xfs: [{ format: 0 }, { format: 0, ink: "112233" }, { format: 164, ink: "112233" }, { format: 165 }, { format: 166, ink: "112233" }, { format: 167 }, { format: 168, ink: "112233" }] } }, { lang: "zh" });
  const ink = (num, xf, kind = KIND.NUMBER) => display.show({ row: 0, col: 0, kind, num, text: "字", xf, formula: null }).ink;
  assert.deepEqual([ink(5, 0), ink(5, 1), ink(0, 1, KIND.TEXT)], [null, "112233", "112233"]);
  assert.deepEqual([ink(5, 2), ink(-5, 2)], ["112233", "ff0000"], "a section's own, a section with none the font's");
  assert.deepEqual([ink(5, 3), ink(-5, 3), ink(0, 3)], ["0000ff", "ff0000", "ffff00"], "a name, a number of Excel's list");
  assert.deepEqual([ink(500, 4), ink(5, 4)], ["ff0000", "112233"], "a condition");
  assert.deepEqual([ink(5, 5), ink(1.5, 6)], [null, "112233"], "a format that is none, a format's hours");
}

// ---------- a cell's value as Excel's bar writes it (the page's cell bar: display.raw) ----------
{
  const texts = createTextPool();
  texts.add("甲");
  const pool = { ...texts.done(), truncated: false };
  const display = createDisplay({ styles: { formats: [[164, "0.00%"], [165, "yyyy/m/d h:mm"], [166, "h:mm"]], xfs: [{ format: 0 }, { format: 164 }, { format: 165 }, { format: 14 }, { format: 166 }, { format: 4 }] }, strings: pool }, { lang: "zh" });
  const of = (kind, fields = {}) => display.raw({ row: 0, col: 0, kind, num: 0, text: null, xf: 0, formula: null, ...fields });
  assert.equal(of(KIND.NUMBER, { num: 0.1 + 0.2 }), "0.3", "a number at 15 digits, as Excel's bar");
  assert.equal(of(KIND.NUMBER, { num: 1234.5, xf: 5 }), "1234.5", "a number of #,##0.00 in its bar: General");
  assert.equal(of(KIND.NUMBER, { num: 0.125, xf: 1 }), "12.5%", "a percent's");
  assert.equal(of(KIND.NUMBER, { num: 46371, xf: 3 }), "2026-12-15", "a date's");
  assert.equal(of(KIND.NUMBER, { num: 46371.354166666664, xf: 2 }), "2026-12-15 08:30:00", "a date's with its time");
  assert.equal(of(KIND.NUMBER, { num: 0.354166666664, xf: 4 }), "08:30:00", "a time's alone");
  assert.equal(of(KIND.ISO, { text: "2026-12-15T08:30:00" }), "2026-12-15 08:30:00", "an ISO date: its date and time");
  assert.deepEqual([of(KIND.SHARED, { num: 0 }), of(KIND.SHARED, { num: 5 }), of(KIND.BOOL, { num: 1 }), of(KIND.ERROR, { text: "#N/A" }), of(KIND.NONE)], ["甲", null, "TRUE", "#N/A", null], "a text, a string the table has not (none), TRUE, an error, no result (none)");
  const old = createDisplay({ date1904: true, styles: { formats: [], xfs: [{ format: 14 }] } }, { lang: "zh" });
  assert.equal(old.raw({ row: 0, col: 0, kind: KIND.NUMBER, num: 44909, text: null, xf: 0, formula: null }), "2026-12-15", "a 1904 workbook's date");
}


// ---------- numfmt in the bundle only where a cell is shown ----------
{
  // The worker and the reader do not load it (src/formats/xlsx/index.mjs never imports display.mjs).
  const index = fs.readFileSync(path.join(projectRoot, "src/formats/xlsx/index.mjs"), "utf8");
  assert.ok(!/from "\.\/display\.mjs"/.test(index), "the reader's entry does not import the display");
}

console.log("Checked what a cell of a workbook shows: each built-in format in Chinese (as Excel says it) and in English; Chinese numerals, 上午/下午, the 1904 dates, ISO dates, a format's fill, a date no calendar has; a format code that is none shown as General and never a throw; booleans, errors, a shared string the table does not have or did not read, a formula with no result and a workbook that asks for them again; the alignment and the type; a window's first characters of a long text.");
