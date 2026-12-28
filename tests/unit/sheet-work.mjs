import "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { moveFormula, parseFormula, checkFormula, takenFormula } from "../../src/formats/xlsx/formula/index.mjs";
import { createSheetPatch } from "../../src/formats/xlsx/patch/sheet.mjs";
import { spliceBytes } from "../../src/formats/xlsx/patch/splices.mjs";
import { lettersOf } from "../../src/formats/xlsx/sheet.mjs";
import { movedFormulas } from "../../src/server/sheet-formulas.mjs";
import { stopSheetPool } from "../../src/server/sheet-pool.mjs";
import { STYLES, book, inl, num, row, ws } from "../fixtures/xlsx/book.mjs";
import { openDesk } from "../fixtures/xlsx/edit/desk.mjs";
import { zipBuffer } from "../fixtures/xlsx/zipwrite.mjs";
import { removedAtExit } from "./workspace-env.mjs";

// How often the slow steps of a workbook's edits and windows are taken, counted and never timed (docs/folders.md "Excel workbooks"), and that
// what comes out is, byte for byte and cell for cell, what comes of taking them each time:
//   - a format is made once for the cells of one format given the same change, and two changes are never taken for one, whatever they say;
//   - the formats of empty cells are read ahead where the keys are: eight of them to the right are one look at the sheet;
//   - a choice met before is neither looked up nor formatted, and one first met in a cell that shows nothing still comes in by the next;
//   - a window of a wide sheet reads the words of its own columns alone;
//   - a formula filled down is read once, and a check of one reads its words once.

const temporary = removedAtExit(await fs.mkdtemp(path.join(os.tmpdir(), "gallery-sheet-work-")));
let folders = 0;
const desk = (bytes, options) => openDesk(path.join(temporary, `b${(folders += 1)}`), bytes, options);
/** How often method `name` of `owner` is called while `work` runs, of the calls `counts` (this, its arguments) takes: [its answer, the count]. */
async function counted(owner, name, work, counts = () => true) {
  const own = owner[name];
  let count = 0;
  owner[name] = function counting(...given) {
    if (counts(...given)) count += 1;
    return own.apply(this, given);
  };
  try {
    return [await work(), count];
  } finally {
    owner[name] = own;
  }
}
// The words of cells are read from their bytes in this thread (src/formats/xlsx/strings.mjs textOf); a file's own are the workers'.
const wordsRead = (work) => counted(TextDecoder.prototype, "decode", work);

// ---------- a format made once ----------
{
  const [ROWS, COLS] = [1_000, 10];
  const sheet = Buffer.from(ws(Array.from({ length: ROWS }, (_, r) => row(r + 1, Array.from({ length: COLS }, (__, c) => num(`${lettersOf(c)}${r + 1}`, r + c, c % 4)))).join("")));
  // As the styles part does it: the same change of the same format is the same number, any other its own (`own`: said for this cell alone, and passed over).
  const made = (formats, { apart = false } = {}) => {
    const numbers = new Map();
    let asked = 0;
    const restyle = (xf, { own, ...format }) => {
      asked += 1;
      const key = JSON.stringify([xf, format]);
      if (!numbers.has(key)) numbers.set(key, 100 + numbers.size);
      return numbers.get(key);
    };
    const cells = Array.from({ length: ROWS * COLS }, (_, at) => ({ row: Math.floor(at / COLS), col: at % COLS, format: { ...formats[at % formats.length], ...(apart ? { own: at } : {}) } }));
    const patch = createSheetPatch({ cells, restyle });
    patch.write(sheet);
    return { bytes: Buffer.from(spliceBytes(sheet, patch.end().splices)), asked, kinds: numbers.size };
  };
  const same = (formats, about) => {
    const [together, apart] = [made(formats), made(formats, { apart: true })];
    assert.equal(apart.asked, ROWS * COLS);
    assert.ok(together.bytes.equals(apart.bytes), `${about}: the bytes of a sheet whose every format is made anew`);
    assert.equal(together.asked, together.kinds, `${about}: each made once`);
    return together.asked;
  };
  assert.equal(same([{ bold: true }], "10,000 cells made bold"), 4, "four formats, four changes");
  same([{ number: 14 }, { number: "0.0%" }], "two formats by turns, as a pasted block has them");
  // Nothing of a change passed over: other keys, other values, null and none, and fields there are none of yet.
  same([
    { bold: true }, { bold: false }, { italic: true }, { bold: true, italic: true }, { bold: true, italic: false }, { number: 9 }, { number: "9" }, { number: 9, bold: true },
    { later: "a" }, { later: "b" }, { later: null }, { later: "a", bold: true }, { later: { deep: 1 } }, { later: { deep: 2 } }, { other: "a" },
  ], "changes that differ in one thing each");
}

