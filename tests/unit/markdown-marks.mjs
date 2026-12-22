import "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { JSDOM } from "jsdom";
import { captureLayout, prepareBlock, splitBlock } from "../../src/editor/page/core.mjs";
import { setProfile } from "../../src/editor/page/profile.mjs";
import { formatRange, rangeAt } from "../../src/editor/page/marks.mjs";
import { createCommits } from "../../src/editor/page/commit.mjs";
import { commitEdits, hashOf, instrument, shownSource } from "../../src/editor/source.mjs";
import { scan } from "../../src/editor/source/blocks.mjs";
import { put, view } from "../../src/formats/markdown/index.mjs";
import { inkFamily, inkOfTag, inkPart, inkTag, inksOfClasses, partInk } from "../../src/formats/markdown/ink.mjs";
import { makePlace } from "../../src/core/documents/place.mjs";
import { COLORS } from "../../src/shared/colors.mjs";
import { hasFeature, profileOf } from "../../src/shared/profiles.mjs";
import { convertInWorker } from "../../src/transfer/convert/documents.mjs";
import { markdownGallery } from "../../src/transfer/convert/markdown-gallery.mjs";

// 052-md-marks (0.5.2's notes 6.5: 补齐下划线、文字颜色和背景色; the plan's 2.4 and 3.6; docs/folders.md "The page", "Writing back"):
// a Markdown page's underline (<u>, a file's <ins> read so too) and colors of words (<span style="color: #…">, <span
// style="background-color: #…"> of the light value of one of Gallery's nine colors: src/formats/markdown/ink.mjs) are editable
// formats, read back as Gallery's colors; any other value stays a read-only fragment. Made through the real page (jsdom, the
// format bar's formatRange) and the real engine, written by put: a new one its tags, a color changed its tags alone (写回只动标记),
// words typed inside or outside one those bytes alone; a vault's ==🔴…== its emoji. A conversion both ways carries them.

const VAULT = { obsidian: true, wikilinks: true, breaks: true };
const options = (dialect = {}) => ({ doc: "abcd1234", name: "note.md", dialect });
const seal = (source) => hashOf(`test:${source}`);
const bare = (html) => html.replace(/ data-block-id="[^"]*"/g, "").replace(/ data-md="[0-9a-f]{8}"/g, "");
const mainOf = (text) => bare(text.slice(text.indexOf("</header>") + 9, text.indexOf("</main>")).trim());
const text = (name) => COLORS.find((color) => color.name === name).text[0];
const fill = (name) => COLORS.find((color) => color.name === name).mark[0];
const U = ' class="doc-underline-plain doc-underline-thin"';

