import "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { createDisplay } from "../../src/formats/xlsx/display.mjs";
import { typedFormula } from "../../src/formats/xlsx/formula/index.mjs";
import { KIND, LIMITS, addressOf, createSheetReader, createSheetStore, createXmlReader, lettersOf, rangeOf } from "../../src/formats/xlsx/index.mjs";
import { bookJob, sheetJob } from "../../src/server/sheet-worker.mjs";
import { EXCEL_DIR, SAMPLES, SAMPLES_DIR, answerOf, excelFiles } from "../fixtures/xlsx/index.mjs";

// The Excel workbook reader (X1 of the xlsx-view work; docs/folders.md "Excel workbooks"), held to what Excel itself says of the
// corpus (tests/fixtures/xlsx/answers/): every workbook a copy of Excel wrote and every sample Excel was made to open read through
// the jobs a worker runs (src/server/sheet-worker.mjs, here in this thread), its cells into a store (src/formats/xlsx/store.mjs)
// and shown (src/formats/xlsx/display.mjs) as a Chinese Excel shows them: the sheets' names, order and states, the active sheet, the
// date system (A2); every cell's shown text, bold and italic, the merged areas, the hidden rows and columns, the frozen panes (A1,
// A3, A4); the formulas' texts and results, a formula with no result and a workbook that asks for its formulas to be calculated
// again (A5); and that nothing a workbook holds runs or is followed: the VBA project, the external links, the data connections are
// never opened, no file written, nothing asked of the network (A6). Every sample of the corpus reads as its `outcome` says, with
// the cells its `expect` says. What this copy of Excel shows that is not the file's (a format's fill, an error in Excel's language)
// is in the answers as `known` and compared as the answer says.

const problems = [];
const expect = (ok, what) => {
  if (!ok) problems.push(what);
};
const STATE = { visible: -1, hidden: 0, veryHidden: 2 };

/** Workbook file `file` read whole, as the server would read it a sheet at a time: { book, display, sheets } or { problem }. */
async function readAll(file, { lang = "zh", limits = LIMITS } = {}) {
  const opened = await bookJob({ file, limits });
  if (!opened.ok) return { problem: opened.problem, detail: opened.detail };
  const display = createDisplay(opened.book, { lang });
  const sheets = [];
  const parts = [...opened.opened];
  for (const sheet of opened.book.sheets) {
    if (sheet.kind !== "worksheet") {
      sheets.push({ ...sheet, store: null });
      continue;
    }
    const store = createSheetStore();
    let head = null;
    const read = await sheetJob({ file, part: sheet.part, errors: opened.book.errors, limits }, { emit: (event, data) => (event === "head" ? (head = data) : store.add(data)) });
    if (!read.ok) return { problem: read.problem, detail: read.detail, sheet: sheet.name };
    parts.push(...read.opened);
    store.finish(read.meta);
    sheets.push({ ...sheet, store, head, meta: read.meta });
  }
  return { book: opened.book, display, sheets, parts };
}

const RICH = new Set(["excel/formats.xlsx!文本!B9"]);
const collapse = (text) => String(text).replace(/\s+/g, " ").trim();
const hiddenColsOf = (head) => {
  const out = [];
  for (const col of head?.cols ?? []) if (col.hidden) for (let at = col.min; at <= Math.min(col.max, 199); at += 1) out.push(at + 1);
  return [...new Set(out)].sort((a, b) => a - b);
};
const mergesOf = (store) => store.merges(0, 1048575, 0, 16383).map(([top, left, bottom, right]) => (top === bottom && left === right ? `${lettersOf(left)}${top + 1}` : `${lettersOf(left)}${top + 1}:${lettersOf(right)}${bottom + 1}`)).sort();

