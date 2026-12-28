import "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { stopSheetPool } from "../../src/server/sheet-pool.mjs";
import { mostOf, pxOfWidth } from "../../src/shared/column-widths.mjs";
import { STYLES, book, fx, num, row, ws } from "../fixtures/xlsx/book.mjs";
import { budget } from "../fixtures/xlsx/colors.mjs";
import { anewOf, givenOf, openDesk } from "../fixtures/xlsx/edit/desk.mjs";
import { EDIT_DIR } from "../fixtures/xlsx/edit/edits.mjs";
import { rngOf } from "../fixtures/xlsx/generate.mjs";
import { entriesOf } from "../fixtures/xlsx/patched.mjs";
import { withPictures } from "../fixtures/xlsx/pictures.mjs";
import { zipBuffer } from "../fixtures/xlsx/zipwrite.mjs";
import { removedAtExit } from "./workspace-env.mjs";

// Columns of a workbook drawn wider or narrower (src/server/sheet-widths.mjs; docs/folders.md "Editing a workbook", "A column's
// width"), through the real workers and the real disk write:
//   - only the sheet's own part is written (and the drawing's, where a picture over the columns keeps its size); the calculation chain,
//     every result, every other part are byte for byte what they were, and no sheet is read again;
//   - the pages have the columns as a server that reads the file anew gives them, after each write, undo and redo;
//   - a column's own ground stays with it, whatever its run is cut into;
//   - undone to the first file's parts, alone and among words, looks and sheets put in;
//   - refused with the file as it was: a protected sheet, another program's version, definitions out of order, what is no width.

const temporary = removedAtExit(await fs.mkdtemp(path.join(os.tmpdir(), "gallery-sheet-widths-")));
const base = await fs.readFile(path.join(EDIT_DIR, "base.xlsx"));
let folders = 0;
const desk = (bytes, options) => openDesk(path.join(temporary, `b${(folders += 1)}`), bytes, options);
/** `columns` as { B: 150 }: the letter, its px. */
const colOf = (letters) => [...letters].reduce((sum, letter) => sum * 26 + letter.charCodeAt(0) - 64, 0) - 1;
const widen = (at, sheet, columns, more = {}) => at.sheets.edit("doc", { kind: "widths", sheet, version: at.sheets.version("doc"), view: "one", columns: Object.entries(columns).map(([letters, px]) => ({ c: colOf(letters), px })), ...more });
const headOf = async (at, sheet = 0) => (await at.window(sheet)).sheet.head;
/** px of column `letters` as the page has it. */
const pxIn = async (at, letters, sheet = 0) => {
  const head = await headOf(at, sheet);
  const run = head.cols.find(({ min, max }) => colOf(letters) >= min && colOf(letters) <= max);
  return run ? pxOfWidth(run.width, head.digit) : null;
};
async function changedParts(was, is) {
  const [before, after] = [await entriesOf(was), await entriesOf(is)];
  assert.deepEqual([...after.keys()], [...before.keys()]);
  return [...after.keys()].filter((name) => !before.get(name).packed.equals(after.get(name).packed));
}
async function sameParts(was, is, about) {
  const [before, after] = [await entriesOf(was), await entriesOf(is)];
  assert.deepEqual([...after.keys()].sort(), [...before.keys()].sort(), about);
  for (const [name, entry] of before) assert.equal(await after.get(name).text(), await entry.text(), `${about}: ${name}`);
}
// What the pages have is what a server that reads the file anew gives them.
async function same(at, about) {
  const count = (await at.sheets.page("doc")).book.sheets.length;
  const live = await givenOf(at.sheets, count);
  const anew = anewOf(at);
  const fresh = await givenOf(anew, count);
  assert.deepEqual(live, fresh, about);
  for (let index = 0; index < count; index += 1) {
    const [, mine] = await at.sheets.rows("doc", { sheet: index, from: 0, to: 1 });
    const [, theirs] = await anew.rows("doc", { sheet: index, from: 0, to: 1 });
    assert.deepEqual(mine.sheet?.head, theirs.sheet?.head, `${about}: the columns of sheet ${index}`);
  }
  anew.close();
}

