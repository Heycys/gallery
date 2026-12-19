import "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { JSDOM } from "jsdom";
import { captureLayout, prepareBlock } from "../../src/editor/page/core.mjs";
import { createCommits } from "../../src/editor/page/commit.mjs";
import { commitEdits, hashOf, instrument, shownSource } from "../../src/editor/source.mjs";
import { scan } from "../../src/editor/source/blocks.mjs";
import { parseMarkdown, put, shadowIds, view } from "../../src/formats/markdown/index.mjs";
import { normalForm } from "../../src/formats/markdown/inline.mjs";
import { projectRoot } from "../../src/shared/paths.mjs";

// The Markdown format's lens (src/formats/markdown/; stage P0
// of 7): the view of a .md in the kit's shape and its map back to the source, the shadow ids, and the write-back of
// the reader's text changes. The edits run through the real page (src/editor/page/commit.mjs in jsdom, as
// tests/unit/commit.mjs does) and the real engine (commitEdits on the view), and put writes the result into the .md.

const FIXTURES = path.join(projectRoot, "tests", "fixtures", "markdown");
const fixtures = fs.readdirSync(FIXTURES).filter((name) => name.endsWith(".md")).sort();
const read = (name) => fs.readFileSync(path.join(FIXTURES, name), "utf8");
const BOM = String.fromCharCode(0xfeff);
const NBSP = String.fromCharCode(0xa0);
const options = (name = "note.md") => ({ doc: "abcd1234", name });
const seal = (source) => hashOf(`test:${source}`);

const INLINE_CASES = [
  "Plain words, **bold**, *em*, ~~gone~~, `code`, [a link](https://example.com) and a break  \nafter it.",
  "中文段落，用`代码`和公式$x^2$，还有 [链接][r] 与 <https://example.org>。\n\n[r]: https://example.com",
  "- [ ] one\n- [x] two\n\n1. first\n2. second\n   - nested\n\n3) third",
  "> quoted *words*\n> on two lines\n\n> - a list\n> - in a quote",
  "Text with <span>inline html</span>, a footnote[^1], ![pic](p.png) and [bad](javascript:alert(1)).\n\n[^1]: Note.",
  "| a | b |\n|---|:-:|\n| `x \\| y` | **z** |\n| 1 |",
  "$$\n\\frac{a}{b}\n$$\n\n    code\n    lines\n\n```python title=\"x\"\nprint(1)\n```",
  "Setext\n======\n\n---\n\n<div>\nraw block\n</div>\n\n<!-- hidden -->",
  `A${NBSP}non-breaking space and &nbsp; one written as a reference.`,
  "",
  "#",
  "- ",
  // A node GFM's autolink transform cut out of a text node, with no range of its own (parse.mjs repairPositions); a
  // U+0000, which CommonMark reads as U+FFFD.
  `#### C-15${String.fromCharCode(0x3000)}www. 地址：粘贴得 http://，链接框得 https://`,
  `\`\`\`js\nconst a = "${String.fromCharCode(0)}";\n\`\`\``,
];
const NUL = String.fromCharCode(0);
const REPLACEMENT = String.fromCharCode(0xfffd);

