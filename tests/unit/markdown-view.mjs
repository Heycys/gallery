import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { parse } from "parse5";
import { JSDOM } from "jsdom";
import { shownSource } from "../../src/editor/source.mjs";
import { scan } from "../../src/editor/source/blocks.mjs";
import { anchorsOf, slugOf } from "../../src/formats/markdown/anchors.mjs";
import { markdownFindings, referencesOf, unitTags } from "../../src/formats/markdown/check.mjs";
import { frontMatterOf } from "../../src/formats/markdown/properties.mjs";
import { parseMarkdown, put, view } from "../../src/formats/markdown/index.mjs";
import { parseTree } from "../../src/formats/markdown/parse.mjs";
import { sanitizeHtml } from "../../src/formats/markdown/sanitize.mjs";
import { headingFor, linkTarget, wikiTarget } from "../../src/server/folder-links.mjs";
import { servedView } from "../../src/server/folder-view.mjs";

// The Markdown view in full (stage P1b; docs/folders.md "The page"):
// inline formulas by GitHub's rule, the read-only blocks and atoms as they show (an HTML block's safe preview, a
// badge's picture, an inline element's preview), the XSS corpus (no live script, no handler, no address of another
// scheme in any view), the front matter's bar, Obsidian's dialect (wikilinks, embeds, soft breaks as breaks; a vault's labels,
// [[ ]], HTML comments and footnotes' references to none, S4 of the Obsidian alignment, its #tags, S6, its task statuses, S7, outside a vault as before), GitHub's
// heading anchors, where a link leads (server/folder-links.mjs) and the page as served (server/folder-view.mjs). Every
// view here keeps the four rules: determined, the editor's fixed point, an id on every unit, the map exact.

const OBSIDIAN = { wikilinks: true, breaks: true };
const options = (dialect = {}) => ({ doc: "abcd1234", name: "note.md", dialect });

// The four rules (3.4 of the plan) and G1, on `md` in `dialect`; the view returned.
function checked(md, dialect = {}, label = md.slice(0, 40)) {
  const first = view(md, options(dialect));
  assert.equal(view(md, options(dialect)).text, first.text, `${label}: the same twice`);
  assert.equal(shownSource(first.text).text, first.text, `${label}: the editor's fixed point`);
  const scanned = scan(first.text);
  assert.ok(scanned.units.every((unit) => unit.blockId), `${label}: an id on every unit`);
  assert.deepEqual(scanned.locks, [], `${label}: no text block locked`);
  assert.deepEqual(first.stats.imprecise, [], `${label}: every text node lines up with its source`);
  assert.equal(put(md, first, first.text).file, md, `${label}: put of the view unchanged gives the file`);
  // Each mapped character reads from the source it says.
  const source = parseMarkdown(md).md;
  for (const block of first.blocks) {
    const shown = [...new JSDOM(`<div>${first.text.slice(block.at, block.end)}</div>`).window.document.querySelector("div").childNodes]
      .flatMap(function textOf(node) { return node.nodeType === 3 ? [node.data] : node.matches?.("span") ? [] : [...node.childNodes].flatMap(textOf); }).join("");
    assert.equal(shown.length, block.from.length, `${label}: a mapped character for each shown`);
    for (let index = 0; index < block.from.length; index++) {
      const [from, to] = [block.from[index], block.to[index]];
      if (from < 0 || to - from !== 1 || /[\r\n]/.test(source.slice(from, to))) continue;
      assert.equal(source.slice(from, to), shown[index], `${label}: character ${index} reads from ${from}`);
    }
  }
  return first;
}

// ---------- inline formulas: one $ by GitHub's rule, $$ always ----------
{
  const formulas = (md) => {
    const found = [];
    const walk = (node) => (node.type === "inlineMath" ? found.push(node.value) : (node.children ?? []).forEach(walk));
    walk(parseTree(md));
    return found;
  };
  assert.deepEqual(formulas("面积是 $x^2$，周长 $4x$。"), ["x^2", "4x"]);
  assert.deepEqual(formulas("从 $0.28 降到 $0.20。"), [], "money: the closing $ follows a space");
  assert.deepEqual(formulas("${INSTANCE} 和 ${OTHER}"), [], "a template's ${…}: the closing $ follows a space");
  assert.deepEqual(formulas("$x$1"), [], "no formula when a digit follows the closing $");
  assert.deepEqual(formulas("$ x$ and $x $"), [], "no space inside the dollars");
  assert.deepEqual(formulas("$a $b$"), ["b"], "the next $ decides: one that cannot close leaves the first $ words, and opens in turn");
  assert.deepEqual(formulas("成本从 $0.28 降到 $0.20，公式是 $x^2$。"), ["x^2"], "money and a formula in one line");
  assert.deepEqual(formulas("$$x + 1$$ amid words, $$ y $$"), ["x + 1", "y"], "$$ is a formula always");
  assert.deepEqual(formulas(`price ${String.fromCharCode(92)}$x$`), [], "an escaped $ opens nothing");
  const money = checked("Costs $5 and *more* $6, then $x^2$.");
  assert.match(money.text, /Costs \$5 and <em>more<\/em> \$6, then <span class="doc-math-inline">\\\(x\^2\\\)<\/span>\./, "words and formats between failed dollars are read as ever");
}

