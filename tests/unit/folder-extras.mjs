import { TOKEN, openFolder, until } from "./folder-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";

// 1.3 of the 0.5.2 file tree (docs/folders.md "Other files"): the column's first level says whether 全部文件 lists anything the column
// does not (`extras`: "yes", "no", "unknown"), which the workbench shows as 其他文件 at the foot of the column.
//   1. scanFolder counts the names the column cannot list (`extra`) and gives the folders it read (`dirs`): by the same accounting
//      as 全部文件 lists a level (every name is a document, an extra, or a folder read), a link, a dot name, a build folder, a
//      file of no format and a workspace's folder among the extras; Gallery's own temp file none.
//   2. the root's tree answer: Markdown alone, with a subpage's folder, a folder of pictures (0.5.5: listed): "no"; a file of no format, a
//      folder holding no document or one of attachments alone, a dot file, node_modules, a link, a folder of a Gallery workspace: "yes"; a format the settings hide:
//      "yes" (and "no" again once shown); no other level carries it.
//   3. a read that did not reach every folder (the `budget` knob, ③), nothing found: "unknown"; one found: "yes".
//   4. news of the folder (what its watcher says): an archive added, a folder made, a dot file made (the watcher's names it passes
//      over), a link: "yes", the workbench told (onTree); a file removed again does not take "yes" back, a whole read (refresh)
//      does; Gallery's own temp file is never one.