// ---------- G1: the view is determined, the editor's fixed point, ids on every unit; no change writes nothing ----------
for (const [name, text] of [...fixtures.map((each) => [each, read(each)]), ...INLINE_CASES.map((each, index) => [`inline-${index}.md`, each])]) {
  const first = view(text, options(name));
  const second = view(text, options(name));
  assert.equal(first.text, second.text, `${name}: the view is the same twice`);
  assert.equal(shownSource(first.text).text, first.text, `${name}: the view is natural HTML's fixed point`);
  const scanned = scan(first.text);
  assert.ok(scanned.units.every((unit) => unit.blockId), `${name}: every unit has a block id`);
  assert.deepEqual(scanned.units.map((unit) => unit.blockId).sort(), [...first.ids].sort(), `${name}: the units are the ones the view made, an id each`);
  assert.equal(new Set(first.ids).size, first.ids.length, `${name}: no id twice`);
  assert.deepEqual(scanned.locks, [], `${name}: no text block of the view is locked for a reason of the editor's`);
  const same = put(text, first, first.text);
  assert.equal(same.file, text, `${name}: put of the view unchanged gives the file byte for byte`);
  // Every mapped character reads from the source it says: a character of its own the same character, an escape or a
  // reference what it reads as, a line break a line ending (shown as a space).
  const md = parseMarkdown(text).md;
  for (const block of first.blocks) {
    const shown = [...new JSDOM(`<div>${first.text.slice(block.at, block.end)}</div>`).window.document.querySelector("div").childNodes]
      .flatMap(function textOf(node) { return node.nodeType === 3 ? [node.data] : node.matches?.("span") ? [] : [...node.childNodes].flatMap(textOf); }).join("");
    assert.equal(shown.length, block.from.length, `${name}: the map has a character for each the view shows (${first.text.slice(block.at, block.end).slice(0, 60)})`);
    for (let index = 0; index < block.from.length; index++) {
      const [from, to] = [block.from[index], block.to[index]];
      if (from < 0) continue;
      const source = md.slice(from, to);
      if (to - from === 1 && !/[\r\n]/.test(source)) assert.equal(source === NUL ? REPLACEMENT : source, shown[index], `${name}: character ${index} of a block reads from ${from}`);
      else assert.ok(/^\\.$|^&|[\r\n]/.test(source), `${name}: a mapped range of more than one character is an escape, a reference or a line break: ${JSON.stringify(source)}`);
    }
  }
  assert.deepEqual(first.stats.imprecise, [], `${name}: every text node lines up with its source`);
}

// The file's facts stay: its BOM, its line endings, whether it ends with one.
{
  const crlf = read("crlf-bom.md");
  assert.ok(crlf.startsWith(BOM) && crlf.includes("\r\n"), "the fixture is a CRLF file with a BOM (.gitattributes keeps it so)");
  const parsed = parseMarkdown(crlf);
  assert.deepEqual([parsed.bom, parsed.eol, parsed.finalNewline], [true, "\r\n", true]);
  assert.ok(!parsed.md.startsWith(BOM), "offsets are those of the text without its BOM");
  const plain = parseMarkdown(read("no-final-newline.md"));
  assert.deepEqual([plain.bom, plain.eol, plain.finalNewline], [false, "\n", false]);
}

