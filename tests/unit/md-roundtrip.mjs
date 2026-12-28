import "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { makePlace } from "../../src/core/documents/place.mjs";
import { childElements } from "../../src/editor/page/core.mjs";
import { convertInWorker, markdownWords, roundtripCheck, roundtripLimit, roundtripTime, ROUNDTRIP_LIMIT, ROUNDTRIP_TIME } from "../../src/transfer/convert/documents.mjs";
import { exactPieces, markdownReading, missingPieces, readingDiffs, roundtripDiffs } from "../../src/transfer/convert/markdown-roundtrip.mjs";
import { wikiTargetsOf } from "../../src/transfer/convert/wiki-pictures.mjs";
import { markdownLosses, markdownText, nodesOf, openForReading } from "../../src/transfer/read-view.mjs";

// The round trip's gate (T5's L6a; docs/folders.md "Converting", "The round trip"): every file of tests/fixtures/markdown-lossless,
// in a folder of GitHub's and in an Obsidian vault, converted into a Gallery document (转换为 › Gallery 文档, the worker's job
// with its third check) and that written back into Markdown (转换为 › Markdown), holds to three things: (1) the conversion says
// nothing lost (no exception: what it still says, a footnote defined twice, a front matter it cannot carry, a document past
// 2 MB, has no file in the corpus and is tested in md-to-gallery.mjs); (2) the two Markdown files read the same as the
// conversion reads Markdown (src/transfer/convert/markdown-roundtrip.mjs: the view's blocks and words, its block ids aside);
// (3) the pieces the plan keeps byte for byte (its 3.1, "一字不差": the front matter, a vault's callout lines, a task's box and
// words, h5 and h6, links to a heading, a file or an address that runs nothing, comments, HTML kept read only, mermaid, TeX,
// a vault's wikilinks, embeds, ==highlights== and %%comments%%; what is kept as words, as its words) are in the Markdown
// written back. Besides: what the writing back loses is nothing either; each problem the gate found, an assertion of its
// own (a Gallery paragraph, span or table of the file's own HTML, a cell's line break, a to-do's box, a # amid words, the
// pages of thousands of blocks); the conversion's third check, its limit and what it says.

const here = path.dirname(fileURLToPath(import.meta.url));
const FIXTURES = path.join(here, "..", "fixtures", "markdown-lossless");
const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "gallery-md-roundtrip-"));
const GITHUB = { obsidian: false, wikilinks: false, breaks: false };
const VAULT = { obsidian: true, wikilinks: true, breaks: false };
const keysOf = (counts) => Object.fromEntries(counts);
// What writing a file of the corpus back into Markdown still says it loses, and why (the three checks hold for it all the same).
const BACK_SAYS = {
  // A formula the page cannot draw ($\frac{1}{$): written back as it was, and read back the same; the writer's own check reads
  // the Markdown without the page's formula rule and finds its words otherwise (one misread, the dialog's caution).
  "features/13-math.md": [["misread", 1]],
};
const placeOf = (file) => makePlace({ fileId: "aaaaaaaaaaaaaaaaaaaaaaaaaa", folderId: "bbbbbbbbbbbbbbbbbbbbbbbbbb", sourcePath: file, baseDir: path.dirname(file), resourceRoot: path.dirname(file), locationRevision: "0" });

const all = [];
const walk = async (at) => {
  for (const entry of await fs.readdir(at, { withFileTypes: true })) {
    const full = path.join(at, entry.name);
    if (entry.isDirectory()) await walk(full);
    else all.push(full);
  }
};
await walk(FIXTURES);
const files = all.filter((file) => file.endsWith(".md")).sort();

/** Markdown file `file` (its text `md`) there and back in a folder of `dialect` (`root` the vault's): { made, back }. */
async function there(md, file, dialect, root = path.dirname(file)) {
  const stem = path.basename(file).replace(/\.md$/, "");
  const wikiTargets = dialect.wikilinks ? await wikiTargetsOf(md, file, (name) => all.find((each) => each.startsWith(root) && path.basename(each) === name) ?? null) : {};
  const made = await convertInWorker({ from: "markdown", to: "gallery-html", source: md, file, stem, root, dialect, wikiTargets });
  const html = path.join(path.dirname(file), `${stem}.html`);
  const back = await convertInWorker({ from: "gallery-html", to: "markdown", source: made.text, file: html, stem, place: placeOf(html), targets: {}, root, dialect });
  return { made, back };
}