// ---------- the formats of empty cells ----------
{
  // A to T filled; empty past them: a format for BP to BR, one for the last columns, one for row 5, a merged area at CA2.
  const cols = '<cols><col min="68" max="70" width="9" style="5"/><col min="16380" max="16384" width="9" style="10"/></cols>';
  const rows = Array.from({ length: 40 }, (_, r) => (r === 4 ? '<row r="5" s="2" customFormat="1"/>' : row(r + 1, [...Array.from({ length: 20 }, (__, c) => num(`${lettersOf(c)}${r + 1}`, r + c)), ...(r === 1 ? ['<c r="CA2" s="9"/>'] : [])])));
  const bytes = zipBuffer(book({ sheets: [{ name: "S", xml: ws(rows.join(""), { head: cols, tail: '<mergeCells count="1"><mergeCell ref="CA2:CB3"/></mergeCells>' }) }], styles: STYLES }));
  const ready = async (at, [r, c]) => {
    const { version, ...answer } = await at.sheets.edit("doc", { kind: "ready", sheet: "S", r, c });
    assert.equal(answer.ok, true, JSON.stringify(answer));
    return answer;
  };
  const looks = (at) => at.jobs.filter((type) => type === "styles").length;
  const at = await desk(bytes);
  await at.window();
  await ready(at, [1, 66]);
  const before = looks(at);
  const walked = Array.from({ length: 8 }, (_, i) => [1, 67 + i]);
  for (const cell of walked) await ready(at, cell);
  assert.equal(looks(at), before, "eight empty cells to the right of one asked for: no look at the sheet more");
  const others = [[0, 16_383], [0, 16_379], [0, 16_378], [1, 30], [4, 200], [1, 78], [2, 79], [500, 69]]; // the last column, a jump back, row 5, the merged area by both its ends, a row past the sheet's
  const said = [];
  for (const cell of [...walked, ...others]) said.push(await ready(at, cell));
  for (const [i, cell] of [...walked, ...others].entries()) {
    const alone = await desk(bytes);
    await alone.window();
    assert.deepEqual(said[i], await ready(alone, cell), `${lettersOf(cell[1])}${cell[0] + 1}: as a server says that is asked for it alone`);
  }
  assert.deepEqual([said[0], said[8], said[12]].map(({ look }) => [look?.bold === true, look?.italic === true, look?.number]), [[true, false, "general"], [false, true, "general"], [false, false, "percent"]], "BP2's, XFD1's and row 5's own");
  // Several far from one another in one edit: each in its own format.
  const wide = await desk(bytes);
  await wide.window();
  assert.equal((await wide.type("S", { AZ1: "1", BQ300: "2", XFD9: "3", GR5: "4" })).ok, true);
  assert.equal(looks(wide), 1, "asked for together");
  const own = async (address) => (await wide.sheets.rows("doc", { sheet: 0, ...(({ r, c }) => ({ from: r, to: r, c0: c, c1: c }))(placed(address)) }))[1].rows[0].cells[0];
  assert.deepEqual(await Promise.all(["AZ1", "BQ300", "XFD9", "GR5"].map(async (address) => { const { t, b, i } = await own(address); return [t, b ?? 0, i ?? 0]; })), [["1", 0, 0], ["2", 1, 0], ["3", 0, 1], ["4%", 0, 0]]);
}
function placed(address) {
  const [, letters, digits] = /^([A-Z]+)(\d+)$/.exec(address);
  return { r: Number(digits) - 1, c: [...letters].reduce((sum, letter) => sum * 26 + letter.charCodeAt(0) - 64, 0) - 1 };
}

