import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { newFolderId } from "../../src/core/ids.mjs";
import { createDocumentLifecycle } from "../../src/server/document-lifecycle.mjs";
import { sweepBeside } from "../../src/server/document-writes.mjs";
import { createFileRegistry, sharedFileRegistry } from "../../src/server/file-registry.mjs";
import { createFolderRuntime } from "../../src/server/folder-runtime.mjs";
import { systemTrash } from "../../src/server/system-trash.mjs";
import { dataDirectory } from "../../src/shared/gallery-paths.mjs";

// 3p (docs/folders.md "The lifecycle"): the module every new, renamed, moved and
// deleted file goes through (src/server/document-lifecycle.mjs), driven on two folders' runtimes as the server drives it: each
// operation and how it fails (a name taken, a folder that takes no new file, a copy across volumes cut short, a process killed
// in the middle of one), a move into another folder (its pictures copied along, its record and its history following by its
// file id, links that will lead nowhere asked first, its favorites renamed), a delete into the system's bin (the tests' folder
// bin), where there is none asked first and into Gallery's own trash, and each put back.

const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "gallery-lifecycle-"));
const write = async (file, text) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, text);
};
const exists = (target) => fs.access(target).then(() => true, () => false);
const quiet = { warn() {}, info() {} };
const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a4c40000000049454e44ae426082", "hex");
const files = sharedFileRegistry();
const states = (await import("../../src/server/document-states.mjs")).createDocumentStates();

// A folder of these files and its runtime (no watcher: read again by refresh), on `lifecycle`.
async function folder(name, contents, lifecycle) {
  const root = path.join(temporary, name);
  for (const [relative, text] of Object.entries(contents)) await write(path.join(root, ...relative.split("/")), text);
  const id = `fp-${newFolderId()}`;
  const runtime = createFolderRuntime({ id, root, state: path.join(temporary, `${name}-state`), watch: false, logger: quiet, lifecycle });
  await runtime.ready;
  const idAt = (relative) => runtime.store().list().find((doc) => doc.path === relative)?.id ?? null;
  return { root, id, runtime, side: () => runtime.side(), idAt, read: (relative) => fs.readFile(path.join(root, ...relative.split("/")), "utf8") };
}

