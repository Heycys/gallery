import { removedAtExit } from "./workspace-env.mjs";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createDisplay } from "../../src/formats/xlsx/display.mjs";
import { FORMULA_DROPPED, KIND, LIMITS, createSheetStore, limitsOf } from "../../src/formats/xlsx/index.mjs";
import { runSheet, sheetPoolFacts, sheetPoolWorkers, stopSheetPool, trimSheetPool } from "../../src/server/sheet-pool.mjs";
import { SAMPLES_DIR } from "../fixtures/xlsx/index.mjs";
import { book, inl, num, row, ws } from "../fixtures/xlsx/book.mjs";
import { columnName, writeBomb, writeGrid } from "../fixtures/xlsx/generate.mjs";
import { zipBuffer } from "../fixtures/xlsx/zipwrite.mjs";

// A workbook read within its limits (docs/folders.md "Excel workbooks"; D2, D3, D4 of the xlsx-view work), through the pool of
// workers the server reads them in (src/server/sheet-pool.mjs, sheet-worker.mjs): each limit made small enough to reach (as
// GALLERY_SHEET_* may make them), what was read before it standing and why said (the cells, the shared strings, the formulas, the
// merged areas, the inflated bytes, the time); a part that inflates past the size it declares refused as a damaged file, and two
// cells at a sheet's opposite corners held as two cells; a read cancelled while it runs and while it waits, what waits taken in the
// order a page needs it (a catalog, the newest sheet, a hash); a worker that dies or does not answer in time ended and another
// started, the cells it had handed over kept; the thread that asks never held.

const directory = removedAtExit(fs.mkdtempSync(path.join(os.tmpdir(), "xlsx-limits-")));
const grid = path.join(directory, "grid.xlsx");
await writeGrid(grid, { rows: 20_000, cols: 12 });
const sample = (name) => path.join(SAMPLES_DIR, name);
const SHEET1 = "xl/worksheets/sheet1.xml";

/** A sheet read through the pool into a store: { store, head, answer, events }. */
function readSheetOf(file, { part = SHEET1, limits = LIMITS, key = file, onBatch = () => {}, ...options } = {}) {
  const store = createSheetStore();
  const out = { store, head: null, events: 0, batches: 0 };
  const job = runSheet("sheet", { file, part }, {
    key,
    limits,
    onEvent: (event, data) => {
      out.events += 1;
      if (event === "head") out.head = data;
      else if (event === "batch") {
        out.batches += 1;
        store.add(data);
        onBatch(data, job);
      }
    },
    ...options,
  });
  const done = job.done.then((answer) => {
    if (answer.result?.ok) store.finish(answer.result.meta);
    return { ...out, answer };
  });
  return Object.assign(done, { job });
}
const bookOf = async (file, limits = LIMITS) => (await runSheet("book", { file }, { key: file, limits }).done).result;

// ---------- the limits' names ----------
assert.equal(LIMITS.FILE_MOST, 200 * 1024 * 1024);
assert.deepEqual([LIMITS.INFLATE_MOST, LIMITS.CELLS_MOST, LIMITS.STRINGS_BYTES, LIMITS.STRINGS_COUNT, LIMITS.FORMULAS_MOST, LIMITS.SHEET_TIME, LIMITS.BOOK_TIME, LIMITS.HEAP_OLD, LIMITS.HEAP_YOUNG, LIMITS.HELD_BYTES, LIMITS.IDLE, LIMITS.WORKERS, LIMITS.BATCH_CELLS, LIMITS.BATCH_MS], [2 ** 31, 12 * 1_048_576, 256 * 1024 * 1024, 8_000_000, 64 * 1024 * 1024, 30_000, 20_000, 512, 64, 384 * 1024 * 1024, 300_000, 2, 65_536, 100], "the limits as decided");
{
  const small = limitsOf({ GALLERY_SHEET_CELLS_MOST: "500", GALLERY_SHEET_TIME: "10", GALLERY_SHEET_BYTES: "1024", GALLERY_SHEET_TEXTS_MOST: "2048", GALLERY_SHEET_FILE_MOST: String(2 ** 40), GALLERY_SHEET_STRINGS_BYTES: "nonsense", GALLERY_SHEET_WORKERS: "" });
  assert.deepEqual([small.CELLS_MOST, small.SHEET_TIME, small.HELD_BYTES, small.FILE_MOST, small.STRINGS_BYTES, small.WORKERS], [500, 10, 1024, LIMITS.FILE_MOST, LIMITS.STRINGS_BYTES, LIMITS.WORKERS], "made smaller by the environment, never larger, nothing of a value that is no number");
  // one sheet is never held past what the server's thread holds of every workbook together: its cells with their texts, formulas
  // and hidden rows to BYTES_MOST, its merged areas (16 bytes each) and the index of rows out of order (10 bytes a cell) besides
  assert.equal(LIMITS.BYTES_MOST, 288 * 1024 * 1024, "a sheet's bytes as decided");
  assert.ok(LIMITS.BYTES_MOST + LIMITS.MERGES_MOST * 16 + LIMITS.UNORDERED_MOST * 10 < LIMITS.HELD_BYTES, `a sheet at its limits (${LIMITS.BYTES_MOST} + ${LIMITS.MERGES_MOST * 16} + ${LIMITS.UNORDERED_MOST * 10}) within HELD_BYTES (${LIMITS.HELD_BYTES})`);
  assert.equal(small.BYTES_MOST, 768, "a smaller budget held, a sheet's bytes three quarters of it");
  assert.equal(limitsOf({ GALLERY_SHEET_BYTES_MOST: "5000" }).BYTES_MOST, 5000);
}

