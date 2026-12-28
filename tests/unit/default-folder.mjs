import { removedAtExit } from "./workspace-env.mjs"; // (its temporary folder taken away as the process ends: the registries of the commands and runtimes made here hold files.db open until then)
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import nodeFs, { existsSync, readFileSync, readdirSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { dataDirectory, internalWorkspace } from "../../src/shared/gallery-paths.mjs";
import { addFolder, folderId, folderRefusal, forgetFolder, readFolders } from "../../src/shared/folders.mjs";
import { WORKSPACE_MARK, defaultFolderPath } from "../../src/shared/places.mjs";
import { DEFAULT_FOLDER_MARK, STARTER, defaultFolderFacts, defaultFolderMark, ensureDefaultFolder, oldLayoutOf } from "../../src/server/default-folder.mjs";
import { previewFolder } from "../../src/server/folder-scan.mjs";
import { pickFolder } from "../../src/server/folder-picker.mjs";
import { projectRoot } from "../../src/shared/paths.mjs";

// Stage 3c (docs/folders.md "One entry"): what refuses a folder (the user's home, a disk's root, Gallery's data folder and its asset
// folder, either way, a folder in a registered one or holding one, an old workspace), each told through a junction, a
// symbolic link and another case as well; the default folder 我的文档 registered at a first start (made with a starter
// document of one file when missing or empty, a plain folder's files untouched, an old layout left alone for gallery
// migrate, never made nor registered again once removed: the mark in the data folder's settings.json; a sandbox's server none of
// it); gallery new with no path; 添加文件夹…'s preview, which reads no file's content
// but the .gitignore files'; 选择文件夹's hook.

const base = removedAtExit(await fs.mkdtemp(path.join(os.tmpdir(), "gallery-default-folder-")));
// (Put back at the end: kit:check runs every unit file in one process.)
const kept = Object.fromEntries(["GALLERY_DEFAULT_WORKSPACE", "GALLERY_DATA_DIR", "GALLERY_ASSETS_DIR", "GALLERY_FOLDER_PICKER"].map((name) => [name, process.env[name]]));
const write = async (file, text) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, text);
};
// Every file of a folder (relative path -> sha256 of its bytes), dot names and all.
async function fingerprint(root) {
  const found = {};
  const walk = async (dir) => {
    for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) { found[`${path.relative(root, full)}/`] = "dir"; await walk(full); }
      else found[path.relative(root, full)] = createHash("sha256").update(await fs.readFile(full)).digest("hex");
    }
  };
  await walk(root);
  return found;
}
// A link to a folder: a junction (Windows makes one without any right; elsewhere it is a symbolic link), or null.
const linkTo = async (target, link, type = "junction") => {
  try {
    await fs.symlink(target, link, type);
    return link;
  } catch (error) {
    if (error.code === "EPERM" || error.code === "EACCES") return null;
    throw error;
  }
};

