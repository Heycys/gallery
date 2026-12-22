import { TOKEN, openFolder } from "./folder-env.mjs";
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

// ① of the file tree's plan (docs/folders.md "What a read did not reach"): a read that did not reach every folder says so, from the scan
// through the runtime, its routes and the commands, never as a folder with nothing in it.
//   1. scanFolder's `gaps` and coverageOf: one past the limit ("budget"), a folder it may not read ("denied", where the rights can be
//      set), a root not there ("offline"); coverageOf by a folder (the gaps at or below it, or above it); previewFolder's `coverage`.
//   2. the plan's minimal case (排查记录 §1.1): A of 19,997 empty folders and A/first.md, Z/last.md: every folder read, both found;
//      one folder more in A, past the limit: ③ (the discovery: the root, then A and Z in turn, each breadth first) Z read all the same,
//      Z/last.md found, the folder not read one of A's ("budget"); the runtime's column says it (`coverage` of the root and of A, A's row
//      `partial`, the folder not read a row of A's level `unknown`), quick open and the search say `partial`; one folder fewer and 刷新:
//      complete. The commands: gallery folder list --json and gallery list --folder (--json: `coverage`, `totalExact`; the text names it).
//   3. a subfolder it may not read (win32): the column says it, the registry keeps its documents (not given up), the folder row above
//      it `partial`; read again once it may: complete, the same ids. A root it may not read: its column says so (not empty).
//   4. a first read that fails (③: the `read` knob throwing for every level): `ready` resolves all the same, the column is pending no
//      more, the search not scanning, quick open not pending, the root said "io"; once it reads, 刷新 reads it whole.
//   5. quick open decides what it lists before taking the best: 60 hidden CSVs that answer better leave the one Markdown file found.
//   6. 全部文件's `more`: a level of more names than it reads says so.
//   Old fields stay as they were (folders, documents, pending; results, pending, cut; cut of 全部文件).

const { createFolderRuntime } = await import("../../src/server/folder-runtime.mjs");
const { SCAN_FOLDERS, coverageOf, previewFolder, readLevel, scanFolder } = await import("../../src/server/folder-scan.mjs");
const { newFolderId } = await import("../../src/core/ids.mjs");
const { projectRoot } = await import("../../src/shared/paths.mjs");
const DATA = process.env.GALLERY_DATA_DIR;
const quiet = { warn() {}, info() {}, error() {} };
const put = async (root, files) => {
  for (const [relative, text] of Object.entries(files)) {
    const file = path.join(root, ...relative.split("/"));
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, text);
  }
};
const settings = { version: 1, exclude: [], gitignore: true };
const user = os.userInfo().username;
const deny = (target) => execFileSync("icacls", [target, "/deny", `${user}:(RD)`], { stdio: "ignore" });
const allow = (target) => execFileSync("icacls", [target, "/remove:d", user], { stdio: "ignore" });
const denied = [];
const closers = [];
const temps = [];

// A runtime of its own behind a server (not ./folder-env.mjs's openFolder, which waits for its first read: 4's fails).
async function runtimeOf(root, options = {}) {
  const id = `fp-${newFolderId()}`;
  const told = [];
  const runtime = createFolderRuntime({ id, root, state: path.join(DATA, "folders", id.slice(3)), data: DATA, watch: false, token: TOKEN, logger: quiet, onTree: (ids) => told.push(ids ?? []), ...options });
  const server = http.createServer((request, response) => runtime.handle(request, response, (error) => { response.statusCode = error ? 500 : 404; response.end(String(error?.stack ?? "")); }));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const at = {
    runtime, told,
    get: (route) => fetch(`${origin}${route}`).then(async (response) => ({ status: response.status, body: await response.json().catch(() => null) })),
    async close() { server.close(); await runtime.close(); },
  };
  closers.push(at);
  return at;
}
const tree = async (at, dir = "") => (await at.get(`/__gallery/folder/tree?dir=${encodeURIComponent(dir)}`)).body;

