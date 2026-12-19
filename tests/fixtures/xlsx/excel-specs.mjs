// Usage: node tests/fixtures/xlsx/excel-specs.mjs --write <file.json>
//
// What make-excel.ps1 builds with Excel, as data (the script is ASCII so that no code page of a shell can touch a Chinese name or a
// format code: it reads these as UTF-8 JSON). Each workbook: { file, format (Excel's FileFormat number), date1904, password, active
// (1-based), sheets, answer (whether Excel's answers/ are written for it) }. Each sheet: { name, state (-1 visible, 0 hidden, 2 very
// hidden), ops (in this order), merges, hiddenRows, hiddenCols, freeze: { rows, cols }, widths: { A: 20 } }. Each op fills a range:
// { a: "A1" or "A1:C3", v | f (a formula, filled down a range with its relative references) | f2 (dynamic array formula) | fa (array
// formula) | rows (a block of values from a) , nf (the number format, en-US codes), nfl (the same, localized: a Chinese Excel does not
// take [Red]), text (a text cell: the format @), apos (typed with a leading apostrophe), b, i, ha (left, center, right), wrap, rich
// ([{ s, n, b, i }]: characters s to s+n-1 in bold or italic) }.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const letters = (index) => {
  let name = "";
  for (let at = index + 1; at > 0; at = Math.floor((at - 1) / 26)) name = String.fromCharCode(65 + ((at - 1) % 26)) + name;
  return name;
};
const at = (col, row) => `${letters(col)}${row}`;
const XLSX = 51;
const XLSM = 52;
const XLSB = 50;
const XLS = 56;
const VISIBLE = -1;
const HIDDEN = 0;
const VERY_HIDDEN = 2;

// ---------- zh-basic.xlsx: the sheets ----------
const regions = ["华东", "华北", "华南"];
const sales = [];
sales.push({ a: "A1", rows: [["地区", "产品", "数量", "单价", "金额", "日期", "备注"]], b: true });
for (let n = 0; n < 36; n += 1) {
  const r = n + 2;
  sales.push({ a: at(0, r), rows: [[regions[n % 3], ["笔记本", "显示器", "键盘", "鼠标"][n % 4], 10 + n * 3, 100 + (n % 5) * 25.5, null, 46023 + n * 3]] });
  sales.push({ a: at(4, r), f: `=C${r}*D${r}`, nf: "#,##0.00" });
  sales.push({ a: at(5, r), nf: "yyyy/m/d", v: 46023 + n * 3 });
  if (n % 6 === 0) sales.push({ a: at(6, r), v: `第${n / 6 + 1}批，需复核` });
}
sales.push({ a: "A39", v: "合计", b: true }, { a: "E39", f: "=SUM(E2:E37)", nf: "#,##0.00", b: true });

const zhBasic = {
  file: "zh-basic.xlsx",
  format: XLSX,
  active: 2,
  answer: true,
  sheets: [
    {
      name: "汇总 (最终)",
      state: VISIBLE,
      ops: [
        { a: "A1", rows: [["项目", "金额", "占比"]], b: true },
        { a: "A2", rows: [["华东", 1200], ["华北", 800.5], ["华南", 640], ["西南", 300.25]] },
        { a: "B2:B5", nf: "#,##0.00" },
        { a: "C2:C5", f: "=B2/SUM($B$2:$B$5)", nf: "0.0%" },
        { a: "A6", v: "合计", b: true },
        { a: "B6", f: "=SUM(B2:B5)", nf: "#,##0.00", b: true },
        { a: "C6", f: "=SUM(C2:C5)", nf: "0.0%", b: true },
      ],
    },
    { name: "销售", state: VISIBLE, ops: sales, widths: { A: 10, B: 12, C: 8, D: 10, E: 14, F: 12, G: 22 } },
    {
      name: "成本 & 费用",
      state: VISIBLE,
      ops: [
        { a: "A1", v: "成本与费用明细", b: true },
        { a: "A2", rows: [["科目", "上季", "本季", "变动"]], b: true },
        { a: "A3", rows: [["原材料", 5000, 5600], ["人工", 3200, 3100], ["运输", 800, 1200], ["管理费用", 1500, 1450]] },
        { a: "D3:D6", f: "=(C3-B3)/B3", nf: "0.00%" },
        { a: "B3:C6", nf: "#,##0" },
        { a: "A8", v: "备注：括号内为\"含税\"价；单位：元" },
      ],
      merges: ["A1:D1"],
    },
    { name: "草稿", state: HIDDEN, ops: [{ a: "A1", v: "这是隐藏的工作表，不该显示出来" }, { a: "A2", v: 42 }] },
    { name: "备份", state: VERY_HIDDEN, ops: [{ a: "A1", v: "这是深度隐藏的工作表" }] },
  ],
};

