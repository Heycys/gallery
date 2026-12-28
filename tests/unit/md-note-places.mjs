import "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { reportUnits } from "../../src/editor/annotations.mjs";
import { rematch, unitFacts } from "../../src/editor/source/rematch.mjs";
import { lightView } from "../../src/formats/markdown/bounded-jobs.mjs";
import { view } from "../../src/formats/markdown/index.mjs";
import { lineOf, lineSpan, lineStarts } from "../../src/formats/markdown/lines.mjs";
import { blockPlaces, blockText, createRawSearch, holdsWords, notePlaces, rawPlaces, sourceAnchor, sourceUnits } from "../../src/formats/markdown/note-places.mjs";
import { checkAnnotations, cleanItem, cleanPlace, excerptOf, locateAnchor, squash } from "../../src/shared/annotations.mjs";
import { projectRoot } from "../../src/shared/paths.mjs";

// Where a Markdown file's 批注 are, by the lines of the .md (md-note-places of md-annotate; docs/editor.md "Annotations", "Finding
// them again"; src/formats/markdown/note-places.mjs). Pure: a view's map (render.mjs) read back into lines, exact (a note's words'
// first character to their last) or its blocks' whole; a place said exact always spans lines holding its words (V10); every fixture
// in LF, CRLF, CR alone and with a byte order mark the same lines; an Agent's write (rematch.mjs, as editor/formats.mjs matches a
// text written outside): ten lines put before, a section moved, emphasis marks and links changed (V3–V5), the same words twice
// (V6: ambiguous, placed again), a paragraph deleted (V7: lost, kept), a sentence replaced (V8: lost, never moved onto the line's
// new words), a block id matched onto a paragraph its words left (D2: searchAll); a selection of the source as an anchor (D7); the
// lines of a file with no view (rawPlaces), the same read a window at a time (createRawSearch: md-notes-raw); a place as the file
// keeps it.

const FIXTURES = path.join(projectRoot, "tests", "fixtures", "markdown");
const fixtures = fs.readdirSync(FIXTURES).filter((name) => name.endsWith(".md")).sort();
const read = (name) => fs.readFileSync(path.join(FIXTURES, name), "utf8");
const OPTIONS = { doc: "abcd1234", name: "note.md" };
const BOM = "\ufeff";
const VERSION = "0123456789abcdef";
const viewOf = (md, ids = null) => view(md, ids ? { ...OPTIONS, ids } : OPTIONS);
let serial = 0;
const nextId = () => `note${String(++serial).padStart(4, "0")}`;

// The innermost unit whose text (as the check reads it) holds `quote`, and the page's anchor on its `occurrence`-th place there.
function noteOn(v, quote, { occurrence = 1, id = nextId() } = {}) {
  const units = reportUnits(v.text);
  const unit = units.filter((each) => each.text.includes(quote)).sort((a, b) => a.text.length - b.text.length)[0];
  assert.ok(unit, `a block holds ${JSON.stringify(quote)}`);
  let at = -1;
  for (let n = 0; n < occurrence; n++) at = unit.text.indexOf(quote, at + 1);
  assert.ok(at >= 0, `${JSON.stringify(quote)} is there ${occurrence} times`);
  return { id, text: "改一改", anchor: { kind: "text", blocks: [unit.id], ...excerptOf(unit.text, at, at + quote.length) } };
}
// A note on the words from `first` in one block to the end of `last` in a later one (its blocks: those from the one to the other,
// siblings), as the page makes one of a selection across blocks.
function noteAcross(v, first, last) {
  const units = reportUnits(v.text);
  const a = units.findIndex((each) => each.text.includes(first));
  const b = units.findIndex((each, at) => at > a && each.text.includes(last));
  const blocks = units.slice(a, b + 1).filter((each) => each.parent === units[a].parent);
  const text = blocks.map((each) => each.text).join("\n");
  const start = text.indexOf(first);
  const end = text.lastIndexOf(last) + last.length;
  return { id: nextId(), text: "跨段", anchor: { kind: "text", blocks: blocks.map((each) => each.id), ...excerptOf(text, start, end) } };
}
const wholeNote = (v, quote) => {
  const unit = reportUnits(v.text).filter((each) => each.text.includes(quote)).sort((a, b) => a.text.length - b.text.length)[0];
  return { id: nextId(), text: "整块", anchor: { kind: "blocks", blocks: [unit.id], quote: unit.text.slice(0, 200) } };
};
// The check (searchAll: a Markdown file's) and the places of `items` on view `v`.
function placed(v, items, { searchAll = true } = {}) {
  const units = reportUnits(v.text);
  const checked = checkAnnotations(items, units, { searchAll });
  const places = notePlaces({ view: v, items: checked.items, states: checked.states, texts: new Map(units.map((unit) => [unit.id, unit.text])) });
  const byId = new Map(checked.items.map((item) => [item.id, item]));
  return { checked, places, item: (id) => byId.get(id), state: (id) => checked.states.get(id)?.state ?? null };
}
// The view of `next`, written by someone else after `before`, its ids matched to those of `before` as markdownFormat matches them.
function written(before, next) {
  const fresh = viewOf(next);
  const out = rematch(unitFacts(before.text, { ids: before.ids, units: before.units }), unitFacts(fresh.text, { ids: fresh.ids, units: fresh.units }));
  return out.ids.some(Boolean) ? viewOf(next, out.ids) : fresh;
}
// The line (from 1) of `md` the first `words` are on (any line ending).
const lineOfWords = (md, words) => {
  const lines = md.replace(/^\ufeff/, "").split(/\r\n|\n|\r/);
  const at = lines.findIndex((line) => line.includes(words));
  assert.ok(at >= 0, `${JSON.stringify(words)} is in the file`);
  return at + 1;
};
const linesOf = (md, place) => {
  const text = md.replace(/^\ufeff/, "");
  const span = lineSpan(text, place.startLine, place.endLine, lineStarts(text));
  return text.slice(span.start, span.end);
};
const exactAt = (place, line, endLine = line, label = "") => assert.deepEqual(place && { startLine: place.startLine, endLine: place.endLine, exact: place.exact }, { startLine: line, endLine, exact: true }, label);

