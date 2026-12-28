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
for (const type of ["paragraph", "heading1", "heading4", "heading5", "heading6", "bullets", "numbers", "todo", "item", "quote", "code", "math", "table", "divider", "image", "highlight", "callout", "details"]) assert.ok(offersBlock(MD, type), `Markdown offers ${type}`);
// A disclosure (0.5.2's notes 6.5: GitHub's `<details><summary>`, src/formats/markdown/wraps.mjs), a vault's too; its title plain words.
assert.ok(offersBlock(profileOf("markdown", { obsidian: true }), "details"), "a vault offers a disclosure");
// Its 提示块 is Gallery's callout (0.5.2's notes 6.2: `> [!WARNING]`, `> [!callout]`); a vault's Obsidian's callout.
assert.ok(!offersBlock(MD, "githubAlert") && !offersBlock(MD, "obsidianCallout") && !offersBlock(profileOf("markdown", { obsidian: true }), "callout") && offersBlock(profileOf("markdown", { obsidian: true }), "obsidianCallout"), "a callout of no vault, Obsidian's of a vault");
assert.ok(!offersBlock(profileOf("markdown", { obsidian: true }), "highlight"), "a vault offers no highlight block: Obsidian's callout of that type (md-highlight)");
for (const type of ["note", "flowchart", "section", "columns", "sheets", "database", "dialog", "installed", "installed:x"]) assert.ok(!offersBlock(MD, type), `Markdown offers no ${type}`);
// A file, a bookmark and an embed since 052-md-links (0.5.2's notes 6.5: a link and `<!-- gallery:file -->` after it, tests/unit/markdown-cards.mjs).
for (const type of ["file", "bookmark", "embed"]) assert.ok(offersBlock(MD, type), `Markdown offers ${type}`);
// A 可视化块 (0.5.2, md-visual-blocks: a code block of the language gallery, ```gallery), in a vault too, and in a Gallery document.
assert.ok(offersBlock(MD, "visual") && offersBlock(profileOf("markdown", { obsidian: true }), "visual") && offersBlock(null, "visual"), "every page offers a 可视化块");
// An image's width and side are Markdown's too (md-blocks, 2026-12-13: the HTML GitHub and Obsidian both read, pictures.mjs),
// and a table's looks (the file's note of them: table-looks.mjs, tests/unit/markdown-table-looks.mjs).
// A highlight block's background color too (md-highlight: `[!highlight|yellow]`), but no other color. A table's merged cells
// and its header row switched off too (052-md-table-merge: the note's `merged` and `headerRow`). A list and a picture in a table's cell
// too (052-md-table-cells: <ul><li>…</li></ul> and ![alt](src), tests/unit/markdown-table-cells.mjs). A code block's wrap switch
// (0.5.2, view-state: the reader's reading state, never in the .md), its title and its folds (0.5.2's notes 6.4: its fence's
// title="…" and showtitle=false; a folded block the reader's). An image's caption and crop too (052-md-image: a figure, the
// note's `image` lines), its caption plain words (no captionMarks). An underline and the colors of words (052-md-marks: <u>, <span
// style>, tests/unit/markdown-marks.mjs), no underline's own color or weight and no colors of blocks. A paragraph's and a heading's
// alignment and indent (052-md-align: a run's <div align="center" style="margin-left: 2em">, tests/unit/markdown-align.mjs).
const MARKDOWN_HAS = ["align", "indent", "imageWidth", "imageAlign", "imageCaption", "imageCrop", "tableMerge", "tableHeaderRow", "tableWidths", "tableHeaderColumn", "tableCellLooks", "tableColor", "tableAlign", "tableSize", "highlightColor", "tableCellLists", "tableCellPictures", "codeWrap", "codeTitle", "codeFold", "files", "linkViews", "mentions", "underline", "color"];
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
// A callout: itself on a Markdown page of no vault, its type kept, its color gone (0.5.2: `> [!callout]`, `> [!WARNING]`; in a
// vault Obsidian's callout of its type's name: tests/unit/callout-types.mjs); a highlight block itself (md-highlight:
// tests/unit/markdown-highlight.mjs); a quote holds any block.
assert.deepEqual(degrade([{ type: "callout", id: "c", color: "doc-highlight-blue", blocks: [{ type: "paragraph", id: "p1", html: "one" }, { type: "bullets", blocks: [{ type: "item", html: "i", lists: [] }] }, { type: "paragraph", id: "p2", html: "two" }] }]).blocks, [
  { type: "callout", id: "c", blocks: [{ type: "paragraph", id: "p1", html: "one" }, { type: "bullets", blocks: [{ type: "item", html: "i", lists: [] }] }, { type: "paragraph", id: "p2", html: "two" }] },
], "a callout: itself, its id, no color");
assert.deepEqual(degrade([{ type: "callout", alert: "warning", blocks: [{ type: "paragraph", html: "w" }] }]).blocks, [{ type: "callout", alert: "warning", blocks: [{ type: "paragraph", html: "w" }] }], "a callout of a type: its type kept");
const highlighted = degrade([{ type: "highlight", id: "h", color: "doc-highlight-blue doc-text-red", blocks: [{ type: "icon", icon: "💡" }, { type: "paragraph", html: "note" }] }]);
assert.deepEqual(highlighted, { blocks: [{ type: "highlight", id: "h", color: "doc-highlight-blue", blocks: [{ type: "icon", icon: "💡" }, { type: "paragraph", html: "note" }] }], dropped: 0 }, "a highlight block: itself, its emoji and its background alone");
assert.deepEqual(degrade([{ type: "quote", blocks: [{ type: "paragraph", html: "a" }, { type: "heading3", html: "h" }] }]).blocks,
  [{ type: "quote", blocks: [{ type: "paragraph", html: "a" }, { type: "heading3", html: "h" }] }], "a quote holding a heading: kept (a quote is a box of blocks, stage P2e)");