// ---------- formats.xlsx: one column per format ----------
const numberValues = [0, 1, -1.5, 1234.5678, 0.125, 99999.995, 0.00001234, 1234567890];
const numberFormats = [
  ["General", { nf: null }],
  ["0", {}],
  ["0.00", {}],
  ["#,##0", {}],
  ["#,##0.00", {}],
  ["0%", {}],
  ["0.00%", {}],
  ['"¥"#,##0.00', {}],
  ["$#,##0.00", {}],
  ["[$€-2] #,##0.00", {}],
  ["0.00E+00", {}],
  ["# ?/?", {}],
  ["# ??/??", {}],
  ["00000", {}],
  ["000-0000", {}],
  ['0.0,"K"', {}],
  ["#,##0;[红色]-#,##0", { local: true }],
  ["#,##0.00_);(#,##0.00)", {}],
  ['0.00;(0.00);"零"', {}],
  ["[<1]0.000;[>=1000]#,##0;0.0", {}],
  ["@", {}],
  ["0.0%;[绿色]-0.0%", { local: true }],
  ["[DBNum1][$-804]0", {}],
  ["[DBNum2][$-804]0", {}],
  ["[DBNum1][$-804]G/通用格式", { local: true }],
  ["_-* #,##0.00_-;-* #,##0.00_-;_-* \"-\"??_-;_-@_-", {}],
];
const numbers = [];
numberFormats.forEach(([code, flags], column) => {
  const x = letters(column);
  numbers.push({ a: `${x}1`, v: code === "General" ? "General (G/通用格式)" : code, text: true, b: true });
  if (code !== "General") numbers.push({ a: `${x}2:${x}9`, ...(flags.local ? { nfl: code } : { nf: code }) });
  numbers.push({ a: `${x}2`, rows: numberValues.map((value) => [value]) });
});
const dateValues = [0, 1, 59, 60, 61, 44927, 46371.5, 0.75, 45000.123456, 2958465];
const dateFormats = [
  "yyyy/m/d",
  "m/d/yyyy",
  "yyyy-mm-dd",
  'yyyy"年"m"月"d"日"',
  '[$-804]yyyy"年"m"月"d"日"',
  "[$-409]d-mmm-yy",
  "d-mmm-yy",
  "[$-804]aaaa",
  "[$-804]aaa",
  "dddd",
  "mmmm",
  "yyyy/m/d h:mm",
  "yyyy-mm-dd hh:mm:ss",
  "h:mm",
  "h:mm:ss",
  "h:mm AM/PM",
  "[h]:mm:ss",
  "mm:ss.0",
  'h"时"mm"分"',
  '上午/下午h"时"mm"分"',
  'yyyy"年"m"月"',
  'm"月"d"日"',
  '[DBNum1][$-804]yyyy"年"m"月"d"日"',
  "yyyy/m/d;@",
];
const dates = [];
dateFormats.forEach((code, column) => {
  const x = letters(column);
  dates.push({ a: `${x}1`, v: code, text: true, b: true }, { a: `${x}2:${x}11`, nf: code }, { a: `${x}2`, rows: dateValues.map((value) => [value]) });
});
const longText = Array.from({ length: 250 }, (_, n) => `长${n % 10}文`).join("") + "。结尾";
const texts = [
  { a: "A1", v: "说明", b: true },
  { a: "B1", v: "内容", b: true },
  { a: "A2", v: "文本形式的前导零（格式 @）" },
  { a: "B2", v: "00123", text: true },
  { a: "A3", v: "数字加格式 00000 的前导零" },
  { a: "B3", v: 123, nf: "00000" },
  { a: "A4", v: "撇号开头的文本" },
  { a: "B4", v: "007", apos: true },
  { a: "A5", v: "像数字的文本" },
  { a: "B5", v: "1234567890123456789", text: true },
  { a: "A6", v: "十八位的数字" },
  { a: "B6", v: 1.2345678901234568e17 },
  { a: "A7", v: "很长的文本（约 750 个字）" },
  { a: "B7", v: longText },
  { a: "A8", v: "格子里的换行" },
  { a: "B8", v: "第一行\n第二行\n第三行" },
  { a: "A9", v: "富文本（粗体加斜体）" },
  { a: "B9", v: "粗体一段斜体一段普通", rich: [{ s: 1, n: 4, b: true }, { s: 5, n: 4, i: true }] },
  { a: "A10", v: "公式得出的空字符串" },
  { a: "B10", f: '=""' },
  { a: "A11", v: "公式得出的文字" },
  { a: "B11", f: '="甲"&"乙"' },
  { a: "A12", v: "真" },
  { a: "B12", v: true },
  { a: "A13", v: "公式得出的假" },
  { a: "B13", f: "=1>2" },
  { a: "A14", v: "两侧有空格" },
  { a: "B14", v: "  两侧空格  ", text: true },
  { a: "A15", v: "生僻字和表情" },
  { a: "B15", v: "𠮷野家 😀 é" },
  { a: "A16", v: "网址（不是链接）" },
  { a: "B16", v: "https://example.com/a?b=1&c=2", text: true },
  { a: "A17", v: "像百分比的文本" },
  { a: "B17", v: "50%", text: true },
  { a: "A18", v: "尖括号和引号" },
  { a: "B18", v: "<b>\"x\" & 'y'</b>", text: true },
  { a: "A19", v: "数字 0" },
  { a: "B19", v: 0 },
  { a: "A20", v: "很小的数" },
  { a: "B20", v: 1.5e-10 },
];
const blanks = [
  { a: "A1", rows: [["左上", "B1"], ["A2", "B2"]] },
  { a: "D5", rows: [["D5", "E5"], ["D6", "E6"]] },
  { a: "A50", v: "第 50 行" },
  { a: "J1", v: "J1，中间隔了空列" },
];
const styled = [
  { a: "A1", v: "粗体", b: true },
  { a: "A2", v: "斜体", i: true },
  { a: "A3", v: "粗斜体", b: true, i: true },
  { a: "A4", v: "居左", ha: "left" },
  { a: "A5", v: "居中", ha: "center" },
  { a: "A6", v: "居右", ha: "right" },
  { a: "B4", v: 1234.5, ha: "left" },
  { a: "B5", v: 1234.5, ha: "center" },
  { a: "B6", v: 1234.5 },
  { a: "B7", v: "文字的常规对齐" },
  { a: "B8", v: true },
  { a: "C1", f: "=1/0" },
  { a: "A9", v: "自动换行的一段较长的文字，会在格子里折成几行", wrap: true },
  { a: "A10", v: 1234.5, nf: "#,##0.00", ha: "right", b: true },
];
const formatsBook = {
  file: "formats.xlsx",
  format: XLSX,
  active: 1,
  answer: true,
  sheets: [
    { name: "数字", state: VISIBLE, ops: numbers },
    { name: "日期", state: VISIBLE, ops: dates },
    { name: "文本", state: VISIBLE, ops: texts },
    { name: "空行空列", state: VISIBLE, ops: blanks },
    { name: "对齐样式", state: VISIBLE, ops: styled, widths: { A: 24, B: 18, C: 12 } },
  ],
};

