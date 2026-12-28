import "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { makePlace } from "../../src/core/documents/place.mjs";
import { CONVERSIONS, EXTENSION_OF, conversionTargets, converts, renamePlan, sameFormatByName, spellingsOf, targetExtensions, typedName } from "../../src/shared/conversions.mjs";
import { inLanguage, told } from "../../src/shared/i18n/index.mjs";
import { CONVERTERS, convertDocument, converterOf } from "../../src/transfer/convert/index.mjs";
import { convertInWorker, galleryOut, markdownInCounts, markdownToGallery } from "../../src/transfer/convert/documents.mjs";
import { LOSS_KEYS, lossWords } from "../../src/transfer/convert/losses.mjs";
import { textLossCounts, textParagraphs, textToGallery } from "../../src/transfer/convert/text.mjs";

// 转换为 › (MF-18a; docs/folders.md "Converting"): the table of directions (src/shared/conversions.mjs) and each one's converter
// (src/transfer/convert/), run in this process (the worker's job, convertInWorker, called as the worker calls it): what each
// writes, what it says it loses, and that what it calls lossless comes back as it was (Markdown and plain text byte for byte; a
// plain text through a Gallery document and back too).

const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "gallery-convert-"));
const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a4c40000000049454e44ae426082", "hex");
const keysOf = (counts) => Object.fromEntries(counts);
const english = (losses) => inLanguage("en", () => losses.map(told));
const chinese = (losses) => inLanguage("zh", () => losses.map(told));
// What runs in the worker, run here.
const here = (type, payload) => {
  assert.equal(type, "convert");
  return convertInWorker(payload);
};
const placeOf = (file, id = "aaaaaaaaaaaaaaaaaaaaaaaaaa") => makePlace({ fileId: id, folderId: "bbbbbbbbbbbbbbbbbbbbbbbbbb", sourcePath: file, baseDir: path.dirname(file), resourceRoot: path.dirname(file), locationRevision: "0" });
const gallery = (title, body, head = "") => `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="gallery:format" content="1">
<meta name="gallery:id" content="11111111-2222-4333-8444-555555555555">${head}
<title>${title}</title>
</head>
<body>
<main class="doc-page" data-doc-id="11111111-2222-4333-8444-555555555555">
<header class="doc-header"><h1 class="doc-title">${title}</h1></header>
${body}
</main>
</body>
</html>
`;
const folder = path.join(temporary, "f");
await fs.mkdir(path.join(folder, "assets"), { recursive: true });
await fs.writeFile(path.join(folder, "assets", "p.png"), PNG);
const convert = async (from, to, text, name) => {
  const file = path.join(folder, name);
  await fs.writeFile(file, text);
  const stem = name.replace(/\.[^.]+$/, "");
  return convertDocument({ from, to, text, file, stem, place: placeOf(file), root: folder, run: here });
};

