import { removedAtExit } from "./workspace-env.mjs"; // (its temporary folder taken away however the test ends, but killed)
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fsSync from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { SOURCE_FENCE_BYTES, SOURCE_HASH_LIMIT, createLocks, lockName, makeVersion } from "../../src/core/documents/service.mjs";
import { makePlace } from "../../src/core/documents/place.mjs";
import { createFormatRegistry, memorySource, strictText } from "../../src/core/formats.mjs";
import { formats as galleryFormats } from "../../src/formats/registry.mjs";
import { listVersionsIn } from "../../src/editor/history.mjs";
import { createDocumentService } from "../../src/server/document-service.mjs";
import { sheetPlan } from "../../src/server/sheet-plan.mjs";
import { diskSource, sourceVersionOf } from "../../src/server/document-source.mjs";
import { createDocumentStates } from "../../src/server/document-states.mjs";
import { openFolderStore } from "../../src/server/folder-store.mjs";

// The DocumentService (src/server/document-service.mjs; src/core/documents/service.mjs its contract; 1c): one a process, every write of a document's file through it.
// The locks (a file one at a time, files apart in parallel, a coordinated set in one order, a mount held whole, nothing of
// another mount held); the receipts (sent again: the same answer; with other contents: refused; kept on disk); the version's
// two tiers of `source`; a stale place followed (moved in its folder) or refused (another grant), a format or its reading
// changed refused (G4); a third format, a plain text adapter registered here alone, opened, read by range, committed with its
// history kept, without a line of the folders, the registry, the sidebar or the state store changed; a command's offline
// service holding the file's cross-process lock while the server's write waits; the registry's plain text files (MF-1) written
// by none of its ports.

const temporary = removedAtExit(await fs.mkdtemp(path.join(os.tmpdir(), "gallery-document-service-")));
const quiet = { warn() {}, info() {} };
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const hashOf = (text) => createHash("sha256").update(text).digest("hex").slice(0, 16);

// ---------- the locks: a file one at a time, files in parallel, a set in one order, a mount whole ----------
{
  const locks = createLocks();
  const log = [];
  const task = (name, ms) => async () => {
    log.push(`${name}+`);
    await sleep(ms);
    log.push(`${name}-`);
  };
  const file = (key) => [{ name: "mount:m", mode: "shared" }, { name: `file:${key}`, mode: "exclusive" }];
  await Promise.all([locks.hold(file("a"), task("a1", 40)), locks.hold(file("a"), task("a2", 5)), locks.hold(file("b"), task("b1", 5))]);
  assert.deepEqual(log.slice(0, 2), ["a1+", "b1+"], "two files at once");
  assert.ok(log.indexOf("a2+") > log.indexOf("a1-"), "one file one task at a time, in the order asked");
  log.length = 0;
  const whole = [{ name: "mount:m", mode: "exclusive" }];
  const running = locks.hold(file("a"), task("a", 30));
  const held = locks.hold(whole, task("whole", 5));
  const after = locks.hold(file("b"), task("b", 5));
  const other = locks.hold([{ name: "mount:n", mode: "shared" }, { name: "file:c", mode: "exclusive" }], task("c", 5));
  await Promise.all([running, held, after, other]);
  assert.ok(log.indexOf("whole+") > log.indexOf("a-"), "the mount held whole once its files' tasks end");
  assert.ok(log.indexOf("b+") > log.indexOf("whole-"), "and none of its files meanwhile (first come first served)");
  assert.ok(log.indexOf("c-") < log.indexOf("whole+"), "another mount's file never waits for it");
  await locks.idle();
}

// ---------- a folder mounted in a service of its own ----------
// A folder store (the FileRegistry's records, the fence), mounted as a folder's runtime mounts it, its files' formats by
// their records (`formats`: the registry the service takes).
async function mounted(name, files, { formats = galleryFormats, offline = false, documents = null, data = null } = {}) {
  const base = path.join(temporary, name);
  const root = path.join(base, "folder");
  await fs.mkdir(root, { recursive: true });
  for (const [file, text] of Object.entries(files)) {
    await fs.mkdir(path.dirname(path.join(root, file)), { recursive: true });
    await fs.writeFile(path.join(root, file), text);
  }
  const states = createDocumentStates(data ? { data } : {});
  const store = await openFolderStore({ id: `fp-${name.padEnd(6, "0").slice(0, 6)}`, root, state: path.join(base, "state"), states });
  const formatOfName = (file) => (file.endsWith(".txt") ? "plain-text" : file.endsWith(".md") ? "markdown" : file.endsWith(".csv") ? "csv" : "web-html");
  await store.reconcile(new Map(Object.keys(files).map((file) => [file, formatOfName(file)])));
  const service = documents ?? createDocumentService({ data: states.data, formats, offline, logger: quiet });
  let grant = "here";
  let reading = null;
  const mount = service.mount({
    id: store.folderId,
    kind: "folder",
    placeOf: (docId) => {
      const file = store.fileOf(docId);
      const record = file ? store.registry.get(docId) : null;
      return record ? makePlace({ fileId: docId, folderId: store.folderId, sourcePath: file, baseDir: path.dirname(file), resourceRoot: root, locationRevision: String(record.revision), relativePath: record.relativePath }) : null;
    },
    allowed: (file) => store.allowed(file) && store.isSource(file),
    root,
    tmp: store.tmp,
    platform: store.platform,
    written: (docId, evidence) => store.written(docId, evidence),
    formatOf: (docId) => store.recordOf(docId)?.format ?? null,
    interpretation: () => reading,
    grant: () => grant,
    states,
  });
  const idOf = (file) => store.list().find((doc) => doc.path === file)?.id;
  return { root, store, service, mount, states, idOf, file: (relative) => path.join(root, relative), setGrant: (value) => { grant = value; }, setReading: (value) => { reading = value; } };
}

