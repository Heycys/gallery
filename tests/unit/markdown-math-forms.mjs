import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { captureLayout, formulaParts, newFormula, prepareBlock } from "../../src/editor/page/core.mjs";
import { createCommits } from "../../src/editor/page/commit.mjs";
import { setProfile } from "../../src/editor/page/profile.mjs";
import { commitEdits, hashOf, instrument, shownSource } from "../../src/editor/source.mjs";
import { scan } from "../../src/editor/source/blocks.mjs";
import { markdownFindings } from "../../src/formats/markdown/check.mjs";
import { put, view } from "../../src/formats/markdown/index.mjs";
import { outlineOf } from "../../src/formats/markdown/outline-lines.mjs";
import { parseMarkdown } from "../../src/formats/markdown/parse.mjs";
import { renderView } from "../../src/formats/markdown/render.mjs";

// The spellings of a formula in a Markdown file (0.5.5: `\(x\)`, `\[x\]`, `$$x$$` alone on its line, `` $`x`$ ``, a ```math fence, `$$` on
// a line with its TeX; docs/folders.md "Inline formulas", "A formula block's spellings"): on the page the formula each is; an edit written
// in the file's own spelling; undone, the bytes there were; and whatever is none, the words it is, all of them.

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

// What a page shows, short: a formula block `[tex]`, an inline formula `(tex)`, a quote `"its blocks"`, a fold `{title: its blocks}`, code `` `code` ``,
// a list `<items>`, a table's cells `|a b|`, a read-only block `!words!`; any other block its words.
function shape(md, dialect = {}) {
  const { document } = new JSDOM(checked(md, dialect).text).window;
  const words = (node) => [...node.childNodes].map((each) => (each.nodeType === 3 ? each.data : each.matches?.(".doc-math-inline") ? `(${each.textContent.slice(2, -2)})` : each.matches?.("code") ? `\`${each.textContent}\`` : each.matches?.("br") ? "/" : words(each))).join("").replace(/\s+/g, " ").trim();
  const read = (node) => {
    if (node.matches(".doc-math-block")) return `[${node.textContent.slice(2, -2)}]`;
    if (node.matches("details.doc-details")) return `{${words(node.querySelector(".doc-details-summary-label"))}: ${all(node.querySelector(":scope > .doc-details-content"))}}`;
    if (node.matches("blockquote")) return `"${all(node)}"`;
    if (node.matches(".doc-table-wrap")) return `|${[...node.querySelectorAll("th, td")].map(words).join(" ")}|`;
    if (node.matches("ul, ol")) return `<${[...node.children].map((item) => (item.querySelector(".doc-math-block, details, blockquote, ul, ol") ? `${item.firstChild.nodeType === 3 ? item.firstChild.data.trim() : ""}${all(item)}` : words(item))).join(" ")}>`;
    if (node.matches(".doc-code")) return `\`${node.querySelector("code").textContent}\``;
    if (node.matches(".doc-md-raw")) return `!${words(node)}!`;
    return words(node);
  };
  const all = (box) => [...box.children].filter((node) => !node.matches(".doc-header, .doc-md-callout-title, .doc-math-inline, code, strong, em, br")).map(read).join(" ");
  return all(document.querySelector("main")).trim();
}

// ---------- the two that showed less than the file holds (0.5.4) ----------
{
  assert.equal(shape("$$ E = mc^2\n$$\n\n后\n"), "[E = mc^2] 后", "TeX beside the opening $$: shown");
  assert.equal(shape("$$\nE = mc^2 $$\n\n后面的正文\n\n- 一\n"), "[E = mc^2] 后面的正文 <一>", "a closing $$ beside its TeX: closed there, the rest of the note not taken in");
  assert.equal(shape("$$\nE = mc^2\n\n后面的正文\n\n- 一\n"), "$$ E = mc^2 后面的正文 <一>", "no closing $$: words, the rest of the note not taken in");
}

