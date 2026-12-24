import "./workspace-env.mjs";
import assert from "node:assert/strict";
import fsSync from "node:fs";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { recordsOnDisk } from "../registry-records.mjs";
import { SPAN_GAP, SPAN_WINDOW, SPLICE_CHUNK, SPLICE_IN_PLACE, readSpans, spliceFile } from "../../src/server/document-writes.mjs";
import { createFolderRuntime } from "../../src/server/folder-runtime.mjs";
import { openFolderStore } from "../../src/server/folder-store.mjs";
import { createDocumentService } from "../../src/server/document-service.mjs";
import { storeWriter } from "./fixtures/data-writes.mjs";

// A data file's write branches as the DocumentService writes them since 1c (src/server/document-writes.mjs spliceFile, through
// a folder's mount: src/server/document-service.mjs writePlan), one case
// each, as the folder store wrote them before: as many bytes as they replace written where they stand whatever the size
// (the same file, no temp file) and read back (another program cutting the file meanwhile: TORN); bytes after the last of a
// file of 64 MiB or more appended where they go (no copy); any other length copied 4 MiB at a time into a temp file renamed
// over it; a file seen appended to a moment ago taking the same number of bytes alone (HELD otherwise); and the history of a
// data file kept up to 2,000,000 bytes of strict UTF-8 (one larger, or not UTF-8, keeps none and says so). Then a plan the
// service refuses before the disk (the grant, a file gone, a plan of no kind) and the registry told after the write.

const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "gallery-document-writes-"));
const quiet = { warn() {}, info() {} };
const inode = async (file) => String((await fs.stat(file, { bigint: true })).ino);
const tmpFiles = async (store) => (await fs.readdir(store.tmp).catch(() => [])).filter((name) => name.endsWith(".tmp"));

async function folderWith(name, files) {
  const base = path.join(temporary, name);
  const root = path.join(base, "folder");
  await fs.mkdir(root, { recursive: true });
  for (const [file, data] of Object.entries(files)) await fs.writeFile(path.join(root, file), data);
  const store = await openFolderStore({ id: `fp-${name.padEnd(6, "0").slice(0, 6)}`, root, state: path.join(base, "state") });
  await store.reconcile(new Map(Object.keys(files).map((file) => [file, file.endsWith(".jsonl") ? "jsonl" : "csv"])));
  const documents = createDocumentService({ data: store.states.data, logger: quiet });
  const write = storeWriter(store, { documents });
  const idOf = (file) => store.list().find((doc) => doc.path === file).id;
  // A splice plan of `cut` on `file` as the data planner makes one (its size, time and the bytes round the cut, as read).
  const planOf = async (file, cut, { margin = 4, live = false } = {}) => {
    const target = path.join(root, file);
    const stat = await fs.stat(target);
    const low = Math.max(0, cut.start - margin);
    const high = Math.min(stat.size, cut.end + margin);
    const handle = await fs.open(target, "r");
    const around = Buffer.alloc(high - low);
    await handle.read(around, 0, around.length, low);
    await handle.close();
    return { kind: "splice", splices: [cut], expect: { size: stat.size, mtimeMs: stat.mtimeMs, around: [{ at: low, bytes: around }], live } };
  };
  return { root, store, documents, write, idOf, planOf, target: (file) => path.join(root, file) };
}

const csv = `id,v\n${Array.from({ length: 40 }, (_, at) => `${at + 1},value${String(at + 1).padStart(3, "0")}`).join("\n")}\n`;

