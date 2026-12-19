import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { EditorState } from "@codemirror/state";
import * as markdownLines from "../../src/formats/markdown/lines.mjs";
import { selectionRanges } from "../../src/shared/line-reference.mjs";
import * as textLines from "../../src/shared/text-lines.mjs";

// The lines of a text and a text cut (src/shared/text-lines.mjs; docs/folders.md "Lines and quotes"): the same numbers as the
// editor's (CodeMirror's) for every line ending, the byte order mark no character, no line after a final ending; a copied reference
// the same of a text as of the editor's selection; lines as a program that ends one at LF alone numbers them; a cut never inside a
// character as a reader sees it.

const { EXCERPT_MOST, codePoints, countedText, cutText, fromLfLines, lfLines, lineCount, lineOf, lineRange, lineSpan, lineStarts, plainEndings, textDoc } = textLines;

// One rule: what the Markdown module gives under the same names is this one.
for (const name of ["EXCERPT_MOST", "countedText", "lineCount", "lineOf", "lineRange", "lineSpan", "lineStarts", "mergedLines"]) assert.equal(markdownLines[name], textLines[name], `lines.mjs ${name} is text-lines.mjs's`);

// ---------- against the editor, line by line ----------
const texts = {
  "empty": "",
  "one line": "只有一行",
  "LF": "# 标题\n\n第一段\n第二段",
  "CRLF": "# 标题\r\n\r\n第一段\r\n第二段",
  "a CR alone": "# 标题\r\r第一段\r第二段",
  "mixed": "a\r\nb\rc\nd\n\re\r\r\nf\n\n",
  "a final LF": "a\nb\n",
  "a final CRLF": "a\r\nb\r\n",
  "a final CR": "a\rb\r",
  "an ending alone": "\n",
  "a byte order mark": "﻿第一行\r\n第二行\n",
  "two byte order marks": "﻿﻿a\nb",
  "separators that end no line": "a b c\u0085d\ne",
  "emoji": "👨‍👩‍👧 一家\n🇨🇳🇺🇸\ncafé",
};
for (const [name, text] of Object.entries(texts)) {
  const { md, bom } = countedText(text);
  assert.equal(bom, text.startsWith("﻿"), name);
  const { doc } = EditorState.create({ doc: md });
  const starts = lineStarts(md);
  const ours = textDoc(md, starts);
  const ends = /[\r\n]$/.test(md);
  assert.equal(starts.length, doc.lines, `${name}: as many lines start as the editor draws`);
  assert.equal(ours.lines, lineCount(md), name);
  assert.equal(lineCount(md), doc.lines - (ends ? 1 : 0), `${name}: the editor's empty last line after a final ending is none of ours`);
  for (let number = 1; number <= ours.lines; number++) {
    const line = ours.line(number);
    assert.deepEqual([line.number, line.text], [number, doc.line(number).text], `${name}: line ${number} the editor's`);
    assert.deepEqual(lineSpan(md, number, number, starts), { start: line.from, end: line.to });
    assert.equal(md.slice(line.from, line.to), line.text);
    for (let at = line.from; at <= line.to; at++) {
      assert.equal(lineOf(starts, at), number, `${name}: offset ${at}`);
      assert.equal(ours.lineAt(at).number, number);
    }
  }
  assert.equal(ours.sliceString(0), doc.sliceString(0), `${name}: its words as the editor gives them, lines ended by LF`);
}
assert.equal(countedText(null).md, "");
assert.equal(countedText("﻿﻿a").md, "﻿a", "one byte order mark is taken off, another is a character");

// The empty line after a final ending: its place is the last line's (what an Agent can read), in no editor needed.
const ended = textDoc("a\nb\n");
assert.deepEqual(ended.lineAt(4), { number: 2, from: 2, to: 3, text: "b" }, "a caret after the final ending is on line 2");
assert.equal(ended.lineAt(99).number, 2, "past the text: its end");
assert.equal(textDoc("\n").lineAt(1).number, 1);
assert.deepEqual(textDoc("").lineAt(0), { number: 1, from: 0, to: 0, text: "" });
assert.deepEqual(selectionRanges("a\nb\n", [{ from: 4, to: 4 }]), [{ startLine: 2, endLine: 2, excerpt: "b", cut: [] }], "a reference of a caret there takes the last line");
assert.deepEqual(lineRange(lineStarts("a\r\nb"), 0, 3), { line: 1, endLine: 1 }, "a span that ends right after an ending ends on that line");

