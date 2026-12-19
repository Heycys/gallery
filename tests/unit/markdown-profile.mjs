import "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { JSDOM } from "jsdom";
import { FEATURES, hasFeature, offersBlock, profileOf } from "../../src/shared/profiles.mjs";
import { degradeBlocks, degradeCell, degradeInline } from "../../src/shared/degrade.mjs";
import { degradeView } from "../../src/formats/markdown/degrade.mjs";
import { put, view } from "../../src/formats/markdown/index.mjs";
import { normalForm } from "../../src/formats/markdown/inline.mjs";
import { markdownFormat } from "../../src/editor/formats.mjs";
import { makePlace } from "../../src/core/documents/place.mjs";
import { createDocumentService } from "../../src/server/document-service.mjs";
import { instrument } from "../../src/editor/source.mjs";
import { writeAtomic } from "../../src/shared/files.mjs";

// The page's capability profile and the degrading of what is outside it (stage P2b;
// docs/editor.md "Profiles", docs/folders.md "Writing back"):
// src/shared/profiles.mjs (what a Markdown page offers and has), src/shared/degrade.mjs (degradeBlocks, degradeInline,
// degradeCell: one function the page's paste and the writer share, each rule), src/editor/page/profile.mjs (the page's
// profile, in jsdom: what the ways to a block type and the pasted marks are given), src/formats/markdown/degrade.mjs
// (the writer's: the engine's result degraded before put writes it, a unit it cannot read left alone) and the receipt
// through a folder's edit service (a to-do list turned bullets written with no tick, an address typed written and told
// the page as its link).

const MD = profileOf("markdown");

// ---------- the profile ----------
assert.equal(profileOf(null), null, "no profile: everything");
assert.equal(profileOf("nonsense"), null);
for (const type of ["paragraph", "heading1", "heading4", "heading5", "heading6", "bullets", "numbers", "todo", "item", "quote", "code", "math", "table", "divider", "image", "highlight"]) assert.ok(offersBlock(MD, type), `Markdown offers ${type}`);
assert.ok(!offersBlock(profileOf("markdown", { obsidian: true }), "highlight"), "a vault offers no highlight block: Obsidian's callout of that type (md-highlight)");
for (const type of ["note", "callout", "details", "flowchart", "section", "columns", "sheets", "database", "file", "bookmark", "embed", "dialog", "installed", "installed:x"]) assert.ok(!offersBlock(MD, type), `Markdown offers no ${type}`);
// An image's width and side are Markdown's too (md-blocks, 2026-12-13: the HTML GitHub and Obsidian both read, pictures.mjs),
// and a table's looks (the file's note of them: table-looks.mjs, tests/unit/markdown-table-looks.mjs).
// A highlight block's background color too (md-highlight: `[!highlight|yellow]`), but no other color.
const MARKDOWN_HAS = ["imageWidth", "imageAlign", "tableWidths", "tableHeaderColumn", "tableCellLooks", "tableColor", "tableAlign", "tableSize", "highlightColor"];
for (const feature of Object.keys(FEATURES)) {
  assert.equal(hasFeature(MD, feature), MARKDOWN_HAS.includes(feature), `Markdown ${MARKDOWN_HAS.includes(feature) ? "has" : "has no"} ${feature}`);
  assert.equal(hasFeature(null, feature), true, `a Gallery document has ${feature}`);
}
assert.throws(() => hasFeature(MD, "nothing"), /no feature/, "a feature of the closed list only");
assert.ok(offersBlock(null, "callout"));
for (const type of ["heading5", "heading6"]) {
  assert.ok(offersBlock(profileOf("markdown", { obsidian: true }), type));
  assert.ok(!offersBlock(null, type), "no extra heading entries in Gallery documents");
}

// ---------- degradeBlocks, rule by rule ----------
const degrade = (blocks) => degradeBlocks(blocks, MD);
assert.deepEqual(degradeBlocks([{ type: "callout", blocks: [] }], null), { blocks: [{ type: "callout", blocks: [] }], dropped: 0 }, "no profile: as they are");
// A section, a row of columns, a Sheet area: what they hold.
assert.deepEqual(degrade([{ type: "section", id: "s", blocks: [{ type: "paragraph", id: "p1", html: "a" }, { type: "heading2", id: "h", html: "b" }] }]).blocks,
  [{ type: "paragraph", id: "p1", html: "a" }, { type: "heading2", id: "h", html: "b" }], "a section: its blocks, their ids kept");
assert.deepEqual(degrade([{ type: "copy", kind: "columns", unit: 3, report: "r", text: "", html: "", data: { type: "columns", columns: [{ ratio: 0.5, blocks: [{ type: "paragraph", html: "left" }] }, { blocks: [{ type: "paragraph", html: "right" }] }] } }]).blocks,
  [{ type: "paragraph", html: "left" }, { type: "paragraph", html: "right" }], "a row of columns (a copy made of its data): its columns' blocks in order");
