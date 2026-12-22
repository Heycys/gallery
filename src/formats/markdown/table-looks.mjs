import { CELL_ALIGN_CLASSES, CELL_BOLD_CLASS, CELL_VALIGN_CLASSES } from "../../shared/components/table.mjs";
import { COLOR_NAMES } from "../../shared/colors.mjs";
import { SPAN } from "../../shared/media.mjs";
import { WIDE } from "../../shared/table-across.mjs";
import { tileSlots, widthHolder } from "../../shared/table-slots.mjs";
import { validCrop } from "../../shared/markdown-picture.mjs";

// What a Markdown file's tables have on the page that GFM cannot say (md-blocks, 2026-12-13; the user's words: 表格也是，
// 这些我希望尽可能不要阉割，和gallery尽可能一样…当然md记录不了那么多元信息，那就是统一记录到md别的地方; docs/folders.md
// "Tables' looks"): a table's column widths, its header column, its cells' colors and own looks (bold, an alignment of
// a cell's own, a vertical one), its frame's place (centred, at the right), width, height and 宽表格; and since 0.5.2
// (052-md-table-merge: the user's 表格合并关系 among what goes with the file) its merged cells and its header row switched
// off. GFM writes a table's words, its first row (always its header row there) and its columns' alignment; neither GitHub
// nor Obsidian reads any HTML that says the rest of a table without the table itself becoming HTML. So it is kept in one
// HTML comment of Gallery's own, the note, at the file's end (`<!-- gallery`, a line of JSON for each table that has any,
// `-->`): GitHub and Obsidian's reading view show none of it; the view (render.mjs) hides it as it hides any comment
// between blocks and lays each table's looks on the table it names; the writer (put.mjs) writes it again from the page's
// tables when what it says changes, and takes it away when no table has any. A table is named by its place among the
// file's tables (1 the first, in the page's order) and its first row as the file writes it (each cell's source, trimmed;
// its header row's, whether the page shows it as one or not): a table the note names whose first row is no longer that one
// (the file changed elsewhere, by an Agent or another editor) takes none of it, and the note's line for it goes at the next
// write. Every value is read against what the page itself writes (classes of the kit's, a width in pixels, a share): a
// note of anything else is no note.
// A merged cell is written as GFM has its slots: its words in the one it begins at, every other slot it covers an empty
// cell (a reader with no Gallery sees the grid, every word in it); the note says where it begins and how many rows and
// columns it covers (`merged`), and the view merges it only while each slot it covers is empty in the file (an Agent that
// wrote words there gets them shown, the merge gone at the next write). The header row switched off (`headerRow: false`):
// the file's first row is GFM's header row all the same, the view shows it as a body row. A list and a picture in a cell are
// its words (052-md-table-cells: <ul><li>…</li></ul>, ![alt](src), render.mjs and words.mjs), none of the note's.
// Since 0.5.2 (052-md-image: the user's 图片…裁剪 among what goes with the file) the note is the tables' and the pictures':
// a cropped picture's line (the images' crops, below) beside the tables'.

/** The comment's first line; the note is the last comment block of the file's top level that starts so. */
export const NOTE_HEAD = "<!-- gallery";
const NOTE = /^<!--[ \t]*gallery[ \t]*(?:\r\n|\n|\r)([\s\S]*?)(?:\r\n|\n|\r)?-->[ \t]*$/;

// The page's own names (src/editor/components/table/index.mjs: COLUMN_WIDTH, TABLE_HEIGHT, NUMBERS; formats may not import
// the editor's components).
const COLUMN_WIDTH = "--doc-column-width";
const TABLE_HEIGHT = "--doc-table-height";
const NUMBERS = "data-number-columns";
const FRAME_SIDES = ["doc-align-center", "doc-align-right"];
const HEADER_LOOK = [CELL_BOLD_CLASS, "doc-highlight-gray"];
/** Every class a cell's look may be (the page's CELL_LOOKS: a color, an alignment, a vertical one, bold). */
export const CELL_CLASSES = new Set([...COLOR_NAMES.flatMap((name) => [`doc-text-${name}`, `doc-highlight-${name}`]), ...CELL_ALIGN_CLASSES, ...CELL_VALIGN_CLASSES, CELL_BOLD_CLASS]);