// A disclosure: itself (0.5.2's notes 6.5), its title plain words, its color gone, its blocks degraded.
assert.deepEqual(degrade([{ type: "details", id: "d", html: "<em>Title</em> &amp; more", color: "doc-highlight-blue", open: true, blocks: [{ type: "note", html: "inside" }] }]).blocks,
  [{ type: "details", id: "d", html: "Title &amp; more", open: true, blocks: [{ type: "paragraph", html: "inside" }] }], "a disclosure: itself, its title plain words, no color, its open kept");
// Where a profile offers none (no Markdown page now: one made for the check), a list of one item.
const NO_DETAILS = { ...MD, blocks: new Set([...MD.blocks].filter((type) => type !== "details")) };
const undisclosed = (blocks) => degradeBlocks(blocks, NO_DETAILS).blocks;
assert.deepEqual(undisclosed([{ type: "details", id: "d", html: "Title", blocks: [{ type: "paragraph", html: "inside" }] }]),
  [{ type: "bullets", id: "d", blocks: [{ type: "item", html: "Title", lists: [{ type: "paragraph", html: "inside" }] }] }], "of a profile of none: a bulleted list of one item, its title the words, its blocks the item's");
assert.deepEqual(undisclosed([{ type: "details", html: "", blocks: [{ type: "paragraph", html: "first" }, { type: "code", text: "x" }] }]),
  [{ type: "bullets", blocks: [{ type: "item", html: "first", lists: [{ type: "code", text: "x" }] }] }], "one of no title: its first paragraph the item's words (an item of no words holding blocks has no way in Markdown)");
assert.deepEqual(undisclosed([{ type: "details", html: "", blocks: [{ type: "code", text: "x" }] }]), [{ type: "code", text: "x" }], "of no title and no paragraph: its blocks");
// A flowchart: a numbered list.
assert.deepEqual(degrade([{ type: "flowchart", blocks: [{ type: "step", blocks: [{ type: "icon" }, { type: "paragraph", html: "<strong>Step</strong>" }, { type: "paragraph", html: "how" }] }, { type: "item", html: "short", lists: [] }] }]).blocks,
  [{ type: "numbers", blocks: [{ type: "item", html: "<strong>Step</strong>", lists: [{ type: "paragraph", html: "how" }] }, { type: "item", html: "short", lists: [] }] }], "a flowchart: a numbered list, each node an item");
// Small text, looks, ticks.
assert.deepEqual(degrade([{ type: "note", html: "small" }]).blocks, [{ type: "paragraph", html: "small" }], "small text: text");
assert.deepEqual(degrade([{ type: "heading2", html: "h", color: "doc-text-red doc-align-center doc-indent-1" }]).blocks, [{ type: "heading2", html: "h", color: "doc-align-center doc-indent-1" }], "a block's color goes, its alignment and indent stay (052-md-align: a run's <div align>)");
assert.deepEqual(degrade([{ type: "bullets", blocks: [{ type: "item", html: "a", checked: true, lists: [{ type: "todo", blocks: [{ type: "item", html: "b", checked: true, lists: [] }] }] }] }]).blocks,
  [{ type: "bullets", blocks: [{ type: "item", html: "a", lists: [{ type: "todo", blocks: [{ type: "item", html: "b", checked: true, lists: [] }] }] }] }], "a tick in a bulleted list goes; a to-do list's stays");
