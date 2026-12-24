import { removedAtExit } from "./workspace-env.mjs"; // (its temporary folder taken away however the test ends, but killed)
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { JSDOM } from "jsdom";
import { parse as parseDocument } from "parse5";
import { createCommits } from "../../src/editor/page/commit.mjs";
import { captureLayout, prepareBlock } from "../../src/editor/page/core.mjs";
import { instrument } from "../../src/editor/source.mjs";
import { FORMAT_VERSION, declaredFormat, headOf, headSplices, hinted, identityProblem, lookValue, parseLook, verdict, withSplices } from "../../src/formats/gallery-html/index.mjs";
import { formatOf, formats, galleryInterpretation } from "../../src/formats/registry.mjs";
import { createFolderRuntime } from "../../src/server/folder-runtime.mjs";
import { chromeReading } from "../../src/render/report-tree.mjs";
import { createHtmlDetection } from "../../src/server/html-detect.mjs";
import { galleryStarter } from "../../src/server/gallery-starter.mjs";
import { createDocumentStates } from "../../src/server/document-states.mjs";
import { FILES } from "../../src/editor/components/files.mjs";
import { withRefs } from "../../src/shared/document-refs.mjs";
import { cellPictureProblem } from "../../src/editor/source/blocks.mjs";
import { placeRefs } from "../../src/core/resources.mjs";
import { makePlace } from "../../src/core/documents/place.mjs";
import { mediaUrl } from "../../src/shared/media.mjs";
import { isNativeId } from "../../src/core/ids.mjs";
import { checkWord, galleryQuickFailures, repairMetadata } from "../../src/server/gallery-checks.mjs";
import { globalLookFile, writeGlobalLook } from "../../src/shared/workspace-look.mjs";

// A Gallery document that is one .html of a local folder (2a;
// docs/folders.md "Gallery HTML"):
//   1. what it says of itself (src/formats/gallery-html/): its declaration, its Native ID (the head's over main's), its
//      description and author's look, the splices that write them, each one place of the text; the registry's row (never by
//      its name alone: a plain page's until it is looked at) and its interpretation;
//   2. its lazy detection (src/server/html-detect.mjs): a hint of 8 KB, sure at its opening, stale at a watcher's news;
//   3. in a folder's runtime: opened (detected, nothing written), its page the editor's (its file id on main: data-doc-file;
//      one with no Native ID at all with the reader's display settings, kit ui.js, which tell its page ready: 5a-K),
//      a commit through the real page written back in place (the rest of the file byte for byte), its Native ID stamped then
//      and main's data-doc-id made the head's; read, searched and opened again write nothing; its history the DocumentStateStore's;
//      a file that lost its declaration refuses the commit of a page opened on it as a Gallery document; its icon written into
//      its header; its author's look under the reader's, 保存为文档版式 writing it into its head; its 批注 in documents/<file id>/;
//      its references by its place's rule (a path from it, ../figures/x.png: shown by the media routes, edited and written as
//      written, the commit's checks holding the folder's root, src/editor/refs.mjs), the old layout's as before;
//      a new Gallery document of the folder;
//   4. G2: two data folders open the same file: its Native ID never written over; a copy made outside keeps its own state.

const temporary = removedAtExit(await fs.mkdtemp(path.join(os.tmpdir(), "gallery-html-")));
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");

// ---------- 1. what it says of itself ----------
const HAND = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="gallery:format" content="1">
<title>手写的文档</title>
</head>
<body>
<main class="doc-page" data-doc-id="hand">
  <header class="doc-header"><h1 class="doc-title">手写的文档</h1></header>
  <p>第一段，Agent 写的。</p>
  <section>
    <h2>一节</h2>
    <p>节里的一段。</p>
    <ul><li>甲</li><li>乙</li></ul>
  </section>
  <p>最后一段。</p>
