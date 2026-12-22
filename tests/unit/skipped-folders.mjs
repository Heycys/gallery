import { openFolder } from "./folder-env.mjs";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

// 5a-S (docs/folders.md "What a column lists", "The commands"): Gallery makes no
// document, and moves none by a rename, where a folder's column does not list it (src/server/folder-scan.mjs rulesOf: a folder of
// a build's output or of packages, SKIPPED, on any level of the path and in any case; a dot name; what .gitignore or the folder's
// settings exclude), as gallery open opens no file there: a document made there was listed until the folder was read again, its
// writes never heard. Each way in:
//   1. the words (src/cli/markdown-docs.mjs passedPart, passedPlace, leftOutLine): which folder, why, where to go instead;
//   2. the folder's routes: folder/new with a name (gallery new's, its folder need not be listed) and folder/rename of a folder;
//   2b. the lifecycle's one rule (src/server/document-lifecycle.mjs passedAt, the side's passedOver): a file renamed to a name
//      a .gitignore names, a document and a folder moved into a folder whose .gitignore names them, in the folder and across
//      folders; a light mount's side (no rules) passes nothing over;
//   2c. an import's pages of a page called Build or Target: in "Build 2/", "Target 2/" (the disk's place and a runtime's);
//   2d. what 5a-S left (5a-G): an import's names past a .gitignore's pattern (a file's, a folder's; a name given refused; a pattern
//      naming every one refused), a runtime's and with no server; a draft's first title never a name passed over; 撤销 of a move,
//      a delete undone and a restore from the trash never back where the column passes over now;
//   3. the commands: gallery new <file> and gallery import --to, with no server and with one running (gallery open of a file
//      there: the build's folders among its reasons); and gallery new's --no-preview and GALLERY_NO_PREVIEW (no server started,
//      one running told all the same).
// The workbench's own 新建 and 导入 go to folders the column lists alone (folders.has): no way in there but by the rules above.

const run = promisify(execFile);
const { passedPart, passedPlace, leftOutLine } = await import("../../src/cli/markdown-docs.mjs");
const { projectRoot } = await import("../../src/shared/paths.mjs");
const { portIsFree, processRuns } = await import("../../src/shared/preview-server.mjs");
const { galleryStarter } = await import("../../src/server/gallery-starter.mjs");