// ---------- A1–A5: each workbook against Excel's answer ----------
const tally = { books: 0, sheets: 0, cells: 0, known: 0, formulas: 0 };
async function againstAnswer(relative, file) {
  const answer = answerOf(relative);
  if (!answer) return;
  const read = await readAll(file);
  if (read.problem) {
    problems.push(`${relative}: read as ${read.problem} (${read.detail ?? ""})`);
    return;
  }
  tally.books += 1;
  const { book, display, sheets } = read;
  const order = [...answer.sheets].sort((a, b) => a.index - b.index);
  expect(book.sheets.map((each) => each.name).join("|") === order.map((each) => each.name).join("|"), `${relative}: the sheets ${book.sheets.map((each) => each.name)} (Excel: ${order.map((each) => each.name)})`);
  expect(book.sheets.map((each) => STATE[each.state]).join() === order.map((each) => each.state).join(), `${relative}: the sheets' states ${book.sheets.map((each) => each.state)} (Excel: ${order.map((each) => each.state)})`);
  expect(book.sheets[book.activeTab]?.name === answer.activeSheet, `${relative}: the active sheet ${book.sheets[book.activeTab]?.name} (Excel: ${answer.activeSheet})`);
  expect(book.date1904 === answer.date1904, `${relative}: date1904 ${book.date1904} (Excel: ${answer.date1904})`);
  for (const sheetAnswer of order) {
    const sheet = sheets.find((each) => each.name === sheetAnswer.name);
    if (!sheet?.store) {
      problems.push(`${relative}!${sheetAnswer.name}: not read as a worksheet (${sheet?.kind})`);
      continue;
    }
    tally.sheets += 1;
    const where = `${relative}!${sheetAnswer.name}`;
    const { store, head } = sheet;
    expect(mergesOf(store).join() === [...sheetAnswer.merges].sort().join(), `${where}: merged areas ${mergesOf(store)} (Excel: ${sheetAnswer.merges})`);
    const hiddenRows = [...store.hiddenRows()].map((row) => row + 1);
    expect(hiddenRows.join() === sheetAnswer.hiddenRows.join(), `${where}: hidden rows ${hiddenRows} (Excel: ${sheetAnswer.hiddenRows})`);
    expect(hiddenColsOf(head).join() === sheetAnswer.hiddenCols.join(), `${where}: hidden columns ${hiddenColsOf(head)} (Excel: ${sheetAnswer.hiddenCols})`);
    const frozen = head?.frozen && (head.frozen.rows || head.frozen.cols) ? head.frozen : null;
    expect(JSON.stringify(frozen) === JSON.stringify(sheetAnswer.freeze ?? null), `${where}: frozen ${JSON.stringify(frozen)} (Excel: ${JSON.stringify(sheetAnswer.freeze ?? null)})`);
    const answered = new Set();
    // a dynamic array's spilled cells are its anchor's in Excel's answer
    const spilled = sheetAnswer.cells.filter((each) => each.spill && each.spill !== each.a).map((each) => rangeOf(each.spill));
    for (const cellAnswer of sheetAnswer.cells) {
      const place = addressOf(cellAnswer.a);
      answered.add(`${place.row},${place.col}`);
      const cell = store.cell(place.row, place.col);
      if (!cell) {
        problems.push(`${where}!${cellAnswer.a}: no cell (Excel shows ${JSON.stringify(cellAnswer.text)})`);
        continue;
      }
      tally.cells += 1;
      const shown = display.show(cell);
      let want = cellAnswer.text;
      let got = shown.text;
      if (cellAnswer.known) {
        tally.known += 1;
        if (cellAnswer.fileText !== undefined) want = cellAnswer.fileText;
        else {
          want = collapse(want);
          got = collapse(got);
        }
      }
      expect(got === want, `${where}!${cellAnswer.a}: shows ${JSON.stringify(got)} (Excel: ${JSON.stringify(want)}, format ${JSON.stringify(cellAnswer.nf)}, value ${JSON.stringify(cellAnswer.v)})`);
      // (a rich text of runs with fonts of their own: Excel says neither, the cell's own font is what is shown)
      expect(RICH.has(`${where}!${cellAnswer.a}`) || (shown.bold === (cellAnswer.bold === true) && shown.italic === (cellAnswer.italic === true)), `${where}!${cellAnswer.a}: bold ${shown.bold}, italic ${shown.italic} (Excel: ${cellAnswer.bold === true}, ${cellAnswer.italic === true})`);
      // a formula: its text as the file writes it (the anchor of a shared or an array formula; a cell that points at a shared
      // formula only says so; Excel's own names of an external book and of a dynamic array's spill are its, not the file's)
      if (cellAnswer.f) {
        expect(cell.formula !== null || cellAnswer.spill || cellAnswer.array, `${where}!${cellAnswer.a}: no formula (Excel: ${cellAnswer.f})`);
        if (cell.formula?.type === "part") expect(cellAnswer.array || cellAnswer.spill || /TABLE/.test(cellAnswer.f), `${where}!${cellAnswer.a}: a part of an array Excel does not have`);
        else if (cell.formula && cell.formula.type !== "child" && !cellAnswer.f.includes("[")) {
          tally.formulas += 1;
          const mine = `=${typedFormula(cell.formula.text, null, { array: cell.formula.type === "array" })}`;
          const theirs = cellAnswer.f2 ?? cellAnswer.f;
          expect(mine === theirs || mine === cellAnswer.f, `${where}!${cellAnswer.a}: formula ${mine} (Excel: ${theirs})`);
        }
      } else expect(cell.formula === null || cellAnswer.spill || cellAnswer.array, `${where}!${cellAnswer.a}: a formula ${JSON.stringify(cell.formula)} Excel does not have`);
    }
    // nothing more than Excel has (a cell with a style alone is no cell)
    const extra = [];
    store.each(0, 1048575, (cell) => {
      expect(JSON.stringify(cell) === JSON.stringify(store.cell(cell.row, cell.col)), `${where}!${lettersOf(cell.col)}${cell.row + 1}: a window's cell ${JSON.stringify(cell)} is not the cell asked for alone`);
      if (answered.has(`${cell.row},${cell.col}`)) return;
      if (spilled.some(([top, left, bottom, right]) => cell.row >= top && cell.row <= bottom && cell.col >= left && cell.col <= right)) return;
      extra.push(`${lettersOf(cell.col)}${cell.row + 1}`);
    });
    expect(extra.length === 0, `${where}: cells Excel does not have: ${extra.slice(0, 10)}`);
  }
}