</main>
</body>
</html>
`;
{
  assert.deepEqual(declaredFormat(HAND), { declared: true, version: 1 });
  assert.equal(FORMAT_VERSION, 1);
  assert.deepEqual(verdict(HAND), { gallery: true, version: 1 });
  assert.equal(verdict(HAND.replace('<meta name="gallery:format" content="1">\n', "")).reason, "undeclared");
  assert.equal(verdict(HAND.replace('content="1"', 'content="9"')).reason, "version", "a newer format: a plain page");
  assert.equal(verdict(HAND.replace('class="doc-page"', 'class="page"')).reason, "structure");
  assert.equal(verdict(HAND.replace('<meta name="gallery:format" content="1">', '<!-- <meta name="gallery:format" content="1"> -->')).reason, "undeclared", "a meta in a comment is none");
  assert.ok(hinted(HAND) && !hinted(HAND.replace("gallery:format", "x")));
  // An export keeps its source's gallery:format but carries doc-export-source: a page for readers, never an editable source.
  const exported = HAND.replace("<head>", `<head>\n<meta name="doc-export-source" content="sha256:0">`);
  assert.ok(exported !== HAND && !hinted(exported), "an export: not hinted a Gallery document");
  assert.equal(verdict(exported).gallery, false);
  assert.equal(verdict(exported).reason, "export", "an export: read as a plain page");
  assert.equal(headOf(HAND).nativeId, null, "a hand-written file: no Native ID yet");
  const id = "5b0a7c1e-3d2f-4a6b-9c8d-1e2f3a4b5c6d";
  const stamped = withSplices(HAND, headSplices(HAND, { nativeId: id, syncMain: true }));
  assert.equal(headOf(stamped).nativeId, id);
  assert.ok(stamped.includes(`<meta charset="utf-8">\n<meta name="gallery:id" content="${id}">\n<meta name="gallery:format" content="1">`), "a line after the charset (near the head's top: the recheck's low 5)");
  assert.ok(stamped.includes(`data-doc-id="${id}"`) && !stamped.includes('data-doc-id="hand"'));
  assert.equal(stamped.replace(`\n<meta name="gallery:id" content="${id}">`, "").replace(`data-doc-id="${id}"`, 'data-doc-id="hand"'), HAND, "nothing else of the file changed");
  assert.deepEqual(headSplices(stamped, { nativeId: id, syncMain: true }), [], "nothing for what is so already");
  assert.equal(identityProblem(stamped), null);
  assert.match(identityProblem(stamped.replace(`data-doc-id="${id}"`, 'data-doc-id="other"')).problem, /is not its <meta name="gallery:id">/, "main's id another than the head's: gallery check says it");
  // Description and look: a meta's content where it is, else a line after the charset; the file's line endings.
  const described = withSplices(stamped, headSplices(stamped, { description: "季度复盘 & 结论", look: { font: "serif", size: "default", width: "wide" } }));
  assert.equal(headOf(described).description, "季度复盘 & 结论");
  assert.deepEqual(headOf(described).look, { font: "serif", width: "wide" });
  assert.equal(lookValue({ font: "serif", size: "default" }), "font=serif");
  assert.deepEqual(parseLook("font=serif; size = large ;junk"), { font: "serif", size: "large" });
  assert.deepEqual(parseLook("size=17;width=wide;font=a-b"), { size: "17", width: "wide" }, "字体大小 by its px (2026-12-17), letters and figures alone");
  const crlf = HAND.replace(/\n/g, "\r\n");
  assert.ok(withSplices(crlf, headSplices(crlf, { nativeId: id })).includes(`<meta charset="utf-8">\r\n<meta name="gallery:id"`), "CRLF kept");
  // The registry: an .html a plain page by its name; the row's interpretation the declaration's version.
  assert.equal(formatOf("x.html").id, "web-html");
  assert.equal(formats.byId("gallery-html").row.engine, "html");
  assert.equal(galleryInterpretation(HAND), "gallery-html:1");
  assert.equal(galleryInterpretation(HAND.replace("gallery:format", "x")), null);
  // The starter of a new one: its head, a fresh Native ID on both, a verdict of Gallery HTML.
  const starter = await galleryStarter({ title: "新文档", lang: "zh-CN" });
  assert.ok(verdict(starter).gallery && isNativeId(headOf(starter).nativeId) && identityProblem(starter) === null && headOf(starter).title === "新文档", starter);
  assert.notEqual(headOf(await galleryStarter()).nativeId, headOf(starter).nativeId, "each its own Native ID");
}

// ---------- 2. lazy detection ----------
{
  const folder = path.join(temporary, "detect");
  await fs.mkdir(folder, { recursive: true });
  const file = path.join(folder, "a.html");
  await fs.writeFile(file, HAND);
  const detection = createHtmlDetection({ cache: path.join(temporary, "cache-a") });
  assert.equal(detection.formatOf("id1"), null);
  assert.deepEqual(await detection.detect("id1", file), { format: "gallery-html", sure: true, version: 1 });
  const stat = await fs.stat(file);
  assert.ok(detection.sure("id1", stat));
  detection.stale("id1");
  assert.equal(detection.formatOf("id1"), "gallery-html", "stale: kept as a hint");
  assert.equal(detection.sure("id1", stat), false);
  await fs.writeFile(file, "<!doctype html><title>plain</title><p>a page</p>");
  assert.equal((await detection.detect("id1", file)).format, "web-html", "opened again: a plain page now");
  await detection.flush();
  const again = createHtmlDetection({ cache: path.join(temporary, "cache-a") });
  await again.ready();
  assert.equal(again.formatOf("id1"), "web-html", "kept in the cache");
}

// ---------- 3. in a folder's runtime ----------
const root = path.join(temporary, "project");
await fs.mkdir(path.join(root, "journal"), { recursive: true });
await fs.writeFile(path.join(root, "journal", "report.html"), HAND);
const missing = HAND.replace("<title>手写的文档</title>", '<!-- <h1 class="doc-title">旧标题</h1><title>旧标题</title><meta name="viewport"> -->')
  .replace('class="doc-title">手写的文档</h1>', "class='doc-title'>A &amp; B</h1>").replaceAll("\n", "\r\n");
const unsafe = HAND.replace("第一段", "__REPORT_TITLE__");
const brokenScript = HAND.replace("</body>", "<script>missingReportFunction();</script>\n</body>");
const brokenChart = HAND.replace("</main>", '<figure class="doc-figure"><h3>图</h3><div data-doc-chart="dots"><script type="application/json">[]</script></div></figure>\n</main>');
await fs.writeFile(path.join(root, "repair.html"), missing);
await fs.writeFile(path.join(root, "manual.html"), unsafe);
await fs.writeFile(path.join(root, "script.html"), brokenScript);
await fs.writeFile(path.join(root, "chart.html"), brokenChart);
await fs.writeFile(path.join(root, "plain.html"), "<!doctype html><html><head><title>普通网页</title></head><body><p>不是 Gallery 文档。</p></body></html>\n");
// An Agent's Gallery document written with no Native ID at all (neither the head's gallery:id nor main's data-doc-id: 5a-K).
const BARE = HAND.replace(' data-doc-id="hand"', "").replace("手写的文档</title>", "没有 id 的文档</title>");
await fs.writeFile(path.join(root, "bare.html"), BARE);
// One whose table and 多维表格 each keep their own 宽表格 / 宽多维表格 (data-doc-wide): gallery set's page switch takes the one asked away (5a-K).
const WIDE_DOC = HAND.replace("  <p>最后一段。</p>", '  <div class="doc-table-wrap" data-doc-wide="off"><table class="doc-table"><tbody><tr><td>格</td></tr></tbody></table></div>\n  <div class="doc-database" data-doc-wide="off" id="db1"></div>\n  <p>最后一段。</p>');
await fs.writeFile(path.join(root, "wide.html"), WIDE_DOC);
const TOKEN = "c".repeat(32);
const dataA = path.join(temporary, "data-a");
const run = async (data, folderRoot = root, id = "fp-aaaaaaaaaaaaaaaaaaaaaaaaaa") => {
  const runtime = createFolderRuntime({ id, root: folderRoot, state: path.join(data, "folders", id.slice(3)), data, watch: false, token: TOKEN, logger: { warn() {}, info() {} } });
  await runtime.ready;
  const server = http.createServer((request, response) => runtime.handle(request, response, (error) => { response.statusCode = 500; response.end(String(error?.stack ?? error)); }));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const post = (route, body) => fetch(`${origin}${route}`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", "X-Gallery-Token": TOKEN }, body: JSON.stringify(body) }).then(async (response) => ({ status: response.status, body: await response.json() }));
  const idOf = (relative) => runtime.store().list().find((doc) => doc.path === relative)?.id ?? null;
  const page = async (docId) => (await fetch(`${origin}/generated/${docId}.html`)).text();
  return { runtime, server, origin, post, idOf, page, close: async () => { server.close(); await runtime.close(); } };
};
// A page of document `docId` as the engine serves it (in this process: the old layout's tests, src/editor/refs.mjs, as a page told
// none; the server holds the commit to the document's own), changed by `change(document)`, its commit sent through the route.
async function changeAndCommit(at, docId, change) {
  const engine = at.runtime.galleryEdits();
  const report = await engine.read(docId);
  const { html, map } = instrument(report.text);
  engine.opened(report.text);
  const { document } = new JSDOM(html).window;
  const baselines = new Map();
  for (const block of map.blocks) baselines.set(block.id, prepareBlock(document.querySelector(`[data-ge-block="${block.id}"]`), block));
  let layout = captureLayout(document, map);
  const commits = createCommits({ root: document, map, baselines, units: new Map(), boxes: new Map(), getLayout: () => layout, setLayout: (next) => (layout = next) });
  change(document);
  const built = commits.build();
  assert.ok(built, "something to commit");
  return at.post("/__gallery/edit/commit", { slug: docId, opening: map.version, known: report.version, ...built.request });
}

// A page of document `docId` as the engine serves it, a word typed after `words`, its commit sent through the route.
async function typeAndCommit(at, docId, words, typed) {
  const engine = at.runtime.galleryEdits();
  const report = await engine.read(docId);
  const { html, map } = instrument(report.text);
  engine.opened(report.text);
  const { document } = new JSDOM(html).window;
  const baselines = new Map();
  for (const block of map.blocks) baselines.set(block.id, prepareBlock(document.querySelector(`[data-ge-block="${block.id}"]`), block));
  let layout = captureLayout(document, map);
  const commits = createCommits({ root: document, map, baselines, units: new Map(), boxes: new Map(), getLayout: () => layout, setLayout: (next) => (layout = next) });
  const walker = document.createTreeWalker(document.querySelector("main"), 4);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) if (node.data.includes(words)) { node.data = node.data.replace(words, words + typed); break; }
  const built = commits.build();
  assert.ok(built, "something to commit");
  return at.post("/__gallery/edit/commit", { slug: docId, opening: map.version, known: report.version, ...built.request });
}

const A = await run(dataA);
const reportFile = path.join(root, "journal", "report.html");
try {
  const docId = A.idOf("journal/report.html");
  const plainId = A.idOf("plain.html");
  assert.ok(docId && plainId);
  assert.equal(A.runtime.formatOf(docId), "web-html", "listed as a plain page by its name: nothing read");
  // Shown in the list as a Gallery document by its first 8 KB (6.3: a hint, an Agent's new document not opened yet), its record and
  // cache as they were (only an opening's verdict writes them); a plain page as one.
  const tree = async (dir) => (await (await fetch(`${A.origin}/__gallery/folder/tree?dir=${encodeURIComponent(dir)}`)).json()).documents;
  assert.equal((await tree("journal")).find((doc) => doc.id === docId)?.format, "gallery-html", "listed as a Gallery document by its first 8 KB");
  assert.equal((await tree("")).find((doc) => doc.id === plainId)?.format, "web-html", "a plain page listed as one");
  assert.equal(A.runtime.formatOf(docId), "web-html", "its record as it was");
  // Opened: detected for sure, a Gallery document now; its file untouched.
  const shown = await A.page(docId);
  assert.equal(A.runtime.formatOf(docId), "gallery-html");
  assert.equal(A.runtime.formatOf(plainId), "web-html");
  assert.equal(await fs.readFile(reportFile, "utf8"), HAND, "opening writes nothing");
  assert.ok(shown.includes(`data-doc-file="${docId}"`) && shown.includes('id="doc-edit-map"'), "the editor's page, its file id on main");
  assert.ok(!(await fs.readFile(reportFile, "utf8")).includes("data-doc-file"), "never in the file");
  const plain = await A.page(plainId);
  assert.ok(!plain.includes('id="doc-edit-map"'), "a plain page is no editor's page");
  // The fast checks that fail, a note at the bottom of its page (5a-T, render/preview-checks.mjs: as a workspace's document's page had
  // it), found as gallery check <file> finds them (src/server/gallery-checks.mjs: this one has no viewport line), named by the command
  // with the file's path; a plain page has none.
  const panel = /<details class="doc-checks" data-doc-dev data-failures="(\d+)"[^>]*>[\s\S]*?<\/details>/.exec(shown);
  assert.ok(panel && panel[1] === "1" && panel[0].includes("<li>missing viewport metadata</li>"), panel?.[0].slice(0, 400) ?? "no note on the page");
  assert.equal(/data-all="([^"]*)"/.exec(panel[0])?.[1].replaceAll("&quot;", '"'), checkWord(reportFile), "its command names the file by its path");
  assert.ok(!plain.includes('class="doc-checks"'), "a plain page has no note");
  {
    const place = makePlace({ fileId: docId, folderId: "fp-aaaaaaaaaaaaaaaaaaaaaaaaaa", sourcePath: reportFile, baseDir: path.dirname(reportFile), resourceRoot: root, locationRevision: "1" });
    const opts = { slug: docId, file: reportFile, place };
    const valid = HAND.replace("<title>", '<meta content="width=device-width" name="Viewport"><title lang="zh">');
    assert.deepEqual(galleryQuickFailures(valid, opts), [], "head attributes and their order are immaterial");
    assert.equal(repairMetadata(valid, opts), null);
    assert.deepEqual(galleryQuickFailures(valid.replaceAll("手写的文档", ""), opts), [], "an untitled draft is valid");
    const templated = HAND.replace("<title>手写的文档</title>", '<template><title>example</title><meta name="viewport"></template>');
    const findings = galleryQuickFailures(templated, opts);
    assert.ok(findings.includes("missing viewport metadata") && findings.includes("missing document title"));
    for (const text of [brokenScript, brokenChart]) {
      assert.deepEqual(galleryQuickFailures(text, opts), ["missing viewport metadata"], "the preview alone cannot see this failure");
    }
    const script = HAND.replace("</body>", '<script>document.querySelector("main").getAttribute("class");</script>\n</body>');
    assert.ok(repairMetadata(script, opts)?.file.includes('name="viewport"'), "a type-only note does not block safe repair");
  }
  {
    const repair = (slug, base) => A.post("/__gallery/workspace/check-repair", { slug, base });
    const baseOf = async slug => /data-check-actions="([a-f0-9]{16})"/.exec(await A.page(slug))[1];
    const id = A.idOf("repair.html");
    const read = () => fs.readFile(path.join(root, "repair.html"), "utf8");
    const base = await baseOf(id);
    assert.equal((await repair(plainId, base)).status, 400);
    assert.equal((await repair(id)).status, 400);
    assert.equal((await repair(id, "0".repeat(16))).status, 409);
    assert.equal(await read(), missing, "no change on stale checks");
    const done = await repair(id, base);
    assert.equal(done.status, 200, JSON.stringify(done.body));
    const fixed = missing.replace('<meta charset="utf-8">', '$&\r\n<meta name="viewport" content="width=device-width, initial-scale=1">\r\n<title>A &amp; B</title>');
    assert.equal(await read(), fixed, "only the missing fields, no reformat");
    assert.equal((await repair(id, base)).status, 409);
    assert.equal((await repair(id, await baseOf(id))).status, 409, "never write again or report false success");
    assert.equal(await read(), fixed);
    for (const [name, text] of [["manual.html", unsafe], ["script.html", brokenScript], ["chart.html", brokenChart]]) {
      const other = A.idOf(name);
      assert.equal((await repair(other, await baseOf(other))).status, 409, `no partial repair of ${name}`);
      assert.equal(await fs.readFile(path.join(root, name), "utf8"), text, `${name} unchanged`);
    }
  }
  // One with no Native ID at all (5a-K): its page the editor's with the reader's display settings (kit ui.js), which tell it
  // ready (data-doc-ready: the editor and the workbench wait for it), as one with its Native ID; its file untouched by the opening
  // (6.1: its Native ID given at its first real edit, never at an opening).
  const uiTag = /<script src="[^"]*\/kit\/ui\.js[^"]*" data-doc-kit="ui"/;
  const bareId = A.idOf("bare.html");
  const bare = await A.page(bareId);
  assert.ok(bare.includes(`data-doc-file="${bareId}"`) && bare.includes('id="doc-edit-map"'), "a Gallery document with no Native ID: the editor's page");
  assert.ok(uiTag.test(bare), "and the reader's display settings (ui.js), which tell its page ready");
  assert.ok(uiTag.test(shown), "as one with a data-doc-id has them");
  assert.equal(await fs.readFile(path.join(root, "bare.html"), "utf8"), BARE, "opening it writes nothing (no Native ID given)");
  // gallery set --wide-tables (POST /__gallery/folder/set with a look of tables): the author's look in its head and every table's
  // own word taken away in the same write, said (`freed`); the 多维表格's own kept (5a-K: as an old workspace's gallery set).
  const wideId = A.idOf("wide.html");
  await A.page(wideId);
  const wideSet = await A.post("/__gallery/folder/set", { slug: wideId, look: { tables: "wide" } });
  assert.equal(wideSet.status, 200, JSON.stringify(wideSet.body));
  assert.equal(wideSet.body.freed, 1, JSON.stringify(wideSet.body));
  const wideAfter = await fs.readFile(path.join(root, "wide.html"), "utf8");
  assert.ok(wideAfter.includes('<div class="doc-table-wrap"><table class="doc-table">') && wideAfter.includes('<div class="doc-database" data-doc-wide="off" id="db1">'), "the table's own word gone, the 多维表格's kept");
  assert.deepEqual(headOf(wideAfter).look, { tables: "wide" }, "the author's look in its head");
  const wideAgain = await A.post("/__gallery/folder/set", { slug: wideId, look: { databases: "default" } });
  assert.equal(wideAgain.body.freed, 1, "宽多维表格: the 多维表格's own taken away");
  assert.ok(!(await fs.readFile(path.join(root, "wide.html"), "utf8")).includes("data-doc-wide"), "none left");
  // An Agent's own word written meanwhile (a write under review: the review's baseline takes the same change, after the file's
  // is written, and said 0 of its own over the count of the file's: the wide-blocks scenario wideFollowsPage found it).
  const agentWide = (await fs.readFile(path.join(root, "wide.html"), "utf8")).replace('<div class="doc-table-wrap">', '<div class="doc-table-wrap" data-doc-wide="on">');
  assert.notEqual(agentWide, await fs.readFile(path.join(root, "wide.html"), "utf8"));
  await fs.writeFile(path.join(root, "wide.html"), agentWide);
  await A.page(wideId);
  const wideAgent = await A.post("/__gallery/folder/set", { slug: wideId, look: { tables: "default" }, agent: true });
  assert.equal(wideAgent.status, 200, JSON.stringify(wideAgent.body));
  assert.equal(wideAgent.body.freed, 1, "the count of the file's own words, not the review baseline's: " + JSON.stringify(wideAgent.body));
  assert.ok(!(await fs.readFile(path.join(root, "wide.html"), "utf8")).includes("data-doc-wide"), "the Agent's own word taken away too");
  // Read and searched: nothing written.
  await A.runtime.galleryEdits().read(docId);
  await A.runtime.search("节里");
  assert.equal(await fs.readFile(reportFile, "utf8"), HAND, "reading and searching write nothing");
  // A commit through the real page: in place, the Native ID stamped, data-doc-id the head's.
  const typed = await typeAndCommit(A, docId, "节里的一段", "（改）");
  assert.equal(typed.status, 200, JSON.stringify(typed.body));
  assert.ok(typed.body.ok && typed.body.wrote, JSON.stringify(typed.body));
  const after = await fs.readFile(reportFile, "utf8");
  assert.equal(typed.body.version, (await A.runtime.galleryEdits().read(docId)).version, "the receipt's version the file's as its pages see it (the stamped head with it)");
  const nativeId = headOf(after).nativeId;
  assert.ok(isNativeId(nativeId), "its Native ID given at its first real edit");
  assert.ok(after.includes(`data-doc-id="${nativeId}"`), "main's data-doc-id the head's");
  assert.ok(/<p data-block-id="[a-z0-9]{8}">节里的一段（改）。<\/p>/.test(after));
  assert.ok(after.includes("  <section>\n    <h2>一节</h2>") || after.includes('<section class="doc-section"'), after);
  assert.ok(after.includes("  <p>第一段，Agent 写的。</p>") && after.includes("<ul><li>甲</li><li>乙</li></ul>") && after.includes("  <p>最后一段。</p>"), "what the commit did not touch, byte for byte");
  assert.equal(identityProblem(after), null);
  // Its history: the file before and after, in documents/<file id>/history.
  await A.runtime.galleryEdits().stored();
  const states = createDocumentStates({ data: dataA });
  const history = (await fs.readdir(states.for(docId).history).catch(() => [])).filter((name) => name.endsWith(".html"));
  assert.ok(history.length >= 2, `its history kept by its file id (${history.length})`);
  // A second commit: the Native ID never written again.
  const second = await typeAndCommit(A, docId, "最后一段", "（再改）");
  assert.ok(second.body.ok && second.body.wrote, JSON.stringify(second.body));
  assert.equal(headOf(await fs.readFile(reportFile, "utf8")).nativeId, nativeId, "the same Native ID");
  // The declaration gone (an Agent made it a plain page): a page opened on it as a Gallery document refused.
  const withoutDeclaration = (await fs.readFile(reportFile, "utf8")).replace('<meta name="gallery:format" content="1">\n', "");
  const engine = A.runtime.galleryEdits();
  const report = await engine.read(docId);
  await fs.writeFile(reportFile, withoutDeclaration);
  const { map } = instrument(report.text);
  engine.opened(report.text);
  const refused = await A.post("/__gallery/edit/commit", { slug: docId, opening: map.version, texts: [] });
  assert.equal(refused.body.reason, "format", JSON.stringify(refused.body));
  assert.equal(await fs.readFile(reportFile, "utf8"), withoutDeclaration, "nothing written");
  await A.page(docId);
  assert.equal(A.runtime.formatOf(docId), "web-html", "opened again: a plain page now");
  // Declared again: a Gallery document again.
  await fs.writeFile(reportFile, after);
  await A.page(docId);
  assert.equal(A.runtime.formatOf(docId), "gallery-html");
  // Its icon: written into its header, the reader's version of the file.
  const iconed = await A.post("/__gallery/workspace/icon", { slug: docId, icon: "🎯" });
  assert.equal(iconed.status, 200, JSON.stringify(iconed.body));
  assert.ok((await fs.readFile(reportFile, "utf8")).includes('<div class="doc-icon">🎯</div>'), "the icon in its header");
  // Its look: the reader's own (meta.json) over its author's (gallery:look); 保存为文档版式 writes it into its head.
  const looked = await A.post("/__gallery/workspace/look", { slug: docId, field: "font", value: "serif" });
  assert.equal(looked.body.report.look.font, "serif");
  assert.equal(headOf(await fs.readFile(reportFile, "utf8")).look.font, undefined, "the reader's look never in the file");
  const saved = await A.post("/__gallery/workspace/look-save", { slug: docId });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.deepEqual(headOf(await fs.readFile(reportFile, "utf8")).look, { font: "serif" }, "the author's look in its head");
  assert.equal(JSON.parse(await fs.readFile(states.for(docId).meta, "utf8").catch(() => "{}")).look, undefined, "the reader's own taken away");
  assert.equal(saved.body.report.look.font, "serif", "shown as its author's");
  // 保存为文档版式 keeps a choice that is the default (5a-Z2, as gallery set's: 5a-Z). The look every document shows (appearance.json's)
  // is large here, the reader chose 默认 for the size and saved: size=default written into the head, the page not large again (the
  // default was taken out of the file once, and the look every document shows showed through); the file's own default stays through
  // a later save (its author's, `size=default`, merged with the reader's font); a choice neither made is written by neither.
  const looksFile = path.join(root, "journal", "looks.html");
  await fs.writeFile(looksFile, HAND);
  await A.runtime.refresh();
  const looksId = A.idOf("journal/looks.html");
  await A.page(looksId);
  assert.equal(A.runtime.formatOf(looksId), "gallery-html");
  const htmlTag = (html) => /<html\b[^>]*>/.exec(html)?.[0] ?? "";
  const exportedHtml = async () => {
    const response = await fetch(`${A.origin}/__gallery/transfer/export`, { method: "POST", headers: { Origin: A.origin, "Content-Type": "application/json", "X-Gallery-Token": TOKEN }, body: JSON.stringify({ slug: looksId, options: { format: "html" } }) });
    assert.equal(response.status, 200, "the export made");
    return Buffer.from(await response.arrayBuffer()).toString("utf8");
  };
  await writeGlobalLook({ size: "large" });
  try {
    assert.match(htmlTag(await A.page(looksId)), /\sdata-doc-size="large"/, "the look every document shows: large");
    const chosen = await A.post("/__gallery/workspace/look", { slug: looksId, field: "size", value: "default" });
    assert.equal(chosen.status, 200, JSON.stringify(chosen.body));
    assert.ok(!/data-doc-size/.test(htmlTag(await A.page(looksId))), "the reader's own 默认: the page not large");
    assert.equal(JSON.parse(await fs.readFile(states.for(looksId).meta, "utf8")).look.size, "default", "kept as a choice of the reader's");
    const keptDefault = await A.post("/__gallery/workspace/look-save", { slug: looksId });
    assert.equal(keptDefault.status, 200, JSON.stringify(keptDefault.body));
    assert.deepEqual(headOf(await fs.readFile(looksFile, "utf8")).look, { size: "default" }, "the reader's default written into its head, the only choice made");
    assert.deepEqual(keptDefault.body.look, { size: "default" }, "and said");
    assert.equal(JSON.parse(await fs.readFile(states.for(looksId).meta, "utf8").catch(() => "{}")).look, undefined, "the reader's own taken away");
    assert.equal(keptDefault.body.report.look.size, undefined, "shown as its author's: the default");
    assert.ok(!/data-doc-size/.test(htmlTag(await A.page(looksId))), "the page not large after the save");
    assert.ok(!/data-doc-size/.test(htmlTag(await exportedHtml())), "nor its export's <html>");
    // A later save of another choice: the file's own default stays.
    assert.equal((await A.post("/__gallery/workspace/look", { slug: looksId, field: "font", value: "serif" })).status, 200);
    const later = await A.post("/__gallery/workspace/look-save", { slug: looksId });
    assert.equal(later.status, 200, JSON.stringify(later.body));
    assert.deepEqual(headOf(await fs.readFile(looksFile, "utf8")).look, { size: "default", font: "serif" }, "the file's own default kept beside the reader's font");
    assert.ok(!/data-doc-size/.test(htmlTag(await A.page(looksId))), "the page still not large");
  } finally {
    await fs.rm(globalLookFile(), { force: true });
  }
  // A picture uploaded on its page: beside it in assets/, named by its content (6.4), referred to as assets/<file>.
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64");
  const uploaded = await A.post("/__gallery/edit/upload", { slug: docId, kind: "image", name: "图.png", data: png.toString("base64") });
  assert.equal(uploaded.status, 200, JSON.stringify(uploaded.body));
  assert.match(uploaded.body.path, /^assets\/image-[0-9a-f]{12}\.png$/);
  assert.ok((await fs.readFile(path.join(root, "journal", uploaded.body.path))).equals(png), "beside the document, in its assets/");
  const shownUpload = await fetch(`${A.origin}${mediaUrl("asset", docId, uploaded.body.path)}`);
  assert.ok(shownUpload.status === 200 && Buffer.from(await shownUpload.arrayBuffer()).equals(png), "shown where its page asks for it (the media route, by its place)");
  const filed = await A.post("/__gallery/edit/upload", { slug: docId, kind: "file", name: "数据.csv", data: Buffer.from("a,b\n1,2\n").toString("base64") });
  assert.ok(filed.status === 200 && /^assets\/file-[0-9a-f]{12}\.csv$/.test(filed.body.path) && filed.body.name === "数据.csv", JSON.stringify(filed.body));
  // Moved into another folder of it (the sidebar's drag): its static relative references written for where it goes, each one
  // attribute's value (./folder-relink.mjs relinkHtml), a link of another document to it too; its Native ID and file id along.
  await fs.mkdir(path.join(root, "figures"), { recursive: true });
  await fs.writeFile(path.join(root, "figures", "x.png"), png);
  await fs.mkdir(path.join(root, "deep", "sub"), { recursive: true });
  await fs.writeFile(path.join(root, "deep", "sub", "keep.md"), "# 留着\n");
  const FIG = HAND.replace("<p>最后一段。</p>", '<p>最后一段。</p>\n  <figure><img src="../figures/x.png" alt="图"><figcaption>图</figcaption></figure>');
  await fs.writeFile(path.join(root, "journal", "fig.html"), FIG);
  await fs.writeFile(path.join(root, "journal", "index.html"), HAND.replace("<p>第一段，Agent 写的。</p>", '<p>见<a href="fig.html">图</a>。</p>'));
  await A.runtime.refresh();
  const figId = A.idOf("journal/fig.html");
  const indexId = A.idOf("journal/index.html");
  await A.page(figId);
  await A.page(indexId);
  assert.equal(A.runtime.formatOf(figId), "gallery-html");
  const moved = await A.post("/__gallery/folder/move", { slug: figId, to: "deep/sub", links: "update" });
  assert.equal(moved.status, 200, JSON.stringify(moved.body));
  assert.equal(A.idOf("deep/sub/fig.html"), figId, "its file id along");
  const movedText = await fs.readFile(path.join(root, "deep", "sub", "fig.html"), "utf8");
  assert.ok(movedText.includes('<img src="../../figures/x.png" alt="图">'), "its picture's reference written for where it is now");
  assert.equal(movedText.replace('src="../../figures/x.png"', 'src="../figures/x.png"'), FIG, "nothing else of it changed");
  assert.ok((await fs.readFile(path.join(root, "journal", "index.html"), "utf8")).includes('<a href="../deep/sub/fig.html">图</a>'), "a link to it from another document written too");
  // Its references by its place's rule (2a, 6.4; src/editor/refs.mjs, src/core/resources.mjs placeRefs): a picture, a file and a
  // cell's picture of the folder named by a path from the document, shown where the media routes serve them (the relative
  // rule's address, the reference as written in data-ge-*), its edit map saying the rule; edited and written back with the
  // reference as written; one leaving the folder's root refused by the commit's check, as the media route refuses it.
  const PICS = HAND.replace("<p>最后一段。</p>", [
    "<p>最后一段。</p>",
    '  <figure class="doc-image"><img src="../figures/x.png" alt="上一层"><figcaption>上一层的图</figcaption></figure>',
    '  <figure class="doc-file"><a class="doc-file-link" href="../figures/x.png" download>x.png</a><figcaption></figcaption></figure>',
    '  <div class="doc-table-wrap"><table class="doc-table"><tbody><tr><td>甲 <img src="../figures/x.png" alt="小"></td><td>乙</td></tr></tbody></table></div>',
  ].join("\n"));
  await fs.writeFile(path.join(root, "journal", "pics.html"), PICS);
  await A.runtime.refresh();
  const picsId = A.idOf("journal/pics.html");
  const picsPage = await A.page(picsId);
  const shownSrc = /<img src="([^"]*)" data-ge-src="\.\.\/figures\/x\.png" alt="上一层"/.exec(picsPage)?.[1] ?? null;
  assert.ok(shownSrc && shownSrc.includes(`/__gallery/edit/asset/${picsId}?src=..%2Ffigures%2Fx.png`), `a picture of a path from the document shown by the media route: ${shownSrc}`);
  assert.ok(/<a class="doc-file-link" href="[^"]*\/__gallery\/edit\/file\/[a-z2-7]+\?src=\.\.%2Ffigures%2Fx\.png[^"]*" data-ge-href="\.\.\/figures\/x\.png"/.test(picsPage), "a file block's link too");
  const served = await fetch(`${A.origin}${shownSrc.replace(/^\/~fp-[a-z]+/, "").replace(/&amp;/g, "&")}`);
  assert.equal(served.status, 200, "served by the folder's media route");
  assert.ok((await fetch(`${A.origin}/__gallery/edit/asset/${picsId}?src=..%2F..%2Foutside.png`)).status === 404, "a path out of the root: none");
  const picsMap = JSON.parse(/id="doc-edit-map"[^>]*>([^<]*)</.exec(picsPage)[1]);
  assert.equal(picsMap.rule, "relative", "its edit map says its rule");
  assert.ok(!/<td[^>]*data-ge-lock="picture"/.test(picsPage), "a cell's picture of the folder: the cell not locked");
  // Its picture's width changed: written back with the reference as written.
  const widened = await changeAndCommit(A, picsId, (document) => document.querySelector("figure.doc-image").style.setProperty("--doc-span", "0.5"));
  assert.ok(widened.body.ok && widened.body.wrote, JSON.stringify(widened.body));
  const widenedText = await fs.readFile(path.join(root, "journal", "pics.html"), "utf8");
  assert.ok(/<figure class="doc-image"[^>]* style="--doc-span: 0\.5">\s*<img src="\.\.\/figures\/x\.png" alt="上一层">/.test(widenedText), widenedText);
  // The checks a new or rewritten block's references go through, by the document's place (the server's: its root held): a path
  // from the document in the folder's root and the upload's assets/<file> taken, one leaving the root or of a web address not; a
  // workspace's document (no place told: the old layout's) as before, a file of assets/ alone.
  const picsPlace = makePlace({ fileId: picsId, folderId: "fp-aaaaaaaaaaaaaaaaaaaaaaaaaa", sourcePath: path.join(root, "journal", "pics.html"), baseDir: path.join(root, "journal"), resourceRoot: root, locationRevision: "1" });
  const inPics = (run) => withRefs(placeRefs(picsPlace), run);
  const image = (src) => FILES.image.check({ type: "image", src, caption: "" }, { validLeaf: () => true });
  const fileBlock = (href) => FILES.file.check({ type: "file", href, name: "x.png", caption: "" }, { validLeaf: () => true });
  const cell = (src) => cellPictureProblem({ tagName: "img", attrs: [{ name: "src", value: src }, { name: "alt", value: "" }] });
  assert.deepEqual(inPics(() => [image("../figures/x.png"), image("assets/image-0123456789ab.png"), image("../../../../outside.png"), image("https://example.com/x.png"), image("../figures/x.txt")]), [true, true, false, false, false], "an image's picture by the folder's rule, its root held");
  assert.deepEqual(inPics(() => [fileBlock("../figures/x.png"), fileBlock("../../../../outside.png"), fileBlock("../.git/config")]), [true, false, false], "a file block's file");
  assert.deepEqual(inPics(() => [cell("../figures/x.png"), cell("../../../../outside.png")].map((problem) => problem === null)), [true, false], "a cell's picture");
  assert.deepEqual([image("../figures/x.png"), image("assets/image-0123456789ab.png"), fileBlock("../figures/x.png"), cell("../figures/x.png") === null], [false, true, false, false], "the old layout's as before: assets/<file> alone");
  // A new Gallery document of the folder: a Gallery document for sure, its Native ID its own.
  const made = await A.post("/__gallery/folder/new", { dir: "journal", format: "gallery-html" });
  assert.equal(made.status, 200, JSON.stringify(made.body));
  assert.equal(made.body.doc.format, "gallery-html");
  const madeText = await fs.readFile(path.join(root, made.body.doc.path), "utf8");
  assert.ok(verdict(madeText).gallery && isNativeId(headOf(madeText).nativeId) && headOf(madeText).nativeId !== nativeId);
  assert.ok((await A.page(made.body.doc.id)).includes('id="doc-edit-map"'), "edited on its page");
  // A Gallery document whose end leaves the parser where Gallery's tags would not work (select-end, 2026-12-13): an open <select>,
  // which parse5 reads to the end of the page (every end tag after it dropped): its editing page made (a 500 before), the editor's
  // map and the checks' note Gallery's own elements of the page by its nonce, its file as it was. One with more left open at its
  // end than settling closes (twenty <template>s, the parser's reading of a <frameset>'s page: none takes a tag of Gallery's at
  // its end): shown read only (no editor's map), not a 500.
  const SELECT = HAND.replace("  <p>最后一段。</p>", "  <p>选一个：<select><option>甲<option>乙</p>\n  <p>最后一段。</p>");
  const NESTED = HAND.replace("  <p>最后一段。</p>", `  <p>最后一段。</p>\n  ${"<template>".repeat(20)}`);
  // Chrome's reading (select-end's review: since its customizable <select>, an <xmp>, a <style>, a <noscript>, a <plaintext> in a
  // select is raw text there, which parse5 drops): the editing page made, every tag of Gallery's an element by both readings; one
  // whose <title> in a select Chrome reads past the <input> parse5 closes it at (the paragraphs after it none of Chrome's page)
  // shown read only, the kit's scripts at its end, elements by both readings too.
  const RAW = ["<select><xmp>x", "<select><style>a{}", "<select><option>甲<noscript>x", "<select><plaintext>x"];
  for (const [n, end] of RAW.entries()) await fs.writeFile(path.join(root, `raw-${n}.html`), HAND.replace("  <p>最后一段。</p>", `  <p>选一个：${end}</p>\n  <p>最后一段。</p>`));
  const APART = HAND.replace("  <p>最后一段。</p>", "  <p>选一个：<select><title><input>x</p>\n  <p>最后一段。</p>");
  await fs.writeFile(path.join(root, "apart.html"), APART);
  await fs.writeFile(path.join(root, "select.html"), SELECT);
  await fs.writeFile(path.join(root, "nested.html"), NESTED);
  await A.runtime.refresh();
  const answered = async (docId) => {
    const answer = await fetch(`${A.origin}/generated/${docId}.html`);
    return { status: answer.status, nonce: /'nonce-([^']+)'/.exec(answer.headers.get("content-security-policy") ?? "")?.[1], text: await answer.text() };
  };
  const selectId = A.idOf("select.html");
  const selectPage = await answered(selectId);
  assert.equal(selectPage.status, 200, selectPage.text.slice(0, 300));
  assert.ok(selectPage.text.includes('id="doc-edit-map"') && selectPage.text.includes(`data-doc-file="${selectId}"`), "an open <select>: the editor's page");
  const gallerys = (text, nonce) => {
    const found = [];
    const visit = (node, inert) => {
      if ((node.attrs ?? []).some(({ name, value }) => name === "nonce" && value === nonce)) found.push({ node, inert });
      (node.childNodes ?? []).forEach((child) => visit(child, inert));
      if (node.content) visit(node.content, true);
    };
    visit(parseDocument(text), false);
    return found;
  };
  const own = gallerys(selectPage.text, selectPage.nonce);
  assert.equal(own.length, (selectPage.text.match(new RegExp(`nonce="${selectPage.nonce.replace(/[+/]/g, "\\$&")}"`, "g")) ?? []).length, "every tag of Gallery's an element");
  assert.ok(own.every(({ node, inert }) => !inert && node.namespaceURI === "http://www.w3.org/1999/xhtml"), "none in a template, none an SVG's");
  assert.ok(own.some(({ node }) => (node.attrs ?? []).some(({ name, value }) => name === "id" && value === "doc-edit-map")) && /<details class="doc-checks" data-doc-dev/.test(selectPage.text), "the editor's map and the checks' note among them");
  assert.equal(await fs.readFile(path.join(root, "select.html"), "utf8"), SELECT, "its file as it was");
  const written = (page) => (page.text.match(new RegExp(`nonce="${page.nonce.replace(/[+/]/g, "\\$&")}"`, "g")) ?? []).length;
  const bothReadings = (page, name) => {
    for (const [reading, text] of [["parse5's", page.text], ["Chrome's", chromeReading(page.text) ?? page.text]]) {
      const found = gallerys(text, page.nonce);
      assert.ok(found.length === written(page) && found.every(({ node, inert }) => !inert && node.namespaceURI === "http://www.w3.org/1999/xhtml"), `${name}: every tag of Gallery's an element by ${reading} reading`);
    }
  };
  for (const [n, end] of RAW.entries()) {
    const page = await answered(A.idOf(`raw-${n}.html`));
    assert.equal(page.status, 200, page.text.slice(0, 300));
    assert.ok(page.text.includes('id="doc-edit-map"'), `${end}: the editor's page`);
    bothReadings(page, end);
  }
  const apartPage = await answered(A.idOf("apart.html"));
  assert.equal(apartPage.status, 200, apartPage.text.slice(0, 300));
  assert.ok(!apartPage.text.includes('id="doc-edit-map"') && /data-doc-kit/.test(apartPage.text), "a <title> in a select Chrome reads past where parse5 closes it: shown read only");
  bothReadings(apartPage, "<select><title><input>");
  assert.equal(await fs.readFile(path.join(root, "apart.html"), "utf8"), APART, "its file as it was");
  const nestedId = A.idOf("nested.html");
  const nestedPage = await answered(nestedId);
  assert.equal(nestedPage.status, 200, nestedPage.text.slice(0, 300));
  assert.ok(!nestedPage.text.includes('id="doc-edit-map"') && nestedPage.text.includes(`data-doc-file="${nestedId}"`), "twenty templates left open: shown read only");
  assert.equal(await fs.readFile(path.join(root, "nested.html"), "utf8"), NESTED, "its file as it was");
} finally {
  await A.close();
}

