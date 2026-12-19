import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { JSDOM } from "jsdom";

// Footnotes copied with the words that refer to them (docs/editor.md "Copying text", "Footnotes in a Gallery document"): the
// clipboard's own data carries each footnote its words refer to (components/footnote/copy.mjs, asked by the clipboard through
// the page object), and a paste into another
// document brings them, each under its own label where that is free there, else the first whole number free, the references
// made anew as the page makes one (components/footnote/page.mjs pasteNotes; the references an Agent wrote without data-md
// committed as any); one step, which undo takes back whole; a copy of before (no footnotes) pasted as before, its references
// their labels' words; in its own document a reference names its footnote as before. The page's footnotes object, the
// clipboard and the commits run in jsdom, each document's own.

// The page's globals, a browser's window's, in place before the page's modules load (frames.mjs observes the page at its
// start): set again to the window of the document worked on (use).
const PAGE_GLOBALS = ["document", "window", "Node", "Element", "HTMLElement", "Range", "Event", "CustomEvent", "getSelection", "addEventListener", "removeEventListener", "getComputedStyle", "MutationObserver", "localStorage", "innerHeight", "innerWidth", "DOMParser", "NodeFilter", "CSS", "location"];
const ADDRESS = "http://127.0.0.1:4400/notes.html";
// (Node's own, given back as the file ends: the other files of a run in one process, tests/unit/run.mjs, find them as they were.)
const SET = [...PAGE_GLOBALS, "requestAnimationFrame", "cancelAnimationFrame", "matchMedia", "ResizeObserver"];
const saved = Object.fromEntries(SET.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
const windows = [];
const globalsOf = (window) => {
  for (const name of PAGE_GLOBALS) {
    let value = window[name];
    if (typeof value === "function" && !/^[A-Z]/.test(name)) value = value.bind(window);
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  }
};
const blank = new JSDOM("<main></main>", { url: ADDRESS }).window;
windows.push(blank);
globalsOf(blank);
// No frame is drawn: what waits for one (the numbers' sheet, the overlays) never runs, nothing left to run once the file ends.
globalThis.requestAnimationFrame = () => 0;
globalThis.cancelAnimationFrame = () => {};
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };

const { captureLayout, ownHTML, prepareBlock, setOwnHTML } = await import("../../src/editor/page/core.mjs");
const { createCommits } = await import("../../src/editor/page/commit.mjs");
const { commitEdits, hashOf, instrument } = await import("../../src/editor/source.mjs");
const { htmlFormat } = await import("../../src/editor/formats.mjs");
const { withNeededKitTags } = await import("../../src/render/assets.mjs");
const { footnoteFixes } = await import("../../src/render/footnotes.mjs");
const { parseReport } = await import("../../src/render/report-tree.mjs");
const { create: footnotePage } = await import("../../src/editor/components/footnote/page.mjs");
const { connectPages } = await import("../../src/editor/page/page-objects.mjs");
const { createClipboard } = await import("../../src/editor/page/clipboard/index.mjs");
const { MIME } = await import("../../src/editor/page/clipboard/own/index.mjs");
const { carriedNotes, firstLine, footnotesCopied, referredIn } = await import("../../src/editor/components/footnote/copy.mjs");

