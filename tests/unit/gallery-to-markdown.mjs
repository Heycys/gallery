import "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { makePlace } from "../../src/core/documents/place.mjs";
import { commitEdits } from "../../src/editor/source.mjs";
import { parseTree } from "../../src/formats/markdown/parse.mjs";
import { fromMarkdown } from "../../src/editor/page/clipboard/import/markdown.mjs";
import { convertInWorker } from "../../src/transfer/convert/documents.mjs";
import { liveHtml, reportMarkdown, titleWritten } from "../../src/transfer/markdown.mjs";
import { markdownText, openForReading, wholeReadings } from "../../src/transfer/read-view.mjs";
import { view } from "../../src/formats/markdown/index.mjs";
import { JSDOM } from "jsdom";
import { micromark } from "micromark";
import { gfm, gfmHtml } from "micromark-extension-gfm";

// A Gallery document written as Markdown (docs/folders.md "Converting", docs/editor.md "Copying blocks"): each kind of block
// of a Markdown file's (a footnote, a GitHub alert, an Obsidian callout, a disclosure, a task in a list, an h5 and an h6, a
// table's alignment, a block or a piece of its own source, a link to a heading) as Markdown writes it, the same in a Markdown
// export, 复制页面内容 and gallery read (src/transfer/markdown.mjs) as in 转换为 › Markdown; what the conversion alone writes
// besides (`full`: inline HTML, the document's own HTML, a picture's width, comments, the tables' looks, the description);
// the properties as the front matter and the big title by where it came from; what is said lost; read back by the Markdown
// page's parser as what it was.

