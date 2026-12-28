import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { JSDOM } from "jsdom";
import { parse } from "parse5";
import { newFolderId } from "../../src/core/ids.mjs";
import { propertiesOf } from "../../src/formats/gallery-html/properties.mjs";
import { parseMarkdown } from "../../src/formats/markdown/parse.mjs";
import { createDocumentLifecycle } from "../../src/server/document-lifecycle.mjs";
import { sharedFileRegistry } from "../../src/server/file-registry.mjs";
import { createFolderRuntime } from "../../src/server/folder-runtime.mjs";
import { GALLERY_EDIT_LIMIT } from "../../src/shared/folders.mjs";
import { inLanguage, told } from "../../src/shared/i18n/index.mjs";
import { FILE_SANDBOX, WEB_SANDBOX } from "../../src/shared/web-links.mjs";
import { convertInWorker } from "../../src/transfer/convert/documents.mjs";
import { CONVERT_LIMIT, convertDocument, convertLimitOf } from "../../src/transfer/convert/index.mjs";
import { lossWords } from "../../src/transfer/convert/losses.mjs";
import { htmlVerdict, markdownGallery, withEmoji } from "../../src/transfer/convert/markdown-gallery.mjs";
import { wikiPictureNames, wikiTargetsOf } from "../../src/transfer/convert/wiki-pictures.mjs";
import { runJob } from "../../src/transfer/jobs.mjs";

// 转换为 › Gallery 文档 of a Markdown file on the Markdown page's own view (T5's L4; docs/folders.md "Converting", "Markdown into a
// Gallery document"; src/transfer/convert/markdown-gallery.mjs): the corpus of tests/fixtures/markdown-lossless converted with
// nothing said lost, each kind of thing the import lost carried as a Gallery document holds it (footnotes and their area, the
// front matter in the head's properties script, GitHub's alerts and Obsidian's callouts, tasks amid plain items, a table's
// alignment, h5 and h6, nested quotes, a link to a heading, HTML as it is or read only with its source, comments, wikilinks and
// embeds, a vault's ==highlight==, %%comment%% and ^[footnote], GitHub's :shortcodes:), nothing of the Markdown's HTML alive in
// the document (each kind of the rule, a block's and an inline piece's), the title marked with where it came from, the two
// checks (the words, the structure) saying what is broken, the time a conversion may take, and a folder's conversion handing it
// its dialect and the pictures its embeds name.

const here = path.dirname(fileURLToPath(import.meta.url));
const FIXTURES = path.join(here, "..", "fixtures", "markdown-lossless");
const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "gallery-md-to-gallery-"));
const VAULT = { obsidian: true, wikilinks: true };
const keysOf = (counts) => Object.fromEntries(counts);
const chinese = (counts) => inLanguage("zh", () => lossWords(counts).map(told));

const convert = (md, options = {}) => markdownGallery(md, { name: "测试.md", ...options });
const documentOf = (text) => new JSDOM(text).window.document;
const mainOf = (text) => documentOf(text).querySelector("main");
const bodyOf = (text) => text.slice(text.indexOf("</header>") + "</header>".length, text.indexOf("</main>"));
const fixture = (relative) => fs.readFile(path.join(FIXTURES, ...relative.split("/")), "utf8");

/** What could run, load or restyle the page in a Gallery document `text`: script elements (but its properties), dropped elements outside a read-only block, on* attributes, live addresses. */
function liveIn(text) {
  const found = [];
  const DANGER = new Set(["style", "iframe", "frame", "object", "embed", "form", "input", "textarea", "base", "meta", "link", "svg", "math", "video", "audio", "template", "select", "button"]);
  const visit = (node, inBody) => {
    for (const child of node.content?.childNodes ?? node.childNodes ?? []) {
      if (!child.tagName) continue;
      const attrs = child.attrs ?? [];
      const tag = child.tagName;
      if (tag === "script" && !attrs.some((each) => each.name === "data-gallery-properties")) found.push("script");
      if (inBody && DANGER.has(tag)) found.push(tag);
      for (const { name, value } of attrs) {
        if (/^on/i.test(name)) found.push(`${tag}[${name}]`);
        if (["href", "src", "action", "formaction", "poster", "data", "srcset"].includes(name) && /(?:javascript|vbscript|data|livescript):/i.test(value.replace(/[\u0000- ]/g, ""))) found.push(`${tag}[${name}=${value.slice(0, 20)}]`);
      }
      visit(child, inBody || tag === "body");
    }
  };
  visit(parse(text), false);
  return found;
}

const files = [];
const walk = async (at) => {
  for (const entry of await fs.readdir(at, { withFileTypes: true })) {
    if (entry.name.startsWith(".")) continue;
    const full = path.join(at, entry.name);
    if (entry.isDirectory()) await walk(full);
    else if (entry.name.endsWith(".md")) files.push(full);
  }
};
await walk(FIXTURES);