// ---------- holdsWords ----------
assert.ok(holdsWords("这是**“重点”**内容", "“重点”内容"));
assert.ok(holdsWords("5 &lt; 6 &amp; &copy; 2026", "5 < 6 & © 2026"), "the source's references read");
assert.ok(holdsWords("公式$E=mc^2$在句中", "公式 \\(E=mc^2\\) 在句中"), "a formula's delimiters left out of the words");
assert.ok(holdsWords("\\*not emphasis\\*", "*not emphasis*"));
assert.ok(!holdsWords("another line altogether", "the words"), "words not there");
assert.ok(!holdsWords("b a", "ab"), "in their order");

// ---------- notes made while a callout's title was words of a quote (before 0.5.5, a folder that is no vault) ----------
{
  const md = "前\n\n> [!WARNING] 小心这一步\n> 先停服务，再换文件。\n\n> [!info]- 折起来的细节\n>\n> 藏着的话。\n\n> [!tip] 只有标题\n\n后\n";
  const v = viewOf(md);
  const box = (words) => reportUnits(v.text).find((each) => each.text.includes(words)).id;
  const old = (quote, prefix, suffix, blocks) => ({ id: nextId(), text: "旧的", anchor: { kind: "text", blocks, quote, prefix, suffix } });
  const items = [
    old("小心这一步", "[!WARNING] ", " 先停服务，再换文件。", [reportUnits(v.text).findLast((each) => each.text === "先停服务，再换文件。").id]), // its paragraph, now the words alone
    old("起来的细节", "[!info]- 折", "", ["gone0001"]),
    old("[!tip] 只有标题", "", "", ["gone0002"]),
    old("步 先停服务", "[!WARNING] 小心这一", "，再换文件。", ["gone0003"]),
    old("没有的话", "[!WARNING] ", " 先停服务", ["gone0004"]),
    old("藏着的话", "", "", ["gone0005"]), // (where words stood other than these do: gone, as ever)
  ];
  const { places, item, state } = placed(v, items);
  assert.deepEqual(items.slice(0, 4).map(({ id }) => [state(id), item(id).anchor.blocks[0], places[id]?.startLine]), [[null, box("小心这一步"), 3], [null, box("折起来的细节"), 6], [null, box("只有标题"), 10], [null, box("小心这一步"), 3]], "found in the callout whose title they are");
  assert.deepEqual([state(items[4].id), state(items[5].id)], ["lost", "lost"], "words that are nowhere, or stand otherwise: lost");
  assert.equal(placed(v, items, { searchAll: false }).state(items[1].id), "lost", "a Gallery document's: as before");
}

// ---------- notes made while a container of colons was the words it is written in (before 0.5.5) ----------
{
  const md = "前\n\n::: warning 小心这一步\n先停服务，再换文件。\n:::\n\n:::note[折起来的细节]\n\n藏着的话。\n\n:::\n\n::: tip\n\n只有一段。\n\n:::\n\n后\n";
  const v = viewOf(md);
  const box = (words) => reportUnits(v.text).find((each) => each.text.includes(words)).id;
  const inner = (words) => reportUnits(v.text).findLast((each) => each.text === words).id;
  const old = (quote, prefix, suffix) => ({ id: nextId(), text: "旧的", anchor: { kind: "text", blocks: ["gone0001"], quote, prefix, suffix } });
  const items = [
    old("小心这一步", "::: warning ", " 先停服务，再换文件。 :::"),
    old("先停服务", "::: warning 小心这一步 ", "，再换文件。 :::"),
    old("再换文件。", "::: warning 小心这一步 先停服务，", " :::"),
    old("折起来的细节", ":::note[", "]"),
    old(":::note[折起来的细节]", "", ""),
    old("藏着的话。", "", ""),
    old("没有的话", "::: warning ", " 先停服务"),
    old("只有一段。", "", ""),
  ];
  const { places, item, state } = placed(v, items);
  assert.deepEqual(items.map(({ id }) => (state(id) ? state(id) : [item(id).anchor.blocks[0], places[id].startLine])), [[box("小心这一步"), 3], [box("小心这一步"), 4], [inner("先停服务，再换文件。"), 4], [box("折起来的细节"), 7], [box("折起来的细节"), 7], [inner("藏着的话。"), 9], "lost", [inner("只有一段。"), 15]]);
}

