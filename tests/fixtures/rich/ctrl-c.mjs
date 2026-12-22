// What Ctrl+C writes on the system clipboard (src/editor/page/clipboard/own/export.mjs formats, textFormats) for the rich
// fixture, worked out in the worker's jsdom (src/transfer/dom.mjs openReport) as tests/unit/rich-portable.mjs holds it to
// ctrl-c.json, which was written from the code before the rich copy came: copying for other programs as rich text is a way
// of its own, and Ctrl+C's text/html and text/plain stay byte for byte what they were (but for an Obsidian callout's html: a quote
// of its type since ob-callout-shell, 2026-12-17, its title a line in bold first in it, no longer a <details open>; and the
// Markdown of a highlight block, a summary and a callout since md-highlight, 2026-12-17: `> [!highlight] 💡`, `> [!NOTE]`, no <aside>;
// and a callout of no type's since 0.5.2's notes 6.2: `> [!callout]`, `> [!NOTE]` one of that type's; and a code block's
// title in its fence's info string since 6.4: ```python title="demo.py").
//   whole   every block of the page the worker can describe, copied together (a code block by a stand-in of its page
//           object; those it cannot describe, a block holding no text block of the editor's, are named in `skipped`)
//   made    descriptions written by hand, a block of every kind the copy writes otherwise
//   inline  text selected in one block (textFormats), a run of each mark
import { openReport } from "../../../src/transfer/dom.mjs";

export const MADE = [
  { type: "paragraph", html: '链接<a href="https://example.com/a">网页</a>、<a href="other.html">文档</a>，公式<span class="doc-math-inline">\\(x^2\\)</span>，<span class="doc-text-red">红字</span><span class="doc-highlight-yellow">黄底</span>', color: "blue" },
  { type: "heading2", html: "二级" },
  { type: "heading4", html: "四级" },
  { type: "bullets", blocks: [{ type: "item", html: "一", lists: [{ type: "numbers", blocks: [{ type: "item", html: "一.一", lists: [] }] }] }] },
  { type: "numbers", start: "3", blocks: [{ type: "item", html: "三", lists: [] }, { type: "item", html: "四", lists: [] }] },
  { type: "todo", blocks: [{ type: "item", html: "做了", checked: true, lists: [] }, { type: "item", html: "没做", lists: [] }] },
  { type: "quote", alert: "note", blocks: [{ type: "paragraph", html: "提示的话" }] },
  { type: "highlight", blocks: [{ type: "icon", icon: "💡" }, { type: "paragraph", html: "高亮" }] },
  { type: "details", html: "折叠", blocks: [{ type: "paragraph", html: "里面" }] },
  { type: "obsidianCallout", html: "提示", callout: "tip", fold: "-", blocks: [{ type: "paragraph", html: "Obsidian" }] },
  { type: "code", text: "def f():\n\treturn 1\n\n  # 两个空格", title: "a.py", language: "python" },
  { type: "code", text: "<b>x</b>" },
  { type: "math", tex: "\\frac{1}{2}" },
  { type: "math", tex: "" },
  { type: "divider" },
  { type: "section", blocks: [{ type: "paragraph", html: "分区" }] },
];
export const INLINE = [
  "普通<strong>粗</strong><em>斜</em><u>下</u><s>删</s><code>码</code>",
  '<a href="https://example.com/x">网页</a>和<a href="#top">页内</a>',
  '公式<span class="doc-math-inline">\\(a+b\\)</span>和<span class="doc-text-green">绿</span>',
  "一行<br>两行&nbsp;空格",
];

/** The blocks of the page `source` as Ctrl+C describes them (all it can), and the classes of those it cannot (`skipped`). */
export async function described(source) {
  await openReport(source);
  const { unitsOf } = await import("../../../src/editor/page/core.mjs");
  const { connectPages } = await import("../../../src/editor/page/page-objects.mjs");
  const { describe } = await import("../../../src/editor/page/clipboard/own/index.mjs");
  connectPages({ code: { textOf: (node) => node.querySelector("pre code, pre")?.textContent ?? null } });
  const blocks = [];
  const skipped = [];
  for (const unit of unitsOf(globalThis.document.querySelector("main"))) {
    const block = describe(unit);
    if (block) blocks.push(block);
    else skipped.push(unit.className || unit.localName);
  }
  return { blocks, skipped };
}

/** { skipped, whole, made, inline } of the page `source`. */
export async function ctrlC(source) {
  const { blocks, skipped } = await described(source);
  const { formats, textFormats } = await import("../../../src/editor/page/clipboard/own/index.mjs");
  return { skipped, whole: formats(blocks), made: formats(MADE), inline: INLINE.map(textFormats) };
}
