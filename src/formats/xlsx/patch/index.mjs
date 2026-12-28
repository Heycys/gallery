import { FORMULA_DROPPED, KIND, LIMITS, createSheetReader, createXmlReader, formulaOf, textOf } from "../index.mjs";
import { digitOf } from "../digits.mjs";
import { readStyles } from "../styles.mjs";
import { patchAnchors } from "./anchors.mjs";
import { patchChain } from "./chain.mjs";
import { patchCols } from "./cols.mjs";
import { partBytes, readBookFacts, readOwned } from "./facts.mjs";
import { joinedNames, renameSheet } from "./rename.mjs";
import { createSheetPatch, wantedOf } from "./sheet.mjs";
import { countOf, joinedSplices, spliceBytes, splicedBlocks, splicesFrom, undoSplices } from "./splices.mjs";
import { openStyles } from "./styles.mjs";
import { PatchError, bytesOf } from "./tags.mjs";
import { emptySheet, freeRelation, patchCalcId, patchRelations, patchSheets, patchTypes, relationType, relsOf, targetFrom } from "./workbook.mjs";

// A workbook changed as splices of the parts a change touches (docs/folders.md "Editing a workbook"): pure logic over a package the
// caller opened (../package.mjs over a zip), nothing written here. The caller packs the parts it is given and splices them into the
// zip (src/transfer/zip-splice.mjs), and holds the file that makes to `checkPatch` before it replaces the old one.
//   ./tags.mjs      the tags of a part by their bytes
//   ./splices.mjs   a part's change: bytes out, bytes in, and the way back
//   ./cell.mjs      what a cell is written as
//   ./sheet.mjs     a sheet's cells
//   ./cols.mjs      its columns' widths
//   ./anchors.mjs   the pictures over them, kept at their size
//   ./chain.mjs     the calculation chain
//   ./workbook.mjs  calcId, a sheet more, relationships and content types
//   ./rename.mjs    a sheet called another name, wherever the file names it
//   ./styles.mjs    a cell's format changed (added at the end)
//   ./facts.mjs     what may not be changed, told beforehand
//   ./places.mjs    many cells asked by area
//   ./pack.mjs      formulas' results in columns and a patch as plain bytes, for another thread and for an undo that is kept
//
// A change that cannot be made whole is not made at all: PatchError (code "patch"), its `reason` and what it is about:
//   the file   "signed", "password", "shared" (./facts.mjs), "encoding" (a part not in UTF-8), "markup" (a part written in a way this
//              does not know: its rows inside something else), "order" (rows or cells not in rising order, or a cell that says another
//              row), "kind" (not a worksheet), "part" (more than the reader holds), "large"
//   its columns  "columns" (their definitions out of order, or in words this does not know), "columns-locked" (a protected sheet that
//              does not let them be changed)
//   a cell     "array", "data-table", "rich", "merged", "locked", "table-header", "table-totals", "pivot" ({ sheet, row, col, area?, name? })
//   the value  "long", "value" (not one a cell can hold), "no-formula" (a result for a cell with no formula), "shared" (its formula
//              cannot be handed on), "styles", "many-formats" (these with { sheet, row, col }), "name", "structure"
//   a name     "named" (a place says a sheet's name in a way that is not surely read: { sheet } where it is in one's part)
//   after it   "changed" (the part is not the one the change was worked out from), "check" (what was made does not read as asked)

export { ERRORS } from "./cell.mjs";
export { PatchError } from "./tags.mjs";
export { factsBuffers, lockedAt, partBytes, readBookFacts, readSheetFacts, reasonAt, reasonsOf } from "./facts.mjs";
export { createPlaces, placesInOrder } from "./places.mjs";
export { readable as formatWritten } from "./styles.mjs";
export { createResults, packPatch, packedBuffers, packedBytes, resultAt, turnedPatch } from "./pack.mjs";
export { spliceBytes, splicedBlocks, splicesFrom, splicesOf, undoSplices } from "./splices.mjs";

const WORKSHEET_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml";

const covers = (area, { row, col }) => row >= area[0] && row <= area[2] && col >= area[1] && col <= area[3];

// A sheet's cells held to its tables and pivot tables: their first and last rows and what a pivot table shows are Excel's to write.
function holdToOwned({ tables, pivots }, cells, sheet) {
  for (const cell of cells) {
    if (cell.kind === undefined || cell.kind === "result") continue;
    const place = { sheet, row: cell.row, col: cell.col };
    for (const { name, header, totals } of tables) {
      if (header && covers(header, cell)) throw new PatchError("table-header", { ...place, area: header, name });
      if (totals && covers(totals, cell)) throw new PatchError("table-totals", { ...place, area: totals, name });
    }
    const pivot = pivots.find((each) => covers(each.area, cell));
    if (pivot) throw new PatchError("pivot", { ...place, area: pivot.area, name: pivot.name });
  }
}