// ---------- the sample with every object ----------
{
  const at = await desk(base);
  await at.window(0);
  const head = await headOf(at);
  assert.equal(head.digit, 8, "等线 11, the first font of its styles");
  await same(at, "as it is"); // (each of its sheets read once)
  const readings = at.jobs.filter((job) => job === "sheet").length;
  const made = await widen(at, "销售", { B: 150, C: 150, V: 30 }, { request: "request-wide-1" });
  assert.deepEqual([made.ok, made.sheet, made.cells, made.changed, made.more], [true, 0, [], [], false], made.message);
  assert.equal(at.sheets.version("doc"), made.version);
  assert.deepEqual(at.said.filter(({ kind }) => kind === "version"), [{ kind: "version", version: made.version, by: "one" }], "its other pages are told");
  assert.deepEqual(await widen(at, "销售", { B: 150 }, { request: "request-wide-1" }), { ...made, again: true }, "asked again with its answer lost: once");
  assert.deepEqual(await changedParts(base, await at.bytes()), ["xl/worksheets/sheet1.xml"], "that sheet's part alone: the chain, the workbook, the drawings are the same bytes");
  assert.deepEqual([await pxIn(at, "B"), await pxIn(at, "C"), await pxIn(at, "V"), await pxIn(at, "A")], [150, 150, 30, null]);
  assert.deepEqual(made.facts.head, await headOf(at), "the answer has the columns");
  const text = await (await entriesOf(await at.bytes())).get("xl/worksheets/sheet1.xml").text();
  assert.match(text, /<cols><col min="2" max="3" width="18.75" customWidth="1"\/><col min="22" max="22" width="3.75" customWidth="1" style="6"\/><col min="23" max="23" width="0" hidden="1" customWidth="1"\/><\/cols>/);
  await same(at, "widened");
  const undone = await at.step(made.back);
  assert.ok(undone.ok, undone.message);
  assert.equal(undone.sheet, 0);
  assert.deepEqual(undone.facts.head, head, "undone: the columns there were, with the answer");
  await sameParts(base, await at.bytes(), "undone");
  await same(at, "undone");
  const again = await at.step(undone.back);
  assert.deepEqual([await pxIn(at, "B"), await pxIn(at, "V")], [150, 30], "done again");
  await same(at, "done again");
  assert.equal(at.jobs.filter((job) => job === "sheet").length, readings, "no sheet was read again");

  // so wide already, hidden: nothing to write
  const now = await at.bytes();
  for (const columns of [{ B: 150 }, { W: 90 }, { A: 72 }]) assert.deepEqual(await widen(at, "销售", columns), { ok: true, same: true, version: again.version, sheet: 0 }, JSON.stringify(columns));
  const both = await widen(at, "销售", { B: 150, D: 100, W: 90 });
  assert.ok(both.ok && !both.same);
  assert.match(await (await entriesOf(await at.bytes())).get("xl/worksheets/sheet1.xml").text(), /<col min="23" max="23" width="0" hidden="1" customWidth="1"\/>/, "a hidden column among them stays as it is");
  assert.ok((await at.step(both.back)).ok);
  await sameParts(now, await at.bytes(), "the next undone");

  // what is none
  const [least, most] = [24, mostOf(8)];
  for (const columns of [[], null, [{ c: 1, px: 23 }], [{ c: 1, px: most + 1 }], [{ c: 1, px: 30.5 }], [{ c: 16384, px: 30 }], [{ c: -1, px: 30 }], [{ c: 1, px: 30 }, { c: 1, px: 40 }], [{ c: "1", px: 30 }]]) {
    assert.equal((await widen(at, "销售", {}, { columns })).reason, "body", JSON.stringify(columns));
  }
  assert.equal((await widen(at, "没有", { B: 30 })).reason, "sheet");
  for (const px of [least, most]) {
    const edge = await widen(at, "销售", { XFD: px });
    assert.ok(edge.ok, edge.message);
    assert.equal(await pxIn(at, "XFD"), px);
    assert.ok((await at.step(edge.back)).ok);
  }

  // another page's words are no conflict, nor its columns; another program's write is one
  const old = at.sheets.version("doc");
  assert.ok((await at.type("销售", { C3: "77" }, { view: "two" })).ok);
  assert.ok((await widen(at, "销售", { B: 80 }, { view: "two" })).ok);
  assert.ok((await widen(at, "销售", { B: 90 }, { version: old })).ok, "drawn over a version Gallery's own writes led on from");
  assert.equal(await pxIn(at, "B"), 90);
  const seen = at.sheets.version("doc");
  await fs.writeFile(at.file, base);
  const refusal = await widen(at, "销售", { B: 100 }, { version: seen });
  assert.deepEqual([refusal.ok, refusal.reason, refusal.version, refusal.sheet], [false, "columns-changed", at.sheets.version("doc"), 0]);
  assert.match(refusal.message, /再拖一次/);
  assert.ok((await at.bytes()).equals(base), "its file as it was");
  assert.ok((await widen(at, "销售", { B: 100 })).ok, "and once the page has that version");
  at.sheets.close();
}