// ---------- read-only blocks and atoms as they show ----------
{
  const v = checked([
    '<p align="center"><img src="logo.png" width="120" onerror="alert(1)"><br><b>Gallery</b></p>',
    "",
    "Badges [![npm](https://img.shields.io/npm/v/x.svg)](https://npmjs.com/x) [![ci](ci.svg)](https://ci.example)",
    "",
    "Press <kbd>Ctrl</kbd>+<kbd>K</kbd>, see <sub>small</sub> and <span title=\"t\">x</span>; a <img src=\"i.png\" alt=\"i\"> amid; a lone <span>tag",
    "",
    "</div>",
    "",
    "> - a list",
    "> - in a quote",
  ].join("\n"));
  assert.match(v.text, /<div class="doc-md-raw" data-md-kind="html"[^>]*><div class="doc-md-html" contenteditable="false"><p align="center"><img src="logo.png" width="120"><br><b><span class="doc-md-words">Gallery<\/span><\/b><\/p><\/div><\/div>/, "an HTML block: its safe preview, its words a span the page edits (stage P2e)");
  assert.match(v.text, /data-md-kind="link" data-md="[0-9a-f]{8}"><a href="https:\/\/ci.example"><img src="ci.svg" alt="ci"><\/a><\/span>/, "a badge: its picture in its link");
  assert.match(v.text, /Press <code>Ctrl<\/code>\+<code>K<\/code>, see <sub>small<\/sub>/, "a key and a subscript: their formats, their words editable (stage P2e)");
  assert.match(v.text, /<sub>small<\/sub>/);
  assert.match(v.text, /<span title="t">x<\/span>/, "a span with an attribute of the list kept");
  assert.match(v.text, /data-md-kind="html" data-md="[0-9a-f]{8}"><img src="i.png" alt="i"><\/span>/, "an inline <img>: the picture");
  assert.match(v.text, /data-md-kind="html" data-md="[0-9a-f]{8}" data-md-raw="">&lt;span><\/span>tag/, "a tag that closes nowhere: its source, marked raw");
  assert.match(v.text, /data-md-kind="html"[^>]*><pre contenteditable="false">&lt;\/div&gt;<\/pre>/, "an HTML block that shows nothing: its source");
  assert.match(v.text, /<blockquote data-block-id="[a-z0-9]{8}">\n<ul data-block-id="[a-z0-9]{8}">\n<li [^>]*>a list<\/li>/, "a quote holding a list: a box of it (stage P2e)");
  // A task is the item's, wherever it stands (the user's feedback of 2026-12-06: its box was a read-only atom amid its
  // words): marked, its box the kit's where its marker would be, its words past the box; a list of tasks alone a to-do list.
  const task = checked("- [x] done\n- plain");
  assert.match(task.text, /<ul data-block-id="[a-z0-9]{8}">\n<li data-md-task data-checked data-block-id="[a-z0-9]{8}">done<\/li>\n<li data-block-id="[a-z0-9]{8}">plain<\/li>/, "a task amid plain items: an item marked a task, ticked, its words past its box");
  assert.ok(!task.text.includes("doc-md-atom"), "no atom of its box");
  assert.match(checked("1. [ ] first\n2. second").text, /<ol data-block-id="[a-z0-9]{8}">\n<li data-md-task data-block-id="[a-z0-9]{8}">first<\/li>/, "a task in a numbered list: marked so");
  assert.match(checked("- [ ] a\n- [X] b").text, /<ul class="doc-todo" data-block-id="[a-z0-9]{8}">\n<li data-md-task data-block-id="[a-z0-9]{8}">a<\/li>\n<li data-md-task data-checked data-block-id/, "tasks alone: a to-do list, each item marked a task");
}

// ---------- the XSS corpus: no live script, handler, frame, style or address of another scheme in any view ----------
const CORPUS = [
  "<script>window.__pwned = 1</script>",
  "<img src=x onerror=\"window.__pwned=1\">",
  "Inline <img src=x onerror=alert(1)> and <a href=\"javascript:alert(1)\">j</a>.",
  "[js](javascript:alert(1)) [vb](vbscript:msgbox) [data](data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==) [JS](JaVaScRiPt:alert(1)) [tab](java\tscript:alert(1))",
  "![d](data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9YWxlcnQoMSk+) ![j](javascript:alert(1))",
  "<svg><script>alert(1)</script><a xlink:href=\"javascript:alert(1)\">x</a></svg>",
  "<svg onload=alert(1)>",
  "<iframe src=\"https://evil.example\" srcdoc=\"<script>alert(1)</script>\"></iframe>",
  "<style>body{display:none}</style><link rel=stylesheet href=x>",
  "<object data=\"x.swf\"></object><embed src=\"x.swf\"><form action=\"https://evil.example\"><input name=a><button>go</button></form>",
  "<div onclick=\"alert(1)\" style=\"background:url(javascript:alert(1))\">click</div>",
  "<a href=\" javascript:alert(1)\">space</a> <a href=\"&#106;avascript:alert(1)\">entity</a>",
  "<details open ontoggle=alert(1)><summary>s</summary>x</details>",
  "<meta http-equiv=refresh content=\"0;url=https://evil.example\"><base href=\"https://evil.example/\">",
  "<math><mtext><table><mglyph><style><img src=x onerror=alert(1)>",
  "<template><script>alert(1)</script></template><noscript><img src=x onerror=alert(1)></noscript>",
  "![up](../../outside.png) and <img src=\"../../../etc/passwd.png\">",
];
{
  const DANGEROUS = new Set(["script", "style", "iframe", "frame", "object", "embed", "form", "input", "button", "base", "meta", "link", "svg", "math", "template", "noscript"]);
  const KIT_SCRIPTS = 0;
  for (const md of CORPUS) {
    for (const dialect of [{}, OBSIDIAN]) {
      const v = checked(md, dialect, `xss ${md.slice(0, 30)}`);
      const page = parse(v.text);
      let scripts = KIT_SCRIPTS;
      const walk = (node) => {
        for (const child of node.childNodes ?? []) {
          if (child.tagName) {
            if (DANGEROUS.has(child.tagName)) {
              if (child.tagName === "script") scripts++;
              assert.fail(`${md}: no <${child.tagName}> in the view: ${v.text}`);
            }
            for (const { name, value } of child.attrs) {
              assert.ok(!/^on/i.test(name), `${md}: no handler (${name})`);
              assert.ok(!["style", "srcdoc", "formaction", "xlink:href", "action"].includes(name), `${md}: no ${name}`);
              if (["href", "src"].includes(name)) assert.ok(/^(?:https?:|mailto:|[^:]*$)/i.test(value.replace(/[\s\u0000-\u001f]/g, "")), `${md}: no address of another scheme (${name}="${value}")`);
            }
          }
          walk(child);
          if (child.content) walk(child.content);
        }
      };
      // What the file's text became: the page's main (its head is the view's own: a charset and a title).
      const find = (node) => (node.tagName === "main" ? node : (node.childNodes ?? []).map(find).find(Boolean) ?? null);
      walk(find(page));
      assert.equal(scripts, 0);
    }
  }
  // The same through the sanitizer alone, in a block and amid words.
  for (const html of ["<scr<script>ipt>alert(1)</script>", "<a href=javascript:alert(1)>x</a>", "<img src=\"data:image/png;base64,AAAA\">"]) {
    for (const inline of [false, true]) {
      const { html: out } = sanitizeHtml(html, { inline });
      assert.ok(!/<script|javascript:|data:/i.test(out), `${html} (${inline ? "inline" : "block"}): ${out}`);
    }
  }
  assert.equal(sanitizeHtml("<p>a</p><div>b</div>", { inline: true }).html, "ab", "amid words: no block element");
  assert.equal(sanitizeHtml('<a href="x"><a href="y">z</a></a>', { inline: true, links: false }).html, "z", "inside a link: no link");
  assert.equal(sanitizeHtml("<table><caption>c</caption><tr><td>1</td></tr></table>").html, "<table><tbody><tr><td>1</td></tr></tbody></table>", "what is no part of a table on the list goes whole");
  // MF-15 (MF-10's third look, the file page's share): read as what a <div> holds, not parse5's <template>: a table's part outside
  // a table is a tag taken away alone, its words kept in the order they are written (a <template> made `<tr> is a row; it holds
  // <td> cells.` a row of the last of its words with the others after it, and lost every word after a <col>).
  for (const [html, words] of [
    ["<tr> is a row; it holds <td> cells.", " is a row; it holds  cells."], ["<col> sets a column; more words", " sets a column; more words"],
    ["<td>cell</td> after", "cell after"], ["<tbody>x</tbody>y", "xy"], ["<th>h</th><td>d</td>", "hd"], ["<caption>c</caption> d", "c d"],
  ]) {
    for (const options of [{}, { inline: true }, { words: true }]) {
      const { html: out } = sanitizeHtml(html, options);
      assert.equal(out.replace(/<[^>]*>/g, ""), words, `${html} ${JSON.stringify(options)}: ${out}`);
      assert.ok(!/<(?:tr|td|th|tbody|col|caption)\b/.test(out), `${html} ${JSON.stringify(options)}: no table part outside a table: ${out}`);
    }
  }
  assert.equal(sanitizeHtml("<table><tr><td>a <b>b</b></td><td>c</td></tr></table>").html, "<table><tbody><tr><td>a <b>b</b></td><td>c</td></tr></tbody></table>", "a table's own parts stay in it");
}

