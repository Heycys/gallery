import "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { STYLES, book, fx, inl, num, row, ws } from "../fixtures/xlsx/book.mjs";
import { budget } from "../fixtures/xlsx/colors.mjs";
import { anewOf, givenOf, openDesk, placeOf } from "../fixtures/xlsx/edit/desk.mjs";
import { claims } from "../fixtures/xlsx/edit/together.mjs";
import { entriesOf } from "../fixtures/xlsx/patched.mjs";
import { zipBuffer } from "../fixtures/xlsx/zipwrite.mjs";
import { stopSheetPool } from "../../src/server/sheet-pool.mjs";
import { removedAtExit } from "./workspace-env.mjs";

// A cell copied brings its look (docs/folders.md "Editing a workbook", "A copied cell's look"; src/server/sheet-writes.mjs likeOf), through the
// real workers and the real disk write, what a server that reads the file anew gives after each step:
//   - its number format, font, colours, ground, where its words stand, whole and by one style of the file's; over a cell that looked otherwise,
//     over one that holds that value already, from another sheet, from a coloured column's empty cell; a cell with nothing in it brings its own;
//   - a formula's; a rule judges the value as ever; undone to the first parts in one step;
//   - its sheet called another name since: by the new one, and by the old one from a page that has not heard;
//   - the words alone: into a protected sheet, in a workbook calculated as it is displayed, where another program changed the row it was in.

const temporary = removedAtExit(await fs.mkdtemp(path.join(os.tmpdir(), "gallery-sheet-copied-")));
let folders = 0;
const desk = (bytes, options) => openDesk(path.join(temporary, `b${(folders += 1)}`), bytes, options);
/** What a page has of a sheet to say which rows and columns its cells were in: { marks, heads }. */
const placedOf = async (at, sheet = 0) => {
  const seen = await at.window(sheet);
  return { marks: Object.fromEntries(seen.rows.map(({ r, h }) => [r, h])), heads: seen.sheet.heads };
};
/** `cells` ({ C5: { value | text, of: "A1" } }) put into `sheet` as a paste of cells of `from` (a sheet's name) is. */
const put = async (at, sheet, cells, { from = sheet, like = null, ...more } = {}) => at.sheets.edit("doc", {
  kind: "cells", sheet, version: at.sheets.version("doc"), view: "one", like: like ?? { sheet: from, version: at.sheets.version("doc"), marks: {} },
  cells: Object.entries(cells).map(([address, { of, ...words }]) => ({ ...placeOf(address), ...words, ...(of ? { like: [placeOf(of).r, placeOf(of).c] } : {}) })), ...more,
});
const lookAt = (at, sheet, addresses, look) => at.sheets.edit("doc", { kind: "look", sheet, version: at.sheets.version("doc"), view: "one", cells: addresses.map(placeOf), look });
/** Cell `address` as the page has it, its column left out, with what it stands on. */
async function seen(at, address, sheet = 0) {
  const { r, c } = placeOf(address);
  const found = (await at.window(sheet)).rows.find((each) => each.r === r);
  const { c: _, ...cell } = found?.cells.find((each) => each.c === c) ?? {};
  let ground = null;
  for (let i = 0; i < (found?.g?.length ?? 0); i += 3) if (c >= found.g[i] && c <= found.g[i + 1]) ground = found.g[i + 2];
  return { ...cell, g: ground };
}
const styleOf = async (at, address, part = 1) => /\ss="(\d+)"/.exec(new RegExp(`<c r="${address}"[^>]*>`).exec(await (await entriesOf(await at.bytes())).get(`xl/worksheets/sheet${part}.xml`).text())?.[0] ?? "")?.[1] ?? null;
async function same(at, about) {
  const count = (await at.sheets.page("doc")).book.sheets.length;
  const [live, anew] = [await givenOf(at.sheets, count), anewOf(at)];
  const fresh = await givenOf(anew, count);
  anew.close();
  for (const [index, there] of fresh.entries()) {
    const { extent: _, rows, ...rest } = live[index];
    const { extent, rows: its, ...said } = there;
    assert.deepEqual({ rows: rows.filter(({ r, cells }) => r < extent.rows || cells.length), ...rest }, { rows: its, ...said }, about);
  }
}
async function sameParts(was, is, about) {
  const [before, after] = [await entriesOf(was), await entriesOf(is)];
  assert.deepEqual([...after.keys()].sort(), [...before.keys()].sort(), about);
  for (const [name, entry] of before) assert.equal(await after.get(name).text(), await entry.text(), `${about}: ${name}`);
}
const small = (tail = "", workbook = {}) => zipBuffer(book({
  sheets: [
    { name: "一", xml: ws([row(1, [inl("A1", "项目"), num("B1", 21_000), num("C1", 5)]), row(2, [inl("A2", "乙"), num("B2", 3), fx("C2", "B2*2", 6)]), row(3, [num("A3", 21_000)])].join(""), { tail }) },
    { name: "二", xml: ws(row(1, [num("A1", 1)])) },
  ],
  styles: STYLES, ...workbook,
}));
const DRESSED = { bold: true, italic: true, number: "money", ink: "red", ground: "yellow", align: "center" };