// A Gallery page of `body` (its title 标题), and what 转换为 › Markdown, gallery read --format markdown and its losses write of it.
const ID = "11111111-2222-4333-8444-555555555555";
const page = (body) => `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="gallery:format" content="1">
<meta name="gallery:id" content="${ID}">
<title>标题</title>
</head>
<body>
<main class="doc-page" data-doc-id="${ID}">
<header class="doc-header"><h1 class="doc-title" data-md-title="heading">标题</h1></header>
${body}
</main>
</body>
</html>
`;
async function converted(body, dialect = GITHUB) {
  const file = path.join(temporary, "笔记.html");
  const out = await convertInWorker({ from: "gallery-html", to: "markdown", source: page(body), file, stem: "笔记", place: placeOf(file), targets: {}, root: temporary, dialect });
  return { text: out.text.replace(/^# 标题\n\n/, ""), counts: keysOf(out.counts) };
}
async function exported(body) {
  const opened = await openForReading(page(body));
  try {
    const text = (await markdownText(opened, { title: "标题" })).replace(/^# 标题\n\n/, "");
    return { text, losses: markdownLosses(nodesOf(opened).all) };
  } finally {
    opened.close();
  }
}

try {
  // ---------- the corpus: (1) nothing said lost, (2) read the same, (3) the pieces byte for byte ----------
  assert.ok(files.length >= 30, `the corpus (${files.length} files)`);
  let pieces = 0;
  for (const file of files) {
    const md = await fs.readFile(file, "utf8");
    const relative = path.relative(FIXTURES, file).split(path.sep).join("/");
    const inVault = relative.startsWith("Obsidian 库/");
    for (const dialect of inVault ? [VAULT] : [GITHUB, VAULT]) {
      const where = `${relative} (${dialect.obsidian ? "a vault" : "GitHub"})`;
      const { made, back } = await there(md, file, dialect, inVault ? path.join(FIXTURES, "Obsidian 库") : path.dirname(file));
      assert.deepEqual(made.counts, [], `${where}: (1) nothing said lost (${JSON.stringify(made.counts)})`);
      assert.equal(made.checks.roundtrip, 0, `${where}: the conversion's own third check`);
      const name = path.basename(file);
      const diffs = roundtripDiffs(md, back.text, { name, dialect });
      assert.deepEqual(diffs, [], `${where}: (2) read the same\n${JSON.stringify(diffs, null, 1)}\n${back.text}`);
      const kept = exactPieces(md, { dialect, gallery: made.text });
      pieces += kept.length;
      assert.deepEqual(missingPieces(md, back.text, { dialect, gallery: made.text }), [], `${where}: (3) byte for byte\n${back.text}`);
      assert.deepEqual(back.counts, BACK_SAYS[relative] ?? [], `${where}: written back with nothing said lost (${JSON.stringify(back.counts)})\n${back.text}`);
    }
  }
  assert.ok(pieces >= 80, `the pieces compared byte for byte (${pieces})`);

  // The pieces each kind of 3.1's "一字不差" names, found in the corpus (the gate compares them).
  {
    const md = await fs.readFile(path.join(FIXTURES, "Obsidian 库", "标注.md"), "utf8");
    const whats = new Set(exactPieces(md, { dialect: VAULT }).map((each) => each.what));
    for (const what of ["front", "callout", "vault"]) assert.ok(whats.has(what), `标注.md: ${what}`);
    const github = await fs.readFile(path.join(FIXTURES, "GitHub 风格.md"), "utf8");
    const githubWhats = new Set(exactPieces(github, { dialect: GITHUB }).map((each) => each.what));
    for (const what of ["front", "task", "heading", "anchor", "comment"]) assert.ok(githubWhats.has(what), `GitHub 风格.md: ${what}`);
    const kinds = new Set();
    for (const file of files) for (const each of exactPieces(await fs.readFile(file, "utf8"), { dialect: VAULT })) kinds.add(each.what);
    for (const what of ["mermaid", "formula", "file-link", "words", "shortcode", "comment", "source"]) assert.ok(kinds.has(what) || what === "source", `the corpus: ${what}`);
    // What the corpus has no file for, there and back the same way: a link of a scheme that runs (B18), kept as its source.
    const file = path.join(FIXTURES, "features", "额外.md");
    for (const md of ["# 额外\n\n点 [这里](javascript:alert(1)) 和 [那里](vbscript:x)。\n", "# 额外\n\n##### 五级\n\n[去五级](#五级) 和 [文件](assets/p.png)。\n"]) {
      for (const dialect of [GITHUB, VAULT]) {
        const { made, back } = await there(md, file, dialect);
        const where = `${JSON.stringify(md)} (${dialect.obsidian ? "a vault" : "GitHub"})`;
        assert.deepEqual([made.counts, made.checks.roundtrip], [[], 0], where);
        assert.deepEqual(roundtripDiffs(md, back.text, { name: "额外.md", dialect }), [], `${where}\n${back.text}`);
        assert.ok(exactPieces(md, { dialect }).length >= 2, where);
        assert.deepEqual(missingPieces(md, back.text, { dialect, gallery: made.text }), [], `${where}\n${back.text}`);
      }
    }
    assert.deepEqual(exactPieces("[这里](javascript:alert(1))\n").map((each) => each.what), ["unsafe-link"]);
  }

  // ---------- the comparison itself: what it tells apart, what it does not ----------
  {
    const same = "# 标题\n\n* 一\n* 二\n\n设置型\n---\n\n一行\n接着\n\n| a |\n|:-|\n| b |\n";
    const normalized = "# 标题\n\n- 一\n- 二\n\n## 设置型\n\n一行 接着\n\n| a |\n| :--- |\n| b |\n";
    assert.deepEqual(roundtripDiffs(same, normalized), [], "the D group of the plan reads the same");
    const diffs = roundtripDiffs("# 标题\n\n> 引用\n\n- [ ] 待办\n", "# 标题\n\n引用\n\n- 待办\n");
    assert.deepEqual(diffs.map((each) => each.what), ["block", "block"], "a quote made a paragraph, a task an item");
    assert.deepEqual(readingDiffs(markdownReading("正文[^a]\n\n[^a]: 一\n"), markdownReading("正文[^a]\n\n[^a]: 二\n")).map((each) => each.what), ["footnote"]);
    assert.deepEqual(roundtripDiffs("---\ntitle: 甲\n---\n\n字\n", "---\ntitle:  甲\n---\n\n字\n").map((each) => each.what), ["front"], "the front matter byte for byte");
    assert.deepEqual(missingPieces("- [ ] 做\n\n##### 五\n\n[去](#五)\n", "- [ ]  做\n\n##### 五\n\n[去](#五)\n"), [{ what: "task", piece: "[ ] 做" }]);
    assert.deepEqual(missingPieces("[TOC]\n", "\\[TOC\\]\n"), [], "kept as words: its escapes aside");
    assert.deepEqual(missingPieces("> [!NOTE]\n> 字\n", "> [!note]\n> 字\n", { dialect: VAULT }), [], "a callout's type in either case");
    assert.deepEqual(roundtripDiffs('??? note "标题"\n    正文\n', "<details>\n<summary>标题</summary>\n\n正文\n\n</details>\n"), [], "a fold in either spelling: the name an empty title would show is none of it");
  }

  // ---------- what the gate found: each written as an assertion that failed first ----------
  {
    // A paragraph of the file's own HTML (<p style>, whose attributes Markdown has no way to write; the review of L5 found it
    // written as its words, nothing said): 转换为 › Markdown writes it as it is, as a <div style> is; the export and a copy its
    // words, its look said lost.
    const own = '<p style="color: blue">带样式的段落</p>';
    const out = await converted(own);
    assert.equal(out.text.trim(), own);
    assert.deepEqual(out.counts, {});
    const words = await exported(own);
    assert.equal(words.text.trim(), "带样式的段落");
    assert.deepEqual(words.losses, ["颜色、对齐或缩进 1 处"]);
    // One holding what only Gallery writes (a footnote's reference): its Markdown, its look said lost; one of Gallery's own
    // classes and block id alone (a look of the page's) as before.
    const marked = await converted('<p id="x" data-block-id="b1">甲<span class="doc-md-atom" data-md-kind="footnote" data-md-fn="1"><sup>1</sup></span></p><section class="doc-md-footnotes"><div class="doc-md-footnote" data-md-footnote="1"><p>注</p></div></section>');
    assert.equal(marked.text.trim(), "甲[^1]\n\n[^1]: 注");
    assert.deepEqual(marked.counts, { looks: 1 });
    // A paragraph of an alignment (052-md-align): in a run's <div align>, nothing said lost; one of a color besides, its color lost.
    assert.deepEqual(await converted('<p class="doc-align-center" data-block-id="b2">居中</p>'), { text: '<div align="center">\n\n居中\n\n</div>\n', counts: {} });
    assert.deepEqual(await converted('<p class="doc-text-red doc-align-center" data-block-id="b2">居中</p>'), { text: '<div align="center">\n\n居中\n\n</div>\n', counts: { looks: 1 } });
    // A span of a style alone (the page shows it in the nearest color of the kit's): its tags as written, not its words.
    assert.deepEqual(await converted('<p>有 <span style="color:red">红字</span> 的段落</p>'), { text: '有 <span style="color:red">红字</span> 的段落\n', counts: {} });
    // A table of the file's own HTML whose first row is no header (Markdown's table has one): as written; one with a header
    // row Markdown's table.
    const bare = "<table><tr><td>HTML 表格</td><td>第二格</td></tr></table>";
    assert.deepEqual(await converted(bare), { text: `${bare}\n`, counts: {} });
    assert.deepEqual(await converted("<table><thead><tr><th>甲</th><th>乙</th></tr></thead><tbody><tr><td>1</td><td>2</td></tr></tbody></table>"), { text: "| 甲 | 乙 |\n| --- | --- |\n| 1 | 2 |\n", counts: {} });
    // A line break in a cell: <br> (GitHub and Obsidian show one there); the export a space, as before.
    const cell = "<table><thead><tr><th>甲</th></tr></thead><tbody><tr><td>一<br>二</td></tr></tbody></table>";
    assert.deepEqual(await converted(cell), { text: "| 甲 |\n| --- |\n| 一<br>二 |\n", counts: {} });
    assert.equal((await exported(cell)).text.trim(), "| 甲 |\n| --- |\n| 一 二 |");
    // A to-do list's box and its words one space apart, as GFM writes it (and the Markdown it came from); the export as before.
    const todo = '<ul class="doc-todo"><li>没做</li><li data-checked="">做了</li></ul>';
    assert.equal((await converted(todo)).text, "- [ ] 没做\n- [x] 做了\n");
    assert.equal((await exported(todo)).text.trim(), "- [ ]  没做\n- [x]  做了");
    // A # amid words (an Obsidian tag, {#id}) as it is; one at a line's start, and an ATX heading's closing run, escaped.
    assert.equal(markdownWords("带标签 #项目 和 {#custom-id}"), "带标签 #项目 和 {#custom-id}");
    assert.equal(markdownWords("# 不是标题"), "\\# 不是标题");
    assert.equal(markdownWords("问题 #"), "问题 \\#");
    assert.equal(markdownWords("C# 和 #1"), "C# 和 #1");
    assert.equal(markdownWords("==重点== 和 a == b"), "\\==重点\\== 和 a == b", "words that would read as a highlight");
    const tags = await converted("<p>带标签 #项目 的一行</p><h2>第 2 节 #</h2>", VAULT);
    assert.equal(tags.text, "带标签 #项目 的一行\n\n## 第 2 节 \\#\n");
    // A box of thousands of blocks: its elements found by their siblings (jsdom counted a spread collection again at each step).
    const many = Array.from({ length: 3000 }, (_, at) => `<p>第 ${at} 段</p>`).join("\n");
    const started = performance.now();
    const long = await converted(many);
    const took = performance.now() - started;
    assert.equal(long.text.split("\n\n").length, 3000);
    assert.ok(took < 15_000, `3,000 paragraphs written in ${Math.round(took)} ms (27 s before)`);
    const box = (await openForReading(page("<ul><li>一</li><li>二</li><li>三</li></ul>"))).document.querySelector("main ul");
    assert.deepEqual(childElements(box), [...box.children]);
  }

  // ---------- what the READMEs found (tests/probes/md-roundtrip-corpus.mjs): each there and back as the corpus is ----------
  {
    const file = path.join(FIXTURES, "features", "说明.md");
    const readmes = {
      // One HTML block of several elements (a picture's paragraph, a heading and a paragraph of an align): as it stood, no
      // empty line put between them; a <br> of its own.
      "one HTML block": '<p align="center">\n  <img width="250" src="https://example.org/logo.png">\n</p>\n<h1 align="center"> Yargs </h1>\n<p align="center">\n  <b >A library</b>\n</p>\n\n<br>\n\n![ci](https://example.org/badge.svg)\n',
      // A linked picture of HTML alone in its paragraph; one of a width, its HTML over three lines.
      "a linked picture": '<a href="https://example.org/e#linear"><img src="https://example.org/linear.png" alt="linear"></a>\n',
      "a linked picture of a width": '<a href="https://example.org/open-source">\n<img width=200 src="https://example.org/bs.svg" alt="BrowserStack" />\n</a>\n',
      // An anchor of a name and an address, a source link of a title, line breaks of HTML.
      "anchors amid words": '<a name="rgb" href="#rgb">#</a> d3.<b>rgb</b>(<i>r</i>) [<>](https://example.org/src/rgb.js "Source")<br>\n<a href="#rgb">#</a> d3.<b>rgb</b>(<i>specifier</i>)<br>\n',
      // A definition list of HTML blocks (an empty line ends one): each as it stood; an entity in it as written.
      "a definition list": '<dl>\n<dt id="user-content-yaml">\n  <code><strong><a href="#user-content-yaml">yaml</a></strong>() →&nbsp;<a href="https://example.org/ref">LanguageSupport</a></code></dt>\n\n<dd><p>Language support for YAML.</p>\n</dd>\n<dt id="b">\n  <code>b</code></dt>\n\n<dd><p>Two.</p>\n</dd>\n</dl>\n',
      // Code with a space at its end beside bold code, a hard break: the space either way.
      "code beside bold": "* `static `**`newName`**`() → string`\\\n  Generate a new name.\n* **`getRules`**`() → string`\n",
      // A hard break before an anchor of no address (nothing to see after the break but it).
      "a break before an anchor": '**Kind**: Exported class  \n<a name="new_x"></a>\n\nNext.\n',
      // A list of HTML; an inline picture of a width and an align amid words; a picture of an empty alt.
      "a list of HTML": "<ul>\n    <li>DISCONNECTED : 1</li>\n    <li>PRECEDING : 2</li>\n</ul>\n",
      "an inline picture": '前 <img src="https://example.org/i.png" width="20" align="top"> 后 ![](https://example.org/j.png) 字\n',
    };
    for (const [what, md] of Object.entries(readmes)) {
      for (const dialect of [GITHUB, VAULT]) {
        const where = `${what} (${dialect.obsidian ? "a vault" : "GitHub"})`;
        const { made, back } = await there(`# 说明\n\n${md}`, file, dialect);
        assert.deepEqual([made.counts, made.checks.roundtrip], [[], 0], `${where}\n${back.text}`);
        assert.deepEqual(roundtripDiffs(`# 说明\n\n${md}`, back.text, { name: "说明.md", dialect }), [], `${where}\n${back.text}`);
        assert.deepEqual(missingPieces(`# 说明\n\n${md}`, back.text, { dialect, gallery: made.text }), [], `${where}\n${back.text}`);
        assert.deepEqual(back.counts, [], `${where}\n${back.text}`);
      }
    }
    // What a reader shows alike reads the same: HTML and its Markdown, bold and italics either way round, a picture's alt
    // missing or empty; what it shows otherwise does not.
    assert.deepEqual(roundtripDiffs("<b>粗</b> 字\n", "**粗** 字\n"), []);
    assert.deepEqual(roundtripDiffs("<ul>\n<li>一</li>\n</ul>\n", "- 一\n"), []);
    assert.deepEqual(roundtripDiffs("***斜粗***\n", "_**斜粗**_\n"), []);
    assert.deepEqual(roundtripDiffs('<img src="a.png">\n', '<img src="a.png" alt="">\n'), []);
    assert.equal(roundtripDiffs("<p>一</p>\n", "二\n").length, 1);
    assert.equal(roundtripDiffs("<b>粗</b> 字\n", "粗 字\n").length, 1);
    // A picture's attributes written as its tags: never an on* one (a picture of that alone Markdown's, as before).
    const live = await converted('<p>前 <img src="assets/p.png" width="20" onerror="alert(1)"> 后</p><div class="bad"><img src="assets/p.png" onerror="alert(1)" alt=""></div>');
    assert.ok(!/onerror/.test(live.text), live.text);
    assert.ok(live.text.startsWith('前 <img src="assets/p.png" alt="" width="20"> 后\n'), live.text);
    assert.ok(live.text.includes("![](assets/p.png)"), live.text);
    // A heading of the file's own HTML (<h2 align>): 转换为 › Markdown writes it as it is; the export its words, its look said lost.
    const heading = '<h2 align="center">居中</h2>';
    assert.deepEqual(await converted(heading), { text: `${heading}\n`, counts: {} });
    assert.deepEqual(await exported(heading), { text: "## 居中", losses: ["颜色、对齐或缩进 1 处"] });
  }

  // ---------- the conversion's third check ----------
  {
    // Written back and read the same: nothing; a writing back that reads otherwise: each difference said as the structure's
    // (结构有出入, the second check's words).
    const md = "# 题\n\n> 引用\n\n- [ ] 待办\n";
    const file = path.join(temporary, "题.md");
    const made = await convertInWorker({ from: "markdown", to: "gallery-html", source: md, file, stem: "题", root: temporary, dialect: GITHUB });
    assert.deepEqual([made.counts, made.checks.roundtrip], [[], 0]);
    const check = await roundtripCheck(md, made.text, { file, stem: "题", root: temporary, dialect: GITHUB });
    assert.deepEqual(check.diffs, []);
    assert.equal(check.written, "# 题\n\n> 引用\n\n- [ ] 待办\n");
    const broken = await roundtripCheck(md, made.text.replace(/<blockquote>([\s\S]*?)<\/blockquote>/, "$1"), { file, stem: "题", root: temporary, dialect: GITHUB });
    assert.equal(broken.diffs.length, 1, JSON.stringify(broken.diffs));
    // Past its limits (the Markdown's bytes; the conversion's own time): not made (null), the conversion as before.
    assert.deepEqual([roundtripLimit(), roundtripTime()], [ROUNDTRIP_LIMIT, ROUNDTRIP_TIME]);
    for (const [name, value] of [["GALLERY_ROUNDTRIP_LIMIT", "10"], ["GALLERY_ROUNDTRIP_TIME", "0"]]) {
      process.env[name] = value;
      try {
        assert.equal(name.endsWith("LIMIT") ? roundtripLimit() : roundtripTime(), Number(value));
        const past = await convertInWorker({ from: "markdown", to: "gallery-html", source: md, file, stem: "题", root: temporary, dialect: GITHUB });
        assert.deepEqual([past.counts, past.checks.roundtrip], [[], null], name);
      } finally {
        delete process.env[name];
      }
    }
  }

  console.log(`md-roundtrip: ${files.length} files there and back (${pieces} pieces byte for byte), the problems found, the third check`);
} finally {
  await fs.rm(temporary, { recursive: true, force: true });
}
