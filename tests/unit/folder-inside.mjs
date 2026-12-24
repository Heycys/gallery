import { removedAtExit } from "./workspace-env.mjs";
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { newFolderId } from "../../src/core/ids.mjs";
import { createDocumentStates } from "../../src/server/document-states.mjs";
import { contentEvidence, createFileRegistry, evidenceAt } from "../../src/server/file-registry.mjs";
import { addFolder, folderRefusal, foldersAround, forgetFolder, readFolders } from "../../src/shared/folders.mjs";
import { bareFolderId } from "../../src/shared/project-id.mjs";

// A folder inside another (docs/folders.md "One folder inside another"): a file belongs to the innermost added folder that holds
// it. A column taken off and the folder around it added, or the reverse, or either undone: its documents' records go to the folder
// added with their file ids, and so their history, notes, review and icons, told by their inode or, where another program replaced a
// file whole in between, by the very path the record names; never a file that is another document, never a record of a folder still
// added, nor of one that neither holds this one nor is in it. And what the card and the command say of two folders of which one is
// inside the other. The registry first, then a process killed in the middle, then a server and the commands.

const temporary = removedAtExit(await fs.mkdtemp(path.join(os.tmpdir(), "gallery-folder-inside-")));
const kept = Object.fromEntries(["GALLERY_DEFAULT_WORKSPACE", "GALLERY_DEFAULT_FOLDER", "GALLERY_DATA_DIR", "GALLERY_ASSETS_DIR", "GALLERY_SYSTEM_TRASH"].map((name) => [name, process.env[name]]));
const write = async (file, text) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, text);
};
const quiet = { warn() {}, info() {}, log() {}, error: console.error };
const long = (words) => `${words}\n\n${"Words enough for a content hash to tell which file this is, line after line.\n".repeat(16)}`;
const [NATIVE, OTHER] = ["1f0a3c52-7b1e-4c1d-9a55-0123456789ab", "2e0a3c52-7b1e-4c1d-9a55-0123456789cd"];
const gallery = (title, native) => `<!doctype html>\n<html lang="zh">\n<head>\n<meta charset="utf-8">\n<meta name="gallery:format" content="gallery-html">\n<meta name="gallery:id" content="${native}">\n<title>${title}</title>\n</head>\n<body>\n<main>\n<h1>${title}</h1>\n<p>${"正文。".repeat(40)}</p>\n</main>\n</body>\n</html>\n`;
// `file` replaced whole as many programs save (another file written beside it, renamed over it): the same path, another inode.
const replaceWhole = async (file, text) => {
  const beside = `${file}.saving`;
  await fs.writeFile(beside, text);
  await fs.rename(beside, file);
};
const waitFor = async (check, ms = 15000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((resolve) => setTimeout(resolve, 100))) if (await check()) return true;
  return Boolean(await check());
};
const FORMAT = { ".md": "markdown", ".html": "gallery-html", ".txt": "text" };

// A data folder of its own with folders really added and taken off (the FolderRegistry's), driven as their runtimes drive the registry.
async function place(name, { listed = () => true, ...options } = {}) {
  const base = path.join(temporary, name);
  const data = path.join(base, "data");
  process.env.GALLERY_DATA_DIR = data;
  await fs.mkdir(path.join(base, "桌面", "笔记"), { recursive: true });
  const outer = path.join(await fs.realpath(base), "桌面");
  const inner = path.join(outer, "笔记");
  const states = createDocumentStates({ data });
  const open = () => createFileRegistry({ data, states, logger: quiet, ...options });
  const t = {
    base, data, outer, inner, states, reg: open(),
    reopen: async () => {
      await t.reg.close();
      t.reg = open();
      await t.reg.load();
    },
    add: async (root) => bareFolderId((await addFolder(root, { data })).id),
    off: async (root) => void assert.equal((await forgetFolder(root)).length, 1),
    async list(root) {
      const present = new Map();
      for (const entry of await fs.readdir(root, { withFileTypes: true, recursive: true })) {
        if (!entry.isFile() || !FORMAT[path.extname(entry.name)]) continue;
        const relative = path.relative(root, path.join(entry.parentPath ?? entry.path, entry.name)).split(path.sep).join("/");
        if (listed(relative)) present.set(relative, FORMAT[path.extname(entry.name)]);
      }
      return present;
    },
    async sync(id, root, rest = {}) {
      const at = (relative) => path.join(root, ...relative.split("/"));
      return t.reg.reconcile(id, rest.present ?? await t.list(root), { full: true, statOf: (relative) => evidenceAt(at(relative)), readOf: async (relative) => contentEvidence(await fs.readFile(at(relative)), relative), ...rest });
    },
    // The documents of `root` opened once: what a read of each says of it, its Native ID, known.
    async opened(id, root) {
      for (const { fileId, relativePath } of t.reg.records(id)) {
        const file = path.join(root, ...relativePath.split("/"));
        t.reg.touch(fileId, { ...(await evidenceAt(file)), ...contentEvidence(await fs.readFile(file), relativePath) });
      }
    },
    ids: (id) => Object.fromEntries(t.reg.records(id).filter((each) => each.state === "present").map((each) => [each.relativePath, each.fileId]).sort()),
  };
  return t;
}
const under = (dir, ids) => Object.fromEntries(Object.entries(ids).map(([relative, id]) => [`${dir}/${relative}`, id]));
// No file id twice, and no file with two present records, over every folder's.
const oneEach = (t, ids) => {
  const seen = new Map();
  for (const [id, root] of ids) for (const [relative, fileId] of Object.entries(t.ids(id))) {
    const file = path.join(root, ...relative.split("/"));
    assert.ok(!seen.has(file), `${file} has two records (${seen.get(file)}, ${fileId})`);
    seen.set(file, fileId);
  }
};

