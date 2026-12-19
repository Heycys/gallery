import "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createTextStream } from "../../src/server/text-kinds/stream.mjs";
import { OUTLINE_MOST, TITLE_MOST, createOutlineScanner, outlineOf, outlineOfAsync } from "../../src/formats/markdown/outline-lines.mjs";

// The cheap outline of a Markdown file's headings by its lines (A6; src/formats/markdown/outline-lines.mjs, docs/folders.md "A file
// shown as its text"): ATX and setext headings, none inside a fenced code block, an HTML comment or the front matter, a line of any
// ending, the entries at most OUTLINE_MOST with `truncated` for the rest, a scanner pushed a line at a time (a stream's) as the
// same text read whole.

const rows = (text) => outlineOf(text).headings.map(({ line, level, text: words }) => `${line}:${level}:${words}`);

// ---------- ATX ----------
assert.deepEqual(rows("# 一\n\n## 二\n\n###### 六\n####### 七\n#不是\n"), ["1:1:一", "3:2:二", "5:6:六"], "# to ###### with a space after; seven, none, a tag: not headings");
assert.deepEqual(rows("   # 缩进三个空格\n    # 四个是代码\n"), ["1:1:缩进三个空格"], "three spaces in, four are code");
assert.deepEqual(rows("# 标题 #\n## 标题 ##   \n### 带#号的#\n#\n## ##\n"), ["1:1:标题", "2:2:标题", "3:3:带#号的#"], "a closing sequence off, an empty heading none");
assert.deepEqual(rows("## **粗** 和 `码` 与 [链接](http://x.test) ![图](a.png) \\#转义\n"), ["1:2:粗 和 码 与 链接 图 #转义"], "markup off the words");
assert.equal(outlineOf(`# ${"长".repeat(500)}\n`).headings[0].text.length, TITLE_MOST, "a long title cut");

// ---------- setext ----------
assert.deepEqual(rows("大标题\n===\n\n小标题\n---\n\n正文\n"), ["1:1:大标题", "4:2:小标题"], "=== and --- under a paragraph");
assert.deepEqual(rows("第一行\n第二行\n---\n"), ["1:2:第一行 第二行"], "a paragraph of two lines: its first line, its words joined");
assert.deepEqual(rows("---\n\n正文\n\n---\n\n* * *\n"), [], "a rule with no paragraph over it, none");
assert.deepEqual(rows("- 项\n---\n> 引用\n---\n<div>\n---\n"), [], "a list item, a quote, a block of HTML is no paragraph");
assert.deepEqual(rows("段落\n\n---\n"), [], "a blank line ends the paragraph");

// ---------- fences, comments, front matter ----------
assert.deepEqual(rows("# 前\n\n```md\n# 代码里的\n```\n\n# 后\n"), ["1:1:前", "7:1:后"], "a fenced block's lines are none");
assert.deepEqual(rows("~~~\n# 波浪\n```\n# 还在里面\n~~~\n# 外面\n"), ["6:1:外面"], "a ~~~ fence is closed by ~~~, not by ```");
assert.deepEqual(rows("````\n```\n# 长围栏里\n```\n````\n# 外\n"), ["6:1:外"], "a longer fence is closed by one as long");
assert.deepEqual(rows("```\n# 一直没关\n# 到文件末尾\n"), [], "a fence never closed runs to the end");
assert.deepEqual(rows("```a`b\n# 不是围栏（信息串里有反引号）\n"), ["2:1:不是围栏（信息串里有反引号）"], "a backtick fence's info has no backtick");
assert.deepEqual(rows("<!--\n# 注释里的\n-->\n# 外\n<!-- # 单行 -->\n# 再外\n"), ["4:1:外", "6:1:再外"], "an HTML comment's lines are none, a one-line comment is none");
assert.deepEqual(rows("---\ntitle: x\n# yaml 注释\n---\n# 正文标题\n"), ["5:1:正文标题"], "a front matter's lines are none");
assert.deepEqual(rows("+++\ntitle = 'x'\n# toml 注释\n+++\n# 正文\n"), ["5:1:正文"], "a TOML front matter too");
assert.deepEqual(rows("---\n# 其实不是前置内容\n正文\n"), ["2:1:其实不是前置内容"], "a front matter never closed was none: its headings are the file's");
assert.deepEqual(rows("﻿# 带 BOM\n"), ["1:1:带 BOM"], "a byte-order mark is no character of the first line");

// ---------- line endings ----------
for (const [name, eol] of [["LF", "\n"], ["CRLF", "\r\n"], ["CR", "\r"]]) {
  // 12 lines: an ATX heading, an ATX one, a paragraph over --- (a setext one), a fence holding a "heading", an ATX one.
  const text = ["# 一", "", "正文", "", "## 二", "三", "---", "", "```", "# 里", "```", "# 四"].join(eol);
  assert.deepEqual(rows(text), ["1:1:一", "5:2:二", "6:2:三", "12:1:四"], `${name}: the editor's line numbers`);
}

