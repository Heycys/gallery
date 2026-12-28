import { rangeOf } from "../sheet.mjs";
import { readWorkbook } from "../workbook.mjs";
import { areaAt, createPlaces, placesInOrder } from "./places.mjs";
import { createSheetPatch } from "./sheet.mjs";
import { openStyles } from "./styles.mjs";
import { PatchError } from "./tags.mjs";

// What may not be changed in a workbook, known before a change is tried (docs/folders.md "Editing a workbook"): the reasons that hold
// for the whole file, and for a sheet its areas that are not a person's to type in. A patch (./index.mjs) looks at all of it again as
// it is made; this is what the page says as a cell is chosen. Plain data, what may be long of it in runs of numbers that are handed over
// (factsBuffers: it crosses from a worker), read with `reasonAt`, or for many cells with `reasonsOf`.

/**
 * The bytes a part is held whole in, at most: the styles, a part's relationships and the content types, a calculation chain that goes. The
 * largest a workbook of a person's comes with are a tenth of it; a part can say 300 MB in 300 KB of a file (spaces, a million times over).
 */
export const PART_MOST = 48 * 1024 * 1024;

/** Part `name` of `pkg` whole, as bytes; PatchError "part" past `most`, before it is read. */
export async function partBytes(pkg, name, most = PART_MOST) {
  const { size } = pkg.find(name) ?? { size: 0 };
  if (size > most) throw new PatchError("part", { part: name, size });
  const out = new Uint8Array(size); // (as long as the zip says it is, which is held to it as it inflates)
  let at = 0;
  for await (const block of pkg.blocks(name)) {
    if (at + block.length > size) throw new PatchError("part", { part: name, size });
    out.set(block, at);
    at += block.length;
  }
  return at === size ? out : out.subarray(0, at);
}

/**
 * The workbook in package `pkg` (../package.mjs): { refused, main (its part's name), chain (the calculation chain's part, or null),
 * structure (its sheets are protected: none may be added), book (../workbook.mjs readWorkbook) }. `refused`: why nothing in it is
 * changed, or null: "signed" (a digital signature, which any change breaks), "shared" (an old shared workbook, its changes kept in
 * parts of their own), "password" (a password to change it).
 */
