import { removedAtExit } from "./workspace-env.mjs";
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { newFileId, newFolderId } from "../../src/core/ids.mjs";
import { STORE_VERSION } from "../../src/server/registry-db.mjs";
import { NOTE_FILE, fromSource } from "../../src/server/registry-prepare.mjs";
import { SMALL, openRegistryStore, openRegistryStoreSync } from "../../src/server/registry-store.mjs";
import { sqlite } from "../../src/server/sqlite.mjs";
import { dataDirectory } from "../../src/shared/gallery-paths.mjs";

// The registry's store (src/server/registry-store.mjs, its header the promises held here): records kept as they were given, over any
// shards in one write; what another process wrote taken in and never written over; the records of before 0.5.4 moved in from their
// files.json, the process ended at every step of it and started again; a files.json that comes back; an older Gallery running; a
// newer one's database refused; a broken one made again; a full disk, a folder that may not be written, a disk with no WAL; the
// day's backup. This file run with an argument is one of the other processes.

const child = process.argv[2];
const self = fileURLToPath(import.meta.url);
const quiet = { warn() {} };

if (child === "stop-at") {
  // The store opened, the process ended outright as step number `at` comes.
  const [data, at] = process.argv.slice(3);
  let count = 0;
  const store = openRegistryStoreSync({ data, logger: quiet, step: () => {
    if (++count === Number(at)) process.kill(process.pid, "SIGKILL");
  } });
  await store.close();
  process.exit(0);
}
if (child === "write") {
  // `rounds` records of its own, and one record both processes count up: each made again on what the other wrote.
  const [data, shard, shared, rounds] = process.argv.slice(3);
  const store = openRegistryStoreSync({ data, logger: quiet });
  let again = 0;
  for (let round = 0; round < Number(rounds); round++) {
    const own = { id: newFileId(), shard, record: { relativePath: `${process.pid}-${round}.md`, state: "present" } };
    for (;;) {
      store.changes();
      const { record } = store.get(shared);
      if (store.writeNow({ put: [own, { id: shared, shard, record: { ...record, count: record.count + 1 } }] }).written) break;
      again++;
    }
  }
  await store.close();
  console.log(again);
  process.exit(0);
}
if (child === "hold") {
  // The right to write held until this process is told to let go.
  const { DatabaseSync } = sqlite();
  const db = new DatabaseSync(process.argv[3]);
  db.exec("BEGIN IMMEDIATE");
  process.stdout.write("held");
  await new Promise((resolve) => process.stdin.once("data", resolve));
  db.exec("COMMIT");
  process.exit(0);
}
if (child === "older") {
  // An older Gallery's server, as its record and its answer say.
  const [data, version] = process.argv.slice(3);
  const server = http.createServer((request, response) => response.end(JSON.stringify({ token: "t", server: { pid: process.pid } })));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  fs.writeFileSync(path.join(data, "server.json"), JSON.stringify({ port: server.address().port, pid: process.pid, token: "t", version }));
  process.stdout.write("up");
  await new Promise((resolve) => process.stdin.once("data", resolve));
  process.exit(0);
}

const temporary = removedAtExit(fs.mkdtempSync(path.join(os.tmpdir(), "gallery-registry-store-")));
let places = 0;
const place = (name) => {
  const data = path.join(temporary, `${++places}-${name}`);
  fs.mkdirSync(data, { recursive: true });
  return data;
};
const start = async (...args) => {
  const running = spawn(process.execPath, [self, ...args], { stdio: ["pipe", "pipe", "inherit"], windowsHide: true });
  const ended = new Promise((resolve) => running.once("exit", resolve));
  await new Promise((resolve) => running.stdout.once("data", resolve));
  return { release: async () => {
    running.stdin.write("go");
    await ended;
  } };
};
const record = (relativePath, more = {}) => ({
  relativePath, format: "markdown", evidence: { size: 12, mtimeMs: 1766000000000.25, ino: "281474976710656", dev: "7", birthtimeNs: null, sha256: null, nativeId: null },
  state: "present", nativeId: null, created: "2026-12-01T00:00:00.000Z", revision: "0a1b2c", ...more,
});
const put = (shard, entries) => Object.entries(entries).map(([id, each]) => ({ id, shard, record: each }));
const plain = (map) => Object.fromEntries([...map].sort(([a], [b]) => (a < b ? -1 : 1)));
const sorted = (entries) => plain(new Map(Object.entries(entries)));
const shardFile = (data, shard) => (shard === "" ? path.join(data, "loose", "files.json") : path.join(data, "folders", shard, "files.json"));
const writeShard = (data, shard, files, { at = null, name = "" } = {}) => {
  const file = `${shardFile(data, shard)}${name}`;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof files === "string" ? files : `${JSON.stringify({ version: 1, files }, null, 1)}\n`);
  if (at !== null) fs.utimesSync(file, at / 1000, at / 1000);
  return file;
};
const everything = (folder) => {
  const found = {};
  const walk = (at) => {
    for (const entry of fs.readdirSync(at, { withFileTypes: true })) {
      const full = path.join(at, entry.name);
      if (entry.isDirectory()) {
        found[`${path.relative(folder, full)}/`] = true;
        walk(full);
      } else found[path.relative(folder, full)] = fs.readFileSync(full).toString("base64");
    }
  };
  walk(folder);
  return found;
};
const names = (folder, pattern) => fs.readdirSync(folder).filter((name) => pattern.test(name));
const [A, B, C] = [newFolderId(), newFolderId(), newFolderId()];
const ids = (count) => Array.from({ length: count }, () => newFileId());

