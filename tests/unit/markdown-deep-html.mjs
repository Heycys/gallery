import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { JSDOM } from "jsdom";
import { captureLayout, prepareBlock } from "../../src/editor/page/core.mjs";
import { createCommits } from "../../src/editor/page/commit.mjs";
import { commitEdits, hashOf, instrument, shownSource } from "../../src/editor/source.mjs";
import { scan } from "../../src/editor/source/blocks.mjs";
import { markdownFindings } from "../../src/formats/markdown/check.mjs";
import { parseMarkdown, put, view } from "../../src/formats/markdown/index.mjs";
import { HTML_DEEPEST, HTML_ELEMENTS_BASE, HTML_OUT_BASE, HTML_OUT_TIMES, sanitizeHtml } from "../../src/formats/markdown/sanitize.mjs";
import { projectRoot } from "../../src/shared/paths.mjs";
import { removeUnit } from "./page-harness.mjs";

// An HTML block of a Markdown file nested too deep or too costly to read (md-fix-html, 2026-12-12; the user's word of that day:
// 嵌套极深的 HTML 块显示成灰色的提示块，原文不动; docs/folders.md "The safe preview", "Read-only blocks"). The sanitizer's bounds
// (src/formats/markdown/sanitize.mjs): HTML_DEEPEST elements open at once and as deep a tree built, elementsMost made in all,
// outMost characters of safe HTML, 500 attributes on a tag; past one the block is `limited`, stopped as soon as it is seen,
// 8,500 <div>s in milliseconds. Its view: a read-only block whose inside is an empty div.doc-md-limit (the kit's stylesheet
// writes the grey line's words), nothing of its HTML and no words; the editor's fixed point kept. Through the real page
// (jsdom) and the real engine written back by put: the words beside it typed, the block moved, deleted and put back, its inside
// changed (refused), each leaving its source byte for byte. `gallery check` says it, `gallery read --format markdown` gives it
// as it is. Within the bounds, side by side, linear (2 MB of <p>s or <span>s, 13 and 53 s before).

const options = (dialect = {}) => ({ doc: "abcd1234", name: "note.md", dialect });
const seal = (source) => hashOf(`test:${source}`);
const nest = (depth, tag = "div", inside = "深处的字") => `<${tag}>`.repeat(depth) + inside + `</${tag}>`.repeat(depth);
const timed = (run) => {
  const at = performance.now();
  const value = run();
  return { value, ms: performance.now() - at };
};

