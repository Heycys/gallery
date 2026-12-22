import { removedAtExit } from "./workspace-env.mjs"; // (its temporary folder taken away however the test ends, but killed)
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { blankDraftNote, draftNote, hasDraftNote, verdict, withoutDraftMarks, withoutDraftNote } from "../../src/formats/gallery-html/index.mjs";
import { formatById, formatOf, formats } from "../../src/formats/registry.mjs";
import { galleryStarter } from "../../src/server/gallery-starter.mjs";
import { exportGalleryFile, withoutDocumentLinks } from "../../src/server/gallery-export.mjs";
import { listedPath, previewFolder, scanFolder } from "../../src/server/folder-scan.mjs";
import { atFolderRoot, legacyCandidate, legacyMarks, legacySource } from "../../src/core/documents/legacy.mjs";
import { forgetMarks, legacySourceIn, legacySourceInSync, marksOf } from "../../src/server/legacy-source.mjs";
import { evidenceAt, createFileRegistry } from "../../src/server/file-registry.mjs";
import { createDocumentStates } from "../../src/server/document-states.mjs";
import { adoptLoose, looseFiles, looseRegistry } from "../../src/server/loose-files.mjs";
import { galleryFileNamed, isHtmlWord } from "../../src/cli/gallery-file.mjs";
import { makePlace } from "../../src/core/documents/place.mjs";
import { parseReport } from "../../src/render/report-tree.mjs";
import { projectRoot } from "../../src/shared/paths.mjs";

// 2b (docs/folders.md "Gallery HTML", "Old Gallery documents", "Exporting a
// Gallery document", "Files opened by themselves", "The commands"), what needs no browser:
//   1. the hint line: in the starter (its words in the file's language, its style inline), with the head's comment for Agents;
//      taken off a view and an export (an export's lines left empty, numbered as the file's, LF and CRLF: 5a-C2), blanked for
//      gallery read (lines kept); outside <main>, kept by the view as written;
//   2. an old Gallery document in a folder (doc.html and doc.json, report.html and report.json, the .html one: a <main
//      class="doc-page">, no gallery:format; MF-16d, src/core/documents/legacy.mjs legacySource, the one rule): listed as one
//      document of the format gallery-legacy at its folder's path, nothing in it listed apart, never at the root; a pair whose
//      .html is a plain page (a dashboard's report.html and its report.json) a plain page and a data file; read only (its
//      capabilities say so); the card's preview counts it; a plain page stays read only too;
//   3. the export of a Gallery document that is one .html: offline HTML and Markdown, nothing written of the file, no hint
//      line or comment for Agents in it, its pictures from the assets/ beside it embedded;
//   4. files opened by themselves: the loose view of the FileRegistry (that one file, present or missing, nothing else of the
//      shard), the place's smallest scope (itself and the assets/ beside it), a folder added taking its record along (its file
//      id the same; a stateless record of the folder's at the path giving way), a path by its real path (a junction on the
//      way, a link: its target);
//   5. the commands: gallery export <file.html> into the data folder's exports/ (or --out), gallery read <file.html>, gallery check
//      <file.html> (a file opened by itself: its links to its folder's other files say to add the folder; in a folder: a link to a
//      file not there a fix, a gallery:id other than the one Gallery last read a note), writing nothing of the file; nothing
//      made in 我的文档's place for them. An export keeps the words alone of a link to another document of the folder.

const temporary = removedAtExit(await fs.mkdtemp(path.join(os.tmpdir(), "gallery-file-")));

// ---------- 1. the hint line ----------
const starter = await galleryStarter({ title: "实验分析", lang: "zh-CN", language: "zh" });
assert.ok(hasDraftNote(starter), "the starter has the hint line");
assert.ok(/<body>\s*<p data-gallery-note style="[^"]+">这是 Gallery 的可编辑底稿，用 Gallery 打开；分享请从 Gallery 导出。<\/p>/.test(starter), "right at the start of <body>, its style inline", starter);
assert.ok(starter.indexOf("data-gallery-note") < starter.indexOf("<main"), "outside <main>: no block of the document");
assert.ok(/<!-- Gallery 文档：用 Gallery 打开阅读和编辑[\s\S]*<body> 开头那行提示请保留[\s\S]*?-->/.test(starter), "the head's comment says to keep it");
assert.ok((await galleryStarter({ title: "Notes", language: "en" })).includes(">This is an editable Gallery draft: open it in Gallery; to share it, export it from Gallery.</p>"), "in the file's language");
assert.equal(verdict(starter).gallery, true, "a Gallery document all the same");
assert.ok(!hasDraftNote(withoutDraftNote(starter)) && withoutDraftNote(starter).split("\n").length === starter.split("\n").length - 1, "taken off with the line it stood alone on");
assert.ok(!withoutDraftMarks(starter).includes("Gallery 文档：用 Gallery 打开") && !hasDraftNote(withoutDraftMarks(starter)), "an export's: the hint and the comment for Agents off");
// An export's lines are the file's (5a-C2: what its checks say of a line): the two marks' lines left empty, a \r\n kept as it is.
for (const text of [starter, starter.replace(/\r?\n/g, "\r\n")]) {
  const lines = text.split("\n");
  const marked = lines.map((line, at) => (/Gallery 文档：|data-gallery-note/.test(line) ? at : -1)).filter((at) => at >= 0);
  const made = withoutDraftMarks(text).split("\n");
  assert.equal(marked.length, 2, "the comment's line and the hint's");
  assert.equal(made.length, lines.length, "an export's: its lines numbered as the file's");
  assert.deepEqual(marked.map((at) => made[at]), marked.map(() => (text.includes("\r\n") ? "\r" : "")), "the comment's line and the hint's left empty");
  assert.deepEqual(made.filter((_, at) => !marked.includes(at)), lines.filter((_, at) => !marked.includes(at)), "every other line as it is");
}
assert.equal(blankDraftNote(starter).split("\n").length, starter.split("\n").length, "gallery read's: blanked, its lines numbered as the file's");
assert.ok(!hasDraftNote(blankDraftNote(starter)));
assert.equal(withoutDraftNote(`<p>a</p>${draftNote("x")}<p>b</p>`), "<p>a</p><p>b</p>", "an element amid others: the element alone");

