import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { anewOf, givenOf, openDesk, placeOf as shownPlace } from "../fixtures/xlsx/edit/desk.mjs";
import { entriesOf, patched, placeOf } from "../fixtures/xlsx/patched.mjs";
import { zipBuffer } from "../fixtures/xlsx/zipwrite.mjs";
import { BLANK_SHEET, blankParts } from "../../src/formats/xlsx/blank.mjs";
import { createFolderRuntime } from "../../src/server/folder-runtime.mjs";
import { blankWorkbook, isBlankWorkbook, starterOf } from "../../src/server/new-files.mjs";
import { createSheetOriginals } from "../../src/server/sheet-originals.mjs";
import { stopSheetPool } from "../../src/server/sheet-pool.mjs";
import { newKindOf } from "../../src/shared/new-kinds.mjs";
import { removedAtExit } from "./workspace-env.mjs";

// A new blank workbook (src/formats/xlsx/blank.mjs, src/server/new-files.mjs; docs/folders.md "Editing a workbook", "A new workbook"):
//   - the file: its parts and no other, the same bytes each time in one language, no name of a person or a program in it, its one sheet;
//   - what an edit does in it, through the real workers and the real disk write: words of every kind, bold, a formula's bytes, a sheet
//     more, all of it undone to the parts it was made of, done again;
//   - its first day's copy of how it was: none offered (it was blank), nor what it held an hour later; the next day as any other's;
//   - the route: its name (未命名.xlsx, " 2", one given: long, Chinese, taken, an .xlsm, none), its page at once, an Obsidian vault, a
//     folder that cannot be written.
// What Excel says of it: tests/unit/sheet-new-excel.mjs. The browser's side: tests/browser/scenarios/folder-sheet-new.mjs.

const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const temporary = removedAtExit(await fs.mkdtemp(path.join(os.tmpdir(), "gallery-sheet-new-")));

// ---------- the file ----------
{
  const zh = blankWorkbook("zh");
  const en = blankWorkbook("en");
  assert.ok(Buffer.isBuffer(zh) && !zh.equals(en), "bytes, the language's");
  assert.deepEqual([...(await entriesOf(zh)).keys()], ["[Content_Types].xml", "_rels/.rels", "xl/workbook.xml", "xl/_rels/workbook.xml.rels", "xl/worksheets/sheet1.xml", "xl/styles.xml"], "the least there is: no docProps, no theme, no strings");
  for (const [language, bytes, font] of [["zh", zh, "等线"], ["en", en, "Calibri"]]) {
    const parts = blankParts(language);
    for (const [name, entry] of await entriesOf(bytes)) assert.equal(await entry.text(), parts.find((part) => part.name === name).data, `${language}: ${name}`);
    const all = parts.map(({ data }) => data).join("");
    assert.ok(all.includes(`<name val="${font}"/>`) && all.includes(`<sheet name="${BLANK_SHEET}"`) && BLANK_SHEET === "Sheet1", `${language}: its font, its sheet by Excel's own name`);
    assert.doesNotMatch(all, /creator|lastModifiedBy|Application|appName|Gallery|Microsoft/, `${language}: nobody named`);
    assert.ok(isBlankWorkbook(sha(bytes)), `${language}: known by its bytes`);
  }
  assert.ok(!isBlankWorkbook(sha(Buffer.concat([zh, Buffer.from([0])]))), "another file is not one");
  // The bytes do not depend on the day: the zip's own times are fixed.
  assert.equal(zh.readUInt16LE(10), 0, "no time of the day");
  assert.equal(zh.readUInt16LE(12), 0x21, "1980-01-01, as Excel dates its own");
  assert.ok((await starterOf("xlsx", { title: "预算" })).equals(zh), "what every place that makes one writes (a title has no place in it)");
  assert.equal(await starterOf("markdown", { title: "预算" }), "# 预算\n");
  assert.equal(await starterOf("json"), "{}\n");
}

