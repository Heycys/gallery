// How wide the widest digit of a font is, in px on a screen of 96 to the inch: what a workbook's widths of columns are counted in
// (src/shared/column-widths.mjs). Excel counts by the first font of the workbook's styles, whatever style is said to be the normal one
// (asked of it), at the size of the screen it is on; nothing here can measure a font, and the one the file names may not be on this
// machine, so the widths of the fonts workbooks come with are written down: measured with Windows' own GDI, whose numbers are Excel's
// (tried on 37 fonts and sizes), at every height from 6 to 48 px. A digit's share of the font's height says all of them but a few that a
// font draws by hand at small sizes.
// A font not known here is counted as Calibri, one with a Chinese, Japanese or Korean name as 宋体: what Windows puts in its place.

const HALF = 0.505;
const SHARES = new Map(Object.entries({
  calibri: HALF, "calibri light": HALF, carlito: HALF, "aptos narrow": HALF, aptos: 0.5555, arial: 0.5555, helvetica: 0.5555, "helvetica neue": 0.5555, "liberation sans": 0.5555, "arial narrow": 0.4562, "times new roman": HALF, "liberation serif": HALF, times: HALF,
  verdana: 0.6365, tahoma: 0.5455, "segoe ui": 0.5385, cambria: 0.554, candara: 0.5517, corbel: 0.5247, constantia: 0.5455, consolas: 0.5495, "courier new": 0.6, georgia: 0.614, "trebuchet ms": 0.5247, "century gothic": 0.5555,
  garamond: 0.4692, "book antiqua": HALF, "franklin gothic book": 0.5862, "gill sans mt": HALF, sylfaen: HALF, simsun: HALF, nsimsun: HALF, simhei: HALF, fangsong: HALF, kaiti: HALF, mingliu: HALF, pmingliu: HALF, "ms gothic": HALF, "ms pgothic": HALF, "ms mincho": HALF, "ms pmincho": HALF, gulim: HALF, dotum: HALF, batang: HALF,
  等线: 0.5275, dengxian: 0.5275, "等线 light": 0.5152, "dengxian light": 0.5152, 微软雅黑: 0.5862, "microsoft yahei": 0.5862, "microsoft yahei ui": 0.5862, "微软雅黑 light": 0.5735, "microsoft yahei light": 0.5735,
  华文细黑: 0.554, stxihei: 0.554, 华文中宋: 0.6199, stzhongsong: 0.6199, 华文宋体: 0.4692, stsong: 0.4692, 华文楷体: 0.4692, stkaiti: 0.4692, "microsoft jhenghei": 0.58, 微軟正黑體: 0.58,
  "yu gothic": 0.5555, 游ゴシック: 0.5555, "malgun gothic": 0.5507, "맑은 고딕": 0.5507,
}));
// px of height → px of the widest digit, where the share says another.
const DRAWN = new Map(Object.entries({
  calibri: { 15: 7 }, "aptos narrow": { 15: 7 }, carlito: { 15: 7 },
  "times new roman": { 13: 6, 15: 7, 19: 9, 23: 11, 25: 12, 29: 14 },
  verdana: { 9: 7, 10: 7 },
  georgia: { 11: 8, 12: 8, 13: 9 },
}));
const EASTERN = /[\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff]/;

/** px of the widest digit of `font` ({ name, size } in points, as a workbook's styles say its first; what it does not say as Excel's own: 11, Calibri). */
export function digitOf(font) {
  const size = font?.size > 0 && font.size < 410 ? font.size : 11;
  const said = String(font?.name ?? "").normalize("NFKC").trim().toLowerCase();
  const name = said && !SHARES.has(said) && EASTERN.test(said) ? null : SHARES.has(said) ? said : "calibri";
  const height = Math.max(1, Math.round((size * 96) / 72));
  return DRAWN.get(name)?.[height] ?? Math.max(1, Math.round(height * (name === null ? HALF : SHARES.get(name))));
}