// ---------- the bounds ----------
{
  const shown = sanitizeHtml(nest(HTML_DEEPEST - 1), { words: true });
  assert.ok(!shown.limited && shown.shows && shown.words.length === 1, `${HTML_DEEPEST - 1} <div>s nested: shown, its words edited`);
  assert.deepEqual(sanitizeHtml(nest(HTML_DEEPEST), { words: true }), { html: "", words: [], shows: false, limited: "deep" }, `${HTML_DEEPEST}: past the bound, nothing built`);
  const deep = timed(() => sanitizeHtml(nest(8500), { words: true }));
  assert.equal(deep.value.limited, "deep", "8,500 <div>s nested (the stack overflowed before)");
  assert.ok(deep.ms < 200, `stopped as soon as it is seen: ${deep.ms.toFixed(1)} ms`);
  assert.equal(sanitizeHtml(nest(100000, "span", "x"), { inline: true }).limited, "deep", "100,000 <span>s amid words");
  // Nests of every kind count alike: tables (a table, its body, a row, a cell each), lists, quotes, details, SVG and MathML
  // (dropped whole, but read first).
  for (const [html, label] of [
    ["<table><tr><td>".repeat(64) + "x", "64 tables nested (256 elements open)"],
    ["<ul><li>".repeat(128) + "x", "128 lists nested"],
    ["<blockquote>".repeat(300) + "x", "300 quotes"],
    ["<details><summary>s</summary>".repeat(300) + "x", "300 details"],
    ["<svg>" + "<g>".repeat(300) + "</svg>", "an SVG of 300 groups nested"],
    ["<math>" + "<mrow>".repeat(300) + "</math>", "MathML of 300 rows nested"],
    ["<b>".repeat(400) + "x", "400 formats nested"],
  ]) assert.equal(sanitizeHtml(html).limited, "deep", label);
  // Ordinary nests, far within: a table in a table in a disclosure, an SVG icon, lists five deep.
  for (const html of [
    "<details><summary>表</summary><table><tr><td><table><tr><td><b>内</b></td></tr></table></td></tr></table></details>",
    '<p align="center"><svg width="16" viewBox="0 0 16 16"><g><g><path d="M0 0h16v16z"/></g></g></svg> 图标</p>',
    "<ul><li>1<ul><li>2<ul><li>3<ul><li>4<ul><li>5</li></ul></li></ul></li></ul></li></ul></li></ul>",
  ]) assert.ok(!sanitizeHtml(html, { words: true }).limited, `within: ${html.slice(0, 40)}`);

  // Elements made again: formats left open, each with an attribute of its own, remade in every paragraph after them (parse5's
  // reconstruction: 200 of them in 400 paragraphs are 80,000 elements of 4 KB).
  const remade = "<p>" + Array.from({ length: 200 }, (_, index) => `<b title="${index}">`).join("") + "x" + "<p>y".repeat(400);
  const costly = timed(() => sanitizeHtml(remade, { words: true }));
  assert.equal(costly.value.limited, "costly", `elements past ${HTML_ELEMENTS_BASE} and one for each character: costly`);
  assert.ok(costly.ms < 2000, `stopped at the bound: ${costly.ms.toFixed(0)} ms`);
  // The safe HTML past its bound: a link of a 4,000-character title remade in each of 100 paragraphs (a few elements, 400 KB).
  const long = `<p><a title="${"t".repeat(4000)}">a` + "<p>b".repeat(100);
  assert.ok(long.length * HTML_OUT_TIMES + HTML_OUT_BASE < 100 * 4000, "the case is past the bound of the safe HTML");
  assert.equal(sanitizeHtml(long).limited, "costly", "the safe HTML past its length's bound: costly");
  assert.ok(!sanitizeHtml(`<p><a title="${"t".repeat(4000)}">a` + "<p>b".repeat(3)).limited, "a few remade: shown");
  // A tag of 501 attributes (parse5 looks each name up among those before it).
  const crowd = `<p ${Array.from({ length: 501 }, (_, index) => `a${index}=x`).join(" ")}>x</p>`;
  assert.equal(sanitizeHtml(crowd).limited, "costly", "501 attributes on one tag");

  // Side by side within the bounds: linear (parse5's getFragment() took them out one at a time: 13 s for 2 MB of <p>, 53 s of <span>).
  for (const [piece, label] of [["<p>word</p>", "<p>"], ["<span>w</span>", "<span>"]]) {
    const html = piece.repeat(Math.floor((2048 * 1024) / piece.length));
    const flat = timed(() => sanitizeHtml(html));
    assert.ok(!flat.value.limited && flat.value.shows, `2 MB of ${label}: shown`);
    assert.ok(flat.ms < 4000, `2 MB of ${label} side by side: ${flat.ms.toFixed(0)} ms`);
  }
  const words = timed(() => sanitizeHtml("<p>word</p>".repeat(20000), { words: true }));
  assert.equal(words.value.words.length, 20000, "20,000 paragraphs' words");
  assert.ok(words.ms < 2000, `with their words: ${words.ms.toFixed(0)} ms`);
}

