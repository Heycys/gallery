import { removedAtExit } from "./workspace-env.mjs"; // (its temporary folder taken away however the test ends, but killed)
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import fsSync from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { createDataDocs } from "../../src/server/folder-data.mjs";
import { spliceFile } from "../../src/server/document-writes.mjs";
import { storeWriter } from "./fixtures/data-writes.mjs";
import { createFolderRuntime } from "../../src/server/folder-runtime.mjs";
import { openFolderStore } from "../../src/server/folder-store.mjs";

// Writing a local folder's CSV and JSONL, the fourth independent review of 2026-12-06 (docs/folders.md "Writing a data
// file", "Writes"; each case named by its item): the reader's row taken out by an Agent, the next one slid into its
// number (R4a: the same value in the edited cell; R4b: another one), and a row put in right above it while it changed:
// never written into another record, no row of another record on the card; a run of rows alike, the file written
// elsewhere (R4c: the middle one written; R4d: a repeated log line's value); an Agent's one append (R4-3: held for 20 s
// only, 10 minutes where no open can be told); an in-place write another
// program cuts and rewrites the file under (R4-1: said `torn`, the file read anew). Rows alike tens of rows apart (the
// review of MF-14's fixes, its #1, #3): a row of the same bytes beside one neighbour the page saw is never taken for the
// reader's; told apart by the rows alike the page held (`twins`) and the cells it saw (`orig`), an edit and a paste.

const temporary = removedAtExit(await fs.mkdtemp(path.join(os.tmpdir(), "gallery-folder-data-races-4-")));
const TOKEN = "d".repeat(32);
const quiet = { warn() {}, info() {}, error() {} };
const windows = process.platform === "win32";
let cases = 0;