// ---------- the title: the front matter's, else a heading 1 of plain text opening the document (not shown twice), else the file's name ----------
{
  const front = view("---\ntitle: 'It''s mine'\n---\n# Heading\n\nText.", options());
  assert.deepEqual([front.title.text, front.title.source], ["It's mine", "front-matter"]);
  assert.match(front.text, /<h1 class="doc-title">It's mine<\/h1><div class="doc-md-front" contenteditable="false"[^>]*>.*<\/div><\/header>\n<h1 data-block-id="[a-z][a-z0-9]{7}">Heading<\/h1>/, "the front matter's title; the heading stays in the text");
  assert.ok(!front.text.includes("title: "), "the front matter's source shows nowhere: its bar shows its properties");
  const heading = view("<!-- note -->\n# 我的笔记\n\n正文。", options());
  assert.deepEqual([heading.title.text, heading.title.source], ["我的笔记", "heading"]);
  assert.equal(heading.text.split("我的笔记").length, 3, "the heading is the title (and the <title>), not again in the text");
  const formatted = view("# A *formatted* heading\n\nText.", options("notes/日记.md"));
  assert.deepEqual([formatted.title.text, formatted.title.source], ["日记", "file"], "a heading with formats in it is no plain title: the file's name");
  assert.match(formatted.text, /<h1 data-block-id="[a-z][a-z0-9]{7}">A <em>formatted<\/em> heading<\/h1>/);
}

// ---------- shadow ids: from the document, the text and the ordinal; carried when given ----------
{
  const text = "# T\n\nOne.\n\nTwo.\n";
  const a = view(text, options());
  assert.deepEqual(view(text, options()).ids, a.ids, "the same text, the same ids");
  assert.notDeepEqual(view(text, { ...options(), doc: "other123" }).ids, a.ids, "another document, other ids");
  assert.notDeepEqual(view(`${text}\nThree.\n`, options()).ids.slice(0, 2), a.ids, "another text, other ids");
  const carried = view(`${text}\nThree.\n`, { ...options(), ids: a.ids });
  assert.deepEqual(carried.ids.slice(0, a.ids.length), a.ids, "ids given are kept, by ordinal");
  assert.ok(carried.ids.every((id) => /^[a-z][a-z0-9]{7}$/.test(id)) && new Set(carried.ids).size === carried.ids.length);
  assert.deepEqual(shadowIds({ doc: "d", hash: "h", count: 3, given: ["aaaaaaaa", "aaaaaaaa", "bad"] }).slice(0, 1), ["aaaaaaaa"], "a repeated or malformed id given is not taken");
  assert.equal(new Set(shadowIds({ doc: "d", hash: "h", count: 3, given: ["aaaaaaaa", "aaaaaaaa", "bad"] })).size, 3);
}

// ---------- the read-only parts: blocks and atoms the editor keeps whole ----------
{
  const v = view(read("pictures.md"), options());
  const scanned = scan(v.text);
  const atoms = scanned.blocks.reduce((sum, block) => sum + block.atoms.length, 0);
  assert.ok(atoms >= 4, "span.doc-md-atom is an atom of its text block (the editor's own inline elements, page/own.mjs ownInline)");
  // A README's centred picture of a width (md-blocks, 2026-12-13: pictures.mjs): an image block as `![alt](src)` is, its width a
  // share of the reading width (120 of 712), centred; any other HTML block a read-only block showing its safe preview.
  assert.match(v.text, /<figure class="doc-image" style="--doc-span: 0.169" data-block-id="[a-z][a-z0-9]{7}"><img src="logo.png" alt=""><figcaption><\/figcaption><\/figure>/, "an HTML picture: an image block of its width and side");
  const block = view('<div align="center"><b>Words</b> <img src="logo.png" width="120"></div>\n', options()).text;
  assert.ok(/<div class="doc-md-raw" data-md-kind="html" data-md="[0-9a-f]{8}" data-block-id="[a-z][a-z0-9]{7}"><div class="doc-md-html" contenteditable="false"><div align="center"><b>[^]*?<img src="logo.png" width="120"><\/div><\/div><\/div>/.test(block) && !block.includes("doc-image"), `an HTML block of more than a picture: a read-only block showing its safe preview (parse5, the plan's list, built again): ${block}`);
  assert.match(v.text, /<span class="doc-md-atom" data-md-kind="link" data-md="[0-9a-f]{8}"><a href="https:\/\/npmjs.com\/x"><img src="https:\/\/img.shields.io\/npm\/v\/x.svg" alt="npm"><\/a><\/span>/, "a badge: its picture in its link, one atom");
  assert.match(v.text, /<span class="doc-md-atom" data-md-kind="image" data-md="[0-9a-f]{8}"><img src=".\/assets\/icon.png" alt="icon"><\/span>/, "a picture amid words: the picture, an atom");
  assert.match(v.text, /Inline <code>Ctrl<\/code>\+<code>C<\/code>/, "a key: inline code, its words editable (stage P2e: the closed list of inline HTML shown as its format)");
  assert.match(v.text, /data-md-kind="footnote" data-md="[0-9a-f]{8}" data-md-fn="note"><sup>note<\/sup>/, "a footnote reference: its label, its footnote named (data-md-fn)");
  assert.ok(!v.text.includes("a comment that shows nothing"), "a comment shows nothing");
  assert.match(v.text, /<figure class="doc-image" data-block-id="[a-z][a-z0-9]{7}"><img src=".\/assets\/alone.png" alt="A picture alone"><figcaption><\/figcaption><\/figure>/, "a picture alone: a picture block");
  const unsafe = view("[x](javascript:alert(1)) and [y](vbscript:z)", options());
  assert.ok(!unsafe.text.includes('href="javascript'), "a link of another scheme is no link");
  assert.equal((unsafe.text.match(/data-md-kind="unsafe"/g) ?? []).length, 2);
}

// ---------- a page and the engine on the view, put writing back ----------

// A page opened on the view of `md`, editing; each commit is built by the page, applied by commitEdits on the view and
// written into the .md by put. `reopen` opens the page again on the file's view (what the page takes in when put
// wrote words the engine did not: P2's learn()).
function studio(md, name = "note.md") {
  const state = { md, name };
  state.reopen = () => {
    state.view = view(state.md, options(name));
    const { html, map } = instrument(state.view.text);
    const { document } = new JSDOM(html).window;
    const baselines = new Map();
    for (const block of map.blocks) baselines.set(block.id, prepareBlock(document.querySelector(`[data-ge-block="${block.id}"]`), block));
    let layout = captureLayout(document, map);
    Object.assign(state, { document, map, baselines });
    state.commits = createCommits({ root: document, map, baselines, units: new Map(), boxes: new Map(), getLayout: () => layout, setLayout: (next) => (layout = next) });
    state.opening = state.view.text;
    return state;
  };
  state.commit = () => {
    const built = state.commits.build();
    if (!built) return null;
    const receipt = commitEdits({ current: state.view.text, ...built.request, opening: state.opening, seal });
    const before = state.md;
    const written = put(state.md, state.view, receipt.text);
    state.last = { request: built.request, receipt, written, before };
    if (!written.refused) {
      state.md = written.file;
      state.view = written.view;
      state.commits.apply(built.pending, receipt);
    }
    return state.last;
  };
  // The text block whose words are exactly `words`, or the first holding them.
  state.host = (words) => {
    const hosts = [...state.document.querySelectorAll("[data-ge-block]")];
    return hosts.find((node) => node.textContent === words) ?? hosts.find((node) => node.textContent.includes(words));
  };
  // Replace `from` with `to` in a text node of the host (what typing there does).
  state.type = (words, from, to) => {
    const host = state.host(words);
    const walker = state.document.createTreeWalker(host, 4);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (node.parentElement.closest("[data-ge-atom]") || !node.data.includes(from)) continue;
      node.data = node.data.replace(from, to);
      return host;
    }
    throw new Error(`no text "${from}" in the block holding "${words}"`);
  };
  return state.reopen();
}

