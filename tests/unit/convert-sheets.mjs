import "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { newFolderId } from "../../src/core/ids.mjs";
import { createDisplay } from "../../src/formats/xlsx/display.mjs";
import { createSheetStore } from "../../src/formats/xlsx/index.mjs";
import { createDocumentLifecycle } from "../../src/server/document-lifecycle.mjs";
import { sharedFileRegistry } from "../../src/server/file-registry.mjs";
import { createFolderRuntime } from "../../src/server/folder-runtime.mjs";
import { stopSheetPool } from "../../src/server/sheet-pool.mjs";
import { bookJob, csvJob, sheetJob } from "../../src/server/sheet-worker.mjs";
import { conversionTargets, keepsOriginal, renamePlan } from "../../src/shared/conversions.mjs";
import { inLanguage, told } from "../../src/shared/i18n/index.mjs";
import { convertInWorker } from "../../src/transfer/convert/documents.mjs";
import { lossWords } from "../../src/transfer/convert/losses.mjs";
import { csvToWorkbook } from "../../src/transfer/convert/workbook.mjs";
import { STYLES, book, fx, inl, num, row, ws } from "../fixtures/xlsx/book.mjs";
import { zipBuffer } from "../fixtures/xlsx/zipwrite.mjs";
import { removedAtExit } from "./workspace-env.mjs";

// 转换为 › between a CSV and an Excel workbook (docs/folders.md "Converting"): the CSV's words into cells (src/transfer/convert/workbook.mjs),
// read back by the product's own reader; a sheet's cells into a CSV (sheet-csv.mjs by the workbooks' worker); and the two in a folder:
// a CSV goes to the bin like every other original, a workbook stays beside the CSV files made of it, and 撤销 takes those away alone.
// What Excel itself says of the workbooks: convert-sheets-excel.mjs.
const temporary = removedAtExit(await fs.mkdtemp(path.join(os.tmpdir(), "gallery-convert-sheets-")));
const zh = (losses) => inLanguage("zh", () => losses.map(told));

/** The cells of the first sheet of workbook `bytes`: { sheets, cells: Map(address -> { type, text (as Excel shows it), raw, formula, code }) }. */
async function readBack(bytes) {
  const file = path.join(temporary, "read.xlsx");
  await fs.writeFile(file, bytes);
  const opened = await bookJob({ file });
  assert.ok(opened.ok, JSON.stringify(opened));
  const store = createSheetStore();
  const got = await sheetJob({ file, part: opened.book.sheets[0].part }, { emit: (event, data) => event === "batch" && store.add(data) });
  assert.ok(got.ok, JSON.stringify(got));
  store.finish(got.meta);
  const display = createDisplay(opened.book);
  const cells = new Map();
  store.each(0, 1_000_000, (cell) => cells.set(`${String.fromCharCode(65 + cell.col)}${cell.row + 1}`, { ...display.show(cell), raw: display.raw(cell), formula: cell.formula?.text ?? null, code: display.codeOf(cell.xf) }));
  return { sheets: opened.book.sheets, cells, meta: got.meta };
}

// ---------- the table ----------
assert.deepEqual(conversionTargets("csv"), ["xlsx", "jsonl"]);
assert.deepEqual(conversionTargets("xlsx"), ["csv"]);
assert.deepEqual([keepsOriginal("xlsx"), keepsOriginal("csv")], [true, false]);
assert.deepEqual(renamePlan("csv", "表.csv", "表.xlsx"), { kind: "convert", to: "xlsx", name: "表.xlsx" });
assert.deepEqual(renamePlan("xlsx", "表.xlsm", "表.csv"), { kind: "convert", to: "csv", name: "表.csv" });

