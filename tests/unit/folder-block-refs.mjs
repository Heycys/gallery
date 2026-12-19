import { openFolder } from "./folder-env.mjs";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { view } from "../../src/formats/markdown/index.mjs";
import { blockIdsOf } from "../../src/formats/markdown/block-ids.mjs";
import { lightView } from "../../src/formats/markdown/bounded-jobs.mjs";
import { blockFor, headingFor } from "../../src/server/folder-links.mjs";

// S9 of the Obsidian alignment (E9, E10; docs/folders.md "Links"): a vault's link to a block of a note (`[[笔记#^id]]`, `[x](笔记.md#^id)`)
// opens the note at the block its id names, and one to a heading under a heading (`[[笔记#A#B]]`) at that heading. Which block an id
// names (src/formats/markdown/block-ids.mjs blockIdsOf, Obsidian's rules: the block reference probe of Obsidian 1.14.4 read the other
// way, the OFM specification's block identifiers): a paragraph by a marker at the end of its last line (its own line too), a paragraph of
// the marker alone the block before it (a heading, a table, code, a formula, a list, a paragraph; the big title: the top; none: no id),
// a list item by its own line's (its sub-items with it), anything in a quote or a callout the outermost quote, a callout's title line its
// callout; none in a heading; the first of an id written twice; read off the worker's light view as well (no trees). headingFor's
// `nested`: the first part any heading, each next one under the one before. Then through a real vault's runtime (resolve: each kind
// at its block, the page's own `[[#^id]]`, a Markdown link's, a heading's path, one not there the note's top said as a heading's), a
// plain folder's `#^id` read as before (a heading's anchor: none), and gallery check (markdown-check.mjs) saying nothing of those there,
// a note of those not there, a plain folder's as before.

const dialect = { obsidian: true, wikilinks: true, breaks: true };
// The block an id names in `md`: its tag and its first words, "top", or null.
const named = (md, id, { light = false } = {}) => {
  const made = view(md, { doc: "d", name: "n.md", dialect });
  const read = light ? structuredClone(lightView(made)) : made;
  const block = blockFor(read, `^${id}`);
  if (block === null || block === "top") return block;
  const element = new JSDOM(made.text).window.document.querySelector(`[data-block-id="${block}"]`);
  if (!element) return "?";
  for (const br of element.querySelectorAll("br")) br.replaceWith("\n");
  return `${element.tagName.toLowerCase()}${element.hasAttribute("data-md-callout") ? `[${element.getAttribute("data-md-callout")}]` : ""}:${element.textContent.trim().split("\n")[0].trim().slice(0, 24)}`;
};

