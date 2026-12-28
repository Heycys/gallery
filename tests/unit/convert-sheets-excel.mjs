import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runSheet, stopSheetPool } from "../../src/server/sheet-pool.mjs";
import { csvToWorkbook } from "../../src/transfer/convert/workbook.mjs";
import { givenOf, openDesk, placeOf } from "../fixtures/xlsx/edit/desk.mjs";
import { shownByExcel } from "../fixtures/xlsx/edit/excel.mjs";
import { removedAtExit } from "./workspace-env.mjs";

// What Excel itself says of a workbook made of a CSV (转换为 › Excel, src/transfer/convert/workbook.mjs; docs/folders.md "Converting"), on a
// machine that has it and with no window of it open; elsewhere it says so and passes: it opens with no repair, every cell shows the CSV's
// very words, none of them a formula, Gallery's formula columns are formulas whose results are Gallery's, and no column is too narrow. One of them is edited then as
// a page edits it (docs/folders.md "Editing a workbook": its sheet called other names, looks, widths, a fill, a sheet more, cells typed
// before and after each), Excel shows every cell as Gallery does, and its sheets as CSV files (转换为 › CSV) say what Excel says they hold.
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
if (why) console.log(`convert-sheets-excel: not run, ${why}.`);
else await withExcel();

async function withExcel() {
  const temporary = removedAtExit(await fs.mkdtemp(path.join(os.tmpdir(), "gallery-convert-excel-")));
  const own = path.join(temporary, "excel"); // what Excel leaves of its own
  const asked = path.join(temporary, "asked");
  await fs.mkdir(own);
  await fs.mkdir(asked);
  const rows = [
    ["单号", "电话", "名称", "数量", "单价", "金额", "折扣", "日期", "时间", "版本", "备注", "长"],
    ["007", "13800138000", "=SUM(A1)", "12", "19.90", "1,234.50", "60%", "2026/1/5", "2026-12-28 08:30:00", "1.2.3", "a & <b> \"c\"", "x".repeat(3000)],
    ["008", "13900139000", "+旋钮", "3", ".5", "¥12.00", "12.5%", "2026/12/28", "2026-12-28 23:59:59", "3E5", "-abc", "1234567890123456"],
    ["010", "13700137000", "@x", "-7", "1234567890123456", "$3", "0%", "2026/2/30", "", "1-2", "a_x0041_b", "TRUE"],
  ];
  const csv = `${rows.map((row) => row.map((words) => `"${words.replaceAll('"', '""')}"`).join(",")).join("\r\n")}\r\n`;
  const table = { columns: [
    { id: "c1", match: { name: "数量", nth: 0, at: 3 }, type: "number", detected: true },
    { id: "f1", virtual: true, type: "formula", formula: "{c1}*2-1", name: "加倍" },
    { id: "f2", virtual: true, type: "formula", formula: 'IF({c1}>5,"多","少")', name: "多少" },
    { id: "f3", virtual: true, type: "formula", formula: "ROUND({c1}/3,1)", name: "三分", numberFormat: { format: "number", decimals: 1 } },
  ] };
  const made = { "a": csvToWorkbook(csv, { name: "a.csv", stem: "账单 'A&B' <一月>", table }), "b": csvToWorkbook("", { stem: "空" }), "c": csvToWorkbook("只有表头,二\n", { stem: "头" }), "d": csvToWorkbook("1,2\n3,4\n", { stem: "无头", language: "en" }) };
  for (const [name, { bytes, counts }] of Object.entries(made)) {
    assert.deepEqual(counts, [], name);
    await fs.writeFile(path.join(asked, `${name}.xlsx`), bytes);
  }
  // ---------- a CSV's workbook, edited through and through, and its sheets as CSV files ----------
  const bills = csvToWorkbook("编号,项目,数量,单价,日期\r\n007,苹果,12,1.50,2026/1/5\r\n008,梨,3,20.00,2026/1/6\r\n009,桃,1200,0.25,2026/12/28\r\n", { name: "流水.csv", stem: "流水" });
  const at = await openDesk(path.join(temporary, "desk"), Buffer.from(bills.bytes));
  const edited = async (op) => {
    const answer = await at.sheets.edit("doc", { version: at.sheets.version("doc"), view: "one", ...op });
    assert.ok(answer.ok, `${JSON.stringify(op).slice(0, 200)}: ${answer.message}`);
    return answer;
  };
  const look = (sheet, addresses, change) => edited({ kind: "look", sheet, cells: addresses.map(placeOf), look: change });
  const typed = (sheet, words) => edited({ kind: "cells", sheet, cells: Object.entries(words).map(([address, text]) => ({ ...placeOf(address), text })) });
  await typed("流水", { F1: "金额", F2: "=C2*D2" });
  await look("流水", ["F1", "F2"], { bold: true, ground: "yellow" });
  await look("流水", ["F2"], { number: "money", ink: "red", align: "center" });
  await edited({ kind: "add-sheet", name: "汇总" });
  await typed("汇总", { A1: "合计", B1: "=SUM(流水!F2:F4)", A2: "=流水!B2", B2: "=B1/2" });
  await edited({ kind: "rename-sheet", sheet: "流水", name: "一月 'A&B' 1" });
  // The fill: the formula as it reads in the cells below, each with the look of the first (as the page sends it).
  const like = { sheet: "一月 'A&B' 1", version: at.sheets.version("doc"), marks: {} };
  const { cells: moved } = await edited({ kind: "moved", from: { sheet: like.sheet, rows: [1], cols: [5] }, to: { sheet: like.sheet, rows: [2, 3], cols: [5] }, cells: [{ i: 0, j: 0, text: "=C2*D2" }] });
  await edited({ kind: "cells", sheet: like.sheet, like, cells: moved.map(({ file }, i) => ({ r: 2 + i, c: 5, text: "", file, like: [1, 5] })) });
  await edited({ kind: "widths", sheet: like.sheet, columns: [{ c: 1, px: 160 }, { c: 5, px: 120 }] });
  await edited({ kind: "rename-sheet", sheet: "汇总", name: "总" });
  await edited({ kind: "rename-sheet", sheet: like.sheet, name: "2026 一月" });
  await typed("2026 一月", { C2: "100", G2: "=总!B1" });
  await look("总", ["B1", "B2"], { number: "thousands", italic: true });
  await fs.copyFile(at.file, path.join(asked, "e.xlsx"));
  const shown = await givenOf(at.sheets, 2);
  const { result } = await runSheet("csv", { file: at.file, sheets: [0, 1] }, { key: "csv" }).done;
  at.sheets.close();
  stopSheetPool();
  const csvs = result.csvs.map(({ bytes }) => Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("utf8"));
  assert.deepEqual(csvs, [
    "编号,项目,数量,单价,日期,金额,\n007,苹果,100,1.5,2026-01-05,150,510\n008,梨,3,20,2026-01-06,60,\n009,桃,1200,0.25,2026-12-28,300,\n",
    "合计,510\n苹果,255\n",
  ], "its sheets as CSV files");

  const said = execFileSync("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", path.join(here, "../fixtures/xlsx/edit/answers.ps1"), "-Folder", asked], { encoding: "utf8", windowsHide: true, timeout: 300_000, env: { ...process.env, TEMP: own, TMP: own } });
  const answers = {};
  for (const name of Object.keys(made)) {
    answers[name] = JSON.parse(await fs.readFile(path.join(asked, `${name}.json`), "utf8").catch(() => assert.fail(said)));
    assert.equal(answers[name].opens, true, `${name}: ${answers[name].refusal}`);
  }
  assert.deepEqual(answers.a.sheets.map(({ name }) => name), ["账单 'A&B' <一月>"]);
  const cells = new Map(answers.a.sheets[0].cells.map((cell) => [cell.a, cell]));
  rows.forEach((row, at) => row.forEach((words, col) => {
    const address = `${String.fromCharCode(65 + col)}${at + 1}`;
    const cell = cells.get(address);
    if (words.length < 256) assert.equal(cell?.text ?? "", words, `${address}: Excel shows the CSV's words`);
    assert.ok(!cell?.f?.startsWith("=") || cell.f === words, `${address}: no formula: ${cell?.f}`);
    assert.equal(cell?.bold ?? false, at === 0, `${address} bold`);
  }));
  assert.deepEqual(["M2", "M4", "N2", "N3", "O2", "O4"].map((at) => [cells.get(at)?.f, cells.get(at)?.text]), [["=D2*2-1", "23"], ["=D4*2-1", "-15"], ['=IF(D2>5,"多","少")', "多"], ['=IF(D3>5,"多","少")', "少"], ["=ROUND(D2/3,1)", "4.0"], ["=ROUND(D4/3,1)", "-2.3"]]);
  assert.deepEqual([answers.b.sheets[0].cells.length, answers.c.sheets[0].cells.length, answers.d.sheets[0].cells.map(({ text }) => text)], [0, 2, ["1", "2", "3", "4"]]);
  const all = JSON.parse(await fs.readFile(path.join(asked, "e.json"), "utf8").catch(() => assert.fail(said)));
  assert.equal(all.opens, true, `edited: ${all.refusal}`);
  assert.deepEqual(all.sheets.map(({ name }) => name), ["2026 一月", "总"]);
  let same = 0;
  all.sheets.forEach((sheet, index) => {
    const theirs = new Map(sheet.cells.map((cell) => [cell.a, cell]));
    for (const { r, cells: ours } of shown[index].rows) for (const cell of ours) {
      const address = `${String.fromCharCode(65 + cell.c)}${r + 1}`;
      const excel = theirs.get(address);
      if (!cell.t && !excel) continue;
      assert.deepEqual([(excel?.text ?? "").replace(/[\s\u00a0]+/g, ""), excel?.bold ?? false, excel?.italic ?? false], [(cell.t ?? "").replace(/[\s\u00a0]+/g, ""), cell.b === 1, cell.i === 1], `edited: ${sheet.name}!${address}`);
      same += 1;
    }
  });
  const [first, second] = all.sheets.map((sheet) => new Map(sheet.cells.map((cell) => [cell.a, cell])));
  assert.deepEqual(["F2", "F3", "F4", "G2"].map((address) => first.get(address)?.f), ["=C2*D2", "=C3*D3", "=C4*D4", "=总!B1"]);
  assert.deepEqual(["B1", "A2"].map((address) => second.get(address)?.f), ["=SUM('2026 一月'!F2:F4)", "='2026 一月'!B2"], "the formulas by the names the sheets have now");
  assert.ok(same >= 28, `${same} cells`);
  console.log(`convert-sheets-excel: one edited in twelve ways opens with no repair too, ${same} cells as Gallery shows them.`);
  // At the columns' own widths (answers.ps1 widens each before it reads; shown.ps1 leaves them): an amount and a day with its time longer
  // below the first 1,000 rows, an amount and a formula's result longer by their column's format, none of them ####.
  const lines = Array.from({ length: 1200 }, (_, at) => (at === 1100 ? '1101,"¥12,345,678.90",2026-12-28 08:30:00,1234567' : `${at + 1},¥1.50,2026-1-5,5`));
  const money = { columns: [
    { id: "c4", match: { name: "钱", nth: 0, at: 3 }, type: "number", detected: true, numberFormat: { format: "cny" } },
    { id: "f1", virtual: true, type: "formula", formula: "{c4}*10", name: "十倍", numberFormat: { format: "cny" } },
  ] };
  const late = csvToWorkbook(["序,金额,日期,钱", ...lines].join("\n"), { name: "e.csv", stem: "后面", table: money });
  assert.deepEqual(late.counts, []);
  const wide = (await shownByExcel(path.join(temporary, "widths"), [{ name: "e", bytes: late.bytes, ask: [{ sheet: "后面", cells: ["B2", "C2", "D2", "E2", "B1102", "C1102", "D1102", "E1102"] }] }])).get("e");
  assert.equal(wide.opens, true);
  assert.deepEqual([...wide.cells.values()].map(({ text }) => text), ["¥1.50", "2026-1-5", "¥5.00", "¥50.00", "¥12,345,678.90", "2026-12-28 08:30:00", "¥1,234,567.00", "¥12,345,670.00"], "shown whole, never as ####");
  console.log(`convert-sheets-excel: ${Object.keys(made).length} workbooks made of a CSV open in Excel with no repair, ${cells.size} cells as the CSV has them.`);
}
