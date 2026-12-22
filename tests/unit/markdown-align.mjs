import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { captureLayout, newHost, prepareBlock } from "../../src/editor/page/core.mjs";
import { createCommits } from "../../src/editor/page/commit.mjs";
import { convertBlock } from "../../src/editor/page/convert.mjs";
import { setProfile } from "../../src/editor/page/profile.mjs";
import { commitEdits, hashOf, instrument, learn, shownSource } from "../../src/editor/source.mjs";
import { scan } from "../../src/editor/source/blocks.mjs";
import { put, view } from "../../src/formats/markdown/index.mjs";
import { normalForm } from "../../src/formats/markdown/inline.mjs";
import { alignHead, alignOf } from "../../src/formats/markdown/wraps.mjs";
import { degradeBlocks } from "../../src/shared/degrade.mjs";
import { hasFeature, profileOf } from "../../src/shared/profiles.mjs";
import { removeUnit } from "./page-harness.mjs";

// 0.5.2's notes 6.5 (052-md-align; docs/folders.md "The page", "Writing back"): a Markdown page aligns and indents paragraphs and
// headings as a Gallery document does (对齐与缩进 ›), the file wrapping a run of them, side by side and of one look, in
// `<div align="center">`, a blank line, their blocks, a blank line, `</div>` (an indent `style="margin-left: 2em"`, two ems a level),
// what GitHub and Obsidian both read. Its page has no container there: each block of the run takes the look's classes. Each change
// through the real page (jsdom) and the real engine is written by put where it was made: a block given a look or taken it off, a run
// split by a block of another look, a block added to a run, its opening tag where the whole run takes another look; the rest of the
// file byte for byte.

globalThis.document = new JSDOM("<!doctype html><html></html>").window.document;

const OBSIDIAN = { obsidian: true, wikilinks: true, breaks: true };
const options = (dialect = {}) => ({ doc: "abcd1234", name: "note.md", dialect });
const seal = (source) => hashOf(`test:${source}`);

// The four rules (3.4) on `md`: the view returned.
function checked(md, dialect = {}, label = md.slice(0, 40)) {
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
const mainOf = (text) => text.slice(text.indexOf("</header>") + 9, text.indexOf("</main>")).trim();
const strip = (html) => html.replace(/ data-block-id="[^"]*"/g, "");

// ---------- a page on the view of a .md, its commits written back by put ----------
let lastStudio = null;
function studio(md, dialect = {}) {
  lastStudio?.window?.close();
  const state = { md, removed: new Map() };
  lastStudio = state;
  state.reopen = () => {
    state.view = view(state.md, options(dialect));
    const { html, map } = instrument(state.view.text);
    map.profile = "markdown";
    state.window?.close();
    state.window = new JSDOM(html).window;
    const { document } = state.window;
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
    const written = put(state.md, state.view, receipt.text, { removed: state.removed });
    state.last = { receipt, written, request: built.request };
    if (!written.refused) {
      state.md = written.file;
      state.view = written.view ?? state.view;
      // (The service's answer: the receipt learnt of the view the write made, its looks' classes in the view's order: formats.mjs
      // put, service.mjs learnt.)
      state.commits.apply(built.pending, written.view && written.view.text !== receipt.text ? learn(receipt, written.view.text) : receipt);
      state.opening = state.view.text;
    }
    return state.last;
  };
  state.hosts = () => [...state.document.querySelectorAll("[data-ge-block]")];
  state.host = (words) => state.hosts().find((node) => node.textContent === words) ?? state.hosts().find((node) => node.textContent.includes(words));
  state.unit = (words) => state.host(words).closest("[data-ge-unit]");
  return state.reopen();
}

// The new file's view is the engine's result: the same units in the same places, the same words and looks in every block.
function agrees({ written, receipt }) {
  const mine = view(written.file, { ...written.view.options, ids: written.view.ids }).text;
  assert.equal(mine, written.view.text, "put's view is the file's");
  const [a, b] = [scan(mine), scan(receipt.text)];
  const looks = (unit) => (unit.classAttr?.value ?? "").split(/\s+/).filter((name) => /^doc-(align-(center|right)|indent-\d)$/.test(name)).sort().join(" ");
  const order = (scanned) => [...scanned.units].sort((x, y) => x.elStart - y.elStart).map((unit) => `${unit.blockId}:${unit.tag}:${looks(unit)}:${unit.parent === null ? "-" : scanned.units[unit.parent].blockId}`);
  assert.deepEqual(order(a), order(b), "the same units in the same places, of the same looks");
  const sorted = (scanned) => [...scanned.blocks].sort((x, y) => x.innerStart - y.innerStart);
  const blocks = (scanned, text) => sorted(scanned).map((block) => normalForm(text.slice(block.innerStart, block.innerEnd), { trim: block.kind !== "code" && block.kind !== "tex" }).replace(/a\[href=[^\]]*\]/g, "a"));
  assert.deepEqual(blocks(a, mine), blocks(b, receipt.text), "the same words in every block");
}

