import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { JSDOM } from "jsdom";
import { createFolderRuntime } from "../../src/server/folder-runtime.mjs";
import { importIntoDirectory, importedFrom, inertPlaces, missingPictures, sweepImportScratch } from "../../src/transfer/folder-import.mjs";
import { runJob } from "../../src/transfer/jobs.mjs";
import { takeUploads, uploadStore } from "../../src/transfer/uploads.mjs";
import { createZip } from "../../src/transfer/zip.mjs";

// 导入 into a local folder (5a-E; src/transfer/folder-import.mjs, docs/folders.md "Importing"): the files the import takes made
// Gallery documents of a folder, each one .html (gallery:format, a new gallery:id on it and on main, the description 导入自 <file>),
// its pictures in assets/ beside it (the same file there used as it is, another's of that name given a name of its own and the
// reference following), named by its title (" 2" where taken), never over a file; a page's pages in a folder named as its file.
// One Markdown file (gallery import's or the workbench's 导入, with the pictures it links to chosen with it) is made a document on the
// Markdown page's own view as 转换为 › makes one (src/transfer/convert/markdown-import.mjs, L4b): its footnotes, properties, alert types
// and tasks as the page shows them, what it cannot run a block read only, its pictures in assets/, what it does not bring said by line;
// past the time that reading is given, the old one (a zip's pages have it).
// Through a folder's runtime (POST /__gallery/folder/import: uploads or a path; a folder no document is in yet as long as it is a
// plain one; the token, the names, a junction, a folder the column passes over, a part no folder name may be, an upload gone refused),
// and with none (gallery import's own write; --to never into Gallery's data folder or asset folder, nor one in or holding them).
const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "gallery-folder-import-"));
const write = async (file, data) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, data);
  return file;
};
const exists = (target) => fs.access(target).then(() => true, () => false);
const PNG = Buffer.from("89504e470d0a1a0a0000000d4948445200000001000000010806000000" + "1f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082", "hex");
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const nativeIdOf = (text) => /<meta name="gallery:id" content="([^"]+)">/.exec(text)?.[1] ?? null;

const sources = path.join(temporary, "sources");
const markdown = await write(path.join(sources, "src.md"), "# 周报\n\n先写结论。\n\n![图](pic.png)\n\n- 一\n- 二\n");
await write(path.join(sources, "pic.png"), PNG);

// ---------- the description ----------
assert.equal(importedFrom(null, "zh")("a.md"), "导入自 a.md");
assert.equal(importedFrom("Imported from {0}", "en")("a.md"), "Imported from a.md", "the UI's words");
assert.equal(importedFrom("x".repeat(80) + "{0}", "en")("a.md"), "Imported from a.md", "nothing too long");
assert.equal(importedFrom("{0}$&", "en")("a.md"), "a.md$&", "a name as it is");

// ---------- scratch folders a process ended mid-way left: taken away a day after ----------
const scratchBase = path.join(temporary, "tmp");
for (const name of ["gallery-import-old", "gallery-import-new", "other-old"]) await write(path.join(scratchBase, name, "page.html"), "x");
const twoDaysAgo = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);
for (const name of ["gallery-import-old", "other-old"]) await fs.utimes(path.join(scratchBase, name), twoDaysAgo, twoDaysAgo);
await sweepImportScratch({ base: scratchBase });
assert.deepEqual((await fs.readdir(scratchBase)).sort(), ["gallery-import-new", "other-old"], "an import's scratch folder a day old taken away, nothing else");

// ---------- with no runtime: a folder of the disk ----------
const plain = path.join(temporary, "plain");
await fs.mkdir(plain);
const first = await importIntoDirectory(plain, { file: markdown, language: "zh" });
assert.deepEqual(first.made.map((each) => [each.name, each.title, each.depth]), [["周报.html", "周报", 0]]);
const text = await fs.readFile(path.join(plain, "周报.html"), "utf8");
assert.match(text, /<meta name="gallery:format" content="1">/, "a Gallery document of one .html");
const nativeId = nativeIdOf(text);
assert.ok(UUID.test(nativeId ?? ""), `a new gallery:id: ${nativeId}`);
assert.ok(text.includes(`data-doc-id="${nativeId}"`), "and the same on main");
assert.match(text, /<meta name="description" content="导入自 src\.md">/);
assert.match(text, /<title>周报<\/title>/);
// (A converted Markdown file's big title says where its words came from, data-md-title: 转换为 ›'s, which writing it back as Markdown goes by.)
assert.match(text, /<h1 class="doc-title" data-md-title="heading">周报<\/h1>/);
const [picture] = await fs.readdir(path.join(plain, "assets"));
assert.ok(text.includes(`src="assets/${picture}"`), "the picture beside it, in assets/");
assert.deepEqual(await fs.readFile(path.join(plain, "assets", picture)), PNG);