for (const name of excelFiles()) {
  const file = path.join(EXCEL_DIR, name);
  if (/\.(xlsx|xlsm)$/i.test(name) && answerOf(`excel/${name}`)) await againstAnswer(`excel/${name}`, file);
}
for (const sample of SAMPLES) if (sample.traits.includes("excel")) await againstAnswer(`samples/${sample.file}`, path.join(SAMPLES_DIR, ...sample.file.split("/")));

// ---------- E: what each file is (the corpus's outcomes), and the cells certain by construction ----------
const OUTCOMES = { "binary.xlsb": "xlsb", "binary-renamed.xlsx": "xlsb", "encrypted.xlsx": "encrypted", "legacy.xls": "xls", "legacy-renamed.xlsx": "xls" };
for (const name of excelFiles()) {
  const read = await readAll(path.join(EXCEL_DIR, name));
  const want = OUTCOMES[name] ?? "ok";
  expect((read.problem ?? "ok") === want, `excel/${name}: read as ${read.problem ?? "ok"} (want ${want})`);
}
for (const sample of SAMPLES) {
  const read = await readAll(path.join(SAMPLES_DIR, ...sample.file.split("/")));
  expect((read.problem ?? "ok") === sample.outcome, `samples/${sample.file}: read as ${read.problem ?? "ok"} ${read.detail ?? ""} (want ${sample.outcome})`);
  if (read.problem || !sample.expect) continue;
  if (sample.expect.sheets) expect(read.book.sheets.map((each) => each.name).join("|") === sample.expect.sheets.join("|"), `samples/${sample.file}: sheets ${read.book.sheets.map((each) => each.name)}`);
  for (const [where, text] of Object.entries(sample.expect.cells ?? {})) {
    const [sheetName, address] = where.split("!");
    const sheet = read.sheets.find((each) => each.name === sheetName);
    const place = addressOf(address);
    const cell = sheet?.store?.cell(place.row, place.col);
    const answer = cell ? read.display.show(cell) : null;
    const shown = answer?.state === "uncalculated" ? "(not calculated)" : answer?.text ?? null;
    expect(shown === text, `samples/${sample.file}!${where}: shows ${JSON.stringify(shown)} (want ${JSON.stringify(text)})`);
  }
}