// One change through the page (a Markdown page's profile), written, to `expected`.
function change(md, act, expected, label = expected, dialect = {}) {
  setProfile("markdown", dialect.obsidian ? { obsidian: true } : null);
  try {
    const s = studio(md, dialect);
    act(s);
    const out = s.commit();
    assert.ok(out, `${label}: something to commit`);
    assert.ok(!out.written.refused, `${label}: written (${JSON.stringify(out.written.refused)})`);
    agrees(s.last);
    assert.equal(out.written.file, expected, label);
    checked(out.written.file, dialect, label);
    return s;
  } finally {
    setProfile(null);
  }
}
const paragraph = (s, words, classes = "") => {
  const p = newHost(s.document, "paragraph");
  p.textContent = words;
  if (classes) p.className = classes;
  return p;
};
// A block given a look as 对齐与缩进 › gives it (its classes: components/align.mjs alignLook, indentLook).
const look = (host, align, indent = 0) => {
  host.classList.remove("doc-align-center", "doc-align-right", ...Array.from({ length: 8 }, (_, index) => `doc-indent-${index + 1}`));
  if (align !== "left") host.classList.add(`doc-align-${align}`);
  if (indent) host.classList.add(`doc-indent-${indent}`);
};

// ---------- reading ----------
{
  const md = "# 标题\n\n<div align=\"center\">\n\n居中的一段。\n\n## 居中的标题\n\n</div>\n\n正文。\n";
  const shown = checked(md);
  assert.equal(strip(mainOf(shown.text)), '<p class="doc-align-center">居中的一段。</p>\n<h2 class="doc-align-center">居中的标题</h2>\n<p>正文。</p>', "a run: its blocks with its look, no container");
  assert.deepEqual(shown.aligns, [{ open: [6, 26], close: [46, 52], align: "center", indent: 0, members: [0, 1] }], "the run the view says");
  for (const [head, classes] of [
    ['<div align="right">', "doc-align-right"],
    ["<div align=center>", "doc-align-center"],
    ["<DIV ALIGN='Center'>", "doc-align-center"],
    ['<div style="margin-left: 2em">', "doc-indent-1"],
    ['<div style="margin-left:16em;">', "doc-indent-8"],
    ['<div align="right" style="margin-left: 4em">', "doc-align-right doc-indent-2"],
    ['<div style="margin-left: 6em" align="center">', "doc-align-center doc-indent-3"],
    ['   <div align="center">', "doc-align-center"],
  ]) {
    assert.equal(strip(mainOf(checked(`${head}\n\n段\n\n</div>\n`, {}, head).text)), `<p class="${classes}">段</p>`, head);
  }
  // A closing right under the last paragraph (an HTML block of the sixth kind interrupts a paragraph): read the same.
  assert.equal(strip(mainOf(checked('<div align="center">\n\n段\n</div>\n').text)), '<p class="doc-align-center">段</p>', "a closing right under its words");
  // In a list item, a quote, a callout, a disclosure, a footnote; in a vault.
  assert.match(strip(mainOf(checked("- 项\n\n  <div align=\"center\">\n\n  列表里\n\n  </div>\n").text)), /<li>项<p class="doc-align-center">列表里<\/p><\/li>/, "in a list item");
  assert.match(strip(mainOf(checked("> <div align=\"right\">\n>\n> 引用里\n>\n> </div>\n").text)), /^<blockquote>\n<p class="doc-align-right">引用里<\/p>\n<\/blockquote>$/, "in a quote");
  assert.match(strip(mainOf(checked("> [!NOTE]\n> <div align=\"center\">\n>\n> 提示里\n>\n> </div>\n").text)), /<p class="doc-align-center">提示里<\/p>/, "in a callout");
  assert.match(strip(mainOf(checked("<details><summary>折</summary>\n\n<div align=\"center\">\n\n折叠里\n\n</div>\n\n</details>\n").text)), /<div class="doc-details-content">\n<p class="doc-align-center">折叠里<\/p>\n<\/div>/, "in a disclosure");
  assert.match(mainOf(checked("正文[^1]\n\n[^1]: 注\n\n    <div align=\"center\">\n\n    脚注里\n\n    </div>\n").text), /<p class="doc-align-center"[^>]*>脚注里<\/p>/, "in a footnote");
  assert.match(strip(mainOf(checked("<div align=\"center\">\n\n库里\n\n</div>\n", OBSIDIAN).text)), /^<p class="doc-align-center">库里<\/p>$/, "in a vault");
  // A run in a disclosure in a run's place: wraps pair as HTML pairs them.
  assert.match(strip(mainOf(checked("<div align=\"center\">\n\n外\n\n</div>\n\n<div align=\"right\">\n\n右\n\n</div>\n").text)), /^<p class="doc-align-center">外<\/p>\n<p class="doc-align-right">右<\/p>$/, "two runs side by side");

  // Any other shape: its two HTML blocks read-only blocks of their own, what is between them the page's blocks as ever.
  for (const [md, why] of [
    ['<div align="center">\n\n- 列表\n\n</div>\n', "a list in it"],
    ['<div align="center">\n\n![图](a.png)\n\n</div>\n', "a picture in it"],
    ['<div align="center">\n\n段\n\n<!-- 注释 -->\n\n</div>\n', "a comment in it"],
    ['<div align="center">\n\n</div>\n', "nothing in it"],
    ['<div align="justify">\n\n段\n\n</div>\n', "an alignment of no page's"],
    ['<div align="left">\n\n段\n\n</div>\n', "left, no look"],
    ['<div class="x" align="center">\n\n段\n\n</div>\n', "an attribute besides"],
    ['<div style="margin-left: 3em">\n\n段\n\n</div>\n', "an indent of no level"],
    ['<div style="margin-left: 2em; color: red">\n\n段\n\n</div>\n', "a style besides"],
    ['<div align="center">\n\n段\n', "an opening of no closing"],
    ['<div align="center">\n段\n</div>\n', "one HTML block holding all"],
  ]) {
    const main = mainOf(checked(md, {}, why).text);
    assert.ok(!/doc-align-|doc-indent-/.test(main), `${why}: no look`);
    assert.ok(main.includes("doc-md-raw"), `${why}: read-only HTML`);
  }

  // wraps.mjs on its own.
  assert.deepEqual(alignOf(' align="center"'), { align: "center", indent: 0 });
  assert.deepEqual(alignOf(' style="margin-left: 4em" align=RIGHT'), { align: "right", indent: 2 });
  assert.equal(alignOf(' align="center" align="right"'), null, "an attribute twice");
  assert.equal(alignOf(' style="margin-left: 18em"'), null, "past eight levels");
  assert.equal(alignOf(" hidden"), null, "an attribute of no value");
  assert.equal(alignHead("center", 0), '<div align="center">');
  assert.equal(alignHead("left", 1), '<div style="margin-left: 2em">');
  assert.equal(alignHead("right", 3), '<div align="right" style="margin-left: 6em">');
}