// The part of file `after` that differs from file `before`: [start, end) in before, and what stands there in after;
// offsets of the text without the BOM, as the view's map has them.
function changedSpan(beforeFile, afterFile) {
  const [before, after] = [parseMarkdown(beforeFile).md, parseMarkdown(afterFile).md];
  let start = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) start++;
  let tail = 0;
  while (tail < before.length - start && tail < after.length - start && before[before.length - 1 - tail] === after[after.length - 1 - tail]) tail++;
  return { start, end: before.length - tail, text: after.slice(start, after.length - tail) };
}

// One text change through the page: the .md changes only inside the source range of the unit the block belongs to,
// to `expected` there; the new file's view agrees with the engine's result (put's check, asserted again here).
function edit(md, words, from, to, { expected = null, name = "note.md" } = {}) {
  const s = studio(md, name);
  const host = s.type(words, from, to);
  const unitId = host.closest("[data-ge-unit]")?.getAttribute("data-block-id");
  const { receipt, written, before } = s.commit();
  assert.ok(!written.refused, `${words}: written (${JSON.stringify(written.refused)})`);
  assert.ok(receipt.texts.every((entry) => entry.status === "applied"), JSON.stringify(receipt.texts));
  const span = changedSpan(before, written.file);
  const range = view(before, options(name)).units.find((unit) => unit.id === unitId);
  const titleRange = view(before, options(name)).title;
  const [start, end] = range ? [range.start, range.end] : [titleRange.start, titleRange.end];
  if (written.file !== before) assert.ok(span.start >= start && span.end <= end, `${words}: the .md changed inside its block's source only (${span.start}-${span.end} in ${start}-${end})`);
  if (expected !== null) assert.equal(written.file, expected, `${words}: the file`);
  const again = view(written.file, { ...options(name), ids: s.view.ids });
  assert.equal(normalForm(again.text), normalForm(written.view.text));
  return { s, written, receipt, span };
}