// ---------- the pictures over the columns ----------
{
  const bytes = withPictures(book({ sheets: [{ name: "一", xml: ws(row(1, [num("A1", 1)]), { tail: '<drawing r:id="rId1"/>' }) }], styles: STYLES }));
  const at = await desk(bytes);
  const made = await widen(at, "一", { C: 164 });
  assert.ok(made.ok, made.message);
  assert.deepEqual(await changedParts(bytes, await at.bytes()), ["xl/worksheets/sheet1.xml", "xl/drawings/drawing1.xml"]);
  assert.ok((await at.step(made.back)).ok);
  await sameParts(bytes, await at.bytes(), "the pictures undone with it");
  at.sheets.close();
}

// ---------- a column that stands on a colour ----------
{
  const bytes = zipBuffer(budget());
  const at = await desk(bytes);
  const groundOf = async (letters) => (await headOf(at)).cols.find(({ min, max }) => colOf(letters) >= min && colOf(letters) <= max)?.ground ?? null;
  const rowsOf = async () => (await at.window(0)).rows.map(({ r, g }) => [r, g ?? null]);
  const [column, rows] = [await groundOf("H"), await rowsOf()];
  assert.match(column, /^[0-9a-f]{6}$/, "H stands on one");
  const made = await widen(at, "预算", { H: 150, I: 60, B: 90 });
  assert.ok(made.ok, made.message);
  assert.deepEqual([await pxIn(at, "H"), await groundOf("H"), await groundOf("I"), await rowsOf()], [150, column, null, rows]);
  await same(at, "a coloured column widened");
  const painted = await at.sheets.edit("doc", { kind: "look", sheet: "预算", version: at.sheets.version("doc"), view: "one", cells: [{ r: 2, c: 2 }], look: { ground: "blue" } });
  assert.ok(painted.ok && painted.facts.head.cols.some(({ ground }) => ground === column), "and after another edit's answer");
  for (const step of [painted.back, made.back]) assert.ok((await at.step(step)).ok);
  assert.deepEqual([await groundOf("H"), await rowsOf()], [column, rows]);
  await sameParts(bytes, await at.bytes(), "its colours undone with it");
  await same(at, "a coloured column as it was");
  at.sheets.close();
}

// ---------- refused, the file as it was ----------
const one = (head, tail = "") => zipBuffer(book({ sheets: [{ name: "一", xml: ws(row(1, [num("A1", 1), num("B1", 2)]), { head, tail }) }], styles: STYLES }));
for (const [about, bytes, reason, options] of [
  ["a protected sheet", one("", '<sheetProtection sheet="1" objects="1" formatCells="0"/>'), "columns-locked"],
  ["runs over each other", one('<cols><col min="1" max="3" width="9"/><col min="2" max="2" width="9"/></cols>'), "columns"],
  ["a sheet too large to be written", one(""), "sheets-large", { limits: { EDIT_SHEETS: 100 } }],
]) {
  const at = await desk(bytes, options);
  const answer = await widen(at, "一", { B: 100 });
  assert.deepEqual([answer.ok, answer.reason, typeof answer.message], [false, reason, "string"], about);
  assert.ok((await at.bytes()).equals(bytes), about);
  if (reason === "columns") assert.ok((await at.type("一", { A1: "5" })).ok, "its cells are written all the same");
  at.sheets.close();
}
{
  const at = await desk(one("", '<sheetProtection sheet="1" formatColumns="0"/>'));
  assert.ok((await widen(at, "一", { B: 100 })).ok, "a protected sheet that lets its columns be changed");
  assert.equal((await at.type("一", { A1: "5" })).reason, "locked", "its cells stay locked");
  at.sheets.close();
}