const { createFolderRuntime } = await import("../../src/server/folder-runtime.mjs");
const { newFolderId } = await import("../../src/core/ids.mjs");
const { readLevel, scanFolder } = await import("../../src/server/folder-scan.mjs");
const { listEntries } = await import("../../src/server/folder-entries.mjs");
const { isWriteTemp } = await import("../../src/server/document-writes.mjs");
const DATA = process.env.GALLERY_DATA_DIR;
const settings = { version: 1, exclude: [], gitignore: true };
const put = async (root, files) => {
  for (const [relative, text] of Object.entries(files)) {
    const file = path.join(root, ...relative.split("/"));
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, text);
  }
};
const closers = [];
const open = async (options) => {
  const told = [];
  const at = await openFolder({ onTree: (ids) => told.push(ids ?? []), ...options });
  closers.push(at);
  return Object.assign(at, { told });
};
const extrasOf = async (at, dir = "") => (await at.get(`/__gallery/folder/tree?dir=${encodeURIComponent(dir)}`)).body;
const said = async (at) => (await extrasOf(at)).extras;
const PNG = "\u0089PNG\r\n";
// A runtime of its own behind a server, not waited for its first read (openFolder waits).
async function runtimeOf(root, options = {}) {
  const id = `fp-${newFolderId()}`;
  const told = [];
  const runtime = createFolderRuntime({ id, root, state: path.join(DATA, "folders", id.slice(3)), data: DATA, watch: false, token: TOKEN, logger: { warn() {}, info() {}, error() {} }, onTree: () => told.push(1), ...options });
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

try {
  // ---------- 1. scanFolder: extra and dirs ----------
  {
    const root = path.join(DATA, "extras-scan");
    await put(root, {
      "a.md": "# a\n",
      "pic.png": PNG,
      ".env": "KEY=1\n",
      "node_modules/x/index.js": "1\n",
      "docs/b.md": "# b\n",
      "assets/p.png": PNG,
      "ws/gallery.json": "{}\n",
      "ws/in.md": "# in\n",
      "package-lock.json": "{}\n",
      ".a.md.1234.1700000000000.abcdef.tmp": "half\n", // Gallery's own write, a moment
    });
    await fs.mkdir(path.join(root, "empty"));
    const read = await scanFolder(root, { settings });
    // .env, node_modules, ws (a workspace's folder), package-lock.json (a lockfile) = 4; the pictures apart (0.5.5: `custom`, p.png's folder read)
    assert.deepEqual([...read.custom], [["pic.png", "image"], ["assets/p.png", "image"]]);
    assert.deepEqual([...read.docs.keys()].sort(), ["a.md", "docs/b.md"]);
    assert.equal(read.extra, 4, `the names 全部文件 lists and the column cannot: ${read.extra}`);
    assert.deepEqual([...read.dirs].sort(), ["assets", "docs", "empty"], "the folders it read: the root is none of them, node_modules and a workspace are passed over");
    // The accounting of the root level: every name 全部文件 lists is a document, a picture, an extra or a folder read (the temp file aside).
    const level = await listEntries(root, "");
    const names = [...level.folders, ...level.files].map((entry) => entry.name).filter((name) => !isWriteTemp(name));
    const rootDocs = [...read.docs.keys()].filter((relative) => !relative.includes("/")).length;
    const rootDirs = read.dirs.filter((relative) => !relative.includes("/")).length;
    const rootExtras = [".env", "node_modules", "ws", "package-lock.json"].length;
    assert.equal(names.length, rootDocs + ["pic.png"].length + rootExtras + rootDirs, "every name listed is a document, a picture, an extra or a folder read");
    assert.equal(isWriteTemp(".a.md.1234.1700000000000.abcdef.tmp"), true);
    assert.equal(isWriteTemp(".env"), false);
    assert.equal(isWriteTemp("a.md.1234.1700000000000.abcdef.tmp"), false, "Gallery's own is a dot name");

    const plain = path.join(DATA, "extras-scan-plain");
    await put(plain, { "a.md": "# a\n", "x/b.md": "# b\n", "x/y/c.md": "# c\n", ".b.md.9.1.abcdef.tmp": "t\n" });
    const none = await scanFolder(plain, { settings });
    assert.deepEqual([none.extra, none.dirs.sort()], [0, ["x", "x/y"]], "Markdown alone, and Gallery's own temp file: no extras");
  }

  // ---------- 2. the root's tree answer ----------
  {
    const alone = await open({ files: { "A.md": "# A\n", "sub/one.md": "# one\n", "sub/deep/two.md": "# two\n" } });
    const root = await extrasOf(alone);
    assert.equal(root.extras, "no", `Markdown alone: ${JSON.stringify(root.extras)}`);
    assert.equal(root.pending, undefined, "read, not pending");
    assert.equal((await extrasOf(alone, "sub")).extras, undefined, "only the first level says it");
    assert.deepEqual(Object.keys(root).filter((key) => ["ok", "dir", "folders", "documents", "coverage", "extras"].includes(key)).sort(), ["coverage", "dir", "documents", "extras", "folders", "ok"], "the old fields as they were, extras beside");

    // A page and its subpages' folder (排查记录's pairs): the folder holds documents the column lists: none of them extra.
    const paired = await open({ files: { "方案.md": "# 方案\n", "方案/细节.md": "# 细节\n", "笔记.md": "# 笔记\n", "笔记/二.md": "# 二\n" } });
    assert.equal(await said(paired), "no", "a page and its folder of subpages: the column draws them as one row, no extras");

    const archive = await open({ files: { "a.md": "# a\n", "pack.zip": "PK" } });
    assert.equal(await said(archive), "yes", "a file of no format: yes");

    const pictures = await open({ files: { "a.md": "# a\n", "pics/x.png": PNG } });
    assert.equal(await said(pictures), "no", "a folder of pictures alone, listed: no");
    const attached = await open({ files: { "a.md": "# a\n", "assets/x.png": PNG } });
    assert.equal(await said(attached), "yes", "one of a document's attachments alone: yes");

    const empty = await open({ files: { "a.md": "# a\n" } });
    assert.equal(await said(empty), "no");
    await fs.mkdir(path.join(empty.root, "blank"));
    await empty.runtime.refresh();
    assert.equal(await said(empty), "yes", "an empty folder 全部文件 lists and the column does not: yes");

    const dotted = await open({ files: { "a.md": "# a\n", ".env": "K=1\n" } });
    assert.equal(await said(dotted), "yes", "a dot file: yes");
    const built = await open({ files: { "a.md": "# a\n", "node_modules/x/i.js": "1\n" } });
    assert.equal(await said(built), "yes", "node_modules (grey in 全部文件): yes");
    const flows = await open({ files: { "a.md": "# a\n", "ws/gallery.json": "{}\n", "ws/in.md": "# in\n" } });
    assert.equal(await said(flows), "yes", "a Gallery workspace's folder (its own column's): yes");

    // A link: a junction on Windows (no right needed), a symbolic link elsewhere; skipped where the system refuses.
    const linked = await open({ files: { "a.md": "# a\n", "real/r.md": "# r\n" } });
    assert.equal(await said(linked), "no");
    const made = await fs.symlink(path.join(linked.root, "real"), path.join(linked.root, "go"), process.platform === "win32" ? "junction" : "dir").then(() => true, () => false);
    if (made) {
      await linked.runtime.refresh();
      assert.equal(await said(linked), "yes", "a link (a file row `link` of 全部文件's): yes");
    }

    // A format the settings hide is no document of the column: 全部文件 lists it, so "yes"; shown again, "no".
    const hidden = await open({ files: { "a.md": "# a\n", "t.csv": "x,y\n1,2\n" } });
    assert.equal(await said(hidden), "no");
    assert.equal((await hidden.post("/__gallery/folder/settings", { hidden: ["csv"] })).status, 200);
    assert.equal(await said(hidden), "yes", "a CSV the settings hide: yes");
    assert.equal((await hidden.post("/__gallery/folder/settings", { hidden: [] })).status, 200);
    assert.equal(await said(hidden), "no", "shown again: no");

    // Gallery's own temp file left in the folder is no other file.
    const own = await open({ files: { "a.md": "# a\n", ".a.md.4242.1700000000000.0a1b2c.tmp": "half\n" } });
    assert.equal(await said(own), "no", "Gallery's own temp file: no");
  }

  // ---------- 3. a read that did not reach every folder ----------
  {
    const files = { "a.md": "# a\n", "b/b.md": "# b\n", "c/c.md": "# c\n", "d/d.md": "# d\n" };
    const cut = await open({ files, budget: 2 }); // the root and one folder read (③: the background's budget)
    const answer = await extrasOf(cut);
    assert.equal(answer.coverage.state, "partial");
    assert.equal(answer.extras, "unknown", `nothing found, folders not read: ${answer.extras}`);
    const found = await open({ files: { ...files, "pack.zip": "PK" }, budget: 2 });
    assert.equal(await said(found), "yes", "one found, whatever was not read: yes");
    // Before its first read is done: unknown (the scan held back), never "no"; once it is: what it found, the workbench told.
    let release;
    const held = new Promise((resolve) => { release = resolve; });
    const root = path.join(DATA, "extras-held");
    await put(root, { "a.md": "# a\n", "pack.zip": "PK" });
    const slow = await runtimeOf(root, { read: async (...asked) => { await held; return readLevel(...asked); } });
    const early = (await slow.get("/__gallery/folder/tree?dir=")).body;
    assert.deepEqual([early.pending, early.extras], [true, "unknown"], "the first read on its way: unknown");
    release();
    await slow.runtime.ready;
    const after = (await slow.get("/__gallery/folder/tree?dir=")).body;
    assert.deepEqual([after.pending, after.extras], [undefined, "yes"], "read: yes");
    assert.ok(slow.told.length > 0, "the workbench told the folder changed");
  }

  // ---------- 4. news of the folder ----------
  {
    const at = await open({ files: { "a.md": "# a\n", "sub/b.md": "# b\n" } });
    assert.equal(await said(at), "no");
    const before = at.told.length;
    await at.write("pack.zip", "PK"); // an archive made by another program
    assert.equal(await said(at), "yes", "an archive added: yes");
    assert.ok(at.told.length > before, "the workbench told the folder changed");
    await fs.rm(path.join(at.root, "pack.zip"));
    await at.runtime.noticed(["pack.zip"]);
    assert.equal(await said(at), "yes", "the archive gone: yes stays until the next whole read");
    await at.runtime.refresh();
    assert.equal(await said(at), "no", "a whole read: no again");

    // A folder made (empty), then a document put in it: the folder is the column's then.
    await fs.mkdir(path.join(at.root, "fresh"));
    await at.runtime.noticed(["fresh"]);
    assert.equal(await said(at), "yes", "an empty folder made: yes");
    await at.write("fresh/c.md", "# c\n");
    assert.equal(await said(at), "no", "a document in it: the column lists its folder: no");

    // A dot name, which the watcher leaves to 全部文件 (`passed`), found by the runtime as it looks where it says.
    const watched = await open({ files: { "a.md": "# a\n" }, watch: true });
    assert.equal(await said(watched), "no");
    const beforeDot = watched.told.length;
    await fs.writeFile(path.join(watched.root, ".note"), "x\n");
    await until(async () => (await said(watched)) === "yes", 8000);
    assert.ok(watched.told.length > beforeDot, "the watcher's dot name: the workbench told");

    // Gallery's own write leaves a temp file a moment: never taken for another file.
    const quiet = await open({ files: { "a.md": "# a\n" }, watch: true });
    assert.equal(await said(quiet), "no");
    await fs.writeFile(path.join(quiet.root, ".a.md.4242.1700000000000.0a1b2c.tmp"), "half\n");
    await new Promise((resolve) => setTimeout(resolve, 700));
    assert.equal(await said(quiet), "no", "its own temp file: no");
  }
  console.log("folder-extras: ok");
} finally {
  for (const each of closers.reverse()) await each.close().catch(() => {});
}