// ---------- reading: every spelling, wherever a block or words may stand ----------
{
  for (const [md, shown, vault = shown] of [
    // Blocks.
    ["$$x^2$$\n", "[x^2]"],
    ["前\n$$x^2$$\n后\n", "前 [x^2] 后"],
    ["$$x^2\n+ y$$\n\n后\n", "[x^2\n+ y] 后"],
    ["\\[ x^2 \\]\n", "[x^2]"],
    ["\\[\nx^2\n\\]\n\n后\n", "[x^2] 后"],
    ["\\[ x^2\n+ y \\]\n后\n", "[x^2\n+ y] 后"],
    ["\\[\n\\]\n", "[]"],
    ["```math\nx^2\n```\n", "[x^2]"],
    ["~~~math\nx^2\n\ny\n~~~\n", "[x^2\n\ny]"],
    ["\\begin{align}\na &= b \\\\\nc &= d\n\\end{align}\n\n后\n", "[\\begin{align}\na &= b \\\\\nc &= d\n\\end{align}] 后"],
    ["$$\nx^2\n\ny^2\n$$\n", "[x^2\n\ny^2]"],
    ["$$\na\n=\nb\n---\n$$\n\n后\n", "[a\n=\nb\n---] 后"],
    ["$$\r\nx^2 $$\r\n后\r\n", "[x^2] 后"],
    // In a quote, an item, a fold, a container of colons, a footnote.
    ["> $$ x^2\n> $$\n> 后\n", '"[x^2] 后"'],
    ["> $$ x^2\n\n后\n\n$$\ny\n$$\n", '"$$ x^2" 后 [y]'],
    ["- 项\n  \\[\n  x^2\n  \\]\n- 二\n", "<项[x^2] 二>"],
    ["- 项\n  $$\n  x^2\n- 二\n\n$$\ny\n$$\n", "<项 $$ x^2 二> [y]", "<项/$$/x^2 二> [y]"],
    ["<details><summary>折</summary>\n\n$$x^2$$\n\n</details>\n", "{折: [x^2]}"],
    ["::: details 折\n$$\nx^2 $$\n:::\n后\n", "{折: [x^2]} 后"],
    // One line of it that starts an item stays words of that item: nothing could go before or after a block there.
    ["- $$x^2$$\n- 二\n", "<(x^2) 二>"],
    // Inline.
    ["当 \\(x^2\\) 时，$`y_1`$ 和 $z$\n", "当 (x^2) 时，(y_1) 和 (z)"],
    ["**\\(x^2\\)** 和 **$y$**\n", "(x^2) 和 (y)"],
    ["# 题 \\(x^2\\)\n\n甲\n", "题 (x^2) 甲"],
    ["## 题 \\(x_1\\)\n", "题 (x_1)"],
    ["- [ ] \\(x^2\\) 做\n", "<(x^2) 做>"],
    ["| a | \\(x^2\\) |\n| - | - |\n| \\(a\\) | \\(n\\)-gram |\n", "|a (x^2) (a) (n)-gram|"],
    ["<details><summary>解 \\(q_1\\)</summary>\n\n甲\n\n</details>\n", "{解 (q_1): 甲}"],
    // Words: a price, a reference, escaped parentheses, an expression, a shell's, code, all of them there.
    ["价格 $5\n", "价格 $5"],
    ["\\[1\\]\n", "[1]"],
    ["\\[注\\] 说明\n", "[注] 说明"],
    ["\\[x\\]\n\n\\[2024\\]\n", "[x] [2024]"],
    ["甲[^1]\n\n\\[^1\\]\n\n[^1]: 注\n", "甲1 [^1] 注"],
    ["\\[1]: https://a.b/c\n", "[1]: https://a.b/c"],
    ["\\\\(x\\\\)\n", "\\(x\\)"],
    ["正则 \\(foo\\)、\\([0-9]+\\)，\\(见下\\)，f\\(x\\)，\\(AI\\)，\\(2024\\)\n", "正则 (foo)、([0-9]+)，(见下)，f(x)，(AI)，(2024)"],
    ["find . \\( -name a.md -o -name b.txt \\)\n", "find . ( -name a.md -o -name b.txt )"],
    ["`\\(x^2\\)` 和 `$$`\n\n```sh\necho $$\n```\n", "`\\(x^2\\)` 和 `$$` `echo $$`"],
    ["    $$\n    x\n    $$\n", "`$$\nx\n$$`"],
    ["shell_pid: $$\n\n后 $$ 前\n", "shell_pid: $$ 后 $$ 前"],
    ["$$ 美元\n\n后\n", "$$ 美元 后"],
    ["\\[ 甲\n\\]\n", "[ 甲 ]", "[ 甲/]"],
    ["\\begin{align}\nx \\label{a}\n\\end{align}\n", "\\begin{align} x \\label{a} \\end{align}", "\\begin{align}/x \\label{a}/\\end{align}"],
    ["```math wrap=true\nx^2\n```\n", "`x^2`"],
    // One that closes nowhere: words, and the formula after it the one it is.
    ["$$\nx^2\n\n中间的话。\n\n$$\ny^2\n$$\n\n后\n", "$$ x^2 中间的话。 [y^2] 后", "$$/x^2 中间的话。 [y^2] 后"],
    ["\\[\nx^2\n\n\\[\ny^2\n\\]\n", "[ x^2 [y^2]", "[/x^2 [y^2]"],
    ["$$x^2$$ 和 $$\n", "(x^2) 和 $$"],
  ]) {
    assert.equal(shape(md), shown, md);
    assert.equal(shape(md, OBSIDIAN), vault, `in a vault: ${md}`);
  }
  // The page's markup is the one `$$` on its own lines and `$x$` make; how the file marks an inline one is in an attribute of its own.
  const main = (md, dialect) => checked(md, dialect).text.replace(/^[\s\S]*<\/header>|<\/main>[\s\S]*$/g, "").replace(/ data-block-id="[^"]*"/g, "").trim();
  for (const dialect of [{}, OBSIDIAN]) {
    for (const md of ["$$x^2$$\n", "$$ x^2\n$$\n", "$$\nx^2 $$\n", "\\[x^2\\]\n", "\\[\nx^2\n\\]\n", "```math\nx^2\n```\n"]) assert.equal(main(md, dialect), main("$$\nx^2\n$$\n", dialect), md);
    assert.equal(main("甲 $x^2$ 乙\n", dialect), '<p>甲 <span class="doc-math-inline">\\(x^2\\)</span> 乙</p>');
    for (const [md, marks] of [["甲 \\(x^2\\) 乙\n", "\\(…\\)"], ["甲 $`x^2`$ 乙\n", "$`…`$"], ["甲 $$x^2$$ 乙\n", "$$…$$"]]) assert.equal(main(md, dialect), `<p>甲 <span class="doc-math-inline" data-md-tex="${marks}">\\(x^2\\)</span> 乙</p>`, md);
  }
}

