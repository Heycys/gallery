import { openFolder, until } from "./folder-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";

// A3 of the workbench plan (docs/folders.md "Opened by path"): a folder's scan exclusions (a dot name, node_modules and the rest of
// SKIPPED, .gitignore, the settings' exclusions, a lockfile) say what the column finds, watches and indexes by itself, never what can
// be opened by its path. Each of the four policies of the plan's table, one by one:
//   1. access: a path of the folder only (a link to a file outside refused, 404 "passed": the one refusal of that word left; a
//      link to one inside said with its target, 409 "link"; a path with "..", 400);
//   2. scan exclusions: logs/run.md (.gitignore), .claude/plan.md, node_modules/pkg/README.md, .git/config opened by
//      /folder/locate: registered "explicit" (never in the tree, the search, "@"), their facts saying why (`unlisted`), kept by a
//      read of the whole folder, by a restart of its runtime, followed by their inode through a rename in their folder, and
//      none of them once listed again; the scan itself still lists none of them;
//   3. view filter: a kind the folder's settings hide made by folder/new all the same (400 "hidden" before), its facts
//      `unlisted: "hidden"`, not in the tree;
//   4. capabilities: .git's files read only (the text page's `why` "vcs", its edit refused, the DocumentService's write gate:
//      READONLY), a file of no format sniffed (Q8: its first 8 KB with no zero byte and UTF-8, shown as text, read only; else 415
//      "unknown"); a picture, a PDF, a sound or a video never sniffed (an ASCII PDF and an SVG read as UTF-8): 415 "preview" with its
//      kind (docs/folders.md "Previews"), nothing registered.
// And the watches (./folder-explicit.mjs): a file opened by its path watched by itself while a page of it listens (its folder's
// watch, polling where none can be had), its news told, a rename in its folder told as one, released when the page closes and when
// the runtime closes (the server's idle reclaim): no watch left (counted).

const { watchExplicit, sniffText } = await import("../../src/server/folder-explicit.mjs");
const { exclusionOf, inVersionStore, rulesOf, scanFolder } = await import("../../src/server/folder-scan.mjs");

