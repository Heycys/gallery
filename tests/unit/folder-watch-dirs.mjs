import { TOKEN, until } from "./folder-env.mjs";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import nodeFs from "node:fs";
import fs from "node:fs/promises";
import http from "node:http";
import { syncBuiltinESMExports } from "node:module";
import path from "node:path";

// 0.5.2, ③ of the file tree's plan, "Linux" (docs/folders.md "Watching"): a folder watched one folder at a time (Linux's way: forced here,
// `platform: "linux"`, on Windows, where a watch of one folder works as well) walks nothing of its own: the root watched as it starts, a
// folder as it is about to be read, one gone or renamed away let go; out of watches (ENOSPC) or a watch failing, it is degraded: the
// levels a reader has open kept, looked at again every so often, never the whole folder read again.
//   1. The watcher alone (a watch of the tests' own, by path): the root alone as it starts; addDirs, a name passed over not watched;
//      dropDirs at and below, never the root; its news by path; a watch let go says nothing more; no readdirSync of the folder at all.
//   2. Degraded, the watcher alone: ENOSPC past a few watches, said once; the levels kept alone watched and looked at (on the disk),
//      a name come, changed or gone in one of them told, one in another level never; the levels kept as the runtime says each time; a
//      watch that fails as it runs: its folder there, degraded; gone, news of it alone.
//   3. The runtime, real watches of one folder each: a folder watched as its read starts (one held: those below it not yet), none of a
//      dot folder, node_modules or a .gitignore'd one until 全部文件 lists it; a file written deep listed.
//   4. The runtime, a stand-in for Linux's inotify (a watch follows its folder, not its path): a folder three levels deep renamed, the
//      watches of its old path let go, those of its new one made as it is read again, a file written in it before then listed by
//      that read, one written after heard by the new watch; no readdirSync of the folder meanwhile.
//   5. The runtime degraded (no more watches past three): progress says `watch: "degraded"`, the log once; the levels kept those the
//      column asked and those of the documents whose pages listen; a file put in one heard by the check, one put in another level
//      not; an open document written by another program told its page; the root never read again whole.
//   6. The runtime, a document known from before in a folder its discovery does not read (past its budget): its page's stream has its
//      folder and those above it watched, an Agent's write to it told the page (the review).

const DATA = process.env.GALLERY_DATA_DIR;
const { watchFolder, levelFacts } = await import("../../src/server/folder-watch.mjs");
const { readLevel } = await import("../../src/server/folder-scan.mjs");
const { createFolderRuntime } = await import("../../src/server/folder-runtime.mjs");
const { newFolderId } = await import("../../src/core/ids.mjs");
const quiet = { warn() {}, info() {}, error() {} };
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const put = async (root, files) => {
  for (const [relative, text] of Object.entries(files)) {
    const file = path.join(root, ...relative.split("/"));
    await fs.mkdir(path.dirname(file), { recursive: true });
    if (text !== null) await fs.writeFile(file, text);
  }
};
const posix = (root, file) => path.relative(root, file).split(path.sep).join("/");

// A folder's runtime of the tests' (`files` put first), watched (`watching`: the watcher's options), behind a server of its own; its
// first read not waited for.
async function runtimeOf(root, { files = {}, logger = quiet, ...options } = {}) {
  await fs.rm(root, { recursive: true, force: true });
  await put(root, files);
  await fs.mkdir(root, { recursive: true });
  const id = `fp-${newFolderId()}`;
  const runtime = createFolderRuntime({ id, root, state: path.join(DATA, "folders", id.slice(3)), data: DATA, watch: true, token: TOKEN, logger, ...options });
  const server = http.createServer((request, response) => runtime.handle(request, response, (error) => { response.statusCode = error ? 500 : 404; response.end(String(error?.stack ?? "")); }));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const answer = async (response) => ({ status: response.status, body: await response.json().catch(() => null) });
  let closed = false;
  return {
    root, runtime, origin,
    get: (route) => fetch(`${origin}${route}`).then(answer),
    idOf: (relative) => runtime.store()?.list().find((doc) => doc.path === relative)?.id ?? null,
    async close() {
      if (closed) return;
      closed = true;
      server.close();
      await runtime.close();
    },
  };
}

