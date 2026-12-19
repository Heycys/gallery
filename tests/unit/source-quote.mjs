import assert from "node:assert/strict";
import { view } from "../../src/formats/markdown/index.mjs";
import { EXCERPT_MOST, blockQuote, countedText, cutExcerpt, lineCount, lineOf, lineQuote, lineSpan, lineStarts, quoteProblems, sourceQuote, unitAtLine, unitLines, wholeQuote } from "../../src/formats/markdown/lines.mjs";

// A Markdown file's lines and a quote of them (src/formats/markdown/lines.mjs; docs/embed.md): the
// line endings CommonMark reads (LF, CRLF and a CR alone, each one ending), the byte order mark no character of a line, lines
// from 1 holding both ends; a selection of the source by the lines it touches, one of the rendered page by its blocks' whole
// lines; the excerpt cut at 20,000 characters (code points, never half a pair); the anchor exactly the host's shape.

const artifact = { id: "artifact-q", sha256: "0".repeat(64) };
const keys = (value) => Object.keys(value).sort();

// ---------- the lines of each ending ----------
for (const [name, eol] of [["LF", "\n"], ["CRLF", "\r\n"], ["CR", "\r"]]) {
  const md = ["# 标题", "", "第一段", "", "第二段的字", ""].join(eol);
  const starts = lineStarts(md);
  assert.equal(lineCount(md, starts), 5, `${name}: a final ending starts no line`);
  const at = md.indexOf("第二段");
  const quote = sourceQuote(md, at, at + 3, { artifact });
  assert.deepEqual(quote.anchor, { kind: "text_range", startLine: 5, endLine: 5 }, name);
  assert.equal(quote.excerpt, "第二段");
  assert.deepEqual(keys(quote.anchor), ["endLine", "kind", "startLine"], `${name}: the host's shape, no other key`);
  assert.deepEqual(quoteProblems(quote), [], name);
  // From the start of a line through its ending: that line alone.
  const line3 = md.indexOf("第一段");
  assert.deepEqual(sourceQuote(md, line3, line3 + 3 + eol.length).anchor, { kind: "text_range", startLine: 3, endLine: 3 }, `${name}: an ending selected is its line's`);
  // From a line's ending on (past a blank line too): the line its words start on.
  assert.deepEqual(sourceQuote(md, line3 + 3, at + 2).anchor, { kind: "text_range", startLine: 5, endLine: 5 }, `${name}: a selection that starts at an ending starts where its words do`);
  // Across lines.
  assert.deepEqual(sourceQuote(md, md.indexOf("标题"), at + 1).anchor, { kind: "text_range", startLine: 1, endLine: 5 });
  // Whole lines: the excerpt their text, the last one's ending out.
  assert.equal(lineQuote(md, 3, 5).excerpt, `第一段${eol}${eol}第二段的字`, name);
  assert.deepEqual(lineSpan(md, 2, 2), { start: md.indexOf(eol) + eol.length, end: md.indexOf(eol) + eol.length }, `${name}: a blank line is empty`);
  assert.equal(lineQuote(md, 2, 2).excerpt, undefined, `${name}: an empty excerpt is none`);
  assert.equal(lineOf(starts, md.length), 6);
  // The units of the view, each with its lines.
  const shown = view(md);
  const units = unitLines(shown);
  const paragraph = units.find((unit) => shown.md.slice(unit.start, unit.end) === "第二段的字");
  assert.deepEqual([paragraph.startLine, paragraph.endLine], [5, 5], name);
  assert.equal(unitAtLine(units, 5).unit, paragraph);
  assert.equal(unitAtLine(units, 4).exact, false, `${name}: a blank line lands on the block after it`);
  assert.equal(unitAtLine(units, 4).unit.startLine, 5);
}

// A selection of nothing, or of a line ending alone, is no quote; neither is one of no number.
assert.equal(sourceQuote("a\nb", 1, 1), null);
assert.equal(sourceQuote("a\nb", 1, 2), null);
assert.equal(sourceQuote("a\nb", Number.NaN, 2), null);
assert.equal(lineQuote("a\nb", 3, 3), null, "a line the text does not have");
assert.equal(lineQuote("a\nb", 2, 1), null);
assert.equal(blockQuote("a", []), null);