// ---------- the choices of a cell ----------
{
  const LONG = 3_000;
  const list = (at, text) => `<dataValidation type="list" allowBlank="1" showErrorMessage="1" sqref="${at}"><formula1>${text}</formula1></dataValidation>`;
  // D!A: 12 words 250 times each; B: 7 hidden by its format, shown in B3, a 5 always hidden, an empty cell between.
  const hidden = STYLES.replace(/<numFmts count="(\d+)">/, (_, count) => `<numFmts count="${Number(count) + 1}"><numFmt numFmtId="199" formatCode=";;;"/>`).replace(/<cellXfs count="(\d+)">([\s\S]*?)<\/cellXfs>/, (_, count, xfs) => `<cellXfs count="${Number(count) + 1}">${xfs}<xf numFmtId="199" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs>`);
  const last = Number(/<cellXfs count="(\d+)"/.exec(hidden)[1]) - 1;
  const names = Array.from({ length: 12 }, (_, at) => `门店 ${at}`);
  const second = [num("B1", 7, last), num("B2", 5, last), num("B3", 7), null, num("B5", 3), num("B6", 7, 2)];
  const data = Array.from({ length: LONG }, (_, r) => row(r + 1, [inl(`A${r + 1}`, names[r % 12]), ...(second[r] ? [second[r]] : [])])).join("");
  const at = await desk(zipBuffer(book({
    sheets: [{ name: "S", xml: ws(row(1, [inl("C1", "x")]), { tail: `<dataValidations count="2">${list("A1", `D!$A$1:$A$${LONG}`)}${list("B1", "D!$B$1:$B$6")}</dataValidations>` }) }, { name: "D", xml: ws(data) }],
    styles: hidden,
  })));
  await at.window(0);
  await at.window(1);
  const ask = (c) => at.sheets.edit("doc", { kind: "choices", sheet: "S", r: 0, c });
  const [first, read] = await wordsRead(() => ask(0));
  assert.deepEqual([first.items, first.total, first.strict], [names, 12, true], "each once, in the order they stand");
  assert.ok(read <= LONG + 4 * names.length, `a word met before is read as a value alone (${read} reads of ${LONG} cells)`);
  const other = await ask(1);
  assert.deepEqual([other.items, other.total], [["7", "3"], 2], "7 by the first cell that shows it, as that one does; 5, never shown, not at all");
}

// ---------- a window of a wide sheet ----------
{
  const [ROWS, COLS] = [40, 300];
  const words = (r, c) => `文${r}-${c}`;
  const wide = (order) => ws(order.map((r) => row(r + 1, Array.from({ length: COLS }, (_, c) => inl(`${lettersOf(c)}${r + 1}`, words(r, c))))).join(""), { head: '<cols><col min="121" max="123" width="9" hidden="1"/></cols>' });
  const rows = Array.from({ length: ROWS }, (_, r) => r);
  const windows = [[0, 99], [100, 199], [200, 299], [119, 124], [299, 299], [300, 380]];
  /** Each window of `at`, held to the words the sheet has (`now(r, c)`: undefined for an empty cell). */
  const right = async (at, now, about) => {
    for (const [c0, c1] of windows) {
      const [, { rows: got }] = await at.sheets.rows("doc", { sheet: 0, from: 0, to: ROWS - 1, c0, c1 });
      const expected = rows.map((r) => [r, Array.from({ length: c1 - c0 + 1 }, (_, i) => c0 + i).filter((c) => (c < 120 || c > 122) && now(r, c) !== undefined).map((c) => [c, now(r, c)])]);
      assert.deepEqual(got.map(({ r, cells }) => [r, cells.map(({ c, t }) => [c, t])]), expected, `${about}: columns ${c0} to ${c1}`);
    }
  };
  const inside = (r, c) => (c < COLS ? words(r, c) : undefined);

  // (no marks asked for: they read whole rows, and are held below)
  const plain = await desk(zipBuffer(book({ sheets: [{ name: "S", xml: wide(rows) }], styles: STYLES })), { marked: false });
  await plain.window();
  const [, read] = await wordsRead(() => plain.sheets.rows("doc", { sheet: 0, from: 0, to: ROWS - 1, c0: 200, c1: 299 }));
  assert.equal(read, ROWS * 100, "100 columns of 300: their own words and no others");
  await right(plain, inside, "as the file has it");

  const mixed = await desk(zipBuffer(book({ sheets: [{ name: "S", xml: wide([...rows].reverse()) }], styles: STYLES })));
  await mixed.window();
  await right(mixed, inside, "rows out of order");

  const typed = await desk(zipBuffer(book({ sheets: [{ name: "S", xml: wide(rows) }], styles: STYLES })));
  await typed.window();
  const now = { CV3: "改过", CW3: "", GR3: "也改过", KN2: "", KP4: "新的" };
  assert.equal((await typed.type("S", now)).ok, true);
  const at = new Map(Object.entries(now).map(([address, text]) => { const { r, c } = placed(address); return [`${r}:${c}`, text || undefined]; }));
  await right(typed, (r, c) => (at.has(`${r}:${c}`) ? at.get(`${r}:${c}`) : inside(r, c)), "written over, emptied, put in past the last column");
  const marks = await Promise.all(windows.map(async ([c0, c1]) => (await typed.sheets.rows("doc", { sheet: 0, from: 0, to: ROWS - 1, c0, c1 }))[1].rows.map(({ h }) => h)));
  assert.ok(marks[0].every((mark) => typeof mark === "string" && mark.length > 8) && new Set(marks[0]).size === ROWS, "each row its mark");
  for (const each of marks) assert.deepEqual(each, marks[0], "a row's mark is of all its cells, whichever window asks");
  const find = async (q) => (await typed.sheets.find("doc", { sheet: 0, q }))[1].hits.length;
  assert.deepEqual([await find("改过"), await find(words(2, 100)), await find(words(39, 299))], [2, 0, 1], "a find looks at every column");
}

