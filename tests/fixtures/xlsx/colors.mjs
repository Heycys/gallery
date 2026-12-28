import { MAIN, REL, XML, book, inl, num, row, ws } from "./book.mjs";

// Workbooks whose cells have colours (docs/folders.md "Excel workbooks", "Colours"), and what Excel 16 answers of the ways a file says one.

/** The Office theme of 2013 to 2022 (a theme part: src/formats/xlsx/colors.mjs readTheme), as Excel writes it. */
export const OFFICE_THEME = `${XML}<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Office Theme"><a:themeElements><a:clrScheme name="Office"><a:dk1><a:sysClr val="windowText" lastClr="000000"/></a:dk1><a:lt1><a:sysClr val="window" lastClr="FFFFFF"/></a:lt1>${
  [["dk2", "44546A"], ["lt2", "E7E6E6"], ["accent1", "4472C4"], ["accent2", "ED7D31"], ["accent3", "A5A5A5"], ["accent4", "FFC000"], ["accent5", "5B9BD5"], ["accent6", "70AD47"], ["hlink", "0563C1"], ["folHlink", "954F72"]].map(([name, hex]) => `<a:${name}><a:srgbClr val="${hex}"/></a:${name}>`).join("")
}</a:clrScheme><a:fontScheme name="Office"><a:majorFont><a:latin typeface="Calibri Light"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont><a:minorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont></a:fontScheme><a:fmtScheme name="Office">${
  '<a:fillStyleLst>' + '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>'.repeat(3) + '</a:fillStyleLst><a:lnStyleLst>' + [6350, 12700, 19050].map((w) => `<a:ln w="${w}"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln>`).join("") + '</a:lnStyleLst><a:effectStyleLst>' + '<a:effectStyle><a:effectLst/></a:effectStyle>'.repeat(3) + '</a:effectStyleLst><a:bgFillStyleLst>' + '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>'.repeat(3) + '</a:bgFillStyleLst>'
}</a:fmtScheme></a:themeElements></a:theme>`;
/** The files a theme part adds to book()'s. */
export const withTheme = (xml = OFFICE_THEME) => ({
  extraFiles: [{ name: "xl/theme/theme1.xml", data: xml }],
  extraTypes: '<Override PartName="/xl/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>',
  extraRels: `<Relationship Id="rIdT" Type="${REL}/theme" Target="theme/theme1.xml"/>`,
});

/** The tints Excel's own palette offers, none first. */
export const TINTS = [0, 0.7999816888943144, 0.5999938962981048, 0.3999755851924192, -0.249977111117893, -0.499984740745262];
/** What Excel's Interior.Color and Font.Color say of theme="n" with each of TINTS (a line a theme colour): of a file with no theme part, and of OFFICE_THEME. */
export const EXCEL_SAYS = {
  none: `ffffff ffffff ffffff ffffff bfbfbf 808080
000000 cccccc 999999 666666 000000 000000
e8e8e8 fafafa f5f5f5 f0f0f0 adadad 747474
0e2841 b8d3ef 70a8e0 2d7dce 0b1d2f 061320
156082 c0e6f5 83cceb 44b3e1 104861 0b3040
e97132 fbe2d5 f7c7ac f1a983 be5014 7e350e
196b24 c1f0c8 83e28e 47d359 12501a 0d3512
0f9ed5 caedfb 94dcf8 61cbf3 0c769e 074f69
a02b93 f2ceef e49edd d86dcd 782170 51154a
4ea72e daf2d0 b5e6a2 8ed973 3c7d22 275317
467886 d7e6ea aeccd5 86b3bf 345a65 233c43
96607d ebdee4 d6becb c19db0 71485e 4b303f`,
  office: `ffffff ffffff ffffff ffffff bfbfbf 808080
000000 cccccc 999999 666666 000000 000000
e7e6e6 fafafa f4f4f4 f0f0f0 aeaaaa 757171
44546a d6dce4 acb9ca 8497b0 333f4f 222b35
4472c4 d9e1f2 b4c6e7 8ea9db 305496 203764
ed7d31 fce4d6 f8cbad f4b084 c65911 833c0c
a5a5a5 ededed dbdbdb c9c9c9 7b7b7b 525252
ffc000 fff2cc ffe699 ffd966 bf8f00 806000
5b9bd5 ddebf7 bdd7ee 9bc2e6 2f75b5 1f4e78
70ad47 e2efda c6e0b4 a9d08e 548235 375623
0563c1 c1dffd 85c0fc 46a0fb 03498f 023160
954f72 ebdae2 d8b4c6 c58faa 703a55 492738`,
};
/** Other ways a colour is written (an <fgColor>'s or a <color>'s attributes): [them, the ground, the words' colour (null: automatic)] as Excel says. */
export const OTHER_WAYS = [
  ['rgb="FFFFFF00"', "ffff00", "ffff00"],
  ['rgb="00FFFF00"', "ffff00", "ffff00"],
  ['rgb="ff92d050"', "92d050", "92d050"],
  ['rgb="FF336699" tint="0.5"', "8cb3d9", "8cb3d9"],
  ['rgb="FF00FF00" theme="1"', "000000", "000000"],
  ['auto="1"', "ffffff", null],
  ['indexed="5"', "ffff00", "ffff00"],
  ['indexed="13"', "ffff00", "ffff00"],
  ['indexed="17"', "008000", "008000"],
  ['indexed="22"', "c0c0c0", "c0c0c0"],
  ['indexed="43"', "ffff99", "ffff99"],
  ['indexed="55"', "969696", "969696"],
  ['indexed="64"', "ffffff", "000000"],
  ['indexed="65"', "ffffff", "ffffff"],
];