// ---------- records kept, written over any shards at once ----------
{
  const data = place("records");
  let store = openRegistryStoreSync({ data });
  assert.equal(store.mode, "wal");
  assert.equal(store.only, null);
  assert.deepEqual(store.shards(), []);
  assert.equal(store.read(A).size, 0);
  assert.equal(store.changes(), null);
  const [one, two, loose] = ids(3);
  const odd = record("项目/\ud800 半个字.md", { later: { a: [1, null, "é"] }, trashed: "t1", merged: ids(2) }); // a name with half a pair in it, a field nothing here knows
  assert.deepEqual(await store.write({ put: [{ id: one, shard: A, record: odd }, { id: two, shard: B, record: record("b.md") }, { id: loose, shard: "", record: record("C:\\x\\alone.md") }], facts: { "large.a": "1" } }), { written: true });
  assert.equal(store.changes(), null, "its own writes are no news");
  await store.close();
  store = openRegistryStoreSync({ data });
  assert.deepEqual(plain(store.read(A)), { [one]: odd });
  assert.deepEqual(store.get(loose), { shard: "", record: record("C:\\x\\alone.md") });
  assert.deepEqual(new Set(store.shards()), new Set(["", A, B]));
  assert.equal(store.fact("large.a"), "1");
  assert.equal(store.fact("large.b"), null);
  // Across folders: one row, one write.
  assert.deepEqual(store.writeNow({ put: [{ id: one, shard: B, record: odd }], remove: [two, newFileId()], facts: { "large.a": null } }), { written: true });
  assert.equal(store.read(A).size, 0);
  assert.deepEqual(plain(store.read(B)), { [one]: odd });
  assert.equal(store.get(two), null);
  assert.equal(store.fact("large.a"), null);
  // The record as it was at the call, whatever becomes of it after.
  const changing = record("before.md");
  const writing = store.write({ put: [{ id: two, shard: A, record: changing }] });
  changing.relativePath = "after.md";
  await writing;
  assert.equal(store.get(two).record.relativePath, "before.md");
  assert.deepEqual(await store.write({}), { written: true });
  await store.close();
  // A folder new since the move has the place of its files.json taken too.
  assert.ok(fs.existsSync(path.join(shardFile(data, A), NOTE_FILE)));
  assert.ok(fs.existsSync(path.join(shardFile(data, ""), NOTE_FILE)));
}

// ---------- the server's: what takes long in the worker ----------
{
  const data = place("away");
  const store = await openRegistryStore({ data });
  const many = Object.fromEntries(ids(SMALL * 40).map((id, at) => [id, record(`n/${at}.md`)]));
  let turns = 0;
  const ticking = setInterval(() => turns++, 1);
  const first = store.write({ put: put(A, many) });
  const [id] = Object.keys(many);
  const after = store.write({ put: [{ id, shard: A, record: record("later.md") }] }); // a small one while a large one is on its way: after it
  assert.throws(() => store.writeNow({ remove: [id] }), /on its way/);
  assert.deepEqual(await Promise.all([first, after]), [{ written: true }, { written: true }]);
  clearInterval(ticking);
  assert.ok(turns > 0, "the event loop had its turns");
  assert.equal(store.changes(), null, "what its worker wrote is its own");
  const expected = { ...many, [id]: record("later.md") };
  assert.deepEqual(plain(store.read(A)), sorted(expected));
  // Read in slices, written to meanwhile: the shard as it is at the end.
  const other = openRegistryStoreSync({ data });
  const clock = performance.now;
  let ahead = 0;
  performance.now = () => clock.call(performance) + (ahead += 10); // (each slice as long as one may be: a turn after each)
  const slices = store.readSlices(A);
  performance.now = clock;
  const [came] = ids(1);
  other.writeNow({ put: [{ id: came, shard: A, record: record("came.md") }, { id, shard: B, record: record("gone to b.md") }], remove: [Object.keys(many)[5]] });
  delete expected[id];
  delete expected[Object.keys(many)[5]];
  assert.deepEqual(plain(await slices), sorted({ ...expected, [came]: record("came.md") }));
  await other.close();
  const last = store.write({ put: put(C, Object.fromEntries(ids(SMALL + 1).map((each) => [each, record(`${each}.md`)]))) });
  await store.close(); // waits for what is on its way
  await last;
  const again = openRegistryStoreSync({ data });
  assert.equal(again.read(C).size, SMALL + 1);
  await again.close();
}

