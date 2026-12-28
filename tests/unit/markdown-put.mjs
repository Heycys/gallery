import "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { JSDOM } from "jsdom";
import { captureLayout, mergeWithPrevious, newFormula, newHost, prepareBlock, splitBlock } from "../../src/editor/page/core.mjs";
import { convertBlock, convertContainer } from "../../src/editor/page/convert.mjs";
import { indentItem, outdentItem } from "../../src/editor/components/list/page.mjs";
import { newCode } from "../../src/editor/components/code/page.mjs";
import { setProfile } from "../../src/editor/page/profile.mjs";
import { formatRange, rangeAt } from "../../src/editor/page/marks.mjs";
import { createCommits } from "../../src/editor/page/commit.mjs";
import { commitEdits, hashOf, instrument } from "../../src/editor/source.mjs";
import { scan } from "../../src/editor/source/blocks.mjs";
import { parseMarkdown, put, view } from "../../src/formats/markdown/index.mjs";
import { REFUSALS } from "../../src/formats/markdown/put.mjs";
import { degradeInline } from "../../src/shared/degrade.mjs";
import { profileOf } from "../../src/shared/profiles.mjs";
import { degradeView } from "../../src/formats/markdown/degrade.mjs";
import { normalForm } from "../../src/formats/markdown/inline.mjs";
import { check, sameWords } from "../../src/formats/markdown/verify.mjs";
import { projectRoot } from "../../src/shared/paths.mjs";
import { removeUnit } from "./page-harness.mjs";

// The Markdown write-back of structural changes (the
// P2a-2 of 10): split, join, move, indent, outdent, turn into, delete, insert, undo a delete, tick a to-do, a table's
// rows and cells, a code block's text and language, links and their definitions, through the real page (in jsdom, as
// tests/unit/commit.mjs and markdown-lens.mjs run it) and the real engine (commitEdits on the view), written into the .md
// by put. The gates of 6: G2 (every block's words changed at random: the .md changes inside that block alone, its view
// the engine's), G3 (random structural changes, each step held to G2's two rules), G4 (random words with ASCII and
// Chinese punctuation and emoji read back as typed; **注意：** bold), G5 (no change: the file byte for byte), a word
// changed in a hard-wrapped file one line of the diff.

const FIXTURES = path.join(projectRoot, "tests", "fixtures", "markdown");
const fixtures = fs.readdirSync(FIXTURES).filter((name) => name.endsWith(".md")).sort();
const read = (name) => fs.readFileSync(path.join(FIXTURES, name), "utf8");
const options = (name = "note.md") => ({ doc: "abcd1234", name });
const seal = (source) => hashOf(`test:${source}`);

// ---------- a page on the view of a .md, its commits written back by put ----------

// One page at a time: a new one closes the window of the one before (jsdom keeps every window it made until closed).
let lastStudio = null;
function studio(md, name = "note.md", dialect = {}) {
  lastStudio?.window?.close();
  const state = { md, name, removed: new Map() };
  lastStudio = state;
  state.reopen = () => {
    state.view = view(state.md, { ...options(name), dialect });
    const { html, map } = instrument(state.view.text);
    state.window?.close(); // the page before: jsdom keeps every window it made until closed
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
  // Build the page's commit, apply it to the view, write it with put; keep the page as the engine left it (the
  // receipt) when written.
  state.commit = () => {
    const built = state.commits.build();
    if (!built) return null;
    const receipt = commitEdits({ current: state.view.text, ...built.request, opening: state.opening, seal });
    const before = state.md;
    const beforeView = state.view;
    const written = put(state.md, state.view, receipt.text, { removed: state.removed });
    state.last = { request: built.request, receipt, written, before, beforeView };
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

// One change through the page: written, to `expected`.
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

// G2's second rule, apart from put's own check: the new file's view (its ids carried over) is the engine's result, unit
// by unit, block by block (as the page would write them: inline.mjs normalForm, a bare address's link by its words; in a
// block put says it normalized, a link the view has and the engine not: an address typed, GFM's autolink, stage P2b).
function agrees({ written, receipt }) {
  const mine = view(written.file, { ...written.view.options, ids: written.view.ids }).text;
  assert.equal(mine, written.view.text, "put's view is the file's");
  const [a, b] = [scan(mine), scan(receipt.text)];
  const order = (scanned) => [...scanned.units].sort((x, y) => x.elStart - y.elStart).map((unit) => `${unit.blockId}:${unit.tag}:${unit.parent === null ? "-" : scanned.units[unit.parent].blockId}`);
  assert.deepEqual(order(a), order(b), "the same units in the same places");
  const normalized = new Set(written.normalized ?? []);
  const sorted = (scanned) => [...scanned.blocks].sort((x, y) => x.innerStart - y.innerStart);
  const loose = sorted(b).map((block) => normalized.has(block.id));
  const blocks = (scanned, text) => sorted(scanned).map((block, order) => {
    const inner = text.slice(block.innerStart, block.innerEnd);
    const code = block.kind === "code" || block.kind === "tex";
    const form = normalForm(inner, { trim: !code }).replace(/a\[href=[^\]]*\]/g, "a");
    return loose[order] ? form.replace(/(^|\/)a(?=\/|\|)/gm, "$1").replace(/\/+(?=\|)/gm, "").replace(/^\/+/gm, "") : form;
  });
  assert.deepEqual(blocks(a, mine), blocks(b, receipt.text), "the same words in every block");
}

// The lines of `before` a write changed: the lines both share at either end left out, an LCS of the rest; their
// indices.
function changedLines(before, after) {
  const [all, other] = [before.split("\n"), after.split("\n")];
  let head = 0;
  while (head < all.length && head < other.length && all[head] === other[head]) head++;
  let tail = 0;
  while (tail < all.length - head && tail < other.length - head && all[all.length - 1 - tail] === other[other.length - 1 - tail]) tail++;
  const [a, b] = [all.slice(head, all.length - tail), other.slice(head, other.length - tail)];
  const n = a.length;
  const m = b.length;
  const table = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) table[i][j] = a[i] === b[j] ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1]);
  const changed = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      i++;
      j++;
    } else if (table[i + 1][j] >= table[i][j + 1]) changed.push(head + i++);
    else j++;
  }
  while (i < n) changed.push(head + i++);
  return changed;
}

// G2's first rule: the units the change did not touch keep their bytes. Touched: a unit whose markup or words differ
// between the view and the engine's result (what it holds counted), one gone, a box whose units changed and its units
// from where its lists part to where they meet again (a move's), a list beside such a change (its marker may change).
// (A line diff cannot say this where lines repeat: the next block's same first line is as good a match.)
function outside({ before, beforeView, written, receipt }) {
  const md = parseMarkdown(before).md;
  const file = parseMarkdown(written.file).md;
  const lineOf = (offset) => md.slice(0, offset).split("\n").length - 1;
  const [was, now] = [scan(beforeView.text), scan(receipt.text)];
  const outer = (scanned, text) => new Map(scanned.units.map((unit) => [unit.blockId, text.slice(unit.node.sourceCodeLocation.startOffset, unit.node.sourceCodeLocation.endOffset).replace(/>\s+</g, "><")]));
  const [a, b] = [outer(was, beforeView.text), outer(now, receipt.text)];
  const kids = (scanned) => {
    const found = new Map();
    for (const unit of [...scanned.units].sort((x, y) => x.elStart - y.elStart)) {
      const parent = unit.parent === null ? "main" : scanned.units[unit.parent].blockId;
      found.set(parent, [...(found.get(parent) ?? []), unit.blockId]);
    }
    return found;
  };
  const [ka, kb] = [kids(was), kids(now)];
  const tags = new Map(was.units.map((unit) => [unit.blockId, unit.tag]));
  const touched = new Set();
  const parentOf = new Map(was.units.map((unit) => [unit.blockId, unit.parent === null ? null : was.units[unit.parent].blockId]));
  for (const [id, html] of a) {
    if (b.get(id) !== html) touched.add(id);
  }
  // A box whose units changed: it, and its units from the first place its lists part to the last (a move's).
  for (const parent of new Set([...ka.keys(), ...kb.keys()])) {
    const [x, y] = [ka.get(parent) ?? [], kb.get(parent) ?? []];
    if (JSON.stringify(x) === JSON.stringify(y)) continue;
    touched.add(parent);
    let head = 0;
    while (head < x.length && head < y.length && x[head] === y[head]) head++;
    let tail = 0;
    while (tail < x.length - head && tail < y.length - head && x[x.length - 1 - tail] === y[y.length - 1 - tail]) tail++;
    for (const id of x.slice(head, x.length - tail)) touched.add(id);
    // A list beside the change may take the other marker, so as not to run into a list now beside it (4 of the plan).
    for (const id of [x[head - 1], x[x.length - tail]]) if (id && /^(?:ul|ol)$/.test(tags.get(id) ?? "")) touched.add(id);
  }
  // Every other unit that holds no unit keeps its bytes: its source (an item's past its marker and box, each line's prefix of
  // spaces and > aside, which a list's numbers and a moved container may change) is in the new file as often as such
  // units held it before. The count of those lost (0 when the write kept to its units).
  void lineOf;
  const strip = (text) => text.split("\n").map((line) => line.replace(/^[ \t>]*/, "")).join("\n");
  const changedSelf = (id) => touched.has(id) && (!ka.has(id) || !b.has(id));
  const within = (id) => {
    for (let at = id; at; at = parentOf.get(at)) if (changedSelf(at) || (at !== id && touched.has(at) && !/^(?:ul|ol|li|blockquote)$/.test(tags.get(at) ?? ""))) return true;
    return false;
  };
  const want = new Map();
  beforeView.units.forEach((unit, ordinal) => {
    if (touched.has(unit.id) || within(unit.id) || beforeView.units.some((each) => each.parent === ordinal)) return;
    const start = unit.type === "listItem" ? md.slice(unit.start).match(/^(?:[-+*]|\d{1,9}[.)])[ \t]*(?:\[[ xX]\][ \t]*)?/)[0].length + unit.start : unit.start;
    const text = strip(md.slice(start, unit.end)).trim();
    if (text) want.set(text, (want.get(text) ?? 0) + 1);
  });
  const stripped = strip(file);
  let lost = 0;
  for (const [text, count] of want) {
    let found = 0;
    for (let at = stripped.indexOf(text); at >= 0 && found < count; at = stripped.indexOf(text, at + 1)) found++;
    lost += count - found;
  }
  return lost;
}

// ---------- the structural changes, one by one ----------

