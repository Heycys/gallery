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
//   2. a folder of more than 20,000 folders, the most a read went through until 0.5.4 (A of 20,500 empty ones and A/first.md, Z/last.md):
//      every one read, by a scan, the runtime and the commands (gallery folder list --json, gallery list --folder: exact), nothing said.
//      Folders without end (a runtime's `budget`, and one 103 levels deep, past DEEPEST): what was not read is told in the answers
//      (`coverage` of the root and of A, "budget"; A's row `partial`), quick open and the search say `partial`, the commands name them in
//      words with no number of a limit; one opened is read.
//   3. a subfolder it may not read (win32): the column says it, the registry keeps its documents (not given up), the folder row above
//      it `partial`; read again once it may: complete, the same ids. A root it may not read: its column says so (not empty).
//   4. a first read that fails (③: the `read` knob throwing for every level): `ready` resolves all the same, the column is pending no
//      more, the search not scanning, quick open not pending, the root said "io"; once it reads, 刷新 reads it whole.
//   5. quick open decides what it lists before taking the best: 60 hidden CSVs that answer better leave the one Markdown file found.
//   6. 全部文件's `more`: a level of more names than it reads says so.
//   7. which folders they are (gapsListed, GET folder/gaps, folder-preview's `unread`: 0.5.5): each kind's first 200 with its count, by a
//      folder denied (win32) and by a disk that answers EACCES, EPERM (a Mac's modes and its privacy), ENOENT and EIO for 3,000 of them;
//      `reveal` of a folder not added shows one its preview named, no other.
//   Old fields stay as they were (folders, documents, pending; results, pending, cut; cut of 全部文件).