// ---------- a formula filled ----------
{
  const text = "IFERROR(ROUND(SUM($A1:B1)*$F$2,2),0)";
  const looksAt = (own, work) => counted(RegExp.prototype, "exec", work, (given) => given === own);
  const [, once] = await looksAt(text, () => parseFormula(text));
  assert.ok(once > 10, "a formula is read by its words");
  const [, checked] = await looksAt(text, () => checkFormula(text));
  assert.equal(checked, once, "a check reads it once, not once for each thing it holds it to");

  const rows = Array.from({ length: 10_000 }, (_, i) => i + 1);
  const given = { workbook: { sheets: ["S", "另一张"], names: [], tables: [] } };
  const run = (op) => {
    const all = movedFormulas(given, op, (sheet) => given.workbook.sheets.indexOf(sheet));
    for (;;) {
      const { done, value } = all.next();
      if (done) return value;
    }
  };
  const fill = { from: { sheet: "S", rows: [0], cols: [2] }, to: { sheet: "S", rows, cols: [2] }, cells: [{ i: 0, j: 0, file: text }] };
  const [filled, reads] = await looksAt(text, () => run(fill));
  assert.equal(reads, once, "10,000 rows filled: read once");
  assert.deepEqual(filled.cells.map(({ file }) => file), rows.map((r) => moveFormula(text, r, 0)), "each as it is moved by itself");
  assert.equal(filled.cells.at(-1).file, "IFERROR(ROUND(SUM($A10001:B10001)*$F$2,2),0)");

  // Two formulas by turns, one that goes off the sheet's edge, one that cannot be read; and a cut, which moves what points into it alone.
  const several = { from: { sheet: "S", rows: [5, 6], cols: [2] }, to: { sheet: "S", rows: [1, 2, 3, 4], cols: [2] }, cells: [{ i: 0, j: 0, file: "A2+$A$1" }, { i: 1, j: 0, file: "A7*2" }] };
  assert.deepEqual(run(several).cells.map(({ file }) => file), ["#REF!+$A$1", "A3*2", "#REF!+$A$1", "A5*2"]);
  assert.equal(run({ ...fill, cells: [{ i: 0, j: 0, file: "SUM(A1" }] }).wrong?.why, "operand");
  const cut = { from: { sheet: "S", rows: [0], cols: [2] }, to: { sheet: "S", rows: [9], cols: [2] }, cells: [{ i: 0, j: 0, file: "C1+A1" }], cut: true };
  assert.equal(run(cut).cells[0].file, takenFormula("C1+A1", { from: { sheet: "S", r1: 0, c1: 2, r2: 0, c2: 2 }, rows: 9, cols: 0, to: "S" }));
}
await stopSheetPool();
console.log("Workbook work checks passed: a format made once for like cells and never taken for another, empty cells read ahead where the keys are, choices met before passed over, a window's own columns read alone, a filled formula read once; each with what comes of doing it every time.");
