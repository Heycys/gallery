import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { hashText, parseMarkdown, parseTree } from "../../src/formats/markdown/parse.mjs";
import { escapeWords } from "../../src/formats/markdown/escape.mjs";
import { MADE_ATOMS } from "../../src/editor/components/registry.mjs";
import { put, view } from "../../src/formats/markdown/index.mjs";
import { hasFeature, profileOf } from "../../src/shared/profiles.mjs";

// An Obsidian vault's highlights and its single ~ (S5 of the Obsidian alignment, ob-marks; docs/folders.md "Obsidian's
// highlights"): src/formats/markdown/obsidian-marks.mjs reads ==…== (and ==🔴…==, a colour's) in a vault's Markdown alone, GFM's
// single ~ no strikethrough there; the view draws a highlight as the kit's highlight span, its == hidden; a write keeps the file's
// own as written, writes one the reader adds as ==…== (<mark> where == cannot stand), takes both pairs off one taken off. A folder
// of no vault reads == by a stricter rule and writes a new one <mark> (tests/unit/markdown-spellings.mjs). And its #tags (S6, ob-tags; docs/folders.md "Obsidian's tags"): obsidian-marks.mjs tagsOf finds them
// among a text node's words, the view draws each a read-only atom of its source (kind tag), a write keeps it byte for byte and
// writes #新标签 typed as typed (verify.mjs compares a tag's atom as its characters).

const failed = [];
function section(name, run) {
  try {
    run();
  } catch (error) {
    failed.push(`${name}: ${error.message}`);
  }
}

