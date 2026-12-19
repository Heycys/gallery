import { removedAtExit } from "./workspace-env.mjs"; // (its temporary folder taken away however the test ends, but killed)
import assert from "node:assert/strict";
import nodeFs from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { mountFile } from "../../src/server/file-mount.mjs";
import { sharedFileRegistry } from "../../src/server/file-registry.mjs";
import { addFolder } from "../../src/shared/folders.mjs";

// 3p (docs/folders.md "The light mount"): one file of a
// registered folder mounted alone (src/server/file-mount.mjs mountFile) — its place, its record (registered on the spot when an
// Agent just wrote it), a runtime of that file alone — reading nothing else of its folder: the reads of the folder counted
// (readdir and readFile under its root) while it mounts and while its runtime starts. A file in no registered folder: the loose
// shard's.

const temporary = removedAtExit(await fs.mkdtemp(path.join(os.tmpdir(), "gallery-file-mount-")));
const write = async (file, text) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, text);
};

// Every readdir and readFile of a path under `root`, counted while `task` runs.
async function counted(root, task) {
  const under = (target) => {
    const relative = path.relative(root, path.resolve(String(target)));
    return !relative.startsWith("..") && !path.isAbsolute(relative);
  };
  const seen = { readdir: [], readFile: [] };
  const wrap = (object, name, kind) => {
    const original = object[name];
    object[name] = function (target, ...rest) {
      if (typeof target === "string" && under(target)) seen[kind].push(path.relative(root, target) || ".");
      return original.call(this, target, ...rest);
    };
    return () => { object[name] = original; };
  };
  const undo = [wrap(fs, "readdir", "readdir"), wrap(nodeFs, "readdirSync", "readdir"), wrap(fs, "readFile", "readFile"), wrap(nodeFs, "readFileSync", "readFile"), wrap(fs, "opendir", "readdir")];
  try {
    return { value: await task(), seen };
  } finally {
    for (const each of undo) each();
  }
}

