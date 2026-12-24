// Usage: node --max-old-space-size=1500 tests/probes/registry-store-scale.mjs [--records 117400] [--runs 3] [--folder <an empty folder>]
//
// What each call of the registry's store costs (src/server/registry-store.mjs), on a data folder of --records made-up records: a shard
// of one, one of 3,000 and one of all the rest. First as it was before 0.5.4, the shard's files.json read, and written whole for any
// change; then the move of all three into files.db, a command's (on its own thread) and a server's (in the worker); then every
// call for 1, 3,000 and all of them. A server's lines say the longest the event loop was held besides (`held`, a loop of
// setImmediate watching: the longest between two of its turns). The middle of --runs of each. Writes nothing outside its folder (a
// temporary one, taken away after). One process, up to a minute a run; not part of kit:check.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { newFileId, newFolderId } from "../../src/core/ids.mjs";
import { openRegistryStore, openRegistryStoreSync } from "../../src/server/registry-store.mjs";

const flag = (name, otherwise) => {
  const at = process.argv.indexOf(name);
  return at < 0 ? otherwise : process.argv[at + 1];
};
const total = Number(flag("--records", 117_400));
const runs = Number(flag("--runs", 3));
const given = flag("--folder", null);
const base = given ? path.resolve(given) : fs.mkdtempSync(path.join(os.tmpdir(), "gallery-store-scale-"));
fs.mkdirSync(base, { recursive: true });
if (fs.readdirSync(base).length) throw new Error(`${base} is not empty`);
const logger = { warn() {} };

const middle = (times) => [...times].sort((a, b) => a - b)[times.length >> 1];
const said = new Map(); // name -> { ms: [], held: [] }
const note = (name, ms, held = null) => {
  if (!said.has(name)) said.set(name, { ms: [], held: [] });
  said.get(name).ms.push(ms);
  if (held !== null) said.get(name).held.push(held);
};
const once = (name, run) => {
  const from = performance.now();
  const answer = run();
  note(name, performance.now() - from);
  return answer;
};
// `run()` with the event loop watched.
const watched = async (name, run) => {
  let last = performance.now();
  let held = 0;
  let going = true;
  const look = () => {
    const now = performance.now();
    held = Math.max(held, now - last);
    last = now;
    if (going) setImmediate(look);
  };
  await new Promise((resolve) => setImmediate(resolve));
  last = performance.now();
  setImmediate(look);
  const from = performance.now();
  const answer = await run();
  const took = performance.now() - from;
  look();
  going = false;
  note(name, took, held);
  return answer;
};

const kinds = ["md", "md", "json", "txt", "csv", "png"];
const recordOf = (at) => ({
  relativePath: `area-${at % 13}/set-${String(Math.floor(at / 40)).padStart(5, "0")}/step ${at % 40}/item-${String(at).padStart(6, "0")}.${kinds[at % 6]}`,
  format: ["markdown", "markdown", "json", "text", "csv", "image"][at % 6],
  evidence: { size: 100 + at, mtimeMs: 1766000000000 + at + 0.25, ino: String(281474976710656 + at), dev: "3355443200", birthtimeNs: String(1766000000000000000n + BigInt(at)), sha256: at % 5 ? null : "0".repeat(56) + String(at).padStart(8, "0"), nativeId: null },
  state: "present", nativeId: null, created: "2026-12-01T08:00:00.000Z", revision: at.toString(16).padStart(8, "0"),
});
const shards = [[1, newFolderId()], [3000, newFolderId()], [total - 3001, newFolderId()]];
let next = 0;
const samples = new Map(shards.map(([count, shard]) => [shard, Object.fromEntries(Array.from({ length: count }, () => [newFileId(), recordOf(next++)]))]));
const changed = (shard, state) => Object.entries(samples.get(shard)).map(([id, record]) => ({ id, shard, record: { ...record, state } }));
const words = (count) => count.toLocaleString("en-US");
const write = (data) => {
  for (const [count, shard] of shards) {
    const file = path.join(data, "folders", shard, "files.json");
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `${JSON.stringify({ version: 1, files: samples.get(shard) }, null, 1)}\n`);
    if (data.endsWith("before")) {
      for (let run = 0; run < runs; run++) {
        const value = once(`before: a files.json of ${words(count)} read`, () => JSON.parse(fs.readFileSync(file, "utf8")));
        once(`before: one change in a files.json of ${words(count)}`, () => {
          const text = `${JSON.stringify(value, null, 1)}\n`;
          const handle = fs.openSync(`${file}.tmp`, "w");
          fs.writeSync(handle, text);
          fs.fsyncSync(handle);
          fs.closeSync(handle);
          fs.renameSync(`${file}.tmp`, file);
        });
      }
    }
  }
};

try {
  write(path.join(base, "before"));
  let data = null;
  for (let run = 0; run < runs; run++) {
    const command = path.join(base, `command-${run}`);
    write(command);
    await once(`the move of ${words(total)}, a command's`, () => openRegistryStoreSync({ data: command, logger })).close();
    fs.rmSync(command, { recursive: true, force: true });
    if (data) fs.rmSync(data, { recursive: true, force: true });
    data = path.join(base, `server-${run}`);
    write(data);
    await (await watched(`the move of ${words(total)}, a server's`, () => openRegistryStore({ data, logger }))).close();
  }
  console.log(`files.db of ${words(total)} records: ${(fs.statSync(path.join(data, "files.db")).size / 1e6).toFixed(0)} MB`);
  for (let run = 0; run < runs; run++) {
    const command = once("open, a command's", () => openRegistryStoreSync({ data, logger }));
    const server = await watched("open, a server's", () => openRegistryStore({ data, logger }));
    once("changes(), nothing new (1,000 times)", () => {
      for (let at = 0; at < 1000; at++) server.changes();
    });
    const some = Object.keys(samples.get(shards[2][1])).filter((_, at) => at % 117 === 0).slice(0, 1000);
    once("get() (1,000 of them)", () => some.forEach((id) => server.get(id)));
    once("shards()", () => server.shards());
    for (const [count, shard] of shards) {
      const many = words(count);
      once(`read() of ${many}`, () => server.read(shard));
      await watched(`readSlices() of ${many}`, () => server.readSlices(shard));
      const state = run % 2 ? "present" : "missing";
      const rows = changed(shard, state);
      const mine = await watched(`write() of ${many}, a server's`, () => server.write({ put: rows }));
      if (!mine.written) throw new Error("not written");
      once(`changes() of ${many}`, () => command.changes());
      const theirs = once(`writeNow() of ${many}, a command's`, () => command.writeNow({ put: rows }));
      if (!theirs.written) throw new Error("not written");
      server.changes();
    }
    // 3,000 records here and there in the large shard: a branch switched.
    const scattered = changed(shards[2][1], "present").filter((_, at) => at % 38 === 0).slice(0, 3000);
    await watched(`write() of ${words(scattered.length)} here and there, a server's`, () => server.write({ put: scattered }));
    command.changes();
    fs.readdirSync(data).filter((name) => name.includes(".backup-")).forEach((name) => fs.rmSync(path.join(data, name)));
    await watched("backup(), a server's", () => server.backup());
    await watched("close(), a server's", () => server.close());
    once("close(), a command's", () => void command.close());
  }
  for (const [name, { ms, held }] of said) console.log(`${name.padEnd(58)} ${middle(ms).toFixed(1).padStart(9)} ms${held.length ? `   held ${middle(held).toFixed(1).padStart(7)} ms (at most ${Math.max(...held).toFixed(1)})` : ""}`);
} finally {
  fs.rmSync(base, { recursive: true, force: true, maxRetries: 5 });
}
