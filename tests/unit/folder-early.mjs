import { TOKEN, until } from "./folder-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";

// C1 of the workbench plan (docs/folders.md "Scanning"): a folder's runtime opened apart from its first full read.
//   1. scanFolder: an AbortSignal stops it between two folders (`cancelled`, "" among `partial`); it gives the server its turn while it reads.
//   2. the registry's `heard`: a record whose own path holds its file no more may leave it though `partial` covers the folder.
//   3. the runtime with its first read held back (the `read` knob: every level's read, ③): `opened` before `ready`; a page of a document the registry knows, a
//      level of the column (`pending`, the registry's documents), a known path located, a path no record knows located (taken in by
//      itself: a file renamed while Gallery was not running keeps its id), the search (`scanning`, pending one at least), quick open
//      (`pending`), the cards' questions and a to-do of one (0.5.4) answered meanwhile; a rename, the settings' change wait for the read; once it is done the workbench is told
//      (onTree), the levels are no longer pending, every id the same, nothing missing.
//   4. a file renamed while the read is on its way (its levels read, their answers held: the discovery drops the stale one and reads
//      it again, ③): its id kept, followed once the read is done.
//   5. the search reads no document of a format the settings hide (the index's reads), and reads them once they are shown again.
//   6. close() while the first read is held: it stops at once, nothing of the read taken in, nothing thrown.
//   Of the review (C1's): in 3, the page of a document renamed while Gallery was not running, asked before the read, waits for it (never
//   its old path's 404), 全部文件's folders holding the registry's documents are `listed` meanwhile and its levels read again once the read
//   is done (onEntries); 7. a file of a hidden format the watcher tells of, once the search's index started: its read ends.

const { createFolderRuntime, TREE_WAIT } = await import("../../src/server/folder-runtime.mjs");
const { readLevel, scanFolder } = await import("../../src/server/folder-scan.mjs");
const { newFolderId } = await import("../../src/core/ids.mjs");
const { contentEvidence, createFileRegistry, evidenceAt } = await import("../../src/server/file-registry.mjs");
const DATA = process.env.GALLERY_DATA_DIR;
const quiet = { warn() {}, info() {}, error() {} };
const put = async (root, files) => {
  for (const [relative, text] of Object.entries(files)) {
    const file = path.join(root, ...relative.split("/"));
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, text);
  }
};
const settled = async (promise, ms) => Promise.race([promise.then(() => true, () => true), new Promise((resolve) => setTimeout(() => resolve(false), ms))]);
let made = 0;