// ---------- 1. as many bytes as they replace: in place, whatever the size; read back (TORN) ----------
{
  const f = await folderWith("same", { "a.csv": csv });
  const id = f.idOf("a.csv");
  const before = await inode(f.target("a.csv"));
  const start = csv.indexOf("30,value030") + 3;
  assert.equal(await f.write(id, await f.planOf("a.csv", { start, end: start + 8, bytes: Buffer.from("VALUE030") }), { file: f.target("a.csv") }), true);
  assert.equal(await fs.readFile(f.target("a.csv"), "utf8"), csv.replace("30,value030", "30,VALUE030"), "the row's bytes alone");
  assert.equal(await inode(f.target("a.csv")), before, "written where they stand: the same file (no temp file renamed over it)");
  assert.deepEqual(await tmpFiles(f.store), [], "no temp file made");
  // Cut and rewritten by another program in the moment between the check and the write: TORN, never taken for written.
  await fs.writeFile(f.target("a.csv"), csv);
  const probe = await fs.open(f.target("a.csv"), "r");
  const Handle = Object.getPrototypeOf(probe);
  await probe.close();
  const realWrite = Handle.write;
  const plan = await f.planOf("a.csv", { start, end: start + 8, bytes: Buffer.from("VALUE030") });
  const held = fsSync.openSync(f.target("a.csv"), "r+");
  let once = true;
  Handle.write = async function (...args) {
    if (once) {
      once = false;
      fsSync.ftruncateSync(held, 0);
      fsSync.writeSync(held, "id,v\n1,theirs\n", 0);
    }
    return realWrite.apply(this, args);
  };
  let thrown = null;
  try {
    await f.write(id, plan, { file: f.target("a.csv") });
  } catch (error) {
    thrown = error.code;
  } finally {
    Handle.write = realWrite;
    fsSync.closeSync(held);
  }
  assert.equal(thrown, "TORN", "cut and rewritten while it was written: said (TORN), not written");
}

// ---------- 2. bytes after the last of a file of 64 MiB or more: appended where they go ----------
{
  const f = await folderWith("append", { "big.csv": "id,v\n1,a\n" });
  const target = f.target("big.csv");
  // A file of SPLICE_IN_PLACE bytes: its rows, then the rest made up to the size (zeros are bytes a CSV reader skips: what counts is the size).
  await fs.truncate(target, SPLICE_IN_PLACE);
  const id = f.idOf("big.csv");
  const before = await inode(target);
  const size = (await fs.stat(target)).size;
  const row = Buffer.from("2,b\n");
  assert.equal(await f.write(id, await f.planOf("big.csv", { start: size, end: size, bytes: row }), { file: target }), true);
  assert.equal((await fs.stat(target)).size, size + row.length);
  assert.equal(await inode(target), before, "appended where it goes: the same file, no copy of 64 MiB");
  assert.deepEqual(await tmpFiles(f.store), [], "no temp file");
  const tail = Buffer.alloc(row.length);
  const handle = await fs.open(target, "r");
  await handle.read(tail, 0, tail.length, size);
  await handle.close();
  assert.deepEqual(tail, row);
  // A smaller file's row put at the end: copied (the third branch), a new file renamed over it.
  const small = await folderWith("append2", { "s.csv": csv });
  const smallBefore = await inode(small.target("s.csv"));
  const smallSize = Buffer.byteLength(csv);
  assert.equal(await small.write(small.idOf("s.csv"), await small.planOf("s.csv", { start: smallSize, end: smallSize, bytes: Buffer.from("41,value041\n") }), { file: small.target("s.csv") }), true);
  assert.equal(await fs.readFile(small.target("s.csv"), "utf8"), `${csv}41,value041\n`);
  assert.notEqual(await inode(small.target("s.csv")), smallBefore, "under 64 MiB: copied and renamed over");
  await fs.rm(target, { force: true });
}

// ---------- 3. any other length: copied SPLICE_CHUNK at a time into a temp file renamed over it ----------
{
  assert.equal(SPLICE_CHUNK, 4 * 1024 * 1024);
  const rows = Array.from({ length: 300000 }, (_, at) => `${at + 1},value${String(at + 1).padStart(7, "0")}`).join("\n");
  const data = `id,v\n${rows}\n`; // some 6 MB: two chunks and more
  const f = await folderWith("longer", { "l.csv": data });
  const id = f.idOf("l.csv");
  const before = await inode(f.target("l.csv"));
  const start = data.indexOf("\n150000,") + 1;
  const end = data.indexOf("\n", start);
  const plan = await f.planOf("l.csv", { start, end, bytes: Buffer.from("150000,a longer value than before") });
  assert.equal(await f.write(id, plan, { file: f.target("l.csv") }), true);
  const after = await fs.readFile(f.target("l.csv"), "utf8");
  assert.equal(after, data.slice(0, start) + "150000,a longer value than before" + data.slice(end), "every other byte as it was");
  assert.notEqual(await inode(f.target("l.csv")), before, "a temp file renamed over it");
  assert.deepEqual(await tmpFiles(f.store), [], "the temp file gone (renamed)");
  // Its fence: the file changed since the plan read it (its size): false, nothing written.
  const stale = await f.planOf("l.csv", { start, end: start + 6, bytes: Buffer.from("x") });
  await fs.appendFile(f.target("l.csv"), "300001,value0300001\n");
  const grown = await fs.readFile(f.target("l.csv"));
  assert.equal(await f.write(id, stale, { file: f.target("l.csv") }), false, "the fence: not written");
  assert.deepEqual(await fs.readFile(f.target("l.csv")), grown, "nothing written");
  assert.ok(f.documents.events().some((event) => event.kind === "fence"), "the service says its fence held it");
}

