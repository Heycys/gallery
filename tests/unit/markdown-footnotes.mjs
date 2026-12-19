import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { captureLayout, mergeWithPrevious, newAtom, newHost, prepareBlock, splitBlock } from "../../src/editor/page/core.mjs";
import { createCommits } from "../../src/editor/page/commit.mjs";
import { commitEdits, hashOf, instrument, shownSource } from "../../src/editor/source.mjs";
import { scan } from "../../src/editor/source/blocks.mjs";
import { put, view } from "../../src/formats/markdown/index.mjs";
import { footnotesOf } from "../../src/formats/markdown/notes.mjs";
import { parseTree } from "../../src/formats/markdown/parse.mjs";
import { normalForm } from "../../src/formats/markdown/inline.mjs";
import { hashText } from "../../src/formats/markdown/parse.mjs";
import { removeUnit } from "./page-harness.mjs";

// A local folder's Markdown footnotes (docs/folders.md "The page", "Writing back"; the user's 2026-12-06: 角标按引用顺序
// 编号，脚注统一放到文档的最后，能新建、能编辑): the references numbered as GitHub numbers them, every definition at the
// top level in the footnotes' area at the page's end in their numbers' order, each footnote's words (of any number of
// paragraphs) edited there and written back where the file has them, a new footnote at the file's end, a footnote and
// its references deleted together; the area's order never a move; each view keeps the four rules of 3.4. Through the
// real page (jsdom) and the real engine, written by put.

const options = { doc: "abcd1234", name: "note.md" };
const seal = (source) => hashOf(`test:${source}`);
const mainOf = (text) => text.slice(text.indexOf("</header>") + 9, text.indexOf("</main>")).trim();

// The four rules (3.4) and G1 on `md`: the view returned.
function checked(md, label = md.slice(0, 40)) {
  const first = view(md, options);
  assert.equal(view(md, options).text, first.text, `${label}: the same twice`);
  assert.equal(shownSource(first.text).text, first.text, `${label}: the editor's fixed point`);
  const scanned = scan(first.text);
  assert.ok(scanned.units.every((unit) => unit.blockId), `${label}: an id on every unit`);
  assert.deepEqual(scanned.locks, [], `${label}: no text block locked`);
  assert.deepEqual(first.stats.imprecise, [], `${label}: every text node lines up with its source`);
  assert.equal(put(md, first, first.text).file, md, `${label}: put of the view unchanged gives the file`);
  return first;
}

