import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { sameResult } from "../../src/formats/xlsx/formula/values.mjs";
import { lettersOf } from "../../src/formats/xlsx/sheet.mjs";
import { stopSheetPool } from "../../src/server/sheet-pool.mjs";
import { valuesOf } from "../fixtures/xlsx/edit/calculator.mjs";
import { openDesk, placeOf } from "../fixtures/xlsx/edit/desk.mjs";
import { EDIT_DIR } from "../fixtures/xlsx/edit/edits.mjs";
import { removedAtExit } from "./workspace-env.mjs";

// What Excel itself says of a workbook the server has edited (src/server/sheet-writes.mjs; docs/folders.md "Editing a workbook"), on a
// machine that has it and with none open; elsewhere it says so and passes:
//   - every file a run of edits leaves, one on another, an undo among them, opens with no repair, with the charts, pivot tables,
//     tables, formats, comments and names it had, each result in it Excel's own or left out (tests/probes/xlsx-edits.mjs --check);
//   - formulas typed into it, every one of tests/fixtures/xlsx/edit/typed.mjs that Gallery takes and as many filled: the file opens, and
//     each comes to what it came to typed into Excel itself;
//   - while Excel has the workbook open an edit is refused, "open", the file not touched; Excel then changes another row and closes it,
//     and the same edit, sent again with the rows as the page saw them, goes in beside Excel's.
const here = path.dirname(fileURLToPath(import.meta.url));
const powershell = ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File"];
const has = (command, args, words) => {
  try {
    return words.test(execFileSync(command, args, { encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "ignore"] }));
  } catch {
    return false;
  }
};
// Whether what Excel says of a cell (xlsx-edits.ps1: an error by its number) is `value`, an answer's or Gallery's.
const ERRORS = { 2000: "#NULL!", 2007: "#DIV/0!", 2015: "#VALUE!", 2023: "#REF!", 2029: "#NAME?", 2036: "#NUM!", 2042: "#N/A" };
const like = (its, value) => sameResult(its?.error ? { error: ERRORS[its.error] } : its === undefined && value === "" ? "" : its, value);
const why = process.platform !== "win32" ? "no Windows here" : !has("reg", ["query", "HKCR\\Excel.Application\\CLSID"], /\{/) ? "no Excel on this machine"
  : has("tasklist", ["/FI", "IMAGENAME eq EXCEL.EXE", "/NH"], /EXCEL\.EXE/i) ? "an Excel is open: left alone" : null;
if (why) console.log(`sheet-write-excel: not run, ${why}.`);
else await withExcel();

async function withExcel() {
  const temporary = removedAtExit(await fs.mkdtemp(path.join(os.tmpdir(), "gallery-sheet-write-excel-")));
  const own = path.join(temporary, "excel"); // what Excel leaves of its own
  await fs.mkdir(own);
  const env = { ...process.env, TEMP: own, TMP: own };
  const base = await fs.readFile(path.join(EDIT_DIR, "base.xlsx"));
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const appears = async (file, ms = 60_000) => {
    for (const end = Date.now() + ms; Date.now() < end; await wait(100)) if (await fs.stat(file).then(() => true, () => false)) return true;
    return false;
  };

  // ---------- V2, V3, V4 ----------
  const asked = path.join(temporary, "asked");
  await fs.mkdir(asked);
  await fs.writeFile(path.join(asked, "a0000.xlsx"), base);
  const at = await openDesk(path.join(temporary, "desk"), base);
  const list = [];
  const edits = [];
  const keep = async (about) => {
    const file = `b${String(list.length).padStart(4, "0")}.xlsx`;
    await fs.copyFile(at.file, path.join(asked, file));
    list.push({ file, original: "a0000.xlsx", about, edits: [...edits] });
  };
  const steps = [];
  for (const [sheet, words] of [
    ["销售", { C2: "100" }], ["销售", { D3: "50%", O5: "2026-12-24" }], ["销售", { I2: "7" }], ["销售", { A14: "华北" /* (one of its list) */, B20: "¥1,200.5", V30: "8:30" }], ["模型", { B1: "12" }], ["填报", { B2: "3" }],
    ["销售", { B3: "", O2: "20%", N2: "合并的一格" }], ["销售", { H2: "TRUE", R2: "#N/A" }],
    ["销售", Object.fromEntries(Array.from({ length: 200 }, (_, i) => [`${lettersOf(1 + (i % 4))}${40 + Math.floor(i / 4)}`, i % 7 ? String(i) : `第 ${i} 格`]))],
  ]) {
    const answer = await at.type(sheet, words);
    assert.ok(answer.ok, `${sheet} ${JSON.stringify(words).slice(0, 80)}: ${answer.message}`);
    steps.push(answer.back);
    for (const address of Object.keys(words)) edits.push({ at: `${sheet}!${address}`, kind: "typed" });
    await keep(`${sheet} ${Object.keys(words).slice(0, 4)}`);
  }
  let undone = null;
  for (const step of steps.splice(-3).reverse()) assert.ok((undone = await at.step(step)).ok, undone.message);
  await keep("three steps back");
  assert.ok((await at.step(undone.back)).ok);
  await keep("and one on again");
  at.sheets.close();
  await fs.writeFile(path.join(asked, "list.json"), JSON.stringify(list));
  execFileSync("powershell.exe", [...powershell, path.join(here, "../probes/xlsx-edits.ps1"), "-Folder", asked], { encoding: "utf8", windowsHide: true, timeout: 300_000, env });
  const said = execFileSync(process.execPath, [path.join(here, "../probes/xlsx-edits.mjs"), "--check", asked], { encoding: "utf8" });
  const tally = JSON.parse(said.split("\n")[0]);
  assert.deepEqual([tally.files, tally.refused, tally.objects, tally.wrong, tally.notOpenedBefore], [list.length, 0, 0, 0, 0], said);
  assert.ok(tally.results > 100 && tally.none > 0, `results Excel says too, and ones left to it: ${said.split("\n")[0]}`);

  // What the file has no result of is Excel's as it opens: of the numbers there now, never the ones before.
  for (const line of (await fs.readFile(path.join(asked, "said.jsonl"), "utf8")).trim().split("\n").map((each) => JSON.parse(each))) {
    if (line.file === "a0000.xlsx") continue;
    const cells = new Map(line.sheets[0].cells.map(([row, col, value]) => [`${lettersOf(col)}${row + 1}`, value]));
    const amounts = [2, 3, 4, 5, 6, 7, 8, 10, 11].map((r) => cells.get(`C${r}`) ?? 0); // (row 9 is hidden: its total, SUBTOTAL(109), passes it over)
    assert.deepEqual([cells.get("J2"), cells.get("K2"), cells.get("C12")], [cells.get("C2") * 10, cells.get("C2") + 100, amounts.reduce((sum, each) => sum + each, 0)], `${line.file}: an array, one that spills, a table's total`);
    assert.equal(cells.get("C2"), 100, line.file);
  }

  // ---------- formulas ----------
  // Each in the row it was asked in, a column of its own (that a formula meets the cells of its row is part of what it means); then
  // those of the first row filled down over ten.
  const formulas = path.join(temporary, "formulas");
  await fs.mkdir(formulas);
  const typing = await openDesk(path.join(temporary, "typing"), base);
  const cases = JSON.parse(await fs.readFile(path.join(EDIT_DIR, "answers", "typed.json"), "utf8")).cases;
  const typed = [];
  const words = {};
  for (const [ref, text, value] of cases) {
    const address = `${lettersOf(60 + typed.length)}${ref.slice(1)}`;
    const book = { ...(typing.names ??= await typing.sheets.edit("doc", { kind: "names" })) };
    assert.ok(book.ok);
    const taken = await typing.sheets.edit("doc", { kind: "moved", from: { sheet: "销售", rows: [0], cols: [0] }, to: { sheet: "销售", rows: [0], cols: [0] }, cells: [{ i: 0, j: 0, text: `=${text}` }] });
    if (!taken.ok || value?.refused || /(?:^|[^A-Z\d$])\$?\d+:\$?\d/i.test(text)) continue; // (a whole row would read the others here)
    words[address] = `=${text}`;
    typed.push({ address, text, value: value ?? 0 });
  }
  const put = await typing.type("销售", words);
  assert.ok(put.ok, JSON.stringify(put).slice(0, 300));
  await fs.copyFile(typing.file, path.join(formulas, "typed.xlsx"));
  const down = typed.filter(({ address }) => /[A-Z]3$/.test(address)).slice(0, 200);
  const cols = down.map(({ address }) => placeOf(address).c);
  const copied = await typing.sheets.edit("doc", { kind: "words", sheet: "销售", rows: [2], cols });
  const filled = await typing.sheets.edit("doc", { kind: "moved", from: { sheet: "销售", rows: [2], cols }, to: { sheet: "销售", rows: Array.from({ length: 10 }, (_, i) => 40 + i), cols }, cells: copied.own });
  assert.ok(filled.ok, JSON.stringify(filled).slice(0, 300));
  const fill = await typing.sheets.edit("doc", { kind: "cells", sheet: "销售", version: typing.sheets.version("doc"), cells: filled.cells.map(({ i, j, text, file }) => ({ r: 40 + i, c: cols[j], text, file })) });
  assert.ok(fill.ok, JSON.stringify(fill).slice(0, 300));
  await fs.copyFile(typing.file, path.join(formulas, "filled.xlsx"));
  const mine = Object.values(await valuesOf(await typing.bytes()))[0];
  typing.sheets.close();
  execFileSync("powershell.exe", [...powershell, path.join(here, "../probes/xlsx-edits.ps1"), "-Folder", formulas], { encoding: "utf8", windowsHide: true, timeout: 300_000, env });
  const heard = new Map((await fs.readFile(path.join(formulas, "said.jsonl"), "utf8")).trim().split("\n").map((each) => JSON.parse(each)).map((each) => [each.file, each]));
  let agreed = 0;
  for (const name of ["typed.xlsx", "filled.xlsx"]) {
    const line = heard.get(name);
    assert.ok(line && line.opens !== false, `${name}: ${line?.refusal}`);
    const cells = new Map(line.sheets[0].cells.map(([row, col, value]) => [`${lettersOf(col)}${row + 1}`, value]));
    for (const { address, text, value } of typed) {
      const its = cells.get(address);
      assert.ok(like(its, value), `${name} ${address} =${text}: ${JSON.stringify(its)}, typed ${JSON.stringify(value)}`);
      agreed += 1;
    }
    if (name === "typed.xlsx") continue;
    for (const { i, j } of filled.cells) {
      const address = `${lettersOf(cols[j])}${41 + i}`;
      if (mine[address].value !== null) assert.ok(like(cells.get(address), mine[address].value), `${address} =${mine[address].formula}: ${JSON.stringify(mine[address].value)}, Excel ${JSON.stringify(cells.get(address))}`);
    }
  }

  // ---------- V5, V6 ----------
  const held = await openDesk(path.join(temporary, "held"), base);
  const saw = await held.window();
  const marks = Object.fromEntries(saw.rows.map(({ r, h }) => [r, h]));
  const type = () => held.type("销售", { C2: "100" }, { version: saw.version, marks, heads: saw.sheet.heads });
  const signals = path.join(temporary, "signals");
  await fs.mkdir(signals);
  const excel = spawn("powershell.exe", [...powershell, path.join(here, "../fixtures/xlsx/edit/holding.ps1"), "-File", held.file, "-Signals", signals], { windowsHide: true, stdio: ["ignore", "pipe", "pipe"], env });
  let out = "";
  for (const stream of [excel.stdout, excel.stderr]) stream.on("data", (bytes) => (out += bytes));
  const over = new Promise((resolve) => excel.on("close", resolve));
  try {
    assert.ok(await appears(path.join(signals, "opened")), `Excel opens it: ${out}`);
    assert.equal(await fs.readFile(path.join(signals, "opened"), "utf8"), "False", "to change it");
    const refused = await type();
    assert.deepEqual([refused.ok, refused.reason, refused.message], [false, "open", "Excel 正开着这个文件，关掉以后会自动存进去"]);
    assert.ok(base.equals(await held.bytes()), "the file does not move");
  } finally {
    await fs.writeFile(path.join(signals, "go"), "");
  }
  assert.ok(await appears(path.join(signals, "closed")), `Excel saves and closes it: ${out}`);
  let written;
  for (let left = 40; left > 0; left -= 1) {
    written = await type();
    if (written.reason !== "open") break;
    await wait(250);
  }
  assert.ok(written.ok, `written once Excel is done with it: ${JSON.stringify(written).slice(0, 300)}`);
  assert.deepEqual([await held.shown(0, "C2"), await held.shown(0, "O5")], ["100", "42"], "both there: the words, and the row Excel changed");
  held.sheets.close();
  await over;
  await stopSheetPool();
  console.log(`sheet-write-excel: ${tally.files} files the server wrote open in Excel with no repair and with every object they had, ${typed.length} formulas typed and ${filled.cells.length} filled, ${agreed} of them what they come to typed into Excel, ${tally.results} results Excel's own, ${tally.none} left to it; the file open in Excel not written, written beside Excel's change once it is closed.`);
}
