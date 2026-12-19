import "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { SIDEBAR_FILE, SIDEBAR_LIMITS, entryIn, entryOfKey, extensionKey, parseExtensionKey, readSidebarText } from "../../src/shared/extension-sidebar.mjs";
import { extensionColumnIds, extensionFolders, listExtensions, readExtension } from "../../src/shared/extensions.mjs";
import { extensionGroupId, groupOf, isExtensionId, validGroups } from "../../src/shared/outline-shape.mjs";
import { validOutline } from "../../src/shared/outline.mjs";

// The sidebar columns extensions provide (docs/workbench.md "Extension columns"; decided
// 2026-11-08): the id of an extension and of its column
// (shared/outline-shape.mjs), the file's rules (shared/extension-sidebar.mjs: what makes it unusable, what
// is only a note, the limits), reading the folders (shared/extensions.mjs) and the shape an outline's columns
// may be in (shared/outline.mjs validOutline). The outline keeping a column's place, the workspace listing
// them, the watcher's reading of a path, and gallery extension list/check/settings are tested in
// extension-settings.mjs and extension-runtime.mjs.

const said = (read) => read.error?.message;

// ---------- the id and the column ----------
{
  for (const id of ["yuque", "a", "my-ext-2", "x".repeat(48)]) assert.ok(isExtensionId(id), `${id} is an id`);
  for (const id of ["", "Yuque", "my_ext", "-a", "a--b", "a-", "x".repeat(49), "ws-3f2a9c", ".hidden", "a b", 5, null]) assert.ok(!isExtensionId(id), `${String(id)} is no id`);
  assert.ok(isExtensionId("ws-3f2a9"), "only the notation of a workspace's id (ws- and six hex digits) is kept back");
  assert.equal(extensionGroupId("yuque"), "ext-yuque");
  assert.equal(extensionGroupId("x".repeat(48)).length, 52, "a column's id stays under 64");
  assert.deepEqual(groupOf({ id: "ext-yuque", extension: "yuque", title: "改名", role: "links", workspace: "ws-3f2a9c" }), { id: "ext-yuque", extension: "yuque" }, "an extension's column: its id and nothing the outline or the user says of it");
  assert.deepEqual(groupOf({ id: "ext-other", extension: "yuque", title: "x" }), { id: "ext-other", title: "x" }, "a column whose id is not its extension's is an ordinary one");
  assert.deepEqual(groupOf({ id: "g-1", extension: "yuque" }), { id: "g-1" });
  assert.ok(validGroups([{ id: "docs" }, { id: "ext-yuque", extension: "yuque" }]));
  assert.ok(!validGroups([{ id: "docs" }, { id: "ext-yuque", extension: "other" }]), "a column's extension is its id's");
  assert.ok(validOutline({ groups: [{ id: "docs" }, { id: "ext-yuque", extension: "yuque" }], children: { "": [], ":ext-yuque": [] } }));
  assert.ok(!validOutline({ groups: [{ id: "docs" }, { id: "ext-yuque", extension: "yuque" }], children: { "": [], ":ext-yuque": ["a"] } }), "no column of the outline holds an entry (documents are the folders' own, not this file's)");
  assert.equal(extensionKey("yuque", "team:1"), "~yuque/team:1");
  assert.deepEqual(parseExtensionKey("~yuque/team:1.a_b-c"), { extension: "yuque", entry: "team:1.a_b-c" });
  for (const key of ["yuque/a", "~yuque", "~Yuque/a", "~ws-3f2a9c/doc", "~yuque/", "~yuque/a b", "~yuque/a/b", null]) assert.equal(parseExtensionKey(key), null, `${String(key)} is no key`);
}