const opened = [];
try {
  const lifecycle = createDocumentLifecycle({ files, states, logger: quiet });
  assert.equal(lifecycle.trash.kind, "folder", "the tests' bin: GALLERY_SYSTEM_TRASH, never the system's own");

  // ---------- new, renamed, moved in its folder ----------
  {
    const a = await folder("one", { "a.md": "# A\n\n看 [B](sub/b.md)。\n", "sub/b.md": "# B\n\n![图](../assets/p.png)\n", "assets/p.png": PNG }, lifecycle);
    opened.push(a);
    const made = await lifecycle.create(a.side(), { dir: "sub", format: "gallery-html", name: "报告.html", title: "报告" });
    assert.equal(made.ok, true, JSON.stringify(made));
    assert.match(await a.read("sub/报告.html"), /<meta name="gallery:format" content="1">/, "Gallery's starter");
    assert.equal(files.get(made.fileId).relativePath, "sub/报告.html", "its record");
    assert.deepEqual([(await lifecycle.create(a.side(), { dir: "sub", format: "gallery-html", name: "报告.html" })).reason], ["taken"], "a name taken: never written over");
    const draft = await lifecycle.create(a.side(), { dir: "", format: "markdown" });
    assert.equal(draft.relativePath, "未命名.md");
    assert.equal(files.get(draft.fileId).placeholder, "未命名.md", "新建's draft: a placeholder name");
    for (const format of ["web-html", "log", "gallery-legacy", undefined]) assert.equal((await lifecycle.create(a.side(), { format })).reason, "format", `${format}: no kind of 新建 (src/shared/new-kinds.mjs)`);
    // MF-17: a table, a JSONL and a text file: 未命名.<extension> (" 2" when taken), what they hold at first, no placeholder (no title to rename them by).
    const table = await lifecycle.create(a.side(), { dir: "", format: "csv" });
    assert.deepEqual([table.ok, table.relativePath, table.format], [true, "未命名.csv", "csv"], JSON.stringify(table));
    assert.equal(await a.read("未命名.csv"), "列 1,列 2,列 3,列 4\n,,,\n,,,\n,,,\n", "a CSV: a header of four columns and three lines of empty cells (GALLERY_LANGUAGE zh)");
    assert.equal(files.get(table.fileId).format, "csv");
    assert.ok(!files.get(table.fileId).placeholder, "no placeholder: a table has no title to rename it by");
    assert.equal((await lifecycle.create(a.side(), { dir: "", format: "csv" })).relativePath, "未命名 2.csv", "taken: ' 2'");
    const records = await lifecycle.create(a.side(), { dir: "sub", format: "jsonl", title: "ignored" });
    assert.deepEqual([records.relativePath, await a.read("sub/未命名.jsonl")], ["sub/未命名.jsonl", '{"列 1":"","列 2":"","列 3":"","列 4":""}\n'.repeat(3)], "a JSONL: three records of four keys holding \"\", a title ignored");
    const plain = await lifecycle.create(a.side(), { dir: "", format: "text" });
    assert.deepEqual([plain.relativePath, await a.read("未命名.txt"), files.get(plain.fileId).format], ["未命名.txt", "", "text"], "a text file: empty");
    for (const [format, name] of [["text", "x.log"], ["text", "x.md"], ["csv", "x.tsv"], ["jsonl", "x.ndjson"], ["csv", "x.txt"]]) assert.equal((await lifecycle.create(a.side(), { dir: "", format, name })).reason, "name", `${format} named ${name}: refused`);
    assert.ok(!(await exists(path.join(a.root, "x.log"))), "nothing written by a refusal");
    assert.equal((await lifecycle.create(a.side(), { dir: "", format: "text", name: "笔记.TXT" })).relativePath, "笔记.TXT", "a named one: its extension in any case");
    // Renamed by the sidebar's box: the whole name typed (the file's own extension kept once, never a second one), or the stem alone.
    assert.equal((await lifecycle.rename(a.side(), { fileId: table.fileId, name: "客户.csv" })).to, "客户.csv", "a CSV typed with its extension: 客户.csv, not 客户.csv.csv");
    // The box selects the stem alone (RenameInput.tsx): typing a name that ends in the file's own extension leaves the old one
    // still after it in the box's literal value (客户.csv typed over, stem only selected, left 报价.csv.csv in the box: MF-17
    // found this in the browser). The server drops the redundant trailing copy.
    assert.equal((await lifecycle.rename(a.side(), { fileId: table.fileId, name: "报价.csv.csv" })).to, "报价.csv", "the box's literal value, doubled: deduped to one extension");
    assert.equal((await lifecycle.rename(a.side(), { fileId: plain.fileId, name: "读我" })).to, "读我.txt", "the stem alone: its extension put after");
    assert.equal((await lifecycle.rename(a.side(), { fileId: records.fileId, name: "数据.JSONL" })).to, "sub/数据.JSONL", "its extension in another case: the name typed");
    assert.equal((await lifecycle.rename(a.side(), { fileId: table.fileId, name: "表.txt" })).to, "表.txt.csv", "another extension typed: a file stays what it is");
    // Another spelling of its kind of file: the name typed (a JSONL's .ndjson, as a Markdown note's .markdown and an .html's .htm); a CSV's
    // .tsv is another kind of file in its format's row (tab separated: the bytes are commas), its own extension put after (the tree-menus
    // review of 2026-12-16; as a workbook's .xlsm and a LaTeX file's .sty).
    assert.equal((await lifecycle.rename(a.side(), { fileId: table.fileId, name: "表.tsv" })).to, "表.tsv.csv", "a CSV typed .tsv: still a .csv");
    assert.equal((await lifecycle.rename(a.side(), { fileId: records.fileId, name: "数据.ndjson" })).to, "sub/数据.ndjson", "a JSONL typed .ndjson: the name typed");
    // An extension of another format's, .md too (any name ending in .md was taken as typed until 2026-12-16, a text or a Gallery
    // document then a Markdown file of the same bytes): the file's own put after; converting is the workbench's (renamePlan, convert's name).
    assert.equal((await lifecycle.rename(a.side(), { fileId: plain.fileId, name: "读我.md" })).to, "读我.md.txt", "a text typed .md: still a text");
    // A rename other documents link to: asked first, then their links written again.
    const b = a.idAt("sub/b.md");
    const ask = await lifecycle.rename(a.side(), { fileId: b, name: "乙" });
    assert.deepEqual([ask.ask, ask.count, ask.names], [true, 1, ["a.md"]], JSON.stringify(ask));
    assert.ok(await exists(path.join(a.root, "sub", "b.md")), "asked: nothing renamed");
    const renamed = await lifecycle.rename(a.side(), { fileId: b, name: "乙", links: "update" });
    assert.deepEqual([renamed.renamed, renamed.to, renamed.updated], [true, "sub/乙.md", 1], JSON.stringify(renamed));
    assert.ok((await a.read("a.md")).includes("[B](sub/乙.md)"), await a.read("a.md"));
    assert.equal(files.get(b).relativePath, "sub/乙.md", "its id the same");
    assert.equal((await lifecycle.create(a.side(), { dir: "sub", format: "markdown", name: "丙.md" })).ok, true);
    assert.equal((await lifecycle.rename(a.side(), { fileId: b, name: "丙.md" })).reason, "taken", "onto another file's name: refused");
    assert.equal((await lifecycle.rename(a.side(), { fileId: made.fileId, name: "乙.md" })).to, "sub/乙.md.html", "a Gallery document typed .md: still a Gallery document, sub/乙.md never touched");
    assert.equal((await lifecycle.rename(a.side(), { fileId: made.fileId, name: "周报.html" })).to, "sub/周报.html", "a Gallery document named with its extension: kept once");
    // Moved into the root: its own picture written from where it stands, with no question.
    const moved = await lifecycle.move(a.side(), { fileId: b, to: "", links: "update" });
    assert.equal(moved.moved, true, JSON.stringify(moved));
    assert.ok((await a.read("乙.md")).includes("![图](assets/p.png)"), await a.read("乙.md"));
    assert.equal((await lifecycle.move(a.side(), { dir: "sub", to: "sub" })).reason, "inside", "a folder into itself");
    const folderMade = await lifecycle.makeFolder(a.side(), { dir: "" });
    assert.deepEqual([folderMade.ok, folderMade.dir], [true, "新建文件夹"]);
  }

  // ---------- a rename, a move and 新建文件夹 through a folder just swapped for a link to one outside (before the watcher says so) ----------
  {
    const names = ["b.md", "表.csv", "本.xlsx", "页.md", "页/子.md", "里/c.md"];
    const s = await folder("swapped", { "a.md": "# A\n", "别处/z.md": "# Z\n", "上/下/d.md": "# D\n", ...Object.fromEntries(names.map((name) => [`sub/${name}`, "里面\n"])) }, lifecycle);
    opened.push(s);
    const outside = path.join(temporary, "swapped-outside");
    for (const name of [...names, "下/d.md"]) await write(path.join(outside, ...name.split("/")), "外面\n");
    const draft = await lifecycle.create(s.side(), { dir: "sub", format: "markdown" });
    await write(path.join(outside, "未命名.md"), "外面\n");
    const listing = async (dir) => (await fs.readdir(dir, { recursive: true })).sort();
    const was = await listing(outside);
    const swap = async (dir) => {
      await fs.rename(path.join(s.root, dir), path.join(temporary, `swapped-${dir}-was`));
      await fs.symlink(outside, path.join(s.root, dir), "junction");
    };
    const swapBack = async (dir) => {
      await fs.rmdir(path.join(s.root, dir)).catch(() => fs.unlink(path.join(s.root, dir))); // (the link alone)
      await fs.rename(path.join(temporary, `swapped-${dir}-was`), path.join(s.root, dir));
    };
    const told = ({ ok, status, reason, message }) => [ok, status, reason, message];
    const noFile = [false, 404, "missing", "找不到这份文档"];
    const noFolder = (reason) => [false, 404, reason, "找不到这个文件夹"];
    const id = (name) => s.idAt(name);
    const all = names.map((name) => id(`sub/${name}`));
    await swap("sub");
    for (const [at, name] of names.entries()) if (name !== "页.md") assert.deepEqual(told(await lifecycle.rename(s.side(), { fileId: all[at], name: `改了${path.extname(name)}` })), noFile, `${name}: the one of its name out there never renamed`);
    assert.deepEqual(told(await lifecycle.rename(s.side(), { fileId: id("sub/页.md"), name: "改了.md", folder: "with" })), noFolder("missing"), "a page with its subpages' folder: neither");
    assert.deepEqual(told(await lifecycle.rename(s.side(), { dir: "sub/里", name: "改了" })), noFolder("missing"), "a folder there");
    assert.deepEqual(told(await lifecycle.rename(s.side(), { dir: "sub", name: "改了" })), noFolder("missing"), "nor the link itself, for a folder it is not");
    assert.deepEqual([(await lifecycle.retitle(s.side(), { fileId: draft.fileId, stem: "标题" })).renamed, id("sub/未命名.md")], [false, draft.fileId], "a first title: the draft keeps the name it has");
    assert.deepEqual(told(await lifecycle.makeFolder(s.side(), { dir: "sub" })), noFolder("dir"), "新建文件夹");
    assert.deepEqual(told(await lifecycle.makeFolder(s.side(), { dir: "sub/里" })), noFolder("dir"), "and further down");
    assert.deepEqual(told(await lifecycle.makeFolder(s.side(), { under: all[0] })), noFolder("dir"), "in a page's: its subpages' folder neither");
    assert.deepEqual(told(await lifecycle.move(s.side(), { fileId: all[0], to: "别处" })), noFile, "moved out of it");
    assert.deepEqual(told(await lifecycle.move(s.side(), { dir: "sub/里", to: "别处" })), noFolder("missing"));
    assert.deepEqual(told(await lifecycle.move(s.side(), { fileId: id("a.md"), to: "sub" })), noFolder("dir"), "moved into it");
    assert.deepEqual(told(await lifecycle.move(s.side(), { fileId: id("a.md"), to: "sub/里" })), noFolder("dir"), "and further down");
    assert.deepEqual(told(await lifecycle.move(s.side(), { dir: "别处", to: "sub" })), noFolder("dir"));
    assert.equal((await lifecycle.move(s.side(), { fileId: id("a.md"), to: "sub/新/深", make: true })).ok, false, "the folders of the way none either");
    const many = await lifecycle.moveMany(s.side(), { items: [{ key: "b", fileId: all[0], path: "sub/b.md" }, { key: "t", fileId: all[1], path: "sub/表.csv" }], to: "别处" });
    assert.deepEqual(many.items.map(({ state, reason }) => [state, reason]), [["skipped", "missing"], ["skipped", "missing"]], "several at once: each said");
    const into = await lifecycle.moveMany(s.side(), { items: [{ key: "a", fileId: id("a.md"), path: "a.md" }], to: "sub" });
    assert.deepEqual(into.items.map(({ state, reason }) => [state, reason]), [["failed", "dir"]]);
    // The folder above its own swapped.
    await swap("上");
    assert.deepEqual(told(await lifecycle.rename(s.side(), { fileId: id("上/下/d.md"), name: "改了.md" })), noFile);
    assert.deepEqual(told(await lifecycle.makeFolder(s.side(), { dir: "上/下" })), noFolder("dir"));
    await swapBack("上");
    await swapBack("sub");
    assert.deepEqual([await listing(outside), await listing(path.join(s.root, "别处")), await s.read("a.md")], [was, ["z.md"], "# A\n"], "outside and inside nothing renamed, made or moved");
    // Its own folder back: as ever.
    assert.equal((await lifecycle.rename(s.side(), { fileId: all[0], name: "改了.md" })).to, "sub/改了.md");
    assert.equal((await lifecycle.rename(s.side(), { fileId: id("sub/页.md"), name: "页二.md" })).folder.to, "sub/页二");
    assert.equal((await lifecycle.makeFolder(s.side(), { dir: "sub" })).dir, "sub/新建文件夹");
    assert.equal((await lifecycle.move(s.side(), { fileId: all[1], to: "别处/新/深", make: true })).dest, "别处/新/深/表.csv");
  }

  // ---------- the same in a folder reached in an ordinary way of its own: none refused ----------
  {
    const real = path.join(temporary, "behind");
    const long = path.join(temporary, "long", "很长的文件夹名".repeat(8), "another long folder name ".repeat(5).trim(), "第三层".repeat(20));
    const link = path.join(temporary, "behind-link");
    for (const each of [real, long]) await write(path.join(each, "子", "b.md"), "# B\n");
    await fs.symlink(real, link, "junction");
    const roots = [["the opened folder a link itself", link], [`a path of ${long.length} characters`, long]];
    if (process.platform === "win32") roots.push(["the opened folder named in another case", real.toUpperCase()]);
    for (const [index, [what, root]] of roots.entries()) {
      const runtime = createFolderRuntime({ id: `fp-${newFolderId()}`, root, state: path.join(temporary, `ordinary-${index}-state`), watch: false, logger: quiet, lifecycle });
      opened.push({ runtime });
      await runtime.ready;
      const side = () => runtime.side();
      const b = runtime.store().list().find((doc) => doc.path === "子/b.md").id;
      const answers = [
        (await lifecycle.rename(side(), { fileId: b, name: "乙.md" })).to,
        (await lifecycle.rename(side(), { fileId: b, name: "B.md" })).to,
        (await lifecycle.rename(side(), { fileId: b, name: "b.md" })).to,
        (await lifecycle.makeFolder(side(), { dir: "子" })).dir,
        (await lifecycle.move(side(), { fileId: b, to: "子/新建文件夹" })).dest,
        (await lifecycle.rename(side(), { dir: "子/新建文件夹", name: "收" })).to,
        (await lifecycle.move(side(), { fileId: b, to: "子" })).dest,
        (await lifecycle.rename(side(), { dir: "子/收", name: "放" })).to,
      ];
      assert.deepEqual(answers, ["子/乙.md", "子/B.md", "子/b.md", "子/新建文件夹", "子/新建文件夹/b.md", "子/收", "子/b.md", "子/放"], what);
      await runtime.close();
      await fs.rmdir(path.join(root, "子", "放"));
    }
  }

  // ---------- a link found by what it reads as, whatever its writer escaped of the name ----------
  {
    // Typora and Obsidian escape the space alone and leave the Chinese as it is: none of the name's whole spellings.
    const s = await folder("spelt", {
      "资料/会议 记录.md": "# 会议记录\n",
      "index.md": "# 目录\n\n100% 完成。[会议](资料/会议%20记录.md)\n",
      "项目 甲/说明.md": "# 说明\n",
      "map.md": "# 图\n\n[说明](项目%20甲/说明.md)\n",
      "归档/旧.md": "# 旧\n",
    }, lifecycle);
    opened.push(s);
    const meeting = s.idAt("资料/会议 记录.md");
    assert.ok(meeting);
    const named = await lifecycle.rename(s.side(), { fileId: meeting, name: "例会 记录" });
    assert.deepEqual([named.ask, named.names], [true, ["index.md"]], `a rename: ${JSON.stringify(named)}`);
    const asked = await lifecycle.move(s.side(), { fileId: meeting, to: "归档" });
    assert.deepEqual([asked.ask, asked.names], [true, ["index.md"]], `a move: ${JSON.stringify(asked)}`);
    assert.ok(await exists(path.join(s.root, "资料", "会议 记录.md")), "asked: nothing moved");
    assert.equal((await lifecycle.move(s.side(), { fileId: meeting, to: "归档", links: "update" })).updated, 1);
    assert.equal(await s.read("index.md"), "# 目录\n\n100% 完成。[会议](归档/会议%20记录.md)\n", "written as it was written");
    assert.equal((await lifecycle.rename(s.side(), { dir: "项目 甲", name: "项目 乙", links: "update" })).updated, 1, "a folder's name the same");
    assert.equal(await s.read("map.md"), "# 图\n\n[说明](项目%20乙/说明.md)\n");
    const removed = await lifecycle.remove(s.side(), { fileId: meeting });
    assert.deepEqual([removed.ok, removed.references.links, removed.references.names], [true, 1, ["index.md"]], `a delete counts it: ${JSON.stringify(removed)}`);
  }

  // ---------- moved into another registered folder ----------
  {
    const src = await folder("src", {
      "notes/周报.html": `<!doctype html><html><head><meta charset="utf-8"><meta name="gallery:format" content="1"><title>周报</title></head><body><main class="doc-page"><h1 class="doc-title">周报</h1><p><img src="../figures/图 1.png"></p><p><a href="计划.md">计划</a></p></main></body></html>`,
      "notes/计划.md": "# 计划\n\n见 [周报](周报.html)。\n",
      "figures/图 1.png": PNG,
      "solo.md": "# 独自\n\n![](figures/图%201.png)\n",
    }, lifecycle);
    const dst = await folder("dst", { "已有.md": "# 已有\n", "归档/占位.md": "# 占位\n" }, lifecycle);
    opened.push(src, dst);
    const weekly = src.idAt("notes/周报.html");
    await write(path.join(states.folder(weekly), "history", "20261208T000000000Z-aaaaaaaaaaaaaaaa.html"), "旧版本");
    await write(path.join(dataDirectory(), "favorites.json"), JSON.stringify({ version: 1, workspaces: { "ws-000000": [`~${src.id}/${weekly}`] } }));
    // Another document's link to it (计划.md's): asked first, nothing moved (its own link to 计划.md is written whatever the answer).
    const ask = await lifecycle.moveAcross(src.side(), dst.side(), { fileId: weekly, to: "归档" });
    assert.deepEqual([ask.ask, ask.broken, ask.inbound, ask.outbound, ask.count, ask.names], [true, true, 1, 1, 1, ["计划.md"]], JSON.stringify(ask));
    assert.deepEqual(ask.sample, { name: "计划.md", before: "周报.html", after: "../../dst/归档/周报.html" }, "an example of what is written: a relative path across folders");
    assert.ok(await exists(path.join(src.root, "notes", "周报.html")), "asked: nothing moved");
    const done = await lifecycle.moveAcross(src.side(), dst.side(), { fileId: weekly, to: "归档", links: "keep" });
    assert.equal(done.ok && done.moved, true, JSON.stringify(done));
    assert.deepEqual(done.copied, ["归档/assets/图 1.png"], "its picture copied beside it in the new folder");
    assert.ok(!(await exists(path.join(src.root, "notes", "周报.html"))) && (await exists(path.join(dst.root, "归档", "周报.html"))), "the file moved");
    assert.ok(await exists(path.join(src.root, "figures", "图 1.png")), "the old folder's picture left where it was");
    const text = await dst.read("归档/周报.html");
    assert.ok(text.includes('src="assets/%E5%9B%BE%201.png"') || text.includes('src="assets/图 1.png"'), text);
    assert.ok(text.includes('href="../../src/notes/计划.md"'), `its own link to a page of the old folder written for where it is (052-across-links): ${text}`);
    assert.equal(await src.read("notes/计划.md"), "# 计划\n\n见 [周报](周报.html)。\n", "keep: the other document's link left as written");
    assert.deepEqual([done.updated, done.broken, done.missed], [0, 1, []]);
    const record = files.get(weekly);
    assert.deepEqual([record.folderId, record.relativePath, record.state], [dst.id.slice(3), "归档/周报.html", "present"], "its record in the new folder, its file id the same");
    assert.equal(dst.idAt("归档/周报.html"), weekly, "the new folder lists it by that id");
    assert.equal(src.idAt("notes/周报.html"), null);
    assert.ok(await exists(path.join(states.folder(weekly), "history", "20261208T000000000Z-aaaaaaaaaaaaaaaa.html")), "what is kept of it, by its file id, untouched");
    assert.deepEqual(JSON.parse(await fs.readFile(path.join(dataDirectory(), "favorites.json"), "utf8")).workspaces["ws-000000"], [`~${dst.id}/${weekly}`], "its favorite follows");
    await src.runtime.refresh();
    await dst.runtime.refresh();
    assert.equal(dst.idAt("归档/周报.html"), weekly, "both folders read again: the same");
    // A name the target folder has: refused, nothing moved.
    await write(path.join(dst.root, "solo.md"), "# 另一个\n");
    await dst.runtime.refresh();
    const taken = await lifecycle.moveAcross(src.side(), dst.side(), { fileId: src.idAt("solo.md"), to: "" });
    assert.deepEqual([taken.ok, taken.reason], [false, "taken"], JSON.stringify(taken));
    assert.ok(await exists(path.join(src.root, "solo.md")));
    // A picture whose name the new assets/ has already (another file): refused, said.
    await fs.rm(path.join(dst.root, "solo.md"));
    await write(path.join(dst.root, "assets", "图 1.png"), "another picture");
    await dst.runtime.refresh();
    const clash = await lifecycle.moveAcross(src.side(), dst.side(), { fileId: src.idAt("solo.md"), to: "" });
    assert.deepEqual([clash.ok, clash.reason], [false, "refs"], JSON.stringify(clash));
    assert.match(clash.message.message ?? clash.message, /已经有同名的/);
    await fs.rm(path.join(dst.root, "assets"), { recursive: true });
  }

  // ---------- across volumes: copied, checked, the original taken away; cut short: the original as it was ----------
  {
    let cut = false;
    const exdev = (from, to) => Promise.reject(Object.assign(new Error(`EXDEV: cross-device link not permitted, rename '${from}' -> '${to}'`), { code: "EXDEV" }));
    const halfCopy = async (from, to) => {
      if (!cut) return fs.copyFile(from, to);
      const bytes = await fs.readFile(from);
      await fs.writeFile(to, bytes.subarray(0, bytes.length >> 1));
      throw Object.assign(new Error("ENOSPC: no space left on device"), { code: "ENOSPC" });
    };
    const across = createDocumentLifecycle({ files, states, logger: quiet, rename: exdev, copy: halfCopy });
    const c = await folder("c", { "x.md": "# X\n\n内容。\n", "y.md": `# Y\n\n${"字".repeat(5000)}\n` }, across);
    const d = await folder("d", { "a.md": "# A\n" }, across);
    opened.push(c, d);
    const x = c.idAt("x.md");
    const copied = await across.moveAcross(c.side(), d.side(), { fileId: x, to: "" });
    assert.deepEqual([copied.ok, copied.across, copied.kept], [true, true, null], JSON.stringify(copied));
    assert.ok(!(await exists(path.join(c.root, "x.md"))) && (await d.read("x.md")) === "# X\n\n内容。\n", "copied whole, the original taken away");
    assert.equal(files.get(x).folderId, d.id.slice(3));
    assert.deepEqual((await fs.readdir(d.root)).filter((name) => name.startsWith(".")), [], "no temp file left");
    cut = true;
    const y = c.idAt("y.md");
    const before = await c.read("y.md");
    const failed = await across.moveAcross(c.side(), d.side(), { fileId: y, to: "" });
    assert.deepEqual([failed.ok, failed.reason], [false, "move"], JSON.stringify(failed));
    assert.equal(await c.read("y.md"), before, "cut short: the original as it was");
    assert.deepEqual((await fs.readdir(d.root)).sort(), ["a.md", "x.md"], "nothing of the copy left in the new folder");
    assert.equal(files.get(y).folderId, c.id.slice(3), "its record where it was");
    // Renamed across on one volume, then its record cannot move (another present record holds that path in the new folder's
    // shard: an outside program's record of a file that is not there yet): the file renamed back, the original as it was.
    const z = await write(path.join(c.root, "z.md"), "# Z\n").then(() => c.runtime.refresh()).then(() => c.idAt("z.md"));
    const holder = await files.register({ folderId: d.id.slice(3), relativePath: "z.md", evidence: null, format: "markdown" });
    const plain = createDocumentLifecycle({ files, states, logger: quiet });
    const backAgain = await plain.moveAcross(c.side(), d.side(), { fileId: z, to: "" });
    assert.deepEqual([backAgain.ok, backAgain.reason], [false, "move"], JSON.stringify(backAgain));
    assert.equal(await c.read("z.md"), "# Z\n", "renamed back where it was");
    assert.ok(!(await exists(path.join(d.root, "z.md"))), "nothing left in the new folder");
    assert.equal(files.get(z).folderId, c.id.slice(3), "its record where it was");
    await files.forget(holder.fileId);
    // A folder that takes no new file (EACCES): refused, the original as it was.
    const denied = createDocumentLifecycle({ files, states, logger: quiet, rename: () => Promise.reject(Object.assign(new Error("EACCES: permission denied"), { code: "EACCES" })) });
    const refusedMove = await denied.moveAcross(c.side(), d.side(), { fileId: y, to: "" });
    assert.deepEqual([refusedMove.ok, refusedMove.reason], [false, "move"], JSON.stringify(refusedMove));
    assert.equal(await c.read("y.md"), before);
  }

  // ---------- a folder moved into another folder: what it takes along and its links to pages written ----------
  {
    const h = await folder("h", { "项目/子/a.md": "# A\n\n![内](../内.png) ![外](../../外.png)\n\n[旧](../../别处.md) [远](../../../x.md)\n", "项目/内.png": PNG, "外.png": PNG, "别处.md": "# 别处\n" }, lifecycle);
    const i = await folder("i", { "已有.md": "# 已有\n" }, lifecycle);
    opened.push(h, i);
    const a = h.idAt("项目/子/a.md");
    // Only its own links to write (no other document leads into it): not asked, moved and written at once.
    const done = await lifecycle.moveAcross(h.side(), i.side(), { dir: "项目", to: "" });
    assert.equal(done.ok && done.moved && !done.ask, true, JSON.stringify(done));
    assert.deepEqual(done.copied, ["项目/子/assets/外.png"], "the picture outside copied beside the document that names it");
    assert.ok(await exists(path.join(i.root, "项目", "内.png")), "what the folder held moved with it");
    assert.equal(await i.read("项目/子/a.md"), "# A\n\n![内](../内.png) ![外](assets/外.png)\n\n[旧](../../../h/别处.md) [远](../../../x.md)\n", "the copied picture's reference and its link to a page of the old folder written; what the folder holds and what leads out of every registered folder as written");
    assert.equal(files.get(a).relativePath, "项目/子/a.md");
    assert.equal(files.get(a).folderId, i.id.slice(3));
    // The copy of what it takes along failing (the disk full): the folder renamed back whole, no assets/ made for the copy left in
    // it, nothing in the other folder.
    const j = await folder("j", { "项目/子/b.md": "# B\n\n![外](../../外.png)\n", "外.png": PNG }, lifecycle);
    opened.push(j);
    const full = createDocumentLifecycle({ files, states, logger: quiet, copy: () => Promise.reject(Object.assign(new Error("ENOSPC: no space left on device"), { code: "ENOSPC" })) });
    const failed = await full.moveAcross(j.side(), i.side(), { dir: "项目", to: "" });
    assert.deepEqual([failed.ok, failed.reason], [false, "taken"], "a name the other folder has (项目, moved there just now): refused first");
    await fs.rename(path.join(i.root, "项目"), path.join(i.root, "项目一"));
    await i.runtime.refresh();
    const cut = await full.moveAcross(j.side(), i.side(), { dir: "项目", to: "" });
    assert.deepEqual([cut.ok, cut.reason], [false, "move"], JSON.stringify(cut));
    const walk = async (root) => (await fs.readdir(root, { recursive: true })).map((name) => name.split(path.sep).join("/")).sort();
    assert.deepEqual(await walk(path.join(j.root, "项目")), ["子", "子/b.md"], "the folder back whole, no assets/ of the copy in it");
    assert.ok(!(await exists(path.join(i.root, "项目"))), "nothing in the other folder");
    assert.equal(j.idAt("项目/子/b.md") !== null, true);
  }

  // ---------- the review of 3p: nothing moved over anything, the original checked before it is taken away ----------
  {
    // M1: a folder moved, then the copy of what it takes along fails; meanwhile a new folder came at its old path (an Agent's):
    // moved back beside it under a free name, said, nothing written over, its records there.
    let made = null;
    const failing = createDocumentLifecycle({ files, states, logger: quiet, copy: async () => {
      await write(path.join(made, "项目", "新的.md"), "# 期间新建的\n");
      throw Object.assign(new Error("ENOSPC: no space left on device"), { code: "ENOSPC" });
    } });
    const k = await folder("k", { "项目/c.md": "# C\n\n![外](../外.png)\n", "外.png": PNG }, failing);
    const l = await folder("l", { "已有.md": "# 已有\n" }, failing);
    opened.push(k, l);
    made = k.root;
    const c = k.idAt("项目/c.md");
    const failed = await failing.moveAcross(k.side(), l.side(), { dir: "项目", to: "" });
    assert.deepEqual([failed.ok, failed.reason, failed.backAs], [false, "move", "项目 2"], JSON.stringify(failed));
    assert.match(failed.message.message, /原来的位置上出现了新文件，移回的文件放在了「项目 2」/);
    assert.equal(await k.read("项目/新的.md"), "# 期间新建的\n", "what came at its old path never written over");
    assert.equal(await k.read("项目 2/c.md"), "# C\n\n![外](../外.png)\n", "the folder moved back beside it");
    assert.ok(!(await exists(path.join(l.root, "项目"))), "nothing in the other folder");
    assert.deepEqual([files.get(c).folderId, files.get(c).relativePath], [k.id.slice(3), "项目 2/c.md"], "its record where it went back");
    // M2: across volumes, the original written after its copy was checked (an Agent's save while the pictures are copied): left
    // where it is, `kept: "changed"`, the copy as it was checked in the other folder.
    let original = null;
    const edited = createDocumentLifecycle({ files, states, logger: quiet,
      rename: () => Promise.reject(Object.assign(new Error("EXDEV"), { code: "EXDEV" })),
      copy: async (from, to) => {
        if (/\.png$/i.test(from)) await fs.writeFile(original, "# 段\n\nAgent 在移动期间写的\n");
        await fs.copyFile(from, to);
      } });
    const m = await folder("m", { "资料/d.md": "# D\n\n![外](../外.png)\n", "外.png": PNG }, edited);
    const n = await folder("n", { "已有.md": "# 已有\n" }, edited);
    opened.push(m, n);
    original = path.join(m.root, "资料", "d.md");
    const keptBack = await edited.moveAcross(m.side(), n.side(), { dir: "资料", to: "", links: "keep" });
    assert.deepEqual([keptBack.ok, keptBack.across, keptBack.kept], [true, true, "changed"], JSON.stringify(keptBack));
    assert.equal(await m.read("资料/d.md"), "# 段\n\nAgent 在移动期间写的\n", "the Agent's save kept where it was written");
    assert.equal(await n.read("资料/d.md"), "# D\n\n![外](assets/外.png)\n", "the copy as it was checked, its picture's reference written");
  }

  // ---------- a process killed in the middle of a copy across volumes ----------
  {
    const root = path.join(temporary, "killed");
    await write(path.join(root, "e", "big.md"), `# 大\n\n${"段落。".repeat(200000)}\n`);
    await fs.mkdir(path.join(root, "f"), { recursive: true });
    const script = path.join(temporary, "killed.mjs");
    const url = (relative) => pathToFileURL(path.resolve(relative)).href;
    await fs.writeFile(script, `
      import fs from "node:fs/promises";
      import path from "node:path";
      const { newFolderId } = await import(${JSON.stringify(url("src/core/ids.mjs"))});
      const { createDocumentLifecycle } = await import(${JSON.stringify(url("src/server/document-lifecycle.mjs"))});
      const { sharedFileRegistry } = await import(${JSON.stringify(url("src/server/file-registry.mjs"))});
      const { createFolderRuntime } = await import(${JSON.stringify(url("src/server/folder-runtime.mjs"))});
      const files = sharedFileRegistry();
      const lifecycle = createDocumentLifecycle({ files, logger: { warn() {} },
        rename: (from, to) => Promise.reject(Object.assign(new Error("EXDEV"), { code: "EXDEV" })),
        copy: async (from, to) => { const bytes = await fs.readFile(from); await fs.writeFile(to, bytes.subarray(0, bytes.length >> 1)); process.exit(9); } });
      const quiet = { warn() {}, info() {} };
      const root = ${JSON.stringify(root)};
      const make = async (name) => { const r = createFolderRuntime({ id: "fp-" + newFolderId(), root: path.join(root, name), state: path.join(root, name + "-state"), watch: false, logger: quiet, lifecycle }); await r.ready; return r; };
      const e = await make("e");
      const f = await make("f");
      await files.flush();
      await fs.writeFile(path.join(root, "ids.json"), JSON.stringify({ e: e.id, file: e.store().list()[0].id }));
      await lifecycle.moveAcross(e.side(), f.side(), { fileId: e.store().list()[0].id, to: "" });
    `);
    const child = spawnSync(process.execPath, [script], { env: process.env, encoding: "utf8", timeout: 60000 });
    assert.equal(child.status, 9, `the process killed in the middle of the copy: ${child.stderr}`);
    const ids = JSON.parse(await fs.readFile(path.join(root, "ids.json"), "utf8"));
    assert.ok((await fs.readFile(path.join(root, "e", "big.md"), "utf8")).startsWith("# 大"), "the original there, whole");
    const left = await fs.readdir(path.join(root, "f"));
    assert.ok(left.every((name) => name.startsWith(".big.md.") && name.endsWith(".tmp")), `in the new folder at most a hidden temp file: ${left}`);
    const fresh = createFileRegistry({ data: dataDirectory(), logger: quiet });
    await fresh.load();
    assert.equal(fresh.get(ids.file)?.folderId, ids.e.slice(3), "its record still the old folder's");
    await sweepBeside(path.join(root, "f", "big.md"));
    assert.deepEqual(await fs.readdir(path.join(root, "f")), [], "the next write there sweeps the dead process's temp file");
  }

  // ---------- deleted: the system's bin, else asked, else Gallery's trash; and back ----------
  {
    const g = await folder("g", { "a.md": "# A\n\n[B](b.md)\n", "b.md": "# B\n", "sub/c.md": "# C\n" }, lifecycle);
    opened.push(g);
    const b = g.idAt("b.md");
    const binned = await lifecycle.remove(g.side(), { fileId: b });
    assert.deepEqual([binned.ok, binned.where, binned.references.links, binned.references.names], [true, "system", 1, ["a.md"]], JSON.stringify(binned));
    assert.ok(!(await exists(path.join(g.root, "b.md"))));
    assert.ok(files.get(b).recycled, "recycled");
    const back = await lifecycle.restore(g.side(), { undo: binned.undo });
    assert.deepEqual([back.ok, back.docs[0].id, back.docs[0].path], [true, b, "b.md"], JSON.stringify(back));
    assert.equal(files.get(b).state, "present");
    assert.equal((await lifecycle.restore(g.side(), { undo: binned.undo })).reason, "undo", "once");
    // No bin (a network drive's): asked, nothing done; said yes: Gallery's own trash, and back.
    const noBin = createDocumentLifecycle({ files, states, logger: quiet, trash: systemTrash({ env: { GALLERY_SYSTEM_TRASH: "off" } }) });
    const askedNow = await noBin.remove(g.side(), { dir: "sub" });
    assert.deepEqual([askedNow.ok, askedNow.ask], [true, "confirm"], JSON.stringify(askedNow));
    assert.ok(await exists(path.join(g.root, "sub", "c.md")), "asked: nothing deleted");
    const trashed = await noBin.remove(g.side(), { dir: "sub", gallery: true });
    assert.deepEqual([trashed.ok, trashed.where, trashed.entry.kind], [true, "gallery", "folder-dir"], JSON.stringify(trashed));
    assert.ok(!(await exists(path.join(g.root, "sub"))));
    const c = files.records(g.id.slice(3)).find((record) => record.relativePath === "sub/c.md");
    assert.equal(c.trashed, trashed.entry.id, "its record in Gallery's trash");
    const restored = await noBin.restore(g.side(), { entry: trashed.entry });
    assert.equal(restored.ok, true, JSON.stringify(restored));
    assert.equal(g.idAt("sub/c.md"), c.fileId, "back with its id");
    // Gone, and the bin does not show it (the review's H1: a bin that said so): `lost`, no 撤销, never said as one in the bin.
    const lostBin = { kind: "test", put: async (target) => { await fs.rm(target); return { ok: true, handle: null, lost: true }; }, restore: async () => ({ ok: false, reason: "gone" }) };
    const losing = createDocumentLifecycle({ files, states, logger: quiet, trash: lostBin });
    const lost = await losing.remove(g.side(), { fileId: g.idAt("a.md") });
    assert.deepEqual([lost.ok, lost.where, lost.lost, lost.undo], [true, "system", true, null], JSON.stringify(lost));
    // A bin that refuses (the sink's: the system would delete it for good): nothing deleted, asked.
    const refusing = createDocumentLifecycle({ files, states, logger: quiet, trash: { kind: "test", put: async () => ({ ok: false, reason: "refused" }), restore: async () => ({ ok: false, reason: "gone" }) } });
    const refused = await refusing.remove(g.side(), { fileId: c.fileId });
    assert.deepEqual([refused.ok, refused.ask, refused.reason], [true, "confirm", "refused"], JSON.stringify(refused));
    assert.ok(await exists(path.join(g.root, "sub", "c.md")), "refused: nothing deleted");
  }

  // ---------- 新建 and 创建副本 in a folder just swapped for a link to one outside (before the watcher says so): nothing read or made there ----------
  {
    const l = await folder("linked", { "a.md": "# A\n", "sub/b.md": "# B\n", "sub/页.md": "# 页\n", "late/b.md": "# B\n" }, lifecycle);
    opened.push(l);
    const outside = path.join(temporary, "linked-outside");
    await write(path.join(outside, "b.md"), "# 外面\n");
    const swap = async (dir) => {
      await fs.rename(path.join(l.root, dir), path.join(temporary, `linked-${dir}-was`));
      await fs.symlink(outside, path.join(l.root, dir), "junction");
    };
    const swapBack = async (dir) => {
      await fs.rm(path.join(l.root, dir), { force: true }).catch(() => fs.rmdir(path.join(l.root, dir))); // (the link alone)
      await fs.rename(path.join(temporary, `linked-${dir}-was`), path.join(l.root, dir));
    };
    const told = ({ ok, status, reason }) => [ok, status, reason];
    const [b, page, late] = ["sub/b.md", "sub/页.md", "late/b.md"].map(l.idAt);
    await swap("sub");
    for (const format of ["gallery-html", "markdown", "csv", "jsonl", "text"]) assert.deepEqual(told(await lifecycle.create(l.side(), { dir: "sub", format })), [false, 404, "dir"], format);
    assert.deepEqual(told(await lifecycle.create(l.side(), { dir: "sub", format: "markdown", name: "新.md" })), [false, 404, "dir"], "a name given");
    assert.deepEqual(told(await lifecycle.create(l.side(), { under: page, format: "markdown" })), [false, 404, "dir"], "a subpage of a page there: no folder of its either");
    assert.deepEqual(told(await lifecycle.duplicate(l.side(), { fileId: b })), [false, 404, "missing"], "the file of its name out there never read");
    await swapBack("sub");
    // …and swapped once the check of the folder, the reading of the original were done.
    for (const act of [(side) => lifecycle.create(side, { dir: "late", format: "markdown" }), (side) => lifecycle.duplicate(side, { fileId: late })]) {
      let swapped = false;
      const side = { ...l.side(), namesIn: async (dir) => {
        const names = await l.side().namesIn(dir);
        if (!swapped) await swap("late");
        swapped = true;
        return names;
      } };
      assert.deepEqual([...told(await act(side)), swapped], [false, 404, "dir", true]);
      await swapBack("late");
    }
    assert.deepEqual([await fs.readdir(outside), await fs.readFile(path.join(outside, "b.md"), "utf8")], [["b.md"], "# 外面\n"], "nothing made outside");
    const copy = await lifecycle.duplicate(l.side(), { fileId: b });
    assert.deepEqual([copy.ok, await l.read(copy.relativePath)], [true, "# B\n"], "its own folder back: copied as ever");
    assert.equal((await lifecycle.create(l.side(), { under: page, format: "markdown" })).madeDir, "sub/页");
  }
  console.log("document-lifecycle ok");
} finally {
  for (const each of opened) await each.runtime.close().catch(() => {});
  await files.flush().catch(() => {});
  await fs.rm(temporary, { recursive: true, force: true }).catch(() => {});
}
