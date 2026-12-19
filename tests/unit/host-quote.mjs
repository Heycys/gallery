import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { view } from "../../src/formats/markdown/index.mjs";
import { blockQuote, quoteProblems, sourceQuote, wholeQuote } from "../../src/formats/markdown/lines.mjs";
import { blockText } from "../../src/formats/markdown/note-places.mjs";
import { squash } from "../../src/shared/annotations.mjs";
import { quoteShapeProblems } from "../../src/shared/embed.mjs";
import { fromV1, quoteText, relocateQuote, selectionQuote, v1Quote, wholeQuote2 } from "../../src/shared/host-quote.mjs";
import { inLanguage } from "../../src/shared/i18n/index.mjs";
import { lineStarts } from "../../src/shared/text-lines.mjs";

// A quote of a document for a host (src/shared/host-quote.mjs; docs/folders.md "Lines and quotes"): the words selected alone and where
// they are, in Chinese, in emoji, two characters of a paragraph, one of several alike; the file's own characters they are only where
// that is sure; found again in another version, one place, several or none; the first protocol's quote both ways; the plain text.

const zh = (run) => inLanguage("zh", run);
const en = (run) => inLanguage("en", run);
const SHA = `3f2a9c1d${"0".repeat(56)}`;
const doc = { provider: "snapshot", id: "snap-1", path: "docs/report.md", version: "v7", sha256: SHA };

// The page of a Markdown text as the embed's script reads a selection of it: the text its blocks show one after another, each
// character with the source it is of (the view's own map: what a quote's `source` is held to), and the blocks' units.
function pageOf(md) {
  const shown = view(md);
  const blocks = shown.blocks.map((block) => ({ ...blockText(shown, block), unit: shown.units[block.unit] }));
  return { md: shown.md, blocks };
}
// The selection of characters `a` to `b` of blocks `from` to `to` (one by default): selectionQuote's, and what the map says it is.
function selectionOf(page, from, a, b, to = from) {
  const blocks = page.blocks.slice(from, to + 1);
  const text = blocks.map((block) => block.text).join("");
  const map = blocks.flatMap((block) => block.map);
  const end = text.length - blocks.at(-1).text.length + b;
  return { selection: { units: blocks.map((block) => block.unit), words: { text, start: a, end } }, text, places: map.slice(a, end), words: text.slice(a, end) };
}
// Block `at`'s `nth` place of `words` selected.
function select(page, words, { at = page.blocks.findIndex((block) => block.text.includes(words)), nth = 0 } = {}) {
  let a = -1;
  for (let count = 0; count <= nth; count++) a = page.blocks[at].text.indexOf(words, a + 1);
  assert.ok(at >= 0 && a >= 0, `the page shows ${words}`);
  return selectionOf(page, at, a, a + words.length).selection;
}