// ---------- writing ----------
const RUN = "# 标题\n\n前文。\n\n<div align=\"center\">\n\n第一段。\n\n第二段。\n\n</div>\n\n后文。\n";
{
  // Typed in: that sentence's bytes alone (4.3 of the plan), inside and outside.
  change(RUN, (s) => { s.host("第一段。").textContent = "第一段，改了。"; }, RUN.replace("第一段。", "第一段，改了。"), "a sentence in a run: its bytes alone");
  change(RUN, (s) => { s.host("后文。").textContent = "后文，改了。"; }, RUN.replace("后文。", "后文，改了。"), "a sentence outside: its bytes alone");
  // A look given: a run of its own, side by side with the run of the same look its blocks join.
  change(RUN, (s) => look(s.host("后文。"), "center"), RUN.replace("第二段。\n\n</div>\n\n后文。\n", "第二段。\n\n后文。\n\n</div>\n"), "the block after a run given its look: in the run");
  change(RUN, (s) => look(s.host("前文。"), "right"), RUN.replace("前文。\n", "<div align=\"right\">\n\n前文。\n\n</div>\n"), "a block given a look of its own: a run of it");
  change(RUN, (s) => look(s.host("后文。"), "left", 1), RUN.replace("后文。\n", "<div style=\"margin-left: 2em\">\n\n后文。\n\n</div>\n"), "an indent: margin-left in ems, two a level");
  change("# 标题\n\n段。\n", (s) => look(s.host("段。"), "right", 2), "# 标题\n\n<div align=\"right\" style=\"margin-left: 4em\">\n\n段。\n\n</div>\n", "both");
  // A look taken off: out of the run; the run gone with its last block.
  change(RUN, (s) => look(s.host("第二段。"), "left"), RUN.replace("第二段。\n\n</div>\n", "</div>\n\n第二段。\n"), "its last block taken off the look: after the run");
  change(RUN, (s) => look(s.host("第一段。"), "left"), RUN.replace("<div align=\"center\">\n\n第一段。\n\n", "第一段。\n\n<div align=\"center\">\n\n"), "its first block: before the run");
  change(RUN, (s) => { look(s.host("第一段。"), "left"); look(s.host("第二段。"), "left"); }, RUN.replace("<div align=\"center\">\n\n", "").replace("\n\n</div>\n", "\n"), "all its blocks: the run gone, its blocks where they were");
  // Its blocks all given another look: its opening tag alone.
  change(RUN, (s) => { look(s.host("第一段。"), "right"); look(s.host("第二段。"), "right"); }, RUN.replace("<div align=\"center\">", "<div align=\"right\">"), "all its blocks another look: its opening tag");
  change(RUN, (s) => { look(s.host("第一段。"), "center", 1); look(s.host("第二段。"), "center", 1); }, RUN.replace("<div align=\"center\">", "<div align=\"center\" style=\"margin-left: 2em\">"), "all of them indented: its opening tag");
  // One block of the run given another look: the run split there (改其中一块就拆开).
  const THREE = "<div align=\"center\">\n\n一。\n\n二。\n\n三。\n\n</div>\n";
  change(THREE, (s) => look(s.host("二。"), "right"), "<div align=\"center\">\n\n一。\n\n</div>\n\n<div align=\"right\">\n\n二。\n\n</div>\n\n<div align=\"center\">\n\n三。\n\n</div>\n", "its middle block another look: three runs");
  change(THREE, (s) => look(s.host("二。"), "left"), "<div align=\"center\">\n\n一。\n\n</div>\n\n二。\n\n<div align=\"center\">\n\n三。\n\n</div>\n", "its middle block no look: two runs, it between");
  // Blocks added and deleted in it.
  change(RUN, (s) => { s.unit("第二段。").after(paragraph(s, "新的一段。", "doc-align-center")); }, RUN.replace("第二段。\n", "第二段。\n\n新的一段。\n"), "a block of its look added last (Enter carries the look): in the run");
  change(RUN, (s) => { s.unit("第一段。").before(paragraph(s, "开头。", "doc-align-center")); }, RUN.replace("\"center\">\n\n第一段。", "\"center\">\n\n开头。\n\n第一段。"), "one added first");
  change(RUN, (s) => { s.unit("第一段。").after(paragraph(s, "中间。")); }, RUN.replace("第一段。\n\n第二段。\n", "第一段。\n\n</div>\n\n中间。\n\n<div align=\"center\">\n\n第二段。\n"), "one of no look added in the middle: the run split around it");
  change(RUN, (s) => removeUnit(s.unit("第一段。")), RUN.replace("第一段。\n\n", ""), "a block of it deleted");
  change(RUN, (s) => { removeUnit(s.unit("第一段。")); removeUnit(s.unit("第二段。")); }, RUN.replace("<div align=\"center\">\n\n第一段。\n\n第二段。\n\n</div>\n\n", ""), "all its blocks deleted: the run gone, both its lines");
  // Moved: a block dragged out of it, one dragged in.
  change(RUN, (s) => { s.unit("后文。").after(s.unit("第一段。")); look(s.host("第一段。"), "left"); }, RUN.replace("第一段。\n\n", "").replace("后文。\n", "后文。\n\n第一段。\n"), "a block dragged out (its look off)");
  // A paragraph turned heading in it (its look goes with it: convert.mjs carries a block's classes).
  change(RUN, (s) => convertBlock(s.host("第一段。"), "heading2"), RUN.replace("第一段。", "## 第一段。"), "a paragraph in it turned heading");
}

