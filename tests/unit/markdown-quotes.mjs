import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { captureLayout, mergeWithPrevious, newHost, prepareBlock, splitBlock } from "../../src/editor/page/core.mjs";
import { convertBlock, convertContainer } from "../../src/editor/page/convert.mjs";
import { retypeQuote } from "../../src/editor/components/quote/page.mjs";
import { createCommits } from "../../src/editor/page/commit.mjs";
import { commitEdits, hashOf, instrument, shownSource } from "../../src/editor/source.mjs";
import { mappedView } from "../../src/editor/source/in-place/map.mjs";
import { htmlFormat } from "../../src/editor/formats.mjs";
import { scan } from "../../src/editor/source/blocks.mjs";
import { put, view } from "../../src/formats/markdown/index.mjs";
import { normalForm } from "../../src/formats/markdown/inline.mjs";
import { degradeBlocks } from "../../src/shared/degrade.mjs";
import { offersBlock, profileOf } from "../../src/shared/profiles.mjs";
import { removeUnit } from "./page-harness.mjs";
import { VIEWS, allOf, fullRows, nodesOf, openForReading, viewOf } from "../../src/transfer/read-view.mjs";

// Stage P2e (every form edited where it shows; docs/folders.md
// "The page", "Writing back"): a quote a box of any blocks, GitHub's alerts (`> [!NOTE]`) and, in an Obsidian vault,
// Obsidian's callouts (`> [!tip]- 标题`) shown as their platforms show them and edited there, a footnote's definition
// edited with its label kept, an HTML block's words, inline HTML shown as its format; each form's view keeps the four
// rules of 3.4, and each change through the real page (jsdom) and the real engine is written by put into the .md only
// where it was made.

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
  return state.reopen();
}

// The new file's view is the engine's result: the same units in the same places, the same words in every block.
function agrees({ written, receipt }) {
  const mine = view(written.file, { ...written.view.options, ids: written.view.ids }).text;
  assert.equal(mine, written.view.text, "put's view is the file's");
  const [a, b] = [scan(mine), scan(receipt.text)];
  const order = (scanned) => [...scanned.units].sort((x, y) => x.elStart - y.elStart).map((unit) => `${unit.blockId}:${unit.tag}:${unit.parent === null ? "-" : scanned.units[unit.parent].blockId}`);
  assert.deepEqual(order(a), order(b), "the same units in the same places");
  const normalized = new Set(written.normalized ?? []);
  const sorted = (scanned) => [...scanned.blocks].sort((x, y) => x.innerStart - y.innerStart);
  const loose = sorted(b).map((block) => normalized.has(block.id));
  const blocks = (scanned, text) => sorted(scanned).map((block, index) => {
    const form = normalForm(text.slice(block.innerStart, block.innerEnd), { trim: block.kind !== "code" && block.kind !== "tex" }).replace(/a\[href=[^\]]*\]/g, "a");
    return loose[index] ? form.replace(/(^|\/)a(?=\/|\|)/gm, "$1").replace(/\/+(?=\|)/gm, "").replace(/^\/+/gm, "") : form;
  });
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
// One change refused, by `reason`: nothing written.
function refused(md, act, reason, label, dialect = {}) {
  const s = studio(md, dialect);
  act(s);
  const out = s.commit();
  assert.ok(out?.written.refused, `${label}: refused`);
  assert.ok(out.written.refused.some((each) => each.reason === reason), `${label}: ${reason} (${JSON.stringify(out.written.refused)})`);
  return s;
}
const at = (s, words, offset) => {
  const host = s.host(words);
  const walker = s.document.createTreeWalker(host, 4);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.parentElement.closest("[data-ge-atom]")) continue;
    if (offset <= node.data.length) {
      const range = s.document.createRange();
      range.setStart(node, offset);
      return { host, range };
    }
    offset -= node.data.length;
  }
  throw new Error(`no offset ${offset} in ${words}`);
};
const split = (s, words, offset) => {
  const { host, range } = at(s, words, offset);
  splitBlock(host, range);
};
const paragraph = (s, words) => {
  const p = newHost(s.document, "paragraph");
  p.textContent = words;
  return p;
};

// ---------- a quote: a box of any blocks ----------
{
  const QUOTE = "> words\n>\n> - one\n> - two\n>\n> ```js\n> code\n> ```\n>\n> ## Head\n>\n> > inner\n\nafter\n";
  const shown = checked(QUOTE);
  assert.match(mainOf(shown.text), /^<blockquote data-block-id="[a-z0-9]{8}">\n<p [^>]*>words<\/p>\n<ul [^>]*>[\s\S]*<div class="doc-code doc-code--notitle"[\s\S]*<h2 [^>]*>Head<\/h2>\n<blockquote [^>]*>\n<p [^>]*>inner<\/p>\n<\/blockquote>\n<\/blockquote>/, "a quote holds its list, code, heading and quote as blocks");
  assert.equal(shown.stats.raw.blockquote, undefined, "no read-only block");
  change(QUOTE, (s) => { s.host("two").textContent = "two and more"; }, QUOTE.replace("> - two", "> - two and more"), "an item in a quote: its words");
  change(QUOTE, (s) => { s.host("code").textContent = "code\nmore"; }, QUOTE.replace("> code\n", "> code\n> more\n"), "code in a quote: a new line under the quote's mark");
  change(QUOTE, (s) => { s.host("Head").textContent = "Heading"; }, QUOTE.replace("## Head", "## Heading"), "a heading in a quote");
  change(QUOTE, (s) => { const li = newHost(s.document, "item"); li.textContent = "three"; s.host("two").closest("li").after(li); }, QUOTE.replace("> - two\n", "> - two\n> - three\n"), "a new item in a quote's list");
  change(QUOTE, (s) => removeUnit(s.unit("one").closest("ul")), QUOTE.replace("> - one\n> - two\n>\n", ""), "a list deleted out of a quote");
  change(QUOTE, (s) => s.unit("words").after(paragraph(s, "new")), QUOTE.replace("> words\n", "> words\n>\n> new\n"), "a paragraph put in a quote");
  change(QUOTE, (s) => { const unit = s.unit("after"); s.unit("words").before(unit); }, QUOTE.replace("> words\n", "> after\n>\n> words\n").replace("\nafter\n", ""), "a paragraph moved into a quote: its lines under the mark");
  change(QUOTE, (s) => { const unit = s.unit("one").closest("ul"); s.unit("after").before(unit); }, QUOTE.replace("> - one\n> - two\n>\n", "").replace("\nafter\n", "\n- one\n- two\n\nafter\n"), "a list moved out of a quote: its marks gone");
  change("> one\n>\n> two\n", (s) => convertBlock(s.host("two"), "bullets"), "> one\n>\n> - two\n", "a paragraph in a quote turned a list, the list in it");
  change("> one\n>\n> two\n", (s) => mergeWithPrevious(s.host("two")), "> onetwo\n", "joined in a quote");
  change("> one two\n", (s) => split(s, "one two", 3), "> one\n>\n> two\n", "split in a quote: a blank line of the mark");
  change(">tight\n>\n>- a\n", (s) => { s.host("a").textContent = "ab"; }, ">tight\n>\n>- ab\n", "a quote's mark as written: >");
}

// ---------- GitHub's alerts and `[!callout]`: Gallery's callout (0.5.2's notes 6.2) ----------
{
  const ALERTS = "> [!NOTE]\n> Useful information.\n> More.\n\n> [!tip]\n>\n> - a\n> - b\n\n> [!WARNING] words\n> after\n\n> [!CAUTION]\n\n- x\n  > [!NOTE]\n  > nested\n";
  const shown = checked(ALERTS);
  const main = mainOf(shown.text);
  assert.match(main, /<div class="doc-callout" data-callout="note" [^>]*>\n<p [^>]*>Useful information\. More\.<\/p>\n<\/div>/, "an alert: the callout of its type, its first line not shown");
  assert.match(main, /<div class="doc-callout" data-callout="tip" [^>]*>\n<ul /, "a small-letter alert, a list in it");
  assert.match(main, /<blockquote data-md-callout="warning" data-block-id="[^"]+"><div class="doc-md-callout-title"><span class="doc-md-callout-label" data-md-default="Warning">words<\/span><\/div>\n<p [^>]*>after<\/p>/, "words after the mark: its title (0.5.5; github.com shows a quote of its words)");
  assert.match(main, /<div class="doc-callout" data-callout="caution" data-block-id="[^"]+">\n<\/div>/, "nothing after it: an empty callout of its type (one emptied on the page reads back so; github.com shows a quote of its words)");
  assert.match(main, /<li [^>]*>x<div class="doc-callout" data-callout="note" /, "in a list: the callout of its type (0.5.5; github.com shows its words)");
  const typed = (s, type) => s.document.querySelector(`main .doc-callout[data-callout="${type}"]`);
  change(ALERTS, (s) => { s.host("Useful").innerHTML = "Very useful information. More."; }, ALERTS.replace("> Useful information.\n> More.", "> Very useful information.\n> More."), "an alert's words: its first line kept");
  change(ALERTS, (s) => typed(s, "note").setAttribute("data-callout", "warning"), ALERTS.replace("[!NOTE]\n> Useful", "[!WARNING]\n> Useful"), "its type: the word alone, in capitals as written");
  change(ALERTS, (s) => typed(s, "tip").setAttribute("data-callout", "important"), ALERTS.replace("[!tip]", "[!important]"), "in small letters as written");
  change(ALERTS, (s) => typed(s, "note").removeAttribute("data-callout"), ALERTS.replace("[!NOTE]\n> Useful", "[!callout]\n> Useful"), "无类型: [!callout], Gallery's word in small letters");
  change(ALERTS, (s) => s.unit("Useful").before(paragraph(s, "First")), ALERTS.replace("> [!NOTE]\n", "> [!NOTE]\n> First\n>\n"), "a paragraph put first: right under its mark");
  change(ALERTS, (s) => { s.unit("Useful").after(paragraph(s, "Other")); removeUnit(s.unit("Useful")); }, ALERTS.replace("> Useful information.\n> More.", "> Other"), "its paragraph gone, another made");
  change(ALERTS, (s) => split(s, "Useful", 7), ALERTS.replace("> Useful information.\n> More.", "> Useful\n>\n> information.\n> More."), "split in an alert");
  change(ALERTS, (s) => { const unit = s.unit("Useful"); s.unit("a").closest("ul").before(unit); }, "> [!NOTE]\n\n> [!tip]\n>\n> Useful information.\n> More.\n>\n> - a\n> - b\n\n> [!WARNING] words\n> after\n\n> [!CAUTION]\n\n- x\n  > [!NOTE]\n  > nested\n", "moved out of one callout into another: the first, left with none, its line alone (a callout holds one: the page keeps it, its empty paragraph waiting)");
  // A new one (the "/" menu's 提示块 on a page of no vault): of no type `[!callout]`; given a type, GitHub's.
  const made = (type) => (s) => {
    const empty = paragraph(s, "");
    s.unit("para").after(empty);
    convertBlock(empty, "callout", { fresh: true });
    const made = [...s.document.querySelectorAll("main .doc-callout")].at(-1);
    if (type) made.setAttribute("data-callout", type);
    made.querySelector("p").textContent = "new note";
  };
  change("para\n", made(null), "para\n\n> [!callout]\n> new note\n", "a new callout: of no type");
  change("para\n", made("note"), "para\n\n> [!NOTE]\n> new note\n", "a new one given a type: GitHub's, in capitals");
  change("> [!tip]\n> a\n\npara\n", made("warning"), "> [!tip]\n> a\n\npara\n\n> [!warning]\n> new note\n", "the word as the document writes its alerts (small letters)");
}