const MD = "# T\n\nPara one here.\n\nPara two.\n\n- a\n- b\n  - b1\n- c\n\n1. x\n2. y\n3. z\n\n- [ ] t1\n- [x] t2\n\n> quoted\n> more\n\n| h1 | h2 |\n|---|---|\n| c1 | c2 |\n\n```js\ncode\n```\n";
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
{
  change(MD, (s) => split(s, "Para one", 5), MD.replace("Para one here.", "Para\n\none here."), "split: the paragraph cut where the caret was, a blank line between");
  change(MD, (s) => mergeWithPrevious(s.host("Para two.")), MD.replace("Para one here.\n\nPara two.", "Para one here.Para two."), "join: the second's first line onto the first's last");
  change(MD, (s) => convertBlock(s.host("Para two."), "heading2"), MD.replace("\nPara two.", "\n## Para two."), "turned into a heading: its words as written");
  for (const [empty, filled] of [["##", "## 字"], ["#####", "##### 字"], ["######  ", "######  字"], ["##### ###", "##### 字 ###"]]) {
    change(empty + "\n\nx\n", (s) => { s.document.querySelector("main > h" + empty.match(/^#+/)[0].length).textContent = "字"; }, filled + "\n\nx\n", "refill an empty heading: " + empty);
  }
  change("## Head\n\nx\n", (s) => convertBlock(s.host("Head"), "paragraph"), "Head\n\nx\n", "a heading turned back");
  change(MD, (s) => removeUnit(s.unit("Para two.")), MD.replace("Para two.\n\n", ""), "deleted: its lines and the blank line after them");
  change(MD, (s) => { const unit = s.unit("Para two."); unit.parentElement.insertBefore(unit, s.unit("Para one")); }, MD.replace("Para one here.\n\nPara two.", "Para two.\n\nPara one here."), "moved: its lines where it went");
  change(MD, (s) => indentItem(s.host("c").closest("li")), MD.replace("  - b1\n- c", "  - b1\n  - c"), "indented: under the item before it, its prefix the nested list's");
  change(MD, (s) => outdentItem(s.host("b1").closest("li")), MD.replace("  - b1", "- b1"), "outdented");
  change("- a\n- b\n  - b1\n- c\n", (s) => convertContainer(s.host("a").closest("ul"), "numbers"), "1. a\n2. b\n   - b1\n3. c\n", "bullets to numbers: each marker, what an item holds moved with its marker's width");
  change(MD, (s) => convertContainer(s.host("a").closest("ul"), "numbers"), MD.replace("- a\n- b\n  - b1\n- c", "1) a\n2) b\n   - b1\n3) c"), "a list turned the kind of the list after it: the other delimiter, so the two stay two");
  change(MD, (s) => s.host("t1").closest("li").setAttribute("data-checked", ""), MD.replace("- [ ] t1", "- [x] t1"), "a to-do ticked: one character");
  change("- [X] done\n- [ ] not\n", (s) => s.host("not").closest("li").setAttribute("data-checked", ""), "- [X] done\n- [x] not\n", "an X stays an X, a new tick an x");
  change(MD, (s) => s.host("t2").closest("li").removeAttribute("data-checked"), MD.replace("- [x] t2", "- [ ] t2"), "untick");
  change(MD, (s) => convertBlock(s.host("y").closest("li"), "paragraph"), MD.replace("1. x\n2. y\n3. z", "1. x\n\ny\n\n1. z"), "an item turned body text: the list split around it, the rest a list from 1");
  change(MD, (s) => convertBlock(s.host("Para two."), "quote"), MD.replace("\nPara two.", "\n> Para two."), "a paragraph turned quote");
  change(MD, (s) => convertBlock(s.host("Para two."), "bullets"), MD.replace("Para two.\n\n- a", "- Para two.\n- a"), "a paragraph turned an item of the list after it");
  change(MD, (s) => convertBlock(s.host("Para two."), "todo"), MD.replace("Para two.\n\n- a", "* [ ] Para two.\n\n- a"), "a new to-do list before a bullet list: the other bullet");
  change(MD, (s) => { const p = newHost(s.document, "paragraph"); p.textContent = "New para"; s.host("Para one here.").after(p); }, MD.replace("Para one here.\n", "Para one here.\n\nNew para\n"), "a new paragraph: one line, blank lines around it");
  change(MD, (s) => { const li = newHost(s.document, "item"); li.textContent = "new item"; s.host("a").closest("li").after(li); }, MD.replace("- a\n", "- a\n- new item\n"), "a new item: its sibling's marker");
  change("- a\n\npara\n\n- b\n", (s) => removeUnit(s.unit("para")), "- a\n\n* b\n", "the block between two lists deleted: the second takes the other bullet, so the two stay two");
  change(MD, (s) => { s.host("Para two.").innerHTML = "Para<br>two."; }, MD.replace("Para two.", "Para\\\ntwo."), "a new hard line break: a backslash");
  // Obsidian's soft breaks shown as breaks (the dialect's `breaks`): a new line break a plain one, the old ones kept.
  const obsidian = studio("one\ntwo\n", "note.md", { breaks: true, wikilinks: true });
  obsidian.host("one").innerHTML = "one<br>two<br>three";
  const plain = obsidian.commit();
  assert.ok(!plain.written.refused, JSON.stringify(plain.written.refused));
  assert.equal(plain.written.file, "one\ntwo\nthree\n", "a new line break in the dialect: a plain line ending");
  change(MD, (s) => { s.host("code").textContent = "code\nmore"; }, MD.replace("code\n```", "code\nmore\n```"), "a code block's new line");
  change(MD, (s) => s.document.querySelector(".doc-code").setAttribute("data-language", "ts"), MD.replace("```js", "```ts"), "a code block's language");
  change("```js title=\"a.js\"\nx\n```\n", (s) => s.document.querySelector(".doc-code").setAttribute("data-language", "ts"), "```ts title=\"a.js\"\nx\n```\n", "only the info string's first word");
  // A code block's title, 显示标题 and wrapping in its fence's info string (0.5.2, notes 6.4: src/shared/code-fence.mjs): each
  // change the bytes it changes, every other attribute as it was.
  const box = (s) => s.document.querySelector(".doc-code");
  const titleOf = (s) => s.document.querySelector(".doc-code > .doc-code-title");
  change("```python title=\"demo.py\" {1,3} wrap=false\nx\n```\n", (s) => { titleOf(s).textContent = "main.py"; }, "```python title=\"main.py\" {1,3} wrap=false\nx\n```\n", "a code title typed: the inside of its quotes alone");
  change("```python title='a \"b\"'\nx\n```\n", (s) => { titleOf(s).textContent = "a \"c\""; }, "```python title='a \"c\"'\nx\n```\n", "a title in single quotes keeps them");
  change("```js title=\"a.js\" showLineNumbers\nx\n```\n", (s) => box(s).removeAttribute("data-language"), "``` title=\"a.js\" showLineNumbers\nx\n```\n", "the language cleared: its attributes stay");
  change("``` title=\"a.js\"\nx\n```\n", (s) => box(s).setAttribute("data-language", "js"), "```js title=\"a.js\"\nx\n```\n", "a language put in before the attributes");
  // 自动识别 on a fence whose language another tool's word follows: that word goes too (else it reads as the language and the
  // check refuses the write: the review of 2026-12-20), the attributes stay (and lines to light, no language since 0.5.5).
  change("```js {1,3}\nx\n```\n", (s) => box(s).removeAttribute("data-language"), "``` {1,3}\nx\n```\n", "the language cleared before lines to light: they stay");
  change("```js showLineNumbers title=\"a\"\nx\n```\n", (s) => box(s).removeAttribute("data-language"), "``` title=\"a\"\nx\n```\n", "the language cleared: the words up to the first attribute");
  change("```js title=\"a.js\"\nx\n```\n", (s) => box(s).classList.add("doc-code--notitle"), "```js title=\"a.js\" showtitle=false\nx\n```\n", "显示标题 off: showtitle=false, the title kept");
  change("```js title=\"a.js\" showtitle=false\nx\n```\n", (s) => box(s).classList.remove("doc-code--notitle"), "```js title=\"a.js\"\nx\n```\n", "显示标题 on again: showtitle=false taken out");
  change("```js\nx\n```\n", (s) => box(s).classList.remove("doc-code--notitle"), "```js title=\"\"\nx\n```\n", "显示标题 on a fence of no title: title=\"\"");
  change("```js title=\"\"\nx\n```\n", (s) => box(s).classList.add("doc-code--notitle"), "```js\nx\n```\n", "显示标题 off of no words: the fence of no title again");
  change("```js title=\"\"\nx\n```\n", (s) => { titleOf(s).textContent = "app.js"; }, "```js title=\"app.js\"\nx\n```\n", "an empty title typed in");
  change("```js\nx\n```\n", (s) => { box(s).classList.remove("doc-code--notitle"); titleOf(s).textContent = "app.js"; }, "```js title=\"app.js\"\nx\n```\n", "shown and named at once");
  change("```js\nx\n```\n", (s) => { box(s).classList.add("doc-code--nowrap"); }, "```js wrap=false\nx\n```\n", "its author's wrapping: wrap=false");
  change("```js wrap=false\nx\n```\n", (s) => { box(s).classList.remove("doc-code--nowrap"); }, "```js\nx\n```\n", "wrap=false taken out");
  change("    x\n", (s) => { box(s).classList.remove("doc-code--notitle"); titleOf(s).textContent = "a"; }, "``` title=\"a\"\nx\n```\n", "an indented block's title: written again fenced");
  {
    // Both kinds of quote: refused (the page lets neither be typed).
    const s = studio("```js title=\"a\"\nx\n```\n");
    titleOf(s).textContent = "a\"b'c";
    const out = s.commit();
    assert.ok(out?.written.refused, "a title of both kinds of quote refused");
  }
  {
    // A new code block as the page makes one (newCode, a Markdown page's profile): its title row shown (the reader's default
    // for a new one), title=""; hidden, the fence of no title; its title and wrapping as a copy brings them.
    const made = (options, expected, label) => {
      try {
        change("a\n", (s) => {
          globalThis.document = s.document;
          setProfile("markdown");
          s.host("a").closest("[data-ge-unit]").after(newCode(s.document, "x", options.title ?? "", "python", null, options));
        }, expected, label);
      } finally {
        setProfile(null);
        delete globalThis.document;
      }
    };
    made({}, "a\n\n```python title=\"\"\nx\n```\n", "a new code block: title=\"\"");
    made({ showTitle: false }, "a\n\n```python\nx\n```\n", "a new code block of no title row: a plain fence");
    made({ title: "demo.py", wrap: false }, "a\n\n```python title=\"demo.py\" wrap=false\nx\n```\n", "a copy's title and wrapping");
    made({ title: "a`b" }, "a\n\n~~~python title=\"a`b\"\nx\n~~~\n", "a new block's title of a backtick: a fence of tildes");
  }
  change("```\nx\n```\n", (s) => { s.host("x").textContent = "x\n```\ny"; }, "````\nx\n```\ny\n````\n", "fences longer than a fence the code holds");
  change("one two\nthree\n\nfour five\nsix\n", (s) => mergeWithPrevious(s.host("four")), "one two\nthreefour five\nsix\n", "joined hard-wrapped paragraphs: the lines after the join as they were");
  change("one two\nthree four\nfive six\n", (s) => split(s, "one", 14), "one two\nthree\n\nfour\nfive six\n", "a hard-wrapped paragraph split: the rest keeps its lines");
  change("- one\n  two\n- three\n  four\n", (s) => mergeWithPrevious(s.host("three")), "- one\n  twothree\n  four\n", "joined items");
  change("a\r\n\r\nb\r\n", (s) => { const p = newHost(s.document, "paragraph"); p.textContent = "mid"; s.host("a").after(p); }, "a\r\n\r\nmid\r\n\r\nb\r\n", "CRLF: a new block's lines end as the file's do");
  change("a\r\n\r\nb\r\n\r\nc\r\n", (s) => removeUnit(s.unit("c")), "a\r\n\r\nb\r\n", "CRLF: the last block gone with the blank line before it, no stray carriage return");
  change("a\r\n\r\nb", (s) => removeUnit(s.unit("b")), "a", "CRLF and no final newline");
  change("a\n\nb", (s) => removeUnit(s.unit("b")), "a", "no final newline: none after a delete");
  change("a\n\nb", (s) => { const p = newHost(s.document, "paragraph"); p.textContent = "c"; s.host("b").after(p); }, "a\n\nb\n\nc", "and none after an insert");
  // The separator can meet a bare CR on its left or a bare LF on its right.
  const insertMid = (anchor, s) => {
    const p = newHost(s.document, "paragraph");
    p.textContent = "mid";
    anchor.after(p);
  };
  const mixedTable = "# A\n\n| a | b |\r\n| - | - |\n| x | y |\r\rz\n";
  change(mixedTable, (s) => insertMid(s.document.querySelector("main table").closest("[data-ge-unit]"), s), mixedTable.replace("\r\rz", "\r\r\nmid\n\rz"), "a new paragraph after a CR-terminated table stays out of the table");
  change("# T\n\none\n\nhead\r## cut\rtail\n", (s) => removeUnit(s.unit("cut")), "# T\n\none\n\nhead\r\r\ntail\n", "removing a heading in mixed lines keeps the paragraphs apart");
  change("# T\r\rone\r\rhead\n\nend\r", (s) => insertMid(s.host("head"), s), "# T\r\rone\r\rhead\n\rmid\r\n\nend\r", "a new CR-terminated paragraph leaves the following blank LF line intact");
  // At the end of a task with nested bullets, Enter creates a task inside that list.
  // The live Markdown page holds the new item until it has words.
  change("- [ ] first\n  - nested\n  - another\n- [X] last\n", (s) => {
    s.map.profile = "markdown";
    const { host, range } = at(s, "first", 5);
    const added = splitBlock(host, range);
    assert.ok(added.hasAttribute("data-md-task"));
    assert.ok(!s.commits.build(), "an empty task waits locally");
    added.textContent = "next";
  }, "- [ ] first\n  - [ ] next\n  - nested\n  - another\n- [X] last\n", "the new task is saved after typing");
  // A delete undone (options.removed): the bytes it had, though the view could be written otherwise.
  const undo = studio("Words *with* odd\\_escapes &amp; refs.\n\nNext.\n");
  const main = undo.document.querySelector("main");
  const children = [...main.childNodes];
  removeUnit(undo.unit("Words"));
  assert.ok(!undo.commit().written.refused);
  assert.equal(undo.md, "Next.\n");
  assert.equal(undo.removed.size, 2, "the deleted unit's bytes kept by the caller's map, and the write");
  undo.removed.delete("writes"); // (the unit's own bytes, as after a write not kept: put.mjs undone)
  main.replaceChildren(...children);
  const back = undo.commit();
  assert.ok(!back.written.refused, JSON.stringify(back.written.refused));
  assert.equal(undo.md, "Words *with* odd\\_escapes &amp; refs.\n\nNext.\n", "undone: byte for byte as it was");
  // An item's delete undone: its own bytes under its list's marker.
  const items = studio("- a\n- b _x_ &amp;\n- c\n");
  const list = items.document.querySelector("main ul");
  const kept = [...list.childNodes];
  removeUnit(items.host("b").closest("li"));
  assert.ok(!items.commit().written.refused);
  assert.equal(items.md, "- a\n- c\n");
  list.replaceChildren(...kept);
  assert.ok(!items.commit().written.refused);
  assert.equal(items.md, "- a\n- b _x_ &amp;\n- c\n", "an item put back as it was");
}

// ---------- the rules of 4 ----------
{
  // Ordered lists: all the same number, counting on from the start, irregular; the first item the start.
  const item = (after) => (s) => {
    const li = newHost(s.document, "item");
    li.textContent = "n";
    s.host(after).closest("li").after(li);
  };
  change("1. a\n1. b\n1. c\n", item("b"), "1. a\n1. b\n1. n\n1. c\n", "all the same: the same");
  change("1. a\n2. b\n3. c\n", item("b"), "1. a\n2. b\n3. n\n4. c\n", "counting: the ones after renumbered, only their numbers");
  change("1. a\n3. b\n7. c\n", item("b"), "1. a\n3. b\n4. n\n7. c\n", "irregular: the one before plus one, nothing else");
  change("1. a\n3. b\n7. c\n", (s) => removeUnit(s.host("a").closest("li")), "1. b\n7. c\n", "the first gone: the next takes the start");
  change("3. a\n4. b\n", (s) => removeUnit(s.host("a").closest("li")), "3. b\n", "the start kept");
  change("8. a\n9. b\n   more of b\n", item("a"), "8. a\n9. n\n10. b\n    more of b\n", "a number one digit wider: its item's lines moved one column");
  // Emphasis beside Chinese punctuation: HTML tags where ** would not hold (on GitHub too); ** where it would.
  change("注意请看这里。\n", (s) => { s.host("注意").innerHTML = "<strong>注意：</strong>请看这里。"; }, "<strong>注意：</strong>请看这里。\n", "**注意：**请看 is no bold on GitHub: <strong>");
  change("注意请看这里。\n", (s) => { s.host("注意").innerHTML = "<strong>注意</strong>请看这里。"; }, "**注意**请看这里。\n", "where ** holds, **");
  change("这是重点内容。\n", (s) => { s.host("这是").innerHTML = "这是<em>“重点”</em>内容。"; }, "这是<em>“重点”</em>内容。\n", "and <em>");
  change("Some _em_ words.\n", (s) => { s.host("Some").innerHTML = "Some <em>em</em> <em>new</em> words."; }, "Some _em_ _new_ words.\n", "a new format written as the document writes it");
  change("Some *em* and __strong__ here.\n", (s) => { s.host("Some").innerHTML = "Some <em>em</em> and <strong>strong</strong> there."; }, "Some *em* and __strong__ there.\n", "the formats there kept as written");
  // Links: an inline link's destination alone; a reference's definition when only it uses it, else an inline link.
  const REF = "See [the guide][g] and [x][g].\n\nOnly [one][o].\n\n[g]: https://g.example\n[o]: https://o.example\n";
  const relink = (words, url) => (s) => [...s.document.querySelectorAll("a")].find((node) => node.textContent === words).setAttribute("href", url);
  change(REF, relink("one", "https://new.example"), REF.replace("[o]: https://o.example", "[o]: https://new.example"), "a definition one link uses: changed there");
  change(REF, relink("the guide", "https://new.example"), REF.replace("[the guide][g]", "[the guide](https://new.example)"), "a definition two use: that link inline");
  change("A [link](https://a.b \"t\") here.\n", relink("link", "https://c.d/x y"), "A [link](<https://c.d/x y> \"t\") here.\n", "an inline link: its destination, the title kept");
  change("Use [Skypack] now.\n\n[Skypack]: https://s.example\n", (s) => { s.document.querySelector("a").textContent = "Skypack CDN"; }, "Use [Skypack CDN][Skypack] now.\n\n[Skypack]: https://s.example\n", "a shortcut reference's words: a full reference to the label");
  // Protected: definitions and comments beside a deleted block stay.
  change("para one\n\n[x]: https://x.y\n\npara two\n", (s) => removeUnit(s.unit("para one")), "[x]: https://x.y\n\npara two\n", "a definition after a deleted block stays");
  change("para one\n\n<!-- note -->\n\npara two\n", (s) => removeUnit(s.unit("para two")), "para one\n\n<!-- note -->\n", "a comment before one stays");
  // Tables: a cell's words, a | in a cell, Shift+Enter's <br>, a new row in the table's way.
  const TABLE = "| a | b |\n|:--|--:|\n| 1 | 2 |\n";
  change(TABLE, (s) => { s.host("2").textContent = "2|3"; }, "| a | b |\n|:--|--:|\n| 1 | 2\\|3 |\n", "a | in a cell: \\|");
  change(TABLE, (s) => { s.host("1").innerHTML = "1<br>one"; }, "| a | b |\n|:--|--:|\n| 1<br>one | 2 |\n", "a line break in a cell: <br>");
  change(TABLE, (s) => {
    const row = s.document.querySelector("tbody tr");
    const made = row.cloneNode(true);
    made.querySelectorAll("td").forEach((cell) => {
      cell.textContent = "n";
      for (const { name } of [...cell.attributes]) if (name.startsWith("data-ge")) cell.removeAttribute(name);
      cell.setAttribute("data-ge-new", "");
    });
    row.after(made);
  }, "| a | b |\n|:--|--:|\n| 1 | 2 |\n| n | n |\n", "a new row: the rows that stayed as written, the new one in their way");
  const fresh = (cell) => {
    for (const { name } of [...cell.attributes]) if (name.startsWith("data-ge")) cell.removeAttribute(name);
    cell.setAttribute("data-ge-new", "");
    return cell;
  };
  change(TABLE, (s) => {
    for (const row of s.document.querySelectorAll("tr")) {
      const made = fresh(row.lastElementChild.cloneNode(false));
      made.textContent = row.parentElement.tagName === "THEAD" ? "c" : "3";
      if (row.parentElement.tagName === "THEAD") made.className = "doc-bold doc-highlight-gray";
      else made.removeAttribute("class");
      row.lastElementChild.after(made);
    }
  }, "| a | b | c |\n|:--|--:|---|\n| 1 | 2 | 3 |\n", "a new column: the delimiter row's cells as written, the new one's ---");
  change(TABLE, (s) => {
    for (const row of s.document.querySelectorAll("tr")) {
      row.firstElementChild.classList.remove("doc-align-left");
      row.firstElementChild.classList.add("doc-align-center");
    }
  }, "| a | b |\n|:-:|--:|\n| 1 | 2 |\n", "a column centred: its delimiter cell :-:");
  change("| a | b |\n|---|---|\n| 1 | 2 |\n| 3 | 4 |\n", (s) => s.document.querySelectorAll("tbody tr")[0].remove(), "| a | b |\n|---|---|\n| 3 | 4 |\n", "a row deleted");
  // Merged cells and the header row off (052-md-table-merge; the plan's 4.3): a sentence edited outside a table of merged
  // cells, or in its merged cell, that sentence's bytes alone; the table's own tools (merge, split, 标题行) through the page.
  const MERGED = "# 评测\n\n前言一句。\n\n| 项目 |  | 备注 |\n| :-: | --- | --- |\n| a | b | 跨两行 |\n| c | d |  |\n\n结论一句。\n\n<!-- gallery\n{\"table\":1,\"head\":[\"项目\",\"\",\"备注\"],\"merged\":{\"0,0\":[1,2],\"1,2\":[2,1]}}\n-->\n";
  const { mergeCells, setHeaderRow, splitCell } = await import("../../src/editor/components/table/page.mjs");
  const tableUnit = (s) => s.document.querySelector("main .doc-table-wrap");
  change(MERGED, (s) => { s.host("结论一句。").textContent = "结论改了一句。"; }, MERGED.replace("结论一句。", "结论改了一句。"), "a sentence after a table of merged cells: its bytes alone");
  change(MERGED, (s) => { s.host("跨两行").textContent = "跨两行，改了"; }, MERGED.replace("| 跨两行 |", "| 跨两行，改了 |"), "a merged cell's words: its bytes alone");
  change(MERGED, (s) => assert.ok(mergeCells(tableUnit(s), { r0: 2, r1: 2, c0: 0, c1: 1 })), MERGED.replace("| c | d |  |", "| c<br>d |  |  |").replace('"1,2":[2,1]}', '"1,2":[2,1],"2,0":[1,2]}'), "two cells merged on the page: the covered one empty, the merge in the note");
  change(MERGED, (s) => assert.ok(splitCell(tableUnit(s), s.host("跨两行"))), MERGED.replace(',"1,2":[2,1]', ""), "a merged cell made separate: the note alone");
  change(MERGED, (s) => assert.ok(setHeaderRow(tableUnit(s), false)), MERGED.replace('[2,1]}}', '[2,1]},"headerRow":false}'), "the header row off on the page: the note alone");
  // The title from the front matter: its value alone, written as the property table writes a value (in double quotes
  // when YAML must); TOML's as a string.
  change("---\ntitle: Old\ntags: x\n---\n\nText.\n", (s) => { s.document.querySelector(".doc-title").textContent = "New: title"; }, "---\ntitle: \"New: title\"\ntags: x\n---\n\nText.\n", "the front matter's title");
  change("+++\ntitle = \"Old\"\n+++\n\nText.\n", (s) => { s.document.querySelector(".doc-title").textContent = "New \"t\""; }, "+++\ntitle = \"New \\\"t\\\"\"\n+++\n\nText.\n", "TOML's");
  // Quotes: the prefix and a blank line written >.
  change("> one\n>\n> two\n", (s) => { const p = newHost(s.document, "paragraph"); p.textContent = "mid"; s.host("one").after(p); }, "> one\n>\n> mid\n>\n> two\n", "a quote's new paragraph: > and a > line between");
  change("> one\n>\n> two\n", (s) => removeUnit(s.unit("two")), "> one\n", "a quote's last paragraph gone, the > line before it too");
  // Loose lists stay loose; an item's second paragraph.
  change("- a\n\n- b\n\n- c\n", (s) => removeUnit(s.host("b").closest("li")), "- a\n\n- c\n", "a loose list's item gone with one blank line");
  change("- a\n\n- b\n\n- c\n", (s) => indentItem(s.host("b").closest("li")), "- a\n  - b\n\n- c\n", "indented in a loose list");
}

// ---------- refused, by reason ----------
{
  const refused = (md, act) => {
    const s = studio(md);
    act(s);
    const out = s.commit();
    assert.ok(out.written.refused, "refused");
    assert.equal(s.md, md, "nothing written");
    for (const entry of out.written.refused) assert.ok(entry.reason in REFUSALS, `a reason of the closed list: ${entry.reason}`);
    return out.written.refused.map((entry) => entry.reason);
  };
  assert.deepEqual(refused("a\n", (s) => s.host("a").after(newHost(s.document, "paragraph"))), ["empty"], "an empty paragraph: Markdown has none");
  assert.ok(!("autolink" in REFUSALS), "an address typed is no refusal (stage P2b)");
  const stale = studio("Words.\n");
  stale.host("Words").firstChild.data = "Other.";
  const built = stale.commits.build();
  const receipt = commitEdits({ current: stale.view.text, ...built.request, opening: stale.opening, seal });
  assert.deepEqual(put("Changed meanwhile.\n", stale.view, receipt.text).refused.map((entry) => entry.reason), ["stale"]);
}

// The text of an inline formula can come from a browser, a paste or a Markdown render.
// Only the spelling of the same characters can differ, and only in a block being edited.
{
  const math = (tex) => '<span class="doc-math-inline">\\(' + tex + '\\)</span>';
  for (const body of ["记号", "### 记号", "###### 记号", "- 记号", "1. 记号", "- [x] 记号", "> 记号", "| 甲 | 乙 |\n|---|---|\n| A | 记号 |", "- 甲\n  - 记号"]) {
    const source = "# 练习\n\n" + body + "\n\n尾部\n";
    change(source, (s) => {
      s.map.profile = "markdown";
      s.host("记号").replaceChildren("前 ", newFormula(s.document, "x > 0, y < 1", "math"), " 后");
    }, source.replace("记号", "前 $x > 0, y < 1$ 后"));
  }
  const typed = math("x > 0");
  const rendered = math("x &gt; 0");
  assert.equal(sameWords(rendered, typed), "normalized");
  assert.equal(sameWords(math("x &#62; 0"), typed), "normalized");
  assert.equal(sameWords(math("a &amp; b"), math("a &#38; b")), "normalized");
  for (const different of ["x &lt; 0", "x &amp;gt; 0", "x > 1", "x  > 0", "<b>x</b> > 0"]) {
    assert.equal(sameWords(math(different), typed), false, different);
  }
  assert.equal(sameWords(typed.replace("<span", '<span title="tag"'), rendered), false);
  assert.equal(sameWords("<strong>" + typed + "</strong>", rendered), false);
  const doc = (inner) => ({ units: [], shell: "#0", blocks: [{ index: 0, unit: "p", inner }] });
  assert.equal(check(doc(rendered), doc(typed), new Set()).ok, false, "unrelated blocks must remain exact");
  assert.equal(check(doc(rendered), doc(typed), new Set(["p"])).ok, true);
}

// ---------- a block of the file emptied on a Markdown page (md-empty-para, 2026-12-13) ----------
// Markdown holds no empty paragraph: the page (its map's profile, core.mjs collectEdits `holdEmpty`) sends one the reader
// emptied as deleted (its text block's parts none: `emptied`), its lines and one blank line beside them going as any
// deleted block's (a container it was the last of with it), no refusal; the page keeps it, made on the page from then on
// (data-ge-new), waiting for words; typed in, written where it stood. A task likewise (GFM's box needs words: the item's
// `emptyWaits`). What Markdown holds empty is written empty as before: a heading, a plain item, a cell, a footnote's first
// line (its label alone). (On main these were refused: `verify`, the card 文档存不下.)
{
  const emptied = (md, words, expected, label, { dialect = {}, typed = undefined } = {}) => {
    const s = studio(md, "note.md", dialect);
    s.map.profile = "markdown";
    const host = s.host(words);
    host.textContent = "";
    const out = s.commit();
    assert.ok(out && !out.written.refused, `${label}: written (${JSON.stringify(out?.written.refused)})`);
    agrees(s.last);
    assert.equal(out.written.file, expected, label);
    assert.ok(host.isConnected && host.hasAttribute("data-ge-new") && !host.hasAttribute("data-block-id"), `${label}: kept on the page, made there from now on`);
    assert.equal(s.commits.build(), null, `${label}: nothing more to commit while it is empty`);
    if (typed !== undefined) {
      host.textContent = "新";
      const again = s.commit();
      assert.ok(again && !again.written.refused, `${label}, typed in: written (${JSON.stringify(again?.written.refused)})`);
      agrees(s.last);
      assert.equal(again.written.file, typed, `${label}, typed in: where it stood`);
    }
    return s;
  };
  emptied("a\n\n字\n\nb\n", "字", "a\n\nb\n", "a paragraph emptied: deleted, one blank line with it", { typed: "a\n\n新\n\nb\n" });
  emptied("字\n\na\n", "字", "a\n", "the first", { typed: "新\n\na\n" });
  emptied("a\n\n字\n", "字", "a\n", "the last", { typed: "a\n\n新\n" });
  emptied("字\n", "字", "", "the only one: the file empty", { typed: "新" });
  emptied("a\r\n\r\n字\r\n\r\nb\r\n", "字", "a\r\n\r\nb\r\n", "CRLF kept", { typed: "a\r\n\r\n新\r\n\r\nb\r\n" });
  emptied("a\n\n- [ ] x\n- [ ] 字\n- [ ] y\n", "字", "a\n\n- [ ] x\n- [ ] y\n", "a task emptied: its item deleted", { typed: "a\n\n- [ ] x\n- [ ] 新\n- [ ] y\n" });
  emptied("- a\n\n  字\n- b\n", "字", "- a\n- b\n", "an item's own paragraph under its words", { typed: "- a\n\n  新\n- b\n" });
  emptied("> q\n>\n> 字\n\nb\n", "字", "> q\n\nb\n", "a quote's second paragraph, the > line before it with it", { typed: "> q\n>\n> 新\n\nb\n" });
  emptied("> 字\n>\n> q\n\nb\n", "字", "> q\n\nb\n", "a quote's first", { typed: "> 新\n>\n> q\n\nb\n" });
  emptied("> 字\n\nb\n", "字", "b\n", "a quote's only paragraph: the quote with it (an empty quote is none of the page's)", { typed: "> 新\n\nb\n" });
  // A callout's (0.5.2: the page's 提示块, which holds one): the callout stays, its line alone, read back as the empty callout it is.
  emptied("> [!NOTE]\n> 字\n\nb\n", "字", "> [!NOTE]\n\nb\n", "a callout of a type's only paragraph: its line alone", { typed: "> [!NOTE]\n> 新\n\nb\n" });
  emptied("> [!callout]\n> 字\n\nb\n", "字", "> [!callout]\n\nb\n", "one of no type's", { typed: "> [!callout]\n> 新\n\nb\n" });
  emptied("> [!note] Title\n> 字\n\nb\n", "字", "> [!note] Title\n\nb\n", "an Obsidian callout's only paragraph: its title stays", { dialect: { obsidian: true }, typed: "> [!note] Title\n> 新\n\nb\n" });
  emptied("A[^1].\n\n[^1]: x\n\n    字\n", "字", "A[^1].\n\n[^1]: x\n", "a footnote's second paragraph", { typed: "A[^1].\n\n[^1]: x\n\n    新\n" });
  // Held empty by Markdown: written so, the block the file's still.
  const kept = (md, words, expected, label) => {
    const s = studio(md);
    s.map.profile = "markdown";
    const host = s.host(words);
    host.textContent = "";
    const out = s.commit();
    assert.ok(out && !out.written.refused, `${label}: written (${JSON.stringify(out?.written.refused)})`);
    assert.equal(out.written.file, expected, label);
    assert.ok(host.isConnected && !host.hasAttribute("data-ge-new"), `${label}: the file's block still`);
  };
  kept("a\n\n## 字\n\nb\n", "字", "a\n\n## \n\nb\n", "a heading: `## ` (ATX's empty heading)");
  kept("- a\n- 字\n- b\n", "字", "- a\n- \n- b\n", "a plain item: `- `");
  kept("| a | b |\n|---|---|\n| 1 | 字 |\n", "字", "| a | b |\n|---|---|\n| 1 |  |\n", "a cell");
  kept("A[^1].\n\n[^1]: 字\n", "字", "A[^1].\n\n[^1]: \n", "a footnote's first line: its label alone");
  kept("a\n\n字\n---\n\nb\n", "字", "a\n\n##\n\nb\n", "a cleared Setext heading stays a heading, not a rule");
  kept("a\r\n\r\n字\r\n===\r\n\r\nb\r\n", "字", "a\r\n\r\n#\r\n\r\nb\r\n", "Setext level one and CRLF");
  kept("a\n- 字", "字", "a\n\n- ", "a bare bullet does not underline the previous line");
  kept("a\n1. 字", "字", "a\n\n1. ", "an empty item does not join the previous paragraph");
  kept("- a\n  - 字\n", "字", "- a\n\n  - \n", "the nested list stays distinct from the parent item's words");

  // Different paths to the same final edit must survive the same write / read / write cycle.
  for (const middle of ["## 字", "### **字**", "#### 字 ###", "##### 字", "###### 字", "字\n---", "> ## 字", "- 字", "1. 字", "- [ ] 字", "- 父项\n  - 字"]) {
    for (const immediate of [true, false]) {
      const s = studio("前\n\n" + middle + "\n\n后\n");
      s.map.profile = "markdown";
      const host = s.host("字");
      host.innerHTML = "<br>";
      convertBlock(host, "paragraph");
      const paragraph = s.document.querySelector("[data-ge-convert]");
      assert.ok(paragraph?.matches("p"), middle);
      const save = () => {
        const out = s.commit();
        assert.ok(out && !out.written.refused, middle + ": " + JSON.stringify(out?.written.refused));
        agrees(out);
        assert.equal(s.commits.build(), null, middle + ": no follow-up edit");
      };
      if (!immediate) {
        save();
        assert.equal(s.md, middle.includes("父项") ? "前\n\n- 父项\n\n后\n" : "前\n\n后\n", middle);
        assert.ok(paragraph.isConnected, middle);
      }
      paragraph.textContent = "新";
      save();
      const reopened = s.reopen();
      assert.deepEqual(reopened.hosts().filter(h => h.closest("main") && h.getAttribute("data-ge-kind") === "flow").map(h => h.firstChild.textContent), middle.includes("父项") ? ["前", "父项", "新", "后"] : ["前", "新", "后"], middle);
    }
  }
  change("前\n## 字\n后\n", s => removeUnit(s.host("字")), "前\n\n后\n", "deleting the only boundary between paragraphs");
  change("前\n## 字\n后\n", s => convertBlock(s.host("字"), "paragraph"), "前\n\n字\n\n后\n", "changing a compact heading into a paragraph preserves both boundaries");
  const deep = studio("前\n\n##### 五级\n\n###### 六级\n");
  deep.map.profile = "markdown";
  deep.host("前").textContent = "前言";
  assert.equal(deep.commit().written.file, "前言\n\n##### 五级\n\n###### 六级\n");
  assert.equal(deep.commits.build(), null, "detached layout snapshots keep H5 and H6, saving unrelated text has no second commit");

  // Undone (the words put back in it): written where it stood, as the file had it (put.mjs `removed`).
  const undone = studio("a\n\n*字* and **b**\n\nb\n");
  undone.map.profile = "markdown";
  const host = undone.host("字");
  const html = host.innerHTML;
  host.textContent = "";
  assert.equal(undone.commit().written.file, "a\n\nb\n");
  host.innerHTML = html;
  assert.equal(undone.commit().written.file, "a\n\n*字* and **b**\n\nb\n", "undone: its bytes back");
  // Typed in before the answer came: written once it has.
  const quick = studio("a\n\n字\n\nb\n");
  quick.map.profile = "markdown";
  const p = quick.host("字");
  p.textContent = "";
  const built = quick.commits.build();
  p.textContent = "快";
  const receipt = commitEdits({ current: quick.view.text, ...built.request, opening: quick.opening, seal });
  const written = put(quick.md, quick.view, receipt.text, { removed: quick.removed });
  assert.equal(written.file, "a\n\nb\n");
  Object.assign(quick, { md: written.file, view: written.view, opening: written.view.text });
  quick.commits.apply(built.pending, receipt);
  assert.equal(quick.commit().written.file, "a\n\n快\n\nb\n", "words typed before the answer: written where it stood");
  // Two side by side: one removal.
  const two = studio("a\n\n字\n\n词\n\nb\n");
  two.map.profile = "markdown";
  two.host("字").textContent = "";
  two.host("词").textContent = "";
  assert.equal(two.commit().written.file, "a\n\nb\n", "two side by side emptied: both gone");
}

// ---------- stage P2b: what Markdown has not, degraded before it is written (degrade.mjs, src/shared/degrade.mjs) ----------
{
  // An address typed in words: GFM links it, and that is an allowed normalizing (verify.mjs), the receipt's to tell.
  const typed = change("A plain paragraph here.\n", (s) => { s.host("A plain").firstChild.data = "A https://example.com here."; }, "A https://example.com here.\n", "an address typed: written as typed");
  assert.ok(typed.last.written.normalized.length > 0, "its block normalized");
  assert.equal(new JSDOM(typed.last.written.view.text).window.document.querySelector("main p a")?.getAttribute("href"), "https://example.com", "the view written (the receipt's) links it");
  change("Mail me please.\n", (s) => { s.host("Mail me").firstChild.data = "Mail me at a@example.com please."; }, "Mail me at a@example.com please.\n", "an e-mail address typed: written");
  // A to-do list turned bullets or numbers: its ticks go (the page keeps them, to turn back).
  change("- [x] done\n- [ ] open\n", (s) => convertContainer(s.host("done").closest("ul"), "bullets"), "- done\n- open\n", "a to-do list turned bullets: no tick left");
  change("- [x] done\n- [ ] open\n", (s) => convertContainer(s.host("done").closest("ul"), "numbers"), "1. done\n2. open\n", "a to-do list turned numbers: no tick left");
  // A format Markdown has not: its words stay, as they were (nothing to write). An underline and a color of words it has since
  // 052-md-marks (<u>, <span style>: tests/unit/markdown-marks.mjs), a block's color none.
  const underline = studio("a b\n");
  underline.host("a b").innerHTML = "a <u>b</u>";
  const kept = underline.commit();
  assert.ok(!kept.written.refused, "an underline: no refusal");
  assert.equal(kept.written.file, "a <u>b</u>\n", "an underline: written <u>");
  const colored = studio("Words here.\n");
  colored.host("Words").innerHTML = 'Words <span class="doc-text-red">here</span>.';
  colored.host("Words").classList.add("doc-highlight-blue");
  assert.equal(colored.commit().written.file, 'Words <span style="color: #cf5148">here</span>.\n', "a color on words written, on the block none: the file as it was");
  const both = studio("Words here.\n");
  both.host("Words").innerHTML = 'Words <sup>2</sup> <strong>bold</strong> here.';
  assert.equal(both.commit().written.file, "Words 2 **bold** here.\n", "a superscript's words kept, bold written");
  // Blocks Markdown has not, made on a page of no profile (as an older page would): written as the page's paste makes
  // them, the view written the degraded result's (G2's second rule against that).
  const degraded = (md, act, expected, label) => {
    const s = studio(md);
    act(s);
    const out = s.commit();
    assert.ok(out && !out.written.refused, `${label}: written (${JSON.stringify(out?.written.refused)})`);
    agrees({ written: out.written, receipt: { text: degradeView(out.receipt.text).text } });
    assert.equal(out.written.file, expected, label);
    return out;
  };
  const quoted = degraded("Intro.\n\nOne.\n", (s) => convertBlock(s.host("One."), "callout"), "Intro.\n\n> [!callout]\n> One.\n", "a callout: itself, `[!callout]` (0.5.2; stage P2e: GitHub's alert)");
  const callout = new JSDOM(quoted.receipt.text).window.document.querySelector(".doc-callout");
  assert.equal(new JSDOM(quoted.written.view.text).window.document.querySelector(".doc-callout")?.getAttribute("data-block-id"), callout.getAttribute("data-block-id"), "its id kept");
  degraded("Intro.\n\nOne.\n", (s) => convertBlock(s.host("One."), "highlight"), "Intro.\n\n> [!highlight] 💡\n> One.\n", "a highlight block: itself, `> [!highlight] 💡` (md-highlight)");
  degraded("Intro.\n\nOne.\n", (s) => convertBlock(s.host("One."), "details"), "Intro.\n\n<details><summary></summary>\n\nOne.\n\n</details>\n", "a disclosure of no title: itself (0.5.2's notes 6.5: GitHub's `<details>`), its paragraph in it, an empty summary");
  // (The page turning a to-do list into another kind takes its tasks' marks off, list/page.mjs retagList, its ticks kept.)
  degraded("- [x] done\n", (s) => { const li = s.host("done").closest("li"); li.closest("ul").classList.remove("doc-todo"); li.removeAttribute("data-md-task"); }, "- done\n", "an item's tick in a list no longer a to-do list (the page keeps it)");
}

// ---------- tasks among plain items (the user's feedback of 2026-12-06) ----------
// A task is the item's (li[data-md-task]: render.mjs), wherever it stands: ticked, its box's one character; turned into
// text by Backspace (the conversion and its move out of the list, the tasks after it a list of their own), written
// as Markdown, and back; turned into its list's own kind or another block, its box gone, its words kept; a new item
// split off it a task, written once it has words; moved, a task where it goes; a plain item moved into a to-do list
// one of its tasks.
{
  const MIXED = "- 第一项\n- 第二项\n  - 嵌套的一项\n\n- [x] 已经做完的事\n- [ ] 还没做的事\n\n后面一段。\n";
  change(MIXED, (s) => s.host("还没做的事").setAttribute("data-checked", ""), MIXED.replace("- [ ] 还没", "- [x] 还没"), "a task among plain items ticked: one character");
  change(MIXED, (s) => s.host("已经做完的事").removeAttribute("data-checked"), MIXED.replace("- [x] 已经", "- [ ] 已经"), "and unticked");
  change("1. [ ] a\n2. b\n", (s) => s.host("a").setAttribute("data-checked", ""), "1. [x] a\n2. b\n", "a task in a numbered list ticked");
  const split = change(MIXED, (s) => convertBlock(s.host("已经做完的事"), "paragraph"), "- 第一项\n- 第二项\n  - 嵌套的一项\n\n已经做完的事\n\n- [ ] 还没做的事\n\n后面一段。\n", "Backspace at a task's start: text where it stood, the task after it a list of its own (no card)");
  assert.ok(split.view.text.includes('<ul class="doc-todo"'), "the tasks left a to-do list as the file reads back");
  // Undone: the page as it was (its DOM put back), the same items in the file again (the blank line before them lost: a
  // list's looseness is no thing of the view's).
  const back = studio(MIXED);
  const page = back.document.querySelector("main").innerHTML;
  convertBlock(back.host("已经做完的事"), "paragraph");
  assert.ok(!back.commit().written.refused);
  back.document.querySelector("main").innerHTML = page;
  const undone = back.commit();
  assert.ok(!undone.written.refused, `undone: written (${JSON.stringify(undone.written.refused)})`);
  assert.equal(undone.written.file, "- 第一项\n- 第二项\n  - 嵌套的一项\n- [x] 已经做完的事\n- [ ] 还没做的事\n\n后面一段。\n", "undone: the task ticked as it was, in its list");
  change(MIXED, (s) => convertBlock(s.host("还没做的事"), "bullets"), MIXED.replace("- [ ] 还没", "- 还没"), "a task turned into a bulleted item: its box gone, its words kept");
  change(MIXED, (s) => convertBlock(s.host("还没做的事"), "heading2"), MIXED.replace("- [ ] 还没做的事", "\n## 还没做的事"), "a task turned into a heading: its box gone");
  change(MIXED, (s) => convertBlock(s.host("已经做完的事"), "numbers"), "- 第一项\n- 第二项\n  - 嵌套的一项\n\n1. 已经做完的事\n\n- [ ] 还没做的事\n\n后面一段。\n", "a task turned into a numbered item: a list of its own, no box");
  change(MIXED, (s) => { s.host("第一项").closest("li").remove(); s.host("第二项").closest("li").remove(); }, "- [x] 已经做完的事\n- [ ] 还没做的事\n\n后面一段。\n", "the plain items deleted: the tasks as they were");
  // Enter at a task's end: a task, unticked, written once it has words (an empty one waits: GFM's box needs words).
  const entered = studio(MIXED);
  const host = entered.host("还没做的事");
  const range = entered.document.createRange();
  range.selectNodeContents(host);
  range.collapse(false);
  const next = splitBlock(host, range, { carry: true });
  assert.ok(next.hasAttribute("data-md-task") && !next.hasAttribute("data-checked"), "an item split off a task: a task, unticked");
  next.textContent = "新的一项";
  const typed = entered.commit();
  assert.equal(typed.written.file, MIXED.replace("- [ ] 还没做的事\n", "- [ ] 还没做的事\n\n- [ ] 新的一项\n"), "its words written: a task (a blank line between: the list is loose)");
  // Moved: a task a task where it goes; a plain item moved into a to-do list one of its tasks.
  change("- a\n- [ ] t\n\n1. one\n", (s) => s.host("one").closest("ol").append(s.host("t")), "- a\n\n1. one\n2. [ ] t\n", "a task moved into a numbered list: a task there");
  change("- [ ] t1\n- [x] t2\n\nText.\n\n- p\n", (s) => s.host("t1").closest("ul").append(s.host("p")), "- [ ] t1\n- [x] t2\n- [ ] p\n\nText.\n", "a plain item moved into a to-do list: one of its tasks");
  // A page that has tasks among other items (a Markdown page's profile): an item turned into a to-do becomes a task where
  // it stands, its list as it is.
  const profiled = studio("- a\n- b\n- c\n");
  globalThis.document = profiled.document;
  try {
    setProfile("markdown");
    convertBlock(profiled.host("b"), "todo");
    assert.equal(profiled.commit().written.file, "- a\n- [ ] b\n- c\n", "an item turned into a to-do on a Markdown page: a task where it stands");
    convertBlock(profiled.host("b"), "bullets");
    assert.equal(profiled.commit().written.file, "- a\n- b\n- c\n", "and back: its box gone");
  } finally {
    setProfile(null);
    delete globalThis.document;
  }
}
// ---------- an Obsidian vault's task statuses (S7 ob-task-states, the alignment's F5, F6) ----------
// `[/]` `[?]` `[-]` `[>]` are done tasks in a vault (render.mjs; its character the item's data-md-task-char and the unit's `box`): a
// click off (the page takes the tick and the character off together: list/page.mjs check) writes ` ` in its place and nothing else,
// CRLF, in a quote, in a callout, beside a wikilink and a #tag alike; a click on again `x`, as Obsidian's click writes them
// (SP:1984–2002); the click's undo (both put back) the character again. Kept while it stays done: its words changed, its item
// moved, the item written anew. Turned into a plain item, its box goes; `[/] ` typed at a plain item's start is words (escaped).
// Outside a vault `[/]` is words, as ever, and a character the page carries none of the file's.
{
  const VAULT = { obsidian: true, wikilinks: true, breaks: true };
  const vaultChange = (md, act, expected, label) => {
    const s = studio(md, "note.md", VAULT);
    act(s);
    const out = s.commit();
    assert.ok(out && !out.written.refused, `${label}: written (${JSON.stringify(out?.written.refused)})`);
    agrees(s.last);
    assert.equal(out.written.file, expected, label);
    return s;
  };
  const off = (words) => (s) => { const item = s.host(words).closest("li"); item.removeAttribute("data-checked"); item.removeAttribute("data-md-task-char"); };
  const on = (words) => (s) => s.host(words).closest("li").setAttribute("data-checked", "");
  // The click's undo: the page as it was, the tick and the character.
  const back = (words, status) => (s) => { const item = s.host(words).closest("li"); item.setAttribute("data-checked", ""); item.setAttribute("data-md-task-char", status); };
  const STATUSES = "- [ ] 未完成\n- [x] 完成\n- [/] 进行中\n- [?] 问号\n- [-] 取消\n- [>] 转发\n";
  for (const [status, words] of [["/", "进行中"], ["?", "问号"], ["-", "取消"], [">", "转发"]]) {
    const s = vaultChange(STATUSES, off(words), STATUSES.replace(`- [${status}] ${words}`, `- [ ] ${words}`), `[${status}] clicked: a space in its place, one character`);
    on(words)(s);
    assert.equal(s.commit().written.file, STATUSES.replace(`- [${status}] ${words}`, `- [x] ${words}`), `[${status}] clicked again: x`);
    const undone = vaultChange(STATUSES, off(words), STATUSES.replace(`- [${status}] ${words}`, `- [ ] ${words}`), `[${status}] clicked`);
    back(words, status)(undone);
    const again = undone.commit().written;
    assert.equal(again.file, STATUSES, `[${status}] the click undone: its character again`);
    assert.ok(again.view.text.includes(`data-md-task-char="${status}"`), "and the view says it");
  }
  const CRLF = "- [/] 甲\r\n- [ ] 乙\r\n\r\n段\r\n";
  const crlf = vaultChange(CRLF, off("甲"), "- [ ] 甲\r\n- [ ] 乙\r\n\r\n段\r\n", "CRLF: one character, every line ending as it was");
  on("甲")(crlf);
  assert.equal(crlf.commit().written.file, "- [x] 甲\r\n- [ ] 乙\r\n\r\n段\r\n", "CRLF: and x");
  const crlfBack = vaultChange(CRLF, off("甲"), "- [ ] 甲\r\n- [ ] 乙\r\n\r\n段\r\n", "CRLF");
  back("甲", "/")(crlfBack);
  assert.equal(crlfBack.commit().written.file, CRLF, "CRLF: undone, byte for byte");
  vaultChange("> - [/] 引用里\n> - 普通\n", off("引用里"), "> - [ ] 引用里\n> - 普通\n", "in a quote");
  vaultChange("> [!note] 标注\n> - [?] 标注里\n> - [x] 另一项\n", off("标注里"), "> [!note] 标注\n> - [ ] 标注里\n> - [x] 另一项\n", "in a callout");
  vaultChange("- 普通\n- [-] 带 [[另一篇]] 和 #标签 的\n", off("带"), "- 普通\n- [ ] 带 [[另一篇]] 和 #标签 的\n", "beside a wikilink and a #tag, among plain items");
  vaultChange("1. 一\n2. [>] 二\n", off("二"), "1. 一\n2. [ ] 二\n", "in a numbered list");
  // A status of a quote, of an ampersand: clicked off, and undone (the engine writing the character back into the page's file escaped,
  // source/tag.mjs, no attribute of its own made).
  for (const status of ['"', "&", "<"]) {
    const md = `- [${status}] 引号\n`;
    const undone = vaultChange(md, off("引号"), "- [ ] 引号\n", `a status of ${status}`);
    back("引号", status)(undone);
    const written = undone.commit().written;
    assert.equal(written.file, md, `[${status}] undone`);
    assert.deepEqual([...new JSDOM(written.view.text).window.document.querySelector("li").attributes].map((entry) => entry.name).sort(), ["data-block-id", "data-checked", "data-md-task", "data-md-task-char"], `[${status}]: no attribute of its own`);
  }
  // Two clicks before one write (no autosave between them): `x`, as Obsidian's two clicks write it (the character the first took off).
  vaultChange("- [/] 甲\n", (s) => { off("甲")(s); on("甲")(s); }, "- [x] 甲\n", "two clicks in one write");
  // A new item of the page carrying a status (a duplicate of one): written with it; ticking a ticked one among others keeps its own.
  vaultChange("- [/] 甲\n- [ ] 乙\n", (s) => { const li = newHost(s.document, "item"); li.textContent = "丙"; li.setAttribute("data-checked", ""); li.setAttribute("data-md-task-char", "?"); s.host("乙").closest("li").after(li); }, "- [/] 甲\n- [ ] 乙\n- [?] 丙\n", "a new item of a status");
  // Kept while done.
  vaultChange("- [/] 甲\n- [?] 乙\n", (s) => { s.host("甲").textContent = "甲改了"; }, "- [/] 甲改了\n- [?] 乙\n", "its words changed: its status kept");
  vaultChange("- [/] 甲\n- [ ] 乙\n\n段\n", (s) => { const item = s.host("甲").closest("li"); item.parentElement.append(item); }, "- [ ] 乙\n- [/] 甲\n\n段\n", "moved: its status kept");
  vaultChange("- [/] 甲\n- [ ] 乙\n\n段\n", (s) => { const item = s.host("甲").closest("li"); item.parentElement.append(item); s.host("甲").textContent = "甲改了"; }, "- [ ] 乙\n- [/] 甲改了\n\n段\n", "moved and changed: its status kept");
  vaultChange("- [/] 甲\n- [ ] 乙\n", (s) => convertContainer(s.host("甲").closest("ul"), "bullets"), "- 甲\n- 乙\n", "the list turned bullets: its box gone");
  vaultChange("- 甲\n- 乙\n", (s) => { s.host("乙").textContent = "[/] 乙"; }, "- 甲\n- \\[/\\] 乙\n", "[/] typed at a plain item's start: words");
  // A box of a NUL, of U+FFFD, of a control character is words (isTaskStatus: the parse reads a NUL as U+FFFD, the page's HTML its
  // attribute so): another item of its list ticked, its byte as it was (the review of 2026-12-17: it was written U+FFFD, three bytes).
  for (const status of ["\u0000", "\ufffd", "\u0001"]) {
    vaultChange(`- [${status}] 空字符\n- [ ] 乙\n`, on("乙"), `- [${status}] 空字符\n- [x] 乙\n`, `[U+${status.charCodeAt(0).toString(16)}] beside an item ticked: its byte as it was`);
  }
  // Outside a vault `[/]` is words: the item's words typed beside it as written, the box no task's; a character the page carries
  // (none of a page outside one) none of the file's.
  change("- [/] 甲\n- [ ] 乙\n", (s) => { s.host("甲").textContent = "[/] 甲乙"; }, "- [/] 甲乙\n- [ ] 乙\n", "outside a vault: [/] words");
  change("- [ ] 甲\n- [ ] 乙\n", (s) => { const item = s.host("乙").closest("li"); item.setAttribute("data-checked", ""); item.setAttribute("data-md-task-char", "/"); }, "- [ ] 甲\n- [x] 乙\n", "outside a vault: x");
  // Copied and pasted (the review of 2026-12-17): a vault's page copies a done task of a status with it (the clipboard's own data,
  // its Markdown `- [/] `: list/index.mjs statusOf, own/writers.mjs tick), and a vault's page pastes it so (own/blocks.mjs build,
  // taskStatuses), as it pastes Obsidian's Markdown (`- [/] x` a task of that status: import/markdown.mjs fromMarkdown, read.mjs
  // readExternal); another Markdown page and a Gallery document a done one, no status (`[x]`), Obsidian's Markdown words there.
  const { readExternal } = await import("../../src/editor/page/clipboard/import/read.mjs");
  const { toBlocks } = await import("../../src/editor/page/clipboard/import/to-blocks.mjs");
  const { degradeBlocks } = await import("../../src/shared/degrade.mjs");
  const { pageProfile, taskStatuses } = await import("../../src/editor/page/profile.mjs");
  const own = await import("../../src/editor/page/clipboard/own/index.mjs");
  const onPage = (md, dialect, act) => {
    const s = studio(md, "note.md", dialect);
    Object.assign(globalThis, { document: s.document, Node: s.window.Node });
    try {
      setProfile("markdown", dialect.obsidian ? { obsidian: true } : null);
      return act(s);
    } finally {
      setProfile(null);
      delete globalThis.document;
      delete globalThis.Node;
    }
  };
  // Blocks pasted after the page's first paragraph as the paste makes them (degraded by its profile, then built), then written.
  const pasted = (s, blocks) => {
    let after = s.host("段落");
    for (const block of degradeBlocks(blocks, pageProfile()).blocks) { const made = own.build(s.document, block); after.after(made); after = made; }
    const out = s.commit();
    assert.ok(out && !out.written.refused, JSON.stringify(out?.written.refused));
    return out.written.file;
  };
  const copied = onPage("- [/] 进行中\n- [x] 完成\n- [?] 问号\n", VAULT, (s) => {
    const described = own.describe(s.host("进行中").closest("ul"));
    assert.deepEqual(described.blocks.map((item) => [item.checked, item.status]), [[true, "/"], [true, undefined], [true, "?"]], "copied: each done one's status");
    assert.deepEqual(own.formats([described]), { text: "- [/] 进行中\n- [x] 完成\n- [?] 问号", html: "<ul><li>[/] 进行中</li><li>[x] 完成</li><li>[?] 问号</li></ul>" }, "its Markdown and its HTML: the statuses as the file has them");
    return own.parse(JSON.stringify({ v: 1, blocks: JSON.parse(JSON.stringify([described])) })); // through the clipboard as JSON
  });
  assert.ok(copied, "the clipboard's own data, checked");
  assert.equal(onPage("段落\n", VAULT, (s) => pasted(s, copied)), "段落\n\n- [/] 进行中\n- [x] 完成\n- [?] 问号\n", "pasted on a vault's page: its statuses");
  assert.equal(onPage("段落\n", {}, (s) => pasted(s, copied)), "段落\n\n- [x] 进行中\n- [x] 完成\n- [x] 问号\n", "on another Markdown page: done ones");
  onPage("段落\n", VAULT, (s) => {
    setProfile(null); // a Gallery document (of a vault too): no profile, no status
    assert.equal(own.build(s.document, copied[0]).querySelector("[data-md-task-char]"), null, "a Gallery document's: no status");
  });
  assert.equal(own.checkBlocks([{ type: "todo", blocks: [{ type: "item", html: "甲", checked: true, status: "x", lists: [] }] }]), null, "the clipboard's own data: a status that is none refused");
  assert.equal(own.checkBlocks([{ type: "todo", blocks: [{ type: "item", html: "甲", status: "/", lists: [] }] }]), null, "and one of an item not done");
  // Obsidian's Markdown (text/plain alone) pasted.
  const OBSIDIAN_COPY = "- [/] 进行中的任务\n- [x] 完成的任务\n- [?] 问号任务\n";
  const plainPaste = () => {
    const external = readExternal({ getData: (type) => (type === "text/plain" ? OBSIDIAN_COPY : "") }, { statuses: taskStatuses() });
    return toBlocks(external.specs, null, { held: true });
  };
  assert.equal(onPage("段落\n", VAULT, (s) => pasted(s, plainPaste())), "段落\n\n- [/] 进行中的任务\n- [x] 完成的任务\n- [?] 问号任务\n", "Obsidian's Markdown pasted on a vault's page: its statuses (it was \\[/\\] words)");
  assert.equal(onPage("段落\n", {}, (s) => pasted(s, plainPaste())), "段落\n\n- [/] 进行中的任务\n\n* [x] 完成的任务\n\n- [?] 问号任务\n", "and on another Markdown page: words, as before");
}

// Bold over words and half a piece of inline code on a Markdown page (2026-12-14, marks.mjs keepingCode): a code span holds
// words alone, so the bold takes the whole code: **…`code`**, every word there; taken off inside it, off the whole code;
// italic over its end the same.
{
  const md = "Para 文档是 `{ rootId, blocks, key }`，块\n";
  const s = studio(md);
  globalThis.document = s.document;
  try {
    setProfile("markdown");
    const host = s.host("rootId");
    const from = host.textContent.indexOf("文档是");
    formatRange(host, rangeAt(host, [from, host.textContent.indexOf("cks")]), "bold", true);
    assert.equal(s.commit().written.file, "Para **文档是 `{ rootId, blocks, key }`**，块\n", "bold over half the code: the whole code inside the bold");
    formatRange(host, rangeAt(host, [host.textContent.indexOf("blo"), host.textContent.indexOf("blo") + 3]), "bold", false);
    const off = s.commit().written.file;
    // (The bold left ends in a space: written as <strong>, as any bold ending in one is, **…** not closing there.)
    assert.equal(off, "Para <strong>文档是 </strong>`{ rootId, blocks, key }`，块\n", "taken off inside it: off the whole code, every word there");
    formatRange(host, rangeAt(host, [host.textContent.indexOf("key"), host.textContent.indexOf("，块")]), "italic", true);
    assert.equal(s.commit().written.file, "Para <strong>文档是 </strong>*`{ rootId, blocks, key }`*，块\n", "italic over its end: around the whole code");
  } finally {
    setProfile(null);
    delete globalThis.document;
  }
}
// An end of the selection inside a code at its edge, none of its words selected (a drag from the code's right edge; Shift+→
// from the caret the browser keeps inside a code's end): the code left out of the mark and of the file's **…** (2026-12-14
// review); a Gallery document's link over half a code pasted (degradeInline: the link around the whole code) written
// [`…`](url), not refused.
{
  const s = studio("Para 前面 `abcdef` 后面\n\n丁段 one\n");
  globalThis.document = s.document;
  try {
    setProfile("markdown");
    let host = s.host("abcdef");
    let code = host.querySelector("code");
    const after = s.document.createRange();
    after.setStart(code.firstChild, code.firstChild.length);
    const tail = code.nextSibling;
    after.setEnd(tail, tail.data.indexOf("后") + 1);
    formatRange(host, after, "bold", true);
    assert.equal(s.commit().written.file, "Para 前面 `abcdef`<strong> 后</strong>面\n\n丁段 one\n", "from inside the code's end: the code left out");
    formatRange(host, rangeAt(host, [0, host.textContent.length]), "bold", false);
    s.commit();
    host = s.host("abcdef");
    code = host.querySelector("code");
    const before = s.document.createRange();
    const head = code.previousSibling;
    before.setStart(head, head.data.indexOf("面"));
    before.setEnd(code.firstChild, 0);
    formatRange(host, before, "bold", true);
    assert.equal(s.commit().written.file, "Para 前<strong>面 </strong>`abcdef` 后面\n\n丁段 one\n", "to inside the code's start: the code left out");
    const pasted = s.host("丁段");
    pasted.innerHTML = "丁段 one " + degradeInline('这份<a href="https://x.example/">文档是 </a><code><a href="https://x.example/">{ rootId, blo</a>cks, key }</code>，块', profileOf("markdown"));
    const out = s.commit();
    assert.equal(out.written.refused, undefined, JSON.stringify(out.written.refused));
    assert.equal(out.written.file.split("\n\n")[1], "丁段 one 这份[文档是 `{ rootId, blocks, key }`](https://x.example/)，块\n", "a link in a code pasted: written around the code (one link with the words before it)");
  } finally {
    setProfile(null);
    delete globalThis.document;
  }
}

// ---------- G5: no change, no write ----------
for (const name of fixtures) {
  const md = read(name);
  const v = view(md, options(name));
  const same = put(md, v, v.text);
  assert.equal(same.file, md, `${name}: nothing changed, the file byte for byte`);
  const s = studio(md, name);
  assert.equal(s.commits.build(), null, `${name}: a page that changed nothing commits nothing`);
}

// ---------- the random gates ----------
let seed = 20261206;
const random = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const pick = (list) => list[Math.floor(random() * list.length)];
const tally = { written: 0, refused: 0, reasons: {}, outside: 0, steps: 0 };
const record = (s, label) => {
  const out = s.last;
  tally.steps++;
  if (out.written.refused) {
    tally.refused++;
    for (const entry of out.written.refused) tally.reasons[entry.reason] = (tally.reasons[entry.reason] ?? 0) + 1;
    for (const entry of out.written.refused) assert.ok(entry.reason in REFUSALS, `${label}: a reason of the closed list (${entry.reason})`);
    if (process.env.MARKDOWN_PUT_TRACE) console.log(`--- ${label} refused ${JSON.stringify(out.written.refused)}\n${out.before}\n--- engine:\n${out.receipt.text.slice(out.receipt.text.indexOf("</header>") + 10, out.receipt.text.indexOf("</main>"))}`);
    assert.equal(s.md, out.before, `${label}: refused, nothing written`);
    return false;
  }
  tally.written++;
  agrees(out);
  // What the view does not show (a link's definition, a comment between blocks) is never taken out with a block.
  const hidden = (text) => {
    const found = [];
    const md = parseMarkdown(text).md;
    const walk = (node) => {
      if (node.type === "definition" || (node.type === "html" && /^\s*(?:<!--[\s\S]*?-->\s*)+$/.test(node.value))) found.push(md.slice(node.position.start.offset, node.position.end.offset));
      for (const child of node.children ?? []) walk(child);
    };
    walk(parseMarkdown(text).tree);
    return found;
  };
  const kept = hidden(out.written.file).join("\n");
  for (const piece of hidden(out.before)) assert.ok(kept.includes(piece.split(/\r?\n/)[0]), `${label}: kept ${JSON.stringify(piece)}\n${out.before}\n---\n${out.written.file}`);
  const lines = outside(out);
  tally.outside += lines;
  assert.equal(lines, 0, `${label}: units the write did not touch lost their bytes\n${out.before}\n---\n${out.written.file}`);
  return true;
};

// G2: every block's words changed at random.
const WORDS = ["改", "word", "新的字", "x", "数据", "Ab", "！", "，", "“引”"];
const HARD = "# 标题\n\n第一段，写的是开头。\n\n## 小标题 *斜体*\n\n- 项一\n- 项二\n  - 子项\n\n1. 一\n2. 二\n\n| 甲 | 乙 |\n|---|---|\n| 一 | 二 |\n\n> 引用一\n> 引用二\n\n- [ ] 待办\n";
for (const [name, md] of [...fixtures.map((each) => [each, read(each)]), ["hard.md", HARD]]) {
  const count = studio(md, name).hosts().length;
  for (let index = 0; index < count; index++) {
    const s = studio(md, name);
    const host = s.hosts()[index];
    const kind = host.getAttribute("data-ge-kind");
    if (["codeTitle", "mediaCaption", "tex"].includes(kind) || (kind === "title" && s.view.title.source !== "heading")) continue;
    const texts = [];
    const walker = s.document.createTreeWalker(host, 4);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) if (!node.parentElement.closest("[data-ge-atom]") && node.data.length > 1) texts.push(node);
    if (!texts.length) continue;
    const node = pick(texts);
    const place = 1 + Math.floor(random() * (node.data.length - 1));
    node.data = random() < 0.3 ? node.data.slice(0, place) + node.data.slice(place + 1 + Math.floor(random() * 2)) : node.data.slice(0, place) + pick(WORDS) + node.data.slice(place);
    if (!s.commit()) continue;
    record(s, `G2 ${name} block ${index}`);
  }
}
const g2 = { ...tally };
console.log(`G2: ${g2.written} of ${g2.steps} random word changes written (${JSON.stringify(g2.reasons)} refused), every write inside its block, read back as the engine has it.`);

// G3: random structural changes, each step held to G2's two rules.
const STRUCTURE = "# 计划\n\n开头一段，写些话。\n\n第二段\n在两行里。\n\n## 小节\n\n- 甲\n- 乙\n  - 乙一\n- 丙\n\n1. 第一\n2. 第二\n3. 第三\n\n- [ ] 待办一\n- [x] 待办二\n\n> 引用的话\n\n| 列一 | 列二 |\n|---|---|\n| 格 | 子 |\n\n```js\nconst a = 1;\n```\n\n---\n\n结尾一段。\n";
const units = (s) => [...s.document.querySelectorAll("main [data-ge-unit]")];
const flowHosts = (s) => s.hosts().filter((host) => host.getAttribute("data-ge-kind") === "flow" && host.textContent.trim().length > 1);
const textNodeOf = (host) => {
  const walker = host.ownerDocument.createTreeWalker(host, 4);
  const found = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) if (!node.parentElement.closest("[data-ge-atom]") && node.data.length > 1) found.push(node);
  return found.length ? pick(found) : null;
};
const OPS = {
  split(s) {
    const host = pick(flowHosts(s));
    const node = host && textNodeOf(host);
    if (!node) return false;
    const range = s.document.createRange();
    range.setStart(node, 1 + Math.floor(random() * (node.data.length - 1)));
    splitBlock(host, range);
    return true;
  },
  merge(s) {
    const host = pick(flowHosts(s));
    return Boolean(host && mergeWithPrevious(host));
  },
  move(s) {
    const top = units(s).filter((unit) => unit.parentElement.tagName === "MAIN");
    const [a, b] = [pick(top), pick(top)];
    if (!a || !b || a === b) return false;
    if (random() < 0.5) b.before(a);
    else b.after(a);
    return true;
  },
  moveItem(s) {
    const items = [...s.document.querySelectorAll("main li[data-ge-unit]")];
    const [a, b] = [pick(items), pick(items)];
    if (!a || !b || a === b || a.contains(b)) return false;
    b.after(a);
    return true;
  },
  indent(s) {
    const item = pick([...s.document.querySelectorAll("main li")]);
    return Boolean(item && indentItem(item).focus);
  },
  outdent(s) {
    const item = pick([...s.document.querySelectorAll("main li li")]);
    return Boolean(item && outdentItem(item).focus);
  },
  convert(s) {
    const host = pick(flowHosts(s));
    if (!host) return false;
    convertBlock(host, pick(["paragraph", "heading2", "heading3", "bullets", "numbers", "todo", "quote"]));
    return true;
  },
  convertList(s) {
    const list = pick([...s.document.querySelectorAll("main ul, main ol")]);
    if (!list) return false;
    convertContainer(list, pick(["bullets", "numbers", "todo"]));
    return true;
  },
  remove(s) {
    const unit = pick(units(s));
    if (!unit) return false;
    removeUnit(unit);
    return true;
  },
  insert(s) {
    const anchor = pick(units(s).filter((unit) => unit.parentElement.tagName === "MAIN" || unit.tagName === "LI"));
    if (!anchor) return false;
    const made = newHost(s.document, anchor.tagName === "LI" ? "item" : "paragraph");
    made.textContent = pick(["新的一段", "New words", "插入的项", "x y"]);
    anchor.after(made);
    return true;
  },
  tick(s) {
    const item = pick([...s.document.querySelectorAll("main ul.doc-todo > li")]);
    if (!item) return false;
    item.toggleAttribute("data-checked");
    return true;
  },
  type(s) {
    const host = pick(flowHosts(s));
    const node = host && textNodeOf(host);
    if (!node) return false;
    const place = Math.floor(random() * node.data.length);
    node.data = node.data.slice(0, place) + pick(WORDS) + node.data.slice(place);
    return true;
  },
};
const undoDelete = (s) => {
  const unit = pick(units(s));
  if (!unit) return null;
  const parent = unit.parentElement;
  const kids = [...parent.childNodes];
  removeUnit(unit);
  if (!s.commit()) return null;
  if (!record(s, "G3 delete (to undo)")) return null;
  parent.replaceChildren(...kids);
  return s.commit();
};
const g3Start = { ...tally, reasons: { ...tally.reasons } };
for (const [name, start] of [["structure.md", STRUCTURE], ...fixtures.map((each) => [each, read(each)])]) {
  for (let run = 0; run < (name === "structure.md" ? 12 : 3); run++) {
    const s = studio(start, name);
    for (let step = 0; step < 8; step++) {
      const op = pick([...Object.keys(OPS), "undo"]);
      let done = false;
      try {
        if (op === "undo") done = Boolean(undoDelete(s));
        else done = OPS[op](s) && Boolean(s.commit());
      } catch {
        done = false; // a tool the page would not offer here
      }
      if (done) record(s, `G3 ${name} run ${run} step ${step} ${op}`);
      s.reopen();
    }
  }
}
const g3 = { steps: tally.steps - g3Start.steps, written: tally.written - g3Start.written, refused: tally.refused - g3Start.refused };
const g3Reasons = Object.fromEntries(Object.entries(tally.reasons).map(([reason, count]) => [reason, count - (g3Start.reasons[reason] ?? 0)]).filter(([, count]) => count > 0));
console.log(`G3: ${g3.written} of ${g3.steps} random structural changes written (refused: ${JSON.stringify(g3Reasons)}), every write keeping the bytes of the units it did not touch and read back as the engine has it.`);
assert.ok(g3.written >= g3.steps * 0.9, `G3: most structural changes are written (${g3.written} of ${g3.steps})`);

// G4: random words of ASCII and Chinese punctuation and emoji, typed whole into a paragraph, a heading, an item, a cell:
// read back as typed.
{
  const ALPHABET = [..."abcXYZ019 !\"#$%&'()*+,-./:;<=>?@[\\]^_`{|}~，。：；！？“”‘’（）【】《》、—…😀🎉"];
  const G4 = "# 标题\n\n段落文字。\n\n## 小标题\n\n- 列表项\n\n| 格子 | 二 |\n|---|---|\n| 内容 | 三 |\n";
  let tried = 0;
  let same = 0;
  for (let round = 0; round < 60; round++) {
    const s = studio(G4);
    const host = s.host(pick(["段落文字。", "小标题", "列表项", "内容"]));
    let text = "";
    const length = 1 + Math.floor(random() * 12);
    for (let index = 0; index < length; index++) text += pick(ALPHABET);
    text = `字${text}字`; // words at the edges: Markdown keeps no spaces there
    host.textContent = text;
    const out = s.commit();
    tried++;
    assert.ok(!out.written.refused || out.written.refused.every((entry) => entry.reason === "autolink"), `G4 ${JSON.stringify(text)}: written (${JSON.stringify(out.written.refused)})`);
    if (out.written.refused) continue;
    agrees(out);
    const back = view(out.written.file, options()).text;
    const words = new JSDOM(back).window.document;
    const found = [...words.querySelectorAll("main p, main h2, main li, main td")].map((node) => node.textContent);
    assert.ok(found.includes(text), `G4: ${JSON.stringify(text)} read back as typed (${JSON.stringify(found)})`);
    same++;
  }
  console.log(`G4: ${same} of ${tried} random words of punctuation and emoji read back as typed.`);
  const bold = studio("注意请看这里。\n");
  bold.host("注意").innerHTML = "<strong>注意：</strong>请看这里。";
  const out = bold.commit();
  const strong = new JSDOM(view(out.written.file, options()).text).window.document.querySelector("main p strong");
  assert.equal(strong?.textContent, "注意：", "**注意：** written so that it reads bold");
}

// A word changed in a hard-wrapped file: one line of the diff.
{
  const md = read("hard-wrapped.md");
  const s = studio(md, "hard-wrapped.md");
  const node = textNodeOf(s.host("This paragraph"));
  node.data = node.data.replace("seventy", "sixty");
  const out = s.commit();
  assert.ok(!out.written.refused);
  assert.equal(changedLines(md, out.written.file).length, 1, "one line changed");
  assert.equal(out.written.file.split("\n").length, md.split("\n").length);
}

assert.equal(tally.outside, 0, "no write changed a unit it did not touch");
console.log(`Markdown put: structural changes and the rules of 4 through the page and the engine; G2, G3 (${tally.outside} units outside), G4, G5 and a hard-wrapped file's one-line diff.`);