const options = { doc: "abcd1234", name: "note.md" };
const OBSIDIAN = { obsidian: true, wikilinks: true, breaks: false, detected: true };
// A note's body as the view draws it (its header, its blocks' ids and the editor's data aside).
const bodyOf = (md, dialect = OBSIDIAN) => /<main[^>]*>([\s\S]*)<\/main>/.exec(view(md, { ...options, dialect }).text)[1].replace(/ data-[a-z-]+(?:="[^"]*")?/g, "").trim().replace(/^<header[\s\S]*?<\/header>/, "").trim();
const textOf = (html) => html.replace(/<[^>]+>/g, "");
const HIGHLIGHT = /<span class="doc-highlight-(\w+)">/g;
const highlights = (md, dialect) => [...bodyOf(md, dialect).matchAll(HIGHLIGHT)].map((match) => match[1]);

// ---------- what a vault reads as a highlight ----------
section("read", () => {
  const plain = bodyOf("==高亮==\n");
  assert.equal(plain, '<p><span class="doc-highlight-yellow">高亮</span></p>', "==高亮== a highlight, its == hidden");
  assert.equal(textOf(plain), "高亮");
  // Exactly two = open it; a third beside them is words (Obsidian's <mark>=x</mark>=).
  assert.equal(bodyOf("===triple===\n"), '<p><span class="doc-highlight-yellow">=triple</span>=</p>');
  // None: a space just inside, one =, in code, = around spaces, escaped.
  for (const md of ["== spaced ==\n", "=single=\n", "`==x==`\n", "a == b == c\n", "\\==x\\==\n", "==x ==\n", "== x==\n"]) {
    assert.deepEqual(highlights(md), [], `${JSON.stringify(md)}: no highlight`);
    assert.ok(textOf(bodyOf(md)).includes(md.includes("==") ? "==" : "="), `${JSON.stringify(md)}: its = shown`);
  }
  // Marks inside a highlight, a highlight inside a mark.
  assert.equal(bodyOf("==a **b** c== and **==d==**\n"), '<p><span class="doc-highlight-yellow">a <strong>b</strong> c</span> and <strong><span class="doc-highlight-yellow">d</span></strong></p>');
  // Two side by side; one run's rest opening the next.
  assert.deepEqual(highlights("==a====b==\n"), ["yellow", "yellow"]);
  assert.equal(textOf(bodyOf("==a==b\n")), "ab");
  // Over a soft line break, in a quote, in a list, in Chinese words.
  assert.deepEqual(highlights("==一\n二==\n"), ["yellow"]);
  assert.deepEqual(highlights("> 引用 ==高亮== 里\n"), ["yellow"]);
  assert.deepEqual(highlights("- 项 ==高亮==\n"), ["yellow"]);
  assert.equal(textOf(bodyOf("中==文==字\n")), "中文字");
  // Not in a link's address, a formula, an HTML block, across a table's cells; a setext heading's line no highlight.
  assert.deepEqual(highlights("[x](a==b==.md)\n"), []);
  assert.deepEqual(highlights("$a==b==c$\n"), []);
  assert.deepEqual(highlights("<div>==h==</div>\n"), [], "an HTML block's == are its own");
  assert.deepEqual(highlights("| ==a | b== |\n| - | - |\n| 1 | 2 |\n"), [], "a cell's == stay in its cell");
  assert.match(bodyOf("正文\n\n标题\n==\n"), /<h1>标题<\/h1>$/, "a setext heading (D12)");
  // In a link's words.
  assert.deepEqual(highlights("[==x==](https://example.com)\n"), ["yellow"]);
  // One after another before a link's: the link's once (its words resolved when its label closed, not wrapped again).
  assert.equal(bodyOf("==a== [==b==](u)\n"), '<p><span class="doc-highlight-yellow">a</span> <a href="u"><span class="doc-highlight-yellow">b</span></a></p>');
  assert.deepEqual(highlights("==🟢a==，[==b==](u) **x** [==c==](v)\n"), ["green", "yellow", "yellow"]);
  // A wikilink's words are the wikilink's.
  assert.deepEqual(highlights("[[a==b==c]]\n"), []);
});

// ---------- comments: their == words ----------
// Obsidian reads a comment's words as nothing (they bind as a code span's do, the one opened first winning); the page shows them as
// words, so its == are words too: on one line (%%…%%), and a block comment from a line of its own to the next %% (across
// paragraphs, to its container's end when it never closes).
section("comments", () => {
  for (const md of ["%%==c==%%\n", "a %%x ==y== z%% b\n", "%%a==%% b==\n", "==a %%b== c%%\n", "%%\n==block==\n%%\n", "> %%\n> ==q==\n> %%\n", "- %%\n  ==li==\n  %%\n", "%%[[a==b]]%% x\n"]) {
    assert.deepEqual(highlights(md), [], `${JSON.stringify(md)}: no highlight in a comment`);
    assert.ok(textOf(bodyOf(md)).includes("=="), `${JSON.stringify(md)}: its == shown`);
  }
  // A comment's == pairs nothing outside it: the one after it opens.
  assert.equal(bodyOf("%%a==%% ==b==\n"), '<p>%%a==%% <span class="doc-highlight-yellow">b</span></p>');
  // A block comment over paragraphs, then words after its close.
  assert.equal(bodyOf("%%\n==a==\n\n==b==\n%% ==c==\n\n==d==\n"), '<p>%% ==a==</p>\n<p>==b== %% <span class="doc-highlight-yellow">c</span></p>\n<p><span class="doc-highlight-yellow">d</span></p>');
  // Never closed: to its quote's end, or the note's.
  assert.deepEqual(highlights("> %%\n> ==a==\n\n==b==\n"), ["yellow"], "a quote's block comment ends with the quote");
  assert.deepEqual(highlights("x\n\n%%\n\n==a==\n"), [], "one never closed runs to the note's end");
  // No comment: %% in code (its opening first), escaped, inside a wikilink opened first, after a heading's #, alone on a line
  // in a code block.
  assert.deepEqual(highlights("`%%` ==d== `%%`\n"), ["yellow"]);
  assert.deepEqual(highlights("\\%%==e==\\%%\n"), ["yellow"]);
  assert.deepEqual(highlights("[[x%%y]] ==f== %%\n"), ["yellow"]);
  assert.deepEqual(highlights("# %% ==h==\n"), ["yellow"]);
  assert.deepEqual(highlights("```\n%%\n```\n\n==g==\n"), ["yellow"]);
  // Written back: a comment's == as they are, words typed beside it and in it.
  for (const md of ["%%==c==%% x\n", "%%\n==a==\n\n==b==\n%%\n"]) {
    const before = view(md, { ...options, dialect: OBSIDIAN });
    assert.equal(put(md, before, before.text).file, md, `${JSON.stringify(md)} as it was`);
  }
});

// ---------- a highlight of a colour ----------
section("colours", () => {
  const emoji = { red: "🔴", orange: "🟠", yellow: "🟡", green: "🟢", blue: "🔵", purple: "🟣" };
  for (const [color, mark] of Object.entries(emoji)) {
    const body = bodyOf(`==${mark}字==\n`);
    assert.equal(body, `<p><span class="doc-highlight-${color}">字</span></p>`, `==${mark}字== a ${color} highlight, its emoji hidden`);
  }
  // An emoji not of the six is words; one after a third = is words too (the first two open it, as ===x=== reads =x).
  assert.equal(bodyOf("==🟤字==\n"), '<p><span class="doc-highlight-yellow">🟤字</span></p>');
  assert.equal(bodyOf("===🔴字==\n"), '<p><span class="doc-highlight-yellow">=🔴字</span></p>');
  // The tree says it.
  const tree = parseTree("==🔴x==\n", null, { obsidian: true });
  const node = tree.children[0].children[0];
  assert.equal(node.type, "highlight");
  assert.equal(node.color, "red");
});

// ---------- a vault's ~ ----------
section("tilde", () => {
  assert.equal(bodyOf("~one~ ~~two~~\n"), "<p>~one~ <s>two</s></p>", "a single ~ is words, two strike");
  // The plain folder's (GitHub's) as before.
  assert.equal(bodyOf("~one~ ~~two~~\n", {}), "<p><s>one</s> <s>two</s></p>");
});

// ---------- a folder of no vault ----------
section("plain", () => {
  for (const [md, body] of [
    ["===triple=== a==b==c ~one~\n", "<p>===triple=== a==b==c <s>one</s></p>"],
    ["==x== ==🔴红==\n", '<p><span class="doc-highlight-yellow">x</span> <span class="doc-highlight-yellow">🔴红</span></p>'],
    ["<mark>m</mark>\n", '<p><span class="doc-highlight-yellow">m</span></p>'],
  ]) assert.equal(bodyOf(md, {}), body, `${JSON.stringify(md)} in a folder of no vault`);
  assert.equal(parseMarkdown("==x==\n").obsidian, false);
  assert.equal(parseMarkdown("==x==\n", { obsidian: true }).obsidian, true);
  // A wikilink folder that is no vault (wikilinks alone) reads == as any plain folder.
  assert.deepEqual(highlights("==x== a==b==c\n", { wikilinks: true }), ["yellow"]);
});

// ---------- the profile ----------
section("profile", () => {
  const [vault, plain] = [profileOf("markdown", OBSIDIAN), profileOf("markdown", {})];
  assert.equal(hasFeature(vault, "highlight"), true, "a vault's Markdown has highlights");
  assert.equal(hasFeature(plain, "highlight"), false, "a plain folder's Markdown has none");
  // (Its colors of words since 052-md-marks, as any Markdown page's: <span style>, ==🔴…== for Obsidian's six; tests/unit/markdown-marks.mjs.)
  assert.equal(hasFeature(vault, "color"), true, "colors of words in a vault too");
  assert.equal(hasFeature(vault, "blockColor"), false, "no colors of blocks");
});

// ---------- writing back ----------
function written(md, from, to, dialect = OBSIDIAN) {
  const before = view(md, { ...options, dialect });
  assert.ok(before.text.includes(from), `the view holds ${JSON.stringify(from)}:\n${before.text}`);
  return put(md, before, before.text.replace(from, () => to), {});
}
const fileOf = (out) => {
  assert.ok(!out.refused, `written (${JSON.stringify(out.refused)})`);
  return out.file;
};
section("write", () => {
  // Opened and written back untouched: the file's bytes.
  for (const md of ["==高亮== ~one~ ~~two~~ ===triple=== <mark>m</mark> ==🔴红==\n", "标题\n==\n\n<div>==h==</div>\n", "==a **b**== **==c==**\n"]) {
    const before = view(md, { ...options, dialect: OBSIDIAN });
    assert.equal(put(md, before, before.text).file, md, `${JSON.stringify(md)} as it was`);
  }
  // Words typed in one, beside one: the file's own == as written.
  assert.equal(fileOf(written("==高亮== 旧\n", " 旧<", " 新<")), "==高亮== 新\n");
  assert.equal(fileOf(written("==高亮== 旧\n", ">高亮<", ">高亮了<")), "==高亮了== 旧\n");
  assert.equal(fileOf(written("==🔴字== x\n", ">字<", ">字字<")), "==🔴字字== x\n", "its colour kept");
  // A highlight added (the format bar's 高亮, yellow; a colour's emoji).
  assert.equal(fileOf(written("原文 结尾\n", ">原文 结尾<", '><span class="doc-highlight-yellow">原文</span> 结尾<')), "==原文== 结尾\n");
  assert.equal(fileOf(written("原文 结尾\n", ">原文 结尾<", '><span class="doc-highlight-red">原文</span> 结尾<')), "==🔴原文== 结尾\n");
  assert.equal(fileOf(written("x **原文** 结尾\n", "<strong>原文</strong>", '<strong>原<span class="doc-highlight-yellow">文</span></strong>')), "x **原==文==** 结尾\n");
  assert.equal(fileOf(written("原文 结尾\n", ">原文 结尾<", '><span class="doc-highlight-yellow">原<strong>文</strong></span> 结尾<')), "==原**文**== 结尾\n");
  // Taken off: both pairs (and the emoji) go.
  assert.equal(fileOf(written("前 ==高亮== 后\n", '<span class="doc-highlight-yellow">高亮</span>', "高亮")), "前 高亮 后\n");
  assert.equal(fileOf(written("==🔴字== x\n", '<span class="doc-highlight-red">字</span>', "字")), "字 x\n");
  // A file's <mark> stays a <mark>.
  assert.equal(fileOf(written("<mark>标记</mark> x\n", ">标记<", ">标记改<")), "<mark>标记改</mark> x\n");
  // Where == cannot stand (a space just inside): a <mark>, read back as the same highlight; an escaped \= just inside its close is
  // a character (==a\===b: the close's first two =).
  const spaced = fileOf(written("原文 结尾\n", ">原文 结尾<", '><span class="doc-highlight-yellow">原文 </span>结尾<'));
  assert.equal(spaced, "<mark>原文 </mark>结尾\n");
  const equals = fileOf(written("a=b c\n", ">a=b c<", '><span class="doc-highlight-yellow">a=</span>b c<'));
  assert.equal(equals, "==a\\===b c\n", "an escaped = before its closing");
  assert.equal(bodyOf(equals), '<p><span class="doc-highlight-yellow">a=</span>b c</p>');
  // A plain folder writes a highlight as before (<mark>), a vault's == typed as words stays words (escape.mjs).
  assert.equal(fileOf(written("原文 结尾\n", ">原文 结尾<", '><span class="doc-highlight-yellow">原文</span> 结尾<', {})), "<mark>原文</mark> 结尾\n");
  const typed = fileOf(written("原文\n", ">原文<", ">请写 ==字== 这样<"));
  assert.deepEqual(highlights(typed), [], `typed == are words: ${JSON.stringify(typed)}`);
  assert.ok(textOf(bodyOf(typed)).includes("请写 ==字== 这样"));
});

// The review's (2026-12-17): a colour's pair where == would not stand, two side by side, a plain one before a colour's emoji.
section("write colours and neighbours", () => {
  // A colour's pair keeps its marks (a <mark> has no colour): a space just inside its close a character reference.
  assert.equal(fileOf(written("颜色 ==🔴红色== 结尾\n", '<span class="doc-highlight-red">红色</span>', '<span class="doc-highlight-red">红色 </span>')), "颜色 ==🔴红色&#32;== 结尾\n");
  assert.equal(fileOf(written("颜色 ==🔴红色&#32;== 结尾\n", '<span class="doc-highlight-red">红色 </span>', '<span class="doc-highlight-red">红色 好</span>')), "颜色 ==🔴红色&#32;好== 结尾\n");
  assert.equal(fileOf(written("甲乙 x\n", ">甲乙 x<", '><span class="doc-highlight-red">甲乙 </span>x<')), "==🔴甲乙&#32;==x\n", "brushed onto words ending in a space");
  // Two side by side: the close and the next opening one run of four (==甲====乙==), a colour's kept.
  assert.equal(fileOf(written("甲乙 x\n", ">甲乙 x<", '><span class="doc-highlight-yellow">甲</span><span class="doc-highlight-red">乙</span> x<')), "==甲====🔴乙== x\n");
  assert.equal(fileOf(written("甲乙 x\n", ">甲乙 x<", '><span class="doc-highlight-red">甲</span><span class="doc-highlight-yellow">乙</span> x<')), "==🔴甲====乙== x\n");
  assert.equal(fileOf(written("==甲**乙**====丙== 尾\n", "<strong>乙</strong>", "")), "==甲====丙== 尾\n", "the file's two kept as two");
  assert.equal(fileOf(written("==🟡ab====*斜*== x\n", "<em>斜", "<em> 斜")), "==🟡ab====<em> 斜</em>== x\n", "a word typed in the second's italic stays in the second");
  // A plain one whose words come to start with a colour's emoji: a <mark> (==🔴… would read red).
  assert.equal(fileOf(written("==ab== x\n", '<span class="doc-highlight-yellow">ab</span>', '<span class="doc-highlight-yellow">🔴ab</span>')), "<mark>🔴ab</mark> x\n");
  assert.equal(fileOf(written("==a🔴b== x\n", '<span class="doc-highlight-yellow">a🔴b</span>', '<span class="doc-highlight-yellow">🔴b</span>')), "<mark>🔴b</mark> x\n");
});

// ---------- #tags (S6 ob-tags; the alignment's D4, D5, D13; docs/folders.md "Obsidian's tags") ----------
// A vault's #tag a read-only atom of its source (kind tag), as Obsidian's reading view reads one (1.13.7's corpus, Probe Inlines.md
// lines 10–12); a folder of no vault, a conversion's reading (page: false) its words as before.
const mainOf = (md, dialect = OBSIDIAN, more = {}) => /<main[^>]*>([\s\S]*)<\/main>/.exec(view(md, { ...options, dialect, ...more }).text)[1];
const TAG_ATOM = /<span class="doc-md-atom" data-md-kind="tag" data-md="[0-9a-f]{8}">([^<]*)<\/span>/g;
const tags = (md, dialect, more) => [...mainOf(md, dialect, more).matchAll(TAG_ATOM)].map((found) => found[1]);
section("tags read", () => {
  // The corpus's lines (the real Obsidian's reading view), tag for tag.
  assert.deepEqual(tags("Tags: #a/b/c #a// #/lead #a- #-a #_ #a_ #a.b #a:b #a'b #a\"b #a(b #a)b #a[b #a]b #a{b #a}b #a<b #a>b #a&b #a*b #a+b #a=b #a@b #a!b #a? #a, end\n"),
    ["#a/b/c", "#a//", "#/lead", "#a-", "#-a", "#_", "#a_", ...Array(20).fill("#a")], "a name runs to ASCII punctuation but _ - /");
  assert.deepEqual(tags("Tags2: #Tag #TAG #täg #日本語 #🙂 #a🙂b #😀123 #123😀 ##double #tag#tag#tag [[Links]]#after-link `x`#after-code **b**#after-bold\n"),
    ["#Tag", "#TAG", "#täg", "#日本語", "#🙂", "#a🙂b", "#😀123", "#123😀", "#tag", "#tag", "#tag", "#after-link", "#after-code", "#after-bold"], "any letter, emoji; right after a wikilink, code, bold, a tag");
  assert.deepEqual(tags("Tags3: #tag\\#escaped \\#not #tag^ ^#not a#b -#c +#d .#e\n"), ["#tag", "#tag"], "an escaped # none, nor one after a letter, ^ - + .");
  // The plan's list (S6's acceptance).
  assert.deepEqual(tags("#标签 #嵌套/标签 **b**#tag `x`#t [[l]]#t #1a\n"), ["#标签", "#嵌套/标签", "#tag", "#t", "#t", "#1a"]);
  assert.deepEqual(tags("#a#b\n"), ["#a", "#b"], "#a#b is two (SP:204)");
  assert.deepEqual(tags("#123 x#no (#p) `#x` #tag.with.dot C#语言\n"), ["#tag"], "#123, x#no, (#p), code none; #tag.with.dot to #tag");
  assert.equal(mainOf("#tag.with.dot\n").includes('#tag</span>.with.dot</p>'), true);
  assert.deepEqual(tags("#Bob#Alice is two. #bob's and #tag.\n"), ["#Bob", "#Alice", "#bob", "#tag"]);
  // A line's start is a tag's, no heading; a heading's, a list's, a quote's, a callout's title and body, a cell's, after a break.
  assert.deepEqual(tags("#行首 写在开头\n"), ["#行首"]);
  assert.deepEqual(tags("# 标题 #tagged\n"), ["#tagged"], "a heading's words");
  assert.deepEqual(tags("- 项 #列表\n- [ ] #待办\n\n> 引用 #引用\n\n> [!note] 标题 #标注\n> 正文 #正文\n\n| a |\n| - |\n| #格 |\n\n一行\\\n#下一行\n"), ["#列表", "#待办", "#引用", "#标注", "#正文", "#格", "#下一行"]);
  // Chinese words: one after a Chinese character none (no white space before it); full-width punctuation is a name's.
  assert.deepEqual(tags("中文#标签 和 #标签，后面\n"), ["#标签，后面"]);
  // None in a link's words, a wikilink's, an autolink's address, a formula, an HTML block (D13), a comment.
  assert.deepEqual(tags("[#in](u) [[a#b]] [[#heading]] https://x.example/#frag <https://y.example/#t> $#x$\n"), []);
  assert.deepEqual(tags("<div>\n[[x]] #t ==h== %%c%%\n</div>\n"), [], "an HTML block reads none (D13)");
  assert.ok(mainOf("<div>\n[[x]] #t ==h== %%c%%\n</div>\n").includes('<span class="doc-md-words">[[x]] #t ==h== %%c%%</span>'), "its words as they were");
  assert.deepEqual(tags("%%c #t%% #u and %% #v\n\n%%\n#块\n%%\n\n#后\n"), ["#u", "#v", "#后"], "a comment's words none: on one line, a block comment");
  assert.deepEqual(tags("> %%\n> #q\n\n#r\n"), ["#r"], "a quote's block comment to the quote's end");
  // Its words as they read: a character reference none.
  assert.deepEqual(tags("#&#x61;b\n"), []);
  // In a highlight, a highlight's words beside it.
  assert.deepEqual(tags("==#h== ==a #i==\n"), ["#h", "#i"]);
  // A heading 1 of a tag is no big title (its words typed, no atom among them), as of a wikilink (S4).
  assert.equal(view("# 标题 #t\n\n正文\n", { ...options, dialect: OBSIDIAN }).title.source, "file");
  assert.equal(view("# 标题 #t\n\n正文\n", { ...options, dialect: {} }).title.text, "标题 #t", "outside a vault the title as before");
});
section("tags safe", () => {
  // `#tag"onclick=…` (GB spec.test.ts): the tag ends at the quote; no attribute made of it, the atom's own three alone.
  const html = mainOf('#tag"onclick=alert(1) #t<img src=x onerror=alert(1)> #a&b\n');
  assert.deepEqual([...html.matchAll(TAG_ATOM)].map((found) => found[1]), ["#tag", "#t", "#a"]);
  for (const found of html.matchAll(/<span class="doc-md-atom"([^>]*)>/g)) assert.match(found[1], /^ data-md-kind="(?:tag|html)" data-md="[0-9a-f]{8}"(?: data-md-raw="")?$/, `an atom's attributes: ${found[1]}`);
  assert.ok(!/onclick="|onerror="/.test(html), "nothing of the words an attribute");
  assert.match(html, /<span class="doc-md-atom" data-md-kind="tag" data-md="[0-9a-f]{8}">#tag<\/span>"onclick=alert\(1\) /, "its quote and what follows words");
});
section("tags plain", () => {
  // A folder of no vault, a wikilinks folder, a conversion's reading: words, the view as before.
  const md = "段 #标签 **b**#t [[l]]#x\n";
  assert.deepEqual(tags(md, {}), []);
  assert.deepEqual(tags(md, { wikilinks: true }), []);
  assert.deepEqual(tags(md, OBSIDIAN, { page: false }), []);
  assert.equal(bodyOf(md, {}), "<p>段 #标签 <strong>b</strong>#t [[l]]#x</p>");
});
section("tags write", () => {
  // Opened and written back untouched: the bytes.
  for (const md of ["文 #tag 和 [[另一篇]]#后面 尾\n", "#a#b #嵌套/标签\n\n- #列表\n\n| #格 |\n| - |\n| x |\n", "%%c #t%% #u\n"]) {
    const before = view(md, { ...options, dialect: OBSIDIAN });
    assert.equal(put(md, before, before.text).file, md, `${JSON.stringify(md)} as it was`);
  }
  // Typed: #新标签 as typed (no \#), read back a tag; at a line's start, beside words, a chain, after inline code.
  const typed = [
    ["段落。\n", ">段落。<", ">段落。 #新标签<", "段落。 #新标签\n"],
    ["段落。\n", ">段落。<", ">#新标签 段落。<", "#新标签 段落。\n"],
    ["段落 结尾\n", ">段落 结尾<", ">段落 #新标签 结尾<", "段落 #新标签 结尾\n"],
    ["段落\n", ">段落<", ">段落 #a#b<", "段落 #a#b\n"],
    ["`x` 尾\n", "</code> 尾", "</code>#t 尾", "`x`#t 尾\n"],
    ["## 小节\n", ">小节<", ">小节 #标签<", "## 小节 #标签\n"],
    ["| a |\n| - |\n| x |\n", ">x<", ">x #标签<", "| a |\n| - |\n| x #标签 |\n"],
  ];
  for (const [md, from, to, file] of typed) {
    const out = fileOf(written(md, from, to));
    assert.equal(out, file, `typed ${JSON.stringify(to)}`);
    assert.ok(tags(out).length > 0, `${JSON.stringify(out)} reads a tag`);
  }
  // Typed words that are none, a # at a line's start before a space escaped as ever (a heading's).
  assert.equal(fileOf(written("段落\n", ">段落<", ">段落 #123 C#语言<")), "段落 #123 C#语言\n");
  assert.equal(fileOf(written("段落\n", ">段落<", "># 不是标题<")), "\\# 不是标题\n");
  // Beside one: its bytes; a letter typed right before it (Obsidian reads words then), right after it (a longer tag).
  assert.equal(fileOf(written("文 #tag 尾\n", " 尾<", " 尾巴<")), "文 #tag 尾巴\n");
  assert.equal(fileOf(written("文 #tag 尾\n", "文 <span", "文 x<span")), "文 x#tag 尾\n");
  assert.equal(fileOf(written("文 #tag 尾\n", "</span> 尾", "</span>x 尾")), "文 #tagx 尾\n");
  // Deleted (the atom whole): its bytes alone.
  const md = "文 #tag 尾\n";
  const before = view(md, { ...options, dialect: OBSIDIAN });
  assert.equal(put(md, before, before.text.replace(/<span class="doc-md-atom" data-md-kind="tag"[^>]*>#tag<\/span>/, "")).file, "文  尾\n");
  // One of another note's (pasted: no hash of this file's): its words, which are its source, its data-md their hash.
  const pasted = (words, hash = hashText(words).slice(0, 8)) => `<span class="doc-md-atom" data-md-kind="tag" data-md="${hash}">${words}</span>`;
  assert.equal(fileOf(written("段落 尾\n", ">段落 尾<", `>段落 ${pasted("#别处")} 尾<`)), "段落 #别处 尾\n");
  // …and into a plain folder's page: its words.
  assert.equal(fileOf(written("段落 尾\n", ">段落 尾<", `>段落 ${pasted("#别处")} 尾<`, {})), "段落 #别处 尾\n");
  // Its data-md not its words' hash, or its words no tag whole: refused (the check of 2026-12-17).
  for (const atom of [pasted("#别处", "00000000"), pasted("#别 处"), pasted("#123"), pasted("别处")]) assert.ok(written("段落 尾\n", ">段落 尾<", `>段落 ${atom} 尾<`).refused, `${atom} refused`);
  // The one the page still shows where the file now reads the words beside it otherwise (`#abc` and an x typed after it, the file
  // `#abcx`), sent with the next words: its words (the commit route lets it through: MADE_ATOMS below).
  assert.equal(fileOf(written("甲 #abcx 尾\n", " 尾<", " 尾再写<")), "甲 #abcx 尾再写\n");
  {
    const md = "甲 #abcx 尾\n";
    const before = view(md, { ...options, dialect: OBSIDIAN });
    const now = before.text.replace(/<span class="doc-md-atom" data-md-kind="tag"[^>]*>#abcx<\/span> 尾/, () => `${pasted("#abc")}x 尾再写`);
    assert.equal(fileOf(put(md, before, now, {})), "甲 #abcx 尾再写\n", "the page's #abc and x: #abcx, the words after it");
  }
  // The commit route's check (source/checks.mjs knownIn): a tag the view would make (editor/components/markdown/index.mjs), strictly.
  const made = (html) => MADE_ATOMS.some((pattern) => pattern.test(html));
  assert.ok(made(pasted("#abc")) && made(pasted("#嵌套/标签")) && made(pasted("#a_b")), "one of the view's");
  for (const html of [pasted("#abc x"), pasted("#123"), pasted("abc"), pasted("#a.b"), pasted("#a&amp;b"), '<span class="doc-md-atom" data-md-kind="tag" data-md="ABCDEF12">#abc</span>',
    '<span class="doc-md-atom" data-md-kind="tag" data-md="0011aabb" onclick="x">#abc</span>', '<span class="doc-md-atom" data-md-kind="tag">#abc</span>', '<span class="doc-md-atom x" data-md-kind="tag" data-md="0011aabb">#abc</span>',
    '<span class="doc-md-atom" data-md-kind="tag" data-md="0011aabb"><b>#abc</b></span>']) assert.ok(!made(html), `not one the view makes: ${html}`);
  // The check of 2026-12-17: a # at a line's start a heading's alone (CommonMark's ATX: then a space, a tab or the line's end), so
  // #新标签 there stays a tag with words beside it tier 1 escapes; at tier 2 a vault's tag kept, its name's - / _ as typed.
  for (const [md, from, to, file] of [
    ["段落。\n", ">段落。<", ">#新标签 写 *星号* 字<", "#新标签 写 \\*星号\\* 字\n"],
    ["段落。\n", ">段落。<", ">#新标签 写 `x` 字<", "#新标签 写 \\`x\\` 字\n"],
    ["段落。\n", ">段落。<", ">#新标签 写 &lt;b&gt; 字<", "#新标签 写 \\<b> 字\n"],
    ["段落。\n", ">段落。<", ">#新标签 写 ~~x~~ 字<", "#新标签 写 \\~\\~x\\~\\~ 字\n"],
    ["- 项\n", ">项<", ">#新标签 *x*<", "- #新标签 \\*x\\*\n"],
    ["#新标签 段落\n", "段落<", "段落 *x*<", "#新标签 段落 \\*x\\*\n"],
  ]) {
    const out = fileOf(written(md, from, to));
    assert.equal(out, file, `typed ${JSON.stringify(to)}`);
    assert.deepEqual(tags(out), ["#新标签"], `${JSON.stringify(out)} reads its tag`);
  }
  assert.equal(escapeWords("#新标签 写 *x*", { tier: 1, lineStart: true, obsidian: true }), "#新标签 写 \\*x\\*");
  assert.equal(escapeWords("# 标题", { tier: 1, lineStart: true }), "\\# 标题", "a heading's # escaped");
  assert.equal(escapeWords("#", { tier: 1, lineStart: true }), "\\#", "an empty heading's");
  assert.equal(escapeWords("##", { tier: 1, lineStart: true, following: " 后" }), "\\##", "its run ending in the file's space");
  assert.equal(escapeWords("#a", { tier: 1, lineStart: true }), "#a", "no heading: as typed, in a plain folder too");
  assert.equal(escapeWords("#新标签 见 a.b #a-b/c_d e_f", { tier: 2, obsidian: true }), "#新标签 见 a\\.b #a-b/c_d e\\_f", "tier 2 in a vault: the tags as typed");
  assert.equal(escapeWords("#ne", { tier: 2, obsidian: true, before: " ", following: "w 字" }), "#ne", "a tag the file's words go on");
  assert.equal(escapeWords("x#no #_a", { tier: 2, obsidian: true }), "x\\#no #\\_a", "no tag after a letter; a _ at a word's edge as tier 1 has it");
  assert.equal(escapeWords("#新标签 a.b", { tier: 2, obsidian: true, tagsAsWords: true }), "\\#新标签 a\\.b", "as words, the last way");
  assert.equal(escapeWords("#新标签 a.b", { tier: 2 }), "\\#新标签 a\\.b", "a plain folder's tier 2 as before");
  // A big title's words hold no atom: a # typed there escaped (by the last way, tagsAsWords), as a wikilink's (S4).
  assert.equal(fileOf(written("# 标题\n\n正文\n", '<h1 class="doc-title">标题</h1>', '<h1 class="doc-title">标题 #t</h1>')), "# 标题 \\#t\n\n正文\n");
  assert.equal(fileOf(written("# 标题\n\n正文\n", '<h1 class="doc-title">标题</h1>', '<h1 class="doc-title">标题 #t</h1>', {})), "# 标题 #t\n\n正文\n", "a plain folder's as typed");
  // A folder of no vault: #新标签 typed as words, as before.
  assert.equal(fileOf(written("段落。\n", ">段落。<", ">段落。 #新标签<", {})), "段落。 #新标签\n");
});

if (failed.length > 0) throw new Error(`obsidian-marks failed:\n${failed.join("\n\n")}`);
console.log("Checked an Obsidian vault's highlights: ==…== and its colours read (exactly two =, no space inside, not in code, a link's address, a formula, an HTML block, a cell's edge, a wikilink, a comment on one line or a block comment), its single ~ words, a plain folder's as before, and the writes: bytes kept, the file's own == as written, the reader's ==…==, both pairs taken off, a <mark> kept, <mark> where == cannot stand, a colour's kept (&#32;), two side by side as ====; its #tags (S6) read as the corpus reads them (after white space or another construct, to ASCII punctuation, none in code, a link, an HTML block, a comment), no attribute made of one, a folder of no vault's words, and #新标签 typed written as typed.");