// ---------- `[!callout]`: Gallery's callout of no type, at any depth (0.5.2) ----------
{
  const PLAIN = "> [!callout]\n> 无类型\n\n> [!CALLOUT]\n> 大写\n\n> [!callout] 一行写完\n> 续行\n\n> [!callout]\n\n- x\n\n  > [!callout]\n  > 列表里\n\n> 外层\n>\n> > [!callout]\n> > 引用里\n\n> [!callout]x\n\n> [!callout|red]\n> 不是\n\n> [!callout]-\n> 不是\n";
  const shown = checked(PLAIN);
  const main = mainOf(shown.text);
  assert.match(main, /^<div class="doc-callout" data-block-id="[^"]+">\n<p [^>]*>无类型<\/p>\n<\/div>/, "the callout of no type");
  assert.match(main, /<div class="doc-callout" data-block-id="[^"]+">\n<p [^>]*>大写<\/p>/, "any letters");
  assert.match(main, /<div class="doc-callout" data-block-id="[^"]+">\n<p [^>]*>一行写完 续行<\/p>/, "words after the mark: its first paragraph, from there");
  assert.match(main, /<div class="doc-callout" data-block-id="[^"]+">\n<\/div>/, "an empty one: a callout still");
  assert.match(main, /<li [^>]*>x<div class="doc-callout" [^>]*>\n<p [^>]*>列表里<\/p>/, "in a list");
  assert.match(main, /<blockquote [^>]*>\n<p [^>]*>外层<\/p>\n<div class="doc-callout" [^>]*>\n<p [^>]*>引用里<\/p>/, "in a quote");
  const plainQuotes = [...new JSDOM(shown.text).window.document.querySelectorAll("main > blockquote")].map((node) => node.textContent.trim());
  assert.ok(plainQuotes.includes("[!callout]x"), `[!callout]x: a plain quote (${plainQuotes})`);
  assert.match(main, /<blockquote data-md-callout="callout" data-md-meta="red" [^>]*><div [^>]*><span [^>]*><\/span><\/div>\n<p [^>]*>不是<\/p>/, "metadata in its brackets: one with a title row, as any name (0.5.5)");
  assert.match(main, /<blockquote data-md-callout="callout" data-md-fold="-" data-md-folded [^>]*><div [^>]*><span [^>]*><\/span><\/div>\n<p [^>]*>不是<\/p>/, "a fold sign after them: one that folds (0.5.5)");
  assert.equal((main.match(/class="doc-callout"/g) ?? []).length, 6, "six callouts of no type");
  const callouts = (s) => [...s.document.querySelectorAll("main .doc-callout")];
  change(PLAIN, (s) => { s.host("无类型").textContent = "改过"; }, PLAIN.replace("> 无类型", "> 改过"), "its words");
  change(PLAIN, (s) => callouts(s)[0].setAttribute("data-callout", "warning"), PLAIN.replace("> [!callout]\n> 无类型", "> [!WARNING]\n> 无类型"), "given a type: GitHub's word, in capitals (the file writes no alert)");
  change(PLAIN, (s) => callouts(s)[1].setAttribute("data-callout", "tip"), PLAIN.replace("[!CALLOUT]", "[!TIP]"), "the word as the document writes its alerts");
  change(PLAIN, (s) => callouts(s)[2].setAttribute("data-callout", "note"), PLAIN.replace("> [!callout] 一行写完", "> [!NOTE]\n> 一行写完"), "words on its line given a type: on a line of their own (GitHub reads an alert's line alone)");
  change(PLAIN, (s) => { s.host("一行写完").textContent = "一行改过 续行"; }, PLAIN.replace("一行写完\n> 续行", "一行改过\n> 续行"), "the words on its line");
  change(PLAIN, (s) => callouts(s)[2].before(paragraph(s, "前面")), PLAIN.replace("> 大写\n\n", "> 大写\n\n前面\n\n"), "a block before it");
  change(PLAIN, (s) => callouts(s)[3].append(paragraph(s, "有了")), PLAIN.replace("> [!callout]\n\n- x", "> [!callout]\n> 有了\n\n- x"), "an empty one given a block: under its mark");
  change(PLAIN, (s) => { s.host("列表里").textContent = "列表里改过"; }, PLAIN.replace("  > 列表里", "  > 列表里改过"), "in a list");
  change(PLAIN, (s) => removeUnit(callouts(s)[0]), PLAIN.replace("> [!callout]\n> 无类型\n\n", ""), "deleted: its lines");
  // A plain quote's words that would read as one: escaped (verify).
  change("> 引用\n", (s) => { s.host("引用").textContent = "[!callout] 引用"; }, "> \\[!callout\\] 引用\n", "a plain quote's words `[!callout]`: escaped, never a callout");
  change("> 引用\n", (s) => { s.host("引用").textContent = "[!callout]"; }, "> \\[!callout\\]\n", "alone too");
}

// ---------- Obsidian's callouts ----------
{
  const CALLOUTS = "> [!note]\n> Body.\n\n> [!tip] Custom **title**\n> line one\n> line two\n\n> [!faq]- Folded\n> Hidden.\n\n> [!info] Title only\n\n> quote\n> > [!todo] Nested\n> > inside\n";
  const shown = checked(CALLOUTS, OBSIDIAN);
  const main = mainOf(shown.text);
  assert.match(main, /^<blockquote data-md-callout="note" [^>]*><div class="doc-md-callout-title"><span class="doc-md-callout-label" data-md-default="Note"><\/span><\/div>\n<p [^>]*>Body\.<\/p>/, "a callout: a quote of its type (no disclosure's shell, ob-callout-shell), its title row first, its default title the kit's to show");
  assert.ok(!main.includes("<details") && !main.includes("data-md-fold=\"\""), "no callout a disclosure");
  assert.match(main, /data-md-callout="tip" [^>]*><div class="doc-md-callout-title"><span [^>]*>Custom <strong>title<\/strong><\/span><\/div>\n<p [^>]*>line one<br>line two<\/p>/, "its title, its words after");
  assert.match(main, /data-md-callout="faq" data-md-fold="-" data-md-folded data-block-id/, "`-`: folded on the page (data-md-folded, the page's alone)");
  assert.match(main, /<blockquote data-md-callout="note" data-block-id/, "no fold sign: no fold");
  assert.match(main, /data-md-callout="todo"/, "nested in a quote");
  const plain = mainOf(checked(CALLOUTS).text);
  assert.equal(plain.replace(/<br>/g, " ").replace('<div class="doc-callout" data-callout="note" data-block-id="$1">', ""), main.replace(/<br>/g, " ").replace(/<blockquote data-md-callout="note" data-block-id="([^"]*)"><div class="doc-md-callout-title"><span [^>]*><\/span><\/div>([\s\S]*?)<\/blockquote>/, '<div class="doc-callout" data-callout="note" data-block-id="$1">$2</div>'), "outside a vault (0.5.5): the same markup, but for GitHub's alert, one of its five types alone on its line");
  change(CALLOUTS, (s) => { s.host("Custom").innerHTML = "Custom <strong>heading</strong>"; }, CALLOUTS.replace("Custom **title**", "Custom **heading**"), "a callout's title: its words", OBSIDIAN);
  change(CALLOUTS, (s) => { s.document.querySelector('[data-md-callout="note"] .doc-md-callout-label').textContent = "Named"; }, CALLOUTS.replace("> [!note]\n", "> [!note] Named\n"), "a title given to one of none: after a space", OBSIDIAN);
  change(CALLOUTS, (s) => { s.host("Folded").textContent = ""; }, CALLOUTS.replace("> [!faq]- Folded", "> [!faq]-"), "a title emptied", OBSIDIAN);
  change(CALLOUTS, (s) => s.document.querySelector('[data-md-callout="faq"]').setAttribute("data-md-callout", "warning"), CALLOUTS.replace("[!faq]-", "[!warning]-"), "its type: the word, its fold sign kept", OBSIDIAN);
  change(CALLOUTS, (s) => { s.host("Hidden.").textContent = "Shown."; }, CALLOUTS.replace("Hidden.", "Shown."), "words in a folded one", OBSIDIAN);
  change(CALLOUTS, (s) => s.document.querySelector('[data-md-callout="info"]').append(paragraph(s, "Body now")), CALLOUTS.replace("> [!info] Title only\n", "> [!info] Title only\n> Body now\n"), "a title-only callout given a body: under its title line", OBSIDIAN);
  change(CALLOUTS, (s) => { s.host("inside").textContent = "within"; }, CALLOUTS.replace("> > inside", "> > within"), "a nested callout's words", OBSIDIAN);
  // Folding (the kit's button: data-md-folded on the callout or off) is the page's alone: nothing to commit, and with a word
  // changed in the same save only the word written, `-` kept (Obsidian's C33).
  {
    const s = studio(CALLOUTS, OBSIDIAN);
    s.document.querySelector('[data-md-callout="faq"]').removeAttribute("data-md-folded");
    s.document.querySelector('[data-md-callout="tip"]').setAttribute("data-md-folded", "");
    assert.equal(s.commit(), null, "folded and unfolded: nothing to commit");
  }
  change(CALLOUTS, (s) => { s.document.querySelector('[data-md-callout="faq"]').removeAttribute("data-md-folded"); s.host("Hidden.").textContent = "Seen."; }, CALLOUTS.replace("Hidden.", "Seen."), "opened and edited: its words alone, its `-` kept", OBSIDIAN);
  assert.ok(!mainOf(checked("> [!tip]+ Open\n> b\n", OBSIDIAN).text).includes("data-md-folded"), "`+`: open on the page");
  // A new callout (the "/" menu's 提示块 in a vault): its type, its words.
  change("para\n", (s) => {
    const empty = paragraph(s, "");
    s.unit("para").after(empty);
    convertBlock(empty, "obsidianCallout", { fresh: true });
    s.document.querySelector("[data-md-callout] > p").textContent = "new callout";
  }, "para\n\n> [!note]\n> new callout\n", "a new callout", OBSIDIAN);
}