// ---------- a reference of a text as of the editor's selection ----------
// The same selections by both: an offset of the text is the editor's less one for each CRLF before it.
let seed = 20261215;
const random = (below) => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return Math.floor((seed / 2147483648) * below);
};
const pieces = ["a", "  ", "字", "\n", "\r\n", "\r", "\t", "👍", "let x = 1;", "", "\n\n"];
let compared = 0;
for (let round = 0; round < 400; round++) {
  const md = Array.from({ length: 1 + random(14) }, () => pieces[random(pieces.length)]).join("");
  const { doc } = EditorState.create({ doc: md });
  const theirs = (at) => plainEndings(md.slice(0, at)).length;
  const inside = (at) => md[at - 1] === "\r" && md[at] === "\n"; // between the two of a CRLF: no place of the editor's
  const offset = () => {
    const at = random(md.length + 1);
    return inside(at) ? at + 1 : at;
  };
  const ranges = Array.from({ length: 1 + random(3) }, () => ({ anchor: offset(), head: offset() }));
  // The editor's empty last line is the one place they differ in (it keeps its own number there: what its page shows).
  if (/[\r\n]$/.test(md) && ranges.some((range) => range.anchor === range.head && range.anchor === md.length)) continue;
  compared++;
  const editors = ranges.map((range) => ({ anchor: theirs(range.anchor), head: theirs(range.head) }));
  const cutAt = (line, text) => (text.length > 4 ? text.length - 4 : undefined);
  assert.deepEqual(selectionRanges(md, ranges, { cutAt }), selectionRanges(doc, editors, { cutAt }), JSON.stringify({ md, ranges }));
}
assert.ok(compared > 300, `${compared} selections compared`);

// ---------- lines as a program that ends one at LF alone numbers them ----------
const lone = "a\rb\nc\r\nd\re\rf\n";
assert.deepEqual([1, 2, 3, 4, 5, 6].map((line) => lfLines(lone, { start: line, end: line })), [[1, 1], [1, 1], [2, 2], [3, 3], [3, 3], [3, 3]].map(([start, end]) => ({ start, end })));
assert.deepEqual(lfLines(lone, { start: 2, end: 5 }), { start: 1, end: 3 });
assert.deepEqual([1, 2, 3].map((line) => fromLfLines(lone, { start: line, end: line })), [{ start: 1, end: 2 }, { start: 3, end: 3 }, { start: 4, end: 6 }], "a line of theirs is every line of ours in it");
for (let line = 1; line <= lineCount(lone); line++) {
  const back = fromLfLines(lone, lfLines(lone, { start: line, end: line }));
  assert.ok(back.start <= line && line <= back.end, `line ${line} is in what comes back`);
}
assert.deepEqual(lfLines("a\r\nb\n", { start: 2, end: 2 }), { start: 2, end: 2 }, "no CR alone: the same numbers");
assert.deepEqual(fromLfLines("a\nb\n", { start: 3, end: 3 }), { start: 2, end: 2 }, "their empty line after a final ending is our last line");
assert.deepEqual(fromLfLines("a\rb\n", { start: 2, end: 2 }), { start: 2, end: 2 });