// ---------- the front matter's bar ----------
{
  const read = frontMatterOf("---\ntitle: \"周报\"\ntags: [工作, 'notes']\naliases:\n  - a\n  - b\nsummary: >\n  one\n  two\nnested:\n  key: value\n# a comment\ndate: 2026-12-05 # today\n---\n");
  assert.deepEqual(read.rows.map((row) => (row.kind === "comment" ? `# ${row.text}` : [row.key, row.type, row.text ?? row.items?.map((item) => item.text).join(", ") ?? row.children?.length])), [
    ["title", "text", "周报"], ["tags", "list", "工作, notes"], ["aliases", "list", "a, b"], ["summary", "text", "one two"], ["nested", "map", 1], "# a comment", ["date", "text", "2026-12-05"],
  ], "the front matter read as its properties (tests/unit/front-matter.mjs in full)");
  assert.deepEqual(frontMatterOf("+++\ntitle = \"T\"\ntags = [\"a\", \"b\"]\n[table]\nkey = 1\n+++\n").rows.map((row) => row.key), ["title", "tags", "table"]);
  const v = checked("---\ntitle: 周报\ntags: [a, b]\nauthor: me\nstatus: draft\ndue: soon\n---\n\n正文。\n");
  assert.match(v.text, /<h1 class="doc-title">周报<\/h1><div class="doc-md-front" contenteditable="false" data-md-kind="yaml" data-md="[0-9a-f]{8}" data-md-model="[^"]+" data-more><details><summary><span class="doc-md-line">(?:<span class="doc-md-pair"><span class="doc-md-k">(?!title)[^<]+<\/span><span class="doc-md-v" data-type="\w+">.*?<\/span><\/span>){4}<span class="doc-md-more" hidden><\/span><\/span><\/summary><dl class="doc-md-props">(?:<div><dt>[^<]+<\/dt><dd>.*?<\/dd><\/div>){4}<\/dl><\/details><\/div><\/header>/, "a bar of its properties under the title (not the title, which the big title shows), the page counting what fits, all of them in its list");
  assert.equal(scan(v.text).units.length, 1, "the bar is no unit");
  checked("---\n---\n\nEmpty front matter.\n");
  checked("+++\ntitle = \"TOML\"\n+++\n\nText.\n");
}

// ---------- Obsidian's dialect: wikilinks, embeds, soft breaks as breaks ----------
{
  const md = [
    "# 笔记",
    "",
    "See [[Other note]], [[folder/Deep#Part two|the second part]] and [[#Local]].",
    "Escaped \\[\\[not a link]] stays words.",
    "",
    "![[diagram.png]]",
    "",
    "Amid words ![[icon.svg]] and ![[Other note]].",
    "",
    "| a | b |",
    "|---|---|",
    "| [[x\\|alias]] | 2 |",
  ].join("\n");
  const plain = checked(md, {}, "without the dialect");
  assert.ok(!plain.text.includes("data-md-href"), "no wikilink without the dialect");
  assert.match(plain.text, /See \[\[Other note\]\]/);
  const v = checked(md, OBSIDIAN, "Obsidian");
  assert.match(v.text, /<span class="doc-md-atom" data-md-kind="wikilink" data-md="[0-9a-f]{8}" data-md-href="Other note">Other note<\/span>/);
  assert.match(v.text, /data-md-href="folder\/Deep#Part two">the second part<\/span>/, "an alias shows");
  assert.match(v.text, /data-md-href="#Local">Local<\/span>/);
  assert.match(v.text, /Escaped \[\[not a link\]\] stays words\./, "an escaped one stays words");
  assert.match(v.text, /<figure class="doc-image" data-block-id="[a-z][a-z0-9]{7}"><img src="diagram.png" alt="diagram.png" data-md-wiki=""><figcaption><\/figcaption><\/figure>/, "an embed of a picture alone: a picture block, found as Obsidian finds it");
  assert.match(v.text, /data-md-kind="embed" data-md="[0-9a-f]{8}"><img src="icon.svg" alt="icon.svg" data-md-wiki=""><\/span>/, "an embed amid words: its picture");
  assert.match(v.text, /data-md-kind="embed" data-md="[0-9a-f]{8}" data-md-href="Other note">Other note<\/span>/, "an embed of a note: a link to it");
  assert.match(v.text, /data-md-href="x">alias<\/span>/, "in a table, a bar written \\|");
  assert.match(v.text, /and <span[^>]*data-md-href="#Local">Local<\/span>\.<br>Escaped/, "a soft line break shown as one");
  assert.ok(view("# [[Linked]] title\n", options(OBSIDIAN)).title.source !== "heading", "a heading holding a wikilink is no plain title");
  const lines = checked("one\ntwo\n> three\n> four\n- five\n  six\n", { breaks: true }, "breaks");
  assert.match(lines.text, /one<br>two/);
  assert.match(lines.text, /three<br>four/);
  assert.match(lines.text, /five<br>six/);
}