const seal = (source) => hashOf(`test:${source}`);
const hash8 = (text) => createHash("sha256").update(text).digest("hex").slice(0, 8);
const ref = (label) => `<span class="doc-md-atom" data-md-kind="footnote" data-md-fn="${label}"><sup>${label}</sup></span>`;
// A reference as the page makes one: its hash in data-md.
const made = (label) => `<span class="doc-md-atom" data-md-kind="footnote" data-md="${hash8(`[^${label}]`)}" data-md-fn="${label}"><sup>${label}</sup></span>`;
const doc = (body) => `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="gallery:format" content="1">
<title>脚注</title>
</head>
<body>
<main class="doc-page">
  <header class="doc-header"><h1 class="doc-title">脚注</h1></header>
${body}</main>
</body>
</html>
`;
// An Agent's document: its references without data-md; a footnote of two blocks (a paragraph and a list), one no copy names.
const FIRST = doc(`  <p>甲文说到一${ref("1")}，又说到注${ref("note")}。</p>
  <p>甲文第二段。</p>
  <section class="doc-md-footnotes">
    <div class="doc-md-footnote" data-md-footnote="1"><p>甲文的第一条脚注。</p></div>
    <div class="doc-md-footnote" data-md-footnote="note"><p>甲文的注，第一段。</p><ul><li>注里的列表</li></ul></div>
    <div class="doc-md-footnote" data-md-footnote="2"><p>没有被复制的。</p></div>
  </section>
`);
// Another document, its footnote 1 taken.
const SECOND = doc(`  <p>乙文原有的话${ref("1")}。</p>
  <p>乙文结尾段</p>
  <section class="doc-md-footnotes">
    <div class="doc-md-footnote" data-md-footnote="1"><p>乙文自己的脚注。</p></div>
  </section>
`);
const mainOf = (text) => text.slice(text.indexOf("<main"), text.indexOf("</main>"));

// A history as history.mjs records a structural step (the child lists of the containers named, the text of the blocks named, a
// container the step made empty before it), so that undo puts the very same nodes back; `steps` counts them.
function stepsOf() {
  const steps = [];
  return {
    steps,
    struct(parents, touched, mutate) {
      const before = parents.map((parent) => [parent, [...parent.childNodes]]);
      const texts = touched.map((node) => [node, ownHTML(node)]);
      const result = mutate();
      if (!result) return null;
      steps.push({ before: [...before, ...(result.created ?? []).filter((node) => !parents.includes(node)).map((node) => [node, []])], texts });
      return result;
    },
    undo() {
      const step = steps.pop();
      for (const [parent, nodes] of step.before) parent.replaceChildren(...nodes);
      for (const [node, html] of step.texts) setOwnHTML(node, html);
    },
  };
}

// A Gallery document (`file`, its file id `id`) on its editing page in jsdom: its commits written by the HTML format, its
// footnotes' page object and its clipboard (the history a stepsOf), use() making its window the page's.
function studio(file, id) {
  const format = htmlFormat({ finish: withNeededKitTags });
  const s = { file, format, said: [] };
  s.view = format.view(file);
  const { html, map } = instrument(s.view.text);
  s.window = new JSDOM(html, { url: ADDRESS }).window;
  windows.push(s.window);
  const { document } = s.window;
  document.querySelector("main").setAttribute("data-doc-file", id); // what the clipboard names it by (own/describe.mjs reportOf)
  const baselines = new Map();
  for (const block of map.blocks) baselines.set(block.id, prepareBlock(document.querySelector(`[data-ge-block="${block.id}"]`), block));
  let layout = captureLayout(document, map);
  Object.assign(s, { document, map, baselines, opening: s.view.text, history: stepsOf() });
  s.use = () => {
    globalsOf(s.window);
    connectPages(s.pages);
  };
  s.use();
  const say = (text) => s.said.push(text);
  s.pages = { footnote: footnotePage({ map: { ...map, slug: id }, struct: (...args) => s.history.struct(...args), say }) };
  connectPages(s.pages);
  s.clipboard = createClipboard({ editing: () => true, blocks: () => ({ picked: [], select() {}, folds: { takenWith: (picked) => picked } }), struct: (...args) => s.history.struct(...args), recordText() {}, say });
  s.commits = createCommits({ root: document, map, baselines, units: new Map(), boxes: new Map(), getLayout: () => layout, setLayout: (next) => (layout = next) });
  s.commit = () => {
    const built = s.commits.build();
    if (!built) return null;
    const receipt = commitEdits({ current: s.view.text, ...built.request, opening: s.opening, seal });
    const written = format.put(s.file, s.view, receipt.text);
    if (!written.refused) {
      s.file = written.file;
      s.view = format.view(written.file);
      s.commits.apply(built.pending, receipt);
      s.opening = s.view.text;
    }
    return { receipt, written };
  };
  s.host = (words) => [...document.querySelectorAll("[data-ge-block], [data-ge-new]")].find((node) => node.textContent.includes(words) && !node.querySelector("[data-ge-block], [data-ge-new]"));
  s.references = () => [...document.querySelectorAll('main .doc-md-atom[data-md-kind="footnote"]')].map((node) => node.getAttribute("data-md-fn"));
  s.notes = () => [...document.querySelectorAll("main .doc-md-footnote")].map((node) => `${node.getAttribute("data-md-footnote")}:${node.textContent.replace(/\s+/g, "")}`);
  return s;
}
const statuses = (out) => (out.receipt.texts ?? []).map((text) => text.status);