assert.deepEqual(degrade([{ type: "sheets", tabs: [{ name: "一 & 二", blocks: [{ type: "paragraph", html: "x" }] }, { name: "", blocks: [{ type: "paragraph", html: "y" }] }] }]).blocks,
  [{ type: "paragraph", html: "<strong>一 &amp; 二</strong>" }, { type: "paragraph", html: "x" }, { type: "paragraph", html: "y" }], "a Sheet area: each tab's name a bold paragraph, then its blocks");
// A callout: GitHub's alert (a note) of what it held, on a Markdown page of no vault (stage P2e; in a vault Obsidian's
// callout: tests/unit/markdown-quotes.mjs); a highlight block itself (md-highlight: tests/unit/markdown-highlight.mjs); a quote holds any block.
assert.deepEqual(degrade([{ type: "callout", id: "c", color: "doc-highlight-blue", blocks: [{ type: "paragraph", id: "p1", html: "one" }, { type: "bullets", blocks: [{ type: "item", html: "i", lists: [] }] }, { type: "paragraph", id: "p2", html: "two" }] }]).blocks, [
  { type: "quote", id: "c", alert: "note", blocks: [{ type: "paragraph", id: "p1", html: "one" }, { type: "bullets", blocks: [{ type: "item", html: "i", lists: [] }] }, { type: "paragraph", id: "p2", html: "two" }] },
], "a callout: an alert of what it held, its id, no color");
const highlighted = degrade([{ type: "highlight", id: "h", color: "doc-highlight-blue doc-text-red", blocks: [{ type: "icon", icon: "💡" }, { type: "paragraph", html: "note" }] }]);
assert.deepEqual(highlighted, { blocks: [{ type: "highlight", id: "h", color: "doc-highlight-blue", blocks: [{ type: "icon", icon: "💡" }, { type: "paragraph", html: "note" }] }], dropped: 0 }, "a highlight block: itself, its emoji and its background alone");
assert.deepEqual(degrade([{ type: "quote", blocks: [{ type: "paragraph", html: "a" }, { type: "heading3", html: "h" }] }]).blocks,
  [{ type: "quote", blocks: [{ type: "paragraph", html: "a" }, { type: "heading3", html: "h" }] }], "a quote holding a heading: kept (a quote is a box of blocks, stage P2e)");
// A disclosure: a list of one item.
assert.deepEqual(degrade([{ type: "details", id: "d", html: "Title", blocks: [{ type: "paragraph", html: "inside" }] }]).blocks,
  [{ type: "bullets", id: "d", blocks: [{ type: "item", html: "Title", lists: [{ type: "paragraph", html: "inside" }] }] }], "a disclosure: a bulleted list of one item, its title the words, its blocks the item's");
assert.deepEqual(degrade([{ type: "details", html: "", blocks: [{ type: "paragraph", html: "first" }, { type: "code", text: "x" }] }]).blocks,
  [{ type: "bullets", blocks: [{ type: "item", html: "first", lists: [{ type: "code", text: "x" }] }] }], "one of no title: its first paragraph the item's words (an item of no words holding blocks has no way in Markdown)");
assert.deepEqual(degrade([{ type: "details", html: "", blocks: [{ type: "code", text: "x" }] }]).blocks, [{ type: "code", text: "x" }], "of no title and no paragraph: its blocks");
// A flowchart: a numbered list.
assert.deepEqual(degrade([{ type: "flowchart", blocks: [{ type: "step", blocks: [{ type: "icon" }, { type: "paragraph", html: "<strong>Step</strong>" }, { type: "paragraph", html: "how" }] }, { type: "item", html: "short", lists: [] }] }]).blocks,
  [{ type: "numbers", blocks: [{ type: "item", html: "<strong>Step</strong>", lists: [{ type: "paragraph", html: "how" }] }, { type: "item", html: "short", lists: [] }] }], "a flowchart: a numbered list, each node an item");
// Small text, looks, ticks.
assert.deepEqual(degrade([{ type: "note", html: "small" }]).blocks, [{ type: "paragraph", html: "small" }], "small text: text");
assert.deepEqual(degrade([{ type: "heading2", html: "h", color: "doc-text-red doc-align-center doc-indent-1" }]).blocks, [{ type: "heading2", html: "h" }], "a block's color, alignment and indent go");
assert.deepEqual(degrade([{ type: "bullets", blocks: [{ type: "item", html: "a", checked: true, lists: [{ type: "todo", blocks: [{ type: "item", html: "b", checked: true, lists: [] }] }] }] }]).blocks,
  [{ type: "bullets", blocks: [{ type: "item", html: "a", lists: [{ type: "todo", blocks: [{ type: "item", html: "b", checked: true, lists: [] }] }] }] }], "a tick in a bulleted list goes; a to-do list's stays");