// ---------- 4. a file seen appended to a moment ago: the same length alone ----------
{
  const f = await folderWith("live", { "log.csv": csv });
  const id = f.idOf("log.csv");
  const start = csv.indexOf("5,value005") + 2;
  await assert.rejects(f.write(id, await f.planOf("log.csv", { start, end: start + 8, bytes: Buffer.from("a longer value") }, { live: true }), { file: f.target("log.csv") }), (error) => error.code === "HELD", "a length that changes: refused at once (HELD)");
  assert.equal(await fs.readFile(f.target("log.csv"), "utf8"), csv, "nothing written");
  const plan = await f.planOf("log.csv", { start, end: start + 8, bytes: Buffer.from("VALUE005") }, { live: true });
  await fs.appendFile(f.target("log.csv"), "41,appended\n"); // the logger goes on meanwhile
  assert.equal(await f.write(id, plan, { file: f.target("log.csv") }), true, "the same length: written, the file grown since still the one read");
  assert.equal(await fs.readFile(f.target("log.csv"), "utf8"), `${csv.replace("5,value005", "5,VALUE005")}41,appended\n`, "its line kept");
}

// ---------- 4b. several cuts (a paste, MF-14): copied in one pass whatever their lengths; on a live file HELD ----------
{
  const f = await folderWith("cuts", { "c.csv": csv, "log.csv": csv });
  const id = f.idOf("c.csv");
  const target = f.target("c.csv");
  const at = (words) => csv.indexOf(words);
  const cutsOf = (pairs) => pairs.map(([words, bytes]) => ({ start: at(words), end: at(words) + words.length, bytes: Buffer.from(bytes) }));
  // A plan of several cuts as the data planner makes one: the bytes round each, regions that touch read as one.
  const planOf = async (file, cuts, { live = false } = {}) => {
    const stat = await fs.stat(f.target(file));
    const data = await fs.readFile(f.target(file));
    const around = cuts.map((cut) => ({ at: Math.max(0, cut.start - 4), bytes: data.subarray(Math.max(0, cut.start - 4), Math.min(data.length, cut.end + 4)) }));
    return { kind: "splice", splices: cuts, expect: { size: stat.size, mtimeMs: stat.mtimeMs, around, live } };
  };
  const before = await inode(target);
  const told = [];
  const same = cutsOf([["value003", "VALUE003"], ["value020", "VALUE020"]]);
  assert.equal(await f.write(id, await planOf("c.csv", same), { file: target, progress: (each) => told.push(each) }), true);
  assert.equal(await fs.readFile(target, "utf8"), csv.replace("value003", "VALUE003").replace("value020", "VALUE020"));
  assert.notEqual(await inode(target), before, "several cuts, each as many bytes as it replaces: copied and renamed over (all of them or none)");
  assert.ok(told.length >= 1 && told.at(-1).done === told.at(-1).total && told.at(-1).total === Buffer.byteLength(csv), "its progress told, the last of it the whole");
  const data = await fs.readFile(target, "utf8");
  const longer = [["VALUE003", "a longer value"], ["value030", ""], ["value040", "x"]].map(([words, bytes]) => ({ start: data.indexOf(words), end: data.indexOf(words) + words.length, bytes: Buffer.from(bytes) }));
  const stale = await planOf("c.csv", longer);
  await fs.writeFile(target, data.replace("value010", "outside!"));
  assert.equal(await f.write(id, stale, { file: target }), false, "the file written since the plan read it: none of the cuts written");
  assert.equal(await fs.readFile(target, "utf8"), data.replace("value010", "outside!"), "nothing of it written");
  await fs.writeFile(target, data);
  assert.equal(await f.write(id, await planOf("c.csv", longer), { file: target }), true);
  assert.equal(await fs.readFile(target, "utf8"), data.replace("VALUE003", "a longer value").replace("value030", "").replace("value040", "x"), "longer, shorter, emptied: in one pass");
  assert.deepEqual(await tmpFiles(f.store), [], "the temp file gone");
  // Live: several cuts HELD whatever their lengths (written one after another where they stand, a later one refused by another
  // program's lock, or the process ended between them, would leave the earlier ones written: a half of the paste, the review's
  // #0 and #10); one cut of the same length still written where it stands.
  const logId = f.idOf("log.csv");
  const log = f.target("log.csv");
  const logBefore = await inode(log);
  await assert.rejects(f.write(logId, await planOf("log.csv", cutsOf([["value005", "VALUE005"], ["value006", "longer value"]]), { live: true }), { file: log }), (error) => error.code === "HELD", "live, one cut longer: HELD");
  await assert.rejects(f.write(logId, await planOf("log.csv", cutsOf([["value005", "VALUE005"], ["value036", "VALUE036"]]), { live: true }), { file: log }), (error) => error.code === "HELD", "live, several cuts of the same length: HELD");
  assert.equal(await fs.readFile(log, "utf8"), csv, "nothing of them written");
  const plan = await planOf("log.csv", cutsOf([["value005", "VALUE005"]]), { live: true });
  await fs.appendFile(log, "41,appended\n");
  assert.equal(await f.write(logId, plan, { file: log }), true);
  assert.equal(await fs.readFile(log, "utf8"), `${csv.replace("value005", "VALUE005")}41,appended\n`, "one cut in place, the logger's line kept");
  assert.equal(await inode(log), logBefore, "the same file");
}

