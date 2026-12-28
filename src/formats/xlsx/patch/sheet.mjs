import { sharedFormula } from "../formula/move.mjs";
import { COL_LAST, ROW_LAST, lettersOf, rangeOf } from "../sheet.mjs";
import { unescapeText } from "../strings.mjs";
import { decodeEntities } from "../xml.mjs";
import { closedInItself, escapeText, formulaXml, opened, valueXml, withAttributes } from "./cell.mjs";
import { hasResult, resultAt } from "./pack.mjs";
import { createNumbers, createPlaces, inPlaces } from "./places.mjs";
import { createSplices, joinedSplices, splicesFrom } from "./splices.mjs";
import { CLOSE, OPEN, PatchError, SELF, bytesOf, createTagScanner, textOfBytes } from "./tags.mjs";

// The cells of one sheet changed in its part (docs/folders.md "Editing a workbook"): the part looked through once as it streams, and
// what comes out is the splices that change it (./splices.mjs) and nothing else: every byte outside them is the file's own.
//   - Only the <c> of a changed cell is written anew. One the row does not have goes in at its column's place, a row the sheet does
//     not have at its number's: rows and columns must come in rising order all through the sheet (else PatchError "order": nothing is
//     changed in a sheet whose places are not sure). A row or a cell with no r is where its order puts it; a changed one gets its r.
//   - A changed cell keeps its format (s) and every attribute that is not of its old content; a new one takes the format of its row
//     (customFormat), else of its column, else none. Emptied, a cell with a format stays (<c r s/>), one with none is taken out (but
//     stays, empty, where the next cell has no r of its own: that one's place is counted from it).
//   - The prefix is the file's (<x:c>): a new cell has its row's, a new row the <sheetData>'s, what is in a cell its cell's.
//   - A formula's result alone (`kind: "result"`): the formula stays as it is written, its <v> new or gone (with t and vm). Where the new
//     result is of the old one's kind only what stands in the <v> is written over: a change makes a million of them, and the bytes that
//     undo it are kept.
//   - The first cell of a shared formula given something else: the formula goes to the next cell of its group, moved as Excel moves it
//     (../formula/move.mjs; one that cannot be read is not handed on: "shared"), its range left as it was (Excel's own habit).
//   - <dimension> grows over a new cell outside it; a row's spans go when one is outside them (both are only hints, but some
//     programs read by them).
// What is not changed, a reason each: a cell of an array formula, of a spill or of a data table that is more than that cell ("array"),
// one that holds a rich value (vm: a picture, a stock: "rich"), one a merged area covers ("merged"), a locked one of a protected
// sheet ("locked"), one longer than Excel takes ("long"). The same look with `collect` gives the facts of the sheet the page is told
// beforehand (./facts.mjs).

/** The areas of a sheet kept as facts at most. */
export const AREAS_MOST = 100_000;
/** The formats made for one sheet's cells that are remembered while it is written, at most. */
const FORMATS_KEPT = 1_000;

/** What a cell's t may say of a formula's result (../patch/cell.mjs valueXml). */
const TYPES = ["str", "b", "e"];
const yes = (value) => value === "1" || value === "true" || value === "on";
const addressOf = (row, col) => `${lettersOf(col)}${row + 1}`;

// The text between two tags as XML reads it (comments out, CDATA as it is).
const insideText = (raw) =>
  raw.replace(/<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|[^<]+/g, (piece, cdata) => (piece.startsWith("<!--") ? "" : cdata ?? (piece.startsWith("<![") ? "" : decodeEntities(piece)))).replace(/\r\n?/g, "\n");

const wholeOf = (text) => (/^\s*\d{1,9}\s*$/.test(text ?? "") ? Number(text) : null);

const NO_RESULTS = { rows: new Uint32Array(0), cols: new Uint16Array(0) };
/**
 * What a sheet is asked to change, `cells` (as below) and `results` (a formula's result alone, in columns: ./pack.mjs), by their places:
 * { count, rows, cols (Uint32Array, Uint16Array), at(i) (the cell asked for at the i-th place), order (the i-th's number among them, the
 * results counted on from the cells) }.
 */