// ---------- the file ----------
{
  const read = (value) => readSidebarText(typeof value === "string" ? value : JSON.stringify(value));
  const good = read({ title: "  语雀  ", icon: "📗", entries: [
    { id: "team", title: " 团队  知识库 ", url: "https://www.yuque.com/team", children: [{ id: "weekly", title: "周报", url: "www.yuque.com/w", icon: "/icons/books_blue.svg" }] },
    { id: "group", title: "分组", children: [] },
    { id: "panel", title: "发布面板", url: "http://127.0.0.1:4318/", icon: "🛠️", extra: 1 },
  ] });
  assert.deepEqual(good.sidebar, {
    title: "语雀", icon: "📗", count: 4,
    entries: [
      { id: "team", title: "团队 知识库", url: "https://www.yuque.com/team", children: [{ id: "weekly", title: "周报", url: "https://www.yuque.com/w", icon: "/icons/books_blue.svg" }] },
      { id: "group", title: "分组" },
      { id: "panel", title: "发布面板", url: "http://127.0.0.1:4318/", icon: "🛠️" },
    ],
  }, "titles tidied, an address as the URL spells it (https for one with no scheme), an empty children left out, what is not the format's dropped");
  assert.deepEqual(good.notes, []);
  assert.equal(entryIn(good.sidebar.entries, "weekly").title, "周报");
  assert.equal(entryIn(good.sidebar.entries, "nope"), null);
  // What a link to an entry's address (#~<id>/<entry id>) opens, of the columns GET outline lists.
  const columns = [{ id: "yuque", entries: good.sidebar.entries }, { id: "broken", entries: [] }];
  assert.equal(entryOfKey(columns, "~yuque/weekly")?.url, "https://www.yuque.com/w", "an entry under another, by its key");
  assert.deepEqual(entryOfKey(columns, "~yuque/group"), { id: "group", title: "分组" }, "one with no address is found, for the caller to refuse");
  for (const key of ["~yuque/nope", "~other/team", "~broken/a", "yuque/team", "~yuque", ""]) assert.equal(entryOfKey(columns, key), null, `${key} names no entry`);
  assert.equal(entryOfKey(undefined, "~yuque/team"), null, "no list read");
  assert.deepEqual(readSidebarText(`﻿${JSON.stringify({ title: "a", entries: [] })}`).sidebar, { title: "a", count: 0, entries: [] }, "a byte-order mark passed over; no entries is a column with none");

  // What makes the file no sidebar: the first reason, said() so that the UI says it in its language.
  const bad = (value, reason) => {
    const result = read(value);
    assert.equal(result.sidebar, undefined, `${JSON.stringify(value).slice(0, 60)} is no sidebar`);
    assert.ok(said(result)?.includes(reason), `${JSON.stringify(value).slice(0, 80)}: ${said(result)} says ${reason}`);
    assert.ok(typeof result.error.text === "string" && Array.isArray(result.error.values), "a template and its values");
    return result.error;
  };
  assert.deepEqual(bad("{ nope", "不是 JSON：").values.length, 1);
  bad("[]", "最外层要是一个对象");
  bad("5", "最外层要是一个对象");
  bad({ entries: [] }, "title 要有");
  bad({ title: " ", entries: [] }, "title 要有");
  bad({ title: "x".repeat(101), entries: [] }, "title 要有");
  bad({ title: "a" }, "entries 要是一个列表");
  bad({ title: "a", entries: {} }, "entries 要是一个列表");
  bad({ title: "a", entries: ["x"] }, "entries[0] 要是一个对象");
  assert.deepEqual(bad({ title: "a", entries: [{ id: "a", title: "A" }, { id: "b c", title: "B" }] }, "entries[1] 的 id 不对").values, ["entries[1]"]);
  bad({ title: "a", entries: [{ title: "A" }] }, "id 不对");
  bad({ title: "a", entries: [{ id: "x".repeat(129), title: "A" }] }, "id 不对");
  bad({ title: "a", entries: [{ id: "é", title: "A" }] }, "id 不对");
  bad({ title: "a", entries: [{ id: "a", title: "A" }, { id: "b", title: "B", children: [{ id: "a", title: "again" }] }] }, "entries[1].children[0] 的 id「a」重复了");
  bad({ title: "a", entries: [{ id: "a" }] }, "entries[0] 要有 title");
  bad({ title: "a", entries: [{ id: "a", title: "x".repeat(201) }] }, "要有 title");
  bad({ title: "a", entries: [{ id: "a", title: "A", url: "javascript:alert(1)" }] }, "entries[0] 的 url 只能是 http 或 https");
  bad({ title: "a", entries: [{ id: "a", title: "A", url: "file:///etc/passwd" }] }, "url 只能是 http 或 https");
  bad({ title: "a", entries: [{ id: "a", title: "A", url: "data:text/html,x" }] }, "url 只能是 http 或 https");
  bad({ title: "a", entries: [{ id: "a", title: "A", url: `https://x.org/${"a".repeat(2048)}` }] }, "url 太长了");
  bad({ title: "a", entries: [{ id: "a", title: "A", url: "http://" }] }, "url 不是一个网址");
  bad({ title: "a", entries: [{ id: "a", title: "A", children: {} }] }, "entries[0] 的 children 要是一个列表");

  // An empty address is none; an icon that is none is only a note.
  const noted = read({ title: "a", icon: "https://x.org/i.png", entries: [{ id: "a", title: "A", url: "", icon: "nope", children: [{ id: "b", title: "B", icon: "" }] }] });
  assert.deepEqual(noted.sidebar.entries, [{ id: "a", title: "A", children: [{ id: "b", title: "B" }] }]);
  assert.deepEqual(noted.notes.map(({ message }) => message), ["icon 不是表情，也不是图标页签里的图标，没有显示", "entries[0] 的 icon 不是表情，也不是图标页签里的图标，没有显示"]);
  assert.equal(noted.sidebar.icon, undefined);

  // The limits: 8 levels, 2000 entries, 1 MB.
  const deep = (levels) => { let node = { id: `e${levels}`, title: "e" }; for (let level = levels - 1; level >= 1; level--) node = { id: `e${level}`, title: "e", children: [node] }; return node; };
  assert.ok(read({ title: "a", entries: [deep(SIDEBAR_LIMITS.levels)] }).sidebar, "8 levels");
  assert.ok(said(read({ title: "a", entries: [deep(SIDEBAR_LIMITS.levels + 1)] })).includes("条目超过 8 层"), "a ninth level");
  const many = (count) => Array.from({ length: count }, (_, index) => ({ id: `e${index}`, title: "e" }));
  assert.equal(read({ title: "a", entries: many(SIDEBAR_LIMITS.entries) }).sidebar.count, 2000, "2000 entries");
  assert.ok(said(read({ title: "a", entries: many(SIDEBAR_LIMITS.entries + 1) })).includes("条目超过 2000 个"), "2001");
  assert.ok(said(readSidebarText(" ".repeat(SIDEBAR_LIMITS.bytes + 1))).includes("文件超过 1MB"), "over 1 MB, said before it is parsed");
}

