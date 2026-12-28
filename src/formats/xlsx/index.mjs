import { readRichErrors } from "./metadata.mjs";
import { readStrings } from "./strings.mjs";
import { readStyles } from "./styles.mjs";
import { readWorkbook } from "./workbook.mjs";

// The Excel workbook reader (.xlsx, .xlsm; docs/folders.md "Excel workbooks"): pure logic over a zip the caller opens (a worker of
// the server, src/server/sheet-worker.mjs, with src/transfer/zip.mjs; the command the same way), shared by both. Nothing here
// writes, follows a link, asks the network or runs anything a workbook holds (its VBA project, ActiveX, external links and data
// connections are never opened: ./package.mjs NEVER_READ).
//   ./xml.mjs      the XML as it streams (no entity but XML's own, a document type refused)
//   ./package.mjs  the package: content types, relationships, the workbook part found by them, every byte counted
//   ./workbook.mjs the sheets, their states and kinds, the active one, the date system, fullCalcOnLoad, the defined names
//   ./tables.mjs   the sheets' tables, for the formulas that say them (read only for them)
//   ./formula/     the formulas: read, their references moved, what a change touches, the ones Gallery is sure of calculated
//   ./styles.mjs   the number formats and the cell formats (alignment, bold, italic, the font's colour and the ground)
//   ./colors.mjs   a colour as the file says it (the theme's with a tint, one of the list, plain) as Excel shows it
//   ./grounds.mjs  the grounds of a sheet's blank cells, in areas
//   ./strings.mjs  the shared strings (one run of UTF-8 and where each ends), rich text and Excel's escapes
//   ./metadata.mjs the newer errors (#SPILL!, #CALC!) a cell's own value says as #VALUE!
//   ./sheet.mjs    a sheet into batches of fixed-size columns, its head, merged areas and array formulas
//   ./store.mjs    the batches held and found by row (the server's thread)
//   ./display.mjs  a cell's shown text (numfmt and what Excel adds: the built-in formats, 上午/下午, [DBNum], 1904)
//   ./sniff.mjs    what a file is before it is read (a zip, an encrypted or old OLE file, text, a web page, nothing)

export { KIND, FORMULA_DROPPED, addressOf, batchBuffers, batchBytes, columnOf, createSheetReader, lettersOf, rangeOf, readSheet } from "./sheet.mjs";
export { BookError, LimitError, NEVER_READ, openPackage, resolveTarget } from "./package.mjs";
export { createTextPool, poolBuffers, textOf } from "./strings.mjs";
export { XmlError, createXmlReader, decodeEntities } from "./xml.mjs";
export { createSheetStore, formulaOf } from "./store.mjs";
export { groundsOf } from "./grounds.mjs";
export { readTables } from "./tables.mjs";
export { oleNames, sniffOle, sniffText, sniffWorkbook } from "./sniff.mjs";

const MiB = 1024 * 1024;

/**
 * The limits a workbook is read within (docs/folders.md "Excel workbooks"): past one the read stops where it is and what was read
 * stands (a sheet shown in part, the reason said), but the file's size, which keeps it from being opened at all.
 */