// ---------- 4c. many small cuts (MF-14's review, its #11): their gaps read and written a chunk at a time, every byte right ----------
{
  // readSpans: spans close together read in one read, each its own Buffer; out of order, far apart, past the end, longer
  // than a window: each as the file has it.
  const dir = path.join(temporary, "spans");
  await fs.mkdir(dir, { recursive: true });
  const big = Buffer.alloc(3 * SPAN_WINDOW);
  for (let at = 0; at < big.length; at++) big[at] = (at * 7 + (at >> 9)) & 0xff;
  const bigFile = path.join(dir, "big.bin");
  await fs.writeFile(bigFile, big);
  const spans = [
    { at: 10, length: 5 }, { at: 20, length: 0 }, { at: 30, length: 100 }, { at: 25, length: 10 }, // one before the last: its own read
    { at: 40 + SPAN_GAP + 1, length: 8 }, // past the gap: its own read
    { at: SPAN_WINDOW - 4, length: 10 }, { at: SPAN_WINDOW + 20, length: SPAN_WINDOW + 7 }, // a window's reach passed
    { at: big.length - 3, length: 10 }, { at: big.length + 5, length: 4 }, // the file's end
  ];
  const handle = await fs.open(bigFile, "r");
  const reads = [];
  const counted = { read: (...args) => (reads.push(args[3]), handle.read(...args)) };
  const got = await readSpans(counted, spans);
  await handle.close();
  // Checked after the last read: the first spans read together were read into the buffer the last ones were read into too.
  spans.forEach(({ at, length }, index) => assert.ok(got[index].equals(big.subarray(Math.min(at, big.length), Math.min(at + length, big.length))), `span ${index}`));
  assert.ok(reads.length <= 8, `spans close together read together: ${reads.length} reads`);

  // A file larger than SPLICE_CHUNK, 3,000 cuts of every length (none, shorter, longer, one past half a chunk, at its start,
  // at its end): the new file byte for byte; a changed byte among the regions round them: nothing written.
  const length = SPLICE_CHUNK + 1536 * 1024;
  const source = Buffer.alloc(length);
  for (let at = 0; at < length; at++) source[at] = 48 + ((at * 31 + (at >> 11)) % 75);
  const f = await folderWith("many", { "m.csv": source });
  const id = f.idOf("m.csv");
  const target = f.target("m.csv");
  let seed = 14;
  const random = (most) => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) % most);
  const starts = [...new Set(Array.from({ length: 3000 }, () => random(length)))].sort((a, b) => a - b);
  const cuts = [];
  let reach = 0;
  for (const start of starts) {
    if (start < reach) continue;
    const end = Math.min(length, start + random(40));
    const kind = random(5);
    const bytes = kind === 0 ? Buffer.alloc(0) : Buffer.alloc(kind === 1 ? random(10) : random(90), 65 + (cuts.length % 26));
    cuts.push({ start, end, bytes });
    reach = end + 1;
  }
  cuts[0] = { start: 0, end: Math.min(3, cuts[1].start), bytes: Buffer.alloc(SPLICE_CHUNK / 2 + 3, 90) };
  cuts.push({ start: length, end: length, bytes: Buffer.from("THE END") });
  const meant = [];
  let from = 0;
  for (const cut of cuts) {
    meant.push(source.subarray(from, cut.start), cut.bytes);
    from = cut.end;
  }
  meant.push(source.subarray(from));
  const expected = Buffer.concat(meant);
  const around = cuts.map((cut) => ({ at: Math.max(0, cut.start - 2), bytes: source.subarray(Math.max(0, cut.start - 2), Math.min(length, cut.end + 2)) }));
  const planOf = async () => {
    const stat = await fs.stat(target);
    return { kind: "splice", splices: cuts, expect: { size: stat.size, mtimeMs: stat.mtimeMs, around, live: false } };
  };
  const stale = await planOf();
  const changed = Buffer.from(source);
  changed[cuts[1500].start] ^= 1;
  await fs.writeFile(target, changed);
  const staleNow = { ...stale, expect: { ...stale.expect, ...(await fs.stat(target).then((stat) => ({ size: stat.size, mtimeMs: stat.mtimeMs }))) } };
  assert.equal(await f.write(id, staleNow, { file: target }), false, "one byte changed round one cut of 3,000: none written");
  assert.ok((await fs.readFile(target)).equals(changed), "the file as it was");
  await fs.writeFile(target, source);
  const told = [];
  assert.equal(await f.write(id, await planOf(), { file: target, progress: (each) => told.push(each) }), true);
  assert.ok((await fs.readFile(target)).equals(expected), `${cuts.length} cuts: the new file byte for byte`);
  assert.ok(told.length >= 2 && told.every((each, at) => !at || each.done >= told[at - 1].done) && told.at(-1).done === expected.length && told.at(-1).total === expected.length, "its progress told in order, the last of it the whole");
  assert.deepEqual(await tmpFiles(f.store), [], "the temp file gone");
}

