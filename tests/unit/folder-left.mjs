import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { sectionAfter } from "../../src/editor/components/section/page.mjs";
import { lostKey, pendingKey, stateKey } from "../../src/editor/page/autosave.mjs";
import { dropLeft, leftOf, lostPlace, pendingPrefix, statePlace } from "../../src/editor/page/folder-left.mjs";
import { advance, open as openOn, page, play, server, stop, storage } from "./page-harness.mjs";

// What a local folder's read-only page reads of the words this browser holds of its document (src/editor/page/folder-left.mjs;
// GPT's cross-check S4-9c, its other half, 2026-12-13: a Markdown file grown past 2 MB answers the editor's commit `large`, the
// reader's words left in its crash buffer, and the read-only page, folder-page.mjs, read none of it). The crash buffer here is one
// an editor page left (autosave.mjs over commit.mjs in jsdom, page-harness.mjs), its commits refused as the server refuses them
// past 2 MB; the browser scenario is folderMarkdownLargeLeft.

const SOURCE = page(`  <section class="doc-section" aria-labelledby="a">
    <h2 id="a">第一章</h2>
    <p>甲段落，写的是开头。</p>
    <p>乙段落，写的是中间。</p>
  </section>
`);
const { document: doc } = new JSDOM("").window;

// The editor's keys, as autosave.mjs writes them.
assert.equal(`${pendingPrefix("demo")}tab`, pendingKey("demo", "tab"), "a tab's crash buffer");
assert.equal(statePlace("demo", "tab"), stateKey("demo", "tab"), "its state");
assert.equal(lostPlace("demo"), lostKey("demo"), "the lost list");

play();
try {
  const local = storage();
  const net = server(SOURCE);
  const real = net.fetch;
  // Every commit answered as the server answers one of a Markdown file past 2 MB (S4-8).
  net.fetch = async (url, init) => (String(url).includes("/commit")
    ? { status: 409, json: async () => ({ ok: false, reason: "large", message: "这个 Markdown 文件超过了 2 MB，Gallery 不再修改它，这次的修改没有存下" }) }
    : real(url, init));
  const t = openOn(net, local, { tab: "gone" });
  t.text("甲段落").textContent = "甲段落，读者改的字。";
  sectionAfter(t.section("第一章")).focus.textContent = "读者新写的一段";
  t.change(true);
  await advance(1500);
  assert.deepEqual(t.failures, ["large"], "refused as large");
  assert.ok(t.buffer()?.sent, "the words in the crash buffer, the commit refused with them");

  // Read back: the words of the text changed and of the block made, each once.
  const left = leftOf(local, "demo", new Set(), doc);
  assert.ok(left?.text.includes("甲段落，读者改的字。") && left.text.includes("读者新写的一段"), `the reader's words: ${left?.text}`);
  assert.equal(left.text.split("甲段落，读者改的字。").length, 2, "each once (the commit refused and the buffer's own carry it both)");
  assert.ok(left.held.has(pendingKey("demo", "gone")) && left.at > 0, "the buffer's key held, its time");
  assert.equal(leftOf(local, "demo", new Set(["gone"]), doc), null, "an editor tab still open: its words its own, none here");
  assert.equal(leftOf(local, "other", new Set(), doc), null, "another document's: none");

  // What the pages could not put back, a buffer that does not read, one keeping texts no commit carries, a code block's lines.
  local.set(lostKey("demo"), JSON.stringify([{ why: "changed", html: "<b>丢失</b>列表里的字", time: 5 }, { why: "draft", text: "列表里没写完的" }]));
  local.set(pendingKey("demo", "broken"), "{不是 JSON 的暂存");
  local.set(pendingKey("demo", "kept"), JSON.stringify({ v: 2, time: 9, sent: null, request: { texts: [{ key: 1, parts: [{ keep: true, html: "<code>  缩进\n    更深的一行</code>" }] }], units: [{ key: 2, unit: { id: "x" }, move: {} }] }, keep: [{ why: "draft", text: "还没写完的块" }, { why: "reverted", html: "<p>被改回去的<i>字</i></p>" }] }));
  local.set(stateKey("demo", "gone"), "{\"sent\":\"r1\"}");
  const all = leftOf(local, "demo", new Set(), doc);
  for (const words of ["丢失列表里的字", "列表里没写完的", "{不是 JSON 的暂存", "还没写完的块", "被改回去的字", "    更深的一行", "甲段落，读者改的字。"]) assert.ok(all.text.includes(words), `${words}: ${all.text}`);
  assert.ok(all.held.has(stateKey("demo", "gone")) && all.held.has(lostKey("demo")), "the buffer's state and the lost list held too");
  const some = leftOf(local, "demo", new Set(["another"]), doc);
  assert.ok(some.text.includes("甲段落，读者改的字。") && !some.text.includes("丢失列表里的字"), "an editor tab of it open: the lost list its page's to show");

  // 丢掉: the keys read, each only while it holds what it held then.
  local.set(pendingKey("demo", "broken"), "{又写了一次的暂存");
  assert.equal(dropLeft(local, all.held), 1, "one written since stays");
  assert.deepEqual([pendingKey("demo", "gone"), stateKey("demo", "gone"), pendingKey("demo", "kept"), lostKey("demo")].map((key) => local.get(key)), [null, null, null, null], "the rest gone");
  assert.equal(local.get(pendingKey("demo", "broken")), "{又写了一次的暂存", "the one written since as it is");
  assert.equal(leftOf(local, "demo", new Set(), doc)?.text, "{又写了一次的暂存", "read again: it alone");
} finally {
  stop();
}
console.log("folder-left: ok");