// Again: another name (" 2"), another gallery:id, the picture there used as it is.
const second = await importIntoDirectory(plain, { file: markdown });
assert.equal(second.made[0].name, "周报 2.html", "a number where the name is taken");
const again = await fs.readFile(path.join(plain, "周报 2.html"), "utf8");
assert.notEqual(nativeIdOf(again), nativeId, "a Native ID of its own");
assert.deepEqual(await fs.readdir(path.join(plain, "assets")), [picture], "the same picture once");
// A title given; a file name given and taken: refused, nothing written.
assert.equal((await importIntoDirectory(plain, { file: markdown, title: "第一周" })).made[0].name, "第一周.html");
await assert.rejects(importIntoDirectory(plain, { file: markdown, name: "周报.html" }), (error) => error.status === 409);
assert.equal(await fs.readFile(path.join(plain, "周报.html"), "utf8"), text, "never written over");

// Another file of the picture's name in assets/: the import's gets a name of its own, the reference follows.
const clash = path.join(temporary, "clash");
await write(path.join(clash, "assets", picture), "another file");
await importIntoDirectory(clash, { file: markdown });
const renamedPicture = picture.replace(/\.png$/, " 2.png");
assert.ok((await fs.readFile(path.join(clash, "周报.html"), "utf8")).includes(`src="assets/${encodeURI(renamedPicture)}"`), "its reference follows");
assert.deepEqual(await fs.readFile(path.join(clash, "assets", renamedPicture)), PNG);
assert.equal(await fs.readFile(path.join(clash, "assets", picture), "utf8"), "another file", "the one there left alone");

