import { DECIMALS_MOST, NUMBER_KINDS, inkOf, lookOfFormat, numberOf, plainDecimals, shownDecimals, withDecimals } from "../formats/xlsx/looks.mjs";
import { formatWritten } from "../formats/xlsx/patch/index.mjs";
import { ALIGNS, isHex } from "../formats/xlsx/patch/xf.mjs";
import { SHEET_COLORS } from "../shared/sheet-colors.mjs";
import { inTurns } from "./in-turns.mjs";
import { refused } from "./sheet-said.mjs";

// How the cells of a workbook look, changed (docs/folders.md "Editing a workbook", "A look"): an edit of ./sheet-writes.mjs's that lends
// this its ways (`lent`), one op of its own:
//   { kind: "look", request, sheet, version, marks, cells: [{ r, c }], look, view, anyway }
// `look` one or more of
//   bold, italic   true, false, or "toggle": on unless every cell that holds something has it (of cells that hold nothing: every one)
//   align          where the words stand across the cell: "left", "center", "right", or "auto", as Excel puts them (a number at the right)
//   ink            the colour of the words: one of the menu's eight by its name (../shared/sheet-colors.mjs), or "auto", none of their own
//   ground         the colour the cell stands on: one of the eight, or "none", whatever fill it has
//   number         one of the menu's formats (../formats/xlsx/looks.mjs NUMBER_KINDS)
//   decimals       1 or -1: one decimal more or fewer, each cell's own format so changed; the numbers in General all as many
// What a cell holds stays: its value, its formula and the result of it. No formula is calculated (Excel calculates none either), and the
// answer is one of an edit of words. Cells already so are not written; none left: { ok: true, same: true }.
// Held by what holds an edit of words, but:
//   - a protected sheet takes a look only where it lets formats be changed ("look-locked"), and then of its locked cells too, as Excel does;
//     an array's cells, a table's header, a pivot table's take one (nothing they say is changed);
//   - a merged area's look is its first cell's;
//   - another page's words in a cell are no conflict (they stay); another program's version is one as ever: the cells may be others now;
//   - in a workbook calculated as it is displayed a number format would change its numbers: "as-shown".
//
// gallery cells (`current`: against the file as it is) gives several looks of a sheet at once, by areas, in place of cells and look:
//   looks: [{ area: [top, left, bottom, right], look }], reach: { rows, cols }
// Its looks say two things more than the menu's: any colour, by its six hex digits (ink, ground), and `code` in place of `number`, a number
// format's own code, one the file has or one that is written ("format-code": it is neither).
// Where two cover a cell the later one's word stands. A bottom or a right of null (a whole column, a whole row) goes as far as the sheet has
// cells, as the page's does, or as `reach` says (the cells the same command is about to write); nothing there: "look-empty". Of a merged
// area an area gives its look to the first cell alone, where it has that ("covered": it has nothing else). `areas` in the answer: what each
// came to.

const TOGGLES = new Set([true, false, "toggle"]);
const COLORS = new Map(SHEET_COLORS.map((each) => [each.name, each]));
const hexOf = (value, of) => COLORS.get(value)?.[of] ?? (isHex(value) ? value : null);
/** The cells the command gives a look at once, at most. */
const AREA_CELLS_MOST = 100_000;
const CODE_MOST = 255;
const ROWS = 1_048_576;
const COLS = 16_384;

