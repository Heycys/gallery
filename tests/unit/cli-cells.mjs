import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { fromData, leftSaid, lookGiven, setOf, widthGiven } from "../../src/cli/cells.mjs";
import { areaOf, areaSaid } from "../../src/cli/sheet-looks.mjs";
import { projectRoot } from "../../src/shared/paths.mjs";
import { EXCEL_DIR, SAMPLES_DIR } from "../fixtures/xlsx/index.mjs";
import { book, fx, inl, num, row, ws } from "../fixtures/xlsx/book.mjs";
import { entriesOf } from "../fixtures/xlsx/patched.mjs";
import { zipBuffer } from "../fixtures/xlsx/zipwrite.mjs";

// XE9 of the workbook editing work (docs/folders.md "Excel workbooks", "The commands"): gallery cells changes cells of an .xlsx or .xlsm
// by the patch the page's edits use, all of them or none, and says what it did in words an Agent goes on by.
//   the words of --set (a sheet quoted, unnamed, or with a "!" or "=" in its name; a range and a non-cell refused) and of --from
//   (an array or { sheet, cells }, that an item of the array too; "value" needed; a whole number past 15 digits refused);
//   a write: the cells as they show, the formulas that followed, those with no result, the formula written over, the file as it was kept
//   in the data folder, --json's shape, a write that changes nothing; of a long table its formulas and what became something else first;
//   the words of areas, looks and widths, a wrong one refused with what would be right; a heading, money, widths, a sum on a sheet more in
//   one run, read back by gallery read --looks in the same words: the chart, the pivot table and the other sheets as they were to the byte,
//   the file before it kept whole; one part refused, and the parts written before it taken back to the bytes there were;
//   "was": another content, nothing written, what the cell holds said; the same content, written;
//   the workbook's rules (data validation): a value one does not allow refused with what it allows and the workbook's own words, one that
//   only warns written with --accept-warnings, one nobody judges written and named;
//   refused with nothing written: a locked cell beside an unlocked one, a covered cell of a merged area, a formula, a sheet not there or
//   hidden, several sheets and none named, a cell twice, Excel's lock file beside the workbook, a file that is no workbook, one that does
//   not open; a number format Excel would not open the file with; a mistake of the command line exits 2;
//   what a run stopped half way left in the file, and what to do then (the stop itself: sheet-together.mjs).

const run = promisify(execFile);
const root = await fs.mkdtemp(path.join(os.tmpdir(), "cli-cells-"));
const data = path.join(root, "data");
const home = path.join(root, "home");
const work = path.join(root, "work");
const bin = path.join(projectRoot, "src", "cli", "bin.mjs");
const env = { GALLERY_DATA_DIR: data, GALLERY_DEFAULT_WORKSPACE: home, GALLERY_ASSETS_DIR: path.join(root, "assets"), GALLERY_NO_BROWSER: "1", GALLERY_NO_SYSTEM_OPEN: "1", GALLERY_NO_UPDATE_CHECK: "1", GALLERY_LANGUAGE: "zh", GALLERY_SYSTEM_TRASH: path.join(root, "trash") };
const gallery = async (args) => {
  const all = { ...process.env, ...env };
  delete all.GALLERY_WORKSPACE;
  try {
    const { stdout, stderr } = await run(process.execPath, ["--max-old-space-size=2048", bin, ...args], { cwd: work, env: all, timeout: 120_000 });
    return { code: 0, stdout, stderr };
  } catch (error) {
    if (typeof error.code !== "number") throw error;
    return { code: error.code, stdout: error.stdout, stderr: error.stderr };
  }
};
const sha = async (file) => createHash("sha256").update(await fs.readFile(file)).digest("hex");
const json = async (args) => {
  const result = await gallery([...args, "--json"]);
  return { code: result.code, ...JSON.parse(result.stdout) };
};

