import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { captureLayout, newHost, prepareBlock, splitBlock } from "../../src/editor/page/core.mjs";
import { convertBlock, convertContainer } from "../../src/editor/page/convert.mjs";
import { createCommits } from "../../src/editor/page/commit.mjs";
import { commitEdits, hashOf, instrument, shownSource } from "../../src/editor/source.mjs";
import { scan } from "../../src/editor/source/blocks.mjs";
import { put, view } from "../../src/formats/markdown/index.mjs";
import { normalForm } from "../../src/formats/markdown/inline.mjs";
import { degradeBlocks } from "../../src/shared/degrade.mjs";
import { hasFeature, offersBlock, profileOf } from "../../src/shared/profiles.mjs";
import { HIGHLIGHT_COLORS, highlightLine, readHighlightLine } from "../../src/shared/components/markdown.mjs";
import { oneEmoji } from "../../src/shared/emoji/icon-value.mjs";
import { build } from "../../src/editor/page/clipboard/own/blocks.mjs";
import { removeUnit } from "./page-harness.mjs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { makePlace } from "../../src/core/documents/place.mjs";
import { inLanguage, told } from "../../src/shared/i18n/index.mjs";
import { convertDocument } from "../../src/transfer/convert/index.mjs";
import { convertInWorker } from "../../src/transfer/convert/documents.mjs";
import { fromMarkdown } from "../../src/editor/page/clipboard/import/markdown.mjs";

// md-highlight (the user's 2026-12-17: "Markdown 文档也支持高亮块，很常用"; docs/folders.md "The page", "Writing back"): a
// quote whose first line is `[!highlight]` (its background after a `|`, its emoji after it: `> [!highlight|yellow] 💡`) is
// the editor's highlight block on a Markdown page of no vault, at any depth; in a vault Obsidian's callout of type
// highlight. Each view keeps the four rules of 3.4, and each change through the real page (jsdom) and the real engine is
// written by put into the .md only where it was made: the icon's characters, the color in the brackets, the marker line.

const OBSIDIAN = { obsidian: true, wikilinks: true, breaks: true };
const options = (dialect = {}) => ({ doc: "abcd1234", name: "note.md", dialect });
const seal = (source) => hashOf(`test:${source}`);

// The four rules (3.4) and G1 on `md`: the view returned.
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

// ---------- a page on the view of a .md, its commits written back by put ----------
let lastStudio = null;
function studio(md, dialect = {}) {
  lastStudio?.window?.close();
  const state = { md, removed: new Map() };
  lastStudio = state;
  state.reopen = () => {
    state.view = view(state.md, options(dialect));
    const { html, map } = instrument(state.view.text);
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
    state.last = { receipt, written };
    if (!written.refused) {
      state.md = written.file;
      state.view = written.view;
      state.commits.apply(built.pending, receipt);
      state.opening = written.view.text;
    }
    return state.last;
  };
  state.hosts = () => [...state.document.querySelectorAll("[data-ge-block]")];
  state.host = (words) => state.hosts().find((node) => node.textContent === words) ?? state.hosts().find((node) => node.textContent.includes(words));
  state.unit = (words) => state.host(words).closest("[data-ge-unit]");
  state.panel = (index = 0) => state.document.querySelectorAll("main .doc-panel")[index];
  return state.reopen();
}

// The new file's view is the engine's result: the same units in the same places, the same words in every block.
function agrees({ written, receipt }) {
  const mine = view(written.file, { ...written.view.options, ids: written.view.ids }).text;
  assert.equal(mine, written.view.text, "put's view is the file's");
  const [a, b] = [scan(mine), scan(receipt.text)];
  const order = (scanned) => [...scanned.units].sort((x, y) => x.elStart - y.elStart).map((unit) => `${unit.blockId}:${unit.tag}:${unit.parent === null ? "-" : scanned.units[unit.parent].blockId}`);
  assert.deepEqual(order(a), order(b), "the same units in the same places");
  const sorted = (scanned) => [...scanned.blocks].sort((x, y) => x.innerStart - y.innerStart);
  const blocks = (scanned, text) => sorted(scanned).map((block) => normalForm(text.slice(block.innerStart, block.innerEnd), { trim: block.kind !== "code" && block.kind !== "tex" }).replace(/a\[href=[^\]]*\]/g, "a"));
  assert.deepEqual(blocks(a, mine), blocks(b, receipt.text), "the same words in every block");
}