// ---------- a CSV's words in Excel: numbers and days only where they show the very words, every other one a text ----------
{
  const lines = [
    ["数量", "12", "-7", "0"],
    ["单价", "19.90", "3.00", "0.5"],
    ["金额", "1,234.50", "¥12.00", "$3"],
    ["折扣", "60%", "12.5%", "0%"],
    ["日期", "2026/1/5", "2026/12/28", "2026/2/3"],
    ["时间", "2026-12-28 08:30:00", "2026-12-28 23:59", "2026-01-01"],
    ["编号", "007", "010", "123"],
    ["电话", "13800138000", "13900139000", "13700137000"],
    ["说明", "=SUM(A1)", "+旋钮", "@x"],
    ["杂", "3E5", "1-2", "1.2.3"],
    ["更杂", "1234567890123456", ".5", "-0"],
    ["都不是", "2026/2/30", "TRUE", "+5"],
  ];
  const csv = Array.from({ length: 4 }, (_, at) => lines.map((line) => (line[at].includes(",") ? `"${line[at]}"` : line[at])).join(",")).join("\r\n");
  const made = csvToWorkbook(csv, { name: "账.csv", stem: "2026/账单: 十二月" });
  assert.deepEqual([made.counts, made.unreadable], [[], undefined], "nothing lost: no question");
  const { sheets, cells, meta } = await readBack(made.bytes);
  assert.deepEqual(sheets.map(({ name }) => name), ["2026_账单_ 十二月"], "one sheet, by the file's name");
  assert.deepEqual([meta.head.frozen?.rows, cells.get("A1").text], [1, "数量"], "the header kept in view");
  const kinds = ["number", "number", "number", "number", "date", "date", "text", "text", "text", "text", "text", "text"];
  lines.forEach((line, col) => line.slice(1).forEach((words, at) => {
    const address = `${String.fromCharCode(65 + col)}${at + 2}`;
    const cell = cells.get(address);
    assert.equal(cell.text, words, `${address} shows the CSV's very words`);
    assert.equal(cell.formula, null, `${address} no formula`);
    assert.equal(typeof cell.raw === "number" || cell.type === "number" || cell.type === "date" ? "a number" : "words", kinds[col] === "text" ? "words" : "a number", `${address} ${words}: ${cell.type} ${cell.raw}`);
    if (kinds[col] === "text") assert.equal(cell.code, "@", `${address}: typed again, it stays words`);
  }));
  // No header (the reader's choice, or none in the file): no row bold or frozen; words with line ends and an XML escape's look.
  const plain = await readBack(csvToWorkbook('1,2\n3,"两行\n第二行 _x0041_ <&>"\n', { stem: "x" }).bytes);
  assert.deepEqual([plain.cells.get("A1").text, plain.cells.get("B2").text], ["1", "两行\n第二行 _x0041_ <&>"]);
  assert.equal((await readBack(csvToWorkbook("", { stem: "空" }).bytes)).cells.size, 0, "an empty CSV: an empty sheet");
}

// ---------- wide enough for every number: one too wide for its column Excel shows as ####, wherever it stands and whatever its column's format adds ----------
{
  const lines = Array.from({ length: 1200 }, (_, at) => [String(at + 1), at === 1100 ? "¥12,345,678.90" : "¥1.50", at === 1150 ? "2026-12-28 08:30:00" : "2026-1-5", at === 1100 ? "字".repeat(40) : "字", at === 1100 ? "1234567" : "5"]);
  const table = { columns: [
    { id: "c5", match: { name: "钱", nth: 0, at: 4 }, type: "number", detected: true, numberFormat: { format: "cny" } },
    { id: "f1", virtual: true, type: "formula", formula: "{c5}*10", name: "十倍", numberFormat: { format: "cny" } },
  ] };
  const { cells, meta } = await readBack(csvToWorkbook(["序,金额,日期,说明,钱", ...lines.map((line) => line.map((words) => (words.includes(",") ? `"${words}"` : words)).join(","))].join("\n"), { name: "a.csv", stem: "a", table }).bytes);
  const wide = (col) => meta.head.cols.find((each) => each.min <= col && col <= each.max)?.width ?? 8.43;
  assert.deepEqual(["B1102", "C1152", "E1102", "F1102"].map((at) => cells.get(at).text), ["¥12,345,678.90", "2026-12-28 08:30:00", "¥1,234,567.00", "¥12,345,670.00"]);
  assert.deepEqual([1, 2, 4, 5].map((col, at) => wide(col) > [14, 19, 13, 14][at]), [true, true, true, true], JSON.stringify(meta.head.cols));
  assert.ok(wide(3) < 20, "a long text far down makes no column wide: Excel cuts it, or lets it run on");
}

