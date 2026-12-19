import "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { newFolderId } from "../../src/core/ids.mjs";
import { ITEMS_AT_MOST, applyCollectionOp, changeCollections, collectionsNaming, collectionsOf, readCollections, resolvedCollections } from "../../src/server/collections.mjs";
import { createDocumentStates } from "../../src/server/document-states.mjs";
import { MISSING_KEPT, contentEvidence, createFileRegistry, evidenceAt } from "../../src/server/file-registry.mjs";
import { fileReferences, referencesTo } from "../../src/server/file-references.mjs";
import { dataDirectory } from "../../src/shared/gallery-paths.mjs";
import { appOutlineAndFile, withOutlineLock, writeAppOutline, writeHead } from "../../src/shared/outline.mjs";

// Stage 3b (docs/folders.md "Collections"; src/server/collections.mjs): the
// sidebar's collections kept in the data folder's workbench.json by file id. What a file holds read to the shape (a file once a
// collection, what does not hold to it left out), each change the sidebar asks for (a reference added once: again finds the one
// there; placed before, after, inside; moved, never into itself; taken out with what it held moved up; sub-collections (a group
// of before read as one: 2026-12-13), made, moved across, lifted out and put into another; 默认新建位置;
// deleted and put back; pointed at another file), a reference resolved to where its file is now or shown missing (gone, its
// folder removed), what names a file (a collection's reference keeps its record past MISSING_KEPT, and is among the delete's
// 受影响的引用), and the outline's other writes keeping the collections as they are.

const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "gallery-collections-"));
const write = async (file, text) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, text);
};
const quiet = { warn() {}, info() {} };

// One registered folder over a data folder of its own, read as its runtime reads it.
async function folder(name, options = {}) {
  const data = path.join(temporary, name, "data");
  const id = newFolderId();
  const root = path.join(temporary, name, "A");
  await fs.mkdir(root, { recursive: true });
  const states = createDocumentStates({ data });
  const reg = createFileRegistry({ data, rootOf: (each) => (each === id ? root : null), states, logger: quiet, ...options });
  const at = (relative) => path.join(root, ...relative.split("/"));
  const sync = async () => {
    const present = new Map();
    for (const entry of await fs.readdir(root, { withFileTypes: true, recursive: true })) {
      if (!entry.isFile()) continue;
      const relative = path.relative(root, path.join(entry.parentPath ?? entry.path, entry.name)).split(path.sep).join("/");
      if (/\.(md|html)$/i.test(relative)) present.set(relative, /\.html$/i.test(relative) ? "gallery-html" : "markdown");
    }
    return reg.reconcile(id, present, { full: true, statOf: (relative) => evidenceAt(at(relative)), readOf: async (relative) => contentEvidence(await fs.readFile(at(relative)), relative) });
  };
  const make = async (files) => {
    for (const [relative, text] of Object.entries(files)) await write(at(relative), text);
    await sync();
    return Object.fromEntries(Object.keys(files).map((relative) => [relative, reg.at(id, relative).fileId]));
  };
  return { data, id, root, at, reg, sync, make };
}
const fresh = () => ({ version: 1, list: [] });
const keys = (items) => items.map((item) => (item.children?.length ? [item.file ?? item.collection, keys(item.children)] : item.file ?? item.collection));