// ---------- the view ----------
const DEEP = nest(600);
const MD = `# 深\n\n前一段的字。\n\n${DEEP}\n\n后一段的字。\n`;
function checked(md, label = md.slice(0, 40)) {
  const first = view(md, options());
  assert.equal(view(md, options()).text, first.text, `${label}: the same twice`);
  assert.equal(shownSource(first.text).text, first.text, `${label}: the editor's fixed point`);
  const scanned = scan(first.text);
  assert.ok(scanned.units.every((unit) => unit.blockId), `${label}: an id on every unit`);
  assert.deepEqual(scanned.locks, [], `${label}: no text block locked`);
  assert.equal(put(md, first, first.text).file, md, `${label}: put of the view unchanged gives the file`);
  return first;
}
{
  const shown = checked(MD);
  assert.match(shown.text, /<div class="doc-md-raw" data-md-kind="html" data-md="[0-9a-f]{8}" data-block-id="[a-z][a-z0-9]{7}"><div class="doc-md-limit" contenteditable="false"><\/div><\/div>/, "a read-only block, an empty grey line in it");
  assert.ok(!shown.text.includes("深处的字") && !/<div><div>/.test(shown.text), "nothing of its HTML, none of its words");
  const unit = shown.units.find((each) => MD.slice(each.start, each.end) === DEEP);
  assert.ok(unit, "the block's unit: its source's range exactly");
  // In a quote (its source is not its value: no words anyway), and a deep run of inline HTML amid words (an atom of its source).
  const quoted = checked(`> ${nest(400)}\n`);
  assert.ok(quoted.text.includes('<div class="doc-md-limit" contenteditable="false"></div>'), "in a quote: the grey line");
  // (300 <span>s open in one <b>: parse5 nests them, past HTML_DEEPEST. As many closed, each pair a level of the tree's, are past
  // the parse's own bound first, the paragraph a grey line of its own: tests/unit/markdown-deep.mjs.)
  const inline = checked(`段落里 <b>${"<span>".repeat(300)}x</b> 结束。\n`);
  assert.ok(view(`段落里 ${nest(300, "span", "x")} 结束。\n`, options()).text.includes('data-md-kind="deep"'), "closed, 300 pairs: past the parse's bound");
  assert.ok(!inline.text.includes("<span><span>") && /class="doc-md-atom" data-md-kind="html" data-md="[0-9a-f]{8}" data-md-raw=""/.test(inline.text), "amid words: an atom showing its source as words, never its HTML");
  // gallery check says it.
  const found = markdownFindings(parseMarkdown(MD), shown).filter((each) => each.message.includes("嵌套太深"));
  assert.equal(found.length, 1, "gallery check: one note of it");
  assert.equal(MD.slice(found[0].start, found[0].end), DEEP, "at the block");
  assert.match(found[0].message, /^HTML 块在 Gallery 里改不了（嵌套太深或太复杂，页面上只显示一行灰色的提示，原文不动）/);
}

