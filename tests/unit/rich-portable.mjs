import "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import { INLINE, MADE, ctrlC, described } from "../fixtures/rich/ctrl-c.mjs";

// 复制为富文本 and Word's portable HTML (src/transfer/rich/; docs/internals.md "Where things live"): a whole document (a
// Gallery document, a Markdown file) and what is selected on its page, read in the conversion worker's job `rich`, as
// HTML of the tags, attributes and styles normalize.mjs lets through, carrying nothing of Gallery's or of this machine's, the
// page's headings, tables, merged cells, lists, pictures and code as they are, Chinese soft line breaks no spaces, links by
// the rule (a web page and mailto: kept, the rest their words); and as readable text, word for word the fixtures'. Ctrl+C
// (src/editor/page/clipboard/own/export.mjs) writes every byte as before: ctrl-c.json was written from the code before the
// rich copy came. (A Markdown page's annotations are kept apart from the document's HTML, none of its blocks': the page
// reading here never sees them.)

const fixture = (name) => fs.readFileSync(new URL(`../fixtures/rich/${name}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const PAGE = fixture("all-blocks.html");
const NOTES = fixture("notes.md");
const NATIVE_ID = /<meta name="gallery:id" content="([^"]+)">/.exec(PAGE)[1];
const GOLDEN = JSON.parse(fixture("ctrl-c.json"));
const MARKDOWN = { text: NOTES, options: { doc: "notes", name: "notes.md", dialect: { wikilinks: true } } };

// ---------- Ctrl+C: byte for byte as before ----------
assert.deepEqual(await ctrlC(PAGE), GOLDEN, "Ctrl+C's text/html and text/plain of the fixture byte for byte as before");

const { richJob } = await import("../../src/transfer/rich/job.mjs");
const { ATTRIBUTES, STYLES, TAGS, keptLink, normalized, htmlOf } = await import("../../src/transfer/rich/normalize.mjs");
const { plainOf } = await import("../../src/transfer/rich/plain.mjs");
const { openReport } = await import("../../src/transfer/dom.mjs");
const { APART } = await import("../../src/editor/components/registry.mjs");

const page = await richJob({ source: PAGE });
const word = await richJob({ source: PAGE, dialect: "word" });
const notes = await richJob({ markdown: MARKDOWN });
const selection = await richJob({ described: { blocks: (await described(PAGE)).blocks } });
const made = await richJob({ described: { blocks: MADE } });
const inline = await Promise.all(INLINE.map((html) => richJob({ described: { html } })));

/** The portable HTML `html` parsed (the document of this process's last page opened). */
const parsed = (html) => {
  const template = globalThis.document.createElement("template");
  template.innerHTML = html;
  return template.content;
};

// ---------- only the whitelist; nothing of Gallery's or of this machine's ----------
const FORBIDDEN = [/data-ge-/, /data-block-id/, /data-doc-/, /gallery:/, /class=/, /contenteditable/i, /<script/i, /\son[a-z]+\s*=/i, /javascript:/i, /127\.0\.0\.1/, /localhost/i, /\/~fp-/, /__gallery/,
  /(?<![0-9a-z])[0-9a-z]{25}[aeimquy4](?![0-9a-z])/, new RegExp(NATIVE_ID), /[A-Za-z]:\\/, /\/Users\//, /\/home\//];
function checkPortable(name, { html, text }, { ids = false } = {}) {
  for (const pattern of FORBIDDEN) {
    assert.doesNotMatch(html, pattern, `${name}: its HTML holds nothing like ${pattern}`);
    assert.doesNotMatch(text, pattern, `${name}: nor its text`);
  }
  for (const element of parsed(html).querySelectorAll("*")) {
    const tag = element.localName;
    assert.ok(TAGS.has(tag), `${name}: <${tag}> is no tag of the whitelist`);
    if (tag === "section") assert.ok(element.querySelector(":scope > ol"), `${name}: a section only for the footnotes`);
    for (const { name: attribute, value } of element.attributes) {
      if (attribute === "style") {
        for (const declaration of value.split(";").filter(Boolean)) assert.match(declaration.split(":")[0], STYLES, `${name}: the style ${declaration} on <${tag}>`);
      } else if (attribute === "id") {
        assert.ok(ids && /^(?:h|fn)-\d+$/.test(value) && /^(?:h[1-6]|li)$/.test(tag), `${name}: an id only in the Word dialect, a heading's or a footnote's (${tag}#${value})`);
      } else assert.ok((ATTRIBUTES[tag] ?? []).includes(attribute), `${name}: ${attribute} on <${tag}>`);
    }
  }
}
for (const [name, result, ids] of [["page", page], ["page (Word)", word, true], ["notes.md", notes], ["the page's blocks selected", selection], ["descriptions", made], ...inline.map((each, index) => [`inline ${index}`, each])]) {
  checkPortable(name, result, { ids });
}