// ---------- the colors' rule (ink.mjs) ----------
{
  for (const { name } of COLORS) {
    assert.deepEqual(inkOfTag(`<span style="color: ${text(name)}">`), { family: "text", name }, `${name}: its text color`);
    assert.deepEqual(inkOfTag(`<span style="background-color: ${fill(name)}">`), { family: "highlight", name }, `${name}: its background`);
    assert.equal(inkTag({ family: "text", name }), `<span style="color: ${text(name)}">`);
    assert.equal(inkTag({ family: "highlight", name }), `<span style="background-color: ${fill(name)}">`);
  }
  for (const tag of [`<span style='COLOR:#CF5148;'>`, `<SPAN  style = "color :#cf5148 ; ">`, `<span style="background-color:#FED7D1">`]) assert.ok(inkOfTag(tag), `${tag}: read (case, spaces, a last ;)`);
  for (const tag of [
    '<span style="color: #df5452">', // red's dark value
    '<span style="color: #ff0000">', '<span style="color: red">', '<span style="color: rgb(207, 81, 72)">', '<span style="color: #cf5">',
    '<span style="background: #fed7d1">', '<span style="color: #fed7d1">', '<span style="background-color: #cf5148">', // a value of the other family
    '<span style="color: #cf5148; background-color: #cde5fb">', '<span style="color: #cf5148; font-weight: bold">',
    '<span title="x" style="color: #cf5148">', '<span style="color: #cf5148" class="a">', '<span style="color: &#35;cf5148">', '<span>', '<font color="#cf5148">',
  ]) assert.equal(inkOfTag(tag), null, `${tag}: none`);
  assert.equal(inkPart("text", "red"), "ink-red");
  assert.equal(inkPart("highlight", "red"), "mark-red");
  assert.equal(inkPart("highlight", "yellow"), "mark", "a yellow background: a <mark>'s");
  assert.deepEqual(partInk("mark"), { family: "highlight", name: "yellow" });
  assert.deepEqual(partInk("ink-gray"), { family: "text", name: "gray" });
  assert.equal(partInk("ink-nope"), null);
  assert.equal(partInk("strong"), null);
  assert.equal(inkFamily("mark-pink"), "mark");
  assert.equal(inkFamily("ink-pink"), "ink");
  assert.deepEqual(inksOfClasses(["doc-highlight-blue", "doc-text-red"]), [{ family: "text", name: "red" }, { family: "highlight", name: "blue" }], "the text color first");
  for (const names of [[], ["doc-text-red", "doc-text-blue"], ["doc-text-red", "keep"], ["doc-text-cyan"], ["doc-underline-plain"]]) assert.equal(inksOfClasses(names), null, JSON.stringify(names));
}

// ---------- the profile ----------
{
  for (const dialect of [{}, { obsidian: true }]) {
    const profile = profileOf("markdown", dialect);
    assert.ok(hasFeature(profile, "underline") && hasFeature(profile, "color"), "an underline and colors of words");
    assert.ok(!hasFeature(profile, "underlineLooks") && !hasFeature(profile, "blockColor"), "no underline's own look, no colors of blocks");
  }
  assert.ok(hasFeature(null, "underlineLooks") && hasFeature(null, "blockColor"), "a Gallery document: both");
}

// ---------- reading (render.mjs htmlFormat): the four rules of 3.4 ----------
function checked(md, dialect = {}) {
  const first = view(md, options(dialect));
  assert.equal(view(md, options(dialect)).text, first.text, `${md}: the same twice`);
  assert.equal(shownSource(first.text).text, first.text, `${md}: the editor's fixed point`);
  assert.ok(scan(first.text).units.every((unit) => unit.blockId), `${md}: an id on every unit`);
  assert.deepEqual(first.stats.imprecise, [], `${md}: every text node lines up with its source`);
  assert.equal(put(md, first, first.text).file, md, `${md}: put of the view unchanged gives the file`);
  return first;
}
{
  for (const { name } of COLORS) {
    assert.equal(mainOf(checked(`a <span style="color: ${text(name)}">字</span> b\n`).text), `<p>a <span class="doc-text-${name}">字</span> b</p>`, `${name}: its text color, editable`);
    assert.equal(mainOf(checked(`a <span style="background-color: ${fill(name)}">字</span> b\n`).text), `<p>a <span class="doc-highlight-${name}">字</span> b</p>`, `${name}: its background, editable`);
  }
  assert.equal(mainOf(checked("a <u>b</u> <ins>c</ins> <mark>d</mark>\n").text), `<p>a <u${U}>b</u> <u${U}>c</u> <span class="doc-highlight-yellow">d</span></p>`, "<u> and <ins> an underline, <mark> the yellow background");
  assert.equal(mainOf(checked(`<span style="color: ${text("red")}"><span style="background-color: ${fill("blue")}">两样</span></span>\n`).text), '<p><span class="doc-text-red"><span class="doc-highlight-blue">两样</span></span></p>', "both, nested");
  assert.equal(mainOf(checked(`a <span style="color: ${text("red")}">**粗**和[链](https://x.example/)</span>\n`).text), '<p>a <span class="doc-text-red"><strong>粗</strong>和<a href="https://x.example/">链</a></span></p>', "Markdown inside it");
  assert.equal(mainOf(checked(`# T\n\n## <span style="color: ${text("red")}">标题</span>\n`).text).includes('<h2><span class="doc-text-red">标题</span></h2>'), true, "in a heading");
  assert.ok(mainOf(checked(`| a |\n| --- |\n| <span style="color: ${text("red")}">x</span> |\n`).text).includes('<td><span class="doc-text-red">x</span></td>'), "in a table's cell");
  // Any other: a read-only atom as before, its source as it is.
  for (const md of ['a <span style="color: #ff0000">字</span> b\n', `a <span style="color: ${text("red")}; background-color: ${fill("blue")}">字</span> b\n`, `a <span title="x" style="color: ${text("red")}">字</span> b\n`, `a <span style="background: ${fill("red")}">字</span> b\n`, `a <span style="color: ${text("red")}"> </span> b\n`]) {
    assert.match(mainOf(checked(md).text), /doc-md-atom/, `${md}: an atom`);
  }
  // A vault's page: the same (its own ==🔴…== too).
  assert.equal(mainOf(checked(`a <span style="color: ${text("red")}">字</span> ==🔵蓝==\n`, VAULT).text), '<p>a <span class="doc-text-red">字</span> <span class="doc-highlight-blue">蓝</span></p>', "a vault's: its <span style> and its ==🔵…==");
}

