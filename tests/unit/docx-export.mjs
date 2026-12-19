import { removedAtExit } from "./workspace-env.mjs"; // (its temporary folder taken away however the test ends, but killed)
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { crc32, deflateSync } from "node:zlib";
import { makePlace } from "../../src/core/documents/place.mjs";
import { boundedState } from "../../src/formats/markdown/bounded.mjs";
import { createFolderRuntime } from "../../src/server/folder-runtime.mjs";
import { markdownPicture } from "../../src/server/markdown-picture.mjs";
import { exportGalleryFile } from "../../src/server/gallery-export.mjs";
import { closeSharedBrowser, findBrowser } from "../../src/transfer/browser.mjs";
import { fillReport, importFiles } from "../../src/transfer/import.mjs";
import { placedPicture } from "../../src/transfer/rich/materialize.mjs";
import { wordFile } from "../../src/transfer/rich/word.mjs";
import { readZip } from "../../src/transfer/zip.mjs";

// 导出为 Word (src/transfer/rich/word.mjs, the conversion worker's job `docx`: rich/docx.mjs; docs/folders.md "Exporting a Gallery
// document"): a Gallery document as a .docx, read as 复制为富文本 reads it in the Word dialect.
//   1. the pictures it may hold (placedPicture: the document's own files by its resource rules alone, never one out of its folder,
//      nor a path of the disk, nor an address, nor a file that is no picture);
//   2. the export of the rich fixture (exportGalleryFile, its check first): the parts a Word file has (footnotes.xml for its
//      footnote), one Title, Word's headings as many as the HTML it was made of has of each level, its tables (merged cells as
//      gridSpan and vMerge), its formulas Word's own (m:oMath), as many pictures in word/media as drawings, its links of the web and
//      mail alone (each a relationship of TargetMode External), a link within the page a bookmark's anchor, its code's spaces and
//      tabs, its Chinese words as written, its language, Gallery as its creator, and nothing of this computer's (no address of
//      its, no path, no name of its user) in any of its parts;
//   3. read back by Gallery's import of a Word file (import.mjs docxPage, by importFiles): its headings, table, pictures, link;
//   4. 文件和图片除外: no picture in it, as the Markdown export without its files (a picture its name, a chart its data's table);
//   5. a picture out of its folder in what it reads: never read (its name);
//   6. a formula Word does not read (\ce): a picture where a browser is, its TeX where none is, and with none every chart its data's
//      table, an SVG its name (what is run as where no Chrome or Edge is: GALLERY_BROWSER a file there is not);
//   7. a conversion past its time (GALLERY_RICH_LIMIT): failing with reason "time";
//   8. a bookmark or a file block that links to another document, to this computer or to a file: address there by its words, and an
//      embed of this computer's with no caption by its page's name, no address, query or file id of this computer's in any part;
//   9. a Markdown file of a folder (R5: POST /__gallery/transfer/export of its runtime, src/server/folder-rich.mjs word): its Word file
//      as the file is saved, named as the file is, its title Word's Title, its table, formula and checkboxes Word's own, its pictures
//      the file's own by its page's rules (one out of the folder, or a link to another document, to this computer
//      or to a file only its words), its Chinese soft break joined, its code's spaces kept, 文件和图片除外 no picture in it; Word
//      the only format it takes (400), the edit service's checks (403), a file its page shows as raw text 422 "costly", one not UTF-8
//      422 "encoding", the file as it was; markdownPicture's rules: from the folder's root, an Obsidian embed by its name, none out.

const temporary = removedAtExit(await fs.mkdtemp(path.join(os.tmpdir(), "gallery-docx-export-")));
const browser = Boolean(findBrowser() && existsSync(findBrowser()));
const count = (text, pattern) => (text.match(pattern) ?? []).length;
// A PNG of `width` x `height` pixels of one grey.
function pngOf(width, height, shade = 0x88) {
  const rows = Buffer.alloc((width * 3 + 1) * height, shade);
  for (let row = 0; row < height; row++) rows[row * (width * 3 + 1)] = 0;
  const chunk = (type, data) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(data.length, 0);
    head.write(type, 4, "latin1");
    const tail = Buffer.alloc(4);
    tail.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
    return Buffer.concat([head, data, tail]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), chunk("IHDR", header), chunk("IDAT", deflateSync(rows)), chunk("IEND", Buffer.alloc(0))]);
}
// The parts of a Word file by their names: XML as text, a picture as its bytes.
const partsOf = (bytes) => new Map(readZip(bytes).map((part) => [part.name, /\.(?:xml|rels)$/.test(part.name) ? part.data.toString("utf8") : part.data]));
const styleCounts = (xml) => [...xml.matchAll(/<w:pStyle w:val="([^"]+)"\/>/g)].reduce((counts, [, style]) => ({ ...counts, [style]: (counts[style] ?? 0) + 1 }), {});
// The blocks of a document's body in their order, each its XML: a paragraph ("p") or a table ("tbl", what it holds inside it).
function bodyBlocks(xml) {
  const body = xml.slice(xml.indexOf("<w:body>") + 8, xml.lastIndexOf("<w:sectPr"));
  const blocks = [];
  let depth = 0;
  let start = 0;
  for (const match of body.matchAll(/<w:tbl>|<\/w:tbl>|<w:p>|<w:p |<\/w:p>/g)) {
    const [tag] = match;
    if (tag === "<w:tbl>") {
      if (depth === 0) start = match.index;
      depth += 1;
    } else if (tag === "</w:tbl>") {
      depth -= 1;
      if (depth === 0) blocks.push({ kind: "tbl", xml: body.slice(start, match.index + tag.length) });
    } else if (depth === 0 && tag !== "</w:p>") start = match.index;
    else if (depth === 0) blocks.push({ kind: "p", xml: body.slice(start, match.index + tag.length) });
  }
  return blocks;
}
// A paragraph of no words and a frame of none, one exact line high: what stands between two blocks Word would join (docx.mjs apart).
const isApart = (block) => block.kind === "p" && !/<w:t[ >]|<w:drawing>|<w:pBdr>|<w:shd /.test(block.xml) && /w:lineRule="exact"/.test(block.xml);
const spacedBefore = (block) => Number(/<w:spacing [^>]*w:before="(\d+)"/.exec(block.xml)?.[1] ?? 0);

