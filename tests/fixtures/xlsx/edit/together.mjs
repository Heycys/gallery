// A workbook whose cells have rules, formulas and looks at once (tests/unit/sheet-together.mjs, the scenario folderSheetTogether): sheet
// 报销, its row 2 to 6 filled: B a date; C a list that stops; D 1 to 5000, with the workbook's own words; E a list that only warns; F a rule
// nobody judges; G at most H2; H2 the sum of D, I2 SHEETS() (as Excel writes it: _xlfn.), J2 a bold formula; sheet 汇总 reads both.
import { STYLES, book, fx, inl, num, row, ws } from "../book.mjs";
import { zipBuffer } from "../zipwrite.mjs";

const rule = (attributes, f1, f2 = "") => `<dataValidation allowBlank="1" showErrorMessage="1" ${attributes}><formula1>${f1}</formula1>${f2 ? `<formula2>${f2}</formula2>` : ""}</dataValidation>`;

export const claims = () => {
  const rules = [
    rule('type="list" sqref="C2:C20"', '"交通,住宿,餐饮,其他"'),
    rule('type="decimal" error="单笔不超过 5000" sqref="D2:D20"', "1", "5000"),
    rule('type="list" errorStyle="warning" sqref="E2:E20"', '"是,否"'),
    rule('type="custom" sqref="F2:F20"', "LEN(F2)&gt;3"),
    rule('type="decimal" operator="lessThanOrEqual" sqref="G2:G20"', "$H$2"),
  ];
  const rows = ["张敏", "李强", "王芳", "赵磊", "陈静"].map((who, at) => row(at + 2, [
    inl(`A${at + 2}`, who), num(`B${at + 2}`, 46357 + at, 1), inl(`C${at + 2}`, ["交通", "住宿", "餐饮", "其他", "交通"][at]), num(`D${at + 2}`, 100 + at * 10, 4), inl(`E${at + 2}`, "是"),
    ...(at === 0 ? [fx("H2", "SUM(D2:D6)", 600), fx("I2", "_xlfn.SHEETS()", 2), fx("J2", "D2*2", 200, { style: 5 })] : []),
  ]));
  return zipBuffer(book({
    sheets: [
      { name: "报销", xml: ws([row(1, ["报销人", "日期", "类别", "金额", "已垫付", "编号", "预支", "合计", "张数", "两倍"].map((word, at) => inl(`${"ABCDEFGHIJ"[at]}1`, word, 5))), ...rows].join(""), { head: '<cols><col min="1" max="10" width="13" customWidth="1"/></cols>', tail: `<dataValidations count="${rules.length}">${rules.join("")}</dataValidations>` }) },
      { name: "汇总", xml: ws(row(1, [fx("A1", "SUM(报销!D2:D6)", 600), fx("B1", "报销!J2+1", 201)])) },
    ],
    styles: STYLES,
  }));
};