// And while one written by its indentation was: its opening and the lines under it one paragraph, or (a blank line between) a block of code.
{
  const md = '前\n\n!!! warning "小心这一步"\n    先停服务，再换文件。\n\n??? note "折起来的细节"\n\n    藏着的话。\n\n!!! info\n    只有一段。\n\n后\n';
  const v = viewOf(md);
  const box = (words) => reportUnits(v.text).find((each) => each.text.includes(words)).id;
  const inner = (words) => reportUnits(v.text).findLast((each) => each.text === words).id;
  const old = (quote, prefix, suffix) => ({ id: nextId(), text: "旧的", anchor: { kind: "text", blocks: ["gone0001"], quote, prefix, suffix } });
  const items = [
    old("小心这一步", '!!! warning "', '" 先停服务，再换文件。'),
    old('这一步" 先停服务', '!!! warning "小心', "，再换文件。"),
    old("再换文件。", '!!! warning "小心这一步" 先停服务，', ""),
    old('??? note "折起来的细节"', "", ""),
    old("藏着的话。", "", ""),
    old("只有一段。", "!!! info ", ""),
    old("没有的话", "!!! info ", ""),
  ];
  const { places, item, state } = placed(v, items);
  assert.deepEqual(items.map(({ id }) => (state(id) ? state(id) : [item(id).anchor.blocks[0], places[id].startLine])), [[box("小心这一步"), 3], [box("小心这一步"), 3], [inner("先停服务，再换文件。"), 4], [box("折起来的细节"), 6], [inner("藏着的话。"), 8], [inner("只有一段。"), 11], "lost"]);
}

// One in a list: the item and the list hold those words as well, and it is none of them the note is found in.
{
  const v = viewOf("- 项\n\n  ::: note 标题\n  里面的话。\n  :::\n");
  const note = { id: nextId(), text: "旧的", anchor: { kind: "text", blocks: ["gone0001"], quote: "里面的话", prefix: "::: note 标题 ", suffix: "。 :::" } };
  const { item, state } = placed(v, [note]);
  assert.deepEqual([state(note.id), item(note.id).anchor.blocks[0]], [null, reportUnits(v.text).findLast((each) => each.text.startsWith("标题")).id], "the container's");
}

// ---------- every fixture, every line ending: the places of each block's words ----------
const variants = (text) => {
  const plain = text.replace(/^\ufeff/, "");
  const lf = plain.replace(/\r\n?/g, "\n");
  return [["as written", text], ["LF", lf], ["CRLF", lf.replace(/\n/g, "\r\n")], ["CR", lf.replace(/\n/g, "\r")], ["BOM", BOM + lf]];
};
for (const name of fixtures) {
  const own = read(name);
  const lineSets = [];
  for (const [label, text] of name === "mixed-eol.md" ? [["as written", own], ["BOM", BOM + own]] : variants(own)) {
    const v = viewOf(text);
    const units = reportUnits(v.text);
    const starts = lineStarts(v.md);
    const items = [];
    // A note on each block with words of its own: the first stretch of its first line (as the check reads it), at most 24 characters.
    for (const block of v.blocks) {
      if (!Number.isInteger(block.unit)) continue;
      const unit = units.find((each) => each.id === v.ids[block.unit]);
      const line = unit?.text.split("\n")[0] ?? "";
      const quote = line.slice(0, 24).trim();
      if (!squash(quote) || items.some((item) => item.anchor.blocks[0] === unit.id)) continue;
      items.push({ id: nextId(), text: "x", anchor: { kind: "text", blocks: [unit.id], ...excerptOf(unit.text, 0, quote.length) } });
    }
    const checked = checkAnnotations(items, units, { searchAll: true });
    assert.equal(checked.states.size, 0, `${name} ${label}: every note found`);
    const places = notePlaces({ view: v, items: checked.items, states: checked.states, texts: new Map(units.map((unit) => [unit.id, unit.text])) });
    const lines = [];
    for (const item of checked.items) {
      const place = places[item.id];
      assert.ok(place, `${name} ${label}: ${item.anchor.quote} placed`);
      const unit = v.units[v.ids.indexOf(item.anchor.blocks[0])];
      const whole = { line: lineOf(starts, unit.start), end: lineOf(starts, Math.max(unit.start, unit.end - 1)) };
      assert.ok(place.startLine >= whole.line && place.endLine <= whole.end, `${name} ${label}: ${item.anchor.quote} within its block's lines`);
      if (place.exact) assert.ok(holdsWords(linesOf(text, place), item.anchor.quote), `${name} ${label}: an exact place holds its words (${item.anchor.quote})`);
      else assert.deepEqual([place.startLine, place.endLine], [whole.line, whole.end], `${name} ${label}: a place not exact is its block's lines`);
      lines.push(`${place.startLine}-${place.endLine}${place.exact ? "" : " whole"}`);
    }
    assert.ok(items.length === 0 || lines.some((each) => !each.endsWith("whole")), `${name} ${label}: some places exact`);
    lineSets.push([label, lines.join(", ")]);
  }
  for (const [label, lines] of lineSets) assert.equal(lines, lineSets[0][1], `${name}: ${label} the same lines as ${lineSets[0][0]}`);
}

