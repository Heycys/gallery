import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { captureLayout, newHost, prepareBlock } from "../../src/editor/page/core.mjs";
import { convertBlock } from "../../src/editor/page/convert.mjs";
import { createCommits } from "../../src/editor/page/commit.mjs";
import { pageProfile, setProfile } from "../../src/editor/page/profile.mjs";
import { newDetails } from "../../src/editor/components/details/page.mjs";
import { commitEdits, hashOf, instrument, shownSource } from "../../src/editor/source.mjs";
import { scan } from "../../src/editor/source/blocks.mjs";
import { put, view } from "../../src/formats/markdown/index.mjs";
import { normalForm } from "../../src/formats/markdown/inline.mjs";
import { wrapped, wrapHead } from "../../src/formats/markdown/wraps.mjs";
import { markdownFindings } from "../../src/formats/markdown/check.mjs";
import { parseMarkdown } from "../../src/formats/markdown/parse.mjs";
import { renderView } from "../../src/formats/markdown/render.mjs";
import { degradeBlocks } from "../../src/shared/degrade.mjs";
import { hasFeature, offersBlock, profileOf } from "../../src/shared/profiles.mjs";
import { removeUnit } from "./page-harness.mjs";
import fs from "node:fs";
import path from "node:path";
import { projectRoot } from "../../src/shared/paths.mjs";
import { findIn, reportLines } from "../../src/shared/search.mjs";
import { fromMarkdown, readMarkdownDocument } from "../../src/editor/page/clipboard/import/markdown.mjs";
import { toBlocks } from "../../src/editor/page/clipboard/import/to-blocks.mjs";
import { formats } from "../../src/editor/page/clipboard/own/index.mjs";
import { outlineOf } from "../../src/formats/markdown/outline-lines.mjs";
import { snippetHtml } from "../../src/formats/markdown/snippet.mjs";
import { markdownGallery } from "../../src/transfer/convert/markdown-gallery.mjs";

// 0.5.2's notes 6.5 (03 §4: 折叠容器; docs/folders.md "The page", "Writing back"): a Markdown page reads GitHub's README way of
// folding blocks, `<details><summary>标题</summary>`, a blank line, Markdown blocks, a blank line, `</details>`, as the editor's
// disclosure (折叠列表, details.doc-details), its title the summary's plain words, its blocks in it (a table, a titled code block),
// nested, in a list item, in a quote. Each view keeps the four rules of 3.4; each change through the real page (jsdom) and the real
// engine is written by put where it was made: the summary's characters, the blocks between, both HTML blocks with a whole delete.
// Every other spelling of it (0.5.5, the user's 2026-12-27: src/formats/markdown/folds.mjs) reads the same and is written where the
// change is, its own spelling kept: "the spellings", below. An opening of no closing stays as it is written.

// (The page's profile marks a document's root: setProfile. One of its own, the pages below each a window of theirs.)
globalThis.document = new JSDOM("<!doctype html><html></html>").window.document;

const OBSIDIAN = { obsidian: true, wikilinks: true, breaks: true };
const options = (dialect = {}) => ({ doc: "abcd1234", name: "note.md", dialect });
const seal = (source) => hashOf(`test:${source}`);

// The four rules (3.4) on `md`: the view returned.
function checked(md, dialect = {}, label = md.slice(0, 40)) {
  const first = view(md, options(dialect));
  assert.equal(view(md, options(dialect)).text, first.text, `${label}: the same twice`);
  assert.equal(shownSource(first.text).text, first.text, `${label}: the editor's fixed point`);
  const scanned = scan(first.text);
  assert.ok(scanned.units.every((unit) => unit.blockId), `${label}: an id on every unit`);
  assert.deepEqual(scanned.locks, [], `${label}: no text block locked`);
  assert.deepEqual(first.stats.imprecise, [], `${label}: every text node lines up with its source`);
  assert.equal(put(md, first, first.text).file, md, `${label}: put of the view unchanged gives the file`);
  return first;
}
const mainOf = (text) => text.slice(text.indexOf("</header>") + 9, text.indexOf("</main>")).trim();
const strip = (html) => html.replace(/ data-block-id="[^"]*"/g, "");

// ---------- a page on the view of a .md, its commits written back by put ----------
let lastStudio = null;
function studio(md, dialect = {}) {
  lastStudio?.window?.close();
  // (The blocks taken out, kept as the worker keeps them for put: get, has and set, no Map: bounded-jobs.mjs.)
  const kept = new Map();
  const state = { md, removed: { get: (id) => kept.get(id), has: (id) => kept.has(id), set: (id, entry) => void kept.set(id, entry) } };
  lastStudio = state;
  state.reopen = () => {
    state.view = view(state.md, options(dialect));
    const { html, map } = instrument(state.view.text);
    map.profile = "markdown"; // as the service's preview says of a Markdown document's page (collectEdits holdEmpty)
    state.window?.close();
    state.window = new JSDOM(html).window;
    const { document } = state.window;
    const baselines = new Map();
    for (const block of map.blocks) baselines.set(block.id, prepareBlock(document.querySelector(`[data-ge-block="${block.id}"]`), block));
    let layout = captureLayout(document, map);
    Object.assign(state, { document, map, baselines });
    state.commits = createCommits({ root: document, map, baselines, units: new Map(), boxes: new Map(), getLayout: () => layout, setLayout: (next) => (layout = next) });
    state.opening = state.view.text;
    return state;
  };
  state.commit = () => {
    const built = state.commits.build();
    if (!built) return null;
    // (The service's part, which knows no page's profile.)
    const profile = pageProfile();
    setProfile(null);
    let receipt, written;
    try {
      receipt = commitEdits({ current: state.view.text, ...built.request, opening: state.opening, seal });
      written = put(state.md, state.view, receipt.text, { removed: state.removed });
    } finally {
      setProfile(profile?.name ?? null, profile?.dialect === "obsidian" ? { obsidian: true } : null);
    }
    state.last = { receipt, written, request: built.request };
    if (!written.refused && written.view) {
      state.md = written.file;
      state.view = written.view;
      state.commits.apply(built.pending, receipt);
      state.opening = written.view.text;
    }
    return state.last;
  };
  state.hosts = () => [...state.document.querySelectorAll("[data-ge-block]")];
  state.host = (words) => state.hosts().find((node) => node.textContent === words) ?? state.hosts().find((node) => node.textContent.includes(words));
  state.unit = (words) => state.host(words).closest("[data-ge-unit]");
  state.details = (index = 0) => state.document.querySelectorAll("main details.doc-details")[index];
  state.title = (index = 0) => state.details(index).querySelector(":scope > summary > .doc-details-summary-label");
  state.content = (index = 0) => state.details(index).querySelector(":scope > .doc-details-content");
  return state.reopen();
}

// The new file's view is the engine's result: the same units in the same places, the same words in every block.
function agrees({ written, receipt }) {
  const mine = view(written.file, { ...written.view.options, ids: written.view.ids }).text;
  assert.equal(mine, written.view.text, "put's view is the file's");
  const [a, b] = [scan(mine), scan(receipt.text)];
  const order = (scanned) => [...scanned.units].sort((x, y) => x.elStart - y.elStart).map((unit) => `${unit.blockId}:${unit.tag}:${unit.parent === null ? "-" : scanned.units[unit.parent].blockId}`);
  assert.deepEqual(order(a), order(b), "the same units in the same places");
  const sorted = (scanned) => [...scanned.blocks].sort((x, y) => x.innerStart - y.innerStart);
  const blocks = (scanned, text) => sorted(scanned).map((block) => normalForm(text.slice(block.innerStart, block.innerEnd), { trim: block.kind !== "code" && block.kind !== "tex" }).replace(/a\[href=[^\]]*\]/g, "a"));
  assert.deepEqual(blocks(a, mine), blocks(b, receipt.text), "the same words in every block");
}

// One change through the page (a Markdown page's profile), written, to `expected`.
function change(md, act, expected, label = expected, dialect = {}) {
  setProfile("markdown", dialect.obsidian ? { obsidian: true } : null);
  try {
    const s = studio(md, dialect);
    act(s);
    const out = s.commit();
    assert.ok(out, `${label}: something to commit`);
    assert.ok(!out.written.refused, `${label}: written (${JSON.stringify(out.written.refused)})`);
    agrees(s.last);
    assert.equal(out.written.file, expected, label);
    checked(out.written.file, dialect, label);
    return s;
  } finally {
    setProfile(null);
  }
}
const paragraph = (s, words) => {
  const p = newHost(s.document, "paragraph");
  p.textContent = words;
  return p;
};

// The notes' example (2.3 of the plan): a table and a titled code block folded, the conclusion after it.
const EXAMPLE = '# 报告\n\n<details><summary>评测明细</summary>\n\n| 模型 | 得分 |\n| --- | --- |\n| A | 0.91 |\n\n```python title="demo.py"\nprint("eval")\n```\n\n</details>\n\n结论：A 更好。\n';