// The third format, registered here alone (G4): a plain text, its edits units of its text, read by range past a window.
const plainText = Object.freeze({
  id: "plain-text",
  capabilities: ({ size = 0 } = {}) => ({ edit: size <= 1_000_000 ? true : "larger than 1 MB: read by range, not edited", history: true }),
  read: async (source, { range = null } = {}) => (range ? { size: source.size, window: strictText(await source.bytes(range[0], range[1])) } : { size: source.size, text: await source.text() }),
  planEdit: async ({ view }, operations) => ({ kind: "units", base: hashOf(view.text), edits: operations.edits }),
});
const withPlain = createFormatRegistry([...galleryFormats.adapters, plainText], { "plain-text": (name) => /\.txt$/i.test(name), ...Object.fromEntries(galleryFormats.adapters.map((adapter) => [adapter.id, (name) => galleryFormats.forName(name).includes(adapter)])) });

// ---------- G4: a third format, through the same commit, version, receipts and history ----------
{
  const f = await mounted("plain", { "notes.txt": "第一行\n第二行\n", "big.txt": "", "page.html": "<p>hi</p>\n" }, { formats: withPlain });
  // A large one: read by range, never whole.
  const big = `${"0123456789".repeat(150_000)}tail\n`;
  await fs.writeFile(f.file("big.txt"), big);
  const id = f.idOf("notes.txt");
  const opened = await f.service.open(id);
  assert.equal(opened.ok, true, JSON.stringify(opened));
  assert.equal(opened.format.id, "plain-text");
  assert.equal(opened.view.text, "第一行\n第二行\n");
  assert.match(opened.version.source, /^h:[0-9a-f]{16}$/, "a small file: the hash of its bytes");
  assert.deepEqual(Object.keys(opened.version), ["source", "interpretation", "location", "grant"]);
  const ranged = await f.service.open(f.idOf("big.txt"), { range: [big.length - 5, big.length] });
  assert.equal(ranged.view.window, "tail\n", "a large file read by range");
  assert.equal(ranged.capabilities.edit, "larger than 1 MB: read by range, not edited");
  const committed = await f.service.commit({ fileId: id, version: opened.version, requestId: "plain0001", operations: { edits: [{ start: 3, end: 3, text: "（改）" }] }, by: "reader" });
  assert.equal(committed.ok, true, JSON.stringify(committed));
  assert.equal(committed.wrote, true);
  assert.equal(await fs.readFile(f.file("notes.txt"), "utf8"), "第一行（改）\n第二行\n");
  assert.notEqual(committed.version.source, opened.version.source);
  const again = await f.service.commit({ fileId: id, version: opened.version, requestId: "plain0001", operations: { edits: [{ start: 3, end: 3, text: "（改）" }] }, by: "reader" });
  assert.deepEqual({ ...again, again: undefined }, { ...committed, again: undefined }, "sent again: the same receipt");
  assert.equal(again.again, true);
  assert.equal(await fs.readFile(f.file("notes.txt"), "utf8"), "第一行（改）\n第二行\n", "and not written twice");
  const other = await f.service.commit({ fileId: id, version: opened.version, requestId: "plain0001", operations: { edits: [{ start: 0, end: 0, text: "x" }] }, by: "reader" });
  assert.deepEqual([other.ok, other.reason], [false, "request"], "the same id with other contents: refused");
  const versions = await listVersionsIn(f.states.for(id).history, { text: true });
  assert.deepEqual(versions.map((version) => version.text), ["第一行\n第二行\n", "第一行（改）\n第二行\n"], "its history by the DocumentStateStore, as any format's");
  // An edit of the version before, the file changed since (its source alone): its offsets are of a text the file is no longer;
  // the adapter plans units of the file as it is, which is no plan of that version's (`base` not the asked version's): a
  // conflict, nothing written (the review's M2), the outside line kept.
  await fs.writeFile(f.file("notes.txt"), "第一行（改）\n第二行\n外面加的一行\n");
  const merged = await f.service.commit({ fileId: id, version: committed.version, requestId: "plain0002", operations: { edits: [{ start: 0, end: 0, text: "# " }] } });
  assert.deepEqual([merged.ok, merged.wrote, merged.conflicts.map((each) => each.reason)], [true, false, ["changed"]], "an edit of another version: a conflict");
  assert.equal(await fs.readFile(f.file("notes.txt"), "utf8"), "第一行（改）\n第二行\n外面加的一行\n", "nothing written, the outside line kept");
  // The version it is now: written.
  const now = await f.service.open(id);
  const ofNow = await f.service.commit({ fileId: id, version: now.version, requestId: "plain0012", operations: { edits: [{ start: 0, end: 0, text: "# " }] } });
  assert.equal(ofNow.wrote, true);
  assert.equal(await fs.readFile(f.file("notes.txt"), "utf8"), "# 第一行（改）\n第二行\n外面加的一行\n");
  // Its interpretation changed (the format reads it another way now): an operation of the old one refused.
  const before = await f.service.open(id);
  f.setReading({ eol: "crlf" });
  const refused = await f.service.commit({ fileId: id, version: before.version, requestId: "plain0003", operations: { edits: [{ start: 0, end: 0, text: "x" }] } });
  assert.deepEqual([refused.ok, refused.reason], [false, "interpretation"], "the same bytes read another way: the operation refused");
  f.setReading(null);
  // Its format changed (the record now another format's): refused too, as is a format that does not edit.
  const asPlain = await f.service.open(id);
  await f.store.registry.update(id, { format: "web-html" });
  assert.equal(f.store.recordOf(id).format, "web-html");
  const changed = await f.service.commit({ fileId: id, version: asPlain.version, requestId: "plain0004", operations: { edits: [{ start: 0, end: 0, text: "x" }] } });
  assert.deepEqual([changed.ok, changed.reason], [false, "interpretation"], "its format another: refused");
  const fresh = await f.service.open(id);
  // A plain page takes its words' edits (MF-5b): no operation at all, nothing written; its edits of the format's planner alone.
  const none = await f.service.commit({ fileId: id, version: fresh.version, requestId: "plain0005", operations: { edits: [] } });
  assert.deepEqual([none.ok, none.wrote ?? false], [true, false], "a plain page: no operation, nothing written");
  const webOpened = await f.service.open(f.idOf("page.html"));
  assert.equal(webOpened.capabilities.edit, true, "web-html up to 2 MB: its words edited (MF-5b), said in its capabilities");
  assert.match(webOpened.capabilities.source, /never its markup/, "its markup never");
}