// A paragraph, a heading, a list item, a table cell, a quote's paragraph: each change in its own words alone.
{
  const md = "# 标题\n\n第一段，写的是开头。\n\n## 小标题 *斜体*\n\n- 项一\n- 项二\n\n| 甲 | 乙 |\n|---|---|\n| 一 | 二 |\n\n> 引用一\n> 引用二\n";
  edit(md, "第一段", "开头", "开头（改）", { expected: md.replace("开头。", "开头（改）。") });
  edit(md, "小标题", "小标题", "新标题", { expected: md.replace("## 小标题", "## 新标题") });
  edit(md, "项二", "项二", "项二加长", { expected: md.replace("- 项二", "- 项二加长") });
  edit(md, "二", "二", "二（改）", { expected: md.replace("| 二 |", "| 二（改） |") });
  edit(md, "引用一", "引用二", "引用二又", { expected: md.replace("> 引用二", "> 引用二又") });
  edit(md, "标题", "标题", "大标题", { expected: md.replace("# 标题", "# 大标题") }); // the title, taken from the heading
  const deleted = edit(md, "第一段", "写的是", "", { expected: md.replace("写的是", "") });
  assert.equal(deleted.span.text, "", "a deletion takes the source out and writes nothing");
}

// A hard-wrapped paragraph: one word changed changes one line; the soft line breaks (shown as spaces) come back as
// they were, prefixes and all, in a list item and in a quote with a lazy line too.
{
  const md = read("hard-wrapped.md");
  const lines = (text) => text.split("\n");
  const changed = (a, b) => lines(a).filter((line, index) => line !== lines(b)[index]).length;
  const { written } = edit(md, "This paragraph", "seventy", "sixty");
  assert.equal(changed(md, written.file), 1, "one line of the paragraph changed");
  assert.equal(lines(written.file).length, lines(md).length);
  assert.equal(changed(md, edit(md, "A list item", "third line", "3rd line").written.file), 1, "in an item's continuation lines");
  assert.equal(changed(md, edit(md, "A quote", "lazy line", "lazy row").written.file), 1, "on a quote's lazy line");
  assert.equal(changed(md, edit(md, "A quote", "own marker", "own sign").written.file), 1, "on a quote's line");
}

// A CRLF file with a BOM and front matter: an edit keeps all three, on its own line.
{
  const md = read("crlf-bom.md");
  const { written } = edit(md, "第一段", "CRLF", "CRLF（不变）");
  assert.ok(written.file.startsWith(BOM), "the BOM is put back");
  assert.equal(written.file, md.replace("CRLF，", "CRLF（不变），"));
  assert.equal(written.file.split("\r\n").length, md.split("\r\n").length, "the line endings as they were");
  edit(md, "乙项", "乙项", "乙项目", { expected: md.replace("- 乙项", "- 乙项目") });
  edit(md, "code line one", "line one", "line 1", { expected: md.replace("code line one", "code line 1") });
  // A new line in a code block takes the file's line ending.
  const lines = edit(md, "code line one", "line one", "line one\nline one and a half").written.file;
  assert.equal(lines, md.replace("code line one", "code line one\r\nline one and a half"));
}

