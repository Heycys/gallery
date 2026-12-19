import { removedAtExit } from "./workspace-env.mjs"; // (its temporary folder taken away however the test ends, but killed)
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { OPEN_MOST, createDataDocs } from "../../src/server/folder-data.mjs";
import { spliceFile } from "../../src/server/document-writes.mjs";
import { documentWriter } from "./fixtures/data-writes.mjs";
import { createFolderRuntime } from "../../src/server/folder-runtime.mjs";
import { heldElsewhere, openFolderStore } from "../../src/server/folder-store.mjs";

// Writing a local folder's CSV and JSONL, the second independent review of 2026-12-06 (docs/folders.md "Writing a data
// file", "Writes"; each case here named by its item): a log another program keeps open to append (N5: a write that would
// change the file's length refused, `held`, the same number of bytes written where they go, not a line of the program's
// lost; where no open tells it, a file seen appended to a moment ago, the same); a rename tried again while another
// program holds the file, the file checked again before each try (N6, a data file's splice and a Markdown document's
// write); the reader's own row taken out or put back above a field opened before (N1; in folderDataOwnRows' timing: the
// edit come while the delete is being written, a program reading the file at the write's one look); a neighbour changed outside, the
// record itself untouched (N2); an outside write that kept the size and the time, before the edit (N3); the file's entry
// put out of those kept open (N4); an edit sent again with its request's id (N8); another program's write in the moment
// after Gallery's (N9); a temp file a process ended mid-copy left beside the file or in the state folder, swept once a process each (N7); a read-only file (R1); the
// generations' readings kept to the last ones.

const temporary = removedAtExit(await fs.mkdtemp(path.join(os.tmpdir(), "gallery-folder-data-races-2-")));
const TOKEN = "b".repeat(32);
const quiet = { warn() {}, info() {}, error() {} };
const windows = process.platform === "win32";
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let cases = 0;

