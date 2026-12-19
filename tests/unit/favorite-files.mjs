import "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { newFolderId } from "../../src/core/ids.mjs";
import { createRequestCheck } from "../../src/server/request-check.mjs";
import { createDocumentStates } from "../../src/server/document-states.mjs";
import { entryNow, favoritable, resolvedFavorites } from "../../src/server/favorite-files.mjs";
import { contentEvidence, createFileRegistry, evidenceAt } from "../../src/server/file-registry.mjs";
import { fileReferences, moveReferences, referencesTo } from "../../src/server/file-references.mjs";
import { mergeFavorites } from "../../src/shared/favorite-merge.mjs";
import { changeFavorites, favoritesFile, readFavorites } from "../../src/shared/favorites.mjs";
import { dataDirectory, internalWorkspace } from "../../src/shared/gallery-paths.mjs";
import { FOLDER_ENTRY, fileOfEntry, isFolderEntry } from "../../src/shared/project-id.mjs";
import { OLD_MARK, oldWorkspaceId } from "../fixtures/migration/old-workspace.mjs";
import { createWorkspaceService } from "../../src/workbench/service.mjs";

// Stage 3f (docs/folders.md "Favorites"; src/server/favorite-files.mjs): the
// sidebar's 收藏 of the documents of the added folders. An entry "~fp-<folder id>/<file id>" kept by every reader and writer of
// favorites.json (the one gallery migrate writes too), each one resolved to where its file is now (renamed, moved to another
// folder, merged) or shown missing (gone, in the bin, its folder removed or away) and coming back with its file; a star put only on
// an added folder's document; the list's owner (Gallery's own place in the data folder, its key ws- and six hex digits of that path)
// the same whatever the default folder is, removed, changed or restarted; the favorite command of the app host's service taking
// folder entries.

const defaultBefore = { folder: process.env.GALLERY_DEFAULT_FOLDER, workspace: process.env.GALLERY_DEFAULT_WORKSPACE };
const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "gallery-favorite-files-"));
const write = async (file, text) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, text);
};
const quiet = { warn() {}, info() {} };
const long = (words) => `${words}\n\n${"Words enough for a content hash to tell which file this is, line after line.\n".repeat(16)}`;
const gallery = (id, title) => `<!doctype html><html><head><meta name="gallery:format" content="gallery-html/1"><meta name="gallery:id" content="${id}"><title>${title}</title></head><body><main class="doc-page"><h1 class="doc-title">${title}</h1><p>正文</p></main></body></html>`;

// Two registered folders over one data folder, driven as their runtimes drive the registry (tests/unit/file-registry-3p.mjs's).
async function pair(name) {
  const data = path.join(temporary, name, "data");
  const roots = { [newFolderId()]: path.join(temporary, name, "A"), [newFolderId()]: path.join(temporary, name, "B") };
  const [A, B] = Object.keys(roots);
  for (const root of Object.values(roots)) await fs.mkdir(root, { recursive: true });
  const states = createDocumentStates({ data });
  const reg = createFileRegistry({ data, rootOf: (id) => roots[id] ?? null, states, logger: quiet });
  const at = (folder, relative) => path.join(roots[folder], ...relative.split("/"));
  const list = async (folder) => {
    const present = new Map();
    for (const entry of await fs.readdir(roots[folder], { withFileTypes: true, recursive: true })) {
      if (!entry.isFile()) continue;
      const relative = path.relative(roots[folder], path.join(entry.parentPath ?? entry.path, entry.name)).split(path.sep).join("/");
      if (/\.(md|html|csv)$/i.test(relative)) present.set(relative, /\.html$/i.test(relative) ? "gallery-html" : /\.csv$/i.test(relative) ? "csv" : "markdown");
    }
    return present;
  };
  const sync = async (folder) => reg.reconcile(folder, await list(folder), {
    full: true, statOf: (relative) => evidenceAt(at(folder, relative)), readOf: async (relative) => contentEvidence(await fs.readFile(at(folder, relative)), relative),
  });
  const entryOf = (folder, relative) => `~fp-${folder}/${reg.at(folder, relative).fileId}`;
  return { data, roots, A, B, at, reg, sync, entryOf };
}