// Every Gallery server a command started with a data folder under `root` (its server.json's pid), stopped and waited for.
async function stopServers(root) {
  const announced = [];
  const walk = (dir, depth) => {
    let entries = [];
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {}
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isFile() && entry.name === "server.json") announced.push(full);
      else if (entry.isDirectory() && depth < 4 && !entry.isSymbolicLink()) walk(full, depth + 1);
    }
  };
  walk(root, 0);
  for (const file of announced) {
    let pid = 0;
    try {
      pid = JSON.parse(readFileSync(file, "utf8")).pid;
    } catch {}
    if (!Number.isInteger(pid) || pid <= 0 || pid === process.pid) continue;
    try {
      process.kill(pid);
    } catch {}
    for (const until = Date.now() + 10_000; Date.now() < until;) {
      try {
        process.kill(pid, 0);
      } catch {
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
}

try {
  // ---------- 1. what refuses a folder ----------
  const home = path.join(base, "home");
  const data = path.join(base, "wrap-data", "data");
  const assets = path.join(base, "wrap-assets", "assets");
  const zone = path.join(base, "zone");
  const notes = path.join(zone, "notes");
  const oldWorkspace = path.join(base, "old-workspace");
  for (const folder of [home, data, path.join(data, "folders"), assets, path.join(assets, "pages"), path.join(notes, "inner"), path.join(base, "plain")]) await fs.mkdir(folder, { recursive: true });
  await write(path.join(oldWorkspace, "gallery.json"), `${JSON.stringify(WORKSPACE_MARK, null, 2)}\n`);
  await write(path.join(oldWorkspace, "weekly", "doc.html"), "<!doctype html><title>周报</title><h1>周报</h1>");
  await write(path.join(oldWorkspace, "weekly", "doc.json"), "{}");
  process.env.GALLERY_DATA_DIR = path.join(base, "registry-data");
  const added = await addFolder(notes);
  const registry = readFolders();
  const refusal = (target, extra = {}) => folderRefusal(target, { registry, home, data, assets, ...extra });
  const reasonOf = async (target, extra = {}) => (await refusal(target, extra))?.reason ?? null;
  assert.equal(await reasonOf(home), "home", "the user's home folder");
  assert.equal(await reasonOf(path.parse(base).root), "drive", "a disk's root");
  assert.equal(await reasonOf(data), "data", "the data folder");
  assert.equal(await reasonOf(path.join(data, "folders")), "data", "a folder in the data folder");
  assert.equal(await reasonOf(path.join(base, "wrap-data")), "data", "a folder holding the data folder");
  assert.equal(await reasonOf(assets), "assets", "the asset folder (~/.gallery)");
  assert.equal(await reasonOf(path.join(assets, "pages")), "assets", "a folder in the asset folder");
  assert.equal(await reasonOf(path.join(base, "wrap-assets")), "assets", "a folder holding the asset folder");
  assert.notEqual(await reasonOf(assets, { assets: null }), "assets", "no asset folder given: the asset folder is nothing of Gallery's");
  assert.deepEqual(await refusal(notes), { reason: "added", root: added.root, id: added.id }, "the registered folder itself: added, with its id");
  assert.deepEqual(await refusal(path.join(notes, "inner")), { reason: "overlap", other: "around", root: added.root }, "a folder in a registered one");
  assert.deepEqual(await refusal(zone), { reason: "overlap", other: "inside", count: 1, root: added.root }, "a folder holding a registered one");
  assert.deepEqual(await refusal(oldWorkspace), { reason: "legacy", root: oldWorkspace }, "an old workspace: an Agent migrates it");
  assert.equal(await reasonOf(path.join(base, "plain")), null, "a plain folder: added");
  assert.equal(await reasonOf("notes"), "relative");
  assert.equal(await reasonOf(path.join(base, "nowhere")), "missing");
  // Through junctions: each told by the folder it leads to.
  const junctions = path.join(base, "junctions");
  await fs.mkdir(junctions);
  const through = [
    [notes, "added", "a junction to the registered folder"],
    [path.join(notes, "inner"), "overlap", "a junction to a folder in it"],
    [zone, "overlap", "a junction to a folder holding it"],
    [home, "home", "a junction to the home folder"],
    [data, "data", "a junction to the data folder"],
    [path.join(assets, "pages"), "assets", "a junction into the asset folder"],
    [path.join(base, "wrap-assets"), "assets", "a junction to a folder holding the asset folder"],
    [oldWorkspace, "legacy", "a junction to an old workspace"],
  ];
  for (const [target, reason, said] of through) {
    const link = await linkTo(target, path.join(junctions, `j-${path.basename(target)}-${reason}`));
    assert.ok(link, `a junction made (${said})`);
    assert.equal(await reasonOf(link), reason, said);
  }
  // A junction inside a registered folder that leads out of it (to a plain folder): the plain folder is no overlap, the junction's own path is.
  const inside = await linkTo(path.join(base, "plain"), path.join(notes, "j-out"));
  assert.ok(inside);
  assert.equal(await reasonOf(path.join(base, "plain")), null, "the folder a junction in a registered folder leads to: its own");
  // Another case: Windows' paths are one folder whatever the case.
  if (process.platform === "win32") {
    assert.equal(await reasonOf(notes.toUpperCase()), "added", "the registered folder in capitals");
    assert.equal(await reasonOf(path.join(notes, "INNER")), "overlap", "a folder in it in capitals");
    assert.equal(await reasonOf(assets.toUpperCase()), "assets", "the asset folder in capitals");
    assert.equal(await reasonOf(home.toUpperCase()), "home", "the home folder in capitals");
    assert.equal(await reasonOf(path.join(base, "WRAP-DATA")), "data", "a folder holding the data folder in capitals");
  }
  // A symbolic link (Windows asks for the right to make one: told so when it is missing).
  const symbolic = await linkTo(notes, path.join(base, "s-notes"), "dir");
  if (symbolic) {
    assert.equal(await reasonOf(symbolic), "added", "a symbolic link to the registered folder");
    const toAssets = await linkTo(assets, path.join(base, "s-assets"), "dir");
    assert.equal(await reasonOf(toAssets), "assets", "a symbolic link to the asset folder");
  } else console.log("  (no symbolic link made here: Windows asks for the right to make one; the junctions above stand for them)");

  // ---------- 2. the default folder at a first start ----------
  let cases = 0;
  const fresh = async (name, { make } = {}) => {
    const root = path.join(base, "cases", `${++cases}-${name}`);
    process.env.GALLERY_DATA_DIR = path.join(root, "data");
    process.env.GALLERY_ASSETS_DIR = path.join(root, "assets");
    process.env.GALLERY_DEFAULT_WORKSPACE = path.join(root, "我的文档");
    if (make) await make(process.env.GALLERY_DEFAULT_WORKSPACE);
    return { folder: process.env.GALLERY_DEFAULT_WORKSPACE, settings: path.join(root, "data", "settings.json") };
  };
  const marked = (settings) => JSON.parse(readFileSync(settings, "utf8"))[DEFAULT_FOLDER_MARK];
  const zh = STARTER.zh.name;

  // a) missing: made, with its starter document (one .html), registered, marked; nothing of a workspace in it.
  const missing = await fresh("missing");
  assert.equal(defaultFolderPath(), missing.folder);
  let done = await ensureDefaultFolder({ language: "zh" });
  assert.equal(done.did, "made", JSON.stringify(done));
  assert.deepEqual(await fs.readdir(missing.folder), [zh], "the starter alone: no gallery.json, no .gallery");
  const starterText = await fs.readFile(path.join(missing.folder, zh), "utf8");
  assert.match(starterText, /<meta name="gallery:format"/, "a Gallery document of one file");
  assert.match(starterText, /lang="zh-CN"|lang="zh"/, "in the file language");
  assert.ok(starterText.includes(STARTER.zh.title), "its title");
  const madeId = folderId(missing.folder);
  assert.ok(madeId && done.id === madeId, "registered");
  assert.deepEqual({ ...marked(missing.settings), at: null }, { root: missing.folder, at: null, how: "made", id: madeId }, "the mark in the data folder's settings.json");
  assert.equal(defaultFolderMark({ file: missing.settings })?.id, madeId);
  assert.deepEqual(defaultFolderFacts(), { root: missing.folder, id: madeId }, "the outline's facts: registered, nothing old");
  const once = await fingerprint(missing.folder);
  done = await ensureDefaultFolder({ language: "zh" });
  assert.equal(done.did, "kept", "a second start: marked already");
  assert.deepEqual(await fingerprint(missing.folder), once, "nothing written again");
  assert.equal(readFolders().folders.length, 1, "registered once");

  // The starter passes gallery check; gallery new with no path says to name one (or to add a folder) and makes nothing.
  const env = { ...process.env, GALLERY_NO_BROWSER: "1", GALLERY_NO_SYSTEM_OPEN: "1" };
  const gallery = (...args) => spawnSync(process.execPath, [path.join(projectRoot, "src", "cli", "bin.mjs"), ...args], { env, encoding: "utf8", timeout: 120_000, cwd: base });
  const checked = gallery("check", path.join(missing.folder, zh));
  assert.equal(checked.status, 0, checked.stderr + checked.stdout);
  assert.ok(checked.stdout.includes("Checked 1 document: 1 passed"), checked.stdout);
  const named = gallery("new", "weekly", "周报");
  assert.equal(named.status, 1, named.stdout + named.stderr);
  assert.ok(named.stderr.includes(`gallery new "${path.join(missing.folder, "新文档.html")}"`) && named.stderr.includes("gallery folder add"), named.stderr);
  assert.equal(named.stderr.trim().split("\n").length, 1, "one line");
  assert.ok(named.stderr.startsWith('Took "weekly" for the file, '), `what it took for the file, said first: ${named.stderr}`);
  assert.ok(!existsSync(path.join(internalWorkspace(), "weekly")) && !existsSync(path.join(missing.folder, "weekly")), "nothing made");
  // No command makes a workspace in the data folder (the plan's G9) nor registers one on the machine (workspaces.json).
  assert.ok(!existsSync(internalWorkspace()), "no command made Gallery's own place (G9)");
  const listed = gallery("list");
  assert.equal(listed.status, 0, listed.stderr + listed.stdout);
  assert.ok(!existsSync(path.join(dataDirectory(), "workspaces.json")), "no workspace registered");

  // e) removed: never made nor registered again; nor when its mark is lost (the registry's forgotten entry says so).
  await forgetFolder(madeId);
  await fs.rm(missing.folder, { recursive: true });
  done = await ensureDefaultFolder({ language: "zh" });
  assert.equal(done.did, "kept");
  assert.ok(!existsSync(missing.folder) && !folderId(missing.folder), "not made, not registered");
  const settingsText = JSON.parse(readFileSync(missing.settings, "utf8"));
  delete settingsText[DEFAULT_FOLDER_MARK];
  await fs.writeFile(missing.settings, `${JSON.stringify(settingsText, null, 2)}\n`);
  done = await ensureDefaultFolder({ language: "zh" });
  assert.equal(done.did, "removed", "no mark, but forgotten in the registry: left removed");
  assert.ok(!existsSync(missing.folder) && !folderId(missing.folder), "still not made, not registered");
  assert.equal(marked(missing.settings).how, "removed", "and marked so");
  const removedNew = gallery("new", "weekly", "周报");
  assert.equal(removedNew.status, 1);
  assert.ok(removedNew.stderr.includes("My documents was removed") && removedNew.stderr.includes("gallery folder add <folder>"), removedNew.stderr);
  assert.ok(!existsSync(missing.folder), "gallery new made no folder");
  // Removed, every other folder stays as it is, and its documents open and are made (G1: tests/browser's folderUnifiedG1).
  const other = path.join(base, "cases", "other");
  await write(path.join(other, "a.md"), "# A\n");
  await addFolder(other);
  assert.ok(folderId(other), "another folder added");
  const otherNew = gallery("new", path.join(other, "周报.html"));
  assert.equal(otherNew.status, 0, otherNew.stderr + otherNew.stdout);
  assert.ok(existsSync(path.join(other, "周报.html")), "gallery new <path> in it");
  const otherCheck = gallery("check", path.join(other, "周报.html"));
  assert.equal(otherCheck.status, 0, otherCheck.stderr + otherCheck.stdout);
  done = await ensureDefaultFolder({ language: "zh" });
  assert.ok(!existsSync(missing.folder), "a later start makes none either");

  // b) empty: the starter written in it.
  const empty = await fresh("empty", { make: (folder) => fs.mkdir(folder, { recursive: true }) });
  done = await ensureDefaultFolder({ language: "zh" });
  assert.equal(done.did, "made");
  assert.deepEqual(await fs.readdir(empty.folder), [zh]);
  assert.ok(folderId(empty.folder));

  // c) a plain folder of the user's: registered, its files untouched, the starter beside them.
  const plain = await fresh("plain", { make: async (folder) => { await write(path.join(folder, "笔记.md"), "# 笔记\n"); await write(path.join(folder, "数据", "表.csv"), "a,b\n1,2\n"); } });
  const plainBefore = await fingerprint(plain.folder);
  done = await ensureDefaultFolder({ language: "zh" });
  assert.equal(done.did, "registered", JSON.stringify(done));
  const plainAfter = await fingerprint(plain.folder);
  assert.ok(plainAfter[zh], "the starter beside them");
  delete plainAfter[zh];
  assert.deepEqual(plainAfter, plainBefore, "the user's files untouched, nothing else added");
  assert.equal(marked(plain.settings).how, "registered");
  // An English system: the starter's name and language follow the files' language.
  const english = await fresh("english");
  done = await ensureDefaultFolder({ language: "en" });
  assert.equal(done.did, "made");
  assert.deepEqual(await fs.readdir(english.folder), [STARTER.en.name]);
  assert.match(await fs.readFile(path.join(english.folder, STARTER.en.name), "utf8"), /lang="en"/);

  // d) the old layout: left alone (for gallery migrate), unregistered, unmarked, said in the outline's facts.
  const oldDocs = await fresh("old-documents", { make: async (folder) => { await write(path.join(folder, "季度复盘", "doc.html"), '<!doctype html><html><head><title>季度复盘</title></head><body><main class="doc-page"><h1>季度复盘</h1></main></body></html>'); await write(path.join(folder, "季度复盘", "doc.json"), "{}"); await write(path.join(folder, "看板", "report.html"), "<!doctype html><html><head><title>看板</title></head><body></body></html>"); await write(path.join(folder, "看板", "report.json"), "{}"); } });
  const oldBefore = await fingerprint(oldDocs.folder);
  done = await ensureDefaultFolder({ language: "zh" });
  assert.equal(done.did, "old", JSON.stringify(done));
  assert.deepEqual(done.old, { workspace: false, documents: 1 });
  assert.deepEqual(await fingerprint(oldDocs.folder), oldBefore, "nothing written in it");
  assert.ok(!folderId(oldDocs.folder), "unregistered");
  assert.ok(!existsSync(oldDocs.settings) || !marked(oldDocs.settings), "unmarked");
  assert.deepEqual(defaultFolderFacts().old, { workspace: false, documents: 1 }, "the sidebar's low line");
  assert.equal((await ensureDefaultFolder({ language: "zh" })).did, "old", "looked at again at the next start (migrated by then, registered then)");
  const oldWs = await fresh("old-workspace", { make: async (folder) => { await write(path.join(folder, "gallery.json"), `${JSON.stringify(WORKSPACE_MARK, null, 2)}\n`); await write(path.join(folder, "weekly", "doc.html"), "<!doctype html><h1>周报</h1>"); await write(path.join(folder, "weekly", "doc.json"), "{}"); } });
  const wsBefore = await fingerprint(oldWs.folder);
  done = await ensureDefaultFolder({ language: "zh" });
  assert.equal(done.did, "old");
  assert.deepEqual(done.old, { workspace: true, documents: 1 });
  assert.deepEqual(await fingerprint(oldWs.folder), wsBefore, "nothing written in it");
  assert.deepEqual(oldLayoutOf(path.join(base, "plain")), null, "a plain folder is no old layout");

  // A file where the folder would be, a folder Gallery keeps: refused, marked, nothing made.
  const file = await fresh("file", { make: (folder) => write(folder, "not a folder") });
  done = await ensureDefaultFolder({ language: "zh" });
  assert.deepEqual([done.did, done.reason], ["refused", "file"]);
  assert.equal(marked(file.settings).reason, "file");
  const inData = await fresh("in-data");
  process.env.GALLERY_DEFAULT_WORKSPACE = path.join(process.env.GALLERY_DATA_DIR, "mine");
  done = await ensureDefaultFolder({ language: "zh" });
  assert.deepEqual([done.did, done.reason], ["refused", "data"]);
  assert.ok(!existsSync(path.join(process.env.GALLERY_DATA_DIR, "mine")), "the folder it made for it taken away again");
  void inData;
  // A settings.json that is no JSON object: not looked at (nothing made, nothing overwritten).
  const unread = await fresh("unread");
  await write(unread.settings, "[1, 2");
  done = await ensureDefaultFolder({ language: "zh" });
  assert.equal(done.did, "unread");
  assert.ok(!existsSync(unread.folder) && readFileSync(unread.settings, "utf8") === "[1, 2");
  // A sandbox's server (GALLERY_SANDBOX): nothing of this, the user's folders none of its business.
  const off = await fresh("sandbox");
  done = await ensureDefaultFolder({ language: "zh", env: { ...process.env, GALLERY_SANDBOX: "1" } });
  assert.equal(done.did, "off");
  assert.ok(!existsSync(off.folder) && !existsSync(off.settings));

  // ---------- 3. 添加文件夹…'s preview reads no file's content (but a pair's .html head, MF-16d) ----------
  const library = path.join(base, "library");
  await write(path.join(library, "a.md"), "# A\n");
  await write(path.join(library, "笔记", "b.markdown"), "# B\n");
  await write(path.join(library, "页面.html"), "<!doctype html><meta name=\"gallery:format\" content=\"gallery-html/1\"><h1>Gallery 的</h1>");
  await write(path.join(library, "网页", "c.html"), "<!doctype html><h1>网页</h1>");
  await write(path.join(library, "数据", "表.csv"), "a,b\n");
  await write(path.join(library, "数据", "记录.jsonl"), "{}\n");
  await write(path.join(library, "旧文档", "doc.html"), '<!doctype html><html><head><title>旧</title></head><body><main class="doc-page"><h1>旧</h1></main></body></html>');
  await write(path.join(library, "旧文档", "doc.json"), "{}");
  // A plain page with the data file of its name (MF-16d): a page and a data file, its .html's head read to tell it.
  await write(path.join(library, "看板", "report.html"), "<!doctype html><html><head><title>看板</title></head><body><div id=app></div></body></html>");
  await write(path.join(library, "看板", "report.json"), '{"rows":[]}');
  await write(path.join(library, "旧工作区", "gallery.json"), `${JSON.stringify(WORKSPACE_MARK)}\n`);
  await write(path.join(library, "旧工作区", "x", "doc.html"), "<!doctype html>");
  await write(path.join(library, "旧工作区", "x", "doc.json"), "{}");
  await write(path.join(library, ".gitignore"), "skipped/\n");
  await write(path.join(library, "skipped", "d.md"), "# D\n");
  await write(path.join(library, ".obsidian", "app.json"), "{}");
  const reads = [];
  const saved = { readFile: fs.readFile, open: fs.open, readFileSync: nodeFs.readFileSync, openSync: nodeFs.openSync, createReadStream: nodeFs.createReadStream };
  fs.readFile = (file, ...rest) => { reads.push(String(file)); return saved.readFile(file, ...rest); };
  fs.open = (file, ...rest) => { reads.push(String(file)); return saved.open(file, ...rest); };
  nodeFs.readFileSync = (file, ...rest) => { reads.push(String(file)); return saved.readFileSync(file, ...rest); };
  nodeFs.openSync = (file, ...rest) => { reads.push(String(file)); return saved.openSync(file, ...rest); };
  nodeFs.createReadStream = (file, ...rest) => { reads.push(String(file)); return saved.createReadStream(file, ...rest); };
  let preview;
  try {
    preview = await previewFolder(library);
  } finally {
    Object.assign(fs, { readFile: saved.readFile, open: saved.open });
    Object.assign(nodeFs, { readFileSync: saved.readFileSync, openSync: saved.openSync, createReadStream: saved.createReadStream });
  }
  const contents = reads.filter((file) => path.basename(file) !== ".gitignore").map((file) => path.relative(library, file).split(path.sep).join("/")).sort();
  assert.ok(reads.some((file) => path.basename(file) === ".gitignore"), "the .gitignore read");
  assert.deepEqual([...new Set(contents)], [".obsidian/app.json", "旧文档/doc.html", "看板/report.html"], `only the .gitignore files, the vault's app.json (where its attachments go: none of them counted) and, of a folder holding a pair, its .html (its first 64 KB): ${contents.join(", ")}`);
  assert.deepEqual({ ...preview, folders: undefined }, { documents: 9, html: 3, data: 2, text: 1, legacy: 1, folders: undefined, gitignored: 1, obsidian: true, cut: false, coverage: { state: "complete" }, workspaces: 1 }, "two Markdown, three pages (a Gallery one among them, unread; the plain page with its data one), two tables, one plain text file (that data: the old document's doc.json none apart), one old document; the old workspace passed over, counted apart");

  // ---------- 4. 选择文件夹's hook (the scenarios'): the dialog's answer without a dialog ----------
  assert.deepEqual(await pickFolder({ env: { GALLERY_FOLDER_PICKER: library } }), { ok: true, path: library });
  assert.deepEqual(await pickFolder({ env: { GALLERY_FOLDER_PICKER: "cancel" } }), { ok: false, reason: "cancel" });
  assert.deepEqual(await pickFolder({ env: { GALLERY_FOLDER_PICKER: "none" } }), { ok: false, reason: "none" });
  assert.deepEqual(await pickFolder({ env: {}, platform: "aix" }), { ok: false, reason: "none" }, "no dialog on such a system");

  // Windows desktop and web share the server's picker. Check its setup without ever opening a window.
  const picker = await fs.readFile(new URL("../../src/server/folder-picker.mjs", import.meta.url), "utf8");
  assert.match(picker, /SetThreadDpiAwarenessContext\(PerMonitorV2\)[\s\S]*new Form\(\)[\s\S]*new FileOpenDialog\(\)/);
  assert.match(picker, /finally\s*\{\s*if \(previous != IntPtr.Zero\) SetThreadDpiAwarenessContext\(previous\)/);
  assert.match(picker, /dialog\.SetOptions\(options \| FOS_PICKFOLDERS \| FOS_FORCEFILESYSTEM \| FOS_PATHMUSTEXIST/);
  assert.doesNotMatch(picker, /FolderBrowserDialog|BrowseForFolder/, "never fall back to the old folder tree");

  console.log(`Checked the default folder and 添加文件夹… (stage 3c): ${through.length} junctions and every refusal (home, drive, data and asset folders either way, overlap either way, an old workspace${process.platform === "win32" ? ", another case" : ""}${symbolic ? ", a symbolic link" : ""}); a first start's default folder missing, empty, plain, English, of the old layout (documents, a workspace), a file, in the data folder, settings unread, a sandbox's; never made nor registered again once removed; its starter checked; gallery new with no path; the preview reading only .gitignore files and a pair's .html head (a plain page beside its data none of the old); the picker's hook.`);
} finally {
  // The shared server gallery new <path> started (its data folder's server.json): stopped, never left running after the test.
  await stopServers(base);
  for (const [name, value] of Object.entries(kept)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
}