export function wantedOf(cells, results) {
  const own = results ?? NO_RESULTS;
  const count = cells.length + own.rows.length;
  const given = { rows: new Uint32Array(count), cols: new Uint16Array(count) };
  cells.forEach(({ row, col }, at) => {
    if (!Number.isSafeInteger(row) || row < 0 || row > ROW_LAST || !Number.isSafeInteger(col) || col < 0 || col > COL_LAST) throw new PatchError("value", { what: "place" });
    given.rows[at] = row;
    given.cols[at] = col;
  });
  given.rows.set(own.rows, cells.length);
  given.cols.set(own.cols, cells.length);
  const { order, rows, cols, twice } = inPlaces(given.rows, given.cols);
  if (twice >= 0) throw new PatchError("value", { what: "twice", row: rows[twice], col: cols[twice] });
  return { count, rows, cols, order, at: (i) => (order[i] < cells.length ? cells[order[i]] : { row: rows[i], col: cols[i], kind: "result", result: resultAt(own, order[i] - cells.length) }) };
}

const [WAS, IS, MADE, MISSING, RICH] = [1, 2, 4, 8, 16];

/**
 * A look through one sheet's part, `cells` to change ([{ row, col, kind?, value?, result?, format? }], from 0; ./index.mjs says
 * what each means) and `results` (more of kind "result", in columns: ./pack.mjs), no place twice: write(bytes), then end({ unlocked }) →
 * { splices, cells ([{ row, col, style, formula: { was, is } }] in the order of `cells`), results ({ styles (a Uint32Array in the order of
 * `results`), places, lacking }: row * 16384 + col of every cell given something, and of the formulas left with no result, both sorted
 * in a Float64Array), facts }. `unlocked(xf)`: whether cell format `xf` is not locked; asked of the cells changed only where the sheet is
 * protected (`guarded`, once all of it is written). `restyle(xf, format)`: the format `xf` with `format` changed in it (both:
 * ./styles.mjs). `collect`: { rich, locks }, what of the facts is asked for.
 */