// ---------- Astra's review of 2026-12-12, Medium 1: a history that cannot be kept, said ----------
// Its history folder's place taken by a file (a state folder that cannot be made): the commit written all the same, its
// answer's note saying the version before was not kept, its receipt answering again with it (never written twice); a save
// (a restore's) said so of the version it wrote.
{
  const f = await mounted("unkept", { "lost.txt": "old\n" }, { formats: withPlain });
  const id = f.idOf("lost.txt");
  const history = f.states.for(id).history;
  await fs.mkdir(path.dirname(history), { recursive: true });
  await fs.writeFile(history, "test fixture: the history folder cannot be made here");
  const opened = await f.service.open(id);
  const edit = { fileId: id, version: opened.version, requestId: "unkept0001", operations: { edits: [{ start: 0, end: 3, text: "new" }] }, by: "reader" };
  const committed = await f.service.commit(edit);
  assert.deepEqual([committed.ok, committed.wrote, committed.notes], [true, true, ["这次的旧版没有存进历史：历史文件夹不能写入"]], JSON.stringify(committed));
  assert.equal(await fs.readFile(f.file("lost.txt"), "utf8"), "new\n", "written all the same");
  const again = await f.service.commit(edit);
  assert.deepEqual([again.again, again.notes], [true, committed.notes], "sent again: its receipt, the note with it");
  assert.equal(await fs.readFile(f.file("lost.txt"), "utf8"), "new\n", "not written twice");
  const saved = await f.service.save(id, "restored\n", { expect: "new\n", requestId: "unkept0002" });
  assert.deepEqual([saved.ok, saved.notes], [true, ["这次保存的新版没有存进历史：历史文件夹不能写入"]], JSON.stringify(saved));
  assert.equal(await fs.readFile(f.file("lost.txt"), "utf8"), "restored\n");
  // historyNote's reasons: a full disk, a folder that cannot be written, anything else.
  const { historyNote } = await import("../../src/editor/history.mjs");
  assert.deepEqual([historyNote({ code: "ENOSPC" }), historyNote({ code: "EACCES" }, "after"), historyNote(new Error("x"))], ["这次的旧版没有存进历史：磁盘空间不够", "这次保存的新版没有存进历史：历史文件夹不能写入", "这次的旧版没有存进历史：读写历史文件夹时出错"]);
}

