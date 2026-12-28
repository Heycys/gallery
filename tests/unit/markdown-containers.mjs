import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { captureLayout, newHost, prepareBlock } from "../../src/editor/page/core.mjs";
import { createCommits } from "../../src/editor/page/commit.mjs";
import { pageProfile, setProfile } from "../../src/editor/page/profile.mjs";
import { retypeQuote } from "../../src/editor/components/quote/page.mjs";
import { commitEdits, hashOf, instrument, shownSource } from "../../src/editor/source.mjs";
import { scan } from "../../src/editor/source/blocks.mjs";
import { rematch, unitFacts } from "../../src/editor/source/rematch.mjs";
import { put, view } from "../../src/formats/markdown/index.mjs";
import { normalForm } from "../../src/formats/markdown/inline.mjs";
import { putParagraph } from "../../src/formats/markdown/paragraph-put.mjs";
import { markdownFindings } from "../../src/formats/markdown/check.mjs";
import { outlineOf } from "../../src/formats/markdown/outline-lines.mjs";
import { parseMarkdown } from "../../src/formats/markdown/parse.mjs";
import { snippetHtml } from "../../src/formats/markdown/snippet.mjs";
import { findIn, reportLines } from "../../src/shared/search.mjs";
import { markdownGallery } from "../../src/transfer/convert/markdown-gallery.mjs";
import { removeUnit } from "./page-harness.mjs";

// The containers between two lines of colons of a Markdown file (`::: tip 标题` … `:::`, `:::note[标题]`, `::: details`, `:::spoiler`:
// VitePress's, Docusaurus's, Astro's, HackMD's, Yuque's; docs/folders.md "A container's spellings"): on the page the callout or the fold each
// is, the page's markup the same as of `> [!TIP]` and `<details>`; an edit written in the file's own spelling, the two lines kept but for
// what of them it changes; undone, the bytes there were. What one line says and which goes with which: tests/unit/markdown-regions.mjs.

globalThis.document = new JSDOM("<!doctype html><html></html>").window.document;

const OBSIDIAN = { obsidian: true, wikilinks: true, breaks: true };
const options = (dialect = {}) => ({ doc: "abcd1234", name: "note.md", dialect });
const seal = (source) => hashOf(`test:${source}`);

