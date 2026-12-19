import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { EditorSelection, Text } from "@codemirror/state";
import { inLanguage } from "../../src/shared/i18n/index.mjs";
import { FORMATS } from "../../src/shared/format-rows.mjs";
import { REF_ASK_CHARS, REF_ASK_LINES, REF_STREAM_MOST, fenceOf, fenceTagOf, placesAlone, rangesSize, referenceHead, referenceText, selectionEnd, selectionRanges } from "../../src/shared/line-reference.mjs";
import { jsonPathSaid, linesRanges } from "../../src/shared/line-reference.mjs";

// A copied reference (src/shared/line-reference.mjs; docs/folders.md "Copying a reference"): the ranges a selection makes, the fence
// and its word, and the text, byte for byte, in either language of the UI.

const zh = (run) => inLanguage("zh", run);
const en = (run) => inLanguage("en", run);
const lines = Array.from({ length: 60 }, (_, at) => `line ${at + 1}`);
lines[39] = "if (items.length === 0) {";
lines[40] = "  return null;";
lines[41] = "}";
lines[49] = "    const indented = true;";
const doc = Text.of(lines);
const at = (line, column = 0) => doc.line(line).from + column;
const ref = (ranges, more = {}) => ({ path: "src/app.ts", full: false, ranges, language: "ts", version: "3f2a9c1d77aa0011", draft: null, extra: null, note: "", ...more });
const of = (...ranges) => selectionRanges(doc, ranges);

// ---------- the ranges of a selection ----------
const forward = of(EditorSelection.range(at(40), at(42, 1)));
assert.deepEqual(forward, [{ startLine: 40, endLine: 42, excerpt: "if (items.length === 0) {\n  return null;\n}", cut: [] }], "lines 40 to 42");
assert.deepEqual(of(EditorSelection.range(at(42, 1), at(40))), forward, "a backward selection as its forward one (the anchor after the head)");
assert.deepEqual(of({ anchor: at(42, 1), head: at(40) }), forward, "{ anchor, head } alike");
assert.deepEqual(of(EditorSelection.range(at(40), at(43))), forward, "one that ends at the next line's start ends on the line before, no line ending in its words");
assert.equal(selectionEnd(doc, at(40), at(43)), at(43) - 1, "selectionEnd: the end of line 42");
assert.equal(selectionEnd(doc, at(43), at(43)), at(43), "an empty one where it is");
assert.equal(selectionEnd(doc, at(40), at(42, 1)), at(42, 1), "one that ends inside a line where it ends");
assert.deepEqual(of(EditorSelection.range(at(41, 2), at(41, 8))), [{ startLine: 41, endLine: 41, excerpt: "  return", cut: [] }], "only spaces before it on its first line: they come with it");
assert.deepEqual(of(EditorSelection.range(at(41, 9), at(41, 13))), [{ startLine: 41, endLine: 41, excerpt: "null", cut: [] }], "words before it: as selected");
assert.deepEqual(of(EditorSelection.range(at(50, 4), at(51))), [{ startLine: 50, endLine: 50, excerpt: "    const indented = true;", cut: [] }], "its indentation kept, the line ending left out");
assert.deepEqual(of(EditorSelection.cursor(at(41, 5))), [{ startLine: 41, endLine: 41, excerpt: "  return null;", cut: [] }], "a caret alone: its whole line");
assert.deepEqual(of(EditorSelection.range(at(10), at(10, 4)), EditorSelection.cursor(at(20)), EditorSelection.range(at(2), at(2, 6))).map((range) => range.startLine), [2, 10], "several: the empty dropped, in the file's order");
assert.deepEqual(of(EditorSelection.cursor(at(5)), EditorSelection.cursor(at(5, 3)), EditorSelection.cursor(at(3))).map((range) => range.startLine), [3, 5], "carets alone: their lines, each once");
const whole = Array.from({ length: 600 }, (_, index) => `${index}`.repeat(10)).join("\n");
const big = Text.of(whole.split("\n"));
assert.equal(selectionRanges(big, [{ from: 0, to: big.length }])[0].excerpt, whole, "600 lines: not a character cut");
// The cut lines: what the page says of them, the lines among those selected.
const cuts = new Map([[41, 340_000], [43, null]]);
assert.deepEqual(selectionRanges(doc, [{ from: at(40), to: at(44, 2) }], { cutAt: (line) => (cuts.has(line) ? cuts.get(line) : undefined) })[0].cut, [[41, 340_000], [43, null]], "the cut lines, a cut of an unknown amount too");
// A document of the stream page's kind: no line(), lineAt and sliceString alone.
const plain = { lineAt: (position) => doc.lineAt(position), sliceString: (from, to) => doc.sliceString(from, to) };
assert.deepEqual(selectionRanges(plain, [{ from: at(40), to: at(43) }]), forward, "any document with lineAt and sliceString");
assert.deepEqual(rangesSize(forward), { lines: 3, chars: forward[0].excerpt.length });
assert.deepEqual(rangesSize(placesAlone(forward)), { lines: 3, chars: 0 }, "a place alone carries no characters");
assert.equal(placesAlone(forward)[0].excerpt, null);
assert.deepEqual([REF_ASK_LINES, REF_ASK_CHARS, REF_STREAM_MOST], [500, 50_000, 2_000], "the bounds the plan names");