// ---------- MF-1: the registry's plain text files (text, json, yaml) written by no port ----------
// The disk write's own gate (MF-1's review): a file whose record says text, json or yaml written by none of write, writePlan
// (a whole text, a units plan, a splice) and save, asked under the file's lock as the record is then: a plain page's history
// restore queued while page.html became page.txt writes nothing into it. Refused (code FORMAT; save's answer reason "format").
{
  const f = await mounted("mftext", { "notes.txt": "一\n", "conf.json": "{}\n", "ci.yaml": "a: 1\n", "page.html": "<p>hi</p>\n" });
  const ids = { text: f.idOf("notes.txt"), json: f.idOf("conf.json"), yaml: f.idOf("ci.yaml") };
  for (const [format, id] of Object.entries(ids)) await f.store.registry.update(id, { format });
  const pageId = f.idOf("page.html");
  const bytesOf = async () => Object.fromEntries(await Promise.all(["notes.txt", "conf.json", "ci.yaml", "page.html"].map(async (name) => [name, await fs.readFile(f.file(name), "utf8")])));
  const before = await bytesOf();
  const formatRefused = (promise, why) => assert.rejects(promise, (error) => error.code === "FORMAT", why);
  for (const [format, id] of Object.entries(ids)) {
    const name = path.basename(f.store.fileOf(id));
    const text = before[name];
    const stat = await fs.stat(f.file(name));
    await formatRefused(f.mount.write(id, "x\n", { expect: text }), `${format}: write`);
    await formatRefused(f.mount.write(id, "x\n"), `${format}: a write unchecked`);
    await formatRefused(f.mount.writePlan(id, { kind: "whole", text: "x\n", expect: text }), `${format}: writePlan, a whole text`);
    await formatRefused(f.mount.writePlan(id, { kind: "units", base: hashOf(text), edits: [{ start: 0, end: 0, text: "x" }] }), `${format}: writePlan, units`);
    await formatRefused(f.mount.writePlan(id, { kind: "splice", splices: [{ start: 0, end: 0, bytes: new Uint8Array([120]) }], expect: { size: stat.size, mtimeMs: stat.mtimeMs, around: [] } }), `${format}: writePlan, a splice`);
    const saved = await f.service.save(id, "x\n", { expect: text, requestId: `save${format}` });
    assert.deepEqual([saved.ok, saved.reason], [false, "format"], `${format}: save`);
  }
  assert.deepEqual(await bytesOf(), before, "not a byte written");
  // The record is what counts, as it is at the write: page.html written while it is a plain page's, refused once its record
  // says text (renamed to page.txt outside, the watcher's batch in).
  assert.equal(await f.mount.write(pageId, "<p>restored</p>\n", { expect: before["page.html"] }), true, "a plain page: its restore written");
  await f.store.registry.update(pageId, { format: "text" });
  await formatRefused(f.mount.write(pageId, "<p>old</p>\n", { expect: "<p>restored</p>\n" }), "its record a text file's now");
  assert.equal(await fs.readFile(f.file("page.html"), "utf8"), "<p>restored</p>\n");
  // MF-3: a .txt written by a plan of its own format alone (the text surface's units, its restore's whole text), and only while
  // its format edits at its size; a JSON too (MF-7: its own format's plan), a YAML too (MF-8); a plan of another format refused.
  const textId = ids.text;
  assert.equal(await f.mount.writePlan(textId, { kind: "units", base: hashOf("一\n"), edits: [{ start: 1, end: 1, text: "二" }], format: "text" }), true, "a .txt: its own units written");
  assert.equal(await fs.readFile(f.file("notes.txt"), "utf8"), "一二\n");
  assert.equal(await f.mount.write(textId, "三\n", { expect: "一二\n", format: "text" }), true, "a .txt: its restore's whole text written");
  await formatRefused(f.mount.writePlan(textId, { kind: "units", base: hashOf("三\n"), edits: [{ start: 0, end: 0, text: "x" }], format: "json" }), "a .txt by a plan of another format");
  await formatRefused(f.mount.write(ids.json, "[]\n", { expect: "{}\n", format: "text" }), "a JSON by a plan of another format");
  assert.equal(await f.mount.write(ids.json, "[]\n", { expect: "{}\n", format: "json" }), true, "a JSON by its own format: written (MF-7)");
  assert.equal(await f.mount.write(ids.yaml, "b: 2\n", { expect: "a: 1\n", format: "yaml" }), true, "a YAML (MF-8): its own format's whole text written");
  await formatRefused(f.mount.writePlan(ids.yaml, { kind: "units", base: hashOf("b: 2\n"), edits: [{ start: 0, end: 0, text: "x" }], format: "text" }), "a YAML by a plan of another format");
  // Past 20 MB (the size tiers of 2026-12-12): read only.
  await fs.writeFile(f.file("notes.txt"), "x".repeat(20_000_001));
  await formatRefused(f.mount.write(textId, "y\n", { format: "text" }), "a .txt past 20 MB: read only");
  assert.equal((await fs.stat(f.file("notes.txt"))).size, 20_000_001, "not written");
  assert.deepEqual([await fs.readFile(f.file("conf.json"), "utf8"), await fs.readFile(f.file("ci.yaml"), "utf8")], ["[]\n", "b: 2\n"]);
}

// ---------- B3 of the Excel plan: a workbook written by its own plan alone ----------
// A file whose record says an Excel workbook (the registry's row.binary) written by none of write, writePlan and save, whatever the
// plan says of itself, but by one src/server/sheet-plan.mjs made (an edit of its cells: isSheetPlan), which writes into nothing else; asked under the file's lock as the record is then (docs/folders.md "Excel workbooks", the second of the server's layers): a
// .csv renamed to .xlsx outside, the watcher's batch in, writes nothing into it either. Refused (FORMAT), its event said.
{
  const f = await mounted("xlsxro", { "book.xlsx": "PK\u0003\u0004 not text", "data.csv": "a,b\n1,2\n" });
  const id = f.idOf("book.xlsx");
  await f.store.registry.update(id, { format: "xlsx" });
  const bytes = await fs.readFile(f.file("book.xlsx"));
  const stat = await fs.stat(f.file("book.xlsx"));
  const formatRefused = (promise, why) => assert.rejects(promise, (error) => error.code === "FORMAT", why);
  await formatRefused(f.mount.write(id, "x\n", { expect: bytes.toString("utf8") }), "a whole text");
  await formatRefused(f.mount.write(id, "x\n"), "a write unchecked");
  await formatRefused(f.mount.write(id, "x\n", { format: "xlsx" }), "a write that names its format");
  await formatRefused(f.mount.writePlan(id, { kind: "units", base: hashOf(bytes.toString("utf8")), edits: [{ start: 0, end: 0, text: "x" }], format: "xlsx" }), "units");
  await formatRefused(f.mount.writePlan(id, { kind: "splice", splices: [{ start: 0, end: 0, bytes: new Uint8Array([120]) }], expect: { size: stat.size, mtimeMs: stat.mtimeMs, around: [] } }), "a splice");
  const saved = await f.service.save(id, "x\n", { expect: bytes.toString("utf8"), requestId: "savexlsx" });
  assert.equal(saved.ok, false, "save");
  assert.ok(["format", "missing"].includes(saved.reason), `save refused (${saved.reason})`);
  assert.deepEqual(await fs.readFile(f.file("book.xlsx")), bytes, "not a byte written");
  assert.ok(f.service.events().some((event) => event.kind === "refused" && event.reason === "format"), "the refusal in the service's events");
  // Its own plan, by its having been made there: one that only says the same is refused, that one writes, and into no other format's file.
  const digest = createHash("sha256").update(bytes).digest("hex");
  const put = (text) => async ({ size, copy, put: add }) => {
    await copy(0, size);
    await add(Buffer.from(text));
  };
  const expect = { size: stat.size, mtimeMs: stat.mtimeMs, digest };
  await formatRefused(f.mount.writePlan(id, { kind: "rewrite", format: "xlsx", expect, edit: put("!") }), "a rewrite that says it is a workbook's");
  const pieces = [{ from: 0, to: bytes.length, copy: true }, { at: 0, length: 1 }];
  const own = (at) => {
    const said = [];
    return { said, plan: sheetPlan({ pieces, bytes: new Uint8Array([33]), digest: at.digest, expect: at, written: (made) => said.push(made) }) };
  };
  await formatRefused(f.mount.writePlan(id, { ...own(expect).plan }), "a copy of its plan");
  assert.deepEqual(await fs.readFile(f.file("book.xlsx")), bytes, "not a byte written yet");
  const wrong = own({ ...expect, digest: "0".repeat(64) });
  assert.equal(await f.mount.writePlan(id, wrong.plan), false, "other bytes than it was worked out from");
  const right = own(expect);
  assert.equal(await f.mount.writePlan(id, right.plan), true, "an edit's plan writes");
  assert.deepEqual(await fs.readFile(f.file("book.xlsx")), Buffer.concat([bytes, Buffer.from("!")]));
  const [made] = right.said;
  const after = await fs.stat(f.file("book.xlsx"));
  assert.deepEqual([made.size, made.mtimeMs, made.ino, made.read, made.digest, wrong.said.length], [after.size, after.mtimeMs, Number(after.ino), digest, createHash("sha256").update(await fs.readFile(f.file("book.xlsx"))).digest("hex"), 0], "told what it wrote: the file there now");
  const notCsv = f.idOf("data.csv");
  const there = await fs.stat(f.file("data.csv"));
  const csvBytes = await fs.readFile(f.file("data.csv"));
  await formatRefused(f.mount.writePlan(notCsv, sheetPlan({ pieces: [{ from: 0, to: csvBytes.length, copy: true }], bytes: new Uint8Array(), digest: createHash("sha256").update(csvBytes).digest("hex"), expect: there, written() {} })), "a workbook's plan into a CSV");
  // The record counts as it is at the write: a CSV written, then refused once its record says a workbook.
  const csv = f.idOf("data.csv");
  assert.equal(await f.mount.write(csv, "a,b\n3,4\n", { expect: "a,b\n1,2\n" }), true, "a CSV written");
  await f.store.registry.update(csv, { format: "xlsx" });
  await formatRefused(f.mount.write(csv, "a,b\n5,6\n", { expect: "a,b\n3,4\n" }), "its record a workbook's now");
  assert.equal(await fs.readFile(f.file("data.csv"), "utf8"), "a,b\n3,4\n");
}

