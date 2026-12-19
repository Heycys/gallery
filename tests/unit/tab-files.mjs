import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { newFolderId } from "../../src/core/ids.mjs";
import { createDocumentStates } from "../../src/server/document-states.mjs";
import { resolvedEntries, resolvedFavorites } from "../../src/server/favorite-files.mjs";
import { contentEvidence, createFileRegistry, evidenceAt } from "../../src/server/file-registry.mjs";
import { fileOfEntry } from "../../src/shared/project-id.mjs";

// TB7 (docs/workbench.md "A tab follows its file"; src/server/favorite-files.mjs resolvedEntries, projects.mjs GET
// /__gallery/workspace/resolve): what a window's tabs ask of the files they hold, in one request, as the favorites resolve theirs:
// one answer an entry asked, in their order (two entries of one file both answered, as two tabs may ask both while one follows),
// by the file's id (renamed, moved into another folder, merged into another record: where it is now; never a file of the same
// name), or missing and why (gone, in the bin, its folder removed or away), back with its file. The route: GET alone, the Host
// checked, the words not a folder's document's entry left out, at most RESOLVE_MOST, a renamed file's name as its folder's runtime
// has it, a document in the bin and of a removed folder missing and why.

const kept = Object.fromEntries(["GALLERY_DEFAULT_WORKSPACE", "GALLERY_DEFAULT_FOLDER", "GALLERY_DATA_DIR", "GALLERY_ASSETS_DIR", "GALLERY_SYSTEM_TRASH"].map((name) => [name, process.env[name]]));
const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "gallery-tab-files-"));
const write = async (file, text) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, text);
};
const quiet = { warn() {}, info() {}, log() {}, error: console.error };
const long = (words) => `${words}\n\n${"Words enough for a content hash to tell which file this is, line after line.\n".repeat(16)}`;
const waitFor = async (check, ms = 8000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((resolve) => setTimeout(resolve, 100))) if (await check()) return true;
  return Boolean(await check());
};