// ---------- the words alone ----------
const report = pageOf("# 报告\n\n这一版的**目标**是先做完引用，\n再看目标有没有变。\n\n1. 第一项的目标\n2. 第二项\n\n```js\n// 1. <div> 目标\nconst a = 1;\n```\n\n> 引用 A &amp; B 的话\n");
const { md } = report;
const at = (words, from = 0) => md.indexOf(words, from);
{
  const plain = select(report, "目标", { nth: 1 });
  const quote = selectionQuote(md, plain, { doc });
  assert.equal(quote.text, "目标", "two characters selected: those two, no line and nothing around them");
  assert.deepEqual(quote.lines, { start: 4, end: 4 }, "the line the words are on, where the file's own characters are sure");
  const start = at("目标有没有");
  assert.deepEqual(quote.source, { start, end: start + 2, text: "目标" }, "the second of two alike, not the first");
  assert.deepEqual([quote.doc, quote.view, quote.locate.start, quote.locate.end, quote.locate.quote], [doc, "rendered", start, start + 2, "目标"]);
  assert.deepEqual(Object.keys(quote), ["doc", "view", "text", "lines", "source", "locate"], "no context, no key more, unless asked for");
  const wider = selectionQuote(md, plain, { doc, context: "lines" });
  assert.deepEqual(wider.context, { lines: { start: 3, end: 4 }, text: "这一版的**目标**是先做完引用，\n再看目标有没有变。" }, "asked for: the block's whole lines, as written");
  assert.equal(wider.text, "目标", "and the words still alone");

  // The marks between its words: the words as shown, the block's lines, no `source` made up.
  const marked = selectionQuote(md, select(report, "的目标是先"), { doc });
  assert.deepEqual([marked.text, marked.lines, "source" in marked], ["的目标是先", { start: 3, end: 4 }, false]);
  assert.deepEqual(selectionQuote(md, select(report, "目标"), { doc }).source, { start: at("目标"), end: at("目标") + 2, text: "目标" }, "the words within the marks: the file has them as they are");
  // A list item (its number is none of its words), a code block (marks there are its own), a character reference.
  assert.deepEqual(selectionQuote(md, select(report, "第一项的目标"), { doc }).source, { start: at("第一项"), end: at("第一项") + 6, text: "第一项的目标" });
  const code = selectionQuote(md, select(report, "<div> 目标\nconst a"), { doc });
  assert.deepEqual([code.text, code.lines, code.source?.text], ["<div> 目标\nconst a", { start: 10, end: 11 }, "<div> 目标\nconst a"], "a code block's own marks and lines");
  const reference = selectionQuote(md, select(report, "A & B"), { doc });
  assert.deepEqual([reference.text, reference.lines, "source" in reference], ["A & B", { start: 14, end: 14 }, false], "a reference read: not the file's characters");
  assert.deepEqual(selectionQuote(md, select(report, "B 的话"), { doc }).source?.text, "B 的话");
  // Over several blocks, and the line endings at its ends left out.
  const both = selectionOf(report, report.blocks.findIndex((block) => block.text.includes("第一项")), 2, 2, report.blocks.findIndex((block) => block.text.includes("第二项")));
  const over = selectionQuote(md, both.selection, { doc });
  assert.deepEqual([over.text, over.lines], ["项的目标第二", { start: 6, end: 7 }]);
  assert.equal(selectionQuote(md, { units: report.blocks.map((block) => block.unit), words: { text: "\n目标\n\n", start: 0, end: 5 } }).text, "目标");
}

// Nothing selected is no quote.
const unit = report.blocks[0].unit;
for (const nothing of [null, {}, { start: 3, end: 3 }, { start: 4, end: 6.5 }, { start: at("\n"), end: at("\n") + 2 }, { units: [], words: { text: "a", start: 0, end: 1 } }, { units: [unit] }, { units: [unit], words: { text: "a  b", start: 1, end: 3 } }]) {
  assert.equal(selectionQuote(md, nothing, { doc }), null, JSON.stringify(nothing));
}

// ---------- the source's own selection, for each line ending ----------
for (const [name, eol] of [["LF", "\n"], ["CRLF", "\r\n"], ["CR", "\r"]]) {
  const text = ["{", "  \"目标\": 1,", "  \"b\": 👨‍👩‍👧", "}", ""].join(eol);
  const start = text.indexOf("目标");
  const two = selectionQuote(text, { start: start + 2, end: start }, { doc: { ...doc, path: "a.json" }, view: "raw" });
  assert.deepEqual([two.view, two.text, two.lines, two.source], ["raw", "目标", { start: 2, end: 2 }, { start, end: start + 2, text: "目标" }], name);
  // From line 1's ending through line 3's: the words of lines 2 and 3, the words ended by LF, the file's own as they are.
  const lines = selectionQuote(text, { start: 1, end: text.indexOf("}") }, { context: "lines", record: 3 });
  assert.equal(lines.text, "  \"目标\": 1,\n  \"b\": 👨‍👩‍👧", `${name}: its words, no ending at either end`);
  assert.equal(lines.source.text, `  "目标": 1,${eol}  "b": 👨‍👩‍👧`, `${name}: as written`);
  assert.equal(text.slice(lines.source.start, lines.source.end), lines.source.text);
  assert.deepEqual([lines.lines, lines.record, lines.doc, lines.view, lines.context.lines], [{ start: 2, end: 3 }, { index: 3 }, {}, "source", { start: 2, end: 3 }], name);
  assert.deepEqual(selectionQuote(text, { start: 1, end: text.indexOf("}") }, { starts: lineStarts(text) }).lines, { start: 2, end: 3 });
}

