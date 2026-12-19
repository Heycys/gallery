import { removedAtExit } from "./workspace-env.mjs"; // (its temporary folder taken away however the test ends, but killed)
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { createDataDocs } from "../../src/server/folder-data.mjs";
import { decimalOf, decimalText, resultOf } from "../../src/server/folder-calc.mjs";
import { applySetting, createFolderTables, currentColumns, reconcileTable } from "../../src/server/folder-table.mjs";
import { createFolderRuntime } from "../../src/server/folder-runtime.mjs";
import { storeWriter } from "./fixtures/data-writes.mjs";

// The calculation row of a CSV's and a JSONL's table (src/server/folder-calc.mjs; docs/folders.md "The calculation row"):
// each kind of each column's kind, with a filter and a search; what a cell's edit, a row put in or taken out, a paste and
// rows appended move counted at once (the same as a read of it all, no read again); a least or a most taken away stale
// (a bound, gray) until the file is quiet (CALC_QUIET_MS), or asked for past CALC_AUTO_BYTES; 不同值 stopped at its most;
// a file past CALC_BYTES or CALC_ROWS read when asked (go); another filter halting a read, which goes on from its row
// later; a kind the column's kind has not refused by table.json's check and answered `unfit`; the route through a folder's
// runtime (the token, 404, 400). The 1 GB sum is folder-data-large.mjs's.

const temporary = removedAtExit(await fs.mkdtemp(path.join(os.tmpdir(), "gallery-folder-calc-")));
const TOKEN = "d".repeat(32);
const quiet = { warn() {}, info() {}, error() {} };
const later = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ---------- exact sums ----------
{
  assert.deepEqual(decimalOf(1234.5), { m: 12345n, s: 1 });
  assert.deepEqual(decimalOf(-0.25), { m: -25n, s: 2 });
  assert.deepEqual(decimalOf(1e21), { m: 1000000000000000000000n, s: 0 });
  assert.deepEqual(decimalOf(1.5e-7), { m: 15n, s: 8 });
  assert.deepEqual(decimalOf(12345678901234567890n), { m: 12345678901234567890n, s: 0 }, "a BigInt whole");
  assert.equal(decimalText({ m: 30n, s: 1 }), "3");
  assert.equal(decimalText({ m: -5n, s: 3 }), "-0.005");
  assert.equal(decimalText({ m: 0n, s: 2 }), "0");
  // 0.1 + 0.2 counted as the cells say them: 0.3, never 0.30000000000000004.
  const tally = { filled: 2, nums: 2, sum: { m: 3n, s: 1 }, min: 0.1, max: 0.2, minWords: "0.1", maxWords: "0.2", days: 0, unique: null, over: false };
  assert.deepEqual(resultOf(tally, "sum", 2), { kind: "sum", value: 0.3, exact: "0.3" });
  assert.deepEqual(resultOf(tally, "range", 2), { kind: "range", value: 0.1, exact: "0.1" });
  assert.deepEqual(resultOf(tally, "avg", 2), { kind: "avg", value: 0.15 });
  assert.deepEqual(resultOf(tally, "pctFilled", 4), { kind: "pctFilled", value: 0.5 });
  // A sum's and a range's places: the most digits past the point the column's numbers are written with (12.50 and 3: 2),
  // what the page says them with (a money column sums to 1,234.50); an average's and a least's have none.
  const places = new Array(13).fill(0);
  places[0] = 1;
  places[2] = 1;
  const money = { ...tally, places };
  assert.deepEqual(resultOf(money, "sum", 2), { kind: "sum", value: 0.3, exact: "0.3", places: 2 });
  assert.deepEqual(resultOf(money, "range", 2), { kind: "range", value: 0.1, exact: "0.1", places: 2 });
  assert.deepEqual(resultOf(money, "avg", 2), { kind: "avg", value: 0.15 });
  places[2] = 0;
  assert.deepEqual(resultOf(money, "sum", 2), { kind: "sum", value: 0.3, exact: "0.3" }, "the cell of two places counted out: none");
}