assert.deepEqual(degrade([{ type: "numbers", start: "3", blocks: [{ type: "item", html: "c", lists: [] }] }]).blocks, [{ type: "numbers", start: "3", blocks: [{ type: "item", html: "c", lists: [] }] }], "a numbered list's start kept");
// A table.
const table = degrade([{ type: "table", id: "t", rows: [["A", "B"], ['<ul><li>x</li><li>y</li></ul>'], ["1", "2"]], spans: [[[1, 1], [2, 1]], [[1, 1]], [[1, 1], [1, 1]]], column: true, widths: [100, 200], numbers: false, chart: "k", looks: [["doc-align-center doc-text-red", ""], [""], ["doc-bold", "doc-valign-middle"]] }]).blocks[0];
assert.deepEqual(table, {
  type: "table", id: "t",
  rows: [["A", "B"], ["- x<br>- y", ""], ["1", "2"]],
  header: true,
  looks: [["doc-bold doc-highlight-gray doc-align-center", "doc-bold doc-highlight-gray"], ["doc-align-center", ""], ["doc-align-center", ""]],
}, "a table: merged cells separate, a cell's list its lines, its header row on, a column aligned as its header cell, no header column, widths, numbers, chart key or cell looks");
assert.deepEqual(degrade([{ type: "table", rows: [["<ol start=\"2\"><li>a</li><li>b</li></ol>tail", '<img src="x.png" alt="图 &amp; 字">']] }]).blocks[0].rows, [["2. a<br>3. b<br>tail", "图 &amp; 字"]], "a numbered list's numbers in a cell; a picture its words");
// An image, a code block, a file, a bookmark, an embed.
assert.deepEqual(degrade([{ type: "image", id: "i", src: "assets/a.png", alt: "A", caption: "说明 <em>x</em>", classes: ["doc-align-right"], span: 0.5, original: "assets/o.png", crop: "1,2,3,4" }]).blocks,
  [{ type: "image", id: "i", src: "assets/a.png", alt: "A", span: 0.5 }, { type: "paragraph", html: "说明 <em>x</em>" }], "an image: no crop, a block's alignment no side of it, its width kept, its caption a paragraph after it");
assert.deepEqual(degrade([{ type: "image", src: "a.png", classes: ["doc-image--right", "x"], span: 0.4567 }]).blocks, [{ type: "image", src: "a.png", classes: ["doc-image--right"], span: 0.456 }], "an image's side kept, its width the share its written width in pixels is (325 of 712)");
assert.deepEqual(degrade([{ type: "image", src: "https://e.com/a.png", caption: "" }]).blocks, [{ type: "image", src: "https://e.com/a.png" }], "one with no caption: no paragraph");
assert.deepEqual(degrade([{ type: "code", id: "c", text: "x = 1", language: "python", title: "a.py", lineStart: 12 }]).blocks, [{ type: "code", id: "c", text: "x = 1", language: "python" }], "a code block: no title, no first line's number");
assert.deepEqual(degrade([{ type: "file", href: "assets/r.pdf", name: "报告.pdf", caption: "" }, { type: "bookmark", href: "https://e.com/a?b=1&c=2", title: "E", caption: "" }, { type: "embed", src: "https://www.youtube.com/embed/x", caption: "" }]).blocks, [
  { type: "paragraph", html: "报告.pdf" },
  { type: "paragraph", html: '<a href="https://e.com/a?b=1&amp;c=2">E</a>' },
  { type: "paragraph", html: '<a href="https://www.youtube.com/embed/x">https://www.youtube.com/embed/x</a>' },
], "a file (its words: its address no web one), a bookmark and an embed: a paragraph of their link");
// What has no way: left out, counted.
assert.deepEqual(degrade([{ type: "paragraph", html: "kept" }, { type: "database", rows: [] }, { type: "figure" }, { type: "installed", id: "x" }, { type: "dialog" }, { type: "copy", kind: "figure", unit: 2, report: "r", text: "", html: "" }]),
  { blocks: [{ type: "paragraph", html: "kept" }], dropped: 5 }, "a database, a chart, a custom block, a detail card and a copy carrying no data: left out, counted");
// A copy of an image or a table (made of its unit on its own page, of what it carries on another) stays a copy.
const imageCopy = { type: "copy", kind: "image", unit: 4, report: "r", text: "", html: "" };
assert.deepEqual(degrade([imageCopy]).blocks, [imageCopy], "a copy of an image carrying no data (one of this page's): as it is");
assert.deepEqual(degrade([{ ...imageCopy, data: { type: "image", src: "assets/a.png", caption: "说明", span: 0.5 } }]).blocks,
  [{ ...imageCopy, data: { type: "image", src: "assets/a.png", span: 0.5 } }, { type: "paragraph", html: "说明" }], "one carrying an image with a caption: what it carries degraded (its width kept), its caption a paragraph after it");