// ---------- what Gallery keeps of a CSV's columns ----------
{
  const table = { columns: [
    { id: "c1", match: { name: "数量", nth: 0, at: 0 }, type: "number", detected: true },
    { id: "c2", match: { name: "房号", nth: 0, at: 1 }, type: "text", detected: false, hidden: true, width: 180 },
    { id: "f1", virtual: true, type: "formula", formula: "{c1}*2-1", name: "加倍", after: "c1" },
    { id: "f2", virtual: true, type: "formula", formula: 'IF({c1}>5,"多","少")', name: "多少", after: "f1" },
    { id: "f3", virtual: true, type: "formula", formula: "TODAY()", name: "今天" },
  ] };
  const made = csvToWorkbook("数量,房号\n12,301\n3,302\n", { name: "a.csv", stem: "a", table });
  const { cells } = await readBack(made.bytes);
  assert.deepEqual(["A1", "B1", "C1", "D1", "E1"].map((at) => cells.get(at).text), ["数量", "加倍", "多少", "房号", "今天"], "the columns where the table shows them");
  assert.deepEqual(["B2", "B3", "C2", "C3"].map((at) => [cells.get(at).formula, cells.get(at).text]), [["A2*2-1", "23"], ["A3*2-1", "5"], ['IF(A2>5,"多","少")', "多"], ['IF(A3>5,"多","少")', "少"]], "real formulas, their results with them");
  assert.deepEqual([cells.get("D2").type, cells.get("D2").code, cells.get("E2").formula], ["text", "@", null], "a column the reader made one of words; today's date is no formula Excel would say the same by tomorrow");
  assert.deepEqual(zh(lossWords(made.counts)), ["公式列「今天」只留下算好的结果（Excel 里没有一样的公式）"]);
}

// ---------- what a sheet cannot hold: said, nothing made ----------
for (const [text, words] of [
  [`a\n${"x".repeat(32_768)}\n`, "第 2 行有一格超过 32,767 个字符，Excel 的一格放不下，没有转换"],
  ["a\n".repeat(1_048_577), "这个表格有 1,048,577 行，Excel 的一个工作表最多 1,048,576 行，没有转换"],
  [`${",".repeat(16_384)}\n`, "这个表格有 16,385 列，Excel 的一个工作表最多 16,384 列，没有转换"],
  ['a,b\n1,"2\n', "第 2 行的引号不成对，没有转换"],
]) {
  const made = csvToWorkbook(text, { name: "a.csv", stem: "a" });
  assert.deepEqual([told(made.unreadable), made.bytes], [words, undefined]);
}

// ---------- a workbook's sheets as CSV files ----------
const styles = STYLES.replace('<numFmts count="2">', '<numFmts count="4"><numFmt numFmtId="166" formatCode="&quot;¥&quot;#,##0.00"/><numFmt numFmtId="167" formatCode="[h]:mm"/>')
  .replace('<cellXfs count="11">', '<cellXfs count="14">').replace("</cellXfs>", '<xf numFmtId="166" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="167" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="21" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs>');
