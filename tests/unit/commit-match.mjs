import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { removeUnit } from "./page-harness.mjs";
import { captureLayout, newHost, prepareBlock } from "../../src/editor/page/core.mjs";
import { createCommits } from "../../src/editor/page/commit.mjs";
import { createHistory } from "../../src/editor/page/history.mjs";
import { mergeText } from "../../src/editor/page/merge.mjs";
import { commitEdits, hashOf, instrument } from "../../src/editor/source.mjs";

// What a commit names finds the one block it meant, or none (docs/editor.md "Commits", "Identical blocks"; GPT's cross-check
// of 2026-12-13). Blocks with no id yet that
// say the same (twins) and are fewer in the file than in the version the page opened on: a deletion sent again (its answer
// lost to a server stopped after the file was written) takes out nothing more, a deletion and an edit of two twins never
// land on the one left, and a twin the commit cannot tell apart is never deleted. A code block's spaces are words: a change
// of indentation on one side and of a word on the other both go in, whichever side made which.

const page = (body) => `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>报告</title></head><body>
<main class="doc-page" data-doc-id="demo">
  <header class="doc-header"><h1 class="doc-title">报告</h1></header>
${body}</main>
</body></html>
`;
const seal = (source) => hashOf(`test:${source}`);
const strip = (html) => html.replace(/ data-block-id="[a-z][a-z0-9]{7}"/g, "");
const paragraphs = (html) => [...strip(html).matchAll(/<p>([^<]*)<\/p>/g)].map((match) => match[1]);

// A page opened on `source`, its commits applied to `file` as the endpoint would (its opening kept, or `opening: null`: the
// snapshot gone).
function studio(source) {
  const { html, map } = instrument(source);
  const { document } = new JSDOM(html).window;
  const baselines = new Map();
  for (const block of map.blocks) baselines.set(block.id, prepareBlock(document.querySelector(`[data-ge-block="${block.id}"]`), block));
  let layout = captureLayout(document, map);
  const state = { document, file: source };
  state.commits = createCommits({ root: document, map, baselines, units: new Map(), boxes: new Map(), getLayout: () => layout, setLayout: (next) => (layout = next) });
  state.build = () => state.commits.build();
  state.send = (built, current = state.file, opening = source) => commitEdits({ current, ...built.request, opening, seal });
  state.commit = () => {
    const built = state.build();
    const receipt = state.send(built);
    state.file = receipt.text;
    state.commits.apply(built.pending, receipt);
    return receipt;
  };
  state.blocks = (words) => [...document.querySelectorAll("[data-ge-block]")].filter((node) => node.textContent === words);
  return state;
}

// Nothing a commit says it wrote is missing from what it wrote: a text applied or merged is in the file.
const textsLanded = (receipt, label) => {
  for (const entry of receipt.texts) if (entry.status !== "conflict") assert.ok(receipt.text.includes(entry.html ?? ""), `${label}: ${entry.key} said ${entry.status}`);
};

// Each check runs whatever the others do, and every failure is said before the file fails.
const failures = [];
const check = (index, run) => {
  try {
    run();
  } catch (error) {
    failures.push(`check ${index}: ${error.message.split("\n")[0]}`);
  }
};

const TWINS = page("  <p>twin</p>\n  <p>middle</p>\n  <p>twin</p>\n");

// S2-1: the first of two twins deleted, the commit written, its answer lost (the server stopped before it kept the receipt),
// the same commit sent again: it finds the first twin gone, and the file is as the first sending left it.
check(1, () => {
  const s = studio(TWINS);
  removeUnit(s.blocks("twin")[0]);
  const built = s.build();
  const once = s.send(built);
  assert.deepEqual(paragraphs(once.text), ["middle", "twin"], "the first sending takes out the first twin");
  const twice = s.send(built, once.text);
  assert.deepEqual(twice.units.map((entry) => entry.status), ["applied"], "sent again: done already");
  assert.equal(twice.text, once.text, "sent again: nothing more taken out");
});