// ---------- V10: the two kinds ----------
{
  const md = read("emphasis.md");
  const v = viewOf(md);
  const { places, item } = placed(v, [noteOn(v, "重点", { id: "bold0001" }), noteOn(v, "inline code", { id: "code0001" }), noteOn(v, "5 < 6, ©", { id: "refs0001" }), noteOn(v, "\\(E=mc^2\\)", { id: "math0001" })]);
  exactAt(places.bold0001, 3, 3, "two characters in bold: exact, their line");
  exactAt(places.code0001, 5, 5, "inline code");
  exactAt(places.refs0001, 7, 7, "words written as references");
  assert.equal(places.math0001.startLine, 5, "a formula: its line (its source, the atom's)");
  assert.equal(item("bold0001").anchor.quote, "重点");
}
{
  // Across three paragraphs: exact, from the first's line to the last's.
  const md = "# 标题\n\n第一段的话，\n接着第二行。\n\n中间一段。\n\n第三段，最后的话。\n";
  const v = viewOf(md);
  const note = noteAcross(v, "接着第二行", "第三段");
  assert.equal(note.anchor.blocks.length, 3);
  const { places } = placed(v, [note]);
  exactAt(places[note.id], 4, 8, "across three paragraphs");
  // A note on blocks: their lines whole.
  const block = wholeNote(v, "中间一段");
  const whole = placed(v, [block]).places[block.id];
  assert.deepEqual(whole, { startLine: 6, endLine: 6, exact: false });
}
{
  // A table's cell, a reference link's words, a footnote's reference and definition, an HTML block, a code block's line.
  const md = "| 名字 | 数 |\n| - | - |\n| 甲 | 一 |\n| 乙 | 二 |\n\n见 [指南][g] 和脚注[^n]。\n\n<div>\nHTML 块里的字\n</div>\n\n```js\nlet a = 1;\nlet b = 2;\n```\n\n[g]: https://example.com\n[^n]: 脚注里的字。\n";
  const v = viewOf(md);
  const notes = { cell: noteOn(v, "乙"), link: noteOn(v, "指南"), html: noteOn(v, "HTML 块里的字"), code: noteOn(v, "let b"), foot: noteOn(v, "脚注里的字") };
  const { places } = placed(v, Object.values(notes));
  exactAt(places[notes.cell.id], 4, 4, "a table's cell: its row's line");
  exactAt(places[notes.link.id], 6, 6, "a reference link's words: its line, never its definition's");
  assert.deepEqual(places[notes.html.id], { startLine: 8, endLine: 10, exact: false }, "an HTML block's words: its lines whole");
  exactAt(places[notes.code.id], 14, 14, "a code block's line");
  exactAt(places[notes.foot.id], 18, 18, "a footnote's words");
  for (const [key, note] of Object.entries(notes)) assert.ok(holdsWords(linesOf(md, places[note.id]), note.anchor.quote), `${key}: its lines hold its words`);
  // A display formula's delimiters are the view's: a note starting on them is its block's lines.
  const tex = "前面。\n\n$$\nx^2 + y^2\n$$\n";
  const tv = viewOf(tex);
  const formula = noteOn(tv, "\\[x^2");
  assert.deepEqual(placed(tv, [formula]).places[formula.id], { startLine: 3, endLine: 5, exact: false });
}
{
  // Not placed: lost and ambiguous say none; a note none of whose blocks the view has, none.
  const v = viewOf("一句话。\n\n另一句。\n");
  const note = noteOn(v, "一句话");
  assert.deepEqual(notePlaces({ view: v, items: [note], states: new Map([[note.id, { state: "lost" }]]) }), { [note.id]: null });
  assert.deepEqual(notePlaces({ view: v, items: [note], states: { [note.id]: { state: "ambiguous", count: 2 } } }), { [note.id]: null });
  assert.deepEqual(notePlaces({ view: v, items: [{ ...note, anchor: { ...note.anchor, blocks: ["zzzzzzzz"] } }] }), { [note.id]: null });
  // The document's version stamped on each place.
  assert.equal(notePlaces({ view: v, items: [note], version: VERSION })[note.id].version, VERSION);
  // Its blocks' text read here not the check's: whole.
  assert.deepEqual(notePlaces({ view: v, items: [note], texts: { [note.anchor.blocks[0]]: "别的字" } })[note.id], { startLine: 1, endLine: 1, exact: false });
  // A map that says another line (a view's map gone wrong): never said exact where its lines do not hold the words (V10).
  const md = "第一段说的是苹果。\n\n第二段说的是香蕉。\n";
  const good = viewOf(md);
  const apples = noteOn(good, "苹果");
  const bananas = good.md.indexOf("香蕉");
  const wrong = { ...good, blocks: good.blocks.map((block) => (block.unit === 0 ? { ...block, from: block.from.map(() => bananas), to: block.to.map(() => bananas + 1) } : block)) };
  assert.deepEqual(notePlaces({ view: wrong, items: [apples] })[apples.id], { startLine: 1, endLine: 1, exact: false });
  // A block whose HTML does not read as its map counts maps nothing.
  const short = { ...good.blocks[1], from: good.blocks[1].from.slice(1), to: good.blocks[1].to.slice(1) };
  assert.ok(blockText(good, short).map.every((place) => place === null));
  assert.ok(blockText(good, good.blocks[1]).map.every((place) => place !== null));
  // blockPlaces: a light view (no map) gives each note's blocks' lines.
  const across = noteAcross(good, "苹果", "香蕉");
  assert.deepEqual(blockPlaces({ view: lightView(good), items: [apples, across], version: VERSION }), { [apples.id]: { startLine: 1, endLine: 1, exact: false, version: VERSION }, [across.id]: { startLine: 1, endLine: 3, exact: false, version: VERSION } });
}

