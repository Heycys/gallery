import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { captureLayout, newHost, prepareBlock } from "../../src/editor/page/core.mjs";
import { createCommits } from "../../src/editor/page/commit.mjs";
import { subpageNode } from "../../src/editor/page/links/subpage.mjs";
import { commitEdits, hashOf, instrument } from "../../src/editor/source.mjs";
import { put, view } from "../../src/formats/markdown/index.mjs";
import { subpageLink, wikiAtom } from "../../src/server/subpage-link.mjs";
import { linkTarget } from "../../src/server/folder-links.mjs";

// A Markdown page's "/" 子页面 (S4b of the subpages' plan; docs/folders.md "Subpages", "Made in a page"), the link it puts in
// written back: through the real page (jsdom: links/subpage.mjs subpageNode, as the card puts it in) and the real engine (put).
// A Markdown link [title](address) and a vault's [[inside]], the file otherwise byte for byte as it was; the title's Markdown
// escaped, the address's parentheses kept; a wikilink in a folder of no wikilinks, or after a "!", refused (the view of what would
// be written draws something else: verify.mjs), the file as it was.

const seal = (source) => hashOf(`test:${source}`);
let last = null;
function studio(md, dialect = undefined) {
  last?.window?.close();
  const options = { doc: "abcd1234", name: "笔记.md", ...(dialect ? { dialect } : {}) };
  const state = { md, removed: new Map() };
  last = state;
  state.view = view(md, options);
  const { html, map } = instrument(state.view.text);
  state.window = new JSDOM(html).window;
  const { document } = state.window;
  const baselines = new Map();
  for (const block of map.blocks) baselines.set(block.id, prepareBlock(document.querySelector(`[data-ge-block="${block.id}"]`), block));
  let layout = captureLayout(document, map);
  state.document = document;
  state.commits = createCommits({ root: document, map, baselines, units: new Map(), boxes: new Map(), getLayout: () => layout, setLayout: (next) => (layout = next) });
  state.host = (words) => [...document.querySelectorAll("[data-ge-block]")].find((node) => node.textContent.includes(words));
  state.commit = () => {
    const built = state.commits.build();
    assert.ok(built, "something to commit");
    const receipt = commitEdits({ current: state.view.text, ...built.request, opening: state.view.text, seal });
    return put(state.md, state.view, receipt.text, { removed: state.removed });
  };
  return state;
}
// `node` put `offset` characters into the block holding `words` (its text: one text node).
const putInto = (s, words, offset, node) => {
  const text = [...s.host(words).childNodes].find((each) => each.nodeType === 3 && each.data.includes(words));
  const range = s.document.createRange();
  range.setStart(text, offset);
  range.insertNode(node);
};
// `node` alone in a new paragraph after the block holding `words`.
const below = (s, words, node) => {
  const paragraph = newHost(s.document, "paragraph");
  paragraph.append(node);
  s.host(words).after(paragraph);
};
const FILE = "# 笔记\n\n正文\n";
const WIKI = { wikilinks: true, obsidian: true };

// ---------- a Markdown link ----------
{
  const s = studio(FILE);
  below(s, "正文", subpageNode(s.document, { href: "笔记/会议%20记录.md" }, "会议 记录"));
  const out = s.commit();
  assert.ok(!out.refused, JSON.stringify(out.refused));
  assert.equal(out.file, `${FILE}\n[会议 记录](笔记/会议%20记录.md)\n`, "one paragraph more, the link alone; the rest as it was");
}
{
  const s = studio(FILE);
  putInto(s, "正文", 1, subpageNode(s.document, { href: "笔记/调研.md" }, "调研"));
  const out = s.commit();
  assert.ok(!out.refused, JSON.stringify(out.refused));
  assert.equal(out.file, "# 笔记\n\n正[调研](笔记/调研.md)文\n", "in the words, where the caret was");
}
{
  const s = studio(FILE);
  below(s, "正文", subpageNode(s.document, { href: "笔记/100%25%20(草稿).md" }, "100% (草稿)"));
  const out = s.commit();
  assert.ok(!out.refused, JSON.stringify(out.refused));
  assert.equal(out.file, `${FILE}\n[100% (草稿)](笔记/100%25%20(草稿).md)\n`, "a % and the spaces escaped in the address, its parentheses balanced as they are");
  const link = new JSDOM(view(out.file, { doc: "abcd1234", name: "笔记.md" }).text).window.document.querySelector("main a[href]");
  assert.deepEqual([link.getAttribute("href"), link.textContent], ["笔记/100%25%20(草稿).md", "100% (草稿)"], "read back: the same address, the same words");
}
{
  const s = studio(FILE);
  below(s, "正文", subpageNode(s.document, { href: "笔记/a b c.md" }, "*a* [b] `c`"));
  const out = s.commit();
  assert.ok(!out.refused, JSON.stringify(out.refused));
  const link = new JSDOM(view(out.file, { doc: "abcd1234", name: "笔记.md" }).text).window.document.querySelector("main a[href]");
  assert.deepEqual([link.getAttribute("href"), link.textContent], ["笔记/a b c.md", "*a* [b] `c`"], `a title's Markdown escaped, an address of spaces in <> (${out.file.trim().split("\n").at(-1)})`);
  assert.ok(out.file.startsWith(FILE), "the rest as it was");
}