// ---------- a page on the view of a .md, its commits written back by put ----------
let lastStudio = null;
function studio(md) {
  lastStudio?.window?.close();
  const state = { md, removed: new Map() };
  lastStudio = state;
  state.reopen = () => {
    state.view = view(state.md, options);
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
  state.note = (label) => state.document.querySelector(`.doc-md-footnote[data-md-footnote="${label}"]`);
  state.area = () => state.document.querySelector("section.doc-md-footnotes");
  return state.reopen();
}

// The new file's view is the engine's result: the same units, in the same places but for the area's order (the page's,
// the file numbering them), the same words in every block.
function agrees({ written, receipt }) {
  const mine = view(written.file, { ...written.view.options, ids: written.view.ids }).text;
  assert.equal(mine, written.view.text, "put's view is the file's");
  const [a, b] = [scan(mine), scan(receipt.text)];
  const order = (scanned) => {
    const area = scanned.units.find((unit) => unit.tag === "section");
    const units = [...scanned.units].sort((x, y) => x.elStart - y.elStart).map((unit) => `${unit.blockId}:${unit.tag}:${unit.parent === null ? "-" : scanned.units[unit.parent].blockId}`);
    return area ? units.sort() : units;
  };
  assert.deepEqual(order(a), order(b), "the same units in the same places");
  const words = (scanned, text) => scanned.blocks.map((block) => normalForm(text.slice(block.innerStart, block.innerEnd), { trim: true })).sort();
  assert.deepEqual(words(a, mine), words(b, receipt.text), "the same words in every block");
}

function change(md, act, expected, label = expected) {
  const s = studio(md);
  act(s);
  const out = s.commit();
  assert.ok(out, `${label}: something to commit`);
  assert.ok(!out.written.refused, `${label}: written (${JSON.stringify(out.written.refused)})`);
  agrees(s.last);
  assert.equal(out.written.file, expected, label);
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
// A reference the page makes (footnote/page.mjs): a chip written back as the view's atom of `[^label]`.
const reference = (s, label) => {
  const sup = s.document.createElement("sup");
  sup.textContent = label;
  const chip = newAtom(s.document, `<span class="doc-md-atom" data-md-kind="footnote" data-md="${hashText(`[^${label}]`).slice(0, 8)}" data-md-fn="${label}"><sup>${label}</sup></span>`, [sup]);
  chip.className = "doc-md-atom";
  for (const [name, value] of [["data-md-kind", "footnote"], ["data-md-fn", label]]) chip.setAttribute(name, value);
  return chip;
};

// A footnote the page makes (footnote/page.mjs): its box, its first paragraph's words.
const newNote = (s, label, words = "") => {
  const note = s.document.createElement("div");
  note.className = "doc-md-footnote";
  for (const [name, value] of [["data-ge-new", ""], ["data-ge-type", "mdFootnote"], ["data-ge-unit-kind", "mdFootnote"], ["data-ge-box", ""], ["data-ge-box-kind", "mdFootnote"], ["data-ge-pure", ""], ["data-md-footnote", label]]) note.setAttribute(name, value);
  note.append(paragraph(s, words));
  return note;
};

// ---------- numbers and the area ----------
{
  const NOTES = "Words[^b] and[^a] again[^b].\n\n[^a]: First *a*\n    two.\n\n[^b]: One.\n\n    Two.\n\n[^c]: Nobody.\n\n[^e]:\n";
  const tree = parseTree(NOTES);
  const notes = footnotesOf(tree);
  assert.deepEqual([...notes.numbers], [["b", 1], ["a", 2]], "numbered by where each is first referred to, again the same number");
  assert.deepEqual(notes.area.map((node) => node.identifier), ["b", "a", "c", "e"], "the area: by number, then those referred to by no one in the file's order");
  const shown = checked(NOTES);
  const main = mainOf(shown.text);
  assert.match(main, /^<p [^>]*>Words<span class="doc-md-atom" data-md-kind="footnote" data-md="[0-9a-f]{8}" data-md-fn="b"><sup>b<\/sup><\/span>/, "a reference: its label, its footnote named");
  assert.match(main, /<section class="doc-md-footnotes" [^>]*>\n<div class="doc-md-footnote" data-md-footnote="b" [^>]*>\n<p [^>]*>One\.<\/p>\n<p [^>]*>Two\.<\/p>\n<\/div>\n<div class="doc-md-footnote" data-md-footnote="a" [^>]*>\n<p [^>]*>First <em>a<\/em> two\.<\/p>\n<\/div>/, "the area at the end, by number: each footnote a box of its blocks");
  assert.match(main, /data-md-footnote="e" [^>]*>\n<p [^>]*><\/p>\n<\/div>\n<\/section>$/, "one of no words: an empty paragraph, the caret's place");
  assert.ok(!main.includes("doc-md-raw"), "none read only");
  // Local: a reference put in front renumbers, and no definition's markup changes but its place.
  const renumbered = view(NOTES.replace("Words", "Lead[^c] words"), options);
  const markup = (text, label) => /<div class="doc-md-footnote" data-md-footnote="[^"]+"[^>]*>[\s\S]*?<\/div>/g.exec(text.slice(text.indexOf(`data-md-footnote="${label}"`) - 40))?.[0].replace(/ data-block-id="[^"]*"/g, "");
  for (const label of ["a", "b"]) assert.equal(markup(renumbered.text, label), markup(shown.text, label), `${label}: its markup its own source's alone`);
  assert.deepEqual(renumbered.notes, ["c", "b", "a", "e"], "c first now");
  // In a quote or a list: where it is.
  const inQuote = checked("> q[^n]\n>\n> [^n]: in quote\n");
  assert.match(mainOf(inQuote.text), /<blockquote [^>]*>\n<p [^>]*>q<span[^>]*><sup>n<\/sup><\/span><\/p>\n<div class="doc-md-footnote" data-md-footnote="n" [^>]*>\n<p [^>]*>in quote<\/p>\n<\/div>\n<\/blockquote>/, "a footnote in a quote stays in it");
  assert.ok(!inQuote.text.includes("doc-md-footnotes"), "no area");
  checked("Lead[^1]\n\n[^1]: tight\n[^2]: next\n");
  checked("# Title\n\nText[^x].\n\n[^x]: - a list\n    - in it\n");
}

// ---------- a footnote's words, written where the file has them ----------
{
  const NOTES = "Words[^b] and[^a].\n\n[^a]: First *a*\n    two.\n\nMiddle.\n\n[^b]: One.\n\n    Two.\n";
  change(NOTES, (s) => { s.host("First").innerHTML = "First <em>a</em> more two."; }, NOTES.replace("*a*\n    two.", "*a*\n    more two."), "a footnote's first paragraph, its label as it was");
  change(NOTES, (s) => { s.host("Two.").textContent = "Two, longer."; }, NOTES.replace("    Two.", "    Two, longer."), "its second paragraph, under its indent");
  change(NOTES, (s) => { s.host("One.").textContent = "One!"; s.host("Middle").textContent = "Middle!"; }, NOTES.replace("One.", "One!").replace("Middle.", "Middle!"), "a footnote first in the area, after a body paragraph in the file: each in place");
  change(NOTES, (s) => split(s, "One.", 3), NOTES.replace("[^b]: One.\n", "[^b]: One\n\n    .\n"), "split: a paragraph of the footnote's, under its indent");
  change(NOTES, (s) => mergeWithPrevious(s.host("Two.")), NOTES.replace("One.\n\n    Two.", "One.Two."), "joined: one paragraph");
  change(NOTES, (s) => s.host("Two.").after(paragraph(s, "Three.")), NOTES.replace("    Two.\n", "    Two.\n\n    Three.\n"), "a paragraph put at a footnote's end");
  change(NOTES, (s) => s.host("First").after(paragraph(s, "Second.")), NOTES.replace("    two.\n", "    two.\n\n    Second.\n"), "a paragraph after a footnote's first");
  change(NOTES, (s) => removeUnit(s.unit("Two.")), NOTES.replace("[^b]: One.\n\n    Two.\n", "[^b]: One.\n"), "a footnote's second paragraph deleted, the blank line before it with it");
  // Emptied: the label alone, the empty paragraph still there to type in; then words again.
  const s = change("A[^1].\n\n[^1]: Note.\n", (s) => { s.host("Note.").textContent = ""; }, "A[^1].\n\n[^1]: \n", "a footnote's words all taken away: the label stays");
  assert.ok(s.note("1").querySelector("p"), "its empty paragraph on the page");
  change("A[^1].\n\n[^1]: \n", (s) => { s.note("1").querySelector("p").textContent = "Back."; }, "A[^1].\n\n[^1]: Back.\n", "words typed into a footnote of none");
  change("A[^1].\n\n[^1]:\n", (s) => { s.note("1").querySelector("p").textContent = "Spaced."; }, "A[^1].\n\n[^1]: Spaced.\n", "after a label with no space: a space first");
  // The area in another order on the page than the file numbers: nothing moves.
  change(NOTES, (s) => { s.area().append(s.note("b")); s.host("One.").textContent = "One?"; }, NOTES.replace("One.", "One?"), "a footnote out of the numbers' order on the page: written where it is, nothing moved");
}

// ---------- footnotes deleted and made ----------
{
  const NOTES = "Words[^a] and[^b].\n\n[^a]: Alpha.\n\n[^b]: Beta.\n\nAfter.\n";
  change(NOTES, (s) => { removeUnit(s.note("a")); s.host("Words").querySelector('[data-md-fn="a"]').remove(); }, "Words and[^b].\n\n[^b]: Beta.\n\nAfter.\n", "a footnote and its reference deleted: its lines and the blank line after them");
  change(NOTES, (s) => { removeUnit(s.note("b")); s.host("Words").querySelector('[data-md-fn="b"]').remove(); }, "Words[^a] and.\n\n[^a]: Alpha.\n\nAfter.\n", "the second, between a footnote and a paragraph");
  change(NOTES, (s) => { removeUnit(s.note("a")); removeUnit(s.note("b")); for (const ref of s.host("Words").querySelectorAll("[data-md-fn]")) ref.remove(); }, "Words and.\n\nAfter.\n", "both, side by side: one removal");
  // A paragraph holding a reference alone, the reference and its footnote deleted (Backspace after its last reference,
  // page.mjs), on a Markdown page (its map's profile): the paragraph left empty goes with them, Markdown holding none
  // (md-empty-para, 2026-12-13: main refused three, a card each); the page keeps it, made there, waiting for words.
  for (const [md, expected, label] of [
    ["Lead.\n\n[^1]\n\nAfter.\n\n[^1]: Note.\n", "Lead.\n\nAfter.\n", "the only footnote: the paragraph, the footnote and the blank lines beside them"],
    ["Lead.\n\n[^1]\n\nAfter[^2].\n\n[^1]: Note.\n\n[^2]: Two.\n", "Lead.\n\nAfter[^2].\n\n[^2]: Two.\n", "one of two"],
  ]) {
    const s = studio(md);
    s.map.profile = "markdown";
    const ref = s.document.querySelector('main [data-md-fn="1"]');
    const host = ref.closest("[data-ge-block]");
    ref.remove();
    removeUnit(s.note("1"));
    const out = s.commit();
    assert.ok(!out.written.refused, `${label}: written (${JSON.stringify(out.written.refused)})`);
    agrees(s.last);
    assert.equal(out.written.file, expected, label);
    assert.ok(host.isConnected && host.hasAttribute("data-ge-new"), `${label}: its paragraph kept on the page, made there`);
    host.textContent = "Typed.";
    assert.equal(s.commit().written.file, expected.replace("Lead.\n\n", "Lead.\n\nTyped.\n\n"), `${label}: typed in, written where it stood`);
  }
  // A new one: its reference where the caret is, its definition at the file's end.
  change(NOTES, (s) => {
    s.host("Words").append(reference(s, "1"));
    const note = s.document.createElement("div");
    const made = newHost(s.document, "paragraph");
    Object.assign(note, { className: "doc-md-footnote" });
    for (const [name, value] of [["data-ge-new", ""], ["data-ge-type", "mdFootnote"], ["data-ge-unit-kind", "mdFootnote"], ["data-ge-box", ""], ["data-ge-box-kind", "mdFootnote"], ["data-ge-pure", ""], ["data-md-footnote", "1"]]) note.setAttribute(name, value);
    note.append(made);
    s.area().append(note);
  }, "Words[^a] and[^b].[^1]\n\n[^a]: Alpha.\n\n[^b]: Beta.\n\nAfter.\n\n[^1]: \n", "a new footnote: [^1] where it was put, [^1]: at the file's end");
  // The first of a file: the area made with it.
  change("Plain words.\n", (s) => {
    s.host("Plain").append(reference(s, "1"));
    const area = s.document.createElement("section");
    area.className = "doc-md-footnotes";
    for (const [name, value] of [["data-ge-new", ""], ["data-ge-type", "mdFootnotes"], ["data-ge-unit-kind", "mdFootnotes"], ["data-ge-box", ""], ["data-ge-box-kind", "mdFootnotes"], ["data-ge-pure", ""]]) area.setAttribute(name, value);
    area.append(newNote(s, "1", "The first."));
    s.document.querySelector("main").append(area);
  }, "Plain words.[^1]\n\n[^1]: The first.\n", "the first footnote of a file: the area made with it");
  // Put in front of the others: numbered first, the page's area as it was (its script orders it), nothing moved.
  {
    const s = change(NOTES, (s) => { s.host("Words").prepend(reference(s, "1")); s.area().append(newNote(s, "1", "Front.")); }, "[^1]Words[^a] and[^b].\n\n[^a]: Alpha.\n\n[^b]: Beta.\n\nAfter.\n\n[^1]: Front.\n", "a footnote referred to first: written at the end all the same");
    assert.deepEqual(s.view.notes, ["1", "a", "b"], "the new view numbers it first");
    assert.deepEqual([...s.area().children].map((note) => note.getAttribute("data-md-footnote")), ["a", "b", "1"], "the page's area as it was");
    s.host("Front.").textContent = "Front!";
    s.host("Beta.").textContent = "Beta!";
    const next = s.commit();
    assert.ok(!next.written.refused, "a later commit of that page: written");
    assert.equal(next.written.file, "[^1]Words[^a] and[^b].\n\n[^a]: Alpha.\n\n[^b]: Beta!\n\nAfter.\n\n[^1]: Front!\n", "each where the file has it");
  }
  // Written one right under another: the new one so too.
  change("A[^1] b[^2].\n\n[^1]: one\n[^2]: two\n", (s) => { s.host("A").append(reference(s, "3")); s.area().append(newNote(s, "3", "three")); }, "A[^1] b[^2].[^3]\n\n[^1]: one\n[^2]: two\n[^3]: three\n", "after footnotes written one under another: right under them");
  // Deleted, then put back by undo: the very bytes, where they were.
  for (const md of [NOTES, "Words[^a] and[^b].\n\n[^a]: Alpha.\n[^b]: Beta.\n\nAfter.\n", "Words[^a] and[^b].\n\nMid.\n\n[^a]: Alpha.\n    more\n\n    Two.\n\nAfter.\n\n[^b]: Beta.\n"]) {
    const s = studio(md);
    const note = s.note("a");
    const [place, next] = [note.parentElement, note.nextSibling];
    const ref = s.host("Words").querySelector('[data-md-fn="a"]');
    const [refPlace, refNext] = [ref.parentNode, ref.nextSibling];
    removeUnit(note);
    ref.remove();
    const first = s.commit();
    assert.ok(!first.written.refused && !first.written.file.includes("Alpha"), "deleted");
    place.insertBefore(note, next);
    refPlace.insertBefore(ref, refNext);
    const again = s.commit();
    assert.ok(!again.written.refused, `put back: written (${JSON.stringify(again.written.refused)})`);
    assert.equal(again.written.file, md, "put back: the file as it was, byte for byte");
  }
}

console.log("markdown-footnotes: ok");