const folder = path.join(temporary, "project");
await fs.mkdir(path.join(folder, "assets"), { recursive: true });
await fs.mkdir(path.join(temporary, "outside"), { recursive: true });
await fs.writeFile(path.join(folder, "assets", "photo.png"), pngOf(400, 200));
await fs.writeFile(path.join(folder, "assets", "data.csv"), "a,b\n1,2\n");
await fs.writeFile(path.join(folder, "assets", "report.pdf"), "%PDF-1.4\n%%EOF\n");
await fs.writeFile(path.join(temporary, "outside", "secret.png"), pngOf(30, 30, 0x22));
// The rich fixture, but for its picture of the web (which no export of a Gallery document holds: its check refuses it).
const FIXTURE = (await fs.readFile(new URL("../fixtures/rich/all-blocks.html", import.meta.url), "utf8")).replace(/\r\n/g, "\n").replace(/<figure class="doc-image"><img src="https:[^\n]*\n/, "");
const fixtureFile = path.join(folder, "all-blocks.html");
await fs.writeFile(fixtureFile, FIXTURE);
const placeOf = (file, fileId) => makePlace({ fileId, folderId: null, sourcePath: file, baseDir: path.dirname(file), resourceRoot: folder, locationRevision: "0", relativePath: path.relative(folder, file).replace(/\\/g, "/") });
const place = placeOf(fixtureFile, "fixture");
const exported = (content = "everything") => exportGalleryFile({ place, options: { format: "docx", content, paper: "A4", scale: 1 }, info: { title: "富文本样例", description: "样例的描述" }, directory: path.join(temporary, "data") });
// What none of a Word file's parts may hold: an address of this computer's, a path of its disk, Gallery's routes, its user's name.
const user = os.userInfo().username;
const LOCAL = [/127\.0\.0\.1/, /localhost/i, /\bfile:/i, /javascript:/i, /__gallery/, /~fp-/, /[A-Za-z]:[\\/](?:Users|Program|Windows|code)/i, /\/(?:home|Users|tmp)\//, new RegExp(temporary.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&").replace(/\\\\/g, "[\\\\/]"), "i"), ...(user.length >= 3 ? [new RegExp(`\\b${user.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&")}\\b`, "i")] : [])];

// ---------- 1. the pictures it may hold ----------
{
  const own = path.join(folder, "assets", "photo.png");
  assert.equal(path.resolve(placedPicture(place, "assets/photo.png")), path.resolve(own), "a picture of the document's folder");
  assert.equal(path.resolve(placedPicture(place, "./assets/photo.png")), path.resolve(own));
  for (const reference of ["../outside/secret.png", path.join(temporary, "outside", "secret.png"), `file:///${path.join(temporary, "outside", "secret.png").replace(/\\/g, "/")}`, "http://127.0.0.1:8080/x.png", "https://example.com/a.png", "data:image/png;base64,iVBORw0KGgo=", "assets/data.csv", "assets/report.pdf", "", "  "]) {
    assert.equal(placedPicture(place, reference), null, `never read: ${reference}`);
  }
  assert.equal(placedPicture(null, "assets/photo.png"), null, "no document, no picture");
}

// ---------- 2. the export of the rich fixture ----------
const made = await exported();
assert.equal(made.name, "富文本样例.docx");
assert.equal(made.type, "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
assert.equal(made.data.subarray(0, 2).toString("latin1"), "PK", "a zip, as a .docx is");
const parts = partsOf(made.data);
for (const name of ["[Content_Types].xml", "word/document.xml", "word/styles.xml", "word/numbering.xml", "word/footnotes.xml", "docProps/core.xml", "_rels/.rels", "word/_rels/document.xml.rels"]) assert.ok(parts.has(name), `${name} in it: ${[...parts.keys()].join(" ")}`);
const document = parts.get("word/document.xml");
// What it was made of (wordFile's html: the Word dialect, the same reading), to count against: its charts pictures as the export's are
// where a browser is (a picture each, the page's not made again), their tables where none is.
const read = await wordFile({ read: { source: FIXTURE }, place, title: "富文本样例", charts: async (refs) => refs.map(() => ({ bytes: pngOf(8, 8), density: 1 })) });
const styles = styleCounts(document);
assert.equal(styles.Title, 1, "one Title");
assert.match(document, /<w:pStyle w:val="Title"\/>(?:(?!<\/w:p>)[\s\S])*富文本样例/, "its big title the Title");
for (let level = 1; level <= 6; level++) assert.equal(styles[`Heading${level}`] ?? 0, count(read.html, new RegExp(`<h${level}[\\s>]`, "g")), `Heading${level}: as many as its h${level}`);
assert.deepEqual([styles.Heading2, styles.Heading3, styles.Heading4], [1, 7, 1], JSON.stringify(styles));
// A chart's title, a dialog's: bold words (the dialect's: a card's title is no heading of the document's).
for (const words of ["工时图表", "自己画的图", "详情卡片的标题"]) assert.match(document, new RegExp(`<w:b/>(?:(?!</w:r>)[\\s\\S])*>${words}<`), `${words}: bold words`);
assert.equal(count(document, /<w:tbl>/g), count(read.html, /<table[\s>]/g), "its tables Word's");
assert.ok(count(document, /<w:tbl>/g) >= 2);
// Two tables of a page one after the other (the rich fixture's table and its database's) never touch in the file: Word joins two tables
// with no paragraph between them into one (its Tables.Count 2 for 3, the second's header row a row of the first, its columns the
// first's). Found on this machine's Word by tests/probes/office-word.mjs.
assert.doesNotMatch(document, /<\/w:tbl>\s*<w:tbl>/, "a paragraph between every two tables (Word joins tables that touch)");
assert.ok(count(document, /<w:gridSpan w:val="2"\/>/g) >= 1, "合并两列: gridSpan");
assert.match(document, /<w:vMerge w:val="restart"\/>/, "合并两行: vMerge");
assert.ok(count(document, /<w:vMerge(?: w:val="continue")?\/>/g) >= 1);
assert.equal(count(document, /<m:oMath>/g), count(read.html, /data-latex=/g), "its formulas Word's own");
assert.equal(count(document, /<m:oMath>/g), 2);
const drawings = count(document, /<w:drawing>/g);
const media = [...parts.keys()].filter((name) => name.startsWith("word/media/"));
assert.equal(media.length, drawings, "as many pictures as drawings");
assert.equal(drawings, browser ? 3 : 1, browser ? "its picture and its two charts' pictures" : "its picture (a chart its data's table where no browser is)");
for (const name of media) assert.equal(parts.get(name).subarray(0, 8).toString("hex"), "89504e470d0a1a0a", `${name}: a PNG`);
assert.match(document, /descr="示例图片"/, "a picture's words its description");
// Its links: of the web and mail alone, each a relationship of the file's (TargetMode External); one within the page a bookmark.
const relationships = parts.get("word/_rels/document.xml.rels");
const linked = [...relationships.matchAll(/<Relationship [^>]*Type="[^"]*\/hyperlink"[^>]*>/g)].map(([tag]) => tag);
assert.ok(linked.length >= 4, relationships);
for (const tag of linked) {
  assert.match(tag, /Target="(?:https?:\/\/|mailto:)[^"]+"/, tag);
  assert.match(tag, /TargetMode="External"/, tag);
}
for (const target of ["https://example.com/doc?a=1&amp;b=2", "mailto:hello@example.com", "https://example.com/article"]) assert.ok(relationships.includes(`Target="${target}"`), `${target} kept`);
const ids = new Set([...relationships.matchAll(/<Relationship [^>]*Id="([^"]+)"/g)].map(([, id]) => id));
for (const [, id] of document.matchAll(/<w:hyperlink [^>]*r:id="([^"]+)"/g)) assert.ok(ids.has(id), `${id}: a relationship of the file's`);
const anchors = [...document.matchAll(/<w:hyperlink [^>]*w:anchor="([^"]+)"/g)].map(([, anchor]) => anchor);
const bookmarks = new Set([...document.matchAll(/<w:bookmarkStart [^>]*w:name="([^"]+)"/g)].map(([, name]) => name));
assert.equal(anchors.length, 1, "页内标题: a link within the page");
for (const anchor of anchors) assert.ok(bookmarks.has(anchor), `${anchor}: a bookmark of the file's`);
assert.ok(document.includes(">、另一篇文档、上一层的笔记、本机服务、本机网页、本机文件、文件地址、脚本链接、<"), "a link to a document, a file, this computer or a script: its words alone");
assert.equal(count(document, /<w:hyperlink /g), count(document, /<w:hyperlink [^>]*r:id=/g) + anchors.length, "no other link");
// Its code: spaces and tabs as written; its words as written.
assert.match(document, /<w:t xml:space="preserve">def add\(a, b\):<\/w:t>/);
assert.match(document, /<w:t xml:space="preserve"> {4}# 四个空格缩进<\/w:t>/, "four spaces kept");
assert.match(document, /<w:tab\/><w:t xml:space="preserve">return a \+ b<\/w:t><w:tab\/>/, "its tabs Word's");
for (const words of ["普通文字", "合并两行", "合并两列", "最后一格", "折叠里的内容。", "左栏", "右栏", "分区里的一段。", "第一页的内容。", "准备材料", "指标甲", "自定义块的字"]) assert.ok(document.includes(words), `${words} as written`);
assert.match(parts.get("word/footnotes.xml"), /脚注的内容。/, "its footnote Word's");
assert.match(document, /<w:footnoteReference w:id="1"\/>/);
// Its look and what it says of itself: A4, the theme's fonts, its language; Gallery its creator, its title and description, no author.
assert.match(document, /<w:pgSz w:w="11906" w:h="16838"/, "A4");
assert.match(document, /<w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/);
assert.match(parts.get("word/styles.xml"), /<w:lang [^>]*w:eastAsia="zh-CN"/, "its language");
// Where the document's language of Latin text is an East Asian one, Word draws a run's ASCII in its East Asian font: a code block's
// Consolas, no East Asian font, became SimSun there, its brackets, commas and quotes full-width (the user's of 2026-12-17; neither the
// run's nor a style's language changes it, nor w:hint; found on this machine's Word by tests/probes/office-word.mjs). So its Latin
// language is en-US, its East Asian the page's Chinese, as a new document of Chinese Word has them, and the theme's Latin fonts
// Chinese Word's (等线, 等线 Light), so that its Latin text looks as before; the code's runs Consolas in every slot.
assert.match(parts.get("word/styles.xml"), /<w:rPrDefault><w:rPr>(?:(?!<\/w:rPr>)[\s\S])*<w:lang w:val="en-US" w:eastAsia="zh-CN"\/>/, "Latin text en-US, East Asian zh-CN");
const theme = parts.get("word/theme/theme1.xml");
assert.match(theme, /<a:minorFont><a:latin typeface="等线"/, "the body's Latin font Chinese Word's");
assert.match(theme, /<a:majorFont><a:latin typeface="等线 Light"/, "the headings' too");
assert.match(document, /<w:rFonts w:ascii="Consolas" w:cs="Consolas" w:eastAsia="Consolas" w:hAnsi="Consolas"\/>(?:(?!<\/w:r>)[\s\S])*def add\(a, b\):/, "code in Consolas, every slot");
// Two framed blocks one after the other (a quote and a GitHub alert, a highlight block and a callout: each a line on the left, the
// same) never touch: Word draws paragraphs of the same borders and indents one after the other as one box, their fills one fill (the
// user's of 2026-12-17). An exact small line of no frame between them, as between two tables.
const blocks = bodyBlocks(document);
const blockOf = (words) => blocks.findIndex((block) => block.xml.includes(words));
for (const [first, second] of [["引用的第二段", "Warning"], ["高亮块的第二段", "提示块"]]) {
  const [from, to] = [blockOf(first), blockOf(second)];
  assert.ok(from >= 0 && to > from, `${first}, then ${second}`);
  assert.ok(/<w:pBdr>/.test(blocks[from].xml) && /<w:pBdr>/.test(blocks[to].xml), `${first} and ${second}: framed`);
  assert.ok(blocks.slice(from + 1, to).some(isApart), `a paragraph of no frame between ${first} and ${second} (Word joins them): ${blocks.slice(from, to + 1).map((block) => block.xml.slice(0, 160)).join("\n")}`);
}
// A to-do no bullet (the user's of 2026-12-17: "多一个圆点"): its box and its words a paragraph of no numbering, indented as far as
// a bullet stands.
const todos = blocks.filter((block) => block.xml.includes("<w14:checkbox>"));
assert.equal(todos.length, 2, "two to-dos");
for (const todo of todos) {
  assert.doesNotMatch(todo.xml, /<w:numPr>/, `a to-do no item of a list: ${todo.xml.slice(0, 300)}`);
  assert.match(todo.xml, /<w:ind w:left="360"\/>/, "indented as far as a bullet stands");
}
// Room before what follows a table (Word gives a table none after it): a paragraph's 6 pt at least, a table the small line between.
for (const [at, block] of blocks.entries()) {
  if (at === 0 || blocks[at - 1].kind !== "tbl" || block.kind !== "p" || /<w:pStyle w:val="(?:Heading\d|Title)"\/>/.test(block.xml)) continue;
  assert.ok(isApart(block) || spacedBefore(block) >= 120, `room before what follows a table: ${block.xml.slice(0, 300)}`);
}
const core = parts.get("docProps/core.xml");
assert.match(core, /<dc:creator>Gallery<\/dc:creator>/);
assert.match(core, /<cp:lastModifiedBy>Gallery<\/cp:lastModifiedBy>/);
assert.match(core, /<dc:title>富文本样例<\/dc:title>/);
assert.match(core, /<dc:description>样例的描述<\/dc:description>/);
for (const [name, text] of parts) {
  if (typeof text !== "string") continue;
  for (const pattern of LOCAL) assert.ok(!pattern.test(text), `${name}: nothing of this computer's (${pattern}): ${pattern.exec(text)?.[0]}`);
}
assert.deepEqual(made.notes.warnings, {}, "nothing docx/html did not read");
assert.equal(made.notes.pictures, drawings);

// ---------- 3. read back by Gallery's import of a Word file ----------
{
  const file = path.join(temporary, "富文本样例.docx");
  await fs.writeFile(file, made.data);
  const scratch = path.join(temporary, "scratch");
  await fs.mkdir(scratch);
  const { pages, skipped } = await importFiles([{ file, name: "富文本样例.docx" }], scratch);
  assert.deepEqual(skipped, []);
  assert.equal(pages.length, 1);
  const source = `<!doctype html>\n<html lang="zh-CN">\n<head><title>${pages[0].title}</title></head>\n<body>\n  <main class="doc-page" data-doc-id="imported">\n    <header class="doc-header">\n      <h1 class="doc-title">${pages[0].title}</h1>\n    </header>\n    <p></p>\n  </main>\n</body>\n</html>\n`;
  const page = await fillReport({ source, nodes: pages[0].nodes, icon: pages[0].icon });
  const body = page.slice(page.indexOf("<main"), page.indexOf("</main>"));
  assert.match(body, /<h2[^>]*>引言<\/h2>/, "its headings back");
  assert.match(body, /<h3[^>]*>表格<\/h3>/);
  assert.match(body, /<table[\s\S]*合并两列[\s\S]*<\/table>/, "its table back");
  assert.match(body, /<a href="https:\/\/example\.com\/doc\?a=1&amp;b=2">网页链接<\/a>/, "its link back");
  assert.ok(body.includes("普通文字") && body.includes("四个空格缩进"));
  assert.equal(pages[0].files.length, media.length, "its pictures back, each a file");
}

// ---------- 4. 文件和图片除外 ----------
{
  const bare = await exported("no_files");
  const bareParts = partsOf(bare.data);
  const bareDocument = bareParts.get("word/document.xml");
  assert.ok(!bareDocument.includes('descr="示例图片"'), "no picture of the document's");
  assert.match(bareDocument, /图片：示例图片/, "its name instead");
  assert.equal([...bareParts.keys()].filter((name) => name.startsWith("word/media/")).length, 0, "no picture in it");
  assert.equal(bare.notes.picturesAsNames, 1);
  assert.equal(bare.notes.chartsAsTables, 2, "each chart its data's table");
  assert.match(bareDocument, /<w:tbl>(?:(?!<\/w:tbl>)[\s\S])*>甲<(?:(?!<\/w:tbl>)[\s\S])*<\/w:tbl>/, "the bars' data");
}

// ---------- 5. a picture out of its folder, in what it reads ----------
{
  const source = FIXTURE.replace('<img src="assets/photo.png" alt="示例图片">', `<img src="../outside/secret.png" alt="外面的图"></figure><figure class="doc-image"><img src="${path.join(temporary, "outside", "secret.png").replace(/\\/g, "/")}" alt="磁盘上的图">`);
  const outside = await wordFile({ read: { source }, place, title: "富文本样例", charts: async () => [] });
  const outsideParts = partsOf(outside.data);
  assert.equal([...outsideParts.keys()].filter((name) => name.startsWith("word/media/")).length, 0, "never read");
  assert.match(outsideParts.get("word/document.xml"), /图片：外面的图[\s\S]*图片：磁盘上的图/, "each its name");
  assert.equal(outside.notes.picturesAsNames, 2);
}

// ---------- 6. a formula Word does not read; no Chrome or Edge ----------
const UNREAD = FIXTURE.replace("行内公式 <span", '行内公式 <span class="doc-math-inline">\\(\\ce{H2O}\\)</span>、<span');
async function unreadFormula() {
  const word = await wordFile({ read: { source: UNREAD }, place, title: "富文本样例", charts: async () => [] });
  return { word, document: partsOf(word.data).get("word/document.xml") };
}
if (browser) {
  const { word, document: written } = await unreadFormula();
  assert.equal(count(written, /<m:oMath>/g), 2, "the formulas Word reads its own");
  assert.equal(word.notes.formulasAsText, 0);
  assert.ok(!/<w:t[^>]*>[^<]*\\ce\{H2O\}/.test(written), "\\ce: no words of its TeX");
  assert.match(written, /descr="\\ce\{H2O\}"/, "a picture, its TeX its description");
  assert.equal(count(written, /<w:drawing>/g), 2, "its picture and the formula's");
} else console.log("No Chrome or Edge here: a formula Word does not read, as a picture, not run.");
{
  const kept = process.env.GALLERY_BROWSER;
  process.env.GALLERY_BROWSER = path.join(temporary, "no-browser.exe");
  try {
    const { word, document: written } = await unreadFormula();
    assert.equal(count(written, /<m:oMath>/g), 2);
    assert.match(written, /<w:t[^>]*>[^<]*\\ce\{H2O\}/, "\\ce: its TeX");
    assert.equal(word.notes.formulasAsText, 1);
    const none = await exported();
    const noneParts = partsOf(none.data);
    const noneDocument = noneParts.get("word/document.xml");
    assert.equal([...noneParts.keys()].filter((name) => name.startsWith("word/media/")).length, 1, "its picture alone");
    assert.equal(none.notes.chartsAsTables, 2, "each chart its data's table");
    assert.match(noneDocument, /<w:tbl>(?:(?!<\/w:tbl>)[\s\S])*>甲<(?:(?!<\/w:tbl>)[\s\S])*<\/w:tbl>/, "the bars' data");
  } finally {
    if (kept === undefined) delete process.env.GALLERY_BROWSER;
    else process.env.GALLERY_BROWSER = kept;
  }
}

// ---------- 7. past its time ----------
{
  process.env.GALLERY_RICH_LIMIT = "1";
  try {
    await assert.rejects(wordFile({ read: { source: FIXTURE }, place, title: "富文本样例" }), (error) => error.reason === "time" && /转换用的时间超过了/.test(error.message));
  } finally {
    delete process.env.GALLERY_RICH_LIMIT;
  }
}

// ---------- 8. blocks that link to no web page: their words, never an address ----------
// A bookmark or a file block whose link goes to another document, to this computer or to a file: address is there by its title or
// its file's name (as 复制为富文本 reads it: the export's own preparing once took their cards' links off first, and the reading then
// found no block); an embed of this computer's with no caption by its page's name, never its address, query or file id.
{
  const bookmark = (href, title) => `<figure class="doc-bookmark"><a class="doc-bookmark-card" href="${href}"><span class="doc-bookmark-text"><span class="doc-bookmark-title">${title}</span><span class="doc-bookmark-url"><span class="doc-bookmark-href">${href}</span></span></span></a></figure>`;
  const fileBlock = (href, name) => `<figure class="doc-file"><a class="doc-file-link" href="${href}" download="${name}"><span class="doc-file-name">${name}</span></a><figcaption></figcaption></figure>`;
  const embed = (src) => `<figure class="doc-embed"><iframe src="${src}"></iframe><figcaption></figcaption></figure>`;
  const blocks = [
    bookmark("https://example.com/a", "网页书签"), bookmark("other.html", "另一篇的书签"), bookmark("http://127.0.0.1:8080/~fp-a1b2c3/doc.html", "本机书签"),
    fileBlock("file:///C:/Users/me/plan.pdf", "计划书.pdf"), fileBlock("assets/data.csv", "数据.csv"),
    embed("http://127.0.0.1:8080/~fp-a1b2c3/shown.html?token=s3cr3t"), embed("http://localhost:5173/dashboard"), embed("file:///C:/Users/me/page.html"),
  ];
  const file = path.join(folder, "blocks.html");
  await fs.writeFile(path.join(folder, "other.html"), "<!doctype html><title>另一篇</title>");
  await fs.writeFile(file, `<!doctype html>\n<html lang="zh-CN">\n<head><meta charset="utf-8"><meta name="gallery:format" content="1"><meta name="gallery:id" content="7f3c9a12-4b5e-4d61-8e2f-0a1b2c3d4e5f"><title>块</title></head>\n<body>\n<main class="doc-page" data-doc-id="7f3c9a12-4b5e-4d61-8e2f-0a1b2c3d4e5f">\n<header class="doc-header"><h1 class="doc-title">块</h1></header>\n<p>开头。</p>\n${blocks.join("\n")}\n<p>结尾。</p>\n</main>\n</body>\n</html>\n`);
  const word = await exportGalleryFile({ place: placeOf(file, "blocks"), options: { format: "docx", content: "everything", paper: "A4", scale: 1 }, info: { title: "块" }, directory: path.join(temporary, "data") });
  const wordParts = partsOf(word.data);
  const written = wordParts.get("word/document.xml");
  for (const words of ["网页书签", "另一篇的书签", "本机书签", "计划书.pdf", "数据.csv", "shown.html", "dashboard", "page.html"]) assert.ok(written.includes(`>${words}<`), `${words}: there, by its words (${[...written.matchAll(/<w:t[^>]*>([^<]*)<\/w:t>/g)].map(([, each]) => each).join(" | ")})`);
  assert.ok(wordParts.get("word/_rels/document.xml.rels").includes('Target="https://example.com/a"'), "a bookmark of the web its link");
  for (const [name, text] of wordParts) {
    if (typeof text !== "string") continue;
    for (const pattern of [...LOCAL, /s3cr3t|token=/, /:5173|:8080/]) assert.ok(!pattern.test(text), `${name}: no address of this computer's (${pattern}): ${pattern.exec(text)?.[0]}`);
  }
}

// ---------- 9. a Markdown file of a folder ----------
{
  const root = path.join(temporary, "notes-folder");
  await fs.mkdir(path.join(root, "figures"), { recursive: true });
  await fs.mkdir(path.join(root, "vault", "pictures"), { recursive: true });
  const SOURCE = "# 计划\n\n一段**粗体**，公式 $x^2$。\n\n中文一行\n中文又一行。\n\n- [x] 做完的\n- [ ] 没做的\n\n| 项 | 数 |\n| --- | ---: |\n| 甲 | 1 |\n\n![图](figures/a.png)\n\n![外面](../outside/secret.png)\n\n[网页](https://example.com/) 和 [别的](other.md) 和 [本机](http://127.0.0.1:8080/~fp-abcdefghij/x?token=s3cr3t) 和 [文件](file:///C:/Users/me/a.pdf)。\n\n```js\n  const a = 1;\n\tb();\n```\n";
  const printable = SOURCE.split("![外面]")[0];
  await fs.writeFile(path.join(root, "report.md"), printable);
  await fs.writeFile(path.join(root, "plan.md"), SOURCE);
  await fs.writeFile(path.join(root, "other.md"), "# 另一篇\n");
  await fs.writeFile(path.join(root, "busy.md"), "# 忙的时候\n\n一段。\n");
  await fs.writeFile(path.join(root, "latin.md"), Buffer.concat([Buffer.from("# caf"), Buffer.from([0xe9]), Buffer.from("\n")]));
  await fs.writeFile(path.join(root, "figures", "a.png"), pngOf(40, 20));
  await fs.writeFile(path.join(root, "vault", "pictures", "wiki.png"), pngOf(30, 15));
  const TOKEN = "e".repeat(32);
  const data = path.join(temporary, "notes-data");
  const id = "fp-ffffffffffffffffffffffffff";
  const warned = [];
  const runtime = createFolderRuntime({ id, root, state: path.join(data, "folders", id.slice(3)), data, watch: false, token: TOKEN, logger: { warn: (said) => warned.push(said), info() {} } });
  await runtime.ready;
  const server = http.createServer((request, response) => runtime.handle(request, response, (error) => { response.statusCode = 500; response.end(String(error?.stack ?? error)); }));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const idOf = (relative) => runtime.store().list().find((doc) => doc.path === relative)?.id ?? null;
  const ids = Object.fromEntries(["plan.md", "other.md", "busy.md", "latin.md", "report.md"].map((name) => [name, idOf(name)]));
  for (const [name, each] of Object.entries(ids)) {
    assert.ok(each, `${name} listed`);
    await (await fetch(`${origin}/generated/${each}.html`)).text(); // opened, as a page that asks was
  }
  const ask = async (body, { method = "POST", token = TOKEN, from = origin } = {}) => {
    const response = await fetch(`${origin}/__gallery/transfer/export`, {
      method, headers: { ...(from ? { Origin: from } : {}), ...(token ? { "X-Gallery-Token": token } : {}), ...(method === "POST" ? { "Content-Type": "application/json" } : {}) }, ...(method === "POST" ? { body: JSON.stringify(body) } : {}),
    });
    const bytes = Buffer.from(await response.arrayBuffer());
    const json = response.headers.get("content-type")?.startsWith("application/json") ? JSON.parse(bytes.toString("utf8")) : null;
    return { status: response.status, response, bytes, json };
  };
  const word = (slug, content = "everything", format = "docx") => ask({ slug, options: { format, content, subpages: false, folders: false } });
  try {
    // Its Word file: named as the file is, one file, what a Gallery document's is made of.
    const whole = await word(ids["plan.md"]);
    assert.equal(whole.status, 200, whole.json ? JSON.stringify(whole.json) : "");
    assert.equal(whole.response.headers.get("content-type"), "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
    assert.equal(decodeURIComponent(whole.response.headers.get("x-file-name")), "plan.docx");
    assert.equal(whole.bytes.subarray(0, 2).toString("latin1"), "PK");
    const markdownParts = partsOf(whole.bytes);
    const written = markdownParts.get("word/document.xml");
    assert.match(written, /<w:pStyle w:val="Title"\/>(?:(?!<\/w:p>)[\s\S])*计划/, "its big title Word's Title");
    assert.equal(count(written, /<w:tbl>/g), 1, "its table");
    assert.equal(count(written, /<m:oMath>/g), 1, "its formula Word's own");
    assert.equal(count(written, /<w:drawing>/g), 1, "its picture, the one of its folder");
    assert.equal([...markdownParts.keys()].filter((name) => name.startsWith("word/media/")).length, 1);
    // Its picture right after its table: room between them (the user's of 2026-12-17: "贴在一起"); its to-dos no bullets.
    const own = bodyBlocks(written);
    const table = own.findIndex((block) => block.kind === "tbl");
    assert.ok(table >= 0 && own[table + 1]?.xml.includes("<w:drawing>"), "its picture the block after its table");
    assert.ok(spacedBefore(own[table + 1]) >= 120, `room before the picture: ${own[table + 1]?.xml.slice(0, 300)}`);
    for (const todo of own.filter((block) => block.xml.includes("<w14:checkbox>"))) assert.doesNotMatch(todo.xml, /<w:numPr>/, "a to-do no item of a list");
    assert.equal(own.filter((block) => block.xml.includes("<w14:checkbox>")).length, 2);
    const words =[...written.matchAll(/<w:t[^>]*>([^<]*)<\/w:t>/g)].map(([, each]) => each);
    assert.ok(words.includes("中文一行中文又一行。"), `its Chinese soft break joined: ${words.join(" | ")}`);
    assert.ok(words.some((each) => each === "  const a = 1;"), "its code's spaces kept");
    for (const each of ["做完的", "没做的", "图片：外面"]) assert.ok(words.some((text) => text.includes(each)), `${each}: there: ${words.join(" | ")}`);
    for (const each of ["网页", "别的", "本机", "文件"]) assert.ok(words.some((text) => text.includes(each)), `the link's words ${each}`);
    const relations = markdownParts.get("word/_rels/document.xml.rels");
    assert.ok(relations.includes('Target="https://example.com/"') && !/other\.md|a\.pdf/.test(relations), "a link of the web alone");
    for (const [name, content] of markdownParts) {
      if (typeof content !== "string") continue;
      for (const pattern of [...LOCAL, /s3cr3t|token=/, /:8080/]) assert.ok(!pattern.test(content), `${name}: nothing of this computer's (${pattern}): ${pattern.exec(content)?.[0]}`);
    }
    // 文件和图片除外: no picture, its name.
    const bare = await word(ids["plan.md"], "no_files");
    assert.equal(bare.status, 200);
    const bareParts = partsOf(bare.bytes);
    assert.equal([...bareParts.keys()].filter((name) => name.startsWith("word/media/")).length, 0, "no picture in it");
    assert.match(bareParts.get("word/document.xml"), /图片：图/, "its name instead");
    // Markdown shares the export dialog. Keep its original syntax and resolve local images.
    const note = ids["report.md"];
    const md = await word(note, "no_files", "markdown");
    assert.equal(md.status, 200, JSON.stringify(md.json));
    assert.equal(md.bytes.toString(), printable);
    const withPictures = await word(note, "everything", "markdown");
    assert.equal(withPictures.status, 200, JSON.stringify(withPictures.json));
    assert.equal(withPictures.response.headers.get("content-type"), "application/zip");
    const html = await word(note, "everything", "html");
    assert.equal(html.status, 200, JSON.stringify(html.json));
    const page = html.bytes.toString();
    for (const want of ["粗体", "x^2", "没做的", "<table", "data:image/png"]) assert.ok(page.includes(want), want);
    assert.ok(!page.includes(root));
    if (browser) {
      const pdf = await word(note, "everything", "pdf");
      assert.equal(pdf.status, 200, JSON.stringify(pdf.json));
      assert.equal(pdf.bytes.subarray(0, 5).toString(), "%PDF-");
    }
    assert.equal(await fs.readFile(path.join(root, "report.md"), "utf8"), printable);
    assert.equal((await word(note, "everything", "unknown")).status, 400);
    assert.equal((await word(ids["plan.md"], "some")).status, 400, "no content of the sort");
    assert.equal((await ask({ slug: ids["plan.md"], options: { format: "docx" } })).status, 200, "content is optional");
    assert.equal((await ask({ slug: ids["plan.md"], options: null })).status, 400, "no options");
    assert.equal((await ask({ slug: ids["plan.md"], options: { format: "docx" } }, { token: "x".repeat(32) })).status, 403, "another token");
    assert.equal((await ask({ slug: ids["plan.md"], options: { format: "docx" } }, { from: "http://evil.example" })).status, 403, "another site's request");
    assert.equal((await ask(null, { method: "GET" })).status, 405, "a GET");
    assert.equal((await word("a".repeat(26))).status, 404, "a document the folder has not");
    // A file its page shows as its raw text (too costly to read as a document): not converted; one not UTF-8 neither.
    process.env.GALLERY_MARKDOWN_PAGE = "1"; // (a page of any weight too large to edit: bounded.mjs pageMost)
    try {
      boundedState({ reset: true });
      await fs.writeFile(path.join(root, "busy.md"), `# 忙的时候\n\n${"- 一项 **粗** \`码\`\n".repeat(40)}`);
      const busy = await word(ids["busy.md"]);
      assert.deepEqual([busy.status, busy.json?.reason], [422, "costly"], JSON.stringify(busy.json)?.slice(0, 300));
      assert.match(busy.json.message, /复制内容/);
    } finally {
      delete process.env.GALLERY_MARKDOWN_PAGE;
      boundedState({ reset: true });
    }
    const latin = await word(ids["latin.md"]);
    assert.deepEqual([latin.status, latin.json?.reason], [422, "encoding"], JSON.stringify(latin.json)?.slice(0, 300));
    // Past its time: 422 "time".
    process.env.GALLERY_RICH_LIMIT = "1";
    try {
      const late = await word(ids["plan.md"]);
      assert.deepEqual([late.status, late.json?.reason], [422, "time"], JSON.stringify(late.json)?.slice(0, 300));
    } finally {
      delete process.env.GALLERY_RICH_LIMIT;
    }
    assert.equal(await fs.readFile(path.join(root, "plan.md"), "utf8"), SOURCE, "the file as it was");
    assert.deepEqual(warned.filter((said) => !/Word file failed/.test(said)), [], "nothing said to the log");
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await runtime.close?.();
  }

  // The picture a Markdown file names, by the rules its page serves one by.
  const vault = path.join(temporary, "notes-folder", "vault");
  const docPlace = makePlace({ fileId: "doc", folderId: null, sourcePath: path.join(vault, "deep", "a.md"), baseDir: path.join(vault, "deep"), resourceRoot: path.join(temporary, "notes-folder"), locationRevision: "0", relativePath: "vault/deep/a.md" });
  await fs.mkdir(path.join(vault, "deep"), { recursive: true });
  const found = (src, wiki = false, dialect = {}, named = []) => markdownPicture({ place: docPlace, root: path.join(temporary, "notes-folder"), dialect, filesCalled: async () => named }, src, wiki);
  assert.equal((await found("../pictures/wiki.png"))?.path, path.join(vault, "pictures", "wiki.png"), "by the file's folder");
  assert.equal((await found("/figures/a.png"))?.path, path.join(temporary, "notes-folder", "figures", "a.png"), "a path from the folder's root");
  assert.equal(await found("wiki.png", true), null, "an embed by its name: none where the folder has no file of that name");
  assert.equal((await found("wiki.png", true, {}, ["vault/pictures/wiki.png"]))?.path, path.join(vault, "pictures", "wiki.png"), "an embed by its name: the one file of it");
  assert.equal(await found("wiki.png", true, {}, ["vault/pictures/wiki.png", "figures/wiki.png"]), null, "…never one of two");
  assert.equal((await found("pictures/wiki.png", false, { obsidian: true }))?.path, undefined, "an Obsidian link reads from the root too: none there");
  assert.equal((await found("vault/pictures/wiki.png", false, { obsidian: true }))?.path, path.join(vault, "pictures", "wiki.png"), "…and one there");
  for (const outside of ["../../../outside/secret.png", "../../outside/secret.png", path.join(temporary, "outside", "secret.png"), "", "x".repeat(5000)]) assert.equal(await found(outside), null, `never read: ${outside.slice(0, 40)}`);
}

await closeSharedBrowser();
console.log(`docx-export: a Gallery document as a Word file (its parts, Title and headings, tables, formulas, pictures, links of the web alone, code, footnotes, nothing of this computer's), read back, 文件和图片除外, no picture out of its folder, a formula Word does not read${browser ? "" : " (no browser: its TeX alone)"}, no browser, past its time, blocks that link to no web page by their words, a Markdown file of a folder by its route`);