// ---------- the whole, within the limits ----------
const whole = await readSheetOf(grid);
assert.equal(whole.answer.result?.ok, true, JSON.stringify(whole.answer));
assert.equal(whole.store.count, 20_000 * 12, "every cell of a sheet within its limits");
assert.equal(whole.store.degraded, null);
assert.equal(whole.batches >= 3 && whole.head?.dimension === "A1:L20000", true, `handed over in batches (${whole.batches}), the head first`);

// ---------- D4: each limit reached, what was read stands ----------
{
  const cells = await readSheetOf(grid, { limits: limitsOf({ GALLERY_SHEET_CELLS_MOST: "5000" }) });
  assert.equal(cells.answer.result?.ok, true);
  assert.equal(cells.store.degraded?.reason, "cells");
  assert.ok(cells.store.count >= 5000 && cells.store.count < 5000 + 12, `the cells kept: ${cells.store.count}`);
  assert.equal(cells.store.extent.rows, Math.ceil(cells.store.count / 12), "whole rows");
  const merges = await readSheetOf(sample("many-merges.xlsx"), { limits: limitsOf({ GALLERY_SHEET_CELLS_MOST: "100" }) });
  assert.equal(merges.store.degraded?.reason, "cells");
  assert.equal(merges.store.merges(0, 9999, 0, 16383).length, 5000, "past the cells' limit the sheet is read on to its merged areas");
  const few = await readSheetOf(sample("many-merges.xlsx"), { limits: limitsOf({ GALLERY_SHEET_MERGES_MOST: "1000" }) });
  assert.equal(few.store.degraded?.reason, "merges");
  assert.equal(few.store.merges(0, 9999, 0, 16383).length, 1000);
  assert.equal(few.store.count, 5000, "every cell still");
}
{
  // the bytes of one sheet, its cells, their texts and formulas counted together: a sheet of texts written in its cells (as an
  // exporter that streams writes them), past neither the cells' limit nor the texts', stops at its bytes, at a row's start
  const exported = path.join(directory, "exported.xlsx");
  const said = (at, col) => `客户${String(at).padStart(8, "0")}-${col}-abcdefg`;
  fs.writeFileSync(exported, zipBuffer(book({ sheets: [{ name: "Sheet1", xml: ws(Array.from({ length: 4000 }, (_, at) => row(at + 1, Array.from({ length: 12 }, (_, col) => inl(`${columnName(col + 1)}${at + 1}`, said(at, col))))).join("")) }] })));
  const most = 1 << 20;
  const read = await readSheetOf(exported, { limits: limitsOf({ GALLERY_SHEET_BYTES_MOST: String(most) }) });
  assert.equal(read.answer.result?.ok, true, JSON.stringify(read.answer));
  assert.ok(read.store.bytes <= most, `the sheet held in ${read.store.bytes} bytes, ${most} at most`);
  assert.equal(read.store.degraded?.reason, "cells");
  assert.ok(read.store.count % 12 === 0 && read.store.bytes > most - 12 * 64, `whole rows, up to the limit (${read.store.count} cells in ${read.store.bytes} bytes)`);
  assert.deepEqual([read.store.degraded.rows, read.store.extent.rows], [read.store.count / 12, read.store.count / 12], "the rows read said");
  assert.equal(read.store.cell(read.store.count / 12 - 1, 11)?.text, said(read.store.count / 12 - 1, 11));
  // … and the budget of every workbook made smaller makes a sheet's smaller with it
  const held = await readSheetOf(exported, { limits: limitsOf({ GALLERY_SHEET_BYTES: String(most) }) });
  assert.ok(held.store.degraded?.reason === "cells" && held.store.bytes <= (most * 3) / 4, `within three quarters of what is held (${held.store.bytes})`);
  // a grid of numbers, a formula and a text a row: its formulas counted too
  const formulas = await readSheetOf(grid, { limits: limitsOf({ GALLERY_SHEET_BYTES_MOST: String(most) }) });
  assert.ok(formulas.store.degraded?.reason === "cells" && formulas.store.bytes <= most && formulas.store.count % 12 === 0, `the grid held in ${formulas.store.bytes} bytes`);
  // a row larger than every row before it is cut where it reaches the limit: still never past it
  const wide = path.join(directory, "wide-texts.xlsx");
  const block = "字".repeat(1 << 16);
  fs.writeFileSync(wide, zipBuffer(book({ sheets: [{ name: "Sheet1", xml: ws(row(1, [num("A1", 1), inl("B1", "b")]) + row(2, Array.from({ length: 40 }, (_, at) => inl(`${columnName(at + 1)}2`, block))) + row(3, [num("A3", 3)])) }] })));
  const cut = await readSheetOf(wide, { limits: limitsOf({ GALLERY_SHEET_BYTES_MOST: String(most) }) });
  assert.ok(cut.store.bytes <= most && cut.store.count > 2 && cut.store.cell(2, 0) === null, `a wide row held to the limit (${cut.store.count} cells in ${cut.store.bytes} bytes)`);
  assert.deepEqual([cut.store.degraded?.reason, cut.store.cell(0, 1)?.text], ["cells", "b"]);
  // hidden rows are held too
  const hidden = path.join(directory, "hidden-only.xlsx");
  fs.writeFileSync(hidden, zipBuffer(book({ sheets: [{ name: "Sheet1", xml: ws(row(1, [num("A1", 1)]) + Array.from({ length: 5000 }, (_, at) => `<row r="${at + 2}" hidden="1"/>`).join("")) }] })));
  const rows = await readSheetOf(hidden, { limits: limitsOf({ GALLERY_SHEET_BYTES_MOST: "4096" }) });
  assert.ok(rows.store.bytes <= 4096 && rows.store.hiddenRows().length > 900, `hidden rows held to the limit (${rows.store.hiddenRows().length} in ${rows.store.bytes} bytes)`);
}
{
  // the texts of the cells themselves (inline strings): the same
  const texts = await readSheetOf(sample("many-merges.xlsx"), { limits: limitsOf({ GALLERY_SHEET_TEXTS_MOST: "1000" }) });
  assert.equal(texts.store.degraded?.reason, "texts");
  assert.ok(texts.store.count > 0 && texts.store.count < 5000, `the texts kept: ${texts.store.count} cells`);
  // … looked at a cell at a time: a row of megabytes of text a cell never comes over whole
  const heavy = path.join(directory, "heavy.xlsx");
  const megabyte = "a".repeat(1 << 20);
  fs.writeFileSync(heavy, zipBuffer(book({ sheets: [{ name: "Sheet1", xml: ws(row(1, Array.from({ length: 40 }, (_, at) => inl(`${columnName(at + 1)}1`, megabyte))) + row(2, [num("A2", 7)])) }] })));
  let most = 0;
  const weighed = await readSheetOf(heavy, { limits: limitsOf({ GALLERY_SHEET_TEXTS_MOST: String(4 << 20) }), onBatch: (batch) => (most = Math.max(most, batch.texts.bytes.length)) });
  assert.deepEqual([weighed.store.degraded, weighed.store.count, most], [{ reason: "texts", rows: 1 }, 4, 4 << 20], "the texts of one row held to the limit");
  assert.equal(weighed.store.bytes < (4 << 20) + 4096, true);
  let cut = 0;
  weighed.store.each(0, 0, (cell) => (cut += cell.text.length), { most: 100 });
  assert.equal(cut, 400, "a window reads no more of a text than it asks for");
  // rows written out of order are put in order on this thread: past a limit they are not kept
  const xml = (rows) => zipBuffer(book({ sheets: [{ name: "Sheet1", xml: ws(rows.map((at) => row(at, [num(`A${at}`, at)])).join("")) }] }));
  const scattered = path.join(directory, "scattered.xlsx");
  fs.writeFileSync(scattered, xml([5, 1, 4, 2, 3, 6]));
  const ordered = await readSheetOf(scattered);
  assert.equal(ordered.store.ordered, true);
  const raw = createSheetStore();
  await runSheet("sheet", { file: scattered, part: SHEET1 }, { key: scattered, onEvent: (event, data) => event === "batch" && raw.add(data) }).done;
  assert.equal(raw.ordered, false, "not yet put in order: no window of it is right");
  const seen = [];
  ordered.store.each(0, 10, (cell) => seen.push(cell.num));
  assert.deepEqual(seen, [1, 2, 3, 4, 5, 6], "put in order");
  const late = path.join(directory, "late.xlsx");
  fs.writeFileSync(late, xml([1, 2, 3, 4, 2, 5]));
  const stopped = await readSheetOf(late, { limits: limitsOf({ GALLERY_SHEET_UNORDERED_MOST: "3" }) });
  assert.deepEqual([stopped.store.degraded?.reason, stopped.store.count, stopped.store.ordered], ["order", 4, true], "a row going back past the limit stops the sheet there");
  // a row with more cells than a sheet has columns (the same ones again): a batch is never written past its end
  const wide = path.join(directory, "wide.xlsx");
  fs.writeFileSync(wide, zipBuffer(book({ sheets: [{ name: "Sheet1", xml: ws(row(1, Array.from({ length: 100_000 }, (_, at) => num(`${at % 2 ? "A" : "B"}1`, at))) + row(2, [num("A2", 7)])) }] })));
  const twice = await readSheetOf(wide);
  assert.deepEqual([twice.store.count, twice.store.cell(1, 0)?.num], [3, 7], "each place once, the next row right");
  // rows inside rows and cells in no row (no workbook's, but XML): a batch is never written past its end either
  const nested = path.join(directory, "nested.xlsx");
  const cells = (value, count = 10_000) => `<c><v>${value}</v></c>`.repeat(count);
  fs.writeFileSync(nested, zipBuffer(book({ sheets: [{ name: "Sheet1", xml: ws(Array.from({ length: 12 }, (_, at) => `<row r="${at + 1}">${cells(at)}`).join("") + "</row>".repeat(12) + cells(99, 100_000) + row(13, [num("A13", 13)])) }] })));
  const inside = await readSheetOf(nested);
  assert.deepEqual([inside.store.count, inside.store.cell(11, 9_999)?.num, inside.store.cell(0, 5)?.num, inside.store.cell(12, 0)?.num], [120_001, 11, 0, 13], "each row's cells its own, the cells in no row left out");
}
{
  // hidden rows without a cell, more than a batch of them, between rows of cells and after the last: every cell is still found
  const hidden = path.join(directory, "hidden.xlsx");
  const none = (from, to) => Array.from({ length: to - from + 1 }, (_, at) => `<row r="${from + at}" hidden="1"/>`).join("");
  fs.writeFileSync(hidden, zipBuffer(book({ sheets: [{ name: "Sheet1", xml: ws(row(1, [num("A1", 1)]) + row(5, [num("A5", 5)]) + none(6, 3005) + row(3006, [num("A3006", 9)]) + none(3007, 6006)) }] })));
  const read = await readSheetOf(hidden, { limits: limitsOf({ GALLERY_SHEET_BATCH_CELLS: "1000" }) });
  const found = [];
  read.store.each(0, 10_000, (cell) => found.push([cell.row, cell.num]));
  assert.deepEqual(found, [[0, 1], [4, 5], [3005, 9]], "the cells around batches of hidden rows alone");
  assert.deepEqual([0, 4, 5, 3005, 6000].map((at) => read.store.cell(at, 0)?.num ?? null), [1, 5, null, 9, null]);
  assert.deepEqual([read.store.hiddenRows().length, read.store.hiddenRows()[0], read.store.hiddenRows().at(-1), read.store.extent.rows, read.answer.result.meta.unordered], [6000, 5, 6005, 3006, false], "the hidden rows");
  fs.writeFileSync(hidden, zipBuffer(book({ sheets: [{ name: "Sheet1", xml: ws(row(1, [num("A1", 1)]) + none(2, 3) + none(3, 4)) }] })));
  assert.deepEqual([...(await readSheetOf(hidden)).store.hiddenRows()], [1, 2, 3], "a row written twice is hidden once");
}
{
  // a value of blanks alone is no value: never a 0, a FALSE
  const blank = path.join(directory, "blank.xlsx");
  fs.writeFileSync(blank, zipBuffer(book({ sheets: [{ name: "Sheet1", xml: ws(row(1, ['<c r="A1"><v> </v></c>', '<c r="B1"><f>1+1</f><v>\n</v></c>', '<c r="C1" t="b"><f>TRUE</f><v> </v></c>', '<c r="D1" t="str"><f>" "</f><v xml:space="preserve"> </v></c>'])) }] })));
  const read = await readSheetOf(blank);
  assert.deepEqual([0, 1, 2, 3].map((at) => read.store.cell(0, at)?.kind ?? null), [null, KIND.NONE, KIND.NONE, KIND.TEXT]);
}
{
  // a formula past the limit keeps its result, not its text
  const formulas = await readSheetOf(grid, { limits: limitsOf({ GALLERY_SHEET_FORMULAS_MOST: "200" }) });
  let kept = 0;
  let dropped = 0;
  formulas.store.each(0, 20_000, (cell) => {
    if (cell.formula?.type === "dropped") {
      dropped += 1;
      assert.ok(cell.kind !== 7, "a dropped formula's cell has its result");
    } else if (cell.formula) kept += 1;
  });
  assert.ok(kept > 0 && dropped > 0 && formulas.answer.result.meta.dropped === dropped, `formulas kept ${kept}, dropped ${dropped}`);
  assert.equal(FORMULA_DROPPED, 0xffffffff);
}
{
  // the shared strings past their limit: the workbook opens, a cell of a string not read shows a placeholder and says it was not read
  const book = await bookOf(grid, limitsOf({ GALLERY_SHEET_STRINGS_COUNT: "10" }));
  assert.equal(book.ok, true);
  assert.equal(book.book.strings.truncated, true);
  assert.equal(book.book.strings.count, 10);
  const display = createDisplay(book.book, {});
  const read = await readSheetOf(grid, { limits: limitsOf({ GALLERY_SHEET_CELLS_MOST: "2000" }) });
  const states = new Set();
  read.store.each(0, 2000, (cell) => {
    if (cell.kind === 2) states.add(display.show(cell).state);
  });
  assert.deepEqual([...states].sort(), [null, "unread"].sort(), `the strings read shown, the others said not to be (${[...states]})`);
}
{
  // the inflated bytes of one read (the sheet's XML is larger than the 300 KB allowed)
  const inflated = await readSheetOf(grid, { limits: limitsOf({ GALLERY_SHEET_INFLATE_MOST: "300000" }) });
  assert.equal(inflated.answer.result?.ok, true, JSON.stringify(inflated.answer));
  assert.equal(inflated.store.degraded?.reason, "inflate");
  assert.ok(inflated.store.count > 0 && inflated.store.count < whole.store.count, `what was read stands (${inflated.store.count} cells)`);
  const book = await bookOf(grid, limitsOf({ GALLERY_SHEET_INFLATE_MOST: "20000" }));
  assert.equal(book.ok === true ? book.book.strings.truncated : book.problem, book.ok ? true : "complex", "a catalog past it: its strings cut, or the workbook too complex to read");
}
{
  // the time: the worker stops at its deadline by itself and says so, and runs on
  const started = sheetPoolFacts().started;
  const timed = await readSheetOf(grid, { limits: limitsOf({ GALLERY_SHEET_TIME: "1" }) });
  assert.equal(timed.answer.result?.ok, true, JSON.stringify(timed.answer));
  assert.equal(timed.store.degraded?.reason, "time");
  assert.ok(timed.store.count < whole.store.count);
  assert.equal(sheetPoolFacts().started, started, "the same worker");
  const book = await bookOf(grid, limitsOf({ GALLERY_SHEET_BOOK_TIME: "1" }));
  assert.equal(book.problem, "complex", "a catalog past its time: a workbook too complex to read");
}

