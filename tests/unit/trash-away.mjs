import "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { newFolderId } from "../../src/core/ids.mjs";
import { createDocumentLifecycle } from "../../src/server/document-lifecycle.mjs";
import { createDocumentStates } from "../../src/server/document-states.mjs";
import { sharedFileRegistry } from "../../src/server/file-registry.mjs";
import { createFolderRuntime } from "../../src/server/folder-runtime.mjs";
import { createRequestCheck } from "../../src/server/request-check.mjs";
import { systemTrash } from "../../src/server/system-trash.mjs";
import { fitsGallery, releaseTrashEntry } from "../../src/server/trash-policy.mjs";
import { addFolder, folderStateDirectory, forgetFolder, readdFolderRoot } from "../../src/shared/folders.mjs";
import { dataDirectory } from "../../src/shared/gallery-paths.mjs";
import { createWorkspaceService } from "../../src/workbench/service.mjs";
import { removedAtExit } from "./workspace-env.mjs";

// r7-trash-fix (docs/folders.md "Files and folders", Gallery's trash; docs/workbench.md "Settings › 回收区"): the entries a
// folder has in Gallery's own trash stay listed in 设置 › 回收区 once the folder is off the sidebar (移除这一栏; 重新添加 of a root
// that is another folder now, its old id forgotten; that new one then forgotten at the same path), each `away`
// ("removed", or "replaced" while another folder is registered at its root) with its folder's last name and
// root; 移到系统回收站 of one hands it whole to the bin through the app host (`destroy { entry }`: its folder has no runtime); added
// back by its path (its id with it) it is listed once, as its own again. The bin a folder of the test's, never the system's.

const temporary = removedAtExit(await fs.mkdtemp(path.join(os.tmpdir(), "gallery-trash-away-")));
const quiet = { warn() {}, info() {}, error() {} };
const write = async (file, data) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, data);
};
const exists = (target) => fs.lstat(target).then(() => true, () => false);

const bin = systemTrash({ env: { GALLERY_SYSTEM_TRASH: path.join(temporary, "bin") } });
assert.equal(bin.kind, "folder", "never the system's own bin");
const data = dataDirectory();
const states = createDocumentStates({ data });
const lifecycle = createDocumentLifecycle({ files: sharedFileRegistry({ data, states, logger: quiet }), states, logger: quiet, trash: bin });

const root = path.join(temporary, "notes");
for (const name of ["a.md", "b.md"]) await write(path.join(root, name), `# ${name}\n`);
const added = await addFolder(root);
const id = added.id;

// Two of its files into Gallery's trash by the per-item limit, through the folder's runtime.
const TOKEN = "e".repeat(32);
const runtime = createFolderRuntime({ id, root, state: folderStateDirectory(id), watch: false, token: TOKEN, logger: quiet, lifecycle });
await runtime.ready;
const folderServer = http.createServer((request, response) => runtime.handle(request, response, (error) => { response.statusCode = 500; response.end(String(error?.stack ?? error)); }));
await new Promise((resolve) => folderServer.listen(0, "127.0.0.1", resolve));
const folderOrigin = `http://127.0.0.1:${folderServer.address().port}`;
const trashed = {};
try {
  for (const name of ["a.md", "b.md"]) {
    const slug = runtime.store().list().find((doc) => doc.path === name)?.id;
    const response = await fetch(`${folderOrigin}/__gallery/folder/trash`, { method: "POST", headers: { Origin: folderOrigin, "Content-Type": "application/json", "X-Gallery-Token": TOKEN }, body: JSON.stringify({ slug, limitMB: 100 }) });
    const body = await response.json();
    assert.deepEqual([response.status, body.where], [200, "gallery"], JSON.stringify(body));
    trashed[name] = body.entry.id;
  }
} finally {
  folderServer.close();
  await runtime.close();
}
const entryOf = (name) => trashed[name].slice(trashed[name].indexOf("/") + 1);
const onDisk = JSON.parse(await fs.readFile(path.join(folderStateDirectory(id), "trash", entryOf("a.md"), "entry.json"), "utf8"));
assert.equal(onDisk.root, root, "the entry keeps its folder's root");