// ---------- 4.3 of the plan: in a quote, a list item, a vault ----------
{
  const QUOTE = "> 引用开头。\n>\n> <div align=\"right\">\n>\n> 引用里右对齐。\n>\n> </div>\n";
  change(QUOTE, (s) => { s.host("引用里右对齐。").textContent = "改了。"; }, QUOTE.replace("引用里右对齐。", "改了。"), "in a quote: its words alone");
  change(QUOTE, (s) => look(s.host("引用开头。"), "right"), "> <div align=\"right\">\n>\n> 引用开头。\n>\n> 引用里右对齐。\n>\n> </div>\n", "in a quote: a block joining the run");
  change("> 引用。\n", (s) => look(s.host("引用。"), "center"), "> <div align=\"center\">\n>\n> 引用。\n>\n> </div>\n", "in a quote: a run made, under its mark");
  const ITEM = "- 项\n\n  段落。\n";
  change(ITEM, (s) => look(s.host("段落。"), "center"), "- 项\n\n  <div align=\"center\">\n\n  段落。\n\n  </div>\n", "in a list item: under its indent");
  change("<div align=\"center\">\n\n库里。\n\n</div>\n", (s) => { s.host("库里。").textContent = "库里，改了。"; }, "<div align=\"center\">\n\n库里，改了。\n\n</div>\n", "in a vault", OBSIDIAN);
  // A footnote's first block: its line the label's, no <div> before it: its look not written (the page shows what the file holds).
  const NOTE = "正文[^1]\n\n[^1]: 注。\n";
  setProfile("markdown");
  try {
    const s = studio(NOTE);
    look(s.host("注。"), "center");
    const out = s.commit();
    assert.ok(!out || !out.written.refused, `a footnote's first block: nothing refused (${JSON.stringify(out?.written.refused)})`);
    assert.equal(s.md, NOTE, "a footnote's first block: its look not written");
  } finally {
    setProfile(null);
  }
}