export function createSheetPatch({ cells = [], results = null, unlocked = () => false, restyle = () => { throw new PatchError("styles"); }, collect = null }) {
  const wanted = wantedOf(cells, results);
  const { count, rows: rowsWanted, cols: colsWanted } = wanted;
  let next = 0; // the first of the wanted cells not met yet, by their places
  const styles = new Uint32Array(count); // what is known of each, by the same places: its format as it will be, and as it was,
  const formatsWere = new Uint32Array(count);
  const flags = new Uint8Array(count); // and WAS (a formula), IS (one), MADE (a cell there was none of), MISSING (a result for no formula), RICH
  const areas = new Map(); // the ones in an array's area → { kind, area }
  const covered = new Map(); // the ones a merged area covers → it
  let reach = null; // where cells were made: [top, left, bottom, right]

  const changes = createSplices();
  const arrays = createNumbers();
  const rich = createNumbers();
  const odds = createNumbers();
  const openCols = createNumbers();
  const openRows = createNumbers();
  let protection = null;
  let partial = false;
  const cols = []; // [first, last, xf]
  let dimension = null;
  let prefix = null; // the <sheetData>'s
  let seen = false; // the <sheetData>
  let inData = false;
  let afterRow = 0; // where a new row goes: behind the last one
  let row = null; // the row under way
  let lastRow = -1;
  let cell = null; // the cell under way, when it may be written anew
  let col = -1; // of the cell under way
  let removal = null; // a cell to take out, once what follows it is known
  let depthOfCols = false;
  let depthOfMerges = false;
  const moving = new Map(); // si → a shared formula whose first cell is given something else, waiting for the next of its group

  const colStyle = (at) => cols.find(([first, last]) => at >= first && at <= last)?.[2] ?? 0;
  const formats = (edit) => Boolean(edit.cell.format);
  /** The wanted cell at place `i`, as its change is made: { i, cell, row, col, xf (its format before) }. */
  const editAt = (i) => ({ i, cell: wanted.at(i), row: rowsWanted[i], col: colsWanted[i], xf: 0 });
  // What cannot be written says which cell it was for.
  const ofCell = (edit, work) => {
    try {
      return work();
    } catch (error) {
      throw error instanceof PatchError ? new PatchError(error.reason, { row: edit.row, col: edit.col, ...error.detail }) : error;
    }
  };
  // The formats made so far: a format of the file and what is changed of it, all of it → the one so changed. Ten thousand cells made bold
  // have a few formats between them, each worked out once.
  const madeOf = new Map();
  const styled = (edit) => {
    const { xf, cell: { format } } = edit;
    if (!format) return xf;
    const key = `${xf} ${JSON.stringify(format)}`;
    let style = madeOf.get(key);
    if (style === undefined) {
      style = ofCell(edit, () => restyle(xf, format));
      if (madeOf.size < FORMATS_KEPT) madeOf.set(key, style);
    }
    return style;
  };
  /** The format of the cell of `edit` as it will be, noted with the one it had. */
  const styleOf = (edit, xf) => {
    edit.xf = xf;
    formatsWere[edit.i] = xf;
    return (styles[edit.i] = styled(edit));
  };
  /** Whether the change `cell` makes a cell where there is none. */
  const makes = (cell) => (cell.kind !== undefined && cell.kind !== "empty" && cell.kind !== "result") || Boolean(cell.format);

  // The changed cells in the area of an array's formula: of several areas the first of more than one cell is the one that counts.
  let inArrays = null;
  const meetArray = (kind, area) => {
    if (count === 0) return;
    inArrays ??= createPlaces(rowsWanted, colsWanted);
    const several = area[0] !== area[2] || area[1] !== area[3];
    inArrays.meet(area, (i) => {
      if (several || !areas.has(i)) areas.set(i, { kind, area });
      return several;
    });
  };
  // The changed cells a merged area covers, those that are given something of their own.
  let inMerges = null;
  const meetMerged = (area) => {
    if (cells.length === 0) return;
    if (!inMerges) {
      const own = [];
      for (let i = 0; i < count; i += 1) {
        const kind = wanted.order[i] < cells.length ? cells[wanted.order[i]].kind : "result";
        if (kind !== undefined && kind !== "empty" && kind !== "result") own.push(i);
      }
      inMerges = { own, places: createPlaces(Uint32Array.from(own, (i) => rowsWanted[i]), Uint16Array.from(own, (i) => colsWanted[i])) };
    }
    const { own, places } = inMerges;
    places.meet(area, (at) => {
      const i = own[at];
      if (rowsWanted[i] === area[0] && colsWanted[i] === area[1]) return false;
      covered.set(i, area);
      return true;
    });
  };

  // ---------- a cell's writing ----------
  /** A formula's result as its cell has it, and the cell's t. */
  const resultOf = (edit, own) => (edit.cell.result ? ofCell(edit, () => valueXml(edit.cell.result, own, true)) : { type: null, xml: "" });
  /** The inside of a cell (kind number, text, bool, error, formula) and its t. */
  const contentOf = (edit, own) => {
    if (edit.cell.kind !== "formula") return ofCell(edit, () => valueXml(edit.cell, own));
    const result = resultOf(edit, own);
    return { type: result.type, xml: ofCell(edit, () => formulaXml(edit.cell.value, own)) + result.xml };
  };

  /** The new cell of `edit` in a row whose format is `rowStyle` (null: none of its own). */
  const newCell = (edit, own, rowStyle) => {
    const { cell: change, i } = edit;
    const result = change.kind === "result"; // of an array's area: its first cell, and so the area, came before
    if (result) flags[i] |= MISSING;
    const style = styleOf(edit, rowStyle ?? colStyle(edit.col));
    if (!makes(change) && !(result && areas.has(i) && change.result)) return "";
    flags[i] |= MADE | (change.kind === "formula" ? IS : 0);
    reach = reach ? [Math.min(reach[0], edit.row), Math.min(reach[1], edit.col), Math.max(reach[2], edit.row), Math.max(reach[3], edit.col)] : [edit.row, edit.col, edit.row, edit.col];
    const content = result && change.result ? resultOf(edit, own) : change.kind === undefined || change.kind === "empty" || result ? { type: null, xml: "" } : contentOf(edit, own);
    const start = `<${own}c r="${addressOf(edit.row, edit.col)}"${style ? ` s="${style}"` : ""}${content.type ? ` t="${content.type}"` : ""}`;
    return content.xml ? `${start}>${content.xml}</${own}c>` : `${start}/>`;
  };

  /** The rows wanted before `before` that the sheet does not have, as they are written. */
  const missingRows = (before) => {
    let out = "";
    while (next < count && rowsWanted[next] < before) {
      const index = rowsWanted[next];
      let inside = "";
      for (; next < count && rowsWanted[next] === index; next += 1) inside += newCell(editAt(next), prefix, null);
      if (inside) out += `<${prefix}row r="${index + 1}">${inside}</${prefix}row>`;
    }
    return out;
  };

  const add = (at, cut, text) => changes.add(at, cut, bytesOf(text));
  const EMPTY = new Uint8Array(0);

  // What waits for the next cell: a cell taken out, or left empty with its r where the next one has none.
  const settle = (nextHasNoR) => {
    if (!removal) return;
    const { at, bytes, stays } = removal;
    removal = null;
    add(at, bytes, nextHasNoR ? stays : "");
  };

  // ---------- the cell under way, read to its end ----------
  const closeCell = (end) => {
    const { edit, at, own, formula } = cell;
    if (edit && briefly(edit)) {
      scanner.hold(Infinity);
      cell = null;
      return;
    }
    const bytes = scanner.slice(at, end);
    const textFrom = (from, to) => textOfBytes(bytes.subarray(from - at, to - at));
    const start = textFrom(at, cell.openEnd);
    let inside = null; // null: the cell stays as it is
    let type;
    const changed = []; // attributes of the start tag
    if (edit) {
      const change = edit.cell;
      const usual = row.style ?? colStyle(edit.col);
      const style = styleOf(edit, cell.xf);
      if (formula) flags[edit.i] |= WAS;
      if (change.kind === "formula" || (formula && (change.kind === undefined || change.kind === "result"))) flags[edit.i] |= IS;
      if (cell.vm) flags[edit.i] |= RICH;
      if (change.kind === "result") {
        const result = resultOf(edit, own);
        inside = (formula ? textFrom(formula.at, formula.end) : "") + result.xml + cell.rest;
        type = result.type;
        if (!formula) flags[edit.i] |= MISSING; // unless an array's area has it (known at the end)
        if (cell.vm) changed.push(["vm", null]);
      } else if (change.kind !== undefined) {
        const content = change.kind === "empty" ? { type: null, xml: "" } : contentOf(edit, own);
        inside = content.xml + cell.rest;
        type = content.type;
        changed.push(["cm", null], ["vm", null]);
        const text = formula?.type === "shared" && formula.si !== null ? formulaText(formula, textFrom) : null;
        if (text !== null) moving.set(formula.si, { row: edit.row, col: edit.col, text, ref: formula.ref });
      }
      if (formats(edit)) changed.push(["s", style || null, ["r"]]);
      if (inside !== null) changed.push(["t", type, ["s", "r"]]);
      if (inside === "" && change.kind === "empty" && !style && !usual) {
        removal = { at, bytes, stays: `<${own}c r="${addressOf(edit.row, edit.col)}"/>` };
        scanner.hold(Infinity);
        cell = null;
        return;
      }
    }
    const shared = !edit || edit.cell.kind === undefined || edit.cell.kind === "result" ? formula : null; // still of its group
    if (shared?.type === "shared" && moving.has(shared.si) && formulaText(shared, textFrom) === null) {
      const from = moving.get(shared.si);
      const text = sharedFormula(from.text, from, { row: row.index, col });
      if (text === null) throw new PatchError("shared", { row: from.row, col: from.col });
      moving.delete(shared.si);
      const written = `${opened(withAttributes(textFrom(shared.at, shared.openEnd), from.ref === null ? [] : [["ref", from.ref, ["t"]]]))}${escapeText(text)}</${shared.own}f>`;
      const old = textFrom(shared.at, shared.end);
      inside = (inside ?? textFrom(cell.openEnd, cell.closeAt)).replace(old, () => written);
    }
    if (inside !== null || changed.length) {
      if (edit) changed.unshift(["r", addressOf(edit.row, edit.col)]);
      const made = withAttributes(start, changed);
      inside ??= cell.self ? "" : textFrom(cell.openEnd, cell.closeAt);
      add(at, bytes, inside ? `${opened(made)}${inside}</${own}c>` : closedInItself(made));
    }
    scanner.hold(Infinity);
    cell = null;
  };
  // The text of a formula's element as it is read, null for none (another cell of a shared formula).
  const formulaText = (formula, textFrom) => {
    const text = formula.textTo < 0 ? "" : insideText(textFrom(formula.openEnd, formula.textTo));
    return text === "" ? null : unescapeText(text);
  };
  /**
   * A formula's result alone written over the one there is, or taken out, where nothing else of the cell changes: whether that is so (the
   * result of the kind the cell has, its <v> a plain one, nothing in the cell but it and the formula).
   */
  const briefly = (edit) => {
    const { formula, value } = cell;
    if (edit.cell.kind !== "result" || !formula || !cell.said || cell.vm || cell.other || formats(edit) || moving.size > 0) return false;
    const { type, xml } = resultOf(edit, cell.own);
    if (xml === "") {
      if (cell.typeAt >= 0) add(cell.typeAt, scanner.slice(cell.typeAt, cell.typeEnd), "");
      if (value) add(value.at, scanner.slice(value.at, value.end), "");
    } else {
      if (type !== cell.type || xml.startsWith(`<${cell.own}v `)) return false;
      if (value) {
        if (!value.plain) return false;
        add(value.from, scanner.slice(value.from, value.to), xml.slice(cell.own.length + 3, -4 - cell.own.length));
      } else add(formula.end, EMPTY, xml);
    }
    styleOf(edit, cell.xf);
    flags[edit.i] |= WAS | IS;
    return true;
  };

  // ---------- the tags ----------
  const ownPrefix = (tag, wanted) => (tag.localFrom === tag.nameFrom ? "" : tag.prefix) === wanted;
  const odd = (what) => new PatchError("markup", { what });

  const openRow = (tag) => {
    if (!tag.is("row") || !ownPrefix(tag, prefix)) throw odd("sheetData");
    let index = lastRow + 1;
    if (tag.find("r")) {
      index = wholeOf(tag.get("r"));
      if (index === null || index < 1 || index > ROW_LAST + 1) throw new PatchError("order", { row: lastRow + 1 });
      index -= 1;
      if (index <= lastRow) throw new PatchError("order", { row: index });
    }
    if (index > ROW_LAST) throw new PatchError("order", { row: index });
    lastRow = index;
    if (next < count && rowsWanted[next] < index) add(afterRow, EMPTY, missingRows(index));
    let until = next; // past the last of the wanted cells that are this row's
    while (until < count && rowsWanted[until] === index) until += 1;
    let style = null;
    if (until > next || collect?.locks) {
      if (yes(tag.get("customFormat"))) style = wholeOf(tag.get("s")) ?? 0;
      if (style !== null && collect?.locks) openRows.add(index * 2 + (unlocked(style) ? 1 : 0));
    }
    row = { index, until, edits: until > next, style, after: tag.end, own: prefix };
    col = -1;
    if (row.edits) {
      const start = scanner.slice(tag.at, tag.end);
      const said = spansOut(textOfBytes(start), next, until);
      if (tag.kind === SELF) {
        const inside = cellsWritten(Infinity);
        if (inside) add(tag.at, start, `${opened(said)}${inside}</${prefix}row>`);
      } else add(tag.at, start, said);
    }
    if (tag.kind === SELF) closeRow(tag.end);
  };
  // A row's start tag without its spans, when a cell the row may get is outside them.
  const spansOut = (start, from, until) => {
    const spans = /\sspans\s*=\s*["']([^"']*)["']/.exec(start)?.[1];
    if (spans === undefined) return start;
    const pairs = spans.trim().split(/\s+/).map((each) => each.split(":").map(Number));
    const inside = (at) => pairs.some(([first, last]) => at >= first && at <= last);
    for (let i = from; i < until; i += 1) if (!inside(colsWanted[i] + 1) && makes(wanted.at(i))) return withAttributes(start, [["spans", null]]);
    return start;
  };
  // The row's wanted cells before column `before` that it does not have, as they are written.
  const cellsWritten = (before) => {
    let out = "";
    for (; next < row.until && colsWanted[next] < before; next += 1) out += newCell(editAt(next), row.own, row.style);
    return out;
  };
  const cellsBefore = (before) => {
    const out = cellsWritten(before);
    if (out) add(row.after, EMPTY, out);
  };
  const closeRow = (end) => {
    settle(false);
    if (row.edits) cellsBefore(Infinity);
    joinRuns(row.index);
    row = null;
    afterRow = end;
  };

  const openCell = (tag) => {
    if (!tag.is("c")) {
      if (row.edits) { // an <extLst> of the row: its cells are all before it
        settle(false);
        cellsBefore(Infinity);
      }
      return;
    }
    if (!ownPrefix(tag, row.own)) throw odd("row");
    let at = col + 1;
    const said = tag.find("r");
    if (said) {
      at = placeIn(tag.bytes, tag.valueAt - tag.base, tag.valueEnd - tag.base, row.index);
      if (at <= col) throw new PatchError("order", { row: row.index, col: Math.max(at, 0) });
    }
    if (at > COL_LAST) throw new PatchError("order", { row: row.index, col });
    col = at;
    settle(!said);
    let edit = null;
    if (row.edits) {
      cellsBefore(col);
      if (next < row.until && colsWanted[next] === col) {
        edit = editAt(next);
        next += 1;
      }
    }
    if (collect) {
      if (collect.locks) lockOf(tag);
      if (collect.rich && tag.find("vm")) cell = { vmOnly: true };
    }
    if (edit || moving.size > 0) {
      scanner.hold(tag.at);
      // (`type` as valueXml says it: null for none; `value` the <v>; `other`: something in it that is neither that nor the formula)
      cell = { edit, at: tag.at, openEnd: tag.end, closeAt: tag.end, self: tag.kind === SELF, own: row.own, said, xf: tag.find("s") ? tag.whole ?? 0 : 0, vm: tag.find("vm"), type: null, typeAt: -1, typeEnd: -1, formula: null, value: null, other: false, rest: "", part: null };
      if (tag.find("t")) Object.assign(cell, { type: TYPES.find((each) => tag.says(each)) ?? "another", typeAt: tag.attributeAt, typeEnd: tag.attributeEnd });
    }
    if (tag.kind === SELF) endCell(tag.end);
  };
  const endCell = (end) => {
    if (cell?.vmOnly) {
      if (!cell.formula) keep(rich, row.index, col);
      cell = null;
    } else if (cell) closeCell(end);
    row.after = end;
  };

  // Runs of cells whose lock is not what their row or column says: a run joined with the same one of the row above (a form's column).
  let runs = [];
  let above = new Map(); // left * COLS + right → { at (the area it ended in, of odds), last (its last row) }
  const lockOf = (tag) => {
    const open = unlocked(tag.find("s") ? tag.whole ?? 0 : 0);
    if (open === unlocked(row.style ?? colStyle(col))) return;
    const last = runs[runs.length - 1];
    if (last && last[1] === col - 1) last[1] = col;
    else runs.push([col, col]);
  };
  const joinRuns = (index) => {
    if (runs.length === 0) return;
    const here = new Map();
    for (const [left, right] of runs) {
      const key = left * (COL_LAST + 1) + right;
      let area = above.get(key);
      if (area?.last === index - 1) {
        area.last = index;
        if (area.at >= 0) odds.set(area.at + 2, index);
      } else area = { at: keep(odds, index, left, index, right), last: index };
      here.set(key, area);
    }
    above = here;
    runs = [];
  };
  // An area (or a cell) kept in `list`: where it stands there, or -1 when there are too many.
  const keep = (list, ...numbers) => {
    if (list.length >= AREAS_MOST * numbers.length) {
      partial = true;
      return -1;
    }
    list.add(...numbers);
    return list.length - numbers.length;
  };

  const formulaTag = (tag) => {
    const kind = tag.nameTo < tag.attributesTo && tag.find("t") ? (tag.says("array") ? "array" : tag.says("dataTable") ? "dataTable" : null) : null;
    if (kind) {
      const area = rangeOf(tag.get("ref")) ?? [row.index, col, row.index, col];
      meetArray(kind, area);
      if (collect && (area[0] !== area[2] || area[1] !== area[3])) keep(arrays, ...area, kind === "array" ? 0 : 1);
    }
    if (cell?.vmOnly) cell.formula = true;
    else if (cell) {
      if (cell.formula) throw odd("cell");
      cell.formula = { at: tag.at, end: tag.end, openEnd: tag.end, textTo: -1, own: tag.prefix, type: null, si: null, ref: null };
      if (cell.edit?.cell.kind !== "result" || moving.size > 0) Object.assign(cell.formula, { type: tag.get("t") ?? "normal", si: tag.get("si"), ref: tag.get("ref") });
    }
  };
  const inCell = (tag) => {
    if (tag.kind !== CLOSE && tag.is("f")) formulaTag(tag);
    if (!cell || cell.vmOnly) return;
    if (tag.is("f")) {
      if (tag.kind !== CLOSE) return;
      const { formula } = cell;
      formula.textTo = tag.at;
      formula.end = tag.end;
      // a new group of the same number starts here: what waited under it has no more cells
      if (moving.has(formula.si) && formula.type === "shared" && formulaText(formula, (from, to) => textOfBytes(scanner.slice(from, to))) !== null) moving.delete(formula.si);
      return;
    }
    if (tag.kind === OPEN) cell.part = tag.at;
    if (tag.is("v")) {
      if (tag.kind === CLOSE) Object.assign(cell.value, { to: tag.at, end: tag.end });
      else {
        cell.other ||= cell.value !== null;
        cell.value = { at: tag.at, from: tag.end, to: tag.end, end: tag.end, plain: tag.kind === OPEN && tag.nameTo === tag.attributesTo };
      }
      return;
    }
    cell.other = true;
    if (tag.is("is")) return;
    if (!tag.is("extLst")) throw odd("cell");
    if (tag.kind !== OPEN) cell.rest += textOfBytes(scanner.slice(tag.kind === SELF ? tag.at : cell.part, tag.end));
  };

  const visit = (tag) => {
    if (inData) {
      switch (tag.depth) {
        case 1: // </sheetData>
          inData = false;
          if (next < count) add(afterRow, EMPTY, missingRows(Infinity));
          return;
        case 2:
          if (tag.kind === CLOSE) closeRow(tag.end);
          else openRow(tag);
          return;
        case 3:
          if (tag.kind !== CLOSE) openCell(tag);
          else if (tag.is("c")) {
            if (cell && !cell.vmOnly) cell.closeAt = tag.at;
            endCell(tag.end);
          }
          return;
        case 4:
          inCell(tag);
          return;
        default:
          return;
      }
    }
    if (tag.kind === CLOSE) {
      if (tag.depth === 1) depthOfCols = depthOfMerges = false;
      return;
    }
    if (tag.depth === 0) {
      if (!tag.is("worksheet")) throw new PatchError("kind", { what: tag.local });
      return;
    }
    if (tag.is("sheetData")) {
      if (tag.depth !== 1 || seen) throw odd("sheetData");
      seen = true;
      prefix = tag.prefix;
      afterRow = tag.end;
      if (tag.kind === SELF) {
        const rows = missingRows(Infinity);
        const start = scanner.slice(tag.at, tag.end);
        if (rows) add(tag.at, start, `${opened(textOfBytes(start))}${rows}</${prefix}sheetData>`);
      } else inData = true;
      return;
    }
    if (tag.depth === 1) {
      if (tag.is("dimension") && !seen && tag.find("ref")) dimension = { at: tag.valueAt, bytes: scanner.slice(tag.valueAt, tag.valueEnd) };
      else if (tag.is("cols")) depthOfCols = tag.kind === OPEN;
      else if (tag.is("mergeCells")) depthOfMerges = tag.kind === OPEN;
      else if (tag.is("sheetProtection") && yes(tag.get("sheet"))) protection = { format: tag.get("formatCells") !== null && !yes(tag.get("formatCells")), columns: tag.get("formatColumns") !== null && !yes(tag.get("formatColumns")) };
      return;
    }
    if (tag.depth !== 2) return;
    if (depthOfCols && tag.is("col")) {
      const [first, last, style] = [wholeOf(tag.get("min")), wholeOf(tag.get("max")), wholeOf(tag.get("style")) ?? 0];
      if (first === null || last === null || cols.length > COL_LAST) return;
      cols.push([first - 1, last - 1, style]);
      if (collect?.locks && unlocked(style)) openCols.add(Math.max(first, 1) - 1, Math.max(last, 1) - 1);
    } else if (depthOfMerges && tag.is("mergeCell")) {
      const area = rangeOf(tag.get("ref"));
      if (area) meetMerged(area);
    }
  };
  const scanner = createTagScanner(visit);

  // The first letters and the digits of a cell's r: its column, its row held to the row it is in.
  function placeIn(bytes, from, to, index) {
    let column = 0;
    let at = from;
    for (; at < to; at += 1) {
      const code = bytes[at] & ~32;
      if (code < 65 || code > 90) break;
      column = column * 26 + code - 64;
    }
    let digits = 0;
    for (; at < to; at += 1) {
      const code = bytes[at];
      if (code < 48 || code > 57) break;
      digits = digits * 10 + code - 48;
    }
    if (at !== to || column === 0 || digits !== index + 1) throw new PatchError("order", { row: index });
    return column - 1;
  }

  // Why the change of the wanted cell at place `i` is not one to make, or null.
  const refusalOf = (i, open) => {
    const place = { row: rowsWanted[i], col: colsWanted[i] };
    const change = wanted.order[i] < cells.length ? cells[wanted.order[i]] : null;
    if (!change || change.kind === "result") return flags[i] & MISSING && !areas.has(i) ? new PatchError("no-formula", place) : null;
    const { kind } = change;
    if (kind !== undefined) {
      const area = areas.get(i);
      if (area && (area.area[0] !== area.area[2] || area.area[1] !== area.area[3])) return new PatchError("array", { ...place, kind: area.kind, area: area.area });
      if (flags[i] & RICH) return new PatchError("rich", place);
      if (covered.has(i) && kind !== "empty") return new PatchError("merged", { ...place, area: covered.get(i) });
    }
    if (protection) {
      if (kind !== undefined && !open(formatsWere[i])) return new PatchError("locked", place);
      if (kind === undefined && change.format && !protection.format) return new PatchError("locked", { ...place, what: "format" });
    }
    return null;
  };

  return {
    write: (bytes) => scanner.write(bytes),
    /** Whether `end` asks which formats are not locked: the sheet is protected, and a cell of it given something. */
    get guarded() {
      return protection !== null && cells.some(({ kind }) => kind !== undefined && kind !== "result");
    },
    end({ unlocked: open = unlocked } = {}) {
      scanner.end();
      if (!seen) throw odd("no sheetData");
      for (let i = 0; i < count; i += 1) {
        const refused = refusalOf(i, open);
        if (refused) throw refused;
      }
      let splices = changes.done();
      const area = dimension ? rangeOf(textOfBytes(dimension.bytes)) : null;
      if (area && reach) {
        const [top, left, bottom, right] = [Math.min(area[0], reach[0]), Math.min(area[1], reach[1]), Math.max(area[2], reach[2]), Math.max(area[3], reach[3])];
        const said = `${addressOf(top, left)}${top === bottom && left === right ? "" : `:${addressOf(bottom, right)}`}`;
        if (top !== area[0] || left !== area[1] || bottom !== area[2] || right !== area[3]) splices = joinedSplices(splicesFrom([{ at: dimension.at, cut: dimension.bytes, put: bytesOf(said) }]), splices);
      }
      const outcome = new Array(cells.length);
      const own = new Uint32Array(count - cells.length);
      const [places, lacking] = [[], []].map(() => new Float64Array(count));
      let [placed, lacks] = [0, 0];
      for (let i = 0; i < count; i += 1) {
        const at = wanted.order[i];
        const { kind, result } = at < cells.length ? cells[at] : { kind: "result", result: hasResult(results, at - cells.length) };
        if (kind !== undefined) places[placed++] = rowsWanted[i] * (COL_LAST + 1) + colsWanted[i];
        if ((kind === "result" || kind === "formula") && !result) lacking[lacks++] = places[placed - 1];
        if (at >= cells.length) own[at - cells.length] = styles[i];
        else outcome[at] = { row: rowsWanted[i], col: colsWanted[i], style: styles[i], formula: { was: (flags[i] & WAS) !== 0, is: (flags[i] & IS) !== 0 } };
      }
      return { splices, cells: outcome, results: { styles: own, places: places.slice(0, placed), lacking: lacking.slice(0, lacks) }, facts: { arrays: arrays.done(), rich: rich.done(), protection, defaults: { cols: openCols.done(), rows: openRows.done() }, odd: odds.done(), partial } };
    },
  };
}