// ---------- an Obsidian vault's small bits (S4 ob-view-bits): a wikilink's label, [[ ]], HTML comments, [^nope] ----------
{
  const VAULT = { ...OBSIDIAN, obsidian: true };
  const inMain = (v) => v.text.slice(v.text.indexOf("</header>") + "</header>".length, v.text.indexOf("</main>"));
  const labels = (v) => [...inMain(v).matchAll(/data-md-kind="(?:wikilink|embed)"[^>]*>([^<]*)<\/span>/g)].map((found) => found[1]);
  // A wikilink's label as Obsidian's reading view shows it (E4): each heading after " > ", a leading # none; an alias as written; a
  // target with its extension as written (E27, the corpus's edge/Links L5: [[Inlines.md]] "Inlines.md").
  assert.deepEqual(labels(checked("[[A#B]] [[A#B#C]] [[#Local]] [[A#^id]] [[A|x|y]] [[A.md#B]] ![[doc.pdf#page=3]] [[Inlines.md]] [[edge/Inlines]]\n", VAULT)), ["A > B", "A > B > C", "Local", "A > ^id", "x|y", "A.md > B", "doc.pdf > page=3", "Inlines.md", "edge/Inlines"]);
  // [[ ]] (E23): no target, words as written; [[ Note ]] a link to Note still.
  const empty = checked("[[ Note ]] [[]] [[ ]] [[ |x]] end\n", VAULT);
  assert.match(inMain(empty), /data-md-href="Note">Note<\/span> \[\[\]\] \[\[ \]\] \[\[ \|x\]\] end<\/p>/, "[[ ]] and [[ |x]] are words");
  const listed = "段 [[ ]] 和 [[A]]\n\n<!-- 注释 -->\n";
  assert.deepEqual(referencesOf(parseMarkdown(listed), { dialect: VAULT }).map((each) => each.target), ["A"], "gallery check: [[ ]] names nothing");
  assert.deepEqual(markdownFindings(parseMarkdown(listed), view(listed, options(VAULT))), [], "nor says anything of a comment's block, as of one amid words");
  assert.ok([...unitTags(view(listed, options(VAULT)).text).values()].some((tag) => tag.name === "HTML 注释（只读）"), "gallery read --map names it");
  assert.equal(put("[[ ]] 中间 x\n", view("[[ ]] 中间 x\n", options(VAULT)), view("[[ ]] 中间 x\n", options(VAULT)).text.replace("中间 x", "中间 xy")).file, "[[ ]] 中间 xy\n", "typed beside [[ ]]: its bytes as they were (no \\[\\[)");

  // The big title (S4's check): a heading 1 holding an atom is none, its words typed beside the atom where the file has them; one of
  // [[ ]] or an escaped [^x] is words alone, so a title. Outside a vault [^nope] is words, the heading the title as before.
  const noteTitle = view("# 标题[^nope]\n\n正文。\n", options(VAULT));
  assert.equal(noteTitle.title.source, "file", "a vault's # 标题[^nope]: the title the file's name");
  assert.match(inMain(noteTitle), /^\n<h1 data-block-id="[a-z][a-z0-9]{7}">标题<span class="doc-md-atom" data-md-kind="footnote-undefined"[^>]*>nope<\/span><\/h1>\n<p /, "the heading in the text, its atom");
  assert.ok(noteTitle.text.includes("<title>note</title>"), "the tab's title the file's name too");
  assert.equal(put("# 标题[^nope]\n\n正文。\n", noteTitle, noteTitle.text.replace(">标题<span", ">标题甲<span")).file, "# 标题甲[^nope]\n\n正文。\n", "typed beside the atom: written");
  assert.equal(view("# 标题[^nope]\n\n正文。\n", options({})).title.text, "标题[^nope]", "outside a vault: the title as before");
  assert.equal(view("# 标题\\[^nope\\]\n", options(VAULT)).title.text, "标题[^nope]", "an escaped one: words, the title");
  const spaced = view("# [[ ]] 标题\n\n正文。\n", options(VAULT));
  assert.equal(spaced.title.text, "[[ ]] 标题", "[[ ]] is words: the title");
  assert.equal(put("# [[ ]] 标题\n\n正文。\n", spaced, spaced.text.replace('<h1 class="doc-title">[[ ]] 标题', '<h1 class="doc-title">[[ ]] 标题丙')).file, "# [[ ]] 标题丙\n\n正文。\n", "typed in it: its bytes as they were");
  assert.equal(view("# [[A]] 标题\n", options(VAULT)).title.source, "file", "a wikilink: none, as before");
  // A comment the page shows opens the document (H3, S4's check): the heading 1 after it stays where the file has it, below it,
  // the title the file's name (Obsidian's inline title is the name, then the comment, then the heading); Gallery's own note none.
  const lint = "<!-- markdownlint-disable -->\n# 大标题\n\n正文。\n";
  const linted = checked(lint, VAULT, "a comment before the heading");
  assert.equal(linted.title.source, "file");
  assert.match(inMain(linted), /^\n<div class="doc-md-raw" data-md-kind="comment"[^>]*><pre contenteditable="false">&lt;!-- markdownlint-disable --&gt;<\/pre><\/div>\n<h1 data-block-id="[a-z][a-z0-9]{7}">大标题<\/h1>\n<p /, "the comment, then the heading, as in the file");
  assert.equal(put(lint, linted, linted.text.replace(/<h1 class="doc-title"><\/h1>/, '<h1 class="doc-title">甲</h1>')).file, "# 甲\n\n" + lint, "words typed in the title: a heading 1 put first, as for any file of no heading");
  assert.equal(view(lint, options({})).title.text, "大标题", "outside a vault (the comment hidden): the heading the title as before");
  assert.equal(view(lint, { ...options(VAULT), page: false }).title.text, "大标题", "a conversion's reading (page: false) the same");
  assert.equal(view("<!-- gallery\n{}\n-->\n# 大标题\n", options(VAULT)).title.text, "大标题", "Gallery's own note shows nowhere: the heading the title");

  // HTML comments (H3, as Obsidian's live preview shows them): one amid words the atom it always was, a block of them a read-only
  // block showing its source, one opening an HTML block a span of its preview; Gallery's own note of its tables never.
  const md = "前<!-- 行内 -->后\n\n<!-- 一段 -->\n\n<!-- c --> after\n\n> 引用\n>\n> <!-- 引用里\n> 两行 -->\n\n| a |\n| --- |\n| 1 |\n\n<!-- gallery\n{\"table\":1,\"head\":[\"a\"],\"wide\":\"on\"}\n-->\n";
  const v = checked(md, VAULT, "a vault's comments");
  const shown = inMain(v);
  assert.match(shown, /前<span class="doc-md-atom" data-md-kind="comment" data-md="[0-9a-f]{8}" data-md-raw="">&lt;!-- 行内 --><\/span>后/, "amid words: the atom");
  assert.match(shown, /<div class="doc-md-raw" data-md-kind="comment" data-md="[0-9a-f]{8}" data-block-id="[a-z][a-z0-9]{7}"><pre contenteditable="false">&lt;!-- 一段 --&gt;<\/pre><\/div>/, "a block of comments: a read-only block of its source");
  assert.match(shown, /<div class="doc-md-html" contenteditable="false"><span class="doc-md-comment">&lt;!-- c --&gt;<\/span> <span class="doc-md-words">after<\/span><\/div>/, "an HTML block opening with one: the comment in its preview, its words edited");
  assert.match(shown, /<pre contenteditable="false">&lt;!-- 引用里\n两行 --&gt;<\/pre>/, "in a quote: its words, the quote's marks not");
  assert.ok(!shown.includes("&lt;!-- gallery") && shown.includes('data-doc-wide="on"'), "Gallery's own note: read, never shown");
  assert.equal(view("段\n\n<!-- gallery\n-->\n", options(VAULT)).text.includes('data-md-kind="comment"'), false, "one emptied of its looks neither");
  assert.ok(inMain(view("<!-- gallery -->\n\n段\n", options(VAULT))).includes('data-md-kind="comment"'), "a comment of one line that says gallery is the file's own");
  // Written back: opening it writes nothing (checked), each typed beside, deleted alone, moved whole.
  const typed = (from, to) => put(md, v, v.text.replace(from, to));
  assert.equal(typed(">前<", ">前改<").file, md.replace("前", "前改"), "typed beside the inline comment: its bytes as they were");
  assert.equal(typed(/<div class="doc-md-raw" data-md-kind="comment"[^>]*><pre[^>]*>&lt;!-- 一段 --&gt;<\/pre><\/div>\n/, "").file, md.replace("<!-- 一段 -->\n\n", ""), "the block deleted: its bytes alone");
  assert.equal(typed(/<span class="doc-md-atom" data-md-kind="comment"[^>]*>[^<]*<\/span>/, "").file, md.replace("<!-- 行内 -->", ""), "the atom deleted: its bytes alone");
  assert.equal(typed(">after<", ">after2<").file, md.replace("--> after", "--> after2"), "the HTML block's words typed: the comment as it was");
  // A conversion's reading (page: false): hidden as GitHub hides them, the option kept with the view.
  const hidden = view(md, { ...options(VAULT), page: false });
  assert.ok(!/<div class="doc-md-raw" data-md-kind="comment"/.test(hidden.text), "page: false: no block of them");
  assert.ok(!hidden.text.includes("doc-md-comment") && hidden.options.page === false && v.options.page === undefined, "nor in a preview; the option with the view, a vault's default none");

  // A footnote's reference to no footnote (G4): its label, a read-only atom, its source as written; an escaped one words.
  const notes = checked("x[^nope] \\[^esc] y[^1] [[a[^b]]]\n\n[^1]: one\n", VAULT, "a vault's footnotes");
  assert.match(inMain(notes), /<p data-block-id="[a-z][a-z0-9]{7}">x<span class="doc-md-atom" data-md-kind="footnote-undefined" data-md="[0-9a-f]{8}">nope<\/span> \[\^esc\] y<span class="doc-md-atom" data-md-kind="footnote" data-md="[0-9a-f]{8}" data-md-fn="1"><sup>1<\/sup><\/span>/, "[^nope]: its label; [^1] a footnote's reference as ever");
  const nope = "未定义[^nope]。\n";
  const nopeView = view(nope, options(VAULT));
  assert.equal(put(nope, nopeView, nopeView.text.replace("未定义", "未定义的")).file, "未定义的[^nope]。\n", "typed beside it: its bytes as they were");
  assert.equal(put(nope, nopeView, nopeView.text.replace(/<span class="doc-md-atom" data-md-kind="footnote-undefined"[^>]*>nope<\/span>/, "")).file, "未定义。\n", "deleted: its bytes alone");
  const plainNope = view(nope, options({}));
  assert.equal(put(nope, plainNope, plainNope.text.replace("未定义", "未定义的")).file, "未定义的[^nope]。\n", "outside a vault: words, as GitHub shows them");
  assert.ok(!plainNope.text.includes("footnote-undefined"));
  assert.match(view(nope, { ...options(VAULT), page: false }).text, /未定义\[\^nope\]。/, "a conversion's reading (page: false): words as written");

  // The counter-example: the same Markdown outside a vault draws what it drew before S4, byte for byte (main's view at 20b937527).
  const SAMPLE = ["# 样例", "", "[[A#B]] [[A#B#C]] [[#Local]] [[A#^id]] [[A|x|y]] [[ Note ]] [[]] [[ ]]", "", "a <!-- inline --> b, text[^nope] and x[^1].", "", "<!-- block -->", "", "<!-- c --> after", "", "| a |", "| --- |", "| 1 |", "", "[^1]: one", "", "<!-- gallery", '{"table":1,"head":["a"],"wide":"on"}', "-->", ""].join("\n");
  const github = checked(SAMPLE, {}, "S4's sample outside a vault");
  assert.equal(inMain(github), `
<p data-block-id="ukjmgzlt">[[A#B]] [[A#B#C]] [[#Local]] [[A#^id]] [[A|x|y]] [[ Note ]] [[]] [[ ]]</p>
<p data-block-id="ofbmtd1z">a <span class="doc-md-atom" data-md-kind="comment" data-md="deca8a2d" data-md-raw="">&lt;!-- inline --></span> b, text[^nope] and x<span class="doc-md-atom" data-md-kind="footnote" data-md="1405c325" data-md-fn="1"><sup>1</sup></span>.</p>
<div class="doc-md-raw" data-md-kind="html" data-md="20d83e73" data-block-id="hwdrget5"><div class="doc-md-html" contenteditable="false"> <span class="doc-md-words">after</span></div></div>
<div class="doc-table-wrap" data-doc-wide="on" data-block-id="cmhe8j8n"><table class="doc-table"><thead><tr><th class="doc-bold doc-highlight-gray">a</th></tr></thead><tbody><tr><td>1</td></tr></tbody></table></div>
<section class="doc-md-footnotes" data-block-id="psssqbw7">
<div class="doc-md-footnote" data-md-footnote="1" data-block-id="p9ro2okj">
<p data-block-id="owfcz14k">one</p>
</div>
</section>
`, "outside a vault: the view as it was");
  assert.equal(view(SAMPLE, options({ wikilinks: false, breaks: false, obsidian: false })).text, github.text, "a dialect of none the same");
  // The safe preview's comments (sanitize.mjs `comments`): asked for alone, a bogus one none, none between a table's parts.
  assert.equal(sanitizeHtml("<!-- a --><p>b</p>", { comments: true }).html, '<span class="doc-md-comment">&lt;!-- a --&gt;</span><p>b</p>');
  assert.equal(sanitizeHtml("<!-- a --><p>b</p>").html, "<p>b</p>", "not asked: none, as before");
  assert.equal(sanitizeHtml("<?x><table><!-- t --><tr><td>1</td></tr></table>", { comments: true }).html.includes("doc-md-comment"), false);
}