// A value as the page writes it (the registry's sizes for a table: --doc-span 0.15 to 3, --doc-table-height 80 to 4000 px
// or none; a column's width from 35 to 4000 px, components/table/index.mjs validWidth).
const validSpan = (value) => typeof value === "string" && /^\d(?:\.\d{1,3})?$/.test(value) && Number(value) >= 0.15 && Number(value) <= 3;
const validHeight = (value) => typeof value === "string" && (value === "none" || (/^\d{2,4}(?:\.\d{1,2})?px$/.test(value) && parseFloat(value) >= 80 && parseFloat(value) <= 4000));
const validWidth = (value) => typeof value === "string" && /^\d{1,4}(?:\.\d{1,2})?px$/.test(value) && parseFloat(value) >= 35 && parseFloat(value) <= 4000;

const attr = (node, name) => node?.attrs?.find((entry) => entry.name === name)?.value;
const classesOf = (node) => (attr(node, "class") ?? "").split(/\s+/).filter(Boolean);
const elementsOf = (node) => (node?.childNodes ?? []).filter((child) => child.tagName);
/** A style attribute's declarations: Map name -> value (trimmed), or null when it says anything but declarations. */
const declarationsOf = (style) => {
  const out = new Map();
  for (const part of String(style ?? "").split(";")) {
    if (!part.trim()) continue;
    const at = part.indexOf(":");
    if (at < 0) return null;
    out.set(part.slice(0, at).trim(), part.slice(at + 1).trim());
  }
  return out;
};

/** A table's rows as the page's are: [{ cells: [element], head (in the thead) }], or null for none of the kind. */
function rowsOf(table) {
  const rows = [];
  for (const part of elementsOf(table)) {
    if (part.tagName !== "thead" && part.tagName !== "tbody") return null;
    for (const row of elementsOf(part)) {
      if (row.tagName !== "tr") return null;
      rows.push({ cells: elementsOf(row), head: part.tagName === "thead" });
    }
  }
  return rows;
}

// A merged cell covers at most this many rows or columns (the server's own bound, editor/source/table.mjs MAX_SPAN).
const MAX_SPAN = 1000;
/** A cell's span (`name`: rowspan or colspan) as the page writes it: 1 without the attribute, null for one that is no whole number 1 … MAX_SPAN. */
const spanOf = (cell, name) => {
  const value = attr(cell, name);
  if (value === undefined) return 1;
  return /^\s*\d{1,4}\s*$/.test(value) && Number(value) >= 1 && Number(value) <= MAX_SPAN ? Number(value) : null;
};

/**
 * A table's slots (shared/table-slots.mjs: each cell where its top left slot is, a merged one covering more): `rows` rowsOf's,
 * each cell its own ref; null where a span is none the page writes or the cells tile no rectangle (a span past the thead).
 */
function slotsOfRows(rows) {
  const spans = rows.map((row) => row.cells.map((cell) => [spanOf(cell, "rowspan"), spanOf(cell, "colspan")]));
  if (spans.some((row) => row.some(([down, across]) => down === null || across === null))) return null;
  return tileSlots(rows.map((row, r) => ({ section: row.head, cells: row.cells.map((cell, index) => ({ ref: cell, rowspan: spans[r][index][0], colspan: spans[r][index][1] })) })));
}

/**
 * The class a cell of row `r`, column alignment `align` (its first column's, GFM's delimiter row's: alignCell's, "doc-align-right" or
 * null), shows by default: the header row's bold on gray where the table has one (`headerRow`), its column's alignment.
 */
const defaultLook = (r, align, headerRow = true) => [...(r === 0 && headerRow ? HEADER_LOOK : []), ...(align ? [align] : [])];
/**
 * The cell whose alignment is its column's (what GFM's delimiter row says of the column: blocks.mjs tableLines writes it so):
 * the topmost cell of that column alone (widthHolder: the first row's where no merged cell covers it; a merged header cell
 * gives none of the columns it covers its own alignment), else the one over the column in the first row. `slots` tileSlots',
 * `cellOf(ref)` a ref's cell element.
 */
export const alignCell = (slots, c, cellOf = (ref) => ref) => cellOf(widthHolder(slots, c) ?? slots.matrix[0][c]);
// Each column's alignment class (or null): its alignCell's.
const columnAligns = (slots) => Array.from({ length: slots.columns }, (_, c) => classesOf(alignCell(slots, c)).find((name) => CELL_ALIGN_CLASSES.includes(name)) ?? null);

