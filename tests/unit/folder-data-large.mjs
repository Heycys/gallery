import "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { createFolderRuntime } from "../../src/server/folder-runtime.mjs";

// The gate of stage P7 (docs/folders.md "CSV and JSONL"): a 1 GB JSONL's
// first screen in under a second. The file is made in the system's temporary folder (GALLERY_TEST_BIG_MB megabytes,
// 1024 unless set) and taken away after. Through a folder's runtime: the page served with its first rows (read from the
// file's start, no index needed), the clock running from the request to the page's last byte; then the index built in the
// background (its time said), a window far down the file read from a checkpoint, a filter's first answer while it reads;
// the sum of a column of numbers (src/server/folder-calc.mjs: asked for, the file past CALC_BYTES) shown as it reads, a window
// and a cell's edit answered while it reads, the sum moved by an edit at once after, nothing read again; a sort by a number.

const MEGABYTES = Number(process.env.GALLERY_TEST_BIG_MB || 1024);
const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "gallery-folder-big-"));
const root = path.join(temporary, "logs");
const state = path.join(temporary, "logs-state");
await fs.mkdir(root, { recursive: true });
const file = path.join(root, "big.jsonl");

// Lines like a service's log, ~230 bytes each, a request id past 2^53 on each; a bad line and a key written twice in the first screen.
const levels = ["info", "warn", "error", "debug"];
const line = (at) => `{"ts":"2026-12-06T08:${String(Math.floor(at / 60) % 60).padStart(2, "0")}:${String(at % 60).padStart(2, "0")}.000Z","level":"${levels[at % 4]}","msg":"处理请求 ${at}","path":"/api/orders/${at % 977}","ms":${(at * 37) % 900},"request_id":${9007199254740993n + BigInt(at)},"user":{"id":${at % 5000},"city":"上海"}}`;
const firstLines = Array.from({ length: 2000 }, (_, at) => (at === 5 ? "{bad json, 原样显示" : at === 6 ? '{"k":1,"k":2,"big":12345678901234567890}' : line(at))).join("\n") + "\n";
const block = Buffer.from(Array.from({ length: 20000 }, (_, at) => line(at + 2000)).join("\n") + "\n");
const wanted = MEGABYTES * 1024 * 1024;
const made = Date.now();
{
  const handle = await fs.open(file, "w");
  try {
    let written = (await handle.write(Buffer.from(firstLines))).bytesWritten;
    while (written < wanted) written += (await handle.write(block)).bytesWritten;
  } finally {
    await handle.close();
  }
}
const size = (await fs.stat(file)).size;
const madeIn = Date.now() - made;