try {
  await fs.mkdir(work, { recursive: true });

  // ---------- the words ----------
  assert.deepEqual(setOf("销售!B12=120"), { sheet: "销售", r: 11, c: 1, text: "120" });
  assert.deepEqual(setOf("'Q1 report'!$C$3=苹果"), { sheet: "Q1 report", r: 2, c: 2, text: "苹果" });
  assert.deepEqual(setOf("B2="), { sheet: null, r: 1, c: 1, text: "" });
  assert.deepEqual(setOf("销售!B2==SUM(A1:A3)"), { sheet: "销售", r: 1, c: 1, text: "=SUM(A1:A3)" });
  assert.deepEqual(setOf("销售!B2=a=b!C3"), { sheet: "销售", r: 1, c: 1, text: "a=b!C3" });
  assert.deepEqual(setOf("a=b!c!A1=x"), { sheet: "a=b!c", r: 0, c: 0, text: "x" });
  assert.throws(() => setOf("销售!A1:B2=1"), /no ranges/);
  for (const bad of ["销售!=1", "销售!A0=1", "销售!XFE1=1", "B2", "=1", ""]) assert.throws(() => setOf(bad), /--set/, bad);
  assert.deepEqual(fromData([{ cell: "销售!B2", value: 3 }, { sheet: "x", cell: "A1", value: "007", was: null }], "f"), [
    { sheet: "销售", r: 1, c: 1, value: 3 },
    { sheet: "x", r: 0, c: 0, text: "007", was: null },
  ]);
  assert.deepEqual(fromData({ sheet: "表", cells: [{ cell: "A2", value: null }] }, "f"), [{ sheet: "表", r: 1, c: 0, value: null }]);
  for (const [bad, said] of [
    [{}, /holds/], [[1], /not an object/], [[{ cell: "A1" }], /needs "value"/], [[{ value: 1 }], /needs "cell"/], [[{ cell: "A1", value: {} }], /"value" is/],
    [[{ cell: "A1", value: 1, wsa: 2 }], /has "wsa"/], [[{ cell: "A1:B2", value: 1 }], /not a cell/], [[{ sheet: "x", cell: "y!A1", value: 1 }], /two sheets/],
    [[{ cell: "A1", value: 12345678901234567 }], /15 digits/],
  ]) assert.throws(() => fromData(bad, "f"), said, JSON.stringify(bad));

  // a sheet's together, several sheets' in one list, beside items that name their own
  assert.deepEqual(fromData([{ sheet: "表", cells: [{ cell: "A1", value: "月份", look: "bold" }, { area: "B", width: 12 }] }, { sheet: "x", cell: "A1", value: 1 }, { cells: [{ cell: "y!A1", value: 2 }] }], "f"), [
    { sheet: "表", r: 0, c: 0, text: "月份" }, { sheet: "表", area: [0, 0, 0, 0], look: { bold: true } }, { sheet: "表", area: [0, 1, null, 1], width: 12 }, { sheet: "x", r: 0, c: 0, value: 1 }, { sheet: "y", r: 0, c: 0, value: 2 },
  ]);
  for (const [bad, said] of [[[{ sheet: "表", cells: [{ cell: "A1", value: 1 }, { cell: "A2" }] }], /item 1, item 2 .*needs "value"/], [[{ sheet: "表", cells: [], cell: "A1" }], /item 1 has "cells"/], [[{ sheet: "表", cells: "A1" }], /has "cells"/], [[{ sheet: 3, cells: [{ cell: "A1", value: 1 }] }], /"sheet" is/]]) assert.throws(() => fromData(bad, "f"), said, JSON.stringify(bad));

  // ---------- what a run stopped half way left ----------
  assert.deepEqual(leftSaid({ next: "关掉它再运行一次" }), { left: "什么也没写", next: "关掉它再运行一次" });
  let stopped = leftSaid({ stands: ["新工作表「小结」", "「销售」的样子"], next: "关掉它再运行一次" });
  assert.ok(/已经写进文件、没能撤回：新工作表「小结」、「销售」的样子；后面的没有写/.test(stopped.left) && /^关掉它再运行一次；再运行时去掉已经写进文件的这几样$/.test(stopped.next), JSON.stringify(stopped));
  stopped = leftSaid({ between: ["新工作表「小结」"], next: "等那个程序存完，再运行一次这条命令" });
  assert.ok(/可能还在，也可能被盖掉了：新工作表「小结」；后面的没有写/.test(stopped.left) && /^先 gallery read /.test(stopped.next) && !stopped.left.includes("已经写进文件"), JSON.stringify(stopped));

  // ---------- the words of areas, looks and widths ----------
  for (const [words, sheet, area, said = words] of [
    ["A1", null, [0, 0, 0, 0]], ["B2:D9", null, [1, 1, 8, 3]], ["D9:B2", null, [1, 1, 8, 3], "B2:D9"], ["$B$2:$D$9", null, [1, 1, 8, 3], "B2:D9"], ["b:d", null, [0, 1, null, 3], "B:D"], ["B", null, [0, 1, null, 1]],
    ["3:5", null, [2, 0, 4, null]], ["3", null, [2, 0, 2, null], "3:3"], ["销售!B:B", "销售", [0, 1, null, 1], "B"], ["'Q1 report'!1:1", "Q1 report", [0, 0, 0, null], "1:1"], ["a!b!C3", "a!b", [2, 2, 2, 2], "C3"],
  ]) {
    assert.deepEqual(areaOf(words), { sheet, area }, words);
    assert.equal(areaSaid(area), said, words);
    assert.deepEqual(areaOf(areaSaid(area, sheet)), { sheet, area }, `${words}: said and read again`);
  }
  for (const bad of ["", "销售", "A1:B", "A:3", "A0", "XFE1", "A1048577", "A1:B2:C3", "!A1", "A-B"]) assert.equal(areaOf(bad), null, bad);
  assert.deepEqual(lookGiven("销售!A1:D1=bold Center, fill:blue、color:#C00000"), { sheet: "销售", area: [0, 0, 0, 3], look: { bold: true, align: "center", ground: "blue", ink: "c00000" } });
  assert.deepEqual(lookGiven("'a=b'!C3=no-bold no-italic no-align no-color no-fill"), { sheet: "a=b", area: [2, 2, 2, 2], look: { bold: false, italic: false, align: "auto", ink: "auto", ground: "none" } });
  assert.deepEqual(lookGiven('B=italic format:#,##0.0 "万元";[Red]-0'), { sheet: null, area: [0, 1, null, 1], look: { italic: true, code: '#,##0.0 "万元";[Red]-0' } });
  for (const [bad, said] of [
    ["A1:D1", /an area, "="/], ["销售=bold", /an area, "="/], ["A1=", /no look said/], ["A1=bald", /"bald" is no look.*bold italic.*general number thousands money percent date time text.*#RRGGBB/], ["A1=fill:teal", /no color "teal".*gray orange/], ["A1=color:#12345", /no color/],
    ["A1=money percent", /one number format/], ["A1=money format:0.0", /one number format/], ["A1=format:", /format: takes/], [`A1=format:${"0".repeat(300)}`, /255/],
  ]) assert.throws(() => lookGiven(bad), said, bad);
  assert.deepEqual([widthGiven("销售!B:D=12.5"), widthGiven("A=auto")], [{ sheet: "销售", area: [0, 1, null, 3], width: 12.5 }, { sheet: null, area: [0, 0, null, 0], width: "auto" }]);
  for (const bad of ["A1=20", "3:3=20", "A=0", "A=256", "A=wide", "A=", "A"]) assert.throws(() => widthGiven(bad), /--width/, bad);
  assert.deepEqual(fromData([{ cell: "S!B2", value: 3, look: "bold" }, { area: "S!B:C", look: "money", width: 14 }, { sheet: "S", area: "D", width: "auto" }], "f"), [
    { sheet: "S", r: 1, c: 1, value: 3 }, { sheet: "S", area: [1, 1, 1, 1], look: { bold: true } }, { sheet: "S", area: [0, 1, null, 2], look: { number: "money" } }, { sheet: "S", area: [0, 1, null, 2], width: 14 }, { sheet: "S", area: [0, 3, null, 3], width: "auto" },
  ]);
  for (const [bad, said] of [
    [{ area: "A1:B2", value: 1 }, /one "cell", not into "area"/], [{ area: "A1:B2" }, /"look" or "width"/], [{ area: "A1:B2", width: 3 }, /whole columns/], [{ area: "A1:", look: "bold" }, /not an area/], [{ cell: "A1", area: "A1", look: "bold" }, /needs "cell"/],
    [{ cell: "A1", look: "bald" }, /item 1: "bald" is no look/], [{ cell: "A1", look: { bold: true } }, /"look" is a string/], [{ area: "A", width: true }, /"width" is/], [{ area: "A", width: 900 }, /1 to 255/],
  ]) assert.throws(() => fromData([bad], "f"), said, JSON.stringify(bad));

  // ---------- a write ----------
  const base = path.join(work, "base.xlsx");
  await fs.copyFile(path.join(EXCEL_DIR, "..", "edit", "base.xlsx"), base);
  const before = await sha(base);
  let result = await gallery(["cells", base, "--set", "填报!B2=1"]);
  assert.equal(result.code, 0, result.stderr + result.stdout);
  for (const piece of ["写好了 base.xlsx（1 格）", "填报!B2 = 1（数字）", "跟着变的公式", "填报!C2 = 2（数字）", "个公式没有结果", "Gallery 显示「未计算」，不是 0", "今天第一次改之前的原样留在 "]) assert.ok(result.stdout.includes(piece), `it says ${piece}:\n${result.stdout}`);
  const original = /今天第一次改之前的原样留在 (.+\.xlsx)/.exec(result.stdout)[1].trim();
  assert.ok(original.startsWith(path.join(data, "workbooks")), `the original in the data folder: ${original}`);
  assert.equal(await sha(original), before, "the workbook as it was");
  const written = await sha(base);
  assert.notEqual(written, before, "written");
  assert.ok(!existsSync(path.join(work, "base 改之前.xlsx")), "nothing put beside it");

  // The same again: nothing to change, no byte written.
  result = await gallery(["cells", base, "--set", "填报!B2=1"]);
  assert.ok(result.code === 0 && result.stdout.includes("这几格本来就是这样，什么也没写"), result.stdout + result.stderr);
  assert.equal(await sha(base), written);

  // --json: the shape; a formula written over is said; the day's original is the first one.
  let answer = await json(["cells", base, "--set", "填报!B2=3", "--set", "销售!I2=9"]);
  assert.deepEqual([answer.code, answer.ok, answer.file, answer.manualCalculation], [0, true, base, false], JSON.stringify(answer));
  assert.match(answer.version, /^[0-9a-f]{16}$/);
  assert.deepEqual(answer.cells, [{ cell: "填报!B2", shown: "3", type: "number" }, { cell: "销售!I2", shown: "9", type: "number" }]);
  assert.deepEqual(answer.replacedFormulas, [{ cell: "销售!I2", formula: "=C2+1" }]);
  assert.equal(answer.original, original, "one original a day");
  assert.ok(answer.uncalculated.count >= 1 && /!/.test(answer.uncalculated.first), JSON.stringify(answer.uncalculated));
  assert.ok(answer.calculated.every((each) => each.cell && (each.uncalculated || each.shown !== undefined)), JSON.stringify(answer.calculated));

  // ---------- was ----------
  const held = await sha(base);
  answer = await json(["cells", base, "--from", await from([{ cell: "填报!B2", value: 4, was: 3 }, { cell: "销售!I2", value: 1, was: 7 }])]);
  assert.deepEqual([answer.code, answer.ok, answer.reason], [1, false, "was"], JSON.stringify(answer));
  assert.deepEqual(answer.cells, [{ cell: "销售!I2", was: 7, now: { shown: "9", value: "9" } }]);
  assert.equal(await sha(base), held, "was not matching: nothing written, the matching cell neither");
  result = await gallery(["cells", base, "--from", await from([{ cell: "销售!I2", value: 1, was: 7 }])]);
  assert.ok(result.code === 1 && result.stderr.includes("有 1 格现在的内容和说的不一样") && result.stderr.includes("销售!I2：现在是 9，不是 7") && result.stderr.includes("下一步：照上面现在的内容"), result.stderr);
  answer = await json(["cells", base, "--from", await from([{ cell: "填报!B2", value: 4, was: 3 }])]);
  assert.deepEqual([answer.code, answer.ok], [0, true], JSON.stringify(answer));
  // A formula as was; BOM and a { sheet, cells } form, a number, true and null.
  answer = await json(["cells", base, "--from", await from({ sheet: "销售", cells: [{ cell: "R3", value: null, was: "=C2>3" }, { cell: "F2", value: true, was: "首批" }] }, "\uFEFF")]);
  assert.deepEqual([answer.code, answer.cells.map((each) => [each.cell, each.shown, each.type])], [0, [["销售!R3", "", "empty"], ["销售!F2", "TRUE", "bool"]]], JSON.stringify(answer));

  // ---------- formulas ----------
  answer = await json(["cells", base, "--set", "销售!Y2==sum(c2:C4)*$C$2", "--set", "销售!Y3='=C2", "--set", "销售!Y4==Now()", "--from", await from([{ cell: "销售!Y5", value: "=Y2/2" }, { cell: "填报!B2", value: "=销售!Y2+1", was: 4 }])]);
  assert.deepEqual([answer.code, answer.ok], [0, true], JSON.stringify(answer));
  const [sum, words, clock, half, across] = answer.cells;
  assert.deepEqual([sum.type, Number(half.shown) * 2, Number(across.shown) - 1], ["number", Number(sum.shown), Number(sum.shown)], JSON.stringify(answer.cells));
  assert.deepEqual([words.shown, words.type], ["=C2", "text"], "words that begin with =, asked for by the '");
  assert.deepEqual([clock.uncalculated, clock.note], [true, "公式写进去了，Gallery 算不了它的结果：Excel 打开就会算"], JSON.stringify(clock));
  answer = await json(["cells", base, "--from", await from([{ cell: "销售!Y2", value: "=SUM(C2:C3)", was: "=SUM(C2:C4)*$C$2" }])]);
  assert.deepEqual([answer.code, answer.replacedFormulas], [0, [{ cell: "销售!Y2", formula: "=SUM(C2:C4)*$C$2" }]], JSON.stringify(answer));
  assert.ok(answer.calculated.some((each) => each.cell === "销售!Y5") && answer.calculated.some((each) => each.cell === "填报!B2"), "what reads it follows, in another sheet too");
  result = await gallery(["cells", base, "--set", "销售!Y5==TODAY()"]);
  assert.ok(result.code === 0 && result.stdout.includes("销售!Y5 = 未计算  提示：公式写进去了"), result.stdout + result.stderr);
  answer = await json(["cells", base, "--set", "填报!B2=4"]);
  assert.equal(answer.code, 0);

  // Of more cells than are listed, the formulas and what became something else than was typed are, the others counted.
  const long = path.join(work, "长.xlsx");
  await fs.writeFile(long, zipBuffer(book({ sheets: [{ name: "S", xml: ws(row(1, [inl("A1", "数")])) }] })));
  result = await gallery(["cells", long, "--from", await from([...Array.from({ length: 60 }, (_, at) => ({ cell: `A${at + 2}`, value: at + 1 })), { cell: "B2", value: "007" }, { cell: "A62", value: "=SUM(A2:A61)" }])]);
  assert.ok(result.code === 0 && ["S!A62 = 1830（数字）", "S!B2 = 7（数字）  提示：", "S!A2 = 1（数字）", "…还有 22 个"].every((piece) => result.stdout.includes(piece)) && !result.stdout.includes("S!A61 = "), result.stdout + result.stderr);

  // ---------- refused, nothing written ----------
  const now = await sha(base);
  const refused = async (args, reason, said) => {
    const text = await gallery(["cells", base, ...args]);
    assert.ok(text.code === 1 && text.stderr.includes("什么也没写") && said.every((piece) => text.stderr.includes(piece)) && !text.stdout, `${args.join(" ")}: ${said.join(" / ")}\n${text.stderr}${text.stdout}`);
    const told = await json(["cells", base, ...args]);
    assert.deepEqual([told.code, told.ok, told.reason], [1, false, reason], `${args.join(" ")}: ${JSON.stringify(told)}`);
    assert.equal(await sha(base), now, `${args.join(" ")}: nothing written`);
    return told;
  };
  await refused(["--set", "填报!A1=1"], "locked", ["这个工作表受保护，这一格锁着", "撤销保护"]);
  let told = await refused(["--set", "填报!B2=8", "--set", "填报!A1=1"], "cells", ["有 1 格改不了，所以都没有写", "这个工作表受保护，这一格锁着", "填报!A1", "撤销保护"]);
  assert.deepEqual(told.cells.map((each) => [each.cell, each.reason]), [["填报!A1", "locked"]]);
  told = await refused(["--set", "销售!M2=1"], "covered", ["在合并区 M1:N2 里", "销售!M2：在合并区里，左上角是 销售!M1"]);
  await refused(["--set", "销售!N1=x"], "covered", ["左上角是 销售!M1"]);
  result = await gallery(["cells", base, "--set", "销售!N1="]);
  assert.ok(result.code === 0 && result.stdout.includes("这几格本来就是这样"), `an empty covered cell: nothing to do:\n${result.stdout}${result.stderr}`);
  assert.equal(await sha(base), now);
  // A formula Excel would not open, or would spill: its reason, no byte written; one of several, and nothing of the others either.
  for (const [words, reason] of [["=SUM(A1", "括号没有配上"], ["=SUMM(A1)", "没有 SUMM 这个函数"], ["=ROUND(1)", "ROUND 要 2 个参数"], ["=没有!A1", "没有叫「没有」的工作表"], ["=A1:A3*2", "会占好几格"], ["=WEBSERVICE(A1)", "只能用 Excel 写"]]) {
    told = await refused(["--set", `填报!B2=${words}`], "formula", [reason, "加一个 '"]);
    assert.deepEqual(told.cells.map((each) => each.cell), ["填报!B2"]);
  }
  await refused(["--set", "填报!B2=1", "--set", "销售!Z2==1+"], "formula", ["公式没有写完", "销售!Z2"]);
  await refused(["--set", "填报!B2=1", "--set", "销售!Z2==1+", "--set", "销售!Z3==SUMM(A1)", "--set", "销售!Z4==A1"], "cells", ["有 2 格改不了，所以都没有写", "销售!Z2：公式没有写完", "销售!Z3：没有 SUMM 这个函数", "照原因改好公式"]);
  await refused(["--set", "透视!A4=x"], "pivot", ["数据源"]);
  for (const code of ["#,##0;-#,##0;0;0", "0é", "0％"]) await refused(["--look", `销售!C2=format:${code}`], "format-code", ["数字格式", code, "英文双引号里", "第四段只管文字"]);
  await refused(["--set", "没有!A1=1"], "sheet", ["没有叫「没有」的工作表", "销售", "gallery read"]);
  await refused(["--set", "A1=1"], "sheet", ["要说是哪张表"]);
  await refused(["--set", "填报!B2=1", "--set", "'填报'!$B$2=2"], "twice", ["填报!B2 写了两次"]);
  // Excel holding it: on Windows a handle shared with no one, elsewhere its lock file (LibreOffice's too) beside it.
  if (process.platform === "win32") {
    const holder = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", `$f = [System.IO.File]::Open('${base.replace(/'/g, "''")}', 'Open', 'ReadWrite', 'Read'); [Console]::Out.WriteLine('held'); [Console]::Out.Flush(); [void][Console]::In.ReadLine(); $f.Close()`]);
    try {
      await new Promise((resolve) => holder.stdout.on("data", (words) => String(words).includes("held") && resolve()));
      await refused(["--set", "填报!B2=8"], "open", ["正开着这个文件", "关掉它"]);
    } finally {
      holder.stdin.end("x\n");
      await new Promise((resolve) => holder.on("exit", resolve));
    }
  } else {
    for (const lock of ["~$base.xlsx", ".~lock.base.xlsx#"]) {
      await fs.writeFile(path.join(work, lock), "x");
      await refused(["--set", "填报!B2=8"], "open", ["正开着这个文件", "关掉它"]);
      await fs.rm(path.join(work, lock));
    }
  }
  await fs.chmod(base, 0o444);
  await refused(["--set", "填报!B2=8"], "readonly", ["只读属性"]);
  await fs.chmod(base, 0o666);

  // ---------- a workbook of the unit's: a sheet by name in any case, two sheets at once, a hidden one, a percent cell ----------
  const two = path.join(work, "两张.xlsx");
  await fs.writeFile(two, zipBuffer(book({
    sheets: [
      { name: "Data", xml: ws(row(1, [inl("A1", "名"), num("B1", "0.1", 2)]) + row(2, [inl("A2", "甲"), num("B2", "3"), fx("C2", "B2*2", "6")])) },
      { name: "备注", xml: ws(row(1, [inl("A1", "旧")]) + row(2, [fx("A2", "Data!B2+1", "4")])) },
      { name: "藏", xml: ws(""), state: "hidden" },
    ],
  })));
  answer = await json(["cells", two, "--set", "data!B2=5", "--set", "备注!A1=新"]);
  assert.deepEqual([answer.code, answer.cells.map((each) => each.cell), answer.calculated.map((each) => [each.cell, each.shown]).sort()], [0, ["Data!B2", "备注!A1"], [["Data!C2", "10"], ["备注!A2", "6"]]], JSON.stringify(answer));
  const after = await sha(two);
  result = await gallery(["cells", two, "--set", "Data!B2=6", "--set", "藏!A1=1"]);
  assert.ok(result.code === 1 && result.stderr.includes("工作表「藏」在文件里是隐藏的"), result.stderr);
  assert.equal(await sha(two), after);
  answer = await json(["cells", two, "--from", await from([{ cell: "Data!B1", value: 5 }])]);
  assert.ok(answer.cells[0].shown === "500%" && /要 5% 就写 0\.05/.test(answer.cells[0].note), JSON.stringify(answer.cells));
  answer = await json(["cells", two, "--set", "Data!A2=007", "--set", "备注!A1='008"]);
  assert.deepEqual(answer.cells.map((each) => [each.shown, each.type]), [["7", "number"], ["008", "text"]], JSON.stringify(answer.cells));
  assert.match(answer.cells[0].note, /前面加一个 '/);

  // ---------- the rules of the workbook's ----------
  await refused(["--set", "销售!B14=101"], "rule", ["只能填 1 到 100 的整数", "数据验证"]);
  told = await refused(["--set", "销售!A14=清单外项目", "--set", "销售!B14=0"], "rule", ["有 2 格不合这个表里的规则，所以都没有写", "销售!A14：只能填清单里有的：华东、华北、华南", "销售!B14：只能填 1 到 100 的整数"]);
  assert.deepEqual([told.warning, told.cells.map((each) => [each.cell, each.reason])], [undefined, [["销售!A14", "rule"], ["销售!B14", "rule"]]]);
  await refused(["--set", "销售!B14=101", "--accept-warnings"], "rule", ["只能填 1 到 100 的整数"]);
  const ruled = path.join(work, "规则.xlsx");
  const rule = (attributes, formula) => `<dataValidation allowBlank="1" showErrorMessage="1" ${attributes}><formula1>${formula}</formula1></dataValidation>`;
  await fs.writeFile(ruled, zipBuffer(book({
    sheets: [{ name: "S", xml: ws(row(1, [inl("A1", "名")]), { tail: `<dataValidations count="2">${rule('type="list" errorStyle="warning" errorTitle="请确认" error="一般是 是 或 否" sqref="A2:A9"', '"是,否"')}${rule('type="custom" sqref="B2:B9"', "LEN(B2)&gt;3")}</dataValidations>` }) }],
  })));
  const plain = await sha(ruled);
  result = await gallery(["cells", ruled, "--set", "A2=也许"]);
  assert.ok(result.code === 1 && ["只能填清单里有的：是、否", "工作簿里写的提示：请确认：一般是 是 或 否", "--accept-warnings"].every((piece) => result.stderr.includes(piece)), result.stderr);
  answer = await json(["cells", ruled, "--set", "A2=也许"]);
  assert.deepEqual([answer.reason, answer.warning, answer.cells[0].workbookSays], ["rule", true, "请确认：一般是 是 或 否"]);
  assert.equal(await sha(ruled), plain);
  answer = await json(["cells", ruled, "--set", "A2=也许", "--set", "B2=ab", "--accept-warnings"]);
  assert.deepEqual([answer.ok, answer.uncheckedRules], [true, { count: 1, cells: ["S!B2"] }], JSON.stringify(answer));
  // a formula: by what it comes to; one with no result is written, and named
  result = await gallery(["cells", ruled, "--set", 'A3=="也"&"许"']);
  assert.ok(result.code === 1 && result.stderr.includes("只能填清单里有的：是、否，这个公式算出来是 也许"), result.stderr);
  answer = await json(["cells", ruled, "--set", 'A3=="也"&"许"', "--set", 'A4==IF(A2="也许","是","否")']);
  assert.deepEqual([answer.reason, answer.cells.map(({ cell, result: came }) => [cell, came])], ["rule", [["S!A3", "也许"]]]);
  answer = await json(["cells", ruled, "--set", 'A3=="也"&"许"', "--set", 'A4==IF(A2="也许","是","否")', "--set", 'A5==INDIRECT("A4")', "--accept-warnings"]);
  assert.deepEqual([answer.cells.map(({ shown, uncalculated }) => [shown, uncalculated === true]), answer.uncheckedRules], [[["也许", false], ["是", false], ["", true]], { count: 1, cells: ["S!A5"] }], JSON.stringify(answer));
  result = await gallery(["cells", ruled, "--set", "B3=ab"]);
  assert.ok(result.code === 0 && result.stdout.includes("有 1 格带着 Gallery 判断不了的规则") && result.stdout.includes("S!B3"), result.stdout + result.stderr);

  // ---------- how cells look, how wide columns are, a sheet more ----------
  const partsOf = async (bytes) => new Map(await Promise.all([...(await entriesOf(bytes))].map(async ([name, entry]) => [name, await entry.text()])));
  const shaped = path.join(work, "样子.xlsx");
  await fs.copyFile(path.join(EXCEL_DIR, "..", "edit", "base.xlsx"), shaped);
  const first = await fs.readFile(shaped);
  const looked = async (sheet, rows) => (await json(["read", shaped, "--sheet", sheet, "--rows", rows, "--looks"]));
  const lookAt = (read, address) => { // every word somebody would say of that cell
    const { area: [r, c] } = areaOf(address);
    return read.looks.filter(({ area }) => { const { area: [top, left, bottom, right] } = areaOf(area); return r >= top && c >= left && r <= bottom && c <= right; }).flatMap(({ look }) => look.split(" ")).sort().join(" ");
  };
  // A table's heading, money, widths, a sum on a sheet of its own, in one run.
  result = await gallery(["cells", shaped, "--look", "销售!A1:B1=bold center fill:blue color:#1F3864", "--look", "销售!C2:C3=money", "--look", "销售!C3=no-bold format:0.000", "--width", "销售!A=24", "--width", "销售!C:D=auto", "--add-sheet", "小结", "--set", "小结!A1=合计", "--set", "小结!B1==SUM(销售!C2:C4)", "--look", "小结!B:B=money italic", "--width", "小结!A=12.5", "--set", "小结!A2=007", "--look", "小结!A2=text"]);
  assert.equal(result.code, 0, result.stderr + result.stdout);
  for (const piece of ["写好了 样子.xlsx（3 格）", "小结!A2 = 007（文字）", "新工作表：「小结」", "销售!A1:B1 = bold center fill:blue color:#1f3864", "小结!B = italic money（到第 2 行）", "列宽：销售!A = 24、", "小结!A = 12.5", "今天第一次改之前的原样留在 "]) assert.ok(result.stdout.includes(piece), `${piece}\n${result.stdout}`);
  assert.match(result.stdout, /小结!B1 = ¥[\d,.]+（数字）/);
  assert.ok(first.equals(await fs.readFile(/今天第一次改之前的原样留在 (.+\.xlsx)/.exec(result.stdout)[1].trim())), "the workbook before the first of it, kept whole");
  // Read back in the same words.
  let look = await looked("销售", "1-3");
  assert.deepEqual([lookAt(look, "B1"), lookAt(look, "C2").includes("money"), lookAt(look, "C3").includes("format:0.000")], ["bold center color:#1f3864 fill:blue", true, true], JSON.stringify(look.looks));
  assert.deepEqual([look.widths.find(({ columns }) => columns === "销售!A")?.width, look.widths.some(({ columns }) => areaOf(columns).area[1] === 2)], [24, true], JSON.stringify(look.widths));
  look = await looked("小结", "1-2");
  assert.deepEqual([lookAt(look, "A2"), lookAt(look, "B1"), lookAt(look, "B2"), look.widths], ["text", "italic money", "italic money", [{ columns: "小结!A", width: 12.5 }]], JSON.stringify(look));
  // The chart, the pivot table, the drawing, every sheet not named: their parts byte by byte; and the cells of the sheet that was, their words.
  const [was, is] = [await partsOf(first), await partsOf(await fs.readFile(shaped))];
  const other = [...was.keys()].filter((name) => is.get(name) !== was.get(name));
  assert.ok([...was.keys()].some((name) => name.startsWith("xl/charts/")), "the sample has a chart");
  assert.deepEqual(other.filter((name) => !["[Content_Types].xml", "docProps/app.xml", "xl/_rels/workbook.xml.rels", "xl/workbook.xml", "xl/styles.xml", "xl/worksheets/sheet1.xml", "xl/worksheets/sheet4.xml", "xl/calcChain.xml"].includes(name)), [], "only what the edits are in");
  // (Words are written too, in the new sheet: 销售!R5 and R6 read what nobody here can say, and a data table, 模型!B5:B7, counts as touched by every
  // word written, so they are left with no result. An empty sheet alone takes no table's: sheet-add.mjs)
  const beside = (xml, ...left) => left.reduce((text, address) => text.replace(new RegExp(`<c r="${address}"(?:[^>]*/>|.*?</c>)`, "s"), ""), xml);
  assert.ok(beside(is.get("xl/worksheets/sheet4.xml"), "B5", "B6", "B7") === beside(was.get("xl/worksheets/sheet4.xml"), "B5", "B6", "B7"), "another sheet's one data table");
  assert.equal([...is.keys()].filter((name) => !was.has(name)).length, 1, "a part more: the sheet");
  const bare = (xml) => beside(xml, "R5", "R6").replace(/<cols>.*?<\/cols>/s, "").replace(/ s="\d+"/g, "");
  assert.ok(bare(is.get("xl/worksheets/sheet1.xml")) === bare(was.get("xl/worksheets/sheet1.xml")), "of the sheet its looks and widths alone");
  // The same again: nothing to change, no byte written; and what is so already is said beside what is not.
  const shapedNow = await sha(shaped);
  answer = await json(["cells", shaped, "--look", "销售!A1:B1=bold center fill:blue", "--width", "小结!A=12.5"]);
  assert.deepEqual([answer.ok, answer.same, answer.cells, answer.looks, answer.widths], [true, true, [], [{ area: "销售!A1:B1", look: "bold center fill:blue", unchanged: true }], [{ columns: "小结!A", width: 12.5, unchanged: true }]], JSON.stringify(answer));
  assert.equal(await sha(shaped), shapedNow);
  answer = await json(["cells", shaped, "--from", await from([{ cell: "小结!C1", value: 0.5, look: "percent bold" }, { area: "小结!1:1", look: "fill:#FFF2CC" }, { area: "小结!A", width: 12.5 }]), "--look", "小结!C1=no-fill"]);
  assert.deepEqual([answer.ok, answer.cells, answer.looks[1], answer.widths], [true, [{ cell: "小结!C1", shown: "50.00%", type: "number" }], { area: "小结!1:1", look: "fill:#fff2cc", to: "小结!A1:C1" }, [{ columns: "小结!A", width: 12.5, unchanged: true }]], JSON.stringify(answer));
  look = await looked("小结", "1");
  assert.deepEqual(["A1", "B1", "C1"].map((address) => lookAt(look, address)), ["fill:#fff2cc", "fill:#fff2cc italic money", "bold percent"], JSON.stringify(look.looks));
  // One of it refused: the sheet put in before it, the looks, all taken back to the bytes there were.
  const back = await fs.readFile(shaped);
  for (const [args, reason, ...said] of [
    [["--add-sheet", "三", "--look", "销售!A2=bold", "--set", "三!A1==SUMM(1)"], "formula", "没有 SUMM 这个函数"],
    [["--look", "销售!A2=bold", "--set", "填报!A1=1"], "locked", "这一格锁着"],
    [["--look", "销售!A2=bold", "--from", await from([{ cell: "销售!C2", value: 1, was: "别的" }])], "was", "现在是"],
    [["--set", "销售!C2=1", "--look", "填报!A1=bold"], "look-locked", "「填报」", "设置单元格格式"],
    [["--look", "销售!A2=bold", "--width", "填报!A=30"], "columns-locked", "「填报」", "设置列格式"],
    [["--look", '销售!A2=format:0"'], "format-code", "写得不对", "format:0.0%"],
    [["--look", "销售!N1=bold"], "covered", "左上角"],
    [["--add-sheet", "空", "--look", "空!A:A=bold"], "look-empty", "还没有内容"],
    [["--look", "销售!A1:Z100000=bold"], "too-many", "100,000"],
    [["--add-sheet", "销售"], "name", "已经有"], [["--add-sheet", "a/b"], "name", "/"], [["--look", "没有!A1=bold"], "sheet", "--add-sheet"],
  ]) {
    const text = await gallery(["cells", shaped, ...args]);
    assert.ok(text.code === 1 && !text.stdout && text.stderr.includes("什么也没写") && said.every((piece) => text.stderr.includes(piece)), `${args.join(" ")}: ${said.join(" / ")}\n${text.stderr}${text.stdout}`);
    const told = await json(["cells", shaped, ...args]);
    assert.deepEqual([told.code, told.ok, told.reason, told.written], [1, false, reason, undefined], `${args.join(" ")}: ${JSON.stringify(told)}`);
    assert.ok(back.equals(await fs.readFile(shaped)), `${args.join(" ")}: the bytes there were`);
  }
  for (const args of [["--look", "A1=bald"], ["--look", "A1=fill:teal"], ["--look", "A1:B"], ["--width", "A1=20"], ["--width", "A=900"], ["--add-sheet", "x", "--rename", "销售=甲"]]) {
    result = await gallery(["cells", shaped, ...args]);
    assert.ok(result.code === 2 && !result.stdout, `${args.join(" ")}: exit 2: ${result.stderr}${result.stdout}`);
  }
  // A hidden column's width, one with nothing to fit: said, the rest written; a title over several columns widens none of them.
  const wide = path.join(work, "宽.xlsx");
  await fs.writeFile(wide, zipBuffer(book({ sheets: [{ name: "S", xml: ws(row(1, [inl("A1", "很长很长很长很长很长很长的一个标题")]) + row(2, [inl("A2", "短"), num("B2", "1234567.5"), num("C2", "1")]), { head: '<cols><col min="3" max="3" width="9" customWidth="1" hidden="1"/></cols>', tail: '<mergeCells count="1"><mergeCell ref="A1:B1"/></mergeCells>' }) }] })));
  answer = await json(["cells", wide, "--width", "A:D=auto"]);
  assert.deepEqual([answer.ok, answer.widths.map(({ columns }) => columns), answer.widthsNotWritten], [true, ["S!A", "S!B"], [{ columns: "S!C", hidden: true }, { columns: "S!D", hidden: false }]], JSON.stringify(answer));
  assert.ok(answer.widths[0].width < 5 && answer.widths[1].width >= 9 && answer.widths[1].width < 14, JSON.stringify(answer.widths));
  result = await gallery(["cells", wide, "--width", "C:C=20"]);
  assert.ok(result.stdout.includes("S!C 在文件里是隐藏的，列宽没有改"), result.stdout + result.stderr);
  // A workbook as openpyxl writes it asks to be calculated on opening: no formula of it gets a result, 1+2 neither, and why is said.
  const library = path.join(work, "程序写的.xlsx");
  await fs.copyFile(path.join(SAMPLES_DIR, "formulas-openpyxl.xlsx"), library);
  result = await gallery(["cells", library, "--set", "H1==1+2"]);
  assert.ok(result.code === 0 && /!H1 = 未计算/.test(result.stdout) && result.stdout.includes("它要求打开时重新计算（fullCalcOnLoad），这样的工作簿 Gallery 一个公式也不算"), result.stdout + result.stderr);
  // What cells look like, in lines; of another view and another file, refused.
  result = await gallery(["read", shaped, "--sheet", "小结", "--looks"]);
  for (const piece of ["就是 gallery cells --look 的写法", "小结!A1:B1=fill:#fff2cc", "小结!A2=text", "列宽（--width 的写法）：小结!A=12.5；其余的列是默认的 "]) assert.ok(result.stdout.includes(piece), `${piece}\n${result.stdout}`);
  assert.equal((await gallery(["read", shaped, "--looks", "--format", "text"])).code, 2);

  // ---------- files the command does not take, and mistakes of the command line ----------
  const table = path.join(work, "t.csv");
  await fs.writeFile(table, "a,b\n1,2\n");
  result = await gallery(["cells", table, "--set", "A1=1"]);
  assert.ok(result.code === 1 && result.stderr.includes("不是 Excel 工作簿"), result.stderr);
  const lost = path.join(work, "锁.xlsx");
  await fs.copyFile(path.join(EXCEL_DIR, "encrypted.xlsx"), lost);
  result = await gallery(["cells", lost, "--set", "A1=1"]);
  assert.ok(result.code === 1 && result.stderr.includes("打开密码") && result.stderr.includes("什么也没写"), result.stderr);
  result = await gallery(["cells", path.join(work, "没有.xlsx"), "--set", "A1=1"]);
  assert.ok(result.code === 1 && !result.stdout, result.stderr);
  for (const args of [[], [base], [base, "--set", "A1"], [base, "--set", "A1:B1=1"], [base, "--from", path.join(work, "no.json")], [base, "--from", await from([{ cell: "A1" }])], [base, two, "--set", "A1=1"]]) {
    result = await gallery(["cells", ...args]);
    assert.equal(result.code, 2, `${args.join(" ")}: exit 2: ${result.stderr}${result.stdout}`);
  }
  assert.equal(await sha(base), now);

  // ---------- a sheet's name (tests/unit/sheet-rename.mjs has what is written) ----------
  const renames = path.join(work, "renames.xlsx");
  await fs.copyFile(path.join(EXCEL_DIR, "..", "edit", "renames.xlsx"), renames);
  result = await gallery(["cells", renames, "--rename", "数据=2 月=销售"]);
  assert.ok(result.code === 0 && result.stdout.includes("工作表「数据」改名为「2 月=销售」") && result.stdout.includes("今天第一次改之前的原样留在 "), result.stdout + result.stderr);
  answer = await json(["cells", renames, "--rename", "2 月=销售=甲"]);
  assert.deepEqual([answer.code, answer.ok, answer.renamed], [0, true, { from: "2 月=销售", to: "甲" }], JSON.stringify(answer));
  answer = await json(["cells", renames, "--rename", "甲=甲"]);
  assert.deepEqual([answer.code, answer.same], [0, true], JSON.stringify(answer));
  for (const [word, reason] of [["甲=a/b", "name"], ["甲=汇总", "name"], ["没有=乙", "sheet"]]) {
    answer = await json(["cells", renames, "--rename", word]);
    assert.deepEqual([answer.code, answer.ok, answer.reason], [1, false, reason], JSON.stringify(answer));
  }
  for (const args of [["--rename", "甲"], ["--rename", "甲=乙", "--set", "A1=1"]]) assert.equal((await gallery(["cells", renames, ...args])).code, 2, args.join(" "));

  result = await gallery(["help", "cells"]);
  assert.ok(result.code === 0 && result.stdout.includes("--from <file.json>") && result.stdout.includes("All the cells are written, or none."), result.stdout);
  console.log("Checked gallery cells: the words of --set, --from, --look and --width, a write and what it says, looks, widths and a sheet more in one run and back to the bytes where one is refused, the original kept, was, the workbook's rules, each refusal with nothing written, two sheets at once, and the mistakes of the command line.");
} finally {
  await fs.rm(root, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
}

/** A --from file of `data` in the work folder, `head` before it (a byte order mark). */
async function from(data, head = "") {
  const file = path.join(work, `from-${Math.random().toString(36).slice(2)}.json`);
  await fs.writeFile(file, head + JSON.stringify(data));
  return file;
}
