import "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import EN from "../../src/shared/i18n/en.mjs";
import { inLanguage, t } from "../../src/shared/i18n/index.mjs";
import { projectRoot } from "../../src/shared/paths.mjs";
import { MD_NOTES_WORDS, mdLineSpan, mdLinesSaid, mdNotesMarkdown } from "../../src/shared/md-notes.mjs";

// What a Markdown file's 批注 say in the workbench (src/shared/md-notes.mjs; docs/workbench.md "Annotations", plan md-annotate V13): the small
// line of the list that says where in the .md each is, and 复制批注 for an Agent: the file's path, the lines (exact, or the block's:
// 整块), the words, the suggestion, what state it is in, in either language, never a block id. The words the workbench passes
// (annotate.ts mdWords) are held to MD_NOTES_WORDS here: the same keys, the same Chinese, each with its English.

// ---------- the words annotate.ts passes: the same as MD_NOTES_WORDS, each with its English ----------
const source = path.join(projectRoot, "src/workbench/app/features/annotate/annotate.ts");
const file = ts.createSourceFile(source, fs.readFileSync(source, "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
const passed = {}; // key -> the literal t() is given
const visit = (node) => {
  if (ts.isVariableDeclaration(node) && node.name.getText() === "mdWords") {
    const body = node.initializer?.body;
    const object = body && ts.isParenthesizedExpression(body) ? body.expression : body;
    assert.ok(object && ts.isObjectLiteralExpression(object), "mdWords is an object of t() calls");
    for (const property of object.properties) {
      assert.ok(ts.isPropertyAssignment(property) && ts.isCallExpression(property.initializer) && property.initializer.expression.getText() === "t", `${property.name.getText()}: a t() call`);
      const [first] = property.initializer.arguments;
      assert.ok(first && (ts.isStringLiteral(first) || ts.isNoSubstitutionTemplateLiteral(first)), `${property.name.getText()}: t() of a literal`);
      passed[property.name.getText()] = first.text;
    }
  }
  ts.forEachChild(node, visit);
};
visit(file);
const own = (text) => /^([\s\S]*)@[a-z]+$/.exec(text)?.[1] ?? text; // a word's @ suffix tells English which it is (t())
assert.deepEqual(Object.keys(passed).sort(), Object.keys(MD_NOTES_WORDS).sort(), "annotate.ts says every word of MD_NOTES_WORDS, and no other");
for (const [key, literal] of Object.entries(passed)) {
  assert.equal(own(literal), MD_NOTES_WORDS[key], `${key}: annotate.ts says what MD_NOTES_WORDS has`);
  assert.ok(Object.hasOwn(EN, literal), `${key}: ${literal.slice(0, 30)}… has its English`);
  assert.equal(typeof EN[literal], "string", `${key}: its English is one string`);
  const holes = (text) => [...new Set(text.match(/\{\d+\}/g) ?? [])].sort().join();
  assert.equal(holes(EN[literal]), holes(own(literal)), `${key}: its English fills the same {0}…`);
}
const zhWords = Object.fromEntries(Object.entries(passed).map(([key, literal]) => [key, inLanguage("zh", () => t(literal))]));
const enWords = Object.fromEntries(Object.entries(passed).map(([key, literal]) => [key, inLanguage("en", () => t(literal))]));
assert.deepEqual(zhWords, MD_NOTES_WORDS, "in Chinese, t() gives MD_NOTES_WORDS' own words");
assert.ok(!Object.values(enWords).some((word) => /[一-鿿]/.test(word)), "in English, no word is left in Chinese", JSON.stringify(Object.values(enWords).filter((word) => /[一-鿿]/.test(word))));

// ---------- the place in the list ----------
const at = (start, end = start, exact = true) => ({ start, end, exact });
assert.equal(mdLineSpan(at(12), zhWords), "第 12 行");
assert.equal(mdLineSpan(at(12, 14), zhWords), "第 12–14 行");
assert.equal(mdLinesSaid({ lines: at(12) }, zhWords), "第 12 行", "exact, one line");
assert.equal(mdLinesSaid({ lines: at(12, 14) }, zhWords), "第 12–14 行", "exact, from the first line to the last");
assert.equal(mdLinesSaid({ lines: at(12, 14, false) }, zhWords), "第 12–14 行（整块）", "the block's lines: said so");
assert.equal(mdLinesSaid({ lines: at(12), stale: true }, zhWords), "第 12 行 · 行号可能过期", "lines of another version of the file");
assert.equal(mdLinesSaid({ lines: at(12, 13, false), stale: true }, zhWords), "第 12–13 行（整块） · 行号可能过期");
assert.equal(mdLinesSaid({ lines: at(12), found: false, stale: true }, zhWords), "上次在第 12 行", "words not in the file now: where they were, and never that the lines may be out of date (they are not said to be where it is)");
assert.equal(mdLinesSaid({ lines: at(30, 31, false), found: false }, zhWords), "上次在第 30–31 行");
assert.equal(mdLinesSaid({ lines: null }, zhWords), "", "no lines: nothing");
assert.equal(mdLinesSaid({}, zhWords), "");
assert.equal(mdLinesSaid({ lines: { start: "x", end: 3 } }, zhWords), "", "lines that are none");
assert.equal(mdLinesSaid({ lines: at(12, 14, false), stale: true }, enWords), "lines 12–14 (whole block) · line numbers may be out of date", "in English");
assert.equal(mdLinesSaid({ lines: at(12), found: false }, enWords), "last at line 12");
assert.equal(mdLinesSaid({ lines: at(12) }), "第 12 行", "the words default to Chinese");

// ---------- 复制批注 ----------
const found = { quote: "第一节的第一段，选中这几个字来批注。", text: "改短一点", lines: at(12), stale: false };
const block = { quote: "列表第一项\n列表第二项", text: "合并\n成一项", lines: at(14, 15, false), stale: true, again: "还是太长\n再短一点" };
const lost = { quote: "已经删掉的话", text: "补回来", lines: at(30), stale: true, state: "lost" };
const lostNone = { quote: "从没算出行号的话", text: "找一找", lines: null, stale: false, state: "lost" };
const twin = { quote: "重复的话", text: "改成别的", lines: at(40, 41, false), stale: true, state: "ambiguous", count: 3 };
const none = { quote: "没有行号的话", text: "写上", lines: null, stale: false };
const data = { kind: "markdown", title: "方案说明", path: "D:/docs/方案 说明.md", items: [found, block, lost, lostNone, twin, none] };

const said = mdNotesMarkdown(data, zhWords);
assert.equal(said, mdNotesMarkdown(data), "the words default to Chinese, as the workbench's in Chinese");
assert.ok(said.endsWith("\n") && !said.endsWith("\n\n"), "ends in one line end");
assert.doesNotMatch(said, /data-block-id|块：/, "no block id: a Markdown file has none");
assert.ok(said.startsWith("以下是我对这份 Markdown 文件的批注，共 6 条。"), "a line saying what it is and how many");
assert.match(said.split("\n")[0], /只改它给出的行，不要往文件里加批注标记、注释或 id/, "says what not to write into the file");
assert.match(said.split("\n")[0], /改好以后，用一条 `gallery notes done <文件> <批注 id>…` 把改好的一起标为已完成。$/, "and how to mark one done");
assert.deepEqual(said.split("\n").slice(2, 4), ["- 文档：方案说明", "- 源文件：D:/docs/方案 说明.md"], "the title and the file's path");
const parts = said.split(/\n(?=## )/).map((part) => part.trimEnd());
assert.equal(parts.length, 7, "the head and six notes");
const [, one, two, three, four, five, six] = parts;
// exact: the path, the lines, the words, the suggestion; nothing said of its state
assert.equal(one, "## 1. D:/docs/方案 说明.md:12\n\n> 第一节的第一段，选中这几个字来批注。\n\n建议：改短一点", "an exact one, one line: path:line, the words quoted, the suggestion");
// the block's lines, out of date: 整块 and 行号可能过期 on the first line and a sentence under
assert.equal(two, "## 2. D:/docs/方案 说明.md:14-15 · 整块 · 行号可能过期\n\n行号是上次算的，文件后来改过，可能已经不准：先用下面的原文在文件里核对，不要只凭行号改。\n\n> 列表第一项\n> 列表第二项\n\n建议：合并\n\n成一项\n\n上次没改好，我补充：还是太长\n\n再短一点", "the block's lines, said so; may be out of date, said so; the quote's lines each quoted; the suggestion's lines kept; what the reader added");
// not in the file now: where it was last, never a line to go by
assert.equal(three, "## 3. D:/docs/方案 说明.md · 原文找不到了\n\n原文现在找不到了（上次在第 30 行）：这段字已经改过或删掉，下面是批注时的原文。先问用户怎么办，不要凭旧行号改别处。\n\n> 已经删掉的话\n\n建议：补回来", "lost: says so, where it was last, to ask the user");
assert.ok(!/## 3\. [^\n]*:30/.test(three), "and no path:line to go by");
assert.equal(four, "## 4. D:/docs/方案 说明.md · 原文找不到了\n\n原文现在找不到了：这段字已经改过或删掉，下面是批注时的原文。先问用户怎么办，不要凭旧行号改别处。\n\n> 从没算出行号的话\n\n建议：找一找", "lost with no lines kept: no last line said");
assert.equal(five, "## 5. D:/docs/方案 说明.md · 有 3 处一样的字\n\n文件里有 3 处一样的字，分不清是哪一处（上次在第 40–41 行）。先问用户是哪一处，不要猜。\n\n> 重复的话\n\n建议：改成别的", "ambiguous: how many places, where it was last, to ask which");
assert.equal(six, "## 6. D:/docs/方案 说明.md\n\n没有行号：按下面的原文在文件里找。\n\n> 没有行号的话\n\n建议：写上", "one with no lines: to find it by the words");
// a version: the head the way a copied reference of lines writes it
const versioned = mdNotesMarkdown({ title: "t", path: "a.md", version: "3f2a9c1d77aa0011", items: [found, { ...block, stale: false }] }, zhWords);
assert.match(versioned, /## 1\. a\.md:12 · 版本 3f2a9c1d\n/, "a version of the file the answer gives: its first 8, as a copied reference says");
assert.match(versioned, /## 2\. a\.md:14-15 · 整块 · 版本 3f2a9c1d\n/, "after 整块");
assert.doesNotMatch(mdNotesMarkdown({ title: "t", path: "a.md", items: [found] }, zhWords), /版本/, "none where the answer gives none");
// one note: its own head; its id where the answer gives it
const single = mdNotesMarkdown({ title: "t", path: "a.md", items: [{ ...found, id: "ab12cd34" }] }, zhWords);
assert.ok(single.startsWith("以下是我对这份 Markdown 文件的一条批注。"), "one note: its own words");
assert.match(single, /## 1\. a\.md:12\n\n批注 id：ab12cd34\n\n> /, "its id where the answer has it");
assert.doesNotMatch(said, /\n批注 id：/, "none where it has none");
assert.match(single, /^[^\n]*改完运行 `gallery notes done <文件> <批注 id>`。\n/, "one: what to run once it is acted on");
// a file shown as its text: said once, with why; no out of date sentence over each. Not UTF-8: none looked for, the lines the last
// ones, none said out of date one by one. Past 2 MB (too slow, too heavy): each looked for by its words in its lines (md-notes-raw),
// one found there the lines its words are on now, one not found said out of date in its heading.
const raw = mdNotesMarkdown({ title: "t", path: "a.md", why: "encoding", items: [{ ...found, stale: true }, { ...block, stale: true }] }, zhWords);
assert.match(raw, /这个文件现在只能看原文（不是 UTF-8），没有重新核对批注的位置，行号是上次的/, "its file only shown as its text: said once, with why");
assert.equal((raw.match(/行号是上次算的/g) ?? []).length, 0, "no sentence of each");
assert.match(raw, /## 1\. a\.md:12\n/, "its last lines, as they are");
assert.match(raw, /## 2\. a\.md:14-15 · 整块\n/, "never said out of date one by one");
const looked = mdNotesMarkdown({ title: "t", path: "a.md", why: "large", items: [{ ...found, stale: false }, { ...block, stale: true }] }, zhWords);
assert.match(looked, /这个文件现在只能看原文（超过 2 MB），批注的位置是按原文在文件里找的/, "looked for by its words: said once");
assert.equal((looked.match(/行号是上次算的/g) ?? []).length, 0, "no sentence of each");
assert.match(looked, /## 1\. a\.md:12\n/, "found: the lines its words are on");
assert.match(looked, /## 2\. a\.md:14-15 · 整块 · 行号可能过期\n/, "not found: its last lines, said out of date");
assert.match(mdNotesMarkdown({ title: "t", path: "a.md", why: "slow", items: [found] }, zhWords), /（读起来太费时或太复杂）/);
assert.match(mdNotesMarkdown({ title: "t", path: "a.md", why: "heavy", items: [found] }, zhWords), /（读起来太费时或太复杂）/);
// what the reader changed since the notes were last copied: by words (a Markdown block has no id to give), by line where the answer has one
const edited = mdNotesMarkdown({ title: "t", path: "a.md", items: [found], edited: [{ block: "q1w2e3r4", before: "旧的\n字", after: "新的  字" }, { line: 7, before: "甲", after: "乙" }], editedMore: 3 }, zhWords);
assert.match(edited, /## 我已经直接改过的（不用再改，也不要改回去）\n\n- 「旧的 字」→「新的 字」\n- 第 7 行：「甲」→「乙」\n- 还有 3 处，见源文件\n\n## 1\. /, "the reader's own changes before the notes: no block id");
assert.doesNotMatch(edited, /q1w2e3r4/, "the shadow id of its block is never said");
const unsure = mdNotesMarkdown({ title: "t", path: "a.md", items: [], editedUnsure: true }, zhWords);
assert.match(unsure, /## 我已经直接改过的（不用再改，也不要改回去）\n\n我在 Gallery 里直接改过一些字，但这段时间的历史版本没有留全/, "unsure: said in their place");
assert.doesNotMatch(mdNotesMarkdown({ title: "t", path: "a.md", items: [found] }, zhWords), /我已经直接改过的/, "none changed: no such part");
// a quote with code or a note with Markdown in it is quoted as it is, line by line
assert.match(mdNotesMarkdown({ title: "t", path: "a.md", items: [{ ...found, quote: "```js\nlet a;\n```", text: "  用 `let`  " }] }, zhWords), /> ```js\n> let a;\n> ```\n\n建议：用 `let`\n/, "every line of the words is quoted; the suggestion trimmed");

// ---------- in English ----------
const english = mdNotesMarkdown(data, enWords);
assert.ok(english.startsWith("These are my 6 annotations on this Markdown file."), "English: what it is, how many (annotations, as a Gallery document's and a plain page's)");
assert.match(english.split("\n")[0], /mark the ones you acted on together with one `gallery notes done <file> <annotation id>…`\.$/, "English: what to run once one is acted on");
assert.match(english, /- Document: 方案说明\n- Source file: D:\/docs\/方案 说明\.md/, "English: the title and the path");
assert.match(english, /## 1\. D:\/docs\/方案 说明\.md:12\n\n> /);
assert.match(english, /## 2\. D:\/docs\/方案 说明\.md:14-15 · whole block · line numbers may be out of date\n\nThese lines are from the last time the file was read/);
assert.match(english, /Suggestion: 合并\n\n成一项\n\nNot right last time; I add: 还是太长/, "English: the labels");
assert.match(english, /## 3\. D:\/docs\/方案 说明\.md · words not found\n\nThe words are not in the file now \(last at line 30\): /, "English: lost, where it was last");
assert.match(english, /## 4\. D:\/docs\/方案 说明\.md · words not found\n\nThe words are not in the file now: /, "English: lost with no line");
assert.match(english, /## 5\. D:\/docs\/方案 说明\.md · these words are in 3 places\n\nThe file has these words in 3 places and it can't tell which one \(last at lines 40–41\)\. Ask the user which; don't guess\./, "English: ambiguous");
assert.match(english, /## 6\. D:\/docs\/方案 说明\.md\n\nNo line: find it by the words below\./, "English: none");
assert.match(mdNotesMarkdown({ title: "t", path: "a.md", why: "large", items: [found] }, enWords), /This file can only be shown as its text now \(over 2 MB\), so/, "English: its file shown as its text");
assert.match(mdNotesMarkdown({ title: "t", path: "a.md", items: [found], edited: [{ before: "甲", after: "乙" }] }, enWords), /- “甲” → “乙”/, "English: the reader's changes");
assert.ok(mdNotesMarkdown({ title: "t", path: "a.md", items: [found] }, enWords).startsWith("This is my annotation on this Markdown file."), "English: one note");