// (b) The page puts a space between inline code (or a formula) and a word beside it when it opens a block for editing,
// and sends it with the reader's first edit of the block: put writes none of them, only the reader's words.
{
  const md = "用`npm`安装，再用公式$x$算一下就好了。\n";
  const s = studio(md);
  s.type("安装", "就好了", "就行了");
  const { request, written } = s.commit();
  const sent = request.texts[0].parts?.[0]?.html ?? "";
  assert.match(sent, /用 <code>npm<\/code> 安装/, "the page sent the spaces it put beside the code");
  assert.match(sent, /公式 <span class="doc-math-inline">/, "and beside the formula");
  assert.equal(written.file, md.replace("就好了", "就行了"), "the .md takes the reader's words alone");
  assert.deepEqual(written.normalized, [1], "the block's view differs from the engine's by the page's spaces: the page must be told (P2 learn())");
  // Typing right after such a space: it was a space the reader saw, written as one.
  const t = studio("用`npm`安装。\n");
  t.type("安装", "安装", "X安装");
  assert.equal(t.commit().written.file, "用`npm`X安装。\n");
  // The page's own baseline of every block is the view's words padded by the same rule (inline.mjs mirrors it).
  for (const name of fixtures) {
    const page = studio(read(name));
    for (const block of page.map.blocks) assert.equal(normalForm(page.baselines.get(block.id)), normalForm(block.inner), `${name}: block ${block.id} padded as the page pads it`);
  }
}

// (c) A soft line break shows as a space; editing elsewhere in the paragraph leaves it a line break in the .md, as do
// the page's non-breaking spaces (the page writes them as spaces, put keeps the source's).
{
  const md = "First line of a paragraph\nsecond line, edited here.\n";
  edit(md, "First line", "edited", "changed", { expected: md.replace("edited", "changed") });
  const nbsp = `Words${NBSP}glued and more words.\n`;
  edit(nbsp, "glued", "more", "other", { expected: nbsp.replace("more", "other") });
  const reference = "Words&nbsp;glued and more words.\n";
  edit(reference, "glued", "more", "other", { expected: reference.replace("more", "other") });
}

// Escapes only where the words would read as syntax: as they are first, then the characters that may start syntax,
// then every ASCII punctuation character; always read back as typed.
{
  const md = "A plain paragraph here.\n\n| a | b |\n|---|---|\n| c | d |\n";
  edit(md, "A plain", "plain", "plain 2*3 = 6", { expected: md.replace("plain", "plain 2*3 = 6") }); // * alone reads as itself
  edit(md, "A plain", "plain", "*plain*", { expected: md.replace("plain", "\\*plain\\*") });
  edit(md, "A plain", "plain", "[x](y)", { expected: md.replace("plain", "\\[x\\](y)") });
  edit(md, "A plain", "plain", "<b>", { expected: md.replace("plain", "\\<b>") });
  edit(md, "A plain", "plain", "&amp;", { expected: md.replace("plain", "\\&amp;") });
  edit(md, "A plain", "A plain", "# A plain", { expected: md.replace("A plain", "\\# A plain") }); // at the line's start
  edit(md, "A plain", "plain", "a_b and _c_", { expected: md.replace("plain", "a_b and \\_c\\_") });
  // An address typed in text: GFM's autolink literals are found in text nodes after parsing (mdast-util-gfm), so no
  // escape keeps one plain text; the view shows a link the engine does not have, which the check allows (stage P2b:
  // verify.mjs, an allowed normalizing the receipt tells the page of). Written as typed.
  const typed = studio(md);
  typed.type("A plain", "plain", "https://example.com");
  const autolinked = typed.commit().written;
  assert.ok(!autolinked.refused, `an address typed: written (${JSON.stringify(autolinked.refused)})`);
  assert.equal(typed.md, md.replace("plain", "https://example.com"));
  assert.ok(autolinked.normalized.length > 0, "its block normalized: the view links the address");
  edit(md, "d", "d", "d|e", { expected: md.replace("| d |", "| d\\|e |") });
  edit(md, "A plain", "plain", "中文，“引号”！", { expected: md.replace("plain", "中文，“引号”！") });
  // A space typed at an edge of a block's words: Markdown keeps none there, so none is written (the block's view
  // differs from the engine's by it alone, which put allows).
  edit(md, "A plain", "A plain", " A plain", { expected: md });
  edit(md, "A plain", "here.", "here. ", { expected: md });
  edit(md, "A plain", "A plain", " B A plain", { expected: md.replace("A plain", "B A plain") });
}

