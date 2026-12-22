import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { captureLayout, newHost, prepareBlock } from "../../src/editor/page/core.mjs";
import { convertBlock } from "../../src/editor/page/convert.mjs";
import { createCommits } from "../../src/editor/page/commit.mjs";
import { setProfile } from "../../src/editor/page/profile.mjs";
import { newDetails } from "../../src/editor/components/details/page.mjs";
import { commitEdits, hashOf, instrument, shownSource } from "../../src/editor/source.mjs";
import { scan } from "../../src/editor/source/blocks.mjs";
import { put, view } from "../../src/formats/markdown/index.mjs";
import { normalForm } from "../../src/formats/markdown/inline.mjs";
import { wrapped, wrapHead } from "../../src/formats/markdown/wraps.mjs";
import { parseMarkdown } from "../../src/formats/markdown/parse.mjs";
import { degradeBlocks } from "../../src/shared/degrade.mjs";
import { hasFeature, offersBlock, profileOf } from "../../src/shared/profiles.mjs";
import { removeUnit } from "./page-harness.mjs";
import fs from "node:fs";
import path from "node:path";
import { projectRoot } from "../../src/shared/paths.mjs";
import { findIn, reportLines } from "../../src/shared/search.mjs";

// 0.5.2's notes 6.5 (03 §4: 折叠容器; docs/folders.md "The page", "Writing back"): a Markdown page reads GitHub's README way of
// folding blocks, `<details><summary>标题</summary>`, a blank line, Markdown blocks, a blank line, `</details>`, as the editor's
// disclosure (折叠列表, details.doc-details), its title the summary's plain words, its blocks in it (a table, a titled code block),
// nested, in a list item, in a quote. Each view keeps the four rules of 3.4; each change through the real page (jsdom) and the real
// engine is written by put where it was made: the summary's characters, the blocks between, both HTML blocks with a whole delete.
// Any other shape (one HTML block holding both, a summary of tags, an opening of no closing) stays a read-only block of HTML.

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
  const state = { md, removed: new Map() };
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
    const receipt = commitEdits({ current: state.view.text, ...built.request, opening: state.opening, seal });
    const written = put(state.md, state.view, receipt.text, { removed: state.removed });
    state.last = { receipt, written, request: built.request };
    if (!written.refused) {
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

  // Any other shape: read-only HTML, as before.
  for (const [md, why] of [
    ["<details><summary>a</summary>x</details>\n", "one HTML block holding both"],
    ["<details><summary><b>粗</b></summary>\n\nx\n\n</details>\n", "a summary of tags"],
    ["<details>\n\nx\n", "an opening of no closing"],
    ["<details class=\"x\"><summary>a</summary>\n\nx\n\n</details>\n", "an attribute besides open"],
    ["<details><summary>a</summary>\n<p>more</p>\n\nx\n\n</details>\n", "an opening holding more HTML"],
  ]) {
    const main = mainOf(checked(md, {}, why).text);
    assert.ok(!main.includes('class="doc-details"'), `${why}: no disclosure`);
    assert.ok(main.includes("doc-md-raw"), `${why}: read-only HTML`);
  }
  // Paired as HTML pairs them: an inner one of another shape inside keeps the outer's closing its own.
  const outer = mainOf(checked("<details><summary>外</summary>\n\n<details><summary><i>内</i></summary>\n\n文字\n\n</details>\n\n</details>\n").text);
  assert.equal((outer.match(/class="doc-details"/g) ?? []).length, 1, "the outer read, the inner (a summary of tags) read-only");

  // wraps.mjs on its own.
  const { tree } = parseMarkdown("<details><summary>a &lt; b</summary>\n\nx\n\n</details>\n");
  const head = wrapHead("<details><summary>a &lt; b</summary>\n\nx\n\n</details>\n", tree.children[0]);
  assert.equal(head.summary.text, "a < b", "the summary's words as HTML reads them");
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
  const { pageProfile } = await import("../../src/editor/page/profile.mjs");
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
