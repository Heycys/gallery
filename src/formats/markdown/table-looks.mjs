import { CELL_ALIGN_CLASSES, CELL_BOLD_CLASS, CELL_VALIGN_CLASSES } from "../../shared/components/table.mjs";
import { COLOR_NAMES } from "../../shared/colors.mjs";
import { SPAN } from "../../shared/media.mjs";
import { WIDE } from "../../shared/table-across.mjs";

// What a Markdown file's tables have on the page that GFM cannot say (md-blocks, 2026-12-13; the user's words: 表格也是，
// 这些我希望尽可能不要阉割，和gallery尽可能一样…当然md记录不了那么多元信息，那就是统一记录到md别的地方; docs/folders.md
// "Tables' looks"): a table's column widths, its header column, its cells' colors and own looks (bold, an alignment of
// a cell's own, a vertical one), its frame's place (centred, at the right), width, height and 宽表格. GFM writes a table's
// words, its header row and its columns' alignment; neither GitHub nor Obsidian reads any HTML that says the rest of a
// table without the table itself becoming HTML. So it is kept in one HTML comment of Gallery's own, the note, at the file's
// end (`<!-- gallery`, a line of JSON for each table that has any, `-->`): GitHub and Obsidian's reading view show none
// of it; the view (render.mjs) hides it as it hides any comment between blocks and lays each table's looks on the table
// it names; the writer (put.mjs) writes it again from the page's tables when what it says changes, and takes it away
// when no table has any. A table is named by its place among the file's tables (1 the first, in the page's order) and its
// header row as the file writes it (each header cell's source, trimmed): a table the note names whose header row is no
// longer that one (the file changed elsewhere, by an Agent or another editor) takes none of it, and the note's line for
// it goes at the next write. Every value is read against what the page itself writes (classes of the kit's, a width in
// pixels, a share): a note of anything else is no note.
// A table that holds more than this says (a merged cell, a list or a picture in a cell, a header row off) is written as
// GFM has one, as before (degrade.mjs): the note is for looks alone, never for what a table holds.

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
// What the file writes amid a cell's words that the page shows read only (render.mjs: span.doc-md-atom, a picture of
// `![alt](src)` or inline HTML): the file's own, written back from its source (words.mjs), never a cell's list or picture
// of the page's (review of 2026-12-14: a table holding a badge was written again as GFM, its picture its alt, and every
// save of the file refused).
const isAtom = (node) => node.tagName === "span" && classesOf(node).includes("doc-md-atom");
const findOutsideAtoms = (node, test) => {
  for (const child of node.childNodes ?? []) {
    if (!child.tagName || isAtom(child)) continue;
    if (test(child)) return child;
    const found = findOutsideAtoms(child, test);
    if (found) return found;
  }
  return null;
};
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

/** The class a cell of row `r`, column alignment `align` (the header cell's: "doc-align-right" or null), shows by default. */
const defaultLook = (r, align) => [...(r === 0 ? HEADER_LOOK : []), ...(align ? [align] : [])];

/**
 * The looks of a table of the engine's result beyond what GFM writes (`wrap`: its frame, parse5's node): { ok, looks }.
 * `ok` false: it holds what no Markdown table holds (a merged cell, a list or a picture in a cell, no header row, a body's
 * header cell but in the first column, a class, a style or an attribute the page has no way to keep): written as GFM has
 * one, its looks gone (degrade.mjs). `looks`: null for none, else { align, span, height, wide, numbers, widths, rowHeads,
 * cells } (each only where there is one; cells: { "r,c": "+name -name" }, rows counted from the header row's 0, against
 * the look the view gives a cell by default: the header row's bold on gray, a column's alignment as its header cell's).
 */
