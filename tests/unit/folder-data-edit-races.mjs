import { removedAtExit } from "./workspace-env.mjs"; // (its temporary folder taken away however the test ends, but killed)
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import fsSync from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { createDataDocs } from "../../src/server/folder-data.mjs";
import { spliceFile } from "../../src/server/document-writes.mjs";
import { createFolderRuntime } from "../../src/server/folder-runtime.mjs";
import { sweepBeside } from "../../src/server/folder-store.mjs";

// Writing a local folder's CSV and JSONL while another program writes them too (docs/folders.md "Writing a data file":
// "The row found", "The write"; the independent review of 2026-12-06, each case here named by its item): the record an
// edit names found by the bytes the page saw and the rows beside them, never by its number alone (H1: rows put in above,
// a bad line moved, a key put in before a value, another cell or the very cell changed in place, no force; low 3: rows
// alike); a CSV read anew under another dialect refusing an edit of the old (low 4); another program's write between the
// read and the splice that kept the size and the time (M1: another cell of the row, rows moved by as many bytes); a short
// write and a write of nothing into the temp file (M2); a JSONL line not UTF-8 never written as words (M3); 撤销 of a row
// taken out after another program's write and after rows put in above it, with the line ending it had (low 1, low 8); a row
// appended in place while another program appends (low 2); a file another program holds (low 6); a CSV record whose quotes
// break RFC 4180 (low 9); the temp files a Gallery process gone left beside a file, swept (item 7).

const temporary = removedAtExit(await fs.mkdtemp(path.join(os.tmpdir(), "gallery-folder-data-races-")));
const TOKEN = "a".repeat(32);
const quiet = { warn() {}, info() {}, error() {} };
let cases = 0;

// A folder of `files` served by its runtime: what an edit test asks of it.
async function folderOf(files) {
  const base = path.join(temporary, `case-${++cases}`);
  const root = path.join(base, "folder");
  for (const [name, data] of Object.entries(files)) {
    await fs.mkdir(path.dirname(path.join(root, name)), { recursive: true });
    await fs.writeFile(path.join(root, name), data);
  }
  const runtime = createFolderRuntime({ id: `fp-ra${String(cases).padStart(4, "0")}`, root, state: path.join(base, "state"), watch: false, token: TOKEN, logger: quiet });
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
  const step = (name, id) => post("/__gallery/folder/data-edit", { slug: idOf(name), step: id });
  const file = (name) => path.join(root, name);
  const text = (name) => fs.readFile(file(name), "utf8");
  // What a page's field opened on row number n (the page's openedOn): its hash, the rows beside it, the version, the gen.
  const opened = (shown, n, header = false) => {
    const at = (k) => shown.rows.find((row) => row.n === k);
    return { n, h: at(n).h, prev: n === 1 ? (header ? shown.hh ?? "" : "") : at(n - 1)?.h ?? "", next: at(n + 1)?.h ?? "", version: shown.version, gen: shown.gen };
  };
  const close = async () => {
    server.close();
    await runtime.close();
  };
  return { runtime, root, idOf, page, rows, edit, step, post, file, text, opened, close };
}

// The folder's data files with a splice of the test's (`gap` runs before the store's, once: another program's write in
// the gap between the read and the write; `fail` throws instead).
function docsOf(f) {
  const store = f.runtime.store();
  let gap = null;
  let fail = null;
  const docs = createDataDocs({
    fileOf: (id) => store.fileOf(id), recordOf: (id) => store.recordOf(id),
    meta: { read: async () => ({}), change: async () => {} },
    write: async (docId, plan, options) => {
      const target = options.file;
      if (fail) {
        const error = fail;
        fail = null;
        throw error;
      }
      if (gap) {
        const run = gap;
        gap = null;
        await run(target);
      }
      return f.runtime.mount().writePlan(docId, plan, options);
    },
    logger: quiet,
  });
  return { docs, gapWith: (run) => { gap = run; }, failWith: (error) => { fail = error; } };
}
// Another program's write that keeps the file's size and its time (a FAT or network volume, a tool that sets the time back,
// a write in the same tick of the clock).
async function sameStamp(target, change) {
  const before = await fs.stat(target);
  const was = await fs.readFile(target, "latin1");
  const next = change(was);
  assert.equal(next.length, was.length, "an outside write of the same size");
  await fs.writeFile(target, next, "latin1");
  await fs.utimes(target, before.atime, before.mtime);
  assert.equal((await fs.stat(target)).mtimeMs, before.mtimeMs, "its time kept");
}