export const LIMITS = Object.freeze({
  /** The largest workbook file opened (bytes). */
  FILE_MOST: 200 * MiB,
  /** The bytes a read may inflate, all its parts together (counted as they come). */
  INFLATE_MOST: 2048 * MiB,
  /** The entries a workbook's zip may have. */
  ENTRIES_MOST: 100_000,
  /** The cells of one sheet kept (21 bytes each, besides their texts and formulas): every row of a sheet, twelve columns of it. */
  CELLS_MOST: 12 * 1_048_576,
  /**
   * The bytes one sheet's cells are kept in, their texts, formulas and hidden rows counted with them (./sheet.mjs batchBytes, what
   * the store holds): three quarters of HELD_BYTES, so that one sheet at every limit, its merged areas (MERGES_MOST, 16 bytes each)
   * and the index of rows out of order (UNORDERED_MOST, 10 bytes a cell) with it, is within what the server's thread holds of
   * every workbook. A million rows of twelve columns, a formula and a text in each row, are 273 MiB of it.
   */
  BYTES_MOST: 288 * MiB,
  /** The shared strings kept: their UTF-8 bytes, and how many. */
  STRINGS_BYTES: 256 * MiB,
  STRINGS_COUNT: 8_000_000,
  /** The bytes of the texts in a sheet's own cells kept (inline text, a formula's text result, errors). */
  TEXTS_MOST: 256 * MiB,
  /** The bytes of a sheet's formulas' texts kept. */
  FORMULAS_MOST: 64 * MiB,
  /** The merged areas of a sheet kept. */
  MERGES_MOST: 1_000_000,
  /**
   * The areas of one ground kept of a sheet's blank cells (./grounds.mjs: 20 bytes each, 10 MB, besides BYTES_MOST: a sheet that opened
   * whole without them opens whole with them); each row of a striped sheet's blank cells is one.
   */
  GROUNDS_MOST: 500_000,
  /** The cells kept of a sheet whose rows are written out of order (put in order on the server's thread: about 60 ms of them). */
  UNORDERED_MOST: 500_000,
  /** How long a sheet may take to read (ms), and a workbook's catalog (its sheets, styles and shared strings). */
  SHEET_TIME: 30_000,
  BOOK_TIME: 20_000,
  /**
   * What is edited (docs/folders.md "Editing a workbook"): the largest file (bytes: the xlsx row's `limits.edit`), the XML of the
   * sheets one change touches together, and how long a worker may take over a job of an edit's (ms).
   */
  EDIT_FILE: 50 * MiB,
  EDIT_SHEETS: 100 * MiB,
  EDIT_TIME: 60_000,
  /** How long a worker may take to start, besides. */
  START_TIME: 3_000,
  /** A worker's heap (MB). */
  HEAP_OLD: 512,
  HEAP_YOUNG: 64,
  /** The bytes the server's thread holds of every open workbook's cells together. */
  HELD_BYTES: 384 * MiB,
  /** A workbook no page has open is let go after this (ms). */
  IDLE: 5 * 60_000,
  /** The workers reading at once. */
  WORKERS: 2,
  /** A batch's cells, and the time after which a batch goes even if smaller (ms). */
  BATCH_CELLS: 65_536,
  BATCH_MS: 100,
});

// The environment's name of a limit: GALLERY_SHEET_<NAME>, but the bytes held (GALLERY_SHEET_BYTES) and the times (…_TIME).
const ENV_NAME = (key) => (key === "HELD_BYTES" ? "GALLERY_SHEET_BYTES" : key === "SHEET_TIME" ? "GALLERY_SHEET_TIME" : `GALLERY_SHEET_${key}`);

/**
 * The limits with what `env` (an object of environment variables) makes smaller: a test's (a value is never made larger). A
 * sheet's bytes are never more than three quarters of the bytes held (a smaller HELD_BYTES makes BYTES_MOST smaller with it).
 */
export function limitsOf(env = {}) {
  const out = { ...LIMITS };
  for (const key of Object.keys(LIMITS)) {
    const raw = env?.[ENV_NAME(key)];
    if (raw === undefined || raw === "") continue;
    const value = Number(raw);
    if (Number.isFinite(value) && value > 0) out[key] = Math.min(LIMITS[key], Math.floor(value));
  }
  out.BYTES_MOST = Math.min(out.BYTES_MOST, Math.floor((out.HELD_BYTES * 3) / 4));
  return Object.freeze(out);
}

/**
 * A workbook's catalog read from package `pkg` (./package.mjs): { macro (a macro-enabled workbook), sheets ([{ name, sheetId,
 * state, kind, part, size }] in the workbook's order), activeTab, date1904, fullCalc, calc, structure, names (./workbook.mjs), styles (./styles.mjs), strings ({ bytes,
 * ends, count, truncated }), errors ([[vm, text]]: the newer errors, for readSheet) }. Throws BookError ("xlsb", "not-a-workbook", "corrupt") or the budget's errors.
 */
export async function readBook(pkg, limits = LIMITS) {
  const main = await pkg.mainPart();
  const book = await readWorkbook(pkg, main.name);
  const styles = await readStyles(pkg, book.styles);
  const strings = await readStrings(pkg, book.strings, limits);
  const errors = await readRichErrors(pkg, book);
  return { macro: main.macro, sheets: book.sheets, activeTab: book.activeTab, date1904: book.date1904, fullCalc: book.fullCalc, calc: book.calc, structure: book.structure, names: book.names, styles, strings, errors };
}