// ---------- the most ----------
{
  const text = Array.from({ length: OUTLINE_MOST + 50 }, (_, i) => `# 标题 ${i}`).join("\n");
  const full = outlineOf(text);
  assert.equal(full.headings.length, OUTLINE_MOST);
  assert.equal(full.truncated, true, "more than the most: said");
  assert.equal(full.headings.at(-1).text, `标题 ${OUTLINE_MOST - 1}`);
  const exact = outlineOf(Array.from({ length: OUTLINE_MOST }, (_, i) => `# ${i}`).join("\n"));
  assert.deepEqual([exact.headings.length, exact.truncated], [OUTLINE_MOST, false], "exactly the most: not truncated");
  assert.equal(outlineOf(text, { most: 3 }).headings.length, 3);
}

// ---------- a scanner pushed a line at a time, and the async read, as the whole ----------
{
  const text = ["---", "a: 1", "---", "# 一", "二", "===", "```", "# x", "```", "## 三 ##", "", "- 项", "四", "---"].join("\n");
  const whole = outlineOf(text);
  const scanner = createOutlineScanner();
  for (const line of text.split("\n")) scanner.push(line);
  assert.deepEqual(scanner.finish(), whole, "a stream's lines one by one");
  assert.equal(scanner.lines, text.split("\n").length);
  assert.deepEqual(await outlineOfAsync(text, { slice: 2, yielding: async () => {} }), whole, "the async read in slices");
  const big = Array.from({ length: 50_000 }, (_, i) => (i % 100 === 0 ? `## 节 ${i}` : `行 ${i}`)).join("\n");
  assert.deepEqual(await outlineOfAsync(big), outlineOf(big), "50,000 lines");
}

// ---------- a file past 20 MB read as a stream (src/server/text-kinds/stream.mjs outline) ----------
{
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "gallery-outline-"));
  try {
    const files = new Map();
    const stream = createTextStream({ fileOf: (docId) => files.get(docId) ?? null, logger: { warn() {} } });
    const put = async (docId, bytes) => {
      const file = path.join(dir, `${docId}.md`);
      await fs.writeFile(file, bytes);
      files.set(docId, file);
    };
    // A byte order mark and CRLF: the lines and their numbers as the whole text's.
    const crlf = String.fromCharCode(0xfeff) + ["---", "a: 1", "---", "# 一", "", "```", "# 码", "```", "二", "---", "### 三"].join("\r\n") + "\r\n";
    await put("crlf", Buffer.from(crlf));
    const got = await stream.outline("crlf");
    assert.deepEqual(got.headings, outlineOf(crlf).headings, "a stream's headings the whole text's");
    assert.deepEqual([got.headings.map((heading) => heading.line), got.partial, got.truncated], [[4, 9, 11], false, false]);
    assert.equal(await stream.outline("crlf"), got, "the file as it was: the answer kept");
    // More than the most: the scan stops, the rest of the file is never read.
    await put("many", Array.from({ length: OUTLINE_MOST + 500 }, (_, i) => `# 标题 ${i}\n\n正文`).join("\n") + "\n");
    const many = await stream.outline("many");
    assert.deepEqual([many.headings.length, many.truncated, many.partial], [OUTLINE_MOST, true, false]);
    assert.ok(many.lines < 3 * (OUTLINE_MOST + 500), `the scan stopped at the most (${many.lines} lines read)`);
    // An encoding that is not UTF-8, chosen by the reader: its words as the encoding says.
    await put("gbk", Buffer.from([0x23, 0x20, 0xc4, 0xe3, 0xba, 0xc3, 0x0a, 0xb6, 0xfe, 0x0a, 0x3d, 0x3d, 0x0a])); // "# 你好", "二" over "==" in GB18030
    assert.deepEqual((await stream.outline("gbk", { encoding: "gb18030" })).headings, [{ line: 1, level: 1, text: "你好" }, { line: 2, level: 1, text: "二" }], "read as the encoding chosen");
    assert.equal(await stream.outline("none"), null, "no such file");
    // The file written anew: read again.
    await put("crlf", Buffer.from("# 新\n"));
    stream.forget("crlf");
    assert.deepEqual((await stream.outline("crlf")).headings.map((heading) => heading.text), ["新"], "a file changed: its new headings");
    for (const docId of files.keys()) stream.forget(docId);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

console.log("markdown-outline-lines: ATX and setext headings, none in fences, comments or a front matter, LF, CRLF and CR, the most, a stream's lines");