// ---------- a text cut ----------
const family = "👨‍👩‍👧"; // three emoji joined: five code points, eight code units
assert.equal(codePoints(family), 5);
assert.deepEqual(cutText("short"), { text: "short" }, "whole: no cut said");
assert.deepEqual(cutText("abc", { most: 2 }), { text: "ab", cut: { total: 3 } });
assert.deepEqual(cutText(`${family}x`, { most: 2 }), { text: "", cut: { total: 6 } }, "not even the first character fits: never a part of it");
assert.deepEqual(cutText(`ab${family}x`, { most: 4 }), { text: "ab", cut: { total: 8 } }, "a joined emoji is kept whole or left out");
assert.deepEqual(cutText(`ab${family}x`, { most: 7 }), { text: `ab${family}`, cut: { total: 8 } });
assert.deepEqual(cutText("café!", { most: 4 }), { text: "caf", cut: { total: 6 } }, "a letter goes with its combining mark");
assert.deepEqual(cutText("👍🏽👍🏽", { most: 3 }), { text: "👍🏽", cut: { total: 4 } }, "with its skin tone");
assert.deepEqual(cutText("🇨🇳🇺🇸🇯🇵", { most: 3 }), { text: "🇨🇳", cut: { total: 6 } }, "a flag's two letters, counted from the start of the row");
assert.deepEqual(cutText("a\r\nb", { most: 2 }), { text: "a", cut: { total: 4 } }, "CRLF is one");
assert.deepEqual(cutText("a😀b", { most: 2 }), { text: "a😀", cut: { total: 3 } });
assert.deepEqual(cutText("a😀b", { most: 2, unit: "utf16" }), { text: "a", cut: { total: 3 } }, "by code units: never half of a pair");
assert.deepEqual(cutText("a😀b", { most: 3, unit: "utf16" }), { text: "a😀", cut: { total: 3 } });
assert.deepEqual(cutText(`${family}${family}`, { most: 15, unit: "utf16" }), { text: family, cut: { total: 10 } });
assert.deepEqual(cutText("a😀b", { most: 4, unit: "utf16" }), { text: "a😀b" });
assert.deepEqual(cutText("abc", { most: 0 }), { text: "", cut: { total: 3 } });
for (const sample of [`${family}🇨🇳é字👍🏽a\r\n`.repeat(6)]) {
  const ends = new Set([...new Intl.Segmenter("en", { granularity: "grapheme" }).segment(sample)].map((each) => each.index));
  for (const unit of ["cp", "utf16"]) {
    for (let most = 0; most < sample.length; most++) {
      const { text, cut } = cutText(sample, { most, unit });
      if (!cut) continue;
      assert.ok(ends.has(text.length) && text.isWellFormed(), `${unit} ${most}: cut between two characters`);
      assert.ok((unit === "cp" ? codePoints(text) : text.length) <= most, `${unit} ${most}: no more than asked`);
    }
  }
}
const long = `${"字".repeat(EXCERPT_MOST - 1)}${family}`;
assert.equal(markdownLines.cutExcerpt(long), "字".repeat(EXCERPT_MOST - 1), "an excerpt of the first protocol ends before the emoji that would be cut");
assert.equal(markdownLines.cutExcerpt("字".repeat(EXCERPT_MOST + 1)).length, EXCERPT_MOST);
const marks = `e${"́".repeat(EXCERPT_MOST + 5)}`;
assert.equal("excerpt" in markdownLines.sourceQuote(marks, 0, marks.length), false, "one character longer than an excerpt may be: no excerpt, never an empty one");
assert.deepEqual(markdownLines.quoteProblems(markdownLines.sourceQuote(marks, 0, marks.length)), []);

// A browser without Intl.Segmenter: between code points, never half of a pair (the module made anew without it).
const { Segmenter } = Intl;
try {
  Intl.Segmenter = undefined;
  const { cutText: plainCut } = await import("../../src/shared/text-lines.mjs?without-segmenter");
  assert.deepEqual(plainCut(`${family}x`, { most: 2 }), { text: "👨‍", cut: { total: 6 } });
  assert.deepEqual(plainCut("a😀b", { most: 2, unit: "utf16" }), { text: "a", cut: { total: 3 } });
} finally {
  Intl.Segmenter = Segmenter;
}

console.log(`Checked the lines of a text: the editor's own numbers for LF, CRLF, a CR alone, all three mixed, a final ending and a byte order mark, no line after a final ending; ${compared} selections the same reference of the text as of the editor; the numbers of a program that ends lines at LF alone, both ways; a text cut by code points and by code units, never inside an emoji of several, a letter with its marks, a flag or CRLF.`);