// ---------- writing: its own spelling kept, what is beside it left alone; undone, the bytes there were ----------
{
  // `edits`, [what (a string, a pattern), by what] in the page's HTML (each once), written to `expected`, and taken back.
  const change = (md, edits, expected, label = expected, dialects = [{}, OBSIDIAN]) => {
    for (const dialect of dialects) for (const eol of ["\n", "\r\n"]) {
      const lined = (text) => text.replaceAll("\n", eol);
      const before = checked(lined(md), dialect);
      let html = before.text;
      for (const [from, to] of edits) {
        assert.equal(html.split(from).length, 2, `${label}: ${from} once in ${html.slice(html.indexOf("</header>"))}`);
        html = html.replace(from, (all) => (typeof to === "function" ? to(all) : to));
      }
      const removed = new Map();
      const out = put(lined(md), before, html, { removed });
      assert.ok(!out.refused, `${label}: written (${JSON.stringify(out.refused)})`);
      assert.equal(out.file, lined(expected), label);
      checked(out.file, dialect, label);
      const undone = put(out.file, out.view, before.text, { removed });
      assert.ok(!undone.refused, `${label}, undone: ${JSON.stringify(undone.refused)}`);
      assert.equal(undone.file, lined(md), `${label}: undone, the bytes there were`);
    }
  };
  const more = [["x^2", "x^2 + y"]];
  // A formula block: its TeX alone, where it stands.
  for (const md of ["$$x^2$$\n", "$$ x^2 $$\n", "$$ x^2\n$$\n\n后\n", "$$\nx^2 $$\n\n后\n", "$$x^2\n= z$$\n", "\\[ x^2 \\]\n", "\\[\nx^2\n\\]\n", "```math\nx^2\n```\n", "> 引\n> $$ x^2\n> $$\n", "- 项\n  \\[x^2\\]\n- 二\n", "\\begin{align}\nx^2\n\\end{align}\n", "::: tip 标\n$$x^2$$\n:::\n",
    "行内 \\(x^2\\) 完\n", "行内 \\( x^2 \\) 完\n", "行内 $`x^2`$ 完\n", "行内 $$x^2$$ 完\n", "行内 $x^2$ 完\n", "**\\(x^2\\)**\n", "- [ ] \\(x^2\\) 做\n", "- $$x^2$$\n", "| a | \\(x^2\\) |\n| - | - |\n| 1 | 2 |\n", "## 题 \\(x^2\\)\n", "甲[^1]\n\n[^1]: 注 \\(x^2\\)\n",
    // (One that starts a line of its paragraph: what is before it there stays.)
    "- 项\n  \\(x^2\\) 完\n", "> 引\n>   $x^2$ 完\n", "甲\n  $x^2$ 完\n",
    // (Blanks written as `&#x20;` at the end of an item's words over a block of it, as some programs export.)
    "- 甲 **$x^2$** &#x20;\n\n  $$\n  y\n  $$\n"]) change(md, more, md.replace("x^2", "x^2 + y"), `its TeX alone: ${md}`);
  change("$$x^2$$\n", [["x^2", "a = 1 \\\\\nb = 2"]], "$$a = 1 \\\\\nb = 2$$\n", "a second line in one of one line");
  change("> $$ x^2\n> $$\n", [["x^2", "a\n= b"]], "> $$ a\n> = b\n> $$\n", "and in a quote, under its marks");
  // What its spelling cannot hold: the one that can.
  change("$$x^2$$\n", [["x^2", "a = 1\n\nb = 2"]], "$$\na = 1\n\nb = 2\n$$\n", "a blank line in it: between $$ alone");
  change("\\[x^2\\]\n", [["x^2", "y"]], "\\[\ny\n\\]\n", "no TeX by itself in brackets on a line: between them on lines of their own");
  change("$$x^2$$\n", [["x^2", ""]], "$$\n\n$$\n", "emptied: an empty formula");
  change("行内 \\(x^2\\) 完\n", [["x^2", "12"]], "行内 $12$ 完\n", "an inline one of a number: in $");
  change("行内 $`x^2`$ 完\n", [["x^2", "a`b"]], "行内 $a`b$ 完\n", "a backtick in it");
  change("行内 $`x^2`$后\n", [["后", "5"]], "行内 $$x^2$$5\n", "a digit after its marks, which would leave it words: $$");
  // What is beside it changed: its marks stay, and words that would read as another's do not.
  change("行内 \\(x^2\\) 完\n", [["行内", "新的"]], "新的 \\(x^2\\) 完\n", "the words before one");
  change("行内 \\(x^2\\) 完\n", [[" 完", " 见 (a) 完"]], "行内 \\(x^2\\) 见 (a) 完\n", "words after it");
  change("行内 \\(x^2\\) 完\n", [[" 完", " \\(y^2\\) 完"]], "行内 \\(x^2\\) \\\\(y^2\\\\) 完\n", "a formula's marks typed: the words they are");
  change("甲\n\n$$x^2$$\n\n乙\n", [["甲", "[x^2]"]], "[x^2]\n\n$$x^2$$\n\n乙\n", "words like a formula's typed beside one");
  // `[^1]` typed as words, alone in its paragraph, of a file that has that footnote: its brackets escaped, as 0.5.4 wrote it, and no formula.
  for (const [md, written] of [
    ["甲[^1]\n\n乙\n\n[^1]: 注\n", "甲[^1]\n\n\\[^1\\]\n\n[^1]: 注\n"], ["- 乙\n- 二[^1]\n\n[^1]: 注\n", "- \\[^1\\]\n- 二[^1]\n\n[^1]: 注\n"],
    ["> 乙\n>\n> 二[^1]\n\n[^1]: 注\n", "> \\[^1\\]\n>\n> 二[^1]\n\n[^1]: 注\n"], ["甲[^1]\n\n[^1]: 乙\n", "甲[^1]\n\n[^1]: \\[^1\\]\n"],
  ]) change(md, [["乙", "[^1]"]], written, `a footnote's mark typed as words: ${md}`);
  // Words in escaped brackets made what would be a formula there: without the escapes where the brackets alone are words, else the opening one a reference.
  change("价格 \\(估\\) 是 **多少**\n", [["估", "n"]], "价格 (n) 是 **多少**\n", "a letter in escaped parentheses: parentheses");
  change("- 第 \\(甲\\) 项，\\(乙\\) 项\n", [["甲", "x"], ["乙", "y"]], "- 第 (x) 项，(y) 项\n", "two of them");
  change("\\[foo\\]\n", [["foo", "x^2"]], "&#91;x\\^2\\]\n", "TeX in escaped brackets alone on a line");
  change("甲\n\n乙\n", [["乙", "- https://a.com/x_(y)"]], "甲\n\n\\- https\\:\\/\\/a\\.com\\/x\\_&#40;y\\)\n", "an address with parentheses, which has to be escaped not to be a link");
  change("甲\n\n    码\n", [["</p>\n", '</p>\n<p data-block-id="newaaaa1">!!! note "f\\(x)"</p>\n']], "甲\n\n\\!\\!\\! note \\\"f\\\\&#40;x\\)\\\"\n\n    码\n", "in a paragraph put in");
  // `$$` typed as words at a line's head: escaped at once, as another `$$` further on would close it with all between; elsewhere on a line as typed.
  const FORMULA = "\n\n丙\n\n$$\nx^2\n$$\n";
  change(`甲\n\n乙${FORMULA}`, [["乙", "$$"]], `甲\n\n\\$\\$${FORMULA}`, "$$ typed above a formula");
  change(`甲\n\n$${FORMULA}`, [[/(?<=<p[^>]*>)\$(?=<\/p>)/, "$$"]], `甲\n\n$\\$${FORMULA}`, "its second one after the first is in the file");
  change("甲\n\n乙\n", [["乙", "$$ 金额 $5"]], "甲\n\n\\$\\$ 金额 \\$5\n", "and what more of them is typed there");
  change("- 乙\n- 丙\n", [["乙", "$$x$$"]], "- \\$\\$x\\$\\$\n- 丙\n", "in an item");
  change("甲\n乙\n", [["乙", "$$"]], "甲\n\\$\\$\n", "at the head of a paragraph's second line");
  change(`甲 乙${FORMULA}`, [["乙", "$$"]], `甲 $$${FORMULA}`, "amid words: as typed");
  change(`甲${FORMULA}`, [[/(?<=>甲<\/p>\n)/, '<p data-block-id="newaaaa1">$$</p>\n']], `甲\n\n\\$\\$${FORMULA}`, "in a paragraph put in");
  // The file's own `$$` that an ordinary act brings to a line's head: escaped there too, and only it; what else the line has is copied.
  const P = '<p data-block-id="newaaaa1">';
  change(`价 $$ 元 a_b${FORMULA}`, [["价 ", ""]], `\\$\\$ 元 a_b${FORMULA}`, "the words before it deleted");
  change(`甲\n价 $$ 元${FORMULA}`, [["价 ", ""]], `甲\n\\$\\$ 元${FORMULA}`, "on a paragraph's second line");
  change(`- 价 $$ 元\n- 二${FORMULA}`, [["价 ", ""]], `- \\$\\$ 元\n- 二${FORMULA}`, "in an item");
  change(`价 $$ 元 $5${FORMULA}`, [["价 ", ""]], `\\$\\$ 元 $5${FORMULA}`, "with one $ after it on the line, which does not close it");
  change(`价$$ 元${FORMULA}`, [["价", `价</p>\n${P}`]], `价\n\n\\$\\$ 元${FORMULA}`, "Enter before it");
  change(`- 价$$ 元\n- 二${FORMULA}`, [["价", '价</li>\n<li data-block-id="newaaaa1">']], `- 价\n- \\$\\$ 元\n- 二${FORMULA}`, "Enter before it in an item");
  change(`价$$ 元${FORMULA}`, [["价", "价<br>"]], `价\\\n\\$\\$ 元${FORMULA}`, "Shift+Enter before it", [{}]);
  change(`价$$ 元${FORMULA}`, [["价", "价<br>"]], `价\n\\$\\$ 元${FORMULA}`, "Shift+Enter before it, in a vault", [OBSIDIAN]);
  change(`## $$ 元${FORMULA}`, [["<h2", "<p"], ["</h2>", "</p>"]], `\\$\\$ 元${FORMULA}`, "a heading made a paragraph");
  change(`- $$ 元${FORMULA}`, [[/<ul[^>]*>\s*<li/, "<p"], [/<\/li>\s*<\/ul>/, "</p>"]], `\\$\\$ 元${FORMULA}`, "an item made a paragraph");
  change(`> $$ 元${FORMULA}`, [[/<blockquote[^>]*>\s*/, ""], [/\s*<\/blockquote>/, ""]], `\\$\\$ 元${FORMULA}`, "a paragraph taken out of the quote that ended it");
  change(`$$ 到 $$$，贵${FORMULA}`, [[" 到 $$$", ""]], `\\$\\$，贵${FORMULA}`, "the $$ after it on its line deleted");
  change(`价 $$x\n+y$$ 元${FORMULA}`, [["价 ", ""]], `$x\n+y$ 元${FORMULA}`, "a formula over two lines, which would open a block there: one $");
  // As the file has it where it opens nothing that it did not before.
  change(`价 $$ 到 $$$，贵${FORMULA}`, [["价 ", ""]], `$$ 到 $$$，贵${FORMULA}`, "closed on its own line: as written");
  change(`- [ ] 价 $$ 元${FORMULA}`, [["价 ", ""]], `- [ ] $$ 元${FORMULA}`, "after a to-do's box, amid the line's words: as written");
  change("$$ 元\n\n丙\n", [["元", "元 5"]], "$$ 元 5\n\n丙\n", "one at a line's head from the start: as written");
  for (const eol of ["\n", "\r\n"]) {
    // Another program writes elsewhere between the change and its undo: the paragraph's own bytes again.
    const lined = (text) => text.replaceAll("\n", eol);
    const md = lined("价 $$ 元\n\n丙\n");
    const [removed, before] = [new Map(), view(md, options())];
    const out = put(md, before, before.text.replace("价 ", ""), { removed });
    assert.equal(out.file, lined("\\$\\$ 元\n\n丙\n"));
    const grown = out.file.replace("丙", "丙丁");
    const page = view(grown, { ...options(), ids: out.view.ids });
    assert.equal(put(grown, page, page.text.replace("$$ 元", () => "价 $$ 元"), { removed }).file, md.replace("丙", "丙丁"), "undone after another program wrote");
  }
  {
    // What a heading had for these words is not put back once it is a paragraph.
    const removed = new Map();
    let [file, page] = ["## $$ 元\n\n丙\n", null];
    page = view(file, options());
    for (const [from, to] of [["元", "元新"], [/<h2(.*)<\/h2>/, (all) => all.replaceAll("h2", "p")], ["元新", "元"]]) {
      const out = put(file, page, page.text.replace(from, to), { removed });
      assert.ok(!out.refused);
      [file, page] = [out.file, out.view];
    }
    assert.equal(file, "\\$\\$ 元\n\n丙\n");
  }
  change("甲 \\(x^2\\)\n", [["甲 ", ""]], "\\(x^2\\)\n", "alone in its paragraph: an inline one still");
  change("甲 $$x^2$$ 乙\n", [["甲 ", ""], [" 乙", ""]], "$x^2$\n", "$$ left alone on its line would be a block: one $");
  // (Bold, and a cell emptied and put back.)
  change("甲 **\\(x^2\\)** 乙\n", [["<strong>", ""], ["</strong>", ""]], "甲 \\(x^2\\) 乙\n", "a formula no longer bold");
  // A block put before, after; it gone; it turned into code whose language is only `math` (a fence that is no formula).
  const own = /<div class="doc-math-block"[^>]*>[^<]*<\/div>\n/;
  for (const md of ["前\n\n$$x^2$$\n\n后\n", "前\n\n\\[\nx^2\n\\]\n\n后\n", "前\n\n```math\nx^2\n```\n\n后\n", "前\n\n$$ x^2\n$$\n\n后\n"]) {
    const source = md.slice(3, -3).trim();
    change(md, [[own, (all) => `${all}<p data-block-id="newaaaa1">新</p>\n`]], `前\n\n${source}\n\n新\n\n后\n`, `a paragraph after ${source}`);
    change(md, [[own, ""]], "前\n\n后\n", `gone: ${source}`);
  }
}