// ---------- one Markdown file: a document made on its page's own view (L4b; docs/folders.md "Importing") ----------
// As 转换为 › Gallery 文档 makes one (nothing the page shows is lost: a footnote, the front matter, an alert's type, a task's mark, an
// HTML block it cannot run), its pictures beside it in assets/. The files that this import used to read otherwise (a section of
// notes at the end, a highlight for an alert, the heading's words taken off) are the old reading's, kept for a zip and for a file
// the new reading is not given the time for.
{
  const view = path.join(temporary, "markdown-view");
  const viewSources = path.join(temporary, "markdown-view-sources");
  await fs.mkdir(view);
  const viewLines = [
    "---", "title: 方案", "owner: 李", "---", "", "先写结论[^1]，再看 :smile:。", "", "![图](pic.png)", "", "![缺](none.png)", "", "![网](https://example.com/a.png)", "",
    "- [x] 做完", "- 没做", "", "> [!TIP]", "> 小技巧", "", "[去别处](data/x.json)、[网站](https://example.com/)、[本文](#方案)", "", '<div onclick="steal()"><img src="pic.png" alt="里"></div>', "", "<script>steal()</script>", "", "[^1]: 脚注。", "",
  ];
  const viewFile = await write(path.join(viewSources, "笔记.md"), viewLines.join("\n"));
  const lineOf = (words) => viewLines.findIndex((line) => line.includes(words)) + 1;
  await write(path.join(viewSources, "pic.png"), PNG);
  const done = await importIntoDirectory(view, { file: viewFile, language: "zh" });
  assert.deepEqual(done.made.map((each) => [each.name, each.title]), [["方案.html", "方案"]], "titled as the page is: the front matter's title");
  const html = await fs.readFile(path.join(view, "方案.html"), "utf8");
  assert.match(html, /<meta name="description" content="导入自 笔记\.md">/);
  assert.match(html, /<script type="application\/yaml" data-gallery-properties>\ntitle: 方案\nowner: 李\n\s*<\/script>/, "the front matter as the document's properties, as it was written");
  assert.match(html, /<h1 class="doc-title" data-md-title="front-matter">方案<\/h1>/);
  const [copied] = await fs.readdir(path.join(view, "assets"));
  assert.deepEqual(await fs.readdir(path.join(view, "assets")), [copied], "the picture once, in assets/");
  assert.deepEqual(await fs.readFile(path.join(view, "assets", copied)), PNG);
  const { document } = new JSDOM(html).window;
  assert.ok(document.querySelector('span.doc-md-atom[data-md-kind="footnote"]') && document.querySelector("section.doc-md-footnotes .doc-md-footnote"), "a footnote is a footnote (its area at the end)");
  assert.ok(!/<h2>注释<\/h2>/.test(html) && !document.querySelector("section.doc-section"), "no section of notes");
  assert.ok(document.querySelector('div.doc-callout[data-callout="tip"]') && document.querySelector("li[data-md-task][data-checked]"), "an alert the callout of its type (0.5.2), a task its mark");
  assert.ok(document.querySelector("main").textContent.includes("😄"), "a GitHub shortcode its emoji");
  assert.deepEqual([...document.querySelectorAll("img")].map((img) => img.getAttribute("src")).sort(), [`assets/${copied}`, `assets/${copied}`, "https://example.com/a.png"].sort(), "a picture found is the document's own, one of the web stays as written");
  assert.equal(document.querySelectorAll("figure.doc-image:empty").length, 1, "one not found an empty picture block (import-pictures: the placeholder to fill in, no broken picture)");
  assert.deepEqual(done.pages[0].notes, [
    { line: lineOf("none.png"), kind: "picture-missing", name: "none.png", reason: "missing", text: "找不到图片 none.png：留成空的图片块" },
    { line: lineOf("data/x.json"), kind: "link", name: "data/x.json", text: "指向 data/x.json 的链接照原样留着：它指向原文件旁边的文件，在这里不一定打得开" },
  ], "what it says of what is not as it was: the picture not found, a link to a file beside it (by their lines); a link of the web, one to a place in the document, the footnote: nothing");
  assert.deepEqual(missingPictures(done.pages), ["none.png"]);
  // The HTML blocks it cannot run are read-only blocks showing the safe preview, their source as written but for the picture's address.
  assert.ok(!document.querySelector("script:not([data-gallery-properties]), [onclick]"), "nothing of the Markdown alive");
  const sourcesOf = [...document.querySelectorAll("div.doc-md-raw")].map((block) => block.getAttribute("data-md-src"));
  assert.deepEqual(sourcesOf, [`<div onclick="steal()"><img src="assets/${copied}" alt="里"></div>`, "<script>steal()</script>"], "the source of each, byte for byte but the picture's address");
  assert.equal(inertPlaces(done.pages), 0, "nothing to take out: none of it was written alive");

  // A title given: its words in the document's two places, no mark of where its own came from.
  const titled = await importIntoDirectory(view, { file: viewFile, title: "改名 & <后>", language: "zh" });
  assert.equal(titled.made[0].name, "改名 & <后>.html".replace(/[<>]/g, ""), "its file named by it");
  const retitled = await fs.readFile(path.join(view, titled.made[0].name), "utf8");
  assert.ok(retitled.includes("<title>改名 &amp; &lt;后&gt;</title>") && retitled.includes('<h1 class="doc-title">改名 &amp; &lt;后&gt;</h1>') && !retitled.includes("data-md-title"), "its <title> and its big title, no data-md-title");
  assert.equal((await fs.readdir(path.join(view, "assets"))).length, 1, "the picture there used as it is");

  // Another file of the picture's name in assets/: the reference follows, in the source of a block read only too.
  const taken = path.join(temporary, "markdown-view-taken");
  await write(path.join(taken, "assets", copied), "another file");
  const renamed = await importIntoDirectory(taken, { file: viewFile, language: "zh" });
  const named = copied.replace(/\.png$/, " 2.png");
  const renamedHtml = await fs.readFile(path.join(taken, renamed.made[0].name), "utf8");
  const renamedDoc = new JSDOM(renamedHtml).window.document;
  assert.ok([...renamedDoc.querySelectorAll("img")].filter((img) => img.getAttribute("src").startsWith("assets/")).every((img) => img.getAttribute("src") === `assets/${encodeURI(named)}`), "every picture of it the new name");
  assert.ok(renamedDoc.querySelector("div.doc-md-raw").getAttribute("data-md-src").includes(`src="assets/${encodeURI(named)}"`), "and the source of the block read only");

  // Past the time the reading is given (or the worker's heap): the old reading, whose notes say what it could not bring; any other failure fails.
  const slow = (type, payload, options) => (type === "markdownImport" ? Promise.reject(Object.assign(new Error("slow"), { limit: "time" })) : runJob(type, payload, options));
  const old = path.join(temporary, "markdown-view-old");
  await fs.mkdir(old);
  const oldDone = await importIntoDirectory(old, { file: viewFile, language: "zh", run: slow });
  const oldHtml = await fs.readFile(path.join(old, oldDone.made[0].name), "utf8");
  assert.ok(/<h2>注释<\/h2>/.test(oldHtml) && !oldHtml.includes("data-md-title"), "the old reading's page: its section of notes");
  await assert.rejects(importIntoDirectory(old, { file: viewFile, run: () => Promise.reject(new Error("broken")) }), /broken/);
}