// readdirSync counted where it reads a folder at or below `root` (the walk 0.5.1's Linux watcher made at its start and after each rename).
function countReaddirSync(root) {
  const real = nodeFs.readdirSync;
  const counted = { calls: 0 };
  nodeFs.readdirSync = function (target, ...rest) {
    const at = path.resolve(String(target));
    if (at === root || at.startsWith(`${root}${path.sep}`)) counted.calls++;
    return real.call(this, target, ...rest);
  };
  syncBuiltinESMExports();
  counted.restore = () => {
    nodeFs.readdirSync = real;
    syncBuiltinESMExports();
  };
  return counted;
}

// A watch of the tests' own, by path: handles by their path, emit(path, type, name), fail(path, error); `room` watches at most (past it
// ENOSPC: Linux's inotify limit), counted as they are made.
function fakeWatch({ room = Infinity } = {}) {
  const handles = new Map();
  let made = 0;
  return {
    handles,
    watch(target, options, listener) {
      if (made >= room) throw Object.assign(new Error("no space left on device"), { code: "ENOSPC" });
      made++;
      const handle = new EventEmitter();
      handle.listener = listener;
      handle.close = () => {
        if (handles.get(target) === handle) handles.delete(target);
        handle.closed = true;
      };
      handles.set(target, handle);
      return handle;
    },
    emit: (target, type, name) => handles.get(target)?.listener(type, name),
    fail: (target, error) => handles.get(target)?.emit("error", error),
  };
}

// A stand-in for Linux's inotify as node's fs.watch tells it: a watch follows its folder (its inode), not its path; what happens in a
// folder told every watch of it, each by the name in it, whatever path it was made by (a folder renamed: its old watch still tells).
function fakeInotify() {
  const handles = new Set();
  const inodeOf = (target) => nodeFs.statSync(target, { bigint: true }).ino;
  return {
    watch(target, options, listener) {
      const handle = new EventEmitter();
      Object.assign(handle, { ino: inodeOf(target), target, listener });
      handle.close = () => handles.delete(handle);
      handles.add(handle);
      return handle;
    },
    emit(target, type, name) {
      const ino = inodeOf(target);
      for (const handle of [...handles]) if (handle.ino === ino) handle.listener(type, name);
    },
    get targets() { return [...handles].map((handle) => handle.target); },
  };
}