// ---------- the review of MF-3: a write reached through a link; a text holding U+0000 ----------
// Its first: a folder of the file's path swapped for a junction to one outside (before the watcher's news): the core refuses the
// write (FENCE: `plainly`, from the mount's root to the file, no link, inside the root's real path), whatever the port, and the
// file outside is as it was. Its sixth: a plain text holding U+0000 (a UTF-16 file with no mark reads so) not planned ("format").
{
  const f = await mounted("fence3", { "sub/a.txt": "one\n", "b.txt": "nul\u0000here\n" });
  const id = f.idOf("sub/a.txt");
  const nulId = f.idOf("b.txt");
  for (const each of [id, nulId]) await f.store.registry.update(each, { format: "text" });
  assert.equal(await f.mount.write(id, "two\n", { expect: "one\n", format: "text" }), true, "written through plain folders");
  const outside = path.join(path.dirname(f.root), "outside");
  await fs.mkdir(outside, { recursive: true });
  await fs.writeFile(path.join(outside, "a.txt"), "VICTIM\n");
  await fs.rename(path.join(f.root, "sub"), path.join(f.root, "sub-old"));
  await fs.symlink(outside, path.join(f.root, "sub"), "junction");
  const fenced = (promise, why) => assert.rejects(promise, (error) => error.code === "FENCE", why);
  await fenced(f.mount.write(id, "three\n", { expect: "VICTIM\n", format: "text" }), "a whole text through a junction");
  await fenced(f.mount.writePlan(id, { kind: "units", base: hashOf("VICTIM\n"), edits: [{ start: 0, end: 0, text: "x" }], format: "text" }), "units through a junction");
  const stat = await fs.stat(path.join(outside, "a.txt"));
  await fenced(f.mount.writePlan(id, { kind: "splice", splices: [{ start: 0, end: 1, bytes: new Uint8Array([120]) }], expect: { size: stat.size, mtimeMs: stat.mtimeMs, around: [] } }), "a splice through a junction");
  assert.equal(await fs.readFile(path.join(outside, "a.txt"), "utf8"), "VICTIM\n", "the file outside the folder as it was");
  assert.equal(await fs.readFile(path.join(f.root, "sub-old", "a.txt"), "utf8"), "two\n");
  const answer = await f.service.commit({ fileId: nulId, version: await f.mount.version(nulId), requestId: "nul3edit", operations: { base: hashOf("nul\u0000here\n"), units: [{ start: 0, end: 0, text: "x" }] } });
  assert.deepEqual([answer.wrote, answer.conflicts?.[0]?.reason], [false, "format"], `a text holding U+0000: not planned (${JSON.stringify(answer)})`);
  assert.equal(await fs.readFile(f.file("b.txt"), "utf8"), "nul\u0000here\n");
}