/**
 * The looks of a table of the engine's result beyond what GFM writes (`wrap`: its frame, parse5's node): { ok, looks }.
 * `ok` false: it holds what no Markdown table holds (a header of more rows than one, a body's
 * header cell but in the first column, cells that tile no rectangle, a class, a style or an attribute the page has no way
 * to keep): written as GFM has one, its looks gone (degrade.mjs). `looks`: null for none, else { align, span, height, wide,
 * numbers, widths, rowHeads, cells, merged, headerRow } (each only where there is one; cells: { "r,c": "+name -name" } of the
 * cell that begins at that slot, rows counted from the file's first row's 0, against the look the view gives a cell by
 * default: the header row's bold on gray, a column's alignment as its alignCell's; merged: { "r,c": [rows, columns] }
 * of each cell covering more than its slot; headerRow: false where the table has none, its first row a body row).
 */
export function tableLooks(wrap) {
  const no = { ok: false, looks: null };
  const table = elementsOf(wrap).find((child) => child.tagName === "table");
  if (!table) return { ok: true, looks: null };
  if (attr(table, "style") !== undefined || elementsOf(wrap).some((child) => child !== table)) return no;
  const rows = rowsOf(table);
  // A header row is the first row alone, in a thead; or none (switched off: every row the tbody's).
  if (!rows || rows.length === 0 || rows.slice(1).some((row) => row.head)) return no;
  const headerRow = rows[0].head;
  const slots = slotsOfRows(rows);
  if (!slots) return no;
  const looks = {};
  // Its frame: its place, width and height, 宽表格 and 识别数字列 (off).
  const frame = classesOf(wrap).filter((name) => name !== "doc-table-wrap");
  if (frame.some((name) => !FRAME_SIDES.includes(name)) || frame.length > 1) return no;
  if (frame.length) looks.align = frame[0].slice("doc-align-".length);
  const styles = declarationsOf(attr(wrap, "style"));
  if (!styles) return no;
  for (const [name, value] of styles) {
    if (name === SPAN && validSpan(value)) looks.span = value;
    else if (name === TABLE_HEIGHT && validHeight(value)) looks.height = value;
    else return no;
  }
  for (const entry of wrap.attrs ?? []) {
    if (["class", "style", "data-block-id"].includes(entry.name)) continue;
    if (entry.name === WIDE && (entry.value === "on" || entry.value === "off")) looks.wide = entry.value;
    else if (entry.name === NUMBERS && entry.value === "off") looks.numbers = "off";
    else return no;
  }
  const aligns = columnAligns(slots);
  // Each column's width on the topmost cell of that column alone (shared/table-slots.mjs widthHolder: the first row's where
  // no merged cell covers it), as the page's tools write it; on no other cell.
  const holders = new Map();
  for (let c = 0; c < slots.columns; c++) {
    const holder = widthHolder(slots, c);
    if (holder) holders.set(holder, c);
  }
  const widths = Array(slots.columns).fill(null);
  const cells = {};
  const merged = {};
  let firsts = 0; // the body's cells that begin in the first column
  let heads = 0; // of them, the header column's th
  for (const [cell, place] of slots.places) {
    const { r, c } = place;
    const body = !(r === 0 && headerRow);
    if (cell.tagName !== "th" && cell.tagName !== "td") return no;
    // A header row's cells are th; a body's th the first column's alone, a header column's (scope="row").
    if (!body ? cell.tagName !== "th" : cell.tagName === "th" && (c !== 0 || attr(cell, "scope") !== "row")) return no;
    if (body && c === 0) {
      firsts++;
      if (cell.tagName === "th") heads++;
    }
    for (const entry of cell.attrs ?? []) {
      if (entry.name === "class" || entry.name === "rowspan" || entry.name === "colspan" || (entry.name === "scope" && body && entry.value === "row")) continue;
      if (entry.name === "style" && holders.has(cell)) continue;
      return no;
    }
    // (A list and a picture amid a cell's words are its words, 052-md-table-cells: written as the words are, words.mjs.)
    const own = classesOf(cell);
    if (own.some((name) => !CELL_CLASSES.has(name))) return no;
    const base = defaultLook(r, aligns[c], headerRow);
    const change = [...own.filter((name) => !base.includes(name)).sort().map((name) => `+${name}`), ...base.filter((name) => !own.includes(name)).sort().map((name) => `-${name}`)];
    if (change.length) cells[`${r},${c}`] = change.join(" ");
    if (place.rows > 1 || place.cols > 1) merged[`${r},${c}`] = [place.rows, place.cols];
    if (holders.has(cell)) {
      const style = declarationsOf(attr(cell, "style"));
      if (!style || [...style.keys()].some((name) => name !== COLUMN_WIDTH)) return no;
      const width = style.get(COLUMN_WIDTH) ?? null;
      if (width !== null && !validWidth(width)) return no;
      widths[holders.get(cell)] = width;
    }
  }
  if (heads && heads !== firsts) return no; // a header column is every body row's first cell
  if (widths.some(Boolean)) looks.widths = widths;
  if (heads) looks.rowHeads = true;
  if (Object.keys(cells).length) looks.cells = cells;
  if (Object.keys(merged).length) looks.merged = merged;
  if (!headerRow) looks.headerRow = false;
  return { ok: true, looks: Object.keys(looks).length ? looks : null };
}