/**
 * The numbers of the formats that cells ([{ row, col }]) of sheet part `part` have, in their order: one the sheet does not have takes
 * its row's, or its column's (what a word typed there is read by, and written with).
 */
export async function stylesAt(pkg, part, cells) {
  const reader = createSheetPatch({ cells: cells.map(({ row, col }) => ({ row, col })) });
  for await (const block of pkg.blocks(part)) reader.write(block);
  return reader.end().cells.map(({ style }) => style ?? 0);
}

/**
 * `change` made in the workbook of package `pkg`: { sheets: [{ part, cells, results? (more cells of kind "result", in columns:
 * ./pack.mjs) }], add? ({ name }: an empty sheet, last), rename? ({ index, to }: a sheet called `to`, and everywhere named so), widths?
 * ({ part, columns: [{ col, width }] }: a sheet's columns that wide, in the file's own words: ./cols.mjs) }, a cell { row, col (from 0),
 * kind?, value?, result?, format? }:
 *   kind "number", "text", "bool", "error" (as the file writes it: "#N/A") with its `value`; "empty" (the content gone, the format
 *   left); "formula" (`value` its text without "=", `result` { kind, value } or null: not calculated); "result" (a formula's result
 *   alone, `result` as before; also of a cell in an array formula's area); none: the content as it is
 *   format { like?, number?, bold?, italic?, align?, ink?, ground? }: what of the cell's format is changed (./styles.mjs; `like` the number of another it takes whole); a cell with neither is only looked at
 * → { changed (Map: part name → its splices), added ([{ name, bytes }]), removed ([part name]), cells (one list for each of `sheets`:
 *   [{ row, col, style (the number of its format now), formula: { was, is } }]), results (one for each too: { styles (in the
 *   order of its results), places, lacking }: ./sheet.mjs), cols (the columns' runs then of the sheet `widths` names, or null), sheet (the one added: { name, part, sheetId }, or null), undo ({ changed, added, removed }: the same kind of patch, of the file this one makes) }. Nothing to change: all empty.
 */