// ---------- V3–V8: an Agent's writes, the ids matched as editor/formats.mjs matches them ----------
const BASE = [
  "# 周报",
  "",
  "## 本周",
  "",
  "这周完成了**登录页**的改版，用户反馈很好。",
  "",
  "接口文档补齐了一半，剩下的下周做。",
  "",
  "- 修了三个崩溃",
  "- 加了一个开关",
  "",
  "## 下周",
  "",
  "准备发布 0.5.0，*先*跑全量门禁。",
  "",
  "> [风险](#r)：门禁时间可能不够。",
  "",
].join("\n");
// What each run of the check found without searchAll and with it (the progress file's table: which pass under rematch as it is).
const report = [];
function agent(label, next, { expect }) {
  for (const searchAll of [false, true]) {
    const before = viewOf(BASE);
    const notes = {
      login: noteOn(before, "登录页的改版"),
      docs: noteOn(before, "接口文档补齐了一半"),
      across: noteAcross(before, "用户反馈很好", "接口文档"),
      item: wholeNote(before, "加了一个开关"),
      gate: noteOn(before, "跑全量门禁"),
      risk: noteOn(before, "门禁时间可能不够"),
    };
    const after = written(before, next);
    const out = placed(after, Object.values(notes), { searchAll });
    const results = Object.fromEntries(Object.entries(notes).map(([key, note]) => [key, { state: out.state(note.id), place: out.places[note.id], item: out.item(note.id), note }]));
    const passed = (() => {
      try {
        expect(results, after);
        return true;
      } catch (error) {
        if (searchAll) throw error;
        return false;
      }
    })();
    report.push(`${label}: ${searchAll ? "searchAll" : "without"} ${passed ? "pass" : "fail"}`);
  }
}
// Each note found, its words as they were, its exact place the line its words are on now.
const followed = (results, md, keys = Object.keys(results)) => {
  for (const key of keys) {
    const { state, place, item, note } = results[key];
    assert.equal(state, null, `${key}: not lost or ambiguous`);
    assert.equal(squash(item.anchor.quote), squash(note.anchor.quote), `${key}: its words as they were`);
    assert.ok(place, `${key}: placed`);
    if (note.anchor.kind === "blocks") continue;
    assert.equal(place.exact, true, `${key}: exact`);
    assert.ok(holdsWords(linesOf(md, place), note.anchor.quote), `${key}: its lines hold its words`);
  }
};
{
  // V3: ten lines put before.
  const ten = Array.from({ length: 5 }, (_, n) => `新加的第 ${n + 1} 段。\n`).join("\n");
  const next = BASE.replace("## 本周", `${ten}\n## 本周`);
  assert.equal(next.split("\n").length, BASE.split("\n").length + 10);
  agent("V3 ten lines before", next, {
    expect: (results) => {
      followed(results, next);
      exactAt(results.login.place, 15, 15, "login +10");
      exactAt(results.docs.place, 17, 17, "docs +10");
      exactAt(results.across.place, 15, 17, "across +10");
      assert.deepEqual([results.item.place.startLine, results.item.place.endLine], [20, 20], "the item's block +10");
      exactAt(results.gate.place, 24, 24);
      exactAt(results.risk.place, 26, 26);
    },
  });
}
{
  // V4: the section 下周 moved before 本周.
  const lines = BASE.split("\n");
  const next = [...lines.slice(0, 2), ...lines.slice(11, 16), "", ...lines.slice(2, 11)].join("\n") + "\n";
  agent("V4 a section moved", next, {
    expect: (results) => {
      followed(results, next);
      exactAt(results.gate.place, lineOfWords(next, "跑全量门禁"), lineOfWords(next, "跑全量门禁"), "gate where it is now");
      exactAt(results.risk.place, lineOfWords(next, "门禁时间"), lineOfWords(next, "门禁时间"), "risk where it is now");
      exactAt(results.login.place, lineOfWords(next, "登录页"), lineOfWords(next, "登录页"), "login where it is now");
      assert.ok(results.login.place.startLine > results.gate.place.startLine, "本周 after 下周 now");
    },
  });
}
{
  // V5: emphasis marks changed (underscores beside Chinese words close only with a space: the words compared white space aside), a
  // link put on words and one taken off.
  const next = BASE.replace("**登录页**", " __登录页__ ").replace("*先*", " _先_ ").replace("接口文档补齐", "[接口文档](https://example.com/api)补齐").replace("[风险](#r)", "风险");
  agent("V5 marks changed", next, {
    expect: (results) => {
      followed(results, next);
      exactAt(results.login.place, 5, 5);
      exactAt(results.docs.place, 7, 7);
      exactAt(results.gate.place, 14, 14);
      exactAt(results.risk.place, 16, 16);
    },
  });
}
{
  // V6: its paragraph gone, its words written twice elsewhere with the same words around: ambiguous, 2; placed again, found.
  const twice = "接口文档补齐了一半，剩下的下周做。";
  const next = BASE.replace(`${twice}\n\n`, "").replace("## 下周\n", `## 下周\n\n${twice}\n`).replace("- 加了一个开关\n", `- 加了一个开关\n\n${twice}\n`);
  agent("V6 the same words twice", next, {
    expect: (results, after) => {
      assert.equal(results.docs.state, "ambiguous");
      assert.equal(placed(after, [results.docs.note]).checked.states.get(results.docs.note.id).count, 2);
      assert.equal(results.docs.place, null, "no place for one that cannot be told");
      followed(results, next, ["login", "gate", "risk"]);
      // The reader places it again on the second: found there from then on.
      const units = reportUnits(after.text).filter((unit) => unit.text === twice);
      const second = { id: nextId(), text: "这一处", anchor: { kind: "text", blocks: [units[1].id], ...excerptOf(units[1].text, 0, 9) } };
      const out = placed(after, [second]);
      assert.equal(out.state(second.id), null);
      const at = next.split("\n").flatMap((line, n) => (line === twice ? [n + 1] : []));
      assert.equal(at.length, 2);
      exactAt(out.places[second.id], at[1], at[1], "where it was placed again");
    },
  });
}
{
  // V7: the paragraph of a note deleted: lost, kept with its words and suggestion, no place; the others as they were.
  const next = BASE.replace("准备发布 0.5.0，*先*跑全量门禁。\n\n", "");
  agent("V7 a paragraph deleted", next, {
    expect: (results) => {
      assert.equal(results.gate.state, "lost");
      assert.equal(results.gate.item.anchor.quote, results.gate.note.anchor.quote, "its words kept");
      assert.equal(results.gate.item.text, results.gate.note.text, "its suggestion kept");
      assert.equal(results.gate.place, null);
      followed(results, next, ["login", "docs", "across", "item", "risk"]);
    },
  });
}
{
  // V8: the sentence on line 7 replaced by another: lost, never moved onto the line's new words.
  const next = BASE.replace("接口文档补齐了一半，剩下的下周做。", "数据库迁移脚本已经写好了。");
  agent("V8 a sentence replaced", next, {
    expect: (results) => {
      assert.equal(results.docs.state, "lost");
      assert.equal(results.docs.place, null);
      assert.equal(results.across.state, "lost", "the note across it too");
      followed(results, next, ["login", "gate", "risk"]);
    },
  });
}
{
  // D2: a block id matched by its words onto the paragraph the noted sentence left (rematch's guess), the sentence written in
  // another paragraph with the words around it: lost without searchAll, found there with it.
  const base = "# 周报\n\n第一段的开头。被批注的句子在这里。第一段的结尾。\n\n第二段，别的话。\n";
  const before = viewOf(base);
  const note = noteOn(before, "被批注的句子在这里");
  const next = "# 周报\n\n第一段的开头。第一段的结尾，稍微改了改。\n\n第二段，别的话。\n\n新的开头。被批注的句子在这里。第一次挪到这里。\n";
  const after = written(before, next);
  assert.ok(after.ids.includes(note.anchor.blocks[0]), "its block's id on the rewritten paragraph");
  assert.equal(placed(after, [note], { searchAll: false }).state(note.id), "lost");
  const found = placed(after, [note]);
  assert.equal(found.state(note.id), null);
  exactAt(found.places[note.id], 7, 7, "found where its words are now");
  report.push(`D2 an id guessed onto the paragraph its words left: without lost, searchAll found`);
}
console.log(report.join("\n"));