/**
 * Each column's alignment as GFM's delimiter row says it ("left", "center", "right" or null: its alignCell's, as blocks.mjs
 * tableLines writes it and the view reads it) of a table the note can say (`wrap`, parse5's frame), or null. The conversion's
 * writer (src/transfer/markdown.mjs) writes its delimiter row so where a cell is merged: the first row's slot a merged
 * header cell covers says no column's alignment (review of 052-md-table-merge: a merged header cell's alignment went to the
 * body of the column it began at, and the column it covered lost its own).
 */
export function delimiterAligns(wrap) {
  const table = elementsOf(wrap).find((child) => child.tagName === "table");
  const rows = table && tableLooks(wrap).ok ? rowsOf(table) : null;
  const slots = rows?.length ? slotsOfRows(rows) : null;
  return slots ? columnAligns(slots).map((name) => name?.slice("doc-align-".length) ?? null) : null;
}

/**
 * Whether two frames of one table (parse5's: the view's and the engine's) differ in their looks alone, what the note
 * says: each a table the note can say (tableLooks), of the same rows of the same cells (each of the same spans: a cell
 * merged or made separate again writes the slots it covers, blocks.mjs tableLines) and the same columns' alignments (the
 * first row's: GFM's delimiter row). Its cells' words are compared apart (put.mjs: each cell's, in place), so that such a
 * change writes the note alone and none of the table's lines (review of 2026-12-14: written again whole, a table lost the
 * spaces at its lines' ends, and one indented one to three spaces was moved or refused). The header row switched on or off
 * is such a change: the file's first row stays its first row.
 */
export function looksAlone(a, b) {
  const shape = (wrap) => {
    const table = elementsOf(wrap).find((child) => child.tagName === "table");
    const rows = table && tableLooks(wrap).ok ? rowsOf(table) : null;
    const slots = rows?.length ? slotsOfRows(rows) : null;
    if (!slots) return null;
    return JSON.stringify([rows.map((row) => row.cells.map((cell) => `${spanOf(cell, "rowspan")}x${spanOf(cell, "colspan")}`)), columnAligns(slots)]);
  };
  const shapeOfA = shape(a);
  return shapeOfA !== null && shapeOfA === shape(b);
}

// ---------- the note ----------

// JSON no comment ends in (">" and "<" written >, <), a line of it a table's.
const line = (value) => JSON.stringify(value).replace(/[<>]/g, (ch) => (ch === "<" ? "\\u003c" : "\\u003e"));

/** A table's looks as the note has them, checked: the same object, or null where any of it is none the page writes. */
function checked(entry) {
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) return null;
  const { table, head, ...looks } = entry;
  if (!Number.isInteger(table) || table < 1 || !Array.isArray(head) || head.some((cell) => typeof cell !== "string")) return null;
  for (const [name, value] of Object.entries(looks)) {
    const ok = name === "align" ? value === "center" || value === "right"
      : name === "span" ? validSpan(value)
      : name === "height" ? validHeight(value)
      : name === "wide" ? value === "on" || value === "off"
      : name === "numbers" ? value === "off"
      : name === "widths" ? Array.isArray(value) && value.length === head.length && value.every((width) => width === null || validWidth(width))
      : name === "rowHeads" ? value === true
      : name === "cells" ? value && typeof value === "object" && !Array.isArray(value) && Object.entries(value).every(([key, change]) => /^\d{1,5},\d{1,4}$/.test(key) && Number(key.split(",")[1]) < head.length
        && typeof change === "string" && change.split(" ").every((token) => /^[+-]/.test(token) && CELL_CLASSES.has(token.slice(1))))
      // A merged cell: where it begins, how many rows and columns it covers (more than its slot, within the columns).
      : name === "merged" ? value && typeof value === "object" && !Array.isArray(value) && Object.keys(value).length > 0 && Object.entries(value).every(([key, spans]) => /^\d{1,5},\d{1,4}$/.test(key)
        && Array.isArray(spans) && spans.length === 2 && spans.every((span) => Number.isInteger(span) && span >= 1 && span <= MAX_SPAN) && spans[0] * spans[1] > 1 && Number(key.split(",")[1]) + spans[1] <= head.length)
      : name === "headerRow" ? value === false
      : false;
    if (!ok) return null;
  }
  return entry;
}