// Cut: between two characters, and how many there were said.
{
  const family = "👨‍👩‍👧";
  const text = `${family.repeat(3)}末尾`;
  const quote = selectionQuote(text, { start: 0, end: text.length }, { most: 12, context: "lines" });
  assert.deepEqual([quote.text, quote.cut, quote.source, quote.context], [family.repeat(2), { total: 17 }, { start: 0, end: text.length, text: family.repeat(2), cut: { total: 17 } }, { lines: { start: 1, end: 1 }, text: family.repeat(2), cut: { total: 17 } }], "every text it carries, the place whole");
  assert.equal(selectionQuote(text, { start: 0, end: text.length }, { most: 17, unit: "utf16" }).text, family.repeat(2), "by code units");
  const emoji = `${"😀".repeat(40)}目标${"😀".repeat(40)}`;
  const { locate } = selectionQuote(emoji, { start: 80, end: 82 });
  assert.ok(locate.prefix.isWellFormed() && locate.suffix.isWellFormed(), "the words around it hold no half of a pair");
  const long = selectionQuote("字".repeat(20_001), { start: 0, end: 20_001 });
  assert.deepEqual([long.text.length, long.cut], [20_000, { total: 20_001 }], "20,000 unless another number is asked for");
}

// `source` is never another place: every selection of random pages, held to the view's own map of each character.
{
  let seed = 20261215;
  const random = (below) => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return Math.floor((seed / 2147483648) * below);
  };
  const words = ["目标", "看目标", "目", "标", "a", " ", "**目标**", "目**标**", "`目标`", "[目标](目标)", "[看](目标.md)", "&lt;目标", "\\*目标", "~~标~~", "<b>目</b>标", "，", "1. 目标", "$目标$", "[^目标]", "![目标](a.png)"];
  const starts = ["", "", "- ", "1. ", "# ", "> ", "- [x] ", "  "];
  let sure = 0;
  let all = 0;
  for (let round = 0; round < 260; round++) {
    const text = Array.from({ length: 1 + random(5) }, () => {
      const line = Array.from({ length: 1 + random(6) }, () => words[random(words.length)]).join("");
      return random(7) === 0 ? `\`\`\`目标\n${line}\n\`\`\`` : `${starts[random(starts.length)]}${line}`;
    }).join(["\n", "\n\n", "\r\n\r\n"][random(3)]);
    const page = pageOf(text);
    for (let pick = 0; pick < 12 && page.blocks.length; pick++) {
      const from = random(page.blocks.length);
      const to = Math.min(page.blocks.length - 1, from + random(2));
      const [a, b] = [random(page.blocks[from].text.length + 1), random(page.blocks[to].text.length + 1)];
      const { selection, words: picked, places } = selectionOf(page, from, a, b, to);
      const quote = from === to && b <= a ? null : selectionQuote(page.md, selection);
      if (!quote) continue;
      all++;
      assert.equal(squash(quote.text), squash(picked), "the words as the page shows them");
      if (!quote.source) continue;
      sure++;
      const own = places.filter((place, index) => squash(picked[index]));
      const said = JSON.stringify({ text, picked, source: quote.source });
      assert.equal(squash(quote.source.text), squash(picked), said);
      assert.equal(page.md.slice(quote.source.start, quote.source.end), quote.source.text);
      // Each character in the place the map has for it (a formula's is the whole formula's).
      let index = 0;
      for (let place = quote.source.start; place < quote.source.end; place++) {
        if (!squash(page.md[place])) continue;
        const its = own[index++];
        if (its) assert.ok(its[0] <= place && place < its[1], `character ${index} where the view's own map has it: ${said}`);
      }
    }
  }
  assert.ok(all > 1000 && sure > all / 4, `${sure} of ${all} selections with the file's own characters`);
}

// ---------- the whole, and a picture ----------
{
  const whole = wholeQuote2("a\r\nb\r\n", { doc });
  assert.deepEqual([whole.text, whole.lines, whole.source, whole.whole], ["a\nb", { start: 1, end: 2 }, { start: 0, end: 6, text: "a\r\nb\r\n" }, true]);
  assert.deepEqual(wholeQuote2("", {}).lines, { start: 1, end: 1 });
  const picture = wholeQuote2(null, { doc: { ...doc, path: "a.png" }, view: "image", image: { path: "img/a.png", width: 640, height: 480 } });
  assert.deepEqual(picture, { doc: { ...doc, path: "a.png" }, view: "image", text: "", image: { path: "img/a.png", width: 640, height: 480 }, whole: true });
  assert.deepEqual(wholeQuote2(null, { view: "image", doc }).image, { path: "docs/report.md", width: null, height: null });
  assert.deepEqual(relocateQuote(picture, "img/a.png"), { state: "lost" });
  assert.equal(v1Quote(picture), null, "the first protocol says no picture");
}