// ---------- M1, M2: one request sent twice at once written once; a receipt's version the bytes it wrote ----------
{
  let outside = null;
  const f = await mounted("twice", { "t.txt": "ab\n", "s.txt": "s\n", "v.txt": "0123456789\n" }, { formats: withPlain });
  const id = f.idOf("t.txt");
  const opened = await f.service.open(id);
  const request = { fileId: id, version: opened.version, requestId: "twice0001", operations: { edits: [{ start: 1, end: 1, text: "X" }] } };
  const [one, two] = await Promise.all([f.service.commit(request), f.service.commit(request)]);
  assert.equal([one, two].filter((each) => each.again === true).length, 1, "one of the two answered from the other's receipt");
  assert.deepEqual([one.version, one.wrote], [two.version, two.wrote], "the same receipt");
  assert.equal(await fs.readFile(f.file("t.txt"), "utf8"), "aXb\n", "written once");
  const sid = f.idOf("s.txt");
  const saves = await Promise.all([f.service.save(sid, "t\n", { expect: "s\n", requestId: "saves001" }), f.service.save(sid, "t\n", { expect: "s\n", requestId: "saves001" })]);
  assert.deepEqual(saves.map((each) => each.ok), [true, true], "a save sent twice at once: both answered ok");
  assert.ok(saves.some((each) => each.again === true), "the second from the first's receipt");
  // Another program's write right after Gallery's rename (here as the registry is told, before the queue goes on): the
  // receipt names the version Gallery wrote, never the other program's; the next edit of that version is a conflict.
  const vid = f.idOf("v.txt");
  const original = f.mount.written;
  f.mount.written = async (slug, evidence, options) => {
    if (outside) {
      const run = outside;
      outside = null;
      await run();
    }
    return original?.(slug, evidence, options);
  };
  outside = () => fs.writeFile(f.file("v.txt"), "AGENT:0X123456789\n");
  const v0 = await f.service.open(vid);
  const first = await f.service.commit({ fileId: vid, version: v0.version, requestId: "verx0001", operations: { edits: [{ start: 1, end: 1, text: "X" }] } });
  f.mount.written = original;
  const hashOfText = (text) => `h:${createHash("sha256").update(text).digest("hex").slice(0, 16)}`;
  assert.equal(first.version.source, hashOfText("0X123456789\n"), "the receipt's version: the bytes Gallery wrote");
  const second = await f.service.commit({ fileId: vid, version: first.version, requestId: "verx0002", operations: { edits: [{ start: 4, end: 4, text: "Y" }] } });
  assert.deepEqual([second.wrote, second.conflicts.map((each) => each.reason)], [false, ["changed"]], "an edit of it, the file being the other program's now: a conflict");
  assert.equal(await fs.readFile(f.file("v.txt"), "utf8"), "AGENT:0X123456789\n", "their line as they wrote it");
}

// ---------- H1: a data folder whose locks/ cannot be written ----------
{
  // A data folder no lock can be made in (an Agent's sandbox): said once in a line, written held to its expect alone.
  const sealed = path.join(temporary, "sealed-data");
  await fs.mkdir(sealed, { recursive: true });
  const { spawnSync } = await import("node:child_process");
  const deny = () => (process.platform === "win32" ? spawnSync("icacls", [sealed, "/deny", `${process.env.USERNAME}:(OI)(CI)(W,AD,WD)`, "/Q"]).status === 0 : (fsSync.chmodSync(sealed, 0o555), true));
  const reset = () => (process.platform === "win32" ? spawnSync("icacls", [sealed, "/reset", "/T", "/Q"]) : fsSync.chmodSync(sealed, 0o755));
  const sealedMade = deny() && (await fs.mkdir(path.join(sealed, "probe")).then(() => false, () => true));
  if (process.platform === "win32") assert.ok(sealedMade, "the stand-in of a sandbox made (a folder this user cannot write)");
  if (sealedMade) {
    try {
      const said = [];
      for (const offline of [false, true]) {
        const sandboxed = createDocumentService({ data: sealed, formats: withPlain, offline, logger: { warn: (line) => said.push(line), info() {} } });
        const g = await mounted(`sealed${offline ? "-offline" : ""}`, { "s.txt": "s\n" }, { documents: sandboxed, formats: withPlain });
        const id = g.idOf("s.txt");
        assert.equal(await g.mount.write(id, "s1\n", { expect: "s\n" }), true, `${offline ? "a command" : "a server"}: written all the same`);
        assert.equal(await g.mount.write(id, "s2\n", { expect: "s\n" }), false, "its expect still holds it");
        assert.equal(await fs.readFile(g.file("s.txt"), "utf8"), "s1\n");
      }
      assert.equal(said.length, 2, "said once a process, in one line");
      assert.ok(said.every((line) => /cannot be written \((EPERM|EACCES|EROFS)\): no cross-process lock/.test(line) && !line.includes("\n")), said.join(" | "));
    } finally {
      reset();
    }
  } else reset();
}