try {
  // ---------- the table ----------
  assert.deepEqual(CONVERSIONS.map(({ from, to }) => `${from}>${to}`).filter((key) => key !== "xlsx>csv").sort(), Object.keys(CONVERTERS).sort(), "a converter for each direction of the table, none besides (a workbook's: the workbooks' own worker)");
  assert.deepEqual(conversionTargets("gallery-html"), ["markdown", "text"]);
  assert.deepEqual(conversionTargets("markdown"), ["gallery-html", "text"]);
  assert.deepEqual(conversionTargets("text"), ["gallery-html", "markdown"]);
  // MF-18b: a data file into the other, a configuration file into the other, a file never out of its group (tests/unit/convert-formats.mjs)
  assert.deepEqual(conversionTargets("csv"), ["xlsx", "jsonl"]); // (a workbook and a CSV: tests/unit/convert-sheets.mjs)
  assert.deepEqual(conversionTargets("xlsx"), ["csv"]);
  assert.deepEqual(conversionTargets("jsonl"), ["csv"]);
  assert.deepEqual(conversionTargets("json"), ["yaml"]);
  assert.deepEqual(conversionTargets("yaml"), ["json"]);
  assert.deepEqual(conversionTargets("web-html"), []);
  for (const row of CONVERSIONS) assert.ok(CONVERSIONS.filter((other) => other.group === row.group).every((other) => [other.from, other.to].every((format) => CONVERSIONS.some((r) => r.group === row.group && r.from === format))), `${row.group}: each format of a group converts`);
  assert.equal(converts("markdown", "markdown"), false);
  assert.equal(converterOf("web-html", "markdown"), null);
  for (const row of CONVERSIONS) assert.ok(EXTENSION_OF[row.to], `${row.to} has the extension its converted files get`);

  // ---------- the words of a loss ----------
  {
    const words = lossWords([["breaks", 2], ["icon", 1], ["columns", 1], ["columns", 2], ["nothing-known", 4]]);
    assert.deepEqual(chinese(words), ["页面图标", "分栏 3 个（并排的写成先后）", "换行 2 处（Markdown 里写不出来：会和下一行连成一行，或分成两段）", "其他 4 处"], "in the table's order, a key twice added up, an unknown one 其他");
    assert.ok(english(words).every((line) => !/[一-鿿]/.test(line)), `each in English too: ${english(words).join(" | ")}`);
    // A callout of no type in an Obsidian vault (0.5.2: `[!callout]`, which Obsidian draws as a note); out of a vault none.
    assert.equal(english(lossWords([["callout-vault", 1]]))[0], "1 callout (shown as a Callout in Obsidian)");
    assert.equal(english(lossWords([["callout-vault", 2]]))[0], "2 callouts (shown as a Callout in Obsidian)");
    assert.deepEqual(chinese(lossWords([["callout-vault", 2]])), ["提示块 2 个（Obsidian 里显示成 Callout）"]);
    // md-highlight: a highlight block's icon of no emoji, and one in an Obsidian vault (its callout there).
    assert.deepEqual(chinese(lossWords([["highlight-vault", 2], ["highlight-icon", 1]])), ["高亮块的图标 1 个（Markdown 只能写表情）", "高亮块 2 个（Obsidian 库里写成提示块）"]);
    assert.deepEqual(english(lossWords([["highlight-icon", 1], ["highlight-vault", 2]])), ["1 highlight block icon (Markdown keeps only an emoji)", "2 highlight blocks (a callout in an Obsidian vault)"]);
    // Every key's words, in both languages.
    for (const key of LOSS_KEYS) {
      const [one] = lossWords([[key, 2]]);
      assert.ok(told(one) && !/[一-鿿]/.test(english([one])[0]), `${key}: words in English`);
    }
  }

  // ---------- Markdown and plain text: the bytes as they are ----------
  for (const [from, to, name] of [["markdown", "text", "笔记.md"], ["text", "markdown", "笔记.txt"]]) {
    const text = "﻿# 标题\r\n\r\n  缩进的 *字*  \r\n";
    const done = await convert(from, to, text, name);
    assert.equal(done.same, true, `${from} into ${to}: the file's own bytes`);
    assert.equal(done.text, null);
    assert.equal(done.lossless, true, "lossless, whatever it holds");
    assert.deepEqual(done.losses, []);
  }

  // ---------- plain text into a Gallery document, and back ----------
  {
    const text = "第一段\n第二行 <b>不是标签</b> & 符号\n\n第二段\n";
    assert.deepEqual(textParagraphs(text), [["第一段", "第二行 <b>不是标签</b> & 符号"], ["第二段"]]);
    assert.deepEqual(textLossCounts(text), [], "lines between blank lines, a line break at the end: nothing lost");
    const done = await convert("text", "gallery-html", text, "会议纪要.txt");
    assert.equal(done.lossless, true);
    assert.match(done.text, /<meta name="gallery:format" content="1">/, "a Gallery document");
    const native = /<meta name="gallery:id" content="([^"]+)">/.exec(done.text)?.[1];
    assert.ok(native && done.text.includes(`data-doc-id="${native}"`), "a Native ID of its own, on main too");
    assert.match(done.text, /<h1 class="doc-title">会议纪要<\/h1>/, "titled by the file's name");
    assert.ok(done.text.includes("<p>第一段<br>第二行 &lt;b&gt;不是标签&lt;/b&gt; &amp; 符号</p>") && done.text.includes("<p>第二段</p>"), "its paragraphs, each line break a <br>, its characters as written");
    assert.ok(!done.text.includes("gallery-draft") && !/<p><\/p>/.test(done.text), "no draft's hint, no empty paragraph");
    // Back: the same text, byte for byte (the title, the file's name, left out).
    const back = await convert("gallery-html", "text", done.text, "会议纪要.html");
    assert.equal(back.text, text, "plain text through a Gallery document comes back as it was");
    assert.equal(back.lossless, true, "a page of plain paragraphs is plain text");
    // As Markdown, the same page: its title a # heading.
    const markdown = await convert("gallery-html", "markdown", done.text, "会议纪要.html");
    assert.equal(markdown.text, "# 会议纪要\n\n第一段\\\n第二行 \\<b>不是标签\\</b> & 符号\n\n第二段\n", "a # title, its paragraphs: a <br> a hard break, a < escaped");
    assert.deepEqual(markdown.counts, [], "a paragraph's <br> is a hard break in Markdown: nothing lost");
    assert.equal(markdown.lossless, true);
  }
  {
    const text = "\n  缩进\n行尾空格  \n中间  两个\t制表\n\n\n\n下一段\n   \n最后\n\n";
    assert.deepEqual(keysOf(textLossCounts(text)), { spaces: 5, blank: 3 }, "leading, trailing, a run and a tab, a blank line of spaces; a blank line first, three blank lines, two at the end");
    const done = await convert("text", "gallery-html", text, "空白.txt");
    assert.equal(done.lossless, false);
    assert.deepEqual(chinese(done.losses), ["行首、行尾和连续的空格或制表符 5 处（Gallery 文档里只显示一个空格）", "多余的空行 3 处"]);
    const empty = await convert("text", "gallery-html", "", "空.txt");
    assert.ok(empty.lossless && /<p><\/p>/.test(empty.text), "an empty text: one empty paragraph to write in");
    assert.equal((await convert("gallery-html", "text", empty.text, "空.html")).text, "", "and back, empty");
  }
  {
    // An English text: an English page.
    const done = await textToGallery("Hello\n", { title: "Notes" });
    assert.match(done, /<html lang="en"/);
  }

  // ---------- a Gallery document into plain text ----------
  {
    const source = gallery("周报", "<p>第一段。</p>\n<p>第二段  两个空格。</p>");
    const done = await convert("gallery-html", "text", source, "周报.html");
    assert.equal(done.text, "第一段。\n\n第二段 两个空格。\n", "its title the file's name: left out; a run of spaces one, as the page shows it");
    assert.equal(done.lossless, true);
    const titled = await convert("gallery-html", "text", source, "report-2.html");
    assert.equal(titled.text, "周报\n\n第一段。\n\n第二段 两个空格。\n", "a title that is not the file's name: its first line");
    const rich = gallery("周报", `<div class="doc-icon">📊</div>
<h2>标题</h2>
<p>有 <strong>加粗</strong>、<a href="https://example.com">链接</a> 和 <code>代码</code>。</p>
<ul><li>一</li><li>二<ul><li>二点一</li></ul></li></ul>
<table><tr><th>a</th></tr><tr><td>1</td></tr></table>
<pre><code>x = 1</code></pre>
<blockquote><p>引用</p></blockquote>
<hr>
<figure class="doc-image"><img src="assets/p.png" alt="图"></figure>
<aside class="doc-callout"><p>提示</p></aside>
<p class="doc-text-red">红字</p>`, `\n<meta name="description" content="说明">\n<meta name="gallery:look" content="font=serif">`);
    const lossy = await convert("gallery-html", "text", rich, "周报.html");
    assert.equal(lossy.lossless, false);
    const keys = keysOf(lossy.counts);
    for (const [key, n] of Object.entries({ headings: 1, lists: 1, tables: 1, codes: 1, quotes: 1, rules: 1, images: 1, links: 1, formats: 2, blocks: 1, looks: 1, description: 1, look: 1 })) assert.equal(keys[key], n, `${key}: ${JSON.stringify(keys)}`);
    assert.ok(lossy.text.includes("加粗") && lossy.text.includes("二点一"), "the words all there");
  }

  // ---------- a Gallery document into Markdown ----------
  {
    const plain = await convert("gallery-html", "markdown", gallery("周报", "<p>第一段。</p>\n<h2>小节</h2>\n<ul><li>一</li><li>二</li></ul>\n<p><strong>粗</strong>和<a href=\"https://example.com\">链接</a></p>\n<figure class=\"doc-image\"><img src=\"assets/p.png\" alt=\"图\"></figure>"), "周报.html");
    assert.equal(plain.lossless, true, `what Markdown writes as it is: lossless (${JSON.stringify(plain.counts)})`);
    assert.ok(plain.text.startsWith("# 周报\n\n第一段。\n"), "its title a # heading");
    assert.ok(plain.text.includes("![图](assets/p.png)"), "a picture by the path it had: the converted file is beside it");
    assert.ok(plain.text.endsWith("\n") && !plain.text.endsWith("\n\n"), "one line break at its end");
    const rich = await convert("gallery-html", "markdown", gallery("周报", `<div class="doc-icon">📊</div>
<p>H<sub>2</sub>O 一行<br>二行</p>
<h2>标题一行<br>二行</h2>
<table><tr><th>列</th></tr><tr><td>格一<br>格二</td></tr></table>
<aside class="doc-callout"><p>提示</p></aside>
<p class="doc-text-red">红字</p>`, `\n<meta name="description" content="说明">`), "周报.html");
    const keys = keysOf(rich.counts);
    // Its sub and its description written (as HTML, in the front matter: tests/unit/gallery-to-markdown.mjs), not lost; a cell's
    // line break a <br> in its row (GitHub and Obsidian show one there: tests/unit/md-roundtrip.mjs), not lost either.
    assert.deepEqual({ scripts: keys.scripts, breaks: keys.breaks, cells: keys["cell-breaks"], callout: keys.callout, looks: keys.looks, icon: keys.icon, description: keys.description }, { scripts: undefined, breaks: 1, cells: undefined, callout: undefined, looks: 1, icon: 1, description: undefined }, `a heading's <br> is lost, a paragraph's and a cell's are not; the callout none (0.5.2: \`[!callout]\`): ${JSON.stringify(keys)}`);
    assert.ok(rich.text.includes("> [!callout]\n> 提示"), rich.text);
    assert.ok(rich.text.includes("| 格一<br>格二 |"), rich.text);
    assert.ok(rich.text.startsWith("---\ndescription: 说明\n---\n\n# 周报\n") && rich.text.includes("H<sub>2</sub>O"), rich.text);
    assert.equal(rich.lossless, false);
  }
  {
    // A Gallery document's properties (the script in its head, which is no page code): its plain text does not write them, so
    // each one its property table shows is a loss, said before the original goes to the trash (one said lossless is converted
    // unasked). A title saying the big title is no loss (the big title is written); one saying another is. Its Markdown writes
    // them as they are, its front matter (src/transfer/markdown.mjs frontMatterLines): lost there only what that cannot hold.
    const props = (lines, type = "application/yaml") => `\n<script type="${type}" data-gallery-properties>\n${lines}\n</script>`;
    const source = gallery("周报", "<p>一段。</p>", props("title: 周报\nstatus: 进行中\nowner: 张三"));
    for (const to of ["text"]) {
      const out = await convert("gallery-html", to, source, "周报.html");
      assert.equal(out.lossless, false, `${to}: its properties lost, said (${JSON.stringify(out.counts)})`);
      assert.deepEqual(keysOf(out.counts), { properties: 2 }, `${to}: two besides the title, never page code: ${JSON.stringify(out.counts)}`);
      assert.deepEqual(chinese(out.losses), ["属性 2 项"]);
      assert.deepEqual(english(out.losses), ["2 properties"]);
      assert.ok(!out.text.includes("进行中"), `${to}: not written (were it written, it would be no loss)`);
    }
    const front = await convert("gallery-html", "markdown", source, "周报.html");
    assert.ok(front.lossless, `markdown: its front matter (${JSON.stringify(front.counts)})`);
    assert.equal(front.text, "---\ntitle: 周报\nstatus: 进行中\nowner: 张三\n---\n\n一段。\n", "the title the front matter's, no heading");
    const retitled = await convert("gallery-html", "markdown", gallery("周报", "<p>一段。</p>", props("title: 月报\nstatus: 进行中")), "周报.html");
    assert.deepEqual(keysOf(retitled.counts), { properties: 1 }, `markdown: a title saying another, the big title's now: ${JSON.stringify(retitled.counts)}`);
    assert.ok(retitled.text.startsWith("---\ntitle: 周报\nstatus: 进行中\n---\n"), retitled.text);
    const titledOnly = gallery("周报", "<p>一段。</p>", props("title: 周报"));
    for (const to of ["text", "markdown"]) assert.equal((await convert("gallery-html", to, titledOnly, "周报.html")).lossless, true, `${to}: a title saying the big title alone, lossless`);
    const elsewhere = await convert("gallery-html", "text", gallery("周报", "<p>一段。</p>", props("title: 月报")), "周报.html");
    assert.deepEqual(keysOf(elsewhere.counts), { properties: 1 }, `a title saying another: lost (${JSON.stringify(elsewhere.counts)})`);
    const toml = await convert("gallery-html", "text", gallery("周报", "<p>一段。</p>", props('status = "进行中"', "application/toml")), "周报.html");
    assert.deepEqual(keysOf(toml.counts), { properties: 1 }, `TOML too: ${JSON.stringify(toml.counts)}`);
    const tomlFront = await convert("gallery-html", "markdown", gallery("周报", "<p>一段。</p>", props('status = "进行中"', "application/toml")), "周报.html");
    assert.ok(tomlFront.lossless && tomlFront.text.startsWith('+++\nstatus = "进行中"\n+++\n\n# 周报\n'), `TOML's fences: ${tomlFront.text}`);
    // What the table shows whole (YAML that does not read): one.
    const unread = await convert("gallery-html", "text", gallery("周报", "<p>一段。</p>", props("status: [进行中\nowner: 张三")), "周报.html");
    assert.deepEqual(keysOf(unread.counts), { properties: 1 }, `unread: ${JSON.stringify(unread.counts)}`);
    const unreadFront = await convert("gallery-html", "markdown", gallery("周报", "<p>一段。</p>", props("status: [进行中\nowner: 张三")), "周报.html");
    assert.ok(unreadFront.lossless && unreadFront.text.startsWith("---\nstatus: [进行中\nowner: 张三\n---\n"), `unread, as written: ${unreadFront.text}`);
    // A second script (Gallery reads the first alone): one more.
    const two = await convert("gallery-html", "text", gallery("周报", "<p>一段。</p>", props("status: 进行中") + props("owner: 张三")), "周报.html");
    assert.deepEqual(keysOf(two.counts), { properties: 2 }, `two scripts: ${JSON.stringify(two.counts)}`);
    const twoFront = await convert("gallery-html", "markdown", gallery("周报", "<p>一段。</p>", props("status: 进行中") + props("owner: 张三")), "周报.html");
    assert.deepEqual(keysOf(twoFront.counts), { properties: 1 }, `markdown: the second script's: ${JSON.stringify(twoFront.counts)}`);
    // An empty script holds nothing to lose.
    assert.equal((await convert("gallery-html", "text", gallery("周报", "<p>一段。</p>", props("").replace("\n\n", "\n")), "周报.html")).lossless, true, "an empty one, lossless");
  }
  {
    // A <br> of a paragraph, a list item and a quote: a hard break (a backslash at the line's end), none at a block's end;
    // Gallery → Markdown → Gallery the same breaks (the main session's call: lossless, no dialog; the shared writer untouched).
    const source = gallery("换行", "<p>一行<br>二行<br>三行</p>\n<p>末尾<br></p>\n<ul><li>项一<br>项二</li></ul>\n<blockquote><p>引一<br>引二</p></blockquote>\n<p><strong>粗</strong>一<br>二<em>斜</em></p>");
    const out = await convert("gallery-html", "markdown", source, "换行.html");
    assert.equal(out.lossless, true, JSON.stringify(out.counts));
    assert.equal(out.text, "# 换行\n\n一行\\\n二行\\\n三行\n\n末尾\n\n- 项一\\\n    项二\n\n> 引一\\\n> 引二\n\n**粗**一\\\n二*斜*\n", JSON.stringify(out.text));
    const back = await convert("markdown", "gallery-html", out.text, "换行.md");
    assert.equal(back.lossless, true, JSON.stringify(back.counts));
    for (const html of ["<p>一行<br>二行<br>三行</p>", "<p>末尾</p>", "<li>项一<br>项二</li>", "<p>引一<br>引二</p>", "<p><strong>粗</strong>一<br>二<em>斜</em></p>"]) assert.ok(back.text.includes(html), `${html} back: ${/<\/header>([\s\S]*)<\/main>/.exec(back.text)?.[1]}`);
    // The plain text of each, the same.
    assert.equal((await convert("gallery-html", "text", back.text, "换行.html")).text, (await convert("gallery-html", "text", source, "换行.html")).text);
    // What a hard break cannot be: an empty line in a paragraph (two <br> in a row), one inside bold: said.
    const not = await convert("gallery-html", "markdown", gallery("换行", "<p>一行<br><br>三行</p>\n<p><strong>粗一<br>粗二</strong></p>"), "换行.html");
    assert.deepEqual(keysOf(not.counts), { breaks: 3 }, JSON.stringify(not.counts));
  }
  {
    // Words that read as Markdown's syntax: escaped, so that what the page shows as words Markdown shows as words (lossless,
    // no dialog), and back in a Gallery document the same words.
    const lines = ["a *not italic* and _this_ but snake_case", "# not a heading", "1. not a list", "- not an item", "+ nor this", "> not a quote", "<b>not bold</b> <script>alert(1)</script>", "[not a link](https://example.com) ![nor](x.png)", "`not code` ```", "&amp; &#169; a\\b \\* $5 and $6 ~~not struck~~", "---", "=== C# #tag", "[ ] not a task"];
    const source = gallery("字面", lines.map((line) => `<p>${line.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")}</p>`).join("\n"));
    const out = await convert("gallery-html", "markdown", source, "字面.html");
    assert.equal(out.lossless, true, `${JSON.stringify(out.counts)}\n${out.text}`);
    assert.ok(!/(?<!\\)<(?:script|b)>/.test(out.text) && out.text.includes("\\<script>"), `no tag of HTML in the Markdown where the page has words: ${out.text}`);
    const back = await convert("markdown", "gallery-html", out.text, "字面.md");
    assert.equal(back.lossless, true, JSON.stringify(back.counts));
    assert.ok(!/<script|<b>|<img |<strong>|<em>|<code>|<s>|<h2|<li|<blockquote/.test(/<\/header>([\s\S]*)<\/main>/.exec(back.text)[1]), `the words as words: ${/<\/header>([\s\S]*)<\/main>/.exec(back.text)[1]}`);
    assert.equal((await convert("gallery-html", "text", back.text, "字面.html")).text, (await convert("gallery-html", "text", source, "字面.html")).text, "the same words");
    // An inline code holding a backtick: fenced with two (the export's writer since the inline-code review of 2026-12-14), read
    // back as it was.
    const tick = await convert("gallery-html", "markdown", gallery("代码", "<p>用 <code>a`b</code> 写</p>"), "代码.html");
    assert.ok(tick.lossless && tick.text.includes("用 ``a`b`` 写"), `${JSON.stringify(tick.counts)}\n${tick.text}`);
    // What the writer cannot write so: italics a Chinese quotation mark keeps CommonMark from closing, read back otherwise: said.
    const quoted = await convert("gallery-html", "markdown", gallery("斜体", "<p><em>“斜”</em>字</p>"), "斜体.html");
    assert.deepEqual(keysOf(quoted.counts), { misread: 1 }, quoted.text);
    assert.equal(english(quoted.losses)[0], "1 passage Markdown would read differently");
  }

  // ---------- Markdown into a Gallery document ----------
  {
    const md = "# 笔记\n\n第一段 **粗**。\n\n- [x] 做完\n- [ ] 没做\n\n![图](assets/p.png)\n";
    const done = await convert("markdown", "gallery-html", md, "笔记.md");
    assert.equal(done.lossless, true, `plain Markdown: lossless (${JSON.stringify(done.counts)})`);
    assert.match(done.text, /<h1 class="doc-title" data-md-title="heading">笔记<\/h1>/, "its # heading the title, marked as one");
    assert.match(done.text, /<meta name="gallery:format" content="1">/);
    assert.ok(/<meta name="gallery:id" content="[0-9a-f-]{36}">/.test(done.text), "a Native ID");
    assert.ok(done.text.includes('src="assets/p.png"'), `its picture where it is, never copied: ${/<img[^>]*>/.exec(done.text)?.[0]}`);
    assert.deepEqual(done.copies, []);
    assert.deepEqual((await fs.readdir(path.join(folder, "assets"))).sort(), ["p.png"], "nothing added to assets/");
    const rich = "---\ntitle: 笔记\ntags: [a]\nauthor: 我\n---\n\n# 笔记\n\n<span style=\"color:red\">红</span> <u>下划线</u>\n\n<!-- 注释 -->\n\n| a | b |\n|:--|--:|\n| 1 | 2 |\n\n> 一\n> > 二\n\n[[另一篇]] 和 ==高亮==\n\n[链接](另一篇.md) [跳](#小节)\n";
    // Since L4 of T5 (the Markdown page's view): what the import lost is carried (tests/unit/md-to-gallery.mjs holds each kind).
    const carried = await convert("markdown", "gallery-html", rich, "富.md");
    assert.equal(carried.lossless, true, JSON.stringify(carried.counts));
    for (const part of ['<script type="application/yaml" data-gallery-properties>', '<span style="color:red">红</span>', "<!-- 注释 -->", 'class="doc-align-left"', "<blockquote>\n<p>一</p>\n<blockquote>", '<a href="另一篇.md">链接</a>']) assert.ok(carried.text.includes(part), `${part}: ${carried.text}`);
    // The import's counts, still those of the import (a file past the view's time is converted its way).
    const lossy = await convertInWorker({ from: "markdown", to: "gallery-html", source: rich, file: path.join(folder, "富.md"), stem: "富", legacy: true, scratch: await fs.mkdtemp(path.join(temporary, "scratch-")) });
    const keys = keysOf(lossy.counts);
    for (const [key, n] of Object.entries({ front: 2, html: 1, comments: 1, align: 1, nested: 1, obsidian: 2, "file-links": 1, anchors: 1 })) assert.equal(keys[key], n, `${key}: ${JSON.stringify(keys)}`);
    assert.deepEqual(markdownInCounts("<u>下划线</u> H<sub>2</sub>O a<br>b\n"), [], "the tags Gallery has: nothing lost");
  }
  {
    // A code block of indented lines: the import reads it as a paragraph (said), and under a # heading made the title it is
    // gone with it (each piece of the Markdown's words looked for in the page: said too). A fenced one, a GitHub alert and a
    // heading's {#id} lose nothing.
    // (Since L4 of T5, read as CommonMark reads it: a code block, lossless; the import's way below.)
    const indented = await convert("markdown", "gallery-html", "说明\n\n    let a = 1;\n", "缩进.md");
    assert.equal(indented.lossless, true, JSON.stringify(indented.counts));
    // Its title row hidden: a block of no title, as the Markdown page shows it (0.5.2's notes 6.4), written back the same.
    assert.ok(indented.text.includes('<div class="doc-code doc-code--notitle"><div class="doc-code-title"></div><pre><code>let a = 1;</code></pre></div>'), indented.text);
    await fs.writeFile(path.join(folder, "缩进二.md"), "# 标题\n\n\tlet a = 1;\n");
    const under = await convertInWorker({ from: "markdown", to: "gallery-html", source: "# 标题\n\n\tlet a = 1;\n", file: path.join(folder, "缩进二.md"), stem: "缩进二", legacy: true, scratch: await fs.mkdtemp(path.join(temporary, "scratch-")) });
    assert.deepEqual(keysOf(under.counts), { indented: 1, dropped: 1 }, JSON.stringify(under.counts));
    assert.deepEqual(chinese(lossWords(under.counts)), ["缩进写成的代码块 1 个（成为普通段落）", "1 段文字没能带过来"]);
    const fine = await convert("markdown", "gallery-html", "# 标题\n\n```js\nlet a = 1;\n```\n\n> [!NOTE]\n> 提示\n\n## 小节 {#part}\n\n正文 $x^2$ 和 [链接](https://example.com)[^1]。\n\n[^1]: 脚注\n", "围栏.md");
    assert.equal(fine.lossless, true, JSON.stringify(fine.counts));
  }
  {
    // A picture the Markdown refers to up a folder, and one by an <img>: both where they are.
    await fs.mkdir(path.join(folder, "sub"), { recursive: true });
    const md = "# 下一层\n\n![上](../assets/p.png)\n\n<img src=\"../assets/p.png\">\n";
    const file = path.join(folder, "sub", "下一层.md");
    await fs.writeFile(file, md);
    const scratch = await fs.mkdtemp(path.join(temporary, "scratch-"));
    const done = await markdownToGallery(file, md, { scratch });
    assert.ok(done.text.includes('src="../assets/p.png"') && !done.text.includes("image-"), `by the path from its folder: ${[...done.text.matchAll(/<img[^>]*>/g)].map((m) => m[0]).join(" ")}`);
    assert.deepEqual(done.copies, []);
  }

  // ---------- a rename read for its extension (renamePlan; the user's 2026-12-16; docs/folders.md "A rename that converts") ----------
  {
    const plan = (from, current, typed) => renamePlan(from, current, typed);
    // An extension 转换为 › makes: converted, by the name typed.
    assert.deepEqual(plan("markdown", "会议纪要.md", "会议纪要.txt"), { kind: "convert", to: "text", name: "会议纪要.txt" });
    assert.deepEqual(plan("markdown", "a.md", "计划.html"), { kind: "convert", to: "gallery-html", name: "计划.html" });
    assert.deepEqual(plan("markdown", "a.md", "计划.HTM"), { kind: "convert", to: "gallery-html", name: "计划.HTM" }, "in any case, either spelling");
    assert.deepEqual(plan("gallery-html", "周报.html", "周报.md"), { kind: "convert", to: "markdown", name: "周报.md" });
    assert.deepEqual(plan("gallery-html", "周报.html", "周报.markdown"), { kind: "convert", to: "markdown", name: "周报.markdown" });
    assert.deepEqual(plan("text", "草稿.txt", "草稿.md"), { kind: "convert", to: "markdown", name: "草稿.md" });
    assert.deepEqual(plan("text", "日志.log", "日志.html"), { kind: "convert", to: "gallery-html", name: "日志.html" });
    assert.deepEqual(plan("csv", "表.csv", "表.jsonl"), { kind: "convert", to: "jsonl", name: "表.jsonl" });
    assert.deepEqual(plan("jsonl", "行.jsonl", "行.csv"), { kind: "convert", to: "csv", name: "行.csv" });
    assert.deepEqual(plan("json", "配置.json", "配置.yml"), { kind: "convert", to: "yaml", name: "配置.yml" });
    assert.deepEqual(plan("yaml", "配置.yaml", "配置.json"), { kind: "convert", to: "json", name: "配置.json" });
    // The box's literal value, the own extension doubled (the stem alone selected): read once.
    assert.equal(typedName("笔记.md.md", ".md"), "笔记.md");
    assert.deepEqual(plan("markdown", "a.md", "笔记.md.md"), { kind: "rename", name: "笔记.md" });
    // No other format: an ordinary rename (no extension, its own in another case, another spelling of its own format's).
    for (const [from, current, typed] of [["markdown", "a.md", "笔记"], ["markdown", "a.MD", "笔记.md"], ["markdown", "a.md", "笔记.MD"], ["markdown", "a.md", "笔记.markdown"], ["gallery-html", "周报.html", "周报.htm"], ["web-html", "页.htm", "页.HTML"], ["yaml", "a.yaml", "a.yml"], ["text", "a.txt", "a.log"], ["jsonl", "a.jsonl", "a.ndjson"]]) {
      assert.deepEqual(plan(from, current, typed), { kind: "rename", name: typed }, `${current} typed ${typed}`);
      assert.ok(typed.includes(".") ? sameFormatByName(typed, current) || typed.toLowerCase().endsWith(current.slice(current.lastIndexOf(".")).toLowerCase()) : true);
    }
    // Spellings of one kind of file alone (the tree-menus review of 2026-12-16): a format's row may hold others that are not (a CSV's
    // .tsv, the workbook's .xlsm, LaTeX's .sty, code's languages), never one another's spelling.
    assert.deepEqual([spellingsOf(".yml"), spellingsOf(".md"), spellingsOf(".csv"), spellingsOf(""), targetExtensions("csv"), targetExtensions("gallery-html"), targetExtensions("text")], [[".yaml", ".yml"], [".md", ".markdown"], [".csv"], [], [".csv"], [".html", ".htm"], [".txt", ".log"]]);
    for (const [one, other] of [["表.xlsm", "表.xlsx"], ["论文.sty", "论文.tex"], ["表.tsv", "表.csv"], ["a.ts", "a.js"]]) assert.equal(sameFormatByName(one, other), false, `${one} and ${other}`);
    assert.equal(sameFormatByName("a.YML", "b.yaml"), true);
    // A dot that reads as words of the name (a version, a date, a space after it, past ten letters, an extension Gallery does not know,
    // a code file's or a LaTeX one's: "Node.js" was cut to Node.md before the review): an ordinary rename, nothing said.
    for (const typed of ["v1.2", "会议 2026.12.16", "a.b c", "a.verylongextension", "a.foo", "Project.Alpha", "ASP.NET", "Q3 report.final", "Node.js", "学习 Vue.js", "Chart.js", "论文.sty"]) assert.deepEqual(plan("markdown", "a.md", typed), { kind: "rename", name: typed }, typed);
    assert.deepEqual(plan("latex", "论文.tex", "论文.sty"), { kind: "rename", name: "论文.sty" }, "a LaTeX file's other extension: words of the name (the lifecycle puts .tex after it)");
    // An extension Gallery knows that this file does not convert into: the extension as it was (the typed stem with the own one,
    // in its own case), and what it does convert into.
    assert.deepEqual(plan("markdown", "a.md", "计划.pdf"), { kind: "kept", name: "计划.md", extension: ".pdf", targets: [".html", ".txt"] });
    assert.deepEqual(plan("markdown", "a.MD", "计划.csv"), { kind: "kept", name: "计划.MD", extension: ".csv", targets: [".html", ".txt"] });
    assert.deepEqual(plan("markdown", "a.md", "图.png"), { kind: "kept", name: "图.md", extension: ".png", targets: [".html", ".txt"] });
    assert.deepEqual(plan("text", "a.txt", "a.json"), { kind: "kept", name: "a.txt", extension: ".json", targets: [".html", ".md"] });
    assert.deepEqual(plan("gallery-html", "周报.html", "周报.csv"), { kind: "kept", name: "周报.html", extension: ".csv", targets: [".md", ".txt"] });
    assert.deepEqual(plan("web-html", "页.html", "页.md"), { kind: "kept", name: "页.html", extension: ".md", targets: [] }, "a plain page converts into nothing");
    // Another kind of file in its format's row (the review): kept, said; a JSONL's .tsv is no CSV it makes (its converter writes commas).
    assert.deepEqual(plan("csv", "表.csv", "表.tsv"), { kind: "kept", name: "表.csv", extension: ".tsv", targets: [".xlsx", ".jsonl"] });
    assert.deepEqual(plan("jsonl", "行.jsonl", "行.tsv"), { kind: "kept", name: "行.jsonl", extension: ".tsv", targets: [".csv"] });
    assert.deepEqual(plan("xlsx", "表.xlsx", "表.xlsm"), { kind: "kept", name: "表.xlsx", extension: ".xlsm", targets: [".csv"] });
  }

  // ---------- the worker's job, as the worker runs it ----------
  await assert.rejects(() => convertInWorker({ from: "text", to: "markdown" }), /no conversion/);
  assert.equal(typeof galleryOut, "function");
  console.log("convert: ok");
} finally {
  await fs.rm(temporary, { recursive: true, force: true }).catch(() => {});
}