try {
  // ---------- H1: the record found, never a number alone ----------
  {
    const csv = "id,city,amount,note\n1,上海,0.5,\n2,北京,37.5,\n3,广州,74.5,\n4,上海,111.5,\n5,北京,148.5,\n";
    const f = await folderOf({ "o.csv": csv, "log.jsonl": '{"id":1,"big":12345678901234567890,"user":{"name":"张三"}}\n{bad json\n{"id":3}\n' });
    // Rows put in above (the review's case 1): the field opened on 4,上海 writes into that record.
    const shown = await f.page("o.csv");
    const ctx = f.opened(shown.first, 4, true);
    const moved3 = csv.replace("note\n", "note\nA1,外部,0,\nA2,外部,0,\nA3,外部,0,\n");
    await fs.writeFile(f.file("o.csv"), moved3);
    const moved = await f.edit("o.csv", { kind: "cell", ...ctx, col: 1, words: "上海X", seen: "上海" });
    assert.ok(moved.ok, JSON.stringify(moved));
    assert.equal(moved.n, 7, "H1 case 1: the record found three rows down");
    assert.equal(await f.text("o.csv"), moved3.replace("4,上海,111.5,", "4,上海X,111.5,"), "H1 case 1: written into record 4 alone");
    assert.equal(typeof moved.was, "string", "the version before the write, which the page's next edits carry on from");
    // No force: a row is never written by its number.
    assert.equal((await f.edit("o.csv", { kind: "cell", n: 1, h: "0000000000000000", col: 1, words: "x", force: true })).reason, "changed", "H1: no force");

    // A JSONL bad line moved by a line put in at the top (case 3): the bad line written, the record above it untouched.
    const log = await f.page("log.jsonl");
    const bad = f.opened(log.first, 2);
    await fs.writeFile(f.file("log.jsonl"), `{"id":0,"important":"do not lose me"}\n${await f.text("log.jsonl")}`);
    const fixed = await f.edit("log.jsonl", { kind: "line", ...bad, words: '{"fixed":true}' });
    assert.ok(fixed.ok && fixed.n === 3, JSON.stringify(fixed));
    assert.deepEqual((await f.text("log.jsonl")).split("\n"), ['{"id":0,"important":"do not lose me"}', '{"id":1,"big":12345678901234567890,"user":{"name":"张三"}}', '{"fixed":true}', '{"id":3}', ""], "H1 case 3: the bad line written, the record with the big integer kept");

    // A key put in before the value in the same line (case 4): the keys on its way say so, nothing written.
    const now = await f.rows("log.jsonl");
    const user = f.opened(now, 2);
    await fs.writeFile(f.file("log.jsonl"), (await f.text("log.jsonl")).replace('"big":12345678901234567890,', '"big":12345678901234567890,"admin":{"name":"root"},'));
    const clash = await f.edit("log.jsonl", { kind: "cell", ...user, path: [2, 0], keys: [["user", 0], ["name", 0]], words: "张三丰", seen: "张三" });
    assert.equal(clash.reason, "changed", "H1 case 4: the keys on the way moved");
    assert.ok(clash.line.includes('"admin":{"name":"root"}'), "the file's line for the card");
    assert.ok((await f.text("log.jsonl")).includes('"admin":{"name":"root"},"user":{"name":"张三"}'), "nothing written into admin.name");
    // The file as the page knew it, keys that do not lead where the path does: a value read wrong is never written.
    const fresh = await f.rows("log.jsonl");
    assert.equal((await f.edit("log.jsonl", { kind: "cell", ...f.opened(fresh, 2), path: [2, 0], keys: [["user", 0], ["name", 0]], words: "x", seen: "root" })).reason, "changed", "keys held on the row found too");
    await f.close();
  }
  {
    // Changed in place (its neighbours as the page saw them): another cell written outside kept, the very cell a conflict,
    // no neighbour known no merge; 保留我的 the card's row by its hash.
    const csv = "id,city,note\n1,a,\n2,b,\n3,c,\n4,d,\n";
    const f = await folderOf({ "p.csv": csv });
    const shown = await f.page("p.csv");
    const two = f.opened(shown.first, 2, true);
    await fs.writeFile(f.file("p.csv"), csv.replace("2,b,", "2,b,外部写的"));
    const merged = await f.edit("p.csv", { kind: "cell", ...two, col: 1, words: "B", seen: "b" });
    assert.ok(merged.ok, JSON.stringify(merged));
    assert.ok((await f.text("p.csv")).includes("\n2,B,外部写的\n"), "H1: another cell written outside kept, the reader's written over it");
    const three = f.opened(await f.rows("p.csv"), 3, true);
    await fs.writeFile(f.file("p.csv"), (await f.text("p.csv")).replace("3,c,", "3,外部,"));
    const same = await f.edit("p.csv", { kind: "cell", ...three, col: 1, words: "C", seen: "c" });
    assert.equal(same.reason, "changed", "H1: the very cell written outside: a conflict");
    assert.deepEqual([same.row.cells, same.line], [["3", "外部", ""], "3,外部,"], "the file's row and its words for the card");
    const four = f.opened(await f.rows("p.csv"), 4, true);
    await fs.writeFile(f.file("p.csv"), (await f.text("p.csv")).replace("4,d,", "4,d,外部"));
    assert.equal((await f.edit("p.csv", { kind: "cell", ...four, prev: "", next: "", col: 1, words: "D", seen: "d" })).reason, "changed", "no neighbour known: no merge");
    const kept = await f.edit("p.csv", { kind: "cell", n: same.row.n, h: same.row.h, col: 1, words: "C", seen: "外部" });
    assert.ok(kept.ok && (await f.text("p.csv")).includes("\n3,C,\n"), "保留我的 written over the row the card showed");
    await f.close();
  }
  {
    // Rows alike (low 3): the file as the page knew it: no false conflict; the very row changed outside: a conflict, never
    // the next row alike; rows put in above among rows alike: none told apart, a conflict.
    const f = await folderOf({ "b.csv": `task,owner,state\n${"todo,,\n".repeat(10)}`, "e.jsonl": "{}\n".repeat(12) });
    await f.page("b.csv");
    // Rows alike under a header of words of their length: told it is a header (文件格式), as a reader would.
    await f.post("/__gallery/folder/table-dialect", { slug: f.idOf("b.csv"), dialect: { header: true } });
    const shown = { first: await f.rows("b.csv") };
    const first = await f.edit("b.csv", { kind: "cell", ...f.opened(shown.first, 3, true), col: 1, words: "me", seen: "" });
    assert.ok(first.ok && first.n === 3, "low 3: rows alike, the file as the page knew it: written where it was");
    const seven = f.opened(await f.rows("b.csv"), 7, true);
    await fs.writeFile(f.file("b.csv"), (await f.text("b.csv")).split("\n").map((line, at) => (at === 7 ? "todo,agent,doing" : line)).join("\n"));
    assert.equal((await f.edit("b.csv", { kind: "cell", ...seven, col: 1, words: "me", seen: "" })).reason, "changed", "low 3: the very row changed outside: a conflict");
    assert.equal((await f.text("b.csv")).split("\n").filter((line) => line === "todo,me,").length, 1, "no other row alike written");
    // A row put in above where the rows beside it are alike too (a new row's {} among others): the row at its number, its
    // bytes and every neighbour the page saw as they were, is taken (the fourth review's R4c: a run of rows alike is never
    // "not found" for a write elsewhere; which of records alike the reader's words go into is no record's loss).
    const alike = await f.page("e.jsonl");
    const sixth = f.opened(alike.first, 6);
    await fs.writeFile(f.file("e.jsonl"), `{"top":1}\n${await f.text("e.jsonl")}`);
    assert.ok((await f.edit("e.jsonl", { kind: "line", ...sixth, words: '{"x":1}' })).ok, "rows alike, a row put in above: written at its number (R4c)");
    assert.equal(await f.text("e.jsonl"), `{"top":1}\n${"{}\n".repeat(4)}{"x":1}\n${"{}\n".repeat(7)}`, "the line at its number written, the rest as they were");
    await f.close();
  }
  {
    // A CSV read anew under another dialect (low 4): an edit made on the old reading refused, nothing written.
    const csv = "a,b\n1,2\n3,4\n5,6\n";
    const f = await folderOf({ "d.csv": csv });
    const shown = await f.page("d.csv");
    const ctx = f.opened(shown.first, 2, true);
    const chosen = await f.post("/__gallery/folder/table-dialect", { slug: f.idOf("d.csv"), dialect: { header: false } });
    assert.ok(chosen.ok && chosen.gen !== shown.gen);
    assert.equal((await f.edit("d.csv", { kind: "cell", ...ctx, col: 1, words: "X", seen: "4" })).reason, "changed", "low 4: another dialect since: refused");
    assert.equal(await f.text("d.csv"), csv);
    await f.close();
  }

  // ---------- M1: another program's write in the gap, the size and the time kept ----------
  {
    const csv = `id,city,note\n${Array.from({ length: 600 }, (_, at) => `${at + 1},city${String(at + 1).padStart(4, "0")},note${String(at + 1).padStart(4, "0")}`).join("\n")}\n`;
    const f = await folderOf({ "a.csv": csv });
    await fs.utimes(f.file("a.csv"), 1700000000, 1700000000);
    const { docs, gapWith } = docsOf(f);
    const id = f.idOf("a.csv");
    const first = await docs.opened(id);
    const row5 = first.first.rows[4];
    gapWith((target) => sameStamp(target, (text) => text.replace("5,city0005,note0005", "5,city0005,EXTN0005")));
    const answer = await docs.edit(id, { op: { kind: "cell", n: 5, h: row5.h, col: 1, words: "GZ000005", seen: "city0005", version: first.version } });
    const after = await f.text("a.csv");
    assert.ok(after.includes("EXTN0005"), "M1: another cell of the row written outside in the gap kept");
    assert.ok(!answer.ok || after.includes("\n5,GZ000005,EXTN0005\n"), `M1: refused, or written over the row as it is now: ${JSON.stringify(answer)}`);
    // Rows moved by as many bytes (one row 3 longer, another 3 shorter): never written at the old offsets.
    const fresh = await docs.rows(id, { from: 299, count: 1 });
    await fs.utimes(f.file("a.csv"), 1700000100, 1700000100);
    gapWith((target) => sameStamp(target, (text) => text.replace("\n2,city0002,note0002\n", "\n2,city0002,note0002XYZ\n").replace("\n500,city0500,note0500\n", "\n500,city0500,note0\n")));
    const shifted = await docs.edit(id, { op: { kind: "cell", n: 300, h: fresh.rows[0].h, col: 1, words: "SZ000300", seen: "city0300", version: fresh.version } });
    const lines = (await f.text("a.csv")).split("\n");
    assert.ok(shifted.ok && lines.includes("300,SZ000300,note0300"), `M1: the file read anew, written where the row is: ${JSON.stringify(shifted)}`);
    assert.ok(lines.includes("2,city0002,note0002XYZ") && lines.includes("500,city0500,note0") && lines.includes("299,city0299,note0299") && lines.includes("301,city0301,note0301"), "M1: no row written over");
    docs.close();
    await f.close();
  }

  // ---------- M2: a short write, a write of nothing ----------
  {
    const csv = `id,v\n${Array.from({ length: 2000 }, (_, at) => `${at + 1},value-${at + 1}`).join("\n")}\n`;
    const f = await folderOf({ "s.csv": csv });
    const shown = await f.page("s.csv");
    const open = fs.open;
    let mode = "short";
    fs.open = async function (target, flags, ...rest) {
      const handle = await open.call(this, target, flags, ...rest);
      if (String(target).endsWith(".tmp") && flags === "w") {
        const write = handle.write.bind(handle);
        handle.write = async (buffer, offset, length, position) => {
          if (typeof length === "number" && length > 1000) return mode === "short" ? write(buffer, offset, length - 25, position) : { bytesWritten: 0, buffer };
          return write(buffer, offset, length, position);
        };
      }
      return handle;
    };
    try {
      const short = await f.edit("s.csv", { kind: "cell", ...f.opened(shown.first, 3, true), col: 1, words: "changed-longer", seen: "value-3" }); // longer: the copy (as many bytes go in place)
      assert.ok(short.ok, JSON.stringify(short));
      assert.equal(await f.text("s.csv"), csv.replace("\n3,value-3\n", "\n3,changed-longer\n"), "M2: short writes written on, the file whole");
      mode = "nothing";
      const now = await f.rows("s.csv");
      const nothing = await f.edit("s.csv", { kind: "cell", ...f.opened(now, 4, true), col: 1, words: "changed-longer", seen: "value-4" });
      assert.equal(nothing.reason, "write", "M2: nothing written: refused, said");
      assert.equal(await f.text("s.csv"), csv.replace("\n3,value-3\n", "\n3,changed-longer\n"), "the file as it was");
    } finally {
      fs.open = open;
    }
    const leftovers = await fs.readdir(path.join(temporary, `case-${cases}`, "state", "tmp")).catch(() => []);
    assert.deepEqual(leftovers, [], "no temp file left");
    await f.close();
  }

  // ---------- M3: a JSONL line not UTF-8 ----------
  {
    const bytes = Buffer.concat([Buffer.from('{"id":1}\n{"id":2,"name":"', "latin1"), Buffer.from([0xd5, 0xc5, 0xc8, 0xfd]), Buffer.from('"}\n', "latin1")]);
    const f = await folderOf({ "x.jsonl": bytes });
    const shown = await f.page("x.jsonl");
    const row = shown.first.rows[1];
    assert.equal(row.bad.reason, "bytes", "M3: said not UTF-8 (the page writes none of it)");
    const answer = await f.edit("x.jsonl", { kind: "line", ...f.opened(shown.first, 2), words: row.raw.replace(/"}$/, '","seen":true}') });
    assert.equal(answer.reason, "bytes", "M3: refused");
    assert.ok((await fs.readFile(f.file("x.jsonl"))).equals(bytes), "its bytes as they were");
    await f.close();
  }

  // ---------- low 1, low 8: 撤销 of a row taken out ----------
  {
    // After another program's write (the index read anew): back at the top, its number said right.
    const f = await folderOf({ "u.jsonl": '{"id":1}\n{"id":2}\n{"id":3}\n{"id":4}\n' });
    const shown = await f.page("u.jsonl");
    const removed = await f.edit("u.jsonl", { kind: "delete", ...f.opened(shown.first, 1) });
    await fs.writeFile(f.file("u.jsonl"), (await f.text("u.jsonl")).replace('{"id":3}', '{"id":3,"by":"agent"}'));
    const undone = await f.step("u.jsonl", removed.back);
    assert.ok(undone.ok && undone.n === 1, JSON.stringify(undone));
    assert.equal(await f.text("u.jsonl"), '{"id":1}\n{"id":2}\n{"id":3,"by":"agent"}\n{"id":4}\n', "low 1: back at the top, the outside write kept");
    await f.close();
  }
  {
    // Another row changed outside: nothing in its way; rows put in above: back after the row it followed; redone.
    const csv = `id,v\n${Array.from({ length: 8 }, (_, at) => `${at + 1},v${at + 1}`).join("\n")}\n`;
    const f = await folderOf({ "u.csv": csv });
    const shown = await f.page("u.csv");
    const removed = await f.edit("u.csv", { kind: "delete", ...f.opened(shown.first, 5, true) });
    await fs.writeFile(f.file("u.csv"), (await f.text("u.csv")).replace("1,v1", "1,v1-agent"));
    const back = await f.step("u.csv", removed.back);
    assert.ok(back.ok, JSON.stringify(back));
    assert.equal(await f.text("u.csv"), csv.replace("1,v1", "1,v1-agent"), "low 1: undone though another row changed outside");
    const again = await f.step("u.csv", back.back);
    assert.ok(again.ok && !(await f.text("u.csv")).includes("\n5,v5\n"), "redone");
    await fs.writeFile(f.file("u.csv"), (await f.text("u.csv")).replace("id,v\n", "id,v\nA,outside\nB,outside\n"));
    const placed = await f.step("u.csv", again.back);
    assert.ok(placed.ok && placed.n === 7, JSON.stringify(placed));
    assert.ok((await f.text("u.csv")).includes("\n4,v4\n5,v5\n6,v6\n"), "low 1: rows put in above: back after the row it followed");
    await f.close();
  }
  {
    // Mixed line endings (low 8): a row taken out and put back with its own.
    const bytes = "id,v\r\n1,a\r\n2,b\n3,c\r\n";
    const f = await folderOf({ "m.csv": bytes });
    const shown = await f.page("m.csv");
    const removed = await f.edit("m.csv", { kind: "delete", ...f.opened(shown.first, 2, true) });
    assert.equal(await f.text("m.csv"), "id,v\r\n1,a\r\n3,c\r\n");
    assert.ok((await f.step("m.csv", removed.back)).ok);
    assert.equal(await f.text("m.csv"), bytes, "low 8: its own LF back, byte for byte");
    await f.close();
  }

  // ---------- low 2: a row appended in place while another program appends ----------
  {
    const line = (n) => `{"id":"${String(n).padStart(8, "0")}","msg":"${"x".repeat(40)}"}`;
    const chunk = Buffer.from(`${Array.from({ length: 20000 }, (_, at) => line(at)).join("\n")}\n`);
    const parts = [];
    for (let size = 0; size < 66 * 1048576; size += chunk.length) parts.push(chunk);
    const f = await folderOf({ "big.jsonl": Buffer.concat(parts) });
    await f.page("big.jsonl");
    const probe = await fs.open(process.execPath, "r");
    const Handle = Object.getPrototypeOf(probe);
    await probe.close();
    const stat = Handle.stat;
    let armed = true;
    Handle.stat = async function (...given) {
      const result = await stat.apply(this, given);
      if (armed) {
        armed = false;
        fsSync.appendFileSync(f.file("big.jsonl"), '{"external":"appended at the same moment"}\n');
      }
      return result;
    };
    let added;
    try {
      added = await f.edit("big.jsonl", { kind: "insert" });
    } finally {
      Handle.stat = stat;
    }
    const tail = fsSync.readFileSync(f.file("big.jsonl")).subarray(-200).toString("utf8");
    assert.ok(tail.includes('{"external":"appended at the same moment"}\n'), `low 2: the other program's line kept whole: ${JSON.stringify(tail.slice(-90))} (${JSON.stringify(added)})`);
    await f.close();
  }

  // ---------- low 6: a file another program holds ----------
  {
    const csv = "id,v\n1,a\n2,b\n";
    const f = await folderOf({ "h.csv": csv });
    const { docs, failWith } = docsOf(f);
    const id = f.idOf("h.csv");
    const first = await docs.opened(id);
    failWith(Object.assign(new Error("held"), { code: "EBUSY" }));
    const held = await docs.edit(id, { op: { kind: "cell", n: 1, h: first.first.rows[0].h, col: 1, words: "A", seen: "a", version: first.version } });
    assert.equal(held.reason, "locked", "low 6: held by another program: said so (the page keeps the words, 再试一次)");
    assert.equal(await f.text("h.csv"), csv);
    const later = await docs.edit(id, { op: { kind: "cell", n: 1, h: first.first.rows[0].h, col: 1, words: "A", seen: "a", version: first.version } });
    assert.ok(later.ok && (await f.text("h.csv")).includes("\n1,A\n"), "once let go: written");
    docs.close();
    await f.close();
  }

  // ---------- low 9: a CSV record whose quotes break RFC 4180 ----------
  {
    const csv = 'id,item,price\n1,12" pizza,10\n2,coke,2\n3,9" sub,8\n4,tea,1\n';
    const f = await folderOf({ "q.csv": csv });
    const shown = await f.page("q.csv");
    assert.equal(shown.first.rows[0].odd, true, "low 9: said (the page writes none of it)");
    assert.equal(shown.first.rows[1].odd, undefined, "a record of its own is not");
    assert.equal((await f.edit("q.csv", { kind: "cell", ...f.opened(shown.first, 1, true), col: 1, words: "12 inch pizza", seen: '12" pizza' })).reason, "quoted", "low 9: refused");
    assert.equal(await f.text("q.csv"), csv);
    const tea = await f.edit("q.csv", { kind: "cell", ...f.opened(shown.first, 2, true), col: 1, words: "green tea", seen: "tea" });
    assert.ok(tea.ok && (await f.text("q.csv")).endsWith("4,green tea,1\n"), "a record of its own written");
    await f.close();
  }

  // ---------- item 7: temp files left beside a file by a Gallery process ended in the middle of a splice ----------
  // (a folder on another volume than Gallery's data folder has them beside the file: the next splice there sweeps them)
  {
    const folder = path.join(temporary, "beside");
    await fs.mkdir(folder, { recursive: true });
    const target = path.join(folder, "big.csv");
    await fs.writeFile(target, "id\n1\n");
    const { spawnSync } = await import("node:child_process");
    const gone = spawnSync(process.execPath, ["-e", "0"]).pid;
    const dead = `.big.csv.${gone}.1765000000000.a1b2c3.tmp`;
    const live = `.big.csv.${process.pid}.1765000000000.d4e5f6.tmp`;
    const another = `.other.csv.${gone}.1765000000000.a1b2c3.tmp`;
    const notOurs = `.big.csv.notes.tmp`;
    for (const name of [dead, live, another, notOurs]) await fs.writeFile(path.join(folder, name), "x");
    await sweepBeside(target);
    assert.deepEqual((await fs.readdir(folder)).sort(), [another, live, notOurs, "big.csv"].sort(), "item 7: a gone process's temp file beside the file taken away; this process's, another file's and a name not a splice's left");
  }
} finally {
  await fs.rm(temporary, { recursive: true, force: true, maxRetries: 5 });
}

console.log("Checked writing a local folder's CSV and JSONL while another program writes them: the record found by its bytes and its neighbours (rows put in above, a bad line moved, a key put in before a value, another cell kept and the very cell a conflict, rows alike, no force), another dialect since refused, an outside write in the gap that kept the size and time, short writes and a write of nothing, a line not UTF-8, 撤销 of a row taken out after outside writes with its own line ending, a row appended in place beside another program's, a file held, quotes that break RFC 4180, the temp files a process gone left beside a file swept.");
