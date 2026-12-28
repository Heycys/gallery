import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { quoteSheet, parseAt } from "../../src/editor/page/sheet-view/map.mjs";
import { cleanReport } from "../../src/shared/presence.mjs";
import { projectRoot } from "../../src/shared/paths.mjs";
import { fileNamed, namesFile } from "../../src/cli/markdown-docs.mjs";
import { keepFile } from "../../src/cli/markdown-edits.mjs";
import { readArguments } from "../../src/cli/read.mjs";
import { statusLines } from "../../src/cli/status.mjs";
import { EXCEL_DIR, SAMPLES_DIR } from "../fixtures/xlsx/index.mjs";
import { book, inl, num, row, ws } from "../fixtures/xlsx/book.mjs";
import { zipBuffer } from "../fixtures/xlsx/zipwrite.mjs";

// X5 of the Excel work (docs/folders.md "Excel workbooks", "The commands"; the plan's F2): gallery read, check, open --cell and status
// take a workbook (.xlsx, .xlsm) by its path, and the commands that have nothing to do with a file of bytes say so, in one sentence.
//   read: the directory (each sheet's name, whether it shows, its rows and columns) and the first 50 rows of the file's own sheet, the
//   rows asked for by --sheet and --rows, text, markdown and json; a hidden sheet refused, a formula the file keeps no result of 未计算,
//   never 0; the 2,000 rows or 200 KB cap said once, with the rows to ask for next; --lines, --outline and the rest refused (exit 2);
//   a workbook that does not open said in one sentence (exit 1).
//   check: OK for a workbook that opens, the formulas with no result by sheet, fullCalcOnLoad, error cells, a macro workbook as notes;
//   an open password, an old .xls or .xlsb under the name, a damaged, empty or text file FAIL with the page's sentences, exit 1
//   unless --allow-failures; the files' bytes as they were.
//   open --cell: a sheet and a cell checked before anything starts (a sheet not there, a hidden one, a word that is no cell, --cell on
//   another file, --line on a workbook: refused).
//   history, revert, notes, export, set: "not supported", exit 1; keepFile keeps no version of a file of bytes.
//   status: the selection's `cells` kept by the report's cleaning, and said as the command says it (a sheet's name quoted as an address
//   needs it), no version, no 保存 line.

const run = promisify(execFile);
const root = await fs.mkdtemp(path.join(os.tmpdir(), "cli-xlsx-"));
const data = path.join(root, "data");
const home = path.join(root, "home");
const work = path.join(root, "work");
const bin = path.join(projectRoot, "src", "cli", "bin.mjs");
const env = { GALLERY_DATA_DIR: data, GALLERY_DEFAULT_WORKSPACE: home, GALLERY_ASSETS_DIR: path.join(root, "assets"), GALLERY_NO_BROWSER: "1", GALLERY_NO_SYSTEM_OPEN: "1", GALLERY_NO_UPDATE_CHECK: "1", GALLERY_LANGUAGE: "zh", GALLERY_SYSTEM_TRASH: path.join(root, "trash") };
const gallery = async (args, { cwd = work, more = {} } = {}) => {
  const all = { ...process.env, ...env, ...more };
  delete all.GALLERY_WORKSPACE;
  try {
    const { stdout, stderr } = await run(process.execPath, ["--max-old-space-size=2048", bin, ...args], { cwd, env: all, timeout: 120_000 });
    return { code: 0, stdout, stderr };
  } catch (error) {
    if (typeof error.code !== "number") throw error;
    return { code: error.code, stdout: error.stdout, stderr: error.stderr };
  }
};
const sha = async (file) => createHash("sha256").update(await fs.readFile(file)).digest("hex");
const copy = async (from, name) => {
  const to = path.join(work, name);
  await fs.copyFile(from, to);
  return to;
};

