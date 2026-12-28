import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { convertBlock, convertContainer } from "../../src/editor/page/convert.mjs";
import { captureLayout, newHost, prepareBlock, splitBlock } from "../../src/editor/page/core.mjs";
import { createCommits } from "../../src/editor/page/commit.mjs";
import { setProfile } from "../../src/editor/page/profile.mjs";
import { commitEdits, hashOf, instrument, shownSource } from "../../src/editor/source.mjs";
import { scan } from "../../src/editor/source/blocks.mjs";
import { removeUnit } from "./page-harness.mjs";
import { inkTag } from "../../src/formats/markdown/ink.mjs";
import { put, view } from "../../src/formats/markdown/index.mjs";

// The small spellings other tools and Agents write in a Markdown file, read as what they are and written back in their own
// spelling (0.5.5, the user's 2026-12-27: "尽量覆盖大部分的情况"; docs/folders.md "A fence's other words", "Highlights outside a
// vault", "Notion's `<aside>`"): what stands beside a fence's language (```js{1,3}, ```ts:line-numbers, ```js [a.js]), ==重点== and <aside>. Each view keeps the four rules of a Markdown page;
// each change through the real page (jsdom) and the real engine changes its own characters alone, and taken back gives the
// file's bytes back.

// (The page's profile marks a document's root: setProfile. One of its own, the pages below each a window of theirs.)
globalThis.document = new JSDOM("<!doctype html><html></html>").window.document;

const OBSIDIAN = { obsidian: true, wikilinks: true, breaks: true };
const options = (dialect = {}) => ({ doc: "abcd1234", name: "note.md", dialect });
const seal = (source) => hashOf(`test:${source}`);

