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
import { documentWriter, storeWriter } from "./fixtures/data-writes.mjs";
import { createFolderRuntime } from "../../src/server/folder-runtime.mjs";
import { openFolderStore, openedOnLinux } from "../../src/server/folder-store.mjs";

// Writing a local folder's CSV and JSONL, the third independent review of 2026-12-06 (docs/folders.md "Writing a data
// file", "Writes"; each case named by its item): a logger that opens the file for each line (R3-2: no line of its renamed
// over, none of its opens refused, a probe refused looked at once more after one wait, HELD_WAIT_MS, then held); a record changed while a byte-identical one stands
// near (R3-1: never written into that one); a record moved and changed (R3-6: written into it, merged, or no row of
// another record on the card); a file held so that nothing else may even read it (R3-5: `locked`); as many bytes always
// written in place (no "length" refusal); a Markdown document's write to a file that cannot be read now (an error, never
// false); /proc's links on Linux (openedOnLinux, a tree of the test's).

const temporary = removedAtExit(await fs.mkdtemp(path.join(os.tmpdir(), "gallery-folder-data-races-3-")));
const TOKEN = "c".repeat(32);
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
  const runtime = createFolderRuntime({ id: `fp-rc${String(cases).padStart(4, "0")}`, root, state: path.join(base, "state"), watch: false, token: TOKEN, logger: quiet });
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
  const edit = (name, op) => post("/__gallery/folder/data-edit", { slug: idOf(name), op });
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
  return { runtime, base, root, idOf, page, rows, edit, file, text, opened, close };
}