// ---------- locateAnchor's searchAll: a Gallery document's check as it was ----------
{
  const units = [{ id: "aaaaaaaa", text: "Other words now.", parent: null }, { id: "bbbbbbbb", text: "Before. The noted words here. After.", parent: null }];
  const anchor = { kind: "text", blocks: ["aaaaaaaa"], quote: "The noted words here", prefix: "Before. ", suffix: ". After." };
  assert.equal(locateAnchor(anchor, units), null, "a Gallery document's: its block there, its words not: gone");
  const found = locateAnchor(anchor, units, { searchAll: true });
  assert.deepEqual(found.anchor.blocks, ["bbbbbbbb"], "searchAll: found in the block they are in");
  const twice = [...units, { id: "cccccccc", text: "Before. The noted words here. After.", parent: null }];
  assert.equal(locateAnchor(anchor, twice, { searchAll: true }).ambiguous, true, "in two alike: ambiguous");
  assert.equal(locateAnchor({ ...anchor, prefix: "Elsewhere " }, units, { searchAll: true }), null, "the words around not as they stood: gone");
  const checked = checkAnnotations([{ id: "abcd1234", text: "x", anchor }], units);
  assert.equal(checked.states.get("abcd1234").state, "lost", "checkAnnotations as it was without it");
  assert.equal(checkAnnotations([{ id: "abcd1234", text: "x", anchor }], units, { searchAll: true }).states.size, 0);
}