// A file of several pages: a page's pages in a folder named as its file is.
const zip = await write(path.join(sources, "notes.zip"), Buffer.from(createZip([
  { name: "A.md", data: "# A\n\n[B](B.md)\n\n文字" },
  { name: "B.md", data: "B 的正文" },
  { name: "A/C.md", data: "C 的正文" },
  { name: "D.md", data: "独立" },
])));
const nested = path.join(temporary, "nested");
await fs.mkdir(nested);
const tree = await importIntoDirectory(nested, { file: zip });
assert.deepEqual(tree.made.map((each) => each.relative), ["A.html", "A/B.html", "A/C.html", "D.html"], "nested as in the file");
for (const each of tree.made) assert.match(await fs.readFile(path.join(nested, ...each.relative.split("/")), "utf8"), /<meta name="gallery:format" content="1">/);
// A page and its pages' folder named together (docs/folders.md "Subpages", S6 of the plan of 2026-12-17): a folder of the user's
// named as a page takes the name too (D/ beside a page of no pages as well), so that no imported page pairs with it: "A 2.html"
// with "A 2/", "D 2.html" (before: A.html beside "A 2/", and A.html paired with the user's A/).
const besides = path.join(temporary, "besides");
await write(path.join(besides, "A", "用户的.txt"), "x");
await fs.mkdir(path.join(besides, "D"));
const paired = await importIntoDirectory(besides, { file: zip });
assert.deepEqual(paired.made.map((each) => each.relative), ["A 2.html", "A 2/B.html", "A 2/C.html", "D 2.html"], "each page named as its folder, past a folder of that name");
assert.deepEqual(await fs.readdir(path.join(besides, "A")), ["用户的.txt"], "the user's folder left as it was");
// A name given (gallery import --to <file.html>) to a page with pages: its folder its stem; taken, refused with nothing written.
await assert.rejects(() => importIntoDirectory(besides, { file: zip, name: "D.html" }), (error) => error.status === 409 && error.reason === "taken");
assert.equal(await exists(path.join(besides, "D.html")), false, "nothing written of a refused name");
for (const [given, words] of [["a..html", /不能以点或空格结尾（「a\.」）/], ["con.html", /「con」是系统保留的名字/], ["assets.html", /「assets」是放图片的文件夹/], ["build.html", /侧栏不列出叫「build」的文件夹/]]) {
  await assert.rejects(() => importIntoDirectory(besides, { file: zip, name: given }), (error) => error.status === 409 && error.reason === "name" && words.test(error.message), given);
  assert.equal(await exists(path.join(besides, given)), false, `${given}: nothing written`);
}
const given = await importIntoDirectory(besides, { file: zip, name: "E.html" });
assert.deepEqual(given.made.map((each) => each.relative), ["E.html", "E/B.html", "E/C.html", "D 3.html"], "a name given: its pages in the folder of its stem");
// A title a device's name begins before a dot (Aux.总结, con.notes): the "_" after the name, before the dot (Aux_.总结: stemOfTitle),
// a name a file and a folder both may have, the page and its folder made, after a page written before it (the review of S6:
// "Aux.总结_", which the folder rule refuses with every number, failed the whole import 409 passed, the page before it written).
const devices = await write(path.join(sources, "devices.zip"), Buffer.from(createZip([
  { name: "前.md", data: "# 前\n\n文字" },
  { name: "Aux.总结.md", data: "# Aux.总结\n\n正文" },
  { name: "Aux.总结/C.md", data: "C 的正文" },
  { name: "con.notes.md", data: "# con.notes\n\n正文" },
  { name: "con.notes/E.md", data: "E 的正文" },
])));
const deviceNames = ["Aux_.总结.html", "Aux_.总结/C.html", "con_.notes.html", "con_.notes/E.html", "前.html"];
const onDisk = path.join(temporary, "devices");
await fs.mkdir(onDisk);
const deviced = await importIntoDirectory(onDisk, { file: devices });
assert.deepEqual(deviced.made.map((each) => each.relative).sort(), deviceNames, "a device's name before a dot: Aux_.总结 with Aux_.总结/");

// ---------- the look of one of Gallery's own pages (5a-G, 5a-Z2's finding) ----------
// What it showed (its <html>'s data-doc-*: import.mjs docFields) against the look every document shows here (appearance.json of
// the data folder): each choice that is not that one written into its head, a default too, so that it shows as it did; before, a
// default was left out and the look every document shows (large) showed through.
{
  const { headOf } = await import("../../src/formats/gallery-html/index.mjs");
  const { dataDirectory } = await import("../../src/shared/gallery-paths.mjs");
  const exported = await write(path.join(sources, "导出的.html"), `<!doctype html>
<html lang="zh-CN" data-doc-font="serif">
<head><meta charset="utf-8"><title>导出的</title></head>
<body><main class="doc-page"><header class="doc-header"><h1 class="doc-title">导出的</h1></header><p>正文</p></main></body>
</html>
`);
  const into = path.join(temporary, "looks");
  await fs.mkdir(into);
  const appearance = await write(path.join(dataDirectory(), "appearance.json"), JSON.stringify({ look: { font: "serif", size: "large" } }));
  try {
    const large = await importIntoDirectory(into, { file: exported, language: "zh" });
    assert.deepEqual(headOf(await fs.readFile(path.join(into, large.made[0].relative), "utf8")).look, { size: "default" }, "shown serif at the default size where every document is serif and large: size=default alone");
  } finally {
    await fs.rm(appearance, { force: true });
  }
  const plainLook = await importIntoDirectory(into, { file: exported, language: "zh" });
  assert.deepEqual(headOf(await fs.readFile(path.join(into, plainLook.made[0].relative), "utf8")).look, { font: "serif" }, "the default look every document shows: its serif alone");
}