// ---------- table.json: a kind its column's kind counts ----------
{
  const CSV = { format: "csv", header: true };
  const named = (names) => currentColumns({ format: "csv", header: true, names, width: names.length });
  const kinds = { 名称: { type: "text" }, 金额: { type: "number" }, 日期: { type: "date", dateForm: "YYYY-MM-DD" } };
  const table = reconcileTable(null, { ...CSV, current: named(["名称", "金额", "日期"]), guess: (now) => structuredClone(kinds[now.match.name]) });
  const facts = { ...CSV, known: named(["名称", "金额", "日期"]) };
  const refused = (calc) => applySetting(table, { view: { calc } }, facts).refused;
  assert.equal(refused({ c1: "sum" }), "calc", "a text's sum refused");
  assert.equal(refused({ c2: "earliest" }), "calc", "a number's earliest refused");
  assert.equal(refused({ c3: "sum" }), "calc", "a date's sum refused");
  assert.equal(refused({ c2: "unique" }), "calc", "a number's 不同值: the database's kinds of a number (none)");
  assert.equal(refused({ c1: "unique", c2: "sum", c3: "latest" }), undefined);
  const chosen = applySetting(table, { view: { calc: { c1: "count", c2: "avg", c3: "earliest" } } }, facts).table;
  // A column's kind changed: what its foot counted that the new kind does not, taken off; a kind both count, kept.
  const retyped = applySetting(chosen, { column: "c2", set: { type: "text" } }, facts).table;
  assert.deepEqual(retyped.view.calc, { c1: "count", c3: "earliest" }, "a sum of words: none");
  const counted = applySetting(chosen, { column: "c3", set: { type: "text" } }, facts).table;
  assert.deepEqual(counted.view.calc, { c1: "count", c2: "avg" });
  const kept = applySetting(applySetting(chosen, { view: { calc: { c3: "count" } } }, facts).table, { column: "c3", set: { type: "text" } }, facts).table;
  assert.equal(kept.view.calc.c3, "count", "a count of any kind kept");
}

// ---------- a folder's data files, read by a data docs of the test's (its limits its own) ----------
let cases = 0;
async function folderOf(files, limits = {}) {
  const base = path.join(temporary, `case-${++cases}`);
  const root = path.join(base, "folder");
  for (const [name, data] of Object.entries(files)) {
    await fs.mkdir(path.dirname(path.join(root, name)), { recursive: true });
    await fs.writeFile(path.join(root, name), data);
  }
  const runtime = createFolderRuntime({ id: `fp-ca${String(cases).padStart(4, "0")}`, root, state: path.join(base, "state"), watch: false, token: TOKEN, logger: quiet });
  await runtime.ready;
  const store = runtime.store();
  await fs.mkdir(path.join(base, "tables"), { recursive: true });
  const tables = createFolderTables({ fileOf: (docId) => path.join(base, "tables", `${docId}.json`), write: (file, text) => fs.writeFile(file, text), logger: quiet });
  const docs = createDataDocs({ fileOf: (id) => store.fileOf(id), recordOf: (id) => store.recordOf(id), meta: { read: async () => ({}), change: async () => {} }, tables, write: storeWriter(store), logger: quiet, limits: { calc: limits } });
  const idOf = (name) => store.list().find((doc) => doc.path === name)?.id;
  const open = async (name) => {
    const id = idOf(name);
    const page = await docs.opened(id);
    const byName = (header) => Object.fromEntries(page.table.columns.map((column) => [page.format === "csv" ? header[column.at] : column.key, column]));
    return { id, page, columns: byName(page.first.header ?? []) };
  };
  // A calculation asked again until it is done (as the page asks while it reads), or what it needs said.
  const calc = async (id, wanted, { view = null, go = false, wait = true } = {}) => {
    let answer = await docs.calc(id, { view, calc: wanted, go });
    for (const end = Date.now() + 30000; wait && answer.pending && !answer.needs && Date.now() < end;) {
      await later(20);
      answer = await docs.calc(id, { view, calc: wanted, go });
    }
    return answer;
  };
  const shown = (id, view = null) => docs.rows(id, { from: 0, count: 500, view });
  const opOf = async (id, n, col, words) => {
    const window = await shown(id);
    const byN = new Map(window.rows.map((row) => [row.n, row]));
    return { op: { kind: "cell", n, h: byN.get(n).h, prev: byN.get(n - 1)?.h ?? window.hh ?? "", next: byN.get(n + 1)?.h ?? "", version: window.version, gen: window.gen, col, words, seen: byN.get(n).cells[col] } };
  };
  const close = async () => {
    docs.close();
    await runtime.close();
  };
  // Once, as the page asks.
  const ask = (id, wanted, { view = null, go = false } = {}) => docs.calc(id, { view, calc: wanted, go });
  return { runtime, store, docs, root, idOf, open, calc, ask, shown, opOf, file: (name) => path.join(root, name), close };
}

