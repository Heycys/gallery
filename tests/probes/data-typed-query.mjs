// Run by hand (node --max-old-space-size=2048 tests/probes/data-typed-query.mjs [--rows N] [--mb N]): the numbers of U3b
// of the unified tables (docs/folders.md "Kinds of a column", "The calculation row"), through a folder's runtime in this
// process, files made in the system's temporary folder and taken away after.
//   1. A CSV of --rows rows (1,000,000 unless set: 金额 written 1,234.50, 日期 three ways, 状态 of four options, 备注 words):
//      the time of a sort by each column's kind (金额 by value, 日期 by day, 状态 by its options) against one by words (备注),
//      each to its first window, and the server's memory after.
//   2. A JSONL of --mb megabytes (1024 unless set, a service's log as folder-data-large.mjs makes it): the sum of its `ms`
//      asked for (go: past CALC_BYTES), its first answer and how far it read then, its time to the end, the server's memory
//      while it reads (the most seen), a window and a cell's edit answered while it reads, and the sum after one more edit.
// Prints the numbers; asserts nothing but the sums.
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { createFolderRuntime } from "../../src/server/folder-runtime.mjs";

const argument = (name, fallback) => {
  const at = process.argv.indexOf(name);
  return at > 0 ? Number(process.argv[at + 1]) : fallback;
};
const ROWS = argument("--rows", 1_000_000);
const MEGABYTES = argument("--mb", 1024);
const TOKEN = "a".repeat(32);
const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "gallery-typed-query-"));
const root = path.join(temporary, "folder");
await fs.mkdir(root, { recursive: true });
const later = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const mb = (bytes) => Math.round(bytes / 1048576);

// The rows of the CSV, written a block at a time.
const STATUS = ["待发货", "已付款", "已完成", "已取消"];
const WORDS = ["发票抬头", "加急", "客户自提", "易碎品", "包装要结实", "周末送达"];
const csvRow = (at) => {
  const cents = (at * 7919) % 2_000_000;
  const amount = cents >= 100_000 ? `"${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: 2 })}"` : (cents / 100).toFixed(2);
  const month = 1 + (at % 12);
  const day = 1 + ((at * 7) % 28);
  const date = at % 3 === 0 ? `2026-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}` : at % 3 === 1 ? `2026/${month}/${day}` : `2026.${String(month).padStart(2, "0")}.${String(day).padStart(2, "0")}`;
  return `${at + 1},${amount},${date},${STATUS[(at * 3) % 4]},${WORDS[at % 6]} ${at % 1000}`;
};
{
  const handle = await fs.open(path.join(root, "orders.csv"), "w");
  try {
    await handle.write("编号,金额,日期,状态,备注\n");
    for (let at = 0; at < ROWS; at += 10000) await handle.write(`${Array.from({ length: Math.min(10000, ROWS - at) }, (_, k) => csvRow(at + k)).join("\n")}\n`);
  } finally {
    await handle.close();
  }
}
// The JSONL: folder-data-large.mjs's lines.
const levels = ["info", "warn", "error", "debug"];
const line = (at) => `{"ts":"2026-12-06T08:${String(Math.floor(at / 60) % 60).padStart(2, "0")}:${String(at % 60).padStart(2, "0")}.000Z","level":"${levels[at % 4]}","msg":"处理请求 ${at}","path":"/api/orders/${at % 977}","ms":${(at * 37) % 900},"request_id":${9007199254740993n + BigInt(at)},"user":{"id":${at % 5000},"city":"上海"}}`;
const block = Buffer.from(`${Array.from({ length: 20000 }, (_, at) => line(at)).join("\n")}\n`);
let blocks = 0;
{
  const handle = await fs.open(path.join(root, "big.jsonl"), "w");
  try {
    for (let written = 0; written < MEGABYTES * 1048576; blocks++) written += (await handle.write(block)).bytesWritten;
  } finally {
    await handle.close();
  }
}
const blockSum = Array.from({ length: 20000 }, (_, at) => (at * 37) % 900).reduce((sum, each) => sum + each, 0);