const closers = [];
const settle = (ms = 200) => new Promise((resolve) => setTimeout(resolve, ms));
try {
  // ---------- the words of a passed-over path (folder-scan.mjs exclusionOf) ----------
  {
    const at = await openFolder({ files: { ".gitignore": "logs/\n*.tmp\n" } });
    const rules = rulesOf(at.root, { exclude: ["归档/"] });
    await rules.load("", [".gitignore"]);
    assert.deepEqual(exclusionOf(rules, ".git/config"), { why: "vcs", at: ".git", folder: true });
    assert.deepEqual(exclusionOf(rules, ".claude/plan.md"), { why: "dot", at: ".claude", folder: true });
    assert.deepEqual(exclusionOf(rules, "a/node_modules/pkg/README.md"), { why: "dependency", at: "a/node_modules", folder: true });
    assert.deepEqual(exclusionOf(rules, "logs/run.md"), { why: "gitignore", at: "logs", folder: true });
    assert.deepEqual(exclusionOf(rules, "x.tmp"), { why: "gitignore", at: "x.tmp", folder: false });
    assert.deepEqual(exclusionOf(rules, "归档/旧.md"), { why: "exclude", at: "归档", folder: true });
    assert.deepEqual(exclusionOf(rules, "package-lock.json"), { why: "lockfile", at: "package-lock.json", folder: false });
    assert.deepEqual(exclusionOf(rules, ".env"), { why: "dot", at: ".env", folder: false });
    assert.equal(exclusionOf(rules, "docs/a.md"), null);
    assert.ok(inVersionStore(".git/config") && inVersionStore("sub/.GIT/HEAD") && inVersionStore(".hg/store") && !inVersionStore("git/config") && !inVersionStore(".github/x.yml"));
    await at.close();
  }

  // ---------- sniffText (Q8) ----------
  {
    const dir = path.join(process.env.GALLERY_DATA_DIR, "sniff");
    await fs.mkdir(dir, { recursive: true });
    const put = async (name, bytes) => { await fs.writeFile(path.join(dir, name), bytes); return path.join(dir, name); };
    assert.equal(await sniffText(await put("NOTICE", "MIT License\n\nCopyright\n")), true, "plain text");
    assert.equal(await sniffText(await put("empty", "")), true, "an empty file: text");
    assert.equal(await sniffText(await put("bom", Buffer.from([0xef, 0xbb, 0xbf, 0x61]))), true, "UTF-8 with a BOM");
    // A character cut by the end of the first 8 KB still reads.
    assert.equal(await sniffText(await put("cut", Buffer.concat([Buffer.from("a".repeat(8191)), Buffer.from("中")]))), true, "a character cut at 8 KB");
    assert.equal(await sniffText(await put("zero", Buffer.from([0x61, 0x00, 0x62]))), false, "a zero byte: not text");
    assert.equal(await sniffText(await put("utf16", Buffer.from([0xff, 0xfe, 0x61, 0x00]))), false, "UTF-16: not text");
    assert.equal(await sniffText(await put("latin", Buffer.from([0x61, 0xe9, 0x62]))), false, "not UTF-8: not text");
    assert.equal(await sniffText(path.join(dir, "none")), false, "none there");
  }

  // ---------- the watches by themselves (folder-explicit.mjs watchExplicit) ----------
  {
    const root = path.join(process.env.GALLERY_DATA_DIR, "watch-explicit");
    await fs.mkdir(path.join(root, ".claude"), { recursive: true });
    await fs.writeFile(path.join(root, ".claude", "plan.md"), "# 计划\n");
    await fs.writeFile(path.join(root, ".claude", "other.md"), "# 别的\n");
    const changed = [];
    const moved = [];
    const watch = watchExplicit(root, { changed: (relative) => changed.push(relative), moved: (from, to) => moved.push([from, to]), every: 100 });
    assert.equal(watch.handles, 0, "nothing watched before it is asked");
    watch.set([".claude/plan.md"]);
    assert.equal(watch.handles, 1, "one watch of the file's folder");
    watch.set([".claude/plan.md", ".claude/plan.md"]);
    assert.equal(watch.handles, 1, "a folder watched once");
    await settle(100);
    await fs.writeFile(path.join(root, ".claude", "plan.md"), "# 计划\n\n改了\n");
    await until(() => changed.includes(".claude/plan.md"), 5000);
    // Another file of the folder written: none of its news.
    changed.length = 0;
    await fs.writeFile(path.join(root, ".claude", "other.md"), "# 别的\n\n也改了\n");
    await settle(300);
    assert.ok(!changed.includes(".claude/other.md"), `another file of its folder is none of its news: ${changed}`);
    // A rename in its folder: told as one (the same inode at the other name).
    await fs.rename(path.join(root, ".claude", "plan.md"), path.join(root, ".claude", "plan-2.md"));
    await until(() => moved.length > 0, 5000);
    assert.deepEqual(moved[0], [".claude/plan.md", ".claude/plan-2.md"]);
    watch.set([]);
    assert.equal(watch.handles, 0, "let go when no file of it is asked");
    // A watch that cannot be had: polling instead, its news the same.
    const polled = [];
    const failing = watchExplicit(root, { changed: (relative) => polled.push(relative), every: 50, watch: () => { throw Object.assign(new Error("no more"), { code: "ENOSPC" }); } });
    failing.set([".claude/plan-2.md"]);
    assert.deepEqual(failing.polling, [".claude"], "polled where no watch was had");
    assert.equal(failing.handles, 1, "its timer counted");
    await fs.writeFile(path.join(root, ".claude", "plan-2.md"), "# 计划\n\n轮询\n");
    await until(() => polled.includes(".claude/plan-2.md"), 5000);
    failing.close();
    assert.equal(failing.handles, 0, "closed: no timer left");
    watch.close();
    assert.equal(watch.handles, 0, "closed: no watch left");
  }

  // ---------- a folder's runtime: the four policies ----------
  const files = {
    ".gitignore": "logs/\n",
    "README.md": "# 说明\n",
    "logs/run.md": "# 运行记录\n\n第一行\n",
    ".claude/plan.md": "# 计划\n\n- 第一步\n",
    "node_modules/pkg/README.md": "# pkg\n\nA package.\n",
    ".git/config": "[core]\n\trepositoryformatversion = 0\n",
    "NOTICE": "MIT License\n",
    "data.bin": "\u0000\u0001\u0002",
    "旧表.xls": "名称\t金额\n甲\t1\n",
    "模板.XLT": "words\n",
    "二进制.xlsb": "words\n",
    "表.csv": "名称\n甲\n",
    "plain.pdf": "%PDF-1.1\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n",
    "icon.SVG": "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 8 8\"/>\n",
    "clip.mp4": "\u0000\u0000\u0000\u0014ftypisom",
  };
  const at = await openFolder({ files, watch: true });
  closers.push(() => at.close());
  const store = at.runtime.store();
  const locate = (relative) => at.post("/__gallery/folder/locate", { path: relative });
  const listed = async () => (await at.get("/__gallery/folder/tree?dir=")).body;

  // 2. scan exclusions: the scan lists none of them; each opens by its path, registered "explicit".
  const scanned = await scanFolder(at.root, { settings: {} });
  assert.deepEqual([...scanned.docs.keys()].sort(), ["README.md", "表.csv"], "the scan lists what it listed before: no dot folder, no node_modules, nothing .gitignore names");
  const ids = {};
  for (const [relative, why, unlistedAt, format] of [["logs/run.md", "gitignore", "logs", "markdown"], [".claude/plan.md", "dot", ".claude", "markdown"], ["node_modules/pkg/README.md", "dependency", "node_modules", "markdown"], [".git/config", "vcs", ".git", "text"], ["NOTICE", "unknown", undefined, "text"]]) {
    const found = await locate(relative);
    assert.equal(found.status, 200, `${relative}: ${JSON.stringify(found.body)}`);
    assert.deepEqual([found.body.doc.path, found.body.doc.format, found.body.doc.unlisted, found.body.doc.unlistedAt], [relative, format, why, unlistedAt], `${relative}: its facts say why the column does not list it`);
    ids[relative] = found.body.doc.id;
    assert.equal(store.isExplicit(ids[relative]), true, `${relative}: its record explicit`);
    assert.equal((await at.get(`/__gallery/folder/doc?id=${ids[relative]}`)).body.doc.unlisted, why, `${relative}: the doc route says it too`);
  }
  // The same path asked again: the same record.
  assert.equal((await locate("logs/run.md")).body.doc.id, ids["logs/run.md"]);
  // A listed file's facts say nothing of it.
  const readme = await locate("README.md");
  assert.equal(readme.status, 200);
  assert.equal(readme.body.doc.unlisted, undefined, "a listed document: no unlisted");
  // Never in the tree, the search, the folder's list.
  const top = await listed();
  assert.deepEqual(top.documents.map((doc) => doc.path).sort(), ["README.md", "表.csv"], "the tree: as the scan lists it");
  assert.deepEqual(top.folders, [], "no folder of theirs listed");
  assert.ok(!store.list().some((doc) => Object.values(ids).includes(doc.id)), "the folder's list has none of them");
  assert.equal(store.explicit().length, 5, "the explicit ones apart");
  // A binary file of no format: refused (415 "unknown"), nothing registered.
  const binary = await locate("data.bin");
  assert.deepEqual([binary.status, binary.body.reason], [415, "unknown"], JSON.stringify(binary.body));
  assert.equal(store.idOf(path.join(at.root, "data.bin")), null);
  // An old Excel file (.xls, .xlt, .xlsb: format-rows.mjs officeOf) is never read as text, though its bytes are text here (tab-separated
  // words, as a workbook saved as text is): 415 "unknown", nothing registered (a NOTICE of the same kind of bytes still opens as text).
  for (const relative of ["旧表.xls", "模板.XLT", "二进制.xlsb"]) {
    const old = await locate(relative);
    assert.deepEqual([old.status, old.body.reason], [415, "unknown"], `${relative}: ${JSON.stringify(old.body)}`);
    assert.equal(store.idOf(path.join(at.root, relative)), null, `${relative}: nothing registered`);
  }
  // A picture, a PDF, a sound, a video: never sniffed as text (an ASCII PDF, an SVG read as UTF-8): 415 "preview" with its kind.
  for (const [relative, kind] of [["plain.pdf", "pdf"], ["icon.SVG", "image"], ["clip.mp4", "video"]]) {
    const preview = await locate(relative);
    assert.deepEqual([preview.status, preview.body.reason, preview.body.kind], [415, "preview", kind], `${relative}: ${JSON.stringify(preview.body)}`);
    assert.ok(preview.body.message, "said why");
    assert.equal(store.idOf(path.join(at.root, ...relative.split("/"))), null, `${relative}: nothing registered`);
  }

  // Their pages: a Markdown file opened by its path edits (logs/run.md, .claude/plan.md), .git's does not.
  const planPage = await at.page(ids[".claude/plan.md"]);
  assert.match(planPage, /第一步/, "its page shows it");
  assert.match(planPage, /data-ge-block/, "an editing page (instrumented): a Markdown file opened by its path edits");

  // 4. capabilities: .git's read only, a sniffed file read only.
  for (const [relative, why] of [[".git/config", "vcs"], ["NOTICE", "unknown"]]) {
    const read = await at.post("/__gallery/folder/text-read", { slug: ids[relative] });
    assert.deepEqual([read.status, read.body.editable, read.body.why], [200, false, why], `${relative}: ${JSON.stringify(read.body)}`);
    const edit = await at.post("/__gallery/folder/text-edit", { slug: ids[relative], version: read.body.version, base: read.body.sse, request: { text: "x\n" } });
    assert.ok(edit.status >= 400 && !edit.body.ok, `${relative}: its edit refused: ${JSON.stringify(edit.body)}`);
    // The DocumentService's gate refuses a write of it whatever asks (READONLY).
    await assert.rejects(at.runtime.mount().write(ids[relative], "overwritten\n", { expect: await at.file(relative) }), (error) => error.code === "READONLY", `${relative}: the write gate`);
  }
  assert.equal(await at.file(".git/config"), files[".git/config"], ".git/config as it was");
  assert.equal(await at.file("NOTICE"), files.NOTICE, "NOTICE as it was");
  // A Markdown file in a node_modules folder edits (only .git is read only): the gate lets it through.
  const pkg = ids["node_modules/pkg/README.md"];
  assert.equal(await at.runtime.mount().write(pkg, "# pkg\n\nEdited.\n", { expect: await at.file("node_modules/pkg/README.md") }), true, "a dependency's file written");

  // A read of the whole folder (刷新): every one of them kept, none missing.
  await at.runtime.refresh();
  for (const [relative, docId] of Object.entries(ids)) assert.deepEqual([store.idOf(path.join(at.root, ...relative.split("/"))), store.isExplicit(docId)], [docId, true], `${relative}: kept by a read of the whole folder`);

  // An Agent's edit of one, its page listening: its page told (the folder's watcher hears none of .claude's).
  const told = [];
  const listening = await new Promise((resolve, reject) => {
    const request = http.get(`${at.origin}/__gallery/events?slug=${ids[".claude/plan.md"]}`, (response) => {
      response.setEncoding("utf8");
      response.on("data", (chunk) => told.push(chunk));
      resolve({ request, response });
    });
    request.on("error", reject);
  });
  await until(() => at.runtime.explicitWatches === 1, 5000);
  const before = told.join("").match(/data: report \S+/g)?.length ?? 0;
  await settle(200);
  await fs.writeFile(path.join(at.root, ".claude", "plan.md"), "# 计划\n\n- 第一步\n- 第二步（Agent 加的）\n");
  await until(() => (told.join("").match(/data: report \S+/g)?.length ?? 0) > before, 10000);
  assert.match(await at.page(ids[".claude/plan.md"]), /第二步（Agent 加的）/, "its page shows the Agent's words");
  // A rename in its folder (its page listening, its watch hearing it): the same file id at the new name, explicit still.
  await settle(200);
  await fs.rename(path.join(at.root, ".claude", "plan.md"), path.join(at.root, ".claude", "plan-renamed.md"));
  await until(() => store.idOf(path.join(at.root, ".claude", "plan-renamed.md")) === ids[".claude/plan.md"], 10000);
  assert.equal(store.isExplicit(ids[".claude/plan.md"]), true, "explicit at its new name");
  assert.equal((await at.get(`/__gallery/folder/doc?id=${ids[".claude/plan.md"]}`)).body.doc.path, ".claude/plan-renamed.md");
  // Still watched at its new name (the watch set again once the batch has followed it), an Agent's edit there told.
  await until(() => at.runtime.explicitWatches === 1, 5000).catch(() => {});
  assert.equal(at.runtime.explicitWatches, 1, "still watched at its new name");
  const beforeRenamedEdit = told.join("").match(/data: report \S+/g)?.length ?? 0;
  await settle(200);
  await fs.writeFile(path.join(at.root, ".claude", "plan-renamed.md"), "# 计划\n\n- 改名以后 Agent 又写\n");
  await until(() => (told.join("").match(/data: report \S+/g)?.length ?? 0) > beforeRenamedEdit, 10000);
  // Its page closed: its watch let go.
  listening.request.destroy();
  await until(() => at.runtime.explicitWatches === 0, 5000);

  // Renamed while no page listens: gone from its path (missing), found again by its inode when it is opened by its new path.
  await fs.rename(path.join(at.root, "logs", "run.md"), path.join(at.root, "logs", "run-2.md"));
  await at.runtime.refresh();
  assert.equal(store.fileOf(ids["logs/run.md"]), null, "gone from its path");
  const again = await locate("logs/run-2.md");
  assert.equal(again.body.doc.id, ids["logs/run.md"], "opened by its new path: the same file id (its inode)");

  // A file opened by its path that the scan lists once the settings change: listed, explicit no more.
  await at.post("/__gallery/folder/settings", { gitignore: false });
  await at.runtime.refresh();
  assert.equal(store.isExplicit(ids["logs/run.md"]), false, "listed now: explicit no more");
  assert.ok((await listed()).folders.some((folder) => folder.path === "logs"), "its folder listed");
  assert.equal((await at.get(`/__gallery/folder/doc?id=${ids["logs/run.md"]}`)).body.doc.unlisted, undefined, "its facts say nothing of it");

  // A restart of the runtime: the explicit ones kept (the registry's), their facts as before.
  const id = at.id;
  const root = at.root;
  await at.close();
  closers.length = 0;
  const reopened = await openFolder({ root, id });
  closers.push(() => reopened.close());
  for (const relative of ["node_modules/pkg/README.md", ".git/config", "NOTICE"]) {
    const docId = reopened.runtime.store().idOf(path.join(root, ...relative.split("/")));
    assert.equal(docId, ids[relative], `${relative}: kept by a restart`);
    assert.equal(reopened.runtime.store().isExplicit(docId), true);
  }

  // 1. access: a path of the folder only.
  const outside = path.join(process.env.GALLERY_DATA_DIR, "outside-explicit");
  await fs.mkdir(outside, { recursive: true });
  await fs.writeFile(path.join(outside, "secret.md"), "# 外面的\n");
  await fs.symlink(outside, path.join(root, "linked"), "junction");
  const out = await reopened.post("/__gallery/folder/locate", { path: "linked/secret.md" });
  assert.deepEqual([out.status, out.body.reason], [404, "passed"], `a junction out of the folder: refused, ${JSON.stringify(out.body)}`);
  const up = await reopened.post("/__gallery/folder/locate", { path: "../outside-explicit/secret.md" });
  assert.equal(up.status, 400, "a path with ..: refused");
  // A file link (where the system lets one be made: Windows wants developer mode).
  const fileLink = await fs.symlink(path.join(outside, "secret.md"), path.join(root, "secret-link.md"), "file").then(() => true, () => false);
  if (fileLink) {
    const linkOut = await reopened.post("/__gallery/folder/locate", { path: "secret-link.md" });
    assert.deepEqual([linkOut.status, linkOut.body.reason], [404, "passed"], `a link to a file outside: refused, ${JSON.stringify(linkOut.body)}`);
  }

  // 3. view filter: a kind the settings hide, made all the same.
  const hide = await reopened.post("/__gallery/folder/settings", { hidden: ["csv"] });
  assert.equal(hide.status, 200, JSON.stringify(hide.body));
  const made = await reopened.post("/__gallery/folder/new", { dir: "", format: "csv" });
  assert.equal(made.status, 200, JSON.stringify(made.body));
  assert.equal(made.body.doc.unlisted, "hidden", "its facts: hidden by the settings");
  assert.ok(!(await reopened.get("/__gallery/folder/tree?dir=")).body.documents.some((doc) => doc.id === made.body.doc.id), "not in the tree");
  assert.equal((await reopened.get("/__gallery/folder/doc?id=表.csv")).status, 404, "(a name is no link)");
  assert.equal((await reopened.post("/__gallery/folder/locate", { path: "表.csv" })).body.doc.unlisted, "hidden", "a file of a hidden kind located: hidden said");

  // The runtime closed (the server's idle reclaim): no watch left.
  await reopened.close();
  closers.length = 0;
  assert.equal(reopened.runtime.explicitWatches, 0, "no watch left once closed");

  // ---------- the review (1): what is in .git takes no file operation either ----------
  // The write gate refused a write of its content alone: a delete, a move, a rename, a copy, a conversion and a picture went past
  // it (the lifecycle's routes ask only whether the record is known). Each refused now (409 "readonly"), across folders and a
  // folder of it too (the lifecycle's own refusal: the routes list no .git folder), the store's fence a backstop under them.
  {
    const { createDocumentLifecycle } = await import("../../src/server/document-lifecycle.mjs");
    const { sharedFileRegistry } = await import("../../src/server/file-registry.mjs");
    const { createDocumentStates } = await import("../../src/server/document-states.mjs");
    const lifecycle = createDocumentLifecycle({ files: sharedFileRegistry(), states: createDocumentStates(), logger: { warn() {}, info() {} } });
    const repo = await openFolder({ lifecycle, files: { "README.md": "# r\n", "sub/a.md": "# a\n", ".git/config": "[core]\n", ".git/description": "Unnamed repository\n", ".git/HEAD": "ref: refs/heads/main\n", ".git/notes.md": "# 在 .git 里\n\n正文\n" } });
    const other = await openFolder({ lifecycle, files: { "x.md": "# x\n" } });
    closers.push(() => repo.close(), () => other.close());
    const gitIds = {};
    for (const relative of [".git/config", ".git/description", ".git/HEAD", ".git/notes.md"]) gitIds[relative] = (await repo.post("/__gallery/folder/locate", { path: relative })).body.doc.id;
    const refused = (answer, what) => assert.deepEqual([answer.status, answer.body?.reason], [409, "readonly"], `${what}: ${JSON.stringify(answer.body)}`);
    refused(await repo.post("/__gallery/folder/trash", { slug: gitIds[".git/description"] }), "trash .git/description");
    refused(await repo.post("/__gallery/folder/move", { slug: gitIds[".git/HEAD"], to: "" }), "move .git/HEAD to the root");
    refused(await repo.post("/__gallery/folder/move", { slug: gitIds[".git/HEAD"], to: "sub" }), "move .git/HEAD into sub");
    refused(await repo.post("/__gallery/folder/rename", { slug: gitIds[".git/config"], name: "config-renamed" }), "rename .git/config");
    refused(await repo.post("/__gallery/folder/duplicate", { slug: gitIds[".git/notes.md"] }), "duplicate .git/notes.md");
    refused(await repo.post("/__gallery/folder/convert", { slug: gitIds[".git/notes.md"], to: "gallery-html" }), "convert .git/notes.md");
    const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
    refused(await repo.post("/__gallery/edit/upload", { slug: gitIds[".git/notes.md"], kind: "image", data: png, name: "x.png" }), "a picture pasted on .git/notes.md");
    const across = await lifecycle.moveAcross(repo.runtime.side(), other.runtime.side(), { fileId: gitIds[".git/HEAD"], to: "" });
    assert.deepEqual([across.ok, across.reason], [false, "readonly"], `moved across folders: ${JSON.stringify(across)}`);
    for (const [what, done] of [
      ["the .git folder deleted", await lifecycle.remove(repo.runtime.side(), { dir: ".git" })],
      ["the .git folder renamed", await lifecycle.rename(repo.runtime.side(), { dir: ".git", name: "git-old" })],
      ["the .git folder moved", await lifecycle.move(repo.runtime.side(), { dir: ".git", to: "sub" })],
      ["the .git folder moved across", await lifecycle.moveAcross(repo.runtime.side(), other.runtime.side(), { dir: ".git", to: "" })],
    ]) assert.deepEqual([done.ok, done.reason], [false, "readonly"], `${what}: ${JSON.stringify(done)}`);
    const ls = async (dir) => (await fs.readdir(path.join(repo.root, ...dir.split("/").filter(Boolean)))).sort();
    assert.deepEqual(await ls(".git"), ["HEAD", "config", "description", "notes.md"], ".git as it was: nothing moved, deleted, copied or made in it");
    assert.deepEqual(await ls(""), [".git", "README.md", "sub"], "the root as it was");
    assert.deepEqual(await ls("sub"), ["a.md"], "nothing moved into sub");
    assert.deepEqual(await fs.readdir(path.join(other.root)), ["x.md"], "nothing moved across");
    const binned = await fs.readdir(process.env.GALLERY_SYSTEM_TRASH, { recursive: true }).catch(() => []);
    assert.ok(!binned.some((name) => /description|HEAD/.test(name)), `nothing of .git in the system's bin: ${binned}`);
    // The store's fence: no file of .git written by any door (a backstop under the routes above and the write gate).
    assert.equal(repo.runtime.store().allowed(path.join(repo.root, ".git", "notes.md")), false, "the fence: a document of .git");
    assert.equal(repo.runtime.store().allowed(path.join(repo.root, ".git", "assets", "x.png")), false, "the fence: a picture beside it");
    assert.equal(repo.runtime.store().allowed(path.join(repo.root, "README.md")), true, "the fence: a listed document still");
    await repo.close();
    await other.close();
    closers.length = 0;
  }

  // ---------- the review (2): a read of the whole folder with no server keeps the files opened by their path ----------
  // gallery list with no server read the folder and took it in with no word of the explicit records, which made each of them
  // missing: once the server ran again, none opened (404 missing) or was taken back. The command now takes them in as the
  // runtime does (each there still as a plain file kept, marked explicit); a reconcile that says nothing of them leaves them.
  {
    const { execFile } = await import("node:child_process");
    const { promisify } = await import("node:util");
    const { fileURLToPath } = await import("node:url");
    const run = promisify(execFile);
    const bin = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "src", "cli", "bin.mjs");
    // Beside the data folder (a folder in it is Gallery's own: never added), taken away at the end.
    const root = `${process.env.GALLERY_DATA_DIR}-cli-list`;
    closers.push(() => fs.rm(root, { recursive: true, force: true }));
    const env = { ...process.env, GALLERY_NO_UPDATE_CHECK: "1" };
    for (const [relative, text] of Object.entries({ ".gitignore": "logs/\n", "README.md": "# r\n", ".claude/plan.md": "# 计划\n\n- 一\n", "logs/run.md": "# 运行\n" })) {
      await fs.mkdir(path.dirname(path.join(root, ...relative.split("/"))), { recursive: true });
      await fs.writeFile(path.join(root, ...relative.split("/")), text);
    }
    await run(process.execPath, [bin, "folder", "add", root], { env });
    const registered = JSON.parse(await fs.readFile(path.join(process.env.GALLERY_DATA_DIR, "folders.json"), "utf8"));
    const entry = registered.folders.find((folder) => path.resolve(folder.root).toLowerCase() === path.resolve(root).toLowerCase());
    const folderId = `fp-${entry.id}`;
    let opened = await openFolder({ root, id: folderId });
    const shut = () => opened.close();
    closers.push(shut);
    const cliIds = {};
    for (const relative of [".claude/plan.md", "logs/run.md"]) {
      const found = await opened.post("/__gallery/folder/locate", { path: relative });
      assert.equal(found.status, 200, JSON.stringify(found.body));
      cliIds[relative] = found.body.doc.id;
    }
    await opened.close();
    closers.splice(closers.indexOf(shut), 1);
    const listedNow = await run(process.execPath, [bin, "list"], { env });
    assert.match(listedNow.stdout, /README/, "gallery list lists the folder's documents");
    assert.doesNotMatch(listedNow.stdout, /plan\.md|run\.md/, "and none of those opened by their path");
    // Their records as the command left them on the disk (a registry of its own: this process's may still hold what it read before).
    const { createFileRegistry } = await import("../../src/server/file-registry.mjs");
    const onDisk = new Map(createFileRegistry({ data: process.env.GALLERY_DATA_DIR, logger: { warn() {}, info() {} } }).records(entry.id).map((record) => [record.fileId, record]));
    for (const [relative, docId] of Object.entries(cliIds)) assert.deepEqual([onDisk.get(docId)?.state, onDisk.get(docId)?.explicit], ["present", true], `${relative}: present and explicit as gallery list left it`);
    opened = await openFolder({ root, id: folderId });
    closers.push(shut);
    const again = opened.runtime.store();
    for (const [relative, docId] of Object.entries(cliIds)) {
      assert.deepEqual([again.idOf(path.join(root, ...relative.split("/"))), again.isExplicit(docId)], [docId, true], `${relative}: kept by gallery list with no server`);
      const doc = await opened.get(`/__gallery/folder/doc?id=${docId}`);
      assert.equal(doc.status, 200, `${relative}: opens after gallery list: ${JSON.stringify(doc.body)}`);
    }
    assert.deepEqual(again.explicit().map((doc) => doc.path).sort(), [".claude/plan.md", "logs/run.md"], "taken back as the server starts");
    // A reconcile that says nothing of the explicit records (another caller's, a full read): they are left as they are.
    await again.reconcile(new Map([["README.md", "markdown"]]), { full: true });
    assert.deepEqual(again.explicit().map((doc) => doc.path).sort(), [".claude/plan.md", "logs/run.md"], "a reconcile with no word of them leaves them");
    await opened.close();
    closers.splice(closers.indexOf(shut), 1);
    await fs.rm(root, { recursive: true, force: true });
    closers.length = 0;
  }

  // ---------- the review (3): deleted and written again, backed up and made again, its page listening ----------
  // Its own watch let it go the moment it was gone (and the folder's watcher hears nothing of .claude's), so a file deleted and
  // written again stayed "deleted"; and a backup by a rename (plan.md to plan.md.bak) took the document along to a name of no
  // format (its page showing the backup, its next save refused), the new plan.md a new document. Now a file gone stays watched
  // while its page listens, back as the same document when it comes back; a rename is followed only to a name of the same format.
  {
    const kept = path.join(process.env.GALLERY_DATA_DIR, "watch-kept");
    await fs.mkdir(path.join(kept, ".claude"), { recursive: true });
    await fs.writeFile(path.join(kept, ".claude", "plan.md"), "# 计划\n");
    const keptChanged = [];
    const keptMoved = [];
    const sameFormat = (from, to) => path.extname(from) === path.extname(to);
    const keeping = watchExplicit(kept, { changed: (relative) => keptChanged.push(relative), moved: (from, to) => keptMoved.push([from, to]), every: 100, follows: sameFormat });
    keeping.set([".claude/plan.md"]);
    await settle(100);
    await fs.rename(path.join(kept, ".claude", "plan.md"), path.join(kept, ".claude", "plan.md.bak"));
    await until(() => keptChanged.includes(".claude/plan.md") || keptMoved.length > 0, 5000);
    assert.deepEqual(keptMoved, [], "a rename to a name of another format is no move it follows");
    assert.equal(keeping.handles, 1, "still watched: the name it is waited at");
    keptChanged.length = 0;
    await fs.writeFile(path.join(kept, ".claude", "plan.md"), "# 计划\n\n新的\n");
    await until(() => keptChanged.includes(".claude/plan.md"), 5000);
    await settle(100);
    await fs.rename(path.join(kept, ".claude", "plan.md"), path.join(kept, ".claude", "plan-2.md"));
    await until(() => keptMoved.length > 0, 5000);
    assert.deepEqual(keptMoved[0], [".claude/plan.md", ".claude/plan-2.md"], "a rename to a name of its format followed");
    keeping.close();
    assert.equal(keeping.handles, 0);

    const at3 = await openFolder({ files: { "README.md": "# r\n", ".claude/plan.md": "# 计划\n\n旧\n" }, watch: true });
    closers.push(() => at3.close());
    const store3 = at3.runtime.store();
    const file = path.join(at3.root, ".claude", "plan.md");
    const planId = (await at3.post("/__gallery/folder/locate", { path: ".claude/plan.md" })).body.doc.id;
    const heard = [];
    const listen = await new Promise((resolve, reject) => {
      const request = http.get(`${at3.origin}/__gallery/events?slug=${planId}`, (response) => {
        response.setEncoding("utf8");
        response.on("data", (chunk) => heard.push(chunk));
        resolve(request);
      });
      request.on("error", reject);
    });
    const reports = () => heard.join("").match(/data: report \S+/g)?.length ?? 0;
    await until(() => at3.runtime.explicitWatches === 1, 5000);
    await settle(300);
    // Deleted, then written again a moment later: the same document, its page told.
    await fs.rm(file);
    await until(() => store3.fileOf(planId) === null, 10000);
    assert.equal(at3.runtime.explicitWatches, 1, "still watched while its page listens");
    let before = reports();
    await fs.writeFile(file, "# 计划\n\n删了再写\n");
    await until(() => store3.idOf(file) === planId, 10000).catch(() => {});
    assert.equal(store3.idOf(file), planId, "written again: the same document");
    assert.equal(store3.isExplicit(planId), true, "explicit still");
    await until(() => reports() > before, 10000);
    assert.match(await at3.page(planId), /删了再写/, "its page shows what was written");
    assert.equal((await at3.get(`/__gallery/folder/doc?id=${planId}`)).status, 200);
    // Backed up by a rename (plan.md.bak: no format), a new plan.md made: the document stays at plan.md.
    await settle(300);
    await fs.rename(file, `${file}.bak`);
    await settle(1500);
    assert.notEqual(store3.fileOf(planId), `${file}.bak`, "never taken along to the backup");
    before = reports();
    await fs.writeFile(file, "# 计划\n\n重新生成\n");
    await until(() => store3.idOf(file) === planId, 10000).catch(() => {});
    assert.equal(store3.idOf(file), planId, "made again: the same document at its name");
    assert.equal(store3.idOf(`${file}.bak`), null, "the backup no document");
    assert.match(await at3.page(planId), /重新生成/, "its page shows the new file");
    // Its page's next save writes plan.md, never the backup.
    assert.equal(await at3.runtime.mount().write(planId, "# 计划\n\n读者改的\n", { expect: await fs.readFile(file, "utf8") }), true);
    assert.equal(await fs.readFile(file, "utf8"), "# 计划\n\n读者改的\n");
    assert.equal(await fs.readFile(`${file}.bak`, "utf8"), "# 计划\n\n删了再写\n", "the backup as it was");
    // Gone while its page listens, then the page closed: its watch let go.
    await settle(300);
    await fs.rm(file);
    await until(() => store3.fileOf(planId) === null, 10000);
    listen.destroy();
    await until(() => at3.runtime.explicitWatches === 0, 5000);
    await at3.close();
    closers.length = 0;
  }
  console.log("Checked A3 (open anywhere): the words of a passed-over path (exclusionOf: vcs, dot, dependency, gitignore, exclude, lockfile); sniffText; a file's own watch (its news, a rename, polling where no watch, none left once closed); a folder's runtime: logs/run.md, .claude/plan.md, node_modules/pkg/README.md, .git/config and NOTICE opened by their path, explicit, never listed, kept by a read of the whole folder and a restart, followed through a rename, listed again once the settings say so; .git and sniffed text read only (the text page, the write gate); a junction or a link out of the folder refused (404 passed), a path with .. 400; a hidden kind made (unlisted hidden); no watch left once the page and the runtime close. The review: .git's files and folder take no file operation (trash, move, rename, copy, conversion, a picture, across folders: 409 readonly; the store's fence); gallery list with no server keeps the explicit records (and a reconcile with no word of them leaves them); a file deleted and written again, or backed up by a rename and made again, while its page listens, is the same document at its name (a rename followed only to a name of its format), its watch let go once the page closes.");
} finally {
  for (const close of closers) await close().catch(() => {});
}
