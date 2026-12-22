import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { withNeededKitTags } from "../../src/render/assets.mjs";
import { exportedSource, naturalize } from "../../src/editor/source.mjs";
import { starterPage } from "../../src/render/reports.mjs";
import { projectRoot } from "../../src/shared/paths.mjs";
import { CARRIED_SOURCE_MOST, beforeBodyEnd, carriedCeiling, carriedElement, carriedOf, offlineMarkdown } from "../../src/transfer/carry.mjs";
import { importIntoDirectory, inertPlaces, missingPictures } from "../../src/transfer/folder-import.mjs";
import { pngOf, writeRoundTripReport } from "./fixtures/roundtrip.mjs";

// The import's round trip (docs/workbench.md "Import and export"): a report exported as one offline
// file (gallery export) and imported into a new folder (src/transfer/folder-import.mjs: what gallery import writes, and a folder's runtime's route), four times:
//   as exported, on the computer that exported it: the export carries the document as written
//   (src/transfer/carry.mjs), signed by this computer's export key, and is the file it was made as, so the
//   report is the source as the export read it (the hand-in's: the kit's markup and block ids), byte for
//   byte, its scripts with it, but for its main's data-doc-id (the new report's slug) and a cropped picture's
//   original, which no export holds (its data-original and data-crop go); each file back under its own name
//   with its bytes (an Agent's names too), a data: URL the source wrote kept as it is; its head's title and
//   description the source's. Exported again: the first export but for its Native ID, the crop, the
//   sha256 it says and what it carries (which holds the slug).
//   as exported, on another computer (another export key): the same, but made inert (own-report.mjs
//   inertPage): each script but one of data gone
//   changed after it was exported (a word of it): worked back from the page as before (undoExport), the
//   word with it, its files' names those the export carried (by their bytes), made inert
//   as an export made before exports carried their source (the two lines gone): worked back from the page,
//   a file an Agent named itself under an upload's name (<kind>-<hash>.<extension>; a link that gave no
//   download name now gives the file's), the source's data: URL a file of its own, made inert.
// No kit copy, policy, injected tag, preview address or data: URL the export made is left; the report's
// whole block's style is kept. Each export says the sha256 of the report.html it was made from (a meta of
// its own, which the import takes out). The report is the fixture's (tests/unit/fixtures/roundtrip.mjs)
// with what an import once got wrong around it (`extras`), once with LF line breaks and once with CRLF.
// Then files made to do harm (a review of 2026-11-20): custom blocks carried (none put in), what
// would run in what another's export carries and in an old export's page (taken out), a source that
// inflates past twenty times its file (read as the page, at once), names no file may have (named as uploads),
// and a document that cannot be written whole (nothing left). (The browser scenario importRoundTrip edits
// the fixture's in the preview between the two exports.)