try {
  // ---------- the file read to the shape ----------
  {
    const a = "a".repeat(26), b = "i".repeat(26), c = "m".repeat(26), d = "q".repeat(26), e = "y".repeat(26);
    const read = collectionsOf({
      list: [
        { id: "c-0123456789", title: "  Q4\n复盘 ", home: { folder: d, dir: "周报\\第 48 周" }, items: [
          { file: a, hint: { name: "a.md", path: "x/a.md", folder: d, native: "n", junk: 1 } },
          { group: "g-01234567", title: "访谈", children: [{ file: b }, { file: a, children: [{ file: c }] }] },
          { file: "not an id" },
          { nothing: true, children: [{ file: e }] },
        ] },
        { id: "c-0123456789", title: "a second of the same id" },
        { id: "nope", title: "not an id" },
        { id: "c-abcdefabcd", title: "空的", home: { folder: d, dir: "../out" } },
      ],
    });
    assert.equal(read.list.length, 2, "a collection of an id taken, or of no id, left out");
    const [q4, empty] = read.list;
    assert.equal(q4.title, "Q4 复盘", "its title trimmed, on one line");
    assert.deepEqual(q4.home, { folder: d, dir: "周报/第 48 周" });
    assert.deepEqual(keys(q4.items), [a, ["g-01234567", [b, [a, [c]]]], e], "a group read as a sub-collection, its files its own (a there again); an item of no file id: its children kept");
    assert.deepEqual(Object.keys(q4.items[1]), ["collection", "title", "children"], "a group of before: a sub-collection of its id, written so");
    assert.equal(q4.items[1].title, "访谈");
    const twice = collectionsOf({ list: [{ id: "c-0123456789", title: "x", items: [{ file: a }, { file: b, children: [{ file: a, children: [{ file: c }] }] }] }] });
    assert.deepEqual(keys(twice.list[0].items), [a, [b, [c]]], "a second reference to a file in one collection: out, its children where it was");
    assert.deepEqual(q4.items[0].hint, { native: "n", folder: d, path: "x/a.md", name: "a.md" }, "a hint's known fields alone");
    assert.equal(empty.home, undefined, "a home out of its folder: none");
    assert.deepEqual(collectionsOf(null), fresh(), "nothing read: no collection");
    assert.deepEqual(collectionsOf({ list: "x" }), fresh());
  }

  // ---------- the sidebar's changes ----------
  {
    const t = await folder("ops");
    const ids = await t.make({ "周报/第 48 周.md": "# 48\n", "周报/第 49 周.md": "# 49\n", "目标.md": "# 目标\n", "留存.md": "# 留存\n", "旧/doc.html": "<p>x</p>" });
    const files = t.reg;
    const value = fresh();
    const run = (body) => applyCollectionOp(value, body, { files });
    const { id } = run({ op: "create", title: "Q4 复盘", file: ids["目标.md"] });
    assert.match(id, /^c-[0-9a-f]{10}$/);
    assert.deepEqual(keys(value.list[0].items), [ids["目标.md"]], "made with the file it was made from");
    assert.deepEqual(value.list[0].items[0].hint, { folder: t.id, path: "目标.md", name: "目标.md" }, "its hint: where it was");
    // Once a collection: added again, the one there found, nothing moved.
    assert.deepEqual(run({ op: "add", id, file: ids["目标.md"], ref: null, pos: "start" }), { unchanged: true, already: ids["目标.md"] });
    assert.deepEqual(run({ op: "add", id, file: ids["周报/第 48 周.md"], ref: ids["目标.md"], pos: "inside" }), { added: ids["周报/第 48 周.md"] });
    const { id: group } = run({ op: "create", parent: id, title: "访谈" });
    assert.match(group, /^c-[0-9a-f]{10}$/, "a sub-collection: a collection's id");
    run({ op: "add", id: group, file: ids["留存.md"] });
    run({ op: "add", id, file: ids["周报/第 49 周.md"], ref: ids["目标.md"], pos: "after" });
    assert.deepEqual(keys(value.list[0].items), [[ids["目标.md"], [ids["周报/第 48 周.md"]]], ids["周报/第 49 周.md"], [group, [ids["留存.md"]]]], "inside, after, a sub-collection at the end");
    assert.throws(() => run({ op: "add", id, file: ids["留存.md"], ref: group, pos: "inside" }), { code: "PLACE" }, "into a sub-collection only by its id");
    // Another collection may hold the same file.
    const other = run({ op: "create", title: "报告" }).id;
    assert.deepEqual(run({ op: "add", id: other, file: ids["目标.md"] }), { added: ids["目标.md"] });
    // Moved with what it holds; never into itself.
    assert.throws(() => run({ op: "move", id, item: ids["目标.md"], ref: ids["周报/第 48 周.md"], pos: "inside" }), { code: "PLACE" });
    assert.throws(() => run({ op: "move", id, item: ids["目标.md"], ref: ids["目标.md"], pos: "after" }), { code: "PLACE" });
    run({ op: "move", id, item: ids["目标.md"], to: group, pos: "start" });
    assert.deepEqual(keys(value.list[0].items), [ids["周报/第 49 周.md"], [group, [[ids["目标.md"], [ids["周报/第 48 周.md"]]], ids["留存.md"]]]], "moved into the sub-collection, first, with its child");
    assert.throws(() => run({ op: "move", id, item: group, to: group }), { code: "PLACE" }, "a sub-collection never into itself");
    // The collection above may hold a file its sub-collection holds; moved across into one that holds it: refused.
    run({ op: "add", id, file: ids["目标.md"] });
    assert.throws(() => run({ op: "move", id, item: ids["目标.md"], to: group }), { code: "PLACE" });
    run({ op: "remove", id, item: ids["目标.md"] });
    assert.deepEqual(run({ op: "move", id, item: ids["周报/第 49 周.md"], ref: group, pos: "before" }), { unchanged: true }, "where it is: nothing changed");
    // 移出合集: its child moved up into its place; the answer holds the collection before (the undo's).
    const { before } = run({ op: "remove", id: group, item: ids["目标.md"] });
    assert.deepEqual(keys(value.list[0].items), [ids["周报/第 49 周.md"], [group, [ids["周报/第 48 周.md"], ids["留存.md"]]]]);
    run({ op: "restore", collection: before });
    assert.deepEqual(keys(value.list[0].items), [ids["周报/第 49 周.md"], [group, [[ids["目标.md"], [ids["周报/第 48 周.md"]]], ids["留存.md"]]]], "put back as it was");
    // A sub-collection: renamed; deleted with what it holds and put back; lifted out to the top level and put into one again.
    run({ op: "rename", id: group, title: "用户访谈" });
    assert.equal(value.list[0].items[1].title, "用户访谈");
    const dropped = run({ op: "delete", id: group });
    assert.deepEqual(keys(value.list[0].items), [ids["周报/第 49 周.md"]]);
    assert.deepEqual(dropped.gone, [group]);
    run({ op: "restore", collection: dropped.before });
    run({ op: "order", id: group, index: 0 });
    assert.deepEqual([value.list[0].id, value.list[0].title, keys(value.list[0].items)], [group, "用户访谈", [[ids["目标.md"], [ids["周报/第 48 周.md"]]], ids["留存.md"]]], "lifted out: a collection of its own");
    assert.deepEqual(keys(value.list[1].items), [ids["周报/第 49 周.md"]]);
    assert.throws(() => run({ op: "nest", id: group, to: group }), { code: "PLACE" });
    run({ op: "nest", id: group, to: id, ref: ids["周报/第 49 周.md"], pos: "after" });
    assert.deepEqual(value.list.map((each) => each.id), [id, other]);
    assert.deepEqual(keys(value.list[0].items), [ids["周报/第 49 周.md"], [group, [[ids["目标.md"], [ids["周报/第 48 周.md"]]], ids["留存.md"]]]], "put into it again");
    assert.throws(() => run({ op: "nest", id, to: group }), { code: "PLACE" }, "never into one of its own");
    // Its count: the files of its sub-collections among them, each once.
    assert.equal(resolvedCollections(value, { files, folderOf: () => ({}), there: () => true })[0].count, 4);
    assert.deepEqual((({ kind, id: shown, title, count }) => ({ kind, id: shown, title, count }))(resolvedCollections(value, { files, folderOf: () => ({}), there: () => true })[0].items[1]), { kind: "coll", id: group, title: "用户访谈", count: 3 });
    // Its items taken out to the collection above, it deleted: as a group's 取消分组 left them.
    run({ op: "move", id: group, item: ids["目标.md"], to: id });
    run({ op: "move", id: group, item: ids["留存.md"], to: id });
    run({ op: "delete", id: group });
    assert.deepEqual(keys(value.list[0].items), [ids["周报/第 49 周.md"], [ids["目标.md"], [ids["周报/第 48 周.md"]]], ids["留存.md"]]);
    // Its title, its place among collections, its 默认新建位置.
    run({ op: "rename", id, title: " 季度复盘 " });
    assert.equal(value.list[0].title, "季度复盘");
    assert.throws(() => run({ op: "rename", id, title: "  " }), { code: "BODY" });
    run({ op: "order", id: other, index: 0 });
    assert.deepEqual(value.list.map((each) => each.id), [other, id]);
    run({ op: "home", id, home: { folder: `fp-${t.id}`, dir: "周报", name: "A" } });
    assert.deepEqual(value.list[1].home, { folder: t.id, dir: "周报", name: "A" });
    run({ op: "home", id, home: null });
    assert.equal(value.list[1].home, undefined);
    // Deleted, its files as they are, and put back where it was.
    const gone = run({ op: "delete", id });
    assert.equal(value.list.length, 1);
    assert.equal(gone.index, 1);
    run({ op: "restore", collection: gone.removed, index: gone.index });
    assert.deepEqual(value.list.map((each) => each.id), [other, id], "put back at its place");
    // What it cannot take.
    assert.throws(() => run({ op: "add", id, file: "z".repeat(26) }), { code: "FILE" });
    assert.throws(() => applyCollectionOp(value, { op: "add", id, file: ids["旧/doc.html"] }, { files, addable: () => false }), { code: "FILE" });
    assert.throws(() => run({ op: "add", id: "c-ffffffffff", file: ids["目标.md"] }), { code: "MISSING" });
    assert.throws(() => run({ op: "add", id, file: ids["旧/doc.html"], ref: "c-0000000000", pos: "inside" }), { code: "PLACE" });
    assert.throws(() => run({ op: "nothing" }), { code: "BODY" });
    // A reference pointed at another file: one the collection holds already: this one out.
    const repointed = run({ op: "repoint", id, item: ids["留存.md"], to: ids["旧/doc.html"] });
    assert.ok(repointed.before);
    assert.equal(value.list[1].items.at(-1).file, ids["旧/doc.html"]);
    run({ op: "repoint", id, item: ids["旧/doc.html"], to: ids["目标.md"] });
    assert.ok(!keys(value.list[1].items).flat(3).includes(ids["旧/doc.html"]), "pointed at one it holds: the reference out");
    // collectionsNaming: which collections hold a file.
    await changeCollections((stored) => { stored.list = value.list; return {}; }, { data: t.data });
    assert.deepEqual(collectionsNaming(ids["目标.md"], { data: t.data }).map(({ title, count }) => [title, count]), [["报告", 1], ["季度复盘", 1]]);
    // The limit of a collection's items.
    const big = fresh();
    applyCollectionOp(big, { op: "create", title: "大" }, { files });
    big.list[0].items = Array.from({ length: ITEMS_AT_MOST }, (_, index) => ({ collection: `c-${index.toString(16).padStart(10, "0")}`, title: "" }));
    assert.throws(() => applyCollectionOp(big, { op: "add", id: big.list[0].id, file: ids["目标.md"] }, { files }), { code: "FULL" });
    await t.reg.close();
  }

  // ---------- resolved: where each file is now, or missing ----------
  {
    const t = await folder("resolve");
    const ids = await t.make({ "a.md": "# a\n", "b.md": "# b\n", "c.md": "# c\n" });
    const value = fresh();
    const { id } = applyCollectionOp(value, { op: "create", title: "C", file: ids["a.md"] }, { files: t.reg });
    applyCollectionOp(value, { op: "add", id, file: ids["b.md"] }, { files: t.reg });
    applyCollectionOp(value, { op: "add", id, file: ids["c.md"], ref: ids["b.md"], pos: "inside" }, { files: t.reg });
    // a.md renamed (the registry follows it), b.md gone.
    await fs.rename(t.at("a.md"), t.at("a2.md"));
    await fs.rm(t.at("b.md"));
    await t.sync();
    const shown = (folderOf = () => ({})) => resolvedCollections(value, { files: t.reg, folderOf, there: () => true })[0];
    const [first, second] = shown().items;
    assert.deepEqual({ entry: first.entry, path: first.path, name: first.name, missing: first.missing }, { entry: `~fp-${t.id}/${ids["a.md"]}`, path: "a2.md", name: "a2.md", missing: undefined }, "followed by its file id: renamed, the same reference");
    assert.equal(second.missing, true);
    assert.equal(second.why, "gone");
    assert.equal(second.name, "b.md", "missing: what was last known of it");
    assert.equal(second.children[0].entry, `~fp-${t.id}/${ids["c.md"]}`, "what it holds still shown");
    assert.equal(shown().count, 3);
    // Its folder removed from the sidebar: every one of it missing ("folder").
    assert.deepEqual(shown(() => null).items.map((item) => item.why), ["folder", "gone"]);
    // A record no more (dropped): its hint said.
    const dropped = collectionsOf({ list: [{ id: "c-0000000000", title: "x", items: [{ file: "q".repeat(26), hint: { name: "旧.md", path: "x/旧.md", folder: t.id } }] }] });
    const [only] = resolvedCollections(dropped, { files: t.reg, folderOf: () => ({}), there: () => true })[0].items;
    assert.deepEqual([only.missing, only.why, only.name, only.path, only.folder], [true, "gone", "旧.md", "x/旧.md", `fp-${t.id}`]);
    assert.equal(only.format, undefined, "a file with no Native ID: its name as it is, the extension too");
    // A Gallery document's hint (its Native ID) with no record: a Gallery document still, so that its missing page and its row name it without .html as they do with a record.
    const native = collectionsOf({ list: [{ id: "c-0000000001", title: "y", items: [{ file: "m".repeat(26), hint: { native: "n-1", name: "访谈.html", path: "x/访谈.html", folder: t.id } }] }] });
    const [gallery] = resolvedCollections(native, { files: t.reg, folderOf: () => ({}), there: () => true })[0].items;
    assert.deepEqual([gallery.missing, gallery.format, gallery.native, gallery.name], [true, "gallery-html", "n-1", "访谈.html"]);
    await t.reg.close();
  }

  // ---------- what names a file: a collection's reference ----------
  {
    let clock = Date.now();
    const t = await folder("references", { now: () => clock });
    const ids = await t.make({ "kept.md": "# k\n", "plain.md": "# p\n" });
    await changeCollections((value) => { applyCollectionOp(value, { op: "create", title: "留着", file: ids["kept.md"] }, { files: t.reg }); return {}; }, { data: t.data });
    assert.ok(fileReferences({ data: t.data }).has(ids["kept.md"]) && !fileReferences({ data: t.data }).has(ids["plain.md"]));
    assert.deepEqual(referencesTo(ids["kept.md"], { data: t.data }).map(({ kind, title }) => [kind, title]), [["collection", "留着"]], "the delete's 受影响的引用");
    await fs.rm(t.at("kept.md"));
    await fs.rm(t.at("plain.md"));
    await t.sync();
    clock += MISSING_KEPT + 1000;
    const swept = await t.sync();
    assert.deepEqual(swept.dropped, [ids["plain.md"]], "missing past MISSING_KEPT: the one nothing names dropped, the collection's kept");
    assert.equal(t.reg.get(ids["kept.md"]).state, "missing");
    await t.reg.close();
  }

  // ---------- workbench.json: the outline's writes keep the collections, the collections' keep the rest ----------
  {
    const file = path.join(dataDirectory(), "workbench.json");
    await changeCollections((value) => { value.list.push({ id: "c-1111111111", title: "留着", items: [] }); return {}; });
    const { outline } = await appOutlineAndFile();
    await withOutlineLock(() => writeAppOutline(outline));
    await withOutlineLock(() => writeHead(["search", "new"]));
    const stored = JSON.parse(await fs.readFile(file, "utf8"));
    assert.deepEqual(stored.collections.list.map((each) => each.title), ["留着"], "the outline written twice: the collections as they were");
    assert.deepEqual(stored.head, ["search", "new"]);
    await changeCollections((value) => { value.list[0].title = "改了"; return {}; });
    // A group of before in the file: written back as the sub-collection it reads as, its items kept.
    const raw = JSON.parse(await fs.readFile(file, "utf8"));
    raw.collections.list[0].items = [{ group: "g-0000abcd", title: "旧分组", children: [{ file: "y".repeat(26) }] }];
    await fs.writeFile(file, JSON.stringify(raw));
    await changeCollections((value) => { value.list[0].title = "改了"; return {}; });
    assert.deepEqual(JSON.parse(await fs.readFile(file, "utf8")).collections.list[0].items, [{ collection: "g-0000abcd", title: "旧分组", children: [{ file: "y".repeat(26) }] }]);
    const again = JSON.parse(await fs.readFile(file, "utf8"));
    assert.deepEqual(again.head, ["search", "new"], "the collections written: the head as it was");
    assert.ok(Array.isArray(again.groups) && again.children, "and the columns");
    assert.equal(readCollections().list[0].title, "改了");
    // Nothing changed: nothing written.
    const stat = await fs.stat(file);
    await new Promise((resolve) => setTimeout(resolve, 30));
    await changeCollections(() => ({ unchanged: true }));
    assert.equal((await fs.stat(file)).mtimeMs, stat.mtimeMs);
  }

  console.log("collections: ok");
} finally {
  await fs.rm(temporary, { recursive: true, force: true, maxRetries: 5 });
}