const closers = [];
try {
  // ---------- 1. the watcher alone ----------
  {
    const root = path.join(DATA, "watch-alone");
    await put(root, { "a/b/c/x.md": "x", "d/y.md": "y", "node_modules/m/z.md": "z", ".git/HEAD": "h" });
    const counted = countReaddirSync(root);
    const fake = fakeWatch();
    const heard = [];
    const passed = [];
    const watcher = watchFolder(root, (relative) => heard.push(relative), { platform: "linux", watch: fake.watch, passed: (relative) => passed.push(relative) });
    assert.equal(watcher.mode, "dirs");
    assert.deepEqual(watcher.dirs, [""], "the root alone as it starts: no walk of its own");
    watcher.addDirs(["a", "a/b", "a/b/c", "d", "node_modules", "node_modules/m", ".git", "a/../d", "a\\b"]);
    watcher.addDirs(["a"]); // once
    assert.deepEqual(watcher.dirs.sort(), ["", "a", "a/b", "a/b/c", "d"], "each folder told, never one passed over by name, never a path out of it");
    assert.equal(fake.handles.size, 5, "one watch a folder");
    // Its news by path.
    fake.emit(path.join(root, "a", "b"), "rename", "new.md");
    fake.emit(root, "change", ".claude");
    fake.emit(path.join(root, "a"), "rename", ".gitignore");
    fake.emit(path.join(root, "d"), "change", null);
    fake.emit(root, "change", null);
    assert.deepEqual(heard, ["a/b/new.md", "a/.gitignore", "d", null], "a name in a folder by its path; a .gitignore told; no name: the folder itself, the root's everything");
    assert.deepEqual(passed, [".claude"], "a dot name to `passed` alone");
    // dropDirs: at and below, never the root; a watch let go says nothing more.
    const stale = fake.handles.get(path.join(root, "a", "b", "c"));
    watcher.dropDirs(["a/b", ""]);
    assert.deepEqual(watcher.dirs.sort(), ["", "a", "d"]);
    heard.length = 0;
    stale.listener("rename", "late.md");
    assert.deepEqual(heard, [], "a watch let go: nothing more of it");
    watcher.close();
    assert.equal(fake.handles.size, 0, "none after close");
    watcher.addDirs(["a"]);
    assert.equal(fake.handles.size, 0, "none made after close");
    assert.equal(counted.calls, 0, "no readdirSync of the folder at all");
    counted.restore();
  }

  // ---------- 2. degraded, the watcher alone ----------
  {
    const root = path.join(DATA, "watch-degraded");
    await put(root, { "a/1.md": "1", "b/2.md": "2", "c/3.md": "3", "d/4.md": "4" });
    const fake = fakeWatch({ room: 3 });
    const heard = [];
    const looked = [];
    const why = [];
    let keep = ["b"];
    const watcher = watchFolder(root, (relative) => heard.push(relative), { platform: "linux", watch: fake.watch, keep: () => keep, recheckEvery: 60_000, onDegrade: (reason) => why.push(reason), facts: (target) => { looked.push(posix(root, target)); return levelFacts(target); } });
    watcher.addDirs(["a", "b", "c", "d"]); // the root, a, b watched; c: no more
    assert.equal(watcher.mode, "degraded");
    assert.deepEqual(why, ["ENOSPC"], "said once");
    assert.deepEqual(watcher.dirs.sort(), ["", "b"], "the levels kept alone watched (the root's and b's kept, a's let go)");
    await watcher.recheck(); // (the first look, as degraded: what they hold, compared with next time)
    looked.length = 0;
    await fs.writeFile(path.join(root, "b", "new.md"), "new");
    await fs.writeFile(path.join(root, "b", "2.md"), "2, longer now");
    await fs.writeFile(path.join(root, "c", "other.md"), "not kept");
    await watcher.recheck();
    assert.deepEqual(looked.sort(), ["", "b"], "only the levels kept looked at");
    assert.deepEqual(heard.sort(), ["b/2.md", "b/new.md"], "a name come, a file changed in a level kept; nothing of c");
    heard.length = 0;
    await fs.rm(path.join(root, "b", "new.md"));
    await watcher.recheck();
    assert.deepEqual(heard, ["b/new.md"], "a name gone");
    // The levels kept as the runtime says each time: c now (no more watches: looked at alone), b let go.
    keep = ["c"];
    heard.length = 0;
    looked.length = 0;
    await watcher.recheck(); // c's first look
    await fs.writeFile(path.join(root, "c", "other.md"), "seen now, and longer");
    await fs.writeFile(path.join(root, "b", "unseen.md"), "b let go");
    await watcher.recheck();
    assert.deepEqual(heard, ["c/other.md"], "the level kept now, never the one let go");
    assert.deepEqual([...new Set(looked)].sort(), ["", "c"]);
    assert.deepEqual(watcher.dirs, [""], "b's watch let go, c's not to be had");
    // A level kept gone: news of it.
    heard.length = 0;
    await fs.rm(path.join(root, "c"), { recursive: true });
    await watcher.recheck();
    assert.deepEqual(heard, ["c"]);
    assert.ok(!heard.includes(null), "never the whole folder");
    watcher.close();
  }
  {
    // A watch that fails as it runs: its folder there, degraded; its folder gone, news of it alone.
    const root = path.join(DATA, "watch-failing");
    await put(root, { "a/1.md": "1", "b/2.md": "2" });
    const fake = fakeWatch();
    const heard = [];
    const why = [];
    const watcher = watchFolder(root, (relative) => heard.push(relative), { platform: "linux", watch: fake.watch, recheckEvery: 60_000, onDegrade: (reason) => why.push(reason) });
    watcher.addDirs(["a", "b"]);
    await fs.rm(path.join(root, "a"), { recursive: true });
    fake.fail(path.join(root, "a"), Object.assign(new Error("gone"), { code: "EPERM" }));
    await until(() => heard.includes("a"), 2000);
    assert.equal(watcher.mode, "dirs", "a folder gone: not degraded");
    assert.deepEqual(watcher.dirs.sort(), ["", "b"]);
    fake.fail(path.join(root, "b"), Object.assign(new Error("queue overflow"), { code: "EIO" }));
    await until(() => watcher.mode === "degraded", 2000);
    assert.deepEqual(why, ["EIO"]);
    assert.deepEqual(watcher.dirs, [""], "degraded: the root kept alone (none other asked)");
    watcher.close();
  }

  // ---------- 3. the runtime, real watches of one folder each ----------
  {
    let release = null;
    const held = new Promise((resolve) => { release = resolve; });
    const at = await runtimeOf(path.join(DATA, "watch-runtime"), {
      files: { "a/1.md": "# 1\n", "a/b/2.md": "# 2\n", "a/b/c/3.md": "# 3\n", "d/4.md": "# 4\n", "node_modules/m/5.md": "# 5\n", ".notes/6.md": "# 6\n", "ignored/7.md": "# 7\n", ".gitignore": "ignored/\n" },
      watching: { platform: "linux" },
      read: async (root, dir, rules, options) => {
        if (dir === "a/b") await held;
        return readLevel(root, dir, rules, options);
      },
    });
    closers.push(at);
    await until(() => at.runtime.watching.dirs.includes("a/b"), 5000);
    assert.equal(at.runtime.watching.mode, "dirs");
    await sleep(100);
    assert.ok(!at.runtime.watching.dirs.includes("a/b/c"), "a folder below one still being read: not watched yet");
    release();
    await at.runtime.ready;
    assert.deepEqual(at.runtime.watching.dirs.sort(), ["", "a", "a/b", "a/b/c", "d"], "each folder read watched as its read started; none of node_modules, a dot folder, a .gitignore'd one");
    // A file written deep: listed (on Linux heard by a/b/c's own watch alone).
    await fs.writeFile(path.join(at.root, "a", "b", "c", "new.md"), "# new\n");
    await until(() => at.idOf("a/b/c/new.md"), 5000);
    // A .gitignore'd folder 全部文件 lists: watched from then on.
    assert.equal((await at.get("/__gallery/folder/entries?dir=ignored")).status, 200);
    assert.ok(at.runtime.watching.dirs.includes("ignored"), "a level 全部文件 lists watched");
    assert.equal((await at.get("/__gallery/folder/entries?dir=.notes")).status, 200);
    assert.ok(!at.runtime.watching.dirs.includes(".notes"), "a dot folder's level: 全部文件's own watch, never the folder's");
    // A folder deleted: its watches let go.
    await fs.rm(path.join(at.root, "d"), { recursive: true, force: true });
    await until(() => !at.runtime.watching.dirs.includes("d"), 5000);
    await at.close();
  }

  // ---------- 4. a folder three levels deep renamed, Linux's way (a watch follows its folder) ----------
  {
    const inotify = fakeInotify();
    const at = await runtimeOf(path.join(DATA, "watch-rename"), { files: { "a/b/c/x.md": "# x\n", "a/b/y.md": "# y\n", "keep.md": "# k\n" }, watching: { platform: "linux", watch: inotify.watch } });
    closers.push(at);
    await at.runtime.ready;
    const x = at.idOf("a/b/c/x.md");
    assert.ok(x);
    assert.deepEqual(at.runtime.watching.dirs.sort(), ["", "a", "a/b", "a/b/c"]);
    const counted = countReaddirSync(at.root);
    try {
      await fs.rename(path.join(at.root, "a"), path.join(at.root, "z"));
      // Written before the batch takes the rename: told by a/b/c's old watch by its old path (none there: nothing), listed by z/b/c's read.
      await fs.writeFile(path.join(at.root, "z", "b", "c", "early.md"), "# early\n");
      inotify.emit(path.join(at.root, "z", "b", "c"), "rename", "early.md");
      inotify.emit(at.root, "rename", "a");
      inotify.emit(at.root, "rename", "z");
      await until(() => at.idOf("z/b/c/x.md") === x, 5000);
      await until(() => at.idOf("z/b/c/early.md"), 5000);
      const dirs = at.runtime.watching.dirs.sort();
      assert.deepEqual(dirs, ["", "z", "z/b", "z/b/c"], `the old path's watches let go, the new one's made as it was read: ${dirs.join(", ")}`);
      assert.ok(inotify.targets.every((target) => !posix(at.root, target).startsWith("a")), "no watch of the old path left");
      // Written after: heard by the new watch alone (Linux tells z/b of nothing written in z/b/c).
      await fs.writeFile(path.join(at.root, "z", "b", "c", "late.md"), "# late\n");
      inotify.emit(path.join(at.root, "z", "b", "c"), "rename", "late.md");
      await until(() => at.idOf("z/b/c/late.md"), 5000);
      assert.equal(counted.calls, 0, "no readdirSync of the folder: the watcher walks nothing of its own");
    } finally {
      counted.restore();
    }
    await at.close();
  }

  // ---------- 5. the runtime degraded ----------
  {
    const warned = [];
    const fake = fakeWatch({ room: 3 });
    const looked = [];
    const files = { "keep.md": "# k\n" };
    for (let n = 0; n < 10; n++) files[`d${n}/doc.md`] = `# ${n}\n`;
    let rootReads = 0;
    const degradedRoot = path.join(DATA, "watch-runtime-degraded");
    const at = await runtimeOf(degradedRoot, {
      files,
      logger: { warn: (text) => warned.push(text), info() {}, error() {} },
      watching: { platform: "linux", watch: fake.watch, recheckEvery: 60_000, facts: (target) => { looked.push(posix(degradedRoot, target)); return levelFacts(target); } },
      read: (root, dir, rules, options) => {
        if (dir === "") rootReads++;
        return readLevel(root, dir, rules, options);
      },
    });
    closers.push(at);
    await at.runtime.ready;
    assert.equal(at.runtime.watching.mode, "degraded");
    assert.deepEqual((await at.get("/__gallery/folder/progress")).body.progress.watch, "degraded", "progress says so");
    assert.equal(warned.filter((text) => text.includes("ENOSPC")).length, 1, "the log once");
    assert.deepEqual(at.runtime.watching.dirs, [""], "the root kept alone (nothing open yet)");
    // A level the column asks, a document whose page listens: kept.
    assert.equal((await at.get("/__gallery/folder/tree?dir=d5")).status, 200);
    const doc8 = at.idOf("d8/doc.md");
    const said = [];
    const listening = await new Promise((resolve, reject) => {
      const request = http.get(`${at.origin}/__gallery/events?slug=${doc8}`, (response) => {
        response.setEncoding("utf8");
        response.on("data", (chunk) => said.push(chunk));
        resolve({ request, response });
      });
      request.on("error", reject);
    });
    await sleep(100);
    await at.runtime.recheck(); // the first look at each level kept now
    looked.length = 0;
    const before = said.join("").match(/data: report \S+/g)?.length ?? 0;
    const reads = rootReads;
    await fs.writeFile(path.join(at.root, "d5", "new.md"), "# new\n");
    await fs.writeFile(path.join(at.root, "d7", "other.md"), "# other\n");
    await fs.writeFile(path.join(at.root, "d8", "doc.md"), "# 8, written by another program\n");
    await at.runtime.recheck();
    assert.deepEqual([...new Set(looked)].sort(), ["", "d5", "d8"], "only the levels kept looked at");
    await until(() => at.idOf("d5/new.md"), 5000);
    await until(() => (said.join("").match(/data: report \S+/g)?.length ?? 0) > before, 5000);
    await sleep(400);
    assert.equal(at.idOf("d7/other.md"), null, "a level not kept: not looked at");
    assert.equal(rootReads, reads, "the folder never read again whole");
    listening.request.destroy();
    await at.close();
  }

  // ---------- 6. an open document in a folder not read (the review) ----------
  {
    // A document known from before (its record kept) in a folder this run's discovery does not read (past its budget: the root alone):
    // its page's stream has its folder and those above it watched, so that an Agent's write to it is told the page.
    const root = path.join(DATA, "watch-open-unread");
    await fs.rm(root, { recursive: true, force: true });
    await put(root, { "top.md": "# top\n", "deep/sub/doc.md": "# doc\n", "deep/other.md": "# other\n" });
    const id = `fp-${newFolderId()}`;
    const make = (options) => createFolderRuntime({ id, root, state: path.join(DATA, "folders", id.slice(3)), data: DATA, watch: true, token: TOKEN, logger: quiet, watching: { platform: "linux" }, ...options });
    const first = make({});
    await first.ready;
    const docId = first.store().list().find((doc) => doc.path === "deep/sub/doc.md")?.id;
    assert.ok(docId);
    await first.close();
    const runtime = make({ budget: 1 });
    const server = http.createServer((request, response) => runtime.handle(request, response, () => { response.statusCode = 404; response.end(); }));
    closers.push({ close: async () => { server.close(); await runtime.close(); } });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    await runtime.ready;
    assert.deepEqual(runtime.watching.dirs, [""], "the root alone read: deep not watched yet");
    const said = [];
    const request = http.get(`http://127.0.0.1:${server.address().port}/__gallery/events?slug=${docId}`, (response) => {
      response.setEncoding("utf8");
      response.on("data", (chunk) => said.push(chunk));
    });
    await until(() => runtime.watching.dirs.includes("deep/sub"), 5000);
    assert.deepEqual(runtime.watching.dirs.sort(), ["", "deep", "deep/sub"], "the open document's folder and those above it watched");
    await sleep(100);
    const before = said.join("").match(/data: report \S+/g)?.length ?? 0;
    await fs.writeFile(path.join(root, "deep", "sub", "doc.md"), "# doc, written by an Agent\n");
    await until(() => (said.join("").match(/data: report \S+/g)?.length ?? 0) > before, 5000);
    request.destroy();
  }
} finally {
  for (const close of closers) await close.close().catch(() => {});
}
console.log("folder-watch-dirs: ok");