// Words of inline code, a link's text, emphasis: the source between their markers changes.
{
  const md = "See `old code` and [the link](https://x.y) and **bold words** here.\n";
  edit(md, "See", "old code", "new code", { expected: md.replace("old code", "new code") });
  edit(md, "See", "the link", "a link", { expected: md.replace("[the link]", "[a link]") });
  edit(md, "See", "bold words", "bolder words", { expected: md.replace("**bold words**", "**bolder words**") });
  // A reference link's text: the definition stays.
  const reference = read("references.md");
  edit(reference, "See", "the guide", "the manual", { expected: reference.replace("[the guide][guide]", "[the manual][guide]") });
  // One of three items saying the same: that one alone.
  const third = studio(reference);
  const items = [...third.document.querySelectorAll("li")].filter((item) => item.textContent === "buy milk");
  items[1].firstChild.data = "buy bread";
  const { written } = third.commit();
  assert.equal(written.file, reference.replace("- [ ] buy milk\n- [ ] buy milk\n- [ ] buy milk", "- [ ] buy milk\n- [ ] buy bread\n- [ ] buy milk"));
}

// Words typed at the edge of an element, outside it (after inline code ending the block, before a link opening it, after
// an atom): written beside the element's source, in the formats around it.
{
  const outside = (md, words, place, text, expected) => {
    const s = studio(md);
    const host = s.host(words);
    place(host, s.document.createTextNode(text));
    const { written } = s.commit();
    assert.ok(!written.refused, `${md}: written (${JSON.stringify(written.refused)})`);
    assert.equal(written.file, expected);
  };
  outside("See `x`\n", "See", (host, node) => host.append(node), " more", "See `x` more\n");
  outside("[link](https://u.v) rest\n", "rest", (host, node) => host.prepend(node), "Go ", "Go [link](https://u.v) rest\n");
  outside("Press <kbd>K</kbd>\n", "Press", (host, node) => host.append(node), " now", "Press <kbd>K</kbd> now\n");
  outside("**Bold** start\n", "start", (host, node) => host.prepend(node), "Very ", "Very **Bold** start\n");
}

// Text beside a read-only atom stays editable; the atom is kept as written. An atom taken out goes from the file as
// written; a to-do ticked changes its box's one character; a format added is written in the document's way (P2:
// tests/unit/markdown-put.mjs has the rest of the structural changes).
{
  // An inline element of no format and its words (<span title="k">Ctrl</span>) are one atom (its preview), a footnote reference
  // another (a <kbd> is inline code since stage P2e: tests/unit/markdown-quotes.mjs).
  const md = "Press <span title=\"k\">Ctrl</span> and see[^1] here[^2].\n\n[^1]: Note.\n[^2]: Two.\n";
  const s = studio(md);
  const host = s.host("Press");
  assert.equal(host.querySelectorAll("[data-ge-atom]").length, 3, "the page takes each read-only atom as an atom (own.mjs ownInline)");
  edit(md, "Press", "and", "or", { expected: md.replace(" and ", " or ") });
  edit(md, "Press", "here", "there", { expected: md.replace("here[^2]", "there[^2]") }); // the words between two atoms
  const gone = studio(md);
  gone.host("Press").querySelectorAll("[data-ge-atom]")[2].remove();
  const taken = gone.commit();
  assert.ok(!taken.written.refused, JSON.stringify(taken.written.refused));
  assert.equal(gone.md, md.replace("here[^2]", "here"), "an atom taken out: its source goes, nothing else");
  const ticked = studio("- [ ] task\n");
  const changed = put(ticked.md, ticked.view, ticked.view.text.replace("<li data-md-task data-block-id", "<li data-md-task data-checked data-block-id"));
  assert.equal(changed.file, "- [x] task\n", "a to-do ticked: its box's character");
  const bold = put(md, view(md, options()), view(md, options()).text.replace(">Press ", "><strong>Press</strong> "));
  assert.equal(bold.file, md.replace("Press ", "**Press** "), "a format added: written as the document writes it");
  assert.equal(put(md, view(md, options()), view(md, options()).text.replace("doc-title\"></h1>", "doc-title\">X</h1>")).file, `# X\n\n${md}`, "a title from the file's name (no words in the view, stage P2c): a heading 1 put first (2.3)");
  assert.deepEqual(put("Changed since.\n", view(md, options()), view(md, options()).text).file, "Changed since.\n", "the view of the file as it is unchanged: nothing to write");
  assert.deepEqual(put("Changed since.\n", view(md, options()), view(md, options()).text.replace("here", "there")).refused.map((entry) => entry.reason), ["stale"], "a view of another text: refused");
}