assert.deepEqual(degrade([{ type: "numbers", start: "3", blocks: [{ type: "item", html: "c", lists: [] }] }]).blocks, [{ type: "numbers", start: "3", blocks: [{ type: "item", html: "c", lists: [] }] }], "a numbered list's start kept");
// A table.
const pasted = { type: "table", id: "t", rows: [["A", "B"], ['<ul><li>x</li><li>y</li></ul>'], ["1", "2"]], spans: [[[1, 1], [2, 1]], [[1, 1]], [[1, 1], [1, 1]]], column: true, widths: [100, 200], numbers: false, chart: "k", looks: [["doc-align-center doc-text-red", ""], [""], ["doc-bold", "doc-valign-middle"]] };
assert.deepEqual(degrade([pasted]).blocks[0], {
  type: "table", id: "t",
  rows: [["A", "B"], ['<ul><li>x</li><li>y</li></ul>'], ["1", "2"]],
  looks: [["doc-align-center", ""], ["doc-align-center"], ["doc-align-center", ""]],
  spans: [[[1, 1], [2, 1]], [[1, 1]], [[1, 1], [1, 1]]],
}, "a table: its merged cells and its header row off kept (052-md-table-merge), a cell's list kept (052-md-table-cells), a column aligned as its first row's cell, no header column, widths, numbers, chart key or cell looks");
assert.deepEqual(degrade([{ ...pasted, header: true }]).blocks[0], {
  type: "table", id: "t",
  rows: [["A", "B"], ['<ul><li>x</li><li>y</li></ul>', ""], ["1", "2"]],
  header: true,
  looks: [["doc-bold doc-highlight-gray doc-align-center", "doc-bold doc-highlight-gray"], ["doc-align-center", ""], ["doc-align-center", ""]],
}, "its header row on: a merged cell of its first row reaching into the body its first row's part alone, the slot below an empty cell");
assert.equal(degrade([{ ...pasted, outside: true }]).blocks[0].header, true, "a table from another program: its header row on (GFM's), as before");
const merges = degrade([{ type: "table", rows: [["A", "B"], ["1", "2"]], header: true, spans: [[[1, 2], [1, 1]], [[1, 1], [1, 2]]], looks: [["doc-align-right", ""], ["", ""]] }]).blocks[0];
assert.deepEqual(merges.spans, [[[1, 2], [1, 1]], [[1, 1], [1, 2]]], "merged cells across, kept");
assert.deepEqual(merges.looks, [["doc-bold doc-highlight-gray doc-align-right", "doc-bold doc-highlight-gray"], ["doc-align-right", "doc-align-right"]], "each cell its first column's alignment (a column's its first row's cell's over it: A's over the first two)");
// A profile of no merged cells (none now: a Markdown page has them since 0.5.2): made separate, the words in the first slot.
const noMerge = { name: "x", blocks: new Set(["table"]), denies: new Set(["tableMerge", "tableHeaderRow"]), aside: new Set() };
assert.deepEqual(degradeBlocks([{ ...pasted }], noMerge).blocks[0], {
  type: "table", id: "t",
  rows: [["A", "B"], ['<ul><li>x</li><li>y</li></ul>', ""], ["1", "2"]],
  header: true,
  looks: [["doc-bold doc-highlight-gray doc-align-center", "doc-bold doc-highlight-gray"], ["doc-align-center", ""], ["doc-align-center", ""]],
}, "no tableMerge: merged cells separate; no tableHeaderRow: its header row on");
// A list a cell holds as such and a picture kept (052-md-table-cells: a Markdown page writes them as GitHub and Obsidian draw them);
// a list of a start, a to-do's ticks or a list in another its lines, as before; a profile of neither in a cell, its lines and words.
assert.deepEqual(degrade([{ type: "table", rows: [["<ol><li>a</li><li>b</li></ol>tail", '<img src="x.png" alt="图 &amp; 字">']] }]).blocks[0].rows, [["<ol><li>a</li><li>b</li></ol>tail", '<img src="x.png" alt="图 &amp; 字">']], "a list and a picture in a cell kept");
assert.deepEqual(degrade([{ type: "table", rows: [["<ol start=\"2\"><li>a</li><li>b</li></ol>tail", '<ul><li data-checked="">t</li></ul>']] }]).blocks[0].rows, [["2. a<br>3. b<br>tail", "- t"]], "a numbered list's numbers in a cell, a to-do's words: lines");
const noCells = { name: "x", blocks: new Set(["table"]), denies: new Set(["tableCellLists", "tableCellPictures"]), aside: new Set() };
assert.deepEqual(degradeBlocks([{ type: "table", rows: [["<ol><li>a</li><li>b</li></ol>tail", '<img src="x.png" alt="图 &amp; 字">']] }], noCells).blocks[0].rows, [["1. a<br>2. b<br>tail", "图 &amp; 字"]], "no lists or pictures in a cell: lines, a picture its words");
// An image, a code block, a file, a bookmark, an embed.
assert.deepEqual(degrade([{ type: "image", id: "i", src: "assets/a.png", alt: "A", caption: "说明 <em>x</em>", classes: ["doc-align-right"], span: 0.5, original: "assets/o.png", crop: "1,2,3,4" }]).blocks,
  [{ type: "image", id: "i", src: "assets/a.png", alt: "A", span: 0.5, caption: "说明 x" }], "an image: no crop the page never writes, a block's alignment no side of it, its width kept, its caption plain words (052-md-image)");