// ---------- two at once ----------
{
  const data = place("two");
  const [x, y, z] = ids(3);
  const mine = openRegistryStoreSync({ data });
  mine.writeNow({ put: [...put(A, { [x]: record("x.md"), [y]: record("y.md") }), ...put(B, { [z]: record("z.md") })] });
  const theirs = openRegistryStoreSync({ data });
  theirs.writeNow({ put: put(A, { [x]: record("x2.md") }), remove: [y] });
  // Written over nothing it has not seen: the same record, another of the same shard; another shard's is no matter.
  assert.deepEqual(mine.writeNow({ put: put(A, { [x]: record("x3.md") }) }), { written: false });
  assert.deepEqual(mine.writeNow({ put: put(A, { [newFileId()]: record("new.md") }) }), { written: false });
  assert.deepEqual(mine.writeNow({ remove: [y] }), { written: false });
  assert.equal(mine.get(x).record.relativePath, "x2.md");
  assert.deepEqual(mine.writeNow({ put: put(B, { [z]: record("z2.md") }) }), { written: true });
  const news = mine.changes();
  assert.equal(news.whole, false);
  assert.deepEqual(news.rows, [{ id: x, shard: A, record: record("x2.md") }, { id: y, shard: A, record: null }], "the others' rows, and none of its own written since");
  assert.equal(mine.changes(), null);
  assert.deepEqual(mine.writeNow({ put: put(A, { [x]: record("x3.md") }) }), { written: true });
  // To another folder: told by the row's new shard.
  assert.equal(theirs.changes().rows.length, 2);
  theirs.writeNow({ put: put(B, { [x]: record("x4.md") }) });
  assert.deepEqual(mine.writeNow({ put: put(C, { [x]: record("x5.md") }) }), { written: false });
  assert.deepEqual(mine.changes().rows, [{ id: x, shard: B, record: record("x4.md") }]);
  await theirs.close();

  // Two processes writing as fast as they can: nobody's is lost.
  const shared = newFileId();
  mine.writeNow({ put: put(C, { [shared]: { ...record("shared.md"), count: 0 } }) });
  const rounds = 60;
  const runs = await Promise.all([0, 1].map(() => new Promise((resolve) => {
    const running = spawn(process.execPath, [self, "write", data, C, shared, String(rounds)], { stdio: ["ignore", "pipe", "inherit"], windowsHide: true });
    running.once("exit", resolve);
  })));
  assert.deepEqual(runs, [0, 0]);
  assert.equal(mine.get(shared).record.count, rounds * 2);
  assert.equal(mine.read(C).size, rounds * 2 + 1);
  assert.equal(mine.changes().rows.length, rounds * 2 + 1);

  // One that holds the database: waited for a while, then said; the server's thread goes on meanwhile.
  const holder = await start("hold", path.join(data, "files.db"));
  const brief = openRegistryStoreSync({ data, wait: 150 });
  assert.throws(() => brief.writeNow({ remove: [x] }), (error) => error.code === "BUSY" && /请稍后再试/.test(error.message) && /try again in a moment/.test(error.message));
  await brief.close();
  const server = await openRegistryStore({ data });
  let turns = 0;
  const ticking = setInterval(() => turns++, 5);
  const waiting = server.write({ remove: [x] });
  await new Promise((resolve) => setTimeout(resolve, 400));
  assert.ok(turns > 10, `the thread is not held while another writes (${turns} turns)`);
  await holder.release();
  assert.deepEqual(await waiting, { written: true });
  clearInterval(ticking);
  assert.equal(server.get(x), null);
  await server.close();
  await mine.close();
}

