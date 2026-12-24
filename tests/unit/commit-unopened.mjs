import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { codeBaseline, openCode } from "../../src/editor/components/code/index.mjs";
import { removeUnit } from "./page-harness.mjs";
import { CLOSED, captureLayout, newHost, prepareBlock, splitBlock } from "../../src/editor/page/core.mjs";
import { createCommits } from "../../src/editor/page/commit.mjs";
import { connectPages } from "../../src/editor/page/page-objects.mjs";
import { addBlockIds, commitEdits, hashOf, instrument } from "../../src/editor/source.mjs";

// What the page shows of a text block that is no text block of it now, and what a commit's answer makes of it (docs/editor.md
// "Commits", what the file says): a code block's code no press has opened (CLOSED: the lines the kit drew, components/code/),
// a block waiting to be prepared (page/later.mjs). Neither is a block the file has no more, whichever commit names its unit, or
// every word typed in it afterwards is no change of any block: never saved, nothing said (0.5.3 and before, the code of a block
// a paragraph was made beside). And a text block no commit sends, however the page came to it, is
// asked of the file, and said not to be saved where the file has none of it. The page's side in jsdom, the file's commitEdits.

const failures = [];
const check = (name, run) => {
  try {
    run();
  } catch (error) {
    failures.push(`${name}: ${error.stack ?? error}`);
  }
};

const page = (body) => `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>报告</title></head><body>
<main class="doc-page" data-doc-id="demo">
  <header class="doc-header"><h1 class="doc-title">报告</h1></header>
${body}</main>
</body></html>
`;
const seal = (source) => hashOf(`test:${source}`);