// ---------- merges-hidden-frozen.xlsx ----------
const frozenOps = [{ a: "A1", v: "季度报表", b: true }, { a: "A2", rows: [["区域", "一月", "二月", "三月", "四月", "五月"]], b: true }];
for (let n = 0; n < 18; n += 1) frozenOps.push({ a: `A${n + 3}`, rows: [[`行 ${n + 1}`, n + 1, (n + 1) * 2, (n + 1) * 3, (n + 1) * 4, (n + 1) * 5]] });
frozenOps.push({ a: "H3", v: "H 列在空列之后" }, { a: "J20", v: "J20 在很远的地方" });
const mergesBook = {
  file: "merges-hidden-frozen.xlsx",
  format: XLSX,
  active: 1,
  answer: true,
  sheets: [
    {
      name: "合并冻结",
      state: VISIBLE,
      ops: frozenOps,
      merges: ["A1:E1", "C2:C4", "A8:B9", "D6:F6", "B12:B14"],
      hiddenRows: [5, 12, 13],
      hiddenCols: [4],
      freeze: { rows: 2, cols: 1 },
      widths: { A: 20, B: 8.43, C: 12 },
    },
    {
      name: "隐藏边缘",
      state: VISIBLE,
      ops: [{ a: "A1", rows: [["第一行（隐藏）", "x", "y"], ["A 列（隐藏）", 1, 2], ["a3", 3, 4], ["a4", 5, 6], ["最后一行（隐藏）", 7, 8]] }],
      hiddenRows: [1, 5],
      hiddenCols: [1],
      widths: { A: 14, B: 8, C: 8 },
    },
  ],
};