// ---------- an Obsidian vault's #tags (S6 ob-tags): read-only atoms of their source, nothing of them outside a vault ----------
{
  const VAULT = { ...OBSIDIAN, obsidian: true };
  const inMain = (v) => v.text.slice(v.text.indexOf("</header>") + "</header>".length, v.text.indexOf("</main>"));
  const SAMPLE = "段 #标签 和 #嵌套/标签，**粗**#紧跟 `c`#码 [[A]]#链 x#no #123\n\n- 项 #列表\n\n> [!note] 题 #标注\n> 体 #正文\n\n| a |\n| --- |\n| #格 |\n\n## 节 #节\n\n%%注 #不是%% #是\n";
  const v = checked(SAMPLE, VAULT, "a vault's tags");
  const shown = inMain(v);
  assert.deepEqual([...shown.matchAll(/data-md-kind="tag" data-md="[0-9a-f]{8}">([^<]*)<\/span>/g)].map((found) => found[1]), ["#标签", "#嵌套/标签，", "#紧跟", "#码", "#链", "#列表", "#标注", "#正文", "#格", "#节", "#是"]);
  assert.equal(v.stats.atoms.tag, 11);
  // Each atom's source its own bytes (put.mjs writes it as them); a full-width comma is a name's (no ASCII punctuation).
  for (const block of v.blocks) for (const item of block.atomAt.filter((each) => each.kind === "tag")) assert.match(SAMPLE.slice(item.start, item.end), /^#[^\s#]+$/);
  // The counter-example: outside a vault, and a conversion's reading (page: false), words as before.
  const plain = checked(SAMPLE, OBSIDIAN, "the sample in a wikilinks folder");
  assert.ok(!plain.text.includes('data-md-kind="tag"'));
  assert.match(inMain(plain), /<p data-block-id="[a-z][a-z0-9]{7}">段 #标签 和 #嵌套\/标签，<strong>粗<\/strong>#紧跟 <code>c<\/code>#码 <span class="doc-md-atom" data-md-kind="wikilink"[^>]*>A<\/span>#链 x#no #123<\/p>/);
  assert.ok(!view(SAMPLE, options({})).text.includes('data-md-kind="tag"'));
  assert.ok(!view(SAMPLE, { ...options(VAULT), page: false }).text.includes('data-md-kind="tag"'));
}

// ---------- an Obsidian vault's task statuses (S7 ob-task-states): `[/]` `[?]` `[-]` `[>]` done tasks, words outside a vault ----------
{
  const VAULT = { ...OBSIDIAN, obsidian: true };
  const inMain = (v) => v.text.slice(v.text.indexOf("</header>") + "</header>".length, v.text.indexOf("</main>")).replace(/ data-block-id="[a-z0-9]{8}"/g, "");
  const boxes = (v) => v.units.filter((unit) => unit.box !== undefined).map((unit) => unit.box);
  // Any one character but a space is a done task (the alignment's F5: Obsidian's reading view, `is-checked`), its words past its box,
  // its character on the item (data-md-task-char, escaped as any attribute) and its unit (put.mjs's); `[ ]` `[x]` `[X]` as ever.
  const SAMPLE = "- [ ] 未完成\n- [x] 完成\n- [/] 进行中\n- [?] 问号\n- [-] 取消\n- [>] 转发\n";
  const v = checked(SAMPLE, VAULT, "a vault's statuses");
  assert.equal(inMain(v), '\n<ul class="doc-todo">\n<li data-md-task>未完成</li>\n<li data-md-task data-checked>完成</li>\n<li data-md-task data-checked data-md-task-char="/">进行中</li>\n<li data-md-task data-checked data-md-task-char="?">问号</li>\n<li data-md-task data-checked data-md-task-char="-">取消</li>\n<li data-md-task data-checked data-md-task-char=">">转发</li>\n</ul>\n');
  assert.deepEqual(boxes(v), ["/", "?", "-", ">"], "each status its unit's, GFM's none");
  // What is no task (SP:2004–2020, the corpus's Blocks.md): `[]`, `[ab]`, a box with nothing after it, no space after it, two units.
  const words = checked("- [/]\n- [ab] 两个\n- [] 空\n- [/]紧挨\n- [🔥] 火\n- [　] 全角空格\n", VAULT, "a vault's boxes that are none");
  assert.equal(inMain(words), "\n<ul>\n<li>[/]</li>\n<li>[ab] 两个</li>\n<li>[] 空</li>\n<li>[/]紧挨</li>\n<li>[🔥] 火</li>\n<li>[　] 全角空格</li>\n</ul>\n");
  assert.deepEqual(boxes(words), []);
  // A NUL (micromark's U+FFFD, the page's HTML's in an attribute too), U+FFFD itself and a control character: no status, words. (A
  // NUL's words are shown U+FFFD, as anywhere in a file, inside a vault or out: the four rules held by the other two alone.)
  const controls = checked("- [\ufffd] 替\n- [\u0001] 控\n", VAULT, "a vault's boxes of U+FFFD, a control character");
  const nul = view("- [\u0000] 空\n", options(VAULT));
  assert.deepEqual([boxes(controls), /data-md-task/.test(inMain(controls)), boxes(nul), /data-md-task/.test(inMain(nul))], [[], false, [], false]);
  // Among plain items, in a numbered list, a quote, a callout, a CRLF file, beside a wikilink and a #tag: where it stands.
  assert.equal(inMain(checked("- 普通\n- [/] 中间\n\n1. 一\n2. [?] 二\n", VAULT)), '\n<ul>\n<li>普通</li>\n<li data-md-task data-checked data-md-task-char="/">中间</li>\n</ul>\n<ol>\n<li>一</li>\n<li data-md-task data-checked data-md-task-char="?">二</li>\n</ol>\n');
  assert.match(inMain(checked("> - [/] 引用\n>\n> [!note] 不是标注\n", VAULT)), /^\n<blockquote>\n?<ul class="doc-todo">\n<li data-md-task data-checked data-md-task-char="\/">引用<\/li>/);
  assert.match(inMain(checked("> [!note] 标注\n> - [-] 里面\n", VAULT)), /<ul class="doc-todo">\n<li data-md-task data-checked data-md-task-char="-">里面<\/li>\n<\/ul>/);
  const crlf = checked("- [>] 甲\r\n- [ ] 乙\r\n", VAULT, "CRLF");
  assert.deepEqual([boxes(crlf), /<li data-md-task data-checked data-md-task-char=">">甲<\/li>/.test(inMain(crlf))], [[">"], true]);
  assert.match(inMain(checked("- [?] 带 [[另一篇]] 和 #标签\n", VAULT)), /<li data-md-task data-checked data-md-task-char="\?">带 <span class="doc-md-atom" data-md-kind="wikilink"[^>]*>另一篇<\/span> 和 <span class="doc-md-atom" data-md-kind="tag"[^>]*>#标签<\/span><\/li>/);
  // Safe (GB's spec.test.ts `- ["] task`): a status that is a quote, a tag's bracket, an ampersand makes no attribute of its own, its value
  // escaped; the page reads back the character.
  for (const [md, written] of [['- ["] 任务\n', "&quot;"], ["- [<] 任务\n", "<"], ["- [&] 任务\n", "&amp;"], ["- [\\] 任务\n", "\\"]]) {
    const each = checked(md, VAULT, md);
    assert.equal(inMain(each), `\n<ul class="doc-todo">\n<li data-md-task data-checked data-md-task-char="${written}">任务</li>\n</ul>\n`, `${md}: a done task, nothing more`);
    assert.deepEqual(boxes(each), [md[3]]);
    const item = new JSDOM(each.text).window.document.querySelector("li");
    assert.deepEqual([...item.attributes].map((entry) => [entry.name, entry.value]), [["data-md-task", ""], ["data-checked", ""], ["data-md-task-char", md[3]], ["data-block-id", item.getAttribute("data-block-id")]], `${md}: its attributes`);
  }
  // The counter-example: outside a vault (a folder of wikilinks, of none) and in a conversion's reading of none, words as before.
  const plain = checked(SAMPLE, OBSIDIAN, "the statuses in a wikilinks folder");
  assert.equal(inMain(plain), '\n<ul>\n<li data-md-task>未完成</li>\n<li data-md-task data-checked>完成</li>\n<li>[/] 进行中</li>\n<li>[?] 问号</li>\n<li>[-] 取消</li>\n<li>[>] 转发</li>\n</ul>\n');
  assert.equal(view(SAMPLE, options({})).text, plain.text);
  assert.deepEqual(boxes(plain), []);
}

// ---------- GitHub's heading anchors ----------
{
  assert.equal(slugOf("Hello World"), "hello-world");
  assert.equal(slugOf("API (v2) — notes!"), "api-v2--notes");
  assert.equal(slugOf("中文标题：说明"), "中文标题说明", "full-width punctuation out, Chinese kept");
  assert.equal(slugOf("Emoji 🚀 launch"), "emoji--launch");
  assert.equal(slugOf("snake_case & kebab-case"), "snake_case--kebab-case");
  assert.deepEqual(anchorsOf(["A", "A", "A-1", "A"]), ["a", "a-1", "a-1-1", "a-2"], "repeated anchors counted as github-slugger counts them");
  const v = checked("# Title\n\n## Setup\n\nText.\n\n## Setup\n\n### `npm` 安装！\n\n> ## In a quote\n> - list\n");
  assert.deepEqual(v.headings.map(({ anchor, title }) => [anchor, title]), [["title", true], ["setup", false], ["setup-1", false], ["npm-安装", false], ["in-a-quote", false]]);
  assert.ok(v.headings[1].id && v.headings[2].id && v.headings[1].id !== v.headings[2].id && v.headings[4].id, "each heading's unit (one in a quote too, a quote a box of blocks: stage P2e)");
  assert.equal(headingFor(v.headings, "setup-1").id, v.headings[2].id);
  assert.equal(headingFor(v.headings, "user-content-setup").id, v.headings[1].id);
  assert.equal(headingFor(v.headings, "Setup").id, v.headings[1].id, "by its words");
  assert.equal(headingFor(v.headings, "npm 安装！", { wiki: true }).id, v.headings[3].id, "a wikilink's heading by its words");
  assert.equal(headingFor(v.headings, "nowhere"), null);
}

// ---------- where a link leads ----------
{
  assert.deepEqual(linkTarget("journal/a.md", "b.md#part"), { kind: "path", path: "journal/b.md", anchor: "part" });
  assert.deepEqual(linkTarget("journal/a.md", "../c%20d.md"), { kind: "path", path: "c d.md", anchor: "" });
  assert.deepEqual(linkTarget("journal/a.md", "/top.md"), { kind: "path", path: "top.md", anchor: "" });
  assert.deepEqual(linkTarget("journal/a.md", "#%E6%A0%87%E9%A2%98"), { kind: "path", path: "", anchor: "标题" });
  assert.deepEqual(linkTarget("a.md", "../outside.md"), { kind: "outside" });
  assert.deepEqual(linkTarget("a.md", "https://example.com"), { kind: "web", href: "https://example.com" });
  assert.deepEqual(linkTarget("a.md", "javascript:alert(1)"), { kind: "unsafe" });
  const docs = [{ id: "doc-a", path: "journal/Other note.md" }, { id: "doc-b", path: "folder/Deep.md" }, { id: "doc-c", path: "x/Same.md" }, { id: "doc-d", path: "y/same.md" }, { id: "doc-e", path: "journal/here.md" }, { id: "doc-f", path: "here.md" }];
  assert.equal(wikiTarget(docs, "a.md", "Other note").doc.id, "doc-a", "by its name, the one of that name");
  assert.equal(wikiTarget(docs, "a.md", "folder/Deep#Part|x").doc.id, "doc-b");
  assert.equal(wikiTarget(docs, "a.md", "folder/Deep#Part|x").heading, "Part");
  assert.deepEqual(wikiTarget(docs, "a.md", "same").ambiguous, ["x/Same.md", "y/same.md"], "several of that name: none");
  assert.equal(wikiTarget(docs, "journal/a.md", "here").doc.id, "doc-e", "the exact path from the note's folder first");
  assert.equal(wikiTarget(docs, "a.md", "here").doc.id, "doc-f", "then from the root");
  assert.deepEqual(wikiTarget(docs, "a.md", "#Local"), { doc: null, heading: "Local" });
  assert.deepEqual(wikiTarget(docs, "a.md", "Nowhere"), { missing: "Nowhere" });
}

// ---------- the page as served: pictures through the media route, the icon ----------
{
  const v = checked("![a](<assets/a b.png>)\n\nWords ![r](https://example.com/r.png) and ![[e.png]]\n\n<img src=\"./h.png\">\n", OBSIDIAN);
  const served = servedView(v.text, { docId: "doc-abcdefgh", icon: "📘" });
  assert.match(served, /<img src="\/__gallery\/folder\/file\/doc-abcdefgh\?src=assets%2Fa%20b.png" data-ge-src="assets\/a b.png" alt="a">/, "a relative picture: the media route, the address as written kept");
  assert.match(served, /<img src="https:\/\/example.com\/r.png" alt="r">/, "a web picture as it is");
  assert.match(served, /src="\/__gallery\/folder\/file\/doc-abcdefgh\?src=e.png&amp;wiki=1" data-ge-src="e.png"/, "an embed: found as Obsidian finds it");
  assert.match(served, /src="\/__gallery\/folder\/file\/doc-abcdefgh\?src=.%2Fh.png" data-ge-src=".\/h.png"/, "an HTML block's picture too");
  assert.match(served, /<header class="doc-header"><div class="doc-icon" data-md-icon="" data-ge-icon="📘">📘<\/div><h1 class="doc-title">/, "the icon first in the header, marked the page's own (its value with it)");
  assert.match(servedView(v.text, { docId: "doc-abcdefgh", icon: "/icons/airplane_blue.svg" }), /<div class="doc-icon" data-md-icon="" data-ge-icon="\/icons\/airplane_blue.svg" data-icon="\/icons\/airplane_blue.svg"><\/div>/);
  assert.match(servedView(v.text, { docId: "doc-abcdefgh", icon: "assets/icon-0123abcd.png" }), /<div class="doc-icon" data-md-icon="" data-ge-icon="assets\/icon-0123abcd.png"><img src="\/__gallery\/folder\/icon\?value=assets%2Ficon-0123abcd.png" alt=""><\/div>/);
  // Stage P2c: an empty big title says its file's name (data-ge-untitled), and whether 新建 gave that name (data-md-placeholder).
  assert.match(v.text, /<h1 class="doc-title"><\/h1>/, "a title of the file's name: no words in the h1");
  assert.match(servedView(v.text, { docId: "doc-abcdefgh", untitled: "note", placeholder: true }), /<h1 class="doc-title" data-ge-untitled="note" data-md-placeholder=""><\/h1>/);
  assert.match(servedView(v.text, { docId: "doc-abcdefgh", untitled: 'a "b"' }), /<h1 class="doc-title" data-ge-untitled="a &quot;b&quot;"><\/h1>/);
  assert.ok(!servedView(v.text, { docId: "doc-abcdefgh", icon: "<b>x</b>" }).includes("doc-icon"), "no icon of a value that is none");
  assert.equal(servedView(v.text, { docId: "doc-abcdefgh" }).replace(/src="[^"]*" data-ge-src="([^"]*)"/g, 'src="$1"'), v.text, "nothing else changes");
}

console.log("Markdown view (P1b): inline formulas by GitHub's rule, read-only blocks and atoms as they show, the XSS corpus, the front matter's bar, Obsidian's wikilinks, embeds and breaks (a vault's labels, [[ ]], comments, [^nope], #tags and task statuses, none of it outside one), GitHub's anchors, where links lead, the page as served; every view determined, the fixed point, ids, an exact map.");