export async function patchBook(pkg, { sheets = [], add = null, rename = null, widths = null }) {
  const facts = await readBookFacts(pkg);
  if (facts.refused) throw new PatchError(facts.refused);
  const { book } = facts;
  const changed = new Map();
  const added = [];
  const removed = [];
  const undo = { changed: new Map(), added: [], removed: [] };
  const note = (name, splices) => {
    if (countOf(splices)) changed.set(name, changed.has(name) ? joinedSplices(changed.get(name), splices) : splices);
  };

  let styles = null;
  const openedStyles = async () => (styles ??= book.styles ? openStyles(await partBytes(pkg, book.styles)) : { unlocked: () => false, restyle: () => { throw new PatchError("styles"); }, splices: () => splicesFrom([]) });

  // ---------- the cells ----------
  const cells = [];
  const results = [];
  const gone = []; // the formulas that are none any longer, or others, by sheet (an array formula's entry says that it is one)
  let calculated = false; // a formula's result, or a formula, is not what it was
  for (const { part, cells: wanted, results: more = null } of sheets) {
    const sheet = book.sheets.find((each) => each.part === part);
    if (!sheet || sheet.kind !== "worksheet") throw new PatchError("kind", { part });
    if (sheets.filter((each) => each.part === part).length > 1) throw new PatchError("value", { what: "twice", part });
    holdToOwned(await readOwned(pkg, part), wanted, sheet.name);
    // (the styles are read where a format changes, or a protected sheet's cells are held to theirs: nothing else asks them)
    let made;
    try {
      const reader = createSheetPatch({ cells: wanted, results: more, ...(wanted.some(({ format }) => format) ? { restyle: (await openedStyles()).restyle } : {}) });
      for await (const block of pkg.blocks(part)) reader.write(block);
      made = reader.end(reader.guarded ? { unlocked: (await openedStyles()).unlocked } : {});
    } catch (error) {
      if (error instanceof PatchError) throw new PatchError(error.reason, { sheet: sheet.name, ...error.detail });
      throw error;
    }
    cells.push(made.cells);
    results.push(made.results);
    note(part, made.splices);
    if (countOf(made.splices) === 0) continue;
    const lost = made.cells.filter(({ formula }, index) => formula.was && (!formula.is || wanted[index].kind === "formula")).map(({ row, col }) => [row, col]);
    if (lost.length) gone.push({ sheet: sheet.sheetId, cells: lost });
    calculated ||= lost.length > 0 || Boolean(more?.rows.length) || wanted.some(({ kind }) => kind === "result" || kind === "formula");
  }
  if (styles) note(book.styles, styles.splices());
  let cols = null;
  if (widths) {
    const sheet = book.sheets.find((each) => each.part === widths.part);
    if (!sheet || sheet.kind !== "worksheet") throw new PatchError("kind", { part: widths.part });
    const own = await patchCols(pkg.blocks(widths.part), widths.columns);
    note(widths.part, own.splices);
    cols = own.cols;
    // (the pictures over them that keep their size: ./anchors.mjs)
    if (countOf(own.splices)) for (const { kind, target } of await pkg.relationships(widths.part)) {
      if (kind !== "drawing" || !target || !pkg.has(target)) continue;
      const digit = digitOf((await readStyles(pkg, book.styles)).font);
      note(pkg.find(target).name, await patchAnchors(pkg.blocks(target), { was: own.was, now: own.cols, format: own.format, digit }));
    }
  }
  if (rename) {
    const named = await renameSheet(pkg, facts, rename, (name) => partBytes(pkg, name));
    for (const [name, splices] of named) if (countOf(splices)) changed.set(name, changed.has(name) ? joinedNames(changed.get(name), splices) : splices);
    calculated = true; // (what a formula says of a name in words, INDIRECT's, is Excel's to work out again)
  }

  // ---------- the parts that hold it together ----------
  const relations = relsOf(facts.main);
  let relationsBytes = null;
  const partsGone = [];
  const relationsAdded = [];
  const typesAdded = [];
  if (gone.length && facts.chain) {
    const { splices, empty } = await patchChain(pkg.blocks(facts.chain), gone);
    if (empty) {
      partsGone.push(facts.chain);
      removed.push(facts.chain);
      undo.added.push({ name: facts.chain, bytes: await partBytes(pkg, facts.chain) });
    } else note(facts.chain, splices);
  }
  if (calculated) note(facts.main, await patchCalcId(pkg.blocks(facts.main)));
  let sheet = null;
  if (add) {
    relationsBytes = await partBytes(pkg, relations);
    const rid = freeRelation(relationsBytes);
    const { splices, sheetId, space } = patchSheets(await partBytes(pkg, facts.main), { name: add.name, rid });
    note(facts.main, splices);
    const folder = `${facts.main.slice(0, facts.main.lastIndexOf("/") + 1)}worksheets/`;
    let number = book.sheets.length + 1;
    while (pkg.has(`${folder}sheet${number}.xml`)) number += 1;
    const part = `${folder}sheet${number}.xml`;
    added.push({ name: part, bytes: bytesOf(emptySheet(space)) });
    undo.removed.push(part);
    relationsAdded.push({ id: rid, type: relationType(relationsBytes, "worksheet"), target: targetFrom(facts.main, part) });
    typesAdded.push({ name: part, type: WORKSHEET_TYPE });
    sheet = { name: add.name, part, sheetId };
  }
  if (partsGone.length || relationsAdded.length) {
    relationsBytes ??= await partBytes(pkg, relations);
    note(pkg.find(relations).name, patchRelations(relationsBytes, facts.main, { gone: partsGone, added: relationsAdded }));
    const types = pkg.find("[Content_Types].xml").name;
    note(types, patchTypes(await partBytes(pkg, types), { gone: partsGone, added: typesAdded }));
  }
  for (const [name, splices] of changed) undo.changed.set(name, undoSplices(splices));
  return { changed, added, removed, cells, results, cols, sheet, undo };
}

// ---------- what was made, read back ----------
// Whether formula `at` of a batch is a cell of a shared formula that is not there ("c?…": ../store.mjs formulaOf), by its first bytes.
const isOrphan = ({ bytes, ends }, at) => {
  const from = at === 0 ? 0 : ends[at - 1];
  return bytes[from] === 99 && bytes[from + 1] === 63;
};
const sameValue = (read, asked) => {
  if (!asked) return read.kind === KIND.NONE;
  if (asked.kind === "number") return read.kind === KIND.NUMBER && read.num === asked.value;
  if (asked.kind === "bool") return read.kind === KIND.BOOL && read.num === (asked.value ? 1 : 0);
  if (asked.kind === "error") return read.kind === KIND.ERROR && read.text === asked.value;
  return read.kind === KIND.TEXT && read.text === asked.value.toWellFormed();
};

/**
 * The workbook a patch made, held to what was asked (`change` and `made`: what patchBook was given and gave) before it replaces the
 * file: `pkg` the package over it. Every part that was changed or put in reads to its end as the reader reads one (../xml.mjs: its
 * tags closed); a sheet's rows and cells are in order, each saying its own place, no cell points at a shared formula that is not there, every changed cell
 * reads as it was asked to, and so do the columns of the sheet whose widths were; the workbook lists the same sheets, with the one added, the one renamed by its new name. Throws PatchError "check" where it does not.
 */