/**
 * The note an HTML block's value is (`<!-- gallery`, its lines, `-->`), or null: Map table (1-based) -> { head, looks }.
 * A line that is no table's looks the page writes is left out; a block of none, or not of this form, is no note.
 */
export function readNote(value) {
  const found = NOTE.exec(String(value ?? ""));
  if (!found) return null;
  const tables = new Map();
  for (const text of found[1].split(/\r\n|\n|\r/)) {
    const entry = entryOf(text);
    if (!entry) continue;
    const { table, head, ...looks } = entry;
    tables.set(table, { head, looks });
  }
  return tables.size ? tables : null;
}

// A line of a note read: a table's looks the page writes (checked), else null.
function entryOf(text) {
  if (!text.trim()) return null;
  try {
    return checked(JSON.parse(text));
  } catch {
    return null;
  }
}

/**
 * The lines of a note (an HTML block's value, readNote's) that are no table's looks the page writes, as written (a line
 * someone wrote in it, one of a later Gallery's looks): kept when the note is written again (writeNote's `rest`). Its lines of
 * the embeds' sides are the page's too where `pictures` (a vault's: S8), else kept as such a line is.
 */
export function noteRest(value, pictures = true) {
  const found = NOTE.exec(String(value ?? ""));
  return found ? found[1].split(/\r\n|\n|\r/).filter((text) => text.trim() && !entryOf(text) && !(pictures && pictureEntryOf(text)) && !imageEntryOf(text)) : [];
}

/**
 * The note of `tables` ([{ table, head, looks }], in the order of their places), its lines ended `eol`, after the lines of
 * no look `rest` it kept (noteRest); then the embeds' sides (`pictures`: [{ picture, src, side }]) and the pictures' crops
 * (`images`: [{ image, src, original, crop }]); null for none of any.
 */
export function writeNote(tables, eol = "\n", rest = [], pictures = [], images = []) {
  const lines = [...rest, ...tables.filter((entry) => entry.looks).map(({ table, head, looks }) => line({ table, head, ...looks })), ...pictures.map(({ picture, src, side }) => line({ picture, src, side })),
    ...images.map(({ image, src, original, crop }) => line({ image, src, original, crop }))];
  return lines.length ? [NOTE_HEAD, ...lines, "-->"].join(eol) : null;
}

/** Whether two notes say the same (readNote's maps), whatever their bytes. */
export function sameNote(a, b) {
  const text = (note) => (note ? [...note].sort(([x], [y]) => x - y).map(([table, { head, looks }]) => line({ table, head, ...looks })).join("\n") : "");
  return text(a) === text(b);
}

// ---------- the embeds' sides (S8 of the Obsidian alignment, ob-picture-size, 2026-12-17) ----------

// An embed of Obsidian's that is a picture block of the page (`![[a.png]]` alone in its paragraph, in a vault) put at a side on
// the page (对齐方式): Obsidian has no words for a side (its picture's width it has: `![[a.png|200]]`, written there,
// blocks.mjs), so the note says it, as it says a table's looks, a line `{"picture":N,"src":"a.png","side":"right"}` naming the
// embed by its place among the page's embeds (1 the first, in the page's order) and its target as written. Centred, the
// page's own way of an embed, is no line. A line whose embed is not at its place (one added or taken out before it, by an
// Agent, another editor) is followed to the one embed of its target where one embed alone has it and one line alone names it
// (sideFor), as a table's line is by its header row; else it says nothing, and the next write takes it away.