// ---------- the folders ----------
const root = await fs.mkdtemp(path.join(os.tmpdir(), "gallery-extensions-"));
const savedHome = process.env.GALLERY_DEFAULT_WORKSPACE, savedAssets = process.env.GALLERY_ASSETS_DIR;
process.env.GALLERY_DEFAULT_WORKSPACE = root; // extensions/ of the default workspace (the switch off)
process.env.GALLERY_ASSETS_DIR = root; // and of ~/.gallery (on): the same folder either way
const folder = (...names) => path.join(root, "extensions", ...names);
const write = async (id, value, name = SIDEBAR_FILE) => {
  await fs.mkdir(folder(id), { recursive: true });
  await fs.writeFile(folder(id, name), typeof value === "string" ? value : JSON.stringify(value));
};
try {
  await fs.mkdir(path.join(root, "alpha"), { recursive: true });
  await fs.writeFile(path.join(root, "alpha", "doc.html"), "<!doctype html><title>a</title>");
  await fs.writeFile(path.join(root, "alpha", "doc.json"), JSON.stringify({ title: "甲" }));
  assert.deepEqual(await extensionFolders(root), [], "no extensions/ at all");
  assert.deepEqual(await listExtensions(root), []);

  await write("yuque", { title: "语雀", icon: "📗", entries: [{ id: "team", title: "团队", url: "https://www.yuque.com/team", children: [{ id: "weekly", title: "周报", url: "https://www.yuque.com/w" }] }] });
  await write("broken", { title: "坏的", entries: [{ id: "a", title: "A", url: "javascript:1" }] });
  await write("garbled", "{ nope");
  await fs.mkdir(folder("empty"), { recursive: true }); // an extension with nothing to show: no sidebar.json
  await fs.mkdir(folder("assets"), { recursive: true });
  await fs.writeFile(folder("assets", SIDEBAR_FILE), JSON.stringify({ title: "no", entries: [] })); // a document called extensions keeps these
  await fs.mkdir(folder("Bad_Name"), { recursive: true });
  await fs.writeFile(folder("Bad_Name", SIDEBAR_FILE), JSON.stringify({ title: "no", entries: [] }));
  await fs.mkdir(folder(".hidden"), { recursive: true });
  await fs.writeFile(folder(".hidden", SIDEBAR_FILE), JSON.stringify({ title: "no", entries: [] }));
  await fs.mkdir(folder("ws-3f2a9c"), { recursive: true });
  await fs.writeFile(folder("ws-3f2a9c", SIDEBAR_FILE), JSON.stringify({ title: "no", entries: [] }));
  await fs.writeFile(folder("loose.json"), "{}"); // a file there is no extension
  await write("big", { title: "大", entries: [] });
  await fs.writeFile(folder("big", SIDEBAR_FILE), " ".repeat(SIDEBAR_LIMITS.bytes + 10));
  await fs.mkdir(folder("dir-file", SIDEBAR_FILE), { recursive: true }); // a folder where the file should be

  assert.deepEqual((await extensionFolders(root)).map(({ id }) => id), ["big", "broken", "dir-file", "empty", "garbled", "yuque"], "folders whose names are ids, sorted: no dot name, no assets, no uppercase, no workspace's notation, no loose file");
  assert.deepEqual(await extensionColumnIds(root), ["big", "broken", "dir-file", "garbled", "yuque"], "a column for each with a sidebar.json, whatever it holds");
  const found = new Map((await listExtensions(root, { all: true })).map((extension) => [extension.id, extension]));
  assert.deepEqual([...(await listExtensions(root)).map(({ id }) => id)], ["big", "broken", "dir-file", "garbled", "yuque"], "the sidebar lists those with a file; `all` the folder with none too");
  assert.ok(found.get("empty").missing && found.get("empty").error.message === "没有 sidebar.json");
  const yuque = found.get("yuque");
  assert.deepEqual([yuque.title, yuque.icon, yuque.count, yuque.entries.length, yuque.error, yuque.file], ["语雀", "📗", 2, 1, undefined, folder("yuque", SIDEBAR_FILE)]);
  assert.ok(found.get("broken").error.message.includes("entries[0] 的 url 只能是 http 或 https") && found.get("broken").entries.length === 0 && found.get("broken").title === "坏的", "a file that does not read: its reason, no entries, the name it says when it has one");
  assert.ok(found.get("garbled").error.message.startsWith("不是 JSON：") && found.get("garbled").title === "garbled", "the id for a name when the file has none");
  assert.equal(found.get("big").error.message, "文件超过 1MB");
  assert.equal(found.get("dir-file").error.message, "sidebar.json 不是一个文件");
  assert.equal((await readExtension(root, "nope")).missing, true);

} finally {
  process.env.GALLERY_DEFAULT_WORKSPACE = savedHome;
  process.env.GALLERY_ASSETS_DIR = savedAssets;
  await fs.rm(root, { recursive: true, force: true });
}

console.log("Checked the extensions' columns: an extension's id and its column's, the file's rules (what makes it unusable, the notes, the limits of 8 levels, 2000 entries and 1 MB), and the folders read.");