// ---------- the page's headings, tables, merged cells, lists, pictures and code as the page has them ----------
const { document: opened } = await openReport(PAGE);
const flow = (selector) => [...opened.querySelectorAll(`main ${selector}`)].filter((element) => !element.closest(`${APART}, figure.doc-figure`));
const levels = (elements) => elements.reduce((counts, element) => ({ ...counts, [element.localName]: (counts[element.localName] ?? 0) + 1 }), {});
const pageHeadings = levels(flow('[data-ge-unit-kind="heading"]').filter((heading) => !heading.closest("header")));
const depthOf = (root) => Math.max(0, ...[...root.querySelectorAll("li")].map((item) => {
  let depth = 0;
  for (let at = item; at; at = at.parentElement?.closest("ul, ol")) depth++;
  return depth;
}));
const pageCode = opened.querySelector("main .doc-code pre code").textContent;
const shown = parsed(page.html);
assert.deepEqual(levels([...shown.querySelectorAll("h1, h2, h3, h4, h5, h6")]), { ...pageHeadings, h1: 1 }, "the page's headings by level, and the big title an h1");
assert.deepEqual(levels([...parsed(word.html).querySelectorAll("h1, h2, h3, h4, h5, h6")]), pageHeadings, "in the Word dialect no title of its own (its style says it)");
assert.equal(word.title, "富文本样例");
assert.equal(shown.querySelectorAll("table").length, flow("table").length + 1, "each of the page's tables, and the properties' under the title");
for (const span of ["colspan", "rowspan"]) assert.equal(shown.querySelectorAll(`[${span}]`).length, flow(`[${span}]`).length, `each ${span}`);
assert.equal(depthOf(shown), depthOf(opened.querySelector("main")), "lists nested as deep");
assert.equal(shown.querySelectorAll('img[src^="gallery-image:"]').length, flow("img").length, "each picture a picture to come");
assert.equal(shown.querySelectorAll('img[src^="gallery-chart:"]').length, opened.querySelectorAll("main figure.doc-figure").length, "each chart card and drawing one too");
assert.deepEqual(page.refs.filter((ref) => ref.kind === "image").map((ref) => ref.src), ["assets/photo.png", "https://example.com/remote.png"]);
assert.deepEqual(page.refs.filter((ref) => ref.kind === "chart").map(({ index, title, charted }) => ({ index, title, charted })), [{ index: 0, title: "工时图表", charted: true }, { index: 1, title: "自己画的图", charted: false }]);
assert.match(page.refs[0].html, /<table><thead><tr><th>名称<\/th><th>工时<\/th><\/tr><\/thead>/, "a chart's data stand for it where no picture of it can be taken");
assert.equal(shown.querySelector("pre code").textContent, pageCode, "code byte for byte: its spaces, tabs and empty line");
assert.equal(parsed(notes.html).querySelector("pre code").textContent, 'function hi() {\n\treturn "  两个空格";\n}');
assert.equal(shown.querySelectorAll("li[data-task]").length, 2, "a to-do's box");
assert.equal(shown.querySelectorAll("[data-latex]").length, 2, "an inline formula and a formula block, their TeX");
assert.equal(parsed(notes.html).querySelectorAll("[data-latex]").length, 2);