// The same, three twins side by side: the one deleted cannot be told from the two left by its place (what stands before it
// now stood before the one deleted), so sent again it is refused, not a second twin taken out.
check(2, () => {
  const s = studio(page("  <p>twin</p>\n  <p>twin</p>\n  <p>twin</p>\n  <p>end</p>\n"));
  removeUnit(s.blocks("twin")[0]);
  const built = s.build();
  const once = s.send(built);
  assert.deepEqual(paragraphs(once.text), ["twin", "twin", "end"]);
  const twice = s.send(built, once.text);
  assert.deepEqual(paragraphs(twice.text), ["twin", "twin", "end"], "sent again: no second twin taken out");
  assert.deepEqual(twice.units.map((entry) => [entry.status, entry.reason]), [["conflict", "ambiguous"]], "which twin it was is not known: the reader is asked");
});

// The page's own deletions, one commit after another, of twins with no ids, its opening version kept: the second finds the
// one left by what stands around it.
check(3, () => {
  const s = studio(TWINS);
  removeUnit(s.blocks("twin")[0]);
  assert.deepEqual(s.commit().units.map((entry) => entry.status), ["applied"]);
  removeUnit(s.blocks("twin")[0]);
  const second = s.commit();
  assert.deepEqual(second.units.map((entry) => entry.status), ["applied"], "the second twin, deleted after the first");
  assert.deepEqual(paragraphs(s.file), ["middle"]);
});

// Someone else took out the second twin meanwhile; the reader deletes the first: the one left is the first, by its place.
check(4, () => {
  const s = studio(TWINS);
  s.file = TWINS.replace("  <p>middle</p>\n  <p>twin</p>\n", "  <p>middle</p>\n");
  removeUnit(s.blocks("twin")[0]);
  const answer = s.commit();
  assert.deepEqual(answer.units.map((entry) => entry.status), ["applied"]);
  assert.deepEqual(paragraphs(answer.text), ["middle"]);
});

// S2-4: someone else took out the first twin; the reader deletes the first twin too and writes in the last one, in one
// commit. Both of the page's twins were found as the one twin the file has: the deletion took the reader's words with it,
// both answered applied. The deletion is done (the first is gone), the words go into the last twin.
check(5, () => {
  const s = studio(TWINS);
  s.file = TWINS.replace("  <p>twin</p>\n  <p>middle</p>", "  <p>middle</p>");
  const [first, last] = s.blocks("twin");
  last.innerHTML = "keep my edit";
  removeUnit(first);
  const answer = s.commit();
  textsLanded(answer, "S2-4");
  assert.ok(answer.text.includes("keep my edit"), "the reader's words are in the file");
  assert.deepEqual(paragraphs(answer.text), ["middle", "keep my edit"]);
});

// The same with the twins side by side, nothing around them to tell which one is left: neither goes, the words not lost.
check(6, () => {
  const source = page("  <p>twin</p>\n  <p>twin</p>\n");
  const s = studio(source);
  s.file = page("  <p>twin</p>\n");
  const [first, last] = s.blocks("twin");
  last.innerHTML = "keep my edit";
  removeUnit(first);
  const answer = s.commit();
  textsLanded(answer, "S2-4, side by side");
  const text = answer.texts[0];
  assert.ok(text.status === "conflict" || answer.text.includes("keep my edit"), `the words are in the file or on a card: ${JSON.stringify(answer.texts)}`);
  assert.deepEqual(answer.units.map((entry) => entry.status), ["conflict"], "the deletion is not written over the one twin left");
  assert.equal(paragraphs(answer.text).length, 1, "the one twin left stays");
});

// Two edits of the twins, the first twin taken out by someone else: the edit of the first is no one's (a card), the edit of
// the last goes into the last (GPT's `twins`: the first edit was written over the last twin, the second a conflict).
check(7, () => {
  const s = studio(TWINS);
  s.file = TWINS.replace("  <p>twin</p>\n  <p>middle</p>", "  <p>middle</p>");
  const [first, last] = s.blocks("twin");
  first.innerHTML = "first edit";
  last.innerHTML = "second edit";
  const answer = s.commit();
  textsLanded(answer, "two edits");
  assert.deepEqual(paragraphs(answer.text), ["middle", "second edit"], "the last twin's edit in the last twin");
  assert.deepEqual(answer.texts.map((entry) => entry.status).sort(), ["applied", "conflict"]);
});