// ---------- found again in another version ----------
const found = (text, words, from = 0) => {
  const start = text.indexOf(words, from);
  return { start, end: start + words.length };
};
{
  const text = "第一行\n甲方的目标是上线。\n第三行\n";
  const quote = selectionQuote(text, found(text, "目标"), { doc });
  const later = `﻿新加的一行\r\n又一行\r\n甲方的目标是上线。\r\n`;
  const start = later.indexOf("目标") - 1;
  assert.deepEqual(relocateQuote(quote, later), { state: "relocated", lines: { start: 3, end: 3 }, start, end: start + 2 }, "its one place, the byte order mark no character of an offset");
  assert.deepEqual(relocateQuote(quote, "别的话"), { state: "lost" }, "gone");
  assert.deepEqual(relocateQuote(quote, "这里也说目标而已"), { state: "lost" }, "two characters where nothing around them is as it was: not said to be those");
  assert.deepEqual(relocateQuote(selectionQuote(text, found(text, "甲方的目标是上线"), { doc }), "甲方的目标是下线。"), { state: "lost" }, "edited: lost, never said to be the same words");
}
{
  // Paragraphs alike: told apart by what is around them, else listed.
  const text = "开头的话在这里\n\n重复的一段话\n\n中间的话在这里\n\n重复的一段话\n\n末尾的话在这里\n";
  const second = selectionQuote(text, found(text, "重复的一段话", 20), { doc });
  assert.deepEqual(second.lines, { start: 7, end: 7 });
  assert.deepEqual(relocateQuote(second, `插一行\n\n${text}`).lines, { start: 9, end: 9 }, "the second of the two, by the words around it");
  const alike = "重复的一段话\n\n重复的一段话\n\n重复的一段话\n\n重复的一段话\n\n重复的一段话\n\n重复的一段话\n\n重复的一段话\n\n重复的一段话\n\n重复的一段话\n\n重复的一段话\n\n重复的一段话\n";
  const middle = selectionQuote(alike, found(alike, "重复的一段话", 30), { doc });
  const several = relocateQuote(middle, alike);
  assert.equal(several.state, "ambiguous", "nothing tells them apart: never the first of them");
  assert.ok(several.count > 1 && several.count === several.candidates.length);
  for (const place of several.candidates) {
    assert.equal(alike.slice(place.start, place.end), "重复的一段话");
    assert.deepEqual(place.lines.start, alike.slice(0, place.start).split("\n").length);
  }
  const many = relocateQuote(selectionQuote("前甲后", { start: 1, end: 2 }), "前甲后\n".repeat(50));
  assert.deepEqual([many.state, many.count, many.candidates.length, many.candidates[19].lines], ["ambiguous", 50, 20, { start: 20, end: 20 }], "the first 20 of them, and how many there are");
}
{
  // A selection of the rendered page found in the other version's source, its marks, tags and addresses aside.
  const page = pageOf("看**目标**里的 [说明](a.md)，再写 C++ 和 C 的例子\n");
  const of = (words) => selectionQuote(page.md, select(page, words), { doc });
  const later = "# 新标题\n\n看*目标*里的 [说明](b.md \"说明\")，再写 C++ 和 C 的例子\n";
  const across = relocateQuote(of("看目标里的 说明，再"), later);
  assert.deepEqual([across.state, across.lines, later.slice(across.start, across.end)], ["relocated", { start: 3, end: 3 }, "看*目标*里的 [说明](b.md \"说明\")，再"], "through other marks and another address");
  const plus = relocateQuote(of("C++"), later);
  assert.deepEqual([plus.state, later.slice(plus.start, plus.end)], ["relocated", "C++"], "its marks are its own characters");
  assert.deepEqual(relocateQuote(of("C++"), "看目标里的说明，再写 C 和 C 的例子\n"), { state: "lost" }, "C++ is not a C");
  const coded = pageOf("```js\nif (a <b> c) go();\n```\n");
  const line = relocateQuote(selectionQuote(coded.md, select(coded, "(a <b> c)"), { doc }), "```js\n// 新\nif (a <b> c) go();\n```\n");
  assert.deepEqual(line.lines, { start: 3, end: 3 }, "a code block's words");
  const entity = pageOf("价格 A & B 一样\n");
  assert.equal(relocateQuote(selectionQuote(entity.md, select(entity, "A & B 一样")), "价格 A &amp; B 一样\n").state, "relocated", "a character reference read");
  assert.equal(relocateQuote(selectionQuote("a ++ b", { start: 2, end: 4 }, { view: "rendered" }), "a ++ b").state, "relocated", "words of marks alone: as they are");
}
{
  const text = `前言\n${"长".repeat(30)}尾巴\n`;
  const quote = selectionQuote(text, { start: 3, end: text.length }, { most: 10 });
  assert.deepEqual(relocateQuote(quote, `新\n${text}`), { state: "relocated", lines: { start: 3, end: 3 }, start: 5, end: 15, cut: true }, "words that were cut: by those it keeps");
  assert.deepEqual(relocateQuote(wholeQuote2(text, { doc }), "a\nb\nc\n"), { state: "relocated", lines: { start: 1, end: 3 }, start: 0, end: 6 }, "the whole of the other");
  assert.deepEqual([relocateQuote(null, "a"), relocateQuote({}, "a")], [{ state: "lost" }, { state: "lost" }]);
}