try {
  // ---------- the corpus: nothing said lost, only explicit Gallery embeds alive, in either dialect ----------
  assert.ok(files.length >= 30, `the corpus (${files.length} files)`);
  for (const file of files) {
    const md = await fs.readFile(file, "utf8");
    for (const dialect of [{}, VAULT]) {
      const made = await convert(md, { name: path.basename(file), dialect });
      const where = `${path.relative(FIXTURES, file)} (${dialect.obsidian ? "a vault" : "GitHub"})`;
      assert.deepEqual(made.counts, [], `${where}: nothing lost (${JSON.stringify(made.counts)})`);
      assert.deepEqual(made.checks, { dropped: 0, structure: 0 }, where);
      if (file === path.join(FIXTURES, "features", "24-files-and-links.md")) {
        // Only these two links marked gallery:embed become frames. Raw HTML frames are still checked below.
        assert.deepEqual(liveIn(made.text), ["iframe", "iframe"], `${where}: only the two embeds`);
        const frames = mainOf(made.text).querySelectorAll("figure.doc-embed > iframe");
        assert.deepEqual([...frames].map((frame) => Object.fromEntries([...frame.attributes].map(({ name, value }) => [name, value]))), [
          { class: "doc-embed-frame", src: "https://example.com/embed", sandbox: WEB_SANDBOX, referrerpolicy: "strict-origin-when-cross-origin", allowfullscreen: "", loading: "lazy" },
          { class: "doc-embed-frame", src: "assets/演示.html", sandbox: FILE_SANDBOX, loading: "lazy" },
        ], `${where}: each embed has its own address and sandbox`);
      } else assert.deepEqual(liveIn(made.text), [], `${where}: nothing alive`);
      assert.ok(!made.strict, `${where}: sound the first time (no piece of HTML made read only by the last guard)`);
      assert.match(made.text, /<meta name="gallery:format" content="1">/, where);
      assert.match(made.text, /<meta name="gallery:id" content="[0-9a-f-]{36}">/, where);
      assert.ok(!/data-block-id="[^"]*"[^>]*contenteditable|contenteditable/.test(bodyOf(made.text)), `${where}: none of the view's contenteditable`);
      assert.ok(!bodyOf(made.text).includes("doc-md-front"), `${where}: no properties bar in the body`);
    }
  }

  // ---------- A: footnotes, the front matter, alerts and callouts ----------
  {
    // A1, A2: references kept by label (one referred to twice), the area at the end in the numbers' order, the unreferenced last;
    // a definition of several paragraphs and one holding a list, each a group of blocks.
    const made = await convert(await fixture("features/01-footnotes.md"));
    const main = mainOf(made.text);
    assert.deepEqual([...main.querySelectorAll("span.doc-md-atom[data-md-kind=footnote]")].map((atom) => atom.getAttribute("data-md-fn")), ["1", "note", "1", "long", "list"]);
    const area = main.lastElementChild;
    assert.ok(area.matches("section.doc-md-footnotes"), "the area last in main");
    assert.deepEqual([...area.children].map((each) => each.getAttribute("data-md-footnote")), ["1", "note", "long", "list", "unused"]);
    assert.equal(area.querySelectorAll('[data-md-footnote="long"] > p').length, 2, "two paragraphs");
    assert.equal(area.querySelectorAll('[data-md-footnote="list"] > ul > li').length, 2, "a list");
    assert.ok(area.querySelector('[data-md-footnote="note"] strong') && area.querySelector('[data-md-footnote="note"] a[href="https://example.com"]'), "its formats and links");
    // A3: definitions written in a quote and in a list item moved into the area; none left where they stood.
    const moved = await convert("引用里[^q]，列表里[^b]。\n\n> 引用。\n>\n> [^q]: 写在引用里。\n\n- 一项\n\n  [^b]: 写在列表里。\n");
    const movedMain = mainOf(moved.text);
    assert.deepEqual(moved.counts, []);
    assert.deepEqual([...movedMain.querySelectorAll("section.doc-md-footnotes > .doc-md-footnote")].map((each) => each.getAttribute("data-md-footnote")), ["q", "b"]);
    assert.ok(!movedMain.querySelector("blockquote .doc-md-footnote, li .doc-md-footnote"), "none left in the quote or the list");
    // A4: a label defined twice: the second kept as label-2 (the next free one when that is taken), said.
    const twice = await convert("正文[^a]，又[^a-2]。\n\n[^a]: 一\n\n[^a-2]: 占着的\n\n[^a]: 二\n");
    assert.deepEqual(keysOf(twice.counts), { "footnote-twice": 1 });
    assert.deepEqual(chinese(twice.counts), ["重名的脚注定义 1 个（后面的改了名）"]);
    assert.deepEqual([...mainOf(twice.text).querySelectorAll(".doc-md-footnote")].map((each) => [each.getAttribute("data-md-footnote"), each.textContent.trim()]), [["a", "一"], ["a-2", "占着的"], ["a-3", "二"]]);
    // A5: the front matter in the head's properties script, its source byte for byte (Chinese keys, quotes, nesting, a comment),
    // the title the front matter's, marked so; the bar of the page not written.
    for (const name of ["features/04-front-yaml.md", "edge/cn-keys.md", "edge/odd-keys.md", "GitHub 风格.md"]) {
      const md = await fixture(name);
      const yaml = await convert(md);
      const properties = propertiesOf(yaml.text);
      const inner = /^---\n([\s\S]*?)\n---\n/.exec(md)[1];
      assert.deepEqual([properties?.kind, properties?.inner], ["yaml", inner], name);
      assert.ok(yaml.text.indexOf("data-gallery-properties") < yaml.text.indexOf("</head>"), `${name}: in the head`);
    }
    const titled = await convert(await fixture("features/04-front-yaml.md"), { name: "04-front-yaml.md" });
    assert.equal(mainOf(titled.text).querySelector("h1.doc-title").outerHTML, '<h1 class="doc-title" data-md-title="front-matter">属性演示</h1>');
    assert.match(titled.text, /<title>属性演示<\/title>/);
    // A6: TOML.
    const toml = await convert(await fixture("features/05-front-toml.md"));
    assert.deepEqual([propertiesOf(toml.text)?.kind, propertiesOf(toml.text)?.type, propertiesOf(toml.text)?.inner], ["toml", "application/toml", 'title = "TOML 属性"\ntags = ["a", "b"]\ndraft = true']);
    // A front matter the head cannot hold (</script, <!--): kept out, said; the rest converted.
    for (const bad of ["note: a </script> b", "note: <!-- x"]) {
      const refused = await convert(`---\n${bad}\n---\n\n正文。\n`);
      assert.deepEqual(keysOf(refused.counts), { "front-kept-out": 1 }, bad);
      assert.equal(propertiesOf(refused.text), null, bad);
      assert.ok(refused.text.includes("<p>正文。</p>"), bad);
    }
    // A7: GitHub's five alerts, each the callout of its type (0.5.2), one in a list item too; one with a title a callout with its title row (0.5.5).
    const alerts = mainOf((await convert(await fixture("features/07-github-alerts.md"))).text);
    assert.deepEqual([...alerts.querySelectorAll(".doc-callout[data-callout]")].map((callout) => callout.getAttribute("data-callout")), ["note", "tip", "important", "warning", "caution", "tip"]);
    assert.deepEqual([...alerts.querySelectorAll("blockquote[data-md-callout]")].map((callout) => [callout.getAttribute("data-md-callout"), callout.querySelector(".doc-md-callout-label").textContent]), [["note", "带标题的"]]);
    assert.ok(!alerts.querySelector("blockquote[data-md-alert]")?.textContent.includes("[!"), "the marker no words");
    // A8: Obsidian's callouts in a vault: type, title, fold, nesting, a list in one; each a quote of its type, its title row
    // first (ob-callout-shell), `-` folded on the page (data-md-folded), no disclosure.
    const callouts = mainOf((await convert(await fixture("features/08-obsidian-callouts.md"), { dialect: VAULT })).text);
    const titleOf = (quote) => quote.querySelector(":scope > .doc-md-callout-title > .doc-md-callout-label");
    const bodyOf = (quote) => [...quote.children].filter((each) => !each.classList.contains("doc-md-callout-title"));
    const shown = [...callouts.querySelectorAll("blockquote[data-md-callout]")].map((fold) => [fold.getAttribute("data-md-callout"), fold.getAttribute("data-md-fold") ?? "", titleOf(fold).textContent, !fold.hasAttribute("data-md-folded")]);
    assert.ok(!callouts.querySelector("details"), "no callout a disclosure");
    assert.deepEqual(shown, [["note", "", "", true], ["tip", "", "自定义标题", true], ["faq", "-", "折起来的问题", false], ["warning", "+", "展开着的警告", true], ["success", "", "只有标题的标注", true], ["example", "", "", true], ["bug", "", "嵌套的标注", true]]);
    assert.ok(callouts.querySelector('blockquote[data-md-callout="example"] blockquote[data-md-callout="bug"]'), "nested");
    assert.equal(callouts.querySelectorAll('blockquote[data-md-callout="warning"] > ul > li').length, 2, "a list in one");
    // ob-callout: a type's |metadata kept (no title of it), a type of a space, an empty one, a --- under the title a line in the
    // callout: each its marker no words, nothing dropped.
    const told = await convert("> [!note|wide] 宽的\n> 里\n\n> [!My Type]\n> 我的\n\n> [! ]\n> 空\n\n> [!note] 线上\n> ---\n> 线下\n", { dialect: VAULT });
    assert.deepEqual(told.checks, { dropped: 0, structure: 0 }, "nothing dropped");
    const toldMain = mainOf(told.text);
    assert.deepEqual([...toldMain.querySelectorAll("blockquote[data-md-callout]")].map((fold) => [fold.getAttribute("data-md-callout"), fold.getAttribute("data-md-meta"), titleOf(fold).textContent, titleOf(fold).getAttribute("data-md-default"), bodyOf(fold).map((each) => each.localName).join()]),
      [["note", "wide", "宽的", "Note", "p"], ["my-type", null, "", "My type", "p"], ["", null, "", "", "p"], ["note", null, "线上", "Note", "hr,p"]]);
    // A paragraph right under a `===` one paragraph with it, a lone `-` an empty item (the review of 2026-12-17): nothing dropped.
    const under = await convert("> [!note] 等号\n> ===\n> 下面的字\n\n> [!note] 短横\n> -\n", { dialect: VAULT });
    assert.deepEqual(under.checks, { dropped: 0, structure: 0 }, "=== and -: nothing dropped");
    assert.deepEqual([...mainOf(under.text).querySelectorAll("blockquote[data-md-callout]")].map((quote) => bodyOf(quote).map((each) => each.localName).join()), ["p", "ul"]);
  }

  // ---------- B: what Gallery holds that the import did not carry ----------
  {
    // B1: nested quotes, a quote holding a list, code and a heading.
    const quotes = mainOf((await convert(await fixture("features/17-quotes.md"))).text);
    assert.ok(quotes.querySelector("blockquote > blockquote"), "nested");
    const second = quotes.querySelectorAll(":scope > blockquote")[1];
    assert.ok(second.querySelector(":scope > ul") && second.querySelector(":scope > .doc-code") && second.querySelector(":scope > h2"), "a list, code and a heading in a quote");
    // B2: tasks amid plain items, a numbered one, a nested one.
    const tasks = mainOf((await convert(await fixture("features/10-tasks.md"))).text);
    assert.deepEqual([...tasks.querySelectorAll(":scope > ul > li")].map((item) => [item.hasAttribute("data-md-task"), item.hasAttribute("data-checked")]), [[true, false], [true, true], [false, false]]);
    assert.ok(tasks.querySelector(":scope > ul > li > ul > li[data-md-task]"), "nested");
    assert.deepEqual([...tasks.querySelectorAll(":scope > ol > li")].map((item) => [item.hasAttribute("data-md-task"), item.hasAttribute("data-checked")]), [[true, false], [true, true]]);
    // B3: a table's alignment on each cell.
    const table = mainOf((await convert(await fixture("features/11-table-align.md"))).text);
    assert.deepEqual([...table.querySelectorAll("tbody tr:first-child td")].map((cell) => [...cell.classList].filter((name) => name.startsWith("doc-align-")).join()), ["doc-align-left", "doc-align-center", "doc-align-right", ""]);
    // B4: h5 and h6.
    const headings = mainOf((await convert(await fixture("features/16-headings.md"))).text);
    assert.deepEqual([...headings.querySelectorAll(":scope > h2, :scope > h3, :scope > h4, :scope > h5, :scope > h6")].map((each) => each.localName), ["h2", "h3", "h4", "h5", "h6", "h2", "h2"]);
    // B5, D14: a link to a heading of the document: the heading given a block id, the link to it; no other block given one; a link
    // to no heading as it was.
    const anchored = await convert("# 文档\n\n## 第一 节\n\n跳到 [一](#第一-节)、[一](#第一-节) 和 [无](#没有这一节)。\n\n## 第二\n");
    const linked = mainOf(anchored.text);
    const id = linked.querySelector("h2").getAttribute("data-block-id");
    assert.match(id ?? "", /^[a-z0-9]{8}$/, "the heading's block id");
    assert.deepEqual([...linked.querySelectorAll("p a")].map((a) => a.getAttribute("href")), [`#${id}`, `#${id}`, "#没有这一节"]);
    assert.equal(linked.querySelectorAll("[data-block-id]").length, 1, "no other block id");
    // B6: links to other files as written; B19: a reference link made a link, its definition no block.
    const links = mainOf((await convert(await fixture("features/18-links.md"))).text);
    assert.ok(links.querySelector('a[href="笔记/会议记录.md"]') && links.querySelector('a[href="https://example.com/ref"]'));
    assert.ok(!links.textContent.includes("[ref]"), "the definition gone");
    // B7: a picture's width and place (the view's figure), a picture's title.
    const html = mainOf((await convert(await fixture("features/12-html.md"))).text);
    assert.ok(html.querySelector('figure.doc-image.doc-image--left[style*="--doc-span"] > img[src="p2.png"]'), "an <img width> a picture block of its width");
    assert.ok(mainOf((await convert(await fixture("features/20-misc.md"))).text).querySelector('img[src="assets/p.png"][title="图片标题"]'), "a picture's title");
    // B8: the note of the tables' looks the Markdown page writes: on the table, no comment.
    const looks = await convert('| a | b |\n| - | - |\n| 1 | 2 |\n\n<!-- gallery\n{"table":1,"head":["a","b"],"cells":{"1,0":"+doc-highlight-blue"}}\n-->\n');
    assert.ok(!looks.text.includes("<!-- gallery"), "the note not written as a comment");
    assert.ok(mainOf(looks.text).querySelector("tbody td.doc-highlight-blue")?.textContent === "1", "its looks on the table");
    assert.deepEqual(looks.counts, []);
    // A merged cell and the header row off the note says (052-md-table-merge): the Gallery table's.
    const spanned = await convert('| a |  |\n| - | - |\n| 1 | 2 |\n\n<!-- gallery\n{"table":1,"head":["a",""],"merged":{"0,0":[1,2]},"headerRow":false}\n-->\n');
    const spannedTable = mainOf(spanned.text).querySelector("table");
    assert.ok(spannedTable && !spannedTable.tHead && spannedTable.rows[0].cells.length === 1 && spannedTable.rows[0].cells[0].colSpan === 2 && spannedTable.rows[0].cells[0].textContent === "a", spanned.text);
    assert.deepEqual(spanned.counts, []);
    // B10: <kbd> kept a <kbd> (Gallery shows it as inline code; written back into Markdown as HTML), in a heading, a cell, an
    // item, a quote and a footnote alike; nothing of it said lost.
    const keys = await convert("# 按 <kbd>K</kbd>\n\n| a | b |\n| - | - |\n| <kbd>X</kbd> `c` | <kbd>Y</kbd> |\n\n- 项 <kbd>Z</kbd>\n  - 子 `q` <kbd>W</kbd>\n\n> 引 <kbd>V</kbd>\n\n按 <kbd>Ctrl</kbd>+<kbd>C</kbd> 复制，<sub>下</sub>[^1]\n\n[^1]: 注 <kbd>U</kbd>\n");
    const keysMain = mainOf(keys.text);
    assert.deepEqual([...keysMain.querySelectorAll("kbd")].map((each) => each.textContent).sort(), ["C", "Ctrl", "K", "U", "V", "W", "X", "Y", "Z"]);
    assert.deepEqual([...keysMain.querySelectorAll("code")].map((each) => each.textContent), ["c", "q"], "inline code as it was");
    assert.ok(bodyOf(keys.text).includes("按 <kbd>Ctrl</kbd>+<kbd>C</kbd> 复制，<sub>下</sub>"));
    assert.deepEqual(keys.counts, []);
    // B9: a single tilde struck through; B10: the formats of inline HTML.
    assert.ok(mainOf((await convert(await fixture("features/15-subsup.md"))).text).querySelectorAll("s").length >= 2, "~~ and ~ both struck");
    for (const [selector, words] of [["sub", "2"], ["sup", "2"], ["span.doc-highlight-yellow", "标记"], ["kbd", "Ctrl"]]) assert.ok([...html.querySelectorAll(`p ${selector}`)].some((node) => node.textContent === words), `${selector}: ${words}`);
    // B11, B12: safe HTML as written, inline and blocks.
    const htmlText = bodyOf((await convert(await fixture("features/12-html.md"))).text);
    for (const part of ['<span style="color:red">红字</span>', '<abbr title="HyperText">HTML</abbr>', '<div align="center">居中的一段 HTML</div>', "<table><tr><td>HTML 表格</td><td>第二格</td></tr></table>", "<dl><dt>术语</dt><dd>解释</dd></dl>", '<p style="color: blue">带样式的段落</p>']) assert.ok(htmlText.includes(part), part);
    // B13: <details> … </details> a fold of what stands between them.
    const fold = html.querySelector(":scope > details.doc-details:not([data-md-callout])");
    assert.equal(fold?.querySelector(".doc-details-summary-label")?.textContent, "点开");
    assert.equal(fold?.querySelector(".doc-details-content > p")?.textContent, "折叠里的字。");
    assert.ok(!fold.hasAttribute("open"));
    const unpaired = await convert("<details>\n\n只有开头的折叠。\n");
    assert.ok(!mainOf(unpaired.text).querySelector("details"), "an opening alone: no fold guessed");
    assert.deepEqual(unpaired.counts, []);
    // B14: a comment between blocks where it stood; one amid words a hidden atom of its source.
    assert.ok(htmlText.includes("<!-- 一段注释 -->"), "between blocks");
    const inline = mainOf((await convert("前 <!-- 看不见 --> 后\n")).text).querySelector('span.doc-md-atom[data-md-kind="comment"]');
    assert.equal(inline?.getAttribute("data-md-src"), "<!-- 看不见 -->");
    // In a vault too (S4: the vault's page shows its comments, a block of them a read-only block; the conversion's view hides
    // them as before), each written once where it stood, Gallery's note of looks never.
    const vaultComments = await convert("段一\n\n<!-- 库里的注释 -->\n\n<!-- c --> 后面\n\n段二\n\n| a |\n| - |\n| 1 |\n\n<!-- gallery\n{\"table\":1,\"head\":[\"a\"]}\n-->\n", { dialect: VAULT });
    assert.equal(vaultComments.text.split("<!-- 库里的注释 -->").length, 2, "a vault's comment between blocks: once");
    assert.ok(!bodyOf(vaultComments.text).includes("doc-md-comment") && !vaultComments.text.includes("<!-- gallery"), "no span of the page's in it, no note of looks");
    // A note of an embed's side alone (S8 of the Obsidian alignment, its check): that note too, its side the figure's class.
    const sidedEmbed = await convert('段一\n\n![[图.png]]\n\n<!-- gallery\n{"picture":1,"src":"图.png","side":"right"}\n-->\n', { dialect: VAULT });
    assert.ok(!sidedEmbed.text.includes("<!-- gallery") && /<figure class="doc-image doc-image--right"/.test(sidedEmbed.text), "a note of an embed's side: not written as a comment, the side the figure's");
    // B15, B17: an indented code block a code block; mermaid code of its language, its source kept.
    const code = mainOf((await convert(await fixture("features/19-code.md"))).text);
    assert.deepEqual([...code.querySelectorAll(":scope > .doc-code")].map((block) => [block.getAttribute("data-language") ?? "", block.querySelector(":scope > .doc-code-title") !== null]), [["js", true], ["", true], ["mermaid", true], ["mermaid", true]]);
    assert.equal(code.querySelectorAll(":scope > .doc-code")[1].querySelector("code").textContent, "缩进写成的代码块\n第二行");
    assert.ok(code.querySelectorAll(":scope > .doc-code")[2].querySelector("code").textContent.includes("A --> B --> C"));
    // B16: a paragraph one or two spaces in after a fence or a table.
    const after = bodyOf((await convert(await fixture("edge/indent-after.md"))).text);
    assert.ok(after.includes("<p>Para after fence, one space in.</p>") && after.includes("<p>Para after table, two spaces in.</p>"));
    // B18: a link of an address not let through: an atom of its source.
    const unsafe = mainOf((await convert("[x](javascript:alert(1)) 字\n")).text).querySelector("span.doc-md-atom");
    assert.deepEqual([unsafe?.getAttribute("data-md-kind"), unsafe?.getAttribute("data-md-src")], ["unsafe", "[x](javascript:alert(1))"]);
    // Pictures and a badge: a picture block, a picture amid words, a linked picture alone a paragraph of it (Gallery's picture
    // block holds no link).
    const pictures = mainOf((await convert(await fixture("features/21-images.md"))).text);
    assert.deepEqual([...pictures.querySelectorAll(":scope > figure.doc-image > img")].map((img) => img.getAttribute("src")), ["assets/p.png", "missing.png"]);
    assert.ok(pictures.querySelector(':scope > p > a[href="https://example.com"] > img[src^="https://img.shields.io"]'), "the badge");
  }

  // ---------- C: what Markdown has of its own ----------
  {
    // C1, C2: a vault's wikilinks and embeds, each with its source; an embed's picture at the path found for its name, one not
    // found its name as written.
    const vault = await convert(await fixture("Obsidian 库/标注.md"), { name: "标注.md", dialect: VAULT, wikiTargets: { "图.png": "附件/图.png" } });
    const main = mainOf(vault.text);
    assert.deepEqual([...main.querySelectorAll('span.doc-md-atom[data-md-kind="wikilink"]')].map((atom) => [atom.getAttribute("data-md-src"), atom.getAttribute("data-md-href"), atom.textContent]), [["[[另一篇]]", "另一篇", "另一篇"], ["[[另一篇|别名]]", "另一篇", "别名"], ["[[另一篇#某个标题]]", "另一篇#某个标题", "另一篇 > 某个标题"]]);
    const picture = main.querySelector("figure.doc-image > img");
    assert.deepEqual([picture?.getAttribute("src"), picture?.getAttribute("data-md-src"), picture?.hasAttribute("data-md-wiki")], ["附件/图.png", "![[图.png]]", false]);
    assert.equal(main.querySelector('span.doc-md-atom[data-md-kind="embed"]')?.getAttribute("data-md-src"), "![[另一篇]]", "a note's embed: an atom");
    const lost = mainOf((await convert("![[不在.png]]\n", { dialect: VAULT })).text).querySelector("img");
    assert.deepEqual([lost?.getAttribute("src"), lost?.getAttribute("data-md-src")], ["不在.png", "![[不在.png]]"], "not found: its name");
    const amid = mainOf((await convert("字 ![[图 一.png]] 字\n", { dialect: VAULT, wikiTargets: { "图 一.png": "附件/图 一.png" } })).text).querySelector("p > img");
    assert.deepEqual([amid?.getAttribute("src"), amid?.getAttribute("data-md-src")], ["附件/图%20一.png", "![[图 一.png]]"], "amid words, its path an address");
    // C3, D11: a vault's ==highlight==, %%comment%% (inline and of lines) and ^[inline footnote]; never in code; in GitHub's way as words.
    const words = await convert("这是 ==高亮== 的字，%%注释%% 之后，脚注^[行内**脚注**]，[^2]。\n\n%%\n两行\n的注释\n%%\n\n`==代码== %%里%% ^[不]`\n\n[^2]: 第二。\n", { dialect: VAULT });
    const wordsMain = mainOf(words.text);
    assert.deepEqual(words.counts, []);
    assert.equal(wordsMain.querySelector("span.doc-highlight-yellow")?.textContent, "高亮");
    assert.deepEqual([...wordsMain.querySelectorAll('span.doc-md-atom[data-md-kind="comment"]')].map((atom) => atom.getAttribute("data-md-src")), ["%%注释%%", "%%\n两行\n的注释\n%%"]);
    const labels = [...wordsMain.querySelectorAll('span[data-md-kind="footnote"]')].map((atom) => atom.getAttribute("data-md-fn"));
    assert.deepEqual(labels, ["1", "2"], "the inline footnote the next free number");
    assert.ok(wordsMain.querySelector('.doc-md-footnote[data-md-footnote="1"] strong'), "its words' formats");
    assert.equal(wordsMain.querySelector("p > code")?.textContent, "==代码== %%里%% ^[不]", "code untouched");
    const asWords = bodyOf((await convert("这是 a==b==c 和 %%注释%% 和^[脚注]。\n")).text);
    assert.ok(asWords.includes("这是 a==b==c 和 %%注释%% 和^[脚注]。"), "GitHub's way: words");
    const plain = await convert("这是 ==高亮== 的字。\n");
    assert.deepEqual([plain.counts, mainOf(plain.text).querySelector("span.doc-highlight-yellow")?.textContent], [[], "高亮"], "outside a vault too (0.5.5)");
    assert.ok(bodyOf((await convert("==不配对 和 a ==b==c\n", { dialect: VAULT })).text).includes("==不配对"), "unpaired: words");
    // GitHub's shortcodes: their emoji; one it does not know, one inside a word, one in code as written; in a vault as written.
    assert.equal(withEmoji(":smile: :+1: :not-an-emoji: a:smile:b"), "😄 👍 :not-an-emoji: a:smile:b");
    const emoji = bodyOf((await convert("表情 :smile: 和 `:smile:`\n")).text);
    assert.ok(emoji.includes("表情 😄 和 <code>:smile:</code>"), emoji);
    assert.ok(bodyOf((await convert("表情 :smile:\n", { dialect: VAULT })).text).includes("表情 :smile:"), "a vault: as written");
    // C3b: [TOC], a definition list, an abbreviation as words.
    const misc = bodyOf((await convert(await fixture("features/20-misc.md"))).text);
    assert.ok(misc.includes("<p>[TOC]</p>") && misc.includes("*[HTML]: HyperText Markup Language"));
    assert.ok(bodyOf((await convert(await fixture("features/14-deflist.md"))).text).includes(": 第一个定义"));
    // C4: formulas (one KaTeX cannot draw too: not lost); C5: a picture not there.
    const math = mainOf((await convert(await fixture("features/13-math.md"))).text);
    assert.deepEqual([...math.querySelectorAll(".doc-math-inline")].map((each) => each.textContent), ["\\(E=mc^2\\)", "\\(a+b\\)", "\\(\\ce{H2O}\\)", "\\(\\frac{1}{\\)"]);
    assert.deepEqual([...math.querySelectorAll(".doc-math-block")].map((each) => each.textContent), ["\\[\\int_0^1 x\\,dx\\]", "\\[\\begin{align}\na &= b \\\\\nc &= d\n\\end{align}\\]"], "a numbered environment by itself too (0.5.5)");
    assert.equal(math.querySelector("[data-md-tex]"), null, "the marks a Markdown file has: none of a Gallery document's");
    // C6: a front matter's title and a different # heading: the heading kept in the body.
    const both = mainOf((await convert(await fixture("features/06-front-title-heading.md"))).text);
    assert.deepEqual([both.querySelector("h1.doc-title").textContent, both.querySelector(":scope > h1")?.textContent], ["开头属性的标题", "和属性标题不同的一级标题"]);
  }

  // ---------- visual blocks (0.5.2): a ```gallery fence is one code block of its language, its text kept ----------
  // A Markdown page's visual block (a ```gallery fence whose text starts with <, docs/render.md "A visual block's sanitizer") converts
  // into a Gallery document as the code block it is in the file: div.doc-code[data-language] of the fence's word as written (any
  // case, the kit's languageId reads it), its title row the fence's title="…", its text byte for byte (the <style>, the SVG, a blank
  // line, a line of three backticks that made its fence longer), in a quote and a list item too; nothing said lost, nothing of it
  // alive (a <style> or <svg> of the fence is escaped text in the document, never an element: the corpus loop's liveIn); a
  // ```gallery-card fence (the ChatGPT card nothing converted) and another tool's ```gallery of other text go the same way, whatever
  // the page draws of them.
  {
    const md = await fixture("features/26-visual.md");
    for (const dialect of [{}, VAULT]) {
      const made = await convert(md, { name: "26-visual.md", dialect });
      const where = dialect.obsidian ? "a vault" : "GitHub";
      assert.deepEqual(made.counts, [], `${where}: nothing lost`);
      const main = mainOf(made.text);
      const fences = [];
      const collect = (node) => {
        if (node.type === "code") fences.push(node);
        for (const child of node.children ?? []) collect(child);
      };
      collect(parseMarkdown(md).tree);
      assert.equal(fences.length, 8, `${where}: the fixture's fences`);
      const blocks = [...main.querySelectorAll(".doc-code")];
      assert.equal(blocks.length, fences.length, `${where}: a code block for each fence`);
      blocks.forEach((block, at) => {
        assert.equal(block.getAttribute("data-language"), fences[at].lang, `${where}: block ${at + 1}'s language as the fence wrote it`);
        assert.equal(block.querySelector("pre code").textContent, fences[at].value, `${where}: block ${at + 1}'s text byte for byte`);
      });
      assert.deepEqual(blocks.map((block) => block.getAttribute("data-language")), ["gallery", "gallery", "gallery", "gallery", "gallery", "gallery", "gallery", "gallery-card"]);
      assert.equal(blocks[1].querySelector(".doc-code-title").textContent, "季度概览", `${where}: the fence's title is the title row`);
      assert.ok(blocks[1].classList.contains("doc-code--notitle"), `${where}: showtitle=false hides it`);
      assert.deepEqual([blocks[2].closest("blockquote") !== null, blocks[3].closest("li") !== null], [true, true], `${where}: one in a quote, one in a list item`);
      assert.ok(!main.querySelector("style, svg, script, figure.doc-figure, .stat"), `${where}: none of the fences' HTML alive in the document`);
    }
    // The word in any case; no title row where the fence has none; an empty one and another tool's keep their words.
    const odd = mainOf((await convert("```Gallery\n<b>x</b>\n```\n\n```gallery\n```\n\n```gallery\nkey: value\n```\n")).text);
    assert.deepEqual([...odd.querySelectorAll(".doc-code")].map((block) => [block.getAttribute("data-language"), block.querySelector("pre code").textContent]), [["Gallery", "<b>x</b>"], ["gallery", ""], ["gallery", "key: value"]]);
  }

  // ---------- D16: the title marked with where it came from ----------
  for (const [name, source, text] of [["titles/没有标题行.md", "file", "没有标题行"], ["titles/属性有标题.md", "front-matter", "属性里的标题"], ["titles/和文件名一样.md", "heading", "和文件名一样"]]) {
    const made = await convert(await fixture(name), { name: path.basename(name) });
    const title = mainOf(made.text).querySelector("header h1.doc-title");
    assert.deepEqual([title.getAttribute("data-md-title"), title.textContent, [...title.attributes].map((each) => each.name).sort().join()], [source, text, "class,data-md-title"], name);
  }

  // ---------- the rule of what may live: HTML a block or a piece amid words, each kind read only with its source ----------
  {
    const BLOCKS = [
      "<script>alert(1)</script>",
      "<style>body { display: none }</style>",
      '<iframe src="https://example.com"></iframe>',
      '<svg>\n<circle r="1"/>\n</svg>',
      '<div onclick="alert(1)">点</div>',
      '<p><a href="javascript:alert(1)">链</a></p>',
      '<p><a href="&#106;avascript:alert(1)">实体</a></p>',
      '<img src="data:text/html,x">',
      '<form action="https://example.com"><input></form>',
      '<body style="display:none">',
      '<html class="x">',
      "<div>\n</main><p>x</p>\n</div>",
    ];
    for (const block of BLOCKS) {
      const made = await convert(`段一\n\n${block}\n\n段二\n`);
      const main = mainOf(made.text);
      const raw = main.querySelector("div.doc-md-raw");
      assert.deepEqual(liveIn(made.text), [], `${block}: nothing alive`);
      assert.equal(raw?.getAttribute("data-md-src"), block, `${block}: a read-only block of its source, byte for byte`);
      assert.equal(raw?.getAttribute("data-md-kind"), "html", block);
      assert.deepEqual([main.querySelector(":scope > p:first-of-type")?.textContent, main.querySelector(":scope > p:last-of-type")?.textContent], ["段一", "段二"], `${block}: the blocks around it as they were`);
      assert.deepEqual(made.counts, [], block);
    }
    // A comment left open (CommonMark's HTML block of it runs to the end of the file): read only, never a comment of the
    // document that would take in its footnotes, its </main> and all after.
    const open = await convert("段一[^1]\n\n<!-- 没有结尾的注释\n\n后面的字\n\n[^1]: 脚注\n");
    const openMain = mainOf(open.text);
    assert.ok(openMain.querySelector("div.doc-md-raw")?.getAttribute("data-md-src").startsWith("<!-- 没有结尾的注释\n\n后面的字"), open.text);
    const comments = [];
    const commentsIn = (node) => {
      for (const child of node.childNodes) {
        if (child.nodeType === 8) comments.push(child.data);
        commentsIn(child);
      }
    };
    commentsIn(documentOf(open.text));
    assert.deepEqual(comments, [], "no comment in the document");
    const INLINE = ["<script>x()</script>", "<style>p{}</style>", '<iframe src="x"></iframe>', '<img src="a.png" onerror="y">', '<a href="javascript:x">链</a>', '<svg><circle r="1"/></svg>', "<video src=\"a.mp4\"></video>"];
    for (const piece of INLINE) {
      const made = await convert(`字 ${piece} 字\n`);
      assert.deepEqual(liveIn(made.text), [], `${piece}: nothing alive`);
      const atom = mainOf(made.text).querySelector("span.doc-md-atom");
      assert.equal(atom?.getAttribute("data-md-src"), piece, `${piece}: an atom of its source`);
    }
    // What is safe as it is: written as the file has it.
    for (const [md, part] of [['<div align="center">\n<b>居中</b>\n</div>\n', '<div align="center">\n<b>居中</b>\n</div>'], ['字 <span style="color:red">红</span> 字\n', '<span style="color:red">红</span>'], ["<table><tr><td>格</td></tr></table>\n", "<table><tr><td>格</td></tr></table>"]]) {
      const made = await convert(md);
      assert.ok(bodyOf(made.text).includes(part), `${md}: as written`);
      assert.ok(!made.text.includes("doc-md-raw"), md);
    }
    // An element opened in one HTML block and closed in another (Markdown between them): each read only, as the Markdown page
    // shows them (its source, greyed), the Markdown between them as it is; a <div align> around paragraphs and headings alone
    // their alignment (052-md-align: a run, as the Markdown page reads it), no HTML of it left.
    const split = mainOf((await convert('<div title="x">\n\n**居中**\n\n</div>\n')).text);
    assert.deepEqual([...split.querySelectorAll(":scope > div.doc-md-raw")].map((raw) => raw.getAttribute("data-md-src")), ['<div title="x">', "</div>"]);
    assert.equal(split.querySelector(":scope > p > strong")?.textContent, "居中");
    const run = mainOf((await convert('<div align="center">\n\n**居中**\n\n## 标题\n\n</div>\n')).text);
    assert.deepEqual([...run.querySelectorAll(":scope > :not(header)")].map((child) => `${child.localName}.${child.className}`), ["p.doc-align-center", "h2.doc-align-center"]);
    assert.equal(run.querySelector(":scope > p > strong")?.textContent, "居中");
    // htmlVerdict on its own.
    assert.equal(htmlVerdict('<b>粗</b>', { inline: true }), "safe");
    assert.equal(htmlVerdict("<div>没有结尾"), "open");
    assert.equal(htmlVerdict("</div>"), "open");
    assert.equal(htmlVerdict("<!-- 好的 -->"), "safe");
    assert.equal(htmlVerdict("<!-- 坏的"), "open");
    assert.equal(htmlVerdict("<?php echo 1; ?>"), "safe", "a bogus comment closed at its >");
    assert.equal(htmlVerdict("<body>"), "safe", "a body start tag of no attribute gives the document nothing");
    assert.equal(htmlVerdict('<a href=" java\tscript:x">x</a>'), "unsafe");
    assert.equal(htmlVerdict('<div title="<script>">x</div>'), "safe", "words in an attribute are words");
    assert.equal(htmlVerdict("<p>x", {}), "open", "a paragraph left to close at the end of a block that is not closed itself");
    assert.equal(htmlVerdict("<div>x</div>", { inline: true }), "foreign");
  }

  // ---------- what is written as it is ends where it was put ----------
  {
    // An HTML block of CommonMark's sixth kind runs to a blank line, so it can stop inside its start tag (`<link title="`,
    // `<legend hidden`): read only, never a tag the next thing written (a comment between blocks, the next block's markup)
    // would complete with attributes of its own or take in; so too a comment block ended early (--!>) on a tag it leaves open.
    const LIVE = '<!-- " rel="stylesheet" href="https://evil.example/x.css" onload="alert(1)" -->';
    for (const [md, cut, children] of [
      [`# 笔记\n\n第一段。\n\n<link title="\n\n${LIVE}\n\n第二段。\n`, '<link title="', ["header", "p", "div", "p"]],
      ['# 笔记\n\n<base title="\n\n<!-- " href="https://evil.example/" -->\n\n![图](assets/p.png)\n', '<base title="', ["header", "div", "figure"]],
      ["# 笔记\n\n第一段。\n\n<legend hidden\n\n第二段。\n\n- 列表\n\n第三段。\n", "<legend hidden", ["header", "p", "div", "p", "ul", "p"]],
      ['# 笔记\n\n第一段。\n\n<link title="\n', '<link title="', ["header", "p", "div"]],
      [`段一\n\n<!-- a --!> <link title=" -->\n\n${LIVE}\n\n段二\n`, '<!-- a --!> <link title=" -->', ["header", "p", "div", "p"]],
    ]) {
      const made = await convert(md);
      const main = mainOf(made.text);
      assert.deepEqual(liveIn(made.text), [], `${cut}: nothing alive`);
      assert.ok([...main.querySelectorAll(":scope > div.doc-md-raw")].some((raw) => raw.getAttribute("data-md-src") === cut), `${cut}: read only, its source`);
      assert.deepEqual([...main.children].map((each) => each.localName), children, `${cut}: the blocks after it where they were`);
      assert.ok([...main.querySelectorAll("*")].every((each) => each.getAttributeNames().every((name) => /^[a-z][a-z0-9:-]*$/.test(name))), `${cut}: no markup read as an attribute`);
      assert.deepEqual(made.counts, [], `${cut}: nothing lost`);
    }
    for (const piece of ['<link title="', "<div title='", "<legend hidden", "<div", "<br ", "<a", "</", "<!", '<!-- a --!> <link title=" -->']) assert.equal(htmlVerdict(piece), "open", piece);
    assert.equal(htmlVerdict('<b title="', { inline: true }), "open");
    assert.equal(htmlVerdict("<br>"), "safe");
    // A last guard, whatever the rule lets through: a document that would hold something alive, or a piece written as it is
    // that the next thing written completes, is converted again with every piece of HTML read only; never written when even
    // that holds something alive.
    const guarded = async (md, change) => {
      let passes = 0;
      const made = await convert(md, { tamper: (main, { slots }) => passes++ === 0 && change(main, slots) });
      return { made, passes };
    };
    const ALIGNED = '<div align="center">居中</div>';
    for (const [label, change] of [
      ["alive", (main) => main.insertAdjacentHTML("beforeend", '<link rel="stylesheet" href="x.css" onload="alert(1)">')],
      ["completed by what follows", (main, slots) => { slots[0] = "<legend hidden"; }],
      ["main closed early", (main, slots) => { slots[0] = "</main><p>外面</p>"; }],
    ]) {
      const { made, passes } = await guarded(`${ALIGNED}\n\n正文\n`, change);
      assert.equal(passes, 2, `${label}: converted again`);
      assert.equal(made.strict, true, label);
      assert.deepEqual(liveIn(made.text), [], label);
      assert.equal(mainOf(made.text).querySelector(":scope > div.doc-md-raw")?.getAttribute("data-md-src"), ALIGNED, `${label}: its HTML read only`);
      assert.deepEqual([...mainOf(made.text).children].map((each) => each.localName), ["header", "div", "p"], label);
    }
    const body = await guarded(`${ALIGNED}\n\n正文\n`, (main, slots) => { slots[0] = '<body hidden>'; });
    assert.equal(body.passes, 2, "an attribute on <body>: converted again");
    assert.ok(!documentOf(body.made.text).body.hasAttribute("hidden"));
    await assert.rejects(convert("正文\n", { tamper: (main) => main.insertAdjacentHTML("beforeend", "<script>alert(1)</script>") }), /nothing written/);
  }

  // ---------- the checks: the words and the structure say what is broken ----------
  {
    // Nothing broken: no word of a wikilink's (its alias shown) counted lost, nor of a read-only piece.
    const wiki = await convert("[[笔记#标题|别名]] 和 <script>x</script> 字\n", { dialect: VAULT });
    assert.deepEqual(wiki.checks, { dropped: 0, structure: 0 });
    // Nor of a read-only piece whose source escapes what the tree reads plain (an alias's \| in a table's cell, a\_b, &amp;),
    // nor a :shortcode: left as written where no emoji is put (HTML's <kbd>, <code>, a <span> written as it is).
    for (const [md, options] of [
      ["| 名字 |\n| --- |\n| [[笔记\\|别名]] |\n", { dialect: VAULT }],
      ["看 [a\\_b](javascript:void(0)) 这里。\n", {}],
      ["看 [a &amp; b](javascript:x) 这里。\n", {}],
      ["按 <kbd>:smile:</kbd> 键。\n", {}],
      ["写 <code>:tada:</code> 就行。\n", {}],
      ["看 <span>:tada:</span> 这里。\n", {}],
    ]) {
      const made = await convert(md, options);
      assert.deepEqual([made.counts, made.checks], [[], { dropped: 0, structure: 0 }], md);
    }
    assert.ok(bodyOf((await convert("按 <kbd>:smile:</kbd> 键。\n")).text).includes("<kbd>:smile:</kbd>"), "no emoji in a key");
    // A nesting flattened, a cell's alignment taken away, a paragraph's words taken away: each said.
    const md = "> 一\n>\n> > 二\n\n| a | b |\n| :- | -: |\n| 1 | 2 |\n\n最后一段的字。\n";
    const flattened = await convert(md, { tamper: (main) => { const inner = main.querySelector("blockquote > blockquote"); inner.replaceWith(...inner.childNodes); } });
    assert.ok(flattened.checks.structure > 0 && keysOf(flattened.counts).structure > 0, JSON.stringify(flattened.counts));
    assert.deepEqual(chinese(flattened.counts.filter(([key]) => key === "structure")), [`结构有出入 ${flattened.checks.structure} 处`]);
    const unaligned = await convert(md, { tamper: (main) => main.querySelector("td.doc-align-right").classList.remove("doc-align-right") });
    assert.ok(unaligned.checks.structure > 0, "a cell's alignment");
    const cut = await convert(md, { tamper: (main) => [...main.querySelectorAll("p")].at(-1).remove() });
    assert.ok(cut.checks.dropped > 0 && keysOf(cut.counts).dropped > 0, JSON.stringify(cut.counts));
    const untouched = await convert(md, { tamper: () => {} });
    assert.deepEqual(untouched.counts, []);
  }

  // ---------- the file written ----------
  {
    // CRLF read as LF (a document's line ends are LF), a BOM away; the language: Chinese words the file language's, else English.
    const crlf = await convert("﻿---\r\ntitle: 甲\r\n---\r\n\r\n<div title=\"a\">\r\n乙\r\n</div>\r\n");
    assert.equal(propertiesOf(crlf.text)?.inner, "title: 甲");
    assert.ok(crlf.text.includes('<div title="a">\n乙\n</div>') && !crlf.text.includes("\r"), "LF");
    assert.match(crlf.text, /<html lang="zh-CN">/);
    assert.match((await convert("# Hello\n\nJust English.\n")).text, /<html lang="en">/);
    assert.match((await convert("# 你好\n", { lang: "ja" })).text, /<html lang="ja">/, "a language given");
    // Past 2 MB: converted, said (Gallery opens it read only).
    const large = await convert(`# 大\n\n\`\`\`\n${"一行代码\n".repeat(Math.ceil(GALLERY_EDIT_LIMIT / 12) + 10)}\`\`\`\n`);
    assert.deepEqual(keysOf(large.counts), { "large-out": 1 });
    assert.deepEqual(chinese(large.counts), ["转换出的文档超过 2 MB，Gallery 会只读打开它"]);
  }

  // ---------- the time it may take ----------
  {
    assert.equal(convertLimitOf(0), CONVERT_LIMIT.base);
    assert.equal(convertLimitOf(1_000_000), CONVERT_LIMIT.base + CONVERT_LIMIT.perMB);
    process.env.GALLERY_CONVERT_LIMIT = "1234";
    assert.equal(convertLimitOf(5_000_000), 1234, "the tests' one number");
    delete process.env.GALLERY_CONVERT_LIMIT;
    // Past its time: the import's way, held to the same time (its losses then said); past that too, failing with `limit`.
    const calls = [];
    const slowOnce = async (type, payload, options) => {
      calls.push({ legacy: Boolean(payload.legacy), limit: options?.limit });
      if (!payload.legacy) throw Object.assign(new Error("past its time"), { limit: "time" });
      return convertInWorker(payload);
    };
    const file = path.join(temporary, "慢.md");
    await fs.writeFile(file, "# 慢\n\n<!-- 注释 -->\n\n正文\n");
    const legacy = await convertDocument({ from: "markdown", to: "gallery-html", text: "# 慢\n\n<!-- 注释 -->\n\n正文\n", file, stem: "慢", root: temporary, run: slowOnce });
    assert.deepEqual(calls.map((call) => call.legacy), [false, true]);
    assert.ok(calls.every((call) => call.limit === convertLimitOf(20)), JSON.stringify(calls));
    assert.equal(legacy.lossless, false, "the import's way, its losses said");
    assert.ok(legacy.losses.length > 0);
    await assert.rejects(convertDocument({ from: "markdown", to: "gallery-html", text: "x\n", file, stem: "慢", root: temporary, run: async () => { throw Object.assign(new Error("past"), { limit: "time" }); } }), (error) => error.limit === "time");
    // An error of no time (a bug): no second try.
    let tries = 0;
    await assert.rejects(convertDocument({ from: "markdown", to: "gallery-html", text: "x\n", file, stem: "慢", root: temporary, run: async () => { tries++; throw new Error("broken"); } }));
    assert.equal(tries, 1);
    // The worker given a time: ended when it is up (its own worker, the shared one untouched).
    const started = Date.now();
    await assert.rejects(runJob("convert", { from: "markdown", to: "gallery-html", source: "# 甲\n", file: path.join(temporary, "甲.md"), stem: "甲" }, { limit: 5 }), (error) => error.limit === "time");
    assert.ok(Date.now() - started < 5000, "ended at once");
    const done = await runJob("convert", { from: "markdown", to: "gallery-html", source: "# 甲\n\n乙\n", file: path.join(temporary, "甲.md"), stem: "甲" }, { limit: 60_000 });
    assert.ok(done.text.includes("<p>乙</p>") && done.counts.length === 0, "within its time: done");
    // Kept for the next (its modules loaded), done again.
    const again = await runJob("convert", { from: "markdown", to: "gallery-html", source: "# 丙\n\n丁\n", file: path.join(temporary, "丙.md"), stem: "丙" }, { limit: 60_000 });
    assert.ok(again.text.includes("<p>丁</p>"), "the kept worker: done");
    // A process started with V8's heap flags (--max-old-space-size, which a worker given resourceLimits refuses): its workers start.
    const script = path.join(temporary, "flags.mjs");
    const jobs = pathToFileURL(path.join(here, "..", "..", "src", "transfer", "jobs.mjs")).href;
    await fs.writeFile(script, `import { runJob } from ${JSON.stringify(jobs)};\nconst timed = await runJob("convert", { from: "markdown", to: "gallery-html", source: "# 甲\\n", file: "甲.md", stem: "甲" }, { limit: 60000 });\nconst shared = await runJob("convert", { from: "markdown", to: "gallery-html", source: "# 乙\\n", file: "乙.md", stem: "乙" });\nprocess.stdout.write(String(timed.text.includes("甲") && shared.text.includes("乙")));\nprocess.exit(0);\n`);
    assert.equal(execFileSync(process.execPath, ["--max-old-space-size=1024", script], { encoding: "utf8", env: process.env }), "true");
  }

  // ---------- the embeds' pictures the server finds ----------
  {
    assert.deepEqual(wikiPictureNames("![[a.png]] ![[a.png|100]] ![[b.JPG]] ![[笔记]] ![[c.png#x]] [[d.png]]"), ["a.png", "b.JPG", "c.png"]);
    const found = await wikiTargetsOf("![[a.png]] ![[b.png]]", path.join(temporary, "库", "子", "笔记.md"), (name) => (name === "a.png" ? path.join(temporary, "库", "附件", "a.png") : null));
    assert.deepEqual(found, { "a.png": "../附件/a.png" });
    assert.deepEqual(await wikiTargetsOf("![[a.png]]", "x.md", null), {});
  }

  // ---------- a folder's conversion: its dialect and its embeds' pictures handed to it ----------
  {
    const quiet = { warn() {}, info() {} };
    const lifecycle = createDocumentLifecycle({ files: sharedFileRegistry(), states: (await import("../../src/server/document-states.mjs")).createDocumentStates(), logger: quiet, convertRun: (type, payload) => convertInWorker(payload) });
    const open = [];
    const folder = async (name, source) => {
      const root = path.join(temporary, name);
      await fs.cp(source, root, { recursive: true });
      const runtime = createFolderRuntime({ id: `fp-${newFolderId()}`, root, state: path.join(temporary, `${name}-state`), watch: false, logger: quiet, lifecycle });
      await runtime.ready;
      open.push(runtime);
      return { root, runtime, idAt: (relative) => runtime.store().list().find((doc) => doc.path === relative)?.id ?? null };
    };
    try {
      const vault = await folder("库", path.join(FIXTURES, "Obsidian 库"));
      const done = await lifecycle.convert(vault.runtime.side(), { fileId: vault.idAt("标注.md"), to: "gallery-html" });
      assert.equal(done.ok, true, JSON.stringify(done));
      assert.ok(!done.ask, `a vault's: no question (${JSON.stringify(done.losses)})`);
      const text = await fs.readFile(path.join(vault.root, "标注.html"), "utf8");
      const main = mainOf(text);
      assert.equal(main.querySelector("figure.doc-image > img")?.getAttribute("src"), "附件/图.png", "the embed's picture where the vault keeps it");
      assert.ok(main.querySelector('blockquote[data-md-callout="question"][data-md-fold="-"]') && main.querySelector("span.doc-highlight-yellow") && main.querySelector('span.doc-md-atom[data-md-kind="wikilink"]'), "the vault's dialect");
      const plain = await folder("普通", path.join(FIXTURES, "features"));
      const emoji = await lifecycle.convert(plain.runtime.side(), { fileId: plain.idAt("20-misc.md"), to: "gallery-html" });
      assert.equal(emoji.ok, true, JSON.stringify(emoji));
      assert.ok(!emoji.ask, JSON.stringify(emoji.losses));
      assert.ok((await fs.readFile(path.join(plain.root, "20-misc.html"), "utf8")).includes("表情 😄 和 👍。"), "GitHub's way: its shortcodes");
    } finally {
      for (const runtime of open) await runtime.close().catch(() => {});
    }
  }
  console.log("md-to-gallery: ok");
} finally {
  await fs.rm(temporary, { recursive: true, force: true }).catch(() => {});
}