// ---------- A5: formulas without a result ----------
async function cellsOf(sample, sheetName = "Sheet1") {
  const read = await readAll(path.join(SAMPLES_DIR, sample));
  const sheet = read.sheets.find((each) => each.name === sheetName);
  const out = new Map();
  sheet.store.each(0, 1048575, (cell) => out.set(`${lettersOf(cell.col)}${cell.row + 1}`, { cell, shown: read.display.show(cell) }));
  return { read, cells: out };
}
for (const sample of ["formulas-openpyxl.xlsx", "formulas-xlsxwriter.xlsx"]) {
  const { read, cells } = await cellsOf(sample);
  expect(read.book.fullCalc === true, `${sample}: fullCalcOnLoad read`);
  const formulas = [...cells.values()].filter(({ cell }) => cell.formula);
  expect(formulas.length > 0 && formulas.every(({ shown }) => shown.state === "uncalculated" && shown.text === ""), `${sample}: every formula cell uncalculated (${formulas.map(({ shown }) => JSON.stringify(shown))})`);
  if (sample === "formulas-xlsxwriter.xlsx") expect(formulas.every(({ shown }) => shown.stored === "0"), `${sample}: the cell bar has the file's 0 (${formulas.map(({ shown }) => shown.stored)})`);
  const plain = [...cells.values()].filter(({ cell }) => !cell.formula);
  expect(plain.every(({ shown }) => shown.state === null), `${sample}: a cell without a formula is shown as it is`);
}
{
  const { read, cells } = await cellsOf("formulas-no-cache.xlsx");
  expect(read.book.fullCalc === false, "formulas-no-cache: no fullCalcOnLoad");
  const formulas = [...cells.values()].filter(({ cell }) => cell.formula);
  const none = formulas.filter(({ cell }) => cell.kind === KIND.NONE);
  expect(none.length > 0 && none.every(({ shown }) => shown.state === "uncalculated" && shown.text === "" && shown.stored === null), "formulas-no-cache: a formula with no <v> is uncalculated, nothing stored");
  expect(formulas.some(({ cell, shown }) => cell.kind !== KIND.NONE && shown.state === null && shown.text !== ""), "formulas-no-cache: a formula with its result shows it");
}
{
  const { cells } = await cellsOf("shared-and-array-formulas.xlsx");
  const c2 = cells.get("C2").cell.formula;
  const c3 = cells.get("C3").cell.formula;
  const e2 = cells.get("E2").cell.formula;
  expect(c2?.type === "shared" && c2.text === "A2*2" && c2.ref === "C2:C4", `shared formula's anchor: ${JSON.stringify(c2)}`);
  expect(c3?.type === "child" && c3.anchor?.row === 1 && c3.anchor?.col === 2, `shared formula's child points at C2: ${JSON.stringify(c3)}`);
  expect(e2?.type === "array" && e2.ref === "E2:E3" && e2.text === "A2:A3*10", `array formula: ${JSON.stringify(e2)}`);
  const e3 = cells.get("E3");
  expect(e3.cell.formula?.type === "part" && e3.cell.formula.anchor?.row === 1 && e3.cell.formula.anchor?.col === 4 && e3.shown.text === "20", `a cell of an array formula's range: its value, the array's: ${JSON.stringify(e3.cell.formula)}`);
  // the same workbook with its arrays' results taken away, and one that asks for them again: every cell of the range is not calculated
  const range = (inner, more = "") => `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${more}<sheetData>${inner}</sheetData></worksheet>`;
  const read = async (xml, book = {}) => {
    const store = createSheetStore();
    const reader = createSheetReader({ limits: LIMITS, onBatch: (batch) => store.add(batch) });
    const xmlReader = createXmlReader(reader.handler);
    xmlReader.write(new TextEncoder().encode(xml));
    xmlReader.end();
    const meta = reader.finish();
    store.finish(meta);
    const display = createDisplay({ date1904: false, fullCalc: false, styles: { formats: [], xfs: [] }, strings: null, ...book }, { lang: "zh" });
    return { store, meta, shown: (row, col) => (store.cell(row, col) ? display.show(store.cell(row, col)) : null) };
  };
  const bare = await read(range('<row r="2"><c r="B2" cm="1"><f t="array" ref="B2:C3">A1:B2</f></c><c r="C2" s="1"/><c r="D2" s="1"/></row><row r="3"><c r="B3"/><c r="C3"><v></v></c><c r="E3" t="str"><f>CHAR(13)</f><v>_x000D_</v></c></row><row r="4"><c r="B4" s="1"/></row>'));
  expect([[1, 1], [1, 2], [2, 1], [2, 2]].every(([row, col]) => bare.shown(row, col)?.state === "uncalculated"), "an array's cells with no result: not calculated, every one");
  expect(bare.shown(1, 3) === null && bare.shown(3, 1) === null, "a cell beside an array's range is not of it");
  expect(bare.store.cell(1, 1).formula.dynamic === true && bare.store.cell(2, 4).text === "\r", "a dynamic array is said; a formula's text result with Excel's escapes read");
  const again = await read(range('<row r="1"><c r="A1"><f t="array" ref="A1:A2">{1;2}</f><v>0</v></c></row><row r="2"><c r="A2"><v>0</v></c></row>'), { fullCalc: true });
  expect(again.shown(1, 0)?.state === "uncalculated" && again.shown(1, 0)?.stored === "0", "an array's other cells in a workbook that asks for its formulas again: not calculated");
}
{
  const { cells } = await cellsOf("shared-string-past-the-table.xlsx");
  expect(["B1", "C1", "D1"].every((at) => cells.get(at)?.shown.text === "⋯" && cells.get(at).shown.state === "missing"), `a shared string not in the table: a placeholder (${["B1", "C1", "D1"].map((at) => JSON.stringify(cells.get(at)?.shown))})`);
}
{
  const { read, cells } = await cellsOf("unordered-rows.xlsx");
  const sheet = read.sheets[0];
  expect(sheet.meta.unordered === true && [...cells.keys()].join() === "A1,C1,B2,A3", `rows out of order put in order: ${[...cells.keys()]}`);
}
{
  const { read } = await cellsOf("sparse-corners.xlsx");
  const sheet = read.sheets[0];
  expect(sheet.store.extent.rows === 1048576 && sheet.store.extent.cols === 16384 && sheet.store.count === 2 && sheet.store.bytes < 4096, `sparse: two cells, extent to XFD1048576, ${sheet.store.bytes} bytes held`);
}
{
  const read = await readAll(path.join(SAMPLES_DIR, "views-and-columns.xlsx"));
  const [frozen, split] = read.sheets;
  expect(frozen.store.extent.rows === 5 && frozen.store.extent.cols === 3, `a row with a style only and a column style to the end are no extent (${JSON.stringify(frozen.store.extent)})`);
  expect(split.head.frozen === null, "a pane only split is not frozen");
  const tail = frozen.head.cols.find((col) => col.min === 4);
  expect(tail?.max === 16383 && tail.hidden === false, "the column style to the sheet's end is one entry");
}
{
  const read = await readAll(path.join(SAMPLES_DIR, "chart-and-dialog-sheets.xlsx"));
  expect(read.sheets.map((each) => each.kind).join() === "worksheet,chartsheet,dialogsheet", `a chart sheet and a dialog sheet are not worksheets: ${read.sheets.map((each) => each.kind)}`);
}