// A runtime of folder `root` (id `id`) behind a server of its own, its first full read held at `gate` (③: each level's read; `after`:
// each level read first, its answer held; else the read itself held).
async function runtimeOf(root, id, { gate = null, after = false, ...options } = {}) {
  const told = [];
  const entriesTold = [];
  const read = gate ? async (folder, dir, rules, asked = {}) => {
    // held at the gate, or until the runtime's close stops its read (its signal), as GALLERY_TEST_SCAN_HOLD's
    const stopped = new Promise((resolve) => asked.signal?.addEventListener("abort", resolve, { once: true }));
    if (!after) await Promise.race([gate, stopped]);
    const level = await readLevel(folder, dir, rules, asked);
    if (after) await Promise.race([gate, stopped]);
    return level;
  } : readLevel;
  const runtime = createFolderRuntime({ id, root, state: path.join(DATA, "folders", id.slice(3)), data: DATA, watch: false, token: TOKEN, logger: quiet, onTree: (ids) => told.push(ids ?? []), onEntries: (dirs) => entriesTold.push(dirs ?? null), read, ...options });
  const server = http.createServer((request, response) => runtime.handle(request, response, (error) => { response.statusCode = error ? 500 : 404; response.end(String(error?.stack ?? "")); }));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const answer = async (response) => ({ status: response.status, body: await response.json().catch(() => null) });
  return {
    runtime, told, entriesTold, origin,
    get: (route) => fetch(`${origin}${route}`).then(answer),
    post: (route, body) => fetch(`${origin}${route}`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", "X-Gallery-Token": TOKEN }, body: JSON.stringify(body) }).then(answer),
    page: (docId) => fetch(`${origin}/generated/${docId}.html`).then(async (response) => ({ status: response.status, text: await response.text() })),
    idOf: (relative) => runtime.store().list({ explicit: true }).find((doc) => doc.path === relative)?.id ?? null,
    async close() { server.close(); await runtime.close(); },
  };
}
function holder() {
  let open;
  const gate = new Promise((resolve) => { open = resolve; });
  return { gate, open };
}

const closers = [];
try {
  // ---------- 1. scanFolder: cancelled, its turn given ----------
  {
    const root = path.join(DATA, "early-scan");
    const files = {};
    for (let at = 0; at < 60; at++) files[`d${at}/n${at}.md`] = `# ${at}\n`;
    await put(root, files);
    const whole = await scanFolder(root, {});
    assert.equal(whole.docs.size, 60, "every document read");
    assert.equal(whole.cancelled, undefined, "a read not stopped says nothing of it");
    const stop = new AbortController();
    stop.abort();
    const none = await scanFolder(root, { signal: stop.signal });
    assert.equal(none.cancelled, true, "a read stopped says so");
    assert.ok(none.partial.includes(""), "a stopped read gives nothing up (the whole folder partial)");
    assert.equal(none.complete, false);
    // Stopped halfway: what it read before the stop, the rest not.
    let asked = 0;
    const counting = await scanFolder(root, { signal: { get aborted() { asked += 1; return asked > 120; } } });
    assert.equal(counting.cancelled, true, "stopped between two folders");
    assert.ok(counting.docs.size > 0 && counting.docs.size < 60, `some read before the stop (${counting.docs.size})`);
  }

  // ---------- 2. the registry's heard ----------
  {
    const root = path.join(DATA, "heard-root");
    const data = path.join(DATA, "heard-data");
    await put(root, { "a.md": "# A\n", "keep.md": "# Keep\n", "inner/c.md": "# C\n" });
    const folderId = newFolderId().slice(3);
    const registry = createFileRegistry({ data, rootOf: () => root, logger: quiet });
    await registry.load();
    const at = (relative) => path.join(root, ...relative.split("/"));
    const options = (rest) => ({ statOf: (relative) => evidenceAt(at(relative)), readOf: async (relative) => contentEvidence(await fs.readFile(at(relative)), relative), ...rest });
    await registry.reconcile(folderId, new Map([["a.md", "markdown"], ["keep.md", "markdown"], ["inner/c.md", "markdown"]]), options({}));
    const a = registry.at(folderId, "a.md").fileId;
    const c = registry.at(folderId, "inner/c.md").fileId;
    await fs.rename(at("a.md"), at("b.md"));
    await fs.rename(at("inner/c.md"), at("d.md"));
    // One path taken in with the whole folder partial: without heard the record of its inode may not leave its path.
    let done = await registry.reconcile(folderId, new Map([["d.md", "markdown"]]), options({ touched: new Set(["d.md"]), partial: [""] }));
    assert.equal(registry.get(c).relativePath, "inner/c.md", "partial: the record kept where it was");
    assert.equal(done.made.includes("d.md"), true, "so the path a new record");
    assert.equal(registry.get(c).state, "present");
    // With heard: the record follows its inode, nothing else given up.
    done = await registry.reconcile(folderId, new Map([["b.md", "markdown"]]), options({ touched: new Set(["b.md"]), partial: [""], heard: new Set(["a.md"]) }));
    assert.equal(registry.at(folderId, "b.md")?.fileId, a, "heard: the record moved to its inode's new path, its id kept");
    assert.ok(done.moved.some((move) => move.fileId === a && move.from === "a.md" && move.to === "b.md"), JSON.stringify(done.moved));
    assert.equal(registry.at(folderId, "keep.md")?.state, "present", "a record not heard kept by the partial");
    await registry.flush?.();
  }

  // ---------- 3. the runtime with its first read held back ----------
  const root = path.join(DATA, "folders-of-tests", `early-${++made}`);
  const id = `fp-${newFolderId()}`;
  const files = { "README.md": "# 说明\n\n开头的话。\n", "docs/guide.md": "# 指南\n\n找得到的词：蓝莓。\n\n- [ ] 摘蓝莓\n", "docs/old-name.md": "# 改名\n\n改名前的字。\n", "data/table.csv": "名字,数\n甲,1\n" };
  for (let at = 0; at < 40; at++) files[`src/mod-${at}/note-${at}.md`] = `# 笔记 ${at}\n\n第 ${at} 篇。\n`;
  await put(root, files);
  let ids;
  {
    // Its first run: read whole (no gate), every file registered.
    const first = await runtimeOf(root, id);
    await first.runtime.ready;
    ids = Object.fromEntries(Object.keys(files).map((relative) => [relative, first.idOf(relative)]));
    assert.ok(Object.values(ids).every(Boolean), "every file registered by the first run");
    await first.close();
  }
  // While Gallery is not running: a file renamed (its inode the same), another made.
  await fs.rename(path.join(root, "docs", "old-name.md"), path.join(root, "docs", "new-name.md"));
  await put(root, { "later/fresh.md": "# 新的\n\n刚写的。\n" });
  {
    const { gate, open } = holder();
    const at = await runtimeOf(root, id, { gate });
    closers.push(at);
    await at.runtime.opened;
    assert.equal(at.runtime.scanned, false, "opened before the first full read is done");
    assert.equal(await settled(at.runtime.ready, 50), false, "ready waits for the read");
    // A page of a document the registry knows: served now.
    const page = await at.page(ids["docs/guide.md"]);
    assert.equal(page.status, 200, "a known document's page served before the read");
    assert.ok(page.text.includes("蓝莓"), "its words");
    // A level of the column: the registry's as it stands, `pending`, after TREE_WAIT at most.
    let started = Date.now();
    const level = await at.get("/__gallery/folder/tree?dir=");
    assert.ok(Date.now() - started < TREE_WAIT + 1500, `a level answered without the read (${Date.now() - started} ms)`);
    assert.equal(level.status, 200);
    assert.equal(level.body.pending, true, "pending: more to find");
    assert.ok(level.body.documents.some((doc) => doc.id === ids["README.md"]), "the registry's documents listed");
    assert.ok(level.body.folders.some((folder) => folder.path === "docs") && level.body.folders.some((folder) => folder.path === "src"), "the registry's folders listed");
    const docsLevel = await at.get("/__gallery/folder/tree?dir=docs");
    assert.equal(docsLevel.body.pending, true);
    // The document renamed while Gallery was not running: its page asked by its id before the read (a tab restored, a favorite) waits
    // for the read, never served from the path its record still says (a 404's JSON in the frame, never shown again: C1's review).
    const stalePage = at.page(ids["docs/old-name.md"]);
    assert.equal(await settled(stalePage, 300), false, "a known document's page whose file is not at its path waits for the read");
    // 全部文件 meanwhile: the folders holding the registry's documents listed (their rows' menus the column's), as the column's level.
    const entries = await at.get("/__gallery/folder/entries?dir=");
    assert.equal(entries.status, 200);
    const entryFolder = (relative) => entries.body.folders.find((folder) => folder.path === relative);
    assert.equal(entryFolder("docs")?.listed, true, `全部文件's docs listed before the read: ${JSON.stringify(entries.body.folders)}`);
    assert.equal(entryFolder("src")?.listed, true, "全部文件's src listed before the read");
    assert.equal(entryFolder("later")?.listed, undefined, "a folder the registry has no document of yet not listed before the read");
    // The home page's cards (0.5.4): answered by what the registry has, a file no longer at its path in none, a to-do of one checked.
    const cards = (kind) => at.get(`/__gallery/workspace/query?kind=${kind}&options=%7B%7D`);
    const stats = await cards("stats");
    assert.deepEqual([stats.status, stats.body.data.documents, stats.body.data.todos], [200, 42, { done: 0, total: 1 }], "the statistics before the read");
    assert.equal((await cards("recent")).body.data.length, 10);
    const [todo] = (await cards("todos")).body.data;
    assert.deepEqual([todo.slug, todo.text], [ids["docs/guide.md"], "摘蓝莓"]);
    assert.equal((await at.runtime.setTodos(todo.slug, [{ ref: todo.ref, done: true }]))[0], 200, "checked before the read");
    assert.ok((await fs.readFile(path.join(root, "docs", "guide.md"), "utf8")).includes("- [x] 摘蓝莓"));
    // A known path located now.
    const known = await at.post("/__gallery/folder/locate", { path: "docs/guide.md" });
    assert.equal(known.status, 200);
    assert.equal(known.body.doc.id, ids["docs/guide.md"]);
    // The renamed file located by its new path: taken in by itself, its id the one it had (its record followed by its inode).
    const renamed = await at.post("/__gallery/folder/locate", { path: "docs/new-name.md" });
    assert.equal(renamed.status, 200, JSON.stringify(renamed.body));
    assert.equal(renamed.body.doc.id, ids["docs/old-name.md"], "a file renamed while Gallery was not running keeps its id");
    assert.equal(at.runtime.store().recordOf(ids["docs/old-name.md"]).path, "docs/new-name.md");
    assert.ok(at.told.some((each) => each.includes(ids["docs/old-name.md"])), "the workbench told it moved");
    // A new file located: a record of its own, before the read.
    const fresh = await at.post("/__gallery/folder/locate", { path: "later/fresh.md" });
    assert.equal(fresh.status, 200);
    const freshId = fresh.body.doc.id;
    assert.ok(freshId && !Object.values(ids).includes(freshId), "a new file a new record");
    assert.equal((await at.page(freshId)).status, 200, "its page served before the read");
    // A path passed over (node_modules: opened by its path, A3) waits for the read; so does a rename.
    await put(root, { "node_modules/pkg/README.md": "# 包\n" });
    const passed = at.post("/__gallery/folder/locate", { path: "node_modules/pkg/README.md" });
    const renaming = at.post("/__gallery/folder/rename", { slug: ids["README.md"], name: "说明.md" });
    // The search: what the index has of the registry's documents, `scanning`, pending one at least.
    const searched = await at.runtime.search("蓝莓");
    assert.equal(searched.scanning, true, "the search says the read is on its way");
    assert.ok(searched.pending >= 1, "pending while the read is on its way");
    // Quick open: the registry's names, `pending`.
    const named = await at.runtime.names("guide");
    assert.equal(named.pending, true, "quick open pending while the read is on its way");
    assert.ok(named.results.some((result) => result.path === "docs/guide.md"));
    assert.equal(await settled(passed, 300), false, "a passed-over path waits for the read");
    assert.equal(await settled(renaming, 50), false, "a rename waits for the read");
    assert.equal(at.runtime.stillReading(), true);
    // The read let go: done, the workbench told, every id as it was.
    const toldBefore = at.told.length;
    open();
    await at.runtime.ready;
    assert.equal(at.runtime.scanned, true);
    assert.equal(at.runtime.stillReading(), false);
    assert.ok(at.told.length > toldBefore, "the workbench told once the read is done");
    assert.ok(at.entriesTold.includes(null), `全部文件's levels read again once the read is done: ${JSON.stringify(at.entriesTold)}`);
    const lateEntries = await at.get("/__gallery/folder/entries?dir=");
    assert.equal(lateEntries.body.folders.find((folder) => folder.path === "later")?.listed, true, "全部文件's later listed once the read is done");
    const renamedPage = await stalePage;
    assert.equal(renamedPage.status, 200, `the renamed document's page served once the read is done: ${renamedPage.text.slice(0, 120)}`);
    assert.ok(renamedPage.text.includes("改名前的字"), "its words, from its new path");
    assert.equal((await passed).status, 200, "the passed-over path located once the read is done");
    assert.equal((await renaming).status, 200, "the rename done once the read is");
    const whole = await at.get("/__gallery/folder/tree?dir=");
    assert.equal(whole.body.pending, undefined, "a level of the folder read whole: not pending");
    assert.deepEqual([(await cards("stats")).body.data.documents, (await cards("stats")).body.data.todos], [44, { done: 1, total: 1 }], "the statistics once the read is done: what was renamed and made meanwhile in them");
    assert.equal(at.runtime.store().recordOf(ids["docs/old-name.md"]).path, "docs/new-name.md", "the renamed file's record where it is");
    assert.equal(at.idOf("later/fresh.md"), freshId, "the file taken in early keeps its id");
    for (const [relative, docId] of Object.entries(ids)) {
      if (relative === "docs/old-name.md" || relative === "README.md") continue;
      assert.equal(at.idOf(relative), docId, `${relative}: its id kept`);
    }
    const missing = at.runtime.store().registry.records(at.runtime.store().folderId).filter((record) => record.state !== "present");
    assert.deepEqual(missing.map((record) => record.relativePath), [], "nothing missing");
    const after = await at.runtime.search("蓝莓");
    assert.equal(after.scanning, undefined, "no longer scanning");
    assert.equal((await at.runtime.names("guide")).pending, false);
    await at.close();
    closers.pop();
  }

  // ---------- 4. renamed while the read is on its way ----------
  {
    const { gate, open } = holder();
    const at = await runtimeOf(root, id, { gate, after: true });
    closers.push(at);
    await at.runtime.opened;
    const moving = ids["docs/guide.md"];
    // The page open before the rename.
    assert.equal((await at.page(moving)).status, 200);
    // The walk has read the folder (its taking in held): the file renamed now, the watcher's news of it (noticed) taken after the read.
    await until(async () => at.runtime.stillReading() && true, 2000);
    await new Promise((resolve) => setTimeout(resolve, 100));
    await fs.rename(path.join(root, "docs", "guide.md"), path.join(root, "docs", "guide-2.md"));
    const noticed = at.runtime.noticed(["docs/guide.md", "docs/guide-2.md"]);
    open();
    await at.runtime.ready;
    await noticed;
    assert.equal(at.runtime.store().recordOf(moving)?.path, "docs/guide-2.md", "renamed during the read: its id kept");
    assert.equal((await at.page(moving)).status, 200, "its page served by its id");
    assert.equal(at.runtime.store().registry.records(at.runtime.store().folderId).filter((record) => record.state !== "present").length, 0, "nothing missing");
    await at.close();
    closers.pop();
  }

  // ---------- 5. a hidden format never read by the search ----------
  {
    const hiddenRoot = path.join(DATA, "folders-of-tests", `early-${++made}`);
    await put(hiddenRoot, { "a.md": "# 甲\n\n草莓。\n", "logs/run.txt": "草莓 in a log\n", "notes.txt": "草莓 again\n" });
    const hiddenId = `fp-${newFolderId()}`;
    const at = await runtimeOf(hiddenRoot, hiddenId);
    closers.push(at);
    await at.runtime.ready;
    const set = await at.post("/__gallery/folder/settings", { hidden: ["text"] });
    assert.equal(set.status, 200, JSON.stringify(set.body));
    const index = at.runtime.index();
    await index.build();
    const found = await at.runtime.search("草莓");
    assert.deepEqual(found.results.map((result) => result.doc.path), ["a.md"], "a hidden format's documents not found");
    assert.equal(found.pending, 0, "a hidden format's documents not pending");
    assert.equal(index.reads, 1, "the index read the shown document alone");
    assert.deepEqual(index.progress(), { documents: 1, read: 1 });
    // Shown again: read, found.
    const shown = await at.post("/__gallery/folder/settings", { hidden: [] });
    assert.equal(shown.status, 200);
    await index.build();
    await until(async () => (await at.runtime.search("草莓")).pending === 0, 5000);
    const again = await at.runtime.search("草莓");
    assert.deepEqual(again.results.map((result) => result.doc.path).sort(), ["a.md", "logs/run.txt", "notes.txt"], "shown again: found");
    assert.equal(index.reads, 3, "the two shown again read once each");
    // ---------- 7. a hidden file's news once the index started ----------
    // Hidden again, the index read; then a hidden file written by another program (its watcher's news: noticed): the index's read ends
    // (C1's review: its id left among those to read again, never read, the read went round for ever, a core of the CPU taken).
    assert.equal((await at.post("/__gallery/folder/settings", { hidden: ["text"] })).status, 200);
    assert.equal(await settled(index.build(), 3000), true, "the read ends once text is hidden");
    const readsHidden = index.reads;
    await fs.writeFile(path.join(hiddenRoot, "notes.txt"), "草莓 changed\n");
    await at.runtime.noticed(["notes.txt"]);
    assert.equal(await settled(index.build(), 3000), true, "a hidden file's news: the index's read ends");
    assert.equal(index.reads, readsHidden, "the hidden file not read");
    assert.equal((await at.runtime.search("草莓")).pending, 0, "nothing pending of a hidden format");
    // Shown again: the file changed while hidden read, found by its new words.
    assert.equal((await at.post("/__gallery/folder/settings", { hidden: [] })).status, 200);
    await index.build();
    await until(async () => (await at.runtime.search("changed")).pending === 0, 5000);
    assert.deepEqual((await at.runtime.search("changed")).results.map((result) => result.doc.path), ["notes.txt"], "the file changed while hidden found by its new words");
    await at.close();
    closers.pop();
  }

  // ---------- 6. closed while the first read is held ----------
  {
    await put(root, { "late.md": "# 晚到的\n" });
    const { gate, open } = holder();
    const at = await runtimeOf(root, id, { gate });
    await at.runtime.opened;
    const closing = at.close();
    assert.equal(await settled(closing, 3000), true, "closed at once, its read stopped though held");
    await at.runtime.ready;
    const records = at.runtime.store().registry.records(at.runtime.store().folderId);
    assert.equal(records.some((record) => record.relativePath === "late.md"), false, "nothing of the stopped read taken in");
    open();
  }
} finally {
  for (const at of closers) await at.close().catch(() => {});
}
console.log("folder-early: ok");