// ---------- the move from files.json ----------
// Two folders and the loose files; a file id in both folders (its file is in B's); a name with half a pair; an entry that is none;
// B's file does not read and its previous version does.
const rootA = path.join(temporary, "root-a");
const rootB = path.join(temporary, "root-b");
fs.mkdirSync(rootA);
fs.mkdirSync(rootB);
const [both, half] = ids(2);
fs.writeFileSync(path.join(rootB, "both.md"), "# here\n");
const old = {
  [A]: { ...Object.fromEntries(ids(300).map((id, at) => [id, record(`文档/${at % 7}/第 ${at} 篇.md`, at % 50 ? {} : { state: "missing", missingSince: "2026-12-20T00:00:00.000Z" })])), [both]: record("was here.md"), [half]: record("\udc00.md", { strange: [{ deep: true }] }) },
  [B]: { ...Object.fromEntries(ids(20).map((id, at) => [id, record(`b-${at}.json`, { format: "json" })])), [both]: record("both.md") },
  "": Object.fromEntries(ids(3).map((id, at) => [id, record(path.join(temporary, `alone-${at}.md`))])),
};
const moved = { ...old, [A]: { ...old[A] } };
delete moved[A][both];
function dataOfBefore(name) {
  const data = place(name);
  fs.writeFileSync(path.join(data, "folders.json"), JSON.stringify({ version: 2, folders: [{ id: A, root: rootA, added: "2026-12-01T00:00:00.000Z" }, { id: B, root: rootB, added: "2026-12-01T00:00:00.000Z" }] }));
  writeShard(data, A, { ...old[A], "not-an-id": { relativePath: "x" } });
  writeShard(data, A, { [half]: record("older.md") }, { name: ".prev" });
  writeShard(data, B, "{ \"version\": 1, \"files\": { cut of");
  writeShard(data, B, old[B], { name: ".prev" });
  writeShard(data, "", old[""]);
  return data;
}
const holdsMoved = (store, text = "") => {
  for (const shard of [A, B, ""]) assert.deepEqual(plain(store.read(shard)), sorted(moved[shard]), `${text}: shard ${JSON.stringify(shard)}`);
  assert.equal(store.shards().reduce((sum, shard) => sum + store.read(shard).size, 0), 301 + 21 + 3, `${text}: none twice`);
};
const putAway = (data) => {
  for (const shard of [A, B, ""]) {
    const file = shardFile(data, shard);
    assert.ok(fs.statSync(file).isDirectory(), `a folder in the place of ${file}`);
    assert.match(fs.readFileSync(path.join(file, NOTE_FILE), "utf8"), /升级到最新版本[\s\S]*update it to the latest one/);
    assert.equal(names(path.dirname(file), /^files\.json\.lock$/).length, 0, "the old lock let go");
  }
};
{
  const data = dataOfBefore("move");
  const before = fs.readFileSync(shardFile(data, A));
  const lines = [];
  const steps = [];
  const store = openRegistryStoreSync({ data, logger: { warn: (line) => lines.push(line) }, step: (name) => steps.push(name) });
  holdsMoved(store, "moved");
  assert.equal(store.lost(A), false);
  await store.close();
  putAway(data);
  assert.deepEqual(fs.readFileSync(`${shardFile(data, A)}.before-0.5.4`), before, "the old file as it was");
  assert.ok(fs.existsSync(`${shardFile(data, A)}.before-0.5.4.prev`));
  assert.ok(lines.some((line) => /325 records moved from 3 files\.json/.test(line)) && lines.some((line) => /1 records were in two folders/.test(line)) && lines.some((line) => /1 entries/.test(line)) && lines.some((line) => /previous version/.test(line)), lines.join("\n"));
  const unchanged = everything(data);
  const again = openRegistryStoreSync({ data, logger: { warn: (line) => assert.fail(line) } });
  holdsMoved(again, "opened again");
  await again.close();
  assert.deepEqual(everything(data), unchanged, "done once");

  // The process ended outright at each step, and started again: every record there, once.
  assert.ok(steps.includes("written") && steps.includes("committed") && steps.filter((name) => name.startsWith("put:")).length === 3, steps.join(" "));
  for (let at = 1; at <= steps.length; at++) {
    const cut = dataOfBefore(`cut-${steps[at - 1].replace(/\W/g, "-")}`);
    const ended = spawnSync(process.execPath, [self, "stop-at", cut, String(at)], { windowsHide: true, encoding: "utf8" });
    assert.notEqual(ended.status, 0, `ended at ${steps[at - 1]}: ${ended.stderr}`);
    if (at <= steps.indexOf("written") + 1) assert.deepEqual(fs.readFileSync(shardFile(cut, A)), before, `${steps[at - 1]}: the old file untouched until the database counts`);
    const next = at % 2 ? openRegistryStoreSync({ data: cut, logger: quiet }) : await openRegistryStore({ data: cut, logger: quiet });
    assert.equal(next.mode, "wal", `cut at ${steps[at - 1]}`);
    holdsMoved(next, `cut at ${steps[at - 1]}`);
    await next.close();
    putAway(cut);
    assert.equal(names(path.dirname(shardFile(cut, A)), /^files\.json\.before/).length, 2, "put away once, its previous version beside it");
  }
}
{
  // Neither the file nor its previous version reads: the shard is asked of origin.json; nothing else is held up.
  const data = place("neither");
  writeShard(data, A, "gone");
  writeShard(data, A, "gone too", { name: ".prev" });
  writeShard(data, B, old[B]);
  const store = await openRegistryStore({ data, logger: quiet });
  assert.equal(store.lost(A), true);
  assert.equal(store.lost(B), false);
  assert.equal(store.read(B).size, 21);
  const [found] = ids(1);
  assert.deepEqual(await store.write({ put: put(A, { [found]: record("found.md") }), mended: [A] }), { written: true });
  assert.equal(store.lost(A), false);
  await store.close();
  assert.equal(fs.readFileSync(`${shardFile(data, A)}.before-0.5.4`, "utf8"), "gone");
}
{
  // An older Gallery in the middle of a change: its lock waited for (one that runs), taken from one that has ended.
  const data = dataOfBefore("locked");
  fs.writeFileSync(`${shardFile(data, B)}.lock`, "999999 a process that ended");
  fs.writeFileSync(`${shardFile(data, A)}.lock`, `${process.pid} the change`);
  const opening = openRegistryStore({ data, logger: quiet });
  await new Promise((resolve) => setTimeout(resolve, 500));
  assert.ok(fs.statSync(shardFile(data, A)).isFile(), "nothing moved under it");
  const files = { ...old[A], [half]: record("written while it waited.md") };
  writeShard(data, A, files);
  fs.rmSync(`${shardFile(data, A)}.lock`);
  const store = await opening;
  assert.equal(store.get(half).record.relativePath, "written while it waited.md");
  await store.close();
}