// ---------- through a folder's runtime ----------
const root = path.join(temporary, "folder");
await write(path.join(root, "a.md"), "# A\n");
await write(path.join(root, "笔记", "x.md"), "# X\n");
await fs.mkdir(path.join(root, "空"));
await fs.mkdir(path.join(root, ".hidden"));
// Folders the column passes over: one the scan skips by name, one a .gitignore names.
await fs.mkdir(path.join(root, "node_modules", "pkg"), { recursive: true });
await fs.mkdir(path.join(root, "dist"));
await fs.mkdir(path.join(root, "忽略的"));
await write(path.join(root, ".gitignore"), "忽略的/\n");
const outside = path.join(temporary, "outside");
await fs.mkdir(outside);
let junction = false;
try {
  if (process.platform === "win32") execFileSync("cmd", ["/c", "mklink", "/J", path.join(root, "外"), outside], { stdio: "ignore" });
  else await fs.symlink(outside, path.join(root, "外"), "dir");
  junction = true;
} catch {} // no links here: that part is skipped
const state = path.join(temporary, "state");
const TOKEN = "c".repeat(32);
const trees = [];
const runtime = createFolderRuntime({ id: "fp-ddd444", root, state, watch: false, token: TOKEN, logger: { warn() {}, info() {} }, onTree: (moved = []) => trees.push(moved) });
await runtime.ready;
const server = http.createServer((request, response) => runtime.handle(request, response, (error) => { response.statusCode = 500; response.end(String(error?.stack ?? error)); }));
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const post = (body, token = TOKEN) => fetch(`${origin}/__gallery/folder/import`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", "X-Gallery-Token": token }, body: JSON.stringify(body) }).then(async (response) => ({ status: response.status, body: await response.json() }));
try {
  assert.equal((await post({ dir: "", path: markdown }, "bad")).status, 403, "the token checked");
  // A file of the disk (gallery import's): made, registered at once, the runtime told.
  const told = trees.length;
  const made = await post({ dir: "", path: markdown });
  assert.equal(made.status, 200, JSON.stringify(made.body));
  assert.deepEqual(made.body.docs.map((doc) => [doc.name, doc.path, doc.format, doc.dir]), [["周报.html", "周报.html", "gallery-html", ""]]);
  const [doc] = made.body.docs;
  assert.equal(runtime.store().idOf(path.join(root, "周报.html")), doc.id, "its record made at once");
  assert.deepEqual(made.body.made.map((each) => [each.id, each.relative, each.title, each.depth, each.files]), [[doc.id, "周报.html", "周报", 0, 1]], "what gallery import says of it");
  assert.equal(made.body.pages, 1);
  assert.ok(trees.length > told, "the sidebar told");
  const served = await (await fetch(`${origin}/generated/${doc.id}.html`)).text();
  assert.ok(served.includes("先写结论。"), "its page");
  // In a folder of it: a known one, and a plain one no document is in yet.
  const inNotes = await post({ dir: "笔记", path: markdown, title: "笔记里的" });
  assert.deepEqual(inNotes.body.docs.map((each) => each.path), ["笔记/笔记里的.html"]);
  assert.ok(await exists(path.join(root, "笔记", "assets")), "its pictures beside it");
  assert.deepEqual((await post({ dir: "空", path: markdown })).body.docs.map((each) => each.path), ["空/周报.html"], "an empty plain folder");
  // Refused: a hidden folder, one not there, a path out, a junction; a relative path, a name that is no .html, one taken.
  for (const dir of [".hidden", "没有", "../outside", "a.md", "笔记/../.."]) assert.equal((await post({ dir, path: markdown })).status, 404, dir);
  if (junction) {
    assert.equal((await post({ dir: "外", path: markdown })).status, 404, "a junction or link to a folder outside");
    assert.deepEqual(await fs.readdir(outside), [], "nothing written outside");
  }
  // Refused too (the security review of 5a-E): a folder the column passes over (skipped by name, its .gitignore's), or one above
  // it; a part no folder name may be (a Windows stream, a name the system keeps, a dot at its end).
  for (const dir of ["node_modules", "node_modules/pkg", "dist", "忽略的", "笔记::$INDEX_ALLOCATION", "笔记/con", "空.", "空 "]) {
    assert.equal((await post({ dir, path: markdown })).status, 404, dir);
  }
  assert.deepEqual([await fs.readdir(path.join(root, "node_modules")), await fs.readdir(path.join(root, "dist")), await fs.readdir(path.join(root, "忽略的"))], [["pkg"], [], []], "nothing written in them");
  assert.deepEqual((await fs.readdir(path.join(root, "笔记"))).sort(), ["assets", "x.md", "笔记里的.html"], "nor by another name of 笔记");
  assert.equal((await post({ dir: "", path: "src.md" })).status, 400, "a full path");
  assert.equal((await post({ dir: "", path: path.join(sources, "pic.png") })).status, 400, "a kind it does not take");
  assert.equal((await post({ dir: "", path: path.join(sources, "没有.md") })).status, 400, "a file not there");
  assert.equal((await post({ dir: "" })).status, 400, "nothing to import");
  for (const name of ["a/b.html", "x.md", ".x.html", "con.html"]) assert.equal((await post({ dir: "", path: markdown, name })).status, 400, name);
  const taken = await post({ dir: "", path: markdown, name: "周报.html" });
  assert.equal(taken.status, 409, "never over a file");
  assert.equal((await post({ dir: "", path: markdown, name: "指定.html" })).body.docs[0].name, "指定.html");
  // Uploads (the workbench's 导入: uploaded to the home's transfer service, one store for the process).
  const uploads = uploadStore();
  const kept = await write(path.join(temporary, "upload-1"), "# Notes\n\nHello.\n");
  uploads.set("u-0123456789abcdef", { file: kept, name: "notes.md", at: Date.now() });
  const fromUpload = await post({ dir: "", uploads: ["u-0123456789abcdef"], from: "Imported from {0}", language: "en" });
  assert.equal(fromUpload.status, 200, JSON.stringify(fromUpload.body));
  const uploaded = await fs.readFile(path.join(root, fromUpload.body.docs[0].path), "utf8");
  assert.match(uploaded, /<meta name="description" content="Imported from notes\.md">/, "described in the UI's words");
  assert.match(uploaded, /<html lang="en">/, "its page's language the UI's");
  assert.equal(await exists(kept), false, "the upload taken away");
  assert.equal((await post({ dir: "", uploads: ["u-0123456789abcdef"] })).status, 410, "imported once");
  // A Markdown file uploaded with its picture: the picture copied beside it once the page is written (the uploads gone after).
  const note = await write(path.join(temporary, "upload-2"), "# 带图\n\n![](dot.png)\n");
  const dot = await write(path.join(temporary, "upload-3"), PNG);
  uploads.set("u-1111111111111111", { file: note, name: "带图.md", at: Date.now() });
  uploads.set("u-2222222222222222", { file: dot, name: "dot.png", at: Date.now() });
  const withPicture = await post({ dir: "空", uploads: ["u-1111111111111111", "u-2222222222222222"] });
  assert.equal(withPicture.status, 200, JSON.stringify(withPicture.body));
  const [uploadedPicture] = await fs.readdir(path.join(root, "空", "assets"));
  assert.ok((await fs.readFile(path.join(root, withPicture.body.docs[0].path), "utf8")).includes(`src="assets/${uploadedPicture}"`), "an uploaded picture beside it");
  assert.deepEqual(await fs.readFile(path.join(root, "空", "assets", uploadedPicture)), PNG);
  assert.equal((await exists(note)) || (await exists(dot)), false, "the uploads taken away");
  // The files chosen with it that none of its pictures names are not imported; a second page among them is the old import's: the pages
  // find each other.
  const single = await write(path.join(temporary, "upload-4"), "# 单\n\n![](dot.png)\n");
  const dotAgain = await write(path.join(temporary, "upload-5"), PNG);
  const strange = await write(path.join(temporary, "upload-6"), "?");
  uploads.set("u-3333333333333333", { file: single, name: "单.md", at: Date.now() });
  uploads.set("u-4444444444444444", { file: dotAgain, name: "dot.png", at: Date.now() });
  uploads.set("u-5555555555555555", { file: strange, name: "x.bin", at: Date.now() });
  const chosen = await post({ dir: "", uploads: ["u-3333333333333333", "u-4444444444444444", "u-5555555555555555"] });
  assert.equal(chosen.status, 200, JSON.stringify(chosen.body));
  assert.deepEqual([chosen.body.pages, chosen.body.skipped, chosen.body.missing], [1, ["x.bin"], []], "one page; the .bin left out; nothing missing");
  const pair = await write(path.join(temporary, "upload-7"), "# 页一\n\n[页二](b.html)\n");
  const second = await write(path.join(temporary, "upload-8"), "<html><body><h1>页二</h1><p>字</p></body></html>");
  uploads.set("u-6666666666666666", { file: pair, name: "a.md", at: Date.now() });
  uploads.set("u-7777777777777777", { file: second, name: "b.html", at: Date.now() });
  const twoPages = await post({ dir: "", uploads: ["u-6666666666666666", "u-7777777777777777"] });
  assert.equal(twoPages.status, 200, JSON.stringify(twoPages.body));
  assert.equal(twoPages.body.pages, 2, "two pages chosen together: the old import's, as before");
  assert.equal((await post({ dir: "", uploads: ["nothing"] })).status, 400, "no upload's id");
  assert.equal((await post({ dir: "", uploads: ["u-0123456789abcdef"], path: markdown })).status, 400, "one or the other");
  assert.throws(() => takeUploads("u-0123456789abcdef"), (error) => error.reason === "body");
  // A file of the disk with the pictures dropped with it (`given`, the desktop app's 导入 by its path, import-pictures' review): one its
  // folder does not give (up out of it: ../pics/a.png; a Mac's full path read from the file's folder) found among them by its name,
  // one out of the folder and not given said as away (outside); `given` only with `path`, a list of ids.
  const typora = await write(path.join(sources, "project", "notes", "typora.md"), "# 图\n\n![](../pics/given.png)\n\n![](/Users/me/Pictures/mac.png)\n\n![](../pics/left.png)\n");
  await write(path.join(sources, "project", "pics", "given.png"), PNG);
  await write(path.join(sources, "project", "pics", "left.png"), PNG);
  const givenPicture = await write(path.join(temporary, "upload-9"), Buffer.concat([PNG, Buffer.from([7])]));
  const macPicture = await write(path.join(temporary, "upload-10"), Buffer.concat([PNG, Buffer.from([8])]));
  uploads.set("u-8888888888888888", { file: givenPicture, name: "given.png", at: Date.now() });
  uploads.set("u-9999999999999999", { file: macPicture, name: "mac.png", at: Date.now() });
  await fs.mkdir(path.join(root, "图集"));
  const byPath = await post({ dir: "图集", path: typora, given: ["u-8888888888888888", "u-9999999999999999"] });
  assert.equal(byPath.status, 200, JSON.stringify(byPath.body));
  assert.deepEqual([byPath.body.missing, byPath.body.away], [["../pics/left.png"], ["../pics/left.png"]], "the two given brought in; the one not given said as out of its folder");
  assert.equal((await fs.readdir(path.join(root, "图集", "assets"))).length, 2, "both given pictures beside it");
  assert.equal((await exists(givenPicture)) || (await exists(macPicture)), false, "the uploads taken away");
  assert.equal((await post({ dir: "", uploads: ["u-0123456789abcdef"], given: ["u-0123456789abcdef"] })).status, 400, "given with uploads");
  assert.equal((await post({ dir: "", path: typora, given: "u-0123456789abcdef" })).status, 400, "given no list");
  assert.equal((await post({ dir: "", path: typora, given: ["u-0123456789abcdef"] })).status, 410, "a given upload gone: as an upload gone");
  // gallery import --to never into Gallery's own folders (its data folder, its asset folder ~/.gallery, one in them or holding
  // them: as 添加文件夹 refuses them); a plain folder taken.
  const { assetsDirectory, dataDirectory } = await import("../../src/shared/gallery-paths.mjs");
  const bin = path.resolve("src", "cli", "bin.mjs");
  const importTo = (target) => spawnSync(process.execPath, [bin, "import", markdown, "--to", target, "--no-preview"], { env: { ...process.env, GALLERY_NO_BROWSER: "1", GALLERY_NO_SYSTEM_OPEN: "1" }, encoding: "utf8" });
  await fs.mkdir(path.join(assetsDirectory(), "pages"), { recursive: true });
  for (const target of [assetsDirectory(), path.join(assetsDirectory(), "pages"), dataDirectory(), path.join(assetsDirectory(), "pages", "x.html")]) {
    const done = importTo(target);
    assert.equal(done.status, 1, `${target}: ${done.stdout}${done.stderr}`);
    assert.match(done.stderr, /不能导入到 .*Gallery (自己存数据|存放全局资产)的文件夹/, done.stderr);
  }
  assert.deepEqual(await fs.readdir(path.join(assetsDirectory(), "pages")), [], "nothing written there");
  const plain = path.join(temporary, "into-by-command");
  await fs.mkdir(plain);
  const intoPlain = importTo(plain);
  assert.equal(intoPlain.status, 0, intoPlain.stderr);
  assert.ok(await exists(path.join(plain, "周报.html")), "a folder of the user's taken");
  // A page and its pages' folder named together through a runtime too (the side's names, the column's rules); an import into a
  // page's subpages' folder (`under`) puts its rows at that folder's end, in the order they came (4.9 of the plan, as 新建's).
  const besideRoot = path.join(temporary, "second");
  await write(path.join(besideRoot, "A", "用户的.md"), "# 用户的\n");
  await write(path.join(besideRoot, "收.md"), "# 收\n");
  await write(path.join(besideRoot, "收", "b.md"), "# b\n");
  const runtime2 = createFolderRuntime({ id: "fp-eee555", root: besideRoot, state: path.join(temporary, "state-2"), watch: false, token: TOKEN, logger: { warn() {}, info() {} } });
  await runtime2.ready;
  const server2 = http.createServer((request, response) => runtime2.handle(request, response, (error) => { response.statusCode = 500; response.end(String(error?.stack ?? error)); }));
  await new Promise((resolve) => server2.listen(0, "127.0.0.1", resolve));
  const origin2 = `http://127.0.0.1:${server2.address().port}`;
  const post2 = (route, body) => fetch(`${origin2}/__gallery/folder/${route}`, { method: "POST", headers: { Origin: origin2, "Content-Type": "application/json", "X-Gallery-Token": TOKEN }, body: JSON.stringify(body) }).then(async (response) => ({ status: response.status, body: await response.json() }));
  try {
    const both = await post2("import", { dir: "", path: zip });
    assert.equal(both.status, 200, JSON.stringify(both.body));
    assert.deepEqual(both.body.made.map((each) => each.relative), ["A 2.html", "A 2/B.html", "A 2/C.html", "D.html"], JSON.stringify(both.body.made));
    const refused = await post2("import", { dir: "", path: zip, name: "A.html" });
    assert.deepEqual([refused.status, refused.body.reason], [409, "taken"], JSON.stringify(refused.body));
    assert.equal(await exists(path.join(besideRoot, "A.html")), false, "a page with pages given the name of a folder there: nothing written");
    // A device's name before a dot through a runtime too (the side's folderRefusal): Aux_.总结 with Aux_.总结/, listed.
    const deviceRoot = await post2("import", { dir: "", path: devices });
    assert.equal(deviceRoot.status, 200, JSON.stringify(deviceRoot.body));
    assert.deepEqual(deviceRoot.body.made.map((each) => each.relative).sort(), deviceNames, JSON.stringify(deviceRoot.body.made));
    const deviceTop = (await (await fetch(`${origin2}/__gallery/folder/tree?dir=`)).json()).documents;
    assert.ok(deviceTop.find((doc) => doc.name === "Aux_.总结.html")?.kids, `paired with its folder: ${JSON.stringify(deviceTop.map((doc) => [doc.name, doc.kids]))}`);
    const top = (await (await fetch(`${origin2}/__gallery/folder/tree?dir=`)).json()).documents;
    const page = top.find((doc) => doc.name === "收.md");
    const under = await post2("import", { under: page.id, path: markdown, title: "A" });
    assert.equal(under.status, 200, JSON.stringify(under.body));
    const level = (await (await fetch(`${origin2}/__gallery/folder/tree?dir=${encodeURIComponent("收")}`)).json()).documents;
    assert.deepEqual(level.map((doc) => doc.name), ["b.md", "A.html"], "imported under a page: at its folder's end, not by name");
  } finally {
    await new Promise((resolve) => server2.close(resolve));
    await runtime2.close();
  }
} finally {
  await new Promise((resolve) => server.close(resolve));
  await runtime.close();
  if (junction) await fs.rm(path.join(root, "外"), { recursive: false, force: true }).catch(() => fs.rmdir(path.join(root, "外")).catch(() => {}));
  await fs.rm(temporary, { recursive: true, force: true }).catch(() => {});
}
console.log("folder import: one Markdown file a document on its page's view (footnotes, properties, alerts, tasks, read-only blocks, pictures beside it, notes by their lines, a title given, the old reading past its time), Gallery documents of one .html each (gallery:format, a new gallery:id, 导入自), pictures in assets/ (reused, or named apart with the reference following), names never written over, a page's pages in its folder, the page and that folder named together (past a folder of that name: X 2.html with X 2/; a name given whose folder is taken refused), an import under a page at its folder's end; the look one of Gallery's own pages showed, its defaults too where appearance.json says otherwise; through a runtime by a path or uploads (registered at once, the sidebar told), plain folders alone (hidden, missing, out, a junction, one the column passes over, a name no folder has refused), the token, the names, an upload taken once; gallery import --to never into Gallery's own folders");