// ---------- edited ----------
let folders = 0;
const desk = (bytes, options) => openDesk(path.join(temporary, `b${(folders += 1)}`), bytes, { name: "未命名.xlsx", ...options });
async function sameParts(was, is, about) {
  const [before, after] = [await entriesOf(was), await entriesOf(is)];
  assert.deepEqual([...after.keys()].sort(), [...before.keys()].sort(), about);
  for (const [name, entry] of before) assert.equal(await after.get(name).text(), await entry.text(), `${about}: ${name}`);
}
for (const language of ["zh", "en"]) {
  const blank = blankWorkbook(language);
  const at = await desk(blank);
  const page = await at.sheets.page("doc");
  assert.deepEqual(page.book.sheets.map(({ name, state }) => [name, state]), [["Sheet1", "visible"]]);
  const first = await at.window(0);
  assert.deepEqual([first.sheet.rows, first.rows], [0, []], "nothing in it");
  const look = (sheet, address, change) => at.sheets.edit("doc", { kind: "look", sheet, version: at.sheets.version("doc"), view: "one", cells: [shownPlace(address)], look: change });
  const backs = [];
  const did = async (answer, about) => {
    assert.ok(answer.ok, `${about}: ${answer.message}`);
    assert.equal(answer.original, false, `${about}: the page is told there is no copy of how it was`);
    backs.unshift(answer.back);
  };
  await did(await at.type("Sheet1", { A1: "项目" }), "its first word");
  await did(await at.type("Sheet1", { B1: "1,234.5", C1: "12.5%", D1: "2026-03-01", E1: "TRUE", A3: "<甲 & 乙>" }), "numbers, a percent, a date, a truth, a text");
  await did(await at.type("Sheet1", { B3: "=SUM(B1:C1)*2", C3: '=IF(E1,A1,"无")' }), "formulas typed");
  await did(await look("Sheet1", "A1", { bold: true }), "bold");
  await did(await look("Sheet1", "A1", { ground: "yellow", ink: "red" }), "colours");
  await did(await look("Sheet1", "F6", { ground: "blue" }), "an empty cell's");
  await did(await look("Sheet1", "A1", { align: "center" }), "in the middle");
  await did(await at.sheets.edit("doc", { kind: "widths", sheet: "Sheet1", version: at.sheets.version("doc"), view: "one", columns: [{ c: 0, px: 160 }, { c: 6, px: 40 }] }), "columns as wide as they are drawn");
  await did(await at.sheets.edit("doc", { kind: "add-sheet", name: "明细", view: "one" }), "a sheet more");
  await did(await at.type("明细", { B2: "7", C2: "=Sheet1!A1&B2" }), "typed in it");
  assert.deepEqual([await at.shown(0, "A1"), await at.shown(0, "B1"), await at.shown(0, "C1"), await at.shown(0, "E1"), await at.shown(0, "A3"), await at.shown(1, "B2")], ["项目", "1,234.50", "12.50%", "TRUE", "<甲 & 乙>", "7"]);
  assert.deepEqual([Number((await at.shown(0, "B3")).replace(/,/g, "")), await at.shown(0, "C3"), await at.shown(1, "C2")], [2469.25, "项目", "项目7"]);
  const { rows: [top], sheet: { head } } = await at.window(0);
  assert.deepEqual([top.g.slice(0, 2), top.cells[0].a, head.cols.map(({ min, max }) => [min, max])], [[0, 0], "center", [[0, 0], [6, 6]]]);
  assert.match(await at.shown(0, "D1"), /2026/);
  const live = await givenOf(at.sheets, 2);
  const anew = anewOf(at);
  assert.deepEqual(live, await givenOf(anew, 2), "what the pages have is what the file read anew gives");
  anew.close();
  const full = await at.bytes();
  const ahead = [];
  for (const back of backs) {
    const undone = await at.step(back);
    assert.ok(undone.ok, undone.message);
    ahead.unshift(undone.back);
  }
  await sameParts(blank, await at.bytes(), `${language}: all undone`);
  for (const step of ahead) assert.ok((await at.step(step)).ok);
  await sameParts(full, await at.bytes(), `${language}: all done again`);
  at.sheets.close();

  // A formula's bytes put into it (what another program, or a formula typed, writes), its result followed as a number is typed.
  const { bytes: withFormula } = await patched(blank, { sheets: [{ part: "xl/worksheets/sheet1.xml", cells: [{ ...placeOf("A1"), kind: "number", value: 2 }, { ...placeOf("B1"), kind: "formula", value: "A1*21", result: { kind: "number", value: 42 } }] }] });
  const sums = await desk(withFormula);
  assert.equal(await sums.shown(0, "B1"), "42");
  assert.ok((await sums.type("Sheet1", { A1: "3" })).ok);
  assert.equal(await sums.shown(0, "B1"), "63");
  assert.match(await (await entriesOf(await sums.bytes())).get("xl/worksheets/sheet1.xml").text(), /<f>A1\*21<\/f><v>63<\/v>/);
  sums.sheets.close();
}