/** A picture's side as the note has it, checked: the same object, or null. */
function checkedPicture(entry) {
  if (!entry || typeof entry !== "object" || Array.isArray(entry) || Object.keys(entry).length !== 3) return null;
  const { picture, src, side } = entry;
  return Number.isInteger(picture) && picture >= 1 && typeof src === "string" && src !== "" && src.length <= 4000 && (side === "left" || side === "right") ? entry : null;
}
function pictureEntryOf(text) {
  if (!text.trim()) return null;
  try {
    return checkedPicture(JSON.parse(text));
  } catch {
    return null;
  }
}

/** The embeds' sides a note (an HTML block's value: readNote's form) says: Map place (1-based) -> { src, side }, or null for none. */
export function readPictureSides(value) {
  const found = NOTE.exec(String(value ?? ""));
  if (!found) return null;
  const pictures = new Map();
  for (const text of found[1].split(/\r\n|\n|\r/)) {
    const entry = pictureEntryOf(text);
    if (entry) pictures.set(entry.picture, { src: entry.src, side: entry.side });
  }
  return pictures.size ? pictures : null;
}

/**
 * A line of a note (`text`) naming the side of an embed of target `src`, naming target `to` instead (its other keys, their order
 * and the spaces before it as written: a picture renamed or moved, src/server/folder-relink.mjs relinkMarkdown); null for a line
 * that names no embed of `src`.
 */
export function pictureLineMoved(text, src, to) {
  const entry = pictureEntryOf(text);
  if (!entry || entry.src !== src) return null;
  return /^\s*/.exec(text)[0] + JSON.stringify(Object.fromEntries(Object.entries(entry).map(([key, value]) => [key, key === "src" ? to : value])));
}

/** Whether two notes say the same of the embeds' sides (readPictureSides' maps, or null), whatever their bytes. */
export function samePictures(a, b) {
  const text = (sides) => (sides ? [...sides].sort(([x], [y]) => x - y).map(([picture, { src, side }]) => line({ picture, src, side })).join("\n") : "");
  return text(a) === text(b);
}

/**
 * The side the note (readPictureSides') gives the embed at `place` (1-based, the page's order) of target `src`, or null:
 * its place's line while that names this target; else, where this embed alone has its target (`alike`: how many embeds of
 * the page have it), the one line that names it.
 */
export function sideFor(sides, place, src, alike) {
  if (!sides) return null;
  const entry = sides.get(place);
  if (entry && entry.src === src) return entry.side;
  if (alike !== 1) return null;
  const naming = [...sides.values()].filter((each) => each.src === src);
  return naming.length === 1 ? naming[0].side : null;
}

// ---------- the pictures' crops (052-md-image, 0.5.2) ----------

// A picture block cropped on the page (裁剪图片: the picture it shows a new file of the folder, components/image/page.mjs crop) is
// written as any picture, the cropped one (`![alt](crop.png)`: what every reader shows); what it was cropped from and the box
// kept (the image block's data-original, data-crop: 裁剪图片 starts from them again, what was cut away can come back) Markdown
// has no words for, so the note says them, a line `{"image":N,"src":"crop.png","original":"photo.png","crop":"0 10 100 80"}`
// naming the picture by its place among the page's picture blocks (1 the first, in the page's order: any picture block, an
// embed's too, its own count beside the embeds' sides') and its address as written. A line whose picture is not at its place
// (one added or taken out before it) is followed to the one picture of its address where one picture alone has it and one
// line alone names it (cropFor, as sideFor); else it says nothing, and the next write takes it away. Its original a picture's
// address as the page writes one (a path from the file, a web address), its crop what the page writes (validCrop).

/** A picture's crop as the note has it, checked: the same object, or null. */
function checkedImage(entry) {
  if (!entry || typeof entry !== "object" || Array.isArray(entry) || Object.keys(entry).length !== 4) return null;
  const { image, src, original, crop } = entry;
  const address = (value) => typeof value === "string" && value.trim() !== "" && value.length <= 4000 && !/[\u0000-\u001f]/.test(value);
  return Number.isInteger(image) && image >= 1 && address(src) && address(original) && validCrop(crop) ? entry : null;
}
/**
 * A note's line of a cropped picture (`text`, its line's own text) with its picture's and its original's addresses written
 * anew (`follow.src(address)`, `follow.original(address)`: each the address it has after a move, the same where it stays), or
 * null where it is no such line or neither changes (src/server/folder-relink.mjs: the line follows a move as its picture does).
 */