try {
  // ---------- R3-2: a logger that opens the file for each line ----------
  if (windows) {
    const f = await folderOf({ "log.jsonl": `${Array.from({ length: 50 }, (_, at) => `{"seq":${at},"msg":"start"}`).join("\n")}\n` });
    const target = f.file("log.jsonl");
    await f.page("log.jsonl");
    // fs.appendFileSync three lines every 2 ms for 4 s (Python's `with open(p, "a")`, a shell's `>>`, the same).
    const child = spawn(process.execPath, ["-e", `const fs = require("fs"); let seq = 10000, busy = 0; const ok = []; const end = Date.now() + 4000;
      const tick = () => { for (let i = 0; i < 3; i++) { const s = seq++; try { fs.appendFileSync(${JSON.stringify(target)}, JSON.stringify({ seq: s, msg: "tick" }) + "\\n"); ok.push(s); } catch (e) { busy++; } }
        if (Date.now() < end) setTimeout(tick, 2); else process.stdout.write(JSON.stringify({ ok, busy })); }; tick();`]);
    let said = "";
    child.stdout.on("data", (data) => (said += data));
    const exited = new Promise((resolve) => child.on("exit", resolve));
    // Its first lines in (a copy renamed over the file the very moment a logger first opens it may refuse that open: the
    // edits here start once it writes, as a log the reader opens does).
    const initial = (await fs.stat(target)).size;
    while ((await fs.stat(target)).size === initial) await new Promise((resolve) => setTimeout(resolve, 5));
    const tally = {};
    const started = Date.now();
    for (let edits = 0; Date.now() - started < 3500; edits++) {
      const row = (await f.rows("log.jsonl", 2, 1)).rows[0];
      const answer = await f.edit("log.jsonl", { kind: "cell", n: 3, h: row.h, path: [1], keys: [["msg", 0]], words: edits % 2 ? "start" : "start-and-longer", seen: row.tree?.[1]?.[1]?.[1]?.[1] });
      tally[answer.ok ? "ok" : answer.reason] = (tally[answer.ok ? "ok" : answer.reason] ?? 0) + 1;
    }
    await exited;
    const logger = JSON.parse(said);
    const present = new Set((await f.text("log.jsonl")).trim().split("\n").map((line) => JSON.parse(line).seq));
    assert.equal(logger.busy, 0, "R3-2: none of the logger's opens refused (no probe of a file seen appended to)");
    assert.equal(logger.ok.filter((seq) => !present.has(seq)).length, 0, `R3-2: not a line of the logger's lost (${JSON.stringify(tally)})`);
    assert.ok(tally.held > 0, "R3-2: the longer edits refused, held (the file seen appended to a moment ago)", JSON.stringify(tally));
    await f.close();
  }
  // The window (the fourth review, R4-3): seen appended to 20 s ago or less, a longer edit held; quiet longer, written
  // (Windows, Linux: an open told by the probe or /proc); macOS (no open to be told): 10 minutes.
  for (const platform of ["win32", "darwin"]) {
    const f = await folderOf({ "w.jsonl": '{"seq":1,"msg":"start"}\n{"seq":2,"msg":"start"}\n' });
    const store = f.runtime.store();
    const docs = createDataDocs({ fileOf: (id) => store.fileOf(id), recordOf: (id) => store.recordOf(id), meta: { read: async () => ({}), change: async () => {} }, write: storeWriter(store), logger: quiet, platform });
    const id = f.idOf("w.jsonl");
    await docs.opened(id);
    await fs.appendFile(f.file("w.jsonl"), '{"seq":3,"msg":"start"}\n');
    assert.equal(await docs.noticed(id), "appended");
    const longer = async () => {
      const shown = await docs.rows(id);
      const row = shown.rows[0];
      return docs.edit(id, { op: { kind: "cell", n: 1, h: row.h, prev: "", next: shown.rows[1].h, path: [1], keys: [["msg", 0]], words: `${row.tree[1][1][1][1]}-longer`, seen: row.tree[1][1][1][1] } });
    };
    assert.equal((await longer()).reason, "held", `${platform}: appended to a moment ago: a longer edit held`);
    docs.entry(id).appendedAt -= 30 * 1000;
    const later = await longer();
    if (platform === "win32") assert.ok(later.ok, "quiet for 30 s: written (the probe finding no other program's open)", JSON.stringify(later));
    else {
      assert.equal(later.reason, "held", "macOS: quiet for 30 s, still held (no open to be told: 10 minutes)");
      docs.entry(id).appendedAt -= 10 * 60 * 1000;
      assert.ok((await longer()).ok, "macOS: quiet for 10 minutes: written");
    }
    docs.close();
    await f.close();
  }
  // The one probe before a rename (another program has it open): each look is that one instant, never waited on inside it;
  // refused, the copy waits `heldWait` once and looks again (a sync client's upload, a backup, a viewer let go by then): refused
  // again, held; free then, written; free then but the file grown meanwhile (the logger's line), the checks before the rename
  // find it, nothing renamed over it. Each case on its own file; `answers` are the probes' (a refused open of the EXLOCK kind
  // is the probe), `during` runs right after the first one (in what is the wait).
  if (windows) {
    const LOG = '{"seq":1}\n{"seq":2}\n{"seq":3}\n';
    const LOGGED = `${LOG}{"seq":4,"by":"logger"}\n`;
    const probed = async (name, id, { answers, during = null, heldWait = 30 }) => {
      const base = path.join(temporary, name);
      const root = path.join(base, "folder");
      await fs.mkdir(root, { recursive: true });
      const target = path.join(root, "log.jsonl");
      await fs.writeFile(target, LOG);
      const store = await openFolderStore({ id: `fp-${id}`, root, state: path.join(base, "state") });
      await store.reconcile(new Map([["log.jsonl", "jsonl"]]));
      const real = fs.open;
      let probes = 0;
      fs.open = async function (where, flags, ...rest) {
        if (typeof flags === "number" && flags & 0x10000000) {
          const refused = answers[Math.min(probes, answers.length - 1)] === "held";
          probes++;
          if (probes === 1 && during) setTimeout(() => void during(target), 5);
          if (refused) throw Object.assign(new Error("EBUSY: resource busy or locked"), { code: "EBUSY" });
        }
        return real.call(this, where, flags, ...rest);
      };
      const stat = await fs.stat(target);
      const before = await fs.readFile(target);
      let thrown = null;
      let done = null;
      const started = Date.now();
      try {
        done = await spliceFile(target, { start: 7, end: 8, bytes: Buffer.from("10") }, { expect: { size: stat.size, mtimeMs: stat.mtimeMs, at: 5, bytes: before.subarray(5, 10) }, tmp: store.tmp, platform: store.platform, heldWait });
      } catch (error) {
        thrown = error;
      } finally {
        fs.open = real;
      }
      const took = Date.now() - started;
      await new Promise((resolve) => setTimeout(resolve, 50));
      // Its temp file beside the file on Windows (docs/folders.md "Writes"), in tmp/ elsewhere: taken away either way.
      const temps = async (dir) => (await fs.readdir(dir).catch(() => [])).filter((entry) => entry.endsWith(".tmp"));
      const left = [...(await temps(path.join(base, "state", "tmp"))), ...(await temps(path.dirname(target)))];
      return { thrown, done, probes, took, left, text: await fs.readFile(target, "utf8") };
    };
    const logger = (target) => fs.appendFile(target, '{"seq":4,"by":"logger"}\n');

    // Still open at the second look: held (the logger has it, and appends a line in the wait), nothing renamed over its line.
    const still = await probed("probe-still", "rcprobe1", { answers: ["held", "held"], during: logger, heldWait: 80 });
    assert.ok(still.thrown?.code === "HELD" && still.probes === 2, "R3-2: the probe refused, and again after the wait: held, two looks, no more", JSON.stringify({ code: still.thrown?.code, probes: still.probes }));
    assert.ok(still.took >= 70, "the wait was made (the copy looks again only after heldWait)", String(still.took));
    assert.equal(still.text, LOGGED, "R3-2: nothing renamed over the logger's line");
    assert.deepEqual(still.left, [], "the temp file taken away");

    // Let go in the wait: the copy is written this time (no card).
    const free = await probed("probe-free", "rcprobe2", { answers: ["held", "free"] });
    assert.ok(free.done === true && !free.thrown && free.probes === 2, "refused at the first look, free at the second: written this time", JSON.stringify({ done: free.done, code: free.thrown?.code, probes: free.probes }));
    assert.equal(free.text, '{"seq":10}\n{"seq":2}\n{"seq":3}\n', "the splice is in");
    assert.deepEqual(free.left, [], "no temp file left");

    // Free at the second look, but another program wrote the file in the wait: the checks before the rename find it (the
    // size and the time are no longer those the copy read), nothing renamed over that line, the temp file taken away.
    const changed = await probed("probe-changed", "rcprobe3", { answers: ["held", "free"], during: logger, heldWait: 80 });
    assert.ok(changed.done === false && !changed.thrown && changed.probes === 2, "the file written in the wait: not written (false, read anew), never renamed over", JSON.stringify({ done: changed.done, code: changed.thrown?.code, probes: changed.probes }));
    assert.equal(changed.text, LOGGED, "the logger's line kept, the splice not made");
    assert.deepEqual(changed.left, [], "its temp file taken away");

    // Free at the first look: no wait at all.
    const clear = await probed("probe-clear", "rcprobe4", { answers: ["free"], heldWait: 5000 });
    assert.ok(clear.done === true && clear.probes === 1 && clear.took < 4000, "free at the first look: one look, no wait", JSON.stringify({ done: clear.done, probes: clear.probes, took: clear.took }));
  }

  // ---------- R3-1: a record changed while a byte-identical one stands near ----------
  {
    const f = await folderOf({ "todo.csv": "task,owner,state\n写方案,me,done\n评审,me,doing\n改稿,,todo\n发版,,todo\n通知,,todo\n复盘,,todo\n,,\n归档,,todo\n,,\n收尾,,todo\n", "n.jsonl": '{"id":1}\n{"id":2}\n{}\n{"id":3}\n{}\n' });
    const shown = (await f.page("todo.csv")).first;
    const field = f.opened(shown, 7, true); // the first blank row
    await fs.writeFile(f.file("todo.csv"), (await f.text("todo.csv")).replace("\n复盘,,todo\n,,\n", "\n复盘,,todo\n新任务,agent,doing\n"));
    const twin = await f.edit("todo.csv", { kind: "cell", ...field, col: 0, words: "我的任务", seen: "" });
    assert.equal(twin.reason, "changed", "R3-1a: the reader's blank row filled outside: a card, never written into the other blank row", JSON.stringify(twin));
    // No row on the card: another program's row where it stood, its bytes near beside none of its neighbours, cannot be
    // told from a record swapped in (MF-14's fuzz; its 保留我的 would write into that one).
    assert.ok(twin.row === null && twin.line === null, "the card's row none: not told from a record swapped in", JSON.stringify(twin));
    assert.ok((await f.text("todo.csv")).endsWith("\n归档,,todo\n,,\n收尾,,todo\n"), "the other blank row untouched");
    const log = (await f.page("n.jsonl")).first;
    const line = f.opened(log, 3);
    await fs.writeFile(f.file("n.jsonl"), '{"id":1}\n{"id":2}\n{"from":"tab B"}\n{"id":3}\n{}\n');
    const lineTwin = await f.edit("n.jsonl", { kind: "line", ...line, words: '{"from":"tab A"}' });
    assert.equal(lineTwin.reason, "changed", "R3-1b: a JSONL line written by another tab: a card, the other {} not replaced");
    assert.equal(await f.text("n.jsonl"), '{"id":1}\n{"id":2}\n{"from":"tab B"}\n{"id":3}\n{}\n');
    await f.close();
  }

  // ---------- R3-6: a record moved and changed ----------
  {
    const data = `id,name,v\n${Array.from({ length: 20 }, (_, at) => `${at + 1},name${at + 1},${at + 1}`).join("\n")}\n`;
    const f = await folderOf({ "a.csv": data });
    const first = (await f.page("a.csv")).first;
    const fieldA = f.opened(first, 10, true); // tab A's field on record 10
    const fieldB = f.opened(first, 10, true); // tab B's
    assert.ok((await f.edit("a.csv", { kind: "delete", ...f.opened(first, 3, true) })).ok, "tab A takes row 3 out");
    assert.ok((await f.edit("a.csv", { kind: "cell", ...fieldB, col: 2, words: "10-by-B", seen: "10" })).ok, "tab B writes record 10's v");
    const a = await f.edit("a.csv", { kind: "cell", ...fieldA, col: 1, words: "name10-by-A", seen: "name10" });
    let lines = (await f.text("a.csv")).split("\n");
    assert.ok(a.ok && lines.includes("10,name10-by-A,10-by-B") && lines.includes("11,name11,11"), "R3-6: moved and changed (both neighbours round it): written into record 10, B's cell kept, record 11 untouched", JSON.stringify(lines.slice(8, 11)));
    // The very cell changed by B as well: a card of record 10 (never of the row now at number 10).
    const g = await folderOf({ "b.csv": data });
    const firstG = (await g.page("b.csv")).first;
    const fieldA2 = g.opened(firstG, 10, true);
    const fieldB2 = g.opened(firstG, 10, true);
    await g.edit("b.csv", { kind: "delete", ...g.opened(firstG, 3, true) });
    await g.edit("b.csv", { kind: "cell", ...fieldB2, col: 1, words: "name10-by-B", seen: "name10" });
    const clash = await g.edit("b.csv", { kind: "cell", ...fieldA2, col: 1, words: "name10-by-A", seen: "name10" });
    assert.ok(clash.reason === "changed" && clash.row?.cells?.[0] === "10", "R3-6: the very cell changed too: the card shows record 10", JSON.stringify(clash.row?.cells));
    // Neither found (its neighbours gone too): no row on the card (no 保留我的 into another record).
    const h = await folderOf({ "c.csv": data });
    const firstH = (await h.page("c.csv")).first;
    const fieldH = h.opened(firstH, 10, true);
    await fs.writeFile(h.file("c.csv"), data.replace("\n9,name9,9\n10,name10,10\n11,name11,11\n", "\n9,name9,9x\n10,name10,10x\n11,name11,11x\n"));
    const gone = await h.edit("c.csv", { kind: "cell", ...fieldH, col: 1, words: "X", seen: "name10" });
    assert.ok(gone.reason === "changed" && gone.row === null && gone.line === null, "R3-6: not found: no row of another record for the card", JSON.stringify(gone));
    lines = (await h.text("c.csv")).split("\n");
    assert.ok(!lines.some((line) => line.includes(",X,")), "nothing written");
    await f.close();
    await g.close();
    await h.close();
  }

  // ---------- R3-5: held so that nothing else may even read it; as many bytes in place in a small file ----------
  if (windows) {
    const f = await folderOf({ "h.csv": "id,v\n1,a\n2,b\n3,c\n" });
    const shown = (await f.page("h.csv")).first;
    const ps = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", `$f = [System.IO.File]::Open('${f.file("h.csv").replace(/'/g, "''")}', 'Open', 'ReadWrite', 'None'); [Console]::Out.WriteLine('held'); [Console]::Out.Flush(); [void][Console]::In.ReadLine(); $f.Close()`]);
    await new Promise((resolve) => ps.stdout.on("data", (data) => String(data).includes("held") && resolve()));
    const same = await f.edit("h.csv", { kind: "cell", ...f.opened(shown, 1, true), col: 1, words: "A", seen: "a" });
    const longer = await f.edit("h.csv", { kind: "cell", ...f.opened(shown, 2, true), col: 1, words: "bbb", seen: "b" });
    ps.stdin.end("x\n");
    await new Promise((resolve) => ps.on("exit", resolve));
    assert.ok(same.reason === "locked" && longer.reason === "locked", "R3-5: shared with no one (FileShare.None): held by another program, both (locked), not a bare write failure", JSON.stringify([same.reason, longer.reason]));
    // As many bytes, a small file another program has open (sharing it): in place, never refused as changing the length.
    const logger = spawn(process.execPath, ["-e", `const fs = require("fs"); const fd = fs.openSync(${JSON.stringify(f.file("h.csv"))}, "r+"); console.log("held"); process.stdin.on("data", () => { fs.closeSync(fd); process.exit(0); });`]);
    await new Promise((resolve) => logger.stdout.on("data", (data) => String(data).includes("held") && resolve()));
    const now = await f.rows("h.csv");
    const inPlace = await f.edit("h.csv", { kind: "cell", ...f.opened(now, 3, true), col: 1, words: "C", seen: "c" });
    logger.stdin.write("x");
    await new Promise((resolve) => logger.on("exit", resolve));
    assert.ok(inPlace.ok && (await f.text("h.csv")) === "id,v\n1,a\n2,b\n3,C\n", "as many bytes in a file another program has open: written in place", JSON.stringify(inPlace));
    await f.close();
  }

  // ---------- a Markdown document's write to a file that cannot be read now ----------
  if (windows) {
    const base = path.join(temporary, "md");
    const root = path.join(base, "folder");
    await fs.mkdir(root, { recursive: true });
    const note = path.join(root, "a.md");
    await fs.writeFile(note, "# 标题\n\n原来的字\n");
    const store = await openFolderStore({ id: "fp-rcmd0001", root, state: path.join(base, "state") });
    await store.reconcile(new Map([["a.md", "markdown"]]));
    const writeDoc = documentWriter(store);
    await assert.rejects(store.write(note, "x"), { code: "FENCE" }, "a document's own file: no write of the store's (the DocumentService's alone, 1c)");
    const ps = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", `$f = [System.IO.File]::Open('${note.replace(/'/g, "''")}', 'Open', 'ReadWrite', 'None'); [Console]::Out.WriteLine('held'); [Console]::Out.Flush(); [void][Console]::In.ReadLine(); $f.Close()`]);
    await new Promise((resolve) => ps.stdout.on("data", (data) => String(data).includes("held") && resolve()));
    await assert.rejects(writeDoc(note, "# 标题\n\n读者的字\n", { expect: "# 标题\n\n原来的字\n" }), (error) => error.code === "EBUSY", "a file that cannot be read now: an error (the commit answered server, the page trying again), never false (read again as missing)");
    ps.stdin.end("x\n");
    await new Promise((resolve) => ps.on("exit", resolve));
    assert.equal(await writeDoc(note, "# 标题\n\n读者的字\n", { expect: "# 标题\n\n原来的字\n" }), true, "let go: written");
    // The edit service's read of it (a commit reads the file first: null was 404 missing, which stops the page's
    // saving): an error while it cannot be read (the commit answered 500, "server": the page tries again), the text after.
    const f = await folderOf({ "b.md": "# 笔记\n\n一段\n" });
    const slug = f.idOf("b.md");
    const service = f.runtime.edits();
    const holder = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", `$f = [System.IO.File]::Open('${f.file("b.md").replace(/'/g, "''")}', 'Open', 'ReadWrite', 'None'); [Console]::Out.WriteLine('held'); [Console]::Out.Flush(); [void][Console]::In.ReadLine(); $f.Close()`]);
    await new Promise((resolve) => holder.stdout.on("data", (data) => String(data).includes("held") && resolve()));
    await assert.rejects(service.read(slug), (error) => error.code === "EBUSY", "a Markdown document that cannot be read now: an error, never missing");
    holder.stdin.end("x\n");
    await new Promise((resolve) => holder.on("exit", resolve));
    assert.ok((await service.read(slug))?.text, "let go: read");
    await f.close();
  }

  // ---------- Linux: /proc's links (a tree of the test's) ----------
  {
    const proc = path.join(temporary, "proc");
    const target = path.join(temporary, "watched.log");
    fsSync.writeFileSync(target, "x\n");
    for (const [pid, fds] of [["101", ["0", "1", "7"]], [String(process.pid), ["3"]], ["self", []], ["202", []]]) {
      fsSync.mkdirSync(path.join(proc, pid, "fd"), { recursive: true });
      for (const fd of fds) fsSync.writeFileSync(path.join(proc, pid, "fd", fd), "");
    }
    fsSync.mkdirSync(path.join(proc, "303"), { recursive: true }); // another user's: its fd folder not to be read
    const links = new Map([[path.join(proc, "101", "fd", "7"), target], [path.join(proc, "101", "fd", "0"), "/dev/null"], [path.join(proc, String(process.pid), "fd", "3"), target]]);
    const readlink = async (link) => { if (!links.has(link)) throw Object.assign(new Error("not a link"), { code: "EINVAL" }); return links.get(link); };
    const realpath = async (where) => where;
    assert.equal(await openedOnLinux(target, { proc, readlink, realpath }), true, "Linux: another process's fd links to the file: held");
    links.delete(path.join(proc, "101", "fd", "7"));
    assert.equal(await openedOnLinux(target, { proc, readlink, realpath }), false, "this process's own link alone, another user's unreadable folder: not held");
  }
} finally {
  await fs.rm(temporary, { recursive: true, force: true, maxRetries: 5 });
}

console.log(`Checked writing a local folder's CSV and JSONL, the third review's cases${windows ? "" : " (their Windows halves not run here)"}: a logger opening the file for each line (no line lost, none of its opens refused, the longer edits held), the one probe refused (held at once, nothing renamed), a record changed beside a byte-identical one (a card of that record, the other untouched; a JSONL line), a record moved and changed (merged; its very cell a card of it; neither found no row), a file shared with no one (locked), as many bytes in place in a small file held, a Markdown write to a file that cannot be read (an error, then written), /proc's links on Linux.`);