// ---------- D3: a part that inflates past the size it declares ----------
{
  const bomb = path.join(directory, "bomb.xlsx");
  writeBomb(bomb, { mib: 64 });
  const before = process.memoryUsage().arrayBuffers;
  const read = await readSheetOf(bomb);
  assert.equal(read.answer.result?.problem, "corrupt", `a bomb: ${JSON.stringify(read.answer)}`);
  assert.equal(read.store.count, 0);
  assert.ok(process.memoryUsage().arrayBuffers - before < 32 * 1024 * 1024, "never held");
  const liar = await readSheetOf(sample("zip-liar.xlsx"));
  assert.equal(liar.answer.result?.problem, "corrupt");
}

// ---------- D2: two cells at the opposite corners ----------
{
  const sparse = await readSheetOf(sample("sparse-corners.xlsx"));
  assert.deepEqual([sparse.store.count, sparse.store.extent], [2, { rows: 1048576, cols: 16384 }]);
  assert.ok(sparse.store.bytes < 4096, `two cells held in ${sparse.store.bytes} bytes`);
}

// ---------- cancelled while it runs, and while it waits ----------
{
  const before = sheetPoolFacts();
  const read = readSheetOf(grid, { key: "running", onBatch: (_, job) => job.cancel() });
  const answer = await read;
  assert.deepEqual(answer.answer, { cancelled: true }, "a running read cancelled");
  assert.ok(answer.batches >= 1 && answer.store.count < whole.store.count, "it stopped part way");
  const facts = sheetPoolFacts();
  assert.equal(facts.cancelled, before.cancelled + 1);
  assert.equal(facts.started, before.started, "the worker goes on to the next job");
  const again = await readSheetOf(sample("sparse-corners.xlsx"), { key: "running" });
  assert.equal(again.answer.result?.ok, true);
}
{
  // what waits for one workbook, in the order a page needs it: the catalog, the sheet asked last, the sheet before it, the hash
  const order = [];
  const ask = (type, name, payload) => runSheet(type, payload, { key: "one" }).done.then((answer) => order.push(answer.cancelled ? `${name} cancelled` : name));
  const first = ask("sheet", "first", { file: grid, part: SHEET1 });
  const hash = ask("hash", "hash", { file: grid });
  const older = ask("sheet", "older", { file: sample("sparse-corners.xlsx"), part: SHEET1 });
  const newer = ask("sheet", "newer", { file: sample("sparse-corners.xlsx"), part: SHEET1 });
  const waiting = runSheet("sheet", { file: sample("sparse-corners.xlsx"), part: SHEET1 }, { key: "one" });
  const dropped = waiting.done.then((answer) => order.push(answer.cancelled ? "dropped cancelled" : "dropped"));
  const book = ask("book", "book", { file: grid });
  waiting.cancel();
  await Promise.all([first, hash, older, newer, dropped, book]);
  assert.deepEqual(order, ["dropped cancelled", "first", "book", "newer", "older", "hash"], `the order: ${order}`);
}