// ---------- G3: a place gone stale, followed in its folder, refused across grants ----------
{
  const f = await mounted("moved", { "a.txt": "甲\n", "sub/keep.txt": "乙\n" }, { formats: withPlain });
  const id = f.idOf("a.txt");
  const opened = await f.service.open(id);
  // Moved inside the folder (by Gallery or another program: the registry follows it by its id), then an edit of before.
  await fs.mkdir(f.file("sub"), { recursive: true });
  await fs.rename(f.file("a.txt"), f.file("sub/a.txt"));
  await f.store.moveDoc(id, "sub/a.txt");
  const moved = await f.service.open(id);
  assert.notEqual(moved.version.location, opened.version.location, "a move: another location revision");
  const followed = await f.service.commit({ fileId: id, version: opened.version, requestId: "moved0001", operations: { edits: [{ start: 0, end: 0, text: "（新）" }] } });
  assert.equal(followed.ok, true, `the place resolved again by its id, its content the same file: ${JSON.stringify(followed)}`);
  assert.equal(await fs.readFile(f.file("sub/a.txt"), "utf8"), "（新）甲\n", "written where it is now");
  // A write by the path it was at: followed by its id, said in the events.
  assert.equal(await f.mount.write(id, "（又）甲\n", { expect: "（新）甲\n", file: f.file("a.txt") }), true);
  assert.ok(f.service.events().some((event) => event.kind === "followed" && event.from === f.file("a.txt")), "a stale path followed, said");
  // Its folder's reach changed (moved to another folder, a grant of another): the edit of before refused.
  const now = await f.service.open(id);
  f.setGrant("another folder now");
  const refused = await f.service.commit({ fileId: id, version: now.version, requestId: "moved0002", operations: { edits: [{ start: 0, end: 0, text: "x" }] } });
  assert.deepEqual([refused.ok, refused.reason], [false, "grant"], "another grant: refused");
  f.setGrant("here");
  // Gone: refused, nothing made.
  await fs.rm(f.file("sub/a.txt"));
  await f.store.reconcile(new Map([["sub/keep.txt", "plain-text"]]), { full: true });
  const gone = await f.service.commit({ fileId: id, version: now.version, requestId: "moved0003", operations: { edits: [] } });
  assert.deepEqual([gone.ok, gone.reason], [false, "missing"]);
  // A file the fence does not reach is never written.
  const fenced = await mounted("fenced", { "x.txt": "x\n" }, { formats: withPlain });
  const original = fenced.mount.allowed;
  fenced.mount.allowed = () => false;
  await assert.rejects(fenced.mount.write(fenced.idOf("x.txt"), "y\n", { expect: "x\n" }), (error) => error.code === "FENCE");
  fenced.mount.allowed = original;
  assert.equal(await fs.readFile(fenced.file("x.txt"), "utf8"), "x\n");
}

// ---------- G3: one file's long task never holds another's ----------
{
  const f = await mounted("parallel", { "a.txt": "a\n", "b.txt": "b\n", "c.txt": "c\n" }, { formats: withPlain });
  const [a, b, c] = ["a.txt", "b.txt", "c.txt"].map(f.idOf);
  let release;
  const long = f.mount.queue(a, () => new Promise((resolve) => { release = resolve; }));
  const started = Date.now();
  const opened = await f.service.open(b);
  const quick = await f.service.commit({ fileId: b, version: opened.version, requestId: "par00001", operations: { edits: [{ start: 0, end: 0, text: "!" }] } });
  assert.equal(quick.ok, true);
  assert.ok(Date.now() - started < 2000, "another file's commit while one file's task runs");
  // A coordinated set (a move of b with c's links) waits for b and c alone, not for a.
  const moved = await f.mount.coordinate([c, b], async () => "moved", { extra: ["tree"] });
  assert.equal(moved, "moved");
  // a's own queue waits for its task.
  let second = false;
  const queued = f.mount.queue(a, async () => { second = true; });
  await sleep(50);
  assert.equal(second, false, "a's next task waits for its long one");
  release();
  await long;
  await queued;
  assert.equal(second, true);
}
// A task asking for the file it holds again (the reviews' F1 low 7): told at once (REENTRANT), never waiting for itself.
{
  const f = await mounted("reentrant", { "a.txt": "a\n" }, { formats: withPlain });
  const a = f.idOf("a.txt");
  const inner = await f.mount.queue(a, () => f.mount.queue(a, async () => "inner").then(() => "waited", (error) => error.code));
  assert.equal(inner, "REENTRANT", "the same file queued from its own task: refused at once");
  assert.equal(await f.mount.queue(a, async () => "again"), "again", "its queue goes on");
}

// ---------- the version's source: a hash, or past SOURCE_HASH_LIMIT a fence of size, time and edges ----------
{
  const folder = path.join(temporary, "versions");
  await fs.mkdir(folder, { recursive: true });
  const small = path.join(folder, "small.csv");
  await fs.writeFile(small, "a,b\n1,2\n");
  assert.match(await sourceVersionOf(small), /^h:[0-9a-f]{16}$/);
  const large = path.join(folder, "large.csv");
  const body = Buffer.alloc(SOURCE_HASH_LIMIT + 10, 0x61);
  await fs.writeFile(large, body);
  await fs.utimes(large, 1_700_000_000, 1_700_000_000); // a time the disk keeps exactly, to put back below
  const fenced = await sourceVersionOf(large);
  assert.match(fenced, /^f:2000010:[0-9.]+:[0-9a-f]{16}$/, "a large file: its size, time and edges, never its whole hash");
  // What the fence says and no more: a byte in the middle changed with the size and the time put back is not seen by it
  // (the plan's own fence, the bytes round its cut, is what a write holds such a file to).
  const handle = await fs.open(large, "r+");
  await handle.write(Buffer.from("b"), 0, 1, SOURCE_FENCE_BYTES + 100);
  await handle.close();
  await fs.utimes(large, 1_700_000_000, 1_700_000_000);
  assert.equal(await sourceVersionOf(large), fenced, "the bound written down: a change between the edges, the size and time kept, is the fence's blind spot");
  await fs.appendFile(large, "c");
  assert.notEqual(await sourceVersionOf(large), fenced, "the size changed: another version");
  // A SourceHandle of the disk: strict text (a byte-order mark kept, bytes not UTF-8 an error), ranges, a stream.
  const marked = path.join(folder, "bom.txt");
  await fs.writeFile(marked, Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from("文\r\n")]));
  const source = await diskSource(marked);
  assert.equal(await source.text(), "﻿文\r\n", "the mark kept");
  assert.deepEqual([...(await source.bytes(3, 6))], [0xe6, 0x96, 0x87]);
  await source.close();
  await fs.writeFile(marked, Buffer.from([0x63, 0x61, 0x66, 0xe9]));
  const latin = await diskSource(marked);
  await assert.rejects(latin.text(), (error) => error.code === "ENCODING", "not UTF-8: an error, never a replacement character");
  await latin.close();
  assert.equal(await memorySource(new Uint8Array([0xef, 0xbb, 0xbf, 0x61])).text(), "﻿a", "the memory one the same rule");
  await assert.rejects(memorySource(new Uint8Array([0xff])).text(), (error) => error.code === "ENCODING");
  assert.equal(await diskSource(path.join(folder, "none.txt")), null);
}

