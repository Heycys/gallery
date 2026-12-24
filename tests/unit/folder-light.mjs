import { TOKEN, openFolder } from "./folder-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { FORMATS } from "../../src/shared/format-rows.mjs";
import { LIGHT_OVER, LIGHT_UNDER, RECORDS_MOST, createLightFiles, machineFormat } from "../../src/server/folder-light.mjs";
import { ListingMap } from "../../src/server/folder-tree-index.mjs";

// Files that get their record, a file id, only once they are used (docs/folders.md "Files used"; src/server/folder-light.mjs): in a folder
// of more files than a line (here a dozen) its JSON, YAML, TXT and logs; every note and table as ever. Each sentence of the plan's 3.2.3 by
// a check of its own, on this disk, through a folder's runtime and its routes:
//   1. what counts as such a file; the lines.          2. a folder at the line: as every folder was.
//   3. over it: none of them registered, all of them listed (among the documents, by name), found, counted.
//   4. what looks at one gives it none; what uses one gives it its own, its row where it was.
//   5. the line: over and under it three times, one opened keeping its id; kept in the store; a read that missed something says nothing.
//   6. a first read registers what it finds until it passes the line.
//   7. one never opened may still be a document's file: away and back, to another format, onto a name just left. What was there before as
//      another file is none: a copy, another put where the document's was (a log turned over, a file set aside), Gallery running or not.
//   7b. used while the folder has not taken in what happened: moved a moment ago, before the watcher said, in the middle of a read.
//   8. more records than one folder is given: the rest as these, whatever they are.
//   9. a folder of them renamed, one of them moved, deleted, linked to, beside a page as its subpages.
//   10. all of it in any order: each level, its pages and quick open list the folder's files as they are on the disk, each once.

const limits = { over: 12, under: 9 };
const REFRESH = "/__gallery/folder/refresh";
const json = (at) => `{ "n": ${at}, "words": "${"x".repeat(at + 1)}" }\n`;
const recordsOf = (at) => at.runtime.store().registry.records(at.runtime.store().folderId);
const registered = (at) => recordsOf(at).filter((record) => record.state === "present").map((record) => record.relativePath).sort();
const target = (at, relative) => path.join(at.root, ...relative.split("/"));
const treeOf = async (at, dir = "") => (await at.get(`/__gallery/folder/tree?dir=${encodeURIComponent(dir)}`)).body;
const locate = async (at, relative) => {
  const { status, body } = await at.post("/__gallery/folder/locate", { path: relative });
  assert.equal(status, 200, `${relative}: ${JSON.stringify(body)}`);
  return body.doc.id;
};
const removed = async (at, relatives) => {
  for (const relative of relatives) await fs.rm(target(at, relative));
  await at.runtime.noticed(relatives);
};
const write = async (at, entries) => {
  for (const [relative, text] of Object.entries(entries)) {
    await fs.mkdir(path.dirname(target(at, relative)), { recursive: true });
    await fs.writeFile(target(at, relative), text);
  }
  await at.runtime.noticed(Object.keys(entries));
};
const refresh = async (at) => assert.equal((await at.post(REFRESH, {})).status, 200);
const filler = (count, from = 0) => Object.fromEntries(Array.from({ length: count }, (_, at) => [`data/r${String(at + from).padStart(3, "0")}.json`, json(at + from)]));

const open = new Set();
const folder = async (options) => {
  const at = await openFolder({ light: limits, ...options });
  open.add(at);
  const close = at.close;
  at.close = async () => (open.delete(at), close());
  return at;
};