// ---------- the look goes along ----------
{
  const at = await desk(small());
  await at.window();
  const steps = [];
  const did = async (promise, about) => {
    const answer = await promise;
    assert.ok(answer.ok && !answer.same, `${about}: ${answer.message}`);
    steps.push(answer.back);
    await same(at, about);
    return answer;
  };
  await did(lookAt(at, "一", ["B1"], DRESSED), "B1 dressed");
  const dressed = await seen(at, "B1");
  assert.deepEqual([dressed.t, dressed.b, dressed.i, dressed.a, typeof dressed.k, typeof dressed.g], ["¥21,000.00", 1, 1, "center", "string", "string"]);
  const copied = await did(put(at, "一", { D5: { value: 21_000, of: "B1" }, C1: { value: 21_000, of: "B1" }, A3: { value: 21_000, of: "B1" } }), "copied");
  for (const address of ["D5", "C1", "A3"]) assert.deepEqual([await seen(at, address), await styleOf(at, address)], [dressed, await styleOf(at, "B1")], `${address}: as B1, by the same style`);
  assert.equal(copied.cells.length, 3, "A3 held that number already: its look alone, and it is told");
  // What the cell was is nothing to it: a plain one over a dressed one, an empty one over one that holds something.
  await did(put(at, "一", { D5: { value: 3, of: "B2" }, C1: { text: "", of: "F9" } }), "plain over dressed");
  assert.deepEqual([await seen(at, "D5"), await seen(at, "C1")], [await seen(at, "B2"), { g: null }]);
  // Words with a number in them read by the format that comes with them, not by the one they fall on.
  await did(lookAt(at, "一", ["E1"], { number: "percent" }), "E1 a percent");
  await did(put(at, "一", { F1: { text: "50", of: "E1" }, E1: { text: "50", of: "B2" } }), "words");
  assert.deepEqual([(await seen(at, "F1")).t, (await seen(at, "E1")).t], ["50.00%", "50"]);
  // A formula's, and its result shows by it.
  await did(lookAt(at, "一", ["C2"], { number: "money", bold: true }), "a formula dressed");
  await did(put(at, "一", { C5: { text: "=B5*2", file: "B5*2", of: "C2" }, C6: { text: "=B2*2", file: "B2*2", of: "B2" } }), "formulas");
  assert.deepEqual([await seen(at, "C5"), (await seen(at, "C6")).t], [{ ...(await seen(at, "C2")), t: "¥0.00" }, "6"], "a plain one's own General, not its precedents' format");
  // To another sheet, and on its own there.
  await did(put(at, "二", { B2: { value: 21_000, of: "B1" } }, { from: "一" }), "to another sheet");
  assert.deepEqual(await seen(at, "B2", 1), dressed);
  // Nothing new: nothing written.
  assert.equal((await put(at, "二", { B2: { value: 21_000, of: "B1" } }, { from: "一" })).same, true);
  assert.equal((await put(at, "一", { A9: { value: 1, of: "B1" } }, { like: "一" })).reason, "body", "said by a sheet and a version");
  await did(put(at, "二", { B3: { value: 2, of: "B1" } }, { from: "没有" }), "from a sheet that is gone");
  assert.deepEqual(await seen(at, "B3", 1), { ...(await seen(at, "A1", 1)), t: "2" }, "the value alone");
  for (const step of steps.reverse()) assert.ok((await at.step(step)).ok);
  await sameParts(small(), await at.bytes(), "all of them undone");
  at.sheets.close();
}
{
  const bytes = small();
  const at = await desk(bytes);
  await at.window();
  const one = await lookAt(at, "一", ["B1"], DRESSED);
  const two = await put(at, "一", { D5: { value: 21_000, of: "B1" }, A1: { text: "", of: "F9" } });
  const undone = await at.step(two.back);
  assert.deepEqual([await seen(at, "D5"), (await seen(at, "A1")).t], [{ g: null }, "项目"], "one step back: the words and the look");
  const again = await at.step(undone.back);
  assert.ok(again.ok);
  assert.equal((await seen(at, "D5")).t, "¥21,000.00");
  assert.ok((await at.step(again.back)).ok);
  assert.ok((await at.step(one.back)).ok);
  await sameParts(bytes, await at.bytes(), "undone to the first parts");
  at.sheets.close();
}

// ---------- a colour of a whole column, a merged title's ----------
{
  const bytes = zipBuffer(budget());
  const at = await desk(bytes);
  const answer = await put(at, "预算", { K2: { text: "", of: "H30" }, K3: { value: 5, of: "A1" } });
  assert.ok(answer.ok, answer.message);
  assert.deepEqual([(await seen(at, "K2")).g, (await seen(at, "K3")).g], [(await at.window()).sheet.head.cols.find(({ min }) => min === 7).ground, (await seen(at, "A1")).g]);
  assert.ok((await seen(at, "K3")).g);
  await same(at, "off a coloured column");
  assert.ok((await at.step(answer.back)).ok);
  await sameParts(bytes, await at.bytes(), "undone to the first parts");
  at.sheets.close();
}