const runtime = createFolderRuntime({ id: "fp-tq0001", root, state: path.join(temporary, "state"), watch: false, token: TOKEN, logger: { warn() {}, info() {} } });
const server = http.createServer((request, response) => runtime.handle(request, response, (error) => { response.statusCode = 500; response.end(String(error?.stack ?? error)); }));
try {
  await runtime.ready;
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  server.keepAliveTimeout = 60000;
  const origin = `http://127.0.0.1:${server.address().port}`;
  const idOf = (name) => runtime.store().list().find((doc) => doc.path === name).id;
  const get = (route) => fetch(`${origin}${route}`).then((response) => response.json());
  const post = (route, body) => fetch(`${origin}${route}`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", "X-Gallery-Token": TOKEN }, body: JSON.stringify(body) }).then((response) => response.json());
  const page = async (slug) => JSON.parse(/<script type="application\/json" id="gallery-data"[^>]*>([^<]*)<\/script>/.exec(await fetch(`${origin}/generated/${slug}.html`).then((response) => response.text()))[1]);
  const rows = (slug, from, count, view = null) => get(`/__gallery/folder/rows?doc=${slug}&from=${from}&count=${count}${view ? `&view=${encodeURIComponent(JSON.stringify(view))}` : ""}`);
  const indexed = async (slug) => {
    for (;;) {
      if ((await rows(slug, 0, 1)).done) return;
      await later(200);
    }
  };

  // ---------- 1. sorts by kind ----------
  const orders = idOf("orders.csv");
  const ordersPage = await page(orders);
  const kinds = Object.fromEntries(ordersPage.table.columns.map((column) => [ordersPage.first.header[column.at], column.type]));
  await indexed(orders);
  const sorts = [];
  for (const [name, col] of [["金额", 1], ["日期", 2], ["状态", 3], ["备注", 4], ["编号", 0]]) {
    const started = performance.now();
    let answer = await rows(orders, 0, 50, { sort: { col } });
    while (answer.pending) {
      await later(20);
      answer = await rows(orders, 0, 50, { sort: { col } });
    }
    sorts.push({ name, kind: kinds[name], ms: Math.round(performance.now() - started), total: answer.total, first: answer.rows.slice(0, 3).map((row) => row.cells[col]), refused: answer.refused ?? null });
  }
  const afterSorts = process.memoryUsage();

  // ---------- 2. a 1 GB sum ----------
  const big = idOf("big.jsonl");
  const bigPage = await page(big);
  const ms = bigPage.table.columns.find((column) => column.key === "ms").id;
  const level = bigPage.table.columns.find((column) => column.key === "level").id;
  const size = (await fs.stat(path.join(root, "big.jsonl"))).size;
  let most = process.memoryUsage();
  const sampler = setInterval(() => {
    const now = process.memoryUsage();
    if (now.rss > most.rss) most = now;
  }, 100);
  const unasked = await post("/__gallery/folder/data-calc", { slug: big, calc: { [ms]: "sum" } });
  const started = performance.now();
  let answer = await post("/__gallery/folder/data-calc", { slug: big, calc: { [ms]: "sum" }, go: true });
  const firstIn = Math.round(performance.now() - started);
  const firstAnswer = { scanned: answer.scanned, rows: answer.rows, pending: answer.pending, sum: answer.results[ms]?.value ?? null };
  const during = [];
  let moved = 0; // what the edits while it reads moved the sum by
  while (answer.pending) {
    await later(250);
    if (during.length < 6 && answer.scanned > 0.2 * (during.length + 1) / 1.5) {
      const windowStarted = performance.now();
      const window = await rows(big, 1000 + during.length * 10, 10);
      const windowIn = Math.round(performance.now() - windowStarted);
      const row = window.rows[0];
      const editStarted = performance.now();
      const msAt = row.tree[1].findIndex(([key]) => key === "ms");
      const was = row.tree[1][msAt][1][1];
      const now = String(Number(was) === 0 ? 1 : Number(was) - 1).padStart(was.length, "1"); // as many bytes: written where it stands
      const edited = await post("/__gallery/folder/data-edit", { slug: big, op: { kind: "cell", n: row.n, h: row.h, path: [msAt], words: now } });
      if (edited.ok) moved += Number(now) - Number(was);
      during.push({ at: Math.round(answer.scanned * 100), windowIn, editIn: Math.round(performance.now() - editStarted), edit: edited.ok ? "ok" : edited.reason });
    }
    answer = await post("/__gallery/folder/data-calc", { slug: big, calc: { [ms]: "sum" }, go: true });
  }
  const doneIn = Math.round(performance.now() - started);
  clearInterval(sampler);
  const sum = answer.results[ms].value;
  // One more edit after it: the sum at once, nothing read again.
  const window = await rows(big, 5000, 1);
  const row = window.rows[0];
  const msAt = row.tree[1].findIndex(([key]) => key === "ms");
  const was = row.tree[1][msAt][1][1];
  const words = was === "1" ? "2" : was.length > 1 ? `${was.slice(0, -1)}${was.at(-1) === "9" ? "8" : String(Number(was.at(-1)) + 1)}` : String(Number(was) + 1);
  const edited = await post("/__gallery/folder/data-edit", { slug: big, op: { kind: "cell", n: row.n, h: row.h, path: [msAt], words } });
  const againStarted = performance.now();
  const again = await post("/__gallery/folder/data-calc", { slug: big, calc: { [ms]: "sum" }, go: true });
  const againIn = Math.round(performance.now() - againStarted);
  const uniqueStarted = performance.now();
  let unique = await post("/__gallery/folder/data-calc", { slug: big, calc: { [level]: "unique" }, go: true });
  while (unique.pending) {
    await later(250);
    unique = await post("/__gallery/folder/data-calc", { slug: big, calc: { [level]: "unique" }, go: true });
  }
  const uniqueIn = Math.round(performance.now() - uniqueStarted);

  console.log(JSON.stringify({
    csv: { rows: ROWS, bytes: mb((await fs.stat(path.join(root, "orders.csv"))).size), kinds, sorts, rssAfter: mb(afterSorts.rss), heapAfter: mb(afterSorts.heapUsed) },
    jsonl: {
      megabytes: mb(size), rows: answer.rows, unasked: unasked.needs, firstIn, firstAnswer, doneIn, sum, expected: blockSum * blocks + moved, right: sum === blockSum * blocks + moved,
      mostRss: mb(most.rss), mostHeap: mb(most.heapUsed), during,
      afterEdit: { edit: edited.ok ? "ok" : edited.reason, was, now: words, in: againIn, pending: again.pending, sum: again.results[ms].value, moved: again.results[ms].value - sum },
      unique: { in: uniqueIn, value: unique.results[level].value },
    },
  }, null, 2));
} finally {
  server.close();
  await runtime.close();
  await fs.rm(temporary, { recursive: true, force: true });
}