{
  const s = studio(FILE);
  below(s, "正文", subpageNode(s.document, { href: "笔记/a%20b%20&amp;%20c%20d.md" }, "a <b> &amp; c\\d"));
  const out = s.commit();
  assert.ok(!out.refused, JSON.stringify(out.refused));
  const link = new JSDOM(view(out.file, { doc: "abcd1234", name: "笔记.md" }).text).window.document.querySelector("main a[href]");
  assert.deepEqual([link.getAttribute("href"), link.textContent], ["笔记/a%20b%20&amp;%20c%20d.md", "a <b> &amp; c\\d"], `a < and & and a backslash in the words, an & in the address (${out.file.trim().split("\n").at(-1)})`);
}
{
  // A page named Issue #12.md (a # in its folder's name): the address the rule gives written and read back, leading to the note
  // (not to "Issue " and a heading).
  const s = studio("# Issue #12\n\n正文\n");
  const ref = subpageLink({ pagePath: "Issue #12.md", subPath: "Issue #12/复现.md" });
  below(s, "正文", subpageNode(s.document, ref, "复现"));
  const out = s.commit();
  assert.ok(!out.refused, JSON.stringify(out.refused));
  assert.equal(out.file, "# Issue #12\n\n正文\n\n[复现](Issue%20%2312/复现.md)\n", "the link alone more, its # %23");
  const href = new JSDOM(view(out.file, { doc: "abcd1234", name: "Issue #12.md" }).text).window.document.querySelector("main a[href]").getAttribute("href");
  assert.deepEqual(linkTarget("Issue #12.md", href), { kind: "path", path: "Issue #12/复现.md", anchor: "" }, `the file's link (${href}) leads to the note`);
}

// ---------- a vault's wikilink ----------
{
  const s = studio(FILE, WIKI);
  below(s, "正文", subpageNode(s.document, { wiki: "会议 记录", atom: wikiAtom("会议 记录") }, "会议 记录"));
  const out = s.commit();
  assert.ok(!out.refused, JSON.stringify(out.refused));
  assert.equal(out.file, `${FILE}\n[[会议 记录]]\n`, "[[name]]");
}
{
  const s = studio(FILE, WIKI);
  putInto(s, "正文", 2, subpageNode(s.document, { wiki: "笔记/A&B", atom: wikiAtom("笔记/A&B") }, "A&B"));
  const out = s.commit();
  assert.ok(!out.refused, JSON.stringify(out.refused));
  assert.equal(out.file, "# 笔记\n\n正文[[笔记/A&B]]\n", "its path, an & as it is");
}
{
  // The page's chip is the view's atom: the file's view draws it so.
  const drawn = new JSDOM(view("见 [[会议 记录]]\n", { doc: "abcd1234", name: "笔记.md", dialect: WIKI }).text).window.document.querySelector(".doc-md-atom[data-md-kind=\"wikilink\"]").outerHTML;
  assert.equal(drawn, wikiAtom("会议 记录"), "wikiAtom is the view's markup");
}
{
  // A folder of no wikilinks: refused, nothing written (the view would draw words).
  const s = studio(FILE);
  below(s, "正文", subpageNode(s.document, { wiki: "会议", atom: wikiAtom("会议") }, "会议"));
  let out = null;
  try {
    out = s.commit();
  } catch (error) {
    out = { refused: error.message };
  }
  assert.ok(out.refused, "refused");
}
{
  // A "!" right before it (an embed then): refused.
  const s = studio("# 笔记\n\n正文!\n", WIKI);
  putInto(s, "正文!", 3, subpageNode(s.document, { wiki: "会议", atom: wikiAtom("会议") }, "会议"));
  let out = null;
  try {
    out = s.commit();
  } catch (error) {
    out = { refused: error.message };
  }
  assert.ok(out.refused, `refused after a "!" (${JSON.stringify(out.file ?? null)})`);
}
last?.window?.close();
console.log("markdown-subpage-link: ok");