// ---------- 5. a data file's history: 2,000,000 bytes at most, strict UTF-8 ----------
{
  const root = path.join(temporary, "history", "folder");
  await fs.mkdir(root, { recursive: true });
  const fill = (size) => {
    const head = "id,v\n";
    return head + "1,".padEnd(size - head.length - 1, "x") + "\n";
  };
  await fs.writeFile(path.join(root, "limit.csv"), fill(2_000_000));
  await fs.writeFile(path.join(root, "over.csv"), fill(2_000_001));
  await fs.writeFile(path.join(root, "latin.csv"), Buffer.from([0x69, 0x64, 0x2c, 0x76, 0x0a, 0x31, 0x2c, 0x63, 0x61, 0x66, 0xe9, 0x0a])); // id,v / 1,café in Latin-1
  const TOKEN = "e".repeat(32);
  const runtime = createFolderRuntime({ id: "fp-hist01", root, state: path.join(temporary, "history", "state"), watch: false, token: TOKEN, logger: quiet });
  await runtime.ready;
  const server = http.createServer((request, response) => runtime.handle(request, response, () => { response.statusCode = 404; response.end(); }));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const idOf = (name) => runtime.store().list().find((doc) => doc.path === name).id;
  const history = (slug) => fetch(`${origin}/__gallery/edit/history`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", "X-Gallery-Token": TOKEN }, body: JSON.stringify({ slug, action: "versions" }) }).then((response) => response.json());
  try {
    const limit = await history(idOf("limit.csv"));
    assert.equal(limit.versions.length, 1, "2,000,000 bytes: kept");
    const over = await history(idOf("over.csv"));
    assert.deepEqual([over.versions.length, over.large], [0, true], "one byte more: none kept, said so (large)");
    const latin = await history(idOf("latin.csv"));
    assert.deepEqual([latin.versions.length, latin.encoding], [0, true], "not UTF-8: none kept, said so (encoding)");
  } finally {
    server.close();
    await runtime.close();
  }
}

// ---------- 6. Astra's review of 2026-12-12: a write that fails half way, another row written during a copy, a temp file left ----------
// (High 3) A write in place whose first bytes went in before an error: what it wrote over put back, the error thrown (`restored`);
// put back impossible too: BROKEN with the range that may be damaged. A large file's append cut back to its size. A plain
// text's edit (`atomic`) never in place. (High 2) Another program's write of another row in the middle of a copy, its size
// and time put back as a sync client puts them: found by the whole file's digest, nothing renamed over it. (Low) No temp
// file left by a refusal before the copy.
{
  const dir = path.join(temporary, "faults");
  await fs.mkdir(dir, { recursive: true });
  const at = (name) => path.join(dir, name);
  const fenceOf = async (name, low, high) => {
    const stat = await fs.stat(at(name));
    const bytes = (await fs.readFile(at(name))).subarray(low, high);
    return { size: stat.size, mtimeMs: stat.mtimeMs, around: [{ at: low, bytes }] };
  };
  const leftBeside = async (name) => (await fs.readdir(dir)).filter((each) => each.startsWith(`.${name}.`));
  // Every handle `fs.open` gives on `file` with `flags` (at most `handles` of them: the rest as they are) writing two bytes of
  // its first write and failing the next one with ENOSPC (a disk full half way: the review's injection).
  const failing = async (file, flags, run, { handles = 1 } = {}) => {
    const open = fs.open;
    let matched = 0;
    fs.open = async function (where, ...rest) {
      const handle = await open.call(fs, where, ...rest);
      if (path.resolve(String(where)) === path.resolve(file) && rest[0] === flags && matched < handles) {
        matched++;
        const write = handle.write.bind(handle);
        let accepted = false;
        handle.write = async (buffer, offset, length, position) => {
          if (accepted) throw Object.assign(new Error("injected ENOSPC after a short write"), { code: "ENOSPC" });
          accepted = true;
          return write(buffer, offset, Math.min(2, length), position);
        };
      }
      return handle;
    };
    try {
      return await run();
    } finally {
      fs.open = open;
    }
  };
  // In place, the same length: put back, the error said.
  await fs.writeFile(at("equal.csv"), "abc,def\n");
  await assert.rejects(failing(at("equal.csv"), "r+", async () => spliceFile(at("equal.csv"), { start: 0, end: 3, bytes: Buffer.from("XYZ") }, { expect: await fenceOf("equal.csv", 0, 8) })), (error) => error.code === "ENOSPC" && error.restored === true, "the disk's error, the file put back");
  assert.equal(await fs.readFile(at("equal.csv"), "utf8"), "abc,def\n", "what it wrote over put back: no XYc");
  // Put back impossible too (every handle fails so): BROKEN, the bytes that may be damaged named.
  await assert.rejects(failing(at("equal.csv"), "r+", async () => spliceFile(at("equal.csv"), { start: 4, end: 7, bytes: Buffer.from("XYZ") }, { expect: await fenceOf("equal.csv", 0, 8) }), { handles: 9 }), (error) => error.code === "BROKEN" && error.range[0] === 4 && error.range[1] === 7, "BROKEN, its range");
  // A large file's append (64 MiB and more, in place): cut back to the size it had.
  await fs.writeFile(at("large.jsonl"), '{"n":1}\n');
  await fs.truncate(at("large.jsonl"), SPLICE_IN_PLACE);
  const large = await fs.stat(at("large.jsonl"));
  await assert.rejects(failing(at("large.jsonl"), "a+", async () => spliceFile(at("large.jsonl"), { start: large.size, end: large.size, bytes: Buffer.from('{"n":2}\n') }, { expect: { size: large.size, mtimeMs: large.mtimeMs } })), (error) => error.code === "ENOSPC" && error.restored === true);
  assert.equal((await fs.stat(at("large.jsonl"))).size, large.size, "no half record after the last: cut back");
  await fs.rm(at("large.jsonl"), { force: true });
  // A plain text's edit (atomic): never in place, even of the same length (a temp file renamed over it), and on a live file HELD.
  await fs.writeFile(at("notes.txt"), "one two\n");
  const ino = await inode(at("notes.txt"));
  assert.equal(await spliceFile(at("notes.txt"), { start: 0, end: 3, bytes: Buffer.from("ONE") }, { atomic: true, expect: await fenceOf("notes.txt", 0, 8) }), true);
  assert.equal(await fs.readFile(at("notes.txt"), "utf8"), "ONE two\n");
  assert.notEqual(await inode(at("notes.txt")), ino, "renamed over, not written in place");
  await assert.rejects(spliceFile(at("notes.txt"), { start: 0, end: 3, bytes: Buffer.from("one") }, { atomic: true, live: true, expect: await fenceOf("notes.txt", 0, 8) }), (error) => error.code === "HELD");
  // A copy whose temp file fails half way: nothing renamed, its temp file gone.
  await fs.writeFile(at("copy.csv"), "abc,def\n");
  const tempOpen = fs.open;
  fs.open = async function (where, ...rest) {
    const handle = await tempOpen.call(fs, where, ...rest);
    if (path.basename(String(where)).startsWith(".copy.csv.")) handle.write = async () => { throw Object.assign(new Error("injected ENOSPC"), { code: "ENOSPC" }); };
    return handle;
  };
  try {
    await assert.rejects(spliceFile(at("copy.csv"), { start: 0, end: 3, bytes: Buffer.from("HIJKLMN") }, { expect: await fenceOf("copy.csv", 0, 8) }), (error) => error.code === "ENOSPC");
  } finally {
    fs.open = tempOpen;
  }
  assert.equal(await fs.readFile(at("copy.csv"), "utf8"), "abc,def\n");
  assert.deepEqual(await leftBeside("copy.csv"), [], "its temp file gone");
  // (Low) The bytes round the cut not those read: false before the copy, no temp file of no bytes left beside it.
  await fs.writeFile(at("stale.csv"), "one,two\n");
  const staleStat = await fs.stat(at("stale.csv"));
  assert.equal(await spliceFile(at("stale.csv"), { start: 0, end: 3, bytes: Buffer.from("longer") }, { expect: { size: staleStat.size, mtimeMs: staleStat.mtimeMs, around: [{ at: 0, bytes: Buffer.from("OLD") }] } }), false);
  assert.deepEqual([await fs.readFile(at("stale.csv"), "utf8"), await leftBeside("stale.csv")], ["one,two\n", []], "nothing written, nothing left");
  // (High 2) Another row written in the middle of the copy, its time put back: found by the digest (false), the other
  // program's byte kept, never renamed over; its time moved on: false too. A CSV and a JSONL, the copy's own write after.
  for (const [name, row, other] of [["ledger.csv", "A,1\n", 0], ["ledger.jsonl", '{"v":"A"}\n', 6]]) {
    const rows = Math.ceil((2 * SPLICE_CHUNK + 1024 * 1024) / row.length);
    const source = Buffer.from(row.repeat(rows));
    const earlier = row.length + other; // the A of the second row
    const later = Math.ceil((2 * SPLICE_CHUNK) / row.length) * row.length + other; // a row past two chunks
    const time = new Date("2025-10-20T10:20:12.000Z");
    for (const keepTime of [true, false]) {
      await fs.writeFile(at(name), source);
      await fs.utimes(at(name), time, time);
      const stat = await fs.stat(at(name));
      let wroteOther = false;
      const wrote = await spliceFile(at(name), { start: later, end: later + 1, bytes: Buffer.from("reader") }, {
        expect: { size: stat.size, mtimeMs: stat.mtimeMs, around: [{ at: later - 32, bytes: source.subarray(later - 32, later + 32) }] },
        progress({ done }) {
          if (wroteOther || done < SPLICE_CHUNK) return;
          wroteOther = true;
          const handle = fsSync.openSync(at(name), "r+");
          try {
            fsSync.writeSync(handle, Buffer.from("Z"), 0, 1, earlier);
          } finally {
            fsSync.closeSync(handle);
          }
          fsSync.utimesSync(at(name), time, keepTime ? time : new Date(+time + 2000));
        },
      });
      assert.ok(wroteOther, "the other program wrote during the copy");
      const otherOnly = Buffer.from(source);
      otherOnly[earlier] = "Z".charCodeAt(0);
      assert.equal(wrote, false, `${name}, its time ${keepTime ? "put back" : "moved on"}: not renamed over`);
      assert.ok((await fs.readFile(at(name))).equals(otherOnly), `${name}: the other program's write kept, byte for byte`);
      assert.deepEqual(await leftBeside(name), [], "no temp file left");
    }
    await fs.rm(at(name), { force: true });
  }
}

// ---------- refused before the disk; the registry told after ----------
{
  const f = await folderWith("fence", { "a.csv": csv, "b.csv": csv });
  const id = f.idOf("a.csv");
  await assert.rejects(f.write(id, { kind: "rewrite" }, {}), (error) => error.code === "PLAN", "no plan of a kind the core writes");
  await assert.rejects(f.write("aaaaaaaaaaaaaaaaaaaaaaaaaa", await f.planOf("a.csv", { start: 0, end: 2, bytes: Buffer.from("ID") }), {}), (error) => error.code === "MISSING", "no such file: nothing written");
  const before = f.store.registry.get(id);
  await f.store.registry.flush();
  const onDisk = () => recordsOnDisk(f.store.states.data, f.store.folderId)[id];
  const recordBefore = onDisk();
  const start = csv.indexOf("7,value007") + 2;
  assert.equal(await f.write(id, await f.planOf("a.csv", { start, end: start + 8, bytes: Buffer.from("VALUE007") }), { file: f.target("a.csv") }), true);
  const after = f.store.registry.get(id);
  // The server's service: the evidence in the registry's memory before the queue goes on (what the watcher judges by), its write to the
  // disk begun and not waited for (until 0.5.3 the folder's whole shard, held back for its flush: the review's L7; now its one record's).
  assert.notEqual(after.evidence.sha256, recordBefore.evidence.sha256);
  for (const end = Date.now() + 3000; onDisk().evidence.sha256 !== after.evidence.sha256 && Date.now() < end; ) await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(onDisk().evidence.sha256, after.evidence.sha256, "on the disk a moment later, no flush asked for");
  const stat = await fs.stat(f.target("a.csv"));
  assert.equal(after.evidence.size, stat.size);
  assert.equal(after.evidence.mtimeMs, Number((await fs.stat(f.target("a.csv"), { bigint: true })).mtimeNs) / 1e6, "the registry has the file's evidence after Gallery's own write, before the queue goes on");
  assert.notEqual(after.evidence.sha256, before.evidence.sha256, "and its content's hash");
}

await fs.rm(temporary, { recursive: true, force: true }).catch(() => {});
console.log(`Checked a data file's writes through the DocumentService: as many bytes in place whatever the size and read back (TORN when cut meanwhile), bytes after the last of a 64 MiB file appended in place (a smaller one copied), any other length copied ${SPLICE_CHUNK / 1024 / 1024} MiB at a time and renamed over (its fence: nothing written), a file appended to a moment ago taking the same length alone (HELD otherwise), several cuts copied in one pass whatever their lengths (progress told; none written when the file changed) and on a live file HELD, 3,000 cuts on a file past a chunk byte for byte (their gaps and the bytes round them read together: readSpans), a data file's history up to 2,000,000 bytes of strict UTF-8 (large, encoding said), a write in place that fails half way put back (BROKEN with its range when it cannot be) and a large file's append cut back, a plain text's edit never in place, another row written during a copy with its time put back found by the digest (not renamed over), no temp file left by a refusal, a plan of no kind and a file gone refused, the registry told the evidence after (in memory at once, its shard at the flush).`);