try {
  const root = path.join(temporary, "大文件夹");
  for (let at = 0; at < 300; at++) await write(path.join(root, `第${Math.floor(at / 30)}组`, `笔记 ${at}.md`), `# 笔记 ${at}\n`);
  await write(path.join(root, "项目", "计划.md"), "# 计划\n\n写完。\n");
  // The counter sees what a scan would do (a folder listed, a file read).
  const probe = await counted(root, async () => { await fs.readdir(root); nodeFs.readdirSync(path.join(root, "项目")); await fs.readFile(path.join(root, "项目", "计划.md")); });
  assert.deepEqual([probe.seen.readdir.length, probe.seen.readFile.length], [2, 1], "the counter counts");
  const added = await addFolder(root);
  assert.ok(added.added, JSON.stringify(added));
  const files = sharedFileRegistry();

  // An Agent's file just written, no record yet: registered on the spot, nothing else of the folder read.
  const { value: mounted, seen } = await counted(root, () => mountFile(path.join(root, "项目", "计划.md"), { server: null }));
  assert.equal(mounted.scope, "folder", JSON.stringify(mounted));
  assert.equal(mounted.relativePath, "项目/计划.md");
  assert.deepEqual([mounted.projectId, mounted.folderId], [added.id, added.id.slice(3)]);
  assert.equal(files.get(mounted.fileId)?.relativePath, "项目/计划.md", "registered on the spot");
  assert.equal(files.records(mounted.folderId).length, 1, "one record in the folder's shard: no other file taken in");
  assert.deepEqual(seen.readdir, [], `no folder of it listed: ${seen.readdir}`);
  assert.ok(seen.readFile.every((each) => each === path.join("项目", "计划.md")), `no other file read: ${seen.readFile}`);
  // Its runtime: that file alone, listed and readable, its place in its folder (its resources' root the folder's).
  const started = await counted(root, async () => {
    const runtime = await mounted.runtime();
    return { runtime, list: runtime.store().list(), text: await runtime.side().textOf(mounted.fileId) };
  });
  const { runtime } = started.value;
  assert.deepEqual(started.value.list.map((doc) => doc.path), ["项目/计划.md"], "its runtime lists that file alone");
  assert.equal(started.value.text.text, "# 计划\n\n写完。\n");
  assert.deepEqual(started.seen.readdir, [], `its runtime lists no folder of it either: ${started.seen.readdir}`);
  assert.ok(started.seen.readFile.every((each) => each === path.join("项目", "计划.md")), `nor reads another file: ${started.seen.readFile}`);
  assert.equal(runtime.mount().placeOf(mounted.fileId).resourceRoot, nodeFs.realpathSync.native(root), "its resources' root: the folder's");
  // Every call of the registry a folder's runtime makes is the one-file view's too (as the loose view's: tests/unit/gallery-file.mjs).
  const { oneFileRegistry } = await import("../../src/server/file-mount.mjs");
  const view = oneFileRegistry(files, mounted.folderId, "项目/计划.md");
  assert.deepEqual(Object.keys(files).filter((key) => typeof files[key] === "function" && !["close"].includes(key) && typeof view[key] !== "function"), [], "the one-file view answers what the registry does");
  // The same file mounted again: its record, no other.
  const again = await mountFile(path.join(root, "项目", "计划.md"), { server: null });
  assert.equal(again.fileId, mounted.fileId);
  // The lifecycle on that one file (a rename): its record follows.
  const renamed = await runtime.lifecycle.rename(runtime.side(), { fileId: mounted.fileId, name: "计划书" });
  assert.deepEqual([renamed.ok, renamed.to], [true, "项目/计划书.md"], JSON.stringify(renamed));
  assert.equal(files.get(mounted.fileId).relativePath, "项目/计划书.md");
  await mounted.close();
  await again.close();

  // A file in no registered folder: opened by itself (the loose shard, its absolute path).
  const alone = path.join(temporary, "别处", "单独.html");
  await write(alone, `<!doctype html><html><head><meta name="gallery:format" content="1"></head><body><main class="doc-page"><p>单独</p></main></body></html>`);
  const loose = await mountFile(alone, { server: null });
  assert.deepEqual([loose.scope, loose.folderId], ["loose", null], JSON.stringify(loose));
  const record = files.get(loose.fileId);
  assert.deepEqual([record.folderId, record.relativePath, record.format], [null, nodeFs.realpathSync.native(alone), "gallery-html"], "the loose shard's, its format by its first bytes");
  const looseRuntime = await loose.runtime();
  assert.deepEqual(looseRuntime.store().list().map((doc) => doc.path), ["单独.html"]);
  await loose.close();
  // A file opened by itself, then its folder added where no server runs (the 3d review's mid 2): mounted again, its loose
  // record taken into the folder's shard (its file id, so its history, kept), never a second record beside it.
  const gallery = (words) => `<!doctype html><html><head><meta name="gallery:format" content="1"></head><body><main class="doc-page"><p>${words}</p></main></body></html>`;
  const later = path.join(temporary, "后加", "文.html");
  await write(later, gallery("后加"));
  const before = await mountFile(later, { server: null });
  assert.equal(before.scope, "loose");
  await before.close();
  const laterFolder = await addFolder(path.dirname(later));
  assert.ok(laterFolder.added, JSON.stringify(laterFolder));
  const after = await mountFile(later, { server: null });
  assert.deepEqual([after.scope, after.fileId, after.relativePath], ["folder", before.fileId, "文.html"], "its loose record taken in, its file id kept");
  assert.equal(files.records(null).some((each) => each.fileId === before.fileId), false, "no loose record left");
  assert.deepEqual(files.records(after.folderId).map((each) => each.fileId), [before.fileId], "one record in the folder's shard");
  await after.close();
  // Every loose file of a folder (gallery folder add, a command's read of the folder: takeLooseIn with no file).
  const { takeLooseIn } = await import("../../src/server/file-mount.mjs");
  const pair = [path.join(temporary, "再加", "甲.html"), path.join(temporary, "再加", "子", "乙.md")];
  await write(pair[0], gallery("甲"));
  await write(pair[1], "# 乙\n");
  const ids = [];
  for (const each of pair) { const got = await mountFile(each, { server: null }); ids.push(got.fileId); await got.close(); }
  const pairFolder = await addFolder(path.dirname(pair[0]));
  const taken = await takeLooseIn({ id: pairFolder.id.slice(3), root: pairFolder.root }, { files });
  assert.deepEqual([...taken.moved].sort(), [...ids].sort(), JSON.stringify(taken));
  assert.deepEqual(ids.map((id) => files.get(id)?.relativePath), ["甲.html", "子/乙.md"]);
  assert.equal(files.get(loose.fileId)?.folderId, null, "a loose file of no folder added stays loose");
  // One rule for an .html's format (the 3d review's low: the commands' formatOfFile and the light mount's said a file over 2 MB
  // apart): src/server/html-detect.mjs formatOfFile, the folder runtime's own (detectHtml), and the light mount registers it so.
  const { formatOfFile } = await import("../../src/server/html-detect.mjs");
  const { formatOfFile: commands } = await import("../../src/cli/markdown-docs.mjs");
  assert.equal(commands, formatOfFile, "the commands' is the same function");
  const big = "x".repeat(3_000_000);
  const large = {
    "大文档.html": [`<!doctype html><html><head><meta name="gallery:format" content="1"></head><body><main class="doc-page"><p>${big}</p></main></body></html>`, "gallery-html"],
    // Its first 8 KB declare it, it has no main.doc-page: a plain page (the commands' said a Gallery document by the hint).
    "没有正文.html": [`<!doctype html><html><head><meta name="gallery:format" content="1"></head><body><div>${big}</div></body></html>`, "web-html"],
    // Declared only after its first 8 KB, over 2 MB: a plain page, never read whole (the light mount's read 2 MB and said one).
    "声明在后.html": [`<!doctype html><html><head><style>/*${"y".repeat(9000)}*/</style><meta name="gallery:format" content="1"></head><body><main class="doc-page"><p>${big}</p></main></body></html>`, "web-html"],
  };
  for (const [name, [text, format]] of Object.entries(large)) {
    const file = path.join(temporary, "后加", name);
    await write(file, text);
    assert.equal(await formatOfFile(file), format, name);
    const got = await mountFile(file, { server: null });
    assert.equal(files.get(got.fileId)?.format, format, `${name}: registered as the commands say`);
    await got.close();
  }
  // Not there: refused.
  assert.equal((await mountFile(path.join(root, "没有.md"), { server: null })).refused, "missing");
  await files.flush();
  console.log("file-mount ok");
} finally {
  await fs.rm(temporary, { recursive: true, force: true }).catch(() => {});
}