// ---------- the first protocol's quote, both ways ----------
const artifact = { id: "v7", sha256: SHA };
{
  for (const eol of ["\n", "\r\n", "\r"]) {
    const text = ["# 标题", "", "第一段的字", "第二行", ""].join(eol);
    const [start, end] = [text.indexOf("第一段") + 1, text.indexOf("第二行") + 2];
    const made = selectionQuote(text, { start, end }, { doc });
    const first = sourceQuote(text, start, end, { artifact });
    assert.deepEqual(v1Quote(made), first, "a selection of the source: the first protocol's own");
    assert.deepEqual(quoteShapeProblems(v1Quote(made)), []);
    assert.deepEqual(fromV1(first, { doc: { provider: "snapshot", id: "snap-1", path: "docs/report.md" } }), made, "and back");
    assert.deepEqual(v1Quote(fromV1(first)), first);
    const whole = wholeQuote(text, { artifact });
    assert.deepEqual(v1Quote(wholeQuote2(text, { doc })), whole);
    assert.deepEqual(fromV1(whole, { doc }), wholeQuote2(text, { doc }));
    assert.deepEqual(v1Quote(fromV1(whole)), whole);
  }
  // A selection of the rendered page: the first protocol's anchor and excerpt are the block's whole lines, the words its locate's.
  const selection = select(report, "的目标是先");
  const first = blockQuote(md, selection.units, { artifact, words: selection.words });
  assert.equal(first.excerpt, "这一版的**目标**是先做完引用，\n再看目标有没有变。");
  const second = fromV1(first, { doc });
  assert.deepEqual([second.view, second.text, second.lines, second.context], ["rendered", "的目标是先", { start: 3, end: 4 }, { lines: { start: 3, end: 4 }, text: first.excerpt }], "its words are those selected, never the lines");
  assert.deepEqual(v1Quote(second), first, "and back");
  assert.deepEqual(v1Quote(selectionQuote(md, selection, { doc, context: "lines" })), first, "a quote with its lines, said as the first protocol says it");
  assert.deepEqual(fromV1(first, { view: "source" }).view, "source", "the panel's view where the host gives it");
  assert.deepEqual(fromV1(first).doc, { provider: "snapshot", version: "v7", sha256: SHA });
  // What it does not say, and what was cut.
  const unnamed = sourceQuote("目标", 0, 2);
  assert.deepEqual([unnamed.artifact, fromV1(unnamed).doc, v1Quote(fromV1(unnamed))], [null, { provider: "snapshot" }, unnamed]);
  assert.deepEqual(v1Quote(second, { artifact: { id: 9 } }).artifact, { id: 9 }, "the host's own reference");
  const long = fromV1(sourceQuote("字".repeat(20_005), 0, 20_005), { doc, view: "source" });
  assert.deepEqual([long.text.length, long.cut, long.source.cut], [20_000, { total: null }, { total: null }], "cut, how many there were not known");
  const cutWhole = fromV1(wholeQuote("字\n".repeat(15_000)), { lines: 15_000 });
  assert.deepEqual([cutWhole.lines, cutWhole.cut], [{ start: 1, end: 15_000 }, { total: null }], "a whole one's lines, as `ready` said them");
  const wordy = "长长的一段话。".repeat(500);
  const selected = blockQuote(`${wordy}\n尾`, [{ start: 0, end: wordy.length + 2 }], { words: { text: `${wordy}尾`, start: 0, end: wordy.length } });
  assert.deepEqual([fromV1(selected).text.length, fromV1(selected).cut], [2000, { total: null }], "the first protocol keeps 2,000 characters of the words selected: never the lines in their place");
  assert.deepEqual(v1Quote(fromV1(selected)), selected);
  for (const wrong of [null, {}, { ...first, anchor: { kind: "image_region" } }, { ...first, other: 1 }]) assert.equal(fromV1(wrong), null);
  assert.deepEqual(quoteProblems(v1Quote(second)), []);
}