const workbook = (options = {}) => zipBuffer(book({
  styles,
  activeTab: 1,
  sheets: [
    { name: "明细", xml: ws([
      row(1, [inl("A1", "名称"), inl("B1", "金额"), inl("C1", "日期"), inl("D1", "时间"), inl("E1", "比例"), inl("F1", "邮编"), inl("G1", "用时"), inl("H1", "几点")]),
      row(2, [inl("A2", '甲,"乙"'), num("B2", "1234567.125", 11), num("C2", "46384", 3), num("D2", "46384.354166666664", 8), num("E2", "0.125", 2), num("F2", "1234", 7), num("G2", "1.5", 12), num("H2", "0.35416666666666669", 13)]),
      row(3, [inl("A3", "=1+1"), fx("B3", "B2*2", "2469134.25"), '<c r="C3" t="b"><v>1</v></c>', '<c r="D3" t="e"><v>#DIV/0!</v></c>', num("E3", "0.1"), fx("F3", "NOW()", null)], ' hidden="1"'),
    ].join("")) },
    { name: "汇总|甲", xml: ws(row(1, [num("A1", "0.30000000000000004"), num("B1", "123456789012345")])) },
    { name: "底稿", state: "hidden", xml: ws(row(2, [inl("B2", "藏")])) },
  ],
  ...options,
}));
const DETAILS = '名称,金额,日期,时间,比例,邮编,用时,几点\n"甲,""乙""",1234567.125,2026-12-28,2026-12-28 08:30:00,12.5%,01234,36:00:00,08:30:00\n=1+1,2469134.25,TRUE,#DIV/0!,0.1,,,\n';
{
  const file = path.join(temporary, "book.xlsx");
  await fs.writeFile(file, workbook());
  const asked = await csvJob({ file });
  assert.deepEqual([asked.ok, asked.csvs, asked.active, asked.sheets.map(({ name, hidden }) => [name, hidden])], [true, null, 1, [["明细", false], ["汇总|甲", false], ["底稿", true]]], "several sheets: asked which, nothing read");
  const got = await csvJob({ file, sheets: [0, 1, 2] });
  assert.deepEqual(got.csvs.map(({ bytes, uncalculated }) => [Buffer.from(bytes).toString("utf8"), uncalculated]), [[DETAILS, 1], ["0.3,123456789012345\n", 0], [",\n,藏\n", 0]]);
  assert.equal((await csvJob({ file, sheets: [7] })).problem, "no-sheet");
  // A number with a day's format that is no day of Excel's (it shows ########): the number, never the marks.
  await fs.writeFile(file, zipBuffer(book({ styles, sheets: [{ name: "S", xml: ws(row(1, [num("A1", "2958465", 3), num("B1", "2958466", 3), num("C1", "13800138000", 3), num("D1", "20261228.5", 8), num("E1", "-3", 3), num("F1", "99999999", 13)])) }] })));
  assert.equal(Buffer.from((await csvJob({ file })).csvs[0].bytes).toString("utf8"), "9999-12-31,2958466,13800138000,20261228.5,-3,99999999\n");
  // Formulas without a result are counted as formulas, as the page's foot counts them: an array's is one, however many cells it leaves blank.
  const arrays = path.join(temporary, "arrays.xlsx");
  await fs.writeFile(arrays, zipBuffer(book({ sheets: [{ name: "一", xml: ws([row(1, [num("A1", "1"), '<c r="B1"><f t="array" ref="B1:B3">A1:A3*2</f></c>', fx("C1", "NOW()", null)]), row(2, [num("A2", "2"), '<c r="B2"/>']), row(3, [num("A3", "3"), '<c r="B3"/>'])].join("")) }] })));
  const [counted] = (await csvJob({ file: arrays })).csvs;
  assert.deepEqual([Buffer.from(counted.bytes).toString("utf8"), counted.uncalculated], ["1\n2\n3\n", 2]);
  await fs.writeFile(file, "not a workbook");
  assert.equal((await csvJob({ file })).ok, false);
}