try {
  // ---------- 1. what counts as such a file ----------
  {
    assert.deepEqual(FORMATS.filter((row) => machineFormat(row.id)).map((row) => row.id).sort(), ["json", "text", "yaml"], "a JSON, a YAML, a .txt or a log: notes and tables never");
    assert.deepEqual([LIGHT_OVER, LIGHT_UNDER, RECORDS_MOST], [10_000, 7_500, 200_000]);
  }

  // ---------- 2. at the line: as every folder was ----------
  {
    const files = { "note.md": "# 笔记\n", "log.txt": "一行\n", ...filler(limits.over - 2) };
    const [at, plain] = [await folder({ files }), await folder({ files, light: { over: Infinity } })];
    assert.equal(at.runtime.store().light.large, false);
    assert.deepEqual(registered(at), Object.keys(files).sort(), "each file its record");
    for (const dir of ["", "data"]) {
      const said = (level) => JSON.stringify(level, (key, value) => (key === "id" ? typeof value : value));
      assert.equal(said(await treeOf(at, dir)), said(await treeOf(plain, dir)), "its levels as a folder's with no line");
    }
    assert.equal((await treeOf(at)).documents.every((doc) => doc.id && !doc.light), true);
    await at.close();
    await plain.close();
  }

  // ---------- 3. over it ----------
  const files = { "note.md": "# 笔记\n\n[数据](b.json)\n", "a.yaml": "a: 1\n", "b.json": json(3), "c.csv": "名字,数\n甲,1\n", "d.txt": "蓝莓\n", "z.md": "# 尾\n", "run.log": "启动\n", ...filler(10) };
  const at = await folder({ files });
  {
    assert.equal(at.runtime.store().light.large, true);
    assert.deepEqual(registered(at), ["c.csv", "note.md", "z.md"], "the notes and the table alone");
    const level = await treeOf(at);
    assert.deepEqual(level.documents.map((doc) => doc.name), ["a.yaml", "b.json", "c.csv", "d.txt", "note.md", "run.log", "z.md"], "all of them listed, by name");
    assert.deepEqual(level.documents.filter((doc) => doc.light).map((doc) => [doc.path, doc.format, doc.id]), [["a.yaml", "yaml", undefined], ["b.json", "json", undefined], ["d.txt", "text", undefined], ["run.log", "text", undefined]], "those with no record by their path");
    const page = (await at.get("/__gallery/folder/level?dir=&from=0&limit=50")).body;
    assert.deepEqual(page.rows.filter((row) => !row.key.startsWith("dir:")).map((row) => row.name), level.documents.map((doc) => doc.name), "the pages of the level the same");
    assert.equal(level.folders.find((each) => each.path === "data")?.count ?? null, (await treeOf(at)).folders.find((each) => each.path === "data")?.count ?? null);
    assert.equal((await treeOf(at, "data")).documents.length, 10);
  }

  // ---------- 4. looked at, and used ----------
  {
    await at.runtime.index().build();
    const found = await at.runtime.search("蓝莓");
    assert.deepEqual(found.results.map((result) => [result.doc.path, result.doc.id, result.doc.light]), [["d.txt", undefined, true]], "its words found, by its path");
    const named = await at.runtime.names("run");
    assert.deepEqual(named.results.filter((result) => result.path === "run.log").length, 1, "found by its name");
    for (const dir of ["", "data"]) {
      await at.get(`/__gallery/folder/entries?dir=${dir}`);
      await at.get(`/__gallery/folder/level?dir=${dir}&from=0&limit=50`);
    }
    await at.get("/__gallery/folder/entry?path=b.json");
    // 全部文件 has the column's row of one, with no id; a choice made over rows not read yet has it a document too.
    const whole = (await at.get("/__gallery/folder/entries?dir=")).body.files.find((file) => file.path === "b.json");
    assert.deepEqual(whole, { name: "b.json", path: "b.json", doc: { name: "b.json", path: "b.json", format: "json", light: true } });
    for (const view of ["documents", "all"]) {
      const { rows } = (await at.get(`/__gallery/folder/level?view=${view}&dir=&start=0&limit=50`)).body;
      const row = rows.find((each) => each.path === "b.json");
      assert.deepEqual([row.key, row.kind, (row.doc ?? row).id, (row.doc ?? row).format], ["file:b.json", "doc", undefined, "json"], view);
      const { rows: keys } = (await at.get(`/__gallery/folder/level?view=${view}&dir=&start=0&limit=50&fields=keys`)).body;
      assert.deepEqual(keys.find((each) => each.path === "b.json"), { key: "file:b.json", kind: "doc", name: "b.json", path: "b.json", format: "json" }, view);
    }
    await refresh(at);
    assert.deepEqual(registered(at), ["c.csv", "note.md", "z.md"], "unfolded, gone past, found, its facts asked: none of these a use");

    // Opened (the page's way, the column's, a command's: by its path).
    const before = (await treeOf(at)).documents.map((doc) => doc.name);
    const b = await locate(at, "b.json");
    assert.deepEqual(registered(at), ["b.json", "c.csv", "note.md", "z.md"], "that one alone");
    const level = await treeOf(at);
    assert.deepEqual(level.documents.map((doc) => doc.name), before, "its row where it was");
    const row = level.documents.find((doc) => doc.path === "b.json");
    assert.deepEqual([row.id, row.light], [b, undefined]);
    assert.equal(await locate(at, "b.json"), b, "asked again: the same");
    assert.match(await at.page(b), /words/);
    await refresh(at);
    assert.equal(at.idOf("b.json"), b, "after a read of all of it too");

    // A link in a note followed.
    await write(at, { "note.md": "# 笔记\n\n[数据](a.yaml)\n" });
    const followed = await at.get(`/__gallery/folder/resolve?from=${at.idOf("note.md")}&href=a.yaml`);
    assert.equal(followed.status, 200, JSON.stringify(followed.body));
    assert.equal(at.idOf("a.yaml") !== null, true, "a link to one opens it");

    // Its level put in order by hand: every document of that level, no other's.
    const keys = (await treeOf(at)).documents.map((doc) => (doc.id ? `doc:${doc.id}` : `file:${doc.path}`));
    const moved = await at.post("/__gallery/folder/order", { dir: "", move: ["file:run.log"], before: keys[0], after: null });
    assert.equal(moved.status, 200, JSON.stringify(moved.body));
    assert.deepEqual((await treeOf(at)).documents.map((doc) => doc.name), ["run.log", "a.yaml", "b.json", "c.csv", "d.txt", "note.md", "z.md"]);
    assert.deepEqual(registered(at), ["a.yaml", "b.json", "c.csv", "d.txt", "note.md", "run.log", "z.md"], "its level's alone");
    const gone = await at.post("/__gallery/folder/order", { dir: "data", move: ["file:data/none.json"], before: null, after: "file:data/r001.json" });
    assert.equal(gone.status, 409, "one that is not there: the level read again");
  }

  // ---------- 5. the line ----------
  {
    const b = at.idOf("b.json");
    assert.equal(at.runtime.store().light.large, true);
    const some = Object.keys(filler(10));
    for (let time = 0; time < 3; time++) {
      await removed(at, some.slice(0, 7)); // 10 files: between the two lines
      await refresh(at);
      assert.equal(at.runtime.store().light.large, true, "between the lines: as it was");
      await removed(at, some.slice(7, 9)); // 8
      assert.equal(at.runtime.store().light.large, true, "a batch of news alone never says it");
      await refresh(at);
      assert.equal(at.runtime.store().light.large, false, "under the second: a folder as any");
      assert.deepEqual(registered(at).filter((relative) => relative.startsWith("data/")), ["data/r009.json"], "each file its record again");
      assert.equal(at.idOf("b.json"), b);
      await write(at, Object.fromEntries(some.slice(0, 9).map((relative, n) => [relative, json(n + 20 * (time + 1))])));
      const all = registered(at).length;
      assert.equal(all, 17, "under the line until a read says it");
      await refresh(at);
      assert.equal(at.runtime.store().light.large, true);
      assert.equal(registered(at).length, all, "and none of those registered loses its record");
      assert.equal(at.idOf("b.json"), b, "the one opened the same document, over and under");
    }
    await write(at, { "data/new.json": json(90) });
    assert.equal(at.idOf("data/new.json"), null, "a new one given none");

    // Kept: another run of Gallery knows it before it read anything; a read that missed a folder does not change it.
    const { root, id } = at;
    await removed(at, some);
    await at.close();
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    const { readLevel } = await import("../../src/server/folder-scan.mjs");
    const { createFolderRuntime } = await import("../../src/server/folder-runtime.mjs");
    const data = process.env.GALLERY_DATA_DIR;
    let refuse = true;
    const read = async (folder, dir, ...rest) => {
      await gate;
      const level = await readLevel(folder, dir, ...rest);
      return refuse && dir === "data" ? { ...level, files: [], docs: [], dirs: [], failed: true } : level;
    };
    const again = createFolderRuntime({ id, root, state: path.join(data, "folders", id.slice(3)), data, watch: false, token: null, logger: { warn() {}, info() {}, error() {} }, light: limits, read });
    await again.opened;
    assert.equal(again.store().light.large, true, "known before anything is read");
    release();
    await again.ready;
    refuse = false;
    await again.close();
  }

  // ---------- 6. a first read ----------
  {
    const many = { "a.md": "# 甲\n" };
    for (let dir = 0; dir < 30; dir++) many[`d${String(dir).padStart(2, "0")}/x.json`] = json(dir);
    const first = await folder({ files: many, midway: { gap: 0, times: 0 } });
    const count = registered(first).filter((relative) => relative.endsWith(".json")).length;
    assert.ok(count <= limits.over, `registered as it was found, until the line: ${count}`);
    assert.equal(first.runtime.store().light.large, true);
    assert.equal(first.runtime.store().light.size, 30 - count);
    assert.equal(first.idOf("a.md") !== null, true);
    await first.close();
  }

  // ---------- 7. whose file it is ----------
  {
    const words = json(700);
    const at = await folder({ files: { "a.json": words, "note.md": "# 笔记\n", ...filler(14) } });
    const a = await locate(at, "a.json");
    // Away for one read, then back (a branch checked out, then the one before again).
    await removed(at, ["a.json"]);
    assert.equal(at.idOf("a.json"), null);
    await write(at, { "a.json": words });
    assert.equal(at.idOf("a.json"), a, "the same document again");
    // Renamed among those never opened; its neighbours still without a record.
    await fs.rename(target(at, "a.json"), target(at, "data/a2.json"));
    await at.runtime.noticed(["a.json", "data/a2.json"]);
    assert.equal(at.idOf("data/a2.json"), a);
    assert.deepEqual(registered(at), ["data/a2.json", "note.md"]);
    // Gallery not running: another format, other words.
    const { root, id } = at;
    await at.close();
    await fs.rename(path.join(root, "data", "a2.json"), path.join(root, "data", "a2.txt"));
    await fs.writeFile(path.join(root, "data", "a2.txt"), "别的字\n");
    const later = await folder({ root, id });
    assert.equal(later.idOf("data/a2.txt"), a, "renamed to another format and written while Gallery was not running");
    assert.deepEqual(registered(later), ["data/a2.txt", "note.md"]);
    // Onto the name one never opened left a moment ago (NTFS gives it that one's time of making).
    await fs.rename(target(later, "data/r003.json"), target(later, "data/gone.json"));
    await fs.rename(target(later, "data/a2.txt"), target(later, "data/r003.json"));
    await later.runtime.noticed(["data/r003.json", "data/gone.json", "data/a2.txt"]);
    assert.equal(later.idOf("data/r003.json"), a);
    assert.equal(later.idOf("data/gone.json"), null);
    // An opened one its program writes again: its record stays.
    await write(later, { "data/r003.json": json(2900) });
    assert.equal(later.idOf("data/r003.json"), a);
    // A copy never opened, of another name or of the same one elsewhere, then the first deleted: gone, as ever.
    assert.match(await later.page(a), /words/); // (read: its words known)
    await write(later, { "data/copy.json": json(2900) });
    await removed(later, ["data/r003.json"]);
    await refresh(later);
    assert.deepEqual([later.runtime.store().registry.get(a).state, later.idOf("data/copy.json")], ["missing", null]);
    await write(later, { "data/r003.json": json(2900), "copies/r003.json": json(2900) });
    assert.deepEqual([later.idOf("data/r003.json"), later.idOf("copies/r003.json")], [a, null], "back at its own place, not in the copy");
    await fs.rm(target(later, "data/r003.json"));
    await refresh(later);
    assert.deepEqual([later.runtime.store().registry.get(a).state, later.idOf("copies/r003.json")], ["missing", null], "nor in the copy of its name");
    await write(later, { "data/r003.json": json(2900) });
    assert.equal(later.idOf("data/r003.json"), a, "back: the same document");
    // The same, Gallery not running as it goes (the copy known to have been there by when it was made).
    await later.close();
    await fs.rm(path.join(root, "data", "r003.json"));
    const after = await folder({ root, id });
    assert.deepEqual([after.runtime.store().registry.get(a).state, after.idOf("copies/r003.json")], ["missing", null]);
    await write(after, { "data/r003.json": json(2900) });
    assert.equal(after.idOf("data/r003.json"), a);
    await after.close();
  }
  {
    // Another file put where the document's was, that one still there by another name: the document goes with its own. A program that
    // writes a new file and puts it there, the old one kept beside it: the document is what is at its path.
    const turned = {
      "a log turned over": [async (root) => {
        await fs.rename(path.join(root, "logs", "app.1.log"), path.join(root, "logs", "app.2.log"));
        await fs.rename(path.join(root, "logs", "app.log"), path.join(root, "logs", "app.1.log"));
        await fs.writeFile(path.join(root, "logs", "app.log"), "新的一行\n");
      }, "logs/app.1.log", ["logs/app.log", "logs/app.1.log", "logs/app.2.log"], "logs/app.2.log"],
      "set aside, another in its place": [async (root) => {
        await fs.rename(path.join(root, "set.json"), path.join(root, "set.old.json"));
        await fs.rename(path.join(root, "set.prod.json"), path.join(root, "set.json"));
      }, "set.json", ["set.json", "set.old.json", "set.prod.json"], "set.old.json"],
      "saved through a new file, the old one kept": [async (root) => {
        await fs.writeFile(path.join(root, "set.json.new"), json(41));
        await fs.rename(path.join(root, "set.json"), path.join(root, "set.bak.json"));
        await fs.rename(path.join(root, "set.json.new"), path.join(root, "set.json"));
      }, "set.json", ["set.json", "set.bak.json"], "set.json"],
    };
    for (const [what, [befalls, used, news, where]] of Object.entries(turned)) for (const how of ["told", "read whole", "Gallery not running"]) {
      let at = await folder({ files: { "note.md": "# 笔记\n", "logs/app.log": "一行\n", "logs/app.1.log": "一行\n两行\n", "set.json": json(40), "set.prod.json": json(50), ...filler(12) } });
      const id = await locate(at, used);
      await new Promise((resolve) => setTimeout(resolve, 20)); // (the time it was last taken in is the clock's, by the millisecond)
      if (how === "Gallery not running") {
        await refresh(at);
        await at.close();
      }
      await befalls(at.root);
      if (how === "told") await at.runtime.noticed(news);
      else if (how === "read whole") await refresh(at);
      else at = await folder({ root: at.root, id: at.id });
      assert.equal(at.idOf(where), id, `${what}, ${how}`);
      assert.deepEqual(registered(at), [...new Set([used, where, "note.md"])].sort(), `${what}, ${how}: the others still none (what is at a document's name is one)`);
      await at.close();
    }
  }

  // ---------- 7b. used before the folder took in what happened ----------
  {
    const used = async (files = {}) => {
      const at = await folder({ files: { "note.md": "# 笔记\n", "old/a.json": json(700), "to/k.md": "# 放\n", ...filler(14), ...files } });
      const id = await locate(at, "old/a.json");
      await at.page(id);
      return [at, id];
    };
    const move = (at) => fs.rename(target(at, "old/a.json"), target(at, "to/a.json"));
    // Opened before the watcher told of it: one made a moment ago gets its record, listed by it; one moved keeps its own.
    {
      const [at, id] = await used();
      await fs.writeFile(target(at, "new.json"), json(9));
      const made = await locate(at, "new.json");
      assert.equal(at.runtime.store().registry.get(made).explicit, undefined, "a file of the folder's, not one opened from outside what it lists");
      await move(at);
      assert.equal(await locate(at, "to/a.json"), id, "moved, and opened at once: the same document");
      await at.runtime.noticed(["new.json", "old/a.json", "to/a.json"]);
      assert.deepEqual(registered(at), ["new.json", "note.md", "to/a.json", "to/k.md"]);
      await at.close();
    }
    // Opened as a read lists it already and the registry has not taken that in (a second in a very large folder).
    for (const how of ["a refresh", "news"]) {
      const [at, id] = await used();
      const store = at.runtime.store();
      const { reconcile } = store;
      let release;
      const gate = new Promise((resolve) => { release = resolve; });
      let held = 0;
      store.reconcile = async (listing, options) => (held++ ? null : await gate, reconcile(listing, options)); // (the first one waits)
      await move(at);
      const taking = how === "news" ? at.runtime.noticed(["old/a.json", "to/a.json"]) : refresh(at);
      for (let tries = 0; !held; tries++) {
        assert.ok(tries < 500, "a reconcile on its way");
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      assert.equal(store.light.has("to/a.json"), true, "listed with no record");
      const opened = locate(at, "to/a.json");
      await new Promise((resolve) => setTimeout(resolve, 50));
      release();
      assert.equal(await opened, id, `${how} on its way: the same document`);
      await taking;
      assert.deepEqual(registered(at), ["note.md", "to/a.json", "to/k.md"], how);
      await at.close();
    }
    // The first file of a folder clicked, asked for while the folder's first read is on its way: never the document's file as another one.
    {
      const [at, id] = await used();
      const { root, id: folderId } = at;
      await at.close();
      await fs.rename(path.join(root, "old", "a.json"), path.join(root, "to", "a.json"));
      const { readLevel } = await import("../../src/server/folder-scan.mjs");
      const { createFolderRuntime } = await import("../../src/server/folder-runtime.mjs");
      let release;
      const gate = new Promise((resolve) => { release = resolve; });
      const data = process.env.GALLERY_DATA_DIR;
      const runtime = createFolderRuntime({
        id: folderId, root, state: path.join(data, "folders", folderId.slice(3)), data, watch: false, token: TOKEN, logger: { warn() {}, info() {}, error() {} }, light: limits,
        midway: { gap: 0, times: 0 }, read: async (folder, dir, ...rest) => (dir === "old" ? await gate : null, readLevel(folder, dir, ...rest)),
      });
      await runtime.opened;
      const server = http.createServer((request, response) => runtime.handle(request, response, () => { response.statusCode = 500; response.end(); }));
      await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
      const first = async () => (await fetch(`http://127.0.0.1:${server.address().port}/__gallery/folder/first?dir=to`)).json();
      // (Known by its inode as soon as it is seen, its old place looked at by itself; without one to tell it, listed with no record.)
      const seen = () => runtime.store().light.has("to/a.json") || runtime.store().idOf(path.join(root, "to", "a.json"));
      for (let tries = 0; !seen(); tries++) {
        assert.ok(tries < 500, "the folder it was moved to read");
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      const early = runtime.store().idOf(path.join(root, "to", "a.json"));
      assert.ok(!early || early === id, "never another one's");
      const said = (await first()).doc;
      assert.ok(said.id === id || said.path === "to/k.md", `the document's own, or passed over: ${JSON.stringify(said)}`);
      release();
      await runtime.ready;
      const now = runtime.store().list().find((doc) => doc.path === "to/a.json");
      server.close();
      await runtime.close();
      assert.equal(now?.id, id);
    }
  }

  // ---------- 8. more records than one folder is given ----------
  {
    const notes = Object.fromEntries(Array.from({ length: 20 }, (_, n) => [`n${String(n).padStart(2, "0")}.md`, `# 笔记 ${n}\n\n第 ${n} 篇的字：樱桃${n}。\n`]));
    const at = await folder({ files: notes, light: { ...limits, most: 15 } });
    const light = at.runtime.store().light;
    assert.deepEqual([registered(at).length, light.size, light.others], [15, 5, 5], "the rest listed without");
    assert.equal((await treeOf(at)).documents.length, 20);
    await at.runtime.index().build();
    assert.equal((await at.runtime.search("樱桃")).results.length, 20, "all of them found by their words");
    const last = (await treeOf(at)).documents.find((doc) => doc.light);
    const id = await locate(at, last.path);
    assert.match(await at.page(id), /樱桃/, "opened: its own record");
    assert.deepEqual([registered(at).length, light.others], [16, 4]);
    await at.close();
  }

  // ---------- 9. files and folders, links ----------
  {
    const at = await folder({ files: { "note.md": "# 笔记\n\n[一](data/r000.json) [二](data/r001.json)\n", "page.md": "# 页\n", "page/sub.md": "# 子页\n", "page/set.json": json(5), "to/keep.md": "# 放\n", ...filler(14) } });
    assert.deepEqual(registered(at), ["note.md", "page.md", "page/sub.md", "to/keep.md"]);
    // A page and its subpages go together with no question of files that are others': a file the column lists is none.
    const page = (await treeOf(at)).documents.find((doc) => doc.name === "page.md");
    assert.equal(page.kids?.count, 2);
    const together = await at.post("/__gallery/folder/move", { slug: page.id, to: "to" });
    assert.equal(together.body.moved, true, JSON.stringify(together.body));
    assert.deepEqual((await treeOf(at, "to/page")).documents.map((doc) => [doc.name, Boolean(doc.light)]), [["set.json", true], ["sub.md", false]], "there at once");
    assert.equal((await treeOf(at)).folders.some((each) => each.path === "page"), false);
    // A folder renamed: its files under the new name at once, still without; the links to them written.
    const asked = await at.post("/__gallery/folder/rename", { dir: "data", name: "资料" });
    assert.deepEqual([asked.body.ask, asked.body.count], [true, 1], JSON.stringify(asked.body));
    const renamed = await at.post("/__gallery/folder/rename", { dir: "data", name: "资料", links: "update" });
    assert.equal(renamed.body.renamed, true, JSON.stringify(renamed.body));
    assert.match(decodeURIComponent(await at.file("note.md")), /资料\/r000\.json/);
    assert.deepEqual((await treeOf(at)).folders.map((each) => each.path).sort(), ["to", "资料"]);
    assert.equal((await treeOf(at, "资料")).documents.length, 14);
    await at.runtime.noticed(["data", "资料"]); // (the watcher's news of it, after)
    assert.equal((await treeOf(at, "资料")).documents.length, 14);
    assert.deepEqual(registered(at).filter((relative) => relative.endsWith(".json")), []);
    // Two moved in a batch: a use. One deleted: none.
    const plan = await at.post("/__gallery/folder/batch-plan", { op: "move", items: [{ file: "资料/r001.json" }, { file: "资料/r002.json" }], to: "to" });
    assert.deepEqual([plan.status, plan.body.items?.map((item) => item.kind)], [200, ["doc", "doc"]], JSON.stringify(plan.body));
    const ran = await at.post("/__gallery/folder/batch-run", { batch: plan.body.batch, links: "update" });
    assert.equal(ran.status, 200, JSON.stringify(ran.body));
    assert.deepEqual(registered(at).filter((relative) => relative.endsWith(".json")), ["to/r001.json", "to/r002.json"]);
    assert.match(await at.file("note.md"), /to\/r001\.json/);
    const bin = await at.post("/__gallery/folder/batch-plan", { op: "trash", items: [{ file: "资料/r003.json" }] });
    assert.deepEqual(bin.body.items?.map((item) => item.kind), ["file"]);
    const gone = await at.post("/__gallery/folder/batch-run", { batch: bin.body.batch, limitMB: 10 });
    assert.equal(gone.status, 200, JSON.stringify(gone.body));
    assert.equal((await treeOf(at, "资料")).documents.some((doc) => doc.name === "r003.json"), false);
    assert.equal(registered(at).filter((relative) => relative.endsWith(".json")).length, 2);
    await at.close();
    // A vault's links by a name alone: one that is there is not drawn as one that is not, and that gives it no record; followed, its own.
    const vault = await folder({ files: { ".obsidian/app.json": "{}", "links.md": "# 链接\n\n[[r004.json]] [[none.json]]\n", ...filler(14) } });
    const from = vault.idOf("links.md");
    const status = await vault.get("/__gallery/folder/link-status?from=" + from + "&wiki=r004.json&wiki=none.json");
    assert.deepEqual(status.body.missing, { wiki: ["none.json"], href: [] }, JSON.stringify(status.body));
    assert.deepEqual(registered(vault), ["links.md"]);
    const led = await vault.get("/__gallery/folder/resolve?from=" + from + "&wiki=r004.json");
    assert.equal(led.status, 200, JSON.stringify(led.body));
    assert.deepEqual(registered(vault), ["data/r004.json", "links.md"]);
    // Renamed: the note's link follows.
    const said = await vault.post("/__gallery/folder/rename", { slug: vault.idOf("data/r004.json"), name: "新的.json", links: "update" });
    assert.equal(said.body.renamed, true, JSON.stringify(said.body));
    assert.match(await vault.file("links.md"), /\[\[新的\.json\]\]/);
    await vault.close();
  }

  // ---------- a command with no server (gallery list): the same ----------
  {
    const { scannedDocs } = await import("../../src/cli/markdown-docs.mjs");
    const { newFolderId } = await import("../../src/core/ids.mjs");
    const root = path.join(process.env.GALLERY_DATA_DIR, "folders-of-tests", "listed-by-a-command");
    for (const [relative, text] of Object.entries({ "note.md": "# 笔记\n", ...filler(14) })) {
      await fs.mkdir(path.dirname(path.join(root, relative)), { recursive: true });
      await fs.writeFile(path.join(root, relative), text);
    }
    process.env.GALLERY_TEST_LIGHT = `${limits.over},${limits.under}`;
    const id = `fp-${newFolderId()}`;
    assert.deepEqual([...(await scannedDocs(id, root)).values()].map((doc) => doc.path), ["note.md"], "listing a folder gives none a record");
    const at = await folder({ root, id, light: undefined });
    assert.equal(at.runtime.store().light.large, true);
    const opened = await locate(at, "data/r003.json");
    await at.close();
    await fs.rename(path.join(root, "data", "r003.json"), path.join(root, "r003.json"));
    assert.equal((await scannedDocs(id, root)).get(opened)?.path, "r003.json", "and one with a record is followed");
    delete process.env.GALLERY_TEST_LIGHT;
  }

  // ---------- createLightFiles by itself: what it says while a record is being made ----------
  {
    const records = new Set(["a.md"]);
    const light = createLightFiles({ recorded: (relative) => records.has(relative), large: true, limits: { over: 2, under: 1 } });
    const docs = new ListingMap();
    docs.replaceAll([["a.md", "markdown"], ["b.json", "json"], ["c.json", "json"]]);
    let parted = light.part(docs);
    assert.deepEqual([[...parted.present.keys()], [...parted.offered.keys()], [...parted.aside.keys()]], [["a.md"], ["b.json", "c.json"], ["b.json", "c.json"]]);
    parted = light.part(docs);
    assert.deepEqual([...parted.offered.keys()], ["b.json", "c.json"], "a reconcile that did not come to it: offered again");
    light.given([]);
    parted = light.part(docs, new Set(["c.json"]));
    assert.deepEqual([...parted.offered.keys()], ["c.json"], "then the ones there is news of alone");
    assert.deepEqual([parted.stayed("b.json", null), parted.cameFrom({ ino: "7" }, {})], [false, null], "nothing known of them yet");
    light.given([], new Map([["b.json", { ino: "7" }], ["c.json", { ino: null }]]));
    assert.deepEqual([parted.stayed("b.json", null), parted.stayed("c.json", null), parted.stayed("d.json", null)], [true, true, false], "there before, once looked at");
    assert.deepEqual([parted.cameFrom({ ino: "7" }, {}), parted.cameFrom({ ino: "8" }, {})], ["b.json", null], "and by what name");
    // To be used: listed still, and the registry's listing has it meanwhile.
    assert.equal(light.use("b.json"), true);
    assert.deepEqual([[...light.docs()].map((doc) => doc.path), parted.present.has("b.json")], [["b.json", "c.json"], true]);
    records.add("b.json");
    light.known("b.json");
    assert.deepEqual([...light.docs()].map((doc) => doc.path), ["c.json"]);
    assert.equal(parted.cameFrom({ ino: "7" }, {}), null, "one with a record has gone nowhere");
    parted = light.part(docs);
    assert.deepEqual([[...parted.present.keys()], parted.offered.size], [["a.md", "b.json"], 0]);
    assert.equal(light.use("none.json"), false);
    // Taken away by Gallery and back before the listing was parted again (moved to the bin, then its 撤销): looked at again.
    light.gone("c.json");
    assert.equal(light.size, 0);
    docs.delete("c.json");
    docs.set("c.json", "json");
    parted = light.part(docs);
    assert.deepEqual([[...light.docs()].map((doc) => doc.path), [...parted.offered.keys()]], [["c.json"], ["c.json"]]);
    light.gone("c.json");
    docs.delete("c.json");
    light.part(docs);
    assert.equal(light.size, 0, "taken away for good: gone");
    // What a part of a read found is not there before for the whole of it. And of the time before this run: by when a file was made, against
    // when the folder was last taken in (a name left a moment ago gives its time of making to the next file there: when it was written then).
    const kept = [];
    const next = createLightFiles({ recorded: () => false, large: true, seen: 1000, tell: async (time) => kept.push(time), limits: { over: 2, under: 1 } });
    const { stayed, cameFrom } = next.part(docs);
    next.given([], new Map([["b.json", { ino: "7" }]]), { part: true });
    assert.equal(stayed("b.json", { birthtimeNs: "2000000000" }), false);
    next.given([], new Map(), { whole: true });
    assert.equal(stayed("b.json", { birthtimeNs: "2000000000" }), true);
    assert.deepEqual([stayed("z.json", { birthtimeNs: "999000000" }), stayed("z.json", { birthtimeNs: "1001000000" }), stayed("z.json", { mtimeMs: 5 })], [true, false, false]);
    const own = { birthtimeNs: "500000000" };
    const from = (evidence) => cameFrom({ ino: "9", ...evidence }, own);
    assert.deepEqual([from({ birthtimeNs: "999000000" }), from({ birthtimeNs: "1001000000", mtimeMs: 5 }), from({ birthtimeNs: "500000000", mtimeMs: 999 }), from({ birthtimeNs: "500000000", mtimeMs: 1001 })], [true, null, true, null]);
    await next.saw(1500);
    await next.saw(1600);
    await next.saw(1700, true);
    assert.deepEqual(kept, [1500, 1700], "kept now and then, and where it is asked");
  }

  // ---------- what `ready` asked of the registry ahead parts the listing as asking at once does ----------
  {
    let seed = 7;
    const random = (n) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
    let ahead = 0; // how often what it had found was used
    for (let round = 0; round < 400; round++) {
      const records = new Set();
      let changes = 0;
      let asked = 0;
      const docs = new ListingMap();
      const [name, format] = [() => `f${random(24)}.x`, () => ["markdown", "json", "text"][random(3)]];
      const most = 4 + random(20);
      const [one, other] = [true, false].map((counted) => createLightFiles({
        recorded: (relative) => { if (counted) asked += 1; return records.has(relative); }, records: () => changes, large: random(2) === 1 || round % 2 === 0, limits: { over: 2, under: 1, most },
      }));
      const change = () => {
        const relative = name();
        if (random(3)) return random(3) ? docs.set(relative, format()) : docs.delete(relative);
        if (random(4)) return undefined;
        if (!records.delete(relative)) records.add(relative);
        changes += 1;
      };
      for (let step = 0; step < 30; step++) change();
      if (one.large !== other.large) for (const light of [one, other]) light.passing(3);
      for (let turn = 0; turn < 3; turn++) {
        if (random(5) === 0) docs.forget();
        await one.ready(docs, { due: () => random(4) === 0, taken: async () => change() });
        if (random(3) === 0) change();
        asked = 0;
        const [mine, theirs] = [one, other].map((light) => light.part(docs));
        if (asked < docs.size) ahead += 1;
        const said = ({ present, offered, aside }) => [present, offered ?? [], aside ?? []].map((map) => [...map].map(([relative, value]) => [relative, value?.format ?? value]).sort());
        assert.deepEqual(said(mine), said(theirs), `round ${round}, turn ${turn}`);
        for (let step = 0; step < random(6); step++) change();
      }
    }
    assert.ok(ahead > 200, `what was asked ahead was used (${ahead})`);
  }

  // ---------- 10. in any order ----------
  {
    let rng = 0;
    const random = () => ((rng = (rng * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
    const pick = (list) => list[Math.floor(random() * list.length)];
    const gone = { light: 0, used: 0, crossed: 0, renamed: 0, hidden: 0 };
    for (const seed of [11, 12, 13, 14]) {
      rng = seed * 7919;
      const at = await folder({ files: { "note.md": "# 笔记\n", "logs/run.log": "一行\n", ...filler(6) } });
      const disk = new Map([["note.md", "markdown"], ["logs/run.log", "text"], ...Object.keys(filler(6)).map((relative) => [relative, "json"])]);
      const used = new Map(); // path -> the id it was given as it was used
      const hidden = new Set();
      let next = 100;
      let large = at.runtime.store().light.large;
      const add = async (count) => {
        const come = {};
        for (let n = 0; n < count; n++) {
          const [extension, format, text] = pick([["json", "json", json(next)], ["json", "json", json(next)], ["log", "text", `第 ${next} 行\n`], ["yaml", "yaml", `a: ${next}\n`], ["md", "markdown", `# ${next}\n`], ["csv", "csv", `甲,乙\n${next},1\n`]]);
          const relative = `${pick(["", "data/", "logs/", "logs/old/"])}f${next++}.${extension}`;
          come[relative] = text;
          disk.set(relative, format);
        }
        await write(at, come);
      };
      const moved = (from, to) => {
        for (const map of [disk, used]) for (const [relative, value] of [...map]) {
          if (relative !== from && !relative.startsWith(`${from}/`)) continue;
          map.delete(relative);
          map.set(`${to}${relative.slice(from.length)}`, value);
        }
      };
      for (let step = 0; step < 40; step++) {
        const kind = random();
        const paths = [...disk.keys()];
        const none = paths.filter((relative) => at.runtime.store().light.has(relative));
        const dirs = [...new Set(paths.filter((relative) => relative.includes("/")).map((relative) => relative.slice(0, relative.indexOf("/"))))];
        if (kind < 0.25 || paths.length < 3) await add(1);
        else if (kind < 0.37) await add(8);
        else if (kind < 0.41) {
          const some = paths.filter((relative) => relative !== "note.md").slice(0, 9);
          for (const relative of some) disk.delete(relative), used.delete(relative);
          await removed(at, some);
        } else if (kind < 0.47) {
          const relative = pick(paths);
          disk.delete(relative);
          used.delete(relative);
          await removed(at, [relative]);
        } else if (kind < 0.62 && none.length) {
          const relative = pick(none);
          if (!hidden.has(disk.get(relative))) used.set(relative, await locate(at, relative)), gone.used++;
        } else if (kind < 0.69) { // another program's rename of one of them
          const relative = pick(paths);
          const to = `data/g${next++}${path.extname(relative)}`;
          await fs.mkdir(target(at, "data"), { recursive: true });
          await fs.rename(target(at, relative), target(at, to));
          moved(relative, to);
          await at.runtime.noticed([relative, to]);
        } else if (kind < 0.75 && dirs.length) { // a folder renamed, by Gallery or by another program
          const from = pick(dirs);
          const to = `${from.replace(/\d+$/, "")}${next++}`;
          if (random() < 0.6) assert.equal((await at.post("/__gallery/folder/rename", { dir: from, name: to })).status, 200);
          else {
            await fs.rename(target(at, from), target(at, to));
            await at.runtime.noticed([from, to]);
          }
          moved(from, to);
          gone.renamed++;
        } else if (kind < 0.81) {
          const format = pick(["json", "text", "csv"]);
          if (!hidden.delete(format)) hidden.add(format);
          gone.hidden++;
          assert.equal((await at.post("/__gallery/folder/settings", { hidden: [...hidden] })).status, 200);
        } else await refresh(at);
        const now = at.runtime.store().light;
        if (now.large !== large) gone.crossed++;
        large = now.large;
        gone.light = Math.max(gone.light, now.size);
        const said = `seed ${seed} step ${step}`;
        const expected = [...disk].filter(([, format]) => !hidden.has(format)).map(([relative, format]) => `${relative} ${format}`).sort();
        const listed = [];
        const paged = [];
        for (const waiting of [[""]]) for (const dir of waiting) {
          const level = await treeOf(at, dir);
          listed.push(...level.documents);
          const page = (await at.get(`/__gallery/folder/level?view=documents&dir=${encodeURIComponent(dir)}&start=0&limit=200`)).body;
          paged.push(...page.rows.filter((row) => row.kind === "doc"));
          assert.equal(page.rows.length, page.total, said);
          waiting.push(...level.folders.map((each) => each.path));
        }
        assert.deepEqual(listed.map((doc) => `${doc.path} ${doc.format}`).sort(), expected, `${said}: the levels`);
        assert.deepEqual(paged.map((row) => `${row.path} ${row.doc?.format ?? row.format}`).sort(), expected, `${said}: their pages`);
        for (const doc of listed) assert.equal(doc.id ?? null, at.idOf(doc.path), `${said}: ${doc.path} by its record's id, or by none`);
        for (const [relative, id] of used) assert.equal(at.idOf(relative), id, `${said}: ${relative} the same document since it was used`);
        if (!disk.size) continue;
        const asked = pick([...disk.keys()]);
        const { results } = await at.runtime.names(path.basename(asked));
        assert.equal(results.filter((each) => each.path === asked).length, hidden.has(disk.get(asked)) ? 0 : 1, `${said}: ${asked} found by its name, once, where it is listed`);
      }
      await at.close();
    }
    assert.ok(gone.light > 15 && gone.used > 5 && gone.crossed > 2 && gone.renamed > 5 && gone.hidden > 5, JSON.stringify(gone));
  }

  // ---------- news of a folder that is still there (the watcher's, of the folder itself) ----------
  {
    const at = await folder({ files: { "note.md": "# n\n", ...filler(15) } });
    const level = async () => (await at.get("/__gallery/folder/level?view=documents&dir=data&start=0&limit=100")).body;
    const before = await level();
    assert.equal(before.total, 15);
    await at.runtime.noticed(["data"]);
    assert.deepEqual([(await level()).total, (await level()).rows[0].key, registered(at)], [15, "file:data/r000.json", ["note.md"]], "its files listed as they were");
    await at.close();
  }
} finally {
  for (const at of [...open]) await at.close().catch(() => {});
}
console.log("folder-light: ok");