// A page opened on `source` with its code blocks as they are served: their text drawn by the kit, a line each in an element of its
// own, a line break between two (src/render/kit/code.js render), CLOSED on the pre. `waits(block)`: the text
// blocks left waiting to be prepared.
function studio(source, { waits = () => false } = {}) {
  const { html, map } = instrument(source);
  const { document } = new JSDOM(html).window;
  const baselines = new Map();
  for (const block of map.blocks) {
    const node = document.querySelector(`[data-ge-block="${block.id}"]`);
    if (block.kind === "code") {
      const pre = node.closest("pre");
      const lines = pre.textContent.split("\n");
      pre.innerHTML = `<code class="doc-code-lines">${lines.map((line) => `<span class="doc-code-line"><span class="doc-code-content">${line.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</span></span>`).join("\n")}</code>`;
      pre.removeAttribute("data-ge-block");
      pre.setAttribute(CLOSED, String(block.id));
      baselines.set(block.id, codeBaseline(block.inner, document));
    } else if (!waits(block)) baselines.set(block.id, prepareBlock(node, block));
  }
  let layout = captureLayout(document, map);
  const s = { document, map, baselines, file: source };
  s.commits = createCommits({ root: document, map, baselines, units: new Map(), boxes: new Map(), getLayout: () => layout, setLayout: (next) => (layout = next) });
  const blockOf = (pre) => map.blocks.find((entry) => entry.id === Number(pre.getAttribute(CLOSED)));
  // The code component's page object, what of it the commits ask (components/code/page.mjs: prepare).
  connectPages({
    code: {
      prepare(block, unit) {
        unit.querySelector("pre").setAttribute(CLOSED, String(block.id));
        return codeBaseline(block.inner, document);
      },
    },
  });
  // A commit built, written into the file and taken in; `between`: what happens while it is on its way.
  s.commit = ({ between = null } = {}) => {
    const built = s.commits.build();
    if (!built) return null;
    between?.();
    const receipt = commitEdits({ current: s.file, ...built.request, opening: source, seal });
    const wrote = receipt.text !== s.file;
    s.file = receipt.text;
    const { text, ...answer } = receipt;
    return { wrote, receipt, ...s.commits.apply(built.pending, { ...answer, foreign: false }) };
  };
  // Every commit there is to make, one after another; how many were made.
  s.settle = () => {
    for (let count = 0; count < 8; count++) if (!s.commit()) return count;
    throw new Error("the commits go on without end");
  };
  s.code = (words) => [...document.querySelectorAll(".doc-code")].find((node) => node.textContent.includes(words));
  s.p = (words) => [...document.querySelectorAll("p, li, h2")].find((node) => node.textContent.includes(words));
  // A press on a code block (components/code/page.mjs openAt), and words typed at the end of its code.
  s.type = (words, typed) => {
    const pre = s.code(words).querySelector("pre");
    const host = pre.hasAttribute(CLOSED) ? openCode(pre, blockOf(pre).id, blockOf(pre).inner) : pre.querySelector("code");
    host.textContent = `${host.textContent.replace(/\n$/, "")}${typed}\n`;
    return host;
  };
  return s;
}
const codes = (text) => [...text.matchAll(/<pre><code>([\s\S]*?)<\/code><\/pre>/g)].map((match) => match[1]);
const CODE = (words, title = "") => `  <div class="doc-code" data-language="js">${title ? `<div class="doc-code-title">${title}</div>` : ""}<pre><code>${words}</code></pre></div>\n`;
const NOTE = page(`  <p>前文</p>\n${CODE("let a = 1;\nlet b = 2;", "a.js")}  <p>后文</p>\n  <p>尾段</p>\n`);

// What the reader does around a code block they have not opened, then words typed in it.
const AROUND = {
  "a paragraph made below it"(s) {
    const made = newHost(s.document, "paragraph");
    made.textContent = "新段";
    s.p("后文").before(made);
  },
  "a paragraph made above it"(s) {
    const made = newHost(s.document, "paragraph");
    made.textContent = "新段";
    s.p("前文").after(made);
  },
  "the paragraph below it moved above it"(s) { s.p("前文").after(s.p("后文")); },
  "itself moved to the end"(s) { s.p("尾段").after(s.code("let a")); },
  "itself deleted and brought back"(s) {
    const [node, next] = [s.code("let a"), s.p("后文")];
    removeUnit(node);
    s.commits.marks();
    assert.ok(s.commit());
    assert.deepEqual(codes(s.file), []);
    next.before(node);
  },
  "its title typed in"(s) { s.code("let a").querySelector(".doc-code-title").append("x"); },
  "its language picked"(s) { s.code("let a").setAttribute("data-language", "python"); },
};
for (const [name, act] of Object.entries(AROUND)) {
  check(name, () => {
    const s = studio(NOTE);
    act(s);
    s.commits.marks();
    assert.equal(s.settle(), 1, "one commit, nothing left to say");
    assert.deepEqual(codes(s.file), ["let a = 1;\nlet b = 2;"], "its code as it was");
    assert.ok(s.code("let a").querySelector(`pre[${CLOSED}]`), "not opened by it");
    const block = s.map.blocks.find((entry) => entry.kind === "code" && !entry.gone);
    assert.equal(Number(s.code("let a").querySelector("pre").getAttribute(CLOSED)), block?.id, "the block of the file it stands for");
    s.type("let a", "\nlet c = 3;");
    assert.equal(s.settle(), 1);
    assert.deepEqual(codes(s.file), ["let a = 1;\nlet b = 2;\nlet c = 3;"], "the words typed in the file");
    assert.deepEqual(s.commits.counts(), { waiting: 0, drafts: 0 });
  });
}

// Taken out of the file by someone else and kept by the reader (恢复我的: putBack): written again as it was, line breaks and signs
// with it, and typed in from then on, or before the commit that writes it goes (`first`).
for (const first of [false, true]) check(`one the reader keeps that the file has no more${first ? ", typed in at once" : ""}`, () => {
  const s = studio(addBlockIds(page(`  <p>前文</p>\n${CODE("if (a &lt; b) {\n  go();\n}")}  <p>后文</p>\n`)).text);
  const unit = Number(s.code("go()").getAttribute("data-ge-unit"));
  s.file = s.file.replace(/ {2}<div class="doc-code"[\s\S]*?<\/pre><\/div>\n/, "");
  assert.deepEqual(codes(s.file), []);
  s.commits.putBack(unit, { gone: true, mine: true });
  if (!first) {
    assert.ok(s.settle() >= 1);
    assert.deepEqual(codes(s.file), ["if (a &lt; b) {\n  go();\n}"], "its text, whole");
  }
  s.type("go()", "\nend();");
  s.commits.marks();
  s.settle();
  assert.deepEqual(codes(s.file), ["if (a &lt; b) {\n  go();\n}\nend();"]);
});

// A page that is gone taken up by the next one (autosave.mjs recover): its commits run beside another page's components, whose map
// numbers the file's blocks as they are now. What they do of a code block is by their own map, and leaves the other page's alone.
check("a page taken up beside another", () => {
  const whole = addBlockIds(page(`  <p>前文</p>\n${CODE("if (a &lt; b) {\n  go();\n\n  end();\n}")}  <p>后文</p>\n  <p>尾段</p>\n`)).text;
  const without = whole.replace(/ {2}<div class="doc-code"[\s\S]*?<\/pre><\/div>\n/, "");
  // Deleted on both sides, the answer on its way as undo brings it back.
  const s = studio(whole);
  const [node, next] = [s.code("go()"), s.p("后文")];
  removeUnit(node);
  s.commits.marks();
  s.file = without;
  const other = studio(without); // the components are its own from here on
  const [blocks, baselines] = [structuredClone(other.map.blocks), new Map(other.baselines)];
  s.commit({ between: () => next.before(node) });
  s.commits.marks();
  s.settle();
  assert.deepEqual(codes(s.file), ["if (a &lt; b) {\n  go();\n\n  end();\n}"], "its own code, not the block the other page has at its number");
  assert.equal(s.file.split("后文").length, 2, "the rest as it was");
  assert.deepEqual([other.map.blocks, other.baselines], [blocks, baselines], "nothing of the other page's changed");
  const pre = s.code("go()").querySelector(`pre[${CLOSED}]`);
  assert.ok(pre && s.baselines.has(Number(pre.getAttribute(CLOSED))), "a block of its own map still not opened, its baseline with its own");
});
// The same with the answer taken in before undo brings it back: off the page as the file let go of it.
check("one gone from both sides, brought back later", () => {
  const whole = addBlockIds(page(`  <p>前文</p>\n${CODE("if (a &lt; b) {\n  go();\n\n  end();\n}")}  <p>后文</p>\n`)).text;
  const s = studio(whole);
  const [node, next] = [s.code("go()"), s.p("后文")];
  removeUnit(node);
  s.commits.marks();
  s.file = whole.replace(/ {2}<div class="doc-code"[\s\S]*?<\/pre><\/div>\n/, "");
  s.commit();
  next.before(node);
  s.commits.marks();
  s.settle();
  assert.deepEqual(codes(s.file), ["if (a &lt; b) {\n  go();\n\n  end();\n}"]);
  s.type("go()", "\nmore();");
  s.settle();
  assert.deepEqual(codes(s.file), ["if (a &lt; b) {\n  go();\n\n  end();\n}\nmore();"]);
});

// Someone else wrote the code since the page showed it: their words are no start of the page's, which asks when both changed it.
check("someone else's words in it", () => {
  const s = studio(addBlockIds(NOTE).text);
  s.file = s.file.replace("let b = 2;", "let b = 20;");
  const made = newHost(s.document, "paragraph");
  made.textContent = "新段";
  s.p("后文").before(made);
  s.commits.marks();
  const built = s.commits.build();
  const { text, ...answer } = commitEdits({ current: s.file, ...built.request, opening: NOTE, seal });
  s.file = text;
  s.commits.apply(built.pending, { ...answer, foreign: true });
  assert.equal(s.commits.build(), null, "nothing of the page's to write there");
  s.type("let a", "\nlet c = 3;");
  s.settle();
  const [code] = codes(s.file);
  assert.ok(code.includes("let b = 20;") || s.commits.issues.size > 0, `theirs kept, or a card: ${code}`);
});

// A block that waits to be prepared: a disclosure's title far above the paragraph edited in it. It is the file's all along.
check("a title waiting to be prepared", () => {
  const s = studio(page(`  <details class="doc-details" open><summary><span class="doc-details-summary-label">标题</span></summary><div class="doc-details-content"><p>里面</p></div></details>\n  <p>后文</p>\n`), { waits: (block) => block.inner === "标题" });
  s.p("里面").append("改");
  assert.equal(s.settle(), 1);
  const title = [...s.document.querySelectorAll("summary [data-ge-block]")][0];
  const block = s.map.blocks.find((entry) => entry.id === Number(title.getAttribute("data-ge-block")));
  assert.ok(block && !block.gone);
  s.baselines.set(block.id, prepareBlock(title, block)); // prepared now, as something reached it
  title.append("改");
  assert.equal(s.settle(), 1);
  assert.match(s.file, />标题改</);
  assert.match(s.file, />里面改</);
});

// A text block the page has lost track of (nothing of the table names its element any more): asked of the file, and the words
// typed there saved. One the file has none of: held back, said, kept for the crash buffer.
check("a text block nothing sends", () => {
  for (const lose of [(host) => { host.removeAttribute("data-ge-id"); host.removeAttribute("data-ge-block"); }, (host) => { host.removeAttribute("data-ge-id"); host.removeAttribute("data-ge-block"); host.setAttribute("data-ge-new", ""); }]) {
    const s = studio(NOTE);
    const host = s.type("let a", " // 一");
    s.settle();
    lose(host);
    host.textContent = host.textContent.replace("一", "一二");
    s.commits.marks();
    assert.equal(s.commits.counts().waiting, 1, "waits to be asked of");
    assert.deepEqual(s.commits.buffer().drafts, ["let a = 1; let b = 2; // 一二"], "and is kept meanwhile");
    assert.equal(s.commit().wrote, false, "asking writes nothing");
    assert.equal(s.settle(), 1);
    assert.deepEqual(codes(s.file), ["let a = 1;\nlet b = 2; // 一二"]);
    assert.deepEqual(s.commits.counts(), { waiting: 0, drafts: 0 });
  }
  const s = studio(page(`  <p>前文</p>\n${CODE("let a = 1;")}`));
  const title = s.document.createElement("div");
  title.className = "doc-code-title";
  for (const [name, value] of [["contenteditable", "true"], ["data-ge-new", ""], ["data-ge-kind", "codeTitle"], ["data-ge-caps", "plain"]]) title.setAttribute(name, value);
  title.textContent = "没有的标题";
  s.code("let a").prepend(title);
  s.commits.marks();
  assert.ok(s.settle() <= 1, "asked once");
  assert.deepEqual(s.commits.counts(), { waiting: 0, drafts: 1 }, "not saved, and counted so");
  assert.deepEqual(s.commits.unsent(s.commits.collect()), [title]);
  assert.deepEqual(s.commits.buffer().drafts, ["没有的标题"]);
  assert.ok(!s.file.includes("没有的标题"));
  title.textContent = "";
  s.commits.marks();
  assert.deepEqual(s.commits.counts(), { waiting: 0, drafts: 0 }, "emptied: nothing to say");
});

// What is deleted, or turned into something else, is gone from the page's map as before.
check("a block deleted or turned into another", () => {
  const s = studio(NOTE);
  removeUnit(s.code("let a"));
  splitBlock(s.p("后文"), (() => { const range = s.document.createRange(); range.setStart(s.p("后文").firstChild, 1); range.collapse(true); return range; })());
  s.commits.marks();
  s.settle();
  assert.deepEqual(codes(s.file), []);
  assert.ok(!s.map.blocks.some((block) => block.kind === "code" && s.baselines.has(block.id)), "its code no block a commit reads");
  assert.deepEqual(s.commits.counts(), { waiting: 0, drafts: 0 });
});

connectPages({}); // the pages of the tests after this one, in one process, are their own
if (failures.length > 0) {
  console.error(failures.join("\n\n"));
  process.exit(1);
}
console.log("Checked text blocks the page shows without editing them: a code block no press opened and a title waiting to be prepared stay the file's whatever commit names their unit, what is typed there later saved; and a text block no commit sends, asked of the file, saved, or said not to be.");