// ---------- a worker that dies, a worker that does not answer ----------
{
  const before = sheetPoolFacts();
  let killed = false;
  const read = await readSheetOf(grid, {
    key: "dies",
    onBatch: () => {
      if (killed) return;
      killed = true;
      for (const worker of sheetPoolWorkers()) void worker.terminate(); // as a crash ends one
    },
  });
  assert.ok(read.answer.failed, `the job answered: ${JSON.stringify(read.answer)}`);
  assert.ok(read.store.count > 0 && read.store.cell(0, 0) !== null, `the cells handed over before it died stand (${read.store.count})`);
  assert.equal(sheetPoolFacts().failed, before.failed + 1);
  const next = await readSheetOf(grid, { key: "dies" });
  assert.equal(next.store.count, whole.store.count, "the next read starts another worker");
}
{
  // not answered by its time and the grace: the worker ended (here before it even started its job)
  stopSheetPool();
  const before = sheetPoolFacts();
  const late = await readSheetOf(grid, { key: "late", limits: limitsOf({ GALLERY_SHEET_TIME: "1", GALLERY_SHEET_START_TIME: "1" }), grace: 0 });
  assert.deepEqual(late.answer, { timedOut: true });
  assert.equal(sheetPoolFacts().timedOut, before.timedOut + 1);
  assert.equal(sheetPoolWorkers().length, 0, "the worker ended");
}
{
  // a flag of the process a worker refuses: the worker started without the process's flags, never a throw
  process.execArgv.push("--expose-gc");
  const read = await readSheetOf(sample("sparse-corners.xlsx"), { key: "flags" });
  process.execArgv.pop();
  assert.equal(read.answer.result?.ok, true, JSON.stringify(read.answer));
}