// ---------- undo: a run deleted and put back is its bytes again ----------
{
  const ODD = "前。\n\n<div align=center>\n\n居中。\n\n</div>\n\n后。\n";
  setProfile("markdown");
  try {
    const s = studio(ODD);
    const unit = s.unit("居中。");
    const holder = unit.parentNode;
    const next = unit.nextSibling;
    removeUnit(unit);
    const gone = s.commit();
    assert.ok(gone && !gone.written.refused, `deleted: ${JSON.stringify(gone?.written.refused)}`);
    assert.equal(s.md, "前。\n\n后。\n", "deleted: the run gone");
    holder.insertBefore(unit, next);
    const back = s.commit();
    assert.ok(back && !back.written.refused, `put back: ${JSON.stringify(back?.written.refused)}`);
    assert.equal(s.md, ODD, "put back: the run's bytes as they were (its <div align=center> too)");
  } finally {
    setProfile(null);
  }
}

// ---------- undo: a run split by a block's look, the look undone, one run again, its bytes as they were ----------
// (align-runs.mjs: two of the file's runs side by side join where a block of them took its look now; two the file wraps apart,
// neither of them changed, stay apart. 052-md-align's review: undone, the file had kept two or three <div> of one look.)
{
  setProfile("markdown");
  try {
    const THREE = "前。\n\n<div style=\"margin-left: 4em\">\n\n一。\n\n二。\n\n三。\n\n</div>\n\n后。\n";
    for (const [label, words, there, back] of [
      ["its first block indented less", "一。", ["left", 1], ["left", 2]],
      ["its middle block right-aligned", "二。", ["right", 2], ["left", 2]],
      ["its middle block no look", "二。", ["left", 0], ["left", 2]],
      ["its last block centered", "三。", ["center", 2], ["left", 2]],
    ]) {
      const s = studio(THREE);
      look(s.host(words), ...there);
      const split = s.commit();
      assert.ok(split && !split.written.refused, `${label}: split (${JSON.stringify(split?.written.refused)})`);
      assert.notEqual(s.md, THREE, `${label}: split`);
      look(s.host(words), ...back);
      const undone = s.commit();
      assert.ok(undone && !undone.written.refused, `${label}: undone (${JSON.stringify(undone?.written.refused)})`);
      agrees(undone);
      assert.equal(s.md, THREE, `${label}, undone: one run, the file's bytes as they were`);
    }
    // Two runs of one look the file wraps apart, the block between them deleted: apart still (nothing of theirs changed).
    const s = studio("<div align=\"center\">\n\n甲\n\n</div>\n\n中\n\n<div align=\"center\">\n\n乙\n\n</div>\n");
    removeUnit(s.unit("中"));
    assert.ok(!s.commit().written.refused);
    assert.equal(s.md, "<div align=\"center\">\n\n甲\n\n</div>\n\n<div align=\"center\">\n\n乙\n\n</div>\n", "two runs the file wraps apart: apart");
  } finally {
    setProfile(null);
  }
}