const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "gallery-to-markdown-"));
const ID = "11111111-2222-4333-8444-555555555555";
const page = (body, { head = "", title = "标题", mark = null } = {}) => `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="gallery:format" content="1">
<meta name="gallery:id" content="${ID}">${head}
<title>${title}</title>
</head>
<body>
<main class="doc-page" data-doc-id="${ID}">
<header class="doc-header"><h1 class="doc-title"${mark ? ` data-md-title="${mark}"` : ""}>${title}</h1></header>
${body}
</main>
</body>
</html>
`;
// The Markdown the export writes (gallery read's, 复制页面内容's), or the conversion's writer (`full`) on the same page.
async function written(source, options = {}) {
  const opened = await openForReading(source);
  try {
    return await markdownText(opened, { title: "标题", ...options });
  } finally {
    opened.close();
  }
}
// The blocks of the page alone (its title's line off).
const blocks = async (body, options) => (await written(page(body), options)).replace(/^# 标题\n\n/, "");
const placeOf = (file) => makePlace({ fileId: "aaaaaaaaaaaaaaaaaaaaaaaaaa", folderId: "bbbbbbbbbbbbbbbbbbbbbbbbbb", sourcePath: file, baseDir: path.dirname(file), resourceRoot: path.dirname(file), locationRevision: "0" });
// 转换为 › Markdown (the worker's job, run here), in a folder of `dialect`.
async function converted(source, { name = "笔记.html", dialect = null } = {}) {
  const file = path.join(temporary, name);
  await fs.writeFile(file, source);
  return convertInWorker({ from: "gallery-html", to: "markdown", source, file, stem: name.replace(/\.html$/, ""), place: placeOf(file), targets: {}, root: temporary, dialect });
}
const keysOf = (counts) => Object.fromEntries(counts);
const reference = (label, n) => `<span class="doc-md-atom" data-md-kind="footnote" data-md-fn="${label}"><sup>${n}</sup></span>`;
const footnote = (label, inner) => `<div class="doc-md-footnote" data-md-footnote="${label}">${inner}</div>`;
const details = (title, inner, attributes = "") => `<details class="doc-details"${attributes}><summary><span class="doc-details-summary-label">${title}</span></summary><div class="doc-details-content">${inner}</div></details>`;
// An Obsidian callout: a quote of its type, its title row first (ob-callout-shell).
const callout = (title, inner, attributes = "") => `<blockquote${attributes}><div class="doc-md-callout-title"><span class="doc-md-callout-label">${title}</span></div>${inner}</blockquote>`;

try {
  // ---------- each kind of block ----------
  // Footnotes: a reference [^label]; the definitions at the end in their numbers' order (by where each is first referred to,
  // those none refers to last), an empty line between them, a footnote's later blocks 4 spaces in, an empty one `[^e]:`.
  assert.equal(await blocks(`<p>甲${reference("b", 1)}乙${reference("a", 2)}</p>
<section class="doc-md-footnotes">${footnote("a", "<p>A</p>")}${footnote("z", "<p>Z</p>")}${footnote("b", "<p>B 一</p><p>B 二</p>")}${footnote("e", "<p></p>")}</section>`),
  "甲[^b]乙[^a]\n\n[^b]: B 一\n\n    B 二\n\n[^a]: A\n\n[^z]: Z\n\n[^e]:");
  // A piece of a Markdown file's own source (a wikilink, an embed's picture) and a block of it (HTML Gallery shows read only): as written.
  assert.equal(await blocks('<p>看 <span class="doc-md-atom" data-md-kind="wikilink" data-md-src="[[笔记#标题|别名]]">别名</span>。</p>'), "看 [[笔记#标题|别名]]。");
  assert.equal(await blocks('<div class="doc-md-raw" data-md-kind="html" data-md-src="&lt;div onclick=&quot;x()&quot;&gt;\n\n甲\n&lt;/div&gt;\n"><pre>…</pre></div><p>后</p>'), '<div onclick="x()">\n\n甲\n</div>\n\n后');
  // Headings to ######, by their own level.
  assert.equal(await blocks("<h2>二</h2><h3>三</h3><h4>四</h4><h5>五</h5><h6>六</h6>"), "## 二\n\n### 三\n\n#### 四\n\n##### 五\n\n###### 六");
  // A link to a heading: its anchor as GitHub names it (a repeated one -1); to another block, or a place of no element, as
  // written; to a detail card, its words (the card is written after the page).
  assert.equal(await blocks(`<p><a href="#h1">去</a> <a href="#h2">再去</a> <a href="#p">段</a> <a href="#nowhere">无</a> <a class="doc-dialog-trigger" href="#card">卡</a></p>
<h2 data-block-id="h1">同名</h2><h2 data-block-id="h2">同名</h2><p data-block-id="p">段落</p>
<dialog class="doc-dialog" id="card"><div class="doc-dialog-panel"><div class="doc-dialog-content"><h2>卡</h2><p>卡里</p></div></div></dialog>`),
  "[去](#同名) [再去](#同名-1) [段](#p) [无](#nowhere) 卡\n\n## 同名\n\n## 同名\n\n段落\n\n- 卡\n\n    卡里");
  // A GitHub alert: its [!TYPE] line first, the type in capitals.
  assert.equal(await blocks('<blockquote data-md-alert="warning"><p>小心</p><ul><li>甲</li></ul></blockquote>'), "> [!WARNING]\n> 小心\n>\n> - 甲");
  // An Obsidian callout: [!type]± title, its blocks under the quote's mark, one in it under two.
  assert.equal(await blocks(callout("外", `<p>一</p>${callout("", "<p>二</p>", ' data-md-callout="note"')}`, ' data-md-callout="warning" data-md-fold="+"')),
    "> [!warning]+ 外\n> 一\n>\n> > [!note] \n> > 二");
  assert.equal(await blocks(callout("折起", "<p>里</p>", ' data-md-callout="tip" data-md-fold="-" data-md-folded')), "> [!tip]- 折起\n> 里");
  // One in the disclosure's shell Gallery wrote before 2026-12-17 (src/shared/old-callouts.mjs: what its pages see is the callout): the same.
  assert.equal(await blocks(details("折起", "<p>里</p>", ' data-md-callout="tip" data-md-fold="-"')), "> [!tip]- 折起\n> 里");
  assert.equal(await blocks(details("外", `<p>一</p>${details("", "<p>二</p>", ' data-md-callout="note" open')}`, ' data-md-callout="warning" data-md-meta="wide" data-md-fold="+" open')), "> [!warning|wide]+ 外\n> 一\n>\n> > [!note] \n> > 二");
  // Its metadata (ob-callout): after a | in the brackets, as it was.
  assert.equal(await blocks(callout("", "<p>里</p>", ' data-md-callout="note" data-md-meta="wide"')), "> [!note|wide]\n> 里");
  // The empty type (a vault's `> [! ]` converted): a space in its brackets, `[!]` being no callout.
  assert.equal(await blocks(callout("", "<p>空</p>", ' data-md-callout=""')), "> [! ]\n> 空");
  // A disclosure: <details><summary>title, an empty line, its blocks, an empty line, </details>; open where it is.
  assert.equal(await blocks(details("标题 <strong>粗</strong>", "<p>里</p><ul><li>项</li></ul>")), "<details><summary>标题 <strong>粗</strong></summary>\n\n里\n\n- 项\n\n</details>");
  assert.equal(await blocks(details("开着", "<p>里</p>", " open")), "<details open><summary>开着</summary>\n\n里\n\n</details>");
  // A task among a plain list's items: its marker and its box; a to-do list as before.
  assert.equal(await blocks('<ul><li>普通</li><li data-md-task="">待办</li><li data-md-task="" data-checked="">做完</li></ul><p>间</p><ol start="3"><li data-md-task="">一</li><li>二</li></ol>'),
    "- 普通\n- [ ] 待办\n- [x] 做完\n\n间\n\n3. [ ] 一\n4. 二");
  // A table's alignment in its delimiter row (its first row's cells'), none: ---.
  assert.equal(await blocks('<div class="doc-table-wrap"><table class="doc-table"><thead><tr><th class="doc-align-left">a</th><th class="doc-align-center">b</th><th class="doc-align-right">c</th><th>d</th></tr></thead><tbody><tr><td class="doc-align-left">1</td><td class="doc-align-center">2</td><td class="doc-align-right">3</td><td>4</td></tr></tbody></table></div>'),
    "| a | b | c | d |\n| :--- | :---: | ---: | --- |\n| 1 | 2 | 3 | 4 |");

  // ---------- the properties and the title ----------
  const yaml = '\n<script type="application/yaml" data-gallery-properties>\ntitle: 旧标题\nstatus: 进行中\n</script>';
  const toml = '\n<script type="application/toml" data-gallery-properties>\nstatus = "进行中"\n</script>';
  // The front matter first, its title: the big title's words; TOML between +++.
  assert.equal(await written(page("<p>正文</p>", { head: yaml, mark: "heading" })), "---\ntitle: 标题\nstatus: 进行中\n---\n\n# 标题\n\n正文");
  assert.equal(await written(page("<p>正文</p>", { head: toml })), '+++\nstatus = "进行中"\n+++\n\n# 标题\n\n正文');
  // The title by where it came from (D16): the front matter's, none while the front matter has a title, else one.
  assert.equal(await written(page("<p>正文</p>", { head: yaml, mark: "front-matter" })), "---\ntitle: 标题\nstatus: 进行中\n---\n\n正文");
  assert.equal(await written(page("<p>正文</p>", { head: toml, mark: "front-matter" })), '+++\nstatus = "进行中"\n+++\n\n# 标题\n\n正文');
  // Its file's name: none while it is that.
  assert.equal(await written(page("<p>正文</p>", { title: "笔记", mark: "file" }), { title: "笔记", stem: "笔记" }), "正文");
  assert.equal(await written(page("<p>正文</p>", { title: "改过", mark: "file" }), { title: "改过", stem: "笔记" }), "# 改过\n\n正文");
  // None said: none where the properties have a title, or in a vault where it is the file's name; else one.
  assert.equal(await written(page("<p>正文</p>", { head: yaml })), "---\ntitle: 标题\nstatus: 进行中\n---\n\n正文");
  assert.equal(await written(page("<p>正文</p>", { title: "笔记" }), { title: "笔记", stem: "笔记", dialect: { obsidian: true } }), "正文");
  assert.equal(await written(page("<p>正文</p>", { title: "笔记" }), { title: "笔记", stem: "笔记" }), "# 笔记\n\n正文");
  assert.equal(titleWritten(new (await import("jsdom")).JSDOM('<h1 class="doc-title" data-md-title="heading">x</h1>').window.document, { title: "x", titled: true }), true, "a heading's, whatever the properties say");
  // The h1 keeps its mark when the reader edits the title (the commit writes the title's words alone).
  {
    const source = page("<p>正文</p>", { head: yaml, mark: "front-matter" });
    const before = /<h1 class="doc-title"[^>]*>([^<]*)<\/h1>/.exec(source)[1];
    const receipt = commitEdits({ current: source, texts: [{ key: "t", block: { title: true, before }, parts: [{ keep: true, html: "新的标题" }] }] });
    assert.equal(receipt.texts[0]?.status, "applied", JSON.stringify(receipt.texts));
    assert.match(receipt.text, /<h1 class="doc-title" data-md-title="front-matter">新的标题<\/h1>/, "the title's mark stays");
    assert.equal(await written(receipt.text, { title: "新的标题" }), "---\ntitle: 新的标题\nstatus: 进行中\n---\n\n正文", "its front matter's title the new one, no heading");
  }

  // ---------- the conversion's writer and the export's ----------
  // A page of the kinds above alone: the two write the same.
  const shared = page(`<p>甲${reference("1", 1)} <a href="#s">去</a> <span class="doc-md-atom" data-md-kind="wikilink" data-md-src="[[别处]]">别处</span></p>
<h2 data-block-id="s">小节</h2><h5>五</h5>
<blockquote data-md-alert="note"><p>提示</p></blockquote>
${callout("外", "<p>一</p>", ' data-md-callout="tip"')}
${details("开", "<p>里</p>")}
<ul><li>普通</li><li data-md-task="">待办</li></ul>
<div class="doc-table-wrap"><table class="doc-table"><thead><tr><th class="doc-bold doc-highlight-gray doc-align-center">a</th></tr></thead><tbody><tr><td class="doc-align-center">1</td></tr></tbody></table></div>
<div class="doc-md-raw" data-md-kind="html" data-md-src="&lt;script&gt;x()&lt;/script&gt;"><pre>…</pre></div>
<section class="doc-md-footnotes">${footnote("1", "<p>注</p>")}</section>`, { head: yaml, mark: "heading" });
  assert.equal(await written(shared, { full: true }), await written(shared), "what both write, the same");
  // What the conversion alone writes (D17: an export and a copy are for other programs, where tags in words are in the way).
  const rich = page(`<p>H<sub>2</sub>O x<sup>2</sup> <kbd>Ctrl</kbd> <span class="doc-highlight-yellow">高亮</span> <u class="doc-underline-plain doc-underline-thin">下划</u> <abbr class="a" title="全称">缩写</abbr> <span class="doc-text-red">红</span></p>
<!-- 块之间的注释 -->
<div class="note-box" style="color: gray"><span>自己的 HTML</span></div>
<div class="bad"><img src="assets/p.png" onerror="alert(1)" alt=""></div>
<figure class="doc-image doc-image--right" style="--doc-span: 0.5"><img src="assets/p.png" alt="图" title="题"></figure>
<div class="doc-table-wrap"><table class="doc-table"><thead><tr><th>a</th></tr></thead><tbody><tr><td class="doc-text-red">1</td></tr></tbody></table></div>`, { head: '\n<meta name="description" content="说明">' });
  const exported = await written(rich);
  assert.equal(exported, "# 标题\n\nH2O x2 `Ctrl` 高亮 下划 缩写 红\n\n自己的 HTML\n\n![](assets/p.png)\n\n![图](assets/p.png)\n\n| a |\n| --- |\n| 1 |", "the export as before");
  const out = await converted(rich);
  assert.equal(out.text, `---
description: 说明
---

# 标题

H<sub>2</sub>O x<sup>2</sup> <kbd>Ctrl</kbd> <mark>高亮</mark> <u>下划</u> <abbr class="a" title="全称">缩写</abbr> <span style="color: #cf5148">红</span>

<!-- 块之间的注释 -->

<div class="note-box" style="color: gray"><span>自己的 HTML</span></div>

![](assets/p.png)

<p align="right">
  <img src="assets/p.png" alt="图" title="题" width="356">
</p>

| a |
| --- |
| 1 |

<!-- gallery
{"table":1,"head":["a"],"cells":{"0,0":"-doc-bold -doc-highlight-gray","1,0":"+doc-text-red"}}
-->
`, "the conversion's");
  // Lost: the HTML with a handler (its words alone); not the sub, the description, the underline, the highlight, nor since
  // 052-md-marks the red (<span style>, src/formats/markdown/ink.mjs).
  assert.deepEqual(keysOf(out.counts), { widget: 1 }, JSON.stringify(out.counts));
  // The colors of words (052-md-marks): a text color outside, a background inside, each a <span style> of the light value; a
  // span of two text colors lost as before (one of another attribute of its own its HTML as written: the document's own).
  const inked = await converted(page('<p><span class="doc-text-blue doc-highlight-gray">两样</span> <span class="doc-highlight-pink">粉</span> <span class="doc-text-red doc-text-blue">两种</span></p>'));
  assert.equal(inked.text, '# 标题\n\n<span style="color: #387dc9"><span style="background-color: #e0dfdd">两样</span></span> <span style="background-color: #f8d7e6">粉</span> 两种\n', JSON.stringify(inked.text));
  assert.deepEqual(keysOf(inked.counts), { inked: 1 }, JSON.stringify(inked.counts));
  assert.equal(liveHtml(new (await import("jsdom")).JSDOM('<div><a href=" javascript:x()">a</a></div>').window.document.querySelector("div")), true, "an address that runs");
  // In a vault: the yellow ==x==; its line breaks not strict, a <br> a line break of its own.
  // (A background of Obsidian's colours ==🔴…==, another a <span style>: 052-md-marks.)
  const vault = await converted(page('<p>一<br>二 <span class="doc-highlight-yellow">黄</span> <span class="doc-highlight-red">红</span> <span class="doc-highlight-pink">粉</span></p>'), { dialect: { obsidian: true, wikilinks: true, breaks: true } });
  assert.equal(vault.text, '# 标题\n\n一\n二 ==黄== ==🔴红== <span style="background-color: #f8d7e6">粉</span>\n', JSON.stringify(vault.text));
  assert.deepEqual(vault.counts, []);
  assert.equal((await converted(page("<p>一<br>二</p>"))).text, "# 标题\n\n一\\\n二\n");
  // A link to a place of the page that is no heading: written as it is, said lost; one to a heading not.
  const anchored = await converted(page('<p><a href="#h">标题处</a> <a href="#p">段落处</a></p><h2 data-block-id="h">小节</h2><p data-block-id="p">段</p>'));
  assert.equal(anchored.text, "# 标题\n\n[标题处](#小节) [段落处](#p)\n\n## 小节\n\n段\n");
  assert.deepEqual(keysOf(anchored.counts), { anchors: 1 });

  // A table's merged cells and its header row switched off (052-md-table-merge): the conversion writes them in the note, the
  // covered slots empty, none said lost; the export (for other programs) writes the slots alike and says the merge lost.
  {
    const mergedTable = page('<div class="doc-table-wrap"><table class="doc-table"><tbody><tr><td colspan="2">a</td></tr><tr><td>1</td><td>2</td></tr></tbody></table></div>');
    const done = await converted(mergedTable);
    assert.equal(done.text, '# 标题\n\n| a |  |\n| --- | --- |\n| 1 | 2 |\n\n<!-- gallery\n{"table":1,"head":["a",""],"merged":{"0,0":[1,2]},"headerRow":false}\n-->\n', JSON.stringify(done.text));
    assert.deepEqual(keysOf(done.counts), {}, JSON.stringify(done.counts));
    assert.equal(await written(mergedTable), "# 标题\n\n| a |  |\n| --- | --- |\n| 1 | 2 |", "the export's");
    // Read back as a Markdown page: merged, no header row.
    const back = (await import("../../src/formats/markdown/index.mjs")).view(done.text, { doc: "abcd1234", name: "n.md" }).text;
    assert.match(back, /<table class="doc-table"><tbody><tr><td colspan="2">a<\/td><\/tr><tr><td>1<\/td><td>2<\/td><\/tr><\/tbody>/, back);
    // A merged header cell of an alignment of its own (the branch's review): the delimiter row says each column's as the Markdown
    // page does (the topmost cell of that column alone), so the header cell keeps its own and the column it covers the body's.
    const { view } = await import("../../src/formats/markdown/index.mjs");
    const aligned = (head, body) => `<div class="doc-table-wrap"><table class="doc-table"><thead><tr><th class="doc-bold doc-highlight-gray${head}" colspan="2">a</th><th class="doc-bold doc-highlight-gray">c</th></tr></thead><tbody><tr><td${body}>1</td><td${body}>2</td><td>3</td></tr></tbody></table></div>`;
    for (const [head, body, delimiter] of [[" doc-align-center", ' class="doc-align-center"', "| :---: | :---: | --- |"], [" doc-align-right", "", "| --- | --- | --- |"]]) {
      const source = aligned(head, body);
      const done = await converted(page(source));
      assert.equal(done.text.split("\n")[3], delimiter, done.text);
      assert.deepEqual(keysOf(done.counts), {});
      const table = /<table class="doc-table">[\s\S]*?<\/table>/.exec(view(done.text, { doc: "abcd1234", name: "n.md" }).text)[0];
      assert.equal(table, /<table class="doc-table">[\s\S]*?<\/table>/.exec(source)[0], "read back as it was");
    }
  }

  // ---------- what a review of 2026-12-14 found, each written as it is to be ----------
  // A title of & and <: the front matter's title the big title's words, whatever form a caller gives the title in (gallery read
  // and gallery export pass its h1's HTML, entities and all: Tom &amp; Jerry); its heading as before.
  {
    const raw = "Tom &amp; Jerry &lt;3";
    const amp = page("<p>正文</p>", { title: raw, head: '\n<script type="application/yaml" data-gallery-properties>\ntitle: Tom & Jerry <3\ntags: [a]\n</script>' });
    assert.equal(await written(amp, { title: raw }), "---\ntitle: Tom & Jerry <3\ntags: [a]\n---\n\n正文", "the export's");
    const file = path.join(temporary, "amp.html");
    await fs.writeFile(file, amp);
    const read = await wholeReadings(amp, { place: placeOf(file), targets: {}, root: temporary, title: raw, name: "amp", text: false });
    assert.equal(read.markdown, "---\ntitle: Tom & Jerry <3\ntags: [a]\n---\n\n正文", "gallery read's");
    assert.equal(await written(page("<p>正文</p>", { title: raw }), { title: raw }), `# ${raw}\n\n正文`, "a heading as before: its entities read as the words");
  }
  // A picture of an Obsidian embed (![[p2.png]]): exported, copied or read, a picture of its file (the export carries the file);
  // converted, its source as written (in a folder whose Markdown is no vault's, its file: no reader there knows ![[ ]]).
  {
    const embed = page('<p>嵌入图片：<img src="assets/p2.png" alt="p2.png" data-md-wiki="" data-md-src="![[p2.png]]"></p>\n<figure class="doc-image"><img src="assets/p3.png" alt="p3.png" data-md-src="![[p3.png]]"></figure>');
    const files = [];
    const opened = await openForReading(embed);
    let exported;
    try {
      exported = await reportMarkdown(opened.document, { title: "标题", media: (src) => (files.push(src), `files/${src}`) });
    } finally {
      opened.close();
    }
    assert.equal(exported, "# 标题\n\n嵌入图片：![p2.png](files/assets/p2.png)\n\n![p3.png](files/assets/p3.png)", "the export's");
    assert.deepEqual(files, ["assets/p2.png", "assets/p3.png"], "its files carried");
    assert.equal((await converted(embed, { dialect: { obsidian: true, breaks: false } })).text, "# 标题\n\n嵌入图片：![[p2.png]]\n\n![[p3.png]]\n", "converted in a vault");
    assert.equal((await converted(embed)).text, "# 标题\n\n嵌入图片：![[p2.png]]\n\n![[p3.png]]\n", "in a folder of no known dialect");
    assert.equal((await converted(embed, { dialect: { obsidian: false, breaks: false } })).text, "# 标题\n\n嵌入图片：![p2.png](assets/p2.png)\n\n![p3.png](assets/p3.png)\n", "in a folder that is no vault");
  }
  // S8 of the Obsidian alignment: converted into a vault, a centred picture of a width in Obsidian's words (`![alt|50](p)`, a shape
  // `|200x100`, words that are their size alone), as the vault's page writes it; anywhere else the HTML GitHub reads.
  {
    const sized = page('<figure class="doc-image" style="--doc-span: 0.07"><img src="assets/p.png" alt="替代"><figcaption></figcaption></figure>\n<figure class="doc-image" style="--doc-span: 0.281; --doc-image-ratio: 200 / 100"><img src="assets/p.png" alt="200x100"><figcaption></figcaption></figure>\n<figure class="doc-image" style="--doc-span: 0.281; --doc-image-ratio: 200 / 100"><img src="assets/p.png" alt="图"><figcaption></figcaption></figure>\n<figure class="doc-image doc-image--right" style="--doc-span: 0.5"><img src="assets/p.png" alt="右"><figcaption></figcaption></figure>');
    assert.equal((await converted(sized, { dialect: { obsidian: true, breaks: false } })).text, '# 标题\n\n![替代|50](assets/p.png)\n\n![200x100](assets/p.png)\n\n![图|200x100](assets/p.png)\n\n<p align="right">\n  <img src="assets/p.png" alt="右" width="356">\n</p>\n', "in a vault: Obsidian's words, a side the HTML");
    assert.ok((await converted(sized, { dialect: { obsidian: false, breaks: false } })).text.startsWith('# 标题\n\n<p align="center">\n  <img src="assets/p.png" alt="替代" width="50">'), "no vault: the HTML");
    // A width that is no share (an Agent's `50%`): as the HTML says it, never `|NaN`; one past the whole reading width at most it
    // (S8's check).
    const odd = page('<figure class="doc-image" style="--doc-span: 50%"><img src="assets/p.png" alt="图"><figcaption></figcaption></figure>\n<figure class="doc-image" style="--doc-span: 2"><img src="assets/p.png" alt="宽"><figcaption></figcaption></figure>');
    const oddText = (await converted(odd, { dialect: { obsidian: true, breaks: false } })).text;
    assert.ok(!/NaN|1424/.test(oddText) && oddText.includes("![宽|712](assets/p.png)") && oddText.includes('<img src="assets/p.png" alt="图">'), `odd widths: ${JSON.stringify(oddText)}`);
    // A picture of the document's own HTML (<p align="center">, a figure of its align once read): its HTML in a vault too, which
    // Obsidian shows centred, joined to the HTML right under it as GitHub's is (md-roundtrip's README, 2026-12-18).
    const own = page('<p align="center"><img src="assets/p.png" alt="居中" width="250"></p>\n<h1 align="center">题</h1>');
    const ownText = '# 标题\n\n<p align="center">\n  <img src="assets/p.png" alt="居中" width="250">\n</p>\n<h1 align="center">题</h1>\n';
    assert.equal((await converted(own, { dialect: { obsidian: true, breaks: false } })).text, ownText, "a picture of the document's own HTML in a vault");
    assert.equal((await converted(own, { dialect: { obsidian: false, breaks: false } })).text, ownText, "so no vault");
  }
  // A description the front matter cannot take (one it cannot read, a `description:` of a list or a map): said lost, never
  // dropped unsaid; one it can, written.
  {
    const described = (properties) => page("<p>正文</p>", { head: `\n<script type="application/yaml" data-gallery-properties>\n${properties}\n</script>\n<meta name="description" content="新描述">` });
    for (const properties of ["a: [1, 2\nb: 3", "description: [a, b]", "description:\n  zh: 中文\n  en: English"]) {
      const out = await converted(described(properties));
      assert.ok(!out.text.includes("新描述"), out.text);
      assert.equal(keysOf(out.counts).description, 1, `${properties}: ${JSON.stringify(out.counts)}`);
    }
    const fine = await converted(described("description: 旧描述"));
    assert.match(fine.text, /^---\ndescription: 新描述\n---\n/, fine.text);
    assert.equal(keysOf(fine.counts).description, undefined, JSON.stringify(fine.counts));
  }
  // A comment between blocks, written once where it stands: in a quote (between two lists, two paragraphs), in a footnote, in a
  // list item.
  {
    const commented = async (body, expected) => {
      const out = await converted(page(body));
      assert.equal(out.text, `# 标题\n\n${expected}\n`);
      assert.deepEqual(out.counts, [], JSON.stringify(out.counts));
    };
    await commented("<blockquote><ul><li>甲</li></ul><!-- 引用里的注释 --><ul><li>乙</li></ul></blockquote>", "> - 甲\n>\n> <!-- 引用里的注释 -->\n>\n> - 乙");
    await commented("<blockquote><p>甲</p><!-- 引用里的注释 --><p>乙</p></blockquote>", "> 甲\n>\n> <!-- 引用里的注释 -->\n>\n> 乙");
    await commented(`<p>正文${reference("1", 1)}</p>\n<section class="doc-md-footnotes">${footnote("1", "<p>注</p><ul><li>项</li></ul><!-- 脚注里的注释 --><p>后</p>")}</section>`,
      "正文[^1]\n\n[^1]: 注\n\n    - 项\n\n    <!-- 脚注里的注释 -->\n\n    后");
    await commented("<ul><li>项<!-- 项里的注释 --><p>项里的段落</p></li></ul>", "- 项\n\n    <!-- 项里的注释 -->\n\n    项里的段落");
    await commented("<p>甲</p>\n<!-- 末尾的注释 -->", "甲\n\n<!-- 末尾的注释 -->");
  }
  // A heading in a quote: its level kept (> ## …), its anchor counted (a later heading of its words -1), in all four.
  assert.equal(await blocks('<p><a href="#h">去</a></p><blockquote><p>甲</p><h2>同名</h2></blockquote><h2 data-block-id="h">同名</h2>'), "[去](#同名-1)\n\n> 甲\n>\n> ## 同名\n\n## 同名");
  assert.deepEqual((await converted(page("<blockquote><p>甲</p><h2>引用里的标题</h2></blockquote>"))).counts, []);
  // A picture's title: converted, ![alt](src "title"), in the text, and in an image block with a caption the figure's <img title>
  // (its caption the figure's: 052-md-image, the user's 转换时图注可变成独立段落); exported as before (D17).
  {
    const titled = page('<p>图 <img src="assets/p.png" alt="图" title="图片标题"></p>\n<figure class="doc-image"><img src="assets/p.png" alt="说明" title="题 &quot;引&quot;"><figcaption>说明</figcaption></figure>');
    const out = await converted(titled);
    assert.equal(out.text, '# 标题\n\n图 ![图](assets/p.png "图片标题")\n\n<figure>\n  <img src="assets/p.png" alt="说明" title="题 &quot;引&quot;">\n  <figcaption>说明</figcaption>\n</figure>\n');
    assert.deepEqual(out.counts, [], JSON.stringify(out.counts));
    assert.equal(await written(titled), "# 标题\n\n图 ![图](assets/p.png)\n\n![说明](assets/p.png)\n\n说明", "the export's");
  }
  // A picture with a caption at a side, of a width: the figure in <div align>, its width the <img>'s (052-md-image); a cropped
  // one: the cropped picture, what it was cropped from and the box kept the note's line, nothing said lost.
  {
    const out = await converted(page('<figure class="doc-image doc-image--right" style="--doc-span: 0.5"><img src="assets/p.png" alt="A"><figcaption>说 <strong>明</strong> &amp; 图</figcaption></figure>\n<figure class="doc-image"><img src="assets/c.png" alt="" data-original="assets/p.png" data-crop="10 0 80 100"><figcaption></figcaption></figure>'));
    assert.equal(out.text, '# 标题\n\n<div align="right">\n  <figure>\n    <img src="assets/p.png" alt="A" width="356">\n    <figcaption>说 明 &amp; 图</figcaption>\n  </figure>\n</div>\n\n![](assets/c.png)\n\n<!-- gallery\n{"image":2,"src":"assets/c.png","original":"assets/p.png","crop":"10 0 80 100"}\n-->\n');
    assert.deepEqual(out.counts, [], JSON.stringify(out.counts));
  }
  // An inline element of HTML the page shows as its words (an abbr of a title alone, an anchor of a name, a cite): converted, as written.
  {
    const out = await converted(page('<p><a id="top"></a>按 <abbr title="HyperText">HTML</abbr> 缩写，<a name="锚">锚</a>，见 <cite>书名</cite>，<dfn>词</dfn>。</p>'));
    assert.equal(out.text, '# 标题\n\n<a id="top"></a>按 <abbr title="HyperText">HTML</abbr> 缩写，<a name="锚">锚</a>，见 <cite>书名</cite>，<dfn>词</dfn>。\n');
    assert.deepEqual(out.counts, [], JSON.stringify(out.counts));
    assert.equal(await blocks('<p><a id="top"></a>按 <abbr title="HyperText">HTML</abbr>，<cite>书名</cite></p>'), "按 HTML，书名", "the export's: their words");
    // In a disclosure's title (written as the page holds it): its words, no mark of the conversion's left in it.
    assert.equal((await converted(page(details('按 <abbr title="全称">缩写</abbr>', "<p>里</p>")))).text, "# 标题\n\n<details><summary>按 缩写</summary>\n\n里\n\n</details>\n");
  }
  // Paragraphs and headings of an alignment or an indent (052-md-align): converted, those of one look side by side in one run's
  // <div align="…" style="margin-left: Nem">, an empty line, their Markdown, an empty line, </div> (a comment between two runs, in a
  // list item 4 spaces in, in a quote each its own), nothing said lost but a color; read back by the Markdown page as they were;
  // the export their words.
  {
    const body = '<p class="doc-align-center">居中</p>\n<h2 class="doc-align-center">居中标题</h2>\n<p class="doc-align-right doc-indent-2">右</p>\n<p>平</p>\n<p class="doc-indent-1"><strong>粗</strong> 和 <u>下划</u></p><!-- 注 --><p class="doc-indent-1">又</p>';
    const out = await converted(page(body));
    assert.equal(out.text, '# 标题\n\n<div align="center">\n\n居中\n\n## 居中标题\n\n</div>\n\n<div align="right" style="margin-left: 4em">\n\n右\n\n</div>\n\n平\n\n<div style="margin-left: 2em">\n\n**粗** 和 <u>下划</u>\n\n</div>\n\n<!-- 注 -->\n\n<div style="margin-left: 2em">\n\n又\n\n</div>\n');
    assert.deepEqual(out.counts, [], JSON.stringify(out.counts));
    const read = new JSDOM(view(out.text, { name: "笔记.md" }).text).window.document;
    assert.deepEqual([...read.querySelectorAll("main > :not(header)")].map((each) => `${each.localName}.${each.className}`), ["p.doc-align-center", "h2.doc-align-center", "p.doc-align-right doc-indent-2", "p.", "p.doc-indent-1", "p.doc-indent-1"], "read back: the same looks");
    assert.equal(await blocks(body), "居中\n\n## 居中标题\n\n右\n\n平\n\n**粗** 和 下划\n\n又", "the export's: their words");
    const held = await converted(page('<ul><li>项<p class="doc-align-center">一</p><p class="doc-align-center">二</p></li></ul>\n<blockquote><p class="doc-align-center">引一</p><p class="doc-align-center">引二</p></blockquote>'));
    assert.equal(held.text, '# 标题\n\n- 项\n\n    <div align="center">\n\n    一\n\n    二\n\n    </div>\n\n> <div align="center">\n>\n> 引一\n>\n> </div>\n>\n> <div align="center">\n>\n> 引二\n>\n> </div>\n');
    assert.deepEqual(held.counts, []);
    assert.deepEqual((await converted(page('<p class="doc-text-red doc-align-center">红</p>'))).counts, [["looks", 1]], "a color besides: lost");
    const noted = await converted(page('<p>甲<span class="doc-md-atom" data-md-kind="footnote" data-md-fn="1"><sup>1</sup></span></p><section class="doc-md-footnotes"><div class="doc-md-footnote" data-md-footnote="1"><p class="doc-align-center">注</p><p class="doc-align-center">注二</p></div></section>'));
    assert.equal(noted.text, '# 标题\n\n甲[^1]\n\n[^1]: 注\n\n    <div align="center">\n\n    注二\n\n    </div>\n', "a footnote's first paragraph on its [^1]: line, no run there; the next in one");
    assert.deepEqual(noted.counts, [["looks", 1]], "the first one's alignment: lost");
  }
  // A disclosure's <details> pasted from another program as plain text (no document's rules): a disclosure again, its title's
  // marks read, its blocks under it.
  {
    const specs = fromMarkdown(await blocks(details("折叠 <strong>标题</strong> &amp; 和", "<p>里面</p><ul><li>项</li></ul>")));
    assert.deepEqual(specs.map(({ type, title }) => [type, title]), [["toggle", [["折叠 "], ["标题", [["b"]]], [" & 和"]]]], JSON.stringify(specs));
    assert.deepEqual(specs[0].children.map(({ type, title }) => [type, title]), [["text", [["里面"]]], ["bulleted_list", [["项"]]]], JSON.stringify(specs[0].children));
  }

  // ---------- the first round trip of 0.5.2's notes (4.1 of the plan): exported, then opened as a Markdown page ----------
  // The notes' 评测明细 (6.5), a callout of a type and one of none beside it: written as Markdown (the export's and 转换为's
  // writer), read back by the Markdown page's view (render.mjs) as the blocks they were: the disclosure of that title, its table
  // the page's own (no read-only HTML), its code titled, the conclusion outside it; the two callouts.
  {
    const table = '<div class="doc-table-wrap"><table class="doc-table"><thead><tr><th>模型</th><th>得分</th></tr></thead><tbody><tr><td>A</td><td>0.91</td></tr></tbody></table></div>';
    const code = '<div class="doc-code" data-language="python"><div class="doc-code-title">demo.py</div><pre><code>print("eval")</code></pre></div>';
    const body = `<h2>报告</h2>${details("评测明细", table + code)}<p>结论：A 更好。</p><div class="doc-callout" data-callout="warning"><p>注意分数</p></div><div class="doc-callout"><p>普通提示</p></div>`;
    const md = await blocks(body);
    assert.equal(md, '## 报告\n\n<details><summary>评测明细</summary>\n\n| 模型 | 得分 |\n| --- | --- |\n| A | 0.91 |\n\n```python title="demo.py"\nprint("eval")\n```\n\n</details>\n\n结论：A 更好。\n\n> [!WARNING]\n> 注意分数\n\n> [!callout]\n> 普通提示', md);
    const shown = view(md, { doc: "abcd1234", name: "导出.md" }).text;
    const main = new JSDOM(shown).window.document.querySelector("main");
    const disclosure = main.querySelector(":scope > details.doc-details");
    assert.ok(disclosure, "read back: a disclosure");
    assert.equal(disclosure.querySelector(".doc-details-summary-label").textContent, "评测明细", "its title");
    assert.ok(disclosure.querySelector(".doc-details-content > .doc-table-wrap > table"), "its table the page's own");
    assert.equal(disclosure.querySelector(".doc-details-content > .doc-code > .doc-code-title")?.textContent, "demo.py", "its code titled");
    assert.ok(!main.querySelector(".doc-md-raw"), "no read-only HTML");
    assert.equal(main.querySelector(":scope > h2")?.textContent, "报告", "the heading at its level");
    assert.equal(disclosure.nextElementSibling?.textContent, "结论：A 更好。", "the conclusion after it, outside");
    assert.deepEqual([...main.querySelectorAll(":scope > .doc-callout")].map((node) => [node.getAttribute("data-callout"), node.textContent.trim()]), [["warning", "注意分数"], [null, "普通提示"]], "the two callouts");
    // What any other reader of CommonMark and GFM draws of it (micromark, no extension of Gallery's): the table, the code with
    // its language, the words.
    const plain = micromark(md, { allowDangerousHtml: true, extensions: [gfm()], htmlExtensions: [gfmHtml()] });
    assert.ok(plain.includes("<table>") && plain.includes('<code class="language-python">') && plain.includes("结论：A 更好。") && plain.includes("<details><summary>评测明细</summary>"), plain);
  }

  // ---------- words in brackets and parentheses: never the marks of a formula (0.5.5) ----------
  // `\[x^2\]` alone on a line, and `\[` and `\]` on lines of their own, are formulas to the Markdown page (math-block.mjs): the ] that ends a line is
  // written as it is, but in a link's words.
  for (const [body, expected] of [
    ["<p>[x^2]</p>", "\\[x^2]\n"],
    ["<p>[<br>x^2<br>]</p>", "\\[\\\nx^2\\\n]\n"],
    ["<p>见 [1] 和 (x^2)</p>", "见 \\[1\\] 和 (x^2)\n"],
    ['<p><a href="a.md">[x^2]</a></p>', "[\\[x^2\\]](a.md)\n"],
  ]) {
    const { text: md } = await converted(page(body));
    assert.ok(md.endsWith(`\n${expected}`), `${md} ends ${expected}`);
    assert.equal(new JSDOM(view(md, { doc: "abcd1234", name: "导出.md" }).text).window.document.querySelector("main .doc-math-block, main .doc-math-inline"), null, `${md}: no formula`);
  }

  // ---------- visual blocks (0.5.2): the one code block of language gallery, in both documents ----------
  // A Gallery document's code block of language gallery (what a ChatGPT card pasted into a Gallery document becomes, docs/editor.md
  // "Visual cards of an AI answer", and what a Markdown page's ```gallery fence converts to: md-to-gallery.mjs) written as Markdown
  // is that fence again, its text byte for byte (its title in the info string, a longer fence where the text holds a line of
  // three backticks), nothing said lost; read back by the Markdown page it is a code block of that language, and any other reader
  // draws a code block. A block of language gallery-card, the card as it was pasted, goes the same way.
  {
    const escape = (text) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
    const drawn = '<style>\n  .a { color: var(--doc-text); }\n</style>\n<div class="a">你好 &amp; 再见</div>\n\n<svg viewBox="0 0 10 10"><circle cx="5" cy="5" r="4"/></svg>';
    const titled = '<figure class="doc-figure">\n  <h3>标题</h3>\n  <figcaption>说明</figcaption>\n</figure>';
    const tricky = '<div>\n```\n</div>';
    const card = "<card>\n  <text>一张没转换的卡片</text>\n</card>";
    const block = (language, text, title = "") => `<div class="doc-code${title ? "" : " doc-code--notitle"}" data-language="${language}"><div class="doc-code-title">${title}</div><pre><code>${escape(text)}</code></pre></div>`;
    const body = `<p>前</p>${block("gallery", drawn)}<p>中</p>${block("gallery", titled, "季度概览")}${block("GALLERY", "<b>x</b>")}${block("gallery", tricky)}${block("gallery-card", card)}<p>后</p>`;
    const md = await blocks(body);
    assert.equal(md, `前\n\n\`\`\`gallery\n${drawn}\n\`\`\`\n\n中\n\n\`\`\`gallery title="季度概览"\n${titled}\n\`\`\`\n\n\`\`\`GALLERY\n<b>x</b>\n\`\`\`\n\n\`\`\`\`gallery\n${tricky}\n\`\`\`\`\n\n\`\`\`gallery-card\n${card}\n\`\`\`\n\n后`, md);
    // The conversion's writer too: nothing lost, the same fences.
    const made = await converted(page(body));
    assert.deepEqual(made.counts, [], JSON.stringify(made.counts));
    assert.ok(made.text.includes(`\`\`\`gallery\n${drawn}\n\`\`\`\n`) && made.text.includes(`\`\`\`gallery title="季度概览"\n${titled}\n\`\`\`\n`) && made.text.includes(`\`\`\`\`gallery\n${tricky}\n\`\`\`\`\n`), made.text);
    // Read back by the Markdown page: a code block of that language, its text what it was; another reader draws a code block.
    const main = new JSDOM(view(md, { doc: "abcd1234", name: "导出.md" }).text).window.document.querySelector("main");
    const codes = [...main.querySelectorAll(":scope > .doc-code")];
    assert.deepEqual(codes.map((node) => node.getAttribute("data-language")), ["gallery", "gallery", "GALLERY", "gallery", "gallery-card"]);
    assert.deepEqual(codes.map((node) => node.querySelector("pre code").textContent), [drawn, titled, "<b>x</b>", tricky, card], "each text byte for byte");
    assert.equal(codes[1].querySelector(".doc-code-title").textContent, "季度概览");
    assert.ok(!main.querySelector(".doc-md-raw"), "no read-only HTML");
    const plain = micromark(md, { allowDangerousHtml: true, extensions: [gfm()], htmlExtensions: [gfmHtml()] });
    assert.ok(plain.includes('<code class="language-gallery">') && plain.includes("&lt;style&gt;") && !plain.includes("<style>") && !plain.includes("<svg"), "any other reader draws a code block, none of it alive");
  }

  // ---------- read back ----------
  // The conversion of the page of every kind, read by the Markdown page's parser: what each was. Lost alone its title's old
  // words (旧标题: the front matter's title the big title's now).
  const back = await converted(shared);
  assert.deepEqual(keysOf(back.counts), { properties: 1 }, JSON.stringify(back.counts));
  const tree = parseTree(back.text);
  const all = [];
  const walk = (node) => {
    all.push(node);
    for (const child of node.children ?? []) walk(child);
  };
  walk(tree);
  assert.deepEqual(all.filter((node) => node.type === "footnoteReference").map((node) => node.identifier), ["1"]);
  assert.deepEqual(all.filter((node) => node.type === "footnoteDefinition").map((node) => node.identifier), ["1"]);
  assert.deepEqual(all.filter((node) => node.type === "heading").map((node) => node.depth), [1, 2, 5]);
  assert.deepEqual(all.filter((node) => node.type === "table").map((node) => node.align), [["center"]]);
  assert.deepEqual(all.filter((node) => node.type === "listItem").map((node) => node.checked), [null, false]);
  assert.ok(all.some((node) => node.type === "html" && node.value.startsWith("<details><summary>开</summary>")), "a disclosure's opening");
  assert.ok(all.some((node) => node.type === "link" && node.url === "#小节"), "the link to the heading");
  assert.equal(tree.children[0].type, "yaml", "the front matter first");
  assert.ok(back.text.includes("> [!NOTE]\n> 提示") && back.text.includes("> [!tip] 外\n> 一") && back.text.includes("[[别处]]") && back.text.includes("<script>x()</script>"), back.text);
} finally {
  await fs.rm(temporary, { recursive: true, force: true });
}
console.log("gallery-to-markdown: ok");
