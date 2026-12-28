// Builders for the xlsx corpus's synthetic samples: the parts of a workbook (content types, relationships, workbook, styles, shared
// strings, sheets) as strings, put together by book(). Each sample of index.mjs says in a few lines what is odd about its workbook.
// Nothing here is read by the product.
export const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
export const MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
export const MAIN_STRICT = "http://purl.oclc.org/ooxml/spreadsheetml/main";
export const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
export const REL_STRICT = "http://purl.oclc.org/ooxml/officeDocument/relationships";
export const PKG_REL = "http://schemas.openxmlformats.org/package/2006/relationships";
export const TYPES = "http://schemas.openxmlformats.org/package/2006/content-types";
const OFFICE = "application/vnd.openxmlformats-officedocument.spreadsheetml";
export const CT = Object.freeze({
  workbook: `${OFFICE}.sheet.main+xml`,
  macroWorkbook: "application/vnd.ms-excel.sheet.macroEnabled.main+xml",
  binaryWorkbook: "application/vnd.ms-excel.sheet.binary.macroEnabled.main",
  worksheet: `${OFFICE}.worksheet+xml`,
  chartsheet: `${OFFICE}.chartsheet+xml`,
  dialogsheet: `${OFFICE}.dialogsheet+xml`,
  styles: `${OFFICE}.styles+xml`,
  strings: `${OFFICE}.sharedStrings+xml`,
  externalLink: `${OFFICE}.externalLink+xml`,
  vba: "application/vnd.ms-office.vbaProject",
  core: "application/vnd.openxmlformats-package.core-properties+xml",
});

export const esc = (text) => String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// ---------- cells ----------
const attrs = (ref, style, type) => ` r="${ref}"${style ? ` s="${style}"` : ""}${type ? ` t="${type}"` : ""}`;
/** A number cell (the text of the number as the file writes it). */
export const num = (ref, value, style) => `<c${attrs(ref, style)}><v>${value}</v></c>`;
/** A cell of the shared string `index`. */
export const sst = (ref, index, style) => `<c${attrs(ref, style, "s")}><v>${index}</v></c>`;
/** A cell with its text in the cell (inlineStr). */
export const inl = (ref, text, style) => `<c${attrs(ref, style, "inlineStr")}><is><t xml:space="preserve">${esc(text)}</t></is></c>`;
/** A formula cell: its formula and the cached result (null: the file has no `<v>`). */
export const fx = (ref, formula, cached, { style = 0, type = "" } = {}) => `<c${attrs(ref, style, type)}><f>${esc(formula)}</f>${cached === null ? "" : `<v>${esc(cached)}</v>`}</c>`;
export const row = (ref, cells, extra = "") => `<row r="${ref}"${extra}>${cells.join("")}</row>`;
/** A worksheet. */
export const ws = (rows, { head = "", tail = "" } = {}) => `${XML}<worksheet xmlns="${MAIN}" xmlns:r="${REL}">${head}<sheetData>${rows}</sheetData>${tail}</worksheet>`;
/** A shared string table of `items` (plain texts, or ready `<si>` bodies: { raw }). */
export const stringTable = (items, { count = items.length } = {}) =>
  `${XML}<sst xmlns="${MAIN}" count="${count}" uniqueCount="${items.length}">${items.map((item) => `<si>${typeof item === "string" ? `<t xml:space="preserve">${esc(item)}</t>` : item.raw}</si>`).join("")}</sst>`;

/**
 * The styles of the samples: cellXfs 0 General, 1 numFmt 14 (a date), 2 numFmt 9 (0%), 3 a Chinese date ([$-804]yyyy"年"m"月"d"日"),
 * 4 numFmt 4 (#,##0.00), 5 bold, 6 text (@, 49), 7 00000, 8 numFmt 22 (date and time), 9 centered, 10 right-aligned italic.
 */
export const STYLES = `${XML}<styleSheet xmlns="${MAIN}"><numFmts count="2"><numFmt numFmtId="164" formatCode="[$-804]yyyy&quot;年&quot;m&quot;月&quot;d&quot;日&quot;"/><numFmt numFmtId="165" formatCode="00000"/></numFmts>` +
  '<fonts count="3"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font><font><i/><sz val="11"/><name val="Calibri"/></font></fonts>' +
  '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
  '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="11">' +
  '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
  '<xf numFmtId="14" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
  '<xf numFmtId="9" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
  '<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
  '<xf numFmtId="4" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
  '<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>' +
  '<xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
  '<xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
  '<xf numFmtId="22" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
  '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment horizontal="center"/></xf>' +
  '<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="right"/></xf>' +
  '</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';