// What the clipboard holds: { type: value }, as a DataTransfer.
function transfer(values = {}) {
  const data = { ...values };
  return { setData: (type, value) => void (data[type] = value), getData: (type) => data[type] ?? "", get types() { return Object.keys(data); }, files: [], data };
}
// The words from `from` to `to` (both in the text block holding `from`, `to` its last words) copied as the page copies them.
function copyWords(s, from, to) {
  s.use();
  const host = s.host(from);
  const range = s.document.createRange();
  const walker = s.document.createTreeWalker(host, 4);
  for (let node; (node = walker.nextNode());) {
    if (node.data.includes(from)) range.setStart(node, node.data.indexOf(from));
    if (node.data.includes(to)) range.setEnd(node, node.data.indexOf(to) + to.length);
  }
  s.window.getSelection().removeAllRanges();
  s.window.getSelection().addRange(range);
  const data = transfer();
  s.clipboard.copy({ type: "copy", clipboardData: data, preventDefault() {} });
  return data.data;
}
// What the clipboard holds (`values`) pasted at the end of the text block holding `words`.
async function pasteAtEnd(s, words, values) {
  s.use();
  const host = s.host(words);
  const range = s.document.createRange();
  range.selectNodeContents(host);
  range.collapse(false);
  s.window.getSelection().removeAllRanges();
  s.window.getSelection().addRange(range);
  await s.clipboard.paste({ clipboardData: transfer(values), target: host, preventDefault() {} });
}

// ---------- what the clipboard carries ----------
{
  const s = studio(FIRST, "a".repeat(26));
  assert.deepEqual([...referredIn(`<p>一${ref("x")}二${made("1")}${ref("x")}</p>`)], ["x", "1"], "the labels referred to, in order, each once");
  assert.deepEqual([...referredIn([{ type: "paragraph", html: `一${ref("a")}` }, { type: "bullets", blocks: [{ type: "item", html: `二${ref("b")}` }] }])], ["a", "b"], "in blocks at any depth");
  assert.deepEqual([...referredIn("<p>没有角标</p>")], [], "none");
  const copied = copyWords(s, "说到一", "。");
  const payload = JSON.parse(copied[MIME]);
  assert.ok(payload.html.includes('data-md-fn="1"') && payload.html.includes('data-md-fn="note"'), `the words with their references: ${payload.html}`);
  assert.deepEqual(payload.footnotes.map((note) => note.label), ["1", "note"], "the footnotes they refer to, in order; the one no copy names left");
  assert.deepEqual(payload.footnotes[0].blocks, [{ type: "paragraph", html: "甲文的第一条脚注。" }], "a footnote's blocks described as a copy of blocks");
  assert.equal(payload.footnotes[1].blocks.length, 2, "both blocks of the footnote of two");
  assert.ok(JSON.stringify(payload.footnotes[1].blocks[1]).includes("注里的列表"), JSON.stringify(payload.footnotes[1].blocks));
  assert.ok(!copied["text/html"].includes("甲文的第一条脚注") && !copied["text/plain"].includes("甲文的第一条脚注"), "other programs get none of it");
  assert.deepEqual(footnotesCopied(s.document, { html: "<p>没有角标</p>" }), [], "words referring to none: none carried");
  assert.equal(copyWords(s, "甲文第二段", "第二段")[MIME].includes("footnotes"), false, "nor a key for them");
}