// ---------- formulas.xlsx ----------
const formulaOps = [
  { a: "A1", rows: [["数", "两倍", "平方", "文字", "数组×10"]], b: true },
  { a: "A2", rows: [[1], [2], [3], [4], [5], [6], [7], [8], [9], [10]] },
  { a: "B2:B11", f: "=A2*2" },
  { a: "C2:C11", f: "=A2^2" },
  { a: "D2", f: '=IF(A2>5,"大","小")&"-"&TEXT(A2,"00")' },
  { a: "E2:E4", fa: "=A2:A4*10" },
  { a: "A13", v: "合计" },
  { a: "B13", f: "=SUM(B2:B11)" },
  { a: "C13", f: "=ROUND(AVERAGE(C2:C11),2)" },
  { a: "D13", f: "=DATE(2026,12,15)", nf: "yyyy/m/d" },
  { a: "E13", f: "=B13/C13", nf: "0.00%" },
  { a: "A15", v: "跨表引用" },
  { a: "B15", f: "=数据!A1+1" },
  { a: "A16", v: "动态数组溢出" },
  { a: "B16", f2: "=SEQUENCE(4)" },
  { a: "D16", f2: "=SEQUENCE(2,3)" },
  { a: "A21", v: "外部链接（缓存的值）" },
  { a: "B21", f: "='[other-book.xlsx]Sheet1'!$A$1" },
  { a: "A22", v: "文字函数" },
  { a: "B22", f: '=UPPER("abc")&LEN("中文")&MID("工作簿",2,1)' },
  { a: "A23", v: "逻辑" },
  { a: "B23", f: "=AND(A2>0,A3>0)" },
];
const errorOps = [{ a: "A1", v: "一个值" }, { a: "A2", v: "又一个" }];
const errorCases = [
  ["#DIV/0!", "=1/0"],
  ["#N/A", "=NA()"],
  ["#REF!", "=#REF!"],
  ["#NAME?", "=NOSUCHFUNCTION(1)"],
  ["#VALUE!", '="a"+1'],
  ["#NUM!", "=SQRT(-1)"],
  ["#NULL!", "=A1 A2"],
  ["#CALC!", '=FILTER(A1:A2,A1:A2="没有这个")', true],
];
errorCases.forEach(([label, formula, dynamic], row) => errorOps.push({ a: `C${row + 1}`, v: label, text: true }, { a: `D${row + 1}`, ...(dynamic ? { f2: formula } : { f: formula }) }));
// a spill that something sits in the way of: #SPILL! (the obstacle is put first, then the formula)
errorOps.push({ a: "C10", v: "#SPILL!", text: true }, { a: "F11", v: "挡路" }, { a: "F10", f2: "=SEQUENCE(3)" });
const formulasBook = {
  file: "formulas.xlsx",
  format: XLSX,
  active: 1,
  answer: true,
  externalSource: { file: "other-book.xlsx", sheet: "Sheet1", a: "A1", v: 42 },
  sheets: [
    { name: "公式", state: VISIBLE, ops: formulaOps },
    { name: "数据", state: VISIBLE, ops: [{ a: "A1", v: 100 }, { a: "A2", v: "文字" }] },
    { name: "错误值", state: VISIBLE, ops: errorOps },
  ],
};