// ---------- Chinese soft line breaks none; other line breaks a space ----------
const HAN_SPACE = /[\p{sc=Han}] [\p{sc=Han}]/u;
const paragraph = (root, words) => [...root.querySelectorAll("p")].find((each) => each.textContent.includes(words))?.textContent ?? "";
assert.equal(paragraph(shown, "软换行"), "中文里的软换行不该变成空格，中文标点前后也一样， English words keep one space.");
assert.equal(paragraph(parsed(notes.html), "写到一半"), "这是一段中文，写到一半换了一行，复制出去不该多出空格。 English lines keep a space.");
assert.equal(paragraph(parsed(notes.html), "引用里"), "引用里也有中文的软换行。");
for (const [root, words] of [[shown, "软换行"], [parsed(notes.html), "写到一半"], [parsed(notes.html), "引用里"], [parsed(selection.html), "软换行"]]) {
  assert.doesNotMatch(paragraph(root, words), HAN_SPACE, `no space between two characters of Chinese where the file breaks a line (${words})`);
}
assert.match(paragraph(shown, "不换行空格"), /^零宽空格和\u00a0不换行空格。$/, "a zero-width space none, a non-breaking space as it is");

// ---------- links ----------
const hrefs = (html) => [...parsed(html).querySelectorAll("a[href]")].map((link) => link.getAttribute("href"));
assert.deepEqual(hrefs(page.html), ["https://example.com/doc?a=1&b=2", "mailto:hello@example.com", "https://example.com/embed", "https://example.com/article"], "a web page and mailto: kept");
for (const words of ["另一篇文档", "上一层的笔记", "本机服务", "本机网页", "本机文件", "文件地址", "脚本链接", "页内标题"]) assert.ok(page.text.includes(words) && paragraph(shown, words).includes(words), `the words of a link that is none now (${words})`);
assert.ok(paragraph(shown, "打开详情卡片看更多"), "a link that opens a detail card its words");
assert.deepEqual(hrefs(word.html).filter((href) => href.startsWith("#")), ["#h-1", "#fn-1"], "in the Word dialect a link to a heading and a footnote's reference kept");
assert.equal(parsed(word.html).querySelector("#h-1")?.textContent, "引言");
assert.ok(parsed(word.html).querySelector("li#fn-1"));
assert.deepEqual(hrefs(notes.html), ["https://example.com/page"], "an Obsidian link to another note its words");
assert.ok(notes.text.includes("另一篇笔记"));
assert.equal(keptLink("https://Example.com/a b"), "https://example.com/a%20b");
for (const href of ["http://localhost:8080/", "http://app.localhost/", "http://127.0.0.2/x", "http://[::1]/", "http://0.0.0.0/", "https://user:secret@example.com/", "https://example.com/~fp-abc/x", "https://example.com/__gallery/x", "file:///home/x", "javascript:alert(1)", " java\tscript:alert(1)", "//example.com/x", "other.html", "#top", "data:text/html,x"]) {
  assert.equal(keptLink(href), null, `no link: ${href}`);
}
for (const href of ["https://example.com/", "HTTP://example.org/a?b=1", "mailto:a@example.com"]) assert.equal(keptLink(href), href, `a link: ${href}`);

// ---------- the parts of a page that are its own ----------
assert.match(page.html, /^<h1>富文本样例<\/h1><table><tbody><tr><th>status<\/th><td>草稿<\/td><\/tr><tr><th>tags<\/th><td>样例、富文本<\/td><\/tr>/, "the title, then the properties a table under it");
assert.match(page.html, /<blockquote><p><strong>Warning<\/strong><\/p><p>GitHub 提示的内容。<\/p><\/blockquote>/, "a GitHub alert its label a line in bold first");
assert.match(page.html, /<p><strong>详情卡片的标题<\/strong><\/p><p>详情卡片里的一段。<\/p>$/, "a detail card after all the blocks, open");
assert.match(page.html, /<sup>\[1\]<\/sup>。<\/p><section><ol><li><p>脚注的内容。<\/p><\/li><\/ol><\/section>/, "a footnote's reference [1], the footnotes a list (no link in the clipboard's dialect)");
assert.match(page.html, /<p><strong>第一页<\/strong><\/p><p>第一页的内容。<\/p><p><strong>第二页<\/strong><\/p>/, "a tab's name a line in bold before its blocks");
assert.match(page.html, /<p style="text-align:center">居中的一段。<\/p><p style="font-size:0\.875em">小字/, "an alignment and small text as styles");
assert.match(page.html, /<span style="color:#[0-9a-f]{6}">红字<\/span><span style="background-color:#[0-9a-f]{6}">黄底<\/span>/, "colors as the light theme's");
assert.match(notes.html, /^<h1>方案笔记<\/h1><table><tbody><tr><th>status<\/th><td>进行中<\/td><\/tr><tr><th>tags<\/th><td>方案、富文本<\/td><\/tr><\/tbody><\/table><p>/, "a Markdown file's heading that is its title the h1, its front matter the table");
assert.match(notes.html, /<th style="text-align:right[^"]*"><strong>数量<\/strong><\/th>/, "a GFM table's alignment");
assert.equal(notes.refs.length, 0);