function checked(md, dialect = {}, label = md.slice(0, 60)) {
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
  const kept = new Map(); // (as the worker keeps them for put: get, has and set alone)
  const state = { md, removed: { get: (id) => kept.get(id), has: (id) => kept.has(id), set: (id, entry) => void kept.set(id, entry) } };
  lastStudio = state;
  state.view = view(state.md, options(dialect));
  const { html, map } = instrument(state.view.text);
  map.profile = "markdown";
  state.window = new JSDOM(html).window;
  const { document } = state.window;
  const baselines = new Map();
  for (const block of map.blocks) baselines.set(block.id, prepareBlock(document.querySelector(`[data-ge-block="${block.id}"]`), block));
  let layout = captureLayout(document, map);
  Object.assign(state, { document, map, baselines, opening: state.view.text });
  state.commits = createCommits({ root: document, map, baselines, units: new Map(), boxes: new Map(), getLayout: () => layout, setLayout: (next) => (layout = next) });
  state.commit = () => {
    const built = state.commits.build();
    if (!built) return null;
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
  state.hosts = () => [...document.querySelectorAll("[data-ge-block]")];
  state.host = (words) => state.hosts().find((node) => node.textContent === words) ?? state.hosts().find((node) => node.textContent.includes(words));
  state.unit = (words) => state.host(words).closest("[data-ge-unit]");
  state.box = (index = 0) => document.querySelectorAll("main :is(blockquote[data-md-callout], .doc-callout, details)")[index];
  state.title = (index = 0) => state.box(index).querySelector(".doc-md-callout-label, .doc-details-summary-label");
  return state;
}
function agrees({ written, receipt }) {
  const mine = view(written.file, { ...written.view.options, ids: written.view.ids }).text;
  assert.equal(mine, written.view.text, "put's view is the file's");
  const [a, b] = [scan(mine), scan(receipt.text)];
  const order = (scanned) => [...scanned.units].sort((x, y) => x.elStart - y.elStart).map((unit) => `${unit.blockId}:${unit.tag}:${unit.parent === null ? "-" : scanned.units[unit.parent].blockId}`);
  assert.deepEqual(order(a), order(b), "the same units in the same places");
  const blocks = (scanned, text) => [...scanned.blocks].sort((x, y) => x.innerStart - y.innerStart).map((block) => normalForm(text.slice(block.innerStart, block.innerEnd), { trim: block.kind !== "code" && block.kind !== "tex" }));
  assert.deepEqual(blocks(a, mine), blocks(b, receipt.text), "the same words in every block");
}
const onPage = (md, dialect, run) => {
  setProfile("markdown", dialect.obsidian ? { obsidian: true } : null);
  try {
    return run(studio(md, dialect));
  } finally {
    setProfile(null);
  }
};
// One change through the page, written, to `expected`; and taken back (`back`: another step of the page's, else the view there was): the file as it was.
function change(md, act, expected, label = expected, dialect = {}) {
  return onPage(md, dialect, (s) => {
    const before = s.view.text;
    act(s);
    const out = s.commit();
    assert.ok(out, `${label}: something to commit`);
    assert.ok(!out.written.refused, `${label}: written (${JSON.stringify(out.written.refused)})`);
    agrees(out);
    assert.equal(out.written.file, expected, label);
    checked(expected, dialect, label);
    const undone = put(s.md, s.view, before, { removed: s.removed });
    assert.ok(!undone.refused, `${label}, undone: ${JSON.stringify(undone.refused)}`);
    assert.equal(undone.file, md, `${label}: undone, the bytes there were`);
    return s;
  });
}
const paragraph = (s, words) => {
  const p = newHost(s.document, "paragraph");
  p.textContent = words;
  return p;
};

// What a page shows, short: a callout `<type|title: its blocks>` (no `|` where it has no title row), a fold `{title: its blocks}` (`+`, open), a
// quote `"its blocks"`, any other as in tests/unit/markdown-details.mjs.
function shape(md, dialect = {}) {
  const { document } = new JSDOM(checked(md, dialect).text).window;
  const words = (node) => node.textContent.replace(/\s+/g, " ").trim();
  const read = (node) => {
    if (node.matches("details.doc-details")) return `{${node.open ? "+" : ""}${node.querySelector(".doc-details-summary-label").innerHTML}: ${all(node.querySelector(":scope > .doc-details-content"))}}`;
    if (node.matches("blockquote[data-md-callout]")) return `<${node.dataset.mdCallout}|${node.querySelector(".doc-md-callout-label").innerHTML}: ${all(node)}>`;
    if (node.matches(".doc-callout")) return `<${node.dataset.callout}: ${all(node)}>`;
    if (node.matches("blockquote")) return `"${all(node)}"`;
    if (node.matches(".doc-table-wrap")) return `|${[...node.querySelectorAll("th, td")].map(words).join(" ")}|`;
    if (node.matches("ul, ol")) return `(${[...node.children].map((item) => (item.querySelector("details, blockquote, .doc-callout, ul, ol") ? `${item.firstChild.nodeType === 3 ? item.firstChild.data.trim() : ""}${all(item)}` : words(item))).join(" ")})`;
    if (node.matches(".doc-code")) return `\`${node.querySelector("code").textContent}\``;
    if (node.matches(".doc-md-raw")) return `!${words(node)}!`;
    return words(node);
  };
  const all = (box) => [...box.children].filter((node) => !node.matches(".doc-header, .doc-md-callout-title")).map(read).join(" ");
  return all(document.querySelector("main")).trim();
}

// ---------- reading ----------
{
  for (const [md, shown, vault = shown] of [
    // GitHub's five with no title are Gallery's callout; any with a title, and any other type, one with a title row.
    ["::: tip\n正文\n:::\n", "<tip: 正文>", "<tip|: 正文>"],
    ["::: tip 标题\n正文\n:::\n", "<tip|标题: 正文>"],
    [":::note[标 **题**]\n正文\n:::\n", "<note|标 <strong>题</strong>: 正文>"],
    ["::: info\n正文\n:::\n", "<info|: 正文>"],
    ["::: danger 停\n\n正文\n\n:::\n", "<danger|停: 正文>"],
    ["::: WARNING\n正文\n:::\n", "<warning: 正文>", "<warning|: 正文>"],
    [":::tips\n正文\n:::\n", "<tip: 正文>", "<tip|: 正文>"],
    ["::: note {#id .big}\n正文\n:::\n", "<note: 正文>", "<note|: 正文>"],
    ["::: tip 用 {name} 占位\n正文\n:::\n", "<tip|用 {name} 占位: 正文>"],
    ["::: details\n正文\n:::\n", "{: 正文}"],
    ["::: details 点我 {open}\n正文\n:::\n", "{+点我: 正文}"],
    [':::spoiler 看 `x` {state="open"}\n正文\n:::\n', "{+看 <code>x</code>: 正文}"],
    // A title that lost its words keeps its row.
    [":::note[]\n正文\n:::\n", "<note|: 正文>"],
    ["::: note \n正文\n:::\n", "<note|: 正文>"],
    // What stands in it, and right beside it: each a block of its own, no blank line needed.
    ["前\n::: tip\n甲\n乙\n\n丙\n:::\n后\n", "前 <tip: 甲 乙 丙> 后", "前 <tip|: 甲乙 丙> 后"],
    ["::: tip 表\n| a | b |\n| - | - |\n| 1 | 2 |\n:::\n尾\n", "<tip|表: |a b 1 2|> 尾"],
    ["::: tip 列\n- 一\n- 二\n:::\n尾\n", "<tip|列: (一 二)> 尾"],
    ["::: tip 码\n```js\n:::\n```\n:::\n", "<tip|码: `:::`>"],
    ["::: tip 引\n> 甲\n:::\n尾\n", '<tip|引: "甲"> 尾'],
    ["::: tip 标\n---\n甲\n:::\n---\n", "<tip|标:  甲>"],
    ["::: tip\n:::\n尾\n", "<tip: > 尾", "<tip|: > 尾"],
    // In each other, in folds, in quotes and items.
    ["::: tip 外\n甲\n::: danger 内\n乙\n:::\n丙\n:::\n尾\n", "<tip|外: 甲 <danger|内: 乙> 丙> 尾"],
    [":::: details 外\n::: info 内\n乙\n:::\n::::\n", "{外: <info|内: 乙>}"],
    ["<details><summary>折</summary>\n::: tip 内\n甲\n:::\n</details>\n尾\n", "{折: <tip|内: 甲>} 尾"],
    ["::: tip 外\n<details><summary>折</summary>甲</details>\n:::\n尾\n", "<tip|外: {折: 甲}> 尾"],
    ["> ::: tip 引里\n> 甲\n> :::\n> 尾\n", '"<tip|引里: 甲> 尾"'],
    ["> [!note] 外\n> ::: tip 内\n> 甲\n> :::\n", "<note|外: <tip|内: 甲>>"],
    ["- 项\n  ::: tip 项里\n  甲\n  :::\n- 二\n", "(项<tip|项里: 甲> 二)"],
    ["- ::: tip 头一块\n  甲\n  :::\n- 二\n", "(<tip|头一块: 甲> 二)"],
    ["甲[^1]\n\n[^1]: 注\n\n    ::: tip 注里\n    乙\n    :::\n", "甲1 注 注里 乙"],
    ["::: tip 标\r\n甲\r\n\r\n- 一\r\n:::\r\n尾\r\n", "<tip|标: 甲 (一)> 尾"],
    // Its closing in under its last item, as Prettier writes one right under a list.
    ["::: tip 标\n1. 一\n2. 二\n   :::\n\n尾\n", "<tip|标: (一 二)> 尾"],
    ["- 项\n  ::: tip 标\n  - 一\n    :::\n  尾\n", "(项<tip|标: (一)> 尾)"],
    ["<details><summary>外</summary>\n\n::: tip 标\n- 一\n  :::\n\n尾\n\n</details>\n", "{外: <tip|标: (一)> 尾}"],
    ["::: tip 标\n- 一\n  ::: note\n  二\n  :::\n:::\n", "<tip|标: (一<note: 二>)>", "<tip|标: (一<note|: 二>)>"],
    // None: the words they are, nothing after swallowed.
    ["::: tip 标题\n甲\n\n乙\n", "::: tip 标题 甲 乙", "::: tip 标题甲 乙"],
    ["甲\n\n:::\n\n乙\n", "甲 ::: 乙"],
    ["::: code-group\n甲\n:::\n\n乙\n", "::: code-group 甲 ::: 乙", "::: code-group甲::: 乙"],
    [":::{note}\n甲\n:::\n", ":::{note} 甲 :::", ":::{note}甲:::"],
    ["::: tip 外\n::: code-group\n甲\n:::\n乙\n:::\n尾\n", "<tip|外: ::: code-group 甲 ::: 乙> 尾", "<tip|外: ::: code-group甲:::乙> 尾"],
    ["用 ::: tip 写\n", "用 ::: tip 写"],
    ["\\::: tip\n甲\n\n\\:::\n", "::: tip 甲 :::", "::: tip甲 :::"],
    ["```md\n::: tip\n甲\n:::\n```\n", "`::: tip\n甲\n:::`"],
    // (Crossed with a fold: the fold stands. A title that is a link's own name: words.)
    ["::: tip 标\n<details><summary>折</summary>\n甲\n:::\n</details>\n", "::: tip 标 {折: 甲 :::}", "::: tip 标 {折: 甲:::}"],
    [":::note[甲]\n乙\n:::\n\n[甲]: http://x.y\n", ":::note甲 乙 :::", ":::note甲乙:::"],
  ]) {
    assert.equal(shape(md), shown, md);
    assert.equal(shape(md, OBSIDIAN), vault, `in a vault: ${md}`);
  }
  // The page's markup is the one `> [!TIP]` and `<details>` make, nothing in it of how the file writes it.
  for (const [colons, own] of [["::: tip\n甲\n:::\n", "> [!TIP]\n> 甲\n"], ["::: info 标 **题**\n甲\n:::\n", "> [!info] 标 **题**\n> 甲\n"], [":::note[标]\n甲\n:::\n", "> [!note] 标\n> 甲\n"], ["::: details 标 {open}\n甲\n:::\n", "<details open><summary>标</summary>\n\n甲\n\n</details>\n"], ["::: spoiler\n:::\n", "<details>\n\n</details>\n"]]) {
    for (const dialect of [{}, OBSIDIAN]) assert.equal(strip(mainOf(checked(colons, dialect).text)), strip(mainOf(checked(own, dialect).text)), `${colons} shown as ${own}`);
  }
}

// ---------- writing: its opening line, its type, its title, its blocks; every one of them undone ----------
{
  const T = "前\n\n::: tip 标题\n正文\n:::\n\n后\n";
  change(T, (s) => { s.title().textContent = "新标题"; }, T.replace("标题", "新标题"), "a title: its words alone");
  change(T, (s) => { s.title().textContent = ""; }, T.replace(" 标题", " "), "its words all gone: the space that keeps its row");
  change(T, (s) => { s.title().innerHTML = "看 <code>x</code>"; }, T.replace("标题", "看 `x`"), "Markdown in it");
  change(T, (s) => { s.title().textContent = "标题 {.x}"; }, T.replace("标题", "标题 \\{\\.x\\}"), "words that would read as attributes: escaped");
  change(T, (s) => { s.title().textContent = "标题 :::"; }, T.replace("标题", "标题 \\:\\:\\:"), "words that would close it: escaped");
  change(T, (s) => s.box().setAttribute("data-md-callout", "danger"), T.replace("tip", "danger"), "its type: the word alone");
  change(T, (s) => { s.box().setAttribute("data-md-callout", "bug"); s.title().textContent = "虫"; }, T.replace("tip 标题", "bug 虫"), "its type and its title at once");
  change(T, (s) => { s.host("正文").textContent = "改过"; }, T.replace("正文", "改过"), "a paragraph of it");
  change(T, (s) => s.unit("正文").before(paragraph(s, "新")), T.replace("正文", "新\n\n正文"), "a block first in it: right under its opening");
  change(T, (s) => s.unit("正文").after(paragraph(s, "新")), T.replace("正文", "正文\n\n新"), "one last in it");
  change(T, (s) => s.box().after(paragraph(s, "新")), T.replace("\n后", "\n新\n\n后"), "one after it");
  change(T, (s) => removeUnit(s.unit("正文")), T.replace("正文\n", ""), "its last block gone: its two lines stay");
  change(T, (s) => removeUnit(s.box()), "前\n\n后\n", "it gone: both its lines and what is in it");

  const B = ":::note[标题]{.x}\n正文\n:::\n";
  change(B, (s) => { s.title().textContent = "甲 ] 乙"; }, B.replace("标题", "甲 \\] 乙"), "a bracket in a title in brackets: escaped");
  change(B, (s) => { s.title().textContent = "甲 [乙] 丙"; }, B.replace("标题", "甲 [乙] 丙"), "a pair of them as they are");
  change(B, (s) => { s.title().textContent = ""; }, B.replace("标题", ""), "none left: the brackets keep its row");
  change(B, (s) => s.box().setAttribute("data-md-callout", "info"), B.replace("note", "info"), "its type before a bracket");
  change(":::note[ 标题 ]\n正文\n:::\n", (s) => { s.title().textContent = "标题一"; }, ":::note[ 标题一 ]\n正文\n:::\n", "the spaces within its brackets as they are");

  // Where it has no title: put after its name, before its attributes, in the way it is written.
  const typed = (s) => { s.title().textContent = "新标题"; };
  for (const [md, expected] of [
    ["::: info\n甲\n:::\n", "::: info 新标题\n甲\n:::\n"],
    [":::info\n甲\n:::\n", ":::info[新标题]\n甲\n:::\n"],
    ["::: info {.x}\n甲\n:::\n", "::: info 新标题 {.x}\n甲\n:::\n"],
    [":::info{.x}\n甲\n:::\n", ":::info[新标题]{.x}\n甲\n:::\n"],
    [":::note[]\n甲\n:::\n", ":::note[新标题]\n甲\n:::\n"],
    ["::: note \n甲\n:::\n", "::: note 新标题\n甲\n:::\n"],
    ["::: note  {.x}\n甲\n:::\n", "::: note 新标题 {.x}\n甲\n:::\n"],
    ["::: details\n甲\n:::\n", "::: details 新标题\n甲\n:::\n"],
    [":::spoiler\n甲\n:::\n", ":::spoiler 新标题\n甲\n:::\n"],
    [":::details{open}\n甲\n:::\n", ":::details 新标题 {open}\n甲\n:::\n"],
  ]) change(md, typed, expected, `a title given: ${md.split("\n")[0]}`);
  // A type that is no longer one of GitHub's five needs no place kept, one that becomes one does.
  const empty = (type) => (s) => s.box().setAttribute("data-md-callout", type);
  change("::: info\n甲\n:::\n", empty("tip"), "::: tip \n甲\n:::\n", "no title, a type of GitHub's now: the space that keeps its row");
  change(":::info{.x}\n甲\n:::\n", empty("tip"), ":::tip[]{.x}\n甲\n:::\n", "and in brackets");
  change("::: note \n甲\n:::\n", empty("bug"), "::: bug\n甲\n:::\n", "and none kept");
  change("::: info\n甲\n:::\n", empty("tip"), "::: tip\n甲\n:::\n", "nor in a vault", OBSIDIAN);
  change("::: Info 标\n甲\n:::\n", empty("tip"), "::: Tip 标\n甲\n:::\n", "its case kept");

  // Gallery's callout (no title): its type, and none (无类型), which no line of colons says: written as Gallery writes one.
  const N = "甲\n\n:::tip\n乙\n\n- 一\n:::\n\n丙\n";
  change(N, (s) => s.box().setAttribute("data-callout", "caution"), N.replace("tip", "caution"), "a callout's type");
  change(N, (s) => s.box().removeAttribute("data-callout"), "甲\n\n> [!callout]\n> 乙\n>\n> - 一\n\n丙\n", "无类型: > [!callout]");
  change("- 项\n\n  ::: tip\n  乙\n  :::\n- 二\n", (s) => s.box().removeAttribute("data-callout"), "- 项\n\n  > [!callout]\n  > 乙\n- 二\n", "无类型 in an item");

  // Turned a plain quote, and it and its blocks moved: what stays the same block keeps its lines.
  change(T, (s) => retypeQuote(s.box(), {}), "前\n\n> 标题\n>\n> 正文\n\n后\n", "转换为引用: its title the first paragraph");
  change(T, (s) => { s.unit("前").before(s.box()); }, "::: tip 标题\n正文\n:::\n\n前\n\n后\n", "moved: its own lines");
  change("前\n\n::: tip 标题\n\n正文\n\n:::\n\n后\n", (s) => { const box = s.box(); s.host("正文").textContent = "改过"; s.title().textContent = "也改"; s.unit("前").before(box); }, "::: tip 也改\n\n改过\n\n:::\n\n前\n\n后\n", "moved and changed at once: still in its spelling");
  change("> 引\n\n::: tip 标题\n正文\n:::\n", (s) => { s.unit("引").after(s.box()); }, "> 引\n>\n> ::: tip 标题\n> 正文\n> :::\n", "into a quote: under its marks");

  // Its closing in under its last item: left as it is, whatever goes in or out over it.
  const IN = "::: tip 标\n- 一\n- 二\n  :::\n\n后\n";
  change(IN, (s) => { s.host("二").textContent = "改"; }, IN.replace("二", "改"), "an item right over a closing in as far");
  change(IN, (s) => s.box().append(paragraph(s, "新")), IN.replace("- 二\n", "- 二\n\n新\n"), "a paragraph under the list");
  change(IN, (s) => removeUnit(s.unit("二")), IN.replace("- 二\n", ""), "the last item gone");
  change(IN, (s) => { s.unit("后").after(s.box()); }, "后\n\n::: tip 标\n- 一\n- 二\n  :::\n", "moved");
  change(IN, (s) => { s.host("二").textContent = "改"; s.unit("后").after(s.box()); }, "后\n\n::: tip 标\n- 一\n- 改\n  :::\n", "moved, an item of it changed");

  // An empty one, and one with blank lines: its blocks gone at once and put back.
  change("::: tip\n:::\n", (s) => s.box().append(paragraph(s, "新")), "::: tip\n新\n:::\n", "the first block of an empty one");
  for (const md of ["::: tip 标\n\n甲\n\n- 一\n\n:::\n", ":::: info\r\n甲\r\n\r\n\r\n乙\r\n::::\r\n", "> ::: tip 标\n>\n> 甲\n>乙\n> :::\n"]) {
    onPage(md, {}, (s) => {
      const before = s.view.text;
      for (const unit of [...s.box().children].filter((node) => node.matches("[data-ge-unit]"))) removeUnit(unit);
      assert.ok(!s.commit().written.refused);
      assert.equal(s.document.defaultView && s.md.split(/\r?\n/).filter((line) => line.replace(/^[> ]+/, "")).length, 2, "its two lines alone");
      assert.equal(put(s.md, s.view, before, { removed: s.removed }).file, md, `all it holds gone, and put back: ${JSON.stringify(md)}`);
    });
  }
  // The last line of the file, with no line ending; CRLF; in a quote; in an item.
  change("::: tip 标\n甲\n:::", (s) => s.box().after(paragraph(s, "新")), "::: tip 标\n甲\n:::\n\n新", "after one that ends the file (still with no line ending)");
  change("::: tip 标\r\n甲\r\n:::\r\n", (s) => s.unit("甲").after(paragraph(s, "新")), "::: tip 标\r\n甲\r\n\r\n新\r\n:::\r\n", "CRLF");
  change("> ::: tip 标\n> 甲\n> :::\n", (s) => { s.title().textContent = "改"; s.unit("甲").after(paragraph(s, "新")); }, "> ::: tip 改\n> 甲\n>\n> 新\n> :::\n", "in a quote");
  change("- 项\n  ::: tip 标\n  甲\n  :::\n", (s) => s.unit("甲").after(paragraph(s, "新")), "- 项\n  ::: tip 标\n  甲\n\n  新\n  :::\n", "in an item");
  change("::: tip 外\n::: info 内\n甲\n:::\n:::\n", (s) => { s.title(1).textContent = "改"; }, "::: tip 外\n::: info 改\n甲\n:::\n:::\n", "one in another");
  // `open`, the file's (a page never sends the reader's).
  for (const [md, open] of [["::: details 标\n甲\n:::\n", "::: details 标 {open}\n甲\n:::\n"], [":::spoiler 标\n甲\n:::\n", ':::spoiler 标 {state="open"}\n甲\n:::\n'], ["::: details {.x}\n甲\n:::\n", "::: details {.x open}\n甲\n:::\n"]]) {
    const store = new Map();
    const shown = view(md, options());
    const opened = put(md, shown, shown.text.replace('class="doc-details"', 'class="doc-details" open'), { removed: store });
    assert.equal(opened.file, open);
    assert.equal(put(opened.file, opened.view, shown.text).file, md, `${open}: taken off, with nothing kept of it`);
  }
}

// ---------- a line of colons typed: the words it is, and nothing after it taken in ----------
{
  const T = "::: tip 标题\n正文\n\n第二段\n:::\n\n后\n";
  change(T, (s) => { s.host("正文").textContent = ":::"; }, T.replace("正文", "\\:::"), "its closing typed in it: a backslash");
  change(T, (s) => s.unit("正文").after(paragraph(s, "::: danger 甲")), T.replace("正文\n", "正文\n\n\\::: danger 甲\n"), "another's opening typed in it");
  change("前\n\n后\n", (s) => { s.host("前").textContent = "::: tip 甲"; }, "::: tip 甲\n\n后\n", "an opening alone: as typed");
  change("前\n\n中\n\n后\n", (s) => { s.host("前").textContent = "::: tip 甲"; s.host("后").textContent = ":::"; }, "\\::: tip 甲\n\n中\n\n\\:::\n", "both of a pair: the words they are, the paragraph between where it was");
  change("```\nx\n```\n", (s) => { s.document.querySelector("main code").textContent = "::: tip\n:::"; }, "```\n::: tip\n:::\n```\n", "in code: as typed");
}

// ---------- written outside meanwhile ----------
// The page's edit, made against the view it opened on, goes into the file as it is now, its blocks matched to those before as the service
// matches them (editor/formats.mjs): with one of the two lines gone, or an Agent halfway through writing one, the lines there are the words
// they are, and nothing the reader typed is lost: written, or in the conflict a page shows as a card (`expected` null).
{
  const MD = "前文。\n\n::: tip 标题\n里面的字。\n\n第二段。\n:::\n\n结论。\n";
  const outside = (md, now, act, expected, label) => {
    setProfile("markdown");
    const s = studio(md);
    act(s);
    const built = s.commits.build();
    setProfile(null);
    const [before, fresh] = [s.view, view(now, options())];
    const matched = rematch(unitFacts(before.text, { ids: before.ids, units: before.units }), unitFacts(fresh.text, { ids: fresh.ids, units: fresh.units }));
    const shown = view(now, { ...options(), ids: matched.ids });
    const receipt = commitEdits({ current: shown.text, ...built.request, opening: s.opening, seal });
    const written = put(now, shown, receipt.text);
    assert.ok(!written.refused, `${label}: ${JSON.stringify(written.refused)}`);
    if (expected === null) assert.deepEqual([receipt.texts.map((text) => text.status), written.file], [["conflict"], now], label);
    else assert.equal(written.file, expected, label);
  };
  const type = (s) => { s.host("里面的字。").textContent = "里面的字，读者改了。"; };
  outside(MD, MD.replace("第二段。\n:::\n", "第二段。\n"), type, null, "its closing deleted: its opening and its first paragraph one paragraph now");
  const APART = MD.replace("标题\n", "标题\n\n").replace("\n:::", "\n\n:::");
  outside(APART, APART.replace("\n\n:::\n", "\n"), type, APART.replace("\n\n:::\n", "\n").replace("里面的字", "里面的字，读者改了"), "its closing deleted, blank lines around its blocks");
  outside(MD, MD.replace("::: tip 标题\n", ""), type, MD.replace("::: tip 标题\n", "").replace("里面的字", "里面的字，读者改了"), "its opening deleted");
  outside(MD, MD.replace("第二段。", "第二段，外部改了。"), type, MD.replace("第二段。", "第二段，外部改了。").replace("里面的字", "里面的字，读者改了"), "another paragraph of it changed");
  outside(MD, MD.replace("tip 标题", "danger 标题"), (s) => { s.title().textContent = "读者的标题"; }, MD.replace("tip 标题", "danger 读者的标题"), "its type changed outside, its title here");
  // An Agent halfway: the opening there, then the closing.
  const half = "前文。\n\n::: tip 标题\n里面的字。\n";
  outside("前文。\n", half, (s) => { s.host("前文。").textContent = "前文，读者改了。"; }, half.replace("前文", "前文，读者改了"), "an opening not closed yet");
  outside(half, `${half}\n第二段。\n:::\n`, (s) => { s.host("前文。").textContent = "前文，读者改了。"; }, `${half}\n第二段。\n:::\n`.replace("前文", "前文，读者改了"), "and closed");
}

// ---------- the other readers of a file, or of its text, agree with the page ----------
{
  const MD = "# 题\n\n::: tip 小心 **这里**\n正文\n---\n甲\n:::\n后\n---\n\n::: details 折起来\n里面\n:::\n";
  const lines = reportLines(checked(MD).text);
  assert.ok(lines.some((line) => line.includes("小心 这里")) && lines.includes("里面"), JSON.stringify(lines));
  assert.equal(findIn(lines, ":::").count, 0, "a search finds its words, none of its colons");
  assert.deepEqual(outlineOf(MD).headings.map(({ level, text }) => `${level} ${text}`), ["1 题", "2 正文", "2 后"], "the outline of a file shown as its text");
  assert.deepEqual(outlineOf("::: tip 标题\n---\n甲\n:::\n---\n").headings, [], "neither line a heading's words");
  // A long text's reading panel: its two lines as they are written, each apart from the blocks beside it.
  assert.equal(snippetHtml("::: tip 标\n| a |\n| - |\n| 1 |\n:::\n").html, "<p>::: tip 标</p><table><thead><tr><th>a</th></tr></thead><tbody><tr><td>1</td></tr></tbody></table><p>:::</p>");
  // 转换为 Gallery: the page's callouts and folds, no word left out, none of its colons a word.
  const made = await markdownGallery(MD, { name: "a.md" });
  assert.deepEqual([made.counts, made.checks.dropped, made.checks.structure], [[], 0, 0]);
  assert.ok(!made.text.includes(":::") && /<details class="doc-details"/.test(made.text) && made.text.includes('data-md-callout="tip"') === false || /小心/.test(made.text));

  // gallery check: what is not closed, closes nothing or is of a name not known; and once that GitHub shows the colons.
  const said = (md, dialect = {}) => {
    const parsed = parseMarkdown(md, { obsidian: Boolean(dialect.obsidian) });
    return markdownFindings(parsed, view(md, options(dialect))).map(({ level, start, message }) => `${level} ${md.slice(0, start).split("\n").length} ${message}`);
  };
  assert.deepEqual(said("::: tip 甲\n乙\n:::\n\n::: note\n丙\n:::\n"), ["note 1 这一篇有 2 处 ::: 的写法（「::: tip 甲」），Gallery 画成提示块和折叠列表，GitHub 上是原字：要 GitHub 上也画出来，提示块写 > [!NOTE]，折叠写 <details>"]);
  assert.deepEqual(said("::: tip 甲\n乙\n:::\n", OBSIDIAN), [], "in a vault nothing of GitHub");
  assert.deepEqual(said(":::: tip 甲\n乙\n"), ["fix 1 「:::: tip 甲」没有配对的收尾，这一块按普通文字显示：在它结束的地方加单独一行 ::::，冒号和开头一样多"]);
  assert.deepEqual(said("甲\n\n:::\n"), ["note 3 这一行 ::: 没有配对的开头，按字显示：删掉它，或者补上开头，要提示块写 > [!NOTE]"]);
  assert.deepEqual(said("甲\n\n:::\n乙\n:::\n"), ["note 3 这一行 ::: 没有配对的开头，按字显示（这一篇有 2 处）：删掉它，或者补上开头，要提示块写 > [!NOTE]"]);
  assert.deepEqual(said("::: raw\n甲\n:::\n\n::: raw\n乙\n:::\n"), ["note 1 Gallery 不认识 ::: raw，按字显示（这一篇有 2 处）：要提示块写 > [!NOTE]，要折叠写 <details>"]);
  assert.deepEqual(said("```\n::: tip\n```\n\n用 `:::` 写\n"), []);

  // The quick save of one paragraph (paragraph-put.mjs) with containers before and after it: the very view the whole file gives.
  const FILE = "::: tip 甲\n乙\n:::\n\n只改这一段\n\n- 项\n\n  ::: info 丙 {.x}\n  丁\n  :::\n\n::: details\n戊\n:::\n";
  const shown = view(FILE, options());
  const quick = putParagraph(FILE, shown, shown.text.replace("只改这一段", "只改了这一段落"));
  assert.ok(quick, "taken by the quick way");
  assert.equal(quick.file, FILE.replace("只改这一段", "只改了这一段落"));
  assert.equal(quick.view.text, view(quick.file, { ...options(), ids: quick.view.ids }).text);
  const after = put(quick.file, quick.view, quick.view.text.replace(">丙<", ">改<"));
  assert.equal(after.file, quick.file.replace("丙", "改"), "and its places right for the next edit");
}
// ---------- written by its indentation: `!!! note "标题"`, `??? note`, `???+ note`, its blocks four columns in (MkDocs's) ----------
{
  for (const [md, shown, vault = shown] of [
    ['!!! note "标题"\n    正文\n', "<note|标题: 正文>"],
    ["!!! note\n    正文\n", "<note: 正文>", "<note|: 正文>"],
    ['!!! note ""\n    正文\n', "<note|: 正文>"],
    ['!!! faq "问 **这个**"\n    正文\n', "<faq|问 <strong>这个</strong>: 正文>"],
    ["!!! Seealso\n    正文\n", "<seealso|: 正文>"],
    ['!!! info inline end "靠边"\n    正文\n', "<info|靠边: 正文>"],
    ['!!! note "他说"好""\n    正文\n', '<note|他说"好": 正文>'],
    ['??? note "收着"\n    正文\n', "{收着: 正文}"],
    ['???+ warning "开着"\n    正文\n', "{+开着: 正文}"],
    ["??? tip\n    正文\n", "{: 正文}"],
    ['??? "没有类型"\n    正文\n', "{没有类型: 正文}"],
    // What stands in it and right beside it; its lines in by a tab; a blank line under its opening.
    // (The title's quotes forgotten: every word after the type shown, but for MkDocs' own.)
    ["前\n!!! tip 甲\n    正文\n", "前 <tip|甲: 正文>"],
    ["!!! tip Use **this** command\n    正文\n", "<tip|Use <strong>this</strong> command: 正文>"],
    ["??? question How do I `install` it?\n    正文\n", "{How do I <code>install</code> it?: 正文}"],
    ["??? How do I install it\n    正文\n", "{How do I install it: 正文}"],
    ["!!! info inline end 靠边\n    正文\n", "<info|靠边: 正文>"],
    ["!!! info inline end\n    正文\n", "<info|: 正文>"],
    ["!!! tip 甲\n正文\n", "!!! tip 甲 正文", "!!! tip 甲正文"],
    ['前\n!!! tip "甲"\n    乙\n    丙\n\n    丁\n后\n', "前 <tip|甲: 乙 丙 丁> 后", "前 <tip|甲: 乙丙 丁> 后"],
    ['!!! tip "甲"\n\n\t乙\n\n\t- 一\n\t\t- 二\n- 三\n', "<tip|甲: 乙 (一(二))> (三)"],
    ['!!! tip "表"\n    | a | b |\n    | - | - |\n    | 1 | 2 |\n尾\n', "<tip|表: |a b 1 2|> 尾"],
    ['!!! tip "码"\n    ```js\n    a\n\n      b\n    ```\n\n        缩进的代码\n尾\n', "<tip|码: `a\n\n  b` `缩进的代码`> 尾"],
    ['!!! tip "标"\n    ## 二级\n---\n', "<tip|标: 二级>"],
    // In each other, in `:::`, in a fold (one written as HTML is, in by four, too), in a quote and an item.
    ['!!! note "外"\n    甲\n\n    ??? tip "里"\n        乙\n    丙\n丁\n', "<note|外: 甲 {里: 乙} 丙> 丁"],
    ['::: tip 外\n!!! note "里"\n    甲\n:::\n尾\n', "<tip|外: <note|里: 甲>> 尾"],
    ['!!! note "外"\n    ::: tip 里\n    甲\n    :::\n尾\n', "<note|外: <tip|里: 甲>> 尾"],
    ['!!! note "外"\n    <details><summary>折</summary>甲</details>\n尾\n', "<note|外: {折: 甲}> 尾"],
    ['<details><summary>折</summary>\n\n!!! note "里"\n    甲\n\n</details>\n尾\n', "{折: <note|里: 甲>} 尾"],
    ['<details>\n    <summary>折</summary>\n    !!! note "里"\n        甲\n    乙\n</details>\n尾\n', "{折: <note|里: 甲> 乙} 尾"],
    ['<details>\n<summary>折</summary>\n!!! note "里"\n    甲\n    </details>\n尾\n', "{折: <note|里: 甲>} 尾"],
    ['> !!! note "引里"\n>     甲\n>     > 乙\n> 尾\n', '"<note|引里: 甲 "乙"> 尾"'],
    ['> [!note] 外\n> !!! tip "里"\n>     甲\n', "<note|外: <tip|里: 甲>>"],
    ['- 项\n\n    !!! note "项里"\n        甲\n\n- 二\n', "(项<note|项里: 甲> 二)"],
    ['- !!! note "头一块"\n      甲\n- 二\n', "(<note|头一块: 甲> 二)"],
    ['1. 项\n\n   !!! note "项里"\n       甲\n\n   续\n', "(项<note|项里: 甲> 续)"],
    ['甲[^1]\n\n[^1]: 注\n\n    !!! tip "注里"\n        乙\n', "甲1 注 注里 乙"],
    ['!!! note "标"\r\n    甲\r\n\r\n    - 一\r\n- 二\r\n', "<note|标: 甲 (一)> (二)"],
    ['!!! note "标"\n    甲', "<note|标: 甲>"],
    // None: the words they are, nothing after swallowed.
    ["真的吗??? 不会吧\n", "真的吗??? 不会吧"],
    ["??? 不会吧\n\n    代码\n", "??? 不会吧 `代码`"],
    ['!!! note "标题"\n正文\n', '!!! note "标题" 正文', '!!! note "标题"正文'],
    ['!!! note "标题"\n\n正文\n', '!!! note "标题" 正文'],
    ['!!! note "标题" 后面\n\n    甲\n', '!!! note "标题" 后面 `甲`'],
    ["!!! note\n  两格\n", "!!! note 两格", "!!! note两格"],
    ['> !!! note "标"\n\n    甲\n', '"!!! note "标"" `甲`'],
    ['```md\n!!! note "标"\n    甲\n```\n', '`!!! note "标"\n    甲`'],
    ['    !!! note "标"\n        甲\n', '`!!! note "标"\n    甲`'],
    ['\\!!! note "标"\n\n    甲\n', '!!! note "标" `甲`'],
  ]) {
    assert.equal(shape(md), shown, md);
    assert.equal(shape(md, OBSIDIAN), vault, `in a vault: ${md}`);
  }
  // The page's markup is the one of the other spellings (a fold's type its title's name: shown while that has no words, no markup of the page's).
  for (const [marked, own] of [["!!! tip\n    甲\n", "> [!TIP]\n> 甲\n"], ['!!! info "标 **题**"\n    甲\n', "> [!info] 标 **题**\n> 甲\n"], ['???+ note "标"\n    甲\n', "<details open><summary>标</summary>\n\n甲\n\n</details>\n"]]) {
    for (const dialect of [{}, OBSIDIAN]) assert.equal(strip(mainOf(checked(marked, dialect).text)).replace(/(summary-label") data-md-default="[^"]*"/, "$1"), strip(mainOf(checked(own, dialect).text)), `${marked} shown as ${own}`);
  }
  assert.match(checked("??? see-also\n    甲\n").text, /summary-label" data-md-default="See also"><\/span>/, "a fold of no title says its type");

  const T = '前\n\n!!! tip "标题"\n    正文\n\n后\n';
  change(T, (s) => { s.title().textContent = "新标题"; }, T.replace("标题", "新标题"), "a title: its words alone");
  change(T, (s) => { s.title().textContent = '说"好"'; }, T.replace("标题", '说"好"'), "quotes in a title: as they are");
  change(T, (s) => { s.title().textContent = "甲\\"; }, T.replace("标题", "甲\\\\"), "a backslash at its end: escaped");
  change(T, (s) => { s.title().textContent = ""; }, T.replace("标题", ""), "none left: its quotes stay");
  change(T.replace("标题", ""), (s) => { s.title().textContent = "新"; }, T.replace("标题", "新"), "and some put in them");
  change(T, (s) => s.box().setAttribute("data-md-callout", "danger"), T.replace("tip", "danger"), "its type: the word alone");
  change(T.replace("tip", "Tip inline end"), (s) => { s.box().setAttribute("data-md-callout", "bug"); s.title().textContent = "虫"; }, T.replace("tip", "Bug inline end").replace("标题", "虫"), "its type and its title at once");
  change(T, (s) => { s.host("正文").textContent = "改过"; }, T.replace("正文", "改过"), "a paragraph of it");
  change(T, (s) => s.unit("正文").before(paragraph(s, "新")), T.replace("正文", "新\n\n    正文"), "a block first in it");
  change(T, (s) => s.unit("正文").after(paragraph(s, "新")), T.replace("正文", "正文\n\n    新"), "one last in it");
  change(T, (s) => { s.host("正文").innerHTML = "一<br>二<br>三"; }, T.replace("正文", "一\\\n    二\\\n    三"), "lines typed in one block: each of them in");
  change(T, (s) => s.box().after(paragraph(s, "新")), T.replace("\n后", "\n新\n\n后"), "one after it");
  change(T, (s) => removeUnit(s.box()), "前\n\n后\n", "it gone");
  change(T, (s) => { s.unit("前").before(s.box()); }, '!!! tip "标题"\n    正文\n\n前\n\n后\n', "moved: its own lines");
  change(T.replace("正文", "正文\n\n    ```js\n    a\n\n      b\n    ```"), (s) => { const box = s.box(); s.host("正文").textContent = "改过"; s.unit("前").before(box); }, '!!! tip "标题"\n    改过\n\n    ```js\n    a\n\n      b\n    ```\n\n前\n\n后\n', "moved and changed at once: still in its spelling");
  change("> 引\n\n!!! tip \"标题\"\n    正文\n", (s) => { s.unit("引").after(s.box()); }, "> 引\n>\n> !!! tip \"标题\"\n>     正文\n", "into a quote: under its marks");
  change(T, (s) => retypeQuote(s.box(), {}), "前\n\n> 标题\n>\n> 正文\n\n后\n", "转换为引用");
  // A block of many lines and one of its own box put in it: every line of them in.
  change('!!! tip "甲"\n    正文\n\n- 一\n  - 里\n- 二\n', (s) => { s.unit("正文").after(s.document.querySelector("main > ul")); }, '!!! tip "甲"\n    正文\n\n    - 一\n      - 里\n    - 二\n', "a list moved in");
  change('!!! tip "甲"\n    正文\n\n```js\na\n\nb\n```\n', (s) => { s.unit("正文").after(s.document.querySelector("main .doc-code")); }, '!!! tip "甲"\n    正文\n\n    ```js\n    a\n\n    b\n    ```\n', "a code block moved in: each of its lines in");
  change('!!! tip "甲"\n    正文\n\n    ```js\n    a\n    ```\n\n后\n', (s) => { s.unit("后").after(s.document.querySelector("main .doc-code")); }, '!!! tip "甲"\n    正文\n\n后\n\n```js\na\n```\n', "and one out: none of them in any more");
  change('!!! tip "甲"\n    ```js\n    a\n        \n    b\n    ```\n', (s) => { s.document.querySelector("main code").textContent = "a\n    \nb\n\nc"; }, '!!! tip "甲"\n    ```js\n    a\n        \n    b\n    \n    c\n    ```\n', "a line more of code in it (a blank one with its columns, as in an item)");

  // No title: put after its type and what else is on its line.
  const typed = (s) => { s.title().textContent = "新标题"; };
  change("!!! info\n    甲\n", typed, '!!! info "新标题"\n    甲\n', "a title given");
  change("!!! info inline end\n    甲\n", typed, '!!! info inline end "新标题"\n    甲\n', "after its other words");
  change("??? info\n    甲\n", typed, '??? info "新标题"\n    甲\n', "a fold's");
  change("!!! note\n    甲\n", typed, '!!! note "新标题"\n    甲\n', "in a vault, where one of GitHub's five has a row for it", OBSIDIAN);
  const type = (name) => (s) => s.box().setAttribute("data-md-callout", name);
  change("!!! info\n    甲\n", type("tip"), '!!! tip ""\n    甲\n', "no title, a type of GitHub's now: the quotes that keep its row");
  change("!!! info\n    甲\n", type("tip"), "!!! tip\n    甲\n", "none in a vault", OBSIDIAN);
  change("甲\n\n!!! tip\n    乙\n\n    - 一\n\n丙\n", (s) => s.box().setAttribute("data-callout", "caution"), "甲\n\n!!! caution\n    乙\n\n    - 一\n\n丙\n", "a callout's type");
  change("甲\n\n!!! tip\n    乙\n\n    - 一\n\n丙\n", (s) => s.box().removeAttribute("data-callout"), "甲\n\n> [!callout]\n> 乙\n>\n> - 一\n\n丙\n", "无类型: > [!callout]");

  // Its title without its quotes: the line as it is while the title is what it was, in quotes once changed.
  const BARE = "前\n\n!!! tip Use this command\n    正文\n\n后\n";
  const titled = (words) => (s) => { s.title().innerHTML = words; };
  for (const dialect of [{}, OBSIDIAN]) {
    change(BARE, (s) => { s.host("正文").textContent = "改过"; }, BARE.replace("正文", "改过"), "a paragraph of it: its opening as it is", dialect);
    change(BARE, (s) => s.box().setAttribute("data-md-callout", "warning"), BARE.replace("tip", "warning"), "its type: the word alone", dialect);
    for (const [words, written] of [["Use this command now", "Use this command now"], ["Do use this command", "Do use this command"], ["Use that command", "Use that command"], ["新", "新"], ["", ""], ["Use this <strong>command</strong>", "Use this **command**"], ['Use "this" command', 'Use "this" command']])
      change(BARE, titled(words), BARE.replace("Use this command", `"${written}"`), `its title now ${words || "none"}`, dialect);
    change(BARE, (s) => { s.box().setAttribute("data-md-callout", "bug"); s.title().textContent = "虫"; }, BARE.replace("tip Use this command", 'bug "虫"'), "both at once", dialect);
    change(BARE, (s) => { s.title().textContent = "新"; s.unit("前").before(s.box()); }, '!!! tip "新"\n    正文\n\n前\n\n后\n', "moved and changed", dialect);
    change(BARE, (s) => removeUnit(s.unit("正文")), "前\n\n> [!tip] Use this command\n\n后\n", "its blocks gone: its title stays", dialect);
    change("??? question How do I install it?\n    正文\n\n后\n", (s) => removeUnit(s.unit("正文")), "<details><summary>How do I install it?</summary>\n\n</details>\n\n后\n", "a fold's", dialect);
    change("???+ How do I install it\n    正文\n", titled("怎么装"), '???+ "怎么装"\n    正文\n', "a fold of no type", dialect);
    change("!!! info inline end 靠边\n    正文\n", titled("靠右"), '!!! info inline end "靠右"\n    正文\n', "after its other words", dialect);
  }

  // Its blocks all gone: its opening alone would be words, so it is written as Gallery writes one of none.
  change(T, (s) => removeUnit(s.unit("正文")), "前\n\n> [!tip] 标题\n\n后\n", "a callout of no block");
  change('前\n\n??? tip "标题"\n    正文\n\n    二\n\n后\n', (s) => { removeUnit(s.unit("正文")); removeUnit(s.unit("二")); }, "前\n\n<details><summary>标题</summary>\n\n</details>\n\n后\n", "a fold of none");
  // The last line of the file with no line ending; CRLF; tabs; in a quote, in an item; one in another.
  change('!!! tip "标"\n    甲', (s) => s.box().after(paragraph(s, "新")), '!!! tip "标"\n    甲\n\n新', "after one that ends the file");
  change('!!! tip "标"\n    甲', (s) => s.unit("甲").after(paragraph(s, "新")), '!!! tip "标"\n    甲\n\n    新', "in one that ends the file");
  change('!!! tip "标"\r\n    甲\r\n后\r\n', (s) => s.unit("甲").after(paragraph(s, "新")), '!!! tip "标"\r\n    甲\r\n\r\n    新\r\n后\r\n', "CRLF, words right under it");
  change('!!! tip "标"\n\t甲\n\n\t```js\n\ta\n\t```\n', (s) => { s.host("甲").textContent = "改"; s.document.querySelector("main code").textContent = "ab"; }, '!!! tip "标"\n\t改\n\n\t```js\n\tab\n\t```\n', "its lines in by tabs: words and code changed where they are");
  change('!!! tip "标"\n\t甲\n\n\t乙\n后\n', (s) => s.unit("甲").after(paragraph(s, "新")), '!!! tip "标"\n\t甲\n\n    新\n\n\t乙\n后\n', "and a paragraph more, in by four spaces between them");
  change('> !!! tip "标"\n>     甲\n', (s) => { s.title().textContent = "改"; s.unit("甲").after(paragraph(s, "新")); }, '> !!! tip "改"\n>     甲\n>\n>     新\n', "in a quote");
  change('- 项\n\n    !!! tip "标"\n        甲\n', (s) => s.unit("甲").after(paragraph(s, "新")), '- 项\n\n    !!! tip "标"\n        甲\n\n        新\n', "in an item whose blocks are in by four");
  change('!!! note "外"\n    ??? info "内"\n        甲\n    乙\n', (s) => { s.title(1).textContent = "改"; s.unit("甲").after(paragraph(s, "新")); }, '!!! note "外"\n    ??? info "改"\n        甲\n\n        新\n    乙\n', "one in another");
  change('!!! note "外"\n    <details><summary>折</summary>里</details>\n尾\n', (s) => { s.host("里").textContent = "改"; }, '!!! note "外"\n    <details><summary>折</summary>改</details>\n尾\n', "a fold in it, as it is written");
  change('!!! note "外"\n    <details><summary>折</summary>里</details>\n尾\n', (s) => s.unit("里").after(paragraph(s, "新")), '!!! note "外"\n    <details><summary>折</summary>里\n\n    新\n\n    </details>\n尾\n', "and one that needs its blank lines: in as its lines are");
  // `open`, the file's (a page never sends the reader's).
  {
    const [md, open] = ['??? tip "标"\n    甲\n', '???+ tip "标"\n    甲\n'];
    const shown = view(md, options());
    const opened = put(md, shown, shown.text.replace('class="doc-details"', 'class="doc-details" open'), { removed: new Map() });
    assert.equal(opened.file, open);
    assert.equal(put(opened.file, opened.view, shown.text).file, md, "taken off");
  }
  // Typed: the words it is, and nothing under it taken in.
  change("前\n\n    代码\n", (s) => { s.host("前").textContent = "!!! note"; }, "\\!\\!\\! note\n\n    代码\n", "an opening typed over code written by its indentation: escaped");
  change("前\n\n    代码\n", (s) => { s.host("前").textContent = "???+ note"; }, "\\?\\?\\?\\+ note\n\n    代码\n", "a fold's");
  change("前\n\n    代码\n", (s) => { s.host("前").textContent = "!!! note 这个很重要"; }, "\\!\\!\\! note 这个很重要\n\n    代码\n", "one with a title of no quotes");
  change("前\n\n后\n", (s) => { s.host("前").textContent = "!!! note"; }, "!!! note\n\n后\n", "over anything else: as typed");
  change(T, (s) => s.unit("正文").before(paragraph(s, '??? tip "甲"')), T.replace("正文", '??? tip "甲"\n\n    正文'), "another's opening typed in one");

  // The other readers of a file.
  const MD = '# 题\n\n!!! tip "小心 **这里**"\n    ## 里面\n\n    正文\n后\n---\n\n??? note\n    折着\n\n!!! 注意\n---\n';
  const lines = reportLines(checked(MD).text);
  assert.ok(lines.some((line) => line.includes("小心 这里")) && lines.includes("折着"), JSON.stringify(lines));
  assert.equal(findIn(lines, "!!! tip").count, 0);
  assert.deepEqual(outlineOf(MD).headings.map(({ level, text }) => `${level} ${text}`), ["1 题", "2 里面", "2 后", "2 !!! 注意"], "the outline of a file shown as its text");
  assert.deepEqual(outlineOf('!!! tip "甲"\n\n---\n').headings, []);
  const made = await markdownGallery(MD, { name: "a.md" });
  assert.deepEqual([made.checks.dropped, made.checks.structure], [0, 0], JSON.stringify(made.counts));
  assert.deepEqual(made.counts, []);

  const said = (md, dialect = {}) => markdownFindings(parseMarkdown(md, { obsidian: Boolean(dialect.obsidian) }), view(md, options(dialect))).map(({ level, start, message }) => `${level} ${md.slice(0, start).split("\n").length} ${message}`);
  assert.deepEqual(said('!!! tip "甲"\n    乙\n\n::: note\n丙\n:::\n'), ['note 1 这一篇有 2 处 :::、!!! 的写法（「!!! tip "甲"」），Gallery 画成提示块和折叠列表，GitHub 上是原字：要 GitHub 上也画出来，提示块写 > [!NOTE]，折叠写 <details>']);
  assert.deepEqual(said('!!! tip "甲"\n    乙\n', OBSIDIAN), []);
  assert.deepEqual(said('甲\n\n!!! tip "乙"\n丙\n'), ['fix 3 「!!! tip "乙"」的正文要缩进 4 个空格，现在按字显示：把属于它的每一行往里缩进 4 个空格']);
  assert.deepEqual(said("??? note\n\n丙\n"), ["fix 1 「??? note」的正文要缩进 4 个空格，现在按字显示：把属于它的每一行往里缩进 4 个空格"]);
  assert.deepEqual(said("!!! note 甲\n\n丙\n"), ["fix 1 「!!! note 甲」的正文要缩进 4 个空格，现在按字显示：把属于它的每一行往里缩进 4 个空格"]);
  assert.deepEqual(said("真的吗??? 不会吧\n\n!!! wow\n丙\n\n!!! wow 真好\n丙\n\n??? What is it\n丙\n"), [], "words of the author's own");

  // The quick save of one paragraph, with one before it and one after.
  const FILE = '!!! tip "甲"\n    乙\n\n只改这一段\n\n??? note "丙"\n    丁\n';
  const shown = view(FILE, options());
  const quick = putParagraph(FILE, shown, shown.text.replace("只改这一段", "只改了这一段落"));
  assert.ok(quick, "taken by the quick way");
  assert.equal(quick.view.text, view(quick.file, { ...options(), ids: quick.view.ids }).text);
  assert.equal(put(quick.file, quick.view, quick.view.text.replace(">丙<", ">改<")).file, quick.file.replace("丙", "改"), "and its places right for the next edit");
  // In a body it is the ordinary writer's.
  const inside = put(FILE, shown, shown.text.replace("乙", "乙了"));
  assert.equal(inside.file, FILE.replace("乙", "乙了"));

  // An item of no words, and a quote of none, are lines of the body they stand in, the last ones too, and end it where they stand less far in; a quote's
  // mark in the quote the body itself is written in is a blank line of it.
  for (const [md, shown] of [
    ['!!! tip "标"\n    甲\n\n    -\n\n后\n', "<tip|标: 甲 ()> 后"],
    ['??? tip "标"\n    甲\n\n    - 一\n    -\n后\n', "{标: 甲 (一 )} 后"],
    ['!!! tip "标"\n    1. 一\n    2.\n\n    乙\n', "<tip|标: (一 ) 乙>"],
    ['!!! tip "标"\n    - 一\n\n      -\n\n后\n', "<tip|标: (一())> 后"],
    ['!!! tip "标"\n    - [ ] 一\n    - [ ]\n\n后\n', "<tip|标: (一 [ ])> 后"],
    ['!!! tip "标"\n    -\n后\n', "<tip|标: ()> 后"],
    ['!!! tip "标"\n    甲\n\n    >\n\n后\n', '<tip|标: 甲 ""> 后'],
    ['!!! tip "标"\n    > 甲\n    >\n    > 乙\n    >\n后\n', '<tip|标: "甲 乙"> 后'],
    ['!!! tip "标"\n    >\n', '<tip|标: "">'],
    ['!!! tip "标"\n    甲\n-\n后\n', "<tip|标: 甲> () 后"],
    ['!!! tip "标"\n    甲\n>\n    乙\n', '<tip|标: 甲> "" `乙`'],
    ['> !!! tip "标"\n>     甲\n>\n>     乙\n>\n> 后\n', '"<tip|标: 甲 乙> 后"'],
    ['!!! tip "外"\n    > !!! note "里"\n    >     甲\n    >\n后\n', '<tip|外: "<note|里: 甲>"> 后'],
    ["::: tip 标\n-\n:::\n后\n", "<tip|标: ()> 后"],
  ]) assert.equal(shape(md), shown, md);
  const more = (s, after) => s.host(after).closest("li").after(newHost(s.document, "item"));
  for (const head of ['!!! tip "标"', "???+ note"]) {
    change(`${head}\n    甲\n\n    - 一\n\n后\n`, (s) => more(s, "一"), `${head}\n    甲\n\n    - 一\n    -\n\n后\n`, `${head}: Enter at the end of its list, nothing typed yet`);
    change(`${head}\n    甲\n\n    1. 一\n\n后\n`, (s) => more(s, "一"), `${head}\n    甲\n\n    1. 一\n    2.\n\n后\n`, `${head}: of a numbered one`);
  }

  // A fold turned into other blocks and taken back: the page gives it back without the name its empty title shows, the file its own lines.
  for (const [md, title] of [['??? note "标题"\n    正文\n', "标题"], ['???+ note "标题"\n    正文\n\n    - 一\n    - 二\n', "标题"], ["??? note\n    正文\n", ""]]) {
    for (const quoted of [false, true]) onPage(`前\n\n${md}\n后\n`, {}, (s) => {
      const before = s.view.text.replace(/ data-md-default="[^"]*"/g, "");
      const blocks = [...(title ? [paragraph(s, title)] : []), ...s.box().querySelector(".doc-details-content").children];
      const quote = s.document.createElement("blockquote");
      quote.setAttribute("data-ge-new", "");
      s.box().before(...(quoted ? [quote] : blocks));
      if (quoted) quote.append(...blocks);
      removeUnit(s.box());
      const out = s.commit();
      assert.ok(!out.written.refused && !out.written.file.includes("???"), `${md}: turned (${JSON.stringify(out.written)})`);
      const undone = put(s.md, s.view, before, { removed: s.removed });
      assert.equal(undone.file, `前\n\n${md}\n后\n`, `turned into ${quoted ? "a quote" : "text"} and undone, the bytes there were`);
    });
  }
}
// ---------- the spellings of 0.5.5 in each other ----------
{
  const lit = (words) => `<span class="doc-highlight-yellow">${words}</span>`;
  // A ==highlight== is one in every title, right beside the marks around it too: the quotes of `!!! note "标题"` are none of its words'.
  for (const [md, shown] of [
    ["::: tip ==甲==\n正文\n:::\n", `<tip|${lit("甲")}: 正文>`],
    [":::note[==甲==]\n正文\n:::\n", `<note|${lit("甲")}: 正文>`],
    ["::: tip ==甲== {.wide}\n正文\n:::\n", `<tip|${lit("甲")}: 正文>`],
    ['!!! tip "==甲=="\n    正文\n', `<tip|${lit("甲")}: 正文>`],
    ['??? tip "**头** ==甲=="\n    正文\n', `{<strong>头</strong> ${lit("甲")}: 正文}`],
    ['!!! tip "==甲== 尾,"\n    正文\n', `<tip|${lit("甲")} 尾,: 正文>`],
    ['!!! tip "a==b"\n    正文\n', "<tip|a==b: 正文>"],
    ['!!! tip "=="\n    正文\n', "<tip|==: 正文>"],
    ["> [!tip] ==甲==\n> 正文\n", `<tip|${lit("甲")}: 正文>`],
  ]) assert.equal(shape(md), shown, md);
  change('!!! tip "==甲== 后"\n    正文\n', (s) => { s.title().lastChild.data = ""; }, '!!! tip "==甲=="\n    正文\n', "the words after one deleted: its closing quote right beside it");
  change('!!! tip "头 ==甲=="\n    正文\n', (s) => { s.title().firstChild.data = "改 "; }, '!!! tip "改 ==甲=="\n    正文\n', "the words before one");
  // One holding all of the others: each what it is alone, a change of each its own characters alone.
  const MD = [
    "::: warning ==先看== \\(x^2\\)",
    "> [!info]- 注意 $y_1$",
    "> ```js{1,3} [a.js]",
    "> const a = 1;",
    "> ```",
    ">",
    "> ==要紧==的是 \\(a_1\\)。",
    "",
    "<aside>",
    "💡 灵感",
    "",
    '!!! tip "==里面=="',
    "    正文里 ==两处==。",
    "",
    "    \\[",
    "    \\frac{1}{2}",
    "    \\]",
    "",
    '    ??? note "再折"',
    "        <aside>",
    "        📌 钉住",
    "        </aside>",
    "</aside>",
    ":::",
    "",
    "尾",
    "",
  ].join("\n");
  const { document } = new JSDOM(checked(MD).text).window;
  const around = (selector) => {
    const names = [];
    for (let at = document.querySelector(selector)?.parentElement; at && at.tagName !== "MAIN"; at = at.parentElement) if (at.matches("[data-md-callout], .doc-panel, details")) names.push(at.dataset.mdCallout ?? (at.matches("details") ? "fold" : "aside"));
    return names.join(" ");
  };
  assert.equal(around(".doc-code-title"), "info warning");
  assert.equal(document.querySelector(".doc-code-title").textContent, "a.js");
  assert.equal(around(".doc-math-block"), "tip aside warning");
  assert.equal(around("details .doc-icon"), "aside fold tip aside warning");
  assert.deepEqual([...document.querySelectorAll(".doc-highlight-yellow")].map((node) => node.textContent), ["先看", "要紧", "里面", "两处"]);
  assert.equal(document.querySelectorAll(".doc-math-inline").length, 3);
  const words = (from, to) => (s) => {
    const walker = s.document.createTreeWalker(s.document.querySelector("main"), 4);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) if (node.data.includes(from)) return void (node.data = node.data.replace(from, to));
    assert.fail(from);
  };
  for (const [from, to] of [["先看", "先看看"], ["注意", "留意"], ["要紧", "要紧的"], ["的是", "是"], ["const a", "const b"], ["a.js", "b.js"], ["灵感", "想法"], ["里面", "里头"], ["两处", "一处"], ["再折", "又折"], ["钉住", "钉好"], ["尾", "末"]]) change(MD, words(from, to), MD.replace(from, to), `${from} -> ${to}`);
  change(MD, (s) => s.unit("钉住").after(paragraph(s, "新")), MD.replace("        📌 钉住\n", "        📌 钉住\n\n        新\n"), "a paragraph more in the innermost");
  change(MD, (s) => removeUnit(s.document.querySelector("main .doc-code")), MD.replace("> ```js{1,3} [a.js]\n> const a = 1;\n> ```\n>\n", ""), "the code gone");
  const made = await markdownGallery(MD, { name: "a.md" });
  assert.equal(((made.text ?? made.html).match(/doc-highlight-yellow/g) ?? []).length, 4, "转换为 Gallery keeps its highlights");
}
console.log("markdown containers tests passed");