// ---------- the fence ----------
assert.equal(fenceOf("plain"), "```");
assert.equal(fenceOf("a ``` b"), "````", "a run of three inside: four");
assert.equal(fenceOf("`````x``"), "``````", "five inside: six");
assert.equal(fenceTagOf("src/app.ts"), "ts");
assert.equal(fenceTagOf("D:/work/SampleRepo/lib/util.MJS"), "js", "a whole path, any case");
assert.equal(fenceTagOf("include/vec.h"), "cpp", "a .h as C++");
assert.equal(fenceTagOf("docs/README.md"), "markdown");
assert.equal(fenceTagOf("page.html"), "html");
assert.equal(fenceTagOf("config.yml"), "yaml");
assert.equal(fenceTagOf("data.json"), "json");
assert.equal(fenceTagOf("rows.csv"), "csv");
assert.equal(fenceTagOf("paper.tex"), "latex");
assert.equal(fenceTagOf("refs.bib"), "bibtex");
assert.equal(fenceTagOf("Dockerfile"), "dockerfile");
assert.equal(fenceTagOf("build/Makefile"), "makefile");
assert.equal(fenceTagOf(".editorconfig"), "ini", "a dot name of its own");
assert.equal(fenceTagOf("LICENSE"), "text", "no extension: text");
assert.equal(fenceTagOf(".gitignore"), "text");
assert.equal(fenceTagOf("server.log"), "text");
for (const row of FORMATS) {
  for (const name of [...(row.match?.extensions ?? []).map((extension) => `a${extension}`), ...(row.match?.names ?? [])]) {
    assert.match(fenceTagOf(name), /^[a-z0-9+#-]+$/, `${row.id}: ${name}'s fence word is one an Agent reads`);
  }
}

// ---------- the text ----------
zh(() => {
  assert.equal(referenceText(ref(forward, { note: "建议为空状态补一条提示。" })), "src/app.ts:40-42 · 版本 3f2a9c1d\n```ts\nif (items.length === 0) {\n  return null;\n}\n```\n建议为空状态补一条提示。", "the plan's own example, byte for byte");
  assert.equal(referenceText(ref(of(EditorSelection.cursor(at(41))))), "src/app.ts:41 · 版本 3f2a9c1d\n```ts\n  return null;\n```", "one line: its number alone; no note: nothing after the fence");
  assert.equal(referenceHead(ref([]), { startLine: 7, endLine: 7 }), "src/app.ts:7 · 版本 3f2a9c1d");
  assert.equal(referenceText(ref(forward, { version: null })).split("\n")[0], "src/app.ts:40-42", "no version known: none said");
  assert.equal(referenceText(ref(forward, { draft: "unsaved" })).split("\n")[0], "src/app.ts:40-42 · 编辑器草稿（还没保存）", "a draft: its word, no version");
  assert.equal(referenceText(ref(forward, { draft: "conflict" })).split("\n")[0], "src/app.ts:40-42 · 编辑器草稿（有冲突没处理）");
  assert.equal(referenceText(ref(forward, { extra: "$.servers[0]" })).split("\n")[0], "src/app.ts:40-42 · $.servers[0] · 版本 3f2a9c1d", "what it is of after the lines");
  assert.equal(referenceText(ref(forward, { path: "D:/work/SampleRepo/src/app.ts", full: true })).split("\n")[0], "D:/work/SampleRepo/src/app.ts:40-42 · 版本 3f2a9c1d", "a whole path as given");
  assert.equal(referenceText(ref(forward, { note: "看这里\n\n第二行   \n\n" })).endsWith("```\n看这里\n\n第二行"), true, "a note of several lines, its trailing space taken off");
  assert.equal(referenceText(ref(forward, { note: "   " })).endsWith("```"), true, "a note of spaces alone: none");
  const ticks = ref(of(EditorSelection.range(at(1), at(1))), { language: "markdown" });
  ticks.ranges[0].excerpt = "```js\nx\n```";
  assert.equal(referenceText(ticks), "src/app.ts:1 · 版本 3f2a9c1d\n````markdown\n```js\nx\n```\n````", "a fence of its own inside: one longer round it");
  assert.equal(referenceText(ref(placesAlone(of(EditorSelection.range(at(1), at(60, 2)))), { note: "整体看一下" })), "src/app.ts:1-60 · 版本 3f2a9c1d\n（没带代码：选中了 60 行）\n整体看一下", "the place alone");
  assert.equal(referenceText(ref([{ startLine: 1, endLine: 1280, excerpt: null, cut: [] }])), "src/app.ts:1-1280 · 版本 3f2a9c1d\n（没带代码：选中了 1,280 行）", "its count with its thousands parted");
  const two = of(EditorSelection.range(at(2), at(2, 6)), EditorSelection.range(at(41, 2), at(41, 14)));
  assert.equal(referenceText(ref(two, { note: "两处一起改" })), "src/app.ts:2 · 版本 3f2a9c1d\n```ts\nline 2\n```\n\nsrc/app.ts:41 · 版本 3f2a9c1d\n```ts\n  return null;\n```\n两处一起改", "two ranges: each a block, an empty line between, the note once at the end");
  const cut = ref([{ startLine: 12, endLine: 13, excerpt: "a\nb", cut: [[12, 340_000]] }]);
  assert.equal(referenceText(cut), "src/app.ts:12-13 · 版本 3f2a9c1d\n```ts\na\nb\n```\n（第 12 行只复制了前 10000 字）", "a cut line named under the fence");
  cut.ranges[0].cut = [[12, 1], [13, null]];
  assert.ok(referenceText(cut).endsWith("（第 12、13 行只复制了前 10000 字）"), "two");
  cut.ranges[0].cut = Array.from({ length: 8 }, (_, index) => [index + 1, 5]);
  assert.ok(referenceText(cut).endsWith("（第 1、2、3、4、5 等 8 行只复制了前 10000 字）"), "past five: five named, the rest counted");
});
en(() => {
  assert.equal(referenceText(ref(forward, { note: "Add an empty state hint." })), "src/app.ts:40-42 · version 3f2a9c1d\n```ts\nif (items.length === 0) {\n  return null;\n}\n```\nAdd an empty state hint.", "English: its words the UI's");
  assert.equal(referenceText(ref(forward, { draft: "unsaved" })).split("\n")[0], "src/app.ts:40-42 · editor draft (not saved)");
  assert.equal(referenceText(ref(forward, { draft: "conflict" })).split("\n")[0], "src/app.ts:40-42 · editor draft (unresolved conflict)");
  assert.equal(referenceText(ref([{ startLine: 1, endLine: 1280, excerpt: null, cut: [] }])), "src/app.ts:1-1280 · version 3f2a9c1d\n(no code included: 1,280 lines selected)");
  assert.equal(referenceText(ref([{ startLine: 5, endLine: 5, excerpt: null, cut: [] }])).split("\n")[1], "(no code included: 1 line selected)");
  const cut = ref([{ startLine: 12, endLine: 12, excerpt: "a", cut: [[12, 9]] }]);
  assert.ok(referenceText(cut).endsWith("(only the first 10000 characters of line 12 were copied)"), referenceText(cut));
  cut.ranges[0].cut = [[12, 9], [13, 9]];
  assert.ok(referenceText(cut).endsWith("(only the first 10000 characters of lines 12, 13 were copied)"), referenceText(cut));
});

// ---------- R3: the whole lines of a file past 20 MB, a JSON node's path ----------
// A stream window's lines (src/server/text-kinds/stream.mjs: { t, m }), numbered as the file's, never the window's.
const streamed = linesRanges([{ t: "第 100001 行" }, { t: "长".repeat(10_000), m: 2_000 }, "第 100003 行"], 100_001);
assert.deepEqual(streamed, [{ startLine: 100_001, endLine: 100_003, excerpt: `第 100001 行\n${"长".repeat(10_000)}\n第 100003 行`, cut: [[100_002, 2_000]] }], "a stream's lines: the file's numbers, the words joined, the cut line named with what was left out");
assert.deepEqual(linesRanges([{ t: "a\rb" }, { t: "" }], 7), [{ startLine: 7, endLine: 8, excerpt: "a\rb\n", cut: [] }], "a CR alone stays in its line's words; an empty last line counted");
assert.deepEqual(linesRanges([{ t: "x", m: 0 }], 1)[0].cut, [], "nothing cut: none named");
assert.deepEqual(rangesSize(linesRanges(Array.from({ length: 2_601 }, () => "x"), 100_001)), { lines: 2_601, chars: 5_201 }, "2,601 lines: past REF_STREAM_MOST");
assert.equal(jsonPathSaid([]), "$", "the root");
assert.equal(jsonPathSaid(["servers", 0, "port"]), "$.servers[0].port");
assert.equal(jsonPathSaid(["a b", "ok"]), '$["a b"].ok', "a key that is no name: as JSON writes it");
assert.equal(jsonPathSaid(["1st", "$id", "_x", "中文", 'say "hi"']), '$["1st"].$id._x["中文"]["say \\"hi\\""]', "a digit first, a dollar, an underscore, a key of other letters, quotes inside");
zh(() => {
  assert.equal(referenceText(ref(streamed, { path: "logs/大日志.log", language: "text", version: null })), `logs/大日志.log:100001-100003\n\`\`\`text\n${streamed[0].excerpt}\n\`\`\`\n（第 100002 行只复制了前 10000 字）`, "a stream's reference: no version, the cut line said");
  assert.equal(referenceText(ref(selectionRanges('{\n  "a": [\n    1\n  ]\n}\n', [{ from: 4, to: 20 }]), { path: "config.json", language: "json", extra: jsonPathSaid(["a"]) })), 'config.json:2-4 · $.a · 版本 3f2a9c1d\n\`\`\`json\n  "a": [\n    1\n  ]\n\`\`\`', "a JSON node's place in its text (a string): from its key, its line's indentation, its path after the lines");
});

console.log("Checked a copied reference: a selection's ranges (backward, to a line's start, its first line's indentation, a caret's whole line, several in order, nothing cut, the cut lines, a stream's document, a stream's whole lines by the file's numbers, a JSON node's path), the fence (longer than any backticks inside) and its word for every format's extension, and the text byte for byte in Chinese and English (a version, a draft, a conflict, a path's extra, a whole path, the note, the place alone, the cut lines).");
