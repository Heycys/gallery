import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { captureLayout, prepareBlock } from "../../src/editor/page/core.mjs";
import { createCommits } from "../../src/editor/page/commit.mjs";
import { commitEdits, hashOf, instrument } from "../../src/editor/source.mjs";
import { put, view } from "../../src/formats/markdown/index.mjs";
import { readSample, samplesOf } from "../fixtures/formats/index.mjs";
import { createTally, judgeWrite } from "./format-corpus-kit.mjs";

// The MF-0 formats corpus' Markdown samples (tests/fixtures/formats/ "md/*": a byte-order mark, CRLF, mixed line
// endings, a lone CR, no final newline, a character past the BMP), each written through once by the real engine (as
// tests/unit/markdown-put.mjs's G2 does: a page opened on the file, a word typed into an existing block through its real
// DOM, committed, written by put), told as one of the three outcomes (tests/unit/format-corpus-kit.mjs: correct, refused,
// corrupt — the third must be none). MF-6: this is the write-back
// segments' three-rate report for Markdown, over the samples MF-0 made for it; tests/unit/markdown-put.mjs's own gates
// (G2, G3, G5) already run every structural and word gate over tests/fixtures/markdown/ (crlf-bom.md included) — this
// file only adds the MF-0 corpus' own samples to that count, through the same real route, the way format-corpus-kit
// counts it (an edit expressed as units of the file's own text, so judgeWrite needs nothing of Markdown's blocks: only
// that the file outside the edit is untouched, byte for byte — the byte-order mark, every other line's own ending, the
// final newline, a character past the BMP included).

const seal = (source) => hashOf(`mf6-markdown-corpus:${source}`);

// Opens `md` as a page, the way the real editor does (markdown-put.mjs's studio, trimmed to what one word edit needs:
// no structural ops here, those are markdown-put.mjs's and the probe's own).
function studio(md) {
  const v = view(md, { doc: "mf6corpus", name: "note.md" });
  const { html, map } = instrument(v.text);
  const window = new JSDOM(html).window;
  const { document } = window;
  const baselines = new Map();
  for (const block of map.blocks) baselines.set(block.id, prepareBlock(document.querySelector(`[data-ge-block="${block.id}"]`), block));
  let layout = captureLayout(document, map);
  const commits = createCommits({ root: document, map, baselines, units: new Map(), boxes: new Map(), getLayout: () => layout, setLayout: (next) => (layout = next) });
  const hosts = () => [...document.querySelectorAll("[data-ge-block]")];
  const host = (words) => hosts().find((node) => node.textContent === words) ?? hosts().find((node) => node.textContent.includes(words));
  return { md, view: v, document, commits, host, opening: v.text };
}

// One word typed at the end of the block whose rendered words are (or hold) `words`: its host's last text node gets
// `suffix` appended (plain words and an emoji, nothing a block's markup reads specially), then committed and written by
// put. { accepted, after } (after: the file's text now, `before`'s own type a string, as format-corpus-kit's toBuffer
// turns a string into UTF-8 bytes).
function typeAt(state, words, suffix) {
  const host = state.host(words);
  assert.ok(host, `"${words}"：没找到这个块`);
  const walker = state.document.createTreeWalker(host, 4 /* NodeFilter.SHOW_TEXT */);
  let last = null;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) last = node;
  assert.ok(last, `"${words}"：块里没有文字节点`);
  last.data += suffix;
  const built = state.commits.build();
  assert.ok(built, `"${words}"：输入后没有可提交的改动`);
  const receipt = commitEdits({ current: state.view.text, ...built.request, opening: state.opening, seal });
  const written = put(state.md, state.view, receipt.text, { removed: new Map() });
  return { accepted: !written.refused, after: written.refused ? state.md : written.file };
}

// Each sample's edits: [rawAnchor (the exact raw text right before where the word lands, unique in the file), domWords
// (what finds the block in the page; rawAnchor itself where the block holds no markup), suffix]. Plain ASCII, Chinese and
// an emoji (U+1F642, past the BMP): the edit's own bytes are themselves a case of what MF-0's samples hold the corpus to.
// The heading (plain words) and the paragraph's own tail (past its code span, so the edit lands right after "。" and
// before the line's own ending): never the list items, whose blank line before the table a lone CR right before an
// empty line's own LF reads the same bytes as one CRLF (CommonMark's own rule, true of real files too, not a bug of
// this engine's) can merge into the item above (mixed-eol.md: a known case, left to the probe's own corpus to meet at
// scale, not re-asserted here with a brittle position).
const SUFFIX = " test编辑\u{1f642}";
const PARAGRAPH = "一段文字，带 **粗体** 和 `code`。"; // MARKDOWN[2]: a markup-free tail ("。"), unique in each sample
const COMMON = [["标题", "标题", SUFFIX], [PARAGRAPH, "code", SUFFIX]];
const EDITS = {
  "md/mixed-eol.md": COMMON,
  "md/lone-cr.md": COMMON,
  "md/crlf-no-final-newline.md": COMMON,
  // bom-astral.md: "# 😀 标题\n\n𠮷野家的 **粗体** 😀\n" (withBom'd). The heading is plain (its raw text is its rendered
  // words); the paragraph's own raw text (bold marks and all) is the anchor, found in the page by a markup-free part of
  // its words (粗体) so the edit still lands right after the emoji at its end, on the real DOM.
  "md/bom-astral.md": [["😀 标题", "😀 标题", SUFFIX], ["𠮷野家的 **粗体** 😀", "粗体", SUFFIX]],
};

const tally = createTally();
for (const sample of samplesOf("md")) {
  const before = readSample(sample).toString("utf8");
  const edits = EDITS[sample.id];
  assert.ok(edits, `${sample.id}：MF-6 没有给它定编辑点，补一条`);
  for (const [rawAnchor, domWords, suffix] of edits) {
    const at = before.indexOf(rawAnchor);
    assert.ok(at !== -1, `${sample.id}："${rawAnchor}" 在文件里找不到`);
    const place = at + rawAnchor.length;
    const state = studio(before);
    const { accepted, after } = typeAt(state, domWords, suffix);
    const verdict = judgeWrite({ before, after, edits: [{ start: place, end: place, text: suffix }], units: true, accepted });
    tally.add(sample, verdict, `"${domWords}" 后打字`);
    if (verdict.outcome !== "correct") assert.ok(accepted === false, `${sample.id} "${domWords}"：${verdict.why}`); // refused is safe; anything else is the bug
  }
}

console.log(tally.report());
tally.assertNoSilentCorruption();
console.log(`Checked the MF-0 formats corpus' Markdown samples (byte-order mark, CRLF, mixed line endings, a lone CR, no final newline, a character past the BMP) written through once each by the real page and engine: ${tally.line()}.`);