try {
  // ---------- foldersAround: whose is whose ----------
  {
    const id = () => newFolderId();
    const root = path.resolve(path.parse(temporary).root, "x");
    const entry = (relative, more = {}) => ({ id: id(), root: path.join(root, relative), added: "2026-12-01T00:00:00.000Z", ...more });
    const gone = (relative, day) => entry(relative, { forgotten: `2026-12-${day}T00:00:00.000Z` });
    const [desk, notes, deep, aside, twin, half] = [entry("desk"), gone("desk/texts", "02"), gone("desk/texts/deep", "03"), gone("aside", "04"), gone("desk", "05"), gone("desk-two", "06")];
    const around = foldersAround(desk.id, { folders: [desk], forgotten: [notes, deep, aside, twin, half] });
    assert.deepEqual(around.removed.map((each) => each.id), [deep.id, notes.id], "the folders taken off in it, the last taken off first; not one beside it, one at its own path, or one whose name begins as its does");
    assert.deepEqual([around.removed[1].from("texts/a.md"), around.removed[1].from("texts/b/c.md"), around.removed[1].from("a.md"), around.removed[1].from("texts")], ["a.md", "b/c.md", null, null], "a path of this folder in the one taken off");
    assert.deepEqual([around.removed[0].from("texts/deep/a.md"), around.removed[1].to("a.md")], ["a.md", "texts/a.md"]);
    const inside = foldersAround(notes.id, { folders: [{ ...notes }], forgotten: [{ ...desk, forgotten: "2026-12-05T00:00:00.000Z" }] });
    assert.deepEqual([inside.removed[0].from("a.md"), inside.removed[0].to("texts/a.md"), inside.removed[0].to("other/a.md")], ["texts/a.md", "a.md", null], "the folder around it taken off: the same, the other way");
    // The innermost: what another added folder inside this one holds is that one's (no two are added so today).
    const both = foldersAround(desk.id, { folders: [desk, notes], forgotten: [deep] });
    assert.deepEqual([both.holds("a.md"), both.holds("texts/a.md"), both.holds("texts/deep/a.md")], [true, false, false]);
    assert.equal(foldersAround(desk.id, { folders: [desk], forgotten: [aside, twin] }), null, "none in it nor around it: nothing to look at");
    assert.equal(foldersAround(aside.id, { folders: [desk], forgotten: [aside] }), null, "not added: takes nothing");
  }

  // ---------- both ways, and each undone ----------
  for (const first of ["inner", "outer"]) {
    const t = await place(`ways-${first}`);
    for (const relative of ["a.md", "深/b.md", "c.html"]) await write(path.join(t.inner, relative), relative.endsWith(".html") ? gallery("c", NATIVE) : long(`# ${relative}`));
    await write(path.join(t.outer, "外面.md"), long("# 外面"));
    const [from, to] = first === "inner" ? [t.inner, t.outer] : [t.outer, t.inner];
    const [asFrom, asTo] = first === "inner" ? [(ids) => ids, (ids) => under("笔记", ids)] : [(ids) => under("笔记", ids), (ids) => ids];
    const one = await t.add(from);
    await t.sync(one, from);
    const all = t.ids(one);
    const own = Object.fromEntries(["a.md", "深/b.md", "c.html"].map((relative) => [relative, all[Object.keys(asFrom({ [relative]: 1 }))[0]]]));
    assert.ok(Object.values(own).every(Boolean), JSON.stringify(all));
    const [created, revision] = [t.reg.get(own["a.md"]).created, t.reg.get(own["a.md"]).revision];
    await write(path.join(t.states.folder(own["a.md"]), "annotations.json"), JSON.stringify([{ id: "n1", text: "批注" }]));

    // Taken off, the other one added: refused before, the ids along after.
    await assert.rejects(addFolder(to, { data: t.data }), (error) => error.refusal?.reason === "overlap");
    await t.off(from);
    const two = await t.add(to);
    const done = await t.sync(two, to);
    const now = t.ids(two);
    for (const [relative, id] of Object.entries(asTo(own))) assert.equal(now[relative], id, `${first} first: ${relative} keeps its id`);
    assert.deepEqual(done.moved.map((each) => [each.fromFolder, each.by]), Object.keys(own).map(() => [one, "inode"]), "said as come from the folder taken off");
    assert.deepEqual(done.made, first === "inner" ? ["外面.md"] : [], "a file the folder taken off never had is a new one");
    assert.deepEqual([t.reg.get(own["a.md"]).created, t.reg.get(own["a.md"]).folderId], [created, two]);
    assert.notEqual(t.reg.get(own["a.md"]).revision, revision, "a new location revision");
    assert.ok(t.states.has(own["a.md"]), "what is kept of it is by its id: where it was");
    oneEach(t, [[one, from], [two, to]]);
    if (first === "outer") assert.deepEqual(Object.keys(t.ids(one)), ["外面.md"], "what the folder added does not hold stays the record of the one taken off");
    // Read again, and by another process: nothing more of it.
    const again = await t.sync(two, to);
    assert.deepEqual([again.moved, again.made, again.lost], [[], [], []]);
    await t.reopen();
    assert.deepEqual(t.ids(two), now, "written");

    // Undone: the one added taken off, the first back (its own id again).
    await t.off(to);
    assert.equal(await t.add(from), one);
    await t.sync(one, from);
    for (const [relative, id] of Object.entries(asFrom(own))) assert.equal(t.ids(one)[relative], id, `${first} first, undone: ${relative}`);
    if (first === "outer") assert.deepEqual(t.ids(one), all, "all of it as before");
    oneEach(t, [[one, from], [two, to]]);
    await t.reg.close();
  }

  // ---------- what other programs did in between ----------
  for (const first of ["inner", "outer"]) {
    const t = await place(`between-${first}`);
    const [from, to] = first === "inner" ? [t.inner, t.outer] : [t.outer, t.inner];
    const at = (root) => (relative) => (root === t.inner ? relative : `笔记/${relative}`);
    const file = (relative) => path.join(t.inner, ...relative.split("/"));
    for (const name of ["整个换过.md", "原地改过.md", "改名前.md", "让位.md", "没动.md"]) await write(file(name), long(`# ${name}`));
    for (const [name, native] of [["换过.html", NATIVE], ["别的.html", "3e0a3c52-7b1e-4c1d-9a55-0123456789ef"], ["写成别的.html", "4e0a3c52-7b1e-4c1d-9a55-0123456789ef"]]) await write(file(name), gallery(name, native));
    const one = await t.add(from);
    await t.sync(one, from);
    await t.opened(one, from);
    const idOf = (relative) => t.reg.at(one, at(from)(relative))?.fileId;
    const was = Object.fromEntries(["整个换过.md", "原地改过.md", "改名前.md", "让位.md", "没动.md", "换过.html", "别的.html", "写成别的.html"].map((name) => [name, idOf(name)]));
    await t.off(from);
    await replaceWhole(file("整个换过.md"), long("# 整个换过，字也不一样了"));
    await fs.appendFile(file("原地改过.md"), "\n多一行\n");
    await fs.rename(file("改名前.md"), file("改名后.md"));
    await fs.rename(file("让位.md"), file("搬走了.md")); // and another document made at its path
    await write(file("让位.md"), long("# 另一篇"));
    await replaceWhole(file("换过.html"), gallery("换过，标题也改了", NATIVE));
    await replaceWhole(file("别的.html"), gallery("另一篇 Gallery 文档", OTHER)); // another document at the very path
    await fs.writeFile(file("写成别的.html"), gallery("就地写成另一篇", "5e0a3c52-7b1e-4c1d-9a55-0123456789ef")); // and one written over it in place
    const two = await t.add(to);
    // Read part way first, as a folder's first read is: what only its path tells waits until the whole of it was read.
    const present = await t.list(to);
    const part = new Map([...present].filter(([relative]) => !/搬走了/.test(relative)));
    const early = await t.sync(two, to, { present: part, partial: [""], defer: true });
    assert.deepEqual(early.deferred.sort(), ["整个换过.md", "换过.html", "让位.md"].map(at(to)).sort(), `${first} first: the ones another file stands at the path of, left for later`);
    assert.equal(t.reg.at(two, at(to)("没动.md"))?.fileId, was["没动.md"], "the others at once");
    const done = await t.sync(two, to);
    const now = (relative) => t.reg.at(two, at(to)(relative))?.fileId;
    for (const [name, where] of Object.entries({ "整个换过.md": "整个换过.md", "原地改过.md": "原地改过.md", "改名前.md": "改名后.md", "让位.md": "搬走了.md", "没动.md": "没动.md", "换过.html": "换过.html" })) assert.equal(now(where), was[name], `${first} first: ${name} → ${where}`);
    assert.deepEqual(done.moved.filter((each) => each.by === "path").map((each) => each.to).sort(), ["整个换过.md", "换过.html"].map(at(to)).sort());
    assert.ok(now("让位.md") && !Object.values(was).includes(now("让位.md")), "the document made at a path whose own moved: its own id");
    for (const name of ["别的.html", "写成别的.html"]) assert.ok(now(name) && !Object.values(was).includes(now(name)), `${first} first: ${name} is another Gallery document (its Native ID): never that id`);
    assert.equal(t.reg.get(was["别的.html"]).folderId, one, "the record of the one it was stays, its history with it");
    assert.deepEqual(readFileSync(file("换过.html"), "utf8"), gallery("换过，标题也改了", NATIVE), "no file written");
    oneEach(t, [[two, to]]);
    await t.reg.close();
  }

  // ---------- what is never taken ----------
  {
    // An inode used again: another file (another time of making), elsewhere, with the inode a record knows.
    const t = await place("inode-again");
    await write(path.join(t.inner, "a.md"), long("# a"));
    const one = await t.add(t.inner);
    await t.sync(one, t.inner);
    const id = t.reg.at(one, "a.md").fileId;
    await t.off(t.inner);
    const known = t.reg.get(id).evidence;
    await fs.rm(path.join(t.inner, "a.md"));
    await write(path.join(t.outer, "b.md"), long("# b, another document"));
    const two = await t.add(t.outer);
    const lying = async (relative) => ({ ...(await evidenceAt(path.join(t.outer, ...relative.split("/")))), ino: known.ino, dev: known.dev });
    const done = await t.sync(two, t.outer, { statOf: lying });
    assert.deepEqual([done.moved, done.made], [[], ["b.md"]], "the same inode, another time of making, size and path: another file");
    assert.equal(t.reg.get(id).folderId, one);
    await t.reg.close();
  }
  {
    // Another disk at the folder's path (its device another), and another folder made at it: nothing by the path alone.
    const t = await place("another-place");
    await write(path.join(t.inner, "a.md"), long("# a"));
    const one = await t.add(t.inner);
    await t.sync(one, t.inner);
    const id = t.reg.at(one, "a.md").fileId;
    await t.off(t.inner);
    const two = await t.add(t.outer);
    const elsewhere = async (relative) => ({ ...(await evidenceAt(path.join(t.outer, ...relative.split("/")))), dev: "4242" });
    assert.deepEqual((await t.sync(two, t.outer, { statOf: elsewhere, defer: true, partial: [""] })).deferred, [], "another device: another file");
    assert.equal(t.reg.get(id).folderId, one);
    await t.reg.close();
    const u = await place("another-folder");
    await write(path.join(u.inner, "a.md"), long("# a"));
    const first = await u.add(u.inner);
    await u.sync(first, u.inner);
    const was = u.reg.at(first, "a.md").fileId;
    await u.off(u.inner);
    await fs.rename(u.inner, path.join(u.base, "搬到外面"));
    await write(path.join(u.inner, "a.md"), long("# a fresh clone"));
    const second = await u.add(u.outer);
    const done = await u.sync(second, u.outer);
    assert.deepEqual([done.moved, done.made], [[], ["笔记/a.md"]], "another folder made at the path of the one taken off: its files are new ones");
    assert.equal(u.reg.get(was).folderId, first);
    await u.reg.close();
  }
  {
    // Folders of which neither holds the other: as before, a file moved out of one taken off is a new one in the one added.
    const t = await place("beside");
    const beside = path.join(t.outer, "别处");
    await write(path.join(t.inner, "a.md"), long("# a"));
    await write(path.join(beside, "b.md"), long("# b"));
    const one = await t.add(t.inner);
    await t.sync(one, t.inner);
    const id = t.reg.at(one, "a.md").fileId;
    await t.reopen(); // (a process that never opened the folder)
    await t.off(t.inner);
    await fs.rename(path.join(t.inner, "a.md"), path.join(beside, "a.md"));
    const two = await t.add(beside);
    const done = await t.sync(two, beside);
    assert.deepEqual([done.moved, done.made.sort()], [[], ["a.md", "b.md"]]);
    assert.equal(t.reg.get(id).folderId, one);
    await t.reg.close();
  }
  {
    // Still added: its records its own, whatever another folder's listing holds (two added so, which no card nor command allows).
    const t = await place("still-added");
    await write(path.join(t.inner, "a.md"), long("# a"));
    const one = await t.add(t.inner);
    await t.sync(one, t.inner);
    const id = t.reg.at(one, "a.md").fileId;
    const two = newFolderId();
    const registry = readFolders();
    await fs.writeFile(path.join(t.data, "folders.json"), JSON.stringify({ version: 2, folders: [...registry.folders, { id: two, root: t.outer, added: new Date().toISOString() }] }));
    await t.sync(two, t.outer);
    assert.equal(t.reg.get(id).folderId, one, "a folder still added keeps its records");
    assert.equal(t.reg.at(one, "a.md").fileId, id);
    await t.reg.close();
  }
  {
    // A path the folder added has had a record of its own at since: a file that comes there is no old record's of the one taken off.
    let clock = Date.now();
    const t = await place("own-since", { now: () => clock, listed: (relative) => !/\.txt$/.test(relative) });
    await write(path.join(t.inner, "a.md"), long("# a"));
    await write(path.join(t.inner, "b.md"), long("# b"));
    const one = await t.add(t.inner);
    await t.sync(one, t.inner);
    const [a, b] = ["a.md", "b.md"].map((relative) => t.reg.at(one, relative).fileId);
    await t.off(t.inner);
    const two = await t.add(t.outer);
    clock = Date.now() + 1000; // after it was added
    // Its own record there (as 0.5.3 left two), then the file deleted, then another made there after what a missing record claims.
    await t.reg.register({ folderId: two, relativePath: "笔记/a.md", evidence: { size: 1 }, format: "markdown", fileId: newFolderId() });
    assert.notEqual(t.reg.at(two, "笔记/a.md").fileId, a);
    await t.sync(two, t.outer);
    assert.equal(t.reg.get(a).folderId, one, "a record of its own at the path: that one's");
    await fs.rm(path.join(t.inner, "a.md"));
    await t.sync(two, t.outer);
    await write(path.join(t.inner, "a.md"), long("# 另一篇"));
    await t.reg.mark(t.reg.records(two).find((each) => each.relativePath === "笔记/a.md").fileId, "missing", { trashed: "entry" });
    const done = await t.sync(two, t.outer);
    assert.deepEqual(done.made, ["笔记/a.md"], "one made there since: a new document");
    assert.equal(t.reg.get(a).folderId, one);
    // Long after it was added, a file that comes to a path is told by its inode alone.
    assert.equal(t.reg.get(b).folderId, two);
    await t.reg.close();
    const u = await place("long-after", { now: () => clock });
    await write(path.join(u.inner, "a.md"), long("# a"));
    await write(path.join(u.inner, "b.md"), long("# b"));
    const first = await u.add(u.inner);
    await u.sync(first, u.inner);
    const ids = u.ids(first);
    await u.off(u.inner);
    const second = await u.add(u.outer);
    await replaceWhole(path.join(u.inner, "a.md"), long("# 很久以后来的另一篇"));
    clock += 31 * 24 * 60 * 60 * 1000;
    const late = await u.sync(second, u.outer);
    assert.deepEqual([late.moved.map((each) => each.fileId), late.made], [[ids["b.md"]], ["笔记/a.md"]]);
    await u.reg.close();
  }
  {
    // A Gallery document whose file changed and does not read: not known to be that document, so not taken for it.
    const t = await place("unread");
    await write(path.join(t.inner, "a.html"), gallery("a", NATIVE));
    const one = await t.add(t.inner);
    await t.sync(one, t.inner);
    await t.opened(one, t.inner);
    const id = t.reg.at(one, "a.html").fileId;
    await t.off(t.inner);
    await replaceWhole(path.join(t.inner, "a.html"), gallery("改过的 a", NATIVE));
    const two = await t.add(t.outer);
    const done = await t.sync(two, t.outer, { readOf: async () => null });
    assert.deepEqual([done.moved, done.made], [[], ["笔记/a.html"]]);
    assert.equal(t.reg.get(id).folderId, one);
    await t.reg.close();
    // Written in place (the same inode at the same path), it is that document though it does not read.
    const u = await place("unread-in-place");
    await write(path.join(u.inner, "a.html"), gallery("a", NATIVE));
    const first = await u.add(u.inner);
    await u.sync(first, u.inner);
    await u.opened(first, u.inner);
    const ids = u.ids(first);
    await u.off(u.inner);
    await fs.appendFile(path.join(u.inner, "a.html"), "<!-- more -->\n");
    const second = await u.add(u.outer);
    await u.sync(second, u.outer, { readOf: async () => null });
    assert.deepEqual(u.ids(second), under("笔记", ids));
    await u.reg.close();
  }

  // ---------- there and back, with a record of its own gone at the path ----------
  // The folder added again keeps the records it had, one gone at a path among them. What the other knew of the file there since comes first.
  {
    // Renamed over another before all this: the one of that name is gone, the other is it now, there and back.
    const t = await place("renamed-over-before");
    const at = (relative) => path.join(t.inner, relative);
    for (const name of ["a", "b"]) await write(at(`${name}.md`), long(`# ${name}`));
    const one = await t.add(t.inner);
    await t.sync(one, t.inner);
    const { "b.md": b } = t.ids(one);
    await fs.rm(at("a.md"));
    await fs.rename(at("b.md"), at("a.md"));
    await t.sync(one, t.inner);
    assert.deepEqual(t.ids(one), { "a.md": b });
    await t.off(t.inner);
    const two = await t.add(t.outer);
    await t.sync(two, t.outer);
    assert.deepEqual(t.ids(two), { "笔记/a.md": b });
    await t.off(t.outer);
    await t.add(t.inner);
    await t.sync(one, t.inner);
    assert.deepEqual(t.ids(one), { "a.md": b }, "not the document that had the name before");
    await t.reg.close();
  }
  {
    // Deleted in the one, another made at its place while the other is the column; saved whole on the way back, or not.
    for (const whole of [false, true]) {
      const t = await place(`made-anew-${whole}`);
      const file = path.join(t.inner, "a.md");
      await write(file, long("# a"));
      const two = await t.add(t.outer);
      await t.sync(two, t.outer);
      const first = t.reg.at(two, "笔记/a.md").fileId;
      await fs.rm(file);
      await t.sync(two, t.outer);
      await t.off(t.outer);
      const one = await t.add(t.inner);
      await write(file, long("# 新的 a"));
      await t.sync(one, t.inner);
      const made = t.reg.at(one, "a.md").fileId;
      assert.notEqual(made, first);
      await t.off(t.inner);
      if (whole) await replaceWhole(file, long("# 新的 a，又存了一次"));
      await t.add(t.outer);
      await t.sync(two, t.outer);
      assert.deepEqual(t.ids(two), { "笔记/a.md": made }, `the document that is there${whole ? ", saved whole" : ""}`);
      await t.reg.close();
    }
  }
  {
    // A copy of a Gallery document (the same Native ID) whose original was deleted, of the original's name in another folder.
    const t = await place("copy-of-one-gone");
    const at = (relative) => path.join(t.inner, relative);
    await write(at("one/doc.html"), gallery("a", NATIVE));
    await write(at("two/doc.html"), gallery("a", NATIVE));
    const one = await t.add(t.inner);
    await t.sync(one, t.inner);
    await t.opened(one, t.inner);
    const copy = t.reg.at(one, "two/doc.html").fileId;
    await fs.rm(at("one/doc.html"));
    await t.sync(one, t.inner);
    await t.off(t.inner);
    const two = await t.add(t.outer);
    await t.sync(two, t.outer);
    await t.off(t.outer);
    await t.add(t.inner);
    await t.sync(one, t.inner);
    assert.deepEqual(t.ids(one), { "two/doc.html": copy });
    await t.reg.close();
  }
  {
    // Another document put at the place of one there while the other was the column: each its own on the way back.
    const t = await place("another-there-since");
    const file = path.join(t.inner, "a.html");
    await write(file, gallery("a", NATIVE));
    const one = await t.add(t.inner);
    await t.sync(one, t.inner);
    await t.opened(one, t.inner);
    const first = t.reg.at(one, "a.html").fileId;
    await t.off(t.inner);
    await replaceWhole(file, gallery("b", OTHER));
    const two = await t.add(t.outer);
    await t.sync(two, t.outer);
    const other = t.reg.at(two, "笔记/a.html").fileId;
    assert.notEqual(other, first);
    await t.off(t.outer);
    await t.add(t.inner);
    await t.sync(one, t.inner);
    assert.deepEqual(t.ids(one), { "a.html": other });
    assert.equal(t.reg.get(first).state, "missing");
    await t.reg.close();
  }
  {
    // Put in the recycle bin, and back from it (the same file) once the folder around it is the column.
    let clock = Date.now();
    const t = await place("back-from-the-bin", { now: () => clock });
    const file = path.join(t.inner, "a.md");
    await write(file, long("# a"));
    const one = await t.add(t.inner);
    await t.sync(one, t.inner);
    const { "a.md": a } = t.ids(one);
    await fs.rename(file, path.join(t.base, "bin"));
    await t.sync(one, t.inner);
    await t.off(t.inner);
    const two = await t.add(t.outer);
    await t.sync(two, t.outer);
    clock += 10 * 60 * 1000;
    await fs.rename(path.join(t.base, "bin"), file);
    await t.sync(two, t.outer);
    assert.deepEqual(t.ids(two), { "笔记/a.md": a });
    await t.reg.close();
  }
  // ---------- what only looks like it ----------
  {
    // A hard link of a document is another path of the same file: the document stays at its own, though the link is read first.
    const t = await place("hard-link");
    await write(path.join(t.inner, "a.md"), long("# a"));
    const one = await t.add(t.inner);
    await t.sync(one, t.inner);
    const { "a.md": a } = t.ids(one);
    await t.off(t.inner);
    await fs.link(path.join(t.inner, "a.md"), path.join(t.inner, "0.md"));
    const two = await t.add(t.outer);
    await t.sync(two, t.outer, { present: new Map([["笔记/0.md", "markdown"]]), partial: [""], defer: true });
    await t.sync(two, t.outer);
    assert.equal(t.ids(two)["笔记/a.md"], a);
    assert.notEqual(t.ids(two)["笔记/0.md"], a);
    await t.reg.close();
  }
  {
    // Renamed onto the name of one just deleted: NTFS gives the file that name's time of making (tunnelling; said here by hand, as not
    // every disk does it). It is the one renamed, or, written meanwhile too, a new one: never the one deleted.
    for (const written of [false, true]) for (const inwards of [false, true]) {
      const t = await place(`tunnelled-${written}-${inwards}`);
      const [from, to] = inwards ? [t.outer, t.inner] : [t.inner, t.outer];
      const name = (folder, relative) => (folder === t.outer ? `笔记/${relative}` : relative);
      for (const each of ["a", "b"]) await write(path.join(t.inner, `${each}.md`), long(`# ${each}`));
      const one = await t.add(from);
      await t.sync(one, from);
      const [a, b] = ["a.md", "b.md"].map((relative) => t.ids(one)[name(from, relative)]);
      const born = (await evidenceAt(path.join(t.inner, "a.md"))).birthtimeNs;
      await t.off(from);
      await fs.rm(path.join(t.inner, "a.md"));
      await fs.rename(path.join(t.inner, "b.md"), path.join(t.inner, "a.md"));
      if (written) await fs.appendFile(path.join(t.inner, "a.md"), "more\n");
      const two = await t.add(to);
      const statOf = async (relative) => ({ ...(await evidenceAt(path.join(to, ...relative.split("/")))), birthtimeNs: born });
      await t.sync(two, to, { statOf, present: await t.list(to), partial: [""], defer: true });
      await t.sync(two, to, { statOf });
      const id = t.ids(two)[name(to, "a.md")];
      assert.notEqual(id, a, "the id of the one deleted never another's");
      if (!written) assert.equal(id, b);
      await t.reg.close();
    }
  }

  // ---------- the runtime of the folder taken off, still open ----------
  {
    const t = await place("still-open");
    await write(path.join(t.inner, "a.md"), long("# a"));
    const one = await t.add(t.inner);
    await t.sync(one, t.inner);
    const id = t.reg.at(one, "a.md").fileId;
    await t.off(t.inner);
    const two = await t.add(t.outer);
    await t.sync(two, t.outer);
    const late = await t.sync(one, t.inner); // (a server lets go of it within half a second)
    assert.deepEqual([late.made, late.moved, t.ids(one)], [[], [], {}], "it makes no record of a file that is the other's now");
    assert.equal(t.reg.at(two, "笔记/a.md").fileId, id);
    oneEach(t, [[one, t.inner], [two, t.outer]]);
    await t.reg.close();
  }

  // ---------- one file registered by itself (a command with no server; a file registered as it is first used) ----------
  {
    const t = await place("one-file", { listed: (relative) => !/\.txt$/.test(relative) });
    await write(path.join(t.inner, "a.md"), long("# a"));
    await write(path.join(t.inner, "换过.md"), long("# b"));
    await write(path.join(t.inner, "c.html"), gallery("c", NATIVE));
    const one = await t.add(t.inner);
    await t.sync(one, t.inner);
    await t.opened(one, t.inner);
    const ids = t.ids(one);
    await t.off(t.inner);
    await replaceWhole(path.join(t.inner, "换过.md"), long("# 换过"));
    await replaceWhole(path.join(t.inner, "c.html"), gallery("改了", OTHER));
    const two = await t.add(t.outer);
    const evidence = async (relative) => {
      const file = path.join(t.outer, ...relative.split("/"));
      return { ...(await evidenceAt(file)), ...contentEvidence(await fs.readFile(file), relative) };
    };
    const register = async (relative, rest = {}) => t.reg.register({ folderId: two, relativePath: relative, evidence: await evidence(relative), format: "markdown", ...rest });
    assert.equal((await register("笔记/a.md")).fileId, ids["a.md"], "its record along, by its inode");
    assert.equal((await register("笔记/a.md")).fileId, ids["a.md"], "and there from then on");
    const made = await register("笔记/换过.md");
    assert.notEqual(made.fileId, ids["换过.md"], "a file Gallery itself just made at the path (新建, 复制): a new document");
    await t.reg.mark(made.fileId, "missing");
    const id = t.reg.get(ids["换过.md"]);
    assert.deepEqual([id.folderId, id.state], [one, "present"]);
    await t.reg.close();
    // Found there, by its path too.
    const u = await place("one-found");
    await write(path.join(u.inner, "换过.md"), long("# b"));
    await write(path.join(u.inner, "c.html"), gallery("c", NATIVE));
    const first = await u.add(u.inner);
    await u.sync(first, u.inner);
    await u.opened(first, u.inner);
    const were = u.ids(first);
    await u.off(u.inner);
    await replaceWhole(path.join(u.inner, "换过.md"), long("# 换过"));
    await replaceWhole(path.join(u.inner, "c.html"), gallery("改了", OTHER));
    await u.add(u.outer);
    const { mountFile } = await import("../../src/server/file-mount.mjs");
    const open = async (relative) => {
      const mounted = await mountFile(path.join(u.inner, relative), { data: u.data, registry: u.reg, server: null });
      await mounted.close?.();
      return mounted;
    };
    assert.equal((await open("换过.md")).fileId, were["换过.md"], "a file a command opens: the document it was");
    const other = await open("c.html");
    assert.ok(other.fileId && other.fileId !== were["c.html"], "another Gallery document there: its own id");
    await u.reg.close();
  }

  // ---------- killed in the middle ----------
  {
    const t = await place("killed");
    const names = Array.from({ length: 60 }, (_, at) => `n${String(at).padStart(2, "0")}.md`);
    for (const name of names) await write(path.join(t.inner, name), long(`# ${name}`));
    const one = await t.add(t.inner);
    await t.sync(one, t.inner);
    const ids = t.ids(one);
    await t.off(t.inner);
    for (const name of names.slice(40, 50)) await replaceWhole(path.join(t.inner, name), long(`# ${name} 换过`));
    const two = await t.add(t.outer);
    await t.reg.close();
    // A process that takes in the first half as a first read does, and is killed as it takes in the rest.
    const script = path.join(t.base, "take.mjs");
    const source = (relative) => JSON.stringify(new URL(`../../src/${relative}`, import.meta.url).href);
    await fs.writeFile(script, `
      import fs from "node:fs";
      import path from "node:path";
      const { contentEvidence, createFileRegistry, evidenceAt } = await import(${source("server/file-registry.mjs")});
      const [, , data, root, id] = process.argv;
      const reg = createFileRegistry({ data });
      const names = fs.readdirSync(path.join(root, "笔记")).sort().map((name) => ["笔记/" + name, "markdown"]);
      const at = (relative) => path.join(root, ...relative.split("/"));
      const options = { full: true, readOf: async (relative) => contentEvidence(fs.readFileSync(at(relative)), relative) };
      await reg.reconcile(id, new Map(names.slice(0, 30)), { ...options, statOf: (relative) => evidenceAt(at(relative)), partial: [""], defer: true });
      let looked = 0;
      await reg.reconcile(id, new Map(names), { ...options, statOf: (relative) => (++looked === 45 ? process.kill(process.pid, "SIGKILL") : evidenceAt(at(relative))) });
      process.exit(3);
    `);
    const code = await new Promise((resolve) => spawn(process.execPath, [script, t.data, t.outer, two], { env: process.env, stdio: ["ignore", "ignore", "inherit"] }).on("exit", (status, signal) => resolve(signal ?? status)));
    assert.ok(code === "SIGKILL" || code === 1, `killed (${code})`);
    await t.reopen();
    const half = Object.keys(t.ids(two)).length;
    assert.deepEqual([half, Object.keys(t.ids(one)).length], [30, 30], "the half it had taken in is the new folder's, the rest still the old one's");
    oneEach(t, [[one, t.inner], [two, t.outer]]);
    await t.sync(two, t.outer);
    assert.deepEqual(t.ids(two), under("笔记", ids), "started again: every document with its id");
    assert.deepEqual(t.ids(one), {});
    await t.reg.close();
  }

  // ---------- which of the two it is ----------
  {
    const t = await place("refused");
    const options = { data: t.data, home: path.join(temporary, "nobody") };
    await fs.mkdir(path.join(t.outer, "项目"), { recursive: true });
    await t.add(t.inner);
    assert.deepEqual(await folderRefusal(t.outer, options), { reason: "overlap", other: "inside", count: 1, root: t.inner }, "one added is inside it");
    assert.deepEqual(await folderRefusal(path.join(t.inner), options).then((refusal) => refusal.reason), "added");
    await fs.mkdir(path.join(t.inner, "深"), { recursive: true });
    assert.deepEqual(await folderRefusal(path.join(t.inner, "深"), options), { reason: "overlap", other: "around", root: t.inner }, "it is inside one added");
    await t.add(path.join(t.outer, "项目"));
    assert.deepEqual(await folderRefusal(t.outer, options), { reason: "overlap", other: "inside", count: 2, root: t.inner }, "two inside it: how many");
    await t.reg.close();
  }

  // ---------- through a server, as the sidebar does it ----------
  {
    const base = path.join(temporary, "server");
    const data = path.join(base, "data");
    const mine = path.join(base, "我的文档");
    process.env.GALLERY_DATA_DIR = data;
    process.env.GALLERY_ASSETS_DIR = path.join(base, "assets");
    process.env.GALLERY_DEFAULT_WORKSPACE = mine;
    delete process.env.GALLERY_DEFAULT_FOLDER;
    process.env.GALLERY_SYSTEM_TRASH = path.join(base, "trash");
    await fs.mkdir(base, { recursive: true });
    const outer = path.join(await fs.realpath(base), "桌面");
    const inner = path.join(outer, "笔记");
    await write(path.join(inner, "周报.md"), long("# 周报"));
    await write(path.join(inner, "深", "换过.md"), long("# 换过"));
    await write(path.join(inner, "方案.html"), gallery("方案", NATIVE));
    await write(path.join(outer, "外面.md"), long("# 外面"));
    const { startProductionServer } = await import("../../src/server/production.mjs");
    let server = await startProductionServer({ port: 0, web: null, signals: false, log: quiet });
    try {
      const origin = () => `http://127.0.0.1:${server.port}`;
      let token = null;
      const post = async (pathname, body) => {
        token ??= (await (await fetch(`${origin()}/__gallery/workspace/info`)).json()).token;
        const answer = await fetch(`${origin()}${pathname}`, { method: "POST", headers: { Origin: origin(), "Content-Type": "application/json", "X-Gallery-Token": token }, body: JSON.stringify(body) });
        return { status: answer.status, body: await answer.json().catch(() => null) };
      };
      const get = async (pathname) => {
        const answer = await fetch(`${origin()}${pathname}`);
        return { status: answer.status, body: await answer.text() };
      };
      const add = async (folder) => {
        const answer = await post("/__gallery/workspace/folder-add", { path: folder, after: null });
        assert.equal(answer.status, 200, JSON.stringify(answer.body));
        return answer.body.id;
      };
      const locate = async (project, relative) => (await post(`/~${project}/__gallery/folder/locate`, { path: relative })).body?.doc?.id ?? null;
      const files = ["周报.md", "深/换过.md", "方案.html"];
      const idsOf = async (project, prefix = "") => {
        const ids = {};
        for (const relative of files) ids[relative] = await locate(project, `${prefix}${relative}`); // (one after another: the first opens the folder's runtime)
        return ids;
      };
      const project = await add(inner);
      const ids = await idsOf(project);
      assert.ok(Object.values(ids).every(Boolean), JSON.stringify(ids));

      // What is kept of a document: an icon that is a picture, notes, a version.
      const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
      const uploaded = await post(`/~${project}/__gallery/edit/upload`, { slug: ids["周报.md"], kind: "icon", name: "i.png", data: PNG.toString("base64") });
      assert.equal(uploaded.status, 200, JSON.stringify(uploaded.body));
      assert.equal((await post(`/~${project}/__gallery/workspace/icon`, { slug: ids["周报.md"], icon: uploaded.body.path })).status, 200);
      const states = path.join(data, "documents", ids["周报.md"]);
      await write(path.join(states, "history", "20261201T000000000Z-aaaaaaaaaaaaaaaa.md"), long("# 周报的旧版"));
      const picture = `/__gallery/folder/icon?value=${encodeURIComponent(uploaded.body.path)}`;
      assert.equal((await get(`/~${project}${picture}`)).status, 200);

      // Refused while it is added, in the words of the card.
      for (const route of ["folder-preview", "folder-add"]) {
        const refused = await post(`/__gallery/workspace/${route}`, { path: outer });
        assert.deepEqual([refused.status, refused.body.reason, refused.body.message], [409, "overlap", "「笔记」已经单独添加了。先移除那一栏再添加，历史版本和批注会跟过来"], route);
      }
      const within = await post("/__gallery/workspace/folder-preview", { path: path.join(inner, "深") });
      assert.deepEqual([within.status, within.body.reason, within.body.message], [409, "overlap", "它已经在「笔记」那一栏里了。想单独占一栏，先移除「笔记」再添加，历史版本和批注会跟过来"]);
      const home = await post("/__gallery/workspace/folder-preview", { path: base });
      assert.equal(home.body.reason, "data", "(the data folder's own reason comes first)");

      // Taken off, a file replaced whole, the folder around it added: the same documents.
      const wanted = async (id, prefix) => {
        let got = null;
        const done = await waitFor(async () => JSON.stringify(got = await idsOf(id, prefix)) === JSON.stringify(ids));
        assert.ok(done, `the ids along: ${JSON.stringify(got)}, not ${JSON.stringify(ids)}`);
      };
      assert.equal((await post("/__gallery/workspace/folder-remove", { id: project })).status, 200);
      await replaceWhole(path.join(inner, "深", "换过.md"), long("# 换过了"));
      const around = await add(outer);
      await wanted(around, "笔记/");
      const page = await get(`/~${around}/generated/${ids["周报.md"]}.html`);
      assert.equal(page.status, 200);
      assert.ok(page.body.includes("folder/icon?value="), "its icon on its page");
      assert.equal((await get(`/~${around}${picture}`)).status, 200, "the picture of its icon, kept with the folder it came from");
      const versions = await post(`/~${around}/__gallery/edit/history`, { slug: ids["周报.md"], action: "versions", all: true });
      assert.ok(JSON.stringify(versions.body).includes("20261201T000000000Z"), JSON.stringify(versions.body)?.slice(0, 400));
      const entry = `~${project}/${ids["周报.md"]}`;
      const resolved = JSON.parse((await get(`/__gallery/workspace/resolve?entry=${encodeURIComponent(entry)}`)).body);
      assert.deepEqual([resolved.files[0].key, resolved.files[0].missing ?? false], [`~${around}/${ids["周报.md"]}`, false], "a tab or a favorite of it goes on by its id");

      // Undone, and once more across a restart of the server.
      assert.equal((await post("/__gallery/workspace/folder-remove", { id: around })).status, 200);
      assert.equal(await add(inner), project, "the folder itself back under its own id");
      await wanted(project, "");
      assert.equal((await post("/__gallery/workspace/folder-remove", { id: project })).status, 200);
      await server.close();
      token = null;
      await addFolder(outer, { data });
      server = await startProductionServer({ port: 0, web: null, signals: false, log: quiet });
      await wanted(around, "笔记/");
    } finally {
      await server.close();
    }
  }

  // ---------- by the commands, with no server ----------
  {
    const base = path.join(temporary, "commands");
    const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
    await fs.mkdir(base, { recursive: true });
    const outer = path.join(await fs.realpath(base), "桌面");
    const inner = path.join(outer, "笔记");
    await write(path.join(inner, "a.md"), long("# a"));
    await write(path.join(inner, "b.md"), long("# b"));
    // A Gallery document past what a command reads of a Markdown file (2 MB), as one with its pictures in it is.
    const large = (title) => gallery(title, NATIVE).replace("</main>", `<p>${"字".repeat(800_000)}</p></main>`);
    await write(path.join(inner, "c.html"), large("c"));
    const env = { ...process.env, GALLERY_DATA_DIR: path.join(base, "data"), GALLERY_ASSETS_DIR: path.join(base, "assets"), GALLERY_DEFAULT_WORKSPACE: path.join(base, "我的文档"), GALLERY_NO_BROWSER: "1", GALLERY_NO_SYSTEM_OPEN: "1", GALLERY_NO_UPDATE_CHECK: "1", GALLERY_NO_AUTOSTART: "1" };
    const run = (...args) => new Promise((resolve) => execFile(process.execPath, [path.join(root, "src", "cli", "bin.mjs"), ...args], { env, cwd: base, maxBuffer: 1 << 25 }, (error, stdout, stderr) => resolve({ code: error ? error.code : 0, stdout, stderr })));
    const ok = async (...args) => {
      const answer = await run(...args);
      assert.equal(answer.code, 0, `${args.join(" ")}: ${answer.stderr}${answer.stdout}`);
      return answer.stdout;
    };
    const idsIn = async (folder) => {
      const { documents } = JSON.parse(await ok("list", "--folder", folder, "--json")).folders[0];
      return Object.fromEntries(["a.md", "b.md", "c.html"].map((name) => [name, documents.find((each) => path.basename(each.path) === name)?.doc ?? null]));
    };
    await ok("folder", "add", inner);
    await ok("read", path.join(inner, "c.html"), "--format", "text"); // its Native ID known from here
    const ids = await idsIn(inner);
    assert.ok(Object.values(ids).every(Boolean), JSON.stringify(ids));
    const holding = await run("folder", "add", outer);
    assert.equal(holding.code, 1);
    assert.ok(holding.stderr.includes("「笔记」已经单独添加了。先移除那一栏再添加，历史版本和批注会跟过来") && holding.stderr.includes(inner), holding.stderr);
    await fs.mkdir(path.join(inner, "深"));
    const inside = await run("folder", "add", path.join(inner, "深"));
    assert.ok(inside.code === 1 && inside.stderr.includes("它已经在「笔记」那一栏里了"), inside.stderr);
    await ok("folder", "remove", inner);
    await replaceWhole(path.join(inner, "b.md"), long("# b 换过"));
    await replaceWhole(path.join(inner, "c.html"), large("c 换过"));
    await ok("folder", "add", outer);
    assert.deepEqual(await idsIn(outer), ids, "the same documents, by the commands");
    assert.ok(!existsSync(path.join(outer, ".gallery")), "nothing of Gallery's in the folder");
  }
} finally {
  for (const [name, value] of Object.entries(kept)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
}

console.log("Checked one folder inside another: a column taken off and the folder around it (or in it) added, and undone, its documents' ids along (by inode, by the very path where a file was replaced whole, half-way killed, one file by itself, a server, the commands); another document, another disk or folder, an inode used again, a folder still added, one beside it: never; and what is said of each way.");