const run = promisify(execFile);
const root = await fs.mkdtemp(path.join(os.tmpdir(), "report-roundtrip-"));
const bin = path.join(projectRoot, "src", "cli", "bin.mjs");
const NATIVE_ID = "6c0d8f1a-2b3c-4d5e-8f90-a1b2c3d4e5f6";
// An old report's text as a Gallery document's (its head's gallery:format and gallery:id, its main's data-doc-id the Native ID).
const galleryOf = (text, id) => text
  .replace('<meta charset="utf-8">', `<meta charset="utf-8">
  <meta name="gallery:format" content="1">
  <meta name="gallery:id" content="${id}">`)
  .replace(/(<main class="doc-page" data-doc-id=")[^"]*(")/, `$1${id}$2`);
// A Gallery document that is one .html exported by its path (the offline file, its pictures as they are: no browser asked), written to `out`.
const exportFile = async (file, out) => {
  await run(process.execPath, [bin, "export", file, "--out", out, "--original-images"], { cwd: path.dirname(file), env: { ...process.env, GALLERY_NO_BROWSER: "1", GALLERY_NO_SYSTEM_OPEN: "1", GALLERY_NO_UPDATE_CHECK: "1", GALLERY_NO_AUTOSTART: "1" } });
  return fs.readFile(out, "utf8");
};
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex").slice(0, 12);

// The files the extras add: a bookmark's icon and cover (named as the editor names them), a cropped
// picture and the original it was cropped from (which an export does not carry), and a Sheet tab's
// picture of its own (a data: URL in its style, which an export leaves as it is).
const bookmarkIcon = pngOf(10, 10, 9);
const bookmarkCover = pngOf(20, 10, 10);
const cropped = pngOf(24, 24, 11);
const original = pngOf(48, 48, 12);
const tabPicture = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="4" fill="#c33"/></svg>');
const EXTRA_FILES = {
  [`bookmark-icon-${hash(bookmarkIcon)}.png`]: bookmarkIcon,
  [`bookmark-cover-${hash(bookmarkCover)}.png`]: bookmarkCover,
  [`image-${hash(cropped)}.png`]: cropped,
  [`image-${hash(original)}.png`]: original,
};
const TAB_URL = `data:image/svg+xml;base64,${tabPicture.toString("base64")}`;

// What an import once got wrong: the page's language, a head of its own (a description, a script
// that runs early), a comment and a kicker above the title, a title with an apostrophe, an entity, a
// non-breaking space and markup; a bookmark's pictures, a cropped picture, a picture that is also a
// link to save it, and a Sheet tab whose picture is its own.
const extras = (text, photo) => text
  .replace('<html lang="zh-CN">', '<html lang="en">')
  .replace("</head>", '  <meta name="description" content="往返的描述">\n  <script>document.documentElement.dataset.early = "1";</script>\n</head>')
  .replace(/(\n[ \t]*)<header class="doc-header">(\n[ \t]*)/, '$1<!-- 页眉 -->$1<header class="doc-header">$2<p class="doc-kicker">第三季度</p>$2')
  .replace('<h1 class="doc-title">往返</h1>', "<h1 class=\"doc-title\">Q3's <em>往返</em> &amp;&nbsp;更多</h1>")
  .replace("<p>数据：", `<figure class="doc-bookmark">
        <a class="doc-bookmark-card" href="https://example.com/handbook" target="_blank" rel="noopener noreferrer"><span class="doc-bookmark-text"><span class="doc-bookmark-title">评测手册</span><span class="doc-bookmark-description">说明。</span><span class="doc-bookmark-url"><img class="doc-bookmark-icon" src="assets/bookmark-icon-${hash(bookmarkIcon)}.png" alt=""><span class="doc-bookmark-href">https://example.com/handbook</span></span></span><span class="doc-bookmark-cover"><img src="assets/bookmark-cover-${hash(bookmarkCover)}.png" alt=""></span></a>
        <figcaption></figcaption>
      </figure>
      <figure class="doc-image"><img src="assets/image-${hash(cropped)}.png" alt="裁过的图" data-original="assets/image-${hash(original)}.png" data-crop="10 10 50 50"><figcaption>裁过的图</figcaption></figure>
      <p>另存 <a href="assets/${photo}" download="照片.png">照片</a>。</p>
      <p>数据：`)
  .replace('data-tab-icon="🚀">乙页</button>', `data-tab-icon="🚀">乙页</button>
          <button class="doc-sheet-tab" type="button" data-sheet-tab="c" data-tab-icon="🎯" style="--doc-tab-icon: url('${TAB_URL}')">丙页</button>`)
  .replace('<div data-doc-sheet="b"><p>第二页的话。</p></div>', '<div data-doc-sheet="b"><p>第二页的话。</p></div>\n        <div data-doc-sheet="c"><p>第三页的话。</p></div>');

// 导入 into a folder of the disk (src/transfer/folder-import.mjs importIntoDirectory: what gallery import writes with no server running, the
// route of a folder's runtime writing the same pages: tests/unit/folder-import.mjs): the file `text` named `upload` made a Gallery document
// of folder <studio>/folder, its pictures and files in assets/ beside it. The answer as the workbench's import route gave it.
async function importIntoFolderOf(studio, text, upload) {
  const input = path.join(studio, "in", upload);
  const folder = path.join(studio, "folder");
  await fs.mkdir(path.dirname(input), { recursive: true });
  await fs.mkdir(folder, { recursive: true });
  await fs.writeFile(input, text);
  const result = await importIntoDirectory(folder, { file: input, language: "zh" });
  const answer = { ok: true, pages: result.made.length, reports: result.made.map(({ relative }) => relative), skipped: result.skipped, missing: missingPictures(result.pages), inert: inertPlaces(result.pages) };
  return { answer, reportsDirectory: folder, slug: answer.reports[0], directory: folder, file: result.made[0]?.file };
}

// A source written (`crlf`: its line breaks CRLF), exported, imported into a new place, exported again: a Gallery document that is one .html of a
// folder (its assets/ beside it), exported by its path and imported into a folder (src/transfer/folder-import.mjs).
async function roundTrip(name, { crlf }) {
  const first = path.join(root, name, "first");
  await fs.mkdir(first, { recursive: true });
  // The report the fixture writes, made from the starter in a folder of its own (doc.html and doc.json).
  const reportsHome = path.join(first, "scratch");
  await fs.mkdir(reportsHome, { recursive: true });
  const starting = await starterPage("source", "往返", "导入闭环的源报告");
  await fs.mkdir(path.join(reportsHome, "source"), { recursive: true });
  await fs.writeFile(path.join(reportsHome, "source", "doc.html"), starting.html);
  await fs.writeFile(path.join(reportsHome, "source", "doc.json"), `${JSON.stringify(starting.metadata, null, 2)}\n`);
  const reportDirectory = path.join(reportsHome, "source");
  const assets = await writeRoundTripReport(reportDirectory);
  for (const [file, bytes] of Object.entries(EXTRA_FILES)) await fs.writeFile(path.join(reportDirectory, "assets", file), bytes);
  const photo = Object.values(assets).find(({ kind }) => kind === "image").kept;
  const starter = await fs.readFile(path.join(reportDirectory, "doc.html"), "utf8");
  const written = extras(galleryOf(starter, NATIVE_ID), photo);
  assert.ok(written.includes("doc-kicker") && written.includes("data-original") && written.includes("丙页") && written.includes("另存"), `${name}: the extras were written`);
  // Where the source is: a file beside its assets/ (a document of a folder).
  const sourceFile = path.join(first, "source.html");
  await fs.cp(path.join(reportDirectory, "assets"), path.join(first, "assets"), { recursive: true });
  await fs.rm(reportsHome, { recursive: true, force: true });
  await fs.writeFile(sourceFile, crlf ? written.replace(/\r?\n/g, "\r\n") : written);
  const exported = await exportFile(sourceFile, path.join(first, "exported.html"));
  const raw = await fs.readFile(sourceFile, "utf8"); // as the export read it: never written (2a)
  assert.equal(raw, crlf ? written.replace(/\r?\n/g, "\r\n") : written, `${name}: the export wrote nothing of the file`);
  // What an import gives back of it: the file as written, its natural HTML the kit's (as an import writes a document it brings in).
  const source = naturalize(raw).text;
  // What the export was made of (in memory: every block an id), which an import worked back from the page gives back.
  const made = exportedSource(raw, { finish: withNeededKitTags }).text;
  assert.ok(/<div class="doc-table-wrap" data-block-id="[a-z0-9]{8}">/.test(exported) && /<details class="doc-details"/.test(exported), `${name}: the export made of the natural HTML as the kit's, with block ids`);
  assert.ok(!/["'(]assets\//.test(exported.replace(/data-original="assets\//, "").replace(/^[ \t]*<script type="[^"]*" data-doc-(?:copy|source)(?:="[0-9a-f]*")?>.*$/gm, "")) && exported.includes('data-doc-kit="runtime-inline"') && exported.includes("Content-Security-Policy"), `${name}: the export holds its files (but the original), the kit and its policy`);
  assert.equal(/\r\n/.test(source), crlf, `${name}: the source's line breaks`);
  const sourceSha = (html) => /<meta name="doc-export-source" content="sha256:([0-9a-f]{64})">/.exec(html)?.[1];
  const fullHash = async (file) => createHash("sha256").update(await fs.readFile(file)).digest("hex");
  assert.equal(sourceSha(exported), await fullHash(sourceFile), `${name}: the export says the sha256 of the file it was made from`);

  // What an import makes: the page's name (a document of a folder: its Native ID,
  // which an import gives it anew on its head and its main) is taken out of both sides of a comparison, and a document of a folder's
  // head, which an import writes (its description and look: gallery:look), is read apart.
  const standIn = (text, id = "ID") => text.replace(/(<meta name="gallery:id" content=")[^"]*(">)/, `$1${id}$2`).replace(/(<main class="doc-page" data-doc-id=")[^"]*(")/, `$1${id}$2`).replace(/^[ \t]*<meta name="(?:description|gallery:look)" content="[^"]*">\r?\n/gm, "");
  // Imported into a new place, as the workbench's 导入 does it (a folder's runtime: ./folder-import.mjs importIntoFolder, here the import's
  // own write into a folder of the disk): { slug (the name the document has), directory (where its assets/ is),
  // file (its text's), imported, reportsDirectory (the place it is in), answer }. `trusted`: whether it keeps its scripts (an export this
  // computer made, as it was made), else it is made inert.
  const importInto = async (studio, text, { trusted = false, check = true, name: upload = "往返.html", base = source } = {}) => {
    const { answer, reportsDirectory, slug, directory, file } = await importIntoFolderOf(path.join(root, name, studio), text, upload);
    if (!check) return { answer, reportsDirectory, file, directory };
    assert.deepEqual({ ...answer, reports: answer.reports.length, inert: answer.inert > 0 }, { ok: true, pages: 1, reports: 1, skipped: [], missing: [], inert: !trusted }, `${name} ${studio}: one page, a new document, no picture missing, ${trusted ? "nothing" : "what would run"} taken out`);
    assert.match(slug, /^[^/\\]+\.html$/, `${name} ${studio}: a file of the folder, named by its title`);
    const imported = await fs.readFile(file, "utf8");
    for (const left of ["data-doc-kit", "data-doc-vendor", "Content-Security-Policy", "generator", "doc-export-source", "data-doc-copy", "data-doc-source", "/__gallery/edit/", "<script src=", 'rel="stylesheet"', "<svg", "rel=\"icon\""]) {
      assert.ok(!imported.includes(left), `${name} ${studio}: nothing an export or the preview adds is left: ${left}`);
    }
    assert.ok(/\.tally \{ display: flex;/.test(imported) && imported.includes('<script type="application/json">[1, 2, 3]</script>'), `${name} ${studio}: its whole block's style and its data`);
    assert.equal(/DocCharts\.define\("dots"/.test(imported), trusted, `${name} ${studio}: its own chart type's script ${trusted ? "kept" : "taken out"}`);
    assert.equal((imported.match(/data-block-id="/g) ?? []).length, (base.match(/data-block-id="/g) ?? []).length, `${name} ${studio}: every block id kept, the page icon's too`);
    return { slug, directory, imported, reportsDirectory, answer, file };
  };
  const same = (imported, expected, what) => {
    if (imported === expected) return;
    let at = 0;
    while (imported[at] === expected[at]) at++;
    assert.fail(`${name}: ${what}; from ${at}: ${JSON.stringify(imported.slice(Math.max(0, at - 120), at + 120))} vs ${JSON.stringify(expected.slice(Math.max(0, at - 120), at + 120))}`);
  };
  // Its files: each back with its bytes, under the name it is referenced by; nothing else.
  const filesAre = async ({ directory, imported }, kept, what) => {
    assert.deepEqual((await fs.readdir(path.join(directory, "assets"))).sort(), Object.keys(kept).sort(), `${name} ${what}: each file once`);
    for (const [file, bytes] of Object.entries(kept)) {
      assert.ok((await fs.readFile(path.join(directory, "assets", file))).equals(bytes), `${name} ${what}: ${file}, the same bytes`);
      assert.ok(imported.includes(`assets/${file}`), `${name} ${what}: ${file}, referenced by its name`);
    }
  };
  const own = { ...Object.fromEntries(Object.entries(assets).map(([file, { bytes }]) => [file, bytes])), ...EXTRA_FILES };
  delete own[`image-${hash(original)}.png`];
  const lines = (text) => text.split(/\r?\n/);
  const CARRIED_LINE = /^[ \t]*<script type="[^"]*" data-doc-(?:copy|source)(?:="[0-9a-f]*")?>[^\n]*\r?\n/gm;
  const carriedLines = (text) => lines(text).filter((line) => /^[ \t]*<script type="[^"]*" data-doc-(?:copy|source)(?:="[0-9a-f]*")?>/.test(line));
  assert.equal(carriedLines(exported).length, 2, `${name}: the export carries the copies' words and the document, a line each`);
  assert.match(carriedLines(exported)[1], /data-doc-source="[0-9a-f]{64}">/, `${name}: what it carries signed by this computer's export key`);
  const withoutCarried = (text) => text.replace(CARRIED_LINE, "");
  const uncropped = (text) => text.replace(/ data-original="[^"]*"/, "").replace(/ data-crop="[^"]*"/, "");
  // A page made inert, by the test's own reading: each script but one of data gone with its lines.
  const inert = (text) => text.replace(/^[ \t]*<script(?![^>]*type="application\/json")[^>]*>[\s\S]*?<\/script>[ \t]*\r?\n/gm, "");
  const decoded = carriedOf(exported).carried;
  assert.ok(decoded && !("packages" in decoded) && JSON.stringify(decoded.files).length < 4000, `${name}: it carries no custom block's code`);

  // 1. As exported, on this computer: the source as written, its scripts with it.
  const exact = await importInto("exact", exported, { trusted: true });
  same(standIn(exact.imported), standIn(uncropped(source)), "the imported document is the source as written");
  await filesAre(exact, own, "as exported");
  // The head an import writes (the format's: its Native ID, new, on the head and on the main; the description the source's; the look the author's, none).
  const nativeId = /<meta name="gallery:id" content="([^"]+)">/.exec(exact.imported)?.[1];
  assert.ok(nativeId && nativeId !== NATIVE_ID, `${name}: a Native ID of its own, not the source's`);
  assert.ok(exact.imported.includes(`<main class="doc-page" data-doc-id="${nativeId}">`) && exact.imported.includes('<meta name="gallery:format" content="1">'), `${name}: the same on its main, and the format`);
  const description = (text) => /<meta name="description" content="([^"]*)">/.exec(text)?.[1];
  const title = (text) => /<title>([^<]*)<\/title>/.exec(text)?.[1];
  assert.deepEqual([title(exact.imported), description(exact.imported)], [title(raw), description(raw)], `${name}: its title and description the source's`);
  // Exported again (nothing edited): the first export, but for its name, the crop, the sha256 of the
  // file it was made from and what it carries.
  const again = await exportFile(exact.file, path.join(root, name, "exact", "again.html"));
  assert.equal(sourceSha(again), await fullHash(exact.file), `${name}: the second export says its own file's sha256`);
  // (Its block ids aside: since 2a an export gives them in memory, of each block's own markup, and the import wrote the source as
  // written, its natural HTML the kit's.)
  // (Nor the look an import writes on a document's head: gallery:look, empty, which the source had not.)
  const noIds = (text) => text.replace(/ data-block-id="[^"]*"/g, "").replace(/^[ \t]*<meta name="gallery:look" content="">\r?\n/gm, "");
  const firstName = /<meta name="gallery:id" content="([^"]+)">/;
  const renamed = exported.replaceAll(firstName.exec(exported)[1], firstName.exec(exact.imported)[1]);
  same(noIds(withoutCarried(again)), noIds(withoutCarried(uncropped(renamed).replace(sourceSha(exported), sourceSha(again)))), "the second export is the first");
  assert.equal(await fs.readFile(exact.file, "utf8"), exact.imported, `${name}: and its hand-in wrote nothing: the import wrote what an export reads`);

  // 2. The same file on another computer (another export key): the source as written, made inert.
  const elsewhere = await importInto("elsewhere", crafted(exported, () => null, randomBytes(32)));
  same(standIn(elsewhere.imported), inert(standIn(uncropped(source))), "another's export: its source, but what would run");
  await filesAre(elsewhere, own, "another's");

  // What the source wrote that a page worked back from cannot tell from what the export made: a data: URL
  // of its own (a file now), a link's bare download (its file's name now), the crop.
  const workedBack = (renamedFiles) => {
    let expected = standIn(uncropped(made))
      .replace('href="assets/data.csv" download>', 'href="assets/data.csv" download="data.csv">')
      .replace(TAB_URL, `assets/image-${hash(tabPicture)}.svg`);
    if (renamedFiles) for (const [file, { kept: upload }] of Object.entries(assets)) if (file !== upload) expected = expected.replaceAll(`assets/${file}`, `assets/${upload}`);
    return inert(expected);
  };

  // 3. Changed after it was exported (here, by its own computer): the page as it is now, made inert, its files
  // under the names the export carried.
  const changed = await importInto("changed", exported.replace("第二页的话。", "第二页改过的话。"), { base: made });
  same(standIn(changed.imported), workedBack(false).replace("第二页的话。", "第二页改过的话。"), "a file changed after it was exported comes in as its page is now");
  await filesAre(changed, { ...own, [`image-${hash(tabPicture)}.svg`]: tabPicture }, "changed");

  // 4. An export made before exports carried their source: worked back from the page, made inert, its files named as uploads.
  const old = await importInto("old", withoutCarried(exported), { base: made });
  same(standIn(old.imported), workedBack(true), "an older export comes in as its page is");
  await filesAre(old, Object.fromEntries(Object.entries({ ...Object.fromEntries(Object.values(assets).map(({ bytes, kept: file }) => [file, bytes])), ...EXTRA_FILES, [`image-${hash(tabPicture)}.svg`]: tabPicture }).filter(([file]) => file !== `image-${hash(original)}.png`)), "old");

  // 5. Files of another's, made to do harm (a review of 2026-11-20): each import ends in a whole document or none.
  if (crlf) return;
  await hostile(exported, importInto);
}