const coreXml = (creator) => `${XML}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:creator>${creator}</dc:creator><cp:lastModifiedBy>${creator}</cp:lastModifiedBy><dcterms:created xsi:type="dcterms:W3CDTF">2026-12-15T00:00:00Z</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">2026-12-15T00:00:00Z</dcterms:modified></cp:coreProperties>`;

/**
 * The files of a workbook: { sheets: [{ name, xml, state?, kind? ("worksheet" or "chartsheet" or "dialogsheet") }], strings (xml of
 * the shared string table, or null), styles (xml, or null), date1904, calc (the attributes of <calcPr>, or ""), activeTab,
 * mainType, strict, workbookPr (more attributes), extraFiles, extraTypes (more <Override>s), extraRels (more workbook
 * relationships), bookExtra (more children of <workbook>), rootRels (the package's own relationships, replaced) }.
 */
/** The parts of a workbook ([{ name, data }]) with a password to modify it: a program without it may only look (Gallery edits none of it). */
export const modifyPassword = (parts) => parts.map((part) => (part.name === "xl/workbook.xml" ? { ...part, data: String(part.data).replace(/<workbookPr\b/, '<fileSharing userName="财务" reservationPassword="CF7A"/>$&') } : part));
export function book({ sheets, strings = null, styles = STYLES, date1904 = false, calc = "", activeTab = 0, mainType = CT.workbook, strict = false, workbookPr = "", extraFiles = [], extraTypes = "", extraRels = "", bookExtra = "", rootRels = null, creator = "Gallery" }) {
  const main = strict ? MAIN_STRICT : MAIN;
  const rel = strict ? REL_STRICT : REL;
  const folder = { worksheet: "worksheets", chartsheet: "chartsheets", dialogsheet: "dialogsheets" };
  const part = (sheet, at) => `xl/${folder[sheet.kind ?? "worksheet"]}/sheet${at + 1}.xml`;
  const types =
    `${XML}<Types xmlns="${TYPES}"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>` +
    `<Override PartName="/xl/workbook.xml" ContentType="${mainType}"/>` +
    sheets.map((sheet, at) => `<Override PartName="/${part(sheet, at)}" ContentType="${CT[sheet.kind ?? "worksheet"]}"/>`).join("") +
    (styles ? `<Override PartName="/xl/styles.xml" ContentType="${CT.styles}"/>` : "") +
    (strings ? `<Override PartName="/xl/sharedStrings.xml" ContentType="${CT.strings}"/>` : "") +
    `<Override PartName="/docProps/core.xml" ContentType="${CT.core}"/>${extraTypes}</Types>`;
  const root =
    rootRels ??
    `${XML}<Relationships xmlns="${PKG_REL}"><Relationship Id="rId1" Type="${rel}/officeDocument" Target="xl/workbook.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`;
  const workbook =
    `${XML}<workbook xmlns="${main}" xmlns:r="${rel}"><workbookPr${date1904 ? ' date1904="1"' : ""}${workbookPr}/><bookViews><workbookView activeTab="${activeTab}"/></bookViews><sheets>` +
    sheets.map((sheet, at) => `<sheet name="${esc(sheet.name)}" sheetId="${at + 1}"${sheet.state ? ` state="${sheet.state}"` : ""} r:id="rId${at + 1}"/>`).join("") +
    `</sheets>${bookExtra}${calc ? `<calcPr ${calc}/>` : ""}</workbook>`;
  const kind = { worksheet: "worksheet", chartsheet: "chartsheet", dialogsheet: "dialogsheet" };
  let next = sheets.length;
  const rels =
    `${XML}<Relationships xmlns="${PKG_REL}">` +
    sheets.map((sheet, at) => `<Relationship Id="rId${at + 1}" Type="${rel}/${kind[sheet.kind ?? "worksheet"]}" Target="${part(sheet, at).slice(3)}"/>`).join("") +
    (styles ? `<Relationship Id="rId${(next += 1)}" Type="${rel}/styles" Target="styles.xml"/>` : "") +
    (strings ? `<Relationship Id="rId${(next += 1)}" Type="${rel}/sharedStrings" Target="sharedStrings.xml"/>` : "") +
    `${extraRels}</Relationships>`;
  return [
    { name: "[Content_Types].xml", data: types },
    { name: "_rels/.rels", data: root },
    { name: "xl/workbook.xml", data: workbook },
    { name: "xl/_rels/workbook.xml.rels", data: rels },
    ...sheets.map((sheet, at) => ({ name: part(sheet, at), data: sheet.xml })),
    ...(styles ? [{ name: "xl/styles.xml", data: styles }] : []),
    ...(strings ? [{ name: "xl/sharedStrings.xml", data: strings }] : []),
    { name: "docProps/core.xml", data: coreXml(creator) },
    ...extraFiles,
  ];
}