/** A <patternFill> of one colour (an <fgColor>'s attributes; "": the element without one). */
export const solid = (attrs) => (attrs === "" ? '<patternFill patternType="solid"/>' : `<patternFill patternType="solid"><fgColor ${attrs}/><bgColor indexed="64"/></patternFill>`);
/**
 * A styles part: cell format 0 the default, then one of each of `formats` ({ ground: an <fgColor>'s attributes, or `fill`: a <fill>'s inside; ink: a <color>'s;
 * bold; number: a format's id }), in their order; `codes` [[id, code]], `indexed` the file's own list of colours.
 */
export function stylesOf(formats, { codes = [], indexed = null, applied = true } = {}) {
  const fills = ['<patternFill patternType="none"/>', '<patternFill patternType="gray125"/>', ...formats.map(({ ground, fill }) => fill ?? (ground === undefined ? '<patternFill patternType="none"/>' : solid(ground)))];
  const fonts = ["", ...formats.map(({ ink, bold }) => `${bold ? "<b/>" : ""}<sz val="11"/>${ink === undefined ? "" : `<color ${ink}/>`}`)];
  return `${XML}<styleSheet xmlns="${MAIN}">${codes.length ? `<numFmts count="${codes.length}">${codes.map(([id, code]) => `<numFmt numFmtId="${id}" formatCode="${code}"/>`).join("")}</numFmts>` : ""}` +
    `<fonts count="${fonts.length}">${fonts.map((inside) => `<font>${inside || '<sz val="11"/>'}<name val="Calibri"/></font>`).join("")}</fonts><fills count="${fills.length}">${fills.map((inside) => `<fill>${inside}</fill>`).join("")}</fills>` +
    '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
    `<cellXfs count="${formats.length + 1}"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>${formats.map(({ number = 0 }, at) => `<xf numFmtId="${number}" fontId="${at + 1}" fillId="${at + 2}" borderId="0" xfId="0"${applied ? ' applyFont="1" applyFill="1" applyNumberFormat="1"' : ' applyFont="0" applyFill="0"'}/>`).join("")}</cellXfs>` +
    `<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>${indexed ? `<colors><indexedColors>${indexed.map((hex) => `<rgbColor rgb="00${hex}"/>`).join("")}</indexedColors></colors>` : ""}</styleSheet>`;
}