const runtime = createFolderRuntime({ id: "fp-b1b1b1", root, state, watch: false, token: "b".repeat(32), logger: { warn() {}, info() {} } });
const server = http.createServer((request, response) => runtime.handle(request, response, (error) => { response.statusCode = 500; response.end(String(error?.stack ?? error)); }));
try {
  await runtime.ready;
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const doc = runtime.store().list().find((each) => each.path === "big.jsonl").id;

  // The first screen: the page as served, its first rows in it.
  const started = performance.now();
  const response = await fetch(`${origin}/generated/${doc}.html`);
  const html = await response.text();
  const firstScreen = Math.round(performance.now() - started);
  assert.equal(response.status, 200);
  const config = JSON.parse(/<script type="application\/json" id="gallery-data"[^>]*>([^<]*)<\/script>/.exec(html)[1]);
  assert.ok(config.first.rows.length >= 100, "more than a screen of rows in the page");
  assert.equal(config.first.rows[0].n, 1);
  assert.equal(config.first.rows[0].tree[1].find(([key]) => key === "request_id")[1][1], "9007199254740993", "a request id past 2^53, its digits as written");
  assert.deepEqual([config.first.rows[5].raw, config.first.rows[5].bad.reason], ["{bad json, 原样显示", "unexpected"], "a bad line as it is");
  assert.deepEqual(config.first.rows[6].tree[1].map(([key]) => key), ["k", "k", "big"], "a key written twice, twice");
  assert.equal(config.first.done, false, "the file goes on: the rest is read as the index grows");
  assert.ok(firstScreen < 1000, `the first screen of a ${Math.round(size / 1048576)} MB JSONL in under a second: ${firstScreen} ms`);

  // The index, built in the background; a window far down read from a checkpoint.
  const indexing = performance.now();
  let answer = null;
  for (;;) {
    answer = await (await fetch(`${origin}/__gallery/folder/rows?doc=${doc}&from=0&count=1`)).json();
    if (answer.done) break;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  const indexed = Math.round(performance.now() - indexing);
  const total = answer.total;
  const lines = 2000 + Math.ceil((size - Buffer.byteLength(firstLines)) / block.length) * 20000;
  assert.ok(Math.abs(total - lines) <= 20000, `every line counted: ${total}`);
  const far = Math.floor(total * 0.73);
  const windowStarted = performance.now();
  const window = await (await fetch(`${origin}/__gallery/folder/rows?doc=${doc}&from=${far}&count=100`)).json();
  const windowIn = Math.round(performance.now() - windowStarted);
  assert.deepEqual([window.rows.length, window.rows[0].n], [100, far + 1], "a window 73% down the file");
  assert.ok(windowIn < 1000, `read from the checkpoint before it: ${windowIn} ms`);

  // A filter's first answer while it reads on (it shows what it found so far); never a write.
  const filterStarted = performance.now();
  const filtered = await (await fetch(`${origin}/__gallery/folder/rows?doc=${doc}&from=0&count=50&view=${encodeURIComponent(JSON.stringify({ search: "/api/orders/976\"" }))}`)).json();
  const filterIn = Math.round(performance.now() - filterStarted);
  assert.ok(filtered.ok && filtered.rows.length > 0, "a filter shows its first rows at once");
  assert.ok(filterIn < 1500, `its first answer: ${filterIn} ms`);
  assert.equal((await fs.stat(file)).size, size, "the file as it was");

  // The calculation row (docs/folders.md "The calculation row"): its sum shown as it reads, the file past CALC_BYTES read
  // once the reader asks; a window and a cell's edit answered while it reads; the sum after an edit at once.
  const token = "b".repeat(32);
  const post = (route, body) => fetch(`${origin}${route}`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", "X-Gallery-Token": token }, body: JSON.stringify(body) }).then((response) => response.json());
  const msId = config.table.columns.find((column) => column.key === "ms").id;
  assert.equal(config.table.columns.find((column) => column.key === "ms").type, "number");
  const ask = () => post("/__gallery/folder/data-calc", { slug: doc, calc: { [msId]: "sum" }, go: true });
  assert.equal((await post("/__gallery/folder/data-calc", { slug: doc, calc: { [msId]: "sum" } })).needs, "large", "past CALC_BYTES: read when asked");
  const calcStarted = performance.now();
  let summed = await ask();
  const firstSum = Math.round(performance.now() - calcStarted);
  assert.ok(summed.pending && summed.scanned < 1, "shown as it reads, how far said");
  const blocks = Math.round((size - Buffer.byteLength(firstLines)) / block.length);
  let expected = 0;
  for (let at = 0; at < 2000; at++) if (at !== 5 && at !== 6) expected += (at * 37) % 900;
  let blockSum = 0;
  for (let at = 2000; at < 22000; at++) blockSum += (at * 37) % 900;
  expected += blockSum * blocks;
  // A number's other words of as many bytes: its last digit one more (a 9 one less).
  const flip = (was) => `${was.slice(0, -1)}${was.at(-1) === "9" ? "8" : String(Number(was.at(-1)) + 1)}`;
  let busyWindow = null;
  let busyEdit = null;
  let calcMoved = 0;
  while (summed.pending) {
    await new Promise((resolve) => setTimeout(resolve, 200));
    if (busyWindow === null && summed.scanned > 0.2) {
      // A window and a cell's edit (as many bytes: written where it stands) while it reads: answered between its chunks.
      const windowStarted = performance.now();
      const shown = await (await fetch(`${origin}/__gallery/folder/rows?doc=${doc}&from=${far - 10}&count=10`)).json();
      busyWindow = Math.round(performance.now() - windowStarted);
      const row = config.first.rows[20];
      const at = row.tree[1].findIndex(([key]) => key === "ms");
      const was = row.tree[1][at][1][1];
      const words = flip(was);
      const editStarted = performance.now();
      const answer = await post("/__gallery/folder/data-edit", { slug: doc, op: { kind: "cell", n: row.n, h: row.h, path: [at], words } });
      busyEdit = Math.round(performance.now() - editStarted);
      assert.ok(answer.ok, JSON.stringify(answer));
      assert.ok(shown.rows.length === 10, "a window while it reads");
      calcMoved += Number(words) - Number(was);
    }
    summed = await ask();
  }
  const sumIn = Math.round(performance.now() - calcStarted);
  assert.ok(busyWindow !== null && busyWindow < 1500 && busyEdit < 3000, `a window (${busyWindow} ms) and an edit (${busyEdit} ms) while it reads`);
  assert.equal(summed.results[msId].value, expected + calcMoved, "every line's ms once, the edit while it read too");
  const sumRow = config.first.rows[30];
  const sumAt = sumRow.tree[1].findIndex(([key]) => key === "ms");
  const sumWas = sumRow.tree[1][sumAt][1][1];
  const sumWords = flip(sumWas);
  assert.ok((await post("/__gallery/folder/data-edit", { slug: doc, op: { kind: "cell", n: sumRow.n, h: sumRow.h, path: [sumAt], words: sumWords } })).ok);
  const afterStarted = performance.now();
  const after = await ask();
  const afterIn = Math.round(performance.now() - afterStarted);
  assert.deepEqual([after.pending, after.results[msId].value], [false, summed.results[msId].value + Number(sumWords) - Number(sumWas)], "an edit after: the sum at once, nothing read again");
  assert.equal((await fs.stat(file)).size, size, "the edits as many bytes: the file as long as it was");

  // Writing a cell of it (docs/folders.md "Writing a data file"): never the file read whole. A value of as many bytes far
  // down (written where it stands), one longer near the top (the file copied a chunk at a time into a temp file renamed
  // over it), that write undone, a row put at the end (appended where it goes); every other row as it was.
  const edit = async (body) => {
    const started = performance.now();
    const answer = await (await fetch(`${origin}/__gallery/folder/data-edit`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", "X-Gallery-Token": token }, body: JSON.stringify({ slug: doc, ...body }) })).json();
    return { answer, took: Math.round(performance.now() - started) };
  };
  const levelAt = (row) => row.tree[1].findIndex(([key]) => key === "level");
  const farRow = window.rows[0];
  const sameLength = await edit({ op: { kind: "cell", n: farRow.n, h: farRow.h, path: [levelAt(farRow)], words: farRow.tree[1][levelAt(farRow)][1][1] === "info" ? "INFO" : "WARN" } });
  assert.ok(sameLength.answer.ok, JSON.stringify(sameLength.answer));
  assert.equal((await fs.stat(file)).size, size, "as many bytes: the file as long as it was");
  const nearRow = config.first.rows[10];
  const longer = await edit({ op: { kind: "cell", n: nearRow.n, h: nearRow.h, path: [nearRow.tree[1].findIndex(([key]) => key === "msg")], words: "改过的消息，比原来长一些" } });
  assert.ok(longer.answer.ok, JSON.stringify(longer.answer));
  const grown = (await fs.stat(file)).size;
  assert.ok(grown > size, "longer: the file longer by it");
  const farAgain = await (await fetch(`${origin}/__gallery/folder/rows?doc=${doc}&from=${far}&count=1`)).json();
  assert.equal(farAgain.rows[0].h, sameLength.answer.rows[0].h, "the row far down found where the write moved it (the index moved by the bytes)");
  const undo = await edit({ step: longer.answer.back });
  assert.ok(undo.answer.ok);
  assert.equal((await fs.stat(file)).size, size, "undone: as long as it was");
  const appended = await edit({ op: { kind: "insert" } });
  assert.ok(appended.answer.ok);
  assert.equal(appended.answer.n, total + 1, "a row after the last");
  assert.equal((await fs.stat(file)).size, size + 3, "{} and its line ending");
  const headBytes = Buffer.alloc(4096);
  const handle = await fs.open(file, "r");
  await handle.read(headBytes, 0, 4096, 0);
  await handle.close();
  assert.ok(headBytes.toString("utf8").startsWith(firstLines.slice(0, 2000)), "its first rows as they were");
  console.log(`Checked the 1 GB gate: a ${(size / 1073741824).toFixed(2)} GB JSONL (made in ${madeIn} ms), its first screen served in ${firstScreen} ms, the index of ${total.toLocaleString("en")} lines built in ${indexed} ms, a window 73% down read in ${windowIn} ms, a filter's first rows in ${filterIn} ms; a cell written: as many bytes far down ${sameLength.took} ms, longer near the top ${longer.took} ms (the file copied), undone ${undo.took} ms, a row put at the end ${appended.took} ms; the sum of ms (${summed.rows.toLocaleString("en")} rows) first shown in ${firstSum} ms, whole in ${sumIn} ms, a window while it read ${busyWindow} ms and an edit ${busyEdit} ms, after an edit ${afterIn} ms.`);
} finally {
  server.close();
  await runtime.close();
  await fs.rm(temporary, { recursive: true, force: true });
}
