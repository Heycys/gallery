import { galleryText, openFolder, until } from "./folder-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { JSDOM, VirtualConsole } from "jsdom";
import { recordsOnDisk } from "../registry-records.mjs";

// What a reader of a folder's Gallery document sees as 0.4.3's workspace showed it (5a-O; docs/folders.md "Showing a Gallery
// document", "Exporting a Gallery document", "Links"):
//   - its header's icon each way the icon's markup writes it (src/shared/emoji/icon-value.mjs iconMarkup: an emoji, an icon of the
//     图标 tab's data-icon, a picture's <img src>), the sidebar's, the cards' and a page block's (the runtime's describe);
//   - 演示视图 (?present) following the file as the old preview did (the live script, its stream; no stand-in storage), its page
//     blocks drawn by their targets' titles now; a version's page (?present&version=) frozen as before;
//   - an export's page blocks their targets' titles now, their links and icons off (not the words the file wrote, nor a globe);
//   - 复制页面内容's links each by the address that opens it from another program (a document's, a block's, one of its own
//     blocks'), its page blocks by their titles now, a code block as it is, a link to a document there is none of its words alone;
//   - the author's look (<head>'s gallery:look) no part of the page's frame (src/editor/source/units.mjs frameShell: 保存为文档版式
//     and an Agent's look take the write in place, the page kept), and told the page as a "look" of its stream with every
//     "report" (a page served between a write and its news takes nothing from the pages open before it: 5a-O's review);
//   - the pages served of it with no editor (演示视图, a version's, the page too large to edit) carrying the server's file id on their
//     main, never one its author wrote (withFileId, 5a-Q's rule: written first, a parser keeping the first of a name);
//   - an export holding no link to this computer (src/shared/local-link.mjs localLink, the view copy's rule since 5a-Q: file:, a
//     disk's or a share's path, a path from the server's root, Gallery's address here), their words kept; a path to a file beside
//     it, a web address, mailto:, a block and the author's own localhost server as they are; //host the http address. An href
//     judged as a browser reads it (urlText: fi&#10;le:, &#1;file:), //host judged as the address it opens (//127.0.0.1:8080/…
//     is this computer's), this computer's every host (ownHost), a link the file writes no end tag of taken out the same, and
//     the source the offline file carries for an import read the same way, its comments as written (5a-O's review); ///… and
//     //C:/… this computer's too, a link inside what another's cut takes out whole cut with it once, a link the parser reads in
//     each block after it one link (5a-O's re-review);
//   - gallery export of a file in no registered folder: none of its page blocks asked of a runtime, nothing of it taken in
//     (src/cli/gallery-file.mjs exportChipsOf: no <data>/loose/, 5a-O's review).
// Each part of it fails without its fix (5a-O's progress notes say how each was seen to).