{
  assert.equal(named("带块 id 的段落。 ^para1", "para1"), "p:带块 id 的段落。 ^para1", "a paragraph by the marker at its end (its words go on before it)");
  assert.equal(named("一段\n^abc", "abc"), "p:一段", "a marker on the paragraph's last line alone: that paragraph");
  assert.equal(named("两个空格。   ^hb", "hb"), "p:两个空格。   ^hb", "after a hard break's spaces too (Obsidian writes it so)");
  assert.equal(named("## 小节\n\n^hid\n\n正文", "hid"), "h2:小节", "a marker alone after a heading: the heading");
  assert.equal(named("## 小节\n^hid", "hid"), "h2:小节", "right under it too (Obsidian puts a blank line in; either reads so)");
  assert.equal(named("| a | b |\n| - | - |\n| 1 | 2 |\n\n^tab", "tab"), "div:ab12", "after a table: the table");
  assert.equal(named("```js\nx\n```\n\n^code", "code"), "div:x", "after fenced code: the code");
  assert.equal(named("    indented\n\n^ind", "ind"), "div:indented", "after indented code: the code");
  assert.equal(named("$$\nx\n$$\n\n^math", "math"), "div:\\[x\\]", "after a formula: the formula");
  assert.equal(named("前一段\n\n^x1\n\n后一段", "x1"), "p:前一段", "after a paragraph: that paragraph");
  assert.equal(named("- a\n- b\n\n^list", "list"), "ul:a", "after a list: the list");
  assert.equal(named("- a ^li1\n- b", "li1"), "li:a ^li1", "a list item by its own line's");
  assert.equal(named("- 父项 ^par\n  - 子项\n- 另一项", "par"), "li:父项 ^par", "a list item with sub-items: the item, its sub-items with it");
  assert.equal(named("- a\n  - 子项 ^deep\n- b", "deep"), "li:子项 ^deep", "a sub-item its own");
  assert.equal(named("- Gemmy\n    ^37006f\n- Unhelpful", "37006f"), "li:Gemmy", "a marker on the item's next line: the item");
  assert.equal(named("1. 一 ^ord\n2. 二", "ord"), "li:一 ^ord", "a numbered item alike");
  assert.equal(named("- [ ] 任务 ^task", "task"), "li:任务 ^task", "a task alike");
  assert.equal(named("> 引用第一行\n> 第二行 ^q1", "q1"), "blockquote:引用第一行", "in a quote: the quote");
  assert.equal(named("> 引用\n\n^q2", "q2"), "blockquote:引用", "after a quote: the quote");
  assert.equal(named("> [!tip] 提示\n> - 项 ^inco\n> - 另一项", "inco"), "blockquote[tip]:提示", "a list item in a callout: the callout (no part of one is linked)");
  assert.equal(named("> [!tip] 提示\n> Body\n^lazy", "lazy"), "blockquote[tip]:提示", "a marker on a lazy line of a callout: the callout");
  assert.equal(named("> [!note] 标题末尾 ^cid\n> 正文", "cid"), "blockquote[note]:标题末尾 ^cid", "a marker at the end of a callout's title line: the callout");
  assert.equal(named("> 外\n> > [!tip] 里\n> > 内 ^nest", "nest"), "blockquote:外", "the outermost quote");
  assert.equal(named("# 大标题\n\n^tid\n\n正文", "tid"), "top", "after the big title: the page's top");
  assert.equal(named("^alone", "alone"), null, "a marker with nothing before it: ordinary words");
  assert.equal(named("## Heading ^h", "h"), null, "none in a heading");
  assert.equal(named("not-a-marker^abc", "abc"), null, "no space before it: none");
  assert.equal(named("^abc is not at the end", "abc"), null, "not at the line's end: none");
  assert.equal(named("段落 ^a_b", "a_b"), null, "letters, digits and - alone");
  assert.equal(named("段落 `x ^code`", "code"), null, "in inline code: none (the line ends with its mark)");
  assert.equal(named("第一次 ^dup\n\n第二次 ^dup", "dup"), "p:第一次 ^dup", "an id written twice: the first");
  assert.equal(named("段落 ^Case", "case"), null, "the comparison exact");
  assert.equal(named("段落 ^Case", "Case"), "p:段落 ^Case");
  for (const [md, id] of [["- 父项 ^par\n  - 子项", "par"], ["> [!tip] 提示\n> - 项 ^inco", "inco"], ["## 小节\n\n^hid", "hid"], ["| a |\n| - |\n| 1 |\n\n^tab", "tab"]]) {
    assert.equal(named(md, id, { light: true }), named(md, id), `the worker's light view (no trees) names the same: ${JSON.stringify(md)}`);
  }
  const ids = blockIdsOf(view("一 ^a\n\n- 二 ^b\n\n^c\n\n三 ^a", { doc: "d", name: "n.md", dialect })).map((each) => each.id);
  assert.deepEqual(ids, ["a", "b", "c"], "every id once, in the file's order");
  assert.equal(blockFor(view("段 ^x", { doc: "d", name: "n.md", dialect }), "x"), null, "a fragment of no ^: no block");
  assert.deepEqual(blockIdsOf({ units: [], blocks: [], md: "" }), [], "a view of no units (a file too costly): none");
}