// ---------- reading ----------
{
  const shown = checked(EXAMPLE);
  const main = strip(mainOf(shown.text));
  assert.match(main, /^<details class="doc-details"><summary><span class="doc-details-summary-label">评测明细<\/span><\/summary><div class="doc-details-content">\n<div class="doc-table-wrap">/, "a disclosure, its title the summary's words, its table in it");
  assert.match(main, /<div class="doc-code" data-language="python"><div class="doc-code-title">demo\.py<\/div>/, "its titled code block in it");
  assert.match(main, /<\/div><\/details>\n<p>结论：A 更好。<\/p>$/, "the conclusion after it, outside");
  assert.ok(!main.includes("doc-md-raw"), "no read-only HTML left");
  // 搜索文档 reads a Markdown file's lines as its page shows them (server/folder-index.mjs, shared/search.mjs reportLines): the
  // title's and the blocks' words, never the tags (a read-only block showed <details> and <summary> as words, found by them).
  const lines = reportLines(shown.text);
  assert.ok(lines.includes("评测明细") && lines.some((line) => line.includes("结论：A 更好。")), JSON.stringify(lines));
  assert.ok(!lines.some((line) => /details|summary|<\//i.test(line)), `no tag among the lines searched: ${JSON.stringify(lines)}`);
  assert.equal(findIn(lines, "details").count, 0, "a search for details finds nothing");

  // Nested; open as the file has it; a summary on the next line; character references; no summary (an empty title).
  const nested = strip(mainOf(checked("<details open>\n<summary>A &amp; B</summary>\n\n段落\n\n<details><summary>内</summary>\n\n里面\n\n</details>\n\n</details>\n").text));
  assert.equal(nested, '<details class="doc-details" open><summary><span class="doc-details-summary-label">A &amp; B</span></summary><div class="doc-details-content">\n<p>段落</p>\n<details class="doc-details"><summary><span class="doc-details-summary-label">内</span></summary><div class="doc-details-content">\n<p>里面</p>\n</div></details>\n</div></details>', "nested, open, a reference in the title");
  assert.match(strip(mainOf(checked("<details>\n\n没有标题\n\n</details>\n").text)), /^<details class="doc-details"><summary><span class="doc-details-summary-label"><\/span><\/summary>/, "no summary: an empty title");
  assert.match(mainOf(checked("<DETAILS OPEN=\"\"><Summary>大写</Summary>\n\nx\n\n</Details>\n").text), /<details class="doc-details" open[^>]*><summary><span class="doc-details-summary-label">大写/, "tags in any case, `open` of a value");
  assert.match(strip(mainOf(checked("<details><summary>空</summary>\n\n</details>\n").text)), /<div class="doc-details-content"><\/div><\/details>$/, "one of no blocks");
  assert.match(strip(mainOf(checked("<details><summary>a</summary>\r\n\r\nb\r\n\r\n</details>\r\n").text)), /<p>b<\/p>/, "CRLF");

  // In a list item, a quote, a callout, a footnote: its blocks under the prefixes of the box it stands in.
  assert.match(strip(mainOf(checked("- 项\n\n  <details><summary>列表里</summary>\n\n  内容\n\n  </details>\n").text)), /<li>项<details class="doc-details">.*<p>内容<\/p>\n<\/div><\/details><\/li>/s, "in a list item");
  assert.match(strip(mainOf(checked("> <details><summary>引用里</summary>\n>\n> 内容\n>\n> </details>\n").text)), /^<blockquote>\n<details class="doc-details">.*<p>内容<\/p>/s, "in a quote");
  assert.match(strip(mainOf(checked("> [!callout]\n> <details><summary>提示里</summary>\n>\n> 内容\n>\n> </details>\n").text)), /^<div class="doc-callout">\n<details class="doc-details">/, "in a callout");
  assert.match(strip(mainOf(checked("> [!NOTE]\n> 说明\n>\n> <details><summary>提示里</summary>\n>\n> 内容\n>\n> </details>\n").text)), /<details class="doc-details">/, "in a GitHub alert");
  assert.match(mainOf(checked("正文[^1]\n\n[^1]: 注\n\n    <details><summary>脚注里</summary>\n\n    内容\n\n    </details>\n").text), /<details class="doc-details"/, "in a footnote");
  assert.match(mainOf(checked("<details><summary>库</summary>\n\n- [ ] 任务\n\n</details>\n", OBSIDIAN).text), /<details class="doc-details"/, "in a vault");

  // What is none: the file's own words of it in one place (never an empty fold), what stands after it the blocks it is.
  for (const [md, shown, why] of [
    ["<details>\n\nx\n", "&lt;details&gt;", "an opening of no closing"],
    ["<details>\n<summary>a</summary>\n| a | b |\n| - | - |\n| 1 | 2 |\n", "&lt;details&gt;\n&lt;summary&gt;a&lt;/summary&gt;", "an opening of no closing right above a table"],
    ["<details>\n<summary>\n\na\n\nb\n\n</summary>\n\nx\n\n</details>\n", "&lt;details&gt;\n&lt;summary&gt;\n\na\n\nb\n\n&lt;/summary&gt;\n\nx\n\n&lt;/details&gt;", "a title of two blocks"],
    ["x\n</details>\n", "&lt;/details&gt;", "a closing of no opening"],
  ]) {
    const main = strip(mainOf(checked(md, {}, why).text));
    assert.ok(!main.includes('class="doc-details"'), `${why}: no disclosure`);
    assert.deepEqual([...main.matchAll(/<div class="doc-md-raw"[^>]*>(.*?)<\/div>/gs)].map((found) => found[1]), [`<pre contenteditable="false">${shown}</pre>`], `${why}: as written, in one place`);
    if (md.includes("| 1 |")) assert.match(main, /<table class="doc-table">/, `${why}: the table after it a table`);
  }

  // wraps.mjs on its own.
  const { tree } = parseMarkdown("<details><summary>a &lt; b</summary>\n\nx\n\n</details>\n");
  const head = wrapHead("<details><summary>a &lt; b</summary>\n\nx\n\n</details>\n", tree.children[0]);
  assert.deepEqual([head.summary.start, head.summary.end], [18, 26]);
  assert.equal(wrapped("<details><summary>a &lt; b</summary>\n\nx\n\n</details>\n", tree.children).length, 1, "one container of three blocks");
}

// ---------- writing ----------
{
  change(EXAMPLE, (s) => { s.title().textContent = "评测结果"; }, EXAMPLE.replace("评测明细", "评测结果"), "the title: the summary's words alone");
  change(EXAMPLE, (s) => { s.title().textContent = "评测 & <明细>"; }, EXAMPLE.replace("评测明细", "评测 &amp; &lt;明细>"), "the title: HTML's escapes for what reads as markup");
  const AMP = "<details><summary>A &amp; B</summary>\n\nx\n\n</details>\n";
  change(AMP, (s) => { s.title().textContent = "A & C"; }, AMP.replace("A &amp; B", "A &amp; C"), "the title: a reference kept where its character stays");
  const BARE = "<details>\n\nx\n\n</details>\n";
  change(BARE, (s) => { s.title().textContent = "新标题"; }, "<details><summary>新标题</summary>\n\nx\n\n</details>\n", "a title where it had none: a summary put in");
  const OPEN = "<details open>\n<summary>开着</summary>\n\nx\n\n</details>\n";
  change(OPEN, (s) => { s.title().textContent = "还开着"; }, OPEN.replace("开着", "还开着"), "`open` kept: the title's characters alone");
  change(OPEN, (s) => { s.details().open = false; s.host("x").textContent = "y"; }, OPEN.replace("\nx\n", "\ny\n"), "closing it is the reader's: never written");

  // Its blocks: typed in, added, deleted, moved in and out; the lines outside it as they were, byte for byte.
  change(EXAMPLE, (s) => { s.host("0.91").textContent = "0.95"; }, EXAMPLE.replace("0.91", "0.95"), "a cell typed in");
  change(EXAMPLE, (s) => { s.unit("print").after(paragraph(s, "新段落")); }, EXAMPLE.replace('```\n\n</details>', '```\n\n新段落\n\n</details>'), "a paragraph added last in it");
  change(EXAMPLE, (s) => { s.unit("0.91").before(paragraph(s, "开头")); }, EXAMPLE.replace("</summary>\n\n|", "</summary>\n\n开头\n\n|"), "a paragraph added first in it");
  change(EXAMPLE, (s) => removeUnit(s.unit("0.91")), EXAMPLE.replace("| 模型 | 得分 |\n| --- | --- |\n| A | 0.91 |\n\n", ""), "the table deleted");
  change(EXAMPLE, (s) => { s.details().after(s.unit("0.91")); }, '# 报告\n\n<details><summary>评测明细</summary>\n\n```python title="demo.py"\nprint("eval")\n```\n\n</details>\n\n| 模型 | 得分 |\n| --- | --- |\n| A | 0.91 |\n\n结论：A 更好。\n', "the table dragged out of it");
  change(EXAMPLE, (s) => { s.content().append(s.unit("结论")); }, EXAMPLE.replace('```\n\n</details>\n\n结论：A 更好。\n', '```\n\n结论：A 更好。\n\n</details>\n'), "the conclusion dragged into it");
  change(EXAMPLE, (s) => removeUnit(s.details()), "# 报告\n\n结论：A 更好。\n", "the whole disclosure deleted: both its HTML blocks with it");
  change(EXAMPLE, (s) => { s.unit("结论").after(s.details()); }, '# 报告\n\n结论：A 更好。\n\n<details><summary>评测明细</summary>\n\n| 模型 | 得分 |\n| --- | --- |\n| A | 0.91 |\n\n```python title="demo.py"\nprint("eval")\n```\n\n</details>\n', "the whole disclosure moved");
  const ONE = "<details><summary>a</summary>\n\nx\n\n</details>\n\n后\n";
  change(ONE, (s) => removeUnit(s.unit("x")), "<details><summary>a</summary>\n\n</details>\n\n后\n", "its one block deleted: an empty disclosure, a blank line kept between its two lines");
  change("<details><summary>a</summary>\n\n</details>\n", (s) => { s.content().replaceChildren(paragraph(s, "进去")); }, "<details><summary>a</summary>\n\n进去\n\n</details>\n", "a block put in an empty one");

  // Nested, in a list item, in a quote.
  const NEST = "<details><summary>外</summary>\n\n<details><summary>内</summary>\n\n里面\n\n</details>\n\n</details>\n";
  change(NEST, (s) => { s.title(1).textContent = "内层"; }, NEST.replace("内<", "内层<"), "the inner one's title");
  change(NEST, (s) => { s.unit("里面").after(paragraph(s, "又一段")); }, NEST.replace("里面\n", "里面\n\n又一段\n"), "a paragraph in the inner one");
  change(NEST, (s) => removeUnit(s.details(1)), "<details><summary>外</summary>\n\n</details>\n", "the inner one deleted whole");
  const ITEM = "- 项\n\n  <details><summary>列表里</summary>\n\n  内容\n\n  </details>\n";
  change(ITEM, (s) => { s.unit("内容").after(paragraph(s, "加的")); }, ITEM.replace("  内容\n", "  内容\n\n  加的\n"), "in a list item: under its indent");
  change(ITEM, (s) => { s.title().textContent = "改了"; }, ITEM.replace("列表里", "改了"), "in a list item: its title");
  // In a list item written deeper than its content's column (as 转换为 › Markdown writes an item's blocks: up to three spaces
  // before an HTML block are its own).
  const DEEP = "- 项\n\n    <details open><summary>深</summary>\n\n    内容\n\n    </details>\n";
  change(DEEP, (s) => { s.title().textContent = "更深"; }, DEEP.replace("深<", "更深<"), "deeper in a list item: its title");
  change(DEEP, (s) => { s.unit("内容").after(paragraph(s, "加的")); }, "- 项\n\n    <details open><summary>深</summary>\n\n    内容\n\n  加的\n\n    </details>\n", "deeper in a list item: a paragraph added under the item's own indent (as any block made in an item)");
  change(DEEP, (s) => removeUnit(s.details()), "- 项\n", "deeper in a list item: deleted whole");
  const QUOTE = "> <details><summary>引用里</summary>\n>\n> 内容\n>\n> </details>\n";
  change(QUOTE, (s) => { s.unit("内容").after(paragraph(s, "加的")); }, QUOTE.replace("> 内容\n", "> 内容\n>\n> 加的\n"), "in a quote: under its mark");
  change(QUOTE, (s) => removeUnit(s.details()), "", "in a quote: the quote emptied");

  // Made on the page: "/" (a new one, open while edited, its title and a paragraph typed), a paragraph turned into one.
  change("前\n", (s) => {
    const made = newDetails(s.document);
    s.unit("前").after(made);
    made.querySelector(".doc-details-summary-label").textContent = "新折叠";
    made.querySelector("p").textContent = "里面的字";
  }, "前\n\n<details><summary>新折叠</summary>\n\n里面的字\n\n</details>\n", "a new one: closed in the file, its blocks between");
  change("前\n\n段落\n", (s) => convertBlock(s.host("段落"), "details"), "前\n\n<details><summary></summary>\n\n段落\n\n</details>\n", "a paragraph turned into one: the paragraph in it, its title empty (an empty summary: the arrow alone, as on the page)");
  change("x\n", (s) => {
    const made = newDetails(s.document);
    s.unit("x").after(made);
    made.querySelector(".doc-details-summary-label").textContent = "标题 <b>";
    made.querySelector("p").textContent = "y";
  }, "x\n\n<details><summary>标题 &lt;b></summary>\n\ny\n\n</details>\n", "a new one's title escaped");
  // First in a callout: right under its `[!type]` line (blocks.mjs UNDER_HEAD; the line ends the head's paragraph), as GitHub's
  // examples write a block there, and as a copy writes it (writers.mjs: the disclosure's underHead).
  change("> [!NOTE]\n> 原来。\n", (s) => {
    const made = newDetails(s.document);
    s.unit("原来。").before(made);
    made.querySelector(".doc-details-summary-label").textContent = "提示里";
    made.querySelector("p").textContent = "里面";
  }, "> [!NOTE]\n> <details><summary>提示里</summary>\n>\n> 里面\n>\n> </details>\n>\n> 原来。\n", "a new one first in a callout: right under its [!NOTE] line");
}

// ---------- the spellings (0.5.5): each read the same, each edit written where it is, the file's own spelling around it kept ----------
const D = "<details>";
const E = "</details>";
const S = (title) => `<summary>${title}</summary>`;
// What a page shows, short: each disclosure `{title: its blocks}`, a paragraph its words, a table `|its words|`, a list `(its items)`, code
// `\`its text\``, a read-only block `!its text!`.
function shape(md, dialect = {}, label = md) {
  const { document } = new JSDOM(checked(md, dialect, label).text).window;
  const words = (node) => node.textContent.replace(/\s+/g, " ").trim();
  const read = (node) => {
    if (node.matches("details.doc-details")) return `{${node.open ? "+" : ""}${node.querySelector(":scope > summary").innerHTML.replace(/^<span[^>]*>|<\/span>$/g, "")}: ${all(node.querySelector(":scope > .doc-details-content"))}}`;
    if (node.matches(".doc-table-wrap")) return `|${[...node.querySelectorAll("th, td")].map(words).join(" ")}|`;
    if (node.matches("ul, ol")) return `(${[...node.children].map((item) => item.querySelector("details, ul, ol") ? `${item.firstChild.nodeType === 3 ? item.firstChild.data.trim() : ""}${all(item)}` : words(item)).join(" ")})`;
    if (node.matches(".doc-code")) return `\`${node.querySelector("code").textContent}\``;
    if (node.matches(".doc-md-raw")) return `!${words(node)}!`;
    if (node.matches("blockquote, .doc-callout")) return `>${all(node)}`;
    return words(node);
  };
  const all = (box) => [...box.children].filter((node) => !node.matches(".doc-header")).map(read).join(" ");
  return all(document.querySelector("main")).trim();
}
const TABLE = "| a | b |\n| - | - |\n| 1 | 2 |";
{
  for (const [md, shown] of [
    // The body with no blank line around it, on one line, beside another.
    [`${D}\n${S("题")}\n${TABLE}\n${E}\n\n尾\n`, "{题: |a b 1 2|} 尾"],
    [`${D}${S("题")}\n${TABLE}\n\n- 一\n- 二\n${E}\n尾\n`, "{题: |a b 1 2| (一 二)} 尾"],
    [`${D}\n${S("题")}\n\n甲\n${E}\n尾\n`, "{题: 甲} 尾"],
    [`${D}\n${S("题")}\n甲\n\n${E}\n\n尾\n`, "{题: 甲} 尾"],
    [`${D}${S("题")}甲${E}\n`, "{题: 甲}"],
    [`${D}${S("一")}甲${E}${D}${S("二")}乙${E}\n尾\n`, "{一: 甲} {二: 乙} 尾"],
    [`${D}\n${S("一")}\n甲\n${E}\n${D}\n${S("二")}\n乙\n${E}\n## 尾\n`, "{一: 甲} {二: 乙} 尾"],
    [`${D}\n${S("题")}\n\n甲\n\n${E} 后文\n`, "{题: 甲} 后文"],
    [`前文\n${D}\n${S("题")}\n甲\n${E}\n`, "前文 {题: 甲}"],
    [`前文 ${D}${S("题")}甲${E} 后文\n`, "前文 {题: 甲} 后文"],
    [`${D}\r\n${S("题")}\r\n${TABLE.replaceAll("\n", "\r\n")}\r\n${E}\r\n尾\r\n`, "{题: |a b 1 2|} 尾"],
    [`---\ntitle: t\n---\n${D}\n${S("题")}\n甲\n${E}\n`, "{题: 甲}"],
    // Its tags: attributes, case, over lines; its summary after a blank line, over lines, not closed, none.
    ['<details class="x" id="y" markdown="1">\n<summary class="z">题</summary>\n\n甲\n\n</details>\n', "{题: 甲}"],
    ["<details\n  class='x>'\n  open\n>\n<summary>题</summary>\n甲\n</details>\n", "{+题: 甲}"],
    ['<details data-open="1" name="open"><summary>题</summary>\n\n甲\n\n</details>\n', "{题: 甲}"],
    ["<DETAILS Open>\n<Summary>题</SUMMARY>\n甲\n</Details >\n", "{+题: 甲}"],
    [`${D}\n\n${S("题")}\n\n甲\n\n${E}\n`, "{题: 甲}"],
    [`${D}\n<summary>\n  题\n  目\n</summary>\n甲\n${E}\n`, "{题 目: 甲}"],
    [`${D}\n<summary>题\n\n甲\n\n${E}\n`, "{题: 甲}"],
    [`${D}\n<summary>\n\n### 题 *目*\n\n</summary>\n\n甲\n\n${E}\n`, "{题 <em>目</em>: 甲}"],
    [`${D}\n甲\n${E}\n`, "{: 甲}"],
    [`${D}\n${S("题")}\n${E}\n尾\n`, "{题: } 尾"],
    [`${D}${S("题")}${E}\n`, "{题: }"],
    // In each other, and one not closed: what stands after is never swallowed.
    [`${D}\n${S("外")}\n甲\n${D}\n${S("内")}\n乙\n${E}\n丙\n${E}\n尾\n`, "{外: 甲 {内: 乙} 丙} 尾"],
    [`${D}\n${S("外")}\n\n${D}${S("内")}乙${E}${E}\n尾\n`, "{外: {内: 乙}} 尾"],
    [`${D}\n${S("外")}\n甲\n\n${D}\n${S("内")}\n${TABLE}\n${E}\n\n尾\n`, "!<details> <summary>外</summary>! 甲 {内: |a b 1 2|} 尾"],
    [`${D}\n${S("题")}\n甲\n${E}\n${E}\n尾\n`, "{题: 甲} !</details>! 尾"],
    // Closed at the end of its last block's line: an item's, a quote's, a row's, a heading's, a code block's.
    [`${D}\n${S("题")}\n\n- 一\n- 二${E}\n\n尾\n`, "{题: (一 二)} 尾"],
    [`${D}${S("题")}\n1. 一\n   - 二${E}\n尾\n`, "{题: (一(二))} 尾"],
    [`${D}\n${S("题")}\n\n- 一\n- 二\n  ${E}\n尾\n`, "{题: (一 二)} 尾"],
    [`${D}\n${S("题")}\n\n> 引${E}\n尾\n`, "{题: >引} 尾"],
    [`${D}\n${S("题")}\n\n${TABLE}${E}\n尾\n`, "{题: |a b 1 2|} 尾"],
    [`${D}\n${S("题")}\n\n### 小${E}\n尾\n`, "{题: 小} 尾"],
    [`${D}\n${S("题")}\n\n\`\`\`js\nx\n\`\`\`${E}\n尾\n`, "{题: `x`} 尾"],
    // Indented as HTML is: not code; and code that is.
    [`${D}\n    ${S("题")}\n\n    甲\n\n    - 一\n        - 二\n\n    \`\`\`\n    x\n      y\n    \`\`\`\n${E}\n`, "{题: 甲 (一(二)) `x\n  y`}"],
    [`${D}\n    ${S("外")}\n    甲\n    ${D}\n        ${S("内")}\n        ${TABLE.replaceAll("\n", "\n        ")}\n    ${E}\n${E}\n尾\n`, "{外: 甲 {内: |a b 1 2|}} 尾"],
    [`${D}\n\t${S("题")}\n\n\t甲\n\n${E}\n`, "{题: 甲}"],
    [`${D}\n  ${S("题")}\n\n  甲\n\n    ${E}\n尾\n`, "{题: 甲} 尾"],
    [`${D}\n${S("题")}\n\n    code\n\n${E}\n`, "{题: `code`}"],
    [`${D}\n${S("题")}\n甲\n\n    code\n\n${E}\n`, "{题: 甲 `code`}"],
    // Where a block may stand.
    [`> ${D}\n> ${S("题")}\n> 甲\n>\n> - 一\n> ${E}\n> 尾\n`, ">{题: 甲 (一)} 尾"],
    [`> [!NOTE]\n> ${D}${S("题")}甲${E}\n\n尾\n`, ">{题: 甲} 尾"],
    [`- 项\n  ${D}\n  ${S("题")}\n  ${TABLE.replaceAll("\n", "\n  ")}\n  ${E}\n- 二\n`, "(项{题: |a b 1 2|} 二)"],
    [`- ${D}${S("题")}甲${E}\n- 二\n`, "({题: 甲} 二)"],
    [`1. 项\n\n   ${D}\n       ${S("题")}\n       甲\n   ${E}\n`, "(项{题: 甲})"],
    [`- [ ] ${D}${S("题")}甲${E}\n- [x] 乙\n`, "({题: 甲} 乙)"],
    [`甲[^1]\n\n[^1]: 注\n    ${D}\n    ${S("题")}\n    乙\n    ${E}\n`, "甲1 注 题 乙"],
    // A body of HTML stays HTML; one of both loses nothing.
    [`${D}\n${S("题")}\n<p>甲</p>\n<ul><li>一</li></ul>\n${E}\n`, "{题: !甲 一!}"],
    [`${D}\n${S("题")}\n<p>甲</p>\n\n- 一\n\n<p>乙</p>\n${E}\n`, "{题: !甲! (一) !乙!}"],
    ["<details><summary>a</summary>\n<p>more</p>\n\nx\n\n</details>\n", "{a: !more! x}"],
    [`<div align="center">\n${D}\n${S("题")}\n甲\n${E}\n</div>\n\n尾\n`, "!题 甲! 尾"],
    [`${D}\n${S("题")}\n<pre>\n</details>\n</pre>\n${E}\n尾\n`, "{题: !<pre> </details> </pre>!} 尾"],
    // Its tags in code, in a comment, spoken of: none.
    [`${D}\n${S("题")}\n用 \`</details>\` 关\n\`\`\`html\n</details>\n\`\`\`\n${E}\n尾\n`, "{题: 用 </details> 关 `</details>`} 尾"],
    ["    <details>\n    </details>\n", "`<details>\n</details>`"],
    [`<!--\n${D}\n-->\n\n甲\n`, "甲"],
    ["\\<details> 不是\n", "<details> 不是"],
    ["用 `<details>` 和 `</details>` 折叠\n", "用 <details> 和 </details> 折叠"],
    ["<details> 是个标签\n\n甲\n", "!<details> 是个标签! 甲"],
    ["| a | b |\n| - | - |\n| <details><summary>题</summary>甲</details> | 2 |\n", "|a b <details><summary>题</summary>甲</details> 2|"],
  ]) {
    assert.equal(shape(md), shown, md);
    if (!md.includes("[!NOTE]") && !md.includes("<!--")) assert.equal(shape(md, OBSIDIAN), shown, `in a vault: ${md}`);
  }

  // Its title: tags and Markdown in it what they mean, plain words as they are.
  const titled = (title) => /<span class="doc-details-summary-label">(.*?)<\/span><\/summary>/s.exec(checked(`${D}\n${S(title)}\n\n甲\n\n${E}\n`, {}, title).text)[1].replace(/ data-md="[^"]*"/g, "");
  for (const [title, shown] of [
    ["<strong>粗</strong>", "<strong>粗</strong>"], ["<b>粗</b> <i>斜</i> <em>斜</em>", "<strong>粗</strong> <em>斜</em> <em>斜</em>"], ["<b class=\"x\">粗</b>", "<strong>粗</strong>"],
    ["<code>a_b</code> <kbd>K</kbd> x<sub>2</sub><sup>3</sup>", "<code>a_b</code> <code>K</code> x<sub>2</sub><sup>3</sup>"], ["<mark>亮</mark>", '<span class="doc-highlight-yellow">亮</span>'],
    ["<h3>大</h3>", "<strong>大</strong>"], ["<h2 id=\"a\"><b>大</b></h2>", "<strong>大</strong>"], ["<span style=\"font-size: 2em\">字</span>", "字"], ["前 <font color=\"x\">字</font> 后", "前 字 后"], ["<strong><span class=\"x\">字</span></strong>", "<strong>字</strong>"],
    ["**粗** *斜* `c` ~~删~~", "<strong>粗</strong> <em>斜</em> <code>c</code> <s>删</s>"], ["[链](https://a.example)", '<a href="https://a.example">链</a>'],
    ["<a href=\"https://a.example\">链</a>", '<span class="doc-md-atom" data-md-kind="html"><a href="https://a.example">链</a></span>'], ["上<br>下", "上<br>下"], ["上<br/><small>下</small>", "上<br>下"],
    ["a &amp; b &lt;c&gt; &#42;", "a &amp; b &lt;c> *"], ["utils/__init__.py 和 _x_", "utils/__init__.py 和 _x_"], ["D:\\.cache", "D:\\.cache"], ["1. 概述", "1. 概述"], ["# 标题 #tag", "# 标题 #tag"], ["- x", "- x"], ["2 * 3 * 4", "2 * 3 * 4"],
  ]) assert.equal(titled(title), shown, title);

  // Written: the words that change alone, the tight and one-line spellings kept; a blank line put in only where the block needs one.
  const TIGHT = `前\n\n${D}\n${S("题")}\n甲\n\n乙\n${E}\n后\n`;
  const LINE = `前\n\n${D}${S("题")}甲${E}\n后\n`;
  change(TIGHT, (s) => { s.host("甲").textContent = "甲改"; }, TIGHT.replace("甲", "甲改"), "tight: typed in");
  change(TIGHT, (s) => { s.unit("乙").after(paragraph(s, "新")); }, TIGHT.replace("乙\n", "乙\n\n新\n"), "tight: a paragraph added last, right above </details> as the one before it was");
  change(TIGHT, (s) => { s.unit("甲").before(paragraph(s, "新")); }, TIGHT.replace("甲\n", "新\n\n甲\n"), "tight: one added first");
  change(TIGHT, (s) => removeUnit(s.unit("甲")), TIGHT.replace("甲\n\n", ""), "tight: the first deleted");
  change(TIGHT, (s) => { s.details().after(s.unit("甲")); }, `前\n\n${D}\n${S("题")}\n乙\n${E}\n\n甲\n\n后\n`, "tight: one moved out");
  change(TIGHT, (s) => { s.content().append(s.unit("后")); }, `前\n\n${D}\n${S("题")}\n甲\n\n乙\n\n后\n${E}\n`, "tight: one moved in");
  change(TIGHT, (s) => removeUnit(s.details()), "前\n\n后\n", "tight: the disclosure deleted");
  change(TIGHT, (s) => { s.unit("后").after(s.details()); }, `前\n\n后\n\n${D}\n${S("题")}\n甲\n\n乙\n${E}\n`, "tight: the disclosure moved, its lines as they were");
  change(LINE, (s) => { s.host("甲").textContent = "甲改"; }, LINE.replace("甲", "甲改"), "one line: typed in");
  change(LINE, (s) => { s.title().textContent = "新题"; }, LINE.replace("题", "新题"), "one line: its title");
  change(LINE, (s) => { s.unit("甲").after(paragraph(s, "新")); }, LINE.replace("甲", "甲\n\n新\n\n"), "one line: a paragraph added, the blank lines it needs and no more");
  change(LINE, (s) => { s.unit("甲").before(paragraph(s, "新")); }, LINE.replace("甲", "\n\n新\n\n甲"), "one line: one added first");
  change(LINE, (s) => removeUnit(s.unit("甲")), LINE.replace("甲", "\n\n"), "one line: its paragraph deleted");
  change(LINE, (s) => removeUnit(s.details()), "前\n\n后\n", "one line: deleted");
  // Taken back out: the file as it was, those blank lines with it, words typed in it and beside it meanwhile or not.
  for (const typed of [false, true]) {
    const s = change(LINE, (each) => { each.unit("甲").after(paragraph(each, "新")); }, LINE.replace("甲", "甲\n\n新\n\n"), "one line: added");
    setProfile("markdown");
    try {
      if (typed) for (const [from, to] of [["新", "新的"], ["新的", "新的字"], ["甲", "甲们"]]) {
        s.host(from).textContent = to;
        assert.ok(!s.commit().written.refused);
      }
      removeUnit(s.unit(typed ? "新的字" : "新"));
      assert.ok(!s.commit().written.refused);
      assert.equal(s.md, typed ? LINE.replace("甲", "甲们") : LINE, "one line: the paragraph added taken out again, the blank lines with it");
    } finally {
      setProfile(null);
    }
  }
  // In a long file the same, told by the blocks around the change alone (put.mjs needsBreaks): written once, not refused first.
  const LONG = "一段很长的字，占着地方。\n\n".repeat(2500);
  const [longBefore, longAfter] = [LONG + LINE + "\n" + LONG, LONG + LINE.replace("甲", "甲\n\n新\n\n") + "\n" + LONG];
  {
    const before = view(longBefore, options());
    const at = before.text.indexOf("</p>", before.text.indexOf('<div class="doc-details-content">')) + 4;
    const made = put(longBefore, before, `${before.text.slice(0, at)}\n<p data-block-id="zzzzzzzz">新</p>${before.text.slice(at)}`, {});
    assert.ok(!made.refused && made.file === longAfter, "a long file: the blank lines it needs and no more");
    assert.deepEqual(made.changes.map(({ start, end, text }) => longBefore.slice(0, start) + text + longBefore.slice(end)), [longAfter], "its one change");
  }
  const PAIR = `${D}${S("一")}甲${E}${D}${S("二")}乙${E}\n`;
  change(PAIR, (s) => { s.unit("乙").after(paragraph(s, "新")); }, PAIR.replace("乙", "乙\n\n新\n\n"), "two on a line: the other's words where they were");
  change(PAIR, (s) => removeUnit(s.details(0)), `${D}${S("二")}乙${E}\n`, "two on a line: the first deleted");
  const CRLF = TIGHT.replaceAll("\n", "\r\n");
  change(CRLF, (s) => { s.unit("乙").after(paragraph(s, "新")); }, CRLF.replace("乙\r\n", "乙\r\n\r\n新\r\n"), "tight, CRLF: a paragraph added");
  const ROWS = `${D}\n${S("题")}\n${TABLE}\n${E}\n尾\n`;
  change(ROWS, (s) => { s.host("2").textContent = "3"; }, ROWS.replace("| 2 |", "| 3 |"), "a tight table: a cell typed in");
  change(ROWS, (s) => {
    const row = s.document.querySelector("tbody tr");
    const made = row.cloneNode(true);
    [...made.cells].forEach((cell, index) => {
      cell.textContent = String(index + 3);
      for (const { name } of [...cell.attributes]) if (name.startsWith("data-ge")) cell.removeAttribute(name);
      cell.setAttribute("data-ge-new", "");
    });
    row.after(made);
  }, ROWS.replace("| 1 | 2 |\n", "| 1 | 2 |\n| 3 | 4 |\n"), "a tight table: a row added");
  const TASKS = `${D}\n${S("题")}\n- [ ] 一\n- [ ] 二\n${E}\n`;
  change(TASKS, (s) => { s.document.querySelectorAll("main li")[1].setAttribute("data-checked", ""); }, TASKS.replace("[ ] 二", "[x] 二"), "a tight list: a task ticked");
  const IN = `${D}\n    ${S("题")}\n\n    甲\n\n    - 一\n\n    \`\`\`\n    x\n    \`\`\`\n\n${E}\n\n后\n`;
  change(IN, (s) => { s.unit("甲").after(paragraph(s, "新")); }, IN.replace("甲\n", "甲\n\n    新\n"), "indented: a paragraph added under the body's own indentation");
  change(IN, (s) => { s.host("一").textContent = "一改"; }, IN.replace("一", "一改"), "indented: an item typed in");
  change(IN, (s) => { s.document.querySelector("main pre code").textContent = "x\ny\n"; }, IN.replace("    x\n", "    x\n    y\n"), "indented: a line typed in its code");
  change(IN, (s) => { s.content().append(s.unit("后")); }, IN.replace(`${E}\n\n后\n`, `    后\n\n${E}\n`), "indented: a block moved in takes the indentation");
  change(IN, (s) => { s.unit("后").after(s.unit("甲")); }, `${IN.replace("    甲\n\n", "")}\n甲\n`, "indented: one moved out leaves it");
  const QUOTED = `> ${D}\n> ${S("题")}\n> 甲\n> ${E}\n`;
  change(QUOTED, (s) => { s.unit("甲").after(paragraph(s, "新")); }, QUOTED.replace("甲\n", "甲\n>\n> 新\n"), "in a quote, tight: a paragraph added");
  const INNER = `${D}\n${S("外")}\n${D}\n${S("内")}\n乙\n${E}\n${E}\n`;
  change(INNER, (s) => { s.unit("乙").after(paragraph(s, "新")); }, INNER.replace("乙\n", "乙\n\n新\n"), "one in one, tight: a paragraph in the inner one");
  change(INNER, (s) => { s.details(0).after(s.details(1)); }, `${D}\n${S("外")}\n${E}\n\n${D}\n${S("内")}\n乙\n${E}\n`, "one in one, tight: the inner one moved out");

  // Closed at the end of a line: what is typed there leaves it so, what is added puts it on a line of its own.
  const item = (s, after, text) => {
    const made = s.document.createElement("li");
    made.setAttribute("data-ge-new", "");
    made.textContent = text;
    [...s.document.querySelectorAll("main li")].findLast((each) => each.firstChild?.data?.trim() === after).after(made);
  };
  const ENDED = `${D}\n${S("题")}\n\n- 一\n- 二${E}\n\n尾\n`;
  change(ENDED, (s) => { s.host("二").textContent = "二改"; }, ENDED.replace("二", "二改"), "closed at an item's end: typed in");
  change(ENDED, (s) => item(s, "二", "三"), ENDED.replace("二", "二\n- 三\n\n"), "closed at an item's end: an item added");
  change(ENDED, (s) => removeUnit(s.details()), "尾\n", "closed at an item's end: deleted");
  const FENCED = `${D}\n${S("题")}\n\n\`\`\`js\nx\n\`\`\`${E}\n尾\n`;
  change(FENCED, (s) => { s.document.querySelector("main pre code").textContent = "x\ny\n"; }, FENCED.replace("x\n", "x\ny\n"), "closed at a fence's end: a line typed in the code");
  const CELL = `${D}\n${S("题")}\n\n${TABLE}${E}\n尾\n`;
  change(CELL, (s) => { s.host("2").textContent = "3"; }, CELL.replace("| 2 |", "| 3 |"), "closed at a row's end: a cell typed in");
  const BOX = `- [ ] ${D}${S("题")}甲${E}\n- [x] 乙\n`;
  change(BOX, (s) => s.document.querySelector("main li").setAttribute("data-checked", ""), BOX.replace("[ ]", "[x]"), "a task of a disclosure ticked");
  change(BOX, (s) => { s.host("甲").textContent = "甲改"; }, BOX.replace("甲", "甲改"), "and typed in");

  // Its title typed in: the tag, the marks and the attributes around the words kept; what would read as Markdown a character
  // reference, which GitHub and Gallery both read as the character.
  const words = (host, was, now) => {
    const walker = host.ownerDocument.createTreeWalker(host, 4);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) if (node.data.includes(was)) return void (node.data = node.data.replace(was, now));
    throw new Error(`no ${was}`);
  };
  for (const [title, was, now, written] of [
    ["<strong>标题</strong>", "标题", "新标题"], ["<b class=\"x\">标</b> 其余", "其余", "别的"], ["看 <code>a.ts</code>", "a.ts", "b.ts"], ["<h3 id=\"h\">大</h3>", "大", "更大"], ["<span style=\"color: red\">红</span>", "红", "红字"], ["<strong><span>里</span></strong>", "里", "里外"],
    ["**粗** 细", "细", "很细"], ["**粗** 细", "粗", "粗体"], ["`c` x", "x", "y"], ["[链](https://a.example) x", "链", "链接"], ["<a href=\"https://a.example\">链</a> 末", "末", "尾"], ["$x$ 式", "式", "式子"], ["\n  <b>一</b>\n  二\n", "二", "三"],
    ["A &amp; B", "B", "C &lt;d>", "C <d>"], ["标题", "标题", "&#42;&#42;不是粗&#42;&#42;", "**不是粗**"], ["标题", "标题", "a*b __init__ C:\\x"],
  ]) {
    const md = `<details class="k" open>\n${S(title)}\n甲\n${E}\n`;
    change(md, (s) => words(s.title(), was, written ?? now), md.replace(was, () => now), `the title ${title}: ${written ?? now}`);
  }
  const STRONG = `${D}${S("<strong>标题</strong>")}\n\n甲\n\n${E}\n\n后\n`;
  change(STRONG, (s) => { s.title().textContent = ""; }, STRONG.replace("<strong>标题</strong>", ""), "a title emptied");
  change('<details class="k" open>\n<summary><b>题</b></summary>\n甲\n</details>\n\n后\n', (s) => { s.unit("后").after(s.details()); words(s.title(), "题", "新题"); s.host("甲").textContent = "甲改"; }, '后\n\n<details class="k" open>\n<summary><b>新题</b></summary>\n\n甲改\n\n</details>\n', "moved and typed in at once: its opening's tags and attributes kept");

  // A title over lines of its own cleared leaves blank lines between its summary's tags (read as a summary whose words stand between
  // blank lines): undone, all between those tags is as it was.
  for (const inner of ["\n题 <b>粗</b>\n", "\n  题 <b>粗</b>\n", "\n\n题 <b>粗</b>\n\n", "\n\n题 <b>粗</b>\n", "\n题 <b>粗</b>\n\n", "题\n<b>粗</b>", "\n题\n<b>粗</b>\n", "\n题\n"]) {
    for (const [first, prefix] of [["", ""], ["", "> "], ["", "> > "], ["- 项\n\n", "  "], ["> [!NOTE]\n", "> "]]) {
      for (const ending of ["\n", "\r\n"]) {
        const lines = `<details open>\n<summary>${inner}</summary>\n\n字。\n\n</details>`.split("\n").map((line) => (line ? `${prefix}${line}` : prefix.trimEnd()));
        const md = `${first}${lines.join("\n")}\n\n尾\n`.replaceAll("\n", ending);
        const store = new Map();
        const shown = view(md, options());
        const gone = put(md, shown, shown.text.replace(/(<span class="doc-details-summary-label"[^>]*>)[^]*?(<\/span><\/summary>)/, "$1$2"), { removed: store });
        assert.ok(gone.file && !gone.file.includes("题"), `${JSON.stringify(md)}: cleared`);
        assert.equal(put(gone.file, gone.view, shown.text, { removed: store }).file, md, `${JSON.stringify(md)}: undone`);
      }
    }
  }

  // Tags that only lay a fold's body out (GitHub's templates and models write them around its Markdown): nothing of them shows, their
  // lines stay where they are, what is typed, put in, taken out and put back goes between them.
  for (const [open, close] of [["<br>", ""], ["<br/>", "<br>"], ["<p>", "</p>"], ['<p align="center">', "</p>"], ["<p>", ""], ["<blockquote>", "</blockquote>"], ['<div class="x" style="padding: 8px">', "</div>"], ["<div><blockquote>", "</blockquote></div>"], ["<dl><dd>", "</dd></dl>"]]) {
    for (const [prefix, dialect] of [["", {}], ["> ", {}], ["", OBSIDIAN]]) {
      const written = (blocks) => `${[D, S("题"), open, "", ...blocks.flatMap((block) => [block, ""]), ...(close ? [close] : []), E].map((line) => `${prefix}${line}`.trimEnd()).join("\n")}\n\n尾\n`;
      const md = written(["甲", "- 一"]);
      checked(md, dialect);
      assert.ok(!view(md, options(dialect)).text.includes("doc-md-raw"), `${md}: no box of raw code`);
      const parsed = parseMarkdown(md, { obsidian: Boolean(dialect.obsidian) });
      assert.deepEqual(markdownFindings(parsed, renderView(parsed, options(dialect))), [], `${md}: gallery check has nothing to say`);
      change(md, (s) => { s.host("甲").textContent = "甲改"; }, written(["甲改", "- 一"]), "typed in", dialect);
      change(md, (s) => { s.unit("甲").before(paragraph(s, "新")); }, written(["新", "甲", "- 一"]), "put in first", dialect);
      change(md, (s) => { s.document.querySelector(".doc-details-content ul").after(paragraph(s, "新")); }, written(["甲", "- 一", "新"]), "put in last", dialect);
      // All of it taken out, and undone.
      const shown = view(md, options(dialect));
      const store = new Map();
      const gone = put(md, shown, shown.text.replace(/(<div class="doc-details-content">)[^]*?(<\/div><\/details>)/, "$1$2"), { removed: store });
      assert.equal(gone.file, written([]), `${md}: emptied`);
      assert.equal(put(gone.file, gone.view, shown.text, { removed: store }).file, md, `${md}: undone`);
    }
  }
  // One of no pair, one closing HTML that has words of its own, a list's or a table's: its source, as ever; so is any outside a fold.
  for (const [md, boxes] of [[`${D}\n${S("题")}\n\n</div>\n\n甲\n\n${E}\n`, 1], [`${D}\n${S("题")}\n\n<div>\n\n甲\n\n${E}\n`, 1], [`${D}\n${S("题")}\n\n<div>乙\n\n甲\n\n</div>\n\n${E}\n`, 2], [`${D}\n${S("题")}\n\n<table><tr><td>\n\n甲\n\n</td></tr></table>\n\n${E}\n`, 2], ["<div>\n\n甲\n\n</div>\n", 2], ["<br>\n\n甲\n", 1]]) {
    assert.equal(checked(md).text.split('class="doc-md-raw"').length - 1, boxes, md);
  }

  // In a quote or a callout, a summary over lines of its own: the marks of the quote at their starts are no words of it, a > past them is.
  const lines = (prefix, summary) => `${["<details>", ...summary, "", "甲", "", "</details>"].map((line) => `${prefix}${line}`.trimEnd()).join("\n")}\n\n尾\n`;
  for (const [md, title, written = title] of [
    [lines("> ", ["<summary>", "  评测明细", "</summary>"]), "评测明细"],
    [lines("> ", ["<summary>", "评测 <b>明细</b>", "第二行", "</summary>"]), "评测 <strong>明细</strong> 第二行"],
    [`> [!NOTE]\n${lines("> ", ["<summary>", "评测明细", "</summary>"])}`, "评测明细"],
    [lines("> > ", ["<summary>", "评测明细", "</summary>"]), "评测明细"],
    [lines("> ", ["<summary>", "> 5 项", "</summary>"]), "&gt; 5 项", "> 5 项"],
    [lines("", ["<summary>", "> 5 项", "</summary>"]), "&gt; 5 项", "> 5 项"],
    [lines("", ["<summary>a", "> b</summary>"]), "a &gt; b", "a\n> b"],
    [lines("> ", ["<summary>", "</summary>"]), ""],
    [lines("> ", ["<summary>", "评测明细", "</summary>"]).replaceAll("\n", "\r\n"), "评测明细"],
  ]) {
    checked(md);
    const drawn = new JSDOM(view(md, options()).text).window.document.querySelector(".doc-details-summary-label").innerHTML;
    assert.equal(drawn.replace(/\s+/g, " "), title, md);
    const words = title.replace(/<[^>]*>/g, "").replaceAll("&gt;", ">");
    if (!title.includes("<")) change(md, (s) => { s.title().textContent = `新${words}`; }, words ? md.replace(written, `新${written}`) : md.replace(/(> )(<\/summary>)/, "$1新$2"));
  }
  change(lines("> ", ["<summary>", "  评测明细", "</summary>"]), (s) => { s.title().textContent = "换一句"; }, lines("> ", ["<summary>", "  换一句", "</summary>"]), "retyped");

  // Deleted and put back (撤销): the very bytes it had, in every spelling.
  for (const md of [STRONG, TIGHT, LINE, IN]) {
    setProfile("markdown");
    try {
      const s = studio(md);
      const fold = s.details();
      const next = fold.nextElementSibling;
      fold.remove();
      assert.ok(!s.commit().written.refused);
      assert.ok(!s.md.includes("<details"), "gone");
      next.before(fold);
      assert.ok(!s.commit().written.refused);
      assert.equal(s.md.replace(/\n+后/, "\n后"), md.replace(/\n+后/, "\n后"), "put back as its bytes");
    } finally {
      setProfile(null);
    }
  }

  // So too whatever held the fold (a fold, a list, an item, a quote, a callout): its title with its formats, its link's address and its
  // atoms. With nothing kept of what was deleted (half an hour gone, the service started again) none of them is lost either: the
  // formats as HTML's tags, which GitHub reads in a <summary>.
  const RICH = '看 [文档](https://a.example/x) 和 <a href="b.md">乙</a> <b>重</b><code>a.ts</code> $x^2$';
  const inner = (prefix, title = RICH) => [`<details>`, `<summary>${title}</summary>`, "", "里", "", "</details>"].map((line, at) => (at === 0 ? "" : `${prefix}${line}`.trimEnd()) + (at === 0 ? line : "")).join("\n");
  for (const [label, held] of [
    ["a fold", (title) => `<details>\n<summary>外</summary>\n\n${inner("", title)}\n\n</details>`],
    ["a fold in a fold", (title) => `<details>\n<summary>外</summary>\n\n<details>\n<summary><em>中</em></summary>\n\n${inner("", title)}\n\n</details>\n\n</details>`],
    ["a list", (title) => `- 一\n\n  ${inner("  ", title)}\n\n- 二`],
    ["a quote", (title) => `> 引\n>\n> ${inner("> ", title)}`],
    ["a callout", (title) => `> [!NOTE]\n> 注\n>\n> ${inner("> ", title)}`],
  ]) for (const kept of [true, false]) {
    const md = `前\n\n${held()}\n\n后\n`;
    const shown = view(md, options());
    const without = shown.text.replace(/(<p data-block-id="[^"]*">前<\/p>)[^]*(?=<p data-block-id="[^"]*">后)/, "$1\n");
    const store = new Map();
    const gone = put(md, shown, without, { removed: store });
    assert.equal(gone.file, "前\n\n后\n", `${label}: gone`);
    const back = put(gone.file, gone.view, shown.text, { removed: kept ? store : new Map() });
    assert.ok(!back.refused, `${label}: ${JSON.stringify(back.refused)}`);
    if (kept) assert.equal(back.file, md, `${label}: put back as its bytes`);
    else assert.ok(back.file.includes(`<summary>${RICH.replace("<b>重</b>", "<strong>重</strong>")}</summary>`), `${label}: put back with its title\n${back.file}`);
  }

  // A title cleared, typed over, or a part of it taken out, and undone: the very bytes it had, its marks or tags, a link in HTML, over
  // two lines (in a quote too).
  for (const title of ["<strong>旧题</strong>", "<b>旧</b>题", "**旧**题", "旧 <em>斜</em>", '看 <a href="b.md">乙</a>', "旧 <kbd>K</kbd>", "<h3>旧</h3>", "a &amp; b", "旧\n题"]) {
    for (const prefix of ["", "> "]) for (const typed of ["", "别的", "题"]) {
      const md = `前\n\n${inner(prefix, title).replace(/^/, prefix).replace("旧\n题", `旧\n${prefix}题`)}\n\n后\n`;
      setProfile("markdown");
      try {
        const s = studio(md);
        const was = s.title().innerHTML;
        s.title().textContent = typed;
        assert.ok(!s.commit().written.refused, `${title}: ${typed}`);
        assert.match(s.md, new RegExp(`<summary>${typed}</summary>`));
        s.title().innerHTML = was;
        assert.ok(!s.commit().written.refused, `${title}: undone`);
        assert.equal(s.md, md, `${title}: undone as its bytes`);
      } finally {
        setProfile(null);
      }
    }
  }
  // A format its file never had written is HTML's tag, never a mark GitHub shows as words; an address its words alone, never <…>, a tag.
  for (const [html, made] of [["<strong>粗</strong>体", "<strong>粗</strong>体"], ["<em>斜</em>", "<em>斜</em>"], ["<s>删</s>", "<del>删</del>"], ["<code>a_b</code> &lt;T>", "<code>a_b</code> &lt;T>"], ['<a href="https://a.example/x">https://a.example/x</a>', "https://a.example/x"]]) {
    change(STRONG, (s) => { s.title().innerHTML = html; }, STRONG.replace("<strong>标题</strong>", made), `a title made ${html}`);
  }
  // Typed over where its words stood against inline code (the page's own space beside it), and into the middle of an address.
  const against = (title) => `前\n\n<details>\n<summary>${title}</summary>\n\n里\n\n</details>\n\n后\n`;
  change(against("标题<kbd>K</kbd>"), (s) => { s.title().textContent = "从 $5 到 $6"; }, against("从 &#36;5 到 &#36;6"));
  change("标题`K`\n\n后\n", (s) => { s.host("标题").textContent = "甲 和 乙"; }, "甲 和 乙\n\n后\n");
  change(against("见 https://a.example/xy 处"), (s) => { const words = s.title().querySelector("a").firstChild; words.data = words.data.replace("//a", "//<a"); }, against("见 [https://&lt;a.example/xy](https://a.example/xy) 处"));

  // `open` among other attributes: put in after the tag's name, taken out where it stands.
  for (const [closed, opened] of [['<details class="x">\n<summary>a</summary>\nx\n</details>\n', '<details open class="x">\n<summary>a</summary>\nx\n</details>\n']]) {
    const shown = view(closed, options());
    assert.equal(put(closed, shown, shown.text.replace('<details class="doc-details"', '<details class="doc-details" open')).file, opened);
  }
  const amid = '<details id="i" open="open" class="x">\n<summary>a</summary>\nx\n</details>\n';
  const shown = view(amid, options());
  assert.equal(put(amid, shown, shown.text.replace('<details class="doc-details" open', '<details class="doc-details"')).file, amid.replace(' open="open"', ""));

  // Linear: a long file of folds, of tags of no fold, of lines that could be anything (no clock: the scan's own steps are counted by
  // the text twice as long, tests/unit/markdown-speed.mjs holds the parse's time).
  for (const piece of [`${D}\n${S("题")}\n甲\n${E}\n`, "<details>\n", "</details>\n", "`<details>` `` ``` <details>\n", "> <details>\n", "- <details>\n", "<div><details>\n"]) {
    const text = piece.repeat(400);
    assert.equal(put(text, view(text, options()), view(text, options()).text).file, text, piece);
  }
}

// ---------- the other readers of a file, or of its text, agree with the page ----------
{
  const plainOf = (title) => title.map(([words, marks]) => (marks?.length ? `<${marks.map((mark) => mark[0]).join("")}>${mark(marks) ?? words}</>` : words)).join("");
  const mark = (marks) => marks.find((each) => each[0] === "e")?.[1];
  const specs = (list) => list.map((each) => (each.type === "toggle" ? `{${plainOf(each.title)}: ${specs(each.children)}}` : each.type === "table" ? "|table|" : `${plainOf(each.title)}${each.children.length ? `(${specs(each.children)})` : ""}`)).join(" ");
  const COMPACT = `${D}\n${S("<strong>题</strong> __init__.py")}\n${TABLE}\n${E}\n尾\n`;
  // The paste of Markdown text, and the older import (src/editor/page/clipboard/import/folds.mjs).
  for (const [md, read] of [
    [COMPACT, "{<b>题</> __init__.py: |table|} 尾"],
    [`${D}${S("一")}甲${E}${D}${S("二")}乙${E}\n尾\n`, "{一: 甲} {二: 乙} 尾"],
    [`${D}\n${S("题")}\n\n- 一\n- 二${E} 后\n`, "{题: 一 二} 后"],
    [`${D}\n${S("题")}\n\n\`\`\`html\n${E}\n\`\`\`\n\n用 \`${E}\` 关\n${E}\n尾\n`, "{题: </details> 用 <c></details></> 关} 尾"],
    [`${D}\n    <summary>\n    **题**\n    </summary>\n\n    甲\n    ${D}\n        ${S("内")}\n        乙\n    ${E}\n${E}\n尾\n`, "{<b>题</>: 甲 {内: 乙}} 尾"],
    [`${D}\n\n${S("题")}\n\n甲\n\n${E}\n`, "{题: 甲}"],
    [`${D}\n<summary>\n\n## 题\n\n</summary>\n\n甲\n\n${E}\n`, "{题: 甲}"],
    [`- ${D}${S("题")}甲${E}\n- 二\n`, "({题: 甲}) 二"],
    [`前 ${D}${S("题")}甲${E} 后\n`, "前 {题: 甲} 后"],
    [`${D}\n${S("$x^2$ D:\\.cache &#42;a&#42;")}\n甲\n${E}\n`, "{<e>x^2</> D:\\.cache *a*: 甲}"],
  ]) {
    assert.equal(specs(fromMarkdown(md)), read, `pasted: ${md}`);
    assert.equal(specs(readMarkdownDocument(md).specs), read, `imported: ${md}`);
  }
  // Its body's tags of layout alone are none of its words, in code they are.
  for (const [open, close] of [["<br>", ""], ["<p>", "</p>"], ["<blockquote>", "</blockquote>"], ['<div class="x">', "</div>"]]) {
    const md = `${D}\n${S("题")}\n${open}\n\n甲\n\n- 一\n\n\`\`\`html\n<br>\n\`\`\`\n\n${close}\n${E}\n`;
    assert.equal(specs(fromMarkdown(md)), "{题: 甲 一 <br>}", `pasted: ${md}`);
    assert.equal(specs(readMarkdownDocument(md).specs), "{题: 甲 一 <br>}", `imported: ${md}`);
    const { text } = await markdownGallery(md, { name: "a.md" });
    assert.match(text, /<div class="doc-details-content">\s*<p[^>]*>甲<\/p>\s*<ul/, `converted: ${md}`);
  }
  // First in a pasted quote, or right under its words: a fold too, no tags among the quote's words.
  assert.equal(specs(fromMarkdown("> <details>\n> <summary>\n> <b>题</b>\n> </summary>\n> 甲\n> </details>\n")), "({<b>题</>: 甲})");
  assert.equal(specs(fromMarkdown("> 引\n> <details><summary>题</summary>甲</details>\n> 后\n")), "引({题: 甲} 后)");
  assert.deepEqual(toBlocks(fromMarkdown("> <details><summary>题</summary>甲</details>\n"), null, {}).map((block) => block.type), ["details"], "no empty quote before it");
  // Not closed, or closing none: the words they are, and what stands after not in one.
  assert.equal(specs(fromMarkdown(`${D}\n${S("题")}\n\n甲\n`)), "<details> <summary>题</summary> 甲");
  assert.equal(specs(readMarkdownDocument(`${D}\n${S("题")}\n\n甲\n\n## 乙\n`).specs), "<details>\n<summary>题</summary> 甲 乙");
  assert.equal(specs(readMarkdownDocument(`甲\n\n${E}\n\n乙\n`).specs), "甲 </details> 乙");
  // A note's line is the file's, its folds parted or not.
  const noted = readMarkdownDocument(`${D}${S("题")}甲${E}\n\n[^无]\n\n${D}\n${S("题")}\n<script>\nx\n</script>\n${E}\n\n[^没]\n`);
  assert.deepEqual(noted.notes.map(({ line, kind }) => [line, kind]), [[3, "footnote"], [7, "html"], [12, "footnote"]]);

  // gallery check says which tag of a fold is missing; one written any other way is nothing to say.
  const said = (md) => { const parsed = parseMarkdown(md); return markdownFindings(parsed, renderView(parsed, options())).map((each) => md.slice(0, each.start).split("\n").length + ": " + each.message); };
  assert.deepEqual(said(`甲\n\n${D}\n${S("题")}\n\n乙\n`), ["3: 这个 <details> 没有配对的 </details>，Gallery 不当成折叠列表，显示成原文：在它的内容后面补一行 </details>"]);
  assert.deepEqual(said(`甲\n\n${E}\n\n乙\n`), ["3: 这个 </details> 前面没有配对的 <details>，Gallery 把它显示成原文：删掉它，或者补上 <details>"]);
  assert.deepEqual(said(`${D}${S("<b>题</b>")}甲${E}\n\n${D}\n${S("**题**")}\n- 甲\n${E}\n`), []);
  // The outline of a file shown as its text: the headings the page shows.
  for (const md of [`${D}\n${S("题")}\n## 甲\n${E}\n## 乙\n`, `${D}\n    ${S("题")}\n\n    ## 甲\n\n    \`\`\`\n    # 不是\n    \`\`\`\n${E}\n\n## 乙\n\n    # 不是\n`, `${D}\n    ${S("外")}\n    ${D}\n        ${S("内")}\n        ## 甲\n    ${E}\n${E}\n## 乙\n`]) {
    assert.deepEqual(outlineOf(md).headings.map(({ text, line }) => [text, line]), view(md, options()).headings.filter((each) => !each.title).map((each) => [each.text, md.slice(0, md.indexOf(`## ${each.text}`)).split("\n").length]), md);
  }
  // A long text's reading panel (a sheet's cell): its blocks as blocks.
  assert.match(snippetHtml(COMPACT).html, /<strong>题<\/strong>[^]*<table>[^]*<\/table><p>尾<\/p>/);

  // 转换为 Gallery: the page's folds, a fold the page shows as its source a read-only block of that source.
  const main = async (md) => new JSDOM((await markdownGallery(md, { name: "a.md" })).text).window.document.querySelector("main");
  const converted = await main(`${COMPACT}\n${D}\n${S("外")}\n甲\n\n${D}${S("内")}乙${E}\n\n${D}\n${S("没关")}\n\n丙\n\n${E}\n`);
  const [first, inner] = converted.querySelectorAll("details.doc-details");
  assert.equal(first.querySelector("summary").textContent, "题 __init__.py");
  assert.ok(first.querySelector("summary strong") && first.querySelector(".doc-details-content > .doc-table-wrap"));
  assert.equal(inner.querySelector(".doc-details-content").textContent.trim(), "乙");
  const source = converted.querySelector(".doc-md-raw");
  assert.equal(source.getAttribute("data-md-src"), `${D}\n${S("外")}`);
  assert.equal(source.innerHTML, "<pre>&lt;details&gt;\n&lt;summary&gt;外&lt;/summary&gt;</pre>");

  globalThis.document = new JSDOM("<main></main>").window.document;
  // A title Gallery writes as Markdown (a copy, an export, 转换为 Markdown): its words read back as words, on every page.
  for (const title of ["**不是粗** a_b `c` $5 和 $6", "$x$ 和 $y$", "[a](b) [^1] [[w]]", "~~d~~ ==h== %%c%%", "2 * 3 * 4", "&amp;lt; &lt;b>", "a*b*c"]) {
    const [line] = formats([{ type: "details", html: title, blocks: [] }]).text.split("\n");
    const words = new JSDOM(`<p>${title}</p>`).window.document.querySelector("p").textContent;
    for (const dialect of [{}, OBSIDIAN]) {
      const shown = new JSDOM(checked(`${line}\n\n甲\n\n${E}\n`, dialect, line).text).window.document.querySelector(".doc-details-summary-label");
      assert.equal(shown.innerHTML.includes("<"), false, line);
      assert.equal(shown.textContent, words, line);
    }
    assert.equal(specs(fromMarkdown(`${line}\n\n${E}`)), `{${words}: }`, line);
  }
  assert.equal(formats([{ type: "details", html: '式 <span class="doc-math-inline" contenteditable="false">\\(x^2\\)</span> <strong>粗</strong> 2 * 3', blocks: [] }]).text.split("\n")[0], "<details><summary>式 $x^2$ <strong>粗</strong> 2 * 3</summary>");
}

// ---------- 4.3 of the plan: a sentence changed outside, or inside, the rest of the file byte for byte ----------
{
  const MIXED = fs.readFileSync(path.join(projectRoot, "tests", "fixtures", "markdown-lossless", "features", "24-details-mixed.md"), "utf8");
  checked(MIXED);
  for (const [was, now, where] of [["结论：A 更好。", "结论：B 更好。", "outside, after the disclosure"], ["里面的字。", "里面改过的字。", "inside the disclosure in a callout"], ["列表里的字。", "列表里改过的字。", "inside the disclosure in a list item"], ["外层的一段。", "外层改过的一段。", "inside the open one"], ["第二项", "第二条", "inside the nested one"], ["没有类型的提示块。", "没有类型的提示块，改过。", "in the callout of no type beside them"]]) {
    change(MIXED, (s) => { s.host(was).textContent = now; }, MIXED.replace(was, now), `${where}: that sentence alone`);
  }
}

// ---------- a write outside takes its </details> away while the reader types in it (the plan's 3.4 risk) ----------
// The page's edit, made against the view it opened on, goes into the file as it is now (commitEdits against the new view, as
// the service does after a write outside): the <details> line left alone is a read-only block there, the blocks that were in
// it the page's own, and the reader's words are in theirs; the words written outside meanwhile kept beside them.
{
  const MD = "前文。\n\n<details><summary>标题</summary>\n\n里面的字。\n\n第二段。\n\n</details>\n\n结论。\n";
  for (const [outside, expected, label] of [
    [MD.replace("\n\n</details>\n", "\n"), "前文。\n\n<details><summary>标题</summary>\n\n里面的字，读者改了。\n\n第二段。\n\n结论。\n", "its </details> deleted"],
    [MD.replace("第二段。", "第二段，外部改了。").replace("\n\n</details>\n", "\n"), "前文。\n\n<details><summary>标题</summary>\n\n里面的字，读者改了。\n\n第二段，外部改了。\n\n结论。\n", "and another sentence of it changed"],
  ]) {
    setProfile("markdown");
    const s = studio(MD);
    s.host("里面的字。").textContent = "里面的字，读者改了。";
    const built = s.commits.build();
    setProfile(null);
    const now = view(outside, options());
    assert.equal((now.text.match(/doc-md-raw/g) ?? []).length, 1, `${label}: the <details> line alone a read-only block`);
    const receipt = commitEdits({ current: now.text, ...built.request, opening: s.opening, seal });
    const written = put(outside, now, receipt.text);
    assert.ok(!written.refused, `${label}: ${JSON.stringify(written.refused)}`);
    assert.equal(written.file, expected, `${label}: the reader's words in their paragraph, nothing lost`);
  }
}

// ---------- `open`: the file's, written where the engine's result changes it (a page never sends the reader's) ----------
{
  const md = "<details><summary>a</summary>\n\nx\n\n</details>\n";
  const shown = view(md, options());
  const opened = put(md, shown, shown.text.replace('<details class="doc-details"', '<details class="doc-details" open'));
  assert.equal(opened.file, "<details open><summary>a</summary>\n\nx\n\n</details>\n", "given its open: ` open` after <details");
  const again = put(opened.file, opened.view, opened.view.text.replace(/<details class="doc-details" open/, '<details class="doc-details"'));
  assert.equal(again.file, md, "and taken off");
  const valued = '<details open="">\n<summary>a</summary>\n\nx\n\n</details>\n';
  const shownValued = view(valued, options());
  assert.equal(put(valued, shownValued, shownValued.text.replace(/<details class="doc-details" open/, '<details class="doc-details"')).file, "<details>\n<summary>a</summary>\n\nx\n\n</details>\n", "one of a value taken off whole");
}

// ---------- waiting: a new one of no words waits; the page's empty paragraph in a new one is no block of the file ----------
{
  setProfile("markdown");
  try {
    const s = studio("前\n");
    const made = newDetails(s.document);
    s.unit("前").after(made);
    assert.equal(s.commit(), null, "a new one, its title and its paragraph empty: nothing to write yet");
    made.querySelector(".doc-details-summary-label").textContent = "只有标题";
    const first = s.commit();
    assert.ok(first && !first.written.refused, `its title typed: written (${JSON.stringify(first?.written.refused)})`);
    agrees(first);
    assert.equal(s.md, "前\n\n<details><summary>只有标题</summary>\n\n</details>\n", "its title typed: written with no blocks, its empty paragraph waiting on the page");
    const waiting = made.querySelector(".doc-details-content > p");
    assert.ok(waiting?.isConnected, "the empty paragraph still in it on the page");
    waiting.textContent = "后来打的字";
    const second = s.commit();
    assert.ok(second && !second.written.refused, `then words in it: written (${JSON.stringify(second?.written.refused)})`);
    agrees(second);
    assert.equal(s.md, "前\n\n<details><summary>只有标题</summary>\n\n后来打的字\n\n</details>\n", "then words in it: put in it, between its two lines");
    checked(s.md);
  } finally {
    setProfile(null);
  }
}

// ---------- the third round trip (4.1 of the plan): copied and pasted, both ways ----------
// Through the clipboard's own data (described, as JSON, checked), degraded by the page's profile and built as the paste builds,
// then written: a Markdown page's disclosure pasted on another Markdown page is the same lines; on a Gallery document (no
// profile) the editor's disclosure, its table and titled code in it; a Gallery document's (a title of formats, a color) on a
// Markdown page its title's words, no color.
{
  const own = await import("../../src/editor/page/clipboard/own/index.mjs");
  const { connectPages } = await import("../../src/editor/page/page-objects.mjs");
  // The code block's page object (the editor's: its code as the page holds it, a closed one's its <code>'s text).
  connectPages({ code: { textOf: (node) => node.querySelector("pre code, pre")?.textContent.replace(/\n$/, "") ?? null } });
  const onPage = (md, act, profile = "markdown") => {
    const s = studio(md);
    const saved = { document: globalThis.document, Node: globalThis.Node };
    Object.assign(globalThis, { document: s.document, Node: s.window.Node });
    try {
      setProfile(profile);
      return act(s);
    } finally {
      setProfile(null);
      Object.assign(globalThis, saved);
    }
  };
  const pasted = (s, blocks) => {
    let after = s.host("段落");
    for (const block of degradeBlocks(blocks, pageProfile()).blocks) { const made = own.build(s.document, block); after.after(made); after = made; }
    const out = s.commit();
    assert.ok(out && !out.written.refused, JSON.stringify(out?.written.refused));
    agrees(out);
    return out.written.file;
  };
  const copied = onPage(EXAMPLE, (s) => {
    const described = own.describe(s.details());
    assert.equal(described.type, "details");
    assert.equal(described.html, "评测明细");
    assert.deepEqual(described.blocks.map((block) => [block.type, block.title ?? null]), [["copy", null], ["code", "demo.py"]], "copied: its table (a copy of its unit, as a table is copied) and its titled code");
    return own.parse(JSON.stringify({ v: 1, blocks: JSON.parse(JSON.stringify([described])) }));
  });
  assert.ok(copied, "the clipboard's own data, checked");
  const FOLD = EXAMPLE.slice(EXAMPLE.indexOf("<details>"), EXAMPLE.indexOf("\n\n结论"));
  assert.equal(onPage("段落\n", (s) => pasted(s, copied)), `段落\n\n${FOLD}\n`, "pasted on another Markdown page: the same lines");
  onPage("段落\n", (s) => {
    const made = own.build(s.document, copied[0]);
    assert.ok(made.matches("details.doc-details"), "pasted on a Gallery document: the editor's disclosure");
    assert.equal(made.querySelector(".doc-details-summary-label").textContent, "评测明细");
    assert.ok(made.querySelector(".doc-details-content .doc-table-wrap table") && made.querySelector(".doc-details-content .doc-code"), "its table and its code in it");
  }, null);
  const gallery = [{ type: "details", html: "<strong>粗</strong> 标题", color: "doc-highlight-blue", blocks: [{ type: "paragraph", html: "里面" }] }];
  assert.equal(onPage("段落\n", (s) => pasted(s, gallery)), "段落\n\n<details><summary>粗 标题</summary>\n\n里面\n\n</details>\n", "a Gallery document's pasted on a Markdown page: its title's words, no color");
  assert.equal(own.formats(copied).text, FOLD, "copied as Markdown (another program's paste): the same lines");
}

// ---------- the profile: offered, its title plain words, pasted as itself ----------
{
  for (const dialect of [null, { obsidian: true }]) {
    const profile = profileOf("markdown", dialect);
    assert.ok(offersBlock(profile, "details"), "a Markdown page offers a disclosure");
    assert.ok(!hasFeature(profile, "detailsTitleMarks"), "its title plain words");
    const out = degradeBlocks([{ type: "details", html: "<strong>粗</strong> &amp; 细", color: "doc-highlight-blue", blocks: [{ type: "paragraph", html: "x" }] }], profile).blocks;
    assert.deepEqual(out, [{ type: "details", html: "粗 &amp; 细", blocks: [{ type: "paragraph", html: "x" }] }], "pasted: itself, its title plain, its color gone");
  }
  assert.ok(hasFeature(null, "detailsTitleMarks"), "a Gallery document's title has marks");
}