// ---------- another program's write while it is worked out ----------
{
  const bytes = one("");
  const other = one('<cols><col min="1" max="1" width="30" customWidth="1"/></cols>');
  const at = await desk(bytes);
  let once = true;
  at.hooks.write = async () => {
    if (once) await fs.writeFile(at.file, other);
    once = false;
  };
  assert.equal((await widen(at, "一", { B: 100 })).reason, "columns-changed", "the other program's file is not written over with what was seen of the first");
  assert.ok((await at.bytes()).equals(other));
  at.sheets.close();
}

// ---------- among words, looks and sheets put in, at random, then all of it undone ----------
{
  const rng = rngOf(20261227);
  const pick = (list) => list[Math.floor(rng() * list.length)];
  const rows = Array.from({ length: 12 }, (_, r) => row(r + 1, [num(`A${r + 1}`, r), num(`B${r + 1}`, r * 2), fx(`C${r + 1}`, `A${r + 1}+B${r + 1}`, r * 3)])).join("");
  const cols = '<sheetFormatPr defaultColWidth="10.5" defaultRowHeight="15"/><cols><col min="2" max="5" width="12" style="2" outlineLevel="1"/><col min="8" max="8" width="0" hidden="1"/></cols>';
  const bytes = withPictures(book({ sheets: [{ name: "一", xml: ws(rows, { head: cols, tail: '<drawing r:id="rId1"/>' }) }, { name: "二", xml: ws(rows) }], styles: STYLES }));
  const at = await desk(bytes);
  const steps = [];
  let widths = 0;
  for (let index = 0; index < 60; index += 1) {
    const sheet = pick(["一", "二"]);
    const what = rng();
    const answer = what < 0.6 ? await widen(at, sheet, Object.fromEntries(Array.from({ length: 1 + Math.floor(rng() * 4) }, () => [pick([..."ABCDEFGHIJ"]), 24 + Math.floor(rng() * 200)])))
      : what < 0.85 ? await at.type(sheet, { [`${pick([..."AB"])}${1 + Math.floor(rng() * 12)}`]: pick(["7", "50%", "字", "2026-03-01", ""]) })
        : what < 0.95 ? await at.sheets.edit("doc", { kind: "look", sheet, version: at.sheets.version("doc"), view: "one", cells: [{ r: 2, c: 1 }], look: pick([{ bold: "toggle" }, { ground: "blue" }, { ink: "red", align: "center" }, { ground: "none", number: "percent" }]) })
          : await at.sheets.edit("doc", { kind: "add-sheet", name: `新${index}`, view: "one" });
    assert.ok(answer.ok, `${index}: ${answer.message}`);
    if (!answer.same) steps.push(answer.back);
    if (what < 0.6 && !answer.same) widths += 1;
    if (index % 6 === 5) await same(at, `after ${index + 1}`);
  }
  assert.ok(widths > 25, `${widths} widths among them`);
  for (const step of steps.reverse()) {
    const back = await at.step(step);
    assert.ok(back.ok, back.message);
  }
  await sameParts(bytes, await at.bytes(), "all undone");
  await same(at, "all undone");
  at.sheets.close();
  console.log(`sheet-widths: columns drawn and undone through the workers with only their own part written, pictures over them at their size, refusals with the file as it was, ${widths} widths among ${steps.length} edits at random undone to the first file.`);
}
stopSheetPool();