assert.deepEqual(degrade([{ type: "image", src: "assets/a.png", caption: "a<br>b <a href=\"https://e.com\">c</a>", original: "assets/o.png", crop: "10 0 80.5 100" }]).blocks,
  [{ type: "image", src: "assets/a.png", original: "assets/o.png", crop: "10 0 80.5 100", caption: "a b c" }], "its crop kept (the note's), its caption's line break a space and its link its words");
assert.deepEqual(degradeBlocks([{ type: "image", src: "a.png", caption: "说明 <em>x</em>", original: "o.png", crop: "1,2,3,4" }], null).blocks, [{ type: "image", src: "a.png", caption: "说明 <em>x</em>", original: "o.png", crop: "1,2,3,4" }], "no profile: as it is");
assert.deepEqual(degrade([{ type: "image", src: "a.png", classes: ["doc-image--right", "x"], span: 0.4567 }]).blocks, [{ type: "image", src: "a.png", classes: ["doc-image--right"], span: 0.456 }], "an image's side kept, its width the share its written width in pixels is (325 of 712)");
assert.deepEqual(degrade([{ type: "image", src: "https://e.com/a.png", caption: "" }]).blocks, [{ type: "image", src: "https://e.com/a.png" }], "one with no caption: no paragraph");
assert.deepEqual(degrade([{ type: "code", id: "c", text: "x = 1", language: "python", title: "a.py", lineStart: 12 }]).blocks, [{ type: "code", id: "c", text: "x = 1", language: "python", title: "a.py" }], "a code block: its title kept (its fence's title=\"…\", 0.5.2's notes 6.4), no first line's number");
assert.deepEqual(degrade([{ type: "code", id: "c", text: "x", title: "a.py", showTitle: false, wrap: false }]).blocks, [{ type: "code", id: "c", text: "x", title: "a.py", showTitle: false, wrap: false }], "a code block: its title row hidden and its scrolled lines kept (showtitle=false, wrap=false)");
// A title of both kinds of quote (a Gallery document's) pasted: its double quotes made single, as a copy writes it, so its fence
// can hold it (put.mjs refused the new block's write before: the review of 2026-12-20).
assert.deepEqual(degrade([{ type: "code", text: "x", title: 'it\'s "x"' }]).blocks, [{ type: "code", text: "x", title: "it's 'x'" }], "a code title of both kinds of quote: one a fence holds");
assert.deepEqual(degrade([{ type: "file", href: "assets/r.pdf", name: "报告.pdf", caption: "" }, { type: "bookmark", href: "https://e.com/a?b=1&c=2", title: "E", caption: "" }, { type: "embed", src: "https://www.youtube.com/embed/x", caption: "" }]).blocks, [
  { type: "file", href: "assets/r.pdf", name: "报告.pdf", caption: "" },
  { type: "bookmark", href: "https://e.com/a?b=1&c=2", title: "E", caption: "" },
  { type: "embed", src: "https://www.youtube.com/embed/x", caption: "" },
], "a file, a bookmark and an embed: themselves (052-md-links)");
{
  const noCards = { name: "x", blocks: new Set(["paragraph"]), denies: new Set(["cardParts"]), aside: new Set() };
  assert.deepEqual(degradeBlocks([{ type: "file", href: "assets/r.pdf", name: "报告.pdf", caption: "" }, { type: "bookmark", href: "https://e.com/a?b=1&c=2", title: "E", caption: "" }, { type: "embed", src: "https://www.youtube.com/embed/x", caption: "" }], noCards).blocks, [
    { type: "paragraph", html: "报告.pdf" },
    { type: "paragraph", html: '<a href="https://e.com/a?b=1&amp;c=2">E</a>' },
    { type: "paragraph", html: '<a href="https://www.youtube.com/embed/x">https://www.youtube.com/embed/x</a>' },
  ], "a profile offering none: a file (its words: its address no web one), a bookmark and an embed a paragraph of their link");
}
// What has no way: left out, counted.
assert.deepEqual(degrade([{ type: "paragraph", html: "kept" }, { type: "database", rows: [] }, { type: "figure" }, { type: "installed", id: "x" }, { type: "dialog" }, { type: "copy", kind: "figure", unit: 2, report: "r", text: "", html: "" }]),
  { blocks: [{ type: "paragraph", html: "kept" }], dropped: 5 }, "a database, a chart, a custom block, a detail card and a copy carrying no data: left out, counted");