// ---------- the file's hash, and a file changed while it was read ----------
{
  const hash = (await runSheet("hash", { file: grid }, { key: grid }).done).result;
  assert.equal(hash.sha256, crypto.createHash("sha256").update(fs.readFileSync(grid)).digest("hex"));
  const stat = fs.statSync(grid);
  const wrong = (await runSheet("sheet", { file: grid, part: SHEET1, expect: { size: stat.size + 1, mtimeMs: stat.mtimeMs } }, { key: grid }).done).result;
  assert.equal(wrong.problem, "changed", "a file that is not the one the catalog was read of");
  const right = (await runSheet("sheet", { file: grid, part: SHEET1, expect: { size: stat.size, mtimeMs: stat.mtimeMs } }, { key: grid, limits: limitsOf({ GALLERY_SHEET_CELLS_MOST: "100" }) }).done).result;
  assert.equal(right.ok, true);
  // written over as it is read: changed, not damaged
  const rewritten = path.join(directory, "rewritten.xlsx");
  fs.copyFileSync(grid, rewritten);
  const at = fs.statSync(rewritten);
  let wrote = false;
  const during = (await runSheet("sheet", { file: rewritten, part: SHEET1, expect: { size: at.size, mtimeMs: at.mtimeMs } }, {
    key: rewritten,
    onEvent: () => {
      if (wrote) return;
      wrote = true;
      fs.writeFileSync(rewritten, Buffer.alloc(at.size - 1));
    },
  }).done).result;
  assert.equal(during.problem, "changed", JSON.stringify(during));
}