{
  // A folder's data of before 0.5.0 under its old id is left as it is for its own move (state-migration.mjs, which writes its records here).
  const data = place("old-id");
  fs.mkdirSync(path.join(data, "folders", "fp-0a1b2c"), { recursive: true });
  fs.mkdirSync(path.join(data, "folders", B), { recursive: true });
  const store = openRegistryStoreSync({ data, logger: quiet });
  assert.deepEqual(fs.readdirSync(path.join(data, "folders", "fp-0a1b2c")), []);
  assert.ok(fs.statSync(shardFile(data, B)).isDirectory());
  await store.close();
}

// ---------- a files.json that comes back ----------
{
  const data = place("back");
  const day = 24 * 60 * 60 * 1000;
  const time = Date.now() - 10 * day;
  const [same, movedOn, onlyDb, came, merged, into] = ids(6);
  const first = { [same]: record("same.md"), [movedOn]: record("old place.md"), [merged]: record("merged.md") };
  const file = writeShard(data, A, first, { at: time });
  let store = openRegistryStoreSync({ data, logger: quiet });
  store.writeNow({ put: put(A, { [movedOn]: record("new place.md"), [onlyDb]: record("made since.md"), [into]: record("into.md", { merged: [merged] }) }), remove: [merged] });
  await store.close();
  const held = plain(openRegistryStoreSync({ data }).read(A));
  // The one moved, put back by hand: nothing in it is new.
  fs.rmSync(file, { recursive: true });
  fs.renameSync(`${file}.before-0.5.4`, file);
  store = openRegistryStoreSync({ data, logger: quiet });
  assert.deepEqual(plain(store.read(A)), held);
  await store.close();
  assert.ok(fs.statSync(file).isDirectory());
  // An old copy with other words: what came after it stays, a record it alone has is taken in, a merged one is not brought back.
  fs.rmSync(file, { recursive: true });
  writeShard(data, A, { ...first, [came]: record("from the copy.md") }, { at: time - day });
  store = openRegistryStoreSync({ data, logger: quiet });
  assert.deepEqual(plain(store.read(A)), sorted({ ...held, [came]: record("from the copy.md") }));
  await store.close();
  assert.equal(names(path.dirname(file), /^files\.json\.before-0\.5\.4/).length, 2, "each kept");
  // An older Gallery run on it since: its records are the newer, none of the database's own is lost; two at one path are told
  // apart by what is kept of them.
  fs.rmSync(file, { recursive: true });
  const [again, plainTwin] = ids(2);
  fs.mkdirSync(path.join(data, "documents", onlyDb, "history"), { recursive: true });
  writeShard(data, A, { [same]: record("same, renamed since.md"), [movedOn]: record("into.md"), [again]: record("made since.md"), [plainTwin]: record("from the copy.md") }, { at: Date.now() + day });
  store = openRegistryStoreSync({ data, logger: quiet });
  const now = store.read(A);
  assert.equal(now.get(same).relativePath, "same, renamed since.md");
  assert.equal(now.get(onlyDb).state, "present", "the one with a history keeps its path");
  assert.equal(now.get(again).state, "missing");
  assert.equal(now.get(plainTwin).state, "present", "of two with nothing kept, the one written last");
  assert.equal(now.get(came).state, "missing");
  assert.equal(now.get(movedOn).state, "present");
  assert.equal(now.get(into).state, "missing");
  assert.equal(now.size, 7);
  assert.equal(new Set([...now.values()].filter((each) => each.state === "present").map((each) => each.relativePath)).size, 4, "one present at a path");
  // Both with something kept: the later has the path, the other waits to be confirmed.
  await store.close();
  for (const id of [came, plainTwin]) fs.mkdirSync(path.join(data, "documents", id, "history"), { recursive: true });
  fs.rmSync(file, { recursive: true });
  writeShard(data, A, { [came]: record("from the copy.md") }, { at: Date.now() + 2 * day });
  store = openRegistryStoreSync({ data, logger: quiet });
  assert.equal(store.get(came).record.state, "present");
  assert.equal(store.get(plainTwin).record.state, "pending");
  assert.ok(store.get(plainTwin).record.missingSince);
  await store.close();
}

// ---------- an older Gallery is running on it ----------
{
  const data = dataOfBefore("older");
  const older = await start("older", data, "0.5.3");
  const unchanged = everything(data);
  for (const open of [openRegistryStoreSync, openRegistryStore]) {
    const store = await open({ data, logger: quiet });
    assert.equal(store.only, "older");
    holdsMoved(store, "read as it is");
    assert.throws(() => store.writeNow({ remove: [half] }), (error) => error.code === "OLDER" && /0\.5\.3/.test(error.message) && /先升级或退出它/.test(error.message) && /Update or quit it/.test(error.message));
    await assert.rejects(store.write({ remove: [half] }), { code: "OLDER" });
    assert.equal(store.changes(), null);
    await store.close();
  }
  assert.deepEqual(everything(data), unchanged, "nothing moved, nothing made");
  await older.release();
  const store = openRegistryStoreSync({ data, logger: quiet }); // its record left behind, its process gone
  assert.equal(store.only, null);
  holdsMoved(store, "moved once it has ended");
  await store.close();
}