// A copy of an image or a table (made of its unit on its own page, of what it carries on another) stays a copy.
const imageCopy = { type: "copy", kind: "image", unit: 4, report: "r", text: "", html: "" };
assert.deepEqual(degrade([imageCopy]).blocks, [imageCopy], "a copy of an image carrying no data (one of this page's): as it is");
assert.deepEqual(degrade([{ ...imageCopy, data: { type: "image", src: "assets/a.png", caption: "说明 <b>x</b>", span: 0.5 } }]).blocks,
  [{ ...imageCopy, data: { type: "image", src: "assets/a.png", span: 0.5, caption: "说明 x" } }], "one carrying an image with a caption: what it carries degraded (its width kept, its caption plain words)");
assert.deepEqual(degrade([{ type: "copy", kind: "table", unit: 5, report: "r", text: "", html: "", data: { type: "table", rows: [["a"]], widths: [100] } }]).blocks,
  [{ type: "copy", kind: "table", unit: 5, report: "r", text: "", html: "", data: { type: "table", rows: [["a"]], looks: [[""]] } }], "a table's copy: its data degraded (no header row, as it came: 052-md-table-merge)");
assert.deepEqual(degrade([{ type: "copy", kind: "table", unit: 5, report: "r", text: "", html: "", data: { type: "table", rows: [["a"]], header: true, widths: [100] } }]).blocks[0].data, { type: "table", rows: [["a"]], header: true, looks: [["doc-bold doc-highlight-gray"]] }, "one of a header row: its header row");
// Words of every text degraded too.
assert.deepEqual(degrade([{ type: "paragraph", html: 'a <u>b</u> <sup>c</sup> <span class="doc-text-red">d</span>' }]).blocks, [{ type: "paragraph", html: 'a <u class="doc-underline-plain doc-underline-thin">b</u> c <span class="doc-text-red">d</span>' }], "a block's words degraded");

// ---------- degradeInline ----------
const inline = (html) => degradeInline(html, MD);
assert.equal(inline("plain words"), "plain words");
const same = '<strong>b</strong> <em>i</em> <s>s</s> <code>c</code> <a href="https://e.com">l</a> <span class="doc-math-inline">\\(x\\)</span><br>';
assert.equal(inline(same), same, "Markdown's marks, a formula and a line break kept, the same characters");
// An underline the page's own (052-md-marks: a Markdown page's, the text's color and thin, as its view draws a file's <u>), an <ins> one too.
assert.equal(inline('a <u class="doc-underline-blue">b</u> <ins>c</ins>'), 'a <u class="doc-underline-plain doc-underline-thin">b</u> <u class="doc-underline-plain doc-underline-thin">c</u>', "an underline: the page's own");
assert.equal(inline("x<sup>2</sup> H<sub>2</sub>O <mark>m</mark>"), "x2 H2O <mark>m</mark>", "superscript and subscript: their words; <mark> kept");
const colored = '<span class="doc-text-red doc-highlight-blue">c</span> <span class="keep doc-text-red" title="t">d</span>';
assert.equal(inline(colored), colored, "colors of words kept (052-md-marks)");
{
  // A profile of no colors and no underline (a Markdown page's before 052-md-marks): their words.
  const plain = { name: "x", blocks: new Set(["paragraph"]), denies: new Set(["underline", "color", "script"]), aside: new Set() };
  assert.equal(degradeInline('a <u class="doc-underline-blue">b</u> <ins>c</ins> <mark>m</mark>', plain), "a b c m", "no underline, no colors: their words");
  assert.equal(degradeInline(colored, plain), 'c <span class="keep" title="t">d</span>', "the kit's ink classes go, a span's other classes and attributes stay");
}
// A page block since 052-md-links (`[页面](x.md)<!-- gallery:mention -->`): its address and words, its icon an empty one, no target.
assert.equal(inline('<a class="doc-link-mention" href="https://e.com/x"><img class="doc-link-mention-icon" src="assets/i.png" alt="">E</a>'), '<a class="doc-link-mention" href="https://e.com/x"><span class="doc-link-mention-icon"></span>E</a>', "a link shown with its icon: its icon an empty one");
assert.equal(inline('<a class="doc-link-mention" href="../doc-ab12cd34/doc.html" data-doc-target="x"><span class="doc-link-mention-icon"></span>页面</a> and <a class="doc-link-mention"></a>end'), '<a class="doc-link-mention" href="../doc-ab12cd34/doc.html"><span class="doc-link-mention-icon"></span>页面</a> and end', "a page block: its address and words; one left empty: nothing");
{
  const noMentions = { name: "x", blocks: new Set(["paragraph"]), denies: new Set(["mentions"]), aside: new Set() };
  assert.equal(degradeInline('<a class="doc-link-mention" href="https://e.com/x"><img class="doc-link-mention-icon" src="assets/i.png" alt="">E</a>', noMentions), '<a href="https://e.com/x">E</a>', "a profile of no page blocks: a link shown with its icon a plain link of its words");
  assert.equal(degradeInline('<a class="doc-link-mention" href="../doc-ab12cd34/doc.html"><span class="doc-link-mention-icon"></span>页面</a> and <a class="doc-link-mention"></a>end', noMentions), "页面 and end", "a page block: its words; one left empty: nothing");
}
assert.equal(inline('<a class="doc-dialog-trigger" href="#card">entry</a>'), "entry", "a detail card's entry: its words");
assert.equal(inline('<span class="doc-md-atom" data-md-kind="footnote" data-md="ab"><sup>1</sup></span> <sup>u</sup>'), '<span class="doc-md-atom" data-md-kind="footnote" data-md="ab"><sup>1</sup></span> u', "what a read-only atom holds stays as it is");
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
assert.equal(degradeCell("<ul><li>a</li><li>b</li></ul>", MD), "<ul><li>a</li><li>b</li></ul>", "a cell's list of the cell's shape: kept (052-md-table-cells)");
// A picture in a link (a table of badges pasted, <a><img></a>): its words, the link kept, as before; one outside a link kept (the
// review of 052-md-table-cells: a Markdown page reads no picture in a link as a cell's, and held the pasted table on a card).
assert.equal(degradeCell('<a href="https://ci/"><img src="https://img.shields.io/b.svg" alt="build"></a> x <img src="a.png" alt="p"> <a href="https://e/">看<img src="b.png" alt="图"></a>', MD),
  '<a href="https://ci/">build</a> x <img src="a.png" alt="p"> <a href="https://e/">看图</a>', "a cell's pictures in links their words, the others kept");