// `look` as it was sent, or null where it is not one. `command`: gallery cells' own.
function lookGiven(look, command = false) {
  if (!look || typeof look !== "object") return null;
  const { bold, italic, align, ink, ground, number, code, decimals } = look;
  if ([bold, italic].some((each) => each !== undefined && !TOGGLES.has(each))) return null;
  if (align !== undefined && !ALIGNS.includes(align)) return null;
  const isColor = (value) => COLORS.has(value) || (command && isHex(value));
  if ((ink !== undefined && ink !== "auto" && !isColor(ink)) || (ground !== undefined && ground !== "none" && !isColor(ground))) return null;
  if (number !== undefined && !NUMBER_KINDS.includes(number)) return null;
  if (code !== undefined && !(command && typeof code === "string" && code !== "" && code.length <= CODE_MOST)) return null;
  if (decimals !== undefined && decimals !== 1 && decimals !== -1) return null;
  if ([bold, italic, align, ink, ground, number, code, decimals].every((each) => each === undefined) || [number, code, decimals].filter((each) => each !== undefined).length > 1) return null;
  return { bold, italic, align, ink, ground, number, code, decimals };
}
const changesNumbers = ({ number, code, decimals }) => number !== undefined || code !== undefined || decimals !== undefined;
// Look `over` on top of `under` (null: none): what it says stands, a number format whichever way the one below said its own.
function lookOver(under, over) {
  const said = Object.fromEntries(Object.entries(over).filter(([, value]) => value !== undefined));
  return { ...under, ...(changesNumbers(over) ? { number: undefined, code: undefined, decimals: undefined } : {}), ...said };
}
// `looks` as the command sends them, each look read; null: they are none.
function looksGiven(looks) {
  if (!Array.isArray(looks) || !looks.length) return null;
  const out = looks.map((each) => ({ area: each?.area, look: lookGiven(each?.look, true) }));
  const well = ({ area, look }) => {
    if (!look || !Array.isArray(area) || area.length !== 4) return false;
    const [top, left, bottom, right] = area;
    return placeGiven({ r: top, c: left }) && placeGiven({ r: bottom ?? top, c: right ?? left }) && (bottom ?? top) >= top && (right ?? left) >= left;
  };
  return out.every(well) ? out : null;
}
// An area as far as the sheet goes (`rows`, `cols`), or null: nothing is there.
const reached = ([top, left, bottom, right], { rows, cols }) => {
  const area = [top, left, bottom ?? rows - 1, right ?? cols - 1];
  return area[2] >= top && area[3] >= left ? area : null;
};
const placeGiven = (each) => each && Number.isInteger(each.r) && Number.isInteger(each.c) && each.r >= 0 && each.r < ROWS && each.c >= 0 && each.c < COLS;

/** What a cell's format is in the menu's terms, for the page before anything is changed. */
export const lookOfPlace = (entry, display, xf) => lookOfFormat(entry.book.styles, display, xf);