// ---------- scroll-long.xlsx ----------
const longRows = [["编号", "名称", "金额"]];
for (let n = 1; n <= 600; n += 1) longRows.push([n, `行 ${n}`, n * 1.5]);
const longBook = {
  file: "scroll-long.xlsx",
  format: XLSX,
  active: 1,
  answer: true,
  sheets: [{ name: "长表", state: VISIBLE, ops: [{ a: "A1", rows: longRows }, { a: "C2:C601", nf: "#,##0.00" }, { a: "A1:C1", b: true }] }],
};

// ---------- the single-purpose ones ----------
const sparseBook = {
  file: "sparse-corners.xlsx",
  format: XLSX,
  active: 1,
  answer: true,
  sheets: [{ name: "稀疏", state: VISIBLE, ops: [{ a: "A1", v: "左上角" }, { a: "XFD1048576", v: "右下角" }], noWiden: true }],
};
const date1904Book = {
  file: "date1904.xlsx",
  format: XLSX,
  date1904: true,
  active: 1,
  answer: true,
  sheets: [
    {
      name: "1904",
      state: VISIBLE,
      ops: [
        { a: "A1", rows: [["序列值", "日期", "日期时间", "时间"]], b: true },
        { a: "A2", rows: [[0], [1], [366], [45000], [45000.5], [41000.25]] },
        { a: "B2:B7", f: "=A2", nf: "yyyy/m/d" },
        { a: "C2:C7", f: "=A2", nf: "yyyy/m/d h:mm" },
        { a: "D2:D7", f: "=A2", nf: "h:mm" },
      ],
    },
  ],
};
const simpleOps = [{ a: "A1", rows: [["名称", "数量", "单价"], ["苹果", 3, 5.5], ["梨", 5, 4]], b: false }, { a: "D2:D3", f: "=B2*C2" }, { a: "A5", v: "合并", b: true }];
const macroBook = { file: "macro.xlsm", format: XLSM, active: 1, answer: true, sheets: [{ name: "宏", state: VISIBLE, ops: simpleOps }] };
const encryptedBook = { file: "encrypted.xlsx", format: XLSX, password: "gallery", active: 1, answer: false, sheets: [{ name: "加密", state: VISIBLE, ops: simpleOps }] };
const legacySheets = [
  { name: "旧版", state: VISIBLE, ops: [...simpleOps, { a: "A7", v: "日期" }, { a: "B7", v: 46371, nf: "yyyy/m/d" }], merges: ["A5:C5"] },
  { name: "旧版隐藏", state: HIDDEN, ops: [{ a: "A1", v: "隐藏的" }] },
];
const legacyBook = { file: "legacy.xls", format: XLS, active: 1, answer: true, sheets: legacySheets };
const binaryBook = { file: "binary.xlsb", format: XLSB, active: 1, answer: true, sheets: legacySheets };

/** The workbooks make-excel.ps1 builds, in order. `copies` lists the files that are copies of another, under another name. */
export const WORKBOOKS = [zhBasic, formatsBook, mergesBook, formulasBook, longBook, sparseBook, date1904Book, macroBook, encryptedBook, legacyBook, binaryBook];
export const COPIES = [
  { from: "legacy.xls", to: "legacy-renamed.xlsx", note: "an old .xls under a new name" },
  { from: "binary.xlsb", to: "binary-renamed.xlsx", note: "a binary .xlsb under a new name" },
];

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const where = process.argv.indexOf("--write");
  if (where > 0) {
    fs.writeFileSync(process.argv[where + 1], JSON.stringify({ workbooks: WORKBOOKS, copies: COPIES }), "utf8");
    console.log(`${WORKBOOKS.length} workbooks written to ${process.argv[where + 1]}`);
  }
}