assert.deepEqual(degrade([{ type: "copy", kind: "table", unit: 5, report: "r", text: "", html: "", data: { type: "table", rows: [["a"]], widths: [100] } }]).blocks,
  [{ type: "copy", kind: "table", unit: 5, report: "r", text: "", html: "", data: { type: "table", rows: [["a"]], header: true, looks: [["doc-bold doc-highlight-gray"]] } }], "a table's copy: its data degraded");
// Words of every text degraded too.
assert.deepEqual(degrade([{ type: "paragraph", html: 'a <u>b</u> <span class="doc-text-red">c</span>' }]).blocks, [{ type: "paragraph", html: "a b c" }], "a block's words degraded");

// ---------- degradeInline ----------
const inline = (html) => degradeInline(html, MD);
assert.equal(inline("plain words"), "plain words");
const same = '<strong>b</strong> <em>i</em> <s>s</s> <code>c</code> <a href="https://e.com">l</a> <span class="doc-math-inline">\\(x\\)</span><br>';
assert.equal(inline(same), same, "Markdown's marks, a formula and a line break kept, the same characters");
assert.equal(inline('a <u class="doc-underline-blue">b</u> <ins>c</ins>'), "a b c", "an underline: its words");
assert.equal(inline("x<sup>2</sup> H<sub>2</sub>O <mark>m</mark>"), "x2 H2O m", "superscript, subscript and <mark>: their words");
assert.equal(inline('<span class="doc-text-red doc-highlight-blue">c</span> <span class="keep doc-text-red" title="t">d</span>'), 'c <span class="keep" title="t">d</span>', "the kit's ink classes go, a span's other classes and attributes stay");
assert.equal(inline('<a class="doc-link-mention" href="https://e.com/x"><img class="doc-link-mention-icon" src="assets/i.png" alt="">E</a>'), '<a href="https://e.com/x">E</a>', "a link shown with its icon: a plain link of its words");
assert.equal(inline('<a class="doc-link-mention" href="../doc-ab12cd34/doc.html"><span class="doc-link-mention-icon"></span>页面</a> and <a class="doc-link-mention"></a>end'), "页面 and end", "a page block: its words; one left empty: nothing");
assert.equal(inline('<a class="doc-dialog-trigger" href="#card">entry</a>'), "entry", "a detail card's entry: its words");
assert.equal(inline('<span class="doc-md-atom" data-md-kind="footnote" data-md="ab"><sup>1</sup></span> <u>u</u>'), '<span class="doc-md-atom" data-md-kind="footnote" data-md="ab"><sup>1</sup></span> u', "what a read-only atom holds stays as it is");
assert.equal(degradeInline("<u>x</u>", null), "<u>x</u>", "no profile: as it is");
assert.equal(inline("a <code>x<strong>y</strong><em>z</em><s>w</s></code> <strong>b</strong>"), "a <code>xyzw</code> <strong>b</strong>", "marks inside a code (codeMarks, none of Markdown's): their words, the code one piece; a mark outside it kept");
assert.equal(degradeInline("<code>x<strong>y</strong></code>", null), "<code>x<strong>y</strong></code>", "no profile: a mark inside a code kept");
// A Gallery document's link over words and half a code (the link in the code, marks.mjs keepingCode) pasted: the code's link
// around the whole code ([`…`](url), what Markdown writes), the code one piece; links of two addresses in it its first's.
assert.equal(inline('这份<a href="https://x.example/">文档是 </a><code><a href="https://x.example/">{ rootId, blo</a>cks, key }</code>，块'),
  '这份<a href="https://x.example/">文档是 </a><a href="https://x.example/"><code>{ rootId, blocks, key }</code></a>，块', "a link in a code: around the whole code");