// ---------- the plain text ----------
{
  const quote = selectionQuote(md, select(report, "目标", { nth: 1 }), { doc });
  const lines = selectionQuote("a\r\n```\r\nb", { start: 0, end: 9 }, { doc: { ...doc, path: "src/app.ts" } });
  zh(() => {
    assert.equal(quoteText(quote), "docs/report.md:4 · 版本 3f2a9c1d\n```markdown\n目标\n```", "as a copied reference: the place, the version, the words fenced");
    assert.equal(quoteText(quote, { label: "报告（第 7 版）", note: "换个说法  \n" }), "报告（第 7 版）:4 · 版本 3f2a9c1d\n```markdown\n目标\n```\n换个说法");
    assert.equal(quoteText(lines, { version: null }), "src/app.ts:1-3\n````ts\na\n```\nb\n````", "a fence longer than the one inside; no version said");
    assert.equal(quoteText(lines, { version: "aabbccdd11", most: 5, note: "看这里" }), "src/app.ts:1-3 · 版本 aabbccdd\n````ts\na\n```\n````\n（只带了前 5 字，共 7 字）\n看这里", "cut: said under the fence, the note after it");
    const cut = selectionQuote("字".repeat(1300), { start: 0, end: 1300 }, { doc, most: 1200 });
    assert.ok(quoteText(cut).endsWith("\n（只带了前 1,200 字，共 1,300 字）"));
    assert.ok(quoteText(cut, { most: 100, unit: "utf16" }).endsWith("\n（只带了前 100 字，共 1,300 字）"), "cut twice: of all there were");
    assert.ok(quoteText({ ...cut, cut: { total: null } }).endsWith("\n（只带了前 1,200 字，后面的没带）"));
    assert.equal(quoteText(quote, { most: 0 }), "docs/report.md:4 · 版本 3f2a9c1d\n（没带代码：选中了 1 行）", "no words at all: the place alone");
    const picture = wholeQuote2(null, { doc: { ...doc, path: "a.png" }, view: "image", image: { path: "img/a.png", width: 640, height: 480 } });
    assert.equal(quoteText(picture, { note: "太暗了" }), "img/a.png · 整张图片 640×480 · 版本 3f2a9c1d\n太暗了");
    assert.equal(quoteText({ ...picture, image: { path: "b.png", width: null, height: null } }, { version: null }), "b.png · 整张图片");
    assert.equal(quoteText(wholeQuote2("a\nb\n", { doc })), "docs/report.md:1-2 · 版本 3f2a9c1d\n```markdown\na\nb\n```");
  });
  en(() => {
    assert.equal(quoteText(lines, { most: 5 }), "src/app.ts:1-3 · version 3f2a9c1d\n````ts\na\n```\n````\n(only the first 5 of 7 characters included)");
    assert.ok(quoteText({ ...lines, cut: { total: null } }).endsWith("\n(only the first 7 characters included, the rest left out)"));
  });
}

console.log("Checked a host's quotes: the words selected alone (two characters, one of two alike, within and across marks, a list's, a code block's, several blocks', an emoji of several), their lines and the file's own characters only where the view's map says the same, the whole lines only when asked, each text cut between characters; a quote found again in another version (one place, several alike listed, gone or edited), through the marks of a rendered page's; the first protocol's quote both ways; the plain text byte for byte in Chinese and English.");