// ---------- what is selected: through the descriptions, the same rules ----------
assert.match(made.html, /<ul><li data-task="done">做了<\/li><li data-task="open">没做<\/li><\/ul>/, "a to-do's box data-task, not [x]");
assert.match(made.html, /<div data-latex="\\frac\{1\}\{2\}">\$\$\\frac\{1\}\{2\}\$\$<\/div>/, "a formula block data-latex");
assert.match(made.html, /<p><strong>a\.py<\/strong><\/p><pre><code>def f\(\):\n\treturn 1\n\n {2}# 两个空格<\/code><\/pre>/, "a code block's title and its words as they are");
assert.match(made.html, /<ol start="3"><li>三<\/li><li>四<\/li><\/ol>/, "a list from its first number");
assert.match(made.html, /<blockquote><p><strong>Note<\/strong><\/p><p>提示的话<\/p><\/blockquote>/);
assert.match(made.html, /<p><strong>折叠<\/strong><\/p><p>里面<\/p>/, "a disclosure open: its title a line in bold");
assert.match(made.html, /<blockquote><p><strong>提示<\/strong><\/p><p>Obsidian<\/p><\/blockquote>/, "an Obsidian callout a quote (ob-callout-shell), its title a line in bold first in it");
assert.doesNotMatch(made.html, /<details|<summary|<section/);
assert.match(selection.html, /<img src="gallery-image:0" alt="示例图片">/, "a card copied as itself read as the page reads it");
assert.match(selection.html, /<table><thead><tr><th>名称<\/th><th>工时<\/th><\/tr><\/thead>/, "a chart card no picture is asked of: its data");
assert.equal(paragraph(parsed(selection.html), "零宽"), paragraph(shown, "零宽").replace(/\u00a0/g, " "), "the same words (a description's non-breaking space is the editor's: a space)");
const words = await richJob({ described: { blocks: [{ type: "words", words: ["指标甲", "42"], pictures: ["assets/chart.png"] }, { type: "nothing-of-ours", html: "<script>x</script>" }, "no block"] } });
assert.equal(words.html, '<p>指标甲 · 42</p><p><img src="gallery-image:0" alt=""></p>', "a whole block's words, and its pictures; a block of no type none");
assert.equal(inline[2].html, '公式<span data-latex="a+b">$a+b$</span>和<span style="color:#50946e">绿</span>', "text selected in one block: inline, no paragraph");
assert.equal(inline[1].html, '<a href="https://example.com/x">网页</a>和页内');
assert.equal(inline[3].text, "一行\n两行 空格");
// A Markdown file's HTML comments (S4: a vault's page shows them faint) are written nowhere, in a vault and out of one, as GitHub's
// page and Obsidian's reading view show none; a vault's [^nope] its label, as there.
const COMMENTS = "前 <!-- 行内 --> 后\n\n<!-- 一段 -->\n\n<!-- c --> after\n\n未定义[^nope]。\n";
for (const obsidian of [false, true]) {
  const read = await richJob({ markdown: { text: COMMENTS, options: { doc: "abcd1234", name: "n.md", dialect: { obsidian, wikilinks: obsidian, breaks: obsidian } } }, dialect: "word" });
  assert.equal(read.html, `<p>前 后</p><p>after</p><p>未定义${obsidian ? "nope" : "[^nope]"}。</p>`, `comments in ${obsidian ? "a vault" : "GitHub's way"}: none written`);
}

// ---------- normalize.mjs's rules on markup of its own ----------
const tidy = (html, options) => {
  const { root, refs } = normalized(html, options);
  return { html: htmlOf(root), text: plainOf(root, { refs }), refs };
};
assert.equal(tidy('<p onclick="x()" style="color:red;background-image:url(x);position:fixed">a<script>x</script><iframe src="https://example.com"></iframe><b>b</b><i>i</i><del>d</del><kbd>k</kbd><mark>m</mark><font>f</font></p>').html,
  '<p style="color:red">a<strong>b</strong><em>i</em><s>d</s><code>k</code><span style="background-color:#f8eab6">m</span>f</p>');
assert.equal(tidy("<p>中\n文 和 中 文\n<strong>字</strong>\nab\ncd\u200b，</p><pre>  中\n文  </pre>").html, "<p>中文 和 中 文<strong>字</strong> ab cd，</p><pre>  中\n文  </pre>");
assert.equal(tidy("<article><h5>五</h5><details><summary>标题</summary><p>里</p></details><dl><dt>词</dt><dd>义</dd></dl></article>").html, "<div><h5>五</h5><div><p><strong>标题</strong></p><p>里</p></div><div><p><strong>词</strong></p><p>义</p></div></div>");
const pictured = tidy('<p><img src="assets/a%20b.png" alt="甲" width="300" height="x" onerror="y"><img src="javascript:x"></p>');
assert.equal(pictured.html, '<p><img src="gallery-image:0" alt="甲" width="300"></p>');
assert.deepEqual(pictured.refs, [{ kind: "image", src: "assets/a%20b.png", alt: "甲", name: "a b.png" }]);
assert.equal(pictured.text, "[图片：甲]");
assert.equal(tidy('<table><caption>表名</caption><tr><td colspan="1" rowspan="2">a</td><td colspan="x">b</td></tr></table>').html, "<p>表名</p><table><tbody><tr><td rowspan=\"2\">a</td><td>b</td></tr></tbody></table>");
assert.equal(tidy('<p><a href="#h-1">去</a><sup><a href="#fn-2">2</a></sup></p><h2 id="h-1">标</h2><ol><li id="fn-2">注</li></ol>').html, "<p>去<sup>[2]</sup></p><h2>标</h2><ol><li>注</li></ol>", "the clipboard's dialect: no place within the page");
assert.equal(tidy('<p><a href="#h-1">去</a><a href="#h-9">无</a></p><h2 id="h-1">标</h2>', { dialect: "word" }).html, '<p><a href="#h-1">去</a>无</p><h2 id="h-1">标</h2>', "the Word dialect: a place the page has");
assert.equal(tidy('<ul><li data-task="done">a</li><li data-task="maybe">b</li></ul><ol start="x"><li>c</li></ol>').html, '<ul><li data-task="done">a</li><li>b</li></ul><ol><li>c</li></ol>');
assert.equal(tidy('<ol start="9"><li data-task="open">a<ul><li>b</li></ul></li></ol><blockquote><p>q</p></blockquote><table><tr><td colspan="2">x</td></tr><tr><td>y</td><td>z</td></tr></table><hr><p><a href="https://example.com">https://example.com</a> 和 <a href="mailto:a@example.com">信</a></p>').text,
  "9. ☐ a\n  • b\n\n> q\n\nx\t\ny\tz\n\n———\n\nhttps://example.com 和 信（a@example.com）");
// A link that is none now whose words are its address (an embed of this computer's with no caption, a bookmark of no title, a path
// written as its words): its name, never the address; words of its own as they are.
assert.equal(tidy('<p><a href="http://127.0.0.1:8080/~fp-a1b2c3/doc.html?token=s3cr3t">http://127.0.0.1:8080/~fp-a1b2c3/doc.html?token=s3cr3t</a></p>').html, "<p>doc.html</p>");
assert.equal(tidy('<p><a href="http://localhost:5173/dashboard">http://localhost:5173/dashboard</a></p>').text, "dashboard");
assert.equal(tidy('<p><a href="http://localhost:3000/">http://localhost:3000/</a> 和 <a href="http://127.0.0.1:8080/~fp-a1b2c3">http://127.0.0.1:8080/~fp-a1b2c3</a> 和 <a href="http://localhost:3000">localhost:3000</a></p>').html, "<p>网页 和 网页 和 网页</p>", "none of a name: what it is");
assert.equal(tidy('<p><a href="http://localhost:3000/">http://localhost:3000/</a></p>', { lang: "en" }).html, "<p>Web page</p>");
assert.equal(tidy('<p><a href="file:///C:/Users/me/page.html">C:\\Users\\me\\page.html</a>、<a href="file:///C:/Users/me/">file:///C:/Users/me/</a>、<a href="\\\\server\\share\\a.txt">\\\\server\\share\\a.txt</a></p>').html, "<p>page.html、链接、a.txt</p>");
assert.equal(tidy('<p><a href="http://127.0.0.1:8080/x">http://127.0.0.1:8080/~fp-a1b2c3/y.html</a></p>').html, "<p>x</p>", "words that are another address of this computer's");
assert.equal(tidy('<p><a href="other.html">另一篇</a>、<a href="http://127.0.0.1:8080/x">本机</a>、<a href="https://example.com/a">https://example.com/a</a>、<a href="#top">#top</a></p>').html, '<p>另一篇、本机、<a href="https://example.com/a">https://example.com/a</a>、#top</p>', "words of its own as they are");
{
  // An embed and a bookmark of this computer's with no words of their own, in a whole page, in both dialects.
  const local = PAGE.replace("</main>", '<figure class="doc-embed"><iframe src="http://127.0.0.1:8080/~fp-a1b2c3/shown.html?token=s3cr3t"></iframe><figcaption></figcaption></figure><figure class="doc-bookmark"><a class="doc-bookmark-card" href="http://localhost:5173/board"><span class="doc-bookmark-text"><span class="doc-bookmark-title"></span><span class="doc-bookmark-url"><span class="doc-bookmark-href">http://localhost:5173/board</span></span></span></a></figure></main>');
  for (const dialect of ["clipboard", "word"]) {
    const read = await richJob({ source: local, dialect });
    checkPortable(`a page with an embed of this computer's (${dialect})`, read, { ids: dialect === "word" });
    assert.doesNotMatch(`${read.html}\n${read.text}`, /s3cr3t|token=|:8080|:5173/, `${dialect}: no address of this computer's`);
    assert.ok(paragraph(parsed(read.html), "shown.html") === "shown.html" && read.text.includes("shown.html"), `${dialect}: the embed by its page's name`);
    assert.ok(paragraph(parsed(read.html), "board") === "board", `${dialect}: the bookmark by its page's name`);
  }
}

// ---------- the text: word for word the fixtures' ----------
assert.equal(page.text, fixture("all-blocks.txt").replace(/\n$/, ""), "the page's text");
assert.equal(notes.text, fixture("notes.txt").replace(/\n$/, ""), "the Markdown file's text");
assert.doesNotMatch(page.text, /\*\*|\|---|^#+ /m, "no Markdown in it");

// ---------- in the conversion worker, with its time ----------
const { richConverted, RICH_LIMIT } = await import("../../src/transfer/jobs.mjs");
assert.equal(RICH_LIMIT, 60_000);
const worked = await richConverted({ source: PAGE });
assert.equal(worked.html, page.html, "the worker's job writes the same");
assert.equal(worked.text, page.text);
const placed = await richConverted({ described: { blocks: MADE } });
assert.equal(placed.html, made.html);

// ---------- and Ctrl+C still as before, the rich copy's modules loaded ----------
assert.deepEqual(await ctrlC(PAGE), GOLDEN, "Ctrl+C byte for byte as before, after the rich copy ran");

console.log(`Checked 复制为富文本's portable HTML: a page of every block, a Markdown file and selections, whitelisted (${TAGS.size} tags), nothing of Gallery's or this machine's, headings, tables, merged cells, lists, pictures and code as the page has them, Chinese soft breaks none, links by the rule, the text word for word, the worker's job; Ctrl+C byte for byte as before.`);