/** `desk` (./folder-sheets.mjs), `AGAIN` (the edit starts over), `most` cells of one edit, `lent` (./sheet-writes.mjs). */
export function createSheetLooks({ desk, AGAIN, most, lent }) {
  const { editsOf, openElsewhere, heldOpen, sheetFor, placesOf, conflictsOf, formatsOf, commit } = lent;

  async function look(entry, op, holding) {
    const looks = op.current === true ? looksGiven(op.looks) : null;
    const wanted = looks ? null : lookGiven(op.look);
    let given = Array.isArray(op.cells) ? op.cells : [];
    if (!looks) {
      if (!wanted || !given.length || !given.every(placeGiven)) return refused("body");
      if (given.length > most) return refused("too-many", { most });
      if (new Set(given.map(({ r, c }) => r * COLS + c)).size !== given.length) return refused("body");
    }
    if (await openElsewhere(entry, op.anyway === true)) return heldOpen();
    const { index, sheet, facts, refusal } = await sheetFor(entry, op.sheet, holding, op);
    if (refusal) return refusal;
    const edits = editsOf(entry);
    const { serial } = entry;
    const moved = () => entry.edits !== edits || entry.serial !== serial;
    if (facts.protection && !facts.protection.format) return refused("look-locked");
    const numbers = looks ? looks.some((each) => changesNumbers(each.look)) : changesNumbers(wanted);
    if (numbers && entry.book.calc?.asShown) return refused("as-shown");
    for (const { code } of looks ? looks.map((each) => each.look) : [wanted]) if (code !== undefined && !codeWritten(entry, code)) return refused("format-code", { code });
    let areas = null;
    if (looks) {
      const { extent } = sheet.store;
      const far = (name) => Math.max(extent[name], Number.isInteger(op.reach?.[name]) ? op.reach[name] : 0);
      areas = looks.map(({ area }) => reached(area, { rows: far("rows"), cols: far("cols") }));
      if (areas.includes(null)) return refused("look-empty", { name: entry.book.sheets[index].name });
      if (areas.reduce((sum, [top, left, bottom, right]) => sum + (bottom - top + 1) * (right - left + 1), 0) > AREA_CELLS_MOST) return refused("too-many", { most: AREA_CELLS_MOST });
      given = await inTurns(cellsOf(looks, areas));
    }
    const cells = given.map(({ r, c, wanted: own }) => ({ r, c, text: "", wanted: own }));
    const found = await inTurns(placesOf(sheet, cells));
    if (moved()) return AGAIN;
    const places = looks ? found.places.filter(({ from }) => !found.firsts.has(from)) : found.places; // (B:B says nothing of a title that lies over A1:D1)
    if (!places.length) return refused("covered", { area: found.firsts.values().next().value });
    // (within Gallery's own versions nothing is in conflict: what a cell holds is not touched)
    if (op.current !== true && op.version !== desk.versionOf(entry) && !edits.line.has(op.version)) {
      const { list: conflicts, across } = await conflictsOf(entry, index, sheet, places, cells, op);
      if (moved()) return AGAIN;
      if (conflicts.length) return refused("changed", { column: conflicts.some(({ c }) => across.get(c) !== c) }, { version: desk.versionOf(entry), sheet: index });
    }
    const { formats, refusal: unread } = await formatsOf(entry, index, sheet, places);
    if (unread) return unread;
    if (moved()) return AGAIN;
    const display = await desk.displayOf(entry);
    const at = places.map(({ row, col, from }, i) => ({ row, col, xf: formats[i], cell: sheet.store.cell(row, col), wanted: from.wanted }));
    const list = [];
    for (const [own, its] of looks ? Map.groupBy(at, (each) => each.wanted) : [[wanted, at]]) {
      const part = await inTurns(listOf(entry, display, index, its, own));
      if (moved()) return AGAIN;
      if (part.why) return refused(...part.why);
      for (const each of part.list) list.push(each);
    }
    const said = areas ? { areas } : {};
    if (!list.length) return { ok: true, same: true, version: desk.versionOf(entry), sheet: index, ...said };
    const answer = await commit(entry, op, {
      index, places: list.map(({ row, col }) => ({ sheet: index, row, col })), list, edits, serial,
      outcome: { values: [], unknown: [], depends: edits.depends }, // nothing any formula reads is another
      quiet: !numbers, // (words typed into a percent are other words than into a number)
    }, holding);
    return answer.ok ? { ...answer, ...said } : answer;
  }
  // Whether number format `code` is one the file has, or one that is written into it.
  const codeWritten = (entry, code) =>
    // eslint-disable-next-line no-control-regex
    entry.book.styles?.formats?.some(([, own]) => own === code) === true || (!/[\u0000-\u001f\ufffe\uffff]/.test(code) && formatWritten(code));
  // The cells of `areas`, each once, with the look `looks` give it together (`wanted`: one object for all the cells that have the same).
  function* cellsOf(looks, areas) {
    const cells = new Map();
    const over = new Map(); // a look (null: none yet) → the place in `looks` of the one laid over it → the two together
    let done = 0;
    for (const [at, [top, left, bottom, right]] of areas.entries()) {
      for (let r = top; r <= bottom; r += 1) {
        for (let c = left; c <= right; c += 1) {
          const key = r * COLS + c;
          const under = cells.get(key)?.wanted ?? null;
          if (!over.has(under)) over.set(under, new Map());
          const own = over.get(under);
          if (!own.has(at)) own.set(at, lookOver(under, looks[at].look));
          cells.set(key, { r, c, wanted: own.get(at) });
          if ((done += 1) % 1_024 === 0) yield;
        }
      }
    }
    return [...cells.values()];
  }

  // The edits that give the cells `at` ([{ row, col, xf, cell }]) the look `wanted`: { list }, or { why } (a refusal's reason and detail).
  function* listOf(entry, display, index, at, wanted) {
    const { styles } = entry.book;
    const styleOf = (xf) => styles?.xfs?.[xf];
    const deciding = at.some(({ cell }) => cell) ? at.filter(({ cell }) => cell) : at;
    const on = {};
    for (const name of ["bold", "italic"]) {
      if (wanted[name] !== undefined) on[name] = wanted[name] === "toggle" ? !deciding.every(({ xf }) => styleOf(xf)?.[name] === true) : wanted[name];
    }
    const number = wanted.number === undefined ? wanted.code : numberOf(wanted.number, { lang: desk.lang(), formats: styles?.formats });
    const [ink, ground] = [hexOf(wanted.ink, "ink"), hexOf(wanted.ground, "ground")];
    const decimals = wanted.decimals === undefined ? null : yield* decimalsOf(entry, display, at, wanted.decimals);
    if (decimals?.why) return decimals;
    const list = [];
    for (const [i, { row, col, xf }] of at.entries()) {
      if (i % 256 === 255) yield;
      const format = {};
      for (const [name, value] of Object.entries(on)) if ((styleOf(xf)?.[name] === true) !== value) format[name] = value;
      if (wanted.align !== undefined && (styleOf(xf)?.align ?? "auto") !== wanted.align) format.align = wanted.align;
      if (wanted.ink !== undefined && inkOf(styleOf(xf)) !== inkOf({ ink })) format.ink = ink;
      if (wanted.ground !== undefined && ((styleOf(xf)?.ground ?? null) !== ground || (ground === null && styleOf(xf)?.patterned))) format.ground = ground;
      const code = decimals ? decimals.codes.get(i) : number;
      if (code !== undefined && !(typeof code === "number" ? (styleOf(xf)?.format ?? 0) === code : display.codeOf(xf) === code)) format.number = code;
      if (Object.keys(format).length) list.push({ sheet: index, row, col, format });
    }
    return { list };
  }

  // The number formats that show one decimal more or fewer: { codes: the place in `at` → its code }, or { why }.
  function* decimalsOf(entry, display, at, step) {
    const codes = new Map();
    const known = new Map(); // a code → withDecimals of it
    const general = new Map([[false, []], [true, []]]); // the numbers in General: [their place in `at`, their decimals], those shown as 1E+20 apart
    let bound = "none";
    for (const [i, { xf, cell }] of at.entries()) {
      if (i % 32 === 31) yield;
      const code = display.codeOf(xf);
      if (!known.has(code)) known.set(code, withDecimals(code, step));
      const made = known.get(code);
      if (made.code) codes.set(i, made.code);
      else if (made.why !== "none") bound = made.why;
      else if (cell && /^General$/i.test(code)) {
        const shown = display.show(cell);
        const own = shown.type === "number" ? shownDecimals(shown.text) : null;
        if (own) general.get(own.exponent).push([i, own.places]);
      }
    }
    for (const [exponent, own] of general) {
      if (!own.length) continue;
      const places = own.reduce((least, [, each]) => Math.max(least, each), 0) + step;
      if (places < 0 || places > DECIMALS_MOST) bound = step < 0 ? "least" : "most";
      else for (const [i] of own) codes.set(i, plainDecimals(places, exponent));
    }
    if (!codes.size) return { why: ["decimals", { what: bound }] };
    const own = new Set((entry.book.styles?.formats ?? []).map(([, code]) => code));
    if ([...new Set(codes.values())].some((code) => !own.has(code) && !formatWritten(code))) return { why: ["decimals-code"] };
    return { codes };
  }

  return { look };
}