// ---------- the footnotes carried, checked ----------
{
  studio(FIRST, "c".repeat(26)); // (a page's window for the checks' parsing)
  assert.deepEqual(carriedNotes({ v: 1, html: "x" }), [], "an old copy: none");
  assert.deepEqual(carriedNotes({ footnotes: "x" }), [], "not a list: none");
  const notes = carriedNotes({ footnotes: [
    { label: 5, blocks: [{ type: "paragraph", html: "数字" }] },
    { label: "", blocks: [{ type: "paragraph", html: "空" }] },
    { label: "x".repeat(65), blocks: [{ type: "paragraph", html: "长" }] },
    { label: "ok", blocks: [{ type: "paragraph", html: "好的" }] },
    { label: "ok", blocks: [{ type: "paragraph", html: "重复" }] },
    { label: "bad", blocks: [{ type: "paragraph", html: 5 }] },
    { label: "copy", blocks: [{ type: "copy", kind: "chart", unit: 1, report: "r", text: "t", html: "<div></div>" }] },
    { label: "empty", blocks: [] },
    { label: "items", blocks: [{ type: "item", html: "一项", list: "bullets" }, { type: "item", html: "二项", list: "bullets" }] },
  ] });
  assert.deepEqual(notes.map((note) => note.label), ["ok", "empty", "items"], `each that fails left out alone: ${JSON.stringify(notes)}`);
  assert.deepEqual(notes[1].blocks, [{ type: "paragraph", html: "" }], "one of no blocks: an empty first line");
  assert.equal(notes[2].blocks[0].type, "paragraph", "a paragraph first");
  assert.ok(notes[2].blocks[1].type === "bullets" && notes[2].blocks[1].blocks.length === 2, `items alone in their list: ${JSON.stringify(notes[2].blocks)}`);
  assert.deepEqual(firstLine([{ type: "paragraph", html: "a" }]), [{ type: "paragraph", html: "a" }], "a paragraph first already: as it is");
}

// ---------- pasted into another document ----------
{
  const first = studio(FIRST, "a".repeat(26));
  const copied = copyWords(first, "说到一", "。");
  const second = studio(SECOND, "b".repeat(26));
  const before = second.document.querySelector("main").innerHTML;
  await pasteAtEnd(second, "乙文结尾段", copied);
  assert.deepEqual(second.references(), ["1", "2", "note"], "its 1 taken here: the next whole number; note free: its own");
  assert.deepEqual(second.notes(), ["1:乙文自己的脚注。", "2:甲文的第一条脚注。", "note:甲文的注，第一段。注里的列表"], "the footnotes with them, at their numbers' places");
  const chips = [...second.document.querySelectorAll('main p .doc-md-atom[data-md-kind="footnote"]')].slice(1);
  assert.deepEqual(chips.map((chip) => [chip.getAttribute("data-md"), chip.hasAttribute("data-ge-atom")]), [[hash8("[^2]"), true], [hash8("[^note]"), true]], "the references made anew: their hashes, the page's chips");
  assert.equal(second.history.steps.length, 1, "one step");
  // Undo: all of it gone, the page as it was.
  second.history.undo();
  assert.deepEqual([second.references(), second.notes()], [["1"], ["1:乙文自己的脚注。"]], "undo: the references and the footnotes gone");
  assert.equal(second.document.querySelector("main").innerHTML, before, "the page as it was");
  // Pasted again and committed: the references the Agent wrote without data-md written with it, the footnotes written.
  await pasteAtEnd(second, "乙文结尾段", copied);
  const out = second.commit();
  assert.ok(out && !out.written.refused && !statuses(out).includes("refused"), `committed: ${out && JSON.stringify(statuses(out))}`);
  assert.deepEqual(statuses(out).filter((status) => !["ok", "applied"].includes(status)), [], `nothing held: ${JSON.stringify(out.receipt.texts)}`);
  const main = mainOf(out.written.file);
  assert.ok(main.includes(`乙文结尾段说到一${made("2")}，又说到注${made("note")}`), `the references written as the page makes them: ${main}`);
  assert.ok(main.includes(`乙文原有的话${ref("1")}。`), "the document's own as it was");
  assert.match(main, /data-md-footnote="1"[^>]*>\s*<p[^>]*>乙文自己的脚注。<\/p>\s*<\/div>\s*<div class="doc-md-footnote" data-md-footnote="2"[^>]*>\s*<p[^>]*>甲文的第一条脚注。<\/p>\s*<\/div>\s*<div class="doc-md-footnote" data-md-footnote="note"[^>]*>\s*<p[^>]*>甲文的注，第一段。<\/p>\s*<ul[^>]*>\s*<li[^>]*>注里的列表<\/li>/, `the footnotes written in their order: ${main}`);
  assert.deepEqual(footnoteFixes(parseReport(out.written.file)), [], "gallery check says nothing of them");
  // Pasted once more: the labels taken now by what came before, the next numbers.
  await pasteAtEnd(second, "乙文结尾段", copied);
  assert.deepEqual(second.references(), ["1", "2", "note", "3", "4"], "pasted again: new footnotes, numbers free");
  assert.deepEqual(second.notes().slice(3), ["3:甲文的第一条脚注。", "4:甲文的注，第一段。注里的列表"], "with them");
}