// ---------- the thread that asks is never held ----------
{
  let ticks = 0;
  let longest = 0;
  let last = performance.now();
  const timer = setInterval(() => {
    const now = performance.now();
    longest = Math.max(longest, now - last);
    last = now;
    ticks += 1;
  }, 10);
  await readSheetOf(grid, { key: "ticks" });
  clearInterval(timer);
  assert.ok(ticks > 3, `the asking thread went on (${ticks} ticks, the longest ${Math.round(longest)} ms apart)`);
}

// ---------- the idle workers ended when the server lets a large workbook go ----------
{
  await readSheetOf(grid, { key: "trim-1" });
  assert.ok(sheetPoolFacts().workers >= 1, "a worker is alive and idle after its job");
  trimSheetPool();
  assert.equal(sheetPoolFacts().workers, 0, "trimSheetPool ended it");
  const next = await readSheetOf(grid, { key: "trim-2" });
  assert.equal(next.answer.result?.ok, true, "the next job starts another worker and reads");
  // a worker with a job is not ended: trimmed as the first batch comes, the read goes on to its end
  let trimmed = false;
  const running = await readSheetOf(grid, { key: "trim-3", onBatch: () => { if (!trimmed) { trimmed = true; trimSheetPool(); } } });
  assert.ok(trimmed && running.answer.result?.ok === true && running.store.count === whole.store.count, `a worker with a job kept (${running.store.count} of ${whole.store.count} cells)`);
  trimSheetPool();
  assert.equal(sheetPoolFacts().workers, 0, "the idle one then ended");
}

stopSheetPool();
assert.equal(sheetPoolFacts().workers, 0, "every worker ended");
console.log(`Checked a workbook read within its limits: the cells (${whole.store.count} of a grid, whole), a sheet's bytes (its cells, texts, formulas and hidden rows together, within what the server holds), shared strings, formulas, merged areas, inflated bytes and time each reached with what was read standing and the reason said; a bomb refused as a damaged file, never held; two cells at a sheet's corners two cells; a read cancelled while it runs and while it waits, the waiting ones in the order a page needs them; a worker that died or did not answer replaced, the cells it had handed over kept; the hash, a file changed since its catalog; the asking thread never held; the idle workers ended on the server's asking, one with a job kept.`);