// ---------- 4. G2: two data folders, one file; a copy made outside ----------
{
  const before = await fs.readFile(reportFile, "utf8");
  const nativeId = headOf(before).nativeId;
  const B = await run(path.join(temporary, "data-b"), root, "fp-bbbbbbbbbbbbbbbbbbbbbbbbbb");
  try {
    const docId = B.idOf("journal/report.html");
    await B.page(docId);
    assert.equal(B.runtime.formatOf(docId), "gallery-html");
    const typed = await typeAndCommit(B, docId, "第一段", "（B 改）");
    assert.ok(typed.body.ok && typed.body.wrote, JSON.stringify(typed.body));
    assert.equal(headOf(await fs.readFile(reportFile, "utf8")).nativeId, nativeId, "another data folder never writes its Native ID over");
    // A copy made outside: the same Native ID, its own file id and state.
    await fs.copyFile(reportFile, path.join(root, "journal", "copy.html"));
    await B.runtime.refresh();
    const copyId = B.idOf("journal/copy.html");
    assert.ok(copyId && copyId !== docId, "a file id of its own");
    await B.page(copyId);
    const copyTyped = await typeAndCommit(B, copyId, "最后一段", "（副本）");
    assert.ok(copyTyped.body.ok, JSON.stringify(copyTyped.body));
    assert.equal(headOf(await fs.readFile(path.join(root, "journal", "copy.html"), "utf8")).nativeId, nativeId, "the copy's Native ID as it was");
    const states = createDocumentStates({ data: path.join(temporary, "data-b") });
    assert.notEqual(states.for(copyId).history, states.for(docId).history, "its state its own");
  } finally {
    await B.close();
  }
}