try {
  // ---------- the entry's shape ----------
  {
    const folder = newFolderId(), file = "a".repeat(26);
    const entry = `~fp-${folder}/${file}`;
    assert.ok(isFolderEntry(entry) && FOLDER_ENTRY.test(entry));
    assert.equal(fileOfEntry(entry), file);
    for (const not of ["plan", "~ws-abcdef/plan", `~fp-${folder}/short`, `~fp-${folder}/${file}/x`, `fp-${folder}/${file}`, 7, null]) {
      assert.equal(isFolderEntry(not), false, `${not}: not a folder's document's entry`);
      assert.equal(fileOfEntry(not), null);
    }
  }

  // ---------- favorites.json: folder entries kept by every reader and writer, as gallery migrate writes them ----------
  {
    process.env.GALLERY_DEFAULT_WORKSPACE = path.join(temporary, "home");
    delete process.env.GALLERY_DEFAULT_FOLDER;
    const doc = `~fp-${newFolderId()}/${"i".repeat(26)}`;
    const second = `~fp-${newFolderId()}/${"m".repeat(26)}`;
    // One list, the data folder's (the key of Gallery's own place, never made); a folder's document's entry read as it is, once, no
    // workspace's slug among them; what no page lists kept as stored (the security review of 5a-A, M1: an old workspace's entry not
    // migrated yet), a writer dropping only what it is asked to.
    const key = oldWorkspaceId(internalWorkspace());
    await write(favoritesFile(), JSON.stringify({ version: 1, workspaces: { [key]: ["plan", doc, "~fp-bad/entry", doc] } }));
    assert.deepEqual(await readFavorites(), [doc], "a folder's document's entry read as it is, once; none else");
    assert.deepEqual(await changeFavorites({ add: [second] }), { favorites: [doc, second], changed: true });
    assert.deepEqual(await changeFavorites({ remove: [doc] }), { favorites: [second], changed: true });
    assert.deepEqual(JSON.parse(await fs.readFile(favoritesFile(), "utf8")).workspaces[key], ["plan", "~fp-bad/entry", second], "the entries no page lists kept as stored");
    // What names a file: the favorite keeps its record past the 30 days' cleanup, and is among the delete's 受影响的引用.
    assert.ok(fileReferences({ data: dataDirectory() }).has("m".repeat(26)));
    assert.deepEqual(referencesTo("m".repeat(26), { data: dataDirectory() }), [{ kind: "favorite", entry: second }]);
    // A browser's three-way merge keeps folder entries as any other (its order the browser's).
    assert.deepEqual(mergeFavorites({ local: [second, "plan"], seen: ["plan", second], server: ["plan", second, doc] }).favorites, [second, "plan", doc]);
    await fs.rm(favoritesFile());
  }

  // ---------- resolved: where each file is now, or missing, and back with its file ----------
  {
    const t = await pair("resolve");
    await write(t.at(t.A, "周报.md"), long("# 周报"));
    await write(t.at(t.A, "访谈.html"), gallery("n-interview", "访谈"));
    await write(t.at(t.A, "数据/订单.csv"), "a,b\n1,2\n");
    await write(t.at(t.A, "去掉.md"), long("# 去掉"));
    await write(t.at(t.B, "别处.md"), long("# 别处"));
    await t.sync(t.A);
    await t.sync(t.B);
    const weekly = t.entryOf(t.A, "周报.md"), interview = t.entryOf(t.A, "访谈.html"), orders = t.entryOf(t.A, "数据/订单.csv"), dropped = t.entryOf(t.A, "去掉.md"), elsewhere = t.entryOf(t.B, "别处.md");
    let registered = new Set([t.A, t.B]);
    let away = new Set();
    const shown = (entries) => resolvedFavorites(entries, { files: t.reg, folderOf: (id) => (registered.has(id) ? { id } : null), there: (id) => !away.has(id) });
    const pick = (item) => ({ key: item.key, path: item.path, name: item.name, format: item.format, missing: item.missing, why: item.why });

    // Present: its folder, path, name and format; the entries of no folder's document (a workspace's slug) not its business.
    const first = shown(["plan", weekly, interview, orders]);
    assert.deepEqual(first.map(pick), [
      { key: weekly, path: "周报.md", name: "周报.md", format: "markdown", missing: undefined, why: undefined },
      { key: interview, path: "访谈.html", name: "访谈.html", format: "gallery-html", missing: undefined, why: undefined },
      { key: orders, path: "数据/订单.csv", name: "订单.csv", format: "csv", missing: undefined, why: undefined },
    ]);
    assert.equal(first[0].folder, `fp-${t.A}`);
    assert.equal(first[0].file, fileOfEntry(weekly));
    for (const entry of [weekly, interview, orders]) assert.ok(favoritable(t.reg.get(fileOfEntry(entry)), { folderOf: (id) => (registered.has(id) ? {} : null) }), "a present document of an added folder: a star may go on it");

    // Renamed and moved within its folder: the registry follows it, the entry is the same.
    await fs.mkdir(t.at(t.A, "归档"), { recursive: true });
    await fs.rename(t.at(t.A, "周报.md"), t.at(t.A, "归档/第 48 周.md"));
    await t.sync(t.A);
    const [renamed] = shown([weekly]);
    assert.deepEqual([renamed.key, renamed.path, renamed.name, renamed.missing], [weekly, "归档/第 48 周.md", "第 48 周.md", undefined], "renamed: the same entry, its new name");
    assert.equal(entryNow(weekly, { files: t.reg }), weekly);

    // Moved into the other folder (Gallery's move: the registry's record moved, document-lifecycle renames favorites.json): named anew.
    await fs.rename(t.at(t.A, "归档/第 48 周.md"), t.at(t.B, "第 48 周.md"));
    await t.reg.move(fileOfEntry(weekly), { folderId: t.B, relativePath: "第 48 周.md" });
    const moved = `~fp-${t.B}/${fileOfEntry(weekly)}`;
    assert.equal(entryNow(weekly, { files: t.reg }), moved, "the entry its file has now: the other folder's");
    const [across] = shown([weekly]);
    assert.deepEqual([across.entry, across.key, across.folder, across.path, across.missing], [weekly, moved, `fp-${t.B}`, "第 48 周.md", undefined], "the stored entry and the one it goes by now");
    // The stored list renamed so (projects.mjs favoritesSettled, every list of favorites.json), the order kept.
    await write(path.join(t.data, "favorites.json"), JSON.stringify({ version: 1, workspaces: { "ws-000000": [interview, weekly, "plan"] } }));
    assert.equal(await moveReferences(new Map([[weekly, entryNow(weekly, { files: t.reg })]]), { data: t.data }), 1);
    assert.deepEqual(JSON.parse(await fs.readFile(path.join(t.data, "favorites.json"), "utf8")).workspaces["ws-000000"], [interview, moved, "plan"]);
    // Two entries of one file (the stored one and the one it goes by now): shown once, the first.
    assert.deepEqual(shown([weekly, moved, interview]).map((item) => item.key), [moved, interview], "one file once");

    // Merged into another record (the 待确认's 指向它, or the registry's own): named as the record it went into.
    const merged = await t.reg.merge(fileOfEntry(elsewhere), fileOfEntry(dropped));
    assert.ok(merged.record);
    const [into] = shown([elsewhere]);
    assert.equal(into.file, fileOfEntry(dropped), "its file id now: the record it was merged into");
    assert.equal(into.key, `~fp-${merged.record.folderId}/${fileOfEntry(dropped)}`);
    assert.ok(into.merged.includes(fileOfEntry(elsewhere)), "the ids merged into it, for the browser to follow");
    assert.equal(entryNow(elsewhere, { files: t.reg }), into.key);

    // In the bin (Gallery's delete, as the registry marks it): missing, "trashed"; no star may go on it.
    await t.reg.mark(fileOfEntry(interview), "missing", { trashed: "entry-1" });
    const [binned] = shown([interview]);
    assert.deepEqual([binned.missing, binned.why, binned.name, binned.format], [true, "trashed", "访谈.html", "gallery-html"], "what was last known of it: its name, a Gallery document still");
    assert.equal(favoritable(t.reg.get(fileOfEntry(interview)), { folderOf: () => ({}) }), false);
    // Put back: itself again, the same entry.
    await t.reg.mark(fileOfEntry(interview), "present");
    assert.equal(shown([interview])[0].missing, undefined, "put back from the bin: there again");

    // Gone (another program deleted it): missing, "gone"; back when it comes back (the registry matches it by its content).
    const kept = await fs.readFile(t.at(t.A, "数据/订单.csv"));
    await fs.rm(t.at(t.A, "数据/订单.csv"));
    await t.sync(t.A);
    assert.deepEqual([shown([orders])[0].missing, shown([orders])[0].why], [true, "gone"]);
    assert.equal(favoritable(t.reg.get(fileOfEntry(orders)), { folderOf: () => ({}) }), false, "no star on a file that is not there");
    await write(t.at(t.A, "数据/订单.csv"), kept);
    await t.sync(t.A);
    assert.equal(shown([orders])[0].missing, undefined, "back where it was: the same record, the same entry");

    // Its folder removed from the sidebar, then added again; its folder's disk away, then back.
    registered = new Set([t.B]);
    assert.deepEqual([shown([interview])[0].missing, shown([interview])[0].why], [true, "folder"]);
    assert.equal(favoritable(t.reg.get(fileOfEntry(interview)), { folderOf: (id) => (registered.has(id) ? {} : null) }), false, "no star on a document of a folder that is not added");
    registered = new Set([t.A, t.B]);
    away = new Set([t.A]);
    assert.deepEqual([shown([interview])[0].missing, shown([interview])[0].why], [true, "away"]);
    away = new Set();
    assert.equal(shown([interview])[0].missing, undefined);

    // No record of it any more (dropped past the 30 days, or a data folder that never had it): missing, "gone", its folder as written.
    const unknown = `~fp-${t.A}/${"q".repeat(26)}`;
    assert.deepEqual(pick(shown([unknown])[0]), { key: unknown, path: null, name: "", format: null, missing: true, why: "gone" });
    assert.equal(shown([unknown])[0].folder, `fp-${t.A}`);
    assert.equal(entryNow(unknown, { files: t.reg }), unknown, "no record: the entry as it is");
    assert.equal(favoritable(null, { folderOf: () => ({}) }), false);

    // An old layout's folder-shaped document (旧版, gallery migrate's) and a file opened by itself: no star (as no collection takes them).
    assert.equal(favoritable({ folderId: t.A, state: "present", format: "gallery-legacy" }, { folderOf: () => ({}) }), false);
    assert.equal(favoritable({ folderId: null, state: "present", format: "markdown" }, { folderOf: () => ({}) }), false);
    await t.reg.close();
  }

  // ---------- the list's owner: the default folder removed, changed, a restart ----------
  {
    delete process.env.GALLERY_DEFAULT_WORKSPACE;
    const firstFolder = path.join(temporary, "我的文档");
    const secondFolder = path.join(temporary, "另一个默认文件夹");
    await fs.mkdir(firstFolder, { recursive: true });
    await fs.mkdir(secondFolder, { recursive: true });
    process.env.GALLERY_DEFAULT_FOLDER = firstFolder;
    const doc = `~fp-${newFolderId()}/${"q".repeat(26)}`;
    assert.deepEqual(await changeFavorites({ add: [doc] }), { favorites: [doc], changed: true });
    // Another default folder named: the same list.
    process.env.GALLERY_DEFAULT_FOLDER = secondFolder;
    assert.deepEqual(await readFavorites(), [doc], "the default folder changed: the list is the same");
    // The default folder removed (gone from the disk): the same list.
    await fs.rm(secondFolder, { recursive: true });
    assert.deepEqual(await readFavorites(), [doc], "the default folder gone: the list is the same");
    // A restart reads the file again: the same list (nothing in memory).
    const reread = JSON.parse(await fs.readFile(favoritesFile(), "utf8"));
    assert.deepEqual(Object.values(reread.workspaces), [[doc]], "one list, kept under Gallery's own place");
    assert.deepEqual(Object.keys(reread.workspaces), [oldWorkspaceId(internalWorkspace())]);
    // A default folder that is still an old workspace (not migrated) has no list of its own: the one list all the same (its own,
    // under its id, unread until gallery migrate puts it into this one).
    const old = path.join(temporary, "旧的工作区");
    await write(path.join(old, "gallery.json"), `${JSON.stringify(OLD_MARK)}\n`);
    process.env.GALLERY_DEFAULT_FOLDER = old;
    assert.deepEqual(await readFavorites(), [doc], "an old workspace not migrated: the one list");
    process.env.GALLERY_DEFAULT_FOLDER = firstFolder;
    assert.deepEqual(await readFavorites(), [doc], "back to a plain default folder: the list as it was");
    await fs.rm(favoritesFile());
    delete process.env.GALLERY_DEFAULT_FOLDER;
  }

  // ---------- the favorite command: the app host's service takes folder entries named as their files are now ----------
  {
    process.env.GALLERY_DEFAULT_WORKSPACE = path.join(temporary, "service-home");
    const folder = newFolderId();
    const there = `~fp-${folder}/${"e".repeat(26)}`;
    const stale = `~fp-${newFolderId()}/${"y".repeat(26)}`;
    const now = `~fp-${folder}/${"y".repeat(26)}`;
    const gone = `~fp-${folder}/${"u".repeat(26)}`;
    let reads = 0;
    const favorites = {
      canonical: (entry) => (entry === stale ? now : entry),
      addable: (entry) => entry !== gone,
      read: async () => {
        reads++;
        return readFavorites();
      },
    };
    const make = (hooks) => createWorkspaceService({ edits: createRequestCheck({ token: "favorite-files-test-token" }), folders: { preview: async () => ({}), pick: async () => ({ ok: false }), defaultFolder: () => null, ...hooks } });
    const service = make({ favorites });
    const run = async (name, body) => (await service.run(name, body)).slice(0, 2);
    assert.deepEqual((await run("favorite", { add: [there] }))[1], { ok: true, favorites: [there], changed: true });
    assert.deepEqual((await run("favorite", { add: [stale] }))[1].favorites, [there, now], "named as its file is now");
    assert.equal((await run("favorite", { add: [gone] }))[0], 404, "no star on a file that is no added folder's document");
    assert.deepEqual((await run("favorite", { remove: [stale] }))[1].favorites, [there], "taken out by the name the sidebar knew");
    assert.ok(reads >= 3, "the stored list read (and renamed) through the home's hook first");
    // A command's own service (no hook): a folder entry is never added, one stored kept as it is.
    const plain = make({});
    assert.equal((await plain.run("favorite", { add: [`~fp-${folder}/${"4".repeat(26)}`] }))[0], 404);
    assert.deepEqual(await readFavorites(), [there], "the one stored kept as it is");
    assert.equal((await plain.run("favorite", { add: "x" }))[0], 400);
    await fs.rm(favoritesFile());
  }

  console.log("favorite-files: ok");
} finally {
  for (const [key, value] of [["GALLERY_DEFAULT_FOLDER", defaultBefore.folder], ["GALLERY_DEFAULT_WORKSPACE", defaultBefore.workspace]]) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  await fs.rm(temporary, { recursive: true, force: true, maxRetries: 5 });
}