// One change through the page, written, to `expected`.
function change(md, act, expected, label = expected, dialect = {}) {
  const s = studio(md, dialect);
  act(s);
  const out = s.commit();
  assert.ok(out, `${label}: something to commit`);
  assert.ok(!out.written.refused, `${label}: written (${JSON.stringify(out.written.refused)})`);
  agrees(s.last);
  assert.equal(out.written.file, expected, label);
  return s;
}
const paragraph = (s, words) => {
  const p = newHost(s.document, "paragraph");
  p.textContent = words;
  return p;
};
// An icon's element as the page makes one (components/icon iconElement: its value its text until it is drawn).
const icon = (s, value) => {
  const node = s.document.createElement("div");
  node.className = "doc-icon";
  for (const [name, own] of [["data-ge-new", ""], ["data-ge-type", "icon"], ["data-ge-unit-kind", "icon"], ["data-ge-icon", value]]) node.setAttribute(name, own);
  node.textContent = value;
  return node;
};
// The page's change of an icon (components/icon/page.mjs setIcon: the old one out, a new one made in its place).
const setIcon = (s, node, value) => node.replaceWith(icon(s, value));

// ---------- the marker line ----------
{
  assert.equal(highlightLine(), "[!highlight]");
  assert.equal(highlightLine("yellow", "💡"), "[!highlight|yellow] 💡");
  assert.deepEqual(HIGHLIGHT_COLORS, ["gray", "brown", "orange", "yellow", "green", "blue", "purple", "pink", "red"]);
  const read = readHighlightLine("[!Highlight|Wide] 🎯", oneEmoji);
  assert.equal(read.word, "Highlight", "the type word as written");
  assert.equal(read.meta, "Wide");
  assert.equal(read.color, null, "metadata of no color: none");
  assert.equal("[!Highlight|Wide] 🎯".slice(...read.iconAt), "🎯");
  assert.equal(readHighlightLine("[!highlight|YELLOW]").color, "yellow", "a color in any letters");
  assert.equal(readHighlightLine("[!highlight]-"), null, "a fold sign: none");
  assert.equal(readHighlightLine("[!highlight]x"), null, "a word right after the brackets: none");
  assert.equal(readHighlightLine("x [!highlight]"), null, "words before it: none");
  // Words after it (md-highlight's check: the one-line form an Obsidian callout's title is written in): its first block's.
  const words = readHighlightLine("[!highlight] 💡 一行写完", oneEmoji);
  assert.deepEqual([words.icon, "[!highlight] 💡 一行写完".slice(words.wordsAt)], ["💡", "一行写完"], "an emoji, then its first block's words");
  const bare = readHighlightLine("[!highlight] 重点：字", oneEmoji);
  assert.deepEqual([bare.icon, bare.iconAt, "[!highlight] 重点：字".slice(bare.wordsAt)], [null, null, "重点：字"], "no emoji: all of it words");
  assert.equal(readHighlightLine("[!highlight] 💡💡", oneEmoji).icon, null, "two emoji: words, no icon (one character is an icon)");
  assert.equal(readHighlightLine("[!highlight] 💡重点", oneEmoji).icon, null, "an emoji and words with no space: words");
  assert.equal(readHighlightLine("[!highlight] 💡  ", oneEmoji).wordsAt, null, "spaces after it: none");
}