try {
  await fs.mkdir(work, { recursive: true });

  // ---------- the pure parts ----------
  assert.ok(namesFile("a.xlsx") && namesFile("销售 2026.XLSM") && namesFile('"a b.xlsx"') && namesFile("~fp-aaaaaaaaaaaaaaaaaaaaaaaaaa/doc-xyz"), "a workbook's name: a file the commands take");
  assert.ok(!namesFile("a.xlsx", { creating: true }) && !namesFile("a.xlsb") && !namesFile("a.xls"), "gallery new asks for its name by another rule (src/cli/new.mjs); an .xls and an .xlsb are no format");
  for (const [name, sheet] of [["销售", "销售"], ["Q1 report", "'Q1 report'"], ["成本 & 费用", "'成本 & 费用'"], ["it's", "'it''s'"], ["2026", "'2026'"], ["Sheet_1", "Sheet_1"]]) {
    assert.equal(quoteSheet(name), sheet, `${name}: the sheet as an address writes it`);
    assert.equal(parseAt(`${quoteSheet(name)}!B12`)?.sheet, name, `${name}: and as parseAt reads it back`);
  }
  const sheetOf = (name) => path.join(EXCEL_DIR, name);
  assert.ok(!(await fileNamed(sheetOf("zh-basic.xlsx")))?.format && (await fileNamed(sheetOf("zh-basic.xlsx")))?.refused?.includes("Excel 工作簿") && (await fileNamed(sheetOf("zh-basic.xlsx")))?.refused?.includes("不支持这条命令"), "fileNamed with no { bytes }: refused, in one sentence");
  const named = await fileNamed(sheetOf("zh-basic.xlsx"), { bytes: true });
  assert.equal(named?.format, "xlsx", "fileNamed with { bytes: true }: the workbook, its format xlsx");
  assert.equal(await keepFile({ docId: "x".repeat(26), project: "fp-aaaaaaaaaaaaaaaaaaaaaaaaaa", file: sheetOf("zh-basic.xlsx") }), false, "keepFile: no version of a file of bytes (and no request made: nothing ran)");
  // The read's command line.
  assert.deepEqual({ ...readArguments(["a.xlsx", "--sheet", "销售", "--rows", "2-4"]), name: undefined }, { name: undefined, format: "full", mode: "read", blockAsked: null, sectionAsked: null, linesAsked: null, sheetAsked: "销售", rowsAsked: { line: 2, endLine: 4 }, looksAsked: false });
  for (const bad of [["a.xlsx", "--rows", "0"], ["a.xlsx", "--rows", "6-4"], ["a.xlsx", "--rows", "a"], ["a.xlsx", "--rows", "1-9999999"], ["a.xlsx", "--outline", "--sheet", "x"]]) assert.throws(() => readArguments(bad), /--rows|--sheet/, bad.join(" "));
  // What the page tells (the report's cleaning) and what the command says of it.
  const report = (selection) => cleanReport({ tab: "abcd1234", entry: "~fp-aaaaaaaaaaaaaaaaaaaaaaaaaa/bbbbbbbbbbbbbbbbbbbbbbbbbb", kind: "document", title: "销售.xlsx", selection });
  assert.deepEqual(report({ kind: "text", blocks: [], text: "华东 | 笔记本", length: 6, cells: { sheet: "成本 & 费用", range: "B2:C5" } }).selection.cells, { sheet: "成本 & 费用", range: "B2:C5" }, "the selection's cells kept");
  for (const cells of [{ sheet: "x", range: "B0" }, { sheet: "x", range: "b2" }, { sheet: "x", range: "B2:" }, { sheet: "", range: "B2" }, { sheet: "x".repeat(70), range: "B2" }, { sheet: 3, range: "B2" }, { sheet: "x", range: "AAAA1" }, "B2"]) assert.equal(report({ kind: "text", blocks: [], text: "a", cells }).selection.cells, undefined, `${JSON.stringify(cells)}: not kept`);
  const entry = { tab: "abcd1234", kind: "document", slug: "~fp-aaaaaaaaaaaaaaaaaaaaaaaaaa/bbbbbbbbbbbbbbbbbbbbbbbbbb", title: "销售.xlsx", file: path.join(work, "销售.xlsx"), visible: true, focused: true, idle: 1, save: "saved", conflicts: 0, notes: 0, caret: null, selection: { kind: "text", blocks: [], text: "华东 | 笔记本", truncated: false, length: 6, cells: { sheet: "成本 & 费用", range: "B2:C5" } } };
  const said = statusLines({ open: [entry], last: entry }, 8080).join("\n");
  assert.ok(said.includes("选中：「华东 | 笔记本」（'成本 & 费用'!B2:C5，共 6 格）") && said.includes("保存：已保存") && !said.includes("版本："), said);
  assert.ok(said.includes('--sheet "成本 & 费用" --rows 2-5') && said.includes("改这几格用 gallery cells"), `the hint reads those rows: ${said}`);
  const one = statusLines({ open: [{ ...entry, selection: { ...entry.selection, text: "", length: 1, cells: { sheet: "销售", range: "B12" } } }], last: null }, 8080).join("\n");
  assert.ok(one.includes("选中：（空格）（销售!B12）") && one.includes("--sheet 销售 --rows 12 "), one);

  // ---------- gallery read ----------
  const sales = await copy(sheetOf("zh-basic.xlsx"), "销售.xlsx");
  const before = await sha(sales);
  let result = await gallery(["read", sales]);
  assert.equal(result.code, 0, result.stderr);
  for (const piece of ["销售.xlsx（Excel 工作簿，3 个显示的工作表，2 个隐藏的）", "1. 汇总 (最终)  可见", "2. 销售 *  可见  39 行 × 7 列（读完了）", "4. 草稿  隐藏", "5. 备份  深度隐藏", "销售 的第 1–50 行（没有指定 --rows：前 50 行）", "│ 华东\t笔记本\t10\t100\t1,000.00\t2026/1/1\t第1批，需复核", "39 │ 合计\t\t\t\t339,240.00", "这张表第 1–50 行都在上面，没有省略"]) assert.ok(result.stdout.includes(piece), `the default view says ${piece}:\n${result.stdout}`);
  assert.ok(/\n {3}│ A\tB\tC\tD\tE\tF\tG\n/.test(result.stdout) && !/\n38 │/.test(result.stdout), "the column letters, the hidden row (38) left out");
  assert.ok(!result.stdout.includes("草稿的") && result.stdout.includes("隐藏的工作表 Gallery 不显示"), "the hidden sheets named, their cells never read");
  // A sheet by name, rows by the sheet's own numbers, each format.
  result = await gallery(["read", sales, "--sheet", "成本 & 费用", "--rows", "2-4", "--format", "text"]);
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stdout, "科目\t上季\t本季\t变动\n原材料\t5,000\t5,600\t12.00%\n人工\t3,200\t3,100\t-3.13%\n", "text: the cells as they show (a percent as a percent), between tabs and lines, nothing else");
  result = await gallery(["read", sales, "--sheet", "成本 & 费用", "--rows", "2-3", "--format", "markdown"]);
  assert.ok(result.stdout.startsWith("| 行 | A | B | C | D |\n| --- | --- | --- | --- | --- |\n| 2 | 科目 | 上季 | 本季 | 变动 |\n| 3 | 原材料 | 5,000 | 5,600 | 12.00% |\n"), result.stdout);
  result = await gallery(["read", sales, "--sheet", "汇总 (最终)", "--json"]);
  const json = JSON.parse(result.stdout);
  assert.equal(json.document.format, "xlsx");
  assert.deepEqual(json.document.sheets.map((sheet) => [sheet.name, sheet.state, sheet.active]), [["汇总 (最终)", "visible", true], ["销售", "visible", false], ["成本 & 费用", "visible", false], ["草稿", "hidden", false], ["备份", "veryHidden", false]], "json: the sheets, the one asked for active");
  assert.ok(json.document.version.length === 16 && json.document.fullCalcOnLoad === false && json.sheet.name === "汇总 (最终)" && json.sheet.range.from === 1 && Array.isArray(json.rows) && json.more === null, JSON.stringify(json.sheet));
  const cell = json.rows.flatMap((each) => each.cells).find((each) => each.formula);
  assert.ok(cell?.formula?.startsWith("=") && cell.ref && cell.value !== undefined && cell.text !== undefined, `json: a formula cell has its ref, text, value and formula: ${JSON.stringify(cell)}`);
  // The sheet name by any case; a hidden sheet, a sheet that is not there, a mistake of the command line.
  result = await gallery(["read", sales, "--sheet", "销售", "--rows", "2"]);
  assert.ok(result.stdout.includes("销售 的第 2–2 行") && /\n2 │ 华东\t笔记本/.test(result.stdout), result.stdout);
  result = await gallery(["read", sales, "--sheet", "草稿"]);
  assert.equal(result.code, 1);
  assert.ok(result.stderr.includes("工作表「草稿」在文件里是隐藏的") && !result.stdout.includes("A1"), result.stderr);
  result = await gallery(["read", sales, "--sheet", "没有"]);
  assert.ok(result.code === 1 && result.stderr.includes("没有叫「没有」的工作表：有「汇总 (最终)」、「销售」、「成本 & 费用」"), result.stderr);
  for (const args of [["--lines", "3"], ["--outline"], ["--map"], ["--block", "x"], ["--section", "x"], ["--format", "html"], ["--rows", "0"], ["--rows", "x"]]) {
    result = await gallery(["read", sales, ...args]);
    assert.equal(result.code, 2, `${args.join(" ")}: a mistake of the command line, exit 2: ${result.stderr}`);
  }
  result = await gallery(["read", sales, "--rows", "9000-9001"]);
  assert.ok(result.code === 0 && result.stdout.includes("（这几行没有内容）"), "rows past the sheet's: none, said");
  assert.equal(await sha(sales), before, "read wrote nothing");
  assert.ok(!existsSync(path.join(data, "documents")) || (await fs.readdir(path.join(data, "documents"))).length === 0, "and kept no version of it");

  // ---------- the cap: 2,000 rows, 200 KB ----------
  const rows = (count, make) => Array.from({ length: count }, (_, at) => row(at + 1, make(at + 1))).join("");
  const longTable = path.join(work, "长表.xlsx");
  await fs.writeFile(longTable, zipBuffer(book({ sheets: [{ name: "明细", xml: ws(rows(2500, (n) => [num(`A${n}`, n), inl(`B${n}`, `名${n}`)])) }] })));
  result = await gallery(["read", longTable, "--rows", "1-2500", "--format", "text"]);
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stdout.trimEnd().split("\n").length, 2000, "text: 2,000 rows at most");
  assert.ok(result.stderr.includes("提示：只列了第 1–2000 行（一次最多 2,000 行或 200 KB）：接着读 gallery read") && result.stderr.includes("--rows 2001-2500"), result.stderr);
  result = await gallery(["read", longTable, "--rows", "2001-2500", "--format", "text"]);
  assert.ok(result.code === 0 && result.stdout.trimEnd().split("\n").length === 500 && result.stdout.startsWith("2001\t名2001\n"), "the next rows, whole, no more said");
  assert.equal(result.stderr, "", "and nothing said");
  result = await gallery(["read", longTable]);
  assert.ok(result.stdout.includes("明细 *  可见  2,500 行 × 2 列"), result.stdout);
  assert.ok(/这是第 1–50 行，这张表约 2,500 行：读别的行用 gallery read .*--sheet 明细 --rows 51-100；别的表/.test(result.stdout), `the default view says how to go on: ${result.stdout.slice(-400)}`);
  // One of a few more rows is offered whole, and no row past its last.
  const shorter = path.join(work, "短表.xlsx");
  await fs.writeFile(shorter, zipBuffer(book({ sheets: [{ name: "明细", xml: ws(rows(63, (n) => [num(`A${n}`, n)])) }] })));
  result = await gallery(["read", shorter]);
  assert.ok(/--sheet 明细 --rows 51-63，一次读完整张用 --rows 1-63；别的表/.test(result.stdout), result.stdout.slice(-400));
  // A protected sheet is said before anything is written to it, by read of it and by check with its name; the others are not.
  const guarded = await copy(path.join(EXCEL_DIR, "..", "edit", "base.xlsx"), "受保护.xlsx");
  const guard = [(await gallery(["read", guarded, "--sheet", "填报"])).stdout, (await gallery(["read", guarded, "--sheet", "销售"])).stdout, (await gallery(["check", guarded])).stdout];
  assert.deepEqual(guard.map((text) => text.includes("「填报」是受保护的工作表")), [true, false, false], guard[0]);
  assert.ok(guard[0].includes("没锁的格子照样用 gallery cells 改内容；给到锁着的格子时，它说是哪一格，什么也不写。要改锁着的，让用户在 Excel 里撤销保护。"), guard[0]);
  assert.match(guard[2], /^OK .*受保护的 1 个：「填报」/m);
  assert.deepEqual([JSON.parse((await gallery(["read", guarded, "--sheet", "填报", "--json"])).stdout).sheet.protected, JSON.parse((await gallery(["read", guarded, "--sheet", "销售", "--json"])).stdout).sheet.protected], [true, undefined]);
  // Its values in json: a number and true as such, a date and a text of digits in words.
  const kinds = path.join(work, "种类.xlsx");
  await fs.writeFile(kinds, zipBuffer(book({ sheets: [{ name: "S", xml: ws(row(1, [num("A1", 1234.5), inl("B1", "007"), num("C1", 46001, 1), '<c r="D1" t="b"><v>1</v></c>', num("E1", 0.1 + 0.2)])) }] })));
  const values = JSON.parse((await gallery(["read", kinds, "--json"])).stdout).rows[0].cells.map(({ value }) => value);
  assert.deepEqual([values[0], values[1], typeof values[2], values[3], values[4]], [1234.5, "007", "string", true, 0.3], JSON.stringify(values));
  const wide = path.join(work, "宽表.xlsx");
  await fs.writeFile(wide, zipBuffer(book({ sheets: [{ name: "文", xml: ws(rows(400, (n) => [inl(`A${n}`, `行${n}`.padEnd(600, "字"))])) }] })));
  result = await gallery(["read", wide, "--rows", "1-400", "--format", "text"]);
  assert.ok(result.code === 0 && result.stdout.trimEnd().split("\n").length < 400 && Buffer.byteLength(result.stdout) <= 260_000 && /提示：只列了第 1–\d+ 行（一次最多 2,000 行或 200 KB）/.test(result.stderr), `200 KB: stops where it must: ${result.stderr}`);

  // ---------- a formula the file keeps no result of ----------
  const nocache = await copy(path.join(SAMPLES_DIR, "formulas-no-cache.xlsx"), "没算.xlsx");
  result = await gallery(["read", nocache]);
  assert.ok(result.code === 0 && result.stdout.includes("（未计算）"), result.stdout);
  assert.ok(result.stdout.includes("个公式格显示「（未计算）」") && result.stdout.includes("Gallery 打开文件时不算公式"), `says why: ${result.stdout}`);
  const calc = await copy(path.join(SAMPLES_DIR, "formulas-openpyxl.xlsx"), "要算.xlsx");
  result = await gallery(["read", calc, "--json"]);
  const calcJson = JSON.parse(result.stdout);
  assert.equal(calcJson.document.fullCalcOnLoad, true, "json: fullCalcOnLoad");
  assert.ok(calcJson.uncalculated >= 1 && calcJson.rows.flatMap((each) => each.cells).some((each) => each.state === "uncalculated" && each.value === null && each.formula?.startsWith("=")), "json: a formula with no result: state uncalculated, no value, its formula");
  result = await gallery(["read", calc]);
  assert.ok(result.stdout.includes("提示：工作簿要求打开时重新计算公式（fullCalcOnLoad"), "the default view says the workbook asks to be calculated");
  assert.ok(result.stdout.includes("这样的工作簿 Gallery 一个公式也不算（用 gallery cells 写进去的也不算）"), result.stdout);
  assert.deepEqual([result.stdout.includes("公式跟着算"), guard[0].includes("公式跟着算")], [false, true], "that the formulas follow is said only where they do");

  // ---------- gallery check ----------
  result = await gallery(["check", sales]);
  assert.ok(result.code === 0 && /^OK {3}销售\.xlsx（3 个显示的工作表，2 个隐藏的没有查，\d+ 个公式）\n/.test(result.stdout) && result.stdout.includes("Checked 1 Excel workbook: 1 passed, 0 failed.") && /下一步：nothing failed/.test(result.stdout), result.stdout + result.stderr);
  result = await gallery(["check", nocache]);
  assert.ok(result.code === 0 && /note 没算\.xlsx Sheet1: 1 个公式文件里没有保存结果（C1）：Gallery 打开文件时不算公式/.test(result.stdout) && result.stdout.includes("下一步：nothing failed (the note line above"), `the formulas with no result, the sheet and the cell: ${result.stdout}`);
  result = await gallery(["check", calc]);
  assert.ok(result.code === 0 && /note 要算\.xlsx: 工作簿要求打开时重新计算公式（fullCalcOnLoad/.test(result.stdout) && result.stdout.includes("个公式，") && result.stdout.includes("工作簿要求打开时重新计算"), result.stdout);
  const formulas = await copy(sheetOf("formulas.xlsx"), "公式.xlsx");
  // An array's further cells say where their formula is, a shared formula's as before.
  const arrays = await copy(path.join(SAMPLES_DIR, "shared-and-array-formulas.xlsx"), "数组.xlsx");
  result = await gallery(["read", arrays, "--json"]);
  const ofCells = new Map(JSON.parse(result.stdout).rows.flatMap((each) => each.cells).map((each) => [each.ref, each]));
  assert.deepEqual([ofCells.get("E2").arrayFrom, ofCells.get("E3").arrayFrom, ofCells.get("E3").formula, ofCells.get("E3").text, ofCells.get("C3").sharedFrom], [undefined, "E2", undefined, "20", "C2"], result.stdout);
  result = await gallery(["check", formulas]);
  assert.ok(result.code === 0 && /note 公式\.xlsx 错误值: \d+ 个格是错误值（D1 #DIV\/0!/.test(result.stdout), result.stdout);
  const macro = await copy(sheetOf("macro.xlsm"), "宏.xlsm");
  result = await gallery(["check", macro]);
  assert.ok(result.code === 0 && result.stdout.includes("启用宏的工作簿（.xlsm）") && result.stdout.includes("从不运行宏"), result.stdout);
  // A workbook that does not open: one sentence each, exit 1 unless --allow-failures; several files in one check.
  const broken = [
    ["encrypted.xlsx", EXCEL_DIR, "这个工作簿设了打开密码，Gallery 不能打开它"],
    ["legacy-renamed.xlsx", EXCEL_DIR, "这其实是旧版 Excel 文件（.xls），只是名字是 .xlsx"],
    ["binary-renamed.xlsx", EXCEL_DIR, "这是二进制工作簿（.xlsb），Gallery 只能显示 .xlsx 和 .xlsm"],
    ["truncated.xlsx", SAMPLES_DIR, "这个工作簿已损坏，Gallery 读不出来"],
    ["empty.xlsx", SAMPLES_DIR, "这个文件是空的"],
    ["text-renamed.xlsx", SAMPLES_DIR, "这个文件不是 Excel 工作簿（是文本）"],
    ["html-renamed.xlsx", SAMPLES_DIR, "这个文件不是 Excel 工作簿（是网页）"],
  ];
  for (const [name, from, sentence] of broken) {
    const file = await copy(path.join(from, name), `坏-${name}`);
    result = await gallery(["check", file]);
    assert.equal(result.code, 1, `${name}: exit 1`);
    assert.ok(result.stderr.includes(`FAIL 坏-${name}: 1 problem`) && result.stderr.includes(sentence) && result.stdout.includes("Checked 1 Excel workbook: 0 passed, 1 failed."), `${name}: ${sentence}: ${result.stderr}`);
    result = await gallery(["read", file]);
    assert.ok(result.code === 1 && result.stderr.includes(`问题：坏-${name}：${sentence}`) && result.stdout === "", `${name}: gallery read says it in one line: ${result.stderr}`);
    result = await gallery(["check", file, "--allow-failures"]);
    assert.equal(result.code, 0, `${name}: --allow-failures: exit 0`);
  }
  result = await gallery(["check", sales, path.join(work, "坏-empty.xlsx"), nocache]);
  assert.ok(result.code === 1 && result.stdout.includes("OK   销售.xlsx") && result.stdout.includes("Checked 3 Excel workbooks: 2 passed, 1 failed.") && result.stderr.includes("1 file failed: 坏-empty.xlsx"), "three in one check: the one that fails fails the command");
  // Small limits (the reader's, GALLERY_SHEET_*): a sheet read in part is said, read and check alike.
  result = await gallery(["read", longTable, "--rows", "1-5", "--format", "text"], { more: { GALLERY_SHEET_CELLS_MOST: "300" } });
  assert.ok(result.code === 0, result.stderr);
  result = await gallery(["check", longTable], { more: { GALLERY_SHEET_CELLS_MOST: "300" } });
  assert.ok(result.code === 0 && /note 长表\.xlsx 明细: 这张表只读到一部分：格子太多/.test(result.stdout), result.stdout);
  assert.equal(await sha(sales), before, "check wrote nothing");

  // ---------- the commands that have nothing to do with a file of bytes ----------
  for (const args of [["history", sales], ["revert", sales], ["notes", sales], ["export", sales], ["set", sales, "--title", "x"], ["set", sales, "--icon", "📊"], ["favorite", sales], ["duplicate", sales]]) {
    result = await gallery(args);
    assert.equal(result.code, 1, `${args[0]}: exit 1 (${result.stdout})`);
    assert.ok(/Excel 工作簿/.test(result.stderr) && /不支持/.test(result.stderr) && !result.stdout, `${args[0]}: one sentence: ${result.stderr}`);
  }
  assert.equal(await sha(sales), before, "none of them touched it");

  // ---------- gallery open --cell: checked before anything starts ----------
  for (const [args, said] of [
    [["--cell", "不在!A1"], "没有叫「不在」的工作表"],
    [["--cell", "草稿!A1"], "工作表「草稿」在文件里是隐藏的"],
    [["--cell", "销售"], "不是格子的地址"],
    [["--cell", "销售!A0"], "不是格子的地址"],
    [["--cell", "销售!XFE1"], "不是格子的地址"],
    [["--line", "3"], "Excel 工作簿没有行、标题和块"],
    [["--heading", "x"], "Excel 工作簿没有行、标题和块"],
    [["--line", "3", "--cell", "B2"], "give one"],
  ]) {
    result = await gallery(["open", sales, ...args, "--no-browser"]);
    assert.ok(result.code !== 0 && (result.stderr + result.stdout).includes(said), `open ${args.join(" ")}: ${said}: ${result.stderr}${result.stdout}`);
  }
  const text = path.join(work, "字.txt");
  await fs.writeFile(text, "a\nb\n");
  result = await gallery(["open", text, "--cell", "B2", "--no-browser"]);
  assert.ok(result.code === 1 && result.stderr.includes("--cell 是 Excel 工作簿（.xlsx、.xlsm）的格子"), result.stderr);
  const lost = await copy(path.join(EXCEL_DIR, "encrypted.xlsx"), "锁.xlsx");
  result = await gallery(["open", lost, "--cell", "Sheet1!A1", "--no-browser"]);
  assert.ok(result.code === 1 && result.stderr.includes("这个工作簿设了打开密码"), result.stderr);

  // ---------- gallery status of a workbook, no server ----------
  result = await gallery(["status", sales]);
  assert.ok(result.code === 0 && /没在运行/.test(result.stdout), "gallery status <a workbook> takes it (no server: said)");
  result = await gallery(["status", "--json"]);
  assert.equal(JSON.parse(result.stdout).running, false);
  console.log("Checked the commands of Excel workbooks (X5): read (the directory, the rows, text, markdown and json, the cap, 未计算), check (the formulas with no result, fullCalcOnLoad, a workbook that does not open), the commands that take none, open --cell, and the selection gallery status says.");
} finally {
  await fs.rm(root, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
}
