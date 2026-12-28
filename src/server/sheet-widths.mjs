import { digitOf } from "../formats/xlsx/digits.mjs";
import { COLUMNS_MOST, FIT_MOST, LEAST, TAKEN, charactersOfPx, mostOf, plainPx, pxOfCharacters, pxOfWidth, widthOfPx } from "../shared/column-widths.mjs";
import { inTurns } from "./in-turns.mjs";
import { refused } from "./sheet-said.mjs";

// Columns of a sheet drawn wider or narrower (docs/folders.md "Editing a workbook", "A column's width"): an edit of ./sheet-writes.mjs's
// that lends this its ways (`lent`), one op of its own:
//   { kind: "widths", request, sheet, version, columns: [{ c (from 0), px }], view, anyway }
// `px` as the page draws them (whole ones, ../shared/column-widths.mjs LEAST to mostOf); the file says them in characters of its own font.
// → an answer of an edit, no cell in it, `facts` with the sheet's columns as they are then. What any cell holds stays, no formula is
// calculated, and the calculation chain is as it was. Columns so wide already, and hidden ones, are not written; none left: { ok: true,
// same: true }.
// Held by what holds an edit of words, but:
//   - a protected sheet takes it only where it lets its columns be changed ("columns-locked");
//   - another page's edits are no conflict (two that draw one column: the later one stands); another program's version always is one
//     ("columns-changed"): which column this one is now is not known, and to draw it again is little work.
// gallery cells (`current`: against the file as it is) says a column's width as Excel's own 列宽 does, { c, characters }, or { c, fit: true }:
// as wide as what the column shows (fitted below). Its answer has `columns` too: [{ c, characters (null: not written, for it has nothing to
// fit to, or it is `hidden`) }].

const given = (each, current) => each && Number.isInteger(each.c) && each.c >= 0 && each.c < COLUMNS_MOST && (current ? each.fit === true || each.characters > 0 : Number.isInteger(each.px) && each.px >= LEAST);