// ---------- the view: a highlight block on a page of no vault ----------
const HIGHLIGHTS = "> [!highlight|yellow] 💡\n> 第一段 **粗**\n>\n> - 项一\n> - 项二\n\n> [!highlight]\n> 没有图标\n\n> [!highlight] 🎯\n>\n> | a | b |\n> | --- | --- |\n> | 1 | 2 |\n\n> [!highlight|blue]\n\n- 列表\n  > [!highlight] 📌\n  > 在列表里\n\n> 外层\n>\n> > [!highlight|green] ✅\n> > 在引用里\n\n> [!highlight] 重点\n> 普通\n\n> [!highlight]-\n> 折叠\n\n> [!highlight|wide] 🔥\n> 别的元数据\n";
{
  const shown = checked(HIGHLIGHTS);
  const main = mainOf(shown.text);
  assert.match(main, /^<div class="doc-panel doc-highlight-yellow" data-block-id="[a-z0-9]{8}">\n<div class="doc-icon" data-block-id="[a-z0-9]{8}">💡<\/div>\n<p [^>]*>第一段 <strong>粗<\/strong><\/p>\n<ul /, "the editor's highlight block, its color and its emoji first");
  assert.match(main, /<div class="doc-panel" data-block-id="[^"]+">\n<p [^>]*>没有图标<\/p>\n<\/div>/, "no icon: none");
  assert.match(main, /<div class="doc-panel" data-block-id="[^"]+">\n<div class="doc-icon" [^>]*>🎯<\/div>\n<div class="doc-table-wrap"/, "a table in it");
  assert.match(main, /<div class="doc-panel doc-highlight-blue" data-block-id="[^"]+">\n<\/div>/, "an empty one: a highlight block still");
  assert.match(main, /<li [^>]*>列表<div class="doc-panel" [^>]*>\n<div class="doc-icon" [^>]*>📌<\/div>/, "in a list");
  assert.match(main, /<blockquote [^>]*>\n<p [^>]*>外层<\/p>\n<div class="doc-panel doc-highlight-green" [^>]*>/, "in a quote");
  assert.match(main, /<div class="doc-panel" data-block-id="[^"]+">\n<p [^>]*>重点 普通<\/p>\n<\/div>/, "words after the mark: its first paragraph, from there");
  assert.match(main, /<blockquote data-md-callout="highlight" data-md-fold="-" data-md-folded data-block-id="[^"]+"><div [^>]*><span [^>]*><\/span><\/div>\n<p [^>]*>折叠<\/p>/, "a fold sign: a callout that folds, of a name neither GitHub nor Obsidian has (0.5.5)");
  assert.match(main, /<div class="doc-panel" [^>]*>\n<div class="doc-icon" [^>]*>🔥<\/div>\n<p [^>]*>别的元数据<\/p>/, "metadata of no color: no color, the block a highlight block");
  assert.equal((main.match(/class="doc-panel/g) ?? []).length, 8, "eight highlight blocks");
}

// ---------- in a vault: Obsidian's callout of type highlight ----------
{
  const shown = checked(HIGHLIGHTS, OBSIDIAN);
  const main = mainOf(shown.text);
  assert.ok(!main.includes("doc-panel"), "no highlight block in a vault");
  assert.match(main, /^<blockquote data-md-callout="highlight" data-md-meta="yellow" [^>]*><div class="doc-md-callout-title"><span [^>]*>💡<\/span><\/div>/, "a callout of type highlight, its emoji its title");
}

// ---------- written back: the icon, the color, the blocks ----------
{
  const MD = "> [!highlight|yellow] 💡\n> 第一段\n\n> [!highlight]\n> 二\n\n> [!Highlight|wide] 🔥\n> 三\n";
  change(MD, (s) => { s.host("第一段").textContent = "第一段改了"; }, MD.replace("> 第一段", "> 第一段改了"), "its words: its marker line kept");
  change(MD, (s) => setIcon(s, s.panel().querySelector(".doc-icon"), "🎯"), MD.replace("💡", "🎯"), "its icon changed: the emoji's characters alone");
  change(MD, (s) => s.panel().querySelector(".doc-icon").remove(), MD.replace("[!highlight|yellow] 💡", "[!highlight|yellow]"), "its icon taken away: the emoji gone with its space");
  change(MD, (s) => s.panel(1).prepend(icon(s, "📌")), MD.replace("> [!highlight]\n", "> [!highlight] 📌\n"), "an icon given: put after the brackets");
  change(MD, (s) => { s.panel().className = "doc-panel doc-highlight-red"; }, MD.replace("|yellow]", "|red]"), "its color changed: the word after the |");
  change(MD, (s) => { s.panel().className = "doc-panel"; }, MD.replace("[!highlight|yellow]", "[!highlight]"), "its color taken away: the | with it");
  change(MD, (s) => { s.panel(1).className = "doc-panel doc-highlight-gray"; }, MD.replace("> [!highlight]\n", "> [!highlight|gray]\n"), "a color given: |color in the brackets");
  change(MD, (s) => { s.panel(2).className = "doc-panel doc-highlight-pink"; }, MD.replace("[!Highlight|wide]", "[!Highlight|pink]"), "metadata of no color made a color; the type word as written");
  change(MD, (s) => s.unit("第一段").after(paragraph(s, "新的")), MD.replace("> 第一段\n", "> 第一段\n>\n> 新的\n"), "a paragraph put in it");
  change(MD, (s) => s.unit("第一段").before(paragraph(s, "最前")), MD.replace("> [!highlight|yellow] 💡\n", "> [!highlight|yellow] 💡\n> 最前\n>\n"), "a paragraph put first: right under its mark");
  change(MD, (s) => removeUnit(s.panel(1)), MD.replace("> [!highlight]\n> 二\n\n", ""), "a highlight block deleted");
  change(MD, (s) => { const p = paragraph(s, "项"); s.unit("二").after(p); convertBlock(p, "bullets"); }, MD.replace("> 二\n", "> 二\n>\n> - 项\n"), "a list put in it");
  change(MD, (s) => splitBlock(s.host("第一段"), (() => { const r = s.document.createRange(); r.setStart(s.host("第一段").firstChild, 2); return r; })()), MD.replace("> 第一段\n", "> 第一\n>\n> 段\n"), "split in it");
}

// ---------- the one-line form: words after the mark its first paragraph's (md-highlight's check) ----------
// `> [!highlight] 💡 一行写完` (as an Obsidian callout's title is written; GitHub shows the same quote): the first paragraph from
// its words, on the marker line. Its words written where they are, a block after it as any, the form kept; one put before it,
// it gone, it turned another kind, the line's mark and emoji left on their line and the rest under it, as Gallery writes one.
{
  const ONE = "> [!highlight] 💡 一行写完\n> 续行\n>\n> 二\n\n正文\n";
  const shown = checked(ONE);
  assert.match(mainOf(shown.text), /^<div class="doc-panel" [^>]*>\n<div class="doc-icon" [^>]*>💡<\/div>\n<p [^>]*>一行写完 续行<\/p>\n<p [^>]*>二<\/p>\n<\/div>/, "a highlight block, its first paragraph from the words on its line");
  checked("> [!highlight|yellow] 💡 **粗**开头\n> 第二行\n");
  checked("- 项\n  > [!highlight] 📌 在列表里\n");
  checked("> [!highlight] 重点：没有图标\n");
  change(ONE, (s) => { s.host("一行写完").textContent = "一行改了 续行"; }, ONE.replace("一行写完", "一行改了"), "its words: where they are, the one-line form kept");
  change(ONE, (s) => s.unit("一行写完").after(paragraph(s, "新的")), ONE.replace("> 续行\n", "> 续行\n>\n> 新的\n"), "a paragraph after it: as any");
  change(ONE, (s) => s.unit("一行写完").before(paragraph(s, "最前")), "> [!highlight] 💡\n> 最前\n>\n> 一行写完\n> 续行\n>\n> 二\n\n正文\n", "a paragraph before it: under the mark, its words on a line of their own");
  change(ONE, (s) => removeUnit(s.unit("一行写完")), "> [!highlight] 💡\n>\n> 二\n\n正文\n", "it deleted: the mark and its emoji left");
  change(ONE, (s) => { const first = s.unit("一行写完"); first.before(paragraph(s, "换成")); removeUnit(first); }, "> [!highlight] 💡\n> 换成\n>\n> 二\n\n正文\n", "one put in its place");
  change(ONE, (s) => s.panel().querySelector(".doc-icon").remove(), ONE.replace("[!highlight] 💡 ", "[!highlight] "), "its icon taken away: the words after the mark");
  change("> [!highlight] 重点\n", (s) => s.panel().prepend(icon(s, "💡")), "> [!highlight] 💡 重点\n", "an icon given: between the mark and the words");
  change(ONE, (s) => { s.panel().className = "doc-panel doc-highlight-red"; }, ONE.replace("[!highlight]", "[!highlight|red]"), "its color");
  change(ONE, (s) => convertContainer(s.panel(), "quote"), "> 一行写完\n> 续行\n>\n> 二\n\n正文\n", "turned into a quote: the mark and its emoji taken off the line");
  change(ONE, (s) => convertBlock(s.host("一行写完"), "heading2"), "> [!highlight] 💡\n> ## 一行写完 续行\n>\n> 二\n\n正文\n", "turned into a heading: on a line of its own under the mark");
  change(ONE, (s) => splitBlock(s.host("一行写完"), (() => { const r = s.document.createRange(); r.setStart(s.host("一行写完").firstChild, 2); return r; })()), "> [!highlight] 💡 一行\n>\n> 写完\n> 续行\n>\n> 二\n\n正文\n", "split: its first part where it is");
  change(ONE, (s) => s.unit("二").after(s.unit("一行写完")), "> [!highlight] 💡\n>\n> 二\n>\n> 一行写完\n> 续行\n\n正文\n", "moved after the next");
  // Deleted, then put back (an undo: the removed store's lines, its words from where they started).
  const s = studio(ONE);
  const [first, next] = [s.unit("一行写完"), s.unit("二")];
  removeUnit(first);
  assert.ok(!s.commit().written.refused, "deleted");
  s.removed.delete("writes"); // (its own bytes, as after a write not kept: put.mjs undone)
  next.before(first);
  const back = s.commit();
  assert.ok(!back.written.refused, `put back: written (${JSON.stringify(back.written.refused)})`);
  assert.equal(back.written.file, "> [!highlight] 💡\n>\n> 一行写完\n> 续行\n>\n> 二\n\n正文\n", "put back: its words and line as they were, under the mark");
}

// ---------- a new highlight block: the "/" menu's 高亮块 on a Markdown page ----------
{
  change("para\n", (s) => {
    const empty = paragraph(s, "");
    s.unit("para").after(empty);
    convertBlock(empty, "highlight", { fresh: true });
    s.document.querySelector(".doc-panel p").textContent = "新的高亮";
  }, "para\n\n> [!highlight] 💡\n> 新的高亮\n", "a new highlight block: its mark and emoji, its words under it");
  change("para\n", (s) => convertBlock(s.host("para"), "highlight"), "> [!highlight] 💡\n> para\n", "a paragraph turned into one");
}

// ---------- a quote turned into one and back: the marker line alone ----------
{
  const QUOTE = "> 这是\n> 一段\n>\n> - 项\n\nafter\n";
  const s = change(QUOTE, (s) => convertContainer(s.document.querySelector("main blockquote"), "highlight"), QUOTE.replace("> 这是", "> [!highlight] 💡\n> 这是"), "a quote turned into a highlight block: its marker line put in, its lines as they were");
  change(s.md, (s) => convertContainer(s.panel(), "quote"), QUOTE, "and back: the marker line taken out");
}

// ---------- a plain quote whose words read as the mark ----------
{
  const s = studio("> 普通\n");
  s.host("普通").textContent = "[!highlight] 💡";
  const out = s.commit();
  assert.ok(!out.written.refused, "written");
  assert.equal(out.written.file, "> \\[!highlight\\] 💡\n", "its brackets escaped (as any words that would read as other)");
  assert.ok(!view(out.written.file, options()).text.includes("doc-panel"), "it reads back as the quote's words, no highlight block");
  const t = studio("> 普通\n");
  t.host("普通").textContent = "[!NOTE]";
  const again = t.commit();
  assert.ok(!again.written.refused, "written");
  assert.ok(!view(again.written.file, options()).text.includes("data-md-alert"), "[!NOTE] typed in a quote: no alert");
}

// ---------- the profile and the paste's degrading ----------
{
  const markdown = profileOf("markdown", {});
  const vault = profileOf("markdown", { obsidian: true });
  assert.ok(offersBlock(markdown, "highlight"), "a Markdown page offers the highlight block");
  assert.ok(!offersBlock(vault, "highlight"), "a vault does not: its callout");
  assert.ok(hasFeature(markdown, "highlightColor") && !hasFeature(markdown, "blockColor"), "its background alone of the colors");
  assert.ok(!hasFeature(vault, "highlightColor"));
  const pasted = [{ type: "highlight", color: "doc-highlight-yellow doc-text-red", blocks: [{ type: "icon", icon: "💡" }, { type: "paragraph", html: "字" }] }];
  assert.deepEqual(degradeBlocks(pasted, markdown).blocks, [{ type: "highlight", color: "doc-highlight-yellow", blocks: [{ type: "icon", icon: "💡" }, { type: "paragraph", html: "字" }] }], "kept, its background alone");
  const glyph = [{ type: "highlight", blocks: [{ type: "icon", icon: "/icons/airplane_blue.svg" }, { type: "paragraph", html: "字" }] }];
  assert.deepEqual(degradeBlocks(glyph, markdown).blocks, [{ type: "highlight", blocks: [{ type: "paragraph", html: "字" }] }], "an icon of the 图标 tab goes");
  assert.deepEqual(degradeBlocks(pasted, vault).blocks, [{ type: "obsidianCallout", callout: "highlight", html: "💡", meta: "yellow", blocks: [{ type: "paragraph", html: "字" }] }], "in a vault Obsidian's callout of type highlight");
  assert.deepEqual(degradeBlocks(pasted, null).blocks, pasted, "no profile: as it is");
}

// ---------- the old reader (a paste of plain Markdown, an import): Gallery's `> [!highlight]` a highlight block ----------
{
  const read = (md) => fromMarkdown(md).map(({ type, props, children }) => ({ type, props, kids: children.map((child) => child.type) }));
  assert.deepEqual(read("> [!highlight|yellow] 💡\n> 字\n>\n> - 项\n"), [{ type: "callout", props: { icon: "💡", highlight: "yellow" }, kids: ["text", "bulleted_list"] }], "its emoji, its background, its blocks");
  assert.deepEqual(read("> [!highlight]\n> 字\n"), [{ type: "callout", props: { iconless: true }, kids: ["text"] }], "no icon: none");
  assert.deepEqual(read("> [!highlight] 💡 重点\n> 续\n>\n> 二\n"), [{ type: "callout", props: { icon: "💡" }, kids: ["text", "text", "text"] }], "words after the mark: its first block (a line each, as this reader reads lines)");
  assert.deepEqual(fromMarkdown("> [!highlight] 重点\n")[0].children[0].title, [["重点"]], "no emoji: all of them words");
  assert.deepEqual(read("> [!highlight]-\n> 折叠\n"), [{ type: "titled_callout", props: { type: "highlight", fold: "-" }, kids: ["text"] }], "a fold sign: a callout with a title, as its page reads it");
}

// ---------- 转换为: a Gallery document into Markdown and back ----------
{
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "gallery-highlight-"));
  try {
    const placeOf = (file) => makePlace({ fileId: "aaaaaaaaaaaaaaaaaaaaaaaaaa", folderId: "bbbbbbbbbbbbbbbbbbbbbbbbbb", sourcePath: file, baseDir: path.dirname(file), resourceRoot: path.dirname(file), locationRevision: "0" });
    const convert = async (from, to, text, name, dialect = null) => {
      const file = path.join(temporary, name);
      await fs.writeFile(file, text);
      return convertDocument({ from, to, text, file, stem: name.replace(/\.[^.]+$/, ""), place: placeOf(file), root: temporary, dialect, run: (type, payload) => convertInWorker(payload) });
    };
    const gallery = (body) => `<!doctype html>\n<html lang="zh-CN">\n<head>\n<meta charset="utf-8">\n<meta name="gallery:format" content="1">\n<meta name="gallery:id" content="11111111-2222-4333-8444-555555555555">\n<title>周报</title>\n</head>\n<body>\n<main class="doc-page" data-doc-id="11111111-2222-4333-8444-555555555555">\n<header class="doc-header"><h1 class="doc-title">周报</h1></header>\n${body}\n</main>\n</body>\n</html>\n`;
    const chinese = (counts) => inLanguage("zh", () => (counts ?? []).map(([key, n]) => key).sort());
    const plain = await convert("gallery-html", "markdown", gallery('<aside class="doc-panel doc-highlight-yellow"><div class="doc-icon">💡</div><p>重点</p></aside>\n<div class="doc-panel"><p>没有图标</p></div>\n<section class="doc-summary"><p>开头概括</p></section>'), "周报.html");
    assert.equal(plain.lossless, true, `highlight blocks of emoji and backgrounds: lossless (${JSON.stringify(plain.counts)})`);
    assert.ok(plain.text.includes("> [!highlight|yellow] 💡\n> 重点\n\n> [!highlight]\n> 没有图标\n\n> [!highlight]\n> 开头概括\n"), plain.text);
    const glyph = await convert("gallery-html", "markdown", gallery('<div class="doc-panel doc-text-red"><div class="doc-icon" data-icon="/icons/airplane_blue.svg"></div><p>字</p></div>\n<div class="doc-callout"><p>提示</p></div>'), "周报.html");
    assert.deepEqual(chinese(glyph.counts), ["highlight-icon", "looks"], `an icon of the 图标 tab, a text color; the callout none (0.5.2: \`[!callout]\`): ${JSON.stringify(glyph.counts)}`);
    assert.ok(glyph.text.includes("> [!highlight]\n> 字\n\n> [!callout]\n> 提示\n"), glyph.text);
    const vault = await convert("gallery-html", "markdown", gallery('<div class="doc-panel"><div class="doc-icon">💡</div><p>字</p></div>\n<div class="doc-callout"><p>提示</p></div>'), "周报.html", { obsidian: true, wikilinks: true, breaks: true });
    assert.deepEqual(chinese(vault.counts), ["callout-vault", "highlight-vault"], `in a vault: ${JSON.stringify(vault.counts)}`);
    assert.ok(vault.text.includes("> [!highlight] 💡\n> 字\n\n> [!callout]\n> 提示\n"), vault.text);
    // A Markdown file of a plain folder into a Gallery document: its highlight blocks the view's, as they are.
    const back = await convert("markdown", "gallery-html", "# 周报\n\n> [!highlight|green] ✅\n> 字\n>\n> - 项\n\n> [!highlight]\n> 二\n", "周报.md");
    assert.equal(back.lossless, true, `lossless: ${JSON.stringify(back.counts)}`);
    assert.match(back.text, /<div class="doc-panel doc-highlight-green"[^>]*>\s*<div class="doc-icon"[^>]*>✅<\/div>\s*<p[^>]*>字<\/p>\s*<ul/, back.text);
    assert.match(back.text, /<div class="doc-panel"[^>]*>\s*<p[^>]*>二<\/p>/, "one of no icon");
  } finally {
    await fs.rm(temporary, { recursive: true, force: true });
  }
}

// ---------- a paste into a vault: Obsidian's callout of type highlight, its emoji its title, written (md-highlight's review) ----------
// The degraded paste a callout whose title is the emoji; put wrote no new callout of a title before (its label read empty: verify).
{
  const vault = profileOf("markdown", { obsidian: true });
  const paste = (md, blocks, expected, label) => {
    const s = studio(md, OBSIDIAN);
    const degraded = degradeBlocks(blocks, vault).blocks;
    const made = build(s.document, degraded[0]);
    s.document.querySelector("main > p").after(made);
    const out = s.commit();
    assert.ok(out && !out.written.refused, `${label}: written (${JSON.stringify(out?.written.refused)})`);
    agrees(s.last);
    assert.equal(out.written.file, expected, label);
  };
  globalThis.document = new JSDOM("").window.document; // (the clipboard's build makes its nodes with the page's document)
  paste("para\n", [{ type: "highlight", color: "doc-highlight-green", blocks: [{ type: "icon", icon: "💡" }, { type: "paragraph", html: "粘贴的" }] }], "para\n\n> [!highlight|green] 💡\n> 粘贴的\n", "a highlight block of an emoji pasted into a vault");
  paste("para\n", [{ type: "highlight", blocks: [{ type: "paragraph", html: "粘贴的" }] }], "para\n\n> [!highlight]\n> 粘贴的\n", "one of no icon");
  paste("para\n", [{ type: "obsidianCallout", callout: "tip", html: "标题", blocks: [{ type: "paragraph", html: "字" }] }], "para\n\n> [!tip] 标题\n> 字\n", "any new callout of a title");
  delete globalThis.document;
}

// ---------- 转换为 › Markdown: a callout's words escaped as a quote's (md-highlight's review), in a vault said shown as a Callout ----------
{
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "gallery-highlight-"));
  try {
    const placeOf = (file) => makePlace({ fileId: "aaaaaaaaaaaaaaaaaaaaaaaaaa", folderId: "bbbbbbbbbbbbbbbbbbbbbbbbbb", sourcePath: file, baseDir: path.dirname(file), resourceRoot: path.dirname(file), locationRevision: "0" });
    const convert = async (from, to, text, name, dialect = null) => {
      const file = path.join(temporary, name);
      await fs.writeFile(file, text);
      return convertDocument({ from, to, text, file, stem: name.replace(/\.[^.]+$/, ""), place: placeOf(file), root: temporary, dialect, run: (type, payload) => convertInWorker(payload) });
    };
    const gallery = (body) => `<!doctype html>\n<html lang="zh-CN">\n<head>\n<meta charset="utf-8">\n<meta name="gallery:format" content="1">\n<meta name="gallery:id" content="11111111-2222-4333-8444-555555555555">\n<title>周报</title>\n</head>\n<body>\n<main class="doc-page" data-doc-id="11111111-2222-4333-8444-555555555555">\n<header class="doc-header"><h1 class="doc-title">周报</h1></header>\n${body}\n</main>\n</body>\n</html>\n`;
    const written = await convert("gallery-html", "markdown", gallery('<div class="doc-callout"><p># 不是标题</p><p>**星** 和 ===</p></div><div class="doc-callout"><p>===</p></div>'), "周报.html");
    assert.ok(written.text.includes("> [!callout]\n> \\# 不是标题\n>\n> \\*\\*星\\*\\* 和 ===\n\n> [!callout]\n> \\===\n"), written.text);
    const back = await convert("markdown", "gallery-html", written.text, "周报.md");
    const notes = [...back.text.matchAll(/<div class="doc-callout"[^>]*>([\s\S]*?)<\/div>/g)].map((found) => found[1].replace(/<[^>]+>/g, "|").replace(/\s+/g, "").replace(/\|+/g, "|"));
    assert.deepEqual(notes, ["|#不是标题|**星**和===|", "|===|"], `read back: two callouts of those words (${back.text.slice(back.text.indexOf("<main"))})`);
    const vault = await convert("gallery-html", "markdown", gallery('<div class="doc-callout"><p>提示</p></div>'), "周报.html", { obsidian: true, wikilinks: true, breaks: true });
    assert.deepEqual(inLanguage("zh", () => (vault.counts ?? []).map(([key]) => key)), ["callout-vault"], `in a vault the callout of no type said shown as a Callout: ${JSON.stringify(vault.counts)}`);
    // The one-line form converted into a Gallery document: a highlight block, its first paragraph those words, lossless.
    const one = await convert("markdown", "gallery-html", "# 周报\n\n> [!highlight|green] ✅ 一行写完\n> 续行\n", "一行.md");
    assert.equal(one.lossless, true, `the one-line form: lossless (${JSON.stringify(one.counts)})`);
    assert.match(one.text, /<div class="doc-panel doc-highlight-green"[^>]*>\s*<div class="doc-icon"[^>]*>✅<\/div>\s*<p[^>]*>一行写完\s+续行<\/p>/, one.text);
  } finally {
    await fs.rm(temporary, { recursive: true, force: true });
  }
}

lastStudio?.window?.close();
console.log("markdown-highlight: ok");