try {
  // ---------- 1. scanFolder's gaps, coverageOf ----------
  {
    const root = path.join(DATA, "coverage-scan");
    await put(root, { "a.md": "a\n", "b/b.md": "b\n", "c/c.md": "c\n", "c/d/d.md": "d\n" });
    const whole = await scanFolder(root, { settings });
    assert.deepEqual([whole.complete, whole.cut, whole.gaps], [true, false, []], "all read: no gaps");
    assert.deepEqual(coverageOf(whole.gaps), { state: "complete" });
    const cut = await scanFolder(root, { settings, limit: 2 }); // the root and b read; c past the limit
    assert.deepEqual([cut.cut, cut.gaps], [true, [{ path: "c", reason: "budget" }]], "past the limit: the folder not read, by its path");
    assert.deepEqual(cut.partial, ["c"], "`partial` as before (the registry's)");
    assert.deepEqual(coverageOf(cut.gaps), { state: "partial", cut: true, count: 1, reasons: { budget: 1 }, gaps: [{ path: "c", reason: "budget" }] });
    assert.deepEqual(coverageOf(cut.gaps, { dir: "b" }), { state: "complete" }, "of b: c is neither below it nor above it");
    assert.equal(coverageOf(cut.gaps, { dir: "c/d" }).state, "partial", "of a folder below one not read: not complete");
    assert.equal(coverageOf([{ path: "", reason: "denied" }], { dir: "b" }).state, "partial", "the root not read: no folder of it complete");
    const many = Array.from({ length: 30 }, (_, at) => ({ path: `x/${String(at).padStart(2, "0")}`, reason: "budget" })).concat([{ path: "y", reason: "denied" }]);
    const said = coverageOf(many, { most: 5 });
    assert.deepEqual([said.count, said.reasons, said.gaps.length, said.gaps[0]], [31, { budget: 30, denied: 1 }, 5, { path: "y", reason: "denied" }], "counted whole, the shallowest named first, `most` at most");
    const gone = await scanFolder(path.join(DATA, "coverage-nowhere"), { settings });
    assert.deepEqual(gone.gaps, [{ path: "", reason: "offline" }], "a root not there: offline");
    const preview = await previewFolder(root, settings);
    assert.deepEqual(preview.coverage, { state: "complete" }, "the card's preview: its coverage");
    if (process.platform === "win32") {
      const target = path.join(root, "c");
      deny(target);
      denied.push(target);
      const scan = await scanFolder(root, { settings });
      assert.deepEqual([scan.gaps, scan.docs.has("c/c.md")], [[{ path: "c", reason: "denied" }], false], "a folder it may not read: denied, by its path");
      assert.deepEqual((await previewFolder(root, settings)).coverage.reasons, { denied: 1 }, "the card's preview says it");
      allow(target);
      denied.pop();
    }
  }

  // ---------- 2. the plan's minimal case: A of 19,997 or 19,998 empty folders, Z/last.md past the limit ----------
  {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "gallery-coverage-az-"));
    temps.push(root);
    await put(root, { "A/first.md": "# first\n", "Z/last.md": "# last\n" });
    const started = Date.now();
    const width = String(SCAN_FOLDERS).length;
    const names = Array.from({ length: SCAN_FOLDERS - 3 }, (_, at) => `d${String(at).padStart(width, "0")}`);
    for (let at = 0; at < names.length; at += 500) await Promise.all(names.slice(at, at + 500).map((name) => fs.mkdir(path.join(root, "A", name))));
    const making = Date.now() - started;
    const under = await scanFolder(root, { settings });
    assert.deepEqual([under.complete, [...under.docs.keys()].sort()], [true, ["A/first.md", "Z/last.md"]], `${SCAN_FOLDERS - 3} folders in A: every folder read, both found`);
    await fs.mkdir(path.join(root, "A", "one-more"));
    const over = await scanFolder(root, { settings });
    assert.equal(over.cut, true, "one folder more: past the limit");
    assert.equal(over.gaps.length, 1, JSON.stringify(over.gaps.slice(0, 3)));
    assert.equal(over.gaps[0].reason, "budget");
    // ③: Z read in the first round (A and Z in turn), whatever A holds; the folder not read one of A's (the last of its level).
    assert.deepEqual([over.gaps[0].path.startsWith("A/"), over.docs.has("Z/last.md"), over.docs.has("A/first.md")], [true, true, true], `Z read, one of A's folders not: ${over.gaps[0].path}`);
    if (process.platform !== "linux") assert.equal(over.gaps[0].path, "A/one-more", "the last of A's level as the system lists it (by name)");
    const missing = over.gaps[0].path;

    // The runtime: its column says what it did not read, 全部文件 still lists it, the search and quick open say `partial`.
    const at = await openFolder({ root });
    closers.push(at);
    let level = await tree(at);
    assert.deepEqual(level.coverage, { state: "partial", cut: true, count: 1, reasons: { budget: 1 }, gaps: [{ path: missing, reason: "budget" }] }, "the column's coverage");
    assert.ok(Array.isArray(level.folders) && Array.isArray(level.documents) && !("pending" in level), "the old fields as they were");
    assert.deepEqual(level.folders.map((folder) => folder.name), ["A", "Z"], "A and Z listed (③: Z/last.md found)");
    assert.deepEqual([level.folders[0].partial, level.folders[1].partial], [true, undefined], "A has a folder not read below it: partial; Z read whole");
    const inA = await tree(at, "A");
    assert.deepEqual(inA.coverage, { state: "partial", cut: true, count: 1, reasons: { budget: 1 }, gaps: [{ path: missing, reason: "budget" }] }, "A's own level says it");
    assert.deepEqual(inA.folders.filter((folder) => folder.unknown).map((folder) => folder.path), [missing], "the folder not read a row of A's level, unknown (③)");
    assert.equal(inA.folders.find((folder) => folder.unknown).count, undefined, "an unknown row has no count");
    assert.deepEqual(at.runtime.coverage("Z"), { state: "complete" });
    const entries = (await at.get("/__gallery/folder/entries?dir=")).body;
    assert.equal(entries.more, undefined, "a level read whole: no `more`");
    const found = await at.runtime.search("first");
    assert.deepEqual([found.partial, found.scanning, typeof found.pending], [true, undefined, "number"], "the search: partial, scanning no more");
    const named = await at.runtime.names("first");
    assert.deepEqual([named.partial, named.pending, named.cut], [true, false, false], "quick open: partial, its old fields as they were");

    // The commands (their own data folder): gallery folder list and gallery list --folder say it, in JSON and in words.
    const data = path.join(root, "..", `${path.basename(root)}-data`);
    temps.push(data);
    const env = { ...process.env, GALLERY_DATA_DIR: data, GALLERY_DEFAULT_WORKSPACE: path.join(data, "ws"), GALLERY_ASSETS_DIR: path.join(data, "assets"), GALLERY_NO_BROWSER: "1", GALLERY_NO_UPDATE_CHECK: "1", GALLERY_NO_PACKS: "1", GALLERY_LANGUAGE: "zh" };
    const gallery = async (...args) => (await promisify(execFile)(process.execPath, [path.join(projectRoot, "src", "cli", "bin.mjs"), ...args], { env, cwd: root, maxBuffer: 1 << 24 })).stdout;
    const added = await gallery("folder", "add", root);
    assert.match(added.split("\n")[0], /1 个文件夹没有读（文件夹太多，超过了 20000 个）：.*这些没有数进去/, `the add's preview says it: ${added}`);
    const id = /（(fp-[a-z2-7]{26})）/.exec(added)[1];
    const listed = JSON.parse(await gallery("folder", "list", "--json")).folders.find((folder) => folder.id === id);
    assert.deepEqual([listed.documents, listed.cut, listed.coverage.state, listed.coverage.gaps], [2, true, "partial", [{ path: missing, reason: "budget" }]], "folder list --json: coverage, cut as before");
    assert.match(await gallery("folder", "list"), new RegExp(`没读到：1 个文件夹没有读（文件夹太多，超过了 20000 个）：${missing}`), "folder list's words");
    const json = JSON.parse(await gallery("list", "--folder", id, "--json")).folders[0];
    assert.deepEqual([json.total, json.totalExact, json.coverage.state, json.coverage.count, json.documents.length], [2, false, "partial", 1, 2], "gallery list --json: total of what was read, not exact");
    const words = await gallery("list", "--folder", id);
    assert.match(words, new RegExp(`没读到：1 个文件夹没有读（文件夹太多，超过了 20000 个）：${missing}（这些文件夹里的文件没有列出；知道路径的照样能用：gallery read <路径>）`), words);

    // One folder fewer, read again (刷新): complete, Z/last.md listed, the workbench told.
    await fs.rmdir(path.join(root, "A", "one-more"));
    await at.runtime.refresh();
    level = await tree(at);
    assert.deepEqual(level.coverage, { state: "complete" }, "read again: complete");
    assert.ok(level.folders.some((folder) => folder.name === "Z"), "Z listed");
    assert.equal(level.folders.find((folder) => folder.name === "A").partial, undefined, "A read whole: not partial");
    assert.equal((await at.runtime.names("first")).partial, undefined, "quick open: not partial");
    const after = JSON.parse(await gallery("list", "--folder", id, "--json")).folders[0];
    assert.deepEqual([after.total, after.totalExact, after.coverage], [2, true, { state: "complete" }], "gallery list --json: exact");
    console.log(`folder-coverage: ${names.length} folders made in ${making} ms`);
    await at.close();
    closers.splice(closers.indexOf(at), 1);
  }

  // ---------- 3. a folder it may not read: said, its documents kept; a root it may not read: not empty ----------
  if (process.platform === "win32") {
    const at = await openFolder({ files: { "a.md": "a\n", "work/private/secret.md": "# secret\n", "work/open.md": "open\n" } });
    closers.push(at);
    const secret = at.idOf("work/private/secret.md");
    assert.ok(secret, "(read before it was denied)");
    const target = path.join(at.root, "work", "private");
    deny(target);
    denied.push(target);
    await at.runtime.refresh();
    let level = await tree(at);
    assert.deepEqual(level.coverage, { state: "partial", cut: false, count: 1, reasons: { denied: 1 }, gaps: [{ path: "work/private", reason: "denied" }] }, "the column says the folder it may not read");
    assert.equal(level.folders.find((folder) => folder.name === "work")?.partial, true, "the folder above it: partial (its count what was read)");
    assert.equal((await tree(at, "work")).coverage.state, "partial");
    const record = at.runtime.store().recordOf(secret);
    assert.ok(record && !record.gone, "the registry keeps the document of a folder it may not read");
    allow(target);
    denied.pop();
    await at.runtime.refresh();
    level = await tree(at);
    assert.deepEqual(level.coverage, { state: "complete" }, "may read it again: complete");
    assert.equal(at.idOf("work/private/secret.md"), secret, "the same id");
    assert.equal(level.folders.find((folder) => folder.name === "work")?.partial, undefined);
    await at.close();
    closers.splice(closers.indexOf(at), 1);

    // A document whose file it may not read now (its records kept): the search asks for it no more (`pending` 0: the panel's
    // asking again ends), says `partial`; read again once it may, found by its words (the review's: `pending` 1 for ever before).
    const locked = await openFolder({ files: { "a.md": "a\n", "work/locked.md": "# locked\n\nunderneath words\n" } });
    closers.push(locked);
    const lockedId = locked.idOf("work/locked.md");
    const lockedFile = path.join(locked.root, "work", "locked.md");
    execFileSync("icacls", [lockedFile, "/deny", `${user}:(R)`], { stdio: "ignore" });
    denied.push(lockedFile);
    locked.runtime.index().touch(lockedId);
    let asked = null;
    for (let at = 0; at < 3; at++) asked = await locked.runtime.search("underneath", { wait: 1000 });
    assert.deepEqual([asked.pending, asked.partial, asked.scanning], [0, true, undefined], "a file it may not read: pending no more, said partial");
    allow(lockedFile);
    denied.pop();
    locked.runtime.index().touch(lockedId);
    asked = await locked.runtime.search("underneath", { wait: 2000 });
    assert.deepEqual([asked.pending, asked.partial, asked.results.map((result) => result.doc.id)], [0, undefined, [lockedId]], "may read it again: found by its words, not partial");
    await locked.close();
    closers.splice(closers.indexOf(locked), 1);

    // A root it may not read: its column says so, never "nothing here".
    const root = path.join(DATA, "coverage-denied-root");
    await put(root, { "a.md": "a\n" });
    deny(root);
    denied.push(root);
    const shut = await runtimeOf(root);
    await shut.runtime.ready.catch(() => {});
    const top = await tree(shut);
    assert.deepEqual([top.folders, top.documents, top.pending, top.coverage.state, top.coverage.gaps], [[], [], undefined, "partial", [{ path: "", reason: "denied" }]], "a root it may not read: said, not pending");
    await shut.close();
    closers.splice(closers.indexOf(shut), 1);
    allow(root);
    denied.pop();
  }

  // ---------- 4. a first read that fails: its waiting ends ----------
  {
    const root = path.join(DATA, "coverage-failing");
    await put(root, { "a.md": "a\n" });
    let failing = true;
    const at = await runtimeOf(root, { read: async (...asked) => { if (failing) throw new Error("the disk went away"); return readLevel(...asked); } });
    await at.runtime.ready; // ③: a level that does not read is a gap, never the read thrown
    const level = await tree(at);
    assert.deepEqual([level.pending, level.coverage.state, level.coverage.gaps], [undefined, "partial", [{ path: "", reason: "io" }]], "the column: pending no more, its root not read");
    const found = await at.runtime.search("a");
    assert.deepEqual([found.scanning, found.pending, found.partial], [undefined, 0, true], "the search: scanning no more (its asking again ends)");
    assert.equal((await at.runtime.names("a")).pending, false, "quick open: pending no more");
    assert.equal(at.runtime.stillReading(), false);
    assert.equal(at.runtime.progress().state, "partial", "its progress: done, not whole");
    // It reads again: 刷新 reads it whole (①'s low item: a first read that failed was never read again).
    failing = false;
    await at.runtime.refresh();
    assert.deepEqual([(await tree(at)).coverage, (await tree(at)).documents.map((doc) => doc.name)], [{ state: "complete" }, ["a.md"]], "read again once it reads");
  }

  // ---------- 5. quick open: what it lists decided before the best are taken ----------
  {
    const files = { "deep/deeper/plan-notes.md": "# notes\n" };
    for (let at = 0; at < 60; at++) files[`d${at}/plan.csv`] = "a,b\n1,2\n";
    const at = await openFolder({ files });
    closers.push(at);
    assert.equal((await at.runtime.names("plan")).results.length, 50, "(60 CSVs and the note answer; the first 50 listed)");
    assert.equal((await at.post("/__gallery/folder/settings", { hidden: ["csv"] })).status, 200);
    assert.deepEqual((await at.runtime.names("plan")).results.map((file) => file.path), ["deep/deeper/plan-notes.md"], "the hidden CSVs answer better, the note is found all the same");
  }

  // ---------- 6. 全部文件: a level of more names than it reads ----------
  {
    const files = {};
    for (let at = 0; at < 30; at++) files[`n${String(at).padStart(2, "0")}.txt`] = "x\n";
    const at = await openFolder({ files, entries: { readMost: 12, most: 5 } });
    closers.push(at);
    const level = (await at.get("/__gallery/folder/entries?dir=")).body;
    assert.deepEqual([level.more, level.cut >= 1, level.files.length], [true, true, 5], "names past what it reads: `more`, `cut` at least");
  }
} finally {
  for (const target of denied) try { allow(target); } catch {}
  for (const closer of closers) await closer.close().catch(() => {});
  for (const temp of temps) await fs.rm(temp, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
}
console.log("folder-coverage: ok");