// ---------- the page: the formula of the panel, put in place of the one there, keeps the marks its own had ----------
{
  const md = "行内 \\(x^2\\) 完\n\n$$x^2$$\n";
  setProfile("markdown");
  try {
    const first = view(md, options());
    const { html, map } = instrument(first.text);
    map.profile = "markdown";
    const { document } = new JSDOM(html).window;
    const baselines = new Map();
    for (const block of map.blocks) baselines.set(block.id, prepareBlock(document.querySelector(`[data-ge-block="${block.id}"]`), block));
    let layout = captureLayout(document, map);
    const commits = createCommits({ root: document, map, baselines, units: new Map(), boxes: new Map(), getLayout: () => layout, setLayout: (next) => (layout = next) });
    const chip = document.querySelector("p [data-ge-atom]");
    chip.replaceWith(newFormula(document, "x^2 + y", "x²+y", formulaParts(chip)));
    const built = commits.build();
    setProfile(null);
    const receipt = commitEdits({ current: first.text, ...built.request, opening: first.text, seal });
    assert.equal(put(md, first, receipt.text).file, md.replace("\\(x^2\\)", "\\(x^2 + y\\)"));
  } finally {
    setProfile(null);
  }
}

// ---------- gallery check: what does not close, and what GitHub shows as words ----------
{
  const found = (md, dialect = {}) => {
    const parsed = parseMarkdown(md, { obsidian: Boolean(dialect.obsidian) });
    return markdownFindings(parsed, renderView(parsed, { doc: "abcd1234", name: "a.md", dialect })).filter((each) => /公式|收尾/.test(each.message)).map((each) => `${each.level} ${md.slice(each.start, each.end)}: ${each.message.split("：")[0]}`);
  };
  assert.deepEqual(found("前\n\n$$\nx^2\n\n后\n"), ["fix $$: 这个 $$ 没有收尾，按字显示"]);
  assert.deepEqual(found("$$ x^2\n\n后\n"), ["fix $$ x^2: 这个 $$ 没有收尾，按字显示"]);
  assert.deepEqual(found("\\[\nx^2\n\n后\n"), ["fix \\[: 这个 \\[ 没有收尾，按字显示"]);
  for (const md of ["shell_pid: $$\n", "$$ 美元\n", "\\[1]: x\n", "`$$`\n\n```sh\n$$\n```\n", "$$x^2$$\n\n$y$ 和 $`z`$\n\n```math\na\n```\n"]) assert.deepEqual(found(md), [], md);
  assert.deepEqual(found("式 \\(x^2\\) 和 \\(y\\)\n\n\\[ z=1 \\]\n"), ["note \\(x^2\\): 这一篇有 3 处 \\(…\\) 或 \\[…\\] 的公式（「\\(x^2\\)」），Gallery 画成公式，GitHub 上是原字"], "once in a file");
}

// ---------- the other readers of a file: the outline of the tree's folder, a file peeked at ----------
{
  const headings = (md) => outlineOf(md).headings.map((each) => each.text);
  assert.deepEqual(headings("# 一\n\n$$\na\n=\nb\n---\n$$\n\n## 二\n"), ["一", "二"], "none in a formula block");
  assert.deepEqual(headings("# 一\n\n\\[\na\n=\nb\n\\]\n\n## 二\n"), ["一", "二"], "nor between \\[ and \\]");
  assert.deepEqual(headings("# 一\n\n$$\n## 题\n\n## 二\n"), ["一", "题", "二"], "one that closes nowhere hides none");
}
console.log("markdown-math-forms: ok");