// ---------- a selection of the source as an anchor (D7) ----------
{
  const md = "---\ntitle: 标题\n---\n\n# 第一节\n\n这是**粗体**里的字，还有更多。\n\n第二段的话。\n\n- 项一\n  - 子项二\n\n---\n\n<div>\nHTML 的字\n</div>\n";
  const v = viewOf(md);
  const units = reportUnits(v.text);
  const texts = new Map(units.map((unit) => [unit.id, unit.text]));
  const select = (words, from = 0, length = words.length) => {
    const at = v.md.indexOf(words) + from;
    return { start: at, end: at + length };
  };
  const anchorOf = (range) => sourceAnchor({ view: v, ...range, texts });
  // Words in bold, the marks with them: the words; the page's anchor of the same words.
  const bold = anchorOf(select("**粗体**里的"));
  assert.equal(bold.kind, "text");
  assert.equal(bold.quote, "粗体里的");
  const page = noteOn(v, "粗体里的").anchor;
  assert.deepEqual(bold, page, "the anchor the page makes of the same words");
  assert.deepEqual(locateAnchor(bold, units).anchor, bold, "found where it was made");
  // Across two paragraphs: their blocks, the words between.
  const across = anchorOf({ start: v.md.indexOf("还有更多"), end: v.md.indexOf("的话") });
  assert.equal(across.kind, "text");
  assert.equal(across.blocks.length, 2);
  assert.equal(squash(across.quote), squash("还有更多。第二段"));
  // A nested item's words: that item (the innermost block, never its list).
  const nested = anchorOf(select("子项二"));
  assert.deepEqual(nested.blocks, [units.findLast((unit) => unit.text === "子项二").id]);
  // On marks alone (the heading's #, a rule), a caret: the block whole.
  const heading = anchorOf(select("# 第一节", 0, 1));
  assert.equal(heading.kind, "blocks");
  assert.deepEqual(heading.blocks, [units.find((unit) => unit.text === "第一节").id]);
  const rule = anchorOf({ start: v.md.lastIndexOf("\n---\n") + 1, end: v.md.lastIndexOf("\n---\n") + 4 });
  assert.equal(rule.kind, "blocks");
  const caret = anchorOf({ start: v.md.indexOf("第二段") + 1, end: v.md.indexOf("第二段") + 1 });
  assert.equal(caret.kind, "blocks");
  assert.equal(caret.quote, "第二段的话。");
  // An HTML block (its words no text block's): whole.
  const html = anchorOf(select("HTML 的字"));
  assert.equal(html.kind, "blocks");
  // The front matter, the blank line between two blocks, nothing: none.
  assert.deepEqual(anchorOf(select("title: 标题")), { reason: "none" });
  const blank = v.md.indexOf("\n\n第二段") + 1;
  assert.deepEqual(anchorOf({ start: blank, end: blank + 1 }), { reason: "none" });
  // The blocks a selection is in, of a light view as of the full one.
  for (const range of [select("**粗体**里的"), { start: v.md.indexOf("还有更多"), end: v.md.indexOf("的话") }, select("子项二"), select("title: 标题")]) {
    assert.deepEqual(sourceUnits({ view: lightView(v), ...range }), sourceUnits({ view: v, ...range }));
  }
  // An anchor made of the source, checked and placed: the lines selected (V11's pure part).
  const note = { id: nextId(), text: "源码里写的", anchor: bold };
  const { places } = placed(v, [note]);
  exactAt(places[note.id], lineOfWords(md, "粗体"), lineOfWords(md, "粗体"));
  // In CRLF and CR alone, the same.
  for (const eol of ["\r\n", "\r"]) {
    const other = viewOf(md.replace(/\n/g, eol));
    const at = other.md.indexOf("**粗体**");
    const made = sourceAnchor({ view: other, start: at, end: at + "**粗体**里的".length });
    assert.equal(made.quote, "粗体里的", `${JSON.stringify(eol)}: the same words`);
  }
}

// ---------- a file with no view: rawPlaces ----------
{
  const md = "# 大文件\r\n\r\n这是**粗体**里的字，[链接](https://example.com)后面。\r\n\r\n- 项一\r\n- 项二\r\n\r\n重复的话。\r\n\r\n重复的话。\r\n\r\n5 &lt; 6 的说法。\r\n";
  const items = [
    { id: "raw00001", anchor: { kind: "text", quote: "粗体里的字，链接后面" } },
    { id: "raw00002", anchor: { kind: "text", quote: "项一\n项二" } },
    { id: "raw00003", anchor: { kind: "text", quote: "重复的话" }, place: { startLine: 8, endLine: 8, exact: true, version: VERSION } },
    { id: "raw00004", anchor: { kind: "text", quote: "已经没有的字" }, place: { startLine: 3, endLine: 3, exact: false, version: "fedcba9876543210" } },
    { id: "raw00005", anchor: { kind: "text", quote: "已经没有的字" } },
    { id: "raw00006", anchor: { kind: "text", quote: "5 < 6" } },
  ];
  const places = rawPlaces({ md, items, version: VERSION });
  assert.deepEqual(places.raw00001, { startLine: 3, endLine: 3, exact: false, raw: true, version: VERSION }, "found once, marks and the link's address aside");
  assert.deepEqual(places.raw00002, { startLine: 5, endLine: 6, exact: false, raw: true, version: VERSION }, "across list items");
  assert.deepEqual(places.raw00003, { startLine: 8, endLine: 8, exact: true, version: VERSION, stale: false }, "found twice: its place as kept, of this version");
  assert.deepEqual(places.raw00004, { startLine: 3, endLine: 3, exact: false, version: "fedcba9876543210", stale: true }, "not found: its place as kept, of another version");
  assert.equal(places.raw00005, null, "not found, no place kept: none");
  assert.deepEqual(places.raw00006, { startLine: 12, endLine: 12, exact: false, raw: true, version: VERSION }, "a reference read");
  // CR alone: the same lines.
  assert.deepEqual(rawPlaces({ md: md.replace(/\r\n/g, "\r"), items, version: VERSION }), places);
}