const { createFolderRuntime } = await import("../../src/server/folder-runtime.mjs");
const { DEEPEST, GAPS_LISTED, coverageOf, gapsListed, previewFolder, readLevel, scanFolder } = await import("../../src/server/folder-scan.mjs");
const { newFolderId } = await import("../../src/core/ids.mjs");
const { projectRoot } = await import("../../src/shared/paths.mjs");
const { gapsSaid, previewSaid } = await import("../../src/cli/folder.mjs");
const { createRequestCheck } = await import("../../src/server/request-check.mjs");
const { createWorkspaceService } = await import("../../src/workbench/service.mjs");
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

  // ---------- 2. more than 20,000 folders: every one read; folders without end: what was not read said ----------
  {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "gallery-coverage-az-"));
    temps.push(root);
    await put(root, { "A/first.md": "# first\n", "Z/last.md": "# last\n" });
    const started = Date.now();
    const names = Array.from({ length: 20_500 }, (_, at) => `d${String(at).padStart(5, "0")}`);
    for (let at = 0; at < names.length; at += 500) await Promise.all(names.slice(at, at + 500).map((name) => fs.mkdir(path.join(root, "A", name))));
    const making = Date.now() - started;
    const whole = await scanFolder(root, { settings });
    assert.deepEqual([whole.complete, whole.cut, whole.dirs.length, [...whole.docs.keys()].sort()], [true, false, names.length + 2, ["A/first.md", "Z/last.md"]], "a scan: every folder read, both found");

    const at = await openFolder({ root });
    closers.push(at);
    const level = await tree(at);
    assert.deepEqual(level.coverage, { state: "complete" }, "the column: nothing to say");
    assert.ok(Array.isArray(level.folders) && Array.isArray(level.documents) && !("pending" in level), "the old fields as they were");
    assert.deepEqual(level.folders.map((folder) => [folder.name, folder.partial]), [["A", undefined], ["Z", undefined]], "A and Z, both whole");
    assert.deepEqual((await tree(at, "A")).coverage, { state: "complete" });
    const entries = (await at.get("/__gallery/folder/entries?dir=")).body;
    assert.equal(entries.more, undefined, "a level read whole: no `more`");
    assert.deepEqual([(await at.runtime.search("first")).partial, (await at.runtime.names("last")).partial, (await at.runtime.names("last")).results.length], [undefined, undefined, 1], "the search and quick open: not partial");

    // The commands (their own data folder): exact.
    const data = path.join(root, "..", `${path.basename(root)}-data`);
    temps.push(data);
    const env = { ...process.env, GALLERY_DATA_DIR: data, GALLERY_DEFAULT_WORKSPACE: path.join(data, "ws"), GALLERY_ASSETS_DIR: path.join(data, "assets"), GALLERY_NO_BROWSER: "1", GALLERY_NO_UPDATE_CHECK: "1", GALLERY_NO_PACKS: "1", GALLERY_LANGUAGE: "zh" };
    const gallery = async (...args) => (await promisify(execFile)(process.execPath, [path.join(projectRoot, "src", "cli", "bin.mjs"), ...args], { env, cwd: root, maxBuffer: 1 << 24 })).stdout;
    const added = await gallery("folder", "add", root);
    assert.match(added, /添加了本地文件夹/, added);
    const id = /（(fp-[a-z2-7]{26})）/.exec(added)[1];
    const listed = JSON.parse(await gallery("folder", "list", "--json")).folders.find((folder) => folder.id === id);
    assert.deepEqual([listed.documents, listed.cut, listed.coverage], [2, undefined, { state: "complete" }], "folder list --json");
    assert.ok(!(await gallery("folder", "list")).includes("没读到"), "folder list's words: nothing missing");
    const json = JSON.parse(await gallery("list", "--folder", id, "--json")).folders[0];
    assert.deepEqual([json.total, json.totalExact, json.coverage], [2, true, { state: "complete" }], "gallery list --json: exact");
    console.log(`folder-coverage: ${names.length} folders made in ${making} ms`);
    await at.close();
    closers.splice(closers.indexOf(at), 1);

    // Folders without end: as many as the runtime's budget read.
    const some = path.join(DATA, "coverage-endless");
    await put(some, { "A/first.md": "# first\n", "Z/last.md": "# last\n", ...Object.fromEntries(Array.from({ length: 6 }, (_, each) => [`A/d${each}/x.md`, "# x\n"])) });
    const few = await openFolder({ root: some, budget: 8 }); // the root, A, Z and five of A's
    closers.push(few);
    const missing = { path: "A/d5", reason: "budget" };
    const says = { state: "partial", cut: true, count: 1, reasons: { budget: 1 }, gaps: [missing] };
    const first = await tree(few);
    assert.deepEqual([first.coverage, first.folders.map((folder) => [folder.name, folder.partial])], [says, [["A", true], ["Z", undefined]]], "the first level's answer");
    const inA = await tree(few, "A");
    assert.deepEqual([inA.coverage, inA.folders.map((folder) => folder.path).includes("A/d5")], [says, true], "A's own says it, the folder not read a row like any other (0.5.4)");
    assert.deepEqual(few.runtime.coverage("Z"), { state: "complete" });
    const found = await few.runtime.search("first");
    assert.deepEqual([found.partial, found.scanning, typeof found.pending], [true, undefined, "number"], "the search: partial, scanning no more");
    const named = await few.runtime.names("first");
    assert.deepEqual([named.partial, named.pending, named.cut], [true, false, false], "quick open: partial, its old fields as they were");
    assert.deepEqual((await tree(few, "A/d5")).documents.map((doc) => doc.name), ["x.md"], "opened: read");
    // …and one past DEEPEST levels, by a scan as well (the disk's own, whatever its path's length: win32's long paths).
    const deep = path.join(DATA, "coverage-deep");
    const down = Array.from({ length: DEEPEST + 3 }, () => "a");
    await fs.mkdir(path.join(deep, ...down), { recursive: true });
    await fs.writeFile(path.join(deep, ...down.slice(0, DEEPEST), "in.md"), "# in\n");
    await fs.writeFile(path.join(deep, ...down, "out.md"), "# out\n");
    const scan = await scanFolder(deep, { settings });
    const past = down.slice(0, DEEPEST + 1).join("/");
    assert.deepEqual([[...scan.docs.keys()], scan.gaps, scan.cut], [[`${down.slice(0, DEEPEST).join("/")}/in.md`], [{ path: past, reason: "budget" }], true], "read DEEPEST levels down, the next one said");
    assert.match(gapsSaid(coverageOf(scan.gaps)), /^1 个文件夹没有读（文件夹套得太深，或者太多）：/, "the commands' words");
    assert.match(previewSaid(await previewFolder(deep, settings, { heads: true, most: 60_000 })), /1 个文件夹没有读（文件夹套得太深，或者太多）：.*这些没有数进去/, "gallery folder add's");
    await few.close();
    closers.splice(closers.indexOf(few), 1);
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
    assert.deepEqual((await at.get("/__gallery/folder/gaps")).body, { ok: true, unread: { denied: { count: 1, gaps: [{ path: "work/private", reason: "denied" }] } } }, "and which it is");
    assert.deepEqual((await previewFolder(at.root, settings, { most: 60_000 })).unread, { denied: { count: 1, gaps: [{ path: "work/private", reason: "denied" }] } }, "the card's preview too");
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

  // ---------- 7. which folders were not read ----------
  {
    assert.deepEqual(gapsListed([]), {});
    assert.deepEqual(gapsListed([{ path: "", reason: "denied" }, { path: "deep", reason: "budget" }]), {}, "the root is said as such, a folder without end not at all");
    // A disk that answers as a Mac does: EACCES of a folder with no rights in its mode, EPERM of one its privacy settings keep.
    const files = { "a.md": "a\n" };
    const names = Array.from({ length: 3_000 }, (_, at) => `t${at % 30}/锁-${String(at).padStart(4, "0")}`);
    const root = path.join(DATA, "coverage-modes");
    await put(root, files);
    for (const name of names) await fs.mkdir(path.join(root, ...name.split("/")), { recursive: true });
    const codes = ["EACCES", "EPERM", "EACCES", "ENOENT", "EIO"];
    const { readdir } = fs;
    let failing = true;
    fs.readdir = async (target, ...rest) => {
      const code = failing && String(target).startsWith(root) && String(target).includes("锁-") ? codes[Number(String(target).slice(-4)) % 5] : null;
      if (code) throw Object.assign(new Error(`${code}: scandir`), { code });
      return readdir(target, ...rest);
    };
    const at = await runtimeOf(root);
    await at.runtime.ready;
    const coverage = (await tree(at)).coverage;
    assert.deepEqual([coverage.count, coverage.reasons, coverage.gaps.length], [3_000, { denied: 1_800, changed: 600, io: 600 }, 20], "the level names twenty of them");
    const { unread } = (await at.get("/__gallery/folder/gaps")).body;
    assert.deepEqual([unread.denied.count, unread.denied.gaps.length, unread.other.count, unread.other.gaps.length], [1_800, GAPS_LISTED, 1_200, GAPS_LISTED], "each kind counted whole, its first 200 named");
    assert.ok(unread.denied.gaps.every((gap) => gap.reason === "denied"));
    assert.deepEqual([...new Set(unread.other.gaps.map((gap) => gap.reason))].sort(), ["changed", "io"], "and why, where they differ");
    failing = false;
    await at.runtime.refresh();
    assert.deepEqual((await at.get("/__gallery/folder/gaps")).body.unread, {}, "read again: none");
    fs.readdir = readdir;
  }

  // …and shown in the file manager from the card, before the folder is added: one its preview named alone.
  {
    const temp = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "gallery-coverage-"))); // (none in the data folder may be added)
    temps.push(temp);
    const root = path.join(temp, "shown");
    await put(root, { "a.md": "a\n", "锁/b.md": "b\n", "open/c.md": "c\n" });
    const service = createWorkspaceService({
      edits: createRequestCheck({ token: "t" }),
      folders: { preview: async () => ({ documents: 1, unread: gapsListed([{ path: "锁", reason: "denied" }, { path: "gone", reason: "changed" }]) }), pick: async () => ({ ok: false, reason: "none" }), defaultFolder: () => null },
    });
    const server = http.createServer((request, response) => service.handle(request, response, request.url.split("/").at(-1)));
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    closers.push({ close: async () => { server.closeAllConnections(); server.close(); } });
    const origin = `http://127.0.0.1:${server.address().port}`;
    const post = (route, body) => fetch(`${origin}/__gallery/workspace/${route}`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", "X-Gallery-Token": "t" }, body: JSON.stringify(body) }).then(async (response) => ({ status: response.status, body: await response.json() }));
    assert.equal((await post("reveal", { preview: root, path: "锁" })).status, 404, "nothing of a folder not previewed");
    const seen = (await post("folder-preview", { path: root })).body;
    assert.deepEqual([seen.root, seen.unread.denied.gaps], [root, [{ path: "锁", reason: "denied" }]]);
    const shown = await post("reveal", { preview: root, path: "锁" });
    assert.deepEqual([shown.status, shown.body.path], [200, path.join(root, "锁")], "the one it named (nothing is started here: GALLERY_NO_SYSTEM_OPEN)");
    for (const other of ["open", "", "..", "锁/b.md", "gone"]) assert.equal((await post("reveal", { preview: root, path: other })).status, 404, `not ${other || "the root"}`);
    assert.equal((await post("reveal", { preview: path.dirname(root), path: "锁" })).status, 404);
    for (let at = 0; at < 8; at++) { await put(`${root}-${at}`, { "a.md": "a\n" }); await post("folder-preview", { path: `${root}-${at}` }); }
    assert.equal((await post("reveal", { preview: root, path: "锁" })).status, 404, "the last eight previews are kept");
  }
} finally {
  for (const target of denied) try { allow(target); } catch {}
  for (const closer of closers) await closer.close().catch(() => {});
  for (const temp of temps) await fs.rm(temp, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
}
console.log("folder-coverage: ok");