// ---------- copied, its sheet called another name, pasted ----------
{
  const bytes = small();
  const at = await desk(bytes);
  await at.window();
  const rename = (sheet, name) => at.sheets.edit("doc", { kind: "rename-sheet", sheet, name, view: "one" });
  const steps = [(await lookAt(at, "一", ["B1"], DRESSED)).back];
  const dressed = await seen(at, "B1");
  const like = { sheet: "一", version: at.sheets.version("doc"), ...(await placedOf(at)) };
  const did = async (promise) => {
    const answer = await promise;
    assert.ok(answer.ok && !answer.same, answer.message);
    steps.push(answer.back);
  };
  await did(rename("一", "开销 1"));
  const now = { ...like, sheet: "开销 1" };
  // (its own write moved the page's version on; one that has not heard; one that heard the name and goes by the row's mark)
  for (const [address, from] of [["D5", { ...now, version: at.sheets.version("doc") }], ["D6", like], ["D7", now]]) {
    await did(put(at, "开销 1", { [address]: { value: 21_000, of: "B1" } }, { like: from }));
    assert.deepEqual(await seen(at, address), dressed, address);
  }
  await did(put(at, "二", { B2: { value: 21_000, of: "B1" }, C2: { text: "='开销 1'!B1*2", file: "'开销 1'!B1*2", of: "B1" } }, { like: now }));
  assert.deepEqual([await seen(at, "B2", 1), (await seen(at, "C2", 1)).t], [dressed, "¥42,000.00"], "on another sheet, a formula that names it");
  // The name it had given to another one: said by the new one, it is still the sheet that was copied.
  await did(rename("二", "一"));
  await did(put(at, "一", { D9: { value: 21_000, of: "B1" } }, { like: now }));
  assert.deepEqual(await seen(at, "D9", 1), dressed);
  await same(at, "copied over two names");
  for (const step of steps.reverse()) assert.ok((await at.step(step)).ok);
  await sameParts(bytes, await at.bytes(), "undone to the first parts");
  at.sheets.close();
}

// ---------- the words alone ----------
{
  const locked = await desk(small('<sheetProtection sheet="1" formatCells="0"/>'));
  assert.equal((await put(locked, "一", { B1: { value: 1, of: "A1" } })).reason, "locked");
  assert.ok((await lookAt(locked, "一", ["B1"], DRESSED)).ok);
  assert.ok((await put(locked, "二", { B2: { value: 1, of: "B1" } }, { from: "一" })).ok, "out of a protected sheet: with its look");
  assert.equal((await seen(locked, "B2", 1)).t, "¥1.00");
  locked.sheets.close();

  const shown = await desk(small("", { calc: 'fullPrecision="0"' }));
  if ((await lookAt(shown, "一", ["B1"], { number: "money" })).reason === "as-shown") {
    assert.ok((await lookAt(shown, "一", ["B1"], { bold: true })).ok);
    assert.ok((await put(shown, "一", { D5: { value: 21_000, of: "B1" } })).ok);
    assert.equal((await seen(shown, "D5")).b, undefined, "calculated as it is displayed: no look changes a number");
  } else assert.fail("a workbook calculated as it is displayed");
  shown.sheets.close();

  // Another program wrote meanwhile: the row it was copied from is as it was seen, or not.
  const at = await desk(small());
  await at.window();
  assert.ok((await lookAt(at, "一", ["B1", "B2"], DRESSED)).ok);
  const like = { sheet: "一", version: at.sheets.version("doc"), ...(await placedOf(at)) };
  const now = await at.bytes();
  await fs.writeFile(at.file, zipBuffer(await Promise.all([...await entriesOf(now)].map(async ([name, entry]) => ({ name, data: name === "xl/worksheets/sheet1.xml" ? (await entry.text()).replace(">乙<", ">丙<") : await entry.text() })))));
  await at.sheets.page("doc", { view: "one" });
  await at.window();
  for (const [cell, source, value, from = like] of [["E3", "B1", 21_000, { ...like, heads: `....${like.heads}` }], ["D1", "B1", 21_000], ["D3", "B2", 3]]) {
    const answer = await put(at, "一", { [cell]: { value, of: source } }, { like: from, marks: like.marks, heads: like.heads });
    assert.ok(answer.ok, JSON.stringify(answer));
  }
  assert.deepEqual([(await seen(at, "D1")).t, (await seen(at, "D3")).t, (await seen(at, "E3")).t], ["¥21,000.00", "3", "21000"], "its row as it was: with the look; the row changed since, or its column moved: the value");
  await same(at, "after another program's write");
  at.sheets.close();
}

// ---------- a rule judges the value ----------
{
  const at = await desk(claims());
  const was = await at.bytes();
  await at.window();
  const refusal = await put(at, "报销", { C2: { text: "没有这一项", of: "A2" } });
  assert.equal(refusal.reason, "rule", JSON.stringify(refusal));
  assert.ok((await at.bytes()).equals(was));
  at.sheets.close();
}

stopSheetPool();
console.log("sheet-copied: a copied cell brings its number format, font, colours and place along, by the style the file has, undone with its words; the words alone where a look may not be given.");