// Nothing here can measure a font (the page does, on a double click): a character's width is guessed from the digit's, which the file's
// columns are counted in, a Chinese one's as the font is high (Calibri's 15 px over 7). Digits are what they are: a number shows whole.
const WIDE = /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6\u{1f300}-\u{1faff}\u{20000}-\u{3fffd}]/u;
const SHARES = [[/[MWmw@%]/, 1.65], [/[A-Z&]/, 1.25], [/[ijl.,:;'|! ]/, 0.6]];
const shareOf = (char) => (WIDE.test(char) ? 2.15 : SHARES.find(([own]) => own.test(char))?.[1] ?? 1);
const digitsOf = (words) => [...words].reduce((sum, char) => sum + shareOf(char), 0);
/** px each of `columns` (a Set) of `sheet` needs for what it shows: Map(column → px), the ones with nothing in them left out (a generator). */
function* fitted(display, { store }, styles, columns, digit) {
  const wide = new Map();
  const over = new Set(); // the titles that lie over several columns: no one column's to fit
  const { mergeAreas } = store;
  for (let at = 0; at + 3 < mergeAreas.length; at += 4) if (mergeAreas[at + 1] !== mergeAreas[at + 3]) over.add(mergeAreas[at] * COLUMNS_MOST + mergeAreas[at + 1]);
  for (let from = 0; from < store.extent.rows; from += 256) {
    store.each(from, from + 255, (cell) => {
      if (!columns.has(cell.col) || over.has(cell.row * COLUMNS_MOST + cell.col)) return;
      const bold = styles?.xfs?.[cell.xf]?.bold === true ? 1.08 : 1;
      for (const line of display.show(cell, { most: FIT_MOST }).text.split(/\r?\n/)) wide.set(cell.col, Math.max(wide.get(cell.col) ?? 0, digitsOf(line) * bold));
    }, { most: FIT_MOST });
    yield;
  }
  return new Map([...wide].filter(([, digits]) => digits > 0).map(([c, digits]) => [c, Math.max(LEAST, Math.min(FIT_MOST, mostOf(digit), Math.ceil(digits * digit) + TAKEN))]));
}

// The columns' runs `cols` as the patch cut them, each on the ground the run it was cut from has (`runs`: the head's, ./sheet-grounds.mjs).
const grounded = (cols, runs) => cols.map((run) => {
  const ground = runs.find(({ min, max }) => run.min >= min && run.min <= max)?.ground;
  return ground ? { ...run, ground } : run;
});

/** `desk` (./folder-sheets.mjs), `AGAIN` (the edit starts over), `most` bytes of a sheet's part that is written, `lent` (./sheet-writes.mjs). */
export function createSheetWidths({ desk, AGAIN, most, lent }) {
  const { editsOf, openElsewhere, heldOpen, sheetFor, writeOut, finished, land } = lent;
  return async function widths(entry, op, holding) {
    const current = op.current === true;
    let columns = Array.isArray(op.columns) ? op.columns : [];
    if (!columns.length || columns.length > COLUMNS_MOST || !columns.every((each) => given(each, current)) || new Set(columns.map(({ c }) => c)).size !== columns.length) return refused("body");
    if (await openElsewhere(entry, op.anyway === true)) return heldOpen();
    const { index, sheet, facts, refusal } = await sheetFor(entry, op.sheet, holding, op);
    if (refusal) return refusal;
    const edits = editsOf(entry);
    if (facts.protection && !facts.protection.columns) return refused("columns-locked");
    if (!current && op.version !== desk.versionOf(entry) && !edits.line.has(op.version)) return refused("columns-changed", {}, { version: desk.versionOf(entry), sheet: index });
    const digit = digitOf(entry.book.styles?.font);
    const { serial } = entry;
    const { head } = sheet;
    const runs = head?.cols ?? [];
    const runOf = (c) => runs.find((each) => c >= each.min && c <= each.max);
    let said = {};
    if (current) {
      const fits = columns.some(({ fit }) => fit) ? await inTurns(fitted(await desk.displayOf(entry), sheet, entry.book.styles, new Set(columns.filter(({ fit }) => fit).map(({ c }) => c)), digit)) : null;
      if (entry.edits !== edits || entry.serial !== serial) return AGAIN;
      const hidden = (c) => runOf(c)?.hidden === true;
      const all = columns.map(({ c, characters, fit }) => ({ c, px: hidden(c) ? null : fit ? fits.get(c) ?? null : pxOfCharacters(characters, digit) }));
      said = { columns: all.map(({ c, px }) => ({ c, characters: px === null ? null : charactersOfPx(px, digit), ...(hidden(c) ? { hidden: true } : {}) })) };
      columns = all.filter(({ px }) => px !== null);
    }
    if (columns.some(({ px }) => px > mostOf(digit))) return refused("body");
    const wanted = columns.filter(({ c, px }) => {
      const run = runOf(c);
      return !run?.hidden && (run ? pxOfWidth(run.width ?? 0, digit) : plainPx(head, digit)) !== px;
    });
    if (!wanted.length) return { ok: true, same: true, version: desk.versionOf(entry), sheet: index, ...said };
    const { part, size } = entry.book.sheets[index];
    if (size > most) return refused("sheets-large", { most });
    const answer = await desk.paused(entry, async () => {
      if (entry.edits !== edits || entry.serial !== serial || entry.changed) return AGAIN;
      const was = desk.versionOf(entry);
      const out = await writeOut(entry, { change: { sheets: [], widths: { part, columns: wanted.map(({ c, px }) => ({ col: c, width: widthOfPx(px, digit) })) } } });
      if (out.refusal) return out.refusal;
      return finished(entry, out.made, { index, view: op.view, was }, async () => {
        const records = new Map();
        const cols = { index, is: grounded(out.result.cols, runs), was: runs };
        const back = await land(entry, out, { records, was: records, bytes: 0, more: false, release: new Set(), loose: edits.loose, depends: edits.depends, cells: [], sheet: index, cols, quiet: true, view: typeof op.view === "string" ? op.view : null });
        return { records, places: [], back };
      });
    });
    return answer.ok ? { ...answer, ...said } : answer;
  };
}

/** What a step that turns `cols` (what land is given) back sets: its own two sides the other way round. */
export const turnedCols = (cols) => (cols ? { index: cols.index, is: cols.was, was: cols.is } : null);