assert.equal(inline('<code>a<a href="https://a/">b</a>c<a href="https://b/">d</a></code>'), '<a href="https://a/"><code>abcd</code></a>', "two links in it: the first around it, the words all there");
assert.equal(inline('<a href="https://o/">x <code>a<a href="https://i/">b</a></code> y</a>'), '<a href="https://o/">x <code>ab</code> y</a>', "in a link already: the link in it gone, its words kept");
assert.equal(inline('<kbd>x<strong>y</strong></kbd> <samp><a href="https://s/">z</a></samp>'), '<kbd>xy</kbd> <a href="https://s/"><samp>z</samp></a>', "a <kbd> and a <samp> (code on the page: markOf) as a <code>");
assert.equal(inline('<span class="doc-md-atom" data-md="x"><code><a href="https://q/">k</a></code></span>'), '<span class="doc-md-atom" data-md="x"><code><a href="https://q/">k</a></code></span>', "what an atom holds: as it is");
assert.equal(degradeInline('<code><a href="https://x/">a</a>b</code>', null), '<code><a href="https://x/">a</a>b</code>', "no profile: a link in a code kept");
assert.equal(degradeCell("<ul><li>a</li><li>b<ul><li>c</li></ul></li></ul>", MD), "- a<br>- b<br>- c", "a cell's nested list: each item a line");
// An Obsidian vault's Markdown (S5, ob-marks): highlights and no colors, its ==…== of Obsidian's six colours kept (a pasted one, the
// format bar's 高亮), every other ink class gone; a plain folder's none.
const VAULT = profileOf("markdown", { obsidian: true });
assert.equal(hasFeature(VAULT, "highlight"), true, "a vault's Markdown has highlights");
assert.equal(hasFeature(VAULT, "color"), false, "and no colors");
// (md-highlight: a vault has no highlight block, so no colour of one, highlightColor.)
assert.equal(hasFeature(VAULT, "highlightColor"), false, "and no highlight block's colour");
for (const feature of Object.keys(FEATURES)) if (feature !== "highlight" && feature !== "highlightColor") assert.equal(hasFeature(VAULT, feature), hasFeature(MD, feature), `a vault's ${feature} as Markdown's`);
assert.equal(degradeInline('<span class="doc-highlight-yellow">a</span> <span class="doc-highlight-red">b</span> <span class="doc-highlight-pink">c</span> <span class="doc-text-red">d</span>', VAULT),
  '<span class="doc-highlight-yellow">a</span> <span class="doc-highlight-red">b</span> c d', "a vault keeps Obsidian's six highlights");
assert.equal(degradeInline('<span class="doc-highlight-yellow doc-text-red">a</span>', VAULT), "a", "a highlight with a text color: its words");
assert.equal(inline('<span class="doc-highlight-yellow">a</span>'), "a", "a plain folder's: its words");

// ---------- the page's profile (jsdom): the ways to a type, the pasted marks ----------
{
  const dom = new JSDOM(`<!doctype html><html><head></head><body><main class="doc-page" data-doc-id="r" data-ge-box="0" data-ge-box-kind="main">
    <p contenteditable="true" data-ge-block="1" data-ge-unit="1" data-ge-unit-kind="paragraph">正文</p>
    <p contenteditable="true" data-ge-block="2" data-ge-unit="2" data-ge-unit-kind="paragraph"></p>
    <ul data-ge-unit="3" data-ge-unit-kind="list" data-ge-box="1" data-ge-box-kind="list"><li contenteditable="true" data-ge-block="3" data-ge-unit="4" data-ge-unit-kind="item">项</li></ul>
  </main></body></html>`);
  const saved = { document: globalThis.document, Node: globalThis.Node, getSelection: globalThis.getSelection };
  Object.assign(globalThis, { document: dom.window.document, Node: dom.window.Node, getSelection: () => dom.window.getSelection() });
  try {
    const profile = await import("../../src/editor/page/profile.mjs");
    const { build } = await import("../../src/editor/page/clipboard/own/blocks.mjs");
    const { entriesOf } = await import("../../src/editor/page/outline/read.mjs");
    const { belowTargets, containerTargets, headingShifts, typedTargets, turnTargets } = await import("../../src/editor/page/convert.mjs");
    const { pastedLines } = await import("../../src/editor/page/core.mjs");
    const doc = dom.window.document;
    const [text, empty] = doc.querySelectorAll("p");
    const list = doc.querySelector("ul");
    const words = (nodes) => nodes.map((node) => (node.nodeType === 3 ? node.data : node.outerHTML)).join("");
    const pasted = '<u>u</u> <sup>2</sup> <span class="doc-text-red">c</span> <span style="text-decoration: underline">s</span> <b>b</b>';
    // No profile: a Gallery document's page, as before profiles.
    assert.equal(profile.pageProfile(), null);
    assert.ok(typedTargets(empty, true).includes("callout") && belowTargets(text).includes("details"), "a Gallery document offers its own blocks");
    assert.ok(profile.allows("columns") && profile.takesFile({ type: "application/pdf" }));
    assert.match(words(pastedLines(doc, pasted)[0]), /<u>u<\/u>/, "an underline pasted on a Gallery document stays");
    const copied = { type: "heading6", html: "标题" };
    assert.equal(build(doc, copied).localName, "h4", "a Markdown block pasted in Gallery uses the last level it offers");
    // The Markdown profile.
    profile.setProfile("markdown");
    const main = doc.querySelector("main");
    main.setAttribute("data-md-page", "");
    for (const level of [4, 5, 6]) main.append(build(doc, { ...copied, type: "heading" + level }));
    assert.deepEqual(entriesOf(main).map((entry) => entry.level), [4, 5, 6], "pasted headings keep their depth in the outline");
    assert.deepEqual(headingShifts(main, "down").map(({ type, bold }) => [type, bold]), [["heading5", false], ["heading6", false], ["paragraph", true]]);
    assert.deepEqual(headingShifts(main, "up").map(({ type }) => type), ["heading3", "heading4", "heading5"]);
    assert.equal(doc.documentElement.getAttribute("data-ge-profile"), "markdown");
    const offered = typedTargets(empty, true);
    for (const type of ["paragraph", "heading1", "heading4", "heading5", "heading6", "bullets", "numbers", "todo", "quote", "code", "math", "table", "divider", "image", "highlight"]) assert.ok(offered.includes(type), `"/" in an empty block offers ${type}`);
    for (const type of ["note", "callout", "details", "flowchart", "sheets", "database", "file", "bookmark", "embed"]) assert.ok(!offered.includes(type) && !belowTargets(text).includes(type), `nor ${type}, here or below`);
    assert.ok(!turnTargets(text).some((type) => !offersBlock(MD, type)), "a block turns into what Markdown has alone");
    assert.deepEqual(containerTargets(list).filter((type) => !offersBlock(MD, type)), [], "a list into another kind of list or paragraphs, never a flowchart");
    assert.ok(!profile.allows("columns") && !profile.allows("color") && !profile.allows("tableMerge"));
    assert.ok(profile.takesFile({ type: "image/png" }) && !profile.takesFile({ type: "application/pdf" }), "a picture taken, another file not");
    assert.equal(words(pastedLines(doc, pasted)[0]), "u 2 c s <strong>b</strong>", "pasted marks Markdown has not: their words (core.mjs markOf)");
    profile.setProfile(null);
    assert.ok(typedTargets(empty, true).includes("callout"), "back to none");
  } finally {
    Object.assign(globalThis, saved);
  }
}