// No two of the page's units are one unit of the file: two found exactly as the same one (twins the file has fewer of,
// nothing around them to tell them by) are neither of them, each a card.
check(8, () => {
  const source = page("  <p>twin</p>\n  <p>twin</p>\n");
  const s = studio(source);
  s.file = page("  <p>twin</p>\n");
  const [first, last] = s.blocks("twin");
  first.innerHTML = "first edit";
  last.innerHTML = "second edit";
  const answer = s.commit();
  textsLanded(answer, "two edits, side by side");
  assert.deepEqual(answer.texts.map((entry) => [entry.status, entry.reason]), [["conflict", "ambiguous"], ["conflict", "ambiguous"]]);
  assert.deepEqual(paragraphs(answer.text), ["twin"], "the file as it was");
});

// S2-6, S2-11: a code block's spaces are its words. The reader changes the indentation of a line, someone else a word of
// another (and the other way round): both go in, the indentation too. Tabs and line breaks as well.
check(9, () => {
  const code = "if ok:\n    run()\n    log(1)";
  const dedented = "if ok:\n    run()\nlog(1)";
  const changed = "if ok:\n    run()\n    log(2)";
  const both = "if ok:\n    run()\nlog(2)";
  const spaces = { spaces: true };
  assert.equal(mergeText(code, dedented, changed, spaces), both, "the reader's indentation, their word");
  assert.equal(mergeText(code, changed, dedented, spaces), both, "the reader's word, their indentation");
  assert.equal(mergeText("a\tb\nc d", "a    b\nc d", "a\tb\nc e", spaces), "a    b\nc e", "a tab made spaces");
  assert.equal(mergeText("a\tb\nc d", "a\tb\nc e", "a    b\nc d", spaces), "a    b\nc e", "a tab made spaces, the other way");
  assert.equal(mergeText("x = 1\ny = 2", "x = 1\n\ny = 2", "x = 1\ny = 3", spaces), "x = 1\n\ny = 3", "a line break added");
  assert.equal(mergeText("x = 1\ny = 2", "x = 1\ny = 3", "x = 1\n\ny = 2", spaces), "x = 1\n\ny = 3", "a line break added, the other way");
  assert.equal(mergeText("a  b c", "a b c", "a  b d", spaces), "a b d", "a run of spaces made one");
  assert.equal(mergeText("a b c", "a  b c", "a b c", spaces), "a  b c", "spaces alone on one side");
  assert.equal(mergeText("f(a, b)", "f(a,  b)", "f(a, c)", spaces), null, "two changes side by side, a space between them no anchor: a conflict");
  // A paragraph's words still fold their spaces (the editor writes them its own way): a run of spaces there is a space.
  assert.equal(mergeText("甲 乙 丙", "甲  乙 丙", "甲 乙 丁"), "甲 乙 丁");
  assert.equal(mergeText("a\tb c", "a b c", "a\tb d"), "a\tb d");
});

// The same through a commit: a code block someone else changed since the page's last commit, merged either way.
check(10, () => {
  const source = page('  <div class="doc-code" data-language="python"><div class="doc-code-title"></div><pre><code>if ok:\n    run()\n    log(1)</code></pre></div>\n  <p>after</p>\n');
  const code = (s) => s.document.querySelector("code");
  for (const [mine, theirs, label] of [["if ok:\n    run()\nlog(1)", "if ok:\n    run()\n    log(2)", "the reader's indentation"], ["if ok:\n    run()\n    log(2)", "if ok:\n    run()\nlog(1)", "the reader's word"]]) {
    const s = studio(source);
    s.file = source.replace("if ok:\n    run()\n    log(1)", theirs);
    code(s).textContent = mine;
    const answer = s.commit();
    assert.deepEqual(answer.texts.map((entry) => entry.status), ["merged"], `${label}: ${JSON.stringify(answer.texts)}`);
    assert.ok(answer.text.includes("<code>if ok:\n    run()\nlog(2)</code>"), `${label}: both changes, the indentation too`);
  }
});