// ---------- writing, through the real page ----------
let lastStudio = null;
function studio(md, dialect = {}) {
  lastStudio?.window?.close();
  const state = { md, removed: new Map() };
  lastStudio = state;
  state.view = view(md, options(dialect));
  const { html, map } = instrument(state.view.text);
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
    assert.ok(!written.refused, `written (${JSON.stringify(written.refused)})`);
    state.md = written.file;
    state.view = written.view;
    state.commits.apply(built.pending, receipt);
    state.opening = written.view.text;
    return written.file;
  };
  state.host = (words) => [...document.querySelectorAll("[data-ge-block]")].find((node) => node.textContent.includes(words));
  return state;
}
// A change on the page of `md` (a Markdown page's profile, the dialect's), committed and written: the file.
function onPage(md, act, dialect = {}) {
  const s = studio(md, dialect);
  globalThis.document = s.document;
  try {
    setProfile("markdown", dialect.obsidian ? { obsidian: true } : null);
    act(s);
    return s.commit();
  } finally {
    setProfile(null);
    delete globalThis.document;
  }
}
// `name` (a mark of formatRange's) set to `value` over `words` of the block holding them.
const mark = (words, name, value) => (s) => {
  const host = s.host(words);
  const at = host.textContent.indexOf(words);
  formatRange(host, rangeAt(host, [at, at + words.length]), name, value);
};
// What a write changed: [what of `before` went, what of `after` came] (the characters both share at either end left out).
const changed = (beforeText, afterText) => {
  const before = [...beforeText];
  const after = [...afterText];
  let head = 0;
  while (head < before.length && head < after.length && before[head] === after[head]) head++;
  let tail = 0;
  while (tail < before.length - head && tail < after.length - head && before[before.length - 1 - tail] === after[after.length - 1 - tail]) tail++;
  return [before.slice(head, before.length - tail).join(""), after.slice(head, after.length - tail).join("")];
};
{
  // New ones: a text color, a background (yellow a <mark>), both, an underline (Ctrl+U: the page's own, the view's look).
  assert.equal(onPage("前面 红字 后面\n", mark("红字", "text", "red")), `前面 <span style="color: ${text("red")}">红字</span> 后面\n`, "a text color: <span style>");
  assert.equal(onPage("前面 底色 后面\n", mark("底色", "highlight", "blue")), `前面 <span style="background-color: ${fill("blue")}">底色</span> 后面\n`, "a background: <span style>");
  assert.equal(onPage("前面 黄底 后面\n", mark("黄底", "highlight", "yellow")), "前面 <mark>黄底</mark> 后面\n", "a yellow background: <mark>");
  assert.equal(onPage("前面 两样 后面\n", (s) => { mark("两样", "text", "red")(s); mark("两样", "highlight", "gray")(s); }), `前面 <span style="color: ${text("red")}"><span style="background-color: ${fill("gray")}">两样</span></span> 后面\n`, "both: each its span, the text color outside");
  assert.equal(onPage("前面 下划 后面\n", (s) => {
    mark("下划", "underline", true)(s);
    assert.equal(s.host("下划").querySelector("u").className, "doc-underline-plain doc-underline-thin", "the page's underline: the view's look (no color, no weight)");
  }), "前面 <u>下划</u> 后面\n", "an underline: <u>");
  // The brush's underline of a color and weight (a Gallery document's) on a Markdown page: the underline alone.
  assert.equal(onPage("前面 刷子 后面\n", (s) => { mark("刷子", "underlineColor", "blue")(s); mark("刷子", "underlineWeight", "thick")(s); }), "前面 <u>刷子</u> 后面\n", "an underline's color and weight: the underline");
  // Next to Chinese punctuation, in bold, in a heading, in a table's cell.
  // (The page colors inside the bold; ** beside Chinese words cannot hold a tag at its edge, so the bold a <strong>.)
  assert.equal(onPage("中文**红色**，后面\n", mark("红色", "text", "red")), `中文<strong><span style="color: ${text("red")}">红色</span></strong>，后面\n`, "inside bold beside Chinese words");
  assert.equal(onPage("a **bold** b\n", mark("bold", "text", "red")), `a **<span style="color: ${text("red")}">bold</span>** b\n`, "inside bold beside spaces: its ** kept");
  assert.equal(onPage("# T\n\n## 小节标题\n", mark("小节", "text", "green")), `# T\n\n## <span style="color: ${text("green")}">小节</span>标题\n`, "in a heading");
  assert.equal(onPage("| a | b |\n| --- | --- |\n| 格子 | y |\n", mark("格子", "highlight", "purple")), `| a | b |\n| --- | --- |\n| <span style="background-color: ${fill("purple")}">格子</span> | y |\n`, "in a table's cell");

  // 写回只动标记: a color changed, its opening tag alone (its closing one where it differs), the words inside byte for byte.
  const red = `正文 <span style='COLOR:#CF5148;'>a&amp;b \\*星\\* [链](https://x.example/ "题")</span> 尾巴\n`;
  const blue = onPage(red, mark("a&b *星* 链", "text", "blue"));
  assert.deepEqual(changed(red, blue), [`'COLOR:#CF5148;'`, `"color: ${text("blue")}"`], "a text color changed: its tag's style alone");
  const yellow = "正文 <mark>a&amp;b</mark> 尾巴\n";
  assert.deepEqual(changed(yellow, onPage(yellow, mark("a&b", "highlight", "red"))), ["mark>a&amp;b</mark", `span style="background-color: ${fill("red")}">a&amp;b</span`], "a <mark> made red: its two tags, the words between as they were");
  const toYellow = `正文 <span style="background-color: ${fill("red")}">字</span> 尾巴\n`;
  assert.equal(onPage(toYellow, mark("字", "highlight", "yellow")), "正文 <mark>字</mark> 尾巴\n", "made yellow: a <mark>");
  // Words typed inside or outside one: those bytes alone.
  const inside = onPage(red, (s) => {
    const host = s.host("a&b");
    const at = host.textContent.indexOf("a&b") + 1;
    const range = rangeAt(host, [at, at]);
    range.startContainer.insertData(range.startOffset, "X");
  });
  assert.deepEqual(changed(red, inside), ["", "X"], "a word typed inside: that byte alone");
  const outside = onPage(red, (s) => {
    const host = s.host("尾巴");
    const node = [...host.childNodes].at(-1);
    node.data = node.data.replace("尾巴", "尾巴巴");
  });
  assert.deepEqual(changed(red, outside), ["", "巴"], "a word typed outside it: that byte alone");
  // Taken off: its tags go, its words as they were.
  assert.equal(onPage(`正文 <span style="color: ${text("red")}">红字</span> 尾巴\n`, mark("红字", "text", null)), "正文 红字 尾巴\n", "a color taken off: its words");
  assert.equal(onPage("正文 <ins>下划</ins> 尾巴\n", mark("下划", "underline", false)), "正文 下划 尾巴\n", "an <ins> taken off: its words");
  // Part of one recolored: the rest keeps its tag, the part its own.
  assert.equal(onPage(`正文 <span style="color: ${text("red")}">一二三</span>\n`, mark("二三", "text", "blue")), `正文 <span style="color: ${text("red")}">一</span><span style="color: ${text("blue")}">二三</span>\n`, "part of one recolored");
  // Enter inside one: each paragraph its own span of the same color (the second written anew), an underline alike.
  assert.equal(onPage(`前面<span style="color: ${text("red")}">红色字</span>后面\n`, (s) => {
    const host = s.host("红色字");
    const node = [...host.querySelectorAll("span")].find((span) => span.textContent === "红色字").firstChild;
    const range = s.document.createRange();
    range.setStart(node, 2);
    splitBlock(host, range);
  }), `前面<span style="color: ${text("red")}">红色</span>\n\n<span style="color: ${text("red")}">字</span>后面\n`, "Enter inside a color: a span on either side");
  assert.equal(onPage("前面<u>下划线</u>后面\n", (s) => {
    const host = s.host("下划线");
    const range = s.document.createRange();
    range.setStart(host.querySelector("u").firstChild, 2);
    splitBlock(host, range);
  }), "前面<u>下划</u>\n\n<u>线</u>后面\n", "Enter inside an underline: a <u> on either side");
  // One of another value: a read-only atom, never written anew.
  const other = "正文 <span style=\"color: #ff0000\">红</span> 尾巴\n";
  assert.equal(onPage(other, (s) => {
    const host = s.host("尾巴");
    const node = [...host.childNodes].at(-1);
    node.data = node.data.replace("尾巴", "尾巴巴");
  }), other.replace("尾巴", "尾巴巴"), "another value: as it was");

  // A vault: Obsidian's six backgrounds ==🔴…== (a colour changed its emoji alone), another color a <span style>.
  const vault = "前面 ==🔴红色== 后面\n";
  assert.deepEqual(changed(vault, onPage(vault, mark("红色", "highlight", "blue"), VAULT)), ["🔴", "🔵"], "a vault's ==🔴…== made blue: its emoji alone");
  assert.equal(onPage(vault, mark("红色", "highlight", "pink"), VAULT), `前面 <span style="background-color: ${fill("pink")}">红色</span> 后面\n`, "made pink (no colour of Obsidian's): a <span style>");
  assert.equal(onPage("前面 新的 后面\n", mark("新的", "highlight", "green"), VAULT), "前面 ==🟢新的== 后面\n", "a new green one in a vault: ==🟢…==");
  assert.equal(onPage("前面 新的 后面\n", mark("新的", "text", "red"), VAULT), `前面 <span style="color: ${text("red")}">新的</span> 后面\n`, "a text color in a vault: <span style>");
}