// ---------- the receipts kept on disk: a new service answers one sent again as it was ----------
{
  const f = await mounted("receipts", { "r.txt": "r\n" }, { formats: withPlain });
  const id = f.idOf("r.txt");
  const opened = await f.service.open(id);
  const first = await f.service.commit({ fileId: id, version: opened.version, requestId: "kept0001", operations: { edits: [{ start: 0, end: 0, text: "1" }] } });
  await f.service.idle();
  const after = await mounted("receipts", { "r.txt": "1r\n" }, { formats: withPlain, data: f.states.data });
  const again = await after.service.commit({ fileId: id, version: opened.version, requestId: "kept0001", operations: { edits: [{ start: 0, end: 0, text: "1" }] } });
  assert.equal(again.again, true, "a process started since: the answer kept on disk");
  assert.deepEqual(again.version, first.version);
  assert.equal(await fs.readFile(f.file("r.txt"), "utf8"), "1r\n", "written once");
}

// ---------- a command with no server: the file's cross-process lock for its whole task ----------
{
  const f = await mounted("offline", { "o.txt": "o\n" }, { formats: withPlain });
  const id = f.idOf("o.txt");
  const command = createDocumentService({ data: f.states.data, formats: withPlain, offline: true, logger: quiet });
  const commandMount = command.mount({ ...f.mount, id: f.mount.id, kind: "folder", placeOf: f.mount.placeOf, allowed: f.mount.allowed, writeText: f.mount.writeText, formatOf: f.mount.formatOf, states: f.states });
  const lock = path.join(f.states.data, `${lockName(id)}`);
  let release;
  const held = commandMount.queue(id, async () => {
    assert.ok(await fs.access(lock).then(() => true, () => false), "the command holds locks/<file id>.lock while its task runs");
    await new Promise((resolve) => { release = resolve; });
    await commandMount.write(id, "command\n", { expect: "o\n" });
  });
  await sleep(100);
  let serverWrote = false;
  const server = f.mount.write(id, "server\n", { expect: "o\n" }).then((done) => { serverWrote = done; });
  await sleep(300);
  assert.equal(serverWrote, false, "the server's write waits for the command's lock");
  release();
  await held;
  await server;
  assert.equal(serverWrote, false, "then finds the file changed by the command: not written over (its expect)");
  assert.equal(await fs.readFile(f.file("o.txt"), "utf8"), "command\n");
  assert.equal(await fs.access(lock).then(() => true, () => false), false, "the lock let go");
}

// ---------- no other door: the engine and the disk writers are the DocumentService's alone ----------
{
  const source = path.join(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "..", "..", "src");
  const files = [];
  const walk = async (dir) => {
    for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (entry.name.endsWith(".mjs")) files.push(full);
    }
  };
  await walk(source);
  const callers = async (pattern) => {
    const found = [];
    for (const file of files) if (pattern.test(await fs.readFile(file, "utf8"))) found.push(path.relative(source, file).split(path.sep).join("/"));
    return found.sort();
  };
  assert.deepEqual(await callers(/createEditEngine\(/), ["editor/service.mjs", "server/document-service.mjs"], "an edit engine is made by the DocumentService alone (no runtime makes its own)");
  assert.deepEqual(await callers(/\bspliceFile\(/), ["server/document-service.mjs", "server/document-writes.mjs"], "a data file's bytes written by the DocumentService alone");
  assert.deepEqual(await callers(/\bwriteWhole\(/), ["server/document-service.mjs", "server/document-writes.mjs", "server/folder-store.mjs", "server/picture-write.mjs"], "a whole file over a user's file: the service's, the store's for the folder's own files (which refuses a document's), and a picture turned or cropped (0.5.4: a png, jpeg or webp by its name and its bytes, never a document)");
}

// ---------- the version's four parts ----------
{
  assert.equal(makeVersion({ source: "h:1", interpretation: "i", location: "l", grant: "g" }).source, "h:1");
}

await fs.rm(temporary, { recursive: true, force: true }).catch(() => {});
console.log("Checked the DocumentService: a file one task at a time and files in parallel, a coordinated set and a mount held whole without another mount waiting; a third format (plain text, registered here alone) opened, read by range, committed, answered again by its receipt and refused with other contents, its history kept by the state store (one that cannot be kept said in the answer's notes, the write done, Astra's Medium 1), an edit of the version before a conflict (M2) and one of the version now written, the same request twice at once written once and a receipt's version the bytes written (M1, M2), a data folder whose locks/ cannot be written said once and written held to its expect (H1), its reading or its format changed refused (G4); a place moved in its folder followed by its id, a stale path followed and said, another grant refused, a file gone and a file past the fence not written (G3); one file's long task never holding another's; the version's source a hash or a fence and its blind spot written down; the disk's SourceHandle strict; receipts kept across processes; a command's cross-process lock held while the server's write waits; a plain text file of the registry's (text, json, yaml: MF-1) written by no write, writePlan or save, its record's format asked under the lock; MF-3: a .txt written by a plan of its own format alone while it edits at its size, a JSON (MF-7) and a YAML (MF-8) too, a plan of another format refused.");