// ---------- a copy of before, a label the page cannot have, a reference of no footnote carried ----------
{
  const first = studio(FIRST, "a".repeat(26));
  const copied = copyWords(first, "说到一", "。");
  const old = JSON.parse(copied[MIME]);
  delete old.footnotes;
  const second = studio(SECOND, "b".repeat(26));
  await pasteAtEnd(second, "乙文结尾段", { ...copied, [MIME]: JSON.stringify(old) });
  assert.deepEqual([second.references(), second.notes()], [["1"], ["1:乙文自己的脚注。"]], "a copy of before: no reference, no footnote made");
  assert.ok(second.host("乙文结尾段").textContent.includes("乙文结尾段说到一1，又说到注note"), `its references their labels' words: ${second.host("乙文结尾段").innerHTML}`);
  const out = second.commit();
  assert.ok(out && !out.written.refused && !statuses(out).includes("refused"), "committed");
  // A label a new footnote may not have (GitHub's take capitals): a number, though it is free.
  const third = studio(SECOND, "d".repeat(26));
  const capital = { v: 1, report: "a".repeat(26), html: `大写${ref("Big")}和${ref("Big")}`, footnotes: [{ label: "Big", blocks: [{ type: "paragraph", html: "大写的脚注" }] }] };
  await pasteAtEnd(third, "乙文结尾段", { [MIME]: JSON.stringify(capital), "text/plain": "大写和" });
  assert.deepEqual([third.references(), third.notes()], [["1", "2", "2"], ["1:乙文自己的脚注。", "2:大写的脚注"]], "a capital label: a number; two references to it, one footnote");
}

// ---------- pasted in its own document ----------
{
  const first = studio(FIRST, "a".repeat(26));
  const copied = copyWords(first, "说到一", "。");
  await pasteAtEnd(first, "甲文第二段", copied);
  assert.deepEqual(first.references(), ["1", "note", "1", "note"], "the same labels: they name its footnotes");
  assert.deepEqual(first.notes().map((note) => note.split(":")[0]), ["1", "note", "2"], "no footnote added");
  const out = first.commit();
  assert.ok(out && !out.written.refused && !statuses(out).includes("refused"), "committed");
  assert.ok(mainOf(out.written.file).includes(`甲文第二段。说到一${made("1")}，又说到注${made("note")}`), mainOf(out.written.file));
}

for (const window of windows) window.close();
for (const [name, descriptor] of Object.entries(saved)) {
  if (descriptor) Object.defineProperty(globalThis, name, descriptor);
  else delete globalThis[name];
}
connectPages({});