{
  const v = view("# 标题\n\n## 甲\n\n### 乙\n\n一\n\n## 丙\n\n### 乙\n\n二\n\n#### 丁\n\n## 戊\n\n乙在这里不是标题。\n", { doc: "d", name: "n.md", dialect });
  const text = (heading) => (heading ? `${"#".repeat(heading.depth)} ${heading.text}` : null);
  const second = v.headings.filter((each) => each.text === "乙")[1];
  assert.equal(text(headingFor(v.headings, "甲#乙", { wiki: true, nested: true })), "### 乙", "a heading under a heading");
  assert.equal(headingFor(v.headings, "丙#乙", { wiki: true, nested: true }), second, "the one under the heading named, not the first of its words");
  assert.equal(text(headingFor(v.headings, "丙#乙#丁", { wiki: true, nested: true })), "#### 丁", "three deep");
  assert.equal(text(headingFor(v.headings, "丙#丁", { wiki: true, nested: true })), "#### 丁", "a level or more under it");
  assert.equal(headingFor(v.headings, "甲#丁", { wiki: true, nested: true }), null, "one not under it: none");
  assert.equal(headingFor(v.headings, "戊#乙", { wiki: true, nested: true }), null, "after it but no heading under it: none");
  assert.equal(headingFor(v.headings, "乙#甲", { wiki: true, nested: true }), null, "the order the page's");
  assert.equal(text(headingFor(v.headings, "标题#丙#乙", { wiki: true, nested: true })), "### 乙", "under the big title");
  assert.equal(headingFor(v.headings, "甲#乙", { wiki: true }), null, "not nested: the heading's words whole, as before");
  assert.equal(text(headingFor(v.headings, "乙", { wiki: true, nested: true })), "### 乙", "one part: as before");
}

// Through a vault's runtime: resolve, as a click asks.
const TARGET = [
  "# 目标", "",
  "段落目标。 ^para", "",
  "- 第一项 ^item", "  - 子项", "- 第二项", "",
  "## 带 id 的标题", "", "^head", "",
  "| a | b |", "| - | - |", "| 1 | 2 |", "", "^table", "",
  "> [!tip] 提示", "> - 提示里的项 ^inco", "> - 另一项", "",
  "## 甲", "", "### 乙", "", "甲下面的乙。", "",
  "## 丙", "", "### 乙", "", "丙下面的乙。", "",
].join("\n");
const REFS = [
  "# 引用", "",
  "[[目标#^para]] [[目标#^item]] [[目标#^head]] [[目标#^table]] [[目标#^inco]] [[目标#丙#乙]] [[目标#^nope]] [[目标#乙#甲]] [[#^own]] [md](目标.md#^para) [h](目标.md#丙#乙) [nope](目标.md#^nope)", "",
  "自己的一段。 ^own", "",
].join("\n");
const blockOf = (html, test) => {
  const element = [...new JSDOM(html).window.document.querySelectorAll("main [data-block-id]")].find(test);
  return element?.getAttribute("data-block-id") ?? null;
};
const words = (text) => (element) => element.textContent.trim().startsWith(text);