// ---------- 2. an old Gallery document in a folder ----------
const project = path.join(temporary, "project");
const write = async (file, text) => { await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, text); };
await write(path.join(project, "notes.md"), "# 笔记\n");
await write(path.join(project, "竞品分析", "doc.html"), "<!doctype html><html><head><title>竞品分析</title></head><body><main class=\"doc-page\"><p>旧的</p></main></body></html>");
await write(path.join(project, "竞品分析", "doc.json"), JSON.stringify({ title: "竞品分析", description: "x", type: "report" }));
await write(path.join(project, "竞品分析", "assets", "a.png"), "png");
await write(path.join(project, "竞品分析", "notes-inside.md"), "# 里面的\n");
await write(path.join(project, "archive", "2025", "report.html"), "<!doctype html><html><head><title>旧报告</title></head><body><main class=\"report-page\"><p>2025</p></main></body></html>");
await write(path.join(project, "archive", "2025", "report.json"), "{}");
await write(path.join(project, "half", "doc.html"), "<p>only the html</p>");
await write(path.join(project, "doc.html"), "<p>at the root: a plain page</p>");
await write(path.join(project, "doc.json"), "{}");
// A plain page with the data file of its name beside it (MF-16d: told by names alone it was an old document, the migration then
// finding nothing in it to migrate): a plain page and a data file; so is a Gallery document named so (a migrated one titled
// "report"), and an old document's structure written by another program that declares gallery:format.
const DASHBOARD = '<!doctype html><html><head><meta charset="utf-8"><title>看板</title></head><body><div id="app"></div><script>fetch("report.json")</script></body></html>';
await write(path.join(project, "dashboard", "report.html"), DASHBOARD);
await write(path.join(project, "dashboard", "report.json"), '{"rows":[1,2,3]}');
await write(path.join(project, "dashboard", "style.css"), "body{}");
await write(path.join(project, "dashboard", "notes.md"), "# 看板的说明\n");
await write(path.join(project, "migrated", "doc.html"), (await galleryStarter({ title: "doc", lang: "zh-CN", language: "zh" })));
await write(path.join(project, "migrated", "doc.json"), "{}");
// The one rule, pure: the names first (any case), then what the .html's first bytes say.
assert.deepEqual(legacyCandidate(["doc.html", "DOC.JSON", "x.md"]), { html: "doc.html", json: "DOC.JSON", both: false, old: false }, "a candidate by the names, any case");
assert.equal(legacyCandidate(["doc.html"]), null, "both names, or none");
assert.equal(legacyCandidate(["doc.html"], { alone: true })?.html, "doc.html", "an old workspace's: the .html alone");
const OLD_HTML = '<!doctype html><html><head><title>旧</title></head><body><main class="doc-page"><p>x</p></main></body></html>';
assert.deepEqual(legacyMarks(OLD_HTML), { declared: false, marked: true }, "an old document's structure, no declaration");
assert.deepEqual(legacyMarks(DASHBOARD), { declared: false, marked: false }, "a plain page: no main.doc-page");
assert.deepEqual(legacyMarks(starter), { declared: true, marked: true }, "a Gallery document: declared");
assert.equal(legacyMarks('<main class="doc-page"><p>no head</p></main>').marked, false, "no <head> written: the migration could not take it, so none");
assert.equal(legacyMarks('<html><head></head><body><script>const s = \'<main class="doc-page">\';</script><main class="page"></main></body></html>').marked, false, "a <main> in a script is none: the real one's class");
const ruled = (names, marks, options) => legacySource({ names, marks: () => marks, ...options });
assert.equal(ruled(["doc.html", "doc.json"], legacyMarks(OLD_HTML)), "doc.html", "a pair, its .html one: an old document");
assert.equal(ruled(["report.html", "report.json"], legacyMarks(DASHBOARD)), null, "a pair, its .html a plain page: none");
assert.equal(ruled(["doc.html", "doc.json"], legacyMarks(starter)), null, "a pair, its .html a Gallery document: none");
assert.equal(ruled(["doc.html", "doc.json"], null), null, "its .html not read (a cloud drive's file not here): none until it is");
assert.equal(ruled(["doc.html", "doc.json"], legacyMarks(OLD_HTML), { root: true }), null, "at a registered folder's root: never");
assert.equal(ruled(["doc.html"], legacyMarks(OLD_HTML)), null, "an .html alone outside an old workspace: none");
assert.equal(ruled(["doc.html"], legacyMarks(DASHBOARD), { workspace: true }), "doc.html", "in an old workspace: its names, as the old runtime listed them");
assert.equal(ruled(["doc.html"], null, { workspace: true }), "doc.html", "there not read: its names");
assert.equal(ruled(["doc.html", "doc.json"], legacyMarks(starter), { workspace: true }), null, "there a Gallery document is none either");
assert.ok(atFolderRoot("report.html") && !atFolderRoot("a/report.html") && !atFolderRoot(undefined) && !atFolderRoot(""), "a place's path at its folder's root: a name alone");
// Its disk's side: the .html's first 64 KB read, kept by its time and size; never the .json.
forgetMarks();
assert.equal(await legacySourceIn(path.join(project, "dashboard"), ["report.html", "report.json"]), null);
assert.equal(legacySourceInSync(path.join(project, "竞品分析"), ["doc.html", "doc.json", "assets"]), "doc.html");
assert.equal(await legacySourceIn(path.join(project, "竞品分析"), ["doc.html", "doc.json"], { root: () => true }), null, "the root asked only of a candidate, and it says never");
const longHead = `<!doctype html><html><head><title>长</title><style>${"x{}".repeat(30000)}</style></head><body><main class="doc-page"></main></body></html>`;
await write(path.join(project, "long", "doc.html"), longHead);
assert.equal((await marksOf(path.join(project, "long", "doc.html")))?.marked, true, "its <main> past the first 64 KB: read on, an old document as the migration takes it (MF-16d's review)");
// A part of a file (`part`) says whether more of it may say otherwise (`more`): only where it neither declares nor marks, and its
// head is not closed in it or no real <main> stands after its head in it.
const cutAt = (text) => text.slice(0, 64 * 1024);
assert.deepEqual(legacyMarks(cutAt(longHead), { part: true }), { declared: false, marked: false, more: true }, "a head not closed in the part: read on");
assert.deepEqual(legacyMarks(OLD_HTML, { part: true }), { declared: false, marked: true, more: false }, "marked: the whole says so too");
assert.equal(legacyMarks(starter, { part: true }).more, false, "declared: the whole says so too");
assert.equal(legacyMarks('<html><head><title>x</title></head><body><main class="page">', { part: true }).more, false, "a real <main> of another class read: none, whatever follows");
assert.equal(legacyMarks('<html><head><title>x</title></head><body><div id="app">', { part: true }).more, true, "no <main> after the head yet: read on");
assert.equal(legacyMarks('<html><head></head><body><!-- <main class="doc-page"> --><div>', { part: true }).more, true, "only a <main> in a comment: read on");
assert.equal(legacyMarks('<title>x</title><body><div>', { part: true }).more, false, "no <head> written: none in the whole either");
assert.equal(legacyMarks(cutAt(longHead)).more, undefined, "the whole (no `part`): no more to say");
// MF-16d's review: an old document whose head holds an embedded font (its <main> past the first 64 KB), or whose <main> follows
// a long header, is one to every part alike (the folder scan, the commands, the migration's discover and the card's count, the
// default folder's look), as the migration's convertDocument (identityParts, to HEAD_READ_MOST) takes it; a plain page of that
// size with the data file of its name, no <main>, read on, is still none.
{
  const tall = path.join(temporary, "tall");
  const font = `<!doctype html><html><head><meta charset="utf-8"><title>大样式</title><style>@font-face{font-family:B;src:url(data:font/woff2;base64,${"A".repeat(80 * 1024)})}</style></head><body><main class="doc-page"><p>旧的</p></main></body></html>`;
  const header = `<!doctype html><html><head><meta charset="utf-8"><title>长页眉</title></head><body><header>${"页眉的字".repeat(12000)}</header><main class="doc-page"><p>旧的</p></main></body></html>`;
  const plain = `<!doctype html><html><head><meta charset="utf-8"><title>看板</title><style>${"x{}".repeat(30000)}</style></head><body><div id="app"></div><script>var rows = ${JSON.stringify("r".repeat(200 * 1024))};</script></body></html>`;
  await write(path.join(tall, "q3", "doc.html"), font);
  await write(path.join(tall, "q3", "doc.json"), JSON.stringify({ title: "Q3" }));
  await write(path.join(tall, "long-header", "doc.html"), header);
  await write(path.join(tall, "long-header", "doc.json"), "{}");
  await write(path.join(tall, "dashboard", "report.html"), plain);
  await write(path.join(tall, "dashboard", "report.json"), '{"rows":[]}');
  const bytesTo = (text, word) => Buffer.byteLength(text.slice(0, text.indexOf(word)));
  assert.ok(bytesTo(font, "<main") > 64 * 1024 && bytesTo(header, "<main") > 64 * 1024 && bytesTo(header, "</head>") < 1024 && Buffer.byteLength(plain) > 256 * 1024, "the fixtures: each <main> past 64 KB (one's head closed early), the plain page past two reads");
  const { oldLayoutSource } = await import("../../src/cli/arguments.mjs");
  const { folderDocuments, oldDocumentIn } = await import("../../src/migrations/legacy.mjs");
  const { folderCount } = await import("../../src/migrations/survey.mjs");
  const { oldLayoutOf } = await import("../../src/server/default-folder.mjs");
  const { oldLayoutOf: idsLayoutOf } = await import("../../src/migrations/legacy-ids.mjs");
  const read = await scanFolder(tall);
  assert.deepEqual(["q3/doc.html", "long-header/doc.html", "dashboard/report.html", "dashboard/report.json"].map((each) => read.docs.get(each)), ["gallery-legacy", "gallery-legacy", "web-html", "json"], "the scan");
  assert.equal(oldLayoutSource(path.join(tall, "q3", "doc.html")), path.join(tall, "q3"), "the commands: migrate it first");
  assert.equal(oldLayoutSource(path.join(tall, "long-header", "doc.html")), path.join(tall, "long-header"));
  assert.equal(oldLayoutSource(path.join(tall, "dashboard", "report.html")), null, "a plain page");
  assert.deepEqual((await folderDocuments(tall)).map((each) => each.slug), ["long-header", "q3"], "the migration finds both, no plain page");
  assert.equal((await oldDocumentIn(path.join(tall, "q3"), ["doc.html", "doc.json"]))?.html, "doc.html", "one named alone (discover)");
  assert.equal(await oldDocumentIn(path.join(tall, "dashboard"), ["report.html", "report.json"]), null);
  assert.equal(await folderCount(tall), 2, "the card counts both");
  assert.deepEqual(oldLayoutOf(tall), { workspace: false, documents: 2 }, "the default folder's look");
  assert.deepEqual(idsLayoutOf(tall), { workspace: false, documents: 2 }, "the migration's look at it");
}
// Kept by time and size: the same marks without a read; another time, read again.
const readsBefore = [];
const savedOpen = fs.open;
fs.open = (file, ...rest) => { readsBefore.push(String(file)); return savedOpen(file, ...rest); };
try {
  await marksOf(path.join(project, "竞品分析", "doc.html"));
  assert.deepEqual(readsBefore, [], "kept: not read again");
  await write(path.join(project, "dashboard", "report.html"), OLD_HTML);
  assert.equal(await legacySourceIn(path.join(project, "dashboard"), ["report.html", "report.json"]), "report.html", "written as an old document: read again");
  assert.ok(readsBefore.some((file) => file.endsWith("report.html")) && !readsBefore.some((file) => file.endsWith(".json")), "its .html read again, never the .json");
} finally {
  fs.open = savedOpen;
}
await write(path.join(project, "dashboard", "report.html"), DASHBOARD);
const scanned = await scanFolder(project);
assert.equal(scanned.docs.get("竞品分析/doc.html"), "gallery-legacy", "an old document: one document");
assert.equal(scanned.docs.get("archive/2025/report.html"), "gallery-legacy", "one made before 0.1 too");
assert.ok(!scanned.docs.has("竞品分析/notes-inside.md"), "nothing in it listed apart");
assert.equal(scanned.docs.get("half/doc.html"), "web-html", "a doc.html alone: a plain page");
assert.equal(scanned.docs.get("doc.html"), "web-html", "never the root itself");
assert.equal(scanned.docs.get("dashboard/report.html"), "web-html", "a pair whose .html is a plain page: a plain page (MF-16d)");
assert.equal(scanned.docs.get("dashboard/report.json"), "json", "and its data a data file");
assert.equal(scanned.docs.get("dashboard/notes.md"), "markdown", "what is beside them listed as any");
assert.equal(scanned.docs.get("migrated/doc.html"), "web-html", "a Gallery document named doc.html beside a doc.json: no old document (the .html's format is told as it is opened)");
assert.ok(!scanned.docs.has("long/doc.html") || scanned.docs.get("long/doc.html") === "web-html");
assert.equal(await scanFolder(project, { dir: "dashboard" }).then((read) => read.docs.get("dashboard/report.html")), "web-html", "the folder read alone (the watcher's news): the same");
assert.ok(!scanned.folders.has("竞品分析") && scanned.folders.has("archive") && scanned.folders.has("archive/2025") === false, "its folder no folder row: the document is", [...scanned.folders].join(","));
assert.equal(listedPath("archive/2025/report.html", "gallery-legacy"), "archive/2025", "listed at its folder's path");
assert.equal((await previewFolder(project)).legacy, 2, "the card's preview counts them (no plain page with its data among them)");
const legacyRow = formatById("gallery-legacy");
assert.ok(legacyRow && legacyRow.edit === false && legacyRow.family === "readonly", "its row: read only");
assert.equal(formatOf("doc.html")?.id, "web-html", "never told by an extension");
const legacyCaps = formats.byId("gallery-legacy").capabilities();
assert.ok(typeof legacyCaps.edit === "string" && /migrat/.test(legacyCaps.edit), "its capabilities say why it does not edit: an Agent migrates it", JSON.stringify(legacyCaps));
const webCaps = formats.byId("web-html").capabilities();
assert.ok(webCaps.edit === true && typeof webCaps.source === "string" && /never its markup/.test(webCaps.source), "a plain page: its words and <title> edited on a projection, never its markup (MF-5b; read only before it, 2b: 9.6's 4)", JSON.stringify(webCaps));