export function cropLineMoved(text, follow) {
  const entry = imageEntryOf(text);
  if (!entry) return null;
  const [src, original] = [follow.src(entry.src), follow.original(entry.original)];
  if (src === entry.src && original === entry.original) return null;
  return /^\s*/.exec(text)[0] + line({ image: entry.image, src, original, crop: entry.crop });
}
function imageEntryOf(text) {
  if (!text.trim()) return null;
  try {
    return checkedImage(JSON.parse(text));
  } catch {
    return null;
  }
}

/** The pictures' crops a note (an HTML block's value: readNote's form) says: Map place (1-based) -> { src, original, crop }, or null for none. */
export function readPictureCrops(value) {
  const found = NOTE.exec(String(value ?? ""));
  if (!found) return null;
  const images = new Map();
  for (const text of found[1].split(/\r\n|\n|\r/)) {
    const entry = imageEntryOf(text);
    if (entry) images.set(entry.image, { src: entry.src, original: entry.original, crop: entry.crop });
  }
  return images.size ? images : null;
}

/** Whether two notes say the same of the pictures' crops (readPictureCrops' maps, or null), whatever their bytes. */
export function sameCrops(a, b) {
  const text = (crops) => (crops ? [...crops].sort(([x], [y]) => x - y).map(([image, { src, original, crop }]) => line({ image, src, original, crop })).join("\n") : "");
  return text(a) === text(b);
}

/**
 * The crop the note (readPictureCrops') gives the picture at `place` (1-based, the page's order) of address `src`, or null:
 * { original, crop }, its place's line while that names this address; else, where this picture alone has its address
 * (`alike`: how many picture blocks of the page have it), the one line that names it.
 */
export function cropFor(crops, place, src, alike) {
  if (!crops) return null;
  const entry = crops.get(place);
  if (entry && entry.src === src) return { original: entry.original, crop: entry.crop };
  if (alike !== 1) return null;
  const naming = [...crops.values()].filter((each) => each.src === src);
  return naming.length === 1 ? { original: naming[0].original, crop: naming[0].crop } : null;
}

/** A header row as the file writes it, for a table's name in the note: each header cell's source, its pipes and spaces off. */
export const headOf = (md, row, columns) => Array.from({ length: columns }, (_, index) => {
  const cell = row?.children?.[index];
  if (!cell?.position) return "";
  return md.slice(cell.position.start.offset, cell.position.end.offset).replace(/^\s*\|?\s*/, "").replace(/\s*\|?\s*$/, "");
});

/** Whether a table's header row (headOf) is the one a note's line names. */
export const sameHead = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((cell, index) => cell === b[index]);

/** How many tables of a parse (`tree`, mdast's, of `md`) have each header row: Map JSON of headOf -> count. */
export function headCounts(md, tree) {
  const counts = new Map();
  const stack = [tree];
  while (stack.length) {
    const node = stack.pop();
    if (node?.type === "table") {
      const columns = node.align?.length ?? node.children?.[0]?.children?.length ?? 0;
      const key = JSON.stringify(headOf(md, node.children?.[0], columns));
      counts.set(key, (counts.get(key) ?? 0) + 1);
      continue;
    }
    for (const child of node?.children ?? []) stack.push(child);
  }
  return counts;
}

/**
 * The looks the note (readNote's) gives the table at `place` (1-based, the page's order) of header row `head`, or null:
 * the line of its place while that line names this header row; else, where no other table of the file has this header row
 * (`alike`: how many have it, headCounts), the one line that names it, whose place holds another table now (one added or
 * taken out before it, two swapped: by an Agent, another editor; review of 2026-12-14: the looks went, and the next write
 * took the line away). A header row two tables have, or two lines name, takes none of a line whose place moved.
 */
export function looksFor(note, place, head, alike) {
  if (!note) return null;
  const entry = note.get(place);
  if (entry && sameHead(entry.head, head)) return entry.looks;
  if (alike !== 1) return null;
  let byHead = BY_HEAD.get(note);
  if (!byHead) {
    byHead = new Map();
    for (const each of note.values()) {
      const key = JSON.stringify(each.head);
      byHead.set(key, (byHead.get(key) ?? 0) + 1);
    }
    BY_HEAD.set(note, byHead);
  }
  if (byHead.get(JSON.stringify(head)) !== 1) return null;
  return [...note.values()].find((each) => sameHead(each.head, head)).looks;
}
const BY_HEAD = new WeakMap(); // a note's lines by the header row each names: how many