// ---------- between two lists: a run or a disclosure deleted, the lists kept apart (the second takes the other marker) ----------
// (put.mjs apartInFile: what a unit gone spans, its HTML blocks too, goes with it; a run's two looks changed one after the other,
// then deleted: the receipt learnt of the view, as the service's, the page's next commit its own.)
{
  setProfile("markdown");
  try {
    for (const [md, words] of [["- 甲\n\n<div style=\"margin-left: 2em\">\n\n中间。\n\n</div>\n\n- 乙\n", "中间。"], ["- 甲\n\n<details><summary>折叠</summary>\n\n中间。\n\n</details>\n\n- 乙\n", "折叠"]]) {
      const s = studio(md);
      removeUnit(s.unit(words));
      const out = s.commit();
      assert.ok(out && !out.written.refused, `${words}: deleted (${JSON.stringify(out?.written.refused)})`);
      agrees(out);
      assert.equal(s.md, "- 甲\n\n* 乙\n", `${words}: the lists apart`);
    }
    const s = studio("<div align=\"center\" style=\"margin-left: 4em\">\n\n第一段。\n\n第二段。\n\n</div>\n\n后文。\n");
    look(s.host("第一段。"), "left", 2);
    assert.ok(!s.commit().written.refused);
    s.host("第一段。").classList.add("doc-align-right"); // (the page's order: indent first)
    assert.ok(!s.commit().written.refused);
    assert.equal(s.md, "<div align=\"right\" style=\"margin-left: 4em\">\n\n第一段。\n\n</div>\n\n<div align=\"center\" style=\"margin-left: 4em\">\n\n第二段。\n\n</div>\n\n后文。\n");
    removeUnit(s.unit("第一段。"));
    const gone = s.commit();
    assert.ok(gone && !gone.written.refused, JSON.stringify(gone?.written.refused));
    assert.equal(s.md, "<div align=\"center\" style=\"margin-left: 4em\">\n\n第二段。\n\n</div>\n\n后文。\n", "looks changed twice, then deleted: gone from the file");
  } finally {
    setProfile(null);
  }
}