// ---------- the byte order mark: no character of a line ----------
const withBom = "﻿# 标题\r\n\r\n正文";
const { md: counted, bom } = countedText(withBom);
assert.equal(bom, true);
assert.equal(counted, "# 标题\r\n\r\n正文");
assert.deepEqual(sourceQuote(counted, counted.indexOf("正文"), counted.length).anchor, { kind: "text_range", startLine: 3, endLine: 3 });
assert.equal(view(withBom).md, counted, "a view's offsets are of the text without it, as the lines are");
assert.deepEqual(countedText("正文"), { md: "正文", bom: false });

// ---------- a selection of the rendered page: its blocks' whole lines ----------
const page = ["# 报告", "", "- 一项", "- 两项，", "  跨两行", "", "> 引用的话", ""].join("\r\n");
const shown = view(page);
const units = unitLines(shown);
const itemTwo = units.find((unit) => shown.md.slice(unit.start, unit.end).startsWith("- 两项"));
const quoted = units.find((unit) => shown.md.slice(unit.start, unit.end) === "引用的话");
assert.deepEqual([itemTwo.startLine, itemTwo.endLine], [4, 5], "a list item over two lines");
const blocks = blockQuote(shown.md, [quoted, itemTwo], { artifact, words: { text: "两项， 跨两行 引用的话", start: 3, end: 10 } });
assert.deepEqual(blocks.anchor, { kind: "text_range", startLine: 4, endLine: 7 }, "from the first block's first line to the last one's last");
assert.equal(blocks.excerpt, "- 两项，\r\n  跨两行\r\n\r\n> 引用的话", "whole lines, as the file writes them");
assert.equal(blocks.locate.quote, "跨两行 引用", "the page's words selected, for finding them again");
assert.deepEqual(keys(blocks.locate), ["end", "prefix", "quote", "start", "suffix"]);
assert.equal(shown.md.slice(blocks.locate.start, blocks.locate.end), blocks.excerpt);
assert.deepEqual(quoteProblems(blocks), []);
assert.notEqual(blocks.artifact, artifact, "the host's reference copied");
assert.deepEqual(blocks.artifact, artifact, "and handed back as it was");

// ---------- the excerpt cut: code points, never half a pair ----------
const smiles = "😀".repeat(EXCERPT_MOST + 5);
const long = sourceQuote(smiles, 0, smiles.length, { artifact });
assert.equal([...long.excerpt].length, EXCERPT_MOST, "20,000 characters as the host counts them");
assert.equal(long.excerpt.length, EXCERPT_MOST * 2);
assert.equal(long.excerpt.at(-1), "😀".at(-1), "never half a pair");
assert.deepEqual(quoteProblems(long), []);
assert.equal(cutExcerpt("abc", 2), "ab");
assert.equal(cutExcerpt("a😀b", 2), "a😀");
assert.equal(cutExcerpt("short"), "short");

// ---------- the host's shape, exactly ----------
const whole = wholeQuote("全文", { artifact });
assert.deepEqual(whole.anchor, { kind: "whole" });
assert.deepEqual(keys(whole.anchor), ["kind"]);
assert.equal(whole.excerpt, "全文");
assert.deepEqual(quoteProblems(whole), []);
const plain = sourceQuote("x", 0, 1, { artifact });
assert.ok(quoteProblems({ ...plain, anchor: { ...plain.anchor, start: 0 } }).length > 0, "an anchor of one key more");
assert.ok(quoteProblems({ ...plain, anchor: { kind: "text_range", startLine: 3, endLine: 2 } }).length > 0, "an end before its start");
assert.ok(quoteProblems({ ...plain, anchor: { kind: "image_region", x: 0, y: 0, width: 1, height: 1 } }).length > 0, "no picture regions this version");
assert.ok(quoteProblems({ ...plain, excerpt: "" }).length > 0, "an empty excerpt");
assert.ok(quoteProblems({ ...plain, excerpt: "x".repeat(EXCERPT_MOST + 1) }).length > 0, "an excerpt too long");
assert.ok(quoteProblems({ ...plain, other: 1 }).length > 0, "a key of no quote");
assert.equal(sourceQuote("x", 0, 1).artifact, null, "no reference given: none");

console.log("Checked quotes of a Markdown file's lines: LF, CRLF and a CR alone, the byte order mark no character, an ending selected its line's, a selection starting at an ending on the next line, blank lines no excerpt; the view's units with their lines and a reveal's landing; a selection of the rendered page aligned to its blocks' whole lines, the page's words kept to find them again; the excerpt cut at 20,000 code points, never half a pair; the anchor exactly the host's shape.");