// ---------- the writer's degrading (src/formats/markdown/degrade.mjs) ----------
const page = (body) => `<!doctype html><html><head></head><body><main class="doc-page" data-doc-id="abcd1234">\n<header class="doc-header"><h1 class="doc-title">t</h1></header>\n${body}\n</main></body></html>`;
const mainOf = (text) => /<main[^>]*>\n<header[^]*?<\/header>\n([^]*)\n<\/main>/.exec(text)[1];
{
  const plain = page('<p data-block-id="aaaaaaa1">Words <strong>b</strong> <span class="doc-md-atom" data-md="x"><sup>1</sup></span>.</p>\n<ul class="doc-todo" data-block-id="aaaaaaa2">\n<li data-block-id="aaaaaaa3" data-checked>t</li>\n</ul>');
  assert.deepEqual(degradeView(plain), { text: plain, changed: false, tables: [], pictures: [] }, "a result Markdown writes: as it is (no table: no table's looks; no embed: no side)");
  const out = (body) => mainOf(degradeView(page(body)).text);
  assert.equal(out('<ul data-block-id="aaaaaaa2">\n<li data-block-id="aaaaaaa3" data-checked="">t</li>\n</ul>'), '<ul data-block-id="aaaaaaa2">\n<li data-block-id="aaaaaaa3">t</li>\n</ul>', "an item's tick in a list no to-do list: gone");
  assert.equal(out('<p class="doc-text-red doc-align-center" data-block-id="aaaaaaa1">a <u>b</u></p>'), '<p data-block-id="aaaaaaa1">a b</p>', "a block's looks and an underline: gone");
  assert.equal(out('<div class="doc-callout" data-block-id="aaaaaaa1">\n<p data-block-id="aaaaaaa2">x</p>\n</div>'), '<blockquote data-md-alert="note" data-block-id="aaaaaaa1">\n<p data-block-id="aaaaaaa2">x</p>\n</blockquote>', "a callout: GitHub's alert, its id carried (stage P2e)");
  assert.equal(out('<section class="doc-section" data-block-id="aaaaaaa1"><p data-block-id="aaaaaaa2">x</p><h2 data-block-id="aaaaaaa3">y</h2></section>'), '<p data-block-id="aaaaaaa2">x</p><h2 data-block-id="aaaaaaa3">y</h2>', "a section: its blocks");
  assert.equal(out('<p class="doc-note" data-block-id="aaaaaaa1">small</p>'), '<p data-block-id="aaaaaaa1">small</p>', "small text: text");
  assert.equal(out('<div class="doc-code doc-code--folded" data-language="js" data-line-start="3" style="--doc-code-height: 80px" data-block-id="aaaaaaa1"><div class="doc-code-title"></div><pre><code>x</code></pre></div>'), '<div class="doc-code" data-language="js" data-block-id="aaaaaaa1"><pre><code>x</code></pre></div>', "a code block's fold, first line's number and height: gone; its empty title too (a fence has none: the view's code block has no title, render.mjs)");
  assert.equal(out('<div class="doc-code" data-block-id="aaaaaaa1"><div class="doc-code-title">a.js</div><pre><code>x &lt; y</code></pre></div>'), '<div class="doc-code" data-block-id="aaaaaaa1"><pre><code>x &lt; y</code></pre></div>', "its title: gone");
  const captioned = out('<figure class="doc-image doc-align-right" style="--doc-span: 0.5" data-block-id="aaaaaaa1"><img src="a.png" alt="A"><figcaption>说明</figcaption></figure>');
  assert.match(captioned, /^<figure class="doc-image" style="--doc-span: 0.5" data-block-id="aaaaaaa1"><img src="a.png" alt="A"><figcaption><\/figcaption><\/figure><p data-block-id="[a-z][a-z0-9]{7}">说明<\/p>$/, "an image's caption a paragraph after it, a new id of the editor's shape; its width kept (a block's alignment is no image's side: gone)");
  assert.equal(out('<figure class="doc-image doc-image--right" style="--doc-span: 0.4567; color: red" data-block-id="aaaaaaa1"><img src="a.png" alt="A"><figcaption></figcaption></figure>'), '<figure class="doc-image doc-image--right" data-block-id="aaaaaaa1" style="--doc-span: 0.456"><img src="a.png" alt="A"><figcaption></figcaption></figure>', "an image's side kept, its width the share its written width in pixels is (325 of 712), any other style gone");
  assert.equal(out('<figure class="doc-image doc-image--left" style="--doc-span: 0.5" data-block-id="aaaaaaa1"><img src="a.png" alt="A" data-md-wiki=""><figcaption></figcaption></figure>'), '<figure class="doc-image doc-image--left" style="--doc-span: 0.5" data-block-id="aaaaaaa1"><img src="a.png" alt="A" data-md-wiki=""><figcaption></figcaption></figure>', "an embed of Obsidian's (![[a.png]]): its side and width kept since S8 (`![[a.png|356]]`, its side the note's)");
  // The shape a height gave: a vault's alone (Obsidian's `|60x40`), kept with the width it goes with (S8's check: a shape of
  // another width, or in a plain folder, gone; the file writes the width alone).
  const shaped = (style) => page(`<figure class="doc-image" style="${style}" data-block-id="aaaaaaa1"><img src="a.png" alt="A" data-md-wiki=""><figcaption></figcaption></figure>`);
  const inVault = (body) => mainOf(degradeView(body, { obsidian: true }).text);
  assert.equal(inVault(shaped("--doc-span: 0.084; --doc-image-ratio: 60 / 40; color: red")), '<figure class="doc-image" data-block-id="aaaaaaa1" style="--doc-span: 0.084; --doc-image-ratio: 60 / 40"><img src="a.png" alt="A" data-md-wiki=""><figcaption></figcaption></figure>', "the shape a height gave kept with its width (`![[a.png|60x40]]`)");
  assert.equal(inVault(shaped("--doc-span: 0.126; --doc-image-ratio: 60 / 40")), '<figure class="doc-image" data-block-id="aaaaaaa1" style="--doc-span: 0.126"><img src="a.png" alt="A" data-md-wiki=""><figcaption></figcaption></figure>', "a shape of another width: gone, the width alone");
  assert.equal(out('<figure class="doc-image" style="--doc-span: 0.084; --doc-image-ratio: 60 / 40" data-block-id="aaaaaaa1"><img src="a.png" alt="A"><figcaption></figcaption></figure>'), '<figure class="doc-image" data-block-id="aaaaaaa1" style="--doc-span: 0.084"><img src="a.png" alt="A"><figcaption></figcaption></figure>', "outside a vault: no shape");
  assert.equal(out('<figure class="doc-image" style="--doc-image-ratio: 60 / 40" data-block-id="aaaaaaa1"><img src="a.png" alt="A"><figcaption></figcaption></figure>'), '<figure class="doc-image" data-block-id="aaaaaaa1"><img src="a.png" alt="A"><figcaption></figcaption></figure>', "a shape of no width: gone");
  assert.equal(out('<div class="doc-table-wrap" data-block-id="aaaaaaa1"><table class="doc-table"><tbody><tr><td colspan="2">A</td></tr><tr><td>1</td><td>2</td></tr></tbody></table></div>'),
    '<div class="doc-table-wrap" data-block-id="aaaaaaa1"><table class="doc-table"><thead><tr><th class="doc-bold doc-highlight-gray">A</th><th class="doc-bold doc-highlight-gray"></th></tr></thead><tbody><tr><td>1</td><td>2</td></tr></tbody></table></div>', "a table: its header row on, its merged cell separate");
  const flow = '<ol class="doc-flow" data-block-id="aaaaaaa1"><li data-block-id="aaaaaaa2"><p data-block-id="aaaaaaa3">x</p></li></ol>';
  assert.equal(out(flow), flow, "a flowchart, which it does not read: left (put refuses it)");
}