const blank = (ref, style) => `<c r="${ref}" s="${style}"/>`;
/** The numbers of BUDGET's cell formats. */
export const BUDGET = Object.freeze({ title: 1, head: 2, input: 3, strong: 4, line: 5, column: 6, note: 7, red: 8, losses: 9, white: 10, orange: 11 });
/**
 * A budget as people make one ("预算"): a title on a dark ground over A1:F1, a header on a pale one, what is to be filled in on yellow with nothing in it
 * (C3:D5, and A12:D20 past every word, row 15 of them hidden), a whole row (7) and a whole column (H) on a colour, a merged area with
 * nothing in it (B9:D10), its first two rows and first column frozen, white cells far below (A40:F40), red words, a loss red by its number format, and a gradient, no ground here (F9).
 */
export function budget({ theme = true } = {}) {
  const styles = stylesOf([
    { ground: 'theme="4" tint="-0.499984740745262"', ink: 'theme="0"', bold: true },
    { ground: 'theme="4" tint="0.7999816888943144"', bold: true },
    { ground: 'rgb="FFFFF2CC"' },
    { ground: 'rgb="FFFFFF00"' },
    { ground: 'theme="0" tint="-0.249977111117893"' },
    { ground: 'theme="9" tint="0.7999816888943144"' },
    { ink: 'theme="1" tint="0.3999755851924192"' },
    { ink: 'rgb="FFFF0000"' },
    { number: 170 },
    { ground: 'theme="0"' },
    { ground: 'theme="5"' },
    { fill: '<gradientFill degree="90"><stop position="0"><color rgb="FFFF0000"/></stop><stop position="1"><color rgb="FF00FF00"/></stop></gradientFill>' },
  ], { codes: [[170, "#,##0;[Red]-#,##0"]] });
  const s = BUDGET;
  const rows = [
    row(1, [inl("A1", "2027 年预算", s.title), ...["B1", "C1", "D1", "E1", "F1"].map((ref) => blank(ref, s.title))]),
    row(2, ["项目", "上年", "一季度", "二季度", "合计", "备注"].map((text, at) => inl(`${"ABCDEF"[at]}2`, text, s.head))),
    ...[["差旅", 1200], ["培训", 800], ["设备", 4500]].map(([text, last], at) => row(at + 3, [inl(`A${at + 3}`, text), num(`B${at + 3}`, last), blank(`C${at + 3}`, s.input), at === 1 ? num("D4", 300, s.input) : blank(`D${at + 3}`, s.input), num(`E${at + 3}`, -last, s.losses), inl(`F${at + 3}`, at === 2 ? "超了" : "正常", at === 2 ? s.red : s.note)])),
    row(6, [inl("A6", "必填", s.strong), blank("H6", 0)]),
    row(7, [inl("A7", "小计", s.line), num("B7", 6500, s.line), blank("D7", 0)], ` s="${s.line}" customFormat="1"`),
    row(8, [inl("A8", "行的样式没有声明")], ` s="${s.line}"`),
    row(9, [blank("B9", s.orange), blank("C9", s.orange), blank("D9", s.orange), blank("F9", 12)]),
    row(10, [blank("B10", s.orange), blank("C10", s.orange), blank("D10", s.orange)]),
    ...Array.from({ length: 9 }, (_, at) => row(at + 12, ["A", "B", "C", "D"].map((col) => blank(`${col}${at + 12}`, s.input)), at === 3 ? ' hidden="1"' : "")),
    row(40, ["A", "B", "C", "D", "E", "F"].map((col) => blank(`${col}40`, s.white))),
  ];
  const xml = ws(rows.join(""), { head: `<sheetViews><sheetView workbookViewId="0"><pane xSplit="1" ySplit="2" topLeftCell="B3" activePane="bottomRight" state="frozen"/></sheetView></sheetViews><cols><col min="1" max="1" width="18" customWidth="1"/><col min="8" max="8" width="12" style="${s.column}" customWidth="1"/></cols>`, tail: '<mergeCells count="2"><mergeCell ref="A1:F1"/><mergeCell ref="B9:D10"/></mergeCells>' });
  return book({ sheets: [{ name: "预算", xml }], styles, ...(theme ? withTheme() : {}) });
}