// ---------- 3. the export of a Gallery document that is one .html ----------
const folder = path.join(temporary, "reports");
const file = path.join(folder, "分析.html");
const own = (await galleryStarter({ title: "分析", lang: "zh-CN", language: "zh" })).replace("<p></p>", '<p>正文的字。</p>\n    <figure class="doc-image"><img src="assets/dot.png" alt="点"><figcaption>一个点</figcaption></figure>');
await write(file, own);
await write(path.join(folder, "assets", "dot.png"), Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==", "base64"));
const place = makePlace({ fileId: "aaaaaaaaaaaaaaaaaaaaaaaaaa", folderId: null, sourcePath: file, baseDir: folder, resourceRoot: path.join(folder, "assets"), locationRevision: "r" });
const html = await exportGalleryFile({ place, options: { format: "html", content: "everything", paper: "A4", scale: 1 }, info: { title: "分析" }, directory: temporary });
const offline = html.data.toString("utf8");
assert.equal(html.name, "分析.html");
assert.ok(offline.includes("正文的字。") && offline.includes("data:image/png;base64,"), "its words, its picture embedded from the assets/ beside it");
assert.ok(!/<p data-gallery-note/.test(offline) && !offline.includes("Gallery 文档：用 Gallery 打开"), "no hint line, no comment for Agents");
assert.equal(await fs.readFile(file, "utf8"), own, "nothing written of the file");
assert.equal(withoutDocumentLinks('<p>见 <a href="./README.md">说明</a>、<a href="数据/订单.csv?x#y">订单</a>、<a href="https://a.example/b.html">网</a>、<a href="assets/a.pdf">附件</a>、<a href="./b.html" download>下载</a>、<a href="#top">顶</a></p>'), '<p>见 说明、订单、<a href="https://a.example/b.html">网</a>、<a href="assets/a.pdf">附件</a>、<a href="./b.html" download>下载</a>、<a href="#top">顶</a></p>', "an export: a link to another document of the folder its words alone; a web address, a file, a download and an anchor as they are");
const markdown = await exportGalleryFile({ place, options: { format: "markdown", content: "no_files", paper: "A4", scale: 1 }, info: { title: "分析" }, directory: temporary });
assert.ok(markdown.data.toString("utf8").includes("正文的字。") && !markdown.data.toString("utf8").includes("可编辑底稿"), "Markdown too, no hint line");
assert.equal(await fs.readFile(file, "utf8"), own, "still nothing written");
// Its end settled for the offline file alone (render/report-tree.mjs settleDocument, select-end 2026-12-13): one left open in a
// <textarea> or a <template> at its end has the kit's scripts and what the file carries as elements of its page (before, the
// textarea's words, or the template's inert content, which made the export fail), its file as it was.
for (const ending of ["<textarea>草稿", "<template><p>模板", "<svg><g>"]) {
  const openFile = path.join(folder, "open-end.html");
  const text = own.replace(/<p>正文的字。<\/p>[\s\S]*$/, () => `<p>正文的字。</p>\n    <p>最后：${ending}`);
  await write(openFile, text);
  const openPlace = makePlace({ fileId: "bbbbbbbbbbbbbbbbbbbbbbbbbb", folderId: null, sourcePath: openFile, baseDir: folder, resourceRoot: path.join(folder, "assets"), locationRevision: "r" });
  const made = (await exportGalleryFile({ place: openPlace, options: { format: "html", content: "everything", paper: "A4", scale: 1 }, info: { title: "开着" }, directory: temporary })).data.toString("utf8");
  const scripts = [];
  const visit = (node, inert) => {
    if (node.tagName === "script" && (node.attrs ?? []).some(({ name }) => ["data-doc-kit", "data-doc-copy", "data-doc-source"].includes(name))) scripts.push({ node, inert });
    (node.childNodes ?? []).forEach((child) => visit(child, inert));
    if (node.content) visit(node.content, true);
  };
  visit(parseReport(made), false);
  const written = (made.match(/<script\b[^>]*\b(?:data-doc-kit|data-doc-copy|data-doc-source)\b/g) ?? []).length;
  assert.ok(written >= 3 && scripts.length === written && scripts.every(({ node, inert }) => !inert && node.namespaceURI === "http://www.w3.org/1999/xhtml"), `${ending} at its end: the kit's scripts and what the file carries elements of its page (${scripts.length} of ${written})`);
  assert.equal(await fs.readFile(openFile, "utf8"), text, `${ending}: nothing written of the file`);
}

// ---------- 4. files opened by themselves ----------
const data = path.join(temporary, "data");
const states = createDocumentStates({ data });
const registry = createFileRegistry({ data, states, logger: { warn() {}, info() {} } });
await registry.load();
const loose = path.join(temporary, "loose", "散落.html");
await write(loose, starter);
const record = await registry.register({ folderId: null, relativePath: loose, evidence: await evidenceAt(loose), format: "gallery-html" });
await write(path.join(temporary, "loose", "other.html"), "<p>another loose file</p>");
const otherLoose = await registry.register({ folderId: null, relativePath: path.join(temporary, "loose", "other.html"), evidence: await evidenceAt(path.join(temporary, "loose", "other.html")), format: "web-html" });
assert.equal(registry.placeOf(record.fileId).resourceRoot, path.join(temporary, "loose", "assets"), "the smallest scope: itself and the assets/ beside it");
const view = looseRegistry(registry, record.fileId);
// Every call of the registry a folder's runtime makes is the view's too (a method added to the registry and not here failed
// each write of a loose file: 2a's another); what only the registry's owner calls aside.
const OWNERS = ["knowRoot", "close", "flush"];
assert.deepEqual(Object.keys(registry).filter((key) => typeof registry[key] === "function" && !OWNERS.includes(key) && typeof view[key] !== "function"), [], "the loose view answers what the registry does");
assert.deepEqual(view.records(record.fileId).map((each) => [each.fileId, each.relativePath, each.folderId]), [[record.fileId, "散落.html", record.fileId]], "its runtime's folder: that one file at its name");
assert.equal(view.at(record.fileId, "other.html"), null, "another loose file is none of its");
await fs.rename(loose, `${loose}.away`);
const gone = await view.reconcile(record.fileId, new Map(), {});
assert.deepEqual(gone.lost.map((each) => each.fileId), [record.fileId], "gone: missing");
assert.equal(registry.get(otherLoose.fileId).state, "present", "the other loose file untouched by its look");
await fs.rename(`${loose}.away`, loose);
await view.reconcile(record.fileId, new Map([["散落.html", "gallery-html"]]), { statOf: async () => evidenceAt(loose) });
assert.equal(registry.get(record.fileId).state, "present", "back: present again, the same file id");
// Its folder added: the record taken along into the folder's shard (its file id and state the same); a stateless record the
// folder's shard already had at that path (a command read the folder first) gives way.
await fs.mkdir(states.for(record.fileId).history, { recursive: true });
await fs.writeFile(path.join(states.for(record.fileId).history, "kept.html"), "a version");
const addedId = "bbbbbbbbbbbbbbbbbbbbbbbbbq";
const stray = await registry.register({ folderId: addedId, relativePath: "散落.html", evidence: await evidenceAt(loose), format: "web-html" });
const adopted = await adoptLoose(registry, { folderId: addedId, root: path.join(temporary, "loose"), inside: (target) => target.startsWith(path.join(temporary, "loose") + path.sep), states });
assert.ok(adopted.moved.includes(record.fileId) && adopted.moved.includes(otherLoose.fileId), "both loose files of that folder taken along", JSON.stringify(adopted));
assert.equal(registry.at(addedId, "散落.html")?.fileId, record.fileId, "one file, one id: the loose record's");
assert.equal(registry.get(stray.fileId), null, "the folder's stateless record of the same path gave way");
assert.ok(existsSync(path.join(states.for(record.fileId).history, "kept.html")), "its history kept under its id");
assert.deepEqual(looseFiles(registry), [], "none loose any more");
// A path by its real path: a junction on the way resolved (a link to a file: its target, where links can be made).
const real = path.join(temporary, "real-dir");
await write(path.join(real, "页.html"), starter);
const junction = path.join(temporary, "via-junction");
await fs.symlink(real, junction, "junction");
const named = await galleryFileNamed(path.join(junction, "页.html"));
assert.equal(named.file, path.join(await fs.realpath(real), "页.html"), "a junction on its path: the real folder's", JSON.stringify(named));
const madeLink = await fs.symlink(path.join(real, "页.html"), path.join(temporary, "link.html"), "file").then(() => true, () => false);
if (madeLink) assert.equal((await galleryFileNamed(path.join(temporary, "link.html"))).file, path.join(await fs.realpath(real), "页.html"), "a link: its target (a write renamed over it never puts a plain file in its place)");
else console.log("  (no symbolic link made here: Windows asks for the right to make one; the junction above stands for the path's part)");
// A path in another case than the disk's (a disk that tells no case apart): the file's name as its folder lists it (5a-D's review).
await write(path.join(real, "Cased.html"), starter);
if (existsSync(path.join(real, "CASED.HTML"))) {
  const cased = await galleryFileNamed(path.join(real.toUpperCase(), "cased.html"));
  assert.equal(path.basename(cased.file), "Cased.html", `its name as the disk spells it: ${JSON.stringify(cased)}`);
  assert.equal(path.dirname(cased.file), await fs.realpath(real), "its folder's too");
}
assert.ok((await galleryFileNamed(path.join(real, "cased-new.html"), { exists: false })).file, "a file not there yet: as written (gallery new)");
assert.ok((await galleryFileNamed(path.join(temporary, "nowhere", "x.html"))).refused, "no folder there: refused");
assert.ok((await galleryFileNamed(file, { exists: false })).refused, "gallery new never over a file");
assert.ok(isHtmlWord("a/b.html") && isHtmlWord("C.HTM") && !isHtmlWord("--out") && !isHtmlWord("a.md"));
// A page's address (a URL, /generated/…) is never a file; an old Gallery document's doc.html (beside its doc.json, its page a main.doc-page: the old layout, MF-16d)
// is not one unless it declares gallery:format; a doc.html or report.html alone is a plain page's name like any (MF-16c).
assert.ok(!isHtmlWord("/generated/natural.html") && !isHtmlWord("http://127.0.0.1:8080/generated/natural.html"), "a page's address: never a file");
await write(path.join(temporary, "old", "doc.html"), "<!doctype html><html><head><title>旧版</title></head><body><main class=\"doc-page\" data-doc-id=\"old\"><p>旧版</p></main></body></html>");
await write(path.join(temporary, "old", "doc.json"), "{}");
await write(path.join(temporary, "own", "doc.html"), starter);
await write(path.join(temporary, "own", "doc.json"), "{}");
await write(path.join(temporary, "lone", "report.html"), "<!doctype html><title>周报</title><p>普通网页</p>");
await write(path.join(temporary, "lone-doc", "doc.html"), "<!doctype html><main class=\"doc-page\"><p>没有 doc.json</p></main>");
assert.ok(!isHtmlWord(path.join(temporary, "old", "doc.html")) && isHtmlWord(path.join(temporary, "own", "doc.html")) && isHtmlWord(path.join(temporary, "new", "doc.html"), { creating: true }), "doc.html: the old layout's unless it declares gallery:format; gallery new's by its name");
assert.ok(isHtmlWord(path.join(temporary, "lone", "report.html")) && isHtmlWord(path.join(temporary, "lone-doc", "doc.html")), "a report.html or doc.html with no .json beside it, in no old workspace: a file like any (MF-16c)");

// ---------- 5. the commands ----------
const env = { ...process.env, GALLERY_DATA_DIR: path.join(temporary, "cli-data"), GALLERY_NO_BROWSER: "1", GALLERY_NO_SYSTEM_OPEN: "1", GALLERY_DEFAULT_WORKSPACE: path.join(temporary, "cli-home") };
const gallery = (...args) => spawnSync(process.execPath, [path.join(projectRoot, "src", "cli", "bin.mjs"), ...args], { env, encoding: "utf8", timeout: 120_000 });
const before = await fs.readFile(file, "utf8");
const exported = gallery("export", file);
assert.equal(exported.status, 0, exported.stderr + exported.stdout);
const exportedFile = path.join(temporary, "cli-data", "exports", "分析.html");
assert.ok(existsSync(exportedFile) && exported.stdout.includes(`交给用户（离线文件）：${exportedFile}`), "into the data folder's exports/", exported.stdout);
const again = gallery("export", file, "--format", "markdown", "--out", path.join(temporary, "out"));
assert.equal(again.status, 0, again.stderr);
assert.ok(existsSync(path.join(temporary, "out", "分析.zip")) || existsSync(path.join(temporary, "out", "分析.md")), "--out's folder");
const read = gallery("read", file);
assert.equal(read.status, 0, read.stderr);
assert.ok(read.stdout.includes("正文的字。") && !read.stdout.includes("可编辑底稿"), "gallery read: its blocks, no hint line", read.stdout);
assert.equal(await fs.readFile(file, "utf8"), before, "neither wrote the file");
assert.ok(!existsSync(path.join(temporary, "cli-home")), "nothing made in 我的文档's place for them");
// gallery check <file.html>: a file opened by itself (no folder registered in this data folder), nothing written.
const checked = gallery("check", file);
assert.equal(checked.status, 0, checked.stderr + checked.stdout);
assert.ok(checked.stdout.includes("OK   ") && checked.stdout.includes("Checked 1 document: 1 passed"), "a Gallery document passes", checked.stdout);
const linked = path.join(folder, "链接.html");
await write(linked, own.replace("<p>正文的字。</p>", '<p>见 <a href="./分析.html">分析</a> 和 <a href="./没有.md">没有的</a>。</p>'));
const looseCheck = gallery("check", linked);
assert.equal(looseCheck.status, 0, looseCheck.stderr);
assert.ok(looseCheck.stdout.includes(`gallery folder add ${folder}`) && looseCheck.stdout.includes("opened by itself"), "a file opened by itself: its links to other files of its folder, add its folder first", looseCheck.stdout);
assert.ok(!/opens an HTML file/.test(looseCheck.stdout + looseCheck.stderr), "a link to another document is no file an export must hold");
// One never closed, which the parser opens again in each block after it: said once, not once a block (5a-O's re-review).
const spilled = path.join(folder, "延续.html");
await write(spilled, own.replace("<p>正文的字。</p>", '<p>见 <a href="./分析.html">分析</p>\n  <p>二</p>\n  <p>三</p>'));
const spilledCheck = gallery("check", spilled, "--no-look");
const spilledNotes = (spilledCheck.stdout + spilledCheck.stderr).split(/\r?\n/).filter((line) => line.includes('<a href="./分析.html">'));
assert.equal(spilledNotes.length, 1, `a link never closed: one note\n${spilledCheck.stdout}${spilledCheck.stderr}`);
await fs.rm(spilled);
// Its pictures: one beside it but out of its assets/ refused with its folder to add; one of its assets/ that is not there said as
// it is (no folder to add for that).
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64");
await fs.mkdir(path.join(folder, "img"), { recursive: true });
await fs.writeFile(path.join(folder, "img", "x.png"), PNG);
const pictured = path.join(folder, "图.html");
await write(pictured, own.replace("<p>正文的字。</p>", '<p>正文的字。</p>\n  <p><img src="img/x.png" alt="x"></p>\n  <p><img src="assets/none.png" alt="y"></p>'));
const picturedCheck = gallery("check", pictured);
assert.notEqual(picturedCheck.status, 0, "pictures it does not reach: failed");
const lines = (picturedCheck.stdout + picturedCheck.stderr).split(/\r?\n/);
assert.ok(lines.some((line) => line.includes("img/x.png") && line.includes(`gallery folder add ${folder}`)), "beyond its assets/: add its folder first", picturedCheck.stdout + picturedCheck.stderr);
assert.ok(lines.some((line) => line.includes("assets/none.png") && !line.includes("gallery folder add")), "of its assets/, not there: said as it is", picturedCheck.stdout + picturedCheck.stderr);
await fs.rm(pictured);
// Its folder registered (that data folder's registry): a link to a file not there a fix; a gallery:id other than the one Gallery
// last read a note, never a failure.
const cliData = path.join(temporary, "cli-data");
const cliStates = createDocumentStates({ data: cliData });
const { addFolder } = await import("../../src/shared/folders.mjs");
const addedFolder = await addFolder(folder, { file: path.join(cliData, "folders.json") });
const cliRegistry = createFileRegistry({ data: cliData, states: cliStates, rootOf: () => folder, logger: { warn() {}, info() {} } });
await cliRegistry.load();
await cliRegistry.register({ folderId: addedFolder.id.replace(/^fp-/, ""), relativePath: "链接.html", evidence: { ...(await evidenceAt(linked)), nativeId: "11111111-2222-4333-8444-555555555555" }, format: "gallery-html" });
const linkedId = cliRegistry.at(addedFolder.id.replace(/^fp-/, ""), "链接.html")?.fileId;
await cliRegistry.flush?.();
await cliRegistry.close?.();
// What the folder's runtime kept of it by its file id when the reader edited its page (5a-N: the DocumentStateStore's rewrites and
// dropped-annotations in the data folder): the lines the preview wrote of its natural HTML as the kit's markup, a 批注 it deleted.
const { keepRewrite } = await import("../../src/editor/rewrites.mjs");
const { keepDropped } = await import("../../src/editor/dropped-annotations.mjs");
const linkedState = cliStates.for(linkedId);
const keptAt = new Date().toISOString();
await keepRewrite({ folder: linkedState.rewrites, time: keptAt, changes: [{ line: 12, rule: "mark" }] });
await keepDropped({ folder: linkedState.droppedAnnotations, time: keptAt, items: [{ id: "n1", text: "看这里", quote: "正文的字", kind: "text" }] });
const inFolder = gallery("check", linked);
assert.equal(inFolder.status, 0, inFolder.stderr + inFolder.stdout);
const outLines = inFolder.stdout.split(/\r?\n/);
const rewriteLine = outLines.find((line) => line.startsWith(`preview ${path.resolve(linked)}: at `)) ?? "";
assert.ok(/: at \d\d:\d\d, when the reader edited the page, the preview wrote your natural HTML as the kit's markup: line 12 mark$/.test(rewriteLine) && outLines.includes("  those lines are the file's as you had left it"), `gallery check <file>: what the preview wrote of its natural HTML, by its file id
${inFolder.stdout}`);
assert.ok(outLines.some((line) => /^annotations .*: at \d\d:\d\d, Gallery deleted 1 批注 \(annotation\) whose words are gone/.test(line)) && inFolder.stdout.includes(`n1 "看这里" on "正文的字"`), `and the 批注 Gallery deleted
${inFolder.stdout}`);
assert.ok(inFolder.stdout.indexOf("preview ") < inFolder.stdout.indexOf("OK   ") || !inFolder.stdout.includes("OK   "), "said first", inFolder.stdout);
const saidAgain = gallery("check", linked);
assert.ok(!saidAgain.stdout.includes("preview ") && !saidAgain.stdout.includes("Gallery deleted"), "said once", saidAgain.stdout);
assert.ok(/fix .*没有.md.*not there/.test(inFolder.stdout), "a link to a file not there: a fix", inFolder.stdout);
assert.ok(inFolder.stdout.includes("Gallery last read 11111111-2222-4333-8444-555555555555"), "its gallery:id not the one Gallery last read: a note", inFolder.stdout);
// Said by what the record held before the check kept the file (G10's mid 1: the keep's read takes the id the file says now, an
// Agent's rewrite with another UUID being the same file's, docs/folders.md): the next check's record has it, no note again.
assert.ok(!saidAgain.stdout.includes("Gallery last read"), "the note said once", saidAgain.stdout);
// Its id put back as the note says, after a check whose keep took the one written by hand: no note the other way ("put <that one>
// back", the id going to and fro: the review of 2026-12-12), the first of its versions saying the id put back; written by hand
// again, the note again.
const identity = path.join(folder, "身份.html");
const madeIdentity = gallery("new", identity, "身份", "--no-preview");
assert.equal(madeIdentity.status, 0, madeIdentity.stderr + madeIdentity.stdout);
// Kept once as it is (--no-preview's starter is written by the command alone: no record, no version till a command keeps it).
const keptIdentity = gallery("check", identity, "--no-look");
assert.equal(keptIdentity.status, 0, keptIdentity.stderr + keptIdentity.stdout);
const firstId = (await fs.readFile(identity, "utf8")).match(/<meta name="gallery:id" content="([^"]+)"/)?.[1];
assert.ok(firstId, "gallery new gives it a Native ID");
const handId = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const identityWith = async (from, to) => fs.writeFile(identity, (await fs.readFile(identity, "utf8")).split(from).join(to));
await identityWith(firstId, handId);
const changedId = gallery("check", identity, "--no-look");
assert.ok(changedId.stdout.includes(`says ${handId}, but Gallery last read ${firstId}`), `its id changed by hand: the note
${changedId.stdout}${changedId.stderr}`);
await identityWith(handId, firstId);
const putBack = gallery("check", identity, "--no-look");
assert.equal(putBack.status, 0, putBack.stderr + putBack.stdout);
assert.ok(!putBack.stdout.includes("Gallery last read"), `its own id put back as the note said: no note
${putBack.stdout}`);
await identityWith(firstId, handId);
const changedAgain = gallery("check", identity, "--no-look");
assert.ok(changedAgain.stdout.includes(`says ${handId}, but Gallery last read ${firstId}`), `changed by hand again: the note again
${changedAgain.stdout}${changedAgain.stderr}`);
assert.equal(await fs.readFile(file, "utf8"), before, "check wrote nothing");
// A page block whose path is stale but whose document Gallery finds by its data-doc-target (renamed by another program): where
// it is now said, never "take the link off"; one whose document no registered folder has: as any link not there (3e's review).
const MOVED_ID = "3e3e3e3e-1111-4222-8333-444444444444";
await write(path.join(folder, "子", "新名字.html"), await galleryStarter({ title: "新名字", nativeId: MOVED_ID, language: "zh" }));
const stale = path.join(folder, "旧链接.html");
await write(stale, (await galleryStarter({ title: "旧链接", nativeId: "3e3e3e3e-1111-4222-8333-555555555555", language: "zh" })).replace("</header>", `</header>\n<p><a class="doc-link-mention" href="旧名字.html#b1" data-doc-target="${MOVED_ID}"><span class="doc-link-mention-icon"></span>旧名字</a> <a class="doc-link-mention" href="不在.html" data-doc-target="3e3e3e3e-1111-4222-8333-666666666666"><span class="doc-link-mention-icon"></span>不在</a> <a class="doc-link-mention" href="子\\新名字.html" data-doc-target="${MOVED_ID}"><span class="doc-link-mention-icon"></span>反斜杠</a></p>`));
const staleCheck = gallery("check", stale, "--no-look");
assert.ok(/fix .*旧名字\.html.*Gallery still finds the document .* at 子\/新名字\.html now: write href="子\/新名字\.html#b1"/.test(staleCheck.stdout) && !/旧名字\.html.*take the link off/.test(staleCheck.stdout), "found by its Native ID: its new path said", staleCheck.stdout);
assert.ok(/fix .*不在\.html.*take the link off/.test(staleCheck.stdout), "none has its Native ID: as before", staleCheck.stdout);
assert.ok(/fix .*writes a backslash between its path's parts: write "\/" \(子\/新名字\.html\), as a page block takes it/.test(staleCheck.stdout), "a backslash: \"/\" asked for", staleCheck.stdout);
const plainCheck = gallery("check", path.join(folder, "missing-dir", "x.html"));
assert.notEqual(plainCheck.status, 0, "no such file: fails");
const plain = path.join(folder, "plain.html");
await write(plain, "<!doctype html><title>x</title><p>plain</p>");
assert.notEqual(gallery("export", plain).status, 0, "a plain page: no export (it is the file a reader opens)");
// gallery check of a plain page (MF-16c): no check, no failure: a skip line in the system's language, exit 0; one that declares
// gallery:format with no main.doc-page fails, saying what (G10's Agents took the plain page's FAIL for their own).
const checkIn = (language, ...args) => spawnSync(process.execPath, [path.join(projectRoot, "src", "cli", "bin.mjs"), "check", ...args], { env: { ...env, GALLERY_LANGUAGE: language }, encoding: "utf8", timeout: 120_000 });
const plainZh = checkIn("zh", plain, "--no-look");
assert.equal(plainZh.status, 0, plainZh.stdout + plainZh.stderr);
assert.match(plainZh.stdout, /^skip .*plain\.html: 普通网页：Gallery 照原样显示它，不检查它的写法；它不用改成 Gallery 文档$/m, plainZh.stdout);
assert.match(plainZh.stdout, /^Checked 1 document: 0 passed, 0 failed, 1 with no check \(the skip line says why\)\.$/m, plainZh.stdout);
assert.ok(!/FAIL/.test(plainZh.stdout + plainZh.stderr), plainZh.stderr);
const plainEn = checkIn("en", plain, "--no-look");
assert.equal(plainEn.status, 0, plainEn.stderr);
assert.match(plainEn.stdout, /^skip .*plain\.html: a plain web page: Gallery shows it as it is and does not check how it is written; it need not become a Gallery document$/m, plainEn.stdout);
const declared = path.join(folder, "declared.html");
await write(declared, '<!doctype html><html><head><meta name="gallery:format" content="1"><title>x</title></head><body><p>no main</p></body></html>');
const declaredCheck = checkIn("zh", declared, plain, "--no-look");
assert.equal(declaredCheck.status, 1, declaredCheck.stdout);
assert.ok(declaredCheck.stderr.includes("declares a Gallery document (<meta name=\"gallery:format\">) but its <body> has no <main class=\"doc-page\">"), declaredCheck.stderr);
assert.match(declaredCheck.stdout, /^Checked 2 documents: 0 passed, 1 failed, 1 with no check/m, declaredCheck.stdout);

await fs.rm(temporary, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
console.log("Checked a Gallery document that is one .html (2b): its hint line (in the starter, off a view and an export, blanked for gallery read), old Gallery documents in a folder told by their names and read only, its export (offline HTML, Markdown) writing nothing of it, files opened by themselves (the loose view, the smallest scope, a folder added taking them along, real paths), its links to other documents kept as words in an export, and gallery export, read and check of its path (a page block's stale path said where Gallery finds its document now, a backslash asked to be \"/\").");