// (What is above stays until the process ends, as `temporary` is taken away: the registry its folders share holds files.db open until then.)
// ---------- 5. its identity kept (the reviews' identity group): one Native ID, its file id never split ----------
// A: a Native ID on main alone (the head never had one); B: one the head had, then an Agent's rewrite without it; C: an Agent's
// made-up one of a UUID's shape (no version a UUID has); D: "<main" and "<meta" in a head script's text. The reader's first edit
// keeps the one there is (B: the record's), on the real head and main alone; the file id the same, a page open on it saving on.
{
  const idRoot = path.join(temporary, "identity");
  await fs.mkdir(idRoot, { recursive: true });
  const OLD = "6f9619ff-8b86-4d01-b42d-00cf4fc964ff";
  const MADE = "12345678-90AB-cdef-1234-567890abcdef";
  const docs = {
    "a.html": HAND.replace('data-doc-id="hand"', `data-doc-id="${OLD}"`),
    "b.html": HAND.replace('<meta name="gallery:format" content="1">', `<meta name="gallery:format" content="1">\n<meta name="gallery:id" content="${OLD}">`).replace('data-doc-id="hand"', `data-doc-id="${OLD}"`),
    "c.html": HAND.replace('<meta name="gallery:format" content="1">', `<meta name="gallery:format" content="1">\n<meta name="gallery:id" content="${MADE}">`),
    "d.html": HAND.replace("<title>", "<script>var shell = \"<main class='doc-page'>\" + \"<meta name='gallery:id' content='x'>\";</script>\n<title>"),
  };
  for (const [name, text] of Object.entries(docs)) await fs.writeFile(path.join(idRoot, name), text);
  const I = await run(path.join(temporary, "data-identity"), idRoot, "fp-cccccccccccccccccccccccccc");
  try {
    const ids = Object.fromEntries(Object.keys(docs).map((name) => [name, I.idOf(name)]));
    for (const name of Object.keys(docs)) await I.page(ids[name]);
    // B: the Agent's rewrite without its gallery:id (the record knows OLD).
    await typeAndCommit(I, ids["b.html"], "第一段", "（读）");
    await fs.writeFile(path.join(idRoot, "b.html"), docs["b.html"].replace(`<meta name="gallery:id" content="${OLD}">\n`, "").replace(`data-doc-id="${OLD}"`, 'data-doc-id="agent"'));
    await I.runtime.refresh();
    for (const [name, expected] of [["a.html", OLD], ["b.html", OLD], ["c.html", MADE]]) {
      const out = await typeAndCommit(I, ids[name], "最后一段", "（改）");
      assert.ok(out.body.ok && out.body.wrote, `${name}: ${JSON.stringify(out.body)}`);
      const text = await fs.readFile(path.join(idRoot, name), "utf8");
      assert.equal(headOf(text).nativeId, expected.toLowerCase(), `${name}: the Native ID there is kept: ${text.slice(0, 300)}`);
      if (name === "c.html") assert.ok(text.includes(`content="${MADE}"`), "c.html: written as it was (its case kept)");
      await I.runtime.refresh();
      assert.equal(I.idOf(name), ids[name], `${name}: its file id the same`);
      const again = await typeAndCommit(I, ids[name], "第一段", "！");
      assert.ok(again.body.ok && again.body.wrote, `${name}: a page open on it saves on: ${JSON.stringify(again.body)}`);
    }
    // D: the stamp on the real head and main alone, the script as it was.
    const out = await typeAndCommit(I, ids["d.html"], "最后一段", "（改）");
    assert.ok(out.body.ok && out.body.wrote, JSON.stringify(out.body));
    const text = await fs.readFile(path.join(idRoot, "d.html"), "utf8");
    assert.ok(text.includes("<script>var shell = \"<main class='doc-page'>\" + \"<meta name='gallery:id' content='x'>\";</script>"), "the script's text as it was");
    const nativeId = headOf(text).nativeId;
    assert.ok(isNativeId(nativeId) && text.includes(`<main class="doc-page" data-doc-id="${nativeId}">`) && identityProblem(text) === null, text.slice(0, 500));
    assert.deepEqual(headSplices("<script>var s = '<main class=\"doc-page\">';</script>", { nativeId: OLD, syncMain: true }), [], "a <main in a script is no main, and a head never written takes no meta: nothing spliced");
  } finally {
    await I.close();
  }
}