const [{ iconMarkup }, { projectLink, shortFolderLink }, { frameOf }, { localLink, ownHost, urlText, withScheme }, { addressedLinksOf, documentLinksOf, exportedLinks, withoutDocumentLinks }, { carriedOf }] = await Promise.all([
  import("../../src/shared/emoji/icon-value.mjs"), import("../../src/shared/page-links.mjs"), import("../../src/editor/source/instrument.mjs"),
  import("../../src/shared/local-link.mjs"), import("../../src/server/gallery-export.mjs"), import("../../src/transfer/carry.mjs"),
]);
// The links of 5a-Q's view copy's test (tests/unit/view-copy.mjs), each [href, kept as]: null, taken out (its words kept). Its
// path from the page's folder to a file (../资料/x.pdf) is the rule's alone here: an export carries a file of the folder its own
// way (into the offline file, beside the Markdown) and its check stops at one that is not there. After them the forms 5a-O's
// review found let by: an href as a browser reads it, //host as the address it opens, this computer's other hosts.
const FOLDER = "fp-ffffffffffffffffffffffffff";
const LINKS = {
  file: ["file:///C:/Users/me/秘密.docx", null],
  drive: ["C:\\Users\\me\\报表.pdf", null],
  driveSlash: ["D:/data/x.csv", null],
  share: ["\\\\server\\share\\账目.xlsx", null],
  shareMixed: ["\\/server/share/x", null],
  workbench: ["http://127.0.0.1:8080/#~fp-aaaaaaaaaaaaaaaaaaaaaaaaaa/计划-abc", null],
  served: ["http://localhost:8080/~fp-aaaaaaaaaaaaaaaaaaaaaaaaaa/generated/bbbbbbbbbbbbbbbbbbbbbbbbba.html", null],
  ipv6: ["http://[::1]:7000/generated/notes.html", null],
  oldPage: ["http://127.0.0.1:4173/notes/doc.html#para0001", null],
  root: [`/~${FOLDER}/generated/bbbbbbbbbbbbbbbbbbbbbbbbba.html`, null],
  rootHash: ["/#计划", null],
  document: ["../计划/计划.html", null],
  web: ["https://example.com/a?b=1", "https://example.com/a?b=1"],
  mail: ["mailto:a@example.com", "mailto:a@example.com"],
  block: ["#a4", "#a4"],
  dev: ["http://localhost:3000/api", "http://localhost:3000/api"],
  schemeless: ["//example.org/x", "http://example.org/x"],
  schemelessOwn: ["//127.0.0.1:8080/#~fp-aaaaaaaaaaaaaaaaaaaaaaaaaa/无协议-abc", null],
  newline: ["fi\nle:///C:/Users/me/换行.docx", null],
  tab: ["file:\t///C:/Users/me/制表.docx", null],
  control: ["\u0001file:///C:/Users/me/控制.docx", null],
  pipe: ["C|/Users/me/竖线.docx", null],
  device: ["//?/C:/Users/me/设备.docx", null],
  dotted: ["http://localhost.:8080/#~fp-aaaaaaaaaaaaaaaaaaaaaaaaaa/末尾点-abc", null],
  sub: ["http://gallery.localhost:8080/generated/sub.html", null],
  loopback: ["http://127.0.0.2:8080/~fp-aaaaaaaaaaaaaaaaaaaaaaaaaa/generated/loop.html", null],
  any: ["http://0.0.0.0:8080/#~fp-aaaaaaaaaaaaaaaaaaaaaaaaaa/全零-abc", null],
  anyV6: ["http://[::]:8080/#~fp-aaaaaaaaaaaaaaaaaaaaaaaaaa/全零六-abc", null],
  mapped: ["http://[::ffff:127.0.0.1]:8080/#~fp-aaaaaaaaaaaaaaaaaaaaaaaaaa/映射-abc", null],
  escapedPath: ["http://127.0.0.1:8080/%7Efp-aaaaaaaaaaaaaaaaaaaaaaaaaa/generated/esc.html", null],
  doubled: ["http://127.0.0.1:8080//~fp-aaaaaaaaaaaaaaaaaaaaaaaaaa/generated/dbl.html", null],
  // Three slashes or more (a copy from a disk reads file:///…; Gallery's page its own address), a disk after two (once written
  // http://C:/…): 5a-O's re-review.
  triple: ["///C:/Users/me/三斜线.docx", null],
  tripleOwn: ["///127.0.0.1:8080/#~fp-aaaaaaaaaaaaaaaaaaaaaaaaaa/三斜线-abc", null],
  driveAfterTwo: ["//C:/Users/me/双斜线.docx", null],
  pipeAfterTwo: ["//c|/Users/me/双竖线.docx", null],
};
// What of each href taken out names it in a file (a path's name, a host and its port, an address's own words). A host with its
// port: the offline file holds the kit, whose view copy goes by the rule itself (src/shared/local-link.mjs names "0.0.0.0").
const NAMES = ["秘密.docx", "报表.pdf", "D:/data", "账目.xlsx", "\\/server", "127.0.0.1:8080", "localhost:8080", "[::1]:7000", "127.0.0.1:4173", `/~${FOLDER}/`, "/#计划", "../计划/计划.html", "无协议-abc", "换行.docx", "制表.docx", "控制.docx", "竖线.docx", "设备.docx", "localhost.:8080", "gallery.localhost", "127.0.0.2", "0.0.0.0:8080", "[::]:8080", "[::ffff:", "%7Efp-", "dbl.html", "三斜线.docx", "三斜线-abc", "双斜线.docx", "双竖线.docx", "http://C:", "http://c|"];
// In an attribute as a file writes it: & and " escaped, a control character as a character reference (a tab and a line break too).
const escaped = (value) => value.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replace(/[\u0001-\u001f]/g, (character) => `&#${character.charCodeAt(0)};`);
const localLinks = Object.entries(LINKS).map(([id, [href]]) => `<a id="${id}" href="${escaped(href)}">字-${id}</a>`).join(" ");
// An author's data-doc-file on a main (another document's file id, say): never the one its pages carry.
const AUTHORS = "zzzzzzzzzzzzzzzzzzzzzzzzzz";
const authored = (text) => text.replace('<main class="doc-page"', `<main class="doc-page" data-doc-file="${AUTHORS}"`);
const documentOf = (html) => new JSDOM(html, { virtualConsole: new VirtualConsole() }).window.document; // its stylesheets unread, unsaid
const fileIdOn = (html) => documentOf(html).querySelector("main")?.getAttribute("data-doc-file") ?? null;
const withIcon = (text, value) => text.replace(/([ \t]*)(<h1\b)/, (whole, indent, h1) => `${indent}${iconMarkup(value)}\n${indent}${h1}`);
const GLYPH = "/icons/rocket_blue.svg";
const PICTURE = "assets/icon-0123456789ab.png";
// The links 5a-O's review found an export let by as written: none closed by an end tag of the file's (an <a> the parser closes
// as the next one starts, one written as if it closed itself, one never closed: last, as the parser opens it again in what follows),
// a page block written //host/… (this computer's, another site's), and an author's comment holding a link.
const COMMENT = '<!-- 作者的注释 <a href="file:///C:/Users/me/注释里的.docx">注释</a> -->';
const UNCLOSED = [
  COMMENT,
  '<p data-block-id="e1">块 <a class="doc-link-mention" href="//example.org/乙.html"><span class="doc-link-mention-icon"></span>外站的页面块</a>，<a class="doc-link-mention" href="//127.0.0.1:8080/#~fp-aaaaaaaaaaaaaaaaaaaaaaaaaa/本机-1"><span class="doc-link-mention-icon"></span>本机的页面块</a>。</p>',
  '<p data-block-id="e2"><a href="http://127.0.0.1:8080/#~fp-aaaaaaaaaaaaaaaaaaaaaaaaaa/外层-1"><b>外层<a href="https://example.com/inner">里层</a></b></a></p>',
  '<p data-block-id="e3">前 <a href="C:\\Users\\me\\自闭合.docx"/>自闭合 后</p>',
  '<p data-block-id="e4"><a href="file:///C:/Users/me/未闭合.docx">未闭合</p>',
].join("\n");
const at = await openFolder({
  files: {
    "甲.html": authored(await galleryText("甲", {
      body: [
        '<p data-block-id="a1">块 <a class="doc-link-mention" href="乙.html"><span class="doc-link-mention-icon"></span>文件里的词</a>，<a class="doc-link-mention" href="没有.html"><span class="doc-link-mention-icon"></span>没有的词</a>。</p>',
        '<p data-block-id="a2"><a href="乙.html#b1">到乙的块</a>，<a href="#a2">到这里</a>，<a href="https://example.com/">网页</a>。</p>',
        '<pre data-block-id="a3"><code>&lt;a href="乙.html"&gt;代码里的&lt;/a&gt;</code></pre>',
        `<p data-block-id="a4">${localLinks} <a id="saved" download href="file:///C:/Users/me/x.txt">字-saved</a></p>`,
      ].join("\n"),
    })),
    "乙.html": withIcon(await galleryText("乙的标题", { body: '<h2 data-block-id="b1">第二节</h2>' }), GLYPH),
    "丙.html": withIcon(await galleryText("丙"), PICTURE),
    "丁.html": withIcon(await galleryText("丁"), "🎯"),
    "戊.html": await galleryText("戊", { body: UNCLOSED }),
    // Past GALLERY_EDIT_LIMIT (2 MB): read-only, its page made with no editor.
    "大.html": authored(await galleryText("大", { body: `<p data-block-id="big1">${"长".repeat(700_000)}</p>` })),
  },
});
const streams = [];
try {
  const [A, B, C, D, E] = ["甲.html", "乙.html", "丙.html", "丁.html", "戊.html"].map((relative) => at.idOf(relative));
  assert.ok(A && B && C && D && E, "the five documents listed");
  for (const each of [A, B, C, D, E]) await at.page(each);

  // ---------- the header's icon, each way its markup writes it ----------
  const icons = await Promise.all([B, C, D].map(async (docId) => (await at.runtime.describe(docId))?.icon ?? null));
  assert.deepEqual(icons, [GLYPH, PICTURE, "🎯"], "an icon of the 图标 tab, a picture and an emoji, each the header's");

  // ---------- 演示视图 follows the file; a version's page is frozen ----------
  const presented = await (await fetch(`${at.origin}/generated/${A}.html?present`)).text();
  assert.ok(presented.includes("new EventSource(") && presented.includes("window.__galleryAssets"), "演示视图 carries the live script (its stream)");
  assert.ok(!presented.includes("let stored = null;"), "and no frozen page's stand-in storage: the reader's own, as the editing page's");
  assert.match(presented, /<script type="module" src="[^"]*\/src\/editor\/page\/present-links\.mjs"/, "its links followed as 5a-L made them");
  assert.ok(presented.includes("乙的标题</a>") && !presented.includes("文件里的词"), "a page block by its target's title now");
  assert.equal(fileIdOn(presented), A, "its file id on its main, the server's (never the author's), as the editing page's: the reader's state shared with it");
  const L = at.idOf("大.html");
  const largePage = await at.page(L);
  assert.ok(largePage.includes('data-folder-banner="edit-large"') && !largePage.includes("doc-edit-map"), "the page too large to edit: read-only");
  assert.equal(fileIdOn(largePage), L, "and the server's file id on its main, never the author's");

  // ---------- the rule of a link to this computer: the view copy's ----------
  for (const [id, [href, kept]] of Object.entries(LINKS)) {
    if (id === "document") continue; // another document's: withoutDocumentLinks', not this rule's
    assert.equal(localLink(href), kept === null, `${JSON.stringify(href)}: ${kept === null ? "this computer's" : "none of this computer's"}`);
  }
  assert.deepEqual(["../资料/x.pdf", "资料/x.pdf", "./x.pdf", "?q=1", "", "javascript:void(0)", "http://127.0.0.1:8080/", "http://localhost:3000/api/x.html", "localhost:8080/#~fp", "http://127.0.0.1.example.com/#~fp-x"].map(localLink), [false, false, false, false, false, false, false, false, false, false], "a path from the page's folder, no address of a place, this computer's root with nothing after it, another of its servers' pages, another site: none of this computer's");
  assert.deepEqual([withScheme("//example.org/x"), withScheme("//example.org/x", "https:"), withScheme("/x"), withScheme("\\\\server\\x"), withScheme(" //exa\nmple.org/x ")], ["http://example.org/x", "https://example.org/x", "/x", "\\\\server\\x", "http://example.org/x"]);
  // A path of this computer after two slashes is no host to write a scheme before (//C:/…, //c|/…, //?/…): a link judged the
  // same written with a scheme first (the kit's view copy, ui.js) or asked as it is (an export).
  assert.deepEqual(["//C:/x", "//c|/x", "//?/C:/x", "//./pipe/x"].map((href) => withScheme(href)), ["//C:/x", "//c|/x", "//?/C:/x", "//./pipe/x"]);
  for (const [href] of Object.values(LINKS)) assert.equal(localLink(withScheme(href, "https:")), localLink(href), `${JSON.stringify(href)}: judged the same written with a scheme first`);
  // An href as a browser reads it (the URL standard's): a control character or a space at its ends off, a tab or a line break out.
  assert.equal(urlText(" \u0001fi\tle:/\n//x.docx\r\n "), "file:///x.docx");
  assert.deepEqual(["localhost", "LOCALHOST", "localhost.", "a.localhost", "127.0.0.1", "127.8.9.10", "0.0.0.0", "[::1]", "[::]", "[::ffff:7f00:1]", "[::7f00:1]", "[::ffff:0:0]"].map(ownHost), Array(12).fill(true), "this computer's hosts as the URL parser writes them");
  assert.deepEqual(["example.com", "localhost.example.com", "128.0.0.1", "10.0.0.1", "[::2]", "[::ffff:a00:1]"].map(ownHost), Array(6).fill(false), "and none of another's");
  // One rule of the two places that take such links out (an export's, and the kit's 导出视图副本, src/render/kit/ui.js, where 5a-Q
  // wrote it first): once the kit's copy goes by it, by this module's, never a rule of its own.
  const kitUi = await fs.readFile(new URL("../../src/render/kit/ui.js", import.meta.url), "utf8");
  if (/\blocalLink\b/.test(kitUi)) {
    assert.ok(kitUi.includes('from "../../shared/local-link.mjs"') && !/function localLink\b|const OWN_HOSTS\b/.test(kitUi), "ui.js's view copy goes by src/shared/local-link.mjs, no rule of its own");
  }

  // ---------- a link the file writes no end tag of: taken out the same ----------
  const inPage = (body) => `<!doctype html><html><head><meta charset="utf-8"></head><body><main class="doc-page">${body}</main></body></html>`;
  const mainOf = (html) => /<main class="doc-page">([\s\S]*)<\/main>/.exec(html)?.[1];
  assert.equal(mainOf(exportedLinks(inPage('<p><a href="file:///C:/Users/me/x.docx">词</p>'))), "<p>词</p>", "one never closed: its words alone");
  assert.equal(mainOf(exportedLinks(inPage('<p>前 <a href="C:\\Users\\me\\x.docx"/>词 后</p>'))), "<p>前 词 后</p>", "one written as if it closed itself (an <a> never does): its words alone");
  assert.equal(mainOf(exportedLinks(inPage('<p><a href="http://127.0.0.1:8080/#~fp-aaaaaaaaaaaaaaaaaaaaaaaaaa/x-1"><b>粗<a href="https://example.com/">嵌套</a></b></a></p>'))), '<p><b>粗<a href="https://example.com/">嵌套</a></b></a></p>', "one the parser closes as another starts in it: its start tag off, the other as it is (the end tag left closes nothing)");
  assert.equal(mainOf(exportedLinks(inPage('<p><a class="doc-link-mention" href="file:///C:/Users/me/块.html"><span class="doc-link-mention-icon"></span>块</p>'))), "<p>块</p>", "a page block never closed: its icon with its start tag");
  assert.equal(mainOf(withoutDocumentLinks(inPage('<p><a href="../计划/计划.html">计划</p>'))), "<p>计划</p>", "a link to another document never closed: its words alone");
  assert.equal(mainOf(exportedLinks(inPage(`${COMMENT}<p>词</p>`))), `${COMMENT}<p>词</p>`, "an author's comment as written: no link a browser follows");
  assert.equal(mainOf(exportedLinks(inPage('<p><a href="fi&#10;le:///C:/x.docx">词</a> <a href="&#1;file:///C:/y.docx">字</a></p>'))), "<p>词 字</p>", "an href read as a browser reads it");
  // Links of other kinds (5a-Q2's review): an image map's <area> (its href off, the area kept), an SVG link by its xlink:href
  // alone, an href written twice (judged by the first, the browser's; a later one leading here taken off too), an SVG link's
  // xlink:href beside its web href, xlink:href on an HTML link.
  const area = '<p><img usemap="#m" src="x.png" alt=""><map name="m"><area shape="rect" coords="0,0,1,1" href="file:///C:/Users/me/area.txt" alt="区"><area shape="rect" coords="1,1,2,2" HREF="https://example.com/area"></map></p>';
  assert.equal(mainOf(exportedLinks(inPage(area))), '<p><img usemap="#m" src="x.png" alt=""><map name="m"><area shape="rect" coords="0,0,1,1"  alt="区"><area shape="rect" coords="1,1,2,2" HREF="https://example.com/area"></map></p>', "an area to this computer: its href off, the area kept; a web one's as it is");
  assert.equal(mainOf(exportedLinks(inPage('<p><svg><a xlink:href="file:///C:/Users/me/svg.txt"><text>图</text></a></svg></p>'))), "<p><svg><text>图</text></svg></p>", "an SVG link by its xlink:href to this computer: its words alone");
  assert.equal(mainOf(exportedLinks(inPage('<p><a href="C:\\Users\\me\\x.docx" href="https://example.com/">词</a></p>'))), "<p>词</p>", "an href written twice, its first (the browser's) a path of this computer: its words alone");
  assert.equal(mainOf(exportedLinks(inPage(`<p><a href="https://example.com/" HREF = 'file:///C:/Users/me/x.docx' title="t">词</a></p>`))), '<p><a href="https://example.com/"  title="t">词</a></p>', "an href written twice, its first a web address: the later one to this computer off, the link kept");
  assert.equal(mainOf(exportedLinks(inPage('<p><svg><a href="https://example.com/svg" xlink:href="file:///C:/Users/me/svg.txt"><text>图</text></a></svg><a xlink:href="file:///C:/Users/me/html.txt" href="https://example.com/html">词</a></p>'))), '<p><svg><a href="https://example.com/svg" ><text>图</text></a></svg><a  href="https://example.com/html">词</a></p>', "an xlink:href to this computer the browser does not open (beside an SVG link's href, on an HTML link): off");
  assert.equal(mainOf(exportedLinks(inPage('<p><svg><a xlink:href="//example.org/y"><text>图</text></a></svg></p>'))), '<p><svg><a href="http://example.org/y"><text>图</text></a></svg></p>', "an SVG link of xlink:href //host: the http address the page read it as");
  // A link inside what another's cut takes out whole (one drawn in a page block's icon, <svg><a href=…>): cut with it, never cut
  // again (5a-O's re-review: the outer cut moved onto the text after it, the rest of the page lost, or "span>" left).
  const paged = (body) => `<!doctype html><html><head><meta charset="utf-8"></head><body><main class="doc-page">${body}</main><footer>页脚</footer></body></html>`;
  const iconHolds = (outer, inner, words) => `<p><a class="doc-link-mention" href="${outer}"><span class="doc-link-mention-icon"><svg><a href="${inner}"><text>i</text></a></svg></span>${words}</a> 后面的字</p>`;
  assert.equal(exportedLinks(paged(iconHolds("file:///C:/x.html", "file:///C:/y", "块"))), paged("<p>块 后面的字</p>"), "a link to this computer in a page block's icon: the page block's words and all after them kept");
  assert.equal(exportedLinks(paged(iconHolds("file:///C:/x.html", "//example.org/y", "块"))), paged("<p>块 后面的字</p>"), "one written //host in it: not written anew inside what is cut");
  assert.equal(withoutDocumentLinks(paged(iconHolds("../x/x.html", "../y/y.html", "脚"))), paged("<p>脚 后面的字</p>"), "one to another document in its icon (withoutDocumentLinks, gallery check's too)");
  // A link never closed, which the parser opens again in each block after it: one link of the file (gallery check says it once,
  // not once a block), its end tag the </a> that closes it at last.
  const spilled = inPage('<p data-block-id="s1"><a href="../计划/计划.html">计划</p><p>二</p><p>三</p><p><a href="#s1">本块</p><p>四</p>');
  assert.deepEqual(documentLinksOf(spilled).map((link) => link.href), ["../计划/计划.html"], "a link to another document never closed: one, though the parser reads it in three blocks");
  assert.deepEqual(addressedLinksOf(spilled).map((link) => link.href), ["../计划/计划.html", "#s1"], "复制页面内容's links the same, one to a block of the page too");
  const closedLater = inPage('<p><a href="../计划/计划.html">一</p><p>二</a>三</p>');
  assert.ok(documentLinksOf(closedLater).length === 1 && documentLinksOf(closedLater)[0].end, "one closed in a later block: one, its end tag that </a>");
  assert.equal(mainOf(withoutDocumentLinks(closedLater)), "<p>一</p><p>二三</p>", "both its tags taken off");

  // ---------- an export: page blocks by their titles now, no link, no icon ----------
  const exported = async (format, slug = A) => {
    const response = await fetch(`${at.origin}/__gallery/transfer/export`, { method: "POST", headers: { Origin: at.origin, "Content-Type": "application/json", "X-Gallery-Token": "f".repeat(32) }, body: JSON.stringify({ slug, options: { format } }) });
    assert.equal(response.status, 200, `the ${format} export made: ${response.status === 200 ? "" : await response.clone().text()}`);
    return Buffer.from(await response.arrayBuffer()).toString("utf8");
  };
  const markdownFile = await exported("markdown");
  assert.ok(markdownFile.includes("块 乙的标题，没有的词。") && !markdownFile.includes("文件里的词"), `an export as Markdown: the title the page shows, the words of one not there: ${markdownFile.slice(0, 1500)}`);
  const htmlFile = await exported("html");
  const blockOne = /<p data-block-id="a1">[\s\S]*?<\/p>/.exec(htmlFile)?.[0] ?? "";
  assert.ok(blockOne.includes("块 乙的标题，没有的词。") && !blockOne.includes("doc-link-mention") && !blockOne.includes("<a "), "the offline file: page blocks their titles alone, their links and icons off", blockOne);
  const copy = JSON.parse(/<script type="application\/json" data-doc-copy>([\s\S]*?)<\/script>/.exec(htmlFile)?.[1] ?? "{}").markdown ?? "";
  assert.ok(copy.includes("块 乙的标题，没有的词。") && !copy.includes("文件里的词") && !copy.includes("](乙.html"), `and what a reader copies from it the same: ${copy}`);
  // No link to this computer in it, their words kept; the rest as they are.
  const offline = documentOf(htmlFile);
  const blockFour = offline.querySelector('[data-block-id="a4"]');
  for (const [id, [href, kept]] of Object.entries(LINKS)) {
    const link = offline.getElementById(id);
    if (kept === null) {
      assert.equal(link, null, `${JSON.stringify(href)}: no link in the offline file`);
      assert.ok(blockFour.textContent.includes(`字-${id}`), `${JSON.stringify(href)}: its words kept`);
    } else assert.equal(link?.getAttribute("href"), kept, `${href}: kept${kept === href ? "" : ` as ${kept}`}`);
  }
  assert.ok(!offline.getElementById("saved") && blockFour.textContent.includes("字-saved"), "a link to save a file of this computer: its words alone");
  for (const each of ["file:///", "C:\\Users", ...NAMES]) assert.ok(!htmlFile.includes(each), `nothing of ${each} anywhere in the offline file`);
  assert.ok(!copy.includes("file:///") && !copy.includes("127.0.0.1:8080") && copy.includes("字-file"), `nor in what a reader copies from it: ${copy}`);
  const markdownBlock = markdownFile.slice(markdownFile.indexOf("字-file"));
  assert.ok(!markdownBlock.includes("file:///") && !markdownBlock.includes("(/~") && markdownBlock.includes("[字-web](https://example.com/a?b=1)"), `nor in the export as Markdown: ${markdownBlock}`);
  // Nor in the source it carries for an import (carriedExport's `source`, which an import gives back as the document): the page
  // its reader saw, its page blocks by their titles now, no link to another document (5a-O's review: 0.4.3's carried the file).
  const carried = carriedOf(htmlFile).carried;
  assert.ok(carried && typeof carried.source === "string", "the offline file carries its source for an import");
  for (const each of ["file:///", "C:\\Users", ...NAMES]) assert.ok(!carried.source.includes(each), `nothing of ${each} in the source it carries`);
  assert.ok(!/<a\b[^>]*\bhref="乙\.html/.test(carried.source) && carried.source.includes("块 乙的标题，没有的词。") && carried.source.includes("字-file") && carried.source.includes('href="https://example.com/a?b=1"') && carried.source.includes("代码里的"), `its page blocks by their titles, the other links and the code as they are: ${carried.source.slice(carried.source.indexOf("<main"), carried.source.indexOf("<main") + 1200)}`);

  // Links no end tag of the file's closes, a page block written //host/…, a comment's link (戊.html).
  const unclosedFile = await exported("html", E);
  for (const each of ["未闭合.docx", "自闭合.docx", "外层-1", "本机-1", "127.0.0.1:8080"]) assert.ok(!unclosedFile.includes(each), `nothing of ${each} in the offline file`);
  const unclosed = documentOf(unclosedFile).querySelector("main");
  assert.deepEqual([...unclosed.querySelectorAll("a[href]")].map((link) => link.getAttribute("href")), ["http://example.org/乙.html", "https://example.com/inner"], "the links left: another site's page block, written whole, and the inner link");
  assert.ok(["外站的页面块", "本机的页面块", "外层", "里层", "前 自闭合 后", "未闭合"].every((words) => unclosed.textContent.includes(words)), `their words kept: ${unclosed.textContent}`);
  const unclosedSource = carriedOf(unclosedFile).carried?.source ?? "";
  assert.ok(unclosedSource.includes(COMMENT), "the source it carries keeps the author's comment as written (as 0.4.3's)");
  for (const each of ["未闭合.docx", "自闭合.docx", "外层-1", "本机-1", "//127.0.0.1"]) assert.ok(!unclosedSource.includes(each), `nothing of ${each} in the source it carries`);
  assert.ok(unclosedSource.includes('href="http://example.org/乙.html"'), "another site's page block written whole in it as in the file it is carried in (its target looked up as written)");

  // ---------- 复制页面内容: whole addresses, page blocks by their titles now ----------
  const copied = (await at.post("/__gallery/transfer/markdown", { slug: A })).body?.text ?? "";
  const address = (docId, name, block = null) => `${at.origin}/#${shortFolderLink(projectLink(at.id, { slug: docId, name }), [at.id])}${block ? `/${block}` : ""}`;
  assert.ok(copied.includes(`块 [乙的标题](${address(B, "乙.html")})`), "a page block by its target's title now and its whole address", copied);
  assert.ok(copied.includes(`[到乙的块](${address(B, "乙.html", "b1")})`) && copied.includes(`[到这里](${address(A, "甲.html", "a2")})`), "a link to a block of another document, and of its own", copied);
  assert.ok(copied.includes("，没有的词。") && !copied.includes("没有.html"), "a link to a document there is none: its words alone", copied);
  assert.ok(copied.includes("[网页](https://example.com/)") && copied.includes('<a href="乙.html">代码里的</a>'), "a web address and a code block as they are", copied);
  assert.ok(!copied.includes("](乙.html") && !copied.includes("](#a2)"), "no link by its path", copied);

  // ---------- the author's look: no part of the frame, told the page ----------
  const source = await at.file("甲.html");
  const looked = (text, content) => text.replace(/<meta name="gallery:look" content="[^"]*">/, `<meta name="gallery:look" content="${content}">`);
  assert.notEqual(looked(source, "size=large"), source, "the starter's head has a gallery:look to write");
  assert.equal(frameOf(looked(source, "size=large")), frameOf(source), "the author's look changes no frame");
  assert.equal(frameOf(source.replace(/[ \t]*<meta name="gallery:look"[^>]*>\r?\n/, "")), frameOf(source), "nor its meta added or taken away");
  assert.notEqual(frameOf(source.replace('<meta name="description" content="">', '<meta name="description" content="新的">')), frameOf(source), "another of the head's metas does");

  const port = new URL(at.origin).port;
  const listen = (docId) => new Promise((resolve, reject) => {
    const lines = [];
    const request = http.get({ host: "127.0.0.1", port, path: `/__gallery/events?slug=${encodeURIComponent(docId)}` }, (response) => {
      let rest = "";
      response.setEncoding("utf8");
      response.on("data", (chunk) => {
        rest += chunk;
        const parts = rest.split("\n");
        rest = parts.pop();
        for (const line of parts) if (line.startsWith("data: ")) lines.push(line.slice(6));
      });
      resolve({ lines, close: () => request.destroy() });
    });
    request.on("error", (error) => (error.code === "ECONNRESET" ? null : reject(error)));
    streams.push(request);
  });
  const stream = await listen(A);
  await new Promise((resolve) => setTimeout(resolve, 200));
  const looks = () => stream.lines.filter((line) => line.startsWith("look "));
  const reports = () => stream.lines.filter((line) => line.startsWith("report "));
  const lookIs = (line, field, value) => new RegExp(`^look (?:.*&)?${field}=${value}(?:&|$)`).test(line);
  const before = { looks: looks().length, reports: reports().length };
  // An Agent writes the author's look alone: the page told the write and the look it shows now.
  await at.write("甲.html", looked(source, "size=large"));
  await until(() => reports().length > before.reports && looks().length > before.looks, 8000).catch(() => {});
  assert.ok(reports().length > before.reports, "the write told the page", JSON.stringify(stream.lines));
  assert.ok(looks().some((line) => lookIs(line, "size", "large")), "and the look it shows now", JSON.stringify(stream.lines));
  // A write that leaves the look as it was tells it all the same, with its "report" (the page showing it already does nothing).
  const told = { looks: looks().length, reports: reports().length };
  const edited = (await at.file("甲.html")).replace("到这里", "到这里了");
  await at.write("甲.html", edited);
  await until(() => reports().length > told.reports && looks().length > told.looks, 8000).catch(() => {});
  assert.ok(reports().length > told.reports && looks().slice(told.looks).some((line) => lookIs(line, "size", "large")), "a write that leaves the look: its report, and the look as it is", JSON.stringify(stream.lines));
  // A page of it served between an Agent's write of the look and its news (演示视图, then the editing page in another tab): the
  // page open before it is told the new look all the same (5a-O's review: it was told the write alone, and kept the old look).
  const between = async (content, serve) => {
    const mark = { looks: looks().length, reports: reports().length };
    await fs.writeFile(path.join(at.root, "甲.html"), looked(await at.file("甲.html"), content));
    await serve();
    await at.runtime.noticed(["甲.html"]);
    const [field, value] = content.split("=");
    await until(() => reports().length > mark.reports && looks().slice(mark.looks).some((line) => lookIs(line, field, value)), 8000).catch(() => {});
    assert.ok(reports().length > mark.reports, `the write told the page open before: ${JSON.stringify(stream.lines.slice(-6))}`);
    assert.ok(looks().slice(mark.looks).some((line) => lookIs(line, field, value)), `and its look (${content}), though a page of it was served before its news: ${JSON.stringify(stream.lines.slice(-6))}`);
  };
  await between("size=small", async () => assert.equal((await fetch(`${at.origin}/generated/${A}.html?present`)).status, 200, "演示视图 served"));
  await between("spacing=loose", async () => assert.ok((await at.page(A)).includes("doc-page"), "the editing page served"));

  // A version's page (?present&version=, 版本历史's): frozen as before, nothing followed.
  const listed = (await at.post("/__gallery/edit/history", { slug: A, action: "versions", all: true })).body;
  assert.ok(listed?.ok && listed.versions?.length >= 2, JSON.stringify(listed).slice(0, 300));
  const versionPage = await fetch(`${at.origin}${listed.versions.at(-1).view.replace(`/~${at.id}`, "")}`);
  const versionHtml = await versionPage.text();
  assert.equal(versionPage.status, 200, versionHtml.slice(0, 200));
  assert.ok(versionHtml.includes("doc-page") && !versionHtml.includes("new EventSource(") && versionHtml.includes("let stored = null;"), "a version's page follows nothing");
  assert.equal(fileIdOn(versionHtml), A, "and carries the server's file id on its main, never the author's");

  // 保存为文档版式: the reader's own written into the head, the frame as it was, the page told the look.
  const frameBefore = frameOf(await at.file("甲.html"));
  assert.equal((await at.post("/__gallery/workspace/look", { slug: A, field: "font", value: "serif" })).status, 200, "the reader's own look chosen");
  const toldBefore = looks().length;
  const saved = await at.post("/__gallery/workspace/look-save", { slug: A });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  const after = await at.file("甲.html");
  assert.match(after, /<meta name="gallery:look" content="[^"]*font=serif[^"]*">/, "the look written into the head");
  assert.equal(frameOf(after), frameBefore, "the page's frame as it was: the write taken in place, the page kept");
  await until(() => looks().length > toldBefore, 5000).catch(() => {});
  assert.ok(looks().slice(toldBefore).some((line) => line.includes("font=serif")), "the page told the look", JSON.stringify(stream.lines));
} finally {
  for (const stream of streams) stream.destroy();
  await at.close();
}

// ---------- gallery export of a file in no registered folder: nothing of it taken in ----------
// Its page blocks are asked of no runtime (src/cli/gallery-file.mjs exportChipsOf: none opens them), and the file is not mounted,
// which would register it among the files opened by themselves (the shard of those in <data>/files.db, no server running here). A file of a
// registered folder is asked as before.
const DATA = process.env.GALLERY_DATA_DIR;
const listed = async (folder) => (await fs.readdir(folder, { recursive: true }).catch(() => [])).map((each) => each.split(path.sep).join("/")).sort();
const elsewhere = await fs.mkdtemp(path.join(os.tmpdir(), "gallery-reader-parity-"));
try {
  const { exportChipsOf } = await import("../../src/cli/gallery-file.mjs");
  const { addFolder } = await import("../../src/shared/folders.mjs");
  const chip = '<p data-block-id="c1">块 <a class="doc-link-mention" href="乙.html"><span class="doc-link-mention-icon"></span>文件里的词</a>。</p>';
  const looseFile = path.join(elsewhere, "单独", "甲.html");
  await fs.mkdir(path.dirname(looseFile), { recursive: true });
  await fs.writeFile(looseFile, await galleryText("甲", { body: chip }));
  await fs.writeFile(path.join(elsewhere, "单独", "乙.html"), await galleryText("乙的标题"));
  const dataBefore = await listed(DATA);
  assert.equal(await exportChipsOf(looseFile), null, "a file in no registered folder: none of its page blocks named (the words it gives)");
  assert.deepEqual(await listed(DATA), dataBefore, "and no file of it made in the data folder");
  assert.deepEqual(recordsOnDisk(DATA), {}, "no record of a file opened by itself");
  // A file of a registered folder: its page blocks asked of a runtime of its folder made here (no server runs), named as now.
  const folder = path.join(elsewhere, "登记的");
  await fs.mkdir(folder, { recursive: true });
  await fs.writeFile(path.join(folder, "甲.html"), await galleryText("甲", { body: chip }));
  await fs.writeFile(path.join(folder, "乙.html"), await galleryText("乙的标题"));
  await addFolder(folder);
  const named = await exportChipsOf(path.join(folder, "甲.html"));
  assert.ok(named && Object.values(named).some((each) => each?.title === "乙的标题"), `a file of a registered folder: its page blocks named by their titles now: ${JSON.stringify(named)}`);
} finally {
  await fs.rm(elsewhere, { recursive: true, force: true }).catch(() => {});
}

console.log("Checked a folder's Gallery document as 0.4.3's reader saw it: its header's icon each way its markup writes it, 演示视图 following the file (a version's page frozen) and drawing its page blocks by their titles now, an export's page blocks by their titles without their links and icons, 复制页面内容's whole addresses, the author's look no part of the page's frame, told the page with every report (a page served between a write and its news taking nothing from the pages open before it); its pages with no editor (演示视图, a version's, one too large to edit) carrying the server's file id, never its author's; an export holding no link to this computer (localLink, the view copy's rule: an href as a browser reads it, //host as the address it opens, this computer's every host, ///… and //C:/…, a link never closed, one in a page block's icon cut with it once, one the parser reads in each block after it one; an area's href, an SVG link by its xlink:href, an href written twice by its first and a later one or an unopened xlink:href leading here taken off), their words kept, nor the source it carries for an import, its comments as written; gallery export of a file in no registered folder taking nothing of it in.");