// ---------- written back through the page: the block's source byte for byte ----------
let lastStudio = null;
function studio(md) {
  lastStudio?.window?.close();
  const state = { md, removed: new Map() };
  lastStudio = state;
  state.view = view(state.md, options());
  const { html, map } = instrument(state.view.text);
  state.window = new JSDOM(html).window;
  const { document } = state.window;
  const baselines = new Map();
  for (const block of map.blocks) baselines.set(block.id, prepareBlock(document.querySelector(`[data-ge-block="${block.id}"]`), block));
  let layout = captureLayout(document, map);
  Object.assign(state, { document, map, baselines });
  state.commits = createCommits({ root: document, map, baselines, units: new Map(), boxes: new Map(), getLayout: () => layout, setLayout: (next) => (layout = next) });
  state.opening = state.view.text;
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
  state.host = (words) => [...document.querySelectorAll("[data-ge-block]")].find((node) => node.textContent.includes(words));
  state.unit = (words) => state.host(words).closest("[data-ge-unit]");
  state.deep = () => document.querySelector(".doc-md-limit").parentElement;
  return state;
}
{
  // The words after it typed: that paragraph alone, the block as it was.
  const typed = studio(MD);
  typed.host("后一段").textContent = "后一段的字，改过。";
  assert.ok(!typed.commit().written.refused);
  assert.equal(typed.md, MD.replace("后一段的字。", "后一段的字，改过。"), "the paragraph beside it typed: only its words");
  assert.ok(typed.md.includes(`\n\n${DEEP}\n\n`), "the block's source byte for byte");
  // And the words before it, then again: still.
  typed.host("前一段").textContent = "前一段。";
  assert.ok(!typed.commit().written.refused);
  assert.equal(typed.md, MD.replace("后一段的字。", "后一段的字，改过。").replace("前一段的字。", "前一段。"));

  // Moved after the paragraph after it: its source where it went, as written.
  const moved = studio(MD);
  moved.unit("后一段").after(moved.deep());
  assert.ok(!moved.commit().written.refused, JSON.stringify(moved.last.written.refused));
  assert.equal(moved.md, `# 深\n\n前一段的字。\n\n后一段的字。\n\n${DEEP}\n`, "moved whole: its source as written");

  // Its inside changed (words put into the grey line by a script, or a paste): no change of the page's (the inside of a
  // read-only block is none of its blocks), or one refused as read-only; nothing written, and the words beside it typed after
  // it written alone.
  const changed = studio(MD);
  changed.deep().querySelector(".doc-md-limit").textContent = "写进提示里的字";
  const answer = changed.commit();
  assert.ok(!answer || answer.written.refused?.some((each) => each.reason === "readonly"), `its inside changed: nothing to write (${JSON.stringify(answer?.written.refused)})`);
  assert.equal(changed.md, MD, "nothing written");
  changed.host("后一段").textContent = "后一段的字，又改过。";
  const beside = changed.commit();
  assert.ok(beside && !beside.written.refused, JSON.stringify(beside?.written.refused));
  assert.equal(changed.md, MD.replace("后一段的字。", "后一段的字，又改过。"), "the words beside it written alone");
  assert.ok(changed.md.includes(`\n\n${DEEP}\n\n`), "its source byte for byte");

  // Deleted, then put back (the page's undo: options.removed): byte for byte.
  const undone = studio(MD);
  const main = undone.document.querySelector("main");
  const children = [...main.childNodes];
  removeUnit(undone.deep());
  assert.ok(!undone.commit().written.refused);
  assert.equal(undone.md, "# 深\n\n前一段的字。\n\n后一段的字。\n", "deleted: its lines and the blank line after them");
  main.replaceChildren(...children);
  assert.ok(!undone.commit().written.refused, JSON.stringify(undone.last.written.refused));
  assert.equal(undone.md, MD, "put back: byte for byte");
}

// ---------- the commands: gallery read --format markdown gives it as it is, gallery check says it ----------
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gallery-deep-html-"));
  try {
    const file = path.join(dir, "deep.md");
    fs.writeFileSync(file, MD);
    const run = (...args) => spawnSync(process.execPath, [path.join(projectRoot, "src", "cli", "bin.mjs"), ...args], { encoding: "utf8", env: { ...process.env, GALLERY_NO_BROWSER: "1", GALLERY_NO_SYSTEM_OPEN: "1", GALLERY_LANGUAGE: "zh" }, timeout: 60000 });
    const read = run("read", file, "--format", "markdown");
    assert.equal(read.status, 0, read.stderr);
    assert.ok(read.stdout.includes(DEEP), "gallery read --format markdown: the block as the file has it");
    const check = run("check", file);
    assert.match(check.stdout + check.stderr, /嵌套太深或太复杂/, "gallery check: says it");
    assert.equal(fs.readFileSync(file, "utf8"), MD, "neither command wrote the file");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
console.log("markdown-deep-html: the bounds (deep, costly, linear within), the grey line in the view, the block's source byte for byte through the page's writes, gallery read and check.");