// ---------- 6. too large to edit (the recheck's mid 4): read-only, saying so ----------
{
  const bigRoot = path.join(temporary, "big");
  await fs.mkdir(bigRoot, { recursive: true });
  const picture = `data:image/png;base64,${"A".repeat(2_100_000)}`;
  await fs.writeFile(path.join(bigRoot, "big.html"), HAND.replace("<p>最后一段。</p>", `<p>最后一段。</p>\n  <figure class="doc-image"><img src="${picture}" alt="大图"><figcaption></figcaption></figure>`));
  const G = await run(path.join(temporary, "data-big"), bigRoot, "fp-dddddddddddddddddddddddddd");
  try {
    const bigId = G.idOf("big.html");
    const shown = await G.page(bigId);
    assert.equal(G.runtime.formatOf(bigId), "gallery-html", "known as a Gallery document");
    assert.ok(!shown.includes('id="doc-edit-map"') && shown.includes('data-folder-banner="edit-large"') && shown.includes("第一段，Agent 写的。"), "past GALLERY_EDIT_LIMIT: shown read-only, a line first in it saying so");
    assert.ok(shown.includes(`src="${picture}"`) && !shown.includes("gallerycut"), "its inlined picture shown whole, as the file has it (cut out while the page was made, put back)");
    const before = await fs.readFile(path.join(bigRoot, "big.html"), "utf8");
    const refused = await G.post("/__gallery/edit/commit", { slug: bigId, opening: "x", known: "x", units: [] });
    assert.equal(refused.status, 409, "a commit of it (a tab opened before it grew) refused");
    assert.equal(refused.body?.reason, "large");
    assert.equal(await fs.readFile(path.join(bigRoot, "big.html"), "utf8"), before, "nothing written");
  } finally {
    await G.close();
  }
}

console.log("Checked Gallery HTML in a folder: its declaration, Native ID (the head's over main's), description and author's look, written each one place of the text; the registry's row (never by its name) and its interpretation; its lazy detection (a hint, sure at its opening, stale at a watcher's news, kept in the cache); opened, read and searched with nothing written, its page the editor's with its file id on main; a commit through the real page written back in place, its Native ID stamped and main's id the head's, the rest byte for byte, its history by its file id; a file that lost its declaration refusing the commit and opened as a plain page; its icon in its header; the reader's look over its author's, 保存为文档版式 into its head; its references by its place's rule (shown, edited, checked in the folder's root; the old layout's as before); a new Gallery document; two data folders never writing its Native ID over, a copy's state its own; its Native ID kept by its first edit (on main alone, an Agent's rewrite without it, a made-up one, \"<main\" in a script), its file id never split; one too large to edit read-only, saying so.");
