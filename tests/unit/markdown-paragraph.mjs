import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { documentOfScan, scan, scanParagraph, scanWeight, withScans } from "../../src/editor/source/blocks.mjs";
import { paragraphTree } from "../../src/editor/source/paragraph-tree.mjs";
import { JOBS, forgetKept, lightView, fullView, releasePage } from "../../src/formats/markdown/bounded-jobs.mjs";
import { putParagraph } from "../../src/formats/markdown/paragraph-put.mjs";
import { parseMarkdown } from "../../src/formats/markdown/parse.mjs";
import { put } from "../../src/formats/markdown/put.mjs";
import { renderView } from "../../src/formats/markdown/render.mjs";
import { markdownOfSize } from "../fixtures/formats/generate.mjs";

// The fast path and the whole writer produce the same bytes, source positions, character maps,
// shadow ids and splices. Never shift the previous view in place (a second page can still use it).
const options = { doc: "abcd1234", name: "test.md" };
const render = (file, dialect = {}) => renderView(parseMarkdown(file, dialect), { ...options, dialect });
function agree(file, view, result) {
  const quick = withScans(() => putParagraph(file, view, result));
  const whole = withScans(() => put(file, view, result));
  assert.ok(quick);
  assert.deepEqual(quick, whole);
  assert.deepEqual(quick.view.parsed, whole.view.parsed);
  assert.deepEqual(view.parsed, parseMarkdown(file, view.options.dialect));
  return quick;
}
for (const eol of ["\r", "\n", "\r\n"]) {
  for (const obsidian of [false, true]) {
    const sample = ["---", "title: Example", "---", "", "开头 一个段落", "", "Words with **marks** and [links](file.md) here", "",
      "## Title", "", "> [!NOTE]", "> Quote", "", "- [ ] Task", "  - Nested", "", "| a | b |", "|---|---|", "| c | d |", "",
      "After \u3000www.example.com", "", "结尾 文字"].join(eol);
    let file = "\uFEFF" + sample;
    let view = render(file, { obsidian, wikilinks: obsidian });
    for (const [old, next] of [["一个段落", "一个段落增"], ["here", "字"], ["开头", "另起"], ["结尾 文字", "结尾 文字更多"], ["文字更多", "文字"]]) {
      const answer = agree(file, view, view.text.replace(old, next));
      assert.equal(answer.file, file.replace(old, next));
      ({ file, view } = answer);
    }
    // A structural change immediately after the local edits must still use the right, shifted locations.
    const changed = view.text.replace("Nested", "Nested <strong>item</strong>");
    const fresh = renderView(parseMarkdown(file, { obsidian }), { ...view.options, ids: view.ids });
    const again = (previous) => withScans(() => put(file, previous, changed));
    assert.ok(again(view).file.includes("Nested **item**"));
    assert.deepEqual(again(view), again(fresh));
  }
}

for (const [file, after] of [
  ["# Header\n\nPlain words\n\nOther", (s) => s.replace("Plain", "Longer").replace("Other", "Else")],
  ["A first\nB second", (s) => s.replace("first", "next")],
  ["- Inside list", (s) => s.replace("Inside", "Outside")],
  ["Test here", (s) => s.replace("here", "<em>here</em>")],
  ["Test here", (s) => s.replace("Test", "1.")],
  ["See [name]\n\n[name]: https://example.org", (s) => s.replace("See", "Open")],
  ["Here\n\n<!-- gallery  \n-->", (s) => s.replace("Here", "There")],
  ["# Title\r\nText\r\n\r\nOther", (s) => s.replace("Text", "Other")],
  ["Text\r\n# Title", (s) => s.replace("Text", "Other")],
]) {
  const view = render(file);
  assert.notEqual(view.text, after(view.text));
  assert.equal(putParagraph(file, view, after(view.text)), null);
}
{
  const last = "Title\r\n\r\nLast words\r\n";
  const v = render(last);
  agree(last, v, v.text.replace("words", "test"));
  const file = markdownOfSize(40000);
  const before = render(file);
  const result = before.text.replace("这是为了", "现在准备");
  const quick = agree(file, before, result);
  assert.equal(putParagraph(file + "!", before, result), null);
  const args = { current: file, before: lightView(before), result };
  const saved = JOBS.put(args);
  assert.deepEqual(saved, { ...quick, view: lightView(quick.view), removed: saved.removed });
  assert.deepEqual(saved.removed.map(([name, list]) => [name, list.length]), [["writes", 1]], "the write kept for an undo, and nothing else");
  assert.equal(JOBS.put({ ...args, current: file + "!" }).refused[0].reason, "stale");
  assert.equal(JOBS.put({ ...args, most: 5 }).refused[0].reason, "large");
  forgetKept();
}

// The main-thread receipt uses the updated parse5 tree. Compare every location, including attributes
// and nested tags after the edit, as well as the engine's scan and the weights used for eviction.
{
  const snapshot = (node) => JSON.stringify(node, (name, value) => name === "parentNode" ? undefined : value);
  let source = render(markdownOfSize(45000)).text;
  let previous = scan(source);
  for (const [old, words] of [["生成的", "写📕"], ["写📕", "👋🏽 欢迎"], ["欢迎", "a"], ["中英文", "中英文并排"], ["为了", "方便"]]) {
    const next = source.replace(old, words);
    const was = snapshot(documentOfScan(previous));
    const tree = paragraphTree(documentOfScan(previous), previous.blocks, source, next);
    assert.ok(tree);
    const full = scan(next);
    assert.equal(snapshot(tree), snapshot(documentOfScan(full)));
    const fast = withScans(() => {
      scanParagraph(source, next, previous);
      return scan(next);
    });
    assert.equal(snapshot(fast), snapshot(full));
    assert.equal(scanWeight(fast, next), scanWeight(full, next));
    assert.equal(snapshot(documentOfScan(previous)), was);
    for (const block of fast.blocks) assert.ok(block.node.parentNode.childNodes.includes(block.node));
    source = next;
    previous = fast;
  }
  for (const change of ["\n", "<b>换</b>", "&amp;", "\u0000"]) {
    assert.equal(paragraphTree(documentOfScan(previous), previous.blocks, source, source.replace("方便", change)), null);
  }
}
// Identical bytes in two panes share a parse, not a view. Eviction is per document,
// even when the same text has multiple sets of shadow ids.
{
  forgetKept();
  const file = "# 大文档\n\n正文\n";
  const a = fullView(file, options);
  const b = fullView(file, { ...options, doc: "right" });
  assert.equal(a.parsed, b.parsed);
  releasePage(options.doc);
  assert.equal(fullView(file, { ...options, doc: "right" }), b);
  const next = fullView(file, options);
  assert.notEqual(next, a);
  assert.equal(next.parsed, b.parsed);
  releasePage(options.doc);
  releasePage("right");
  assert.notEqual(fullView(file, options).parsed, b.parsed, "the last view released the parse");
  forgetKept();
}
console.log("markdown-paragraph passed");