export async function checkPatch(pkg, { sheets: changed = [], add = null, rename = null, widths = null }, made) {
  const sheets = widths && !changed.some(({ part }) => part === widths.part) ? [...changed, { part: widths.part, cells: [] }] : changed;
  const fail = (what, detail = {}) => new PatchError("check", { what, ...detail });
  const facts = await readBookFacts(pkg).catch((error) => { throw fail("workbook", { said: String(error?.message ?? error) }); });
  if (made.sheet && !facts.book.sheets.some((each, index) => index === facts.book.sheets.length - 1 && each.name === add.name && each.part === made.sheet.part)) throw fail("sheet");
  if (facts.book.sheets.some((each) => each.kind === "missing")) throw fail("sheet");
  if (rename && facts.book.sheets[rename.index]?.name !== rename.to) throw fail("sheet");
  const read = new Set();
  for (const [index, { part, cells: own, results = null }] of sheets.entries()) {
    if (!made.changed.has(part)) continue;
    read.add(part);
    // (the cells of a sheet come in order, or the look at their places below refuses it: one pointer goes along the asked ones)
    const wanted = wantedOf(own, results);
    const styleAt = (at) => (wanted.order[at] < own.length ? made.cells[index][wanted.order[at]].style : made.results[index].styles[wanted.order[at] - own.length]);
    let next = 0;
    let missed = null; // an asked cell that is not there, and should be
    const pass = (key) => {
      for (; next < wanted.count && wanted.rows[next] * 16384 + wanted.cols[next] < key; next += 1) {
        const cell = wanted.at(next);
        if (cell.kind !== undefined && cell.kind !== "empty" && !(cell.kind === "result" && !cell.result)) missed ??= cell;
      }
    };
    let problem = null;
    const reader = createSheetReader({
      limits: LIMITS,
      onBatch(batch) {
        for (let at = 0; at < batch.count; at += 1) {
          if (batch.f[at] === FORMULA_DROPPED) problem ??= { what: "formulas" };
          const own = batch.f[at] === 0 || batch.f[at] === FORMULA_DROPPED ? 0 : batch.f[at];
          if (own && isOrphan(batch.formulas, own - 1)) problem ??= { what: "shared", row: batch.row[at], col: batch.col[at] };
          const key = batch.row[at] * 16384 + batch.col[at];
          pass(key);
          if (next >= wanted.count || wanted.rows[next] !== batch.row[at] || wanted.cols[next] !== batch.col[at]) continue;
          const cell = wanted.at(next);
          const style = styleAt(next);
          next += 1;
          const formula = own && cell.kind !== "result" ? formulaOf(textOf(batch.formulas, own - 1)) : null;
          const kind = batch.kind[at];
          const text = kind === KIND.TEXT || kind === KIND.ERROR ? textOf(batch.texts, batch.num[at]) : null;
          const value = { kind, num: batch.num[at], text };
          const right =
            batch.xf[at] === style &&
            (cell.kind === undefined ||
              (cell.kind === "result" ? sameValue(value, cell.result)
                : cell.kind === "formula" ? formula?.type === "normal" && formula.text === cell.value.replace(/\r\n?/g, "\n").toWellFormed() && sameValue(value, cell.result)
                  : cell.kind !== "empty" && !formula && sameValue(value, cell)));
          if (!right) problem ??= { what: "cell", row: batch.row[at], col: batch.col[at] };
        }
      },
    });
    // the reader's look (what the cells are) and the patch's own (where they are: each place said once, in order), over the same bytes
    const xml = createXmlReader(reader.handler);
    const places = createSheetPatch({});
    try {
      for await (const block of pkg.blocks(part)) {
        places.write(block);
        if (!xml.state.halted) xml.write(block);
      }
      const { facts: held } = places.end();
      if (widths?.part === part && held.protection?.columns === false) throw new PatchError("columns-locked");
      xml.end();
    } catch (error) {
      if (error?.reason === "columns-locked") throw error;
      throw fail(error instanceof PatchError ? error.reason : "part", { part, said: String(error?.message ?? error) });
    }
    const meta = reader.finish();
    if (meta.degraded) throw new PatchError("part", { why: meta.degraded.reason });
    if (meta.unordered) throw fail("order", { part });
    if (widths?.part === part && JSON.stringify(meta.head.cols) !== JSON.stringify(made.cols)) throw fail("cols", { part });
    if (problem) throw fail(problem.what, { part, ...problem });
    pass(Infinity);
    if (missed) throw fail("cell", { part, row: missed.row, col: missed.col });
  }
  for (const name of [...made.changed.keys(), ...made.added.map((each) => each.name)]) {
    if (read.has(name) || /\.vml$/i.test(name)) continue; // (which may be no XML that closes its tags)
    await pkg.parse(name, {}).catch((error) => { throw fail("part", { part: name, said: String(error?.message ?? error) }); });
  }
  if (made.removed.some((name) => pkg.has(name))) throw fail("removed");
}