// The page's undo of a code block's indentation once a commit merged someone else's word into it (history.mjs textFor, three
// ways against what the block holds now): the indentation goes back, their word stays (folded, the undo changed nothing).
check(11, () => {
  const { window } = new JSDOM('<main><div class="doc-code"><pre><code data-ge-kind="code" data-ge-block="0" contenteditable="true">if ok:\n    run()\n    log(1)</code></pre></div></main>');
  // What the caret's placing after an undo reads of the page's globals (a page's own, in the browser).
  const previous = { window: globalThis.window, document: globalThis.document, getSelection: globalThis.getSelection };
  Object.assign(globalThis, { window, document: window.document, getSelection: () => window.getSelection() });
  window.HTMLElement.prototype.scrollIntoView = () => {};
  try {
    const host = window.document.querySelector("code");
    const refused = [];
    const history = createHistory({ changed() {}, beforeUndo() {}, blocks: () => [host], afterText() {}, refuse: (why) => refused.push(why) });
    history.recordText(host);
    host.textContent = "if ok:\n    run()\nlog(1)"; // the reader takes the last line out of the if
    history.recordText(host);
    host.textContent = "if ok:\n    run()\nlog(2)"; // a commit merged the Agent's word in
    history.merged(host);
    history.undo();
    assert.deepEqual(refused, []);
    assert.equal(host.textContent, "if ok:\n    run()\n    log(2)", "the indentation undone, the Agent's word kept");
  } finally {
    Object.assign(globalThis, previous);
  }
});

// Twins side by side, nothing between them to tell them by, the page's own commits one after another (the review of
// 2026-12-13 of the fix of S2-1): a twin the page gave an id since (dragged away, or named beside a block made next to it)
// is still in the file, so the file has as many as the page opened with, and the other one deleted next is the one left,
// as before (applied). The id-carrying twin is counted, never taken for it.
const ROW = page("  <p>A</p>\n  <p>x</p>\n  <p>x</p>\n  <p>B</p>\n  <p>C</p>\n");
const statuses = (receipt) => receipt.units.map((entry) => entry.status);

check(12, () => {
  const s = studio(ROW);
  s.blocks("C")[0].after(s.blocks("x")[0]); // the first twin dragged to the end
  assert.deepEqual(statuses(s.commit()), ["applied"], "the move");
  assert.deepEqual(paragraphs(s.file), ["A", "x", "B", "C", "x"]);
  removeUnit(s.blocks("x")[0]); // the other twin, left where it was
  const second = s.commit();
  assert.deepEqual(second.units.map((entry) => [entry.status, entry.reason ?? null]), [["applied", null]], "a twin moved away is still a twin: the one left deleted");
  assert.deepEqual(paragraphs(s.file), ["A", "B", "C", "x"]);
});

check(13, () => {
  const s = studio(ROW);
  const added = newHost(s.document, "paragraph");
  added.textContent = "N";
  s.blocks("A")[0].after(added); // a block made beside the first twin: the twin is named, given an id
  const first = s.commit();
  const made = [...first.texts, ...first.units];
  assert.ok(made.length > 0 && made.every((entry) => entry.status === "applied"), JSON.stringify(made));
  assert.deepEqual(paragraphs(s.file), ["A", "N", "x", "x", "B", "C"]);
  assert.match(s.file, /<p data-block-id="[a-z0-9]{8}">x<\/p>\n  <p>x<\/p>/, "the twin beside it named, given an id");
  removeUnit(s.blocks("x")[1]);
  const second = s.commit();
  assert.deepEqual(second.units.map((entry) => [entry.status, entry.reason ?? null]), [["applied", null]], "the twin named beside the new block is still a twin: the other deleted");
  assert.deepEqual(paragraphs(s.file), ["A", "N", "x", "B", "C"]);
});