const DATA = process.env.GALLERY_DATA_DIR;
const temporary = path.join(DATA, "skipped-folders");
const write = async (file, text) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, text);
};
const started = new Set();
const closers = [];
try {
  // ---------- 1. the words ----------
  {
    const root = path.join(temporary, "words");
    await fs.mkdir(path.join(root, "a", "target", "b"), { recursive: true });
    await fs.mkdir(path.join(root, "Node_Modules"), { recursive: true });
    await fs.mkdir(path.join(root, ".hidden"), { recursive: true });
    await fs.mkdir(path.join(root, "drafts"), { recursive: true });
    await fs.mkdir(path.join(root, "归档"), { recursive: true });
    await write(path.join(root, ".gitignore"), "drafts/\n*.tmp.html\n");
    const settings = { exclude: ["归档/"] };
    assert.deepEqual(await passedPart(root, "a/target/b/x.html", settings), { why: "name", at: "a/target", folder: true }, "a build's folder on any level: the one on the way");
    assert.deepEqual(await passedPart(root, "Node_Modules/x.html", settings), { why: "name", at: "Node_Modules", folder: true }, "any case, as the scan compares names");
    assert.deepEqual(await passedPart(root, ".hidden/x.md", settings), { why: "name", at: ".hidden", folder: true }, "a dot name");
    assert.deepEqual(await passedPart(root, "drafts/x.html", settings), { why: "gitignore", at: "drafts", folder: true }, ".gitignore");
    assert.deepEqual(await passedPart(root, "归档/x.html", settings), { why: "exclude", at: "归档", folder: true }, "the folder's settings");
    assert.deepEqual(await passedPart(root, "a/x.tmp.html", settings), { why: "gitignore", at: "a/x.tmp.html", folder: false }, "the file itself");
    assert.equal(await passedPart(root, "a/x.html", settings), null, "a place the column lists");
    assert.equal(await passedPart(root, "a/target-notes/x.html", settings), null, "a name that only starts like one: listed");
    const said = passedPlace(root, { why: "name", at: "a/target", folder: true });
    assert.ok(said.startsWith(`${path.join(root, "a", "target")} 不在侧栏列出的范围里（target 是构建输出、依赖一类的文件夹，Gallery 不看这类文件夹：node_modules、`), said);
    assert.match(passedPlace(root, { why: "gitignore", at: "drafts", folder: true }), /\.gitignore 里写了它；文件夹设置里关掉「按 \.gitignore 跳过」才列出/);
    // leftOutLine: the place to use instead, the folder holding the one passed over.
    const folder = { id: "fp-aaaaaaaaaaaaaaaaaaaaaaaaaa", root };
    let instead = null;
    const line = await leftOutLine(folder, "a/target/b/x.html", (given) => { instead = given; return "后话"; });
    assert.deepEqual(instead, { folder: path.join(root, "a"), file: path.join(root, "a", "x.html") });
    assert.ok(line.endsWith("）：后话"), line);
    assert.equal(await leftOutLine(folder, "a/ok.html", () => "x"), null);
    assert.equal(await leftOutLine(folder, "a/x.tmp.html", () => "x", { file: false }), null, "the folders alone: a file's own name not asked");
  }

  // ---------- 2. the folder's routes ----------
  {
    const at = await openFolder({ files: { "docs/a.html": await galleryStarter({ title: "甲", language: "zh" }), "README.md": "# 说明\n" } });
    closers.push(() => at.close());
    for (const dir of ["target", "a/Build/b", "node_modules", "vendor"]) await fs.mkdir(path.join(at.root, ...dir.split("/")), { recursive: true });
    // folder/new with a name (gallery new <file>): its folder there on the disk, not listed (no document in it yet), never a passed-over one.
    for (const dir of ["target", "a/Build/b", "node_modules"]) {
      const made = await at.post("/__gallery/folder/new", { dir, name: "x.html", format: "gallery-html", title: "新的" });
      assert.deepEqual([made.status, made.body?.reason], [400, "passed"], `${dir}: ${JSON.stringify(made.body)}`);
      assert.ok(made.body.message.includes("不在侧栏列出的范围里"), made.body.message);
      assert.ok(!existsSync(path.join(at.root, ...dir.split("/"), "x.html")), `${dir}: nothing written`);
    }
    const listed = await at.post("/__gallery/folder/new", { dir: "a", name: "x.html", format: "gallery-html", title: "新的" });
    assert.equal(listed.status, 200, `a folder not listed yet but listable: made (${JSON.stringify(listed.body)})`);
    assert.ok(existsSync(path.join(at.root, "a", "x.html")));
    // folder/rename of a folder: never to a name the column passes over (what it holds would be listed no more).
    for (const name of ["build", "Target", "node_modules"]) {
      const renamed = await at.post("/__gallery/folder/rename", { dir: "docs", name });
      assert.deepEqual([renamed.status, renamed.body?.reason], [409, "name"], `${name}: ${JSON.stringify(renamed.body)}`);
      assert.ok(renamed.body.message.includes(`叫「${name}」的文件夹不在侧栏列出的范围里`), renamed.body.message);
      assert.ok(existsSync(path.join(at.root, "docs", "a.html")), `${name}: nothing renamed`);
    }
    const plain = await at.post("/__gallery/folder/rename", { dir: "docs", name: "文档" });
    assert.deepEqual([plain.status, plain.body?.renamed], [200, true], JSON.stringify(plain.body));
  }

  // ---------- 2b. the lifecycle's other ways (src/server/document-lifecycle.mjs passedAt: one rule for create, rename, move, moveAcross) ----------
  {
    const { createDocumentLifecycle } = await import("../../src/server/document-lifecycle.mjs");
    const { sharedFileRegistry } = await import("../../src/server/file-registry.mjs");
    const { createDocumentStates } = await import("../../src/server/document-states.mjs");
    const lifecycle = createDocumentLifecycle({ files: sharedFileRegistry(), states: createDocumentStates(), logger: { warn() {}, info() {} } });
    const src = await openFolder({ lifecycle, files: { ".gitignore": "*.tmp.md\n", "笔记.md": "# 笔记\n", "草稿.draft.md": "# 草稿\n", "归档/旧.md": "# 旧\n", "a/.gitignore": "*.draft.md\n归档/\n", "a/x.md": "# X\n" } });
    const dst = await openFolder({ lifecycle, files: { ".gitignore": "*.draft.md\n归档/\n", "已有.md": "# 已有\n" } });
    closers.push(() => src.close(), () => dst.close());
    // A file renamed to a name its .gitignore names: refused, nothing renamed; a plain name passes.
    const notes = src.idOf("笔记.md");
    const hidden = await src.post("/__gallery/folder/rename", { slug: notes, name: "笔记.tmp" });
    assert.deepEqual([hidden.status, hidden.body?.reason], [409, "name"], JSON.stringify(hidden.body));
    assert.ok(hidden.body.message.includes("叫「笔记.tmp.md」的文件不在侧栏列出的范围里"), hidden.body.message);
    assert.ok(existsSync(path.join(src.root, "笔记.md")) && !existsSync(path.join(src.root, "笔记.tmp.md")), "nothing renamed");
    // Moved in its folder into one whose .gitignore names it (a document, a folder): refused, nothing moved.
    const draft = await src.post("/__gallery/folder/move", { slug: src.idOf("草稿.draft.md"), to: "a" });
    assert.deepEqual([draft.status, draft.body?.reason], [409, "passed"], JSON.stringify(draft.body));
    assert.ok(draft.body.message.includes("移到「a」以后，侧栏不再列出「草稿.draft.md」"), draft.body.message);
    assert.ok(existsSync(path.join(src.root, "草稿.draft.md")) && !existsSync(path.join(src.root, "a", "草稿.draft.md")), "nothing moved");
    const dir = await src.post("/__gallery/folder/move", { dir: "归档", to: "a" });
    assert.deepEqual([dir.status, dir.body?.reason], [409, "passed"], JSON.stringify(dir.body));
    assert.ok(existsSync(path.join(src.root, "归档", "旧.md")), "the folder not moved");
    const listed = await src.post("/__gallery/folder/move", { slug: notes, to: "a" });
    assert.deepEqual([listed.status, listed.body?.moved], [200, true], `a place the column lists: moved (${JSON.stringify(listed.body)})`);
    // Into another registered folder whose .gitignore names it: the same.
    const across = await lifecycle.moveAcross(src.runtime.side(), dst.runtime.side(), { fileId: src.idOf("草稿.draft.md"), to: "" });
    assert.deepEqual([across.ok, across.reason], [false, "passed"], JSON.stringify(across));
    assert.ok(existsSync(path.join(src.root, "草稿.draft.md")) && !existsSync(path.join(dst.root, "草稿.draft.md")), "nothing moved across");
    const acrossDir = await lifecycle.moveAcross(src.runtime.side(), dst.runtime.side(), { dir: "归档", to: "" });
    assert.deepEqual([acrossDir.ok, acrossDir.reason], [false, "passed"], JSON.stringify(acrossDir));
    assert.ok(!existsSync(path.join(dst.root, "归档")), "the folder not moved across");
    // A side with no rules (a light mount's): nothing passed over.
    const bare = { ...src.runtime.side() };
    delete bare.passedOver;
    const made = await lifecycle.create(bare, { dir: "", format: "markdown", name: "光的.tmp.md" });
    assert.equal(made.ok, true, JSON.stringify(made));
  }

  // ---------- 2c. an import's pages of a page called as a build's folder ----------
  {
    const { createZip } = await import("../../src/transfer/zip.mjs");
    const { importIntoDirectory } = await import("../../src/transfer/folder-import.mjs");
    const zip = path.join(temporary, "pages.zip");
    await write(zip, Buffer.from(createZip([
      { name: "Build.md", data: "# Build\n\n文字" },
      { name: "Build/C.md", data: "C 的正文" },
      { name: "Target.md", data: "# Target\n\n文字" },
      { name: "Target/D.md", data: "D 的正文" },
    ])));
    // A folder of the disk (gallery import with no server).
    const disk = path.join(temporary, "imported");
    await fs.mkdir(disk, { recursive: true });
    const tree = await importIntoDirectory(disk, { file: zip });
    // A page and its pages' folder named together (docs/folders.md "Subpages", S6 of the plan of 2026-12-17): Build/ is no folder the
    // column lists, so the page is "Build 2.html" with "Build 2/" (before: Build.html beside Build 2/, a pair whose names did not match).
    assert.deepEqual(tree.made.map((each) => each.relative), ["Build 2.html", "Build 2/C.html", "Target 2.html", "Target 2/D.html"], "the pages' folders by names the column lists, each page named as its folder");
    // A registered folder's runtime (the workbench's 导入, gallery import with a server).
    const at = await openFolder({ files: { "已有.md": "# 已有\n" } });
    closers.push(() => at.close());
    const imported = await at.post("/__gallery/folder/import", { dir: "", path: zip });
    assert.equal(imported.status, 200, JSON.stringify(imported.body));
    assert.deepEqual(imported.body.made.map((each) => each.path ?? each.relative), ["Build 2.html", "Build 2/C.html", "Target 2.html", "Target 2/D.html"], JSON.stringify(imported.body.made));
    assert.ok(at.idOf("Build 2/C.html") && at.idOf("Target 2/D.html"), "listed: the column's records");
  }

  // ---------- 2d. what 5a-S left (5a-G): an import's names past a .gitignore's or the settings' pattern, a draft's first title, 撤销 of a move, a restore ----------
  {
    const { createZip } = await import("../../src/transfer/zip.mjs");
    const { importIntoDirectory } = await import("../../src/transfer/folder-import.mjs");
    const zip = path.join(temporary, "patterns.zip");
    await write(zip, Buffer.from(createZip([
      { name: "x.tmp.md", data: "# x.tmp\n\n文字" },
      { name: "草稿.md", data: "# 草稿\n\n文字" },
      { name: "草稿/甲.md", data: "甲的正文" },
    ])));
    const names = (made) => made.map((each) => each.path ?? each.relative).sort();
    const expected = ["x.tmp 2.html", "草稿 2/甲.html", "草稿 2.html"].sort(); // a page named as its pages' folder (草稿/ named by the .gitignore)
    // A registered folder's runtime: the next free name past a file a .gitignore names and a folder it names; a name given that it
    // names refused; a pattern that names every one refused, nothing written.
    const at = await openFolder({ files: { ".gitignore": "*.tmp.html\n草稿/\n", "已有.md": "# 已有\n" } });
    closers.push(() => at.close());
    const imported = await at.post("/__gallery/folder/import", { dir: "", path: zip });
    assert.equal(imported.status, 200, JSON.stringify(imported.body));
    assert.deepEqual(names(imported.body.made), expected, JSON.stringify(imported.body.made));
    assert.ok(at.idOf("x.tmp 2.html") && at.idOf("草稿 2/甲.html"), "listed: the column's records");
    const given = await at.post("/__gallery/folder/import", { dir: "", path: zip, name: "y.tmp.html" });
    assert.deepEqual([given.status, given.body?.reason], [409, "passed"], JSON.stringify(given.body));
    assert.ok(!existsSync(path.join(at.root, "y.tmp.html")), "a name given that the .gitignore names: nothing written");
    const every = await openFolder({ files: { ".gitignore": "*.html\n", "已有.md": "# 已有\n" } });
    closers.push(() => every.close());
    const none = await every.post("/__gallery/folder/import", { dir: "", path: zip });
    assert.deepEqual([none.status, none.body?.reason], [409, "passed"], JSON.stringify(none.body));
    assert.ok(none.body.message.includes("不在侧栏列出的范围里"), none.body.message);
    assert.deepEqual((await fs.readdir(every.root)).filter((name) => name.endsWith(".html")), [], "nothing written");
    // A folder of the disk in a registered folder (gallery import with no server): its rules, the .gitignore files on the way read.
    const disk = path.join(temporary, "patterns");
    await write(path.join(disk, ".gitignore"), "*.tmp.html\n");
    await write(path.join(disk, "sub", ".gitignore"), "草稿/\n");
    const tree = await importIntoDirectory(path.join(disk, "sub"), { file: zip, folder: { id: "fp-aaaaaaaaaaaaaaaaaaaaaaaaaa", root: disk, relative: "sub" } });
    assert.deepEqual(names(tree.made), expected, JSON.stringify(tree.made.map((each) => each.relative)));
    const unheld = path.join(temporary, "patterns-unheld");
    await write(path.join(unheld, ".gitignore"), "*.tmp.html\n");
    assert.deepEqual(names((await importIntoDirectory(unheld, { file: zip })).made), ["x.tmp.html", "草稿.html", "草稿/甲.html"].sort(), "a folder no registered folder holds: no rules but the names a column never lists (the build's)");
    // A pattern naming every folder of the page's name (草稿*/): no number cures it, so the page has no folder, its pages at its own
    // level (as the migration's takePage leaves one), the import done (before: 409 passed, the pages before it written).
    const flatNames = ["x.tmp.html", "甲.html", "草稿.html"].sort();
    const flatAt = await openFolder({ files: { ".gitignore": "草稿*/\n", "已有.md": "# 已有\n" } });
    closers.push(() => flatAt.close());
    const flatImported = await flatAt.post("/__gallery/folder/import", { dir: "", path: zip });
    assert.equal(flatImported.status, 200, JSON.stringify(flatImported.body));
    assert.deepEqual(names(flatImported.body.made), flatNames, JSON.stringify(flatImported.body.made));
    assert.ok(flatAt.idOf("甲.html") && flatAt.idOf("草稿.html"), "listed: the column's records");
    const flatDisk = path.join(temporary, "patterns-flat");
    await write(path.join(flatDisk, ".gitignore"), "草稿*/\n");
    const flatTree = await importIntoDirectory(flatDisk, { file: zip, folder: { id: "fp-bbbbbbbbbbbbbbbbbbbbbbbbbb", root: flatDisk, relative: "" } });
    assert.deepEqual(names(flatTree.made), flatNames, JSON.stringify(flatTree.made.map((each) => each.relative)));
    assert.deepEqual((await fs.readdir(flatDisk)).filter((name) => name.startsWith("草稿")), ["草稿.html"], "no folder made of it");

    const folder = await openFolder({ files: { "笔记.md": "# 笔记\n", "a/x.md": "# X\n", "b.md": "# 乙\n", "c.md": "# 丙\n" } });
    closers.push(() => folder.close());
    // A draft's first title: never a name the .gitignore names (it keeps the one 新建 gave it); a plain one renames it.
    const draft = await folder.post("/__gallery/folder/new", { dir: "", format: "markdown" });
    assert.equal(draft.status, 200, JSON.stringify(draft.body));
    const draftId = folder.idOf("未命名.md");
    assert.ok(draftId, "a draft");
    await folder.write(".gitignore", "*.tmp.md\n");
    const titled = await folder.post("/__gallery/folder/titled", { slug: draftId, title: "周报.tmp" });
    assert.deepEqual([titled.status, titled.body?.renamed], [200, false], JSON.stringify(titled.body));
    assert.ok(existsSync(path.join(folder.root, "未命名.md")) && !existsSync(path.join(folder.root, "周报.tmp.md")), "kept its name");
    const plain = await folder.post("/__gallery/folder/titled", { slug: draftId, title: "周报" });
    assert.deepEqual([plain.status, plain.body?.renamed], [200, true], JSON.stringify(plain.body));
    // 撤销 of a move: never back where the column passes over now (a .gitignore written since), the undo kept for later.
    const moved = await folder.post("/__gallery/folder/move", { slug: folder.idOf("笔记.md"), to: "a" });
    assert.deepEqual([moved.status, moved.body?.moved], [200, true], JSON.stringify(moved.body));
    await folder.write(".gitignore", "*.tmp.md\n/笔记.md\n"); // the root's alone: a/笔记.md listed still
    const refused = await folder.post("/__gallery/folder/unmove", { undo: moved.body.undo });
    assert.deepEqual([refused.status, refused.body?.reason], [409, "passed"], JSON.stringify(refused.body));
    assert.ok(refused.body.message.includes("侧栏不再列出「笔记.md」"), refused.body.message);
    assert.ok(existsSync(path.join(folder.root, "a", "笔记.md")) && !existsSync(path.join(folder.root, "笔记.md")), "left where it is");
    await folder.write(".gitignore", "*.tmp.md\n");
    const undone = await folder.post("/__gallery/folder/unmove", { undo: moved.body.undo });
    assert.deepEqual([undone.status, undone.body?.undone], [200, true], JSON.stringify(undone.body));
    assert.ok(existsSync(path.join(folder.root, "笔记.md")), "put back once the place is listed again");
    // A delete undone (the system's bin) and a restore from Gallery's trash: the same.
    for (const [name, gallery] of [["b.md", false], ["c.md", true]]) {
      const removed = await folder.post("/__gallery/folder/trash", { slug: folder.idOf(name), gallery });
      assert.equal(removed.status, 200, JSON.stringify(removed.body));
      const back = () => (gallery ? folder.post("/__gallery/workspace/restore", { id: removed.body.entry.id.slice(removed.body.entry.id.indexOf("/") + 1) }) : folder.post("/__gallery/folder/unrecycle", { undo: removed.body.undo }));
      await folder.write(".gitignore", `*.tmp.md\n/${name}\n`);
      const passed = await back();
      assert.deepEqual([passed.status, passed.body?.reason], [409, "passed"], `${name}: ${JSON.stringify(passed.body)}`);
      assert.ok(!existsSync(path.join(folder.root, name)), `${name}: not put back`);
      await folder.write(".gitignore", "*.tmp.md\n");
      const restored = await back();
      assert.equal(restored.status, 200, `${name}: ${JSON.stringify(restored.body)}`);
      assert.ok(existsSync(path.join(folder.root, name)) && folder.idOf(name), `${name}: put back and listed`);
    }
  }

  // ---------- 3. the commands ----------
  {
    const root = path.join(temporary, "project");
    const data = path.join(temporary, "command-data");
    const bin = path.join(projectRoot, "src", "cli", "bin.mjs");
    // Any server a command starts on a port of the tests' (GALLERY_TEST_PORTS), never beside the user's 8080; stopped at the end.
    const [low, high] = (/^(\d+)-(\d+)$/.exec(process.env.GALLERY_TEST_PORTS ?? "") ?? [0, 4200, 4260]).slice(1).map(Number);
    let port = null;
    for (let candidate = high; candidate >= low && port === null; candidate--) if (await portIsFree(candidate)) port = candidate;
    const env = { GALLERY_DATA_DIR: data, GALLERY_DEFAULT_WORKSPACE: path.join(temporary, "home"), GALLERY_ASSETS_DIR: path.join(temporary, "assets"), GALLERY_SYSTEM_TRASH: path.join(temporary, "trash"), GALLERY_NO_BROWSER: "1", GALLERY_NO_SYSTEM_OPEN: "1", GALLERY_NO_UPDATE_CHECK: "1", GALLERY_LANGUAGE: "zh", GALLERY_PORT: String(port) };
    closers.push(async () => {
      const announced = JSON.parse(await fs.readFile(path.join(data, "server.json"), "utf8").catch(() => "null"));
      if (Number.isInteger(announced?.pid)) started.add(announced.pid);
    });
    const gallery = async (args, extra = {}) => {
      const all = { ...process.env, ...env };
      delete all.GALLERY_NO_PREVIEW;
      Object.assign(all, extra);
      try {
        const { stdout, stderr } = await run(process.execPath, [bin, ...args], { cwd: temporary, env: all, timeout: 240_000 });
        return { code: 0, stdout, stderr };
      } catch (error) {
        if (typeof error.code !== "number") throw error;
        return { code: error.code, stdout: error.stdout, stderr: error.stderr };
      }
    };
    await write(path.join(root, "笔记.md"), "# 笔记\n");
    await fs.mkdir(path.join(root, "a", "target", "b"), { recursive: true });
    await fs.mkdir(path.join(root, "dist"), { recursive: true });
    let result = await gallery(["folder", "add", root]);
    assert.equal(result.code, 0, result.stderr + result.stdout);
    const serverFile = path.join(data, "server.json");

    // No server running: gallery new into a build's folder refused, nothing written, no server started.
    const deep = path.join(root, "a", "target", "b", "x.html");
    result = await gallery(["new", deep, "标题", "--no-preview"]);
    assert.equal(result.code, 1, result.stdout + result.stderr);
    assert.ok(result.stderr.includes(`问题：${path.join(root, "a", "target")} 不在侧栏列出的范围里（target 是构建输出、依赖一类的文件夹，Gallery 不看这类文件夹：`), result.stderr);
    assert.ok(result.stderr.includes(`文档建在这里，侧栏不列出它，Agent 改了 Gallery 也听不到。换个地方，例如 gallery new "${path.join(root, "a", "x.html")}" "标题"。`), result.stderr);
    assert.ok(!existsSync(deep) && !existsSync(serverFile), "nothing written, no server");
    result = await gallery(["new", path.join(root, "DIST", "y.md")], { GALLERY_NO_PREVIEW: "1" });
    assert.equal(result.code, 1, "a Markdown file too, the folder named in another case");
    assert.ok(!existsSync(path.join(root, "dist", "y.md")));
    // gallery import --to such a folder: refused the same way.
    await write(path.join(temporary, "source.md"), "# 来源\n\n正文。\n");
    result = await gallery(["import", path.join(temporary, "source.md"), "--to", path.join(root, "a", "target"), "--no-preview"]);
    assert.equal(result.code, 1, result.stdout + result.stderr);
    assert.ok(result.stderr.includes("不在侧栏列出的范围里") && result.stderr.includes(`换个地方，例如 --to "${path.join(root, "a")}"`), result.stderr);
    assert.deepEqual(await fs.readdir(path.join(root, "a", "target")), ["b"], "nothing imported");
    result = await gallery(["import", path.join(temporary, "source.md"), "--to", path.join(root, "a", "target", "来源.html"), "--no-preview"]);
    assert.equal(result.code, 1, "--to a file in it too");
    assert.ok(result.stderr.includes(`换个地方，例如 --to "${path.join(root, "a", "来源.html")}"`), result.stderr);

    // --no-preview and GALLERY_NO_PREVIEW: no server started; the starter written here, a hint line (no 问题), exit 0.
    for (const [name, args, extra] of [["--no-preview", ["--no-preview"], {}], ["GALLERY_NO_PREVIEW", [], { GALLERY_NO_PREVIEW: "1" }]]) {
      const file = path.join(root, `离线 ${name}.html`);
      result = await gallery(["new", file, "离线写的", ...args], extra);
      assert.equal(result.code, 0, `${name}: ${result.stdout}${result.stderr}`);
      assert.ok(existsSync(file) && (await fs.readFile(file, "utf8")).includes("离线写的"), `${name}: the starter written here`);
      assert.match(result.stdout, /提示：没有起 Gallery 的服务（--no-preview 或 GALLERY_NO_PREVIEW）：要交给用户时运行 gallery open /, `${name}: ${result.stdout}`);
      assert.ok(!result.stderr.includes("问题："), `${name}: no problem said: ${result.stderr}`);
      assert.ok(!existsSync(serverFile), `${name}: no server started`);
    }

    // A server running (started by gallery open): gallery new into a build's folder refused all the same; --no-preview tells it.
    result = await gallery(["open", path.join(root, "笔记.md")]);
    assert.equal(result.code, 0, result.stdout + result.stderr);
    const live = JSON.parse(await fs.readFile(serverFile, "utf8"));
    started.add(live.pid);
    result = await gallery(["new", deep, "标题"]);
    assert.equal(result.code, 1, result.stdout + result.stderr);
    assert.ok(result.stderr.includes("不在侧栏列出的范围里") && !existsSync(deep), result.stderr);
    // gallery open of a file another program wrote there (A3, docs/folders.md "Opened by path"): opened by its path all the
    // same, its record "explicit" (never listed), a 提示 line saying the column does not list it and why.
    const written = path.join(root, "a", "target", "b", "别人写的.html");
    await write(written, await galleryStarter({ title: "别人写的", language: "zh" }));
    result = await gallery(["open", written, "--no-browser"]);
    assert.equal(result.code, 0, result.stdout + result.stderr);
    assert.ok(result.stdout.includes("提示：侧栏不列出这个文件（在依赖、构建输出一类的 a/target 里）"), result.stdout);
    const told = path.join(root, "服务开着.html");
    result = await gallery(["new", told, "服务开着写的", "--no-preview"]);
    assert.equal(result.code, 0, result.stdout + result.stderr);
    assert.match(result.stdout, /交给用户（现在就把这个地址给用户/, "--no-preview with a server running: it made the file, its addresses said");
    assert.ok(!/提示：没有起 Gallery 的服务/.test(result.stdout), result.stdout);
    const shard = async () => {
      for (const id of await fs.readdir(path.join(data, "folders")).catch(() => [])) {
        const text = await fs.readFile(path.join(data, "folders", id, "files.json"), "utf8").catch(() => null);
        if (text) return Object.values(JSON.parse(text).files);
      }
      return [];
    };
    assert.ok((await shard()).some((record) => record.relativePath === "服务开着.html" && record.format === "gallery-html"), "the server knows it, a Gallery document");
    assert.ok((await shard()).some((record) => record.relativePath === "a/target/b/别人写的.html" && record.explicit === true), "the one opened in a build's folder: its record explicit");
    assert.equal(JSON.parse(await fs.readFile(serverFile, "utf8")).pid, live.pid, "the same server");
  }
  console.log("Checked 5a-S: no document made, renamed or moved into a place its folder's column does not list (a build's folder on any level and in any case, a dot name, .gitignore, the settings): the words (which folder, why, where instead); folder/new with a name, folder/rename of a folder and of a file, folder/move and a move across folders (the lifecycle's one rule); an import's pages of a page called Build in Build 2/; an import's names past a .gitignore's pattern, a draft kept its name, 撤销 of a move and a restore refused where the column passes over now; gallery new and gallery import --to with no server and with one, gallery open's words; gallery new's --no-preview and GALLERY_NO_PREVIEW start no server, one running told all the same.");
} finally {
  for (const close of closers) await close().catch(() => {});
  for (const pid of started) {
    try {
      process.kill(pid);
    } catch {}
    for (const until = Date.now() + 10_000; processRuns(pid) && Date.now() < until;) await new Promise((resolve) => setTimeout(resolve, 100));
  }
  await new Promise((resolve) => setTimeout(resolve, 300));
  await fs.rm(temporary, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
}