// Random text edits through the page on every fixture: where written, inside the block's unit alone and read back as
// the engine has it; letters typed inside a text node always written.
{
  let seed = 7;
  const random = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  const pick = (list) => list[Math.floor(random() * list.length)];
  const WORDS = ["改", "word", "新的字", "x", "数据", "Ab"];
  let tried = 0;
  let written = 0;
  for (const name of fixtures) {
    const md = read(name);
    for (let round = 0; round < 12; round++) {
      const s = studio(md, name);
      // Not the parts Markdown has no place for (a code block's title, a picture's caption), nor a title from the front
      // matter or the file's name (P2's), nor a formula (its own editor).
      const skipped = new Set(["codeTitle", "mediaCaption", "tex", ...(s.view.title.source === "heading" ? [] : ["title"])]);
      const hosts = [...s.document.querySelectorAll("[data-ge-block]")].filter((host) => !skipped.has(host.getAttribute("data-ge-kind")));
      const host = pick(hosts);
      const texts = [];
      const walker = s.document.createTreeWalker(host, 4);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) if (!node.parentElement.closest("[data-ge-atom]") && node.data.trim().length > 1) texts.push(node);
      if (texts.length === 0) continue;
      const node = pick(texts);
      const at = 1 + Math.floor(random() * (node.data.length - 1));
      const deleting = random() < 0.3;
      const strictlyInside = at > 0 && at < node.data.length && !/\s/.test(node.data[at - 1]) && !/\s/.test(node.data[at]);
      node.data = deleting ? node.data.slice(0, at) + node.data.slice(Math.min(node.data.length, at + 1 + Math.floor(random() * 3))) : node.data.slice(0, at) + pick(WORDS) + node.data.slice(at);
      const unitId = host.closest("[data-ge-unit]")?.getAttribute("data-block-id");
      const { written: out, before } = s.commit() ?? {};
      if (!out) continue;
      tried++;
      if (out.refused) {
        assert.ok(deleting || !strictlyInside, `${name}: letters typed inside a text node are written (${JSON.stringify(out.refused)})`);
        continue;
      }
      written++;
      const span = changedSpan(before, out.file);
      const unit = view(before, options(name)).units.find((each) => each.id === unitId) ?? view(before, options(name)).title;
      assert.ok(span.start >= unit.start && span.end <= unit.end, `${name}: changed inside the block's source only`);
    }
  }
  assert.ok(written >= tried * 0.8 && tried > 50, `random edits: ${written} of ${tried} written`);
  console.log(`Random text edits through the page: ${written} of ${tried} written, each inside its block's source.`);
}

console.log("Markdown lens: the view (G1, fixed point, ids, map) of the fixtures, the title, shadow ids, read-only blocks and atoms, text edits through the page and the engine written back into the .md where they were made.");
