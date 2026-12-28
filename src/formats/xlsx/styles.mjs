import { colorOf, colorSaid, readTheme } from "./colors.mjs";

// A workbook's styles part, what a cell's look needs of it and no more: the number formats the file defines (numFmts: an id and its
// format code), and for each cell format (cellXfs, a cell's s="n" is its index) the number format's id, the horizontal and the
// vertical alignment (null: the file says none, Excel's general and bottom), whether it wraps its words (wrapText: a cell's line
// breaks are lines only where it does, as in Excel), whether its font is bold or italic, the font's colour (`ink`) and the plain colour
// it stands on (`ground`), each as six hex digits or null; `patterned` where the fill is another than a ground of one colour. A number format is the xf's numFmtId whether or not the xf says
// applyNumberFormat (Excel itself shows it either way; a font and a fill the same). A ground is a solid fill's: a pattern's or a
// gradient's is none here (docs/folders.md "Excel workbooks", "Colours"). The borders, fonts' faces and sizes (but the first's), cell styles and
// differential formats (dxfs: a conditional format's or a table's, whose numFmt, font and fill are not a cell's) are not read.

/** How many cell formats are read (Excel's limit is 64,000; a style index past what was read is the default format). */
export const XFS_MOST = 65_000;
/** The number formats a file may define, and how long a format code may be (Excel's own is 255 characters; a longer one is General). */
const FORMATS_MOST = 10_000;
const CODE_MOST = 1024;
/** The places of a file's own list of indexed colours. */
const INDEXED_MOST = 64;
const ALIGNS = new Set(["left", "center", "right", "fill", "justify", "centerContinuous", "distributed"]);
const VALIGNS = new Set(["top", "center", "bottom", "justify", "distributed"]);
const LISTS = new Set(["numFmts", "fonts", "fills", "cellXfs", "indexedColors"]);
const on = (tag) => {
  const value = tag.get("val");
  return value === null || value === "1" || value === "true";
};
const whole = (value) => (Number.isSafeInteger(Number(value)) && Number(value) >= 0 ? Number(value) : 0);

/** The styles part `name` of package `pkg` read: { formats: [[id, code]], font: { name, size } (the first, null: not said), xfs: [{ format, bold, italic, align, valign, wrap, ink, ground, patterned? }] } (plain data). */
export async function readStyles(pkg, name) {
  const formats = [];
  const fonts = [];
  const fills = [];
  const xfs = [];
  const indexed = [];
  const at = { numFmts: false, fonts: false, fills: false, cellXfs: false, indexedColors: false, font: null, fill: null, xf: null };
  let themed = false; // whether a colour is the theme's
  const said = (tag) => {
    const color = colorSaid(tag);
    if (color !== null && !color.auto && color.theme !== null) themed = true;
    return color;
  };
  if (name) {
    await pkg.parse(name, {
      open(tag) {
        if (LISTS.has(tag.name)) {
          at[tag.name] = !tag.self;
          return;
        }
        switch (tag.name) {
          case "numFmt":
            if (at.numFmts) {
              const id = Number(tag.get("numFmtId"));
              const code = tag.get("formatCode");
              if (Number.isSafeInteger(id) && id >= 0 && code !== null && formats.length < FORMATS_MOST) formats.push([id, code.length <= CODE_MOST ? code : "General"]);
            }
            break;
          case "font":
            if (at.fonts) {
              at.font = { bold: false, italic: false, color: null };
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
          case "color":
            if (at.font) at.font.color = said(tag);
            break;
          case "fill":
            if (at.fills) {
              at.fill = { solid: false, other: false, color: null };
              if (fills.length < XFS_MOST) fills.push(at.fill);
              if (tag.self) at.fill = null;
            }
            break;
          case "patternFill":
            if (at.fill) {
              const type = tag.get("patternType");
              at.fill.solid = type === "solid";
              at.fill.other = type !== null && type !== "none" && type !== "solid";
            }
            break;
          case "gradientFill":
            if (at.fill) at.fill.other = true;
            break;
          case "fgColor":
            if (at.fill) at.fill.color = said(tag);
            break;
          case "rgbColor":
            if (at.indexedColors && indexed.length < INDEXED_MOST) indexed.push(colorOf(colorSaid(tag)));
            break;
          case "xf":
            if (at.cellXfs && xfs.length < XFS_MOST) {
              at.xf = { format: whole(tag.get("numFmtId")), font: whole(tag.get("fontId")), fill: whole(tag.get("fillId")), align: null, valign: null, wrap: false };
              xfs.push(at.xf);
              if (tag.self) at.xf = null;
            }
            break;
          // (the first font alone: what the columns' widths are counted in, ./digits.mjs)
          case "name":
          case "sz":
            if (at.font && fonts.length === 1) at.font[tag.name] ??= tag.get("val");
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
        if (LISTS.has(name)) at[name] = false;
        else if (name === "font") at.font = null;
        else if (name === "fill") at.fill = null;
        else if (name === "xf") at.xf = null;
      },
    });
  }
  const colors = { theme: themed ? await readTheme(pkg) : null, indexed: indexed.length ? indexed : null };
  const inks = fonts.map((font) => colorOf(font.color, colors));
  // A solid fill that says no colour, or the automatic one, is white. The list's first two are Excel's own (none, and a pattern of dots)
  // whatever the file writes there.
  const grounds = fills.map(({ solid, color }, at) => (!solid || at < 2 ? null : color === null || color.auto ? "ffffff" : colorOf(color, colors, "ffffff")));
  const patterned = (fill) => fill === 1 || (fill > 1 && fills[fill]?.other === true);
  return {
    formats,
    font: { name: fonts[0]?.name ?? null, size: Number(fonts[0]?.sz) || null },
    xfs: xfs.map(({ format, font, fill, align, valign, wrap }) => ({ format, bold: fonts[font]?.bold === true, italic: fonts[font]?.italic === true, align, valign, wrap, ink: inks[font] ?? null, ground: grounds[fill] ?? null, ...(patterned(fill) ? { patterned: true } : {}) })),
  };
}