// A folder of `files` served by its runtime (folder-data-edit-races.mjs's).
async function folderOf(files) {
  const base = path.join(temporary, `case-${++cases}`);
  const root = path.join(base, "folder");
  for (const [name, data] of Object.entries(files)) {
    await fs.mkdir(path.dirname(path.join(root, name)), { recursive: true });
    await fs.writeFile(path.join(root, name), data);
  }
  const runtime = createFolderRuntime({ id: `fp-rd${String(cases).padStart(4, "0")}`, root, state: path.join(base, "state"), watch: false, token: TOKEN, logger: quiet });
  await runtime.ready;
  const server = http.createServer((request, response) => runtime.handle(request, response, (error) => { response.statusCode = 500; response.end(String(error?.stack ?? error)); }));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  server.keepAliveTimeout = 60000; // an idle socket closed at 5 s as fetch takes it again resets a POST (folder-data.mjs)
  const origin = `http://127.0.0.1:${server.address().port}`;
  const idOf = (name) => runtime.store().list().find((doc) => doc.path === name)?.id;
  const get = (route) => fetch(`${origin}${route}`).then((response) => (response.headers.get("content-type")?.includes("json") ? response.json() : response.text()));
  const post = (route, body) => fetch(`${origin}${route}`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", "X-Gallery-Token": TOKEN }, body: JSON.stringify(body) }).then((response) => response.json());
  const page = async (name) => JSON.parse(/<script type="application\/json" id="gallery-data"[^>]*>([^<]*)<\/script>/.exec(await get(`/generated/${idOf(name)}.html`))[1]);
  const edit = (name, op) => post("/__gallery/folder/data-edit", { slug: idOf(name), op });
  const paste = (name, op) => post("/__gallery/folder/data-paste", { slug: idOf(name), op });
  const file = (name) => path.join(root, name);
  const text = (name) => fs.readFile(file(name), "utf8");
  const opened = (shown, n, header = false) => {
    const at = (k) => shown.rows.find((row) => row.n === k);
    return { n, h: at(n).h, prev: n === 1 ? (header ? shown.hh ?? "" : "") : at(n - 1)?.h ?? "", next: at(n + 1)?.h ?? "", version: shown.version, gen: shown.gen };
  };
  const close = async () => {
    server.close();
    await runtime.close();
  };
  return { runtime, base, root, idOf, page, edit, paste, file, text, opened, close };
}
// A docs of the test's on folder `f` (`platform`), its splice the store's.
const docsOf = (f, platform = process.platform) => {
  const store = f.runtime.store();
  return createDataDocs({ fileOf: (id) => store.fileOf(id), recordOf: (id) => store.recordOf(id), meta: { read: async () => ({}), change: async () => {} }, write: storeWriter(store), logger: quiet, platform });
};
const tasks = (state = () => "todo") => `id,task,state\n${Array.from({ length: 8 }, (_, at) => `${at + 1},task${at + 1},${state(at)}`).join("\n")}\n`;

try {
  // ---------- R4a, R4b: the reader's row taken out by an Agent, the next one slid into its number ----------
  {
    const data = tasks();
    const f = await folderOf({ "a.csv": data, "b.csv": tasks((at) => (at === 4 ? "doing" : "todo")), "c.csv": data });
    const fieldA = f.opened((await f.page("a.csv")).first, 4, true); // 4,task4,todo
    await fs.writeFile(f.file("a.csv"), data.replace("\n4,task4,todo\n", "\n"));
    const a = await f.edit("a.csv", { kind: "cell", ...fieldA, col: 2, words: "done", seen: "todo" });
    assert.ok(a.reason === "changed" && a.row === null, "R4a: the next row's state the same as the reader saw: a card, no row of task 5 on it", JSON.stringify(a));
    assert.equal(await f.text("a.csv"), data.replace("\n4,task4,todo\n", "\n"), "R4a: nothing written into task 5");
    const before = await f.text("b.csv");
    const fieldB = f.opened((await f.page("b.csv")).first, 4, true);
    await fs.writeFile(f.file("b.csv"), before.replace("\n4,task4,todo\n", "\n"));
    const b = await f.edit("b.csv", { kind: "cell", ...fieldB, col: 2, words: "done", seen: "todo" });
    assert.ok(b.reason === "changed" && b.row === null, "R4b: another state: a card, no row of task 5 (保留我的 would write into it)", JSON.stringify(b));
    // A row put in right above the reader's, and the reader's changed (one write of an Agent's): row n is the new one.
    const fieldC = f.opened((await f.page("c.csv")).first, 4, true);
    await fs.writeFile(f.file("c.csv"), data.replace("\n4,task4,todo\n", "\n3.5,inserted,todo\n4,task4-renamed,todo\n"));
    const c = await f.edit("c.csv", { kind: "cell", ...fieldC, col: 2, words: "done", seen: "todo" });
    assert.ok(c.reason === "changed" && c.row === null, "R4: a row put in above and the reader's changed: a card, never written into the row put in", JSON.stringify(c));
    assert.ok(!(await f.text("c.csv")).includes("done"), "nothing written");
    await f.close();
  }

  // ---------- R4c, R4d: a run of rows alike, the file written elsewhere ----------
  {
    const f = await folderOf({ "c.csv": "task,owner\n写方案,me\n,\n,\n,\n评审,me\n", "d.jsonl": '{"event":"ping","n":1}\n{"event":"ping","n":1}\n{"event":"ping","n":1}\n{"event":"start","n":1}\n' });
    const field = f.opened((await f.page("c.csv")).first, 3, true); // the middle blank row
    await fs.writeFile(f.file("c.csv"), (await f.text("c.csv")).replace("评审,me", "评审,agent"));
    const c = await f.edit("c.csv", { kind: "cell", ...field, col: 0, words: "我的任务", seen: "" });
    assert.ok(c.ok && (await f.text("c.csv")) === "task,owner\n写方案,me\n,\n我的任务,\n,\n评审,agent\n", "R4c: the middle of a run of blank rows, the file written elsewhere: written where it stood", JSON.stringify(c));
    const line = f.opened((await f.page("d.jsonl")).first, 2);
    await fs.appendFile(f.file("d.jsonl"), '{"event":"tick","n":1}\n'); // the log goes on
    const d = await f.edit("d.jsonl", { kind: "cell", ...line, path: [1], keys: [["n", 0]], words: "2", seen: "1" });
    assert.ok(d.ok && (await f.text("d.jsonl")).split("\n")[1] === '{"event":"ping","n":2}', "R4d: a repeated log line's value (as many bytes), the log appended to: written into the second", JSON.stringify(d));
    await f.close();
  }

  // ---------- R4-3: an Agent's one append ----------
  for (const platform of ["win32", "darwin"]) {
    const f = await folderOf({ "a.csv": "id,task\n1,写方案\n2,评审\n" });
    const docs = docsOf(f, platform);
    const id = f.idOf("a.csv");
    await docs.opened(id);
    await fs.appendFile(f.file("a.csv"), "3,Agent 加的任务\n"); // its file closed at once
    assert.equal(await docs.noticed(id), "appended");
    const shown = async () => docs.rows(id);
    const near = (rows, n) => ({ n, h: rows.rows.find((row) => row.n === n).h, prev: n === 1 ? rows.hh ?? "" : rows.rows.find((row) => row.n === n - 1)?.h ?? "", next: rows.rows.find((row) => row.n === n + 1)?.h ?? "" });
    const held = await docs.edit(id, { op: { kind: "insert" } });
    assert.equal(held.reason, "held", `${platform}: a moment after the append: 新建一行 held`);
    docs.entry(id).appendedAt -= 25 * 1000; // quiet for 25 s
    const longerSoon = await docs.edit(id, { op: { kind: "cell", ...near(await shown(), 1), col: 1, words: "写方案（改长了）", seen: "写方案" } });
    if (platform === "win32") {
      assert.ok(longerSoon.ok, "R4-3: quiet for 20 s: a longer cell written (Windows looks for an open before the rename)", JSON.stringify(longerSoon));
      assert.ok((await docs.edit(id, { op: { kind: "insert" } })).ok, "R4-3: 新建一行 written");
      assert.ok((await docs.edit(id, { op: { kind: "delete", ...near(await shown(), 2) } })).ok, "R4-3: 删除这一行 written");
      assert.equal(await f.text("a.csv"), "id,task\n1,写方案（改长了）\n3,Agent 加的任务\n,\n");
    } else {
      assert.equal(longerSoon.reason, "held", "R4-3 (macOS, no open to be told): quiet for 25 s, still held");
      docs.entry(id).appendedAt -= 10 * 60 * 1000;
      assert.ok((await docs.edit(id, { op: { kind: "insert" } })).ok, "R4-3 (macOS): quiet for 10 minutes: written");
    }
    docs.close();
    await f.close();
  }

  // R4-2 (a file never seen appended to, its first longer edit while a logger opening it for each line writes in the very
  // moment of the rename): not changed, written down (docs/folders.md "Not yet"); every edit after one sees it grown first.

  // ---------- R4-1: an in-place write another program cuts and rewrites the file under ----------
  if (windows) {
    const base = path.join(temporary, "torn");
    const root = path.join(base, "folder");
    await fs.mkdir(root, { recursive: true });
    const target = path.join(root, "a.csv");
    const original = `id,v\n${Array.from({ length: 40 }, (_, at) => `${at + 1},value${String(at + 1).padStart(3, "0")}`).join("\n")}\n`;
    const store = await openFolderStore({ id: "fp-rdtorn1", root, state: path.join(base, "state") });
    await store.reconcile(new Map([["a.csv", "csv"]]));
    const probe = await fs.open(target, "w");
    const Handle = Object.getPrototypeOf(probe);
    await probe.close();
    const realWrite = Handle.write;
    const splice = async (cut) => {
      const stat = await fs.stat(target);
      const before = await fs.readFile(target);
      return spliceFile(target, cut, { expect: { size: stat.size, mtimeMs: stat.mtimeMs, at: cut.start - 2, bytes: before.subarray(cut.start - 2, cut.end + 2) }, tmp: store.tmp, platform: store.platform });
    };
    const theirs = "id,v\n1,new\n2,new\n";
    const start = original.indexOf("30,value030") + 3;
    // Untouched meanwhile: written whole (its handle shares: another program may read the file the while).
    await fs.writeFile(target, original);
    let read = null;
    let once = true;
    Handle.write = async function (...args) {
      if (once) {
        once = false;
        read = fsSync.readFileSync(target, "utf8").length;
      }
      return realWrite.apply(this, args);
    };
    try {
      assert.equal(await splice({ start, end: start + 8, bytes: Buffer.from("VALUE030") }), true);
    } finally {
      Handle.write = realWrite;
    }
    assert.ok(read === original.length && (await fs.readFile(target, "utf8")) === original.replace("30,value030", "30,VALUE030"), "R4-1: another program reads the file while Gallery writes in place; the write whole");
    // Another program cuts and rewrites it in the moment between the check and the write: said (TORN), never taken for written.
    await fs.writeFile(target, original);
    const held = fsSync.openSync(target, "r+");
    once = true;
    Handle.write = async function (...args) {
      if (once) {
        once = false;
        fsSync.ftruncateSync(held, 0);
        fsSync.writeSync(held, theirs, 0);
      }
      return realWrite.apply(this, args);
    };
    let thrown = null;
    try {
      await splice({ start, end: start + 8, bytes: Buffer.from("VALUE030") });
    } catch (error) {
      thrown = error.code;
    } finally {
      Handle.write = realWrite;
      fsSync.closeSync(held);
    }
    assert.equal(thrown, "TORN", "R4-1: cut and rewritten through a shared handle while it was written: said (torn), not ok");
    // The data file's edit says so (torn) and reads the file anew.
    const f = await folderOf({ "t.csv": original });
    const docs = docsOf(f);
    const id = f.idOf("t.csv");
    const first = (await docs.opened(id)).first;
    const other = fsSync.openSync(f.file("t.csv"), "r+");
    once = true;
    Handle.write = async function (...args) {
      if (once) {
        once = false;
        fsSync.ftruncateSync(other, 0);
        fsSync.writeSync(other, theirs, 0);
      }
      return realWrite.apply(this, args);
    };
    let answer;
    try {
      const row = first.rows[29];
      answer = await docs.edit(id, { op: { kind: "cell", n: 30, h: row.h, prev: first.rows[28].h, next: first.rows[30].h, version: first.version, gen: first.gen, col: 1, words: "VALUE030", seen: "value030" } });
    } finally {
      Handle.write = realWrite;
      fsSync.closeSync(other);
    }
    assert.equal(answer.reason, "torn", "R4-1: the edit says the file was rewritten under it (torn)");
    assert.equal(await docs.noticed(id), "rewritten", "and the file is read anew");
    docs.close();
    await f.close();
  }

  // ---------- R5c: the same one of four records alike taken out by the reader and by an Agent ----------
  {
    const data = "item,amount\n午饭,30\n咖啡,25\n咖啡,25\n咖啡,25\n咖啡,25\n晚饭,40\n";
    const f = await folderOf({ "r.csv": data });
    const shown = (await f.page("r.csv")).first;
    const third = f.opened(shown, 3, true); // the second 咖啡
    await fs.writeFile(f.file("r.csv"), data.replace("\n咖啡,25\n咖啡,25\n咖啡,25\n咖啡,25\n", "\n咖啡,25\n咖啡,25\n咖啡,25\n")); // the Agent's
    const taken = await f.edit("r.csv", { kind: "delete", ...third });
    assert.equal(taken.reason, "changed", "R5c: a row taken out among rows alike after another program's write: not told apart, refused (no second one taken)");
    assert.equal((await f.text("r.csv")).split("\n").filter((line) => line === "咖啡,25").length, 3, "R5c: three left, as the Agent left them");
    // A cell of one of them is still written at its number (R4c: into which of records alike is no record's loss).
    const now = await f.page("r.csv");
    const cell = f.opened(now.first, 3, true);
    await fs.writeFile(f.file("r.csv"), (await f.text("r.csv")).replace("晚饭,40", "晚饭,41"));
    assert.ok((await f.edit("r.csv", { kind: "cell", ...cell, col: 1, words: "26", seen: "25" })).ok, "a cell among rows alike: still written at its number");
    await f.close();
  }

  // ---------- two rows swapped by another program, the cell the reader writes the same in both (MF-14's fuzz) ----------
  {
    // The record's bytes near, beside none of its neighbours, another record where it stood: none told apart, a card
    // with no row (its 保留我的 would write into the record swapped in), nothing written. Before, written into that one.
    const data = `k,v\n${Array.from({ length: 40 }, (_, at) => `${at + 1},v${at + 1}`).join("\n")}\n`;
    const swapped = data.replace("\n8,v8\n", "\n@\n").replace("\n20,v20\n", "\n8,v8\n").replace("\n@\n", "\n20,v20\n");
    const f = await folderOf({ "s.csv": data, "t.csv": tasks() });
    const row = f.opened((await f.page("s.csv")).first, 20, true);
    await fs.writeFile(f.file("s.csv"), swapped);
    const past = await f.edit("s.csv", { kind: "cell", ...row, col: 2, words: "X", seen: null });
    assert.ok(past.reason === "changed" && past.row === null && past.line === null, "swapped, a cell past both rows' last: a card with no row", JSON.stringify(past));
    assert.equal(await f.text("s.csv"), swapped, "swapped: nothing written");
    // The same words in the cell: task2 and task6 swapped, the reader's 6 its state as it saw it (todo in both).
    const sixth = f.opened((await f.page("t.csv")).first, 6, true);
    const tasksSwapped = tasks().replace("\n2,task2,todo\n", "\n@\n").replace("\n6,task6,todo\n", "\n2,task2,todo\n").replace("\n@\n", "\n6,task6,todo\n");
    await fs.writeFile(f.file("t.csv"), tasksSwapped);
    const same = await f.edit("t.csv", { kind: "cell", ...sixth, col: 2, words: "done", seen: "todo" });
    assert.ok(same.reason === "changed" && same.row === null, "swapped, the same words in the cell: a card with no row", JSON.stringify(same));
    assert.equal(await f.text("t.csv"), tasksSwapped, "swapped: task2 untouched");
    // The row above the reader's the same as it, where the page saw it (no sign of a move): another program's write of
    // another cell of the reader's kept, the reader's written over it, as ever.
    await fs.writeFile(f.file("t.csv"), "id,task,state\n1,p,q\n2,s,s\n2,s,s\n4,t,t\n");
    const twin = f.opened((await f.page("t.csv")).first, 3, true);
    await fs.writeFile(f.file("t.csv"), "id,task,state\n1,p,q\n2,s,s\n2,S,s\n4,t,t\n");
    const merged = await f.edit("t.csv", { kind: "cell", ...twin, col: 2, words: "done", seen: "s" });
    assert.ok(merged.ok, `the same row above it: written (${JSON.stringify(merged)})`);
    assert.equal(await f.text("t.csv"), "id,task,state\n1,p,q\n2,s,s\n2,S,done\n4,t,t\n", "the other cell's write kept, the row above untouched");
    await f.close();
  }

  // ---------- rows alike tens of rows apart (the review of MF-14's fixes, its #1, #3) ----------
  {
    // Row 10 "dup,1,2" between P and Q; row 40 the same bytes, the row above it P too (or the row below it Q). Another
    // program writes another cell of row 10 while the reader writes its c. Told nothing of row 40 (no `twins`): none told
    // apart, refused with no row (before: written into row 40, its row above or below the same as row 10's). Told that the
    // page held row 40 of those bytes where it stands, and row 10's cells as it saw them (`orig`): changed in place,
    // written into row 10, the other program's cell kept; by a cell's edit and by a paste alike.
    const rowsOf = (twinBelow) => {
      const rows = Array.from({ length: 100 }, (_, at) => `r${at + 1},5,6`);
      rows[8] = "P,0,0";
      rows[9] = "dup,1,2";
      rows[10] = "Q,0,0";
      if (twinBelow) rows[40] = "Q,0,0";
      else rows[38] = "P,0,0";
      rows[39] = "dup,1,2";
      return rows;
    };
    const csv = (rows) => `a,b,c\n${rows.join("\n")}\n`;
    for (const twinBelow of [false, true]) {
      for (const shift of [false, true]) {
        const rows = rowsOf(twinBelow);
        const f = await folderOf({ "e.csv": csv(rows), "p.csv": csv(rows), "t.csv": csv(rows), "q.csv": csv(rows) });
        const outside = [...rows];
        outside[9] = "dup,EXT,2";
        if (shift) outside.splice(4, 0, "ins,0,0"); // a row put in above it too: the record at 11 now
        const label = `the twin's ${twinBelow ? "row below" : "row above"} alike${shift ? ", a row put in above" : ""}`;
        // Each file as its page reads it (its own generation).
        const fields = {};
        for (const name of ["e.csv", "p.csv", "t.csv", "q.csv"]) fields[name] = f.opened((await f.page(name)).first, 10, true);
        const shown = (await f.page("e.csv")).first;
        const field = fields["e.csv"];
        const twins = shown.rows.filter((row) => row.n !== 10 && row.h === field.h).map((row) => row.n);
        assert.deepEqual(twins, [40], "the page holds row 40 of the same bytes");
        for (const name of ["e.csv", "p.csv", "t.csv", "q.csv"]) await fs.writeFile(f.file(name), csv(outside));
        const told = { twins, orig: ["dup", "1", "2"] };
        const edit = await f.edit("e.csv", { kind: "cell", ...field, col: 2, words: "USER", seen: "2" });
        assert.ok(edit.reason === "changed" && edit.row === null, `${label}, a cell's edit told nothing of row 40: a card with no row (${JSON.stringify(edit)})`);
        assert.equal(await f.text("e.csv"), csv(outside), `${label}: nothing written (never into row 40)`);
        const pasted = await f.paste("p.csv", { kind: "paste", gen: fields["p.csv"].gen, rows: [{ ...fields["p.csv"], cells: [{ col: 2, words: "USER", seen: "2" }] }], append: null });
        assert.deepEqual([pasted.reason, pasted.cells?.map((cell) => cell.reason)], ["cells", ["changed"]], `${label}, a paste told nothing of row 40: refused`);
        assert.equal(await f.text("p.csv"), csv(outside), `${label}: the paste wrote nothing`);
        const written = csv(outside).replace("dup,EXT,2", "dup,EXT,USER");
        const told1 = await f.edit("t.csv", { kind: "cell", ...fields["t.csv"], ...told, col: 2, words: "USER", seen: "2" });
        const told2 = await f.paste("q.csv", { kind: "paste", gen: fields["q.csv"].gen, rows: [{ ...fields["q.csv"], ...told, cells: [{ col: 2, words: "USER", seen: "2" }] }], append: null });
        if (shift) {
          // Moved and changed while a row of its bytes stands near: the page saw that one where it no longer is, none told apart.
          assert.equal(told1.reason, "changed", `${label}, told of row 40: still refused (rows moved since the page saw them)`);
          assert.equal(told2.reason, "cells", `${label}: the paste too`);
          assert.equal(await f.text("t.csv"), csv(outside));
          assert.equal(await f.text("q.csv"), csv(outside));
        } else {
          assert.ok(told1.ok, `${label}, told of row 40 and its cells: written in place (${JSON.stringify(told1)})`);
          assert.equal(await f.text("t.csv"), written, `${label}: into row 10, the other program's cell kept, row 40 untouched`);
          assert.ok(told2.ok, `${label}: the paste too (${JSON.stringify(told2)})`);
          assert.equal(await f.text("q.csv"), written, `${label}: the paste into row 10`);
        }
        await f.close();
      }
    }
    // The pair the bytes alone cannot tell (the review's pair.mjs): row 5 and row 8 alike as the page saw them, another
    // program changes row 5's source (in place), or row 8 was another record and the two were swapped; the files after are
    // the same, the page's ops the same but for the twin it held: in place written into row 5, swapped refused.
    const head = "level,source,message";
    const base = ["WARN,db,timeout", "INFO,db,job done", "ERROR,worker,retry", "INFO,worker,cache miss", "INFO,api,retry", "WARN,api,heartbeat ok", "INFO,db,timeout"];
    const after = [...base, "INFO,api,retry", "ERROR,api,job done"];
    after[4] = "INFO,web,retry";
    for (const [name, eighth, right] of [["in place", "INFO,api,retry", "INFO,web,USER"], ["swapped", "INFO,web,retry", null]]) {
      const seen = [...base, eighth, "ERROR,api,job done"];
      const f = await folderOf({ "l.csv": `${[head, ...seen].join("\n")}\n` });
      const shown = (await f.page("l.csv")).first;
      const field = f.opened(shown, 5, true);
      await fs.writeFile(f.file("l.csv"), `${[head, ...after].join("\n")}\n`);
      const twins = shown.rows.filter((row) => row.n !== 5 && row.h === field.h).map((row) => row.n);
      const answer = await f.edit("l.csv", { kind: "cell", ...field, twins, orig: ["INFO", "api", "retry"], col: 2, words: "USER", seen: "retry" });
      if (right) {
        assert.ok(answer.ok, `${name}: written (${JSON.stringify(answer)})`);
        assert.equal((await f.text("l.csv")).split("\n")[5], right, `${name}: into row 5`);
      } else {
        assert.ok(answer.reason === "changed" && answer.row === null, `${name}: a card with no row (${JSON.stringify(answer)})`);
        assert.ok(!(await f.text("l.csv")).includes("USER"), `${name}: nothing written (never into row 8, the record swapped in)`);
      }
      await f.close();
    }
    // Changed in place but two cells of it besides the one written (orig): another record may stand there (swapped in from
    // past the rows near): a card with no row; one cell besides: written.
    const g = await folderOf({ "g.csv": `k,v,w,x\n${Array.from({ length: 300 }, (_, at) => `${at + 1},v${at + 1},a,b`).join("\n")}\n` });
    const gShown = (await g.page("g.csv")).first;
    const gField = g.opened(gShown, gShown.rows.find((row) => row.cells[0] === "20").n, true);
    const gText = await g.text("g.csv");
    const gSwapped = gText.replace("\n20,v20,a,b\n", "\n@\n").replace("\n290,v290,a,b\n", "\n20,v20,a,b\n").replace("\n@\n", "\n290,v290,a,b\n");
    await fs.writeFile(g.file("g.csv"), gSwapped);
    const far = await g.edit("g.csv", { kind: "cell", ...gField, orig: ["20", "v20", "a", "b"], col: 3, words: "X", seen: "b" });
    assert.ok(far.reason === "changed" && far.row === null, `two rows swapped from past the rows near (two other cells differ): a card with no row (${JSON.stringify(far)})`);
    assert.equal(await g.text("g.csv"), gSwapped, "nothing written into the record swapped in");
    await fs.writeFile(g.file("g.csv"), gText.replace("\n20,v20,a,b\n", "\n20,v20,A,b\n"));
    const one = await g.edit("g.csv", { kind: "cell", ...gField, orig: ["20", "v20", "a", "b"], col: 3, words: "X", seen: "b" });
    assert.ok(one.ok, `one other cell changed outside: written (${JSON.stringify(one)})`);
    assert.ok((await g.text("g.csv")).includes("\n20,v20,A,X\n"));
    await g.close();
  }

  // ---------- torn: the reader's words kept on a card, 放弃 and 复制我的文字, never 再试一次 ----------
  {
    const { JSDOM } = await import("jsdom");
    const dom = new JSDOM("<!doctype html><html><head></head><body></body></html>", { pretendToBeVisual: true });
    const saved = { window: globalThis.window, document: globalThis.document };
    globalThis.window = dom.window;
    globalThis.document = dom.window.document;
    try {
      const { createConflicts } = await import("../../src/editor/page/data-view/conflicts.mjs");
      const conflicts = createConflicts({ keepMine() {}, useTheirs() {}, retry() {} });
      conflicts.add({ kind: "retry", reason: "torn", op: { kind: "cell", n: 3, words: "我的字" }, where: { n: 3, col: 1 } });
      const card = dom.window.document.querySelector(".ge-conflict");
      assert.ok(card?.textContent.includes("写的时候这个文件被别的程序同时改写了") && card.textContent.includes("我的字"), "torn: a card says so, the reader's words on it");
      assert.deepEqual([...card.querySelectorAll(".ge-btn")].map((button) => button.textContent), ["放弃", "复制我的文字"], "torn: 放弃 and 复制我的文字 alone (never written again over what is torn)");
    } finally {
      globalThis.window = saved.window;
      globalThis.document = saved.document;
    }
  }
} finally {
  await fs.rm(temporary, { recursive: true, force: true, maxRetries: 5 });
}

console.log(`Checked writing a local folder's CSV and JSONL, the fourth review's cases${windows ? "" : " (their Windows halves not run here)"}: the reader's row taken out by an Agent (the next row's cell the same, or another: a card with no row, nothing written), a row put in above it while it changed (a card, nothing written), a run of blank rows and repeated log lines with the file written elsewhere (written where they stood), an Agent's one append (held 20 s, then written; macOS 10 minutes), an in-place write cut and rewritten under it (said torn, the file read anew), the same one of four rows alike taken out by the reader and an Agent (refused, three left), the torn card (放弃 and 复制我的文字 alone); rows alike tens of rows apart (another cell of the row written outside: refused without what the page held near, written into the reader's with it, refused once a row is put in above; a pair swapped refused; a far swap refused by the cells seen).`);
