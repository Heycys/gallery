import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { frameScript, pageScriptFirst, scriptBefore, withFrameScript } from "../../src/server/content-source.mjs";
import { INPLACE_BOUNDS, PINNED, frameInplace } from "../../src/server/web-inplace-frame.mjs";
import { anchorAt, elementsOf, paragraphAt, paragraphWords, replicaOf, spacesOf } from "../../src/editor/page/web-inplace.mjs";
import { TEXT_LINES, TEXT_SKIPPED, cleanWebAnchor, webGlyphs } from "../../src/shared/web-notes.mjs";
import { RUN_BOUNDS, runWritten, webRun } from "../../src/shared/web-run.mjs";
import { webTarget } from "../../src/formats/web-html/target.mjs";
import { planTextEdit } from "../../src/formats/web-html/put.mjs";

// A plain page's words edited where they stand (hi-inplace; docs/folders.md "Words edited where they stand"): the host's part
// (src/editor/page/web-inplace.mjs) works out from the frame's raw data what the server reads of the file, and the frame's script
// (src/server/web-inplace-frame.mjs) is put first. Here the frame's reading is done in jsdom as the frame does it (treeOf below
// mirrors it), and each answer compared with the server's own (target.mjs webTarget, put.mjs).

const RUN = RUN_BOUNDS.tags;
const inlineDom = (node) => node.nodeType === 1 && node.namespaceURI === "http://www.w3.org/1999/xhtml" && Object.hasOwn(RUN, node.localName) && !node.hasAttribute("hidden") && !/(^|;)\s*display\s*:\s*none/i.test(node.getAttribute("style") ?? "");
// The frame's treeOf (web-inplace-frame.mjs), over a jsdom tree.
function treeOf(base, list) {
  const walk = (node) => {
    const out = [];
    for (let child = node.firstChild; child; child = child.nextSibling) {
      list.push(child);
      if (child.nodeType === 3) out.push(child.data);
      else if (child.nodeType === 1) {
        const item = [child.localName.toLowerCase(), child.namespaceURI === "http://www.w3.org/1999/xhtml", [...child.attributes].map((a) => [a.name, a.value])];
        if (inlineDom(child)) item.push(...walk(child));
        out.push(item);
      } else out.push(0);
    }
    return out;
  };
  list.push(base);
  return walk(base);
}
// The frame's page words (its readPage: the notes' reading) and where text `node` starts in them.
function pageOf(document, node) {
  let text = "";
  let at = -1;
  const skip = new Set(TEXT_SKIPPED);
  const lines = new Set(TEXT_LINES);
  const stack = [document.body];
  while (stack.length) {
    const each = stack.pop();
    if (each === 0) { text += "\n"; continue; }
    if (each.nodeType === 3) { if (each === node) at = text.length; text += each.data; continue; }
    if (each.nodeType !== 1 || skip.has(each.localName)) continue;
    if (lines.has(each.localName)) { text += "\n"; stack.push(0); }
    for (let child = each.lastChild; child; child = child.previousSibling) stack.push(child);
  }
  return { text, at };
}
const pathOf = (element) => {
  const steps = [];
  for (let node = element; node && node.localName !== "body"; node = node.parentElement) {
    let index = 0;
    for (let sib = node.previousElementSibling; sib; sib = sib.previousElementSibling) if (sib.localName === node.localName) index++;
    steps.unshift([node.localName, index]);
  }
  return steps;
};
// What the host asks the server for the text `node` of page `html` (the frame's data read as the host reads it): its anchor,
// run, the replica and its paragraph.
function asked(html, select) {
  const dom = new JSDOM(html);
  const { document } = dom.window;
  const el = document.querySelector(select);
  const node = [...el.childNodes].find((child) => child.nodeType === 3 && child.data.trim());
  let base = node.parentElement;
  while (base && inlineDom(base)) base = base.parentElement;
  const list = [];
  const tree = treeOf(base, list);
  const { nodes } = replicaOf(tree);
  const n = list.indexOf(node);
  const page = pageOf(document, node);
  const texts = [...node.parentElement.childNodes].filter((child) => child.nodeType === 3);
  const anchor = anchorAt(page.text, webGlyphs(page.text), page.at, node.data.length, 1, { path: pathOf(node.parentElement), index: texts.indexOf(node) });
  const paragraph = paragraphAt(nodes[n]);
  const run = paragraph ? { signature: paragraph.run.signature, marks: paragraph.run.marks, words: paragraph.run.words } : null;
  return { dom, node, nodes, n, anchor, paragraph, run, list };
}
const page = (body) => `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>样例</title></head><body><main>${body}</main></body></html>`;