// The app host's service: 回收区's list (GET trash) and its commands, the test's bin behind its trash hook.
const service = createWorkspaceService({
  trash: { fits: fitsGallery, release: (directory) => releaseTrashEntry(directory, bin), bin: () => bin },
  edits: createRequestCheck({ token: "trash-away-test-token" }),
  folders: { preview: async () => ({}), pick: async () => ({ ok: false }), defaultFolder: () => null },
});
const hostServer = http.createServer((request, response) => service.handle(request, response, new URL(request.url, "http://localhost").pathname.split("/").pop()));
await new Promise((resolve) => hostServer.listen(0, "127.0.0.1", resolve));
const hostOrigin = `http://127.0.0.1:${hostServer.address().port}`;
const listed = async () => (await (await fetch(`${hostOrigin}/__gallery/workspace/trash`)).json()).entries;
// This test's entries (other tests share the data folder when run together): those of its titles a.md, b.md.
const mine = async () => (await listed()).filter((entry) => ["a.md", "b.md"].includes(entry.title) && entry.path === entry.title).sort((x, y) => x.title.localeCompare(y.title));
const facts = (entries) => entries.map(({ title, folder, away, folderName, folderRoot }) => ({ title, folder, away, folderName, folderRoot }));

try {
  // Registered: listed as its own, nothing away.
  assert.deepEqual(facts(await mine()), [{ title: "a.md", folder: id }, { title: "b.md", folder: id }].map((each) => ({ ...each, away: undefined, folderName: undefined, folderRoot: undefined })));

  // 移除这一栏: still listed, away, with its folder's name and root.
  assert.equal((await service.run("folder-remove", { id }))[0], 200);
  assert.deepEqual(facts(await mine()), ["a.md", "b.md"].map((title) => ({ title, folder: id, away: "removed", folderName: "notes", folderRoot: root })), "listed after the folder left the sidebar");
  assert.deepEqual((await mine()).map((entry) => entry.id), [trashed["a.md"], trashed["b.md"]], "the ids its runtime gave them");

  // 恢复 is the workbench's to refuse (it says to add the folder back); the host restores no folder's entry, writes nothing.
  assert.equal((await service.run("restore", { id: trashed["a.md"] }))[0], 404);
  assert.equal(await exists(path.join(root, "a.md")), false, "nothing written in the folder");

  // 移到系统回收站 through the host: the whole entry in the bin, out of the list.
  const released = await service.run("destroy", { entry: trashed["b.md"] });
  assert.deepEqual([released[0], released[1].where], [200, "system"], JSON.stringify(released[1]));
  assert.deepEqual((await mine()).map((entry) => entry.title), ["a.md"]);
  assert.equal(await exists(path.join(folderStateDirectory(id), "trash", entryOf("b.md"))), false, "out of Gallery's trash");
  const inBin = await fs.readdir(path.join(temporary, "bin", "files"));
  assert.ok(inBin.includes(entryOf("b.md")) && (await exists(path.join(temporary, "bin", "files", entryOf("b.md"), "entry.json"))), "the whole entry in the bin, its entry.json with it");
  assert.equal((await service.run("destroy", { entry: trashed["b.md"] }))[0], 404, "gone: none");
  for (const wrong of ["~fp-x/abc-1", `~${id}/../../x`, `${id}/${entryOf("a.md")}`, 7]) assert.equal((await service.run("destroy", { entry: wrong }))[0], 404, String(wrong));

  // Added back by its path: its id again, listed once, as its own.
  const again = await addFolder(root);
  assert.equal(again.id, id, "its id with it");
  assert.deepEqual(facts(await mine()), [{ title: "a.md", folder: id, away: undefined, folderName: undefined, folderRoot: undefined }], "listed once");

  // 重新添加 of a root that is another folder now: the old id forgotten, the new one registered at its root: "replaced".
  await fs.rename(root, `${root}-archive`);
  await write(path.join(root, "x.md"), "# X\n");
  const made = await readdFolderRoot(id);
  assert.ok(made && made.id !== id && made.was === id, JSON.stringify(made));
  assert.deepEqual(facts(await mine()), [{ title: "a.md", folder: id, away: "replaced", folderName: "notes", folderRoot: root }], "listed once, its root another folder's now");

  // The new one taken off too. The two share a last path but are different folders on disk.
  await forgetFolder(made.id);
  assert.deepEqual(facts(await mine()), [{ title: "a.md", folder: id, away: "removed", folderName: "notes", folderRoot: root }]);
  const replacement = await addFolder(root);
  assert.equal(replacement.id, made.id, "the replacement keeps its own id");
  assert.equal((await mine())[0].away, "replaced", "the old folder's trash stays separate");
  const original = await addFolder(`${root}-archive`);
  assert.equal(original.id, id, "the original folder's identity survives removal of the replacement");
  assert.deepEqual((await mine()).map((entry) => [entry.id, entry.away]), [[trashed["a.md"], undefined]]);
  const reopened = createFolderRuntime({ id, root: original.root, state: folderStateDirectory(id), watch: false, token: TOKEN, logger: quiet, lifecycle });
  await reopened.ready;
  const restoring = http.createServer((request, response) => reopened.handle(request, response, (error) => { response.statusCode = 500; response.end(String(error?.stack ?? error)); }));
  await new Promise((resolve) => restoring.listen(0, "127.0.0.1", resolve));
  try {
    const origin = `http://127.0.0.1:${restoring.address().port}`;
    const response = await fetch(`${origin}/__gallery/workspace/restore`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", "X-Gallery-Token": TOKEN }, body: JSON.stringify({ id: entryOf("a.md") }) });
    const restored = await response.json();
    assert.deepEqual([response.status, restored.doc?.id], [200, onDisk.docs[0].id], JSON.stringify(restored));
    assert.equal(await fs.readFile(path.join(original.root, "a.md"), "utf8"), "# a.md\n");
    assert.deepEqual(await fs.readdir(root), ["x.md"], "no writes to the replacement");
    assert.deepEqual(await mine(), [], "restored only once");
  } finally {
    restoring.close();
    await reopened.close();
  }

  // An entry of before r7-trash-fix (no root) of a folder no list names: listed, away, no name.
  const orphan = `fp-${newFolderId()}`;
  const orphanEntry = path.join(folderStateDirectory(orphan), "trash", "k1-abc123");
  const record = { version: 1, id: "k1-abc123", kind: "folder-doc", title: "old.md", path: "old.md", at: 1, docs: [] };
  await write(path.join(orphanEntry, "entry.json"), JSON.stringify(record));
  const old = (await listed()).find((entry) => entry.id === `~${orphan}/k1-abc123`);
  assert.deepEqual(old && { away: old.away, folderName: old.folderName, folder: old.folder }, { away: "removed", folderName: undefined, folder: orphan }, JSON.stringify(old));
  // Older releases may already have discarded the identity. The last path alone never assigns the entry to the replacement.
  await write(path.join(orphanEntry, "entry.json"), JSON.stringify({ ...record, root }));
  const byPath = (await listed()).find((entry) => entry.id === old.id);
  assert.deepEqual([byPath.folder, byPath.away, byPath.folderRoot], [orphan, "replaced", root]);
  await forgetFolder(replacement.id);
  assert.equal((await listed()).find((entry) => entry.id === old.id).away, "removed");
  assert.equal((await service.run("destroy", { entry: `~${orphan}/k1-abc123` }))[0], 200);
  assert.equal(await exists(orphanEntry), false);
} finally {
  hostServer.close();
  await forgetFolder(id).catch(() => {});
}

console.log("Checked trash-away: a folder's trash listed in 回收区 after removal or replacement, 移到系统回收站 through the app host, adding back the original after removing its replacement, restoring its document and id without touching the replacement.");