let server = null;
try {
  // ---------- resolvedEntries: one answer an entry, by its file id ----------
  {
    const data = path.join(temporary, "pure", "data");
    const roots = { [newFolderId()]: path.join(temporary, "pure", "A"), [newFolderId()]: path.join(temporary, "pure", "B") };
    const [A, B] = Object.keys(roots);
    for (const root of Object.values(roots)) await fs.mkdir(root, { recursive: true });
    const reg = createFileRegistry({ data, rootOf: (id) => roots[id] ?? null, states: createDocumentStates({ data }), logger: quiet });
    const at = (folder, relative) => path.join(roots[folder], ...relative.split("/"));
    const sync = async (folder) => {
      const present = new Map();
      for (const entry of await fs.readdir(roots[folder], { withFileTypes: true, recursive: true })) {
        if (!entry.isFile()) continue;
        const relative = path.relative(roots[folder], path.join(entry.parentPath ?? entry.path, entry.name)).split(path.sep).join("/");
        if (/\.md$/i.test(relative)) present.set(relative, "markdown");
      }
      await reg.reconcile(folder, present, { full: true, statOf: (relative) => evidenceAt(at(folder, relative)), readOf: async (relative) => contentEvidence(await fs.readFile(at(folder, relative)), relative) });
    };
    const entryOf = (folder, relative) => `~fp-${folder}/${reg.at(folder, relative).fileId}`;
    // Two files of one name, in two folders (the tab bar tells them apart by their folders; the server by their ids).
    await write(at(A, "周报.md"), long("# 周报 A"));
    await write(at(B, "周报.md"), long("# 周报 B"));
    await write(at(A, "笔记.md"), long("# 笔记"));
    await write(at(B, "并入.md"), long("# 并入"));
    await sync(A);
    await sync(B);
    const weeklyA = entryOf(A, "周报.md"), weeklyB = entryOf(B, "周报.md"), notes = entryOf(A, "笔记.md"), into = entryOf(B, "并入.md");
    let registered = new Set([A, B]);
    let away = new Set();
    const context = { files: reg, folderOf: (id) => (registered.has(id) ? { id } : null), there: (id) => !away.has(id) };
    const pick = (item) => [item.entry, item.key, item.path, item.missing ?? false, item.why ?? null];

    const first = resolvedEntries(["@home", "plan", weeklyA, weeklyB, notes], context);
    assert.deepEqual(first.map(pick), [[weeklyA, weeklyA, "周报.md", false, null], [weeklyB, weeklyB, "周报.md", false, null], [notes, notes, "笔记.md", false, null]], "the words not a folder's document's entry left out; two files of one name each its own");
    assert.deepEqual([first[0].folder, first[1].folder], [`fp-${A}`, `fp-${B}`]);

    // Renamed by another program: the same entry, its new name; the other 周报 never taken for it.
    await fs.rename(at(A, "周报.md"), at(A, "第 48 周.md"));
    await sync(A);
    const [renamed] = resolvedEntries([weeklyA], context);
    assert.deepEqual(pick(renamed), [weeklyA, weeklyA, "第 48 周.md", false, null], "renamed: its new name, the same entry");
    // Moved into the other folder: the entry it goes by now; asked by both (a tab following, another holding the new one): both answered.
    await fs.rename(at(A, "第 48 周.md"), at(B, "第 48 周.md"));
    await reg.move(fileOfEntry(weeklyA), { folderId: B, relativePath: "第 48 周.md" });
    const movedKey = `~fp-${B}/${fileOfEntry(weeklyA)}`;
    const both = resolvedEntries([weeklyA, movedKey], context);
    assert.deepEqual(both.map(pick), [[weeklyA, movedKey, "第 48 周.md", false, null], [movedKey, movedKey, "第 48 周.md", false, null]], "one answer each entry asked");
    assert.equal(resolvedFavorites([weeklyA, movedKey], context).length, 1, "the favorites' resolver: one file once, as before");
    // Merged into another record: the record it went into.
    await reg.merge(fileOfEntry(notes), fileOfEntry(into));
    const [merged] = resolvedEntries([notes], context);
    assert.equal(merged.key, into, "named as the record it went into");
    assert.ok(merged.merged.includes(fileOfEntry(notes)));

    // Missing and why; back with its file.
    await reg.mark(fileOfEntry(weeklyB), "missing", { trashed: "entry-1" });
    assert.deepEqual(pick(resolvedEntries([weeklyB], context)[0]), [weeklyB, weeklyB, "周报.md", true, "trashed"], "in the bin: its last name kept");
    await reg.mark(fileOfEntry(weeklyB), "present");
    assert.equal(resolvedEntries([weeklyB], context)[0].missing, undefined, "put back: there again");
    registered = new Set([A]);
    assert.deepEqual(resolvedEntries([weeklyB, movedKey], context).map((item) => item.why), ["folder", "folder"], "its folder removed");
    registered = new Set([A, B]);
    away = new Set([B]);
    assert.equal(resolvedEntries([weeklyB], context)[0].why, "away", "its folder's disk away");
    away = new Set();
    const unknown = `~fp-${A}/${"q".repeat(26)}`;
    assert.deepEqual(pick(resolvedEntries([unknown], context)[0]), [unknown, unknown, null, true, "gone"], "no record of it: gone, as asked");
    await fs.rm(at(B, "周报.md"));
    await sync(B);
    assert.equal(resolvedEntries([weeklyB], context)[0].why, "gone", "deleted by another program: gone, no file of its name put in its stead");
    await reg.close();
  }

  // ---------- the route: GET /__gallery/workspace/resolve ----------
  {
    const base = path.join(temporary, "route");
    const data = path.join(base, "data");
    const mine = path.join(base, "我的文档");
    const other = path.join(base, "项目");
    process.env.GALLERY_DATA_DIR = data;
    process.env.GALLERY_ASSETS_DIR = path.join(base, "assets");
    process.env.GALLERY_DEFAULT_WORKSPACE = mine;
    delete process.env.GALLERY_DEFAULT_FOLDER;
    process.env.GALLERY_SYSTEM_TRASH = path.join(base, "trash");
    await write(path.join(mine, "周报.md"), long("# 周报"));
    await write(path.join(mine, "要删.md"), long("# 要删"));
    await write(path.join(other, "周报.md"), long("# 别处的周报"));
    const { RESOLVE_MOST } = await import("../../src/server/projects.mjs");
    const { startProductionServer } = await import("../../src/server/production.mjs");
    server = await startProductionServer({ port: 0, web: null, signals: false, log: quiet });
    const origin = `http://127.0.0.1:${server.port}`;
    const info = await (await fetch(`${origin}/__gallery/workspace/info`)).json();
    const home = JSON.parse(readFileSync(path.join(data, "settings.json"), "utf8")).defaultFolder.id;
    const post = async (pathname, body) => {
      const answer = await fetch(`${origin}${pathname}`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", "X-Gallery-Token": info.token }, body: JSON.stringify(body) });
      return { status: answer.status, body: await answer.json().catch(() => null) };
    };
    const added = await post("/__gallery/workspace/folder-add", { path: other, after: null });
    assert.equal(added.status, 200, JSON.stringify(added.body));
    const project = added.body.id;
    const idOf = async (folder, file) => {
      const answer = await post(`/~${folder}/__gallery/folder/locate`, { path: file });
      assert.equal(answer.status, 200, `${file} located: ${JSON.stringify(answer.body)}`);
      return answer.body.doc.id;
    };
    const weekly = `~${home}/${await idOf(home, "周报.md")}`;
    const binned = `~${home}/${await idOf(home, "要删.md")}`;
    const elsewhere = `~${project}/${await idOf(project, "周报.md")}`;
    const resolve = async (entries) => {
      const answer = await fetch(`${origin}/__gallery/workspace/resolve?${entries.map((entry) => `entry=${encodeURIComponent(entry)}`).join("&")}`);
      return { status: answer.status, body: await answer.json() };
    };

    const first = await resolve(["@home", weekly, elsewhere, weekly]);
    assert.equal(first.status, 200);
    assert.equal(first.body.on, true);
    assert.deepEqual(first.body.files.map((item) => [item.entry, item.name, item.format, item.missing ?? false]), [[weekly, "周报.md", "markdown", false], [elsewhere, "周报.md", "markdown", false]], "an entry once, the words of no folder's document left out, two of one name each its own");
    assert.deepEqual((await resolve([])).body, { ok: true, on: true, files: [] }, "nothing asked: nothing answered");
    // Another Host (fetch keeps its own: a request of node:http's).
    const foreign = await new Promise((resolve, reject) => {
      const request = http.get({ host: "127.0.0.1", port: server.port, path: `/__gallery/workspace/resolve?entry=${encodeURIComponent(weekly)}`, headers: { Host: `attacker.example:${server.port}` } }, (response) => {
        response.resume();
        response.on("end", () => resolve(response.statusCode));
      });
      request.on("error", reject);
    });
    assert.equal(foreign, 403, "another Host: refused");
    const posted = await fetch(`${origin}/__gallery/workspace/resolve?entry=${encodeURIComponent(weekly)}`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", "X-Gallery-Token": info.token }, body: "{}" });
    assert.equal(posted.status, 405, "read alone");
    const many = Array.from({ length: RESOLVE_MOST + 6 }, (_, index) => `~${home}/${String.fromCharCode(97 + (index % 26)).repeat(25)}${String.fromCharCode(97 + Math.floor(index / 26))}`);
    assert.equal((await resolve(many)).body.files.length, RESOLVE_MOST, "at most RESOLVE_MOST an answer");

    // Renamed by another program: its new name once its folder's runtime has seen it (the watcher), the same entry.
    await fs.rename(path.join(mine, "周报.md"), path.join(mine, "第 48 周.md"));
    assert.ok(await waitFor(async () => (await resolve([weekly])).body.files[0]?.path === "第 48 周.md"), `renamed: ${JSON.stringify((await resolve([weekly])).body)}`);
    assert.equal((await resolve([weekly])).body.files[0].key, weekly);

    // Moved into the other folder by Gallery (the sidebar's drag across folders): the entry it goes by now.
    const moved = await post("/__gallery/workspace/folder-move", { from: home, slug: fileOfEntry(weekly), to: project, into: "", links: "keep" });
    assert.equal(moved.status, 200, JSON.stringify(moved.body));
    const [across] = (await resolve([weekly])).body.files;
    assert.deepEqual([across.key, across.folder, across.path, across.missing ?? false], [`~${project}/${fileOfEntry(weekly)}`, project, "第 48 周.md", false], "its new folder's entry");

    // In the bin (Gallery's delete): missing, trashed, its last name; back with 撤销.
    const trashed = await post(`/~${home}/__gallery/folder/trash`, { slug: fileOfEntry(binned) });
    assert.equal(trashed.status, 200, JSON.stringify(trashed.body));
    const [gone] = (await resolve([binned])).body.files;
    assert.deepEqual([gone.missing, gone.why, gone.name], [true, "trashed", "要删.md"]);
    assert.ok(trashed.body.undo, `into the tests' bin, with its 撤销: ${JSON.stringify(trashed.body)}`);
    const back = await post(`/~${home}/__gallery/folder/unrecycle`, { undo: trashed.body.undo });
    assert.equal(back.status, 200, JSON.stringify(back.body));
    assert.ok(await waitFor(async () => !(await resolve([binned])).body.files[0]?.missing), "撤销: there again, the same entry");

    // Its folder removed from the sidebar: missing, "folder".
    const removed = await post("/__gallery/workspace/folder-remove", { id: project });
    assert.equal(removed.status, 200, JSON.stringify(removed.body));
    assert.deepEqual((await resolve([elsewhere])).body.files.map((item) => [item.missing, item.why, item.name]), [[true, "folder", "周报.md"]]);
  }
} finally {
  await server?.close();
  for (const [name, value] of Object.entries(kept)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  await fs.rm(temporary, { recursive: true, force: true }).catch(() => {});
}

console.log("Checked a window's tabs' files resolved (TB7): one answer an entry asked, by its file id (renamed, moved into another folder, merged: where it is now; two of one name each its own), missing and why (gone, in the bin, its folder removed or away) and back with its file; the route read alone, the Host checked, at most RESOLVE_MOST, a rename seen, a move across, a delete and its 撤销, a folder removed.");