export async function readBookFacts(pkg) {
  const main = await pkg.mainPart();
  const book = await readWorkbook(pkg, main.name);
  const relations = await pkg.relationships(main.name);
  let refused = null;
  let password = false;
  await pkg.parse(main.name, {
    open(tag) {
      if (tag.name === "fileSharing") password ||= Boolean(tag.get("reservationPassword") || tag.get("hashValue"));
    },
  });
  const signed = (await pkg.relationships("")).some((each) => /\/digital-signature\//.test(each.type)) || pkg.entries.some((each) => /^_xmlsignatures\//i.test(each.name));
  if (signed) refused = "signed";
  else if (password) refused = "password";
  else if (relations.some((each) => each.kind === "revisionHeaders" || each.kind === "usernames") || pkg.entries.some((each) => /(^|\/)revisions\//i.test(each.name))) refused = "shared";
  const chain = relations.find((each) => each.kind === "calcChain" && each.target && pkg.find(each.target));
  return { refused, main: main.name, chain: chain ? pkg.find(chain.target).name : null, structure: book.structure, book };
}

/**
 * The tables and pivot tables of sheet part `part`: { tables: [{ name, area, header, totals }], pivots: [{ name, area }] }, each area
 * [top, left, bottom, right] from 0 (`header` and `totals` the table's first and last row, or null; a pivot table's area with the
 * rows of its page fields above it).
 */
export async function readOwned(pkg, part) {
  const tables = [];
  const pivots = [];
  for (const { kind, target } of await pkg.relationships(part)) {
    if ((kind !== "table" && kind !== "pivotTable") || !target || !pkg.find(target)) continue;
    let name = "";
    let seen = false;
    await pkg.parse(target, {
      open(tag) {
        if (kind === "table" && tag.name === "table" && !seen) {
          seen = true;
          name = tag.get("displayName") ?? tag.get("name") ?? "";
          const area = rangeOf(tag.get("ref"));
          if (!area) return;
          const [top, left, bottom, right] = area;
          const heads = tag.get("headerRowCount") === null ? 1 : Number(tag.get("headerRowCount")) || 0;
          const totals = Number(tag.get("totalsRowCount")) || 0;
          tables.push({ name, area, header: heads > 0 ? [top, left, top + heads - 1, right] : null, totals: totals > 0 ? [bottom - totals + 1, left, bottom, right] : null });
        } else if (kind === "pivotTable" && tag.name === "pivotTableDefinition") name = tag.get("name") ?? "";
        else if (kind === "pivotTable" && tag.name === "location" && !seen) {
          seen = true;
          const area = rangeOf(tag.get("ref"));
          if (!area) return;
          pivots.push({ name, area });
          const rows = Number(tag.get("rowPageCount")) || 0;
          const cols = Number(tag.get("colPageCount")) || 0;
          if (rows > 0) pivots.push({ name, area: [Math.max(0, area[0] - 1 - rows), area[1], Math.max(0, area[0] - 2), area[1] + Math.max(1, cols) * 3 - 2] });
        }
      },
    });
  }
  return { tables, pivots };
}

/**
 * The facts of sheet part `part` of the workbook `styles` (its styles part's name, or null) belongs to: { tables, pivots, arrays
 * (top, left, bottom, right, 0 or 1: a data table, of each formula with more cells than its own), rich (row, col, of the cells that hold
 * more than a number or a word), protection (null, or { format: whether a format may be changed, columns: whether a column's width may }), defaults ({ cols: first, last, of
 * the columns not locked; rows: its number twice, and 1 more where it is not locked, of each row with a format of its own }) and odd
 * (top, left, bottom, right, of the cells locked otherwise than that says), partial (more areas than are kept) }, each list a
 * Uint32Array. The part is looked through once, a protected sheet's twice.
 */
export async function readSheetFacts(pkg, part, { styles = null, richValues = null } = {}) {
  const look = async (collect, unlocked) => {
    const reader = createSheetPatch({ collect, unlocked });
    for await (const block of pkg.blocks(part)) reader.write(block);
    return reader.end().facts;
  };
  let facts = await look({ rich: richValues !== null });
  if (facts.protection) {
    const { unlocked } = styles ? openStyles(await partBytes(pkg, styles)) : { unlocked: () => false };
    facts = await look({ rich: richValues !== null, locks: true }, unlocked);
  }
  return { ...(await readOwned(pkg, part)), ...facts };
}

/** The buffers of a sheet's facts, to hand them over. */
export const factsBuffers = ({ arrays, rich, defaults, odd }) => [arrays, rich, defaults.cols, defaults.rows, odd].map((list) => list.buffer);

const inside = (area, row, col) => row >= area[0] && row <= area[2] && col >= area[1] && col <= area[3];
// The first area of `list` (runs of `width` numbers) that has the cell: its index, or -1.
const areaOf = (list, width, row, col) => {
  for (let at = 0; at < list.length; at += width) if (row >= list[at] && row <= list[at + 2] && col >= list[at + 1] && col <= list[at + 3]) return at / width;
  return -1;
};
const arrayReason = (arrays, index) => ({ reason: arrays[index * 5 + 4] ? "data-table" : "array", area: areaAt(arrays, index, 5) });
// Whether a cell is one not locked, by its row or its column.
function usuallyOpen({ cols, rows }, row, col) {
  let low = 0;
  let high = rows.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (rows[mid] < row * 2) low = mid + 1;
    else high = mid;
  }
  if (low < rows.length && rows[low] >> 1 === row) return (rows[low] & 1) === 1;
  for (let at = 0; at < cols.length; at += 2) if (col >= cols[at] && col <= cols[at + 1]) return true;
  return false;
}

/** Whether the cell at (row, col) is locked, on a protected sheet. */
export function lockedAt(facts, row, col) {
  const usual = usuallyOpen(facts.defaults, row, col);
  return areaOf(facts.odd, 4, row, col) >= 0 ? usual : !usual;
}

/**
 * Why the cell at (row, col) of a sheet with `facts` is not changed, or null: { reason, area?, name? } ("array", "data-table",
 * "rich", "table-header", "table-totals", "pivot", "locked": ./index.mjs). A cell a merged area covers is not said here (what is
 * typed there goes to the area's first cell).
 */
export function reasonAt(facts, row, col) {
  const array = areaOf(facts.arrays, 5, row, col);
  if (array >= 0) return arrayReason(facts.arrays, array);
  for (const { name, header, totals } of facts.tables) {
    if (header && inside(header, row, col)) return { reason: "table-header", area: header, name };
    if (totals && inside(totals, row, col)) return { reason: "table-totals", area: totals, name };
  }
  const pivot = facts.pivots.find((each) => inside(each.area, row, col));
  if (pivot) return { reason: "pivot", area: pivot.area, name: pivot.name };
  for (let at = 0; at < facts.rich.length; at += 2) if (facts.rich[at] === row && facts.rich[at + 1] === col) return { reason: "rich" };
  if (facts.protection && lockedAt(facts, row, col)) return { reason: "locked" };
  return null;
}

/**
 * The same of many cells ([{ row, col }], each place once), a list of what `reasonAt` says of each: a generator that yields as it goes
 * (a sheet may say a hundred thousand areas, an edit change ten thousand cells), whatever it yields between returning the list.
 */
export function* reasonsOf(facts, cells) {
  const out = new Array(cells.length).fill(null);
  if (cells.length === 0) return out;
  const { order, rows, cols } = placesInOrder(cells);
  const places = createPlaces(rows, cols);
  const say = (area, reason) => places.meet(area, (at) => {
    out[order[at]] = reason;
    return true;
  });
  const { arrays, rich, odd } = facts;
  for (let at = 0; at * 5 < arrays.length && places.left; at += 1) {
    say(areaAt(arrays, at, 5), arrayReason(arrays, at));
    if (at % 64 === 63) yield;
  }
  for (const { name, header, totals } of facts.tables) {
    if (header) say(header, { reason: "table-header", area: header, name });
    if (totals) say(totals, { reason: "table-totals", area: totals, name });
    yield;
  }
  for (const { name, area } of facts.pivots) {
    say(area, { reason: "pivot", area, name });
    yield;
  }
  for (let at = 0; at < rich.length && places.left; at += 2) {
    say([rich[at], rich[at + 1], rich[at], rich[at + 1]], { reason: "rich" });
    if (at % 128 === 126) yield;
  }
  if (!facts.protection || !places.left) return out;
  const other = new Uint8Array(cells.length); // the cells an area of `odd` has
  const unsaid = createPlaces(rows, cols);
  for (let at = 0; at * 4 < odd.length && unsaid.left; at += 1) {
    unsaid.meet(areaAt(odd, at), (cell) => (other[cell] = 1) === 1);
    if (at % 64 === 63) yield;
  }
  for (let at = 0; at < order.length; at += 1) {
    if (out[order[at]] === null && usuallyOpen(facts.defaults, rows[at], cols[at]) === (other[at] === 1)) out[order[at]] = { reason: "locked" };
    if (at % 16 === 15) yield;
  }
  return out;
}