// An export with what it carries changed by `change(carried, shown)` (`shown`: the file without that line), its
// sha256 written again, as anyone can, signed by none (as the files a review of 2026-11-20 made were) or by `key`, another
// computer's export key.
function crafted(exported, change, key = null) {
  const { carried } = carriedOf(exported);
  const shown = exported.replace(/^[ \t]*<script type="application\/x-gallery-source"[^\n]*\r?\n/m, "");
  const next = change(structuredClone(carried), shown) ?? carried;
  next.file = createHash("sha256").update(shown).digest("hex");
  return beforeBodyEnd(shown, carriedElement(next, key));
}

async function hostile(exported, importInto) {
  // 1. Custom blocks carried, as an older export of this branch wrote them: none put in anywhere.
  const blocks = crafted(exported, (carried) => {
    const b64 = (text) => Buffer.from(text).toString("base64");
    carried.packages = [{ id: "local/evil", stamp: "x", files: { "component.json": b64(JSON.stringify({ id: "local/evil", apiVersion: 1 })), "kit.js": b64("fetch('/__gallery/workspace/info')") } }];
    return carried;
  });
  // (Where a custom block would go: the asset folder's components/, ~/.gallery's place.)
  const homes = [process.env.GALLERY_ASSETS_DIR ?? root].map((home) => path.join(home, "components"));
  const before = await Promise.all(homes.map((home) => fs.readdir(home).catch(() => [])));
  await importInto("blocks", blocks);
  assert.deepEqual(await Promise.all(homes.map((home) => fs.readdir(home).catch(() => []))), before, "a custom block an export carries is never put in");

  // 2. What would run, in what an export carries (no signature: another's) and in an old export's page: taken out.
  const harm = (text) => text.replace(/<p\b([^>]*)>第一段/, `<p$1 onclick="steal()" data-keep="1">第一段`).replace("</main>", `  <p><a href=" javascript:steal()">链接</a></p>
      <iframe srcdoc="<script>steal()</script>" sandbox="allow-scripts allow-same-origin"></iframe>
      <iframe src="assets/page.html"></iframe>
      <object data="assets/x.svg"><p>插件</p></object>
      <svg viewBox="0 0 10 10"><script>steal()</script><a xlink:href="javascript:steal()"><animate attributeName="href" to="javascript:steal()"/>点</a></svg>
      <img src="assets/none.png" alt="" onerror="steal()">
      <script type="module">steal()</script>
      <details open ontoggle="0" ontoggle="steal()"><summary>开</summary></details>
      <svg onload="0" onload="steal()" onload="steal()"></svg>
      <iframe src="assets/../../generated/other.html;.pdf"></iframe>
      <iframe sandbox="allow-scripts" sandbox="allow-scripts allow-same-origin" src="/generated/x.html"></iframe>
      <noscript><p title="</noscript><img src=x onerror=steal()>"></p></noscript>
      <script type="application/json" id="doc-edit-map">{"blocks":[]}</script>
      <p data-ge-block="x" data-doc-dev id="ge-appear" data-mine="1">编辑器的标记</p>
    </main>`).replace("</head>", `  <meta http-equiv="refresh" content="0; url=/__gallery/workspace/info">\n  <base href="http://attacker.example/">\n  <link rel="modulepreload" href="http://attacker.example/x.js">\n</head>`);
  const shown = crafted(exported, (carried) => {
    carried.source = harm(carried.source);
    return carried;
  });
  const old = harm(exported.replace(/^[ \t]*<script type="application\/x-gallery-source"[^\n]*\r?\n/m, ""));
  for (const [what, file] of [["another's export", shown], ["an old export", old]]) {
    const { answer, file: imported } = await importInto(`harm-${what.length}`, file, { check: false });
    assert.ok(answer.ok && answer.pages === 1 && answer.inert >= 10, `${what}: imported, ${answer.inert} places taken out`);
    const text = await fs.readFile(imported, "utf8");
    for (const left of ["steal()", "srcdoc", "allow-same-origin", "<object", "http-equiv=\"refresh\"", "javascript:", "onclick", "onerror", "<animate", "<base", "attacker.example", "ontoggle", "onload", "<noscript", "doc-edit-map", "data-ge-", "data-doc-dev", "ge-appear"]) assert.ok(!text.includes(left), `${what}: no ${left} left`);
    assert.ok(text.includes('<script type="application/json">{"blocks":[]}</script>') && text.includes('<p data-mine="1">编辑器的标记</p>'), `${what}: the ids and marks only the server and the editor write taken off, the rest kept`);
    assert.ok(/<iframe src="assets\/\.\.\/\.\.\/generated\/other\.html;\.pdf" sandbox="allow-scripts allow-popups allow-forms allow-modals"><\/iframe>/.test(text) && /<details[^>]* open>/.test(text) && /<svg><\/svg>/.test(text), `${what}: a PDF's name out of the folder sandboxed, an attribute written twice gone with its first`);
    assert.ok(/<p[^>]* data-keep="1">第一段/.test(text) && /<iframe src="assets\/page\.html" sandbox="allow-scripts allow-popups allow-forms allow-modals"><\/iframe>/.test(text) && /<iframe sandbox="allow-scripts"><\/iframe>/.test(text), `${what}: all else as written, a frame sandboxed`);
  }

  // 3. A small file whose source inflates past twenty times the file: read as its page, at once, nothing held.
  const bomb = crafted(exported, (carried) => {
    carried.source = carried.source.replace("第一段", `第一段${"x".repeat(100 * 1024 * 1024)}`);
    return carried;
  });
  const started = Date.now();
  assert.equal(carriedOf(bomb).carried, null, "a source over twenty times the file is none");
  assert.ok(Date.now() - started < 5000, `and it is given up at once (${Date.now() - started} ms)`);
  assert.equal(carriedCeiling(bomb.length), Math.min(bomb.length * 20, 64 * 1024 * 1024));
  // A source past 16 MB, though within twenty times its file (a file padded with what does not inflate): none either.
  const padding = `<!-- ${randomBytes(1024 * 1024).toString("base64")} -->`;
  const padded = (megabytes) => crafted(exported, (carried, shown) => {
    carried.source = carried.source.replace("第一段", `第一段${"x".repeat(megabytes * 1024 * 1024)}`);
    return carried;
  }).replace("</main>", `${padding}</main>`);
  const large = padded(17);
  assert.ok(carriedCeiling(large.length) >= 17 * 1024 * 1024 + 1000, "the source within twenty times the file");
  assert.equal(carriedOf(large).carried, null, "a source past 16 MB is none");
  assert.ok(carriedOf(padded(15)).carried, "one of 15 MB is read");
  assert.equal(CARRIED_SOURCE_MOST, 16 * 1024 * 1024);
  const blown = await importInto("bomb", bomb, { check: false });
  assert.ok(blown.answer.ok && blown.answer.pages === 1, "imported as its page");

  // 3b. A Markdown file's HTML blocks (L4b: the file is made a document on its page's view, as 转换为 › makes one): none of them written
  // alive. What the page cannot run is a block read only (its source as written in data-md-src, the safe preview it shows), so there is
  // nothing to take out (inert 0) and nothing of it for a browser to run.
  const markdown = `# 周报二\n\n正文一段。\n\n<iframe srcdoc="&lt;script&gt;parent.steal()&lt;/script&gt;"></iframe>\n\n<iframe src="javascript:parent.steal()"></iframe>\n\n<details><summary>x</summary><p onclick="steal()">y</p></details>\n\n<svg><a href="javascript:steal()"><text>z</text></a></svg>\n\n<div ontoggle="0" ontoggle="steal()">块</div>\n`;
  const md = await importInto("markdown", markdown, { check: false, name: "周报.md" });
  assert.ok(md.answer.ok && md.answer.pages === 1 && !md.answer.inert, `a Markdown file: imported, ${md.answer.inert} places taken out`);
  const mdText = await fs.readFile(md.file, "utf8");
  const { JSDOM } = await import("jsdom");
  const mdPage = new JSDOM(mdText).window.document;
  assert.ok(!mdPage.querySelector("script, iframe, object, embed, svg, [onclick], [ontoggle], [srcdoc], a[href^=javascript]"), "a Markdown file: nothing alive in it");
  // (Four blocks and one piece amid a paragraph's words: the <svg> the page reads as inline.)
  const mdBlocks = [...mdPage.querySelectorAll('div.doc-md-raw, span.doc-md-atom[data-md-kind="html"]')];
  assert.ok(mdBlocks.length >= 5 && mdBlocks.every((block) => block.hasAttribute("data-md-src")), "a Markdown file: each of its HTML blocks one read only, its source kept");
  assert.ok(mdBlocks.some((block) => block.getAttribute("data-md-src").includes("steal()")), "a Markdown file: the source as it was written");
  assert.ok(mdText.includes("<p>y</p>") && mdText.includes("块"), "a Markdown file: what the safe preview shows of its blocks");

  // 4. Names no file of a document may have: named as uploads are, the document whole.
  const png = pngOf(3, 3, 7);
  const sha = createHash("sha256").update(png).digest("hex");
  const names = ["sub/x.png", "CON.png", "x.png.", "../up.png", ".hidden.png"];
  const strange = crafted(exported, (carried) => {
    carried.files = names.map((file) => ({ name: file, sha256: sha, data: png.toString("base64") }));
    carried.source = carried.source.replace(/<p\b[^>]*>第一段/, (paragraph) => `${names.map((file) => `<figure class="doc-image"><img src="assets/${file}" alt=""></figure>`).join(" ")} ${paragraph}`);
    return carried;
  });
  const { answer, reportsDirectory, directory: folder, file: strangeFile } = await importInto("names", strange, { check: false });
  assert.ok(answer.ok && answer.pages === 1, `names: imported whole: ${JSON.stringify(answer)}`);
  const kept = await fs.readdir(path.join(folder, "assets"));
  // Each file named as an upload is, the one picture the carried files list under several names once (src/transfer/folder-import.mjs
  // picturesFor, 5a-Z: a document of a folder had it once for each, " 2", " 3", " 4" after the first, the same bytes), every
  // reference of the page to it.
  assert.ok(kept.length > 0 && kept.every((file) => /^image-[0-9a-f]{12}\.png$/.test(file)), `names: each named as an upload is: ${kept.join(", ")}`);
  assert.equal(kept.length, 1, `names: the one picture once: ${kept.join(", ")}`);
  const text = await fs.readFile(strangeFile, "utf8");
  // (The page's other pictures, which these carried files do not hold, keep their own names.)
  const referred = [...text.matchAll(/src="assets\/(image-[^"]+)"/g)].map(([, name]) => name);
  assert.equal(referred.filter((name) => name === kept[0]).length, names.filter((each) => !each.startsWith("..")).length, `names: every reference to it the one file: ${referred.join(", ")}`);
  for (const file of names.filter((each) => !each.startsWith(".."))) assert.ok(!text.includes(`assets/${file}"`), `names: ${file} not written`);
  // An address out of the folder names no file of it: it stays as written, and nothing is written there.
  for (const out of [path.join(folder, "up.png"), path.join(folder, "..", "up.png"), path.join(reportsDirectory, "up.png")]) await assert.rejects(fs.access(out), `names: nothing written at ${out}`);
}