// ---------- A6: nothing runs, nothing is followed, nothing is written, nothing is asked of the network ----------
{
  const writes = [];
  const touched = [];
  const names = ["writeFileSync", "writeFile", "appendFileSync", "appendFile", "createWriteStream", "mkdirSync", "rmSync", "renameSync", "unlinkSync", "copyFileSync"];
  const saved = new Map(names.map((name) => [name, fs[name]]));
  const savedPromises = new Map(["writeFile", "appendFile", "mkdir", "rm", "rename", "unlink", "copyFile", "open"].map((name) => [name, fs.promises[name]]));
  const savedConnect = net.Socket.prototype.connect;
  const savedOpen = fs.openSync;
  for (const name of names) fs[name] = (...args) => (writes.push(`${name} ${args[0]}`), saved.get(name)(...args));
  for (const [name, original] of savedPromises) if (name !== "open") fs.promises[name] = (...args) => (writes.push(`promises.${name} ${args[0]}`), original(...args));
  fs.openSync = (file, flags = "r", ...rest) => {
    if (!/^r\+?$|^rs\+?$/.test(String(flags))) writes.push(`openSync ${file} ${flags}`);
    return savedOpen(file, flags, ...rest);
  };
  net.Socket.prototype.connect = function (...args) {
    touched.push(JSON.stringify(args[0]));
    throw new Error("a workbook's read asked the network");
  };
  let macro;
  let links;
  try {
    macro = await readAll(path.join(SAMPLES_DIR, "macro-stub.xlsm"));
    links = await readAll(path.join(SAMPLES_DIR, "external-links.xlsx"));
    await readAll(path.join(EXCEL_DIR, "macro.xlsm"));
    await readAll(path.join(EXCEL_DIR, "formulas.xlsx"));
  } finally {
    for (const [name, original] of saved) fs[name] = original;
    for (const [name, original] of savedPromises) fs.promises[name] = original;
    fs.openSync = savedOpen;
    net.Socket.prototype.connect = savedConnect;
  }
  expect(!macro.problem && macro.book.sheets.length === 1, "macro-stub: read");
  expect(macro.parts.length > 0 && !macro.parts.some((part) => /vbaProject/i.test(part)), `macro-stub: vbaProject.bin never read (${macro.parts})`);
  expect(!links.problem && links.sheets[0].store.cell(0, 0) && links.display.show(links.sheets[0].store.cell(0, 0)).text === "42", "external links: the cached value shown");
  expect(!links.parts.some((part) => /externalLinks|connections/i.test(part)), `external links: no external link or connection part read (${links.parts})`);
  expect(writes.length === 0, `a workbook's read wrote: ${writes.slice(0, 5)}`);
  expect(touched.length === 0, `a workbook's read asked the network: ${touched.slice(0, 5)}`);
}

assert.deepEqual(problems, [], problems.join("\n"));
console.log(`Checked the Excel reader against Excel's answers: ${tally.books} workbooks, ${tally.sheets} sheets, ${tally.cells} cells shown as Excel shows them (${tally.known} as the answers' known differences say), ${tally.formulas} formulas' texts, the sheets' names, order, states and the active one, the merged areas, hidden rows and columns and frozen panes (A1–A4); every file of the corpus read as its outcome says (E1), the cells its samples are made with; formulas without a result and a workbook that asks for them again shown as not calculated, the file's value kept for the cell bar, shared and array formulas, a shared string past the table, rows out of order, a sparse sheet, a style-only row and column, chart and dialog sheets (A5); the VBA project, external links and connections never opened, nothing written, nothing asked of the network (A6).`);
