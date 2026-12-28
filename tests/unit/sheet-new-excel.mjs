import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { blankWorkbook } from "../../src/server/new-files.mjs";
import { stopSheetPool } from "../../src/server/sheet-pool.mjs";
import { givenOf, openDesk, placeOf } from "../fixtures/xlsx/edit/desk.mjs";
import { patched, placeOf as cellAt } from "../fixtures/xlsx/patched.mjs";
import { removedAtExit } from "./workspace-env.mjs";

// What Excel itself says of a workbook Gallery made (src/formats/xlsx/blank.mjs; docs/folders.md "Editing a workbook", "A new workbook"),
// on a machine that has it and with no window of it open; elsewhere it says so and passes. In either language: blank, typed in, with
// formulas, bold and in other number formats, coloured, its columns drawn wider, with a sheet more, all of it undone and done again, every file opens with no repair,
// its sheets by their names, each cell with the value, the formula and the words Gallery shows.
const here = path.dirname(fileURLToPath(import.meta.url));
const has = (command, args, words) => {
  try {
    return words.test(execFileSync(command, args, { encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "ignore"] }));
  } catch {
    return false;
  }
};
const why = process.platform !== "win32" ? "no Windows here" : !has("reg", ["query", "HKCR\\Excel.Application\\CLSID"], /\{/) ? "no Excel on this machine"
  : has("powershell.exe", ["-NoProfile", "-Command", "@(Get-Process excel -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 }).Count"], /[1-9]/) ? "an Excel is open: left alone" : null;
if (why) console.log(`sheet-new-excel: not run, ${why}.`);
else await withExcel();

async function withExcel() {
  const temporary = removedAtExit(await fs.mkdtemp(path.join(os.tmpdir(), "gallery-sheet-new-excel-")));
  const own = path.join(temporary, "excel"); // what Excel leaves of its own
  const asked = path.join(temporary, "asked");
  await fs.mkdir(own);
  await fs.mkdir(asked);
  const kept = []; // each file's name, its sheets, what Gallery shows of its cells
  for (const language of ["zh", "en"]) {
    const blank = blankWorkbook(language);
    let at = await openDesk(path.join(temporary, language), blank, { name: "未命名.xlsx" });
    const keep = async (about, sheets = ["Sheet1"]) => {
      const name = `${language}${String(kept.length).padStart(2, "0")}`;
      await fs.copyFile(at.file, path.join(asked, `${name}.xlsx`));
      const given = await givenOf(at.sheets, sheets.length);
      kept.push({ name, about: `${language}, ${about}`, sheets, cells: given.map(({ rows }) => rows.flatMap(({ r, cells }) => cells.filter(({ t }) => t).map((cell) => [`${String.fromCharCode(65 + cell.c)}${r + 1}`, cell]))) });
    };
    const steps = [];
    const did = async (answer) => {
      assert.ok(answer.ok, answer.message);
      steps.push(answer.back);
    };
    const look = (addresses, change) => at.sheets.edit("doc", { kind: "look", sheet: "Sheet1", version: at.sheets.version("doc"), view: "one", cells: addresses.map(placeOf), look: change });
    await keep("blank");
    await did(await at.type("Sheet1", { A1: "项目 <甲 & 乙>", B1: "1,234.5", C1: "12.5%", D1: "2026-03-01", E1: "TRUE", A3: "'007" }));
    await keep("typed in");
    await did(await look(["A1", "B1"], { bold: true }));
    await did(await look(["B1"], { number: "money" }));
    await did(await look(["F1"], { italic: true })); // (an empty cell)
    await keep("looks");
    await did(await at.type("Sheet1", { B3: "=SUM(B1:C1)*2", C3: '=IF(E1,A1,"无")' }));
    await did(await look(["A1", "B3", "H9"], { ground: "yellow", ink: "red" }));
    await did(await look(["A1"], { align: "center" }));
    await did(await at.sheets.edit("doc", { kind: "widths", sheet: "Sheet1", version: at.sheets.version("doc"), view: "one", columns: [{ c: 0, px: 160 }, { c: 3, px: 96 }, { c: 6, px: 40 }] }));
    await keep("formulas, colours, widths");
    // (cells copied, their look with them: money and bold, a formula's colours, a colour with nothing in it)
    const like = { sheet: "Sheet1", version: at.sheets.version("doc"), marks: {} };
    await did(await at.sheets.edit("doc", { kind: "cells", sheet: "Sheet1", version: like.version, marks: {}, view: "one", like, cells: [
      { ...cellAt("B6"), value: 1234.5 }, { ...cellAt("B7"), text: "=SUM(B1:C1)*2" }, { ...cellAt("A8"), text: "" }, { ...cellAt("D6"), value: 46082 },
    ].map(({ row, col, ...cell }, index) => ({ r: row, c: col, ...cell, like: [[0, 1], [2, 1], [8, 7], [0, 3]][index] })) }));
    await keep("copied with their looks");
    await did(await at.sheets.edit("doc", { kind: "add-sheet", name: "明细 A&B", view: "one" }));
    await did(await at.type("明细 A&B", { B2: "7", C2: "=Sheet1!B3*B2" }));
    await keep("a sheet more", ["Sheet1", "明细 A&B"]);
    const ahead = [];
    for (const back of steps.reverse()) {
      const undone = await at.step(back);
      assert.ok(undone.ok, undone.message);
      ahead.unshift(undone.back);
    }
    await keep("all undone");
    for (const step of ahead) assert.ok((await at.step(step)).ok);
    await keep("done again", ["Sheet1", "明细 A&B"]);
    at.sheets.close();
    const { bytes } = await patched(blank, { sheets: [{ part: "xl/worksheets/sheet1.xml", cells: [{ ...cellAt("A1"), kind: "number", value: 2 }, { ...cellAt("B1"), kind: "formula", value: "SUM(A1,1)*21", result: { kind: "number", value: 63 } }] }] });
    at = await openDesk(path.join(temporary, `${language}-formula`), bytes, { name: "公式.xlsx" });
    await did(await at.type("Sheet1", { A1: "3" }));
    await keep("a formula");
    assert.equal(kept.at(-1).cells[0].find(([address]) => address === "B1")[1].t, "84");
    at.sheets.close();
  }
  stopSheetPool();

  const said = execFileSync("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", path.join(here, "../fixtures/xlsx/edit/answers.ps1"), "-Folder", asked], { encoding: "utf8", windowsHide: true, timeout: 300_000, env: { ...process.env, TEMP: own, TMP: own } });
  let shown = 0;
  const differ = [];
  for (const { name, about, sheets, cells } of kept) {
    const answer = JSON.parse(await fs.readFile(path.join(asked, `${name}.json`), "utf8").catch(() => assert.fail(said)));
    assert.equal(answer.opens, true, `${about}: ${answer.refusal}`);
    assert.deepEqual(answer.sheets.map((each) => each.name), sheets, about);
    answer.sheets.forEach((sheet, index) => {
      const theirs = new Map(sheet.cells.filter((cell) => cell.text).map((cell) => [cell.a, cell]));
      assert.deepEqual([...theirs.keys()].sort(), cells[index].map(([address]) => address).sort(), `${about}: ${sheet.name}, the cells with something`);
      for (const [address, cell] of cells[index]) {
        const excel = theirs.get(address);
        assert.equal(excel.bold ?? false, cell.b === 1, `${about}: ${address} bold`);
        shown += 1;
        if (excel.text.replace(/\s+/g, "") !== cell.t.replace(/\s+/g, "")) differ.push(`${about}: ${address} Excel ${JSON.stringify(excel.text)}, Gallery ${JSON.stringify(cell.t)}`);
      }
    });
    if (about.endsWith("a formula")) assert.equal(answer.sheets[0].cells.find(({ a }) => a === "B1").f, "=SUM(A1,1)*21", about);
  }
  assert.deepEqual(differ, [], "Excel shows what Gallery shows");
  console.log(`sheet-new-excel: ${kept.length} workbooks Gallery made, blank and worked in, open in Excel with no repair, ${shown} cells as Gallery shows them.`);
}
