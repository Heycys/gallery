import { REL, XML } from "./book.mjs";
import { zipBuffer } from "./zipwrite.mjs";

// Three shapes over the first columns of a workbook's first sheet, as Excel anchors them: one that goes with the cells in place and
// size, one in place alone, one with neither (what a column's width does to each: src/formats/xlsx/patch/anchors.mjs). The sheet says
// `<drawing r:id="rId1"/>` itself.
const DRAWING = "http://schemas.openxmlformats.org/drawingml/2006";
const shape = (id, name) =>
  `<xdr:sp macro="" textlink=""><xdr:nvSpPr><xdr:cNvPr id="${id}" name="${name}"/><xdr:cNvSpPr/></xdr:nvSpPr><xdr:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="1905000" cy="508000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr></xdr:sp><xdr:clientData/>`;
const place = (name, [col, off], row) => `<xdr:${name}><xdr:col>${col}</xdr:col><xdr:colOff>${off}</xdr:colOff><xdr:row>${row}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:${name}>`;
export const ANCHORS = [["sizes", ""], ["moves", ' editAs="oneCell"'], ["stays", ' editAs="absolute"']];
/** The drawing part, each shape from `from` to `to` ([column from 0, EMU into it]). */
export const drawingOf = (from = [1, 118533], to = [4, 93133]) =>
  `${XML}<xdr:wsDr xmlns:xdr="${DRAWING}/spreadsheetDrawing" xmlns:a="${DRAWING}/main">${ANCHORS.map(([name, says], at) => `<xdr:twoCellAnchor${says}>${place("from", from, 4 + at * 4)}${place("to", to, 6 + at * 4)}${shape(at + 2, name)}</xdr:twoCellAnchor>`).join("")}</xdr:wsDr>`;

/** The workbook `parts` (./book.mjs book) with that drawing over its first sheet, as a zip's bytes. */
export function withPictures(parts, drawing = drawingOf()) {
  const types = parts.map((part) => (part.name === "[Content_Types].xml" ? { ...part, data: part.data.replace("</Types>", '<Override PartName="/xl/drawings/drawing1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/></Types>') } : part));
  return zipBuffer([
    ...types,
    { name: "xl/worksheets/_rels/sheet1.xml.rels", data: `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/drawing" Target="../drawings/drawing1.xml"/></Relationships>` },
    { name: "xl/drawings/drawing1.xml", data: drawing },
  ]);
}