// ---------- the frame's script ----------
{
  const script = frameScript("http://127.0.0.1:1");
  assert.doesNotThrow(() => new Function(script), "the frame's script parses with its part of editing in place");
  // Its own part is plain ASCII (the page's bytes are read as latin1 where it is put in: content-source.mjs).
  assert.equal(/[^\x00-\x7f]/.test(frameInplace()), false, "the frame's part of editing in place is ASCII");
  // The core review of 2026-12-17 (R1): the port's listener added by the addEventListener the frame kept, never its onmessage set
  // (a setter a page put on MessagePort.prototype first would get the port); each message keyed by 16 random bytes of its own.
  assert.equal(/\.onmessage\s*=/.test(frameInplace()), false, "the frame never sets a port's onmessage");
  assert.ok(/getRandomValues/.test(frameInplace()) && /define\(message, "key"/.test(frameInplace()), "each of the frame's messages carries its key");
  assert.ok(PINNED.includes("overflow-wrap") && PINNED.includes("line-break") && PINNED.includes("box-shadow") && PINNED.includes("padding-left"), "the pinned properties hold what contenteditable and :focus rules change");
  assert.equal(INPLACE_BOUNDS.wait, 800, "a double-click waits 800 ms at most for the answer (D11)");
  // D30: a page whose own script comes first is said so (FIRST false), none in a comment or a <noscript> counted.
  assert.equal(scriptBefore("<!doctype html><script>1</script><meta charset=utf-8>"), true);
  assert.equal(scriptBefore("<!doctype html><!-- <script> --><noscript><script>1</script></noscript><meta charset=utf-8>"), false);
  assert.equal(scriptBefore("<!doctype html><html><head>"), false);
  assert.ok(withFrameScript("<!doctype html><script>1</script><meta charset=utf-8><body>x", script).includes("var FIRST = false;"));
  assert.ok(withFrameScript("<!doctype html><meta charset=utf-8><script>1</script><body>x", script).includes("var FIRST = true;"));
  // The server's own reading (its edit target refuses such a page, `first`): the place the frame's script goes found as it is put in.
  assert.equal(pageScriptFirst("<!doctype html><html><head><script>1</script><meta charset=utf-8><title>x</title></head><body>x"), true);
  assert.equal(pageScriptFirst("<!doctype html><html><head><meta charset=utf-8><script>1</script></head><body>x"), false);
  assert.equal(pageScriptFirst("<!doctype html><p>x</p><script>1</script>"), false);
  // The window's message listener takes the host's word only from a trusted event (6.2 item 8).
  assert.ok(script.includes("if (!event.isTrusted || event.source !== host"), "the host's messages: trusted events alone");
}

// ---------- the paragraph: the host's reading of the frame's data is the server's of the file ----------
{
  const html = page(`<p id="a">季度借阅量比上季度增加了 <b>12%</b>，详见<a href="#t">下表</a>。</p><p id="b">另一段普通的字。</p>`);
  const one = asked(html, "#a");
  assert.ok(one.paragraph, "a paragraph of bold and a link: one run");
  assert.equal(one.paragraph.run.signature, "#<b>#</b>#<a>#</a>#");
  assert.deepEqual(one.paragraph.tops.map((top) => top.n), [1, 2, 4, 5, 7], "its top items are the paragraph's children, numbered as the frame numbered them");
  // The same run as webRun reads of the DOM itself (the frame's own reading would be).
  const read = { tag: (n) => (n.nodeType === 1 ? n.localName : null), text: (n) => (n.nodeType === 3 ? n.data : null), html: (n) => n.nodeType === 1, attributes: (n) => [...n.attributes].map((a) => [a.name, a.value]), children: (n) => n.childNodes, parent: (n) => n.parentNode };
  const dom = webRun(one.node, read, RUN_BOUNDS);
  assert.equal(one.paragraph.run.signature, dom.signature);
  assert.deepEqual(one.paragraph.run.marks, dom.marks);
  assert.equal(one.paragraph.run.words, dom.words);
  const anchor = cleanWebAnchor({ kind: "web", ...one.anchor }, { page: true });
  assert.ok(anchor, "the anchor is one the route takes");
  const target = webTarget(html, { ...anchor, run: one.run });
  assert.equal(target.editable, true, JSON.stringify(target));
  assert.equal(target.card, "paragraph");
  assert.equal(target.same, true, "the page shows it as the file has it");
  assert.deepEqual(target.paragraph.texts.map((text) => text.words), one.paragraph.run.texts.map((text) => text.data));
  // A text pressed inside the bold: the same paragraph.
  const inner = asked(html, "#a b");
  assert.equal(inner.paragraph.run.signature, one.paragraph.run.signature);
  assert.deepEqual(inner.paragraph.tops.map((top) => top.n), [1, 2, 4, 5, 7]);
  // A list item holding a sublist: the run is its words before the sublist, the sublist none of it.
  const li = asked(page(`<ul><li id="i">第一项的字 <code>x</code><ul><li>子项</li></ul></li></ul>`), "#i");
  assert.equal(li.paragraph.run.signature, "#<code>#</code>");
  assert.equal(li.paragraph.tops.length, 2);
}

// ---------- the words handed back, held to the structure ----------
{
  const one = asked(page(`<p id="a">前面的字<b>加粗</b>后面的字<br>第二行</p>`), "#a");
  const { structure } = one.paragraph.run;
  const region = new Set();
  const mark = (node) => { region.add(node.n); for (const kid of node.kids ?? []) mark(kid); };
  one.paragraph.tops.forEach(mark);
  // [number, kind, words | tag, children] as the frame's nowOf says them.
  const T = (n, words) => [n, 0, words];
  const E = (n, tag, kids) => [n, 1, tag, kids];
  const as = one.paragraph.tops.map((top) => top.n);
  const [t0, b, t2, br, t3] = as;
  const bText = one.paragraph.tops[1].kids[0].n;
  assert.deepEqual(paragraphWords([T(t0, "前面改的字"), E(b, "b", [T(bText, "加粗")]), T(t2, "后面的字"), E(br, "br", []), T(t3, "第二行")], structure, region), { after: ["前面改的字", "加粗", "后面的字", "第二行"], drop: [] });
  // The bold's words all deleted, the browser took it out: dropped, its text "".
  const dropped = paragraphWords([T(t0, "前面的字"), T(t2, "后面的字"), E(br, "br", []), T(t3, "第二行")], structure, region);
  assert.deepEqual(dropped, { after: ["前面的字后面的字", "", "", "第二行"], drop: [0] });
  assert.ok(runWritten(structure, dropped.after, dropped.drop), "a drop the server's reading takes");
  // A new element the browser made (a <span>, a <font>): not written.
  assert.deepEqual(paragraphWords([T(t0, "前面的字"), E(-1, "span", [T(-1, "x")]), E(b, "b", [T(bText, "加粗")]), T(t2, "后面的字"), E(br, "br", []), T(t3, "第二行")], structure, region), { changed: true });
  // Texts the browser split are joined; a text new beside one counts as its words.
  assert.deepEqual(paragraphWords([T(t0, "前面"), T(-1, "的字"), E(b, "b", [T(bText, "加粗")]), T(t2, "后面的字"), E(br, "br", []), T(t3, "第二行")], structure, region).after[0], "前面的字");
  // A list item's sublist is no part of the paragraph's words.
  const li = asked(page(`<ul><li id="i">第一项 <code>x</code><ul><li>子项</li></ul></li></ul>`), "#i");
  const liRegion = new Set();
  const liMark = (node) => { liRegion.add(node.n); for (const kid of node.kids ?? []) liMark(kid); };
  li.paragraph.tops.forEach(liMark);
  const sub = li.paragraph.parent.kids[2].n;
  const code = li.paragraph.tops[1];
  assert.deepEqual(paragraphWords([T(li.paragraph.tops[0].n, "第一项改了 "), E(code.n, "code", [T(code.kids[0].n, "x")]), E(sub, "ul", [])], li.paragraph.run.structure, liRegion), { after: ["第一项改了 ", "x"], drop: [] });
}

// ---------- two elements of one tag side by side: held by their numbers (hi-inplace review R8) ----------
{
  const one = asked(page(`<p id="lk">Read <a href="https://x.example/docs">docs</a>, <a href="https://y.example/faq">FAQ</a> today.</p>`), "#lk");
  const { structure } = one.paragraph.run;
  const region = new Set();
  const mark = (node) => { region.add(node.n); for (const kid of node.kids ?? []) mark(kid); };
  one.paragraph.tops.forEach(mark);
  const T = (n, words) => [n, 0, words];
  const E = (n, tag, kids) => [n, 1, tag, kids];
  const numbers = elementsOf(one.paragraph).map((node) => node.n);
  const [t0, a1, t2, a2, t4] = one.paragraph.tops;
  assert.equal(numbers.length, 2);
  // The first link's words deleted, the browser took it out: the first dropped, the second kept with its own words.
  const first = paragraphWords([T(t0.n, "Read , "), E(a2.n, "a", [T(a2.kids[0].n, "FAQ")]), T(t4.n, " today.")], structure, region, numbers);
  assert.deepEqual(first, { after: ["Read , ", "", "", "FAQ", " today."], drop: [0] });
  assert.ok(runWritten(structure, first.after, first.drop), "a drop of the first link the server's reading takes");
  // The second one's deleted: it dropped, the first kept.
  const second = paragraphWords([T(t0.n, "Read "), E(a1.n, "a", [T(a1.kids[0].n, "docs")]), T(t2.n, ",  today.")], structure, region, numbers);
  assert.deepEqual(second, { after: ["Read ", "docs", ",  today.", "", ""], drop: [1] });
  // Both kept, words typed in the second: no drop.
  assert.deepEqual(paragraphWords([T(t0.n, "Read "), E(a1.n, "a", [T(a1.kids[0].n, "docs")]), T(t2.n, ", "), E(a2.n, "a", [T(a2.kids[0].n, "FAQs")]), T(t4.n, " today.")], structure, region, numbers), { after: ["Read ", "docs", ", ", "FAQs", " today."], drop: [] });
  // A link of the browser's own (-1) where the first was: one added, not the first.
  assert.deepEqual(paragraphWords([T(t0.n, "Read "), E(-1, "a", [T(-1, "docs")]), T(t2.n, ", "), E(a2.n, "a", [T(a2.kids[0].n, "FAQ")]), T(t4.n, " today.")], structure, region, numbers), { changed: true });
}

// ---------- U+00A0 (D19) ----------
{
  assert.equal(spacesOf("ab", "a b"), "a b", "between two characters a plain space");
  assert.equal(spacesOf("ab", "ab "), "ab ", "at the end: kept (a plain one would be collapsed)");
  assert.equal(spacesOf("a b", "a  b"), "a  b", "beside another white space: kept");
  assert.equal(spacesOf("a\u00a0b", "a\u00a0b"), "a\u00a0b", "the page's own: kept");
  // The file's &nbsp; (the page's U+00A0) before or after the words changed, the lengths not the same: kept where they are
  // (hi-inplace check: a paragraph with &nbsp; and &copy; refused as touching them wherever the reader typed).
  const before = "开放时间：周一至周五\u00a09:00–21:00，周末\u00a010:00–18:00。© 2026 社区图书馆。";
  assert.equal(spacesOf(before, "开改" + before.slice(1)), "开改" + before.slice(1), "typed at the start");
  assert.equal(spacesOf(before, before.slice(0, -1) + "改。"), before.slice(0, -1) + "改。", "typed at the end");
  assert.equal(spacesOf(before, before.slice(0, 5) + "改" + before.slice(5)), before.slice(0, 5) + "改" + before.slice(5), "typed between them");
  // One the browser typed in the words changed, between two characters: a plain space.
  assert.equal(spacesOf(before, "开放\u00a0" + before.slice(2)), "开放 " + before.slice(2));
}

// ---------- a text alone, and a write the server plans ----------
{
  const html = page(`<p id="a">这段只有字。</p>`);
  const one = asked(html, "#a");
  const target = webTarget(html, { ...cleanWebAnchor({ kind: "web", ...one.anchor }, { page: true }), run: one.run });
  assert.equal(target.editable, true);
  const plan = planTextEdit(html, [{ op: "paragraph", ordinal: target.paragraph.ordinal, signature: target.paragraph.signature, before: ["这段只有字。"], after: ["这段只有字，改过了。"] }], { settled: true });
  assert.ok(plan && !plan.refused?.length, JSON.stringify(plan?.refused));
}

console.log("web-inplace: the frame's script (first, trusted, ASCII), the host's reading of a paragraph the server's (signature, marks, words, its top items), the words handed back held to its structure (typed, split, a drop, an element added, two links of one tag), U+00A0 (the file's kept), a text alone");