// ---------- converting ----------
{
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "gallery-md-marks-"));
  try {
    // A Markdown file into a Gallery document: its colors and underline the kit's, nothing said lost.
    const md = `# 标题\n\n<u>下划</u> <span style="color: ${text("red")}">红</span> <span style="background-color: ${fill("blue")}">蓝底</span> <span style="color: #ff0000">别的</span>\n`;
    const made = await markdownGallery(md, { name: "测试.md" });
    const body = made.text.slice(made.text.indexOf("</header>"), made.text.indexOf("</main>"));
    assert.match(body, /<u[^>]*>下划<\/u>/, "the underline");
    assert.match(body, /<span class="doc-text-red">红<\/span>/, "the text color the kit's");
    assert.match(body, /<span class="doc-highlight-blue">蓝底<\/span>/, "the background the kit's");
    // And back (转换为 › Markdown): the same Markdown for them.
    const page = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>标题</title></head><body><main class="doc-page"><header class="doc-header"><h1 class="doc-title">标题</h1></header>
<p><u class="doc-underline-plain doc-underline-thin">下划</u> <span class="doc-text-red">红</span> <span class="doc-highlight-blue">蓝底</span> <span class="doc-highlight-yellow">黄底</span></p></main></body></html>`;
    const file = path.join(temporary, "页.html");
    await fs.writeFile(file, page);
    const back = await convertInWorker({ from: "gallery-html", to: "markdown", source: page, file, stem: "页", place: makePlace({ fileId: "aaaaaaaaaaaaaaaaaaaaaaaaaa", folderId: "bbbbbbbbbbbbbbbbbbbbbbbbbb", sourcePath: file, baseDir: temporary, resourceRoot: temporary, locationRevision: "0" }), targets: {}, root: temporary, dialect: null });
    assert.equal(back.text, `# 标题\n\n<u>下划</u> <span style="color: ${text("red")}">红</span> <span style="background-color: ${fill("blue")}">蓝底</span> <mark>黄底</mark>\n`, JSON.stringify(back.text));
    assert.deepEqual(back.counts, [], "nothing said lost");
    const read = view(back.text, options());
    assert.ok(mainOf(read.text).includes('<span class="doc-text-red">红</span> <span class="doc-highlight-blue">蓝底</span>'), "read back as the same colors");
    // A vault's there and back (the review, 2026-12-20): ==🔴…== a red background, its words alone; 🟡 kept among a yellow one's
    // words, so that ==🟡…== comes back byte for byte (a yellow background is written ==…==); nothing said lost either way.
    const vaultMd = "# 库\n\n红 ==🔴红色== 黄 ==🟡黄色== 普通 ==黄== 粉 <span style=\"background-color: #f8d7e6\">粉底</span>\n";
    const vaultDialect = { obsidian: true, wikilinks: true, breaks: false };
    const vaultFile = path.join(temporary, "库.md");
    await fs.writeFile(vaultFile, vaultMd);
    const vaultMade = await convertInWorker({ from: "markdown", to: "gallery-html", source: vaultMd, file: vaultFile, stem: "库", root: temporary, dialect: vaultDialect, wikiTargets: {} });
    assert.deepEqual(vaultMade.counts, [], "a vault's into a Gallery document: nothing said lost");
    assert.match(vaultMade.text, /<span class="doc-highlight-red">红色<\/span>/, "==🔴…== a red background, its emoji no word");
    assert.match(vaultMade.text, /<span class="doc-highlight-yellow">🟡黄色<\/span>/, "==🟡…== a yellow one, 🟡 among its words");
    const vaultHtml = path.join(temporary, "库.html");
    const vaultBack = await convertInWorker({ from: "gallery-html", to: "markdown", source: vaultMade.text, file: vaultHtml, stem: "库", place: makePlace({ fileId: "aaaaaaaaaaaaaaaaaaaaaaaaaa", folderId: "bbbbbbbbbbbbbbbbbbbbbbbbbb", sourcePath: vaultHtml, baseDir: temporary, resourceRoot: temporary, locationRevision: "0" }), targets: {}, root: temporary, dialect: vaultDialect });
    assert.equal(vaultBack.text, vaultMd, "and back: byte for byte");
    assert.deepEqual(vaultBack.counts, [], "nothing said lost back");
  } finally {
    await fs.rm(temporary, { recursive: true, force: true });
  }
}

lastStudio?.window?.close();
console.log("Checked a Markdown page's underline and colors of words: the nine light values read as Gallery's colors (any other a read-only atom), each new one written as <u> or <span style> (a yellow background <mark>, a vault's ==🔴…==), a color changed its tags alone, words typed inside or outside those bytes alone, and a conversion both ways carrying them.");