const badge = '<span class="doc-md-atom" data-md-kind="link" data-md="1234abcd"><a href="https://ci/"><img src="https://img.shields.io/b.svg" alt="build"></a></span>';
assert.equal(degradeCell(`${badge} <a href="https://e/"><img src="b.png" alt="图"></a>`, MD), `${badge} <a href="https://e/">图</a>`, "a badge of a Markdown page's own (an atom): as it is");
// An Obsidian vault's Markdown (S5, ob-marks): highlights (its ==…==, the format bar's 高亮), and since 052-md-marks the colors of
// words as any Markdown page's (a background of Obsidian's six colours ==🔴…==, of another <span style>).
const VAULT = profileOf("markdown", { obsidian: true });
assert.equal(hasFeature(VAULT, "highlight"), true, "a vault's Markdown has highlights");
assert.equal(hasFeature(VAULT, "color"), true, "and colors of words");
// (md-highlight: a vault has no highlight block, so no colour of one, highlightColor.)
assert.equal(hasFeature(VAULT, "highlightColor"), false, "and no highlight block's colour");
for (const feature of Object.keys(FEATURES)) if (feature !== "highlight" && feature !== "highlightColor") assert.equal(hasFeature(VAULT, feature), hasFeature(MD, feature), `a vault's ${feature} as Markdown's`);
const inks = '<span class="doc-highlight-yellow">a</span> <span class="doc-highlight-red">b</span> <span class="doc-highlight-pink">c</span> <span class="doc-text-red">d</span>';
assert.equal(degradeInline(inks, VAULT), inks, "a vault keeps every color of words");
{
  // A profile of highlights and no colors (a vault's before 052-md-marks): Obsidian's six highlights kept, every other ink class gone.
  const highlights = { name: "x", blocks: new Set(["paragraph"]), denies: new Set(["color"]), aside: new Set() };
  assert.equal(degradeInline(inks, highlights), '<span class="doc-highlight-yellow">a</span> <span class="doc-highlight-red">b</span> c d', "highlights and no colors: Obsidian's six");
  assert.equal(degradeInline('<span class="doc-highlight-yellow doc-text-red">a</span>', highlights), "a", "a highlight with a text color: its words");
}
assert.equal(inline('<span class="doc-highlight-yellow">a</span>'), '<span class="doc-highlight-yellow">a</span>', "a plain folder's: kept too");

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
    for (const type of ["paragraph", "heading1", "heading4", "heading5", "heading6", "bullets", "numbers", "todo", "quote", "code", "visual", "math", "table", "divider", "image", "highlight", "callout", "details", "file", "bookmark", "embed"]) assert.ok(offered.includes(type), `"/" in an empty block offers ${type}`);
    for (const type of ["note", "githubAlert", "obsidianCallout", "flowchart", "sheets", "database"]) assert.ok(!offered.includes(type) && !belowTargets(text).includes(type), `nor ${type}, here or below`);
    assert.ok(!turnTargets(text).some((type) => !offersBlock(MD, type)), "a block turns into what Markdown has alone");
    assert.deepEqual(containerTargets(list).filter((type) => !offersBlock(MD, type)), [], "a list into another kind of list or paragraphs, never a flowchart");
    assert.ok(!profile.allows("columns") && profile.allows("color") && !profile.allows("blockColor") && !profile.allows("underlineLooks") && profile.allows("tableMerge") && profile.allows("tableHeaderRow"));
    assert.ok(profile.takesFile({ type: "image/png" }) && profile.takesFile({ type: "application/pdf" }), "a picture taken, another file too (a file block: 052-md-links)");
    assert.equal(words(pastedLines(doc, pasted)[0]), '<u class="doc-underline-plain doc-underline-thin">u</u> 2 <span class="doc-text-red">c</span> <u class="doc-underline-plain doc-underline-thin">s</u> <strong>b</strong>', "pasted marks Markdown has not: their words (core.mjs markOf); an underline the page's own, a color kept (052-md-marks)");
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
  assert.deepEqual(degradeView(plain), { text: plain, changed: false, tables: [], pictures: [], images: [] }, "a result Markdown writes: as it is (no table: no table's looks; no embed: no side; no picture: no crop)");
  const out = (body) => mainOf(degradeView(page(body)).text);
  assert.equal(out('<ul data-block-id="aaaaaaa2">\n<li data-block-id="aaaaaaa3" data-checked="">t</li>\n</ul>'), '<ul data-block-id="aaaaaaa2">\n<li data-block-id="aaaaaaa3">t</li>\n</ul>', "an item's tick in a list no to-do list: gone");
  assert.equal(out('<p class="doc-text-red doc-align-center" data-block-id="aaaaaaa1">a <u>b</u> <sup>c</sup></p>'), '<p class="doc-align-center" data-block-id="aaaaaaa1">a <u class="doc-underline-plain doc-underline-thin">b</u> c</p>', "a block's color and a superscript: gone; an underline the file's; its alignment kept (052-md-align)");
  const callout = '<div class="doc-callout" data-block-id="aaaaaaa1">\n<p data-block-id="aaaaaaa2">x</p>\n</div>';
  assert.equal(out(callout), callout, "a callout: as it is (0.5.2: `> [!callout]`)");
  assert.equal(out('<div class="doc-callout doc-highlight-red" data-callout="warning" data-block-id="aaaaaaa1">\n<p data-block-id="aaaaaaa2">x</p>\n</div>'), '<div class="doc-callout" data-callout="warning" data-block-id="aaaaaaa1">\n<p data-block-id="aaaaaaa2">x</p>\n</div>', "a callout of a type: its type kept at the top level, its color gone");
  assert.equal(out('<ul data-block-id="aaaaaaa3">\n<li data-block-id="aaaaaaa4">i<div class="doc-callout" data-callout="tip" data-block-id="aaaaaaa1">\n<p data-block-id="aaaaaaa2">x</p>\n</div></li>\n</ul>'), '<ul data-block-id="aaaaaaa3">\n<li data-block-id="aaaaaaa4">i<div class="doc-callout" data-callout="tip" data-block-id="aaaaaaa1">\n<p data-block-id="aaaaaaa2">x</p>\n</div></li>\n</ul>', "in a list item its type kept (0.5.5: a Markdown page reads one there)");
  const titled = '<blockquote data-md-callout="info" data-md-fold="-" data-block-id="aaaaaaa1"><div class="doc-md-callout-title"><span class="doc-md-callout-label" data-md-default="Info">标题</span></div>\n<p data-block-id="aaaaaaa2">x</p>\n</blockquote>';
  assert.equal(out(titled), titled, "a callout with a title, the page's own: as it is (0.5.5: `> [!info]- 标题`)");
  assert.equal(out('<blockquote data-md-alert="tip" data-block-id="aaaaaaa1">\n<p data-block-id="aaaaaaa2">x</p>\n</blockquote>'), '<div class="doc-callout" data-callout="tip" data-block-id="aaaaaaa1">\n<p data-block-id="aaaaaaa2">x</p>\n</div>', "a quote marked with GitHub's type (a page of before 0.5.2's): the callout of that type");
  assert.equal(out('<section class="doc-section" data-block-id="aaaaaaa1"><p data-block-id="aaaaaaa2">x</p><h2 data-block-id="aaaaaaa3">y</h2></section>'), '<p data-block-id="aaaaaaa2">x</p><h2 data-block-id="aaaaaaa3">y</h2>', "a section: its blocks");
  assert.equal(out('<p class="doc-note" data-block-id="aaaaaaa1">small</p>'), '<p data-block-id="aaaaaaa1">small</p>', "small text: text");
  assert.equal(out('<div class="doc-code doc-code--folded" data-language="js" data-line-start="3" style="--doc-code-height: 80px" data-block-id="aaaaaaa1"><div class="doc-code-title"></div><pre><code>x</code></pre></div>'), '<div class="doc-code" data-language="js" data-block-id="aaaaaaa1"><div class="doc-code-title"></div><pre><code>x</code></pre></div>', "a code block's fold, first line's number and height: gone; its empty title kept (its row shown: title=\"\", 0.5.2's notes 6.4)");
  assert.equal(out('<div class="doc-code" data-block-id="aaaaaaa1"><div class="doc-code-title">a.js</div><pre><code>x &lt; y</code></pre></div>'), '<div class="doc-code" data-block-id="aaaaaaa1"><div class="doc-code-title">a.js</div><pre><code>x &lt; y</code></pre></div>', "its title: kept (title=\"a.js\")");
  assert.equal(out('<div class="doc-code doc-code--notitle doc-code--nowrap" data-block-id="aaaaaaa1"><div class="doc-code-title">a.js</div><pre><code>x</code></pre></div>'), '<div class="doc-code doc-code--notitle doc-code--nowrap" data-block-id="aaaaaaa1"><div class="doc-code-title">a.js</div><pre><code>x</code></pre></div>', "its title row hidden and its lines scrolled: kept (showtitle=false, wrap=false)");
  assert.equal(out('<div class="doc-code" data-language="js" data-block-id="aaaaaaa1"><pre><code>x</code></pre></div>'), '<div class="doc-code doc-code--notitle" data-language="js" data-block-id="aaaaaaa1"><div class="doc-code-title"></div><pre><code>x</code></pre></div>', "one of no title element (an Agent's): written again as the view writes one, its row hidden");
  // An image's caption (052-md-image): kept, its figure's, plain words; an embed's (Obsidian's has no words for one) a paragraph
  // after it, a new id of the editor's shape. Its crop kept where the page writes one (the note's), else taken off.
  assert.equal(out('<figure class="doc-image doc-align-right" style="--doc-span: 0.5" data-block-id="aaaaaaa1"><img src="a.png" alt="A"><figcaption>说明 <strong>粗</strong><br>行</figcaption></figure>'),
    '<figure class="doc-image" style="--doc-span: 0.5" data-block-id="aaaaaaa1"><img src="a.png" alt="A"><figcaption>说明 粗 行</figcaption></figure>', "an image's caption kept, plain words on one line; its width kept (a block's alignment is no image's side: gone)");
  const embedded = out('<figure class="doc-image doc-image--right" data-block-id="aaaaaaa1"><img src="a.png" alt="A" data-md-wiki=""><figcaption>说明 <strong>粗</strong></figcaption></figure>');
  assert.match(embedded, /^<figure class="doc-image doc-image--right" data-block-id="aaaaaaa1"><img src="a.png" alt="A" data-md-wiki=""><figcaption><\/figcaption><\/figure><p data-block-id="[a-z][a-z0-9]{7}">说明 <strong>粗<\/strong><\/p>$/, "an embed's caption a paragraph after it (its marks kept there), its own empty");
  const crop = '<figure class="doc-image" data-block-id="aaaaaaa1"><img src="c.png" alt="" data-original="a.png" data-crop="10 0 80 100"><figcaption></figcaption></figure>';
  assert.deepEqual(degradeView(page(crop)).images, [{ src: "c.png", original: "a.png", crop: "10 0 80 100" }], "a cropped picture: its crop the note's");
  assert.equal(out(crop), crop, "kept as it is");
  assert.equal(out('<figure class="doc-image" data-block-id="aaaaaaa1"><img src="c.png" alt="" data-original="a.png" data-crop="0 0 120 100"><figcaption></figcaption></figure>'), '<figure class="doc-image" data-block-id="aaaaaaa1"><img src="c.png" alt=""><figcaption></figcaption></figure>', "a crop the page never writes: taken off");
  assert.deepEqual(degradeView(page(`${crop}<figure class="doc-image" data-block-id="aaaaaaa2"><img src="d.png" alt=""><figcaption></figcaption></figure>`)).images, [{ src: "c.png", original: "a.png", crop: "10 0 80 100" }, null], "each picture block in the page's order, null for one of no crop");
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
    '<div class="doc-table-wrap" data-block-id="aaaaaaa1"><table class="doc-table"><tbody><tr><td colspan="2">A</td></tr><tr><td>1</td><td>2</td></tr></tbody></table></div>', "a table of a merged cell and no header row: as it is (the note's, 052-md-table-merge)");
  assert.equal(out('<div class="doc-table-wrap" data-block-id="aaaaaaa1"><table class="doc-table"><tbody><tr><td colspan="2">A</td></tr><tr><td><ul><li>1</li></ul></td><td>2</td></tr></tbody></table></div>'),
    '<div class="doc-table-wrap" data-block-id="aaaaaaa1"><table class="doc-table"><tbody><tr><td colspan="2">A</td></tr><tr><td><ul><li>1</li></ul></td><td>2</td></tr></tbody></table></div>', "a table of a list in a cell written again: its merged cell, its header row off and its list kept (052-md-table-cells)");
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