// ---------- the same, read a window at a time (createRawSearch: a file of 20 MB never held whole, md-notes-raw) ----------
{
  // Every fixture and texts made of the pieces that cut badly (a tag or a comment across lines, CRLF split, a reference, a pair of
  // surrogates), fed in windows of 1, 3, 7 and 64 characters: the places the whole text gives, each note's words found across
  // windows once (never twice where a window's tail is looked at again), a tag or comment a window leaves open read with the next.
  let seed = 7;
  const random = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
  const PIECES = ["# 标题", "\n", "\r\n", "\r", "**粗**", "_斜_", "`代码`", "[链接](http://a.b/c)", "<!-- 注\n释 -->", "<div\nclass=\"x\">", "</div>", "&amp;", "&lt;", "- 项", "> 引", "1. 一", "字", "重复", "a-b", "😀", "<b>", "x", " ", "|", "$x$", "[ref][r]", "<!--", "-->", "<span title='a\r\nb'>", "文"];
  const texts = fixtures.map((name) => [name, read(name)]);
  for (let n = 0; n < 120; n++) {
    let text = "";
    const length = 20 + Math.floor(random() * 300);
    for (let k = 0; k < length; k++) text += PIECES[Math.floor(random() * PIECES.length)];
    texts.push([`random ${n}`, text]);
  }
  for (const [name, md] of texts) {
    const items = [];
    for (let k = 0; k < 12; k++) {
      const start = Math.floor(random() * md.length);
      items.push({ id: `w${k}`, anchor: { kind: "text", quote: md.slice(start, start + 1 + Math.floor(random() * 30)) }, ...(k % 3 === 0 ? { place: { startLine: 2, endLine: 3, exact: true, version: VERSION } } : {}) });
    }
    items.push({ id: "none", anchor: { kind: "text", quote: "完全没有的字句" } });
    const whole = rawPlaces({ md, items, version: VERSION });
    for (const size of [1, 3, 7, 64]) {
      const search = createRawSearch(items);
      for (let at = 0; at < md.length; at += size) search.feed(md.slice(at, at + size));
      assert.deepEqual(search.end(VERSION), whole, `${name}: fed by ${size}`);
    }
  }
  // A line longer than what is held (`hold`): cut there all the same, its words before and after the cut found.
  const long = `开头\n${"字".repeat(500)}要找的话${"字".repeat(500)}\n结尾\n`;
  const search = createRawSearch([{ id: "long0001", anchor: { kind: "text", quote: "要找的话" } }, { id: "long0002", anchor: { kind: "text", quote: "结尾" } }], { hold: 64 });
  for (let at = 0; at < long.length; at += 50) search.feed(long.slice(at, at + 50));
  assert.deepEqual(search.end(VERSION), { long0001: { startLine: 2, endLine: 2, exact: false, raw: true, version: VERSION }, long0002: { startLine: 3, endLine: 3, exact: false, raw: true, version: VERSION } }, "a line past what is held");
}

// ---------- a place as the file keeps it ----------
{
  assert.deepEqual(cleanPlace({ startLine: 3, endLine: 5, exact: true, version: VERSION, stale: true }), { startLine: 3, endLine: 5, exact: true, version: VERSION });
  assert.deepEqual(cleanPlace({ startLine: 3, endLine: 3, exact: "yes", version: "nope" }), { startLine: 3, endLine: 3, exact: false });
  for (const bad of [null, {}, { startLine: 0, endLine: 1 }, { startLine: 4, endLine: 3 }, { startLine: 1.5, endLine: 2 }, "3-4"]) assert.equal(cleanPlace(bad), null);
  const item = { id: "abcd2345", text: "建议", anchor: { kind: "text", blocks: ["aaaaaaaa"], quote: "字", prefix: "", suffix: "" }, created: "2026-12-15T00:00:00.000Z" };
  const plain = cleanItem(item, "2026-12-15T01:00:00.000Z");
  assert.equal("place" in plain, false, "a Gallery document's note: no place, as before");
  assert.deepEqual(Object.keys(plain), ["id", "created", "updated", "text", "anchor", "status"]);
  assert.deepEqual(cleanItem({ ...item, place: { startLine: 2, endLine: 2, exact: true } }).place, { startLine: 2, endLine: 2, exact: true });
  assert.equal("place" in cleanItem({ ...item, place: { startLine: -1 } }), false);
}

console.log("md-note-places: the lines of a Markdown file's notes, exact or whole, in every fixture and line ending; an Agent's writes (V3–V8, D2); a selection of the source as an anchor; a file with no view; a place as kept.");