// ---------- the third round trip (the plan's 4.1): copied and pasted ----------
// A Markdown page's aligned paragraphs copied (the clipboard's own data) and pasted on another Markdown page: their looks kept, one
// run written; on a Gallery document (no profile) the same classes; a Gallery document's paragraph of a color and an alignment pasted
// on a Markdown page its alignment and indent, no color. Copied as Markdown for another program: their words (no HTML: a copy is
// for other programs).
{
  for (const dialect of [null, { obsidian: true }]) {
    const profile = profileOf("markdown", dialect);
    assert.ok(hasFeature(profile, "align") && hasFeature(profile, "indent"), "a Markdown page offers alignment and indent");
  }
  const own = await import("../../src/editor/page/clipboard/own/index.mjs");
  const { pageProfile } = await import("../../src/editor/page/profile.mjs");
  const onPage = (md, act, profile = "markdown") => {
    const s = studio(md);
    const saved = { document: globalThis.document, Node: globalThis.Node };
    Object.assign(globalThis, { document: s.document, Node: s.window.Node });
    try {
      setProfile(profile);
      return act(s);
    } finally {
      setProfile(null);
      Object.assign(globalThis, saved);
    }
  };
  const pasted = (s, blocks) => {
    let after = s.host("段落");
    for (const block of degradeBlocks(blocks, pageProfile()).blocks) { const made = own.build(s.document, block); after.after(made); after = made; }
    const out = s.commit();
    assert.ok(out && !out.written.refused, JSON.stringify(out?.written.refused));
    agrees(out);
    return out.written.file;
  };
  const copied = onPage(RUN, (s) => {
    const described = [s.unit("第一段。"), s.unit("第二段。")].map((unit) => own.describe(unit));
    assert.deepEqual(described.map((block) => [block.type, block.color]), [["paragraph", "doc-align-center"], ["paragraph", "doc-align-center"]], "copied: each its look");
    assert.equal(own.formats(described).text, "第一段。\n\n第二段。", "copied as Markdown (another program's paste): their words");
    return own.parse(JSON.stringify({ v: 1, blocks: JSON.parse(JSON.stringify(described)) }));
  });
  assert.ok(copied, "the clipboard's own data, checked");
  assert.equal(onPage("段落\n", (s) => pasted(s, copied)), '段落\n\n<div align="center">\n\n第一段。\n\n第二段。\n\n</div>\n', "pasted on another Markdown page: one run");
  onPage("段落\n", (s) => {
    const made = own.build(s.document, copied[0]);
    assert.ok(made.classList.contains("doc-align-center"), "pasted on a Gallery document: its look");
  }, null);
  const gallery = [{ type: "paragraph", html: "红字", color: "doc-text-red doc-align-right doc-indent-1" }];
  assert.equal(onPage("段落\n", (s) => pasted(s, gallery)), '段落\n\n<div align="right" style="margin-left: 2em">\n\n红字\n\n</div>\n', "a Gallery document's pasted on a Markdown page: its alignment and indent, no color");
}

console.log("markdown-align: ok");
