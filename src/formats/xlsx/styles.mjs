// A workbook's styles part, what a cell's look needs of it and no more: the number formats the file defines (numFmts: an id and its
// format code), and for each cell format (cellXfs, a cell's s="n" is its index) the number format's id, the horizontal and the
// vertical alignment (null: the file says none, Excel's general and bottom), whether it wraps its words (wrapText: a cell's line
// breaks are lines only where it does, as in Excel) and whether its font is bold or italic. A number format is the xf's numFmtId whether or not the xf says applyNumberFormat (Excel
// itself shows it either way). The fills, borders, fonts' faces and sizes, cell styles and differential formats (dxfs: a
// conditional format's, whose numFmt and font are not a cell's) are not read.

/** How many cell formats are read (Excel's limit is 64,000; a style index past what was read is the default format). */
export const XFS_MOST = 65_000;
/** The number formats a file may define, and how long a format code may be (Excel's own is 255 characters; a longer one is General). */
const FORMATS_MOST = 10_000;
const CODE_MOST = 1024;
const ALIGNS = new Set(["left", "center", "right", "fill", "justify", "centerContinuous", "distributed"]);
const VALIGNS = new Set(["top", "center", "bottom", "justify", "distributed"]);
const on = (tag) => {
  const value = tag.get("val");
  return value === null || value === "1" || value === "true";
};

/** The styles part `name` of package `pkg` read: { formats: [[id, code]], xfs: [{ format, bold, italic, align, valign, wrap }] } (plain data). */
export async function readStyles(pkg, name) {
  const formats = [];
  const fonts = [];
  const xfs = [];
  const at = { numFmts: false, fonts: false, cellXfs: false, font: null, xf: null };
  if (name) {
    await pkg.parse(name, {
      open(tag) {
        switch (tag.name) {
          case "numFmts":
          case "fonts":
          case "cellXfs":
            at[tag.name] = !tag.self;
            break;
          case "numFmt":
            if (at.numFmts) {
              const id = Number(tag.get("numFmtId"));
              const code = tag.get("formatCode");
              if (Number.isSafeInteger(id) && id >= 0 && code !== null && formats.length < FORMATS_MOST) formats.push([id, code.length <= CODE_MOST ? code : "General"]);
            }
            break;
          case "font":
            if (at.fonts) {
              at.font = { bold: false, italic: false };
              if (fonts.length < XFS_MOST) fonts.push(at.font);
              if (tag.self) at.font = null;
            }
            break;
          case "b":
            if (at.font) at.font.bold = on(tag);
            break;
          case "i":
            if (at.font) at.font.italic = on(tag);
            break;
          case "xf":
            if (at.cellXfs && xfs.length < XFS_MOST) {
              const format = Number(tag.get("numFmtId"));
              const font = Number(tag.get("fontId"));
              at.xf = { format: Number.isSafeInteger(format) && format >= 0 ? format : 0, font: Number.isSafeInteger(font) && font >= 0 ? font : 0, align: null, valign: null, wrap: false };
              xfs.push(at.xf);
              if (tag.self) at.xf = null;
            }
            break;
          case "alignment":
            if (at.xf) {
              const horizontal = tag.get("horizontal");
              at.xf.align = ALIGNS.has(horizontal) ? horizontal : null;
              const vertical = tag.get("vertical");
              at.xf.valign = VALIGNS.has(vertical) ? vertical : null;
              const wrap = tag.get("wrapText");
              at.xf.wrap = wrap === "1" || wrap === "true";
            }
            break;
          default:
        }
      },
      close(name) {
        if (name === "numFmts" || name === "fonts" || name === "cellXfs") at[name] = false;
        else if (name === "font") at.font = null;
        else if (name === "xf") at.xf = null;
      },
    });
  }
  return {
    formats,
    xfs: xfs.map(({ format, font, align, valign, wrap }) => ({ format, bold: fonts[font]?.bold === true, italic: fonts[font]?.italic === true, align, valign, wrap })),
  };
}