{
  const vault = await openFolder({ files: { ".obsidian/app.json": "{}", "目标.md": TARGET, "引用.md": REFS } });
  try {
    const target = vault.idOf("目标.md");
    const from = vault.idOf("引用.md");
    const page = await vault.page(target);
    const own = await vault.page(from);
    const expected = {
      para: blockOf(page, (element) => element.tagName === "P" && words("段落目标。")(element)),
      item: blockOf(page, (element) => element.tagName === "LI" && words("第一项")(element)),
      head: blockOf(page, (element) => element.tagName === "H2" && words("带 id 的标题")(element)),
      table: blockOf(page, (element) => Boolean(element.querySelector(":scope > table"))),
      inco: blockOf(page, (element) => element.getAttribute("data-md-callout") === "tip"),
      second: blockOf(page, (element) => element.tagName === "H3" && element.nextElementSibling?.textContent.includes("丙下面")),
      own: blockOf(own, (element) => element.tagName === "P" && words("自己的一段。")(element)),
    };
    assert.ok(Object.values(expected).every(Boolean), JSON.stringify(expected));
    const resolve = async (query) => {
      const answer = await vault.get(`/__gallery/folder/resolve?${new URLSearchParams({ from, ...query })}`);
      return { status: answer.status, ...answer.body };
    };
    for (const id of ["para", "item", "head", "table", "inco"]) {
      const answer = await resolve({ wiki: `目标#^${id}` });
      assert.deepEqual([answer.status, answer.doc?.id, answer.block, answer.anchor], [200, target, expected[id], undefined], `[[目标#^${id}]]: the note at its block`);
    }
    assert.equal((await resolve({ wiki: "目标#丙#乙" })).block, expected.second, "[[目标#丙#乙]]: the heading under 丙");
    assert.equal((await resolve({ href: "目标.md#^para" })).block, expected.para, "a Markdown link's #^id alike");
    assert.equal((await resolve({ href: "目标.md#丙#乙" })).block, expected.second, "and its heading's path");
    assert.deepEqual([(await resolve({ wiki: "#^own" })).doc?.id, (await resolve({ wiki: "#^own" })).block], [from, expected.own], "[[#^own]]: the page's own block");
    for (const query of [{ wiki: "目标#^nope" }, { wiki: "目标#乙#甲" }, { href: "目标.md#^nope" }]) {
      const answer = await resolve(query);
      assert.deepEqual([answer.status, answer.doc?.id, answer.block, answer.anchor], [200, target, null, "missing"], `${JSON.stringify(query)}: not there, the note at its top, said as a heading not there is`);
    }

    // gallery check: nothing of those there, a note each of those not there (the commands' dialect, as they find the vault).
    const { checkMarkdownFiles } = await import("../../src/cli/markdown-check.mjs");
    const { dialectFor } = await import("../../src/cli/markdown-docs.mjs");
    const nodePath = await import("node:path");
    const doc = { file: nodePath.join(vault.root, "引用.md"), root: vault.root, relative: "引用.md", name: "引用.md", docId: null, passed: null, settings: {}, dialect: await dialectFor(vault.root) };
    assert.equal(doc.dialect.obsidian, true);
    const lines = [];
    const log = console.log;
    console.log = (...said) => lines.push(said.join(" "));
    try {
      await checkMarkdownFiles([doc]);
    } finally {
      console.log = log;
    }
    const said = lines.filter((line) => /^(?:fix|note) /.test(line));
    assert.ok(!said.some((line) => line.startsWith("fix ")), `nothing to fix: ${said.join("\n")}`);
    assert.equal(said.length, 3, `a note of each not there alone: ${said.join("\n")}`);
    assert.ok(said.filter((line) => line.includes("#^nope") && line.includes("找不到这个块")).length === 2 && said.some((line) => line.includes("#乙#甲") && line.includes("找不到对应的标题")), said.join("\n"));
  } finally {
    await vault.close();
  }
}

// A folder that is no vault: a #^id a heading's anchor as before (none: the document at its top), gallery check saying a heading not there.
{
  const plain = await openFolder({ files: { "目标.md": TARGET, "引用.md": "[md](目标.md#^para) [h](目标.md#丙#乙)\n" } });
  try {
    const from = plain.idOf("引用.md");
    for (const href of ["目标.md#^para", "目标.md#丙#乙"]) {
      const answer = await plain.get(`/__gallery/folder/resolve?${new URLSearchParams({ from, href })}`);
      assert.deepEqual([answer.status, answer.body.block, answer.body.anchor], [200, null, "missing"], `${href} in a plain folder: as before`);
    }
    const { checkMarkdownFiles } = await import("../../src/cli/markdown-check.mjs");
    const { dialectFor } = await import("../../src/cli/markdown-docs.mjs");
    const nodePath = await import("node:path");
    const doc = { file: nodePath.join(plain.root, "引用.md"), root: plain.root, relative: "引用.md", name: "引用.md", docId: null, passed: null, settings: {}, dialect: await dialectFor(plain.root) };
    assert.equal(doc.dialect.obsidian, false);
    const lines = [];
    const log = console.log;
    console.log = (...said) => lines.push(said.join(" "));
    try {
      await checkMarkdownFiles([doc]);
    } finally {
      console.log = log;
    }
    const said = lines.filter((line) => /^(?:fix|note) /.test(line));
    assert.equal(said.filter((line) => line.includes("找不到对应的标题")).length, 2, `a plain folder's: a heading not there, as before: ${said.join("\n")}`);
  } finally {
    await plain.close();
  }
}

console.log("Checked a vault's links to a block and to a heading under a heading (S9): which block each id names (a paragraph by its last line's marker, a marker alone the block before it or the top, a list item by its line, a quote's or a callout's anything the outermost quote, a callout's title its callout, none in a heading, none with nothing before it, letters, digits and - alone, the first of two, exact; the worker's light view alike), headingFor's nested path, the runtime's resolve at each kind's block (a wikilink, a Markdown link, the page's own, a heading's path; one not there the note's top, said), a plain folder's as before, and gallery check saying those not there alone.");