// ---------- through a folder's edit service: what was degraded, the receipt's to tell ----------
{
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "gallery-profile-"));
  const target = path.join(temporary, "a.md");
  const service = (text) => {
    const format = markdownFormat({
      adapter: { view, put, normalForm },
      optionsOf: (slug) => (slug === "doc-aaaaaaaa" ? { doc: slug, name: "a.md" } : null),
      idsDirectory: path.join(temporary, "ids"),
      write: (to, written, options) => writeAtomic(to, written, options),
    });
    const store = {
      valid: (slug) => slug === "doc-aaaaaaaa",
      fileOf: (slug) => (slug === "doc-aaaaaaaa" ? target : null),
      idOf: (to) => (path.resolve(to) === path.resolve(target) ? "doc-aaaaaaaa" : null),
      isSource: (to) => path.resolve(to) === path.resolve(target),
      bornOf: async () => 0,
      read: (to) => fs.readFile(to, "utf8").catch(() => null),
      write: (to, written, options) => writeAtomic(to, written, options),
      folderOf: () => temporary,
    };
    const documents = createDocumentService({ data: path.join(temporary, "data"), logger: { warn() {}, info() {} } });
    const mount = documents.mount({
      id: "fp-markdownprofile",
      kind: "folder",
      placeOf: (slug) => (slug === "doc-aaaaaaaa" ? makePlace({ fileId: slug, folderId: "fp-markdownprofile", sourcePath: target, baseDir: temporary, resourceRoot: temporary, locationRevision: "1", relativePath: "a.md" }) : null),
      allowed: (to) => path.resolve(to) === path.resolve(target),
    });
    return fs.writeFile(target, text).then(() => mount.engine({ token: "a".repeat(32), stateDirectory: temporary, format, store }));
  };
  const { createCommits } = await import("../../src/editor/page/commit.mjs");
  const { captureLayout, prepareBlock } = await import("../../src/editor/page/core.mjs");
  const { convertContainer } = await import("../../src/editor/page/convert.mjs");
  const opened = async (edits) => {
    const report = await edits.read("doc-aaaaaaaa");
    const { html, map } = instrument(report.text);
    edits.opened(report.text);
    const window = new JSDOM(html).window;
    const { document } = window;
    const baselines = new Map();
    for (const block of map.blocks) baselines.set(block.id, prepareBlock(document.querySelector(`[data-ge-block="${block.id}"]`), block));
    let layout = captureLayout(document, map);
    const commits = createCommits({ root: document, map, baselines, units: new Map(), boxes: new Map(), getLayout: () => layout, setLayout: (next) => (layout = next) });
    let known = report.version;
    return {
      document, window,
      host: (words) => [...document.querySelectorAll("[data-ge-block]")].find((node) => node.textContent.includes(words)),
      async commit() {
        const built = commits.build();
        const [status, receipt] = await edits.handleCommit({ slug: "doc-aaaaaaaa", opening: map.version, known, ...built.request }, Date.now() + 10000);
        assert.equal(status, 200, JSON.stringify(receipt));
        known = receipt.version;
        commits.apply(built.pending, receipt);
        return receipt;
      },
    };
  };
  // A to-do list turned bullets (the page keeps its ticks): the file's items with none.
  const todo = await service("- [x] done\n- [ ] open\n");
  const one = await opened(todo);
  const saved = { document: globalThis.document, Node: globalThis.Node };
  Object.assign(globalThis, { document: one.document, Node: one.window.Node });
  try {
    convertContainer(one.host("done").closest("ul"), "bullets");
  } finally {
    Object.assign(globalThis, saved);
  }
  const turned = await one.commit();
  assert.equal(turned.wrote, true, "written");
  assert.ok(!turned.texts.some((entry) => entry.status === "conflict"), "no conflict");
  assert.equal(await fs.readFile(target, "utf8"), "- done\n- open\n", "the items with no tick");
  assert.equal(turned.version, (await todo.read("doc-aaaaaaaa")).version, "the receipt's version the file's view's");
  await todo.drain();
  // An address typed: written as typed, the page told it is a link (merged, with the file's words).
  const typed = await service("A plain paragraph here.\n");
  const two = await opened(typed);
  two.host("A plain").innerHTML = "A https://example.com here.";
  const linked = await two.commit();
  assert.equal(linked.wrote, true);
  assert.equal(await fs.readFile(target, "utf8"), "A https://example.com here.\n");
  const merged = linked.texts.find((entry) => entry.status === "merged");
  assert.ok(merged && /<a href="https:\/\/example\.com">https:\/\/example\.com<\/a>/.test(merged.html), `the page told the words as the file has them, the link (${JSON.stringify(linked.texts)})`);
  await typed.drain();
  await fs.rm(temporary, { recursive: true, force: true });
}

console.log("Checked the Markdown profile and its degrading: what a Markdown page offers and has, each rule of degradeBlocks, degradeInline and degradeCell, the page's profile asked by the ways to a type and the pasted marks, the writer's degrading of the engine's result (a unit it cannot read left alone), and through a folder's edit service a to-do list turned bullets written with no tick and an address typed written and told the page as its link.");
