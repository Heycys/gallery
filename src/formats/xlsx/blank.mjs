import { fileLanguage } from "../../shared/file-language.mjs";
import { escapeAttribute } from "./patch/cell.mjs";

// A new blank workbook (docs/folders.md "Editing a workbook", "A new workbook"): its parts, as 新建 and gallery new write them (packed by
// src/server/new-files.mjs). The least one Excel opens with nothing to say of it and closes without asking to save (tried on Excel 16),
// that has what an edit works with (./patch/): the workbook, its one sheet, its styles. Its sheet is Sheet1 in every language, as a
// Chinese Excel calls it too; what the file's language says is the font of its cells, Excel's own of a new workbook in that language, and
// where they stand in their row (a Chinese Excel: in the middle). No part names a person or a program (docProps: Excel writes its own at
// its first save), and no part's words depend on the day or the computer.

// bookParts is the same workbook with something in its sheet: a CSV's rows (src/transfer/convert/workbook.mjs).

/** The name of a new workbook's one sheet. */
export const BLANK_SHEET = "Sheet1";

const HEAD = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n";
const MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const RELATIONS = "http://schemas.openxmlformats.org/package/2006/relationships";
const OFFICE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const SHEET_ML = "application/vnd.openxmlformats-officedocument.spreadsheetml";

const FONTS = { zh: { name: "等线", charset: 134 }, en: { name: "Calibri", charset: null } };

// The styles: the sheet's own cells' formats (`looks`: [{ code (a number format, null: General), bold, wrap }]) after the default one,
// so that look n is the cell style n + 1.
function styles(language, looks = []) {
  const zh = language === "zh";
  const { name, charset } = FONTS[zh ? "zh" : "en"];
  const xf = (more, { format = 0, bold = false, wrap = false } = {}) => {
    const start = `<xf numFmtId="${format}" fontId="${bold ? 1 : 0}" fillId="0" borderId="0"${more}${format ? ' applyNumberFormat="1"' : ""}${bold ? ' applyFont="1"' : ""}`;
    return zh || wrap ? `${start} applyAlignment="1"><alignment${zh ? ' vertical="center"' : ""}${wrap ? ' wrapText="1"' : ""}/></xf>` : `${start}/>`;
  };
  const font = (bold) => `<font>${bold ? "<b/>" : ""}<sz val="11"/><name val="${name}"/><family val="2"/>${charset === null ? "" : `<charset val="${charset}"/>`}</font>`;
  // A text's format is Excel's own 49; any other is written out, from 164 on (the first of a file's own).
  const codes = [...new Set(looks.map(({ code }) => code).filter((code) => code && code !== "@"))];
  const idOf = (code) => (!code ? 0 : code === "@" ? 49 : 164 + codes.indexOf(code));
  return `${HEAD}<styleSheet xmlns="${MAIN}">`
    + (codes.length ? `<numFmts count="${codes.length}">${codes.map((code, at) => `<numFmt numFmtId="${164 + at}" formatCode="${escapeAttribute(code)}"/>`).join("")}</numFmts>` : "")
    + (looks.length ? `<fonts count="2">${font(false)}${font(true)}</fonts>` : `<fonts count="1">${font(false)}</fonts>`)
    + "<fills count=\"2\"><fill><patternFill patternType=\"none\"/></fill><fill><patternFill patternType=\"gray125\"/></fill></fills>"
    + "<borders count=\"1\"><border><left/><right/><top/><bottom/><diagonal/></border></borders>"
    + `<cellStyleXfs count="1">${xf("")}</cellStyleXfs>`
    + `<cellXfs count="${looks.length + 1}">${xf(" xfId=\"0\"")}${looks.map(({ code, bold, wrap }) => xf(" xfId=\"0\"", { format: idOf(code), bold, wrap })).join("")}</cellXfs>`
    + "<cellStyles count=\"1\"><cellStyle name=\"Normal\" xfId=\"0\" builtinId=\"0\"/></cellStyles>"
    + "</styleSheet>";
}

/** The parts of a new blank workbook, in the order they are packed: [{ name, data }], the same ones each time in one `language` ("zh", "en"). */
export const blankParts = (language = fileLanguage()) => bookParts({}, language);

/**
 * The parts of a workbook of one sheet `name`: `sheet` what its part holds between its root's tags (a string, or a Buffer of a large
 * one), `looks` its cells' styles (styles above), `view` whether `sheet` says how it is seen (a pane frozen), which wants the
 * workbook's window said too.
 */
export function bookParts({ name = BLANK_SHEET, sheet = "<sheetData/>", looks = [], view = false }, language = fileLanguage()) {
  const open = `${HEAD}<worksheet xmlns="${MAIN}" xmlns:r="${OFFICE}">`;
  return [
    {
      name: "[Content_Types].xml",
      data: `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">`
        + "<Default Extension=\"rels\" ContentType=\"application/vnd.openxmlformats-package.relationships+xml\"/><Default Extension=\"xml\" ContentType=\"application/xml\"/>"
        + `<Override PartName="/xl/workbook.xml" ContentType="${SHEET_ML}.sheet.main+xml"/>`
        + `<Override PartName="/xl/worksheets/sheet1.xml" ContentType="${SHEET_ML}.worksheet+xml"/>`
        + `<Override PartName="/xl/styles.xml" ContentType="${SHEET_ML}.styles+xml"/></Types>`,
    },
    { name: "_rels/.rels", data: `${HEAD}<Relationships xmlns="${RELATIONS}"><Relationship Id="rId1" Type="${OFFICE}/officeDocument" Target="xl/workbook.xml"/></Relationships>` },
    { name: "xl/workbook.xml", data: `${HEAD}<workbook xmlns="${MAIN}" xmlns:r="${OFFICE}">${view ? "<bookViews><workbookView/></bookViews>" : ""}<sheets><sheet name="${escapeAttribute(name)}" sheetId="1" r:id="rId1"/></sheets></workbook>` },
    { name: "xl/_rels/workbook.xml.rels", data: `${HEAD}<Relationships xmlns="${RELATIONS}"><Relationship Id="rId1" Type="${OFFICE}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${OFFICE}/styles" Target="styles.xml"/></Relationships>` },
    { name: "xl/worksheets/sheet1.xml", data: typeof sheet === "string" ? `${open}${sheet}</worksheet>` : Buffer.concat([Buffer.from(open), sheet, Buffer.from("</worksheet>")]) },
    { name: "xl/styles.xml", data: styles(language, looks) },
  ];
}
