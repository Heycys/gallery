// Usage: node --max-old-space-size=2048 tests/probes/data-types-open.mjs [--mb 1024] [--runs 7]
//
// What guessing a data file's columns' kinds adds to its first screen (docs/folders.md "Kinds of a column": the first rows read
// once more, up to 300 of them and 1 MB past the first screen, then table.json read and written). A JSONL and a CSV of --mb
// megabytes (1024) made in a temporary folder (the disk's room looked at first) and taken away after; each opened --runs times
// (7) by a new createDataDocs (so that configure() runs again, as a server started again or a file put out of those kept
// open), alternately without the tables (as before) and with them, the page's first window (`opened`) timed; their medians
// and the share added said. The first open with the tables writes table.json, the others read it (both counted). Not part
// of kit:check; writes nothing outside its temporary folder (the four roots set there by workspace-env.mjs).
import "../unit/workspace-env.mjs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { createDataDocs } from "../../src/server/folder-data.mjs";
import { createFolderTables } from "../../src/server/folder-table.mjs";

const flag = (name, fallback) => {
  const at = process.argv.indexOf(name);
  return at < 0 ? fallback : Number(process.argv[at + 1]);
};
const MEGABYTES = flag("--mb", 1024);
const RUNS = flag("--runs", 7);
const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "gallery-data-types-open-"));
const room = await fs.statfs(temporary).then((stat) => stat.bavail * stat.bsize).catch(() => Infinity);
if (room < MEGABYTES * 1024 * 1024 * 1.2) {
  console.log(`not enough room for a ${MEGABYTES} MB file in ${temporary}: ${Math.round(room / 1048576)} MB free`);
  await fs.rm(temporary, { recursive: true, force: true });
  process.exit(1);
}

const levels = ["info", "warn", "error", "debug"];
const jsonlLine = (at) => `{"ts":"2026-12-06T08:${String(Math.floor(at / 60) % 60).padStart(2, "0")}:${String(at % 60).padStart(2, "0")}.000Z","level":"${levels[at % 4]}","msg":"处理请求 ${at}","path":"/api/orders/${at % 977}","ms":${(at * 37) % 900},"request_id":${9007199254740993n + BigInt(at)},"user":{"id":${at % 5000},"city":"上海"}}`;
const cities = ["上海", "北京", "广州", "深圳", "成都", "杭州", "武汉", "西安"];
const csvLine = (at) => `${20261000000000000 + at},2026-${String((at % 12) + 1).padStart(2, "0")}-${String((at % 28) + 1).padStart(2, "0")},客户${at % 500},${cities[at % 8]},${["已付款", "待发货", "已完成"][at % 3]},${(at % 5) + 1},${((at * 13) % 1000) + 0.5},备注 ${at}`;
async function make(file, head, line) {
  const handle = await fs.open(file, "w");
  try {
    let written = head ? (await handle.write(Buffer.from(head))).bytesWritten : 0;
    let at = 0;
    while (written < MEGABYTES * 1024 * 1024) {
      const block = Buffer.from(`${Array.from({ length: 20000 }, () => line(at++)).join("\n")}\n`);
      written += (await handle.write(block)).bytesWritten;
    }
  } finally {
    await handle.close();
  }
}

const median = (values) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
const meta = { read: async () => ({}), change: async () => {} };
const quiet = { warn() {}, info() {} };
async function measure(name, format) {
  const file = path.join(temporary, name);
  const tablesAt = path.join(temporary, `${name}.table.json`);
  const tables = createFolderTables({ fileOf: () => tablesAt, write: (target, text) => fs.writeFile(target, text), logger: quiet });
  const open = async (withTables) => {
    const docs = createDataDocs({ fileOf: () => file, recordOf: () => ({ format, path: name }), meta, tables: withTables ? tables : null, logger: quiet });
    const started = performance.now();
    const shown = await docs.opened("d");
    const took = performance.now() - started;
    docs.close();
    return { took, shown };
  };
  await open(false); // the file's first bytes in the system's cache, as the gate measures it
  const without = [];
  const withTables = [];
  let shown = null;
  for (let run = 0; run < RUNS; run++) {
    without.push((await open(false)).took);
    const made = await open(true);
    withTables.push(made.took);
    shown = made.shown;
  }
  const before = median(without);
  const after = median(withTables);
  const kinds = shown.table.columns.map((column) => `${column.key ?? (shown.first.header ?? [])[column.at] ?? column.at}:${column.type}`).join(" ");
  console.log(`${name} (${Math.round((await fs.stat(file)).size / 1048576)} MB): first window ${before.toFixed(1)} ms without, ${after.toFixed(1)} ms with the kinds (median of ${RUNS}; +${(after - before).toFixed(1)} ms, ${(((after - before) / before) * 100).toFixed(0)}%); the first with them ${withTables[0].toFixed(1)} ms (no table.json yet: guessed, written after); ${kinds}`);
}

try {
  await make(path.join(temporary, "big.jsonl"), "", jsonlLine);
  await measure("big.jsonl", "jsonl");
  await fs.rm(path.join(temporary, "big.jsonl"));
  await make(path.join(temporary, "big.csv"), "订单号,日期,客户,城市,状态,数量,单价,备注\n", csvLine);
  await measure("big.csv", "csv");
} finally {
  await fs.rm(temporary, { recursive: true, force: true });
}