// The orders: 名称 (words, some twice), 金额 (1,234.50, ¥12, 60%, plain; two n/a; some empty), 日期 (2026-08-28, 2026/8/3,
// 2026.08.30; some empty), 状态 (three options), 备注 (mostly empty). Their values kept here to count by hand.
const NAMES = ["甲", "乙", "丙", "丁", "戊", "己", "庚", "辛", "壬", "癸", "子", "丑"];
const STATUS = ["已付款", "待发货", "已完成"];
const orders = [];
for (let at = 0; at < 60; at++) {
  const cents = at % 11 === 4 ? null : (at * 7919) % 250000 - 20000; // some negative, one in eleven empty
  const amount = cents === null ? { words: "", cents: null }
    : at === 9 || at === 31 ? { words: "n/a", cents: null }
    : at % 5 === 0 && cents >= 100000 ? { words: (cents / 100).toLocaleString("en-US", { minimumFractionDigits: 2 }), cents }
    : at % 7 === 1 && cents >= 0 && cents % 100 === 0 ? { words: `¥${cents / 100}`, cents }
    : at === 13 ? { words: "60%", cents: 60 }
    : { words: (cents / 100).toFixed(2), cents };
  const day = 1 + (at * 13) % 28;
  const month = 1 + (at * 5) % 12;
  const iso = at % 9 === 2 ? null : `2026-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  const date = iso === null ? "" : at % 3 === 0 ? iso : at % 3 === 1 ? `2026/${month}/${day}` : `2026.${String(month).padStart(2, "0")}.${String(day).padStart(2, "0")}`;
  orders.push({ name: NAMES[(at * 5) % NAMES.length], amount, date, iso, status: STATUS[at % 3], note: at % 8 === 0 ? `备注 ${at}` : "" });
}
const csvOf = (list) => `名称,金额,日期,状态,备注\r\n${list.map((each) => [each.name, each.amount.words.includes(",") ? `"${each.amount.words}"` : each.amount.words, each.date, each.status, each.note].join(",")).join("\r\n")}\r\n`;
// What each kind says of `list`, counted by hand.
function expected(list) {
  const cents = list.map((each) => each.amount.cents).filter((each) => each !== null);
  const days = list.map((each) => each.iso).filter(Boolean).sort();
  const sum = cents.reduce((total, each) => total + each, 0);
  const text = (value) => (value / 100).toFixed(2).replace(/\.?0+$/, "").replace(/^-0$/, "0");
  return {
    count: list.length,
    names: new Set(list.map((each) => each.name)).size,
    sum: text(sum), avg: sum / 100 / cents.length,
    min: Math.min(...cents) / 100, max: Math.max(...cents) / 100, range: text(Math.max(...cents) - Math.min(...cents)),
    earliest: days[0], latest: days.at(-1),
    amountsFilled: list.filter((each) => each.amount.words !== "").length,
    notesFilled: list.filter((each) => each.note).length,
  };
}

try {
  // ---------- each kind ----------
  {
    const f = await folderOf({ "orders.csv": csvOf(orders) });
    const { id, columns } = await f.open("orders.csv");
    assert.deepEqual(Object.fromEntries(Object.entries(columns).map(([name, column]) => [name, column.type])), { 名称: "text", 金额: "number", 日期: "date", 状态: "select", 备注: "text" }, "the kinds the calculations go by");
    const [name, amount, date, status, note] = ["名称", "金额", "日期", "状态", "备注"].map((each) => columns[each].id);
    const all = expected(orders);
    const one = async (column, kind, options) => (await f.calc(id, { [column]: kind }, options)).results[column];
    assert.deepEqual(await one(name, "count"), { kind: "count", value: 60 }, "rows alone: the index's count");
    assert.deepEqual(await one(name, "unique"), { kind: "unique", value: all.names });
    assert.deepEqual(await one(note, "filled"), { kind: "filled", value: all.notesFilled });
    assert.deepEqual(await one(note, "empty"), { kind: "empty", value: 60 - all.notesFilled });
    assert.deepEqual(await one(note, "pctFilled"), { kind: "pctFilled", value: all.notesFilled / 60 });
    assert.deepEqual(await one(amount, "filled"), { kind: "filled", value: all.amountsFilled }, "n/a filled: words, never a number");
    const sum = await one(amount, "sum");
    assert.deepEqual([sum.value, sum.exact], [Number(all.sum), all.sum], "1,234.50, ¥12 and 60% numbers, n/a none, exact");
    assert.equal(sum.places, 2, "its places those its cells are written with (12.50)");
    assert.ok(Math.abs((await one(amount, "avg")).value - all.avg) < 1e-9);
    assert.equal((await one(amount, "min")).value, all.min);
    assert.equal((await one(amount, "max")).value, all.max);
    assert.equal((await one(amount, "range")).exact, all.range);
    assert.deepEqual([(await one(date, "earliest")).value, (await one(date, "latest")).value], [all.earliest, all.latest], "2026/8/3 and 2026.08.30 days as 2026-08-28 is");
    assert.equal((await one(status, "unique")).value, 3);
    assert.deepEqual(await one(amount, "earliest"), { kind: "earliest", value: null, unfit: true }, "a kind the column's kind has not: unfit");
    // Several at once: one read of the file.
    const several = await f.calc(id, { [amount]: "sum", [date]: "latest", [status]: "unique" });
    assert.deepEqual([several.results[amount].exact, several.results[date].value, several.results[status].value, several.rows, several.pending, several.scanned], [all.sum, all.latest, 3, 60, false, 1]);
    // table.json's choice when none is asked.
    await f.docs.setTable(id, { view: { calc: { [amount]: "max" } } });
    assert.deepEqual(Object.keys((await f.docs.calc(id, {})).results), [amount], "table.json's view.calc; a column of none not counted");

    // ---------- with a filter and a search ----------
    const paid = orders.filter((each) => each.status === "已付款");
    const byStatus = await f.calc(id, { [amount]: "sum", [name]: "count" }, { view: { filters: [{ col: 3, op: "is", value: "已付款" }] } });
    assert.deepEqual([byStatus.rows, byStatus.results[name].value, byStatus.results[amount].exact], [paid.length, paid.length, expected(paid).sum], "the rows a filter leaves");
    const after = orders.filter((each) => each.iso && each.iso > "2026-08-15");
    const byDate = await f.calc(id, { [amount]: "sum" }, { view: { filters: [{ col: 2, op: "gt", value: "2026/8/15" }] } });
    assert.deepEqual([byDate.rows, byDate.results[amount].exact], [after.length, expected(after).sum], "after a day as 2026/8/15 says it");
    const searched = orders.filter((each) => [each.name, each.amount.words, each.date, each.status, each.note].join(",").includes("甲"));
    const bySearch = await f.calc(id, { [name]: "count" }, { view: { search: "甲" } });
    assert.equal(bySearch.results[name].value, searched.length, "the rows a search leaves");

    // ---------- a cell edited: counted at once, the same as a read of it all ----------
    const run = () => [...f.docs.entry(id).calcs.values()].find((each) => each.spec.filters.length === 0 && !each.spec.search);
    const done = run();
    assert.ok(done?.done);
    const target = orders.findIndex((each) => each.amount.cents !== null && each.amount.cents > 0 && each.amount.cents < 100000);
    const edited = await f.docs.edit(id, await f.opOf(id, target + 1, 1, "5,000.25"));
    assert.ok(edited.ok, JSON.stringify(edited));
    orders[target] = { ...orders[target], amount: { words: "5,000.25", cents: 500025 } };
    const now = await f.ask(id, { [amount]: "sum" });
    assert.equal(run(), done, "no read again: the same calculation");
    assert.deepEqual([now.pending, now.results[amount].exact], [false, expected(orders).sum], `the sum moved by the cell at once: ${JSON.stringify(now)}`);
    const whole = await f.calc(id, { [amount]: "sum" }, { view: { filters: [{ col: 0, op: "not-empty" }] } });
    assert.equal(whole.results[amount].exact, now.results[amount].exact, "a read of it all says the same");
    const filtered = await f.ask(id, { [amount]: "sum", [name]: "count" }, { view: { filters: [{ col: 3, op: "is", value: "已付款" }] } });
    const paidNow = orders.filter((each) => each.status === "已付款");
    assert.deepEqual([filtered.pending, filtered.results[amount].exact], [false, expected(paidNow).sum], "a filter's calculation moved too");

    // A row put in, taken out, its taking out undone, a paste of several cells: each moved at once, as a read of it all says.
    const inserted = await f.docs.edit(id, { op: { kind: "insert", version: (await f.shown(id)).version } });
    assert.ok(inserted.ok, JSON.stringify(inserted));
    assert.equal((await f.ask(id, { [note]: "count" })).results[note].value, 61);
    assert.deepEqual([(await f.ask(id, { [note]: "empty" })).results[note].value, run()], [61 - all.notesFilled, done], "an empty row counted in, no read again");
    const window = await f.shown(id);
    const victim = window.rows.find((row) => row.n === 3);
    const removed = await f.docs.edit(id, { op: { kind: "delete", n: 3, h: victim.h, prev: window.rows[1].h, next: window.rows[3].h, version: window.version } });
    assert.ok(removed.ok, JSON.stringify(removed));
    const gone = orders.splice(2, 1)[0];
    assert.equal((await f.ask(id, { [amount]: "sum" })).results[amount].exact, expected(orders).sum, "a row taken out counted out");
    assert.equal(run(), done);
    assert.ok((await f.docs.edit(id, { step: removed.back })).ok);
    orders.splice(2, 0, gone);
    assert.equal((await f.ask(id, { [amount]: "sum" })).results[amount].exact, expected(orders).sum, "撤销: counted in again");
    const pasteShown = await f.shown(id);
    const byN = new Map(pasteShown.rows.map((row) => [row.n, row]));
    const cells = { 5: [[1, "10"], [3, "已完成"]], 6: [[1, "20"]] };
    const pasted = await f.docs.paste(id, { op: { kind: "paste", request: "paste-calc-0001", gen: pasteShown.gen, rows: Object.entries(cells).map(([n, list]) => ({ n: Number(n), h: byN.get(Number(n)).h, prev: byN.get(Number(n) - 1)?.h ?? "", next: byN.get(Number(n) + 1)?.h ?? "", version: pasteShown.version, cells: list.map(([col, words]) => ({ col, words, seen: byN.get(Number(n)).cells[col] })) })), append: null } });
    assert.ok(pasted.ok, JSON.stringify(pasted));
    orders[4] = { ...orders[4], amount: { words: "10", cents: 1000 }, status: "已完成" };
    orders[5] = { ...orders[5], amount: { words: "20", cents: 2000 } };
    assert.equal((await f.ask(id, { [amount]: "sum" })).results[amount].exact, expected(orders).sum, "a paste's cells counted");
    assert.equal(run(), done);
    const pastedPaid = await f.ask(id, { [name]: "count" }, { view: { filters: [{ col: 3, op: "is", value: "已付款" }] } });
    assert.equal(pastedPaid.results[name].value, orders.filter((each) => each.status === "已付款").length, "a row a paste took out of a filter's rows counted out");

    // ---------- a most taken away: stale until the file is quiet ----------
    const top = orders.reduce((best, each, at) => (each.amount.cents !== null && each.amount.cents > (orders[best].amount.cents ?? -Infinity) ? at : best), 0);
    const lowered = await f.docs.edit(id, await f.opOf(id, top + 1, 1, "1"));
    assert.ok(lowered.ok, JSON.stringify(lowered));
    const oldMax = orders[top].amount.cents / 100;
    orders[top] = { ...orders[top], amount: { words: "1", cents: 100 } };
    const staleMax = await f.ask(id, { [amount]: "max" });
    assert.deepEqual([staleMax.results[amount].value, staleMax.results[amount].stale], [oldMax, true], "the most it knew, a bound, stale (gray)");
    assert.ok(staleMax.quietIn > 0 && staleMax.quietIn <= 1000, `counted again once quiet: ${staleMax.quietIn}`);
    assert.equal((await f.ask(id, { [amount]: "sum" })).results[amount].stale, undefined, "a sum is never stale");
    f.docs.entry(id).wroteAt -= 1500;
    const fresh = await f.calc(id, { [amount]: "max" });
    assert.deepEqual([fresh.results[amount].value, fresh.results[amount].stale], [expected(orders).max, undefined], "quiet: read again, the true most");
    assert.notEqual(run(), done, "a read of it all");
    // One counted in past the least: the true least at once.
    const least = await f.ask(id, { [amount]: "min" });
    const under = await f.docs.edit(id, await f.opOf(id, 2, 1, "-999999"));
    assert.ok(under.ok);
    orders[1] = { ...orders[1], amount: { words: "-999999", cents: -99999900 } };
    const lower = await f.ask(id, { [amount]: "min" });
    assert.deepEqual([least.results[amount].stale, lower.results[amount].value, lower.results[amount].stale], [undefined, -999999, undefined], "a new least: no read again");
    await f.close();
  }

  // ---------- rows appended: counted from where it ended ----------
  {
    const head = '{"ts":"2026-12-01","level":"info","ms":10}\n{"ts":"2026-12-02","level":"warn","ms":null}\n';
    const lines = Array.from({ length: 30 }, (_, at) => `{"ts":"2026-12-${String(3 + (at % 20)).padStart(2, "0")}","level":"${["info", "warn", "error"][at % 3]}","ms":${at * 3}}`).join("\n");
    const f = await folderOf({ "log.jsonl": `${head}${lines.slice(0, -1)}` }); // its last line half written (a logger's), no line ending after it
    const { id, columns } = await f.open("log.jsonl");
    assert.deepEqual([columns.ts.type, columns.level.type, columns.ms.type], ["date", "select", "number"]);
    const sumOf = (list) => list.reduce((total, each) => total + each, 0);
    const msList = [10, ...Array.from({ length: 29 }, (_, at) => at * 3)]; // (the last line's 87 not yet a value: a bad line)
    const first = await f.calc(id, { [columns.ms.id]: "sum", [columns.level.id]: "unique" });
    assert.deepEqual([first.results[columns.ms.id].value, first.results[columns.level.id].value, first.rows], [sumOf(msList), 3, 32], "a JSONL's null empty, never 0");
    assert.equal((await f.calc(id, { [columns.ms.id]: "empty" })).results[columns.ms.id].value, 2, "null empty, and the line half written");
    const run = [...f.docs.entry(id).calcs.values()][0];
    await fs.appendFile(f.file("log.jsonl"), '9}\n{"ts":"2026-12-30","level":"debug","ms":1000}\n');
    assert.equal(await f.docs.noticed(id), "appended");
    msList.push(879, 1000); // the last line gone on: its 87 now 879
    const next = await f.calc(id, { [columns.ms.id]: "sum", [columns.level.id]: "unique" });
    assert.deepEqual([next.results[columns.ms.id].value, next.results[columns.level.id].value, next.rows], [sumOf(msList), 4, 33], "the last line read again as it goes on, the new one counted");
    assert.equal([...f.docs.entry(id).calcs.values()][0], run, "from where it ended, never from the start");
    assert.equal((await f.calc(id, { [columns.ts.id]: "latest" })).results[columns.ts.id].value, "2026-12-30");
    await f.close();
  }

  // ---------- 不同值 at its most; a most counted again when asked past CALC_AUTO_BYTES ----------
  {
    const rows = Array.from({ length: 40 }, (_, at) => `n${at},${at}`).join("\n");
    const f = await folderOf({ "u.csv": `名,数\n${rows}\n` }, { unique: 10, auto: 64 });
    const { id, columns } = await f.open("u.csv");
    const name = columns["名"].id;
    const number = columns["数"].id;
    assert.deepEqual((await f.calc(id, { [name]: "unique" })).results[name], { kind: "unique", value: 10, over: true }, "past its most: stopped, said so (超过 10)");
    assert.equal((await f.calc(id, { [name]: "filled" })).results[name].value, 40, "the other kinds counted on");
    assert.equal((await f.calc(id, { [number]: "max" })).results[number].value, 39);
    const shown = await f.shown(id);
    const last = shown.rows.at(-1);
    const edited = await f.docs.edit(id, { op: { kind: "cell", n: 40, h: last.h, prev: shown.rows.at(-2).h, next: "", version: shown.version, col: 1, words: "0" } });
    assert.ok(edited.ok, JSON.stringify(edited));
    f.docs.entry(id).wroteAt -= 5000;
    const stale = await f.ask(id, { [number]: "max" });
    assert.deepEqual([stale.results[number].value, stale.results[number].stale, stale.needs], [39, true, "stale"], "a file past CALC_AUTO_BYTES: never counted again by itself, the reader asks");
    const asked = await f.calc(id, { [number]: "max" }, { go: true });
    assert.deepEqual([asked.results[number].value, asked.results[number].stale, asked.needs], [38, undefined, undefined], "asked: read again");
    await f.close();
  }

  // ---------- past CALC_BYTES, past CALC_ROWS: read when asked ----------
  {
    const rows = Array.from({ length: 50 }, (_, at) => `${at},${at % 2 ? "a" : "b"}`).join("\n");
    const f = await folderOf({ "big.csv": `n,s\n${rows}\n`, "many.csv": `n,s\n${rows}\n` }, { bytes: 200, rows: 1000 });
    const big = await f.open("big.csv");
    const n = big.columns.n.id;
    const said = await f.calc(big.id, { [n]: "sum" });
    assert.deepEqual([said.needs, said.pending, said.results[n].value], ["large", true, null], "past CALC_BYTES: nothing read, the reader asked");
    const asked = await f.calc(big.id, { [n]: "sum" }, { go: true });
    assert.deepEqual([asked.needs, asked.pending, asked.results[n].value], [undefined, false, 1225]);
    assert.deepEqual((await f.calc(big.id, { [n]: "sum" })).results[n].value, 1225, "asked once: kept");
    await f.close();
    const g = await folderOf({ "many.csv": `n,s\n${rows}\n` }, { rows: 20 });
    const many = await g.open("many.csv");
    await g.docs.rows(many.id, { from: 40, count: 10 }); // its index read whole: its count known
    for (const end = Date.now() + 5000; !g.docs.entry(many.id).index.done && Date.now() < end;) await later(20);
    const counted = await g.calc(many.id, { [many.columns.n.id]: "sum" });
    assert.equal(counted.needs, "rows", "past CALC_ROWS: the reader asked");
    assert.equal((await g.calc(many.id, { [many.columns.n.id]: "sum" }, { go: true })).results[many.columns.n.id].value, 1225);
    await g.close();
  }

  // ---------- another filter halts a read, which goes on from its row later ----------
  {
    let text = "id,amount,status\n";
    let total = 0n;
    let paid = 0;
    for (let at = 0; at < 300000; at++) {
      const cents = (at * 7919) % 100000;
      total += BigInt(cents);
      if (at % 4 === 0) paid++;
      text += `${at},${(cents / 100).toFixed(2)},${at % 4 === 0 ? "paid" : at % 4 === 1 ? "open" : at % 4 === 2 ? "late" : "void"}\n`;
    }
    const f = await folderOf({ "long.csv": text });
    const { id, columns } = await f.open("long.csv");
    const amount = columns.amount.id;
    const status = columns.status.id;
    const runOf = (filters) => [...f.docs.entry(id).calcs.values()].find((each) => each.spec.filters.length === filters);
    // Act after a real chunk, before waiting for the 150 ms response deadline. Otherwise a fast
    // read can finish while the test is preparing the edit and never exercise the mid-read case.
    const whileReading = async () => {
      for (const end = Date.now() + 5000; Date.now() < end && !runOf(0)?.scanned;) await later(1);
      const run = runOf(0);
      assert.ok(run?.scanned > 0 && !run.done, "the first chunk has been read, more remain");
      return run;
    };
    const initial = f.ask(id, { [amount]: "sum" });
    const halted = await whileReading();
    const second = await f.ask(id, { [status]: "count" }, { view: { filters: [{ col: 2, op: "is", value: "paid" }] } });
    const first = await initial;
    assert.ok(first.pending && first.scanned < 1, `a read that takes a while (${first.scanned})`);
    assert.ok(second.pending || second.results[status].value === paid);
    assert.deepEqual([halted.running, halted.done], [null, false], "the first read halted: one read a document at a time");
    const where = halted.row;
    assert.ok(where > 0, "between two rows");
    const filtered = await f.calc(id, { [status]: "count" }, { view: { filters: [{ col: 2, op: "is", value: "paid" }] } });
    assert.equal(filtered.results[status].value, paid);
    const whole = await f.calc(id, { [amount]: "sum" });
    assert.equal(runOf(0), halted, "gone on from its row, never from the start");
    const cents = total;
    assert.equal(whole.results[amount].exact, decimalText({ m: cents, s: 2 }), "every row counted once");
    // Pages read while it reads (a window, a cell's edit) are answered between its chunks.
    f.docs.entry(id).calcs.clear();
    const reading = f.ask(id, { [amount]: "avg" });
    const began = Date.now();
    const page = await f.docs.rows(id, { from: 150000, count: 50 });
    assert.equal(page.rows.length, 50);
    assert.ok(Date.now() - began < 2000, `a window while it reads: ${Date.now() - began} ms`);
    await reading;
    await runOf(0).running; // finish the average before clearing its handle
    // A cell edited while it reads: one before its row counted at once, one after it read later as it is now; the bytes
    // after a longer cell where they moved to.
    const cellOp = async (n, words) => {
      const window = await f.docs.rows(id, { from: n - 2, count: 3 });
      const byN = new Map(window.rows.map((row) => [row.n, row]));
      return { op: { kind: "cell", n, h: byN.get(n).h, prev: byN.get(n - 1)?.h ?? "", next: byN.get(n + 1)?.h ?? "", version: window.version, gen: window.gen, col: 1, words, seen: byN.get(n).cells[1] } };
    };
    const centsOf = (n) => BigInt(((n - 1) * 7919) % 100000);
    f.docs.entry(id).calcs.clear();
    const [early, late] = [3, 299990];
    const edit = await cellOp(early, "123456.78");
    const adding = f.ask(id, { [amount]: "sum" });
    const partial = await whileReading();
    assert.ok((await f.docs.edit(id, edit)).ok);
    assert.ok((await adding).pending);
    // (The edit halted it between two rows: where it stood then, past the first and short of the last, as a read of a while.)
    assert.ok(partial.row > early && partial.row < late && !partial.done, `halted at row ${partial.row}`);
    assert.ok((await f.docs.edit(id, await cellOp(late, "0.01"))).ok);
    const edited = await f.calc(id, { [amount]: "sum" });
    assert.equal(runOf(0), partial, "no read again");
    total = total - centsOf(early) + 12345678n - centsOf(late) + 1n;
    assert.equal(edited.results[amount].exact, decimalText({ m: total, s: 2 }), "a cell before its row and one after it, each counted once as it is now");
    // A row put in while it reads: read again from the start (where its rows are moved), the same sum as a read of it all.
    f.docs.entry(id).calcs.clear();
    const shownNow = await f.docs.rows(id, { from: 0, count: 1 });
    const counting = f.ask(id, { [amount]: "sum" });
    await whileReading();
    assert.ok((await f.docs.edit(id, { op: { kind: "insert", version: shownNow.version } })).ok);
    assert.ok((await counting).pending);
    const after = await f.calc(id, { [amount]: "sum", [status]: "count" });
    assert.deepEqual([after.results[amount].exact, after.results[status].value], [decimalText({ m: total, s: 2 }), 300001], "read again: every row once, the new one too");
    await f.close();
  }

  // ---------- the route ----------
  {
    const base = path.join(temporary, "route");
    const root = path.join(base, "folder");
    await fs.mkdir(root, { recursive: true });
    await fs.writeFile(path.join(root, "orders.csv"), csvOf(orders));
    const runtime = createFolderRuntime({ id: "fp-cr0001", root, state: path.join(base, "state"), watch: false, token: TOKEN, logger: quiet });
    await runtime.ready;
    const server = http.createServer((request, response) => runtime.handle(request, response, (error) => { response.statusCode = 500; response.end(String(error?.stack ?? error)); }));
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    server.keepAliveTimeout = 60000;
    const origin = `http://127.0.0.1:${server.address().port}`;
    const post = (body, headers = { "X-Gallery-Token": TOKEN }) => fetch(`${origin}/__gallery/folder/data-calc`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) }).then(async (response) => ({ status: response.status, body: await response.json().catch(() => null) }));
    try {
      const slug = runtime.store().list().find((doc) => doc.path === "orders.csv").id;
      const html = await fetch(`${origin}/generated/${slug}.html`).then((response) => response.text());
      const config = JSON.parse(/<script type="application\/json" id="gallery-data"[^>]*>([^<]*)<\/script>/.exec(html)[1]);
      const amount = config.table.columns.find((column) => column.at === 1).id;
      let answer = await post({ slug, calc: { [amount]: "sum" } });
      for (const end = Date.now() + 10000; answer.body?.pending && Date.now() < end; answer = await post({ slug, calc: { [amount]: "sum" } })) await later(20);
      assert.equal(answer.status, 200);
      assert.deepEqual([answer.body.ok, answer.body.results[amount].exact, typeof answer.body.version], [true, expected(orders).sum, "string"]);
      assert.equal((await post({ slug, calc: { [amount]: "sum" } }, {})).status, 403, "the token, as a page's request");
      assert.equal((await post({ slug: "f".repeat(26), calc: {} })).status, 404);
      assert.equal((await post({ slug, calc: [] })).status, 400);
      assert.equal((await post({ slug, calc: { [amount]: "median" } })).body.results[amount], undefined, "a kind of no name: none");
    } finally {
      server.close();
      await runtime.close();
    }
  }
} finally {
  // (removedAtExit takes the folder away.)
}

console.log("Checked the calculation row of a data file: each kind of each column's kind (exact sums, 1,234.50, ¥12 and 60% numbers, three ways of a day), table.json's check of a kind and a kind changed, a filter and a search, a cell's edit, a row put in and taken out, 撤销 and a paste counted at once as a read of it all says, rows appended counted from where it ended, a most taken away stale until quiet (asked past CALC_AUTO_BYTES), 不同值 at its most, a file past CALC_BYTES or CALC_ROWS read when asked, another filter halting a read that goes on later, a window answered while it reads, and the route.");