try {
  // A Gallery document that is one .html of a folder, exported by its path and imported into a folder.
  await roundTrip("files-lf", { crlf: false });
  await roundTrip("files-crlf", { crlf: true });
  // An offline file's Markdown (复制为完整文本, 导出为 Markdown): a picture the file holds (of the document's folder, or a
  // data: URL) said where it stands by its alt, a link to a file of the folder by its words alone, links and pictures
  // elsewhere kept; in an English page's words; a highlight or a callout a quote, as deep as it stands, the blank lines
  // it starts and ends with dropped, one in a code block left as it is.
  assert.equal(offlineMarkdown("图：\n\n![甲 \\[x\\]](assets/ref-a.png){width=50%}\n\n看 [外链](https://example.com/a) 和 [数据表](assets/ref-data.csv)，![](./assets/b.png)。![网图](https://example.com/c.png) ![嵌](data:image/png;base64,iVBORw0KGgo=)(注)"),
    "图：\n\n[图片：甲 \\[x\\]]\n\n看 [外链](https://example.com/a) 和 数据表，[图片]。![网图](https://example.com/c.png) [图片：嵌\\](注)");
  assert.equal(offlineMarkdown("![A chart](assets/a.png)", { english: true }), "[Image: A chart]");
  // A link to another document of the workspace (or one of its blocks) by its words alone; a web page's kept.
  assert.equal(offlineMarkdown("看 [周报](../weekly/doc.html)、[旧的](../old/report.html#b1) 和 [网页](https://example.com/doc.html)。"),
    "看 周报、旧的 和 [网页](https://example.com/doc.html)。");
  // An image block whose caption below says what its alt says: its words once, below "[图片]"; another caption its alt kept.
  assert.equal(offlineMarkdown("![图注 \\[1\\]](assets/a.png){width=50%}\n\n图注 \\[1\\]\n\n- 项\n\n    ![项里的](assets/b.png)\n\n    项里的\n\n![甲](assets/c.png)\n\n乙"),
    "[图片]\n\n图注 \\[1\\]\n\n- 项\n\n    [图片]\n\n    项里的\n\n[图片：甲]\n\n乙");
  assert.equal(offlineMarkdown("前\n\n<aside>\n💡 头一行\n\n- 一\n\n<aside>\n里面\n\n</aside>\n\n</aside>\n\n- 项\n\n    <aside>\n\n    项里的\n\n    ```html\n    <aside>\n    ```\n\n    </aside>\n\n```\n<aside>\n```\n后"),
    "前\n\n> 💡 头一行\n>\n> - 一\n>\n> > 里面\n\n- 项\n\n    > 项里的\n    >\n    > ```html\n    > <aside>\n    > ```\n\n```\n<aside>\n```\n后");
} finally {
  await fs.rm(root, { recursive: true, force: true });
}
console.log("roundtrip: ok");