// A folder of `files` served by its runtime: what an edit test asks of it (folder-data-edit-races.mjs's).
async function folderOf(files) {
  const base = path.join(temporary, `case-${++cases}`);
  const root = path.join(base, "folder");
  for (const [name, data] of Object.entries(files)) {
    await fs.mkdir(path.dirname(path.join(root, name)), { recursive: true });
    await fs.writeFile(path.join(root, name), data);
  }
  const state = path.join(base, "state");
  const runtime = createFolderRuntime({ id: `fp-rb${String(cases).padStart(4, "0")}`, root, state, watch: false, token: TOKEN, logger: quiet });
  await runtime.ready;
  const server = http.createServer((request, response) => runtime.handle(request, response, (error) => { response.statusCode = 500; response.end(String(error?.stack ?? error)); }));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  server.keepAliveTimeout = 60000; // an idle socket closed at 5 s as fetch takes it again resets a POST (folder-data.mjs)
  const origin = `http://127.0.0.1:${server.address().port}`;
  const idOf = (name) => runtime.store().list().find((doc) => doc.path === name)?.id;
  const get = (route) => fetch(`${origin}${route}`).then((response) => (response.headers.get("content-type")?.includes("json") ? response.json() : response.text()));
  const post = (route, body) => fetch(`${origin}${route}`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", "X-Gallery-Token": TOKEN }, body: JSON.stringify(body) }).then((response) => response.json());
  const page = async (name) => JSON.parse(/<script type="application\/json" id="gallery-data"[^>]*>([^<]*)<\/script>/.exec(await get(`/generated/${idOf(name)}.html`))[1]);
  const rows = (name, from = 0, count = 100) => get(`/__gallery/folder/rows?doc=${idOf(name)}&from=${from}&count=${count}`);
  const edit = (name, op, extra = {}) => post("/__gallery/folder/data-edit", { slug: idOf(name), op, ...extra });
  const step = (name, id) => post("/__gallery/folder/data-edit", { slug: idOf(name), step: id });
  const file = (name) => path.join(root, name);
  const text = (name) => fs.readFile(file(name), "utf8");
  // What a page's field opened on row number n (the page's openedOn: the version the row was read at).
  const opened = (shown, n, header = false) => {
    const at = (k) => shown.rows.find((row) => row.n === k);
    return { n, h: at(n).h, prev: n === 1 ? (header ? shown.hh ?? "" : "") : at(n - 1)?.h ?? "", next: at(n + 1)?.h ?? "", version: shown.version, gen: shown.gen };
  };
  const close = async () => {
    server.close();
    await runtime.close();
  };
  return { runtime, base, root, state, idOf, page, rows, edit, step, file, text, opened, close };
}
// The folder's data files read by a docs of the test's (`platform`; `after` runs once right after the store's splice).
function docsOf(f, { platform = process.platform } = {}) {
  const store = f.runtime.store();
  let after = null;
  const docs = createDataDocs({
    fileOf: (id) => store.fileOf(id), recordOf: (id) => store.recordOf(id),
    meta: { read: async () => ({}), change: async () => {} },
    write: async (docId, plan, options) => {
      const target = options.file;
      const done = await f.runtime.mount().writePlan(docId, plan, options);
      if (done && after) {
        const run = after;
        after = null;
        await run(target);
      }
      return done;
    },
    logger: quiet,
    platform,
  });
  return { docs, afterWith: (run) => { after = run; } };
}
// A program that opens `file` and keeps it (node: a write stream to append; a plain read-write handle, which a rename over
// it fails on; `read`: a handle to read alone, as a program reading the file has; `exclusive`: Excel's own open, read and
// write, others let read it alone, let go by release()), running
// `script` (its body: `fd` or `out` in hand); resolves once it holds it.
async function holder(file, script, { stream = false, exclusive = false, read = false } = {}) {
  const open = stream ? `const out = fs.createWriteStream(${JSON.stringify(file)}, { flags: "a" }); out.on("open", () => console.log("held"));`
    : `const fd = fs.openSync(${JSON.stringify(file)}, "${read ? "r" : "r+"}"); console.log("held");`;
  // Excel's own open: read and write, others may read alone (FileShare.Read), which node cannot ask for.
  const child = exclusive
    ? spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", `$f = [System.IO.File]::Open('${file.replace(/'/g, "''")}', 'Open', 'ReadWrite', 'Read'); [Console]::Out.WriteLine('held'); [Console]::Out.Flush(); [void][Console]::In.ReadLine(); $f.Close()`])
    : spawn(process.execPath, ["-e", `const fs = require("fs"); ${open} ${script}`]);
  const exited = new Promise((resolve) => child.on("exit", resolve));
  await new Promise((resolve) => child.stdout.on("data", (data) => String(data).includes("held") && resolve()));
  return { exited, release: () => child.stdin.end("x\n") };
}
const csvOf = (count) => `id,name,v\n${Array.from({ length: count }, (_, at) => `${at + 1},name${at + 1},${at + 1}`).join("\n")}\n`;

try {
  // ---------- N5: a log another program keeps open to append ----------
  if (windows) {
    const initial = `${Array.from({ length: 20 }, (_, at) => `{"seq":${at},"msg":"start"}`).join("\n")}\n`;
    const f = await folderOf({ "service.jsonl": initial });
    const target = f.file("service.jsonl");
    const shown = (await f.page("service.jsonl")).first;
    const logger = await holder(target, `let seq = 1000; const timer = setInterval(() => { out.write(JSON.stringify({ seq: seq++, msg: "tick" }) + "\\n"); if (seq >= 1060) { clearInterval(timer); out.end(() => process.exit(0)); } }, 30);`, { stream: true });
    assert.equal(await heldElsewhere(target), true, "N5: the store tells another program's open (an exclusive open refused)");
    await wait(200);
    const longer = await f.edit("service.jsonl", { kind: "cell", ...f.opened(shown, 3), path: [1], keys: [["msg", 0]], words: "edited by the reader", seen: "start" });
    assert.equal(longer.reason, "held", "N5: a write that changes the length of a file another program keeps open: refused, said (the page keeps the words, 再试一次)");
    const same = await f.edit("service.jsonl", { kind: "cell", ...f.opened(shown, 4), path: [1], keys: [["msg", 0]], words: "START", seen: "start" });
    assert.ok(same.ok, "N5: as many bytes: written where they stand while the program appends");
    await logger.exited;
    const lines = (await f.text("service.jsonl")).trim().split("\n");
    assert.equal(lines.filter((line) => JSON.parse(line).seq >= 1000).length, 60, "N5: not a line the program wrote lost");
    assert.ok(lines[3].includes('"msg":"START"') && lines[2].includes('"msg":"start"'), "the same-length edit in, the other not");
    assert.equal(await heldElsewhere(target), false, "let go: no other program's open");
    const after = await f.edit("service.jsonl", { kind: "cell", ...f.opened((await f.rows("service.jsonl", 0, 30)), 3), path: [1], keys: [["msg", 0]], words: "edited by the reader", seen: "start" });
    // (Seen appended to a moment ago: still taken as a log being written for 10 minutes, the third review's R3-2: a logger
    // that opens the file for each line holds no open to be told. Its window passed: folder-data-edit-races-3.mjs.)
    assert.equal(after.reason, "held", "the program gone a moment ago: the longer edit still held (appended to a moment ago)");
    // Held so that nothing else may write it (Excel keeps a CSV it has open so: others may read it alone): as many bytes
    // cannot be written either (`locked`), longer `held`.
    const csv = "id,v\n1,a\n2,b\n";
    await f.close();
    const g = await folderOf({ "x.csv": csv });
    const shownX = (await g.page("x.csv")).first;
    const excel = await holder(g.file("x.csv"), "", { exclusive: true });
    const sameX = await g.edit("x.csv", { kind: "cell", ...g.opened(shownX, 1, true), col: 1, words: "A", seen: "a" });
    const longerX = await g.edit("x.csv", { kind: "cell", ...g.opened(shownX, 2, true), col: 1, words: "bbb", seen: "b" });
    excel.release();
    await excel.exited;
    assert.ok(sameX.reason === "locked" && longerX.reason === "held", "N5: held exclusively (Excel): as many bytes `locked`, longer `held`", JSON.stringify([sameX.reason, longerX.reason]));
    assert.equal(await g.text("x.csv"), csv, "nothing written into it");
    await g.close();
  }
  // Where no open tells it (macOS, Linux): a file seen appended to a moment ago is taken as such a log.
  {
    const f = await folderOf({ "tail.jsonl": `${Array.from({ length: 5 }, (_, at) => `{"seq":${at},"msg":"start"}`).join("\n")}\n` });
    const { docs } = docsOf(f, { platform: "linux" });
    const id = f.idOf("tail.jsonl");
    const first = (await docs.opened(id)).first;
    await fs.appendFile(f.file("tail.jsonl"), '{"seq":5,"msg":"start"}\n');
    assert.equal(await docs.noticed(id), "appended");
    const row = first.rows[1];
    const longer = await docs.edit(id, { op: { kind: "cell", n: 2, h: row.h, prev: first.rows[0].h, next: first.rows[2].h, path: [1], keys: [["msg", 0]], words: "longer words", seen: "start" } });
    assert.equal(longer.reason, "held", "N5 (not Windows): seen appended a moment ago: a longer write refused");
    const same = await docs.edit(id, { op: { kind: "cell", n: 2, h: row.h, prev: first.rows[0].h, next: first.rows[2].h, path: [1], keys: [["msg", 0]], words: "START", seen: "start" } });
    assert.ok(same.ok && (await f.text("tail.jsonl")).split("\n")[1] === '{"seq":1,"msg":"START"}', "as many bytes: written");
    docs.close();
    await f.close();
  }

  // ---------- N6: a rename tried again while another program holds the file ----------
  if (windows) {
    // A store that cannot tell an open (as off Windows), so that the rename itself meets the holder and is tried again.
    const f = await folderOf({ "a.csv": csvOf(30), "n.md": "# 标题\n\n第一段\n" });
    await f.close();
    const store = await openFolderStore({ id: "fp-rbstor1", root: f.root, state: path.join(f.base, "state-2"), platform: "linux" });
    await store.reconcile(new Map([["a.csv", "csv"], ["n.md", "markdown"]]));
    const target = path.join(f.root, "a.csv");
    const before = await fs.readFile(target);
    const stat = await fs.stat(target);
    const row = Buffer.from("5,name5,5");
    const start = before.indexOf(row);
    const appendLater = `setTimeout(() => { const at = fs.fstatSync(fd).size; fs.writeSync(fd, "999,appended-by-the-holder\\n", at); setTimeout(() => { fs.closeSync(fd); process.exit(0); }, 100); }, 350);`;
    let held = await holder(target, appendLater);
    const done = await spliceFile(target, { start, end: start + row.length, bytes: Buffer.from("5,EDITED-LONGER,5") }, { expect: { size: stat.size, mtimeMs: stat.mtimeMs, at: start, bytes: row }, tmp: store.tmp, platform: store.platform });
    await held.exited;
    assert.equal(done, false, "N6: the holder's write between two tries of the rename: not renamed over (refused: change() reads it anew)");
    assert.ok((await fs.readFile(target, "utf8")).endsWith("999,appended-by-the-holder\n"), "N6: the holder's line kept");
    // A Markdown document's write (the edit service's commits) the same: with expect, false; without, an error.
    const note = path.join(f.root, "n.md");
    const text = await fs.readFile(note, "utf8");
    const writeDoc = documentWriter(store);
    held = await holder(note, appendLater);
    assert.equal(await writeDoc(note, "# 标题\n\n改过的段落\n", { expect: text }), false, "N6 (write, expect): the holder's write between two tries: false");
    await held.exited;
    assert.ok((await fs.readFile(note, "utf8")).endsWith("999,appended-by-the-holder\n"), "its line kept");
    held = await holder(note, appendLater);
    await assert.rejects(writeDoc(note, "# 标题\n\n又改了\n"), (error) => error.code === "EBUSY", "N6 (write, no expect): an error, never written over");
    await held.exited;
    assert.ok((await fs.readFile(note, "utf8")).includes("999,appended-by-the-holder\n999,appended-by-the-holder\n"), "both lines kept");
  }

  // ---------- N1: the reader's own row taken out or put back above a field opened before ----------
  {
    const f = await folderOf({ "o.csv": csvOf(30), "o.jsonl": `${Array.from({ length: 10 }, (_, at) => JSON.stringify({ id: at + 1, name: `n${at + 1}` })).join("\n")}\n` });
    const shown = (await f.page("o.csv")).first;
    const field10 = f.opened(shown, 10, true); // name10's field open
    const field12 = f.opened(shown, 12, true);
    assert.ok((await f.edit("o.csv", { kind: "delete", ...f.opened(shown, 3, true) })).ok, "row 3 taken out");
    const n1a = await f.edit("o.csv", { kind: "cell", ...field10, col: 1, words: "name10X", seen: "name10" });
    assert.ok(n1a.ok && n1a.n === 9, "N1a: the field opened before the reader's own delete above: written into record 10 (row 9 now), no card", JSON.stringify(n1a));
    let lines = (await f.text("o.csv")).split("\n");
    assert.ok(lines.includes("10,name10X,10") && lines.includes("11,name11,11"), "N1a: record 10 written, record 11 untouched");
    // An older page that carried its version on through a row taken out: the server finds the record by its bytes all the same.
    const taken = await f.edit("o.csv", { kind: "delete", ...f.opened(await f.rows("o.csv", 0, 40), 5, true) });
    const n1b = await f.edit("o.csv", { kind: "cell", ...field12, version: taken.version, col: 1, words: "name12X", seen: "name12" });
    lines = (await f.text("o.csv")).split("\n");
    assert.ok(n1b.ok && lines.includes("12,name12X,12") && lines.includes("13,name13,13"), "N1b: the version carried on, row 12 holding another record now: found by its bytes, written into record 12", JSON.stringify(n1b));
    // 撤销 putting a row back above a field opened since.
    const removed = await f.edit("o.csv", { kind: "delete", ...f.opened(await f.rows("o.csv", 0, 40), 1, true) });
    const now = await f.rows("o.csv", 0, 40);
    const field = f.opened(now, 10, true); // record 13 now (1, 3 and 6 taken out)
    assert.equal(now.rows.find((row) => row.n === 10).cells[0], "13");
    assert.ok((await f.step("o.csv", removed.back)).ok, "撤销: row 1 back");
    const n1d = await f.edit("o.csv", { kind: "cell", ...field, col: 1, words: "name13X", seen: "name13" });
    lines = (await f.text("o.csv")).split("\n");
    assert.ok(n1d.ok && lines.includes("13,name13X,13") && lines.includes("14,name14,14"), "N1d: after 撤销 put a row back above: written into the record the field opened on", JSON.stringify(n1d));
    // A JSONL's line.
    const log = (await f.page("o.jsonl")).first;
    const line6 = f.opened(log, 6);
    assert.ok((await f.edit("o.jsonl", { kind: "delete", ...f.opened(log, 2) })).ok);
    const n1c = await f.edit("o.jsonl", { kind: "cell", ...line6, path: [1], keys: [["name", 0]], words: "n6X", seen: "n6" });
    assert.ok(n1c.ok && (await f.text("o.jsonl")).split("\n")[4] === '{"id":6,"name":"n6X"}', "N1c: a JSONL's value: written into record 6", JSON.stringify(n1c));
    await f.close();
  }

  // ---------- N1 in folderDataOwnRows' timing (2026-12-08) ----------
  // The scenario sends the edit while its delete is still being written (a 40 MB file copied); it failed three runs in four
  // because it read the file whole in a loop while it waited: its own open of the file, which the write's one look before
  // the rename (heldElsewhere) takes for another program's, the delete or the edit held, a card, the file as it was. Both
  // timings fixed here, never left to luck: the delete held in its write until the edit has come; a program reading the
  // file holding it across both writes.
  {
    const f = await folderOf({ "o.csv": csvOf(30) });
    const store = f.runtime.store();
    let reached = null;
    let release = null;
    const entered = new Promise((resolve) => { reached = resolve; });
    const gate = new Promise((resolve) => { release = resolve; });
    let first = true;
    const docs = createDataDocs({
      fileOf: (id) => store.fileOf(id), recordOf: (id) => store.recordOf(id),
      meta: { read: async () => ({}), change: async () => {} },
      // The first write (the delete's) waits in the DocumentService's door until it is let go.
      write: async (docId, plan, options) => {
        if (first) {
          first = false;
          reached();
          await gate;
        }
        return f.runtime.mount().writePlan(docId, plan, options);
      },
      logger: quiet,
    });
    const id = f.idOf("o.csv");
    const shown = (await docs.opened(id)).first;
    const field = (n) => {
      const at = (k) => shown.rows.find((row) => row.n === k);
      return { n, h: at(n).h, prev: at(n - 1)?.h ?? shown.hh, next: at(n + 1).h, version: shown.version, gen: shown.gen };
    };
    const deleting = docs.edit(id, { op: { kind: "delete", ...field(3) } });
    await entered;
    let editDone = false;
    const editing = docs.edit(id, { op: { kind: "cell", ...field(10), col: 1, words: "name10X", seen: "name10" } }).then((answer) => {
      editDone = true;
      return answer;
    });
    await wait(50);
    assert.equal(editDone, false, "the edit waits while the delete is being written (one after the other)");
    release();
    const [deleted, edited] = await Promise.all([deleting, editing]);
    const lines = (await f.text("o.csv")).split("\n");
    assert.ok(deleted.ok && edited.ok && edited.n === 9, "N1, the delete on its way as the edit came: the edit written after it, into record 10 (row 9 now)", JSON.stringify({ deleted: deleted.reason ?? "ok", edited: edited.reason ?? edited.n }));
    assert.ok(lines.includes("10,name10X,10") && lines.includes("11,name11,11") && !lines.includes("3,name3,3"), "row 3 gone, record 10 written, record 11 untouched");
    docs.close();
    await f.close();
  }
  if (windows || process.platform === "linux") {
    // A program reading the file (the scenario's own wait for the words, a backup, a viewer) has it open at the write's look and
    // again after the wait (HELD_WAIT_MS, 1.5 s each here): both writes held, nothing written (what the scenario met); let go,
    // each sent again is written, the edit into record 10 a row up.
    const f = await folderOf({ "o.csv": csvOf(30) });
    const before = await f.text("o.csv");
    const shown = (await f.page("o.csv")).first;
    const field3 = f.opened(shown, 3, true);
    const field10 = f.opened(shown, 10, true);
    const reader = await holder(f.file("o.csv"), `process.stdin.on("data", () => process.exit(0));`, { read: true });
    let deleted;
    let edited;
    try {
      assert.equal(await heldElsewhere(f.file("o.csv")), true, "a reader's open is told by the one look");
      deleted = await f.edit("o.csv", { kind: "delete", ...field3 });
      edited = await f.edit("o.csv", { kind: "cell", ...field10, col: 1, words: "name10X", seen: "name10" });
    } finally {
      reader.release();
      await reader.exited;
    }
    assert.ok(deleted.reason === "held" && edited.reason === "held", "a reader holding the file at both looks: the delete and the edit held (their cards' 再试一次)", JSON.stringify([deleted.reason, edited.reason]));
    assert.equal(await f.text("o.csv"), before, "nothing written while it was read");
    const again = await f.edit("o.csv", { kind: "delete", ...field3 });
    const edit = await f.edit("o.csv", { kind: "cell", ...field10, col: 1, words: "name10X", seen: "name10" });
    const lines = (await f.text("o.csv")).split("\n");
    assert.ok(again.ok && edit.ok && edit.n === 9, "let go, 再试一次: the delete written, the edit into record 10 (row 9 now)", JSON.stringify([again.reason ?? "ok", edit.reason ?? edit.n]));
    assert.ok(lines.includes("10,name10X,10") && lines.includes("11,name11,11") && !lines.includes("3,name3,3"), "row 3 gone, record 10 written, record 11 untouched");
    await f.close();
  }

  // ---------- a program that has the file open for a moment (2026-12-08: the copy looks again after one wait) ----------
  // A sync client uploading a file just written, a backup tool, a viewer: it opens the file to read it and lets go in a second
  // or two. The write's one look finds it open, the copy waits once (HELD_WAIT_MS, here a short `heldWait`) and looks again:
  // let go, written this time; open across the wait, held (the card), the temp file taken away, the file as it was.
  if (windows || process.platform === "linux") {
    const f = await folderOf({ "o.csv": csvOf(30) });
    const target = f.file("o.csv");
    const temps = async () => (await fs.readdir(path.dirname(target)).catch(() => [])).filter((name) => name.endsWith(".tmp"));
    const cutOf = async (word) => {
      const bytes = await fs.readFile(target);
      const stat = await fs.stat(target);
      const at = bytes.indexOf(`${word},`);
      return { bytes, cut: { start: at, end: at + word.length, bytes: Buffer.from(`${word}-longer`) }, expect: { size: stat.size, mtimeMs: stat.mtimeMs, at: 0, bytes: bytes.subarray(0, 40) } };
    };
    // Let go within the wait (the reader exits by itself 250 ms after it has the file).
    {
      const { bytes, cut, expect } = await cutOf("name2");
      const reader = await holder(target, `setTimeout(() => process.exit(0), 250);`, { read: true });
      assert.equal(await heldElsewhere(target), true, "the reader has it open at the first look");
      const done = await spliceFile(target, cut, { expect, heldWait: 700 });
      await reader.exited;
      assert.equal(done, true, "let go in the wait: written this time");
      assert.equal(await fs.readFile(target, "utf8"), bytes.toString("utf8").replace(",name2,", ",name2-longer,"), "the longer edit is in");
      assert.deepEqual(await temps(), [], "no temp file left");
    }
    // Open across the wait: held after it, never before it; nothing written, the temp file gone.
    {
      const { bytes, cut, expect } = await cutOf("name3");
      const reader = await holder(target, `process.stdin.on("data", () => process.exit(0));`, { read: true });
      let thrown = null;
      const started = Date.now();
      try {
        await spliceFile(target, cut, { expect, heldWait: 200 });
      } catch (error) {
        thrown = error;
      }
      const took = Date.now() - started;
      reader.release();
      await reader.exited;
      assert.equal(thrown?.code, "HELD", "open across the wait: held", String(thrown?.code));
      assert.ok(took >= 180, "held only after the wait", String(took));
      assert.deepEqual(await fs.readFile(target), bytes, "nothing written");
      assert.deepEqual(await temps(), [], "the temp file taken away");
    }
    await f.close();
    // Through the runtime, the default wait: a reader that lets go 700 ms after it has the file, the reader's longer edit is
    // written, no card (the page's request waits that long for its answer, once).
    {
      const g = await folderOf({ "o.csv": csvOf(30) });
      const shown = (await g.page("o.csv")).first;
      const reader = await holder(g.file("o.csv"), `setTimeout(() => process.exit(0), 700);`, { read: true });
      const answer = await g.edit("o.csv", { kind: "cell", ...g.opened(shown, 2, true), col: 1, words: "name2-longer", seen: "name2" });
      await reader.exited;
      assert.ok(answer.ok, "a reader open for a moment: the longer edit written (not held)", JSON.stringify(answer));
      assert.ok((await g.text("o.csv")).split("\n").includes("2,name2-longer,2"), "the edit is in the file");
      await g.close();
    }
  }

  // ---------- N2: a neighbour changed outside, the record itself untouched ----------
  {
    const f = await folderOf({ "b.csv": "id,city,note\n1,a,\n2,b,\n3,c,\n4,d,\n5,e,\n6,f,\n7,g,\n8,h,\n", "b.jsonl": '{"id":1,"v":"a"}\n{"id":2,"v":"b"}\n{"id":3,"v":"c"}\n{"id":4,"v":"d"}\n{"id":5,"v":"e"}\n' });
    const shown = (await f.page("b.csv")).first;
    const field6 = f.opened(shown, 6, true);
    await fs.writeFile(f.file("b.csv"), (await f.text("b.csv")).replace("\n5,e,\n", "\n5,e,已付\n"));
    const n2a = await f.edit("b.csv", { kind: "cell", ...field6, col: 1, words: "F", seen: "f" });
    assert.ok(n2a.ok && (await f.text("b.csv")).includes("\n5,e,已付\n6,F,\n"), "N2a: the row above changed outside: the record's edit written, the other's kept", JSON.stringify(n2a));
    const again = await f.rows("b.csv");
    const field3 = f.opened(again, 3, true);
    await fs.writeFile(f.file("b.csv"), (await f.text("b.csv")).replace("\n4,d,\n", "\n4,d,加急\n"));
    const n2b = await f.edit("b.csv", { kind: "cell", ...field3, col: 1, words: "C", seen: "c" });
    assert.ok(n2b.ok && (await f.text("b.csv")).includes("\n3,C,\n4,d,加急\n"), "N2b: the row below changed outside: written", JSON.stringify(n2b));
    const log = (await f.page("b.jsonl")).first;
    const line4 = f.opened(log, 4);
    await fs.writeFile(f.file("b.jsonl"), (await f.text("b.jsonl")).replace('{"id":3,"v":"c"}', '{"id":3,"v":"c","by":"agent"}'));
    const n2c = await f.edit("b.jsonl", { kind: "cell", ...line4, path: [1], keys: [["v", 0]], words: "D", seen: "d" });
    assert.ok(n2c.ok && (await f.text("b.jsonl")).split("\n")[3] === '{"id":4,"v":"D"}', "N2c: a JSONL's line above changed: the value written", JSON.stringify(n2c));
    await f.close();
  }

  // ---------- N3: an outside write that kept the size and the time, before the edit ----------
  {
    const f = await folderOf({ "s.csv": `id,city,note\n${Array.from({ length: 600 }, (_, at) => `${at + 1},city${String(at + 1).padStart(4, "0")},note${String(at + 1).padStart(4, "0")}`).join("\n")}\n` });
    await fs.utimes(f.file("s.csv"), 1700000000, 1700000000); // whole seconds, as a FAT volume keeps them
    const first = await f.page("s.csv");
    await f.rows("s.csv", 200, 100);
    await wait(300); // the index built (checkpoints at rows 0, 256, 512)
    const window = await f.rows("s.csv", 200, 100);
    const field = f.opened(window, 250, true);
    const sameStamp = async (change) => {
      const before = await fs.stat(f.file("s.csv"));
      const was = await fs.readFile(f.file("s.csv"), "latin1");
      const next = change(was);
      assert.equal(next.length, was.length);
      await fs.writeFile(f.file("s.csv"), next, "latin1");
      await fs.utimes(f.file("s.csv"), before.atime, before.mtime);
    };
    await sameStamp((was) => was.replace("\n2,city0002,note0002\n", "\n2,city0002,note0002XYZ\n").replace("\n500,city0500,note0500\n", "\n500,city0500,note0\n"));
    const n3a = await f.edit("s.csv", { kind: "cell", ...field, col: 1, words: "EDITED", seen: "city0250" });
    assert.ok(n3a.ok && n3a.gen !== first.gen, "N3: the edit after it read the file anew first (a new generation) and wrote", JSON.stringify({ ok: n3a.ok, gen: n3a.gen }));
    assert.ok((await f.text("s.csv")).includes("\n250,EDITED,note0250\n"));
    assert.equal((await f.rows("s.csv", 300, 2)).rows[0].cells[0], "301", "N3b: row 301 is record 301 (the index read anew)");
    assert.equal((await f.rows("s.csv", 255, 1)).rows[0].cells.length, 3, "N3c: a window at a checkpoint starts with a whole row");
    await f.close();
    // The watcher's news of such a write (no edit): read anew.
    const g = await folderOf({ "t.csv": "id,v\n1,aaa\n2,bbb\n" });
    const { docs } = docsOf(g);
    const id = g.idOf("t.csv");
    await docs.opened(id);
    const before = await fs.stat(g.file("t.csv"));
    await fs.writeFile(g.file("t.csv"), "id,v\n1,aaaa\n2,bb\n");
    await fs.utimes(g.file("t.csv"), before.atime, before.mtime);
    assert.equal(await docs.noticed(id), "rewritten", "N3: the same size and time, other bytes: read anew");
    assert.equal((await docs.rows(id)).rows[0].cells[1], "aaaa");
    docs.close();
    await g.close();
  }

  // ---------- N4: the file's entry put out of those kept open ----------
  {
    const files = {};
    // One more than the files kept open (the count's limit: files this small weigh too little for the bytes' one).
    for (let at = 0; at <= OPEN_MOST; at++) files[`f${at}.csv`] = "id,v\n1,a\n2,b\n3,c\n";
    const f = await folderOf(files);
    const shown = (await f.page("f0.csv")).first;
    const first = await f.edit("f0.csv", { kind: "cell", ...f.opened(shown, 1, true), col: 1, words: "A", seen: "a" });
    const field = f.opened(shown, 2, true);
    for (let at = 1; at <= OPEN_MOST; at++) await f.page(`f${at}.csv`); // the others opened: f0's entry put out, read anew next
    const n4 = await f.edit("f0.csv", { kind: "cell", ...field, col: 1, words: "B", seen: "b" });
    assert.ok(n4.ok, "N4: a field opened before its entry was put out: written (its generation's reading kept)", JSON.stringify(n4));
    assert.ok((await f.step("f0.csv", first.back)).ok, "N4: its journal kept: 撤销 of the edit before");
    assert.equal(await f.text("f0.csv"), "id,v\n1,a\n2,B\n3,c\n");
    await f.close();
  }

  // ---------- N8: an edit sent again with its request's id ----------
  {
    const f = await folderOf({ "g.csv": "id,v\n1,a\n" });
    await f.page("g.csv");
    const a = await f.edit("g.csv", { kind: "insert" }, {});
    const one = await f.edit("g.csv", { kind: "insert", request: "req-insert-0001" });
    const two = await f.edit("g.csv", { kind: "insert", request: "req-insert-0001" });
    assert.ok(a.ok && one.ok && two.ok && two.again === true && two.back === one.back, "N8: the same request again: answered as it was (again)");
    assert.equal(await f.text("g.csv"), "id,v\n1,a\n,\n,\n", "N8: one row put in by the two sendings (and one by the first edit)");
    const shown = await f.rows("g.csv");
    const cell = { kind: "cell", ...f.opened(shown, 1, true), col: 1, words: "A", seen: "a", request: "req-cell-00001" };
    assert.ok((await f.edit("g.csv", cell)).ok);
    const again = await f.edit("g.csv", cell);
    assert.ok(again.ok && again.again, "N8: a cell's edit sent again: no conflict card (its own words not taken for someone else's)");
    await f.close();
  }

  // ---------- N9: another program's write in the moment after Gallery's ----------
  {
    const f = await folderOf({ "a.csv": `id,v\n${Array.from({ length: 10 }, (_, at) => `${at + 1},v${at + 1}`).join("\n")}\n` });
    const { docs, afterWith } = docsOf(f);
    const id = f.idOf("a.csv");
    const first = await docs.opened(id);
    await wait(100);
    afterWith((target) => fs.appendFile(target, "11,appended-by-a-logger\n"));
    const answer = await docs.edit(id, { op: { kind: "cell", n: 3, h: first.first.rows[2].h, version: first.version, gen: first.gen, col: 1, words: "EDITED", seen: "v3" } });
    assert.ok(answer.ok && answer.total === 11, "N9: a line appended right after the write: taken in (the answer counts it)", JSON.stringify({ ok: answer.ok, total: answer.total }));
    assert.equal(await docs.noticed(id), "appended", "N9: its news told (kept among the versions as that program's, the pages told)");
    assert.equal((await docs.rows(id)).total, 11);
    docs.close();
    await f.close();
  }

  // ---------- N7: a temp file a Gallery process ended mid-copy left (docs/folders.md "Writes": once a process each) ----------
  // Beside the file, the file's own at this process's first write of it; in the folder's tmp/, as its store opens and at
  // this process's first temp file there (on Windows a write's temp file goes beside the file: tmp/ left to the next open);
  // never at every write.
  {
    const f = await folderOf({ "k.csv": "id,v\n1,a\n" });
    const tmp = path.join(f.state, "tmp");
    await fs.mkdir(tmp, { recursive: true });
    const gone = spawnSync(process.execPath, ["-e", "0"]).pid;
    const dead = `${gone}.1796561706580.ed843d.tmp`;
    const live = `${process.pid}.1796561706580.abcdef.tmp`;
    const beside = `.k.csv.${gone}.1796561706580.ed843d.tmp`;
    const another = `.l.csv.${gone}.1796561706580.ed843d.tmp`;
    await fs.writeFile(path.join(tmp, dead), "a copy cut short");
    await fs.writeFile(path.join(tmp, live), "this process's");
    await fs.writeFile(path.join(f.root, beside), "a copy cut short");
    await fs.writeFile(path.join(f.root, another), "another file's");
    const shown = (await f.page("k.csv")).first;
    assert.ok((await f.edit("k.csv", { kind: "cell", ...f.opened(shown, 1, true), col: 1, words: "longer words", seen: "a" })).ok);
    const names = async (dir) => (await fs.readdir(dir)).filter((name) => name.endsWith(".tmp")).sort();
    assert.deepEqual(await names(f.root), [another], "N7: the file's first write took away a gone process's temp file beside it (another file's left)");
    assert.deepEqual(await names(tmp), windows ? [dead, live].sort() : [live], windows ? "N7: Windows: the write's temp file beside the file, tmp/ left to the store's next open" : "N7: the first temp file in tmp/ took away a gone process's (this process's left)");
    // Left again after this process swept: not at its next write (once a process), at the store's next open.
    await fs.writeFile(path.join(tmp, dead), "a copy cut short");
    await fs.writeFile(path.join(f.root, beside), "a copy cut short");
    const now = await f.rows("k.csv");
    assert.ok((await f.edit("k.csv", { kind: "cell", ...f.opened(now, 1, true), col: 1, words: "longer words still", seen: "longer words" })).ok);
    assert.deepEqual([await names(f.root), await names(tmp)], [[beside, another].sort(), [dead, live].sort()], "N7: never at every write");
    await f.close();
    await openFolderStore({ id: "fp-rbstor2", root: f.root, state: f.state });
    assert.deepEqual(await names(tmp), [live], "N7: tmp/ swept as the store opens");
  }

  // ---------- R1: a read-only file ----------
  {
    const f = await folderOf({ "r.csv": "id,v\n1,a\n2,b\n" });
    await fs.chmod(f.file("r.csv"), 0o444);
    const shown = (await f.page("r.csv")).first;
    const started = Date.now();
    const answer = await f.edit("r.csv", { kind: "cell", ...f.opened(shown, 1, true), col: 1, words: "AAA", seen: "a" });
    assert.ok(answer.reason === "readonly" && Date.now() - started < 1000, "R1: a read-only file: said at once (no 再试一次)", JSON.stringify({ answer, took: Date.now() - started }));
    assert.equal(await f.text("r.csv"), "id,v\n1,a\n2,b\n");
    await fs.chmod(f.file("r.csv"), 0o644);
    await f.close();
  }

  // ---------- the generations' readings: the last ones kept ----------
  {
    const f = await folderOf({ "d.csv": "a;b\n1;2\n" });
    const { docs } = docsOf(f);
    const id = f.idOf("d.csv");
    const first = await docs.opened(id);
    for (let at = 0; at < 20; at++) await docs.setDialect(id, at % 2 ? null : { delimiter: ",", quote: '"', header: true, encoding: "utf-8" });
    assert.ok(docs.entry(id).dialects.size <= 16, "the readings of the last 16 generations kept, no more", String(docs.entry(id).dialects.size));
    const old = await docs.edit(id, { op: { kind: "cell", n: 1, h: first.first.rows[0].h, version: first.version, gen: first.gen, col: 0, words: "9", seen: "1" } });
    assert.equal(old.reason, "changed", "an edit of a generation no longer kept: refused, never written by a reading it cannot check");
    docs.close();
    await f.close();
  }
} finally {
  await fs.rm(temporary, { recursive: true, force: true, maxRetries: 5 });
}

console.log(`Checked writing a local folder's CSV and JSONL, the second review's cases: a log another program keeps open to append${windows ? "" : " (its Windows half not run here)"} (a longer write refused, as many bytes written, not a line lost; off Windows a file seen appended to a moment ago), a rename tried again while another program holds the file checked again first (a data file's splice and a Markdown document's write), the reader's own row taken out or put back above an open field (an edit that came while the delete was being written; both held while a program reads the file, written once it lets go), a neighbour changed outside, an outside write that kept the size and time before the edit, an entry put out of those kept open, an edit sent again with its request's id, a line appended right after Gallery's write, a temp file of a process gone swept, a read-only file, the generations' readings kept to the last 16.`);