// ---------- how a callout is told, its default title, its metadata (ob-callout, 2026-12-16) ----------
// As Obsidian 1.14 reads one (docs/folders.md "Callouts"): something in its brackets, trimmed (`[! bad]` bad, `[! ]` the
// empty type, `[!]` none), spaces inside it a `-` (`[!My Type]` my-type), a space or the line's end after them and the fold
// sign (`[!tip]Title` a plain quote); the type the words before a `|`, what follows it its metadata (data-md-meta) kept
// byte for byte; its default title its type, each `-` a space, small letters, a capital first; its first line no line of
// its blocks (a `---` under it a rule, a `===` a paragraph); none of it outside a vault.
{
  const DOC = (text) => new JSDOM(checked(text, OBSIDIAN).text).window.document;
  // A callout's blocks: what it holds after its title row.
  const bodyOf = (node) => [...node.children].filter((child) => !child.classList.contains("doc-md-callout-title"));
  const head = (text) => {
    const node = DOC(text).querySelector("main > blockquote");
    const label = node.querySelector(":scope > .doc-md-callout-title > .doc-md-callout-label");
    return !node.hasAttribute("data-md-callout") ? ["quote", node.textContent.trim()] : ["callout", node.getAttribute("data-md-callout"), node.getAttribute("data-md-meta"), label.getAttribute("data-md-default"), label.textContent];
  };
  assert.deepEqual(head("> [!tip]Title\n"), ["quote", "[!tip]Title"], "C2: no space after the brackets: a plain quote");
  assert.deepEqual(head("> [!tip]-Title\n"), ["quote", "[!tip]-Title"], "nor after the fold sign");
  assert.deepEqual(head("> [! bad] x\n"), ["callout", "bad", null, "Bad", "x"], "C3: the type trimmed");
  assert.deepEqual(head("> [! ]\n> b\n"), ["callout", "", null, "", ""], "C4: brackets of spaces, the empty type: no default title");
  assert.deepEqual(head("> [!   ]\n"), ["callout", "", null, "", ""], "C4: and of more spaces");
  assert.deepEqual(head("> [!]\n"), ["quote", "[!]"], "C5: empty brackets: none");
  assert.deepEqual(head("> [!note|wide]\n> b\n"), ["callout", "note", "wide", "Note", ""], "C9: the type before the |, the metadata after it");
  assert.deepEqual(head("> [!warning|wide] W\n"), ["callout", "warning", "wide", "Warning", "W"], "C9: a warning of metadata is a warning (its colors)");
  assert.deepEqual(head("> [!note|]\n"), ["callout", "note", "", "Note", ""], "an empty metadata is one");
  assert.deepEqual(head("> [!My Type]\n> b\n"), ["callout", "my-type", null, "My type", ""], "C36: spaces inside the type a -");
  for (const [text, named] of [["[!bad-type-two]", "Bad type two"], ["[!NOTE-X]", "Note x"], ["[!bad_type]", "Bad_type"], ["[!faq]", "Faq"], ["[!summary]", "Summary"]]) {
    assert.equal(head(`> ${text}\n`)[3], named, `C10: ${text}'s default title`);
  }
  // C37: a rule or `===` under the head line (a setext heading of it to Markdown).
  let doc = DOC("> [!note] T\n> ---\n");
  assert.equal(doc.querySelector("main > blockquote .doc-md-callout-label").textContent, "T", "C37: `---` under it: its title");
  assert.deepEqual(bodyOf(doc.querySelector("main > blockquote")).map((node) => node.localName), ["hr"], "a rule its first block");
  doc = DOC("> [!note] T\n> ===\n");
  assert.deepEqual(bodyOf(doc.querySelector("main > blockquote")).map((node) => [node.localName, node.textContent]), [["p", "==="]], "`===` under it: a paragraph of it");
  const tall = checked("> [!note] T\n> text\n> ---\n", OBSIDIAN);
  assert.deepEqual(bodyOf(new JSDOM(tall.text).window.document.querySelector("main > blockquote")).map((node) => [node.localName, node.textContent]), [["h2", "text"]], "more lines: a heading of them");
  assert.deepEqual(tall.headings.map((each) => [each.depth, each.text]), [[2, "text"]], "the outline: that heading, not the head line");
  assert.deepEqual(checked("> [!note] T\n> ---\n", OBSIDIAN).headings, [], "the outline: no heading of the head line");
  checked("> [!note] T\r\n>    ---  \r\n> more\r\n", OBSIDIAN, "CRLF, an indented underline");
  checked("- x\n  > [!note] T\n  > ===\n", OBSIDIAN, "in a list");
  // C38: quotes in the type or the metadata: no attribute of their own.
  for (const text of ['> [!a"onclick="y] title\n', '> [!note|"onclick="y] title\n']) {
    const node = DOC(text).querySelector("main > blockquote[data-md-callout]");
    assert.ok(node && ![...DOC(text).querySelectorAll("*")].some((each) => each.hasAttribute("onclick") || each.hasAttribute('y"')), `C38 ${text.trim()}: no attribute made`);
    assert.ok(checked(text, OBSIDIAN).text.includes("&quot;onclick=&quot;y"), `C38 ${text.trim()}: the quotes escaped`);
  }
  assert.equal(DOC('> [!note|"onclick="y] title\n').querySelector("main > blockquote[data-md-callout]").getAttribute("data-md-meta"), '"onclick="y', "its metadata as written");
  // Outside a vault: GitHub's alert, and what a type's name alone in the brackets makes a callout with a title (0.5.5: md-forms); the
  // rest as before ob-callout, byte for byte.
  const SAMPLE = "> [!NOTE]\n> GitHub.\n\n> [!tip]Title\n\n> [! bad] x\n\n> [!note|wide]\n> b\n\n> [!My Type]\n> b\n\n> [!note] T\n> ---\n\n> [!note] T\n> ===\n";
  assert.equal(mainOf(checked(SAMPLE).text), `<div class="doc-callout" data-callout="note" data-block-id="hqcmvcle">
<p data-block-id="h37krx2w">GitHub.</p>
</div>
<blockquote data-block-id="ewj7i6f2">
<p data-block-id="ladihqix">[!tip]Title</p>
</blockquote>
<blockquote data-block-id="fir6eyae">
<p data-block-id="w0egnjns">[! bad] x</p>
</blockquote>
<blockquote data-md-callout="note" data-md-meta="wide" data-block-id="ritobupd"><div class="doc-md-callout-title"><span class="doc-md-callout-label" data-md-default="Note"></span></div>
<p data-block-id="hpp2zcj6">b</p>
</blockquote>
<blockquote data-block-id="ixvvufyx">
<p data-block-id="yyvuuyno">[!My Type] b</p>
</blockquote>
<blockquote data-md-callout="note" data-block-id="f0iy6ddl"><div class="doc-md-callout-title"><span class="doc-md-callout-label" data-md-default="Note">T</span></div>
<hr data-block-id="d91j0e7j">
</blockquote>
<blockquote data-md-callout="note" data-block-id="b42lgvv1"><div class="doc-md-callout-title"><span class="doc-md-callout-label" data-md-default="Note">T</span></div>
<p data-block-id="wemupnpi">===</p>
</blockquote>`, "outside a vault: GitHub's alert, one of a type's name alone in its brackets with its title row, the rest plain quotes");

  // Written back: the type's word alone (the spaces around it, the metadata, the fold sign and the case as written).
  const box = (s) => s.document.querySelector("main blockquote[data-md-callout]");
  const retype = (type) => (s) => box(s).setAttribute("data-md-callout", type);
  change("> [!note|wide]\n> b\n", retype("tip"), "> [!tip|wide]\n> b\n", "C9: retyped, its metadata kept", OBSIDIAN);
  change("> [!NOTE|Wide]- T\n> b\n", retype("warning"), "> [!WARNING|Wide]- T\n> b\n", "its case, its metadata's, its fold sign", OBSIDIAN);
  change("> [! bad] x\n", retype("tip"), "> [! tip] x\n", "C3: the spaces in its brackets kept", OBSIDIAN);
  change("> [! ]\n> b\n", retype("tip"), "> [!tip]\n> b\n", "C4: the empty type given one", OBSIDIAN);
  change("> [!My Type]\n> b\n", retype("tip"), "> [!tip]\n> b\n", "C36: the words of its type, the one word", OBSIDIAN);
  change("> [!note|wide] T\n> b\n", (s) => { s.host("T").textContent = "Title"; }, "> [!note|wide] Title\n> b\n", "its title, its metadata kept", OBSIDIAN);
  change("> [!note|wide]\n> b\n", (s) => retypeQuote(box(s), {}), "> b\n", "无类型: its line taken out, its metadata with it", OBSIDIAN);
  change("para\n", (s) => {
    const empty = paragraph(s, "");
    s.unit("para").after(empty);
    convertBlock(empty, "obsidianCallout", { fresh: true });
    box(s).setAttribute("data-md-meta", "wide");
    s.document.querySelector("[data-md-callout] > p").textContent = "body";
  }, "para\n\n> [!note|wide]\n> body\n", "written anew: its metadata in its brackets", OBSIDIAN);
  // C37's: the head line and the one under it byte for byte.
  change("> [!note] T\n> ---\n", (s) => { s.host("T").textContent = "Title"; }, "> [!note] Title\n> ---\n", "C37: its title over its rule", OBSIDIAN);
  change("> [!note] T\n> ---\n", retype("tip"), "> [!tip] T\n> ---\n", "C37: its type", OBSIDIAN);
  change("> [!note] T\n> ===\n", (s) => { s.host("T").textContent = "U"; }, "> [!note] U\n> ===\n", "C37: its title over its ===", OBSIDIAN);
  change("> [!note] T\n> ===\n", (s) => { s.host("===").textContent = "=== x"; }, "> [!note] T\n> === x\n", "C37: the words of its ===", OBSIDIAN);
  change("> [!note] T\n> text\n> ---\n", (s) => { s.host("text").textContent = "texts"; }, "> [!note] T\n> texts\n> ---\n", "C37: its heading's words", OBSIDIAN);
  change("> [!note] T\n> ---\n", (s) => box(s).querySelector("hr").remove(), "> [!note] T\n", "C37: its rule taken away", OBSIDIAN);
  change("> [!note] T\n> ---\n", (s) => box(s).querySelector("hr").before(paragraph(s, "new")), "> [!note] T\n> new\n>\n> ---\n", "C37: a paragraph before its rule: a blank line of the mark between (no heading of it)", OBSIDIAN);

  // The review's (2026-12-17). The empty type written anew: a space in its brackets (`[!]` is none), read back so.
  const fresh = (act) => (s) => {
    const empty = paragraph(s, "");
    s.unit("para").after(empty);
    convertBlock(empty, "obsidianCallout", { fresh: true });
    act(s);
    s.document.querySelector("[data-md-callout] > p").textContent = "body";
  };
  let s = change("para\n", fresh(retype("")), "para\n\n> [! ]\n> body\n", "the empty type written anew: [! ]", OBSIDIAN);
  assert.deepEqual(head(s.md), ["callout", "", null, "", ""], "read back: the empty type");
  change("para\n", fresh((s) => { retype("")(s); box(s).setAttribute("data-md-meta", "wide"); }), "para\n\n> [!|wide]\n> body\n", "the empty type and metadata: no space beside the |", OBSIDIAN);
  change("para\n\n> [! ]\n> body\n", (s) => { s.host("body").textContent = "body2"; s.unit("para").before(box(s)); }, "> [! ]\n> body2\n\npara\n", "the empty type moved and edited (written anew)", OBSIDIAN);
  // A paragraph right under the `===` (`--`) line: one paragraph with it, as Obsidian reads `===` / `more`; its lines edited,
  // a block put after it, moved in after it, written as one paragraph's lines.
  doc = DOC("> [!note] T\n> ===\n> more\n");
  assert.deepEqual(bodyOf(doc.querySelector("main > blockquote")).map((node) => [node.localName, node.innerHTML]), [["p", "===<br>more"]], "`===` and the line under it: one paragraph");
  checked("> [!note] T\n> ===\n> *more* x\n", OBSIDIAN, "the line under it formatted first");
  checked("> [!note] T\r\n> ===  \r\n> more\r\n> again\r\n", OBSIDIAN, "CRLF, spaces after the marks, two lines under it");
  change("> [!note] T\n> ===\n> more\n", (s) => { s.host("===").innerHTML = "=== x<br>more"; }, "> [!note] T\n> === x\n> more\n", "the `===` line edited, the one under it kept", OBSIDIAN);
  change("> [!note] T\n> ===\n> more\n", (s) => { s.host("===").innerHTML = "===<br>more2"; }, "> [!note] T\n> ===\n> more2\n", "the line under it edited", OBSIDIAN);
  change("> [!note] T\n> --\n> more\n", (s) => { s.host("--").innerHTML = "-- x<br>more"; }, "> [!note] T\n> -- x\n> more\n", "`--` so", OBSIDIAN);
  change("> [!note] T\n> ===\n> more\n", (s) => s.unit("===").after(paragraph(s, "new")), "> [!note] T\n> ===\n> more\n>\n> new\n", "a paragraph put after it: after its last line", OBSIDIAN);
  change("> [!note] T\n> ===\n> more\n\nafter\n", (s) => s.unit("===").after(s.unit("after")), "> [!note] T\n> ===\n> more\n>\n> after\n", "a paragraph moved in after it", OBSIDIAN);
  change("- x\n  > [!note] T\n  > ===\n  > more\n", (s) => { box(s).querySelector(":scope > p").innerHTML = "=== y<br>more"; }, "- x\n  > [!note] T\n  > === y\n  > more\n", "in a list", OBSIDIAN);
  // Tabs before the underline (`>\t---`): Markdown's indentation of it, a rule as with spaces.
  for (const [text, kids] of [["> [!note] T\n>\t---\n", [["hr", ""]]], ["> [!note] T\n> \t---\n", [["hr", ""]]], ["> [!note] T\n>\t===\n", [["p", "==="]]], ["> [!note] T\n>  \t---\n> more\n", [["hr", ""], ["p", "more"]]]]) {
    checked(text, OBSIDIAN, JSON.stringify(text));
    assert.deepEqual(bodyOf(DOC(text).querySelector("main > blockquote")).map((node) => [node.localName, node.textContent]), kids, `${JSON.stringify(text)}: past its tab`);
  }
  change("> [!note] T\n>\t---\n", (s) => { s.host("T").textContent = "U"; }, "> [!note] U\n>\t---\n", "a title over a tab's rule", OBSIDIAN);
  change("> [!note] T\n>\t===\n", (s) => { s.host("===").textContent = "=== x"; }, "> [!note] T\n>\t=== x\n", "a tab's `===` edited, the tab kept", OBSIDIAN);
  // A lone `-` under it: an empty item, as the first line of a document reads; a `-` typed as the first words escaped.
  doc = DOC("> [!note] T\n> -\n");
  assert.deepEqual(bodyOf(doc.querySelector("main > blockquote")).map((node) => node.outerHTML.replace(/ data-block-id="[^"]*"/g, "").replace(/\s+/g, "")), ["<ul><li></li></ul>"], "a lone `-`: an empty item");
  change("> [!note] T\n> -\n", (s) => s.document.querySelector("main li").append(s.document.createTextNode("x")), "> [!note] T\n> - x\n", "typed in the item", OBSIDIAN);
  change("> [!note] T\n> body\n", (s) => { s.host("body").textContent = "-"; }, "> [!note] T\n> \\-\n", "a `-` typed as the first words: escaped (no item of it)", OBSIDIAN);
  // A `[` in the brackets: no callout (Obsidian 1.14.4).
  assert.deepEqual(head("> [![x] y\n> b\n"), ["quote", "[![x] yb"], "a [ in the brackets: a plain quote");
}

// ---------- a callout with a title outside a vault (md-forms, 0.5.5) ----------
// What Agents write in a README and GitHub shows as words: a title after GitHub's type, a fold sign, any other type (a Chinese one
// too), in a list or a quote. Read as a vault reads one, written back where it was changed, and every change of it undone gives the
// file's own bytes back.
{
  const headOf = (text) => {
    const main = new JSDOM(checked(text).text).window.document.querySelector("main");
    const node = main.querySelector("blockquote, .doc-callout, .doc-panel");
    if (!node) return null;
    if (node.localName === "div") return [node.className, node.getAttribute("data-callout"), node.textContent.trim()];
    if (!node.hasAttribute("data-md-callout")) return ["quote", node.textContent.trim()];
    const label = node.querySelector(":scope > .doc-md-callout-title > .doc-md-callout-label");
    return ["titled", node.getAttribute("data-md-callout"), node.getAttribute("data-md-fold"), label.innerHTML, label.getAttribute("data-md-default"), [...node.children].slice(1).map((child) => child.textContent.trim()).join("|")];
  };
  // Each opening, and what it is.
  for (const [text, is] of [
    ["> [!NOTE]\n> 正文\n", ["doc-callout", "note", "正文"]],
    ["> [!NOTE]  \n> 正文\n", ["doc-callout", "note", "正文"]],
    ["> [!NOTE]\t\n> 正文\n", ["doc-callout", "note", "正文"]],
    ["> [!NOTE] \n> 正文\n", ["titled", "note", null, "", "Note", "正文"]],
    ["> [!NOTE]-\n> 正文\n", ["titled", "note", "-", "", "Note", "正文"]],
    ["> [!WARNING] 小心**这个**\n> 正文\n>\n> 第二段\n", ["titled", "warning", null, "小心<strong>这个</strong>", "Warning", "正文|第二段"]],
    ["> [!info]- 标题\n> 正文\n", ["titled", "info", "-", "标题", "Info", "正文"]],
    ["> [!tip]+ 标题\n> 正文\n", ["titled", "tip", "+", "标题", "Tip", "正文"]],
    ["> [!info]- 标题\n", ["titled", "info", "-", "标题", "Info", ""]],
    ["> [!success]\n> 正文\n", ["titled", "success", null, "", "Success", "正文"]],
    ["> [!注意]\n> 正文\n", ["titled", "注意", null, "", "注意", "正文"]],
    ["> [!注意]- 看这里\n> 正文\n", ["titled", "注意", "-", "看这里", "注意", "正文"]],
    ["> [!my-type_2] x\n", ["titled", "my-type_2", null, "x", "My type_2", ""]],
    ["> [!note|wide] 标题\n> 正文\n", ["titled", "note", null, "标题", "Note", "正文"]],
    ["> [!highlight]- 标题\n> 正文\n", ["titled", "highlight", "-", "标题", "Highlight", "正文"]],
    ["> [!callout]- 标题\n> 正文\n", ["titled", "callout", "-", "标题", "Callout", "正文"]],
    ["> [!NOTE]\n> ---\n> 正文\n", ["doc-callout", "note", "正文"]],
    ["> [!info] 标题\n> ---\n> 正文\n", ["titled", "info", null, "标题", "Info", "|正文"]],
    ["> [!NOTE]\n>\n> 隔一行\n", ["doc-callout", "note", "隔一行"]],
    // Words that are none: DocFX's and Learn's, an escaped one, a picture's, no space after the brackets, a definition.
    ['> [!div class="nextstepaction"]\n> 下一步\n', ["quote", '[!div class="nextstepaction"] 下一步']],
    ["> [!VIDEO https://a.b/c]\n", ["quote", "[!VIDEO https://a.b/c]"]],
    ["> [!INCLUDE [说明](b.md)]\n", ["quote", "[!INCLUDE 说明]"]],
    ["> [!code-csharp[Main](a.cs)]\n", ["quote", "[!code-csharpMain]"]],
    ["> \\[!NOTE] 甲\n", ["quote", "[!NOTE] 甲"]],
    ["> \\[!info\\] 甲\n", ["quote", "[!info] 甲"]],
    ["> [![图](a.png)](b) 甲\n", ["quote", "甲"]],
    ["> [!NOTE]甲\n", ["quote", "[!NOTE]甲"]],
    ["> [!NOTE]-甲\n", ["quote", "[!NOTE]-甲"]],
    ["> [!1a] 甲\n", ["quote", "[!1a] 甲"]],
    ["> [! note] 甲\n", ["quote", "[! note] 甲"]],
    ["> [!my type] 甲\n", ["quote", "[!my type] 甲"]],
    ["> [!note] **粗\n> 体** 甲\n", ["quote", "[!note] 粗 体 甲"]],
    ["> 甲\n> [!NOTE] 乙\n", ["quote", "甲 [!NOTE] 乙"]],
    ["[!NOTE] 甲\n", null],
  ]) assert.deepEqual(headOf(text), is, JSON.stringify(text));
  // In a list, a quote, a disclosure, a footnote and one in another; CRLF, a BOM, spaces before the `>`, a lazy line.
  const DEEP = "- 甲\n\n  > [!info]- 列表里\n  > 正文\n\n> 外层\n>\n> > [!TIP] 引用里\n> > 正文\n> >\n> > > [!注意]\n> > > 三层\n\n<details>\n<summary>折叠</summary>\n\n> [!WARNING] 折叠里\n> 正文\n\n</details>\n\n字[^1]\n\n[^1]: 脚注\n\n    > [!note] 脚注里\n    > 正文\n";
  const deep = new JSDOM(checked(DEEP).text).window.document;
  assert.deepEqual([...deep.querySelectorAll("[data-md-callout]")].map((node) => [node.getAttribute("data-md-callout"), node.querySelector(".doc-md-callout-label").textContent, node.parentElement.closest("li, blockquote, details, .doc-md-footnote")?.className || node.parentElement.closest("li, blockquote, details").localName]),
    [["info", "列表里", "li"], ["tip", "引用里", "blockquote"], ["注意", "", "blockquote"], ["warning", "折叠里", "doc-details"], ["note", "脚注里", "doc-md-footnote"]], "at any depth");
  for (const text of ["\ufeff> [!info]- 标题\r\n> 正文\r\n> 第二行\r\n", "   >  [!info] 标题\n  >正文\n续行\n", ">[!tip]+   标题  \n>正文", "> [!info] [链接](a.md) `码` $x$ ![图](a.png)\n> 正文\n"]) checked(text, {}, JSON.stringify(text));

  // One change through the page, its bytes, and its undo (the view before it put back, the blocks taken out known): the file's own.
  // (A callout's default title, data-md-default, is its type's, which no commit sends: the one the new file has.)
  const DEFAULT = /(<blockquote data-md-callout="[^"]*"[^>]* data-block-id="([^"]*)"><div class="doc-md-callout-title"><span class="doc-md-callout-label" data-md-default=")([^"]*)/g;
  const both = (md, act, expected, label = expected) => {
    const shown = view(md, options());
    const s = change(md, act, expected, label);
    const defaults = new Map([...s.view.text.matchAll(DEFAULT)].map((match) => [match[2], match[3]]));
    const undone = put(s.md, s.view, shown.text.replace(DEFAULT, (whole, head, id, own) => head + (defaults.get(id) ?? own)), { removed: s.removed });
    assert.ok(!undone.refused, `${label}: undone (${JSON.stringify(undone.refused)})`);
    assert.equal(undone.file, md, `${label}: undone, the file as it was`);
    return s;
  };
  const box = (s, n = 0) => s.document.querySelectorAll("main blockquote[data-md-callout]")[n];
  const label = (s, n = 0) => box(s, n).querySelector(".doc-md-callout-label");
  const retype = (type) => (s) => box(s).setAttribute("data-md-callout", type);
  const T = "前\n\n> [!WARNING] 小心\n> 正文\n>\n> - 项\n\n后\n";
  both(T, (s) => { label(s).textContent = "很小心"; }, T.replace("小心", "很小心"), "a title's words");
  both(T, (s) => { label(s).innerHTML = "小<strong>心</strong>"; }, T.replace("小心", "小**心**"), "a format in a title");
  both(T, (s) => { s.host("正文").textContent = "改过"; }, T.replace("正文", "改过"), "its words under the title");
  both(T, (s) => split(s, "正文", 1), T.replace("> 正文", "> 正\n>\n> 文"), "its first paragraph split");
  both(T, (s) => box(s).querySelector("p").before(paragraph(s, "先")), T.replace("> 正文", "> 先\n>\n> 正文"), "a paragraph put first: under the title's line");
  both(T, retype("tip"), T.replace("[!WARNING]", "[!TIP]"), "its type, in the letters the file writes it in");
  both(T, retype("info"), T.replace("[!WARNING]", "[!INFO]"), "one GitHub has not");
  both("> [!注意]- 看\n> 正文\n", retype("warning"), "> [!warning]- 看\n> 正文\n", "a Chinese one given one of the menu's, its fold sign and title kept");
  both(T, (s) => removeUnit(box(s)), "前\n\n后\n", "deleted");
  both(T, (s) => removeUnit(s.unit("正文")), T.replace("> 正文\n>\n", ""), "its first block deleted");
  both(T, (s) => s.unit("前").before(box(s)), "> [!WARNING] 小心\n> 正文\n>\n> - 项\n\n前\n\n后\n", "moved up");
  both(T, (s) => box(s).append(s.unit("后")), T.replace("\n\n后\n", "\n>\n> 后\n"), "a paragraph moved into it");
  both(T, (s) => s.unit("项").closest("ul").after(paragraph(s, "新")), T.replace("- 项\n", "- 项\n>\n> 新\n"), "one put after its list");
  both("- 甲\n\n  > [!info]- 列表里\n  > 正文\n", (s) => { label(s).textContent = "改"; }, "- 甲\n\n  > [!info]- 改\n  > 正文\n", "in a list: its title");
  both("- 甲\n\n  > [!info]- 列表里\n  > 正文\n\n后\n", (s) => s.unit("后").after(box(s)), "- 甲\n\n后\n\n> [!info]- 列表里\n> 正文\n", "moved out of a list");
  both("- 甲\n\n> [!Info]-  怪\\_写法__粗__ \n> 正文\n", (s) => s.unit("甲").append(box(s)), "- 甲\n\n  > [!Info]-  怪\\_写法__粗__ \n  > 正文\n", "moved into one: its lines as they were");
  both("> 外\n>\n> > [!tip] 里\n> > 正文\n", (s) => { label(s).textContent = "里面"; s.host("正文").textContent = "字"; }, "> 外\n>\n> > [!tip] 里面\n> > 字\n", "in a quote: its title and words");

  // All it holds deleted at once and put back: the blank line of the mark over it and each line's own `>` too.
  for (const [md, left, words] of [
    ["> [!info] 题\n>\n> 正文\n", "> [!info] 题\n", ["正文"]],
    ["> [!info] 题\r\n>正文\r\n", "> [!info] 题\r\n", ["正文"]],
    ["> [!info]- 题\n>\n>\n> 正文\n>\n>第二段\n\n后\n", null, ["正文", "第二段"]],
    ["- 甲\n\n  > [!tip] 题\n  >\n  > 正文\n", "- 甲\n\n  > [!tip] 题\n", ["正文"]],
    ["> [!info]- 题\n>\n> 正文\n懒续行\n", "> [!info]- 题\n", ["正文 懒续行"]],
  ]) both(md, (s) => { for (const word of words) removeUnit([...s.document.querySelectorAll("main p")].find((node) => node.textContent.replace(/\s+/g, " ").trim() === word)); }, left ?? "> [!info]- 题\n>\n\n后\n", `${JSON.stringify(md)}: emptied`);

  // A title emptied and one given: one of GitHub's five keeps a space after its brackets, which keeps its title row (nothing after
  // them is GitHub's alert, a callout of none); any other nothing. Read back the same, typed in again, undone byte for byte.
  for (const [line, emptied] of [
    ["[!WARNING] 小心", "[!WARNING] "], ["[!note]   标题  ", "[!note] "], ["[!TIP] *a* __b__", "[!TIP] "], ["[!NOTE]- 标题", "[!NOTE]-"], ["[!note|wide] 标题", "[!note|wide]"],
    ["[!info] 标题", "[!info]"], ["[!success]+ 标题", "[!success]+"], ["[!注意] 看", "[!注意]"], ["[!callout]- 标题", "[!callout]-"],
  ]) {
    const [md, gone] = [`> ${line}\n> 正文\n`, `> ${emptied}\n> 正文\n`];
    const s = both(md, (s) => { label(s).textContent = ""; }, gone, `${line}: its title emptied`);
    label(s).textContent = "新的";
    const out = s.commit();
    assert.ok(!out.written.refused, `${line}: typed in again`);
    assert.equal(s.md, `> ${emptied.trimEnd()} 新的\n> 正文\n`, `${line}: a title typed after it`);
    // The same with nothing under it.
    both(`> ${line}\n`, (s) => { label(s).textContent = ""; }, `> ${emptied}\n`, `${line} alone: its title emptied`);
  }
  // Its type changed while it has no title: the space comes and goes with GitHub's five.
  both("> [!info]\n> 正文\n", retype("note"), "> [!note] \n> 正文\n", "no title, a type of GitHub's: the space that keeps its row");
  both("> [!note] \n> 正文\n", retype("info"), "> [!info]\n> 正文\n", "and off again");
  both("> [!note] \n> 正文\n", retype("tip"), "> [!tip] \n> 正文\n", "from one of GitHub's to another");
  both("> [!info]-\n> 正文\n", retype("note"), "> [!note]-\n> 正文\n", "with a fold sign none is needed");
  both("> [!info] 标题\n> 正文\n", (s) => { retype("note")(s); label(s).textContent = ""; }, "> [!note] \n> 正文\n", "retyped and emptied at once");
  both("> [!info]\n> 正文\n", (s) => { retype("note")(s); label(s).textContent = "标题"; }, "> [!note] 标题\n> 正文\n", "retyped and given a title at once");
  both("> [!note] \n> 正文\n", (s) => { retype("info")(s); label(s).textContent = "标题"; }, "> [!info] 标题\n> 正文\n", "the other way");
  // A callout GitHub draws keeps its own reading: its title row comes of the file alone.
  both("> [!NOTE]\n> 正文\n", (s) => { s.host("正文").textContent = "改"; }, "> [!NOTE]\n> 改\n", "GitHub's alert: no space put in");

  // Turned into a quote (转换为): the title its first paragraph; and back by the undo.
  both(T, (s) => retypeQuote(box(s), {}), T.replace("> [!WARNING] 小心\n", "> 小心\n>\n"), "turned into a quote");
  both("> [!Info]-\n> 正文\n", (s) => retypeQuote(box(s), {}), "> 正文\n", "one of no title: its line taken out");
  both("> [!Note] \n> 正文\n", (s) => retypeQuote(box(s), {}), "> 正文\n", "one of no title, no fold sign");
  both("> [!Info]\n> 正文\n", (s) => retypeQuote(box(s), {}), "> 正文\n", "of a type not GitHub's");

  // What is typed into a plain quote stays the words it is.
  both("> 引用\n", (s) => { s.host("引用").textContent = "[!info] 引用"; }, "> \\[!info\\] 引用\n", "a quote's words `[!info]`: escaped");
  both("> 引用\n", (s) => { s.host("引用").textContent = "[!注意]"; }, "> \\[!注意\\]\n", "`[!注意]` alone");
  both("> 一\n>\n> [!tip]- 二\n", (s) => removeUnit(s.unit("一")), "> \\[!tip]- 二\n", "a second paragraph `[!tip]- 二` left the first: still words");
  both("> 一\n>\n> [!NOTE]\n> 二\n", (s) => removeUnit(s.unit("一")), "> \\[!NOTE]\n> 二\n", "GitHub's so");
  both("> 一\n>\n> [!div x] 二\n", (s) => removeUnit(s.unit("一")), "> [!div x] 二\n", "words that open none: as they are");
  both("> 一\n>\n> [!tip]- 二\n", (s) => { removeUnit(s.unit("一")); s.host("二").textContent = "[!tip]- 二三"; }, "> \\[!tip]- 二三\n", "left the first and edited at once");
  both("> 一\n>\n> [!tip]- 二\n\n后\n", (s) => s.unit("后").after(s.unit("一")), "> \\[!tip]- 二\n\n后\n\n一\n", "left the first by the first moved out");
  both("[!info] 甲\n\n> 乙\n", (s) => s.unit("乙").before(s.unit("甲")), "> \\[!info] 甲\n>\n> 乙\n", "a paragraph of those words moved into a quote, first");
  both("甲\n\n[!info] 乙\n", (s) => mergeWithPrevious(s.host("乙")), "甲[!info] 乙\n", "joined to the one before it");
  both("> 甲[!info] 乙\n", (s) => split(s, "甲", 1), "> 甲\n>\n> [!info] 乙\n", "split off in a quote: no first paragraph, no callout");
  both("> \\[!NOTE] 甲\n", (s) => { s.host("甲").textContent = "[!NOTE] 甲乙"; }, "> \\[!NOTE] 甲乙\n", "an escaped one edited: its backslash kept");
  // A paragraph `[!info] 甲` put in a quote made of it.
  both("[!info] 甲\n", (s) => convertBlock(s.host("甲"), "quote"), "> \\[!info] 甲\n", "a paragraph of those words made a quote");
}

// ---------- a quote turned into a callout and back (转换为; in a vault a quote and Obsidian's callout, md-page-top) ----------
// The quote made again as the other kind holding the very blocks it held (convert.mjs; in a vault quote/page.mjs retypeQuote,
// what the grid of 转换为 does between them); written as its `[!type]` line put in or taken out, every other line byte for byte
// as it was (put.mjs rewraps), however the quote is written; where that cannot be (a quote opening on an item's marker line),
// written anew as a moved block is. A quote has no type of its own since 0.5.2 (its block menu no 类型).
{
  const QUOTE = "Before.\n\n> 这是一个普通的引用块。\n> 第二行。\n>\n> - a\n\nAfter.\n";
  const quoteOf = (s) => s.document.querySelector("main blockquote");
  const calloutOf = (s) => s.document.querySelector("main .doc-callout");
  // A page of no vault: Gallery's callout (`[!callout]`), and a highlight block.
  let s = change(QUOTE, (s) => convertContainer(quoteOf(s), "callout"), QUOTE.replace("> 这是", "> [!callout]\n> 这是"), "a quote turned into a callout: its [!callout] line alone");
  change(s.md, (s) => convertContainer(calloutOf(s), "quote"), QUOTE, "and back: the line taken out, the quote as it was");
  change("> [!WARNING]\n> 小心。\n", (s) => convertContainer(calloutOf(s), "quote"), "> 小心。\n", "one of a type turned into a quote: its line taken out");
  change("> [!callout] 一行写完\n> 续\n", (s) => convertContainer(calloutOf(s), "quote"), "> 一行写完\n> 续\n", "words on its line: the mark taken off them");
  change("> [!callout]\n> a\n", (s) => convertContainer(calloutOf(s), "highlight"), "> [!highlight] 💡\n> a\n", "a callout turned into a highlight block: its mark written again");
  change("> [!highlight] 💡 一行\n> a\n", (s) => convertContainer(s.document.querySelector("main .doc-panel"), "callout"), "> [!callout] 一行\n> a\n", "a highlight block into a callout, the words on its line kept");
  // In a vault: Obsidian's callouts, at any depth.
  s = change(QUOTE, (s) => retypeQuote(quoteOf(s), { callout: "tip" }), QUOTE.replace("> 这是", "> [!tip]\n> 这是"), "a quote made a callout: its [!type] line alone", OBSIDIAN);
  assert.ok(s.document.querySelector('main blockquote[data-md-callout="tip"]'), "the page's callout");
  change(s.md, (s) => retypeQuote(quoteOf(s), {}), QUOTE, "无类型: the callout a quote again, byte for byte", OBSIDIAN);
  const ODD = "Before.\n\n>这是一个\n普通的引用块。\n>\n>  - a\n\nAfter.\n";
  s = change(ODD, (s) => retypeQuote(quoteOf(s), { callout: "note" }), ODD.replace(">这是", ">[!note]\n>这是"), "a quote written its own way (> with no space, a lazy line, a list two spaces in): every line of it kept", OBSIDIAN);
  change(s.md, (s) => retypeQuote(quoteOf(s), {}), ODD, "and back", OBSIDIAN);
  change("- x\n\n  > quote\n  > more\n", (s) => retypeQuote(quoteOf(s), { callout: "info" }), "- x\n\n  > [!info]\n  > quote\n  > more\n", "in a list: under the item's indentation", OBSIDIAN);
  change("> outer\n>\n> > inner\n", (s) => retypeQuote(s.document.querySelectorAll("main blockquote")[1], { callout: "bug" }), "> outer\n>\n> > [!bug]\n> > inner\n", "in a quote: under both marks", OBSIDIAN);
  change("> [!faq]-\n> Hidden.\n", (s) => retypeQuote(quoteOf(s), {}), "> Hidden.\n", "a folded one of no title: its line with its fold sign", OBSIDIAN);
  change("> [!tip] 标题\n> 正文。\n", (s) => retypeQuote(quoteOf(s), {}), "> 标题\n>\n> 正文。\n", "one with a title: the title the quote's first paragraph", OBSIDIAN);
  change("- > quote\n", (s) => retypeQuote(quoteOf(s), { callout: "note" }), "- > [!note]\n  > quote\n", "opening on an item's marker line: written anew", OBSIDIAN);
  // A word typed in it in the same save: the type's line and the word both.
  change(QUOTE, (s) => { retypeQuote(quoteOf(s), { callout: "note" }); const host = s.host("第二行"); host.innerHTML = host.innerHTML.replace("第二行", "第二行，改过"); }, QUOTE.replace("> 这是", "> [!note]\n> 这是").replace("第二行。", "第二行，改过。"), "a word changed with it", OBSIDIAN);
}

// ---------- footnotes' definitions ----------
// (Their area, numbers, new ones and deleting: tests/unit/markdown-footnotes.mjs.)
{
  const NOTES = "Words[^1] and[^long].\n\n[^1]: The note, *with* words\n    over two lines.\n\n[^long]: A second.\n\n[^multi]: One.\n\n    Two.\n";
  const shown = checked(NOTES);
  const main = mainOf(shown.text);
  assert.match(main, /<div class="doc-md-footnote" data-md-footnote="1" [^>]*>\n<p [^>]*>The note, <em>with<\/em> words over two lines\.<\/p>\n<\/div>/, "a definition: a box of its paragraphs, its label kept apart");
  assert.match(main, /<div class="doc-md-footnote" data-md-footnote="multi" [^>]*>\n<p [^>]*>One\.<\/p>\n<p [^>]*>Two\.<\/p>\n<\/div>/, "one of two paragraphs: each edited too");
  change(NOTES, (s) => { s.host("The note").innerHTML = "The note, <em>with</em> new words over two lines."; }, NOTES.replace("*with* words", "*with* new words"), "a definition's words, its label as it was");
  change(NOTES, (s) => { s.host("A second").textContent = "A second, longer."; }, NOTES.replace("A second.", "A second, longer."), "the second's");
  change(NOTES, (s) => split(s, "A second", 2), NOTES.replace("[^long]: A second.", "[^long]: A\n\n    second."), "split: the rest a paragraph of the footnote's");
  refused(NOTES, (s) => removeUnit(s.unit("A second")), "verify", "a definition a reference uses, deleted alone (the page deletes its references with it): not written");
}

// ---------- inline HTML shown as its format ----------
{
  const INLINE = "Press <kbd>Ctrl</kbd>+<kbd>K</kbd>, H<sub>2</sub>O, x<sup>2</sup>, <mark>marked</mark>, <u>under</u> <ins>ins</ins>, <code>a*b</code>, <kbd><b>B</b></kbd> and <span title=\"t\">x</span>.\n";
  const shown = checked(INLINE);
  const main = mainOf(shown.text);
  assert.match(main, /Press <code>Ctrl<\/code>\+<code>K<\/code>, H<sub>2<\/sub>O, x<sup>2<\/sup>, <span class="doc-highlight-yellow">marked<\/span>, <u class="doc-underline-plain doc-underline-thin">under<\/u> <u [^>]*>ins<\/u>, <code>a\*b<\/code>, <span class="doc-md-atom"/, "the closed list: each its format, its words the page's to edit");
  assert.match(main, /data-md-kind="html" data-md="[0-9a-f]{8}"><span title="t">x<\/span><\/span>/, "an element of no format: an atom still");
  change(INLINE, (s) => { s.host("Press").querySelector("code").textContent = "Shift"; }, INLINE.replace("<kbd>Ctrl</kbd>", "<kbd>Shift</kbd>"), "a key's words: between its own tags");
  change(INLINE, (s) => { s.host("Press").querySelectorAll("code")[1].textContent = "K*"; }, INLINE.replace("<kbd>K</kbd>", "<kbd>K*</kbd>"), "its words Markdown's, escaped only where they would read as syntax");
  change(INLINE, (s) => { s.host("Press").querySelector("sub").textContent = "3"; }, INLINE.replace("<sub>2</sub>", "<sub>3</sub>"), "a subscript's");
  change(INLINE, (s) => { s.host("Press").querySelector(".doc-highlight-yellow").textContent = "highlighted"; }, INLINE.replace("<mark>marked</mark>", "<mark>highlighted</mark>"), "a highlight's");
  change(INLINE, (s) => { s.host("Press").querySelectorAll("u")[1].textContent = "inserted"; }, INLINE.replace("<ins>ins</ins>", "<ins>inserted</ins>"), "an <ins>: its own tags");
  change(INLINE, (s) => { const sup = s.host("Press").querySelector("sup"); sup.replaceWith(...sup.childNodes); }, INLINE.replace("<sup>2</sup>", "2"), "a format taken away: its tags gone, its words kept");
  change(INLINE, (s) => { s.host("Press").querySelector("code").remove(); }, INLINE.replace("<kbd>Ctrl</kbd>", ""), "a key deleted whole");
  change("Words <u>one two</u> end.\n", (s) => split(s, "Words", 10), "Words <u>one</u>\n\n<u>two</u> end.\n", "an underline split in two: each half its tags");
}

// ---------- an HTML block's words ----------
{
  const HTML = '<p align="center">\n  <img src="logo.png" width="120"><br>\n  <b>Gallery</b> &amp; friends\n</p>\n\n<div>\n<a href="x.html">A link</a>\n</div>\n\nafter\n';
  const shown = checked(HTML);
  const main = mainOf(shown.text);
  assert.match(main, /<b><span class="doc-md-words">Gallery<\/span><\/b> <span class="doc-md-words">&amp; friends<\/span>/, "each text's words a span of their own, its spaces outside it");
  assert.equal(scan(shown.text).blocks.filter((block) => block.kind === "mdWords").length, 3, "each a text part of its block (plain words)");
  const words = (n) => (s) => s.document.querySelectorAll(".doc-md-words")[n];
  change(HTML, (s) => { words(0)(s).textContent = "Gallery 2"; }, HTML.replace("<b>Gallery</b>", "<b>Gallery 2</b>"), "a text's words: only those characters");
  change(HTML, (s) => { words(1)(s).textContent = "& more <friends>"; }, HTML.replace("&amp; friends", "&amp; more &lt;friends>"), "an & and a < escaped, the reference as written kept");
  change(HTML, (s) => { words(2)(s).textContent = "The link"; }, HTML.replace(">A link<", ">The link<"), "a link's words: its tag and address as they were");
  change(HTML, (s) => s.unit("after").before(s.document.querySelectorAll(".doc-md-raw")[0]), "<div>\n<a href=\"x.html\">A link</a>\n</div>\n\n" + '<p align="center">\n  <img src="logo.png" width="120"><br>\n  <b>Gallery</b> &amp; friends\n</p>\n\nafter\n', "a block moved whole");
  refused(HTML, (s) => { words(0)(s).textContent = "a\n\nb"; }, "verify", "a blank line would end the block: refused");
  const quoted = checked("> <div>\n> in a quote\n> </div>\n");
  assert.ok(!quoted.text.includes("doc-md-words"), "an HTML block under a container's marks: read only (its source is not its value)");
  const closing = checked("</div>\n\npara\n");
  assert.match(mainOf(closing.text), /<div class="doc-md-raw" data-md-kind="html"[^>]*><pre contenteditable="false">&lt;\/div&gt;<\/pre><\/div>/, "a closing tag alone: read only, its source");
}

// ---------- profiles and the degrading of a paste ----------
{
  const github = profileOf("markdown");
  const vault = profileOf("markdown", { obsidian: true });
  assert.ok(offersBlock(github, "callout") && !offersBlock(github, "obsidianCallout") && !offersBlock(github, "githubAlert"), "a page of no vault: Gallery's callout (0.5.2)");
  assert.ok(offersBlock(vault, "obsidianCallout") && !offersBlock(vault, "callout"), "a vault's page: Obsidian's callout");
  assert.ok(!offersBlock(null, "obsidianCallout") && offersBlock(null, "callout"), "a Gallery document: its callout");
  const callout = { type: "callout", blocks: [{ type: "paragraph", html: "a" }, { type: "bullets", blocks: [{ type: "item", html: "b", lists: [] }] }] };
  assert.deepEqual(degradeBlocks([callout], github).blocks, [callout], "Gallery's callout pasted on a page of no vault: itself");
  assert.deepEqual(degradeBlocks([{ ...callout, alert: "warning" }], github).blocks, [{ ...callout, alert: "warning" }], "of a type: its type kept");
  assert.deepEqual(degradeBlocks([callout], vault).blocks, [{ type: "obsidianCallout", callout: "callout", html: "", blocks: callout.blocks }], "in a vault: Obsidian's callout of type callout (one of no type)");
  assert.deepEqual(degradeBlocks([{ ...callout, alert: "warning" }], vault).blocks, [{ type: "obsidianCallout", callout: "warning", html: "", blocks: callout.blocks }], "of a type: Obsidian's of the same name");
  assert.deepEqual(degradeBlocks([{ type: "obsidianCallout", callout: "callout", html: "", blocks: callout.blocks }], github).blocks, [callout], "and back: Obsidian's of type callout a callout of no type");
  assert.deepEqual(degradeBlocks([{ type: "quote", alert: "tip", blocks: callout.blocks }], github).blocks, [{ type: "callout", alert: "tip", blocks: callout.blocks }], "a quote of GitHub's type (a page of before 0.5.2's): the callout of it");
  const quote = { type: "quote", blocks: callout.blocks };
  assert.deepEqual(degradeBlocks([quote], github).blocks, [quote], "a quote keeps its list");
  const folded = { type: "obsidianCallout", callout: "faq", html: "Q", blocks: [{ type: "paragraph", html: "A" }] };
  assert.deepEqual(degradeBlocks([folded], github).blocks, [{ type: "callout", alert: "important", blocks: [{ type: "paragraph", html: "<strong>Q</strong>" }, { type: "paragraph", html: "A" }] }], "a vault's callout on a page of no vault: the callout of the nearest type, its title bold first");
  // On a Gallery document (no profile) a Markdown page's callout and a vault's come in as they are (the page's paste degrades
  // nothing there): the callout of its type, Obsidian's a quote of its type.
  const alerted = { type: "callout", alert: "tip", blocks: [{ type: "paragraph", html: "a" }] };
  assert.deepEqual(degradeBlocks([alerted, folded], null).blocks, [alerted, folded], "pasted on a Gallery document: each as it is, its type with it");
}

// ---------- a Gallery document's callouts given a type (0.5.2), and Obsidian's (md-quote-types, 2026-12-14) ----------
// The block menu's 类型 on a Gallery document: a callout's GitHub's five (components/callout/page.mjs: look(), its data-callout,
// callout/file.mjs), an Obsidian callout's Obsidian's thirteen (components/quote/page.mjs); written by the commit into the
// Gallery file as the marks the kit draws, kept when the file is read again.
{
  const gallery = (body) => `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="gallery:format" content="1"><title>文档</title></head><body>
<main class="doc-page" data-doc-id="demo">
  <header class="doc-header"><h1 class="doc-title">文档</h1></header>
${body}</main>
</body></html>
`;
  const SOURCE = gallery(`  <p>前面一段。</p>
  <blockquote><p>一个普通的引用块。</p><ul><li>一项</li></ul></blockquote>
  <section class="doc-section"><h2>一节</h2><blockquote><p>分区里的引用。</p></blockquote></section>
  <p>后面一段。</p>
`);
  // A page opened on `source`, its commits written to the file as the server writes them.
  const open = (source) => {
    const { html, map } = instrument(source);
    const { document } = new JSDOM(html).window;
    const baselines = new Map();
    for (const block of map.blocks) baselines.set(block.id, prepareBlock(document.querySelector(`[data-ge-block="${block.id}"]`), block));
    let layout = captureLayout(document, map);
    const state = { document, file: source };
    state.commits = createCommits({ root: document, map, baselines, units: new Map(), boxes: new Map(), getLayout: () => layout, setLayout: (next) => (layout = next) });
    state.commit = () => {
      const built = state.commits.build();
      assert.ok(built, "something to commit");
      const receipt = commitEdits({ current: state.file, ...built.request, opening: source, seal });
      const refused = [...(receipt.units ?? []), ...(receipt.texts ?? [])].filter((entry) => entry.status !== "applied");
      assert.deepEqual(refused, [], "every change applied");
      state.file = receipt.text;
      return receipt.text;
    };
    return state;
  };
  const quotes = (text) => [...new JSDOM(text).window.document.querySelectorAll("main blockquote")].map((node) => [node.localName, node.getAttribute("data-md-alert") ?? node.getAttribute("data-md-callout") ?? "", node.textContent.replace(/\s+/g, "")]);
  const callouts = (text) => [...new JSDOM(text).window.document.querySelectorAll("main .doc-callout")].map((node) => [node.getAttribute("data-callout") ?? "", node.textContent.replace(/\s+/g, "")]);
  // GitHub's (a callout's): a callout given Warning, its blocks with it; another type its attribute alone; 无类型 Gallery's fill again.
  const CALLOUT_SOURCE = gallery(`  <p>前面一段。</p>
  <div class="doc-callout doc-highlight-green"><p>一个提示块。</p><ul><li>一项</li></ul></div>
  <section class="doc-section"><h2>一节</h2><div class="doc-callout"><p>分区里的提示块。</p></div></section>
  <p>后面一段。</p>
`);
  let s = open(CALLOUT_SOURCE);
  s.document.querySelector("main > .doc-callout").setAttribute("data-callout", "warning");
  let text = s.commit();
  assert.match(text, /<div class="doc-callout doc-highlight-green"[^>]* data-callout="warning"[^>]*>\s*<p[^>]*>一个提示块。<\/p>\s*<ul[^>]*><li[^>]*>一项<\/li><\/ul>\s*<\/div>/, "Warning: the callout marked so, its color kept (no fill while it has a type), its paragraph and list in it");
  assert.deepEqual(callouts(text)[0], ["warning", "一个提示块。一项"], "read again: of that type");
  assert.equal(instrument(text).html.includes('data-callout="warning"'), true, "the page made of the file has it");
  s = open(text);
  s.document.querySelector("main > .doc-callout").setAttribute("data-callout", "tip");
  text = s.commit();
  assert.deepEqual(callouts(text)[0], ["tip", "一个提示块。一项"], "another type: its attribute (look())");
  s = open(text);
  s.document.querySelector("main > .doc-callout").removeAttribute("data-callout");
  text = s.commit();
  assert.deepEqual(callouts(text)[0], ["", "一个提示块。一项"], "无类型: the same callout, its blocks");
  assert.ok(!text.includes("data-callout") && text.includes('class="doc-callout doc-highlight-green"'), "no mark left, its color its fill again");
  // In a section: the menu offers it there, the commit writes it as anywhere.
  s = open(CALLOUT_SOURCE);
  s.document.querySelector("main section .doc-callout").setAttribute("data-callout", "note");
  text = s.commit();
  assert.deepEqual(callouts(text)[1], ["note", "分区里的提示块。"], "a callout in a section given a type");
  // Obsidian's (a vault's Gallery document): a quote marked with its type, its title row first, its blocks after it; its
  // type another; 无类型 the quote again.
  s = open(SOURCE);
  retypeQuote(s.document.querySelector("main > blockquote"), { callout: "tip" });
  text = s.commit();
  assert.match(text, /<blockquote data-md-callout="tip"[^>]*>\s*<div class="doc-md-callout-title"><span class="doc-md-callout-label" data-md-default="Tip"><\/span><\/div>/, "Tip: a callout, its name the kit's to show");
  assert.ok(!text.includes("<details"), "no disclosure");
  assert.deepEqual(quotes(text)[0], ["blockquote", "tip", "一个普通的引用块。一项"], "read again: the callout, its blocks in it");
  s = open(text);
  s.document.querySelector("main blockquote[data-md-callout]").setAttribute("data-md-callout", "bug");
  text = s.commit();
  assert.deepEqual(quotes(text)[0], ["blockquote", "bug", "一个普通的引用块。一项"], "another type");
  s = open(text);
  retypeQuote(s.document.querySelector("main blockquote[data-md-callout]"), {});
  text = s.commit();
  assert.deepEqual(quotes(text)[0], ["blockquote", "", "一个普通的引用块。一项"], "无类型: a quote again");
  // gallery read: a callout's row says its type as Markdown writes it, an Obsidian callout's (提示块) its type, fold sign and
  // title; --format json their data.
  const read = gallery(`  <div class="doc-callout" data-callout="warning"><p>小心。</p></div>
  <blockquote data-md-callout="tip" data-md-fold="-" data-md-folded><div class="doc-md-callout-title"><span class="doc-md-callout-label">一个<strong>标题</strong></span></div><p>藏着的话。</p></blockquote>
  <blockquote data-md-callout="note"><div class="doc-md-callout-title"><span class="doc-md-callout-label" data-md-default="Note"></span></div><p>说明。</p></blockquote>
  <blockquote><p>普通的引用。</p></blockquote>
`);
  const opened = await openForReading(read);
  const model = nodesOf(opened);
  const rows = fullRows(model.roots, viewOf(opened, model)).map((row) => row.text.trim());
  for (const row of ["提示块 [!WARNING]", "小心。", "── 提示块 [!tip]- 一个**标题**", "> 藏着的话。", "── 提示块 [!note]", "> 说明。", "── 引用块"]) assert.ok(rows.some((each) => each.endsWith(row)), `gallery read: ${row}\n${rows.join("\n")}`);
  assert.ok(!rows.some((each) => each.includes("data-callout") || each.includes("data-md-callout") || each.includes("折叠列表") || each.includes("不是块的内容")), `no attribute said twice, no 折叠列表, a callout's title row no piece of its own\n${rows.join("\n")}`);
  const nodes = allOf(model.roots).filter((node) => node.kind === "quote" || node.kind === "details" || node.kind === "callout");
  assert.deepEqual(nodes.map((node) => VIEWS[node.kind].data?.(node, viewOf(opened, model)) ?? null), [
    { type: "warning" },
    { title: "一个标题", callout: "tip", fold: "-" },
    { title: "", callout: "note" },
    null,
  ], "--format json: each one's type");
}

// ---------- an Obsidian callout as Gallery wrote one before 2026-12-17 (ob-callout-shell's check) ----------
// A Gallery document of those weeks (converted from a vault's Markdown, a quote given an Obsidian type) holds the disclosure's
// shell: its pages see the callout it is (src/shared/old-callouts.mjs, naturalize, silently), a quote of its type, never a
// 折叠列表; the in-place write leaves the file's bytes where the reader edited nothing; gallery read and the conversion to
// Markdown read it as a callout. And a page of then (a crash buffer's commit, a tab left open while the server's code changed)
// sending a callout as a disclosure marked with its type has it written as a callout (details/file.mjs, src/formats/markdown/
// degrade.mjs, src/shared/degrade.mjs, details/page.mjs build).
{
  const gallery = (body, eol = "\n") => `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="gallery:format" content="1"><title>文档</title></head><body>
<main class="doc-page" data-doc-id="demo">
  <header class="doc-header"><h1 class="doc-title">文档</h1></header>
${body}</main>
</body></html>
`.replaceAll("\n", eol);
  // As main's writers wrote one: the conversion's (degrade.mjs, one line, its blocks each on a line) and the server's (details/file.mjs).
  const OLD = gallery(`    <p>前面一段。</p>
    <details class="doc-details" data-md-callout="note" open=""><summary><span class="doc-details-summary-label" data-md-default="Note"></span></summary><div class="doc-details-content">
<p>没写标题的。</p>
</div></details>
    <details class="doc-details" data-md-callout="question" data-md-fold="-"><summary><span class="doc-details-summary-label" data-md-default="Question">折起来的问题</span></summary><div class="doc-details-content">
<p>问题的答案。</p>
</div></details>
    <details class="doc-details" data-md-callout="warning" data-md-meta="wide" data-md-fold="+" open data-block-id="w1"><summary><span class="doc-details-summary-label" data-md-default="Warning">展开着的<strong>警告</strong></span></summary><div class="doc-details-content">
<ul>
<li>列表也行</li>
</ul>
</div></details>
    <details class="doc-details" data-md-callout="info" open><summary><span class="doc-details-summary-label" data-md-default="Info">只有标题</span></summary><div class="doc-details-content"></div></details>
    <details class="doc-details" data-md-callout="example" open=""><summary><span class="doc-details-summary-label" data-md-default="Example"></span></summary><div class="doc-details-content">
<details class="doc-details" data-md-callout="quote" open=""><summary><span class="doc-details-summary-label" data-md-default="Quote">嵌套的引述</span></summary><div class="doc-details-content">
<p>里面还能再放一个。</p>
</div></details>
</div></details>
    <details class="doc-details"><summary><span class="doc-details-summary-label">真的折叠列表</span></summary><div class="doc-details-content"><p>它不动。</p></div></details>
    <p>后面一段。</p>
`);
  const shown = shownSource(OLD);
  assert.deepEqual(shown.changes, [], "silently: no change of natural HTML said");
  const callouts = (text) => [...new JSDOM(text).window.document.querySelectorAll("main [data-md-callout]")].map((node) => [node.localName, node.getAttribute("data-md-callout"), node.hasAttribute("data-md-folded"), node.querySelector(":scope > .doc-md-callout-title > .doc-md-callout-label")?.getAttribute("data-md-default") ?? null, node.textContent.replace(/\s+/g, "")]);
  assert.deepEqual(callouts(shown.text), [
    ["blockquote", "note", false, "Note", "没写标题的。"],
    ["blockquote", "question", true, "Question", "折起来的问题问题的答案。"],
    ["blockquote", "warning", false, "Warning", "展开着的警告列表也行"],
    ["blockquote", "info", false, "Info", "只有标题"],
    ["blockquote", "example", false, "Example", "嵌套的引述里面还能再放一个。"],
    ["blockquote", "quote", false, "Quote", "嵌套的引述里面还能再放一个。"],
  ], "every old callout a quote of its type: `-` without `open` folded, the others not");
  assert.ok(shown.text.includes('<blockquote data-md-callout="warning" data-md-meta="wide" data-md-fold="+" data-block-id="w1"><div class="doc-md-callout-title"><span class="doc-md-callout-label" data-md-default="Warning">展开着的<strong>警告</strong></span></div>\n<ul>'), "its attributes as written but class and open, its title row first, its blocks straight after it");
  assert.ok(shown.text.includes('<details class="doc-details"><summary><span class="doc-details-summary-label">真的折叠列表</span></summary>'), "a disclosure that is no callout left as it is");
  assert.equal((shown.text.match(/doc-details-content/g) ?? []).length, 1, "no content region of a callout left");
  assert.equal(shownSource(shown.text).text, shown.text, "seen again: nothing more to do");
  for (const eol of ["\n", "\r\n"]) {
    const source = eol === "\n" ? OLD : OLD.replaceAll("\n", "\r\n");
    const mapped = mappedView(source);
    assert.equal(mapped.text, shownSource(source).text, `the in-place map makes the view (${JSON.stringify(eol)})`);
    let copied = 0;
    for (let i = 0; i < mapped.text.length; i++) if (mapped.origin[i] >= 0) assert.equal(source[mapped.origin[i]], mapped.text[i], "every character the map copies is the file's"), copied++;
    assert.ok(copied > 0 && mapped.text.includes("里面还能再放一个。"));
  }
  // The page made of it: each callout a quote unit of its own box kind, its label a text block; no 折叠列表 but the real one.
  const { units } = scan(shown.text);
  assert.deepEqual(units.filter((unit) => unit.tag === "details" || unit.tag === "blockquote").map((unit) => `${unit.tag}:${unit.kind}`), ["blockquote:quote", "blockquote:quote", "blockquote:quote", "blockquote:quote", "blockquote:quote", "blockquote:quote", "details:details"], "the units: six callouts (quotes), one disclosure");
  // Edited in place (the folder's Gallery HTML: formats.mjs htmlFormat): a callout's title and body typed, another retyped, one
  // made a plain quote, the file written there alone, every other old callout's bytes as they were, the file's view the result.
  const format = htmlFormat();
  let file = OLD;
  const edit = (act, label) => {
    const before = format.view(file);
    const { html, map } = instrument(before.text);
    const { document } = new JSDOM(html).window;
    const baselines = new Map();
    for (const block of map.blocks) baselines.set(block.id, prepareBlock(document.querySelector(`[data-ge-block="${block.id}"]`), block));
    let layout = captureLayout(document, map);
    const commits = createCommits({ root: document, map, baselines, units: new Map(), boxes: new Map(), getLayout: () => layout, setLayout: (next) => (layout = next) });
    act(document);
    const built = commits.build();
    assert.ok(built, `${label}: something to commit`);
    const receipt = commitEdits({ current: before.text, ...built.request, opening: before.text, seal });
    const refusedUnits = [...(receipt.units ?? []), ...(receipt.texts ?? [])].filter((entry) => entry.status !== "applied");
    assert.deepEqual(refusedUnits, [], `${label}: every change applied`);
    const out = format.put(file, before, receipt.text);
    assert.ok(!out.refused, `${label}: written in place (${JSON.stringify(out.refused)})`);
    assert.equal(format.view(out.file).text, receipt.text, `${label}: the file's view is the commit's`);
    file = out.file;
    return file;
  };
  const label = (document, type) => document.querySelector(`[data-md-callout="${type}"] > .doc-md-callout-title > .doc-md-callout-label`);
  edit((document) => { label(document, "question").textContent = "改过的问题"; }, "a title typed");
  // (It had no id: given one, its start tag is the file's no more, and the ladder writes it whole, as a callout now.)
  assert.match(file, /<blockquote data-md-callout="question" data-md-fold="-" data-md-folded data-block-id="[a-z0-9]+"><div class="doc-md-callout-title"><span class="doc-md-callout-label" data-md-default="Question">改过的问题<\/span><\/div>\n<p>问题的答案。<\/p>\n<\/blockquote>/, "its title typed: the callout written as one now");
  assert.ok(file.includes(OLD.slice(OLD.indexOf('    <details class="doc-details" data-md-callout="warning"'), OLD.indexOf('    <details class="doc-details" data-md-callout="info"'))), "the callouts not edited byte for byte");
  edit((document) => { document.querySelector('[data-md-callout="note"] > p').textContent = "写了正文。"; }, "a body typed");
  edit((document) => { document.querySelector('[data-md-callout="warning"]').setAttribute("data-md-callout", "danger"); }, "retyped");
  assert.match(file, /<blockquote data-md-callout="danger" data-md-meta="wide" data-md-fold="\+" data-block-id="w1">/, "retyped: written as a callout now (the ladder takes the shell whole)");
  edit((document) => retypeQuote(document.querySelector('[data-md-callout="info"]'), {}), "无类型");
  assert.deepEqual(callouts(format.view(file).text).map((each) => each[1]), ["note", "question", "danger", "example", "quote"], "the callouts left, info a plain quote");
  assert.ok(!format.view(file).text.includes("data-md-callout=\"info\"") && /<blockquote[^>]*>\s*<p[^>]*>只有标题<\/p>\s*<\/blockquote>/.test(format.view(file).text), "无类型: a plain quote of its title");
  // gallery read: a callout's row, never a 折叠列表's.
  const opened = await openForReading(OLD);
  const model = nodesOf(opened);
  const rows = fullRows(model.roots, viewOf(opened, model)).map((row) => row.text.trim());
  for (const row of ["── 提示块 [!note]", "── 提示块 [!question]- 折起来的问题", "── 提示块 [!warning|wide]+ 展开着的**警告**", "── 提示块 [!info] 只有标题", "┌─ 折叠列表：真的折叠列表"]) assert.ok(rows.some((each) => each.endsWith(row)), `gallery read: ${row}\n${rows.join("\n")}`);
  assert.equal(rows.filter((each) => each.includes("折叠列表")).length, 1, `one 折叠列表 alone\n${rows.join("\n")}`);
  assert.ok(!rows.some((each) => each.includes("不是块的内容") || each.includes("doc-md-callout-title")), `a callout's title row no piece of its own\n${rows.join("\n")}`);
  opened.close();

  // ---- a page of before 2026-12-17: a callout sent as a disclosure marked with its type ----
  // The "/" menu's 提示块 on a Markdown page of a vault, and a plain quote given a type: what an old page sends (type "details"),
  // written as a callout is now, not a list (the review of 2026-12-17's replay of main's requests).
  const VAULT = "# 标题\n\n前面\n\n> 引用\n\n后面\n";
  for (const [name, act, expected] of [
    ["a new one from \"/\"", (s) => {
      const empty = newHost(s.document, "paragraph");
      s.unit("前面").after(empty);
      convertBlock(empty, "obsidianCallout", { fresh: true });
      s.document.querySelector("[data-md-callout] > p").textContent = "新的";
    }, "# 标题\n\n前面\n\n> [!note]\n> 新的\n\n> 引用\n\n后面\n"],
    ["a quote given a type", (s) => retypeQuote(s.unit("引用").closest("blockquote"), { callout: "tip" }), "# 标题\n\n前面\n\n> [!tip]\n> 引用\n\n后面\n"],
  ]) {
    const s = studio(VAULT, OBSIDIAN);
    act(s);
    const built = s.commits.build();
    const old = (node) => {
      if (node?.type === "obsidianCallout") node.type = "details";
      for (const child of node?.children ?? []) old(child);
      return node;
    };
    let sent = 0;
    for (const op of built.request.units) if (op.insert?.type === "obsidianCallout") old(op.insert), sent++;
    assert.equal(sent, 1, `${name}: the callout sent as an old page sends it`);
    const receipt = commitEdits({ current: s.view.text, ...built.request, opening: s.opening, seal });
    assert.ok([...(receipt.units ?? [])].every((entry) => entry.status === "applied"), `${name}: applied`);
    const written = put(s.md, s.view, receipt.text, { removed: s.removed });
    assert.equal(written.file, expected, `${name}: written as a callout`);
  }
  // An old shell in what a page sends back (an undo's block, a crash buffer's page): Markdown's degrade reads it as a callout.
  const { degradeView } = await import("../../src/formats/markdown/degrade.mjs");
  const oldShell = '<details class="doc-details" data-md-callout="tip" data-md-fold="-" data-block-id="x1"><summary><span class="doc-details-summary-label" data-md-default="Tip">标题</span></summary><div class="doc-details-content"><p data-block-id="x2">里面</p></div></details>';
  const degraded = degradeView(`<main class="doc-page">${oldShell}</main>`, { obsidian: true }).text;
  assert.match(degraded, /<blockquote data-md-callout="tip" data-md-fold="-" data-md-folded[^>]*><div class="doc-md-callout-title"><span class="doc-md-callout-label" data-md-default="Tip">标题<\/span><\/div>\s*<p[^>]*>里面<\/p>\s*<\/blockquote>/, "degraded: the callout it is");
  // Gallery's own clipboard of then ({ type: "details", callout }): a callout on a vault's page and on a Gallery document.
  const copied = [{ type: "details", html: "复制的", callout: "bug", fold: "+", blocks: [{ type: "paragraph", html: "内容" }] }];
  assert.deepEqual(degradeBlocks(copied, profileOf("markdown", { obsidian: true })).blocks.map((block) => [block.type, block.callout, block.fold]), [["obsidianCallout", "bug", "+"]], "pasted on a vault's page: a callout");
  const { build: buildBlock, checkBlocks } = await import("../../src/editor/page/clipboard/own/blocks.mjs");
  const { window } = new JSDOM("<!doctype html><body></body>");
  const prior = globalThis.document;
  globalThis.document = window.document;
  try {
    assert.ok(checkBlocks(copied), "an old page's copy of one passes the check");
    assert.equal(checkBlocks([{ ...copied[0], callout: "a b" }]), null, "its type checked as a callout's");
    // Made again on a Gallery document's page (no profile: no degrading) by the clipboard's build, details/page.mjs handing
    // it to its own type's.
    const builtNode = buildBlock(window.document, copied[0]);
    assert.deepEqual([builtNode.localName, builtNode.getAttribute("data-md-callout"), builtNode.getAttribute("data-md-fold"), builtNode.querySelector(".doc-md-callout-label")?.textContent, builtNode.querySelector(":scope > p")?.textContent], ["blockquote", "bug", "+", "复制的", "内容"], "made again: the callout (a quote of its type)");
  } finally {
    globalThis.document = prior;
  }
  window.close();
}

console.log("markdown-quotes: ok");