// ---------- the view's ----------

/**
 * The view's attributes of a table's frame with `looks` (a note's), after its class: ` class="…"` and the rest, as the
 * page writes them.
 */
export function frameAttributes(looks) {
  const classes = ["doc-table-wrap", ...(looks?.align ? [`doc-align-${looks.align}`] : [])];
  const style = [...(looks?.span ? [`${SPAN}: ${looks.span}`] : []), ...(looks?.height ? [`${TABLE_HEIGHT}: ${looks.height}`] : [])].join("; ");
  return ` class="${classes.join(" ")}"${style ? ` style="${style}"` : ""}${looks?.wide ? ` ${WIDE}="${looks.wide}"` : ""}${looks?.numbers ? ` ${NUMBERS}="off"` : ""}`;
}

/**
 * How the view lays out a table of the file with `looks` (a note's, or null): `rows` how many rows the file's table has
 * (its first counted), `columns` how many columns, `filled(r, c)` whether the file's cell at that slot holds anything,
 * `align(c)` a column's alignment class (its delimiter row's) or null. { headerRow (whether its first row is its header
 * row), cell(r, c) }: cell(r, c) null for a slot a merged cell covers (the view writes no cell there), else the { tag,
 * attributes } of the cell that begins there. A merged cell the note says is laid out while the file can show it: within
 * the table, never across the header row and the body, over no slot another merged cell (one before it in reading order)
 * covers, and every slot it covers but its first empty in the file (words an Agent wrote there shown, never hidden; the
 * engine's result has it separate then, and the next write's note none of it). Each column's width goes on the topmost cell
 * of that column alone (shared/table-slots.mjs widthHolder), the first row's where no merged cell covers it.
 */
export function tableLayout(looks, rows, columns, filled, align) {
  const headerRow = looks?.headerRow !== false;
  const covering = new Map(); // "r,c" of a slot a merged cell covers -> "r,c" of the slot it begins at
  const spans = new Map(); // "r,c" of a merged cell's first slot -> [rows, columns]
  const merged = Object.entries(looks?.merged ?? {}).map(([key, [down, across]]) => {
    const [r, c] = key.split(",").map(Number);
    return { key, r, c, down, across };
  }).sort((a, b) => a.r - b.r || a.c - b.c);
  for (const { key, r, c, down, across } of merged) {
    if (r + down > rows || c + across > columns || (headerRow && r === 0 && down > 1)) continue;
    let fits = true;
    for (let i = 0; i < down && fits; i++) for (let j = 0; j < across && fits; j++) fits = !covering.has(`${r + i},${c + j}`) && ((i === 0 && j === 0) || !filled(r + i, c + j));
    if (!fits) continue;
    spans.set(key, [down, across]);
    for (let i = 0; i < down; i++) for (let j = 0; j < across; j++) covering.set(`${r + i},${c + j}`, key);
  }
  const holders = new Map(); // "r,c" -> the width of the column whose width its cell holds
  for (let c = 0; c < columns; c++) {
    const width = looks?.widths?.[c] ?? null;
    if (!width) continue;
    for (let r = 0; r < rows; r++) {
      const key = `${r},${c}`;
      if ((covering.get(key) ?? key) !== key || (spans.get(key)?.[1] ?? 1) !== 1) continue;
      holders.set(key, width);
      break;
    }
  }
  const cell = (r, c) => {
    const key = `${r},${c}`;
    if ((covering.get(key) ?? key) !== key) return null;
    const head = headerRow && r === 0;
    const tag = head || (c === 0 && looks?.rowHeads) ? "th" : "td";
    let classes = defaultLook(r, align(c), headerRow);
    for (const token of String(looks?.cells?.[key] ?? "").split(" ").filter(Boolean)) {
      const name = token.slice(1);
      classes = token[0] === "+" ? [...classes.filter((each) => each !== name), name] : classes.filter((each) => each !== name);
    }
    const width = holders.get(key) ?? null;
    const [down, across] = spans.get(key) ?? [1, 1];
    return { tag, attributes: `${classes.length ? ` class="${classes.join(" ")}"` : ""}${tag === "th" && !head ? ' scope="row"' : ""}${width ? ` style="${COLUMN_WIDTH}: ${width}"` : ""}${across > 1 ? ` colspan="${across}"` : ""}${down > 1 ? ` rowspan="${down}"` : ""}` };
  };
  return { headerRow, cell };
}