// The four rules on `md`: the view returned.
function checked(md, dialect = {}, label = JSON.stringify(md.slice(0, 60))) {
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
const shown = (md, dialect = {}) => strip(mainOf(checked(md, dialect).text));

// A page on the view of a .md, its commits written back by put.
let last = null;
function studio(md, dialect = {}) {
  last?.window?.close();
  const kept = new Map();
  const state = { md, removed: { get: (id) => kept.get(id), has: (id) => kept.has(id), set: (id, entry) => void kept.set(id, entry) } };
  last = state;
  state.view = view(md, options(dialect));
  const { html, map } = instrument(state.view.text);
  map.profile = "markdown";
  state.window = new JSDOM(html).window;
  const { document } = state.window;
  const baselines = new Map();
  for (const block of map.blocks) baselines.set(block.id, prepareBlock(document.querySelector(`[data-ge-block="${block.id}"]`), block));
  let layout = captureLayout(document, map);
  Object.assign(state, { document, map, baselines });
  state.commits = createCommits({ root: document, map, baselines, units: new Map(), boxes: new Map(), getLayout: () => layout, setLayout: (next) => (layout = next) });
  state.opening = state.view.text;
  state.commit = () => {
    const built = state.commits.build();
    if (!built) return null;
    const receipt = commitEdits({ current: state.view.text, ...built.request, opening: state.opening, seal });
    const written = put(state.md, state.view, receipt.text, { removed: state.removed });
    state.last = { receipt, written, was: state.view };
    if (!written.refused) {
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
  state.panel = (index = 0) => document.querySelectorAll("main .doc-panel")[index];
  state.icon = () => document.querySelector("main .doc-panel > .doc-icon");
  state.code = () => document.querySelector("main .doc-code");
  state.codeTitle = () => document.querySelector("main .doc-code > .doc-code-title");
  return state;
}

// The background Gallery writes for a color, and the caret's Enter at character `at` of the block that holds `words`.
const inkOf = (name) => /#[0-9a-f]+/i.exec(inkTag({ family: "highlight", name }))[0];
function splitAt(s, words, at) {
  const host = s.host(words);
  const walker = s.document.createTreeWalker(host, 4);
  let node = walker.nextNode();
  while (at > node.data.length) {
    at -= node.data.length;
    node = walker.nextNode();
  }
  const range = s.document.createRange();
  range.setStart(node, at);
  splitBlock(host, range);
}

// One change of `md` through the page, written to `expected`, then taken back: the file's bytes again.
function change(md, act, expected, label = expected, dialect = {}) {
  setProfile("markdown", dialect.obsidian ? { obsidian: true } : null);
  try {
    const s = studio(md, dialect);
    const before = s.view.text;
    act(s);
    const out = s.commit();
    assert.ok(out, `${label}: something to commit`);
    assert.ok(!out.written.refused, `${label}: written (${JSON.stringify(out.written.refused)})`);
    assert.equal(out.written.file, expected, label);
    assert.equal(view(expected, { ...out.written.view.options, ids: out.written.view.ids }).text, out.written.view.text, `${label}: put's view is the file's`);
    checked(expected, dialect, label);
    const back = put(expected, out.written.view, before, { removed: s.removed });
    assert.ok(!back.refused, `${label}: taken back (${JSON.stringify(back.refused)})`);
    assert.equal(back.file, md, `${label}: taken back gives the file's bytes`);
    return s;
  } finally {
    setProfile(null);
  }
}

// ---------- beside a fence's language ----------
{
  const fence = (info, body = "x\ny") => `前\n\n\`\`\`${info}\n${body}\n\`\`\`\n\n后\n`;
  const code = (md) => {
    const { document } = new JSDOM(checked(md).text).window;
    const block = document.querySelector("main .doc-code");
    return [block.getAttribute("data-language"), block.classList.contains("doc-code--notitle") ? null : block.querySelector(".doc-code-title").textContent];
  };
  for (const [info, language, title] of [
    ["js{1,3}", "js", null], ["js {1,3}", "js", null], ["ts{2-4, 7}", "ts", null], ["ts:line-numbers", "ts", null],
    ["ts:line-numbers {1}", "ts", null], ["ts:line-numbers=2{1}", "ts", null], ["ts:no-line-numbers", "ts", null],
    ["js [a.js]", "js", "a.js"], ["js{1,3} [src/a b.js]", "js", "src/a b.js"], ["vue [pages/[id].vue]{4}", "vue", "pages/[id].vue"],
    [" [a.js]", null, "a.js"], ['js [a.js] title="b.js"', "js", "b.js"], ["{1,3}", null, null],
    // What is none of them stays the word it is: a path after the language, a line list of reveal.js's, words run into a brace.
    ["ts:src/a.ts", "ts:src/a.ts", null], ["js [1-2|3]", "js", null], ['json{"a":1}', 'json{"a":1}', null], ["{python}", "{python}", null], ["c++", "c++", null],
  ]) assert.deepEqual(code(fence(info)), [language, title], info);

  const language = (to) => (s) => (to ? s.code().setAttribute("data-language", to) : s.code().removeAttribute("data-language"));
  const titled = (to) => (s) => { s.codeTitle().textContent = to; };
  change(fence("js{1,3}"), language("ts"), fence("ts{1,3}"), "the language alone, the lines beside it kept");
  change(fence("js{1,3}"), language(""), fence("{1,3}"), "no language: the lines stay");
  change(fence("{1,3}"), language("js"), fence("js{1,3}"), "a language put in before the lines");
  change(fence("ts:line-numbers {1}"), language("js"), fence("js:line-numbers {1}"));
  change(fence("ts:line-numbers {1}"), language(""), fence(":line-numbers {1}"));
  change(fence("js showLineNumbers {1}"), language(""), fence(" {1}"), "a word that would be read as the language goes, and comes back when it is taken back");
  change(fence('title="a"'), language("js"), fence('js title="a"'), "taken back: no space left before the attribute");
  change(fence("js [a.js] {1}"), titled("b c.js"), fence("js [b c.js] {1}"), "the words in the brackets alone");
  change(fence("js [a.js]"), titled("[id].js"), fence("js [[id].js]"), "brackets in pairs stay in brackets");
  change(fence("js [a.js]"), titled("a]b"), fence('js title="a]b"'), "what brackets cannot hold: title=");
  change(fence("js [a.js]"), titled(""), fence("js []"), "emptied, its row shown");
  change(fence("js [a.js]"), (s) => s.code().classList.add("doc-code--notitle"), fence("js [a.js] showtitle=false"), "its row hidden");
  change(fence("js{1}"), (s) => { s.code().classList.remove("doc-code--notitle"); titled("a.js")(s); }, fence('js{1} title="a.js"'), "a new title is Gallery's own spelling");
  change(fence("js [a.js]{2}").replaceAll("\n", "\r\n"), titled("b.js"), fence("js [b.js]{2}").replaceAll("\n", "\r\n"), "CRLF");
  change("> - ```js{1} [a.js]\n>   x\n>   ```\n", titled("b.js"), "> - ```js{1} [b.js]\n>   x\n>   ```\n", "in a quote's list");

  // Several changes, each taken back in turn: every info string as it was.
  const md = fence("js showLineNumbers [a.js]{1}");
  const s = studio(md);
  const seen = [[s.md, s.view]];
  for (const act of [titled("a]b"), language(""), titled("c")]) {
    act(s);
    const out = s.commit();
    assert.ok(out && !out.written.refused, JSON.stringify(out?.written.refused));
    seen.push([s.md, s.view]);
  }
  assert.equal(s.md, fence(' title="c" {1}'), "after three changes");
  for (let index = seen.length - 1; index > 0; index--) {
    const back = put(seen[index][0], seen[index][1], seen[index - 1][1].text, { removed: s.removed });
    assert.equal(back.file, seen[index - 1][0], `taken back to change ${index - 1}`);
  }
}

// ---------- ==重点== outside a vault ----------
{
  const lit = (md, dialect) => [...shown(md, dialect).matchAll(/<span class="doc-highlight-(\w+)">(.*?)<\/span>/g)].map((found) => found[2].replace(/<[^>]+>/g, ""));
  for (const [md, words] of [
    ["这是 ==重点== 的字", ["重点"]], ["中==文==字", ["文"]], ["==a **b**==，后", ["a b"]], ["**==x==**", ["x"]], ["==`code`==。", ["code"]],
    ["<br>==x==<br>", ["x"]], ["==<u>x</u>==", ["x"]], ["==甲====乙==", ["甲", "乙"]], ["==甲== ==乙==", ["甲", "乙"]], ["# ==标题==", ["标题"]],
    ["> - ==项==", ["项"]], ["[==x==](u)", ["x"]], ["==a b ==c==", ["c"]], ["==x == y==", ["x == y"]], ["==.env==", [".env"]], ["==重点==(说明)", ["重点"]],
    ["| ==a== | b |\n| - | - |\n| c==d | e==f |", ["a"]], ["==🔴红==", ["🔴红"]],
  ]) assert.deepEqual(lit(`${md}\n`), words, md);
  // Words: an operator, base64's end, talk of == itself, a run of three or more, over two lines, an escape, code, a formula, an address.
  for (const md of [
    "a==b==c", "a == b == c", "如果 x==1 && y==2", "`a`==`b` 和 `c`==`d`", '"a"==x || y=="b"', "f(x)==甲, g(y)==乙。", "abc== def==", "dGVzdA== 和 Zm9v==",
    "用“==”和“==”比较", "用 (==) 或 (==)", "支持 ==、!=、== 三种", "甲==>乙==>丙", "==> a ==> b", "tail: ==> a.log <==", "===x===", "==== 甲 ====", "== 甲 ==", "==一\n二==",
    "\\==x\\==", "\\==x==", "**a ==b** c==", "$==x==$", "https://x.com/?a==b==", "[[中==文==字]]", "`==x==`", "a !== b !== c",
  ]) {
    assert.deepEqual(lit(`${md}\n`), [], md);
    assert.ok(shown(`${md}\n`).includes("=="), `${md}: its == shown`);
  }
  assert.match(shown("正文\n\n标题\n==\n"), /<h1>标题<\/h1>$/, "a setext heading");
  assert.deepEqual(lit("==🔴红== a==b==c\n", OBSIDIAN), ["红", "b"], "a vault's own rule as it was");
  assert.match(shown("<details><summary>==重点== x==1</summary>\n\n正文\n\n</details>\n"), /label"><span class="doc-highlight-yellow">重点<\/span> x==1<\/span>/, "in a fold's title");

  // Written: the words in one and beside one its own bytes; a new one <mark>, which GitHub reads too; one split or joined stays ==.
  const LIT = '<span class="doc-highlight-yellow">';
  const inner = (words, html) => (s) => { s.host(words).innerHTML = html; };
  const MD = "前 ==重点词== 后\n";
  change(MD, inner("前", `前 ${LIT}重点</span> 后`), "前 ==重点== 后\n", "words taken out of one");
  change(MD, inner("前", `前 ${LIT}重点词</span> 后面`), "前 ==重点词== 后面\n", "words after one");
  change(MD, inner("前", "前 重点词 后"), "前 重点词 后\n", "taken off, and taken back");
  change(MD, inner("前", '前 <span class="doc-highlight-red">重点词</span> 后'), '前 <span style="background-color: #ffc9c9">重点词</span> 后\n'.replace("#ffc9c9", inkOf("red")), "another colour, and taken back");
  change(MD, inner("前", "前  后"), "前  后\n", "its words gone, and taken back");
  change("前 重点词 后\n", inner("前", `前 ${LIT}重点词</span> 后`), "前 <mark>重点词</mark> 后\n", "a new one");
  change("前 <mark>重点词</mark> 后\n", inner("前", `前 ${LIT}重点</span> 后`), "前 <mark>重点</mark> 后\n", "a <mark> stays one");
  change(MD, inner("前", `前 ${LIT}重点词</span>x 后`), "前 <mark>重点词</mark>x 后\n", "a letter right after it: <mark>, since == would be words");
  change(MD, inner("前", `前 ${LIT}重点词</span>。后`), "前 ==重点词==。后\n", "a full stop right after it");
  change(MD, inner("前", `前 ${LIT}重<br>点</span> 后`), "前 <mark>重\\\n点</mark> 后\n", "a line break in it: <mark>");
  change("==甲== 和 ==乙==\n", inner("甲", `${LIT}甲乙</span>`), "==甲====乙==\n", "the words between two taken out");
  change("> ==甲乙==\r\n> 丙\r\n", inner("甲", `${LIT}甲</span> 丙`), "> ==甲==\r\n> 丙\r\n", "in a quote, CRLF");
  change(MD, (s) => splitAt(s, "前", 4), "前 ==重点==\n\n==词== 后\n", "split by Enter: == on both sides");
  // Typed as words: words, == escaped only where it would be one.
  change("前\n", inner("前", "前 ==词== 后"), "前 \\==词\\== 后\n", "== typed");
  change("前\n", inner("前", "若 a == b 且 x==1"), "若 a == b 且 x==1\n", "an operator typed: as typed");
  change("前 ==词\n", inner("前", "前 ==词=="), "前 ==词\\==\n", "the second half typed");
  change("<details><summary>前</summary>\n\nx\n\n</details>\n", inner("前", "==词=="), "<details><summary>&#61;&#61;词&#61;&#61;</summary>\n\nx\n\n</details>\n", "== typed in a fold's title");
}

// ---------- Notion's <aside> ----------
{
  const paragraph = (s, words) => Object.assign(newHost(s.document, "paragraph"), { textContent: words });
  const icon = (s, value) => {
    const node = s.document.createElement("div");
    for (const [name, own] of [["class", "doc-icon"], ["data-ge-new", ""], ["data-ge-type", "icon"], ["data-ge-unit-kind", "icon"], ["data-ge-icon", value]]) node.setAttribute(name, own);
    node.textContent = value;
    return node;
  };
  const give = (value) => (s) => (s.icon() ? s.icon().replaceWith(icon(s, value)) : s.panel().prepend(icon(s, value)));
  const bare = (s) => s.icon().remove();
  const color = (name) => (s) => { s.panel().className = `doc-panel${name ? ` doc-highlight-${name}` : ""}`; };
  const type = (words, to) => (s) => { s.host(words).textContent = to; };
  const after = (words, to) => (s) => s.unit(words).after(paragraph(s, to));
  const before = (words, to) => (s) => s.unit(words).before(paragraph(s, to));
  const gone = (words) => (s) => removeUnit(s.unit(words));

  // Read: a highlight block of no color, the emoji it opens with its icon, in every shape Notion and others write.
  const box = (inner, icon = null) => `<div class="doc-panel">${icon ? `\n<div class="doc-icon">${icon}</div>` : ""}${inner ? `\n${inner}` : ""}\n</div>`;
  for (const [md, html] of [
    ["<aside>\n💡\n\n文字\n\n</aside>\n", box("<p>文字</p>", "💡")],
    ["<aside>\n💡 文字\n**粗**\n\n- 项\n\n</aside>\n", box("<p>文字 <strong>粗</strong></p>\n<ul>\n<li>项</li>\n</ul>", "💡")],
    ["<aside>\n💡\n文字\n</aside>\n", box("<p>文字</p>", "💡")],
    ["<aside>\n💡 **粗**\n</aside>\n", box("<p><strong>粗</strong></p>", "💡")],
    ["<aside>\n**总结：** 文字\n\n</aside>\n", box("<p><strong>总结：</strong> 文字</p>")],
    ["<aside>💡 文字</aside>\n", box("<p>文字</p>", "💡")],
    ["<aside>\r\n💡\r\n文字\r\n</aside>", box("<p>文字</p>", "💡")],
    ["<aside>\n\n</aside>\n", box("")],
    ["<aside>\n💡文字\n\n💡 二\n\n</aside>\n", box("<p>💡文字</p>\n<p>💡 二</p>")],
    ["<aside>\n# 💡 标题\n</aside>\n", box("<h1>💡 标题</h1>")],
    ["<aside>\n\n💡 文字\n\n</aside>\n", box("<p>💡 文字</p>")],
    ["前\n<aside>\n文字\n</aside>\n后\n", `<p>前</p>\n${box("<p>文字</p>")}\n<p>后</p>`],
    ["> <aside>\n> 💡\n> 文字\n>\n> </aside>\n", `<blockquote>\n${box("<p>文字</p>", "💡")}\n</blockquote>`],
    ["- 项\n\n  <aside>\n  💡 文字\n\n  </aside>\n", `<ul>\n<li>项${box("<p>文字</p>", "💡")}</li>\n</ul>`],
    ["<aside>\n外\n\n<aside>\n里\n\n</aside>\n\n</aside>\n", box(`<p>外</p>\n${box("<p>里</p>")}`)],
  ]) {
    assert.equal(shown(md), html, JSON.stringify(md));
    assert.equal(shown(md, OBSIDIAN).replace(/<br>(?:\n)?/g, " "), html, `${JSON.stringify(md)} in a vault`);
  }
  assert.match(shown("<aside>\n<details><summary>题</summary>\n文字\n</details>\n</aside>\n"), /^<div class="doc-panel">\n<details class="doc-details">.*题.*\n<p>文字<\/p>/s, "a fold in one");
  assert.match(shown("<details><summary>题</summary>\n<aside>\n文字\n</aside>\n</details>\n"), /^<details .*\n<div class="doc-panel">\n<p>文字<\/p>/s, "one in a fold");
  // None: a web page's side column (its attributes), one closed nowhere, one spoken of, one in code or in other HTML.
  for (const md of ["<aside class=\"side\">\n文字\n\n</aside>\n", "<aside>\n文字\n\n后\n", "`<aside>` 和 `</aside>`\n", "说 <aside>文字</aside> 吧\n", "```html\n<aside>\n文字\n</aside>\n```\n", "<div>\n<aside>\n文字\n</aside>\n</div>\n", "\\<aside>\n文字\n\n</aside>\n"]) assert.ok(!shown(md).includes("doc-panel"), JSON.stringify(md));

  // Written: Notion's own shape. An edit writes its own lines alone; the tags and the emoji stay as they are.
  const MD = "前\n\n<aside>\n💡\n\n文字\n\n</aside>\n\n后\n";
  const ONE = "<aside>\n💡 文字\n第二行\n\n</aside>\n\n后\n";
  const PLAIN = "<aside>\n**总结：** 文字\n\n</aside>\n\n后\n";
  change(MD, type("文字", "文字改"), MD.replace("文字", "文字改"), "its words");
  change(ONE, type("文字", "字 第二行"), ONE.replace("文字", "字"), "its words beside the emoji");
  change(MD, after("文字", "新的"), MD.replace("文字\n", "文字\n\n新的\n"), "a paragraph put last");
  change(MD, before("文字", "新的"), MD.replace("文字\n", "新的\n\n文字\n"), "a paragraph put first");
  change(ONE, before("文字", "新的"), ONE.replace("💡 文字", "💡\n\n新的\n\n文字"), "put before the words beside the emoji");
  change(PLAIN, before("总结", "新的"), PLAIN.replace("**总结", "新的\n\n**总结"), "put first where it has no emoji");
  change(MD, gone("文字"), MD.replace("\n文字\n", ""), "its one paragraph deleted");
  change(ONE, gone("文字"), ONE.replace(" 文字\n第二行", ""), "the words beside the emoji deleted");
  change(MD, (s) => removeUnit(s.panel()), "前\n\n后\n", "deleted whole");
  change(MD, (s) => s.unit("后").after(s.panel()), "前\n\n后\n\n<aside>\n💡\n\n文字\n\n</aside>\n", "moved");
  change(MD, (s) => { type("文字", "文字改")(s); s.unit("后").after(s.panel()); }, "前\n\n后\n\n<aside>\n💡\n\n文字改\n\n</aside>\n", "moved with its words changed");
  change(ONE, (s) => splitAt(s, "文字", 1), ONE.replace("文字", "文\n\n字"), "split by Enter");
  change(ONE, (s) => convertBlock(s.host("文字"), "heading2"), ONE.replace("💡 文字\n第二行", "💡\n\n## 文字 第二行"), "its first paragraph a heading");
  change("<aside>💡 文字</aside>\n", (s) => convertBlock(s.host("文字"), "heading2"), "<aside>💡\n\n## 文字\n\n</aside>\n", "all on one line, a heading");
  change("<aside>💡 文字</aside>\n", (s) => convertBlock(s.host("文字"), "bullets"), "<aside>💡\n\n- 文字\n\n</aside>\n", "all on one line, a list");
  change("> <aside>💡 文字</aside>\n", (s) => splitAt(s, "文字", 1), "> <aside>💡 文\n>\n> 字\n>\n> </aside>\n", "all on one line in a quote, Enter in it");
  // Its icon.
  change(MD, give("🎯"), MD.replace("💡", "🎯"), "another emoji");
  change(ONE, give("🎯"), ONE.replace("💡", "🎯"), "another emoji beside words");
  change(MD, bare, MD.replace("💡\n\n", ""), "the emoji taken off its own line");
  change(ONE, bare, ONE.replace("💡 ", ""), "the emoji taken off beside words");
  change(PLAIN, give("💡"), PLAIN.replace("**总结", "💡 **总结"), "an emoji given");
  change("<aside>\n- 项\n\n</aside>\n", give("💡"), "<aside>\n💡\n\n- 项\n\n</aside>\n", "an emoji given before a list");
  change("<aside>\n\n</aside>\n", give("💡"), "<aside>\n💡\n\n</aside>\n", "an emoji given to an empty one");
  change("<aside>\n💡\n\n<!-- 注 -->\n\n文字\n\n</aside>\n", bare, "<aside>\n<!-- 注 -->\n\n文字\n\n</aside>\n", "a comment under the emoji kept");
  change("<aside>\n\n文字\n\n</aside>\n", give("💡"), "<aside>\n💡\n\n文字\n\n</aside>\n", "an emoji given over a blank line");
  // Words that come to open with an emoji where there is no icon: words, after a blank line.
  change(PLAIN, before("总结", "📌 新的"), "<aside>\n\n📌 新的\n\n**总结：** 文字\n\n</aside>\n\n后\n", "a first paragraph typed with an emoji");
  change("<aside>\n甲\n\n📌 乙\n</aside>\n丙\n", gone("甲"), "<aside>\n\n📌 乙\n</aside>\n丙\n", "the next paragraph, with an emoji, comes first");
  change("<aside>\n💡 📌 乙\n\n</aside>\n", bare, "<aside>\n\n📌 乙\n\n</aside>\n", "the icon taken off words with an emoji");
  change("<aside>\n\n📌 乙\n\n</aside>\n", type("📌 乙", "📌 丙"), "<aside>\n\n📌 丙\n\n</aside>\n", "such words changed");
  // A color, which <aside> has no place for: Gallery's own highlight block; taken back, the <aside> as it was.
  change(MD, color("yellow"), MD.replace("<aside>\n💡\n\n文字\n\n</aside>", "> [!highlight|yellow] 💡\n> 文字"), "a color");
  change(ONE, (s) => { color("red")(s); type("文字", "改了")(s); }, ONE.replace("<aside>\n💡 文字\n第二行\n\n</aside>", "> [!highlight|red] 💡\n> 改了"), "a color and words at once");
  // In a vault too, where Gallery's own highlight block is another tool's callout: an <aside> stays one.
  change(ONE, type("文字", "改了"), ONE.replace("文字\n第二行", "改了"), "words in one in a vault", OBSIDIAN);
  change("前\n\n" + ONE, type("前", "改"), "改\n\n" + ONE, "words beside one in a vault", OBSIDIAN);
  change(ONE, give("🎯"), ONE.replace("💡", "🎯"), "its emoji in a vault", OBSIDIAN);
  change("前\n\n" + ONE + "\n后\n", (s) => removeUnit(s.panel()), "前\n\n后\n\n后\n", "one taken out in a vault", OBSIDIAN);
  {
    // (Taken back after another program wrote the file: its lines all the same.)
    const s = studio("前\n\n" + ONE + "\n后\n", OBSIDIAN);
    const [text, block] = [s.view.text, /<div class="doc-panel"[\s\S]*?\n<\/div>\n/.exec(s.view.text)[0]];
    setProfile("markdown", { obsidian: true });
    removeUnit(s.panel());
    s.commit();
    setProfile(null);
    const other = s.md.replace("前", "别人写的");
    const now = view(other, { ...s.view.options, ids: s.view.ids });
    const back = put(other, now, now.text.replace(/(别人写的<\/p>\n)/, (all) => all + block), { removed: s.removed });
    assert.ok(!back.refused && text.includes(block), JSON.stringify(back.refused));
    assert.equal(back.file, "别人写的\n\n" + ONE + "\n后\n");
  }
  // Right above a quote that opens with an empty line of its own mark.
  assert.equal(shown("<aside>\n甲\n\n</aside>\n> \n> 乙\n").replaceAll("\n", ""), '<div class="doc-panel"><p>甲</p></div><blockquote><p>乙</p></blockquote>');
  assert.equal(shown("<aside>\n> \n> 甲\n</aside>\n").replaceAll("\n", ""), '<div class="doc-panel"><blockquote><p>甲</p></blockquote></div>');
  change("前\n<aside>\n甲\n\n</aside>\n> <aside>\n> 💡 乙\n>\n> </aside>\n后\n", (s) => { s.panel(1).className = "doc-panel doc-highlight-green"; }, "前\n<aside>\n甲\n\n</aside>\n> \n> > [!highlight|green] 💡\n> > 乙\n>\n后\n", "a color between two that touch it");
  // What the page does not show of it (a comment, a link's definition) stays in it.
  const HIDDEN = "<aside>\n<!-- 注 -->\n甲 [链][a]\n\n<!-- 注二 -->\n\n乙\n\n[a]: https://example.com\n</aside>\n\n后\n";
  const quoted = (head) => `${head}> <!-- 注 -->\n> 甲 [链][a]\n>\n> <!-- 注二 -->\n>\n> 乙\n>\n> [a]: https://example.com\n\n后\n`;
  change(HIDDEN, color("yellow"), quoted("> [!highlight|yellow]\n"), "a color: the comments and the definition kept");
  change(HIDDEN, (s) => { color("yellow")(s); type("乙", "丙")(s); }, quoted("> [!highlight|yellow]\n").replace("乙", "丙"), "a color and words at once: the comments kept");
  change(HIDDEN, (s) => { color("yellow")(s); give("💡")(s); }, quoted("> [!highlight|yellow] 💡\n"), "a color and an emoji at once");
  change(HIDDEN, (s) => convertContainer(s.panel(), "quote"), quoted(""), "a quote: the comments and the definition kept");
  change(HIDDEN, (s) => { convertContainer(s.panel(), "quote"); type("乙", "丙")(s); }, quoted("").replace("乙", "丙"), "a quote and words at once: the comments kept");
  change("<aside>\n💡 甲\n\n<!-- 注 -->\n\n乙\n\n</aside>\n", (s) => { convertContainer(s.panel(), "quote"); type("乙", "丙")(s); }, "> 甲\n>\n> <!-- 注 -->\n>\n> 丙\n", "a quote and words at once, an emoji going");
  change(HIDDEN, before("甲", "📌 新"), HIDDEN.replace("甲", "📌 新\n\n甲"), "an emoji under a comment is a word");
  change("<aside>文字</aside>\n后\n", color("green"), "> [!highlight|green]\n> 文字\n\n后\n", "one on a line, a paragraph right under it");
  change("- 项\n\n  <aside>\n  💡 甲\n  乙\n\n  - 子\n  </aside>\n- 二\n", color("green"), "- 项\n\n  > [!highlight|green] 💡\n  > 甲\n  > 乙\n  >\n  > - 子\n- 二\n", "one in a list's item");
  change("> <aside>\n> - 子\n> </aside>\n", color("green"), "> > [!highlight|green]\n> > - 子\n", "one in a quote, a list first");
  change("<aside>\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n</aside>\n", color("green"), "> [!highlight|green]\n>\n> | a | b |\n> |---|---|\n> | 1 | 2 |\n", "a table first");
  change(MD, (s) => convertContainer(s.panel(), "quote"), MD.replace("<aside>\n💡\n\n文字\n\n</aside>", "> 文字"), "turned into a quote");
  // The compact spellings: blank lines put in only where the change needs them.
  change("<aside>💡 文字</aside>\n", type("文字", "改"), "<aside>💡 改</aside>\n", "on one line: its words");
  change("<aside>💡 文字</aside>\n", give("🎯"), "<aside>🎯 文字</aside>\n", "on one line: its emoji");
  change("<aside>💡 文字</aside>\n", bare, "<aside>文字</aside>\n", "on one line: its emoji taken off");
  change("<aside>文字</aside>\n", give("💡"), "<aside>💡 文字</aside>\n", "on one line: an emoji given");
  change("<aside>\n文字\n</aside>\n后\n", after("文字", "新的"), "<aside>\n文字\n\n新的\n</aside>\n后\n", "tags right beside the words");
  change("<aside>💡 文字</aside>\n", after("文字", "新的"), "<aside>💡 文字\n\n新的\n\n</aside>\n", "on one line: a paragraph put in");
  // In a quote, in an item, with CRLF.
  change("> <aside>\r\n> 💡 文字\r\n>\r\n> </aside>\r\n", after("文字", "新的"), "> <aside>\r\n> 💡 文字\r\n>\r\n> 新的\r\n>\r\n> </aside>\r\n", "in a quote, CRLF");
  change("> <aside>\n> - 项\n>\n> </aside>\n", give("💡"), "> <aside>\n> 💡\n>\n> - 项\n>\n> </aside>\n", "an emoji given in a quote");
  change("- 项\n\n  <aside>\n  💡\n\n  文字\n\n  </aside>\n", bare, "- 项\n\n  <aside>\n  文字\n\n  </aside>\n", "an emoji taken off in an item");
}

// ---------- an undo gives the file's bytes back, whatever a change had put in beside its block ----------
{
  const gone = (words) => (s) => removeUnit(s.unit(words));
  change("甲\n# 题\n乙\n", gone("题"), "甲\n\n乙\n", "a heading between two paragraphs that touch it");
  change("> 甲\n> 乙\n>\n> 丙\n", (s) => convertBlock(s.host("甲"), "heading2"), "> ## 甲 乙\n>\n> 丙\n", "two lines made one heading");
  // Several commits at once, and forward again; in a file another program wrote since, a change as any.
  const md = "甲\n# 题\n乙\n- 项\n";
  const s = studio(md);
  setProfile("markdown", null);
  const pages = [[s.md, s.view]];
  for (const act of [gone("题"), (each) => { each.host("项").textContent = "项了"; }, gone("乙")]) {
    act(s);
    assert.ok(!s.commit().written.refused);
    pages.push([s.md, s.view]);
  }
  setProfile(null);
  const [first, second, , last] = pages;
  const back = put(last[0], last[1], first[1].text, { removed: s.removed });
  assert.equal(back.file, md, "three commits taken back at once");
  assert.equal(put(back.file, back.view, second[1].text, { removed: s.removed }).file, second[0], "and one of them made again");
  assert.deepEqual(back.changes.map(({ start, end, text }) => last[0].slice(0, start) + text + last[0].slice(end)), [md], "said as one change of the file");
  const other = last[0] + "\n别人写的\n";
  const now = view(other, { ...last[1].options, ids: [...last[1].ids, "abcdefg1"] });
  const made = put(other, now, now.text.replace("项了", "项"), { removed: s.removed });
  assert.equal(made.file, other.replace("项了", "项"), "another program's words stay");
}

console.log("markdown-spellings: what other tools write (beside a fence's language, ==…== outside a vault, Notion's <aside>) read as it is and written back in its own spelling.");