// The page's own edit of the first twin, or its deletion, then a deletion of the other: the file alone cannot tell this
// from a twin taken out by someone else (the page would have to say how many twins it has left, and which this is). Never
// the wrong one deleted, nothing lost: the deletion done, or refused `ambiguous` with the file as it was (the cost,
// docs/editor.md "Commits").
const doneOrAsked = (receipt, done, asked, label) => {
  const [entry] = receipt.units;
  if (entry.status === "applied") assert.deepEqual(paragraphs(receipt.text), done, `${label}: done`);
  else {
    assert.deepEqual([entry.status, entry.reason], ["conflict", "ambiguous"], label);
    assert.deepEqual(paragraphs(receipt.text), asked, `${label}: the file as it was`);
  }
};

check(14, () => {
  const s = studio(ROW);
  s.blocks("x")[0].innerHTML = "x edited";
  assert.ok(s.commit().texts.every((entry) => entry.status === "applied"));
  removeUnit(s.blocks("x")[0]);
  doneOrAsked(s.commit(), ["A", "x edited", "B", "C"], ["A", "x edited", "x", "B", "C"], "the other twin after an edit");
});

check(15, () => {
  const s = studio(ROW);
  removeUnit(s.blocks("x")[0]);
  assert.deepEqual(statuses(s.commit()), ["applied"]);
  removeUnit(s.blocks("x")[0]);
  doneOrAsked(s.commit(), ["A", "B", "C"], ["A", "x", "B", "C"], "the second twin after the first");
});

// A twin carrying its id since the page opened is no twin of the ones it names by where they stood (byOpening's `another`),
// in the file as in the opening version: counted on neither side. Someone else took out the last of three; the reader
// deletes that one too: the one left with no id is never taken out for it.
check(17, () => {
  const source = page('  <p data-block-id="aaaaaaaa">x</p>\n  <p>x</p>\n  <p>x</p>\n  <p>end</p>\n');
  const s = studio(source);
  s.file = source.replace("  <p>x</p>\n  <p>end</p>", "  <p>end</p>");
  removeUnit(s.blocks("x")[2]);
  const answer = s.commit();
  assert.deepEqual(paragraphs(answer.text), ["x", "x", "end"], "the twin left stays");
  assert.ok(["applied", "conflict"].includes(answer.units[0].status), JSON.stringify(answer.units));
});

// S2-1 with the opening version gone (its snapshot dropped, 50 kept a document): a deletion sent again, the endpoint
// knowing no more that the page opened with twins, takes out nothing more: the one unit left of that hash is only
// `unsure`, so the deletion is refused (a card), never the other twin taken out.
check(16, () => {
  const s = studio(TWINS);
  removeUnit(s.blocks("twin")[0]);
  const built = s.build();
  const once = s.send(built);
  assert.deepEqual(paragraphs(once.text), ["middle", "twin"]);
  const twice = s.send(built, once.text, null);
  assert.deepEqual(paragraphs(twice.text), ["middle", "twin"], "sent again with no opening version: the other twin stays");
  assert.deepEqual(twice.units.map((entry) => [entry.status, entry.reason]), [["conflict", "ambiguous"]]);
  // An edit named so goes in all the same (two twins' words alike, nothing lost).
  const t = studio(TWINS);
  t.blocks("twin")[1].innerHTML = "the last edited";
  const edit = t.send(t.build(), page("  <p>middle</p>\n  <p>twin</p>\n"), null);
  assert.deepEqual(edit.texts.map((entry) => entry.status), ["applied"]);
  assert.deepEqual(paragraphs(edit.text), ["middle", "the last edited"]);
});

if (failures.length > 0) {
  console.error(failures.join("\n"));
  process.exit(1);
}
console.log("Checked commits naming twins and code: a deletion of a twin sent again taking out nothing more, twins the file has fewer of found by what stands around them or refused, never two of the page's units on one of the file's, and a code block's spaces merged as words either way, by a commit and by the page's undo.");