// ---------- how it was before the day's first change ----------
{
  let clock = new Date(2026, 11, 27, 10).getTime();
  const now = () => clock;
  const data = path.join(temporary, "kept");
  const originals = createSheetOriginals({ data, keptCount: 2, now });
  const at = await desk(blankWorkbook("zh"), { originals });
  const original = () => at.sheets.edit("doc", { kind: "original" });
  assert.equal((await at.type("Sheet1", { A1: "一" })).original, false);
  assert.equal((await at.type("Sheet1", { A1: "二" })).original, false, "nor what it held a moment later");
  assert.deepEqual([await at.sheets.originalKept("doc"), (await original()).ok], [false, false], "none is offered, none put beside it");
  // Another process the same day (the server started again) knows it was blank this morning.
  const again = createSheetOriginals({ data, now });
  const file = path.join(temporary, "别的.xlsx");
  await fs.writeFile(file, "三");
  assert.equal(await again.keep("doc", file, { digest: sha("三") }), true);
  assert.deepEqual([again.saved("doc"), await again.offered("doc")], [false, null]);
  // It takes nobody's place: two others are kept beside it, with room for two.
  for (const id of ["a", "b"]) {
    clock += 1000;
    assert.equal(await originals.keep(id, file, { digest: sha("三") }), true);
  }
  assert.deepEqual((await originals.list()).map(({ doc, blank = false }) => [doc, blank]), [["b", false], ["a", false], ["doc", true]]);
  // The next day it is a workbook as any other, and the blank one is gone.
  clock = new Date(2026, 11, 28, 9).getTime();
  const next = await at.type("Sheet1", { A1: "四" });
  assert.ok(next.ok && !("original" in next), "the page may offer it");
  assert.equal(await at.sheets.originalKept("doc"), true);
  assert.deepEqual((await originals.list()).map(({ doc, day, blank = false }) => [doc, day, blank]), [["doc", "2026-12-28", false], ["b", "2026-12-27", false]]);
  const put = await original();
  assert.deepEqual([put.ok, put.name], [true, "未命名 改之前.xlsx"]);
  const kept = await desk(await fs.readFile(path.join(at.dir, put.name)));
  assert.equal(await kept.shown(0, "A1"), "二", "as it was this morning");
  kept.sheets.close();
  at.sheets.close();
}
{
  // A blank workbook of another program's (Excel's own) is kept as every other is: only the bytes Gallery makes are known.
  const other = zipBuffer(blankParts("zh").map(({ name, data }) => ({ name, data: data.replace("<sheetData/>", "<sheetData></sheetData>") })));
  const at = await desk(other);
  const answer = await at.type("Sheet1", { A1: "一" });
  assert.ok(answer.ok && !("original" in answer), answer.message);
  assert.equal(await at.sheets.originalKept("doc"), true);
  at.sheets.close();
}