// ---------- in a folder ----------
const files = sharedFileRegistry();
const states = (await import("../../src/server/document-states.mjs")).createDocumentStates();
const quiet = { warn() {}, info() {} };
const lifecycle = createDocumentLifecycle({ files, states, logger: quiet, convertRun: (type, payload) => convertInWorker(payload) });
const root = path.join(temporary, "folder");
await fs.mkdir(root);
const one = zipBuffer(book({ sheets: [{ name: "Sheet1", xml: ws(row(1, [num("A1", "1"), num("B1", "2")])) }] }));
const gbk = Buffer.from([0xc3, 0xfb, 0x2c, 0xc4, 0xea, 0x0a, 0xc3, 0xfb, 0x2c, 0x31, 0x32, 0x0a]);
for (const [name, bytes] of Object.entries({ "人.csv": "名称,年龄\n张三,18\n", "国标.csv": gbk, "大.csv": `a,b\n${"一行,数据\n".repeat(300_000)}`, "坏.csv": 'a,b\n1,"2\n', "账本.xlsx": workbook(), "单页.xlsx": one, "破.xlsx": "not a workbook", "汇总.csv": "x\n" })) await fs.writeFile(path.join(root, name), bytes);
// CSV files whose bytes read as more than one thing: what each table shows (by its first 64 KB, or as its reader chose), and a workbook must hold.
const plain = "name,qty\nabc,12\n";
const torn = Buffer.concat([Buffer.from(`名称,数量\n${"张三,12\n".repeat(12_000)}`), Buffer.from([0xe5, 0xbc]), Buffer.from(",3\n李四,4\n")]);
const either = Buffer.from([0xcd, 0xa8, 0x2c, 0x31, 0x0a, 0xcd, 0xa8, 0x2c, 0x32, 0x0a]); // 通,1 通,2 in GB18030; valid UTF-8 too
const several = { "小端.csv": Buffer.from(plain, "utf16le"), "大端.csv": Buffer.from(plain, "utf16le").swap16(), "后面坏.csv": torn, "选过.csv": either };
for (const [name, bytes] of Object.entries(several)) await fs.writeFile(path.join(root, name), bytes);
for (const dir of ["换", "换到一半"]) {
  await fs.mkdir(path.join(root, dir));
  await fs.writeFile(path.join(root, dir, "本.xlsx"), one);
  await fs.writeFile(path.join(root, dir, "表.csv"), plain);
}
const runtime = createFolderRuntime({ id: `fp-${newFolderId()}`, root, state: path.join(temporary, "state"), watch: false, logger: quiet, lifecycle });
const server = http.createServer((request, response) => runtime.handle(request, response, () => { response.statusCode = 404; response.end(); }));
try {
  await runtime.ready;
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const side = runtime.side();
  const idAt = (relative) => runtime.store().list().find((doc) => doc.path === relative)?.id ?? null;
  const there = async () => (await fs.readdir(root)).sort();
  const read = (name) => fs.readFile(path.join(root, name), "utf8");
  const start = await there();

  // A CSV into a workbook: as every conversion (the new file beside it, the CSV into the bin, 撤销 puts it back); one of 4 MB, and one in GB18030, too.
  const done = await lifecycle.convert(side, { fileId: idAt("人.csv"), to: "xlsx" });
  assert.deepEqual([done.ok, done.ask, done.lossless, done.made?.relative, done.made?.format], [true, undefined, true, "人.xlsx", "xlsx"], JSON.stringify(done));
  assert.ok(!(await there()).includes("人.csv"));
  const back = await lifecycle.unconvert(side, { undo: done.undo });
  assert.equal(back.ok, true, JSON.stringify(back));
  assert.deepEqual([await there(), await read("人.csv")], [start, "名称,年龄\n张三,18\n"]);
  for (const [name, words] of [["国标.csv", "名"], ["大.csv", "一行"]]) {
    const made = await lifecycle.convert(side, { fileId: idAt(name), to: "xlsx" });
    assert.equal(made.ok, true, JSON.stringify(made));
    assert.equal((await readBack(await fs.readFile(path.join(root, made.made.relative)))).cells.get("A2").text, words, name);
    assert.equal((await lifecycle.unconvert(side, { undo: made.undo })).ok, true);
  }

  // Read as its table shows it, its table never opened and open: the encoding worked out as the table works it out, the reader's choice first
  // though the bytes read as UTF-8 too. A character that cannot be read is said before the CSV goes, and written as the table shows it.
  await fs.mkdir(path.dirname(states.for(idAt("选过.csv")).meta), { recursive: true });
  await fs.writeFile(states.for(idAt("选过.csv")).meta, JSON.stringify({ version: 1, csv: { delimiter: ",", quote: '"', header: false, encoding: "gb18030", detected: false } }));
  const BROKEN = ["读不出来的字符 1 个（写成 �，和表格里显示的一样）"];
  const asShown = { "小端.csv": [["name", "qty"], ["abc", "12"]], "大端.csv": [["name", "qty"], ["abc", "12"]], "后面坏.csv": [["名称", "数量"], ["张三", "12"]], "选过.csv": [["通", "1"], ["通", "2"]] };
  for (const open of [false, true]) {
    for (const [name, words] of Object.entries(asShown)) {
      if (open) {
        const shown = await fetch(`http://127.0.0.1:${server.address().port}/__gallery/folder/rows?doc=${idAt(name)}&from=0&count=2`).then((answer) => answer.json());
        assert.deepEqual([...(shown.header ? [shown.header] : []), ...shown.rows.map(({ cells }) => cells)].slice(0, 2), words, `${name}: its table`);
      }
      let made = await lifecycle.convert(side, { fileId: idAt(name), to: "xlsx" });
      assert.deepEqual([made.ask, zh(made.losses ?? [])], name === "后面坏.csv" ? ["lossy", BROKEN] : [undefined, []], name);
      if (made.ask) made = await lifecycle.convert(side, { fileId: idAt(name), to: "xlsx", confirm: made.version });
      assert.equal(made.ok, true, JSON.stringify(made));
      const { cells } = await readBack(await fs.readFile(path.join(root, made.made.relative)));
      assert.deepEqual(["A1", "B1", "A2", "B2"].map((at) => cells.get(at).text), words.flat(), `${name}: its workbook${open ? ", its table open" : ""}`);
      if (name === "后面坏.csv") assert.deepEqual(["A12002", "B12002", "A12003"].map((at) => cells.get(at).text), ["�", "3", "李四"]);
      assert.equal((await lifecycle.unconvert(side, { undo: made.undo })).ok, true);
      assert.ok((await fs.readFile(path.join(root, name))).equals(several[name]), `${name}: its bytes back`);
      if (name === "后面坏.csv") continue; // (no UTF-8: no JSONL of it)
      const lines = await lifecycle.convert(side, { fileId: idAt(name), to: "jsonl" });
      assert.equal(lines.ok, true, JSON.stringify(lines));
      assert.deepEqual(JSON.parse((await read(lines.made.relative)).split("\n")[0]), name === "选过.csv" ? { "列 1": "通", "列 2": "1" } : { name: "abc", qty: "12" }, `${name}: its JSONL`);
      assert.equal((await lifecycle.unconvert(side, { undo: lines.undo })).ok, true);
    }
  }
  assert.deepEqual(await there(), start);

  // A folder on the way swapped for a link to one outside (before the watcher's batch): nothing out there read, nothing written.
  const outside = path.join(temporary, "outside");
  await fs.mkdir(outside);
  await fs.writeFile(path.join(outside, "本.xlsx"), zipBuffer(book({ sheets: [{ name: "Sheet1", xml: ws(row(1, [inl("A1", "外面的")])) }] })));
  await fs.writeFile(path.join(outside, "表.csv"), "outside\n");
  const swap = async (dir) => {
    await fs.rename(path.join(root, dir), path.join(temporary, `${dir}-was`));
    await fs.symlink(outside, path.join(root, dir), "junction");
  };
  const swapBack = async (dir) => {
    await fs.rm(path.join(root, dir), { force: true }).catch(() => fs.rmdir(path.join(root, dir)));
    await fs.rename(path.join(temporary, `${dir}-was`), path.join(root, dir));
  };
  await swap("换");
  for (const [name, to] of [["本.xlsx", "csv"], ["表.csv", "xlsx"]]) {
    const refused = await lifecycle.convert(side, { fileId: idAt(`换/${name}`), to });
    assert.deepEqual([refused.ok, refused.status, refused.reason], [false, 404, "missing"], `${name}: ${JSON.stringify(refused)}`);
  }
  // …and swapped once the original was read, as the new file is about to be written.
  for (const [name, to] of [["本.xlsx", "csv"], ["表.csv", "xlsx"]]) {
    let swapped = false;
    const late = { ...side, namesIn: async (dir) => {
      const names = await side.namesIn(dir);
      if (!swapped) await swap("换到一半");
      swapped = true;
      return names;
    } };
    const refused = await lifecycle.convert(late, { fileId: idAt(`换到一半/${name}`), to });
    assert.deepEqual([swapped, refused.ok, refused.status, refused.reason], [true, false, 404, "dir"], `${name}: ${JSON.stringify(refused)}`);
    await swapBack("换到一半");
  }
  assert.deepEqual([(await fs.readdir(outside)).sort(), await fs.readFile(path.join(outside, "表.csv"), "utf8")], [["本.xlsx", "表.csv"].sort(), "outside\n"], "nothing written outside");
  await swapBack("换");
  assert.deepEqual([(await fs.readdir(path.join(root, "换"))).sort(), (await fs.readdir(path.join(root, "换到一半"))).sort()], [["本.xlsx", "表.csv"].sort(), ["本.xlsx", "表.csv"].sort()]);

  // A disk that fills half way (each way): what was begun is taken away, the first of several too; another program's file come at its name meanwhile stays.
  const { open } = fs;
  const failing = (at, before = async () => {}) => {
    let made = 0;
    fs.open = async (file, flags, ...rest) => {
      const handle = await open(file, flags, ...rest);
      if (flags !== "wx" || path.dirname(String(file)) !== root || (made += 1) !== at) return handle;
      handle.writeFile = async () => {
        await handle.write("PK half");
        await before(file);
        throw Object.assign(new Error("ENOSPC: no space left on device, write"), { code: "ENOSPC" });
      };
      return handle;
    };
  };
  try {
    for (const [name, to, sheets, at] of [["人.csv", "xlsx", null, 1], ["账本.xlsx", "csv", [0, 1, 2], 2]]) {
      failing(at);
      const full = await lifecycle.convert(side, { fileId: idAt(name), to, sheets });
      fs.open = open;
      assert.deepEqual([full.ok, full.reason, full.message], [false, "access", "磁盘空间不够，没能新建"], JSON.stringify(full));
      assert.deepEqual(await there(), start, `${name}: no half of a file left`);
    }
    failing(1, async (file) => {
      await fs.rename(file, `${file}.aside`);
      await fs.writeFile(file, "another's");
    });
    assert.equal((await lifecycle.convert(side, { fileId: idAt("人.csv"), to: "xlsx" })).reason, "access");
    fs.open = open;
    assert.equal(await read("人.xlsx"), "another's", "only what this very call made is taken away");
    for (const name of ["人.xlsx", "人.xlsx.aside"]) await fs.rm(path.join(root, name));
  } finally {
    fs.open = open;
  }

  const bad = await lifecycle.convert(side, { fileId: idAt("坏.csv"), to: "xlsx" });
  assert.deepEqual([bad.ok, bad.reason, told(bad.message)], [false, "unreadable", "第 2 行的引号不成对，没有转换"]);

  // A workbook of one sheet: its CSV beside it by its name, itself where and as it was; 撤销 takes the CSV away.
  const single = await lifecycle.convert(side, { fileId: idAt("单页.xlsx"), to: "csv" });
  assert.deepEqual([single.ok, single.kept, single.made?.map(({ relative }) => relative)], [true, true, ["单页.csv"]], JSON.stringify(single));
  assert.deepEqual([await read("单页.csv"), (await fs.readFile(path.join(root, "单页.xlsx"))).equals(one)], ["1,2\n", true]);
  assert.deepEqual(await lifecycle.unconvert(side, { undo: single.undo }).then(({ ok, kept, made, left }) => [ok, kept, made.length, left]), [true, true, 1, []]);
  assert.deepEqual(await there(), start);

  // Of several: asked which first; a CSV a sheet, named by both, a taken name numbered; one written to since stays when undone.
  const book3 = idAt("账本.xlsx");
  const asked = await lifecycle.convert(side, { fileId: book3, to: "csv" });
  assert.deepEqual([asked.ok, asked.ask, asked.active, asked.sheets.map(({ index, name, hidden }) => [index, name, hidden])], [true, "sheets", 1, [[0, "明细", false], [1, "汇总|甲", false], [2, "底稿", true]]]);
  assert.deepEqual(await there(), start, "nothing made while asked");
  await fs.writeFile(path.join(root, "账本-明细.csv"), "在了\n");
  const three = await lifecycle.convert(side, { fileId: book3, to: "csv", sheets: [0, 1, 2] });
  assert.deepEqual([three.ok, three.made?.map(({ relative }) => relative), three.uncalculated], [true, ["账本-明细 2.csv", "账本-汇总_甲.csv", "账本-底稿.csv"], 1], JSON.stringify(three));
  assert.deepEqual([await read("账本-明细 2.csv"), await read("账本-明细.csv")], [DETAILS, "在了\n"]);
  await fs.writeFile(path.join(root, "账本-底稿.csv"), "改过\n");
  const undone = await lifecycle.unconvert(side, { undo: three.undo });
  assert.deepEqual([undone.ok, undone.made.map(({ relative }) => relative), undone.left], [true, ["账本-明细 2.csv", "账本-汇总_甲.csv"], ["账本-底稿.csv"]]);
  assert.deepEqual(await there(), [...start, "账本-明细.csv", "账本-底稿.csv"].sort());
  await fs.rm(path.join(root, "账本-明细.csv"));
  await fs.rm(path.join(root, "账本-底稿.csv"));

  // By a rename: the name typed, of one sheet; before "-<sheet>" where several are asked for; one that is taken refused, nothing left behind.
  const named = await lifecycle.convert(side, { fileId: book3, to: "csv", name: "年底.csv", sheets: [1] });
  assert.deepEqual(named.made?.map(({ relative }) => relative), ["年底.csv"], JSON.stringify(named));
  assert.equal((await lifecycle.unconvert(side, { undo: named.undo })).ok, true);
  const both = await lifecycle.convert(side, { fileId: book3, to: "csv", name: "年底.csv", sheets: [0, 2] });
  assert.deepEqual(both.made?.map(({ relative }) => relative), ["年底-明细.csv", "年底-底稿.csv"]);
  assert.equal((await lifecycle.unconvert(side, { undo: both.undo })).ok, true);
  const taken = await lifecycle.convert(side, { fileId: idAt("单页.xlsx"), to: "csv", name: "汇总.csv" });
  assert.deepEqual([taken.ok, taken.reason], [false, "taken"]);

  // One that is no workbook: said why, nothing made.
  const broken = await lifecycle.convert(side, { fileId: idAt("破.xlsx"), to: "csv" });
  assert.deepEqual([broken.ok, broken.status, told(broken.message).endsWith("没有转换")], [false, 409, true], JSON.stringify(broken));
  assert.deepEqual(await there(), start);
} finally {
  server.closeAllConnections?.();
  server.close();
  await runtime.close?.();
  stopSheetPool();
}
console.log("convert-sheets: a CSV as a workbook and a workbook's sheets as CSV files, the workbook staying.");