export function tableLooks(wrap) {
  const no = { ok: false, looks: null };
  const table = elementsOf(wrap).find((child) => child.tagName === "table");
  if (!table) return { ok: true, looks: null };
  if (attr(table, "style") !== undefined || elementsOf(wrap).some((child) => child !== table)) return no;
  const rows = rowsOf(table);
  if (!rows || rows.length === 0 || !rows[0].head || rows.slice(1).some((row) => row.head)) return no;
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
  const columns = rows[0].cells.length;
  const aligns = rows[0].cells.map((cell) => classesOf(cell).find((name) => CELL_ALIGN_CLASSES.includes(name)) ?? null);
  const widths = [];
  const cells = {};
  let heads = 0;
  for (let r = 0; r < rows.length; r++) {
    const { cells: row } = rows[r];
    if (row.length !== columns) return no;
    for (let c = 0; c < columns; c++) {
      const cell = row[c];
      if (cell.tagName !== "th" && cell.tagName !== "td") return no;
      // A header row's cells are th; a body's th the first column's alone, a header column's (scope="row").
      if (r === 0 ? cell.tagName !== "th" : cell.tagName === "th" && (c !== 0 || attr(cell, "scope") !== "row")) return no;
      if (r > 0 && c === 0 && cell.tagName === "th") heads++;
      for (const entry of cell.attrs ?? []) {
        if (entry.name === "class" || (entry.name === "scope" && r > 0 && entry.value === "row") || ((entry.name === "rowspan" || entry.name === "colspan") && entry.value.trim() === "1")) continue;
        if (entry.name === "style" && r === 0) continue;
        return no;
      }
      if (findOutsideAtoms(cell, (inner) => inner.tagName === "ul" || inner.tagName === "ol" || inner.tagName === "img")) return no;
      const own = classesOf(cell);
      if (own.some((name) => !CELL_CLASSES.has(name))) return no;
      const base = defaultLook(r, aligns[c]);
      const change = [...own.filter((name) => !base.includes(name)).sort().map((name) => `+${name}`), ...base.filter((name) => !own.includes(name)).sort().map((name) => `-${name}`)];
      if (change.length) cells[`${r},${c}`] = change.join(" ");
      if (r === 0) {
        const style = declarationsOf(attr(cell, "style"));
        if (!style || [...style.keys()].some((name) => name !== COLUMN_WIDTH)) return no;
        const width = style.get(COLUMN_WIDTH) ?? null;
        if (width !== null && !validWidth(width)) return no;
        widths.push(width);
      }
    }
  }
  if (heads && heads !== rows.length - 1) return no; // a header column is every body row's first cell
  if (widths.some(Boolean)) looks.widths = widths;
  if (heads) looks.rowHeads = true;
  if (Object.keys(cells).length) looks.cells = cells;
  return { ok: true, looks: Object.keys(looks).length ? looks : null };
}

/**
 * Whether two frames of one table (parse5's: the view's and the engine's) differ in their looks alone, what the note
 * says: each a table the note can say (tableLooks), of the same rows of the same number of cells and the same columns'
 * alignments (the header row's: GFM's delimiter row). Its cells' words are compared apart (put.mjs: each cell's, in place),
 * so that such a change writes the note alone and none of the table's lines (review of 2026-12-14: written again whole,
 * a table lost the spaces at its lines' ends, and one indented one to three spaces was moved or refused).
 */
export function looksAlone(a, b) {
  const shape = (wrap) => {
    const table = elementsOf(wrap).find((child) => child.tagName === "table");
    const rows = table && tableLooks(wrap).ok ? rowsOf(table) : null;
    if (!rows?.length) return null;
    return JSON.stringify([rows.map((row) => row.cells.length), rows[0].cells.map((cell) => classesOf(cell).find((name) => CELL_ALIGN_CLASSES.includes(name)) ?? null)]);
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
  return found ? found[1].split(/\r\n|\n|\r/).filter((text) => text.trim() && !entryOf(text) && !(pictures && pictureEntryOf(text))) : [];
}

/**
 * The note of `tables` ([{ table, head, looks }], in the order of their places), its lines ended `eol`, after the lines of
 * no look `rest` it kept (noteRest); null for none of either.
 */
export function writeNote(tables, eol = "\n", rest = [], pictures = []) {
  const lines = [...rest, ...tables.filter((entry) => entry.looks).map(({ table, head, looks }) => line({ table, head, ...looks })), ...pictures.map(({ picture, src, side }) => line({ picture, src, side }))];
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
 * A cell's tag and attributes in the view (row `r` from the header row's 0, column `c`; `align` its column's alignment
 * class or null) with `looks` (a note's, or null): { tag, attributes }.
 */
export function cellOf(looks, r, c, align) {
  const tag = r === 0 || (c === 0 && looks?.rowHeads) ? "th" : "td";
  let classes = defaultLook(r, align);
  for (const token of String(looks?.cells?.[`${r},${c}`] ?? "").split(" ").filter(Boolean)) {
    const name = token.slice(1);
    classes = token[0] === "+" ? [...classes.filter((each) => each !== name), name] : classes.filter((each) => each !== name);
  }
  const width = r === 0 ? looks?.widths?.[c] ?? null : null;
  return { tag, attributes: `${classes.length ? ` class="${classes.join(" ")}"` : ""}${tag === "th" && r > 0 ? ' scope="row"' : ""}${width ? ` style="${COLUMN_WIDTH}: ${width}"` : ""}` };
}