{
  // One run on it after the move, its files.json in the folders' places again: what it wrote and what the database has, both read.
  const data = dataOfBefore("older-again");
  let store = openRegistryStoreSync({ data, logger: quiet });
  const [mine, its] = ids(2);
  store.writeNow({ put: put(C, { [mine]: record("mine.md") }) });
  await store.close();
  fs.rmSync(shardFile(data, B), { recursive: true });
  writeShard(data, B, { ...old[B], [its]: record("its.md") }, { at: Date.now() + 60_000 });
  const older = await start("older", data, "0.5.1");
  store = await openRegistryStore({ data, logger: quiet });
  assert.equal(store.only, "older");
  assert.equal(store.get(mine).shard, C);
  assert.equal(store.get(its).shard, B);
  assert.equal(store.read(A).size, 301);
  await store.close();
  await older.release();
  store = await openRegistryStore({ data, logger: quiet });
  assert.equal(store.only, null);
  assert.equal(store.get(its).shard, B);
  assert.equal(store.get(mine).shard, C);
  await store.close();
}

// ---------- the installed Gallery's data folder, this one run from its source ----------
{
  // 2026-12-23: a test's command, the data folder not set, moved the owner's records, and the 0.5.3 installed could read none.
  const data = dataOfBefore("installed");
  const settings = { installed: process.platform === "win32" ? data.toUpperCase() : data };
  const unchanged = everything(data);
  for (const open of [openRegistryStoreSync, openRegistryStore]) {
    const store = await open({ data, logger: quiet, settings });
    assert.equal(store.only, "source");
    holdsMoved(store, "read as it is");
    assert.throws(() => store.writeNow({ remove: [half] }), (error) => error.code === "SOURCE" && /GALLERY_DATA_DIR/.test(error.message) && /installed Gallery's data/.test(error.message));
    await store.close();
  }
  assert.deepEqual(everything(data), unchanged, "nothing moved, nothing made");
  assert.equal(fromSource(data, { ...settings, env: { GALLERY_MOVE_RECORDS: "1" } }), false, "unless it is asked for");
  assert.equal(fromSource(data), false, "another data folder");
  assert.equal(fromSource(dataDirectory({ env: {}, home: os.userInfo().homedir })), true, "the user's own, whatever USERPROFILE says");
}

// ---------- a newer Gallery's database ----------
{
  const data = place("newer");
  await openRegistryStoreSync({ data }).close();
  const { DatabaseSync } = sqlite();
  const db = new DatabaseSync(path.join(data, "files.db"));
  db.exec(`DROP TABLE records; PRAGMA user_version = ${STORE_VERSION + 1}`);
  db.close();
  const [stray] = ids(1);
  writeShard(data, A, { [stray]: record("a.md") });
  const unchanged = everything(data);
  const newer = (error) => error.code === "NEWER" && /更新版本的 Gallery 写的/.test(error.message) && /written by a newer Gallery/.test(error.message);
  assert.throws(() => openRegistryStoreSync({ data }), newer);
  await assert.rejects(openRegistryStore({ data }), newer);
  assert.deepEqual(everything(data), unchanged, "not written, not set aside, nothing moved in");
  // A command says the words, and nothing else: no stack.
  const said = spawnSync(process.execPath, [fileURLToPath(new URL("../../src/cli/bin.mjs", import.meta.url)), "notes", self], { env: { ...process.env, GALLERY_DATA_DIR: data }, encoding: "utf8" });
  assert.equal(said.status, 1, said.stdout + said.stderr);
  assert.match(said.stderr, /^问题：这些数据是更新版本的 Gallery 写的.*\nThis data was written by a newer Gallery.*\n$/);
}

// ---------- a broken one ----------
const filled = async (name, count = 3000) => {
  const data = place(name);
  const files = Object.fromEntries(ids(count).map((id, at) => [id, record(`n/${String(at).padStart(5, "0")}.md`)]));
  writeShard(data, A, files);
  const store = openRegistryStoreSync({ data, logger: quiet });
  await store.close();
  return { data, files, file: path.join(data, "files.db") };
};
const spoil = (file, from, length) => {
  const handle = fs.openSync(file, "r+");
  fs.writeSync(handle, Buffer.alloc(length, 0xa5), 0, length, from);
  fs.closeSync(handle);
};
{
  // Its head: nothing of it reads. No backup yet: the renamed files.json.
  const { data, files, file } = await filled("head");
  spoil(file, 0, 4096);
  const lines = [];
  let store = openRegistryStoreSync({ data, logger: { warn: (line) => lines.push(line) } });
  assert.deepEqual(plain(store.read(A)), sorted(files));
  assert.equal(store.lost(A), true);
  assert.equal(store.lost(""), true);
  assert.ok(lines.some((line) => /is broken: set aside as files\.db\.unread-/.test(line)) && lines.some((line) => /taken from the renamed files\.json/.test(line)), lines.join("\n"));
  assert.equal(names(data, /^files\.db\.unread-\d+$/).length, 1, "kept, never deleted");
  // With a backup: that, and not the older files.
  const [since, after] = ids(2);
  store.writeNow({ put: put(A, { [since]: record("since.md") }), mended: [A, ""] });
  assert.match((await store.backup()).made, /files\.db\.backup-\d{4}-\d{2}-\d{2}$/);
  store.writeNow({ put: put(A, { [after]: record("after the backup.md") }) });
  await store.close();
  spoil(file, 0, 4096);
  const said = [];
  store = await openRegistryStore({ data, logger: { warn: (line) => said.push(line) } });
  assert.deepEqual(plain(store.read(A)), sorted({ ...files, [since]: record("since.md") }));
  assert.equal(store.lost(A), true, "what came after the backup is asked of origin.json");
  assert.ok(said.some((line) => /made again of files\.db\.backup-/.test(line)), said.join("\n"));
  await store.close();
  // Gone altogether: the same.
  fs.rmSync(file);
  store = openRegistryStoreSync({ data, logger: quiet });
  assert.equal(store.read(A).size, 3001);
  await store.close();
}
{
  // Pages in its middle: it opens, and a read finds it. Every row that still reads is kept, the newest of each.
  const { data, files, file } = await filled("middle");
  fs.rmSync(path.join(data, "folders", A), { recursive: true }); // (nothing else to take them from)
  const [first] = Object.keys(files);
  let store = openRegistryStoreSync({ data });
  store.writeNow({ put: put(A, { [first]: record("changed since.md") }) });
  await store.close();
  const { DatabaseSync } = sqlite();
  let db = new DatabaseSync(file, { readOnly: true });
  const page = db.prepare("PRAGMA page_size").get().page_size;
  db.close();
  const pages = fs.statSync(file).size / page;
  // A leaf of the table's rows in the middle (a page that begins with 0x0d), overwritten.
  const bytes = fs.readFileSync(file);
  let leaf = Math.floor(pages / 3);
  while (bytes[leaf * page] !== 0x0d) leaf++;
  spoil(file, leaf * page, page);
  store = openRegistryStoreSync({ data, logger: quiet });
  const read = store.read(A);
  assert.ok(read.size >= 2950 && read.size < 3000, `all but one page's rows (${read.size})`);
  for (const [id, each] of read) assert.deepEqual(each, id === first ? record("changed since.md") : files[id]);
  assert.deepEqual({ ...store.changes(), rows: null }, { whole: true, older: true, rows: null });
  assert.equal(store.changes(), null);
  assert.equal(store.lost(A), true);
  assert.equal(names(data, /^files\.db\.unread-\d+$/).length, 1);
  assert.deepEqual(store.writeNow({ put: put(A, files) }), { written: true });
  await store.close();
  db = new DatabaseSync(file);
  assert.equal(db.prepare("PRAGMA integrity_check").get().integrity_check, "ok");
  db.close();
  // The same found by a write, and by a read in slices.
  spoil(file, leaf * page, page);
  store = await openRegistryStore({ data, logger: quiet });
  assert.ok((await store.readSlices(A)).size >= 2950);
  assert.deepEqual(await store.write({ put: put(A, files) }), { written: false }, "what was worked out before is made again on what there is now");
  assert.equal(store.changes().whole, true);
  assert.deepEqual(await store.write({ put: put(A, files) }), { written: true });
  assert.equal(store.read(A).size, 3000);
  await store.close();
}
{
  // Broken while another process has it open: Windows renames no open file, so that is said; made again once it has been let go.
  const { data, files, file } = await filled("held", 300);
  const store = openRegistryStoreSync({ data, logger: quiet });
  const { DatabaseSync } = sqlite();
  const other = new DatabaseSync(file, { readOnly: true });
  other.prepare("SELECT count(*) FROM records").get();
  other.exec("PRAGMA locking_mode = NORMAL");
  fs.truncateSync(file, 8192);
  if (process.platform === "win32") assert.throws(() => store.read(A), (error) => error.code === "BROKEN" && /请退出所有 Gallery/.test(error.message) && /Quit every Gallery/.test(error.message));
  other.close();
  assert.deepEqual(plain(store.read(A)), sorted(files));
  assert.equal(store.changes().older, true);
  await store.close();
}
{
  // Cut off: the process ended while it was being made again is taken up at the next start.
  const { data, files, file } = await filled("cut-again");
  fs.truncateSync(file, 8192);
  for (const at of [1, 2]) {
    assert.notEqual(spawnSync(process.execPath, [self, "stop-at", data, String(at)], { windowsHide: true }).status, 0);
  }
  const store = openRegistryStoreSync({ data, logger: quiet });
  assert.deepEqual(plain(store.read(A)), sorted(files));
  await store.close();
}

// ---------- the backup ----------
{
  const { data, files } = await filled("backup", 200);
  let now = new Date(2026, 11, 20, 12).getTime();
  const store = openRegistryStoreSync({ data, now: () => now });
  const watching = openRegistryStoreSync({ data });
  assert.match((await store.backup()).made, /backup-2026-12-20$/);
  assert.deepEqual(await store.backup(), { kept: "today" });
  now += 24 * 60 * 60 * 1000;
  assert.deepEqual(await store.backup(), { kept: "unchanged" });
  const [gone] = Object.keys(files);
  store.writeNow({ remove: [gone] });
  assert.match((await store.backup()).made, /backup-2026-12-21$/);
  now += 40 * 24 * 60 * 60 * 1000;
  store.writeNow({ put: put(A, { [Object.keys(files)[1]]: record("x.md") }) });
  assert.match((await store.backup()).made, /backup-2027-01-30$/);
  assert.deepEqual(names(data, /^files\.db\.backup/).sort(), ["files.db.backup-2026-12-21", "files.db.backup-2027-01-30"], "two kept");
  assert.deepEqual(watching.writeNow({ put: put(B, { [newFileId()]: record("y.md") }) }), { written: false }, "nor is anything written on what it knew");
  assert.deepEqual(watching.changes(), { whole: true, older: false, rows: [] }, "a removed row pruned before it was told of: everything read again");
  assert.equal(watching.read(A).size, 199);
  await watching.close();
  await store.close();
}

// ---------- a full disk ----------
{
  const { data, files } = await filled("full", 200);
  const pages = fs.statSync(path.join(data, "files.db")).size / 4096;
  for (const open of [openRegistryStoreSync, openRegistryStore]) {
    const store = await open({ data, settings: { most: pages + 4 } });
    const more = Object.fromEntries(ids(2000).map((id) => [id, record(`${id}.md`)]));
    await assert.rejects(store.write({ put: put(B, more), remove: [Object.keys(files)[0]] }), (error) => error.code === "FULL" && /磁盘满了/.test(error.message) && /disk is full/.test(error.message));
    assert.equal(store.read(B).size, 0, "nothing of it");
    assert.equal(store.read(A).size, 200);
    assert.deepEqual(await store.write({ put: put(A, { [Object.keys(files)[1]]: record("small.md") }) }), { written: true });
    await store.close();
  }
  // Full as the old files are moved: they stay as they are, and it is said.
  const before = dataOfBefore("full-move");
  assert.throws(() => openRegistryStoreSync({ data: before, settings: { most: 12 } }), { code: "FULL" });
  assert.ok(fs.statSync(shardFile(before, A)).isFile());
  const store = openRegistryStoreSync({ data: before, logger: quiet });
  holdsMoved(store, "moved when there is room");
  await store.close();
}

// ---------- a disk with no WAL ----------
{
  // (Its shared memory cannot be made: a folder stands at its name.)
  const data = place("no-wal");
  const files = { [newFileId()]: record("a.md") };
  writeShard(data, A, files);
  const store = openRegistryStoreSync({ data, logger: quiet, step: (name) => name === "placed" && fs.mkdirSync(path.join(data, "files.db-shm")) });
  assert.equal(store.mode, "delete");
  assert.deepEqual(plain(store.read(A)), files);
  const other = openRegistryStoreSync({ data });
  other.writeNow({ put: put(B, files) });
  assert.equal(store.changes().rows.length, 1);
  assert.equal(store.read(A).size, 0);
  await other.close();
  await store.close();
  // One with a WAL taken to such a disk.
  const { data: taken, files: its } = await filled("no-wal-now", 50);
  fs.mkdirSync(path.join(taken, "files.db-shm"));
  const there = await openRegistryStore({ data: taken, logger: quiet });
  assert.equal(there.mode, "delete");
  assert.deepEqual(plain(there.read(A)), sorted(its));
  await there.close();
}

// ---------- a data folder that may not be written ----------
{
  const locked = (folder, on) => {
    if (process.platform === "win32") execFileSync("icacls", on ? [folder, "/deny", `${os.userInfo().username}:(OI)(CI)(WD,AD)`] : [folder, "/remove:d", os.userInfo().username, "/T"], { stdio: "ignore" });
    else execFileSync("chmod", ["-R", on ? "a-w" : "u+w", folder]);
  };
  const readable = async (data, check) => {
    const unchanged = everything(data);
    locked(data, true);
    try {
      for (const open of [openRegistryStoreSync, openRegistryStore]) {
        const store = await open({ data, logger: quiet });
        check(store);
        await assert.rejects(store.write({ remove: [half] }), (error) => error.code === "READONLY" && /不能写入/.test(error.message) && /can't be written to/.test(error.message));
        await store.close();
      }
    } finally {
      locked(data, false);
    }
    assert.deepEqual(everything(data), unchanged);
  };
  if (process.getuid?.() !== 0) { // (root may write anywhere)
    await readable(dataOfBefore("sandbox-before"), (store) => {
      assert.equal(store.only, "folder");
      holdsMoved(store, "read as it is");
    });
    const { data, files } = await filled("sandbox-after", 300);
    await readable(data, (store) => assert.deepEqual(plain(store.read(A)), sorted(files)));
  }
}

console.log("registry-store: records kept as given and written whole over any shards, others' writes taken in and never written over, the old files.json moved in with every step cut, one that comes back, an older Gallery running, a newer database refused, a broken one made again of what reads, the backups, a full disk, no WAL, a folder that may not be written ok");