// ---------- the route ----------
const TOKEN = "e".repeat(32);
const quiet = { warn() {}, info() {}, error() {} };
async function serve(root, id, run) {
  const runtime = createFolderRuntime({ id, root, state: `${root}-state`, watch: false, token: TOKEN, logger: quiet });
  await runtime.ready;
  const server = http.createServer((request, response) => runtime.handle(request, response, (error) => { response.statusCode = 500; response.end(String(error?.stack ?? error)); }));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const post = (route, body) => fetch(`${origin}${route}`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", "X-Gallery-Token": TOKEN }, body: JSON.stringify(body) }).then(async (response) => ({ status: response.status, body: await response.json() }));
  try {
    await run({ post, get: (route) => fetch(`${origin}${route}`).then((response) => response.text()), runtime });
  } finally {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
    await runtime.close();
  }
}
const configOf = (html) => JSON.parse(/<script type="application\/json" id="gallery-data"[^>]*>([^<]*)<\/script>/.exec(html)[1]);
{
  const root = path.join(temporary, "文件夹");
  await fs.mkdir(path.join(root, "里面"), { recursive: true });
  await fs.writeFile(path.join(root, "里面", "a.md"), "# a\n");
  await serve(root, "fp-nw0001", async ({ post, get, runtime }) => {
    const make = (more = {}) => post("/__gallery/folder/new", { dir: "", format: "xlsx", ...more });
    const made = await make();
    assert.deepEqual([made.status, made.body.doc.path, made.body.doc.format], [200, "未命名.xlsx", "xlsx"], JSON.stringify(made.body));
    assert.ok((await fs.readFile(path.join(root, "未命名.xlsx"))).equals(blankWorkbook()), "the blank one, byte for byte");
    assert.ok(!runtime.store().placeholder(made.body.doc.id), "no draft its first words rename");
    assert.equal((await make()).body.doc.path, "未命名 2.xlsx");
    assert.equal((await make({ dir: "里面" })).body.doc.path, "里面/未命名.xlsx");
    // Its page at once, edited at once; a page opened then is told there is no copy to offer.
    const slug = made.body.doc.id;
    const config = configOf(await get(`/generated/${slug}.html`));
    assert.deepEqual([config.editing, config.original, config.book.sheets.map(({ name }) => name), config.window.sheet.rows], [true, false, ["Sheet1"], 0]);
    const typed = await post("/__gallery/folder/sheet-edit", { slug, op: { kind: "cells", sheet: "Sheet1", version: config.version, view: config.view, cells: [{ r: 0, c: 0, text: "项目" }] } });
    assert.deepEqual([typed.status, typed.body.ok, typed.body.original], [200, true, false], JSON.stringify(typed.body));
    assert.equal(configOf(await get(`/generated/${slug}.html`)).original, false);
    // Renamed as it waits for a name, and typed in after.
    const renamed = await post("/__gallery/folder/rename", { slug, name: "预算.xlsx" });
    assert.equal(renamed.status, 200, JSON.stringify(renamed.body));
    assert.equal((await post("/__gallery/folder/sheet-edit", { slug, op: { kind: "cells", sheet: "Sheet1", version: typed.body.version, view: config.view, cells: [{ r: 1, c: 0, text: "10" }] } })).body.ok, true);
    // Names given.
    const long = `${"很长的名字".repeat(15)}.xlsx`;
    for (const name of ["2026 年 预算（终稿）.xlsx", long, "BOOK.XLSX", "a & b '1'.xlsx"]) assert.deepEqual([(await make({ name })).body.doc?.path], [name]);
    const files = async () => (await fs.readdir(root)).sort().join("|");
    const before = await files();
    const was = await fs.readFile(path.join(root, "预算.xlsx"));
    for (const [name, status, reason, words] of [
      ["预算.xlsx", 409, "taken", /不会覆盖它/], ["宏.xlsm", 400, "name", /带宏的 \.xlsm 不能新建/], ["预算", 400, "name", /要以 \.xlsx 结尾/], ["预算.xls", 400, "name", /要以 \.xlsx 结尾/],
      ["预算.csv", 400, "name", /要以 \.xlsx 结尾/], ["", 400, "name", /不能是空的/], [".xlsx", 400, "name", /点开头/], ["a/b.xlsx", 400, "name", /不能有/], [`${"长".repeat(90)}.xlsx`, 400, "name", /太长/],
    ]) {
      const refused = await make({ name });
      assert.deepEqual([refused.status, refused.body.reason], [status, reason], `${name}: ${JSON.stringify(refused.body)}`);
      assert.match(refused.body.message, words, name);
    }
    assert.equal((await make({ dir: "没有" })).status, 404);
    assert.equal(await files(), before, "nothing written by a refusal");
    assert.ok((await fs.readFile(path.join(root, "预算.xlsx"))).equals(was), "the one there as it was");
    assert.match(newKindOf("xlsx").refusal, /\.xlsm/);
  });
}
{
  const root = path.join(temporary, "库");
  await fs.mkdir(path.join(root, ".obsidian"), { recursive: true });
  await fs.writeFile(path.join(root, ".obsidian", "app.json"), "{}");
  await fs.writeFile(path.join(root, "笔记.md"), "# 笔记\n");
  await serve(root, "fp-nw0002", async ({ post }) => {
    const made = await post("/__gallery/folder/new", { dir: "", format: "xlsx" });
    assert.deepEqual([made.status, made.body.doc.path], [200, "未命名.xlsx"], "an Obsidian vault as any folder");
    assert.deepEqual((await fs.readdir(root)).sort(), [".obsidian", "未命名.xlsx", "笔记.md"].sort(), "and nothing else in it");
    assert.equal(await fs.readFile(path.join(root, ".obsidian", "app.json"), "utf8"), "{}");
  });
}
{
  // A folder its user may not write in: said, nothing made, nothing thrown.
  const root = path.join(temporary, "只读");
  await fs.mkdir(path.join(root, "锁着"), { recursive: true });
  const locked = path.join(root, "锁着");
  await fs.writeFile(path.join(locked, "a.txt"), "字");
  const seal = () => (process.platform === "win32" ? spawnSync("icacls", [locked, "/deny", `${process.env.USERNAME}:(WD,AD)`, "/Q"], { windowsHide: true }) : spawnSync("chmod", ["555", locked]));
  const unseal = () => (process.platform === "win32" ? spawnSync("icacls", [locked, "/reset", "/T", "/Q"], { windowsHide: true }) : spawnSync("chmod", ["755", locked]));
  seal();
  try {
    const writes = await fs.writeFile(path.join(locked, "probe"), "x").then(() => true, () => false);
    if (writes) console.log("sheet-new: this system let a sealed folder be written, that case not looked at");
    else await serve(root, "fp-nw0003", async ({ post }) => {
      for (const format of ["xlsx", "markdown"]) {
        const refused = await post("/__gallery/folder/new", { dir: "锁着", format });
        assert.deepEqual([refused.status, refused.body.reason, refused.body.message], [403, "access", "这个文件夹不让写入，没能在里面新建"], JSON.stringify(refused.body));
      }
      assert.deepEqual(await fs.readdir(locked), ["a.txt"]);
    });
  } finally {
    unseal();
  }
}
await stopSheetPool();
console.log("sheet-new: a blank workbook of Gallery's own is the same bytes each time and names nobody, takes words, formulas, looks, colours, widths and a sheet more and gives its parts back when all is undone, is offered no copy of how it was on its first day; made by the route under every kind of name, in a vault, refused where it may not be written.");
