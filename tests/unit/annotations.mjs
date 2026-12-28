import "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { standsBeside } from "../../src/editor/components/registry.mjs";
import { alignQuote, annotationsMarkdown, CARD, cardTop, cardTops, checkAnnotations, cleanAnchor, cleanItem, excerptOf, findAmong, findQuote, locateAnchor, markerLeft, markerTop, RAIL, readItems, sameWords, squash, stackItems, tidyLines } from "../../src/shared/annotations.mjs";
import { MARGIN, marginLayout, rightRoom } from "../../src/editor/page/margin.mjs";
import { BAR } from "../../src/editor/page/handle-sizes.mjs";
import { createAnnotations, reportUnits } from "../../src/editor/annotations.mjs";
import { unplaced, unplacedIn } from "../../src/editor/annotations.mjs";
import { droppedLines, droppedOf, droppedReportLines, keepDropped, standingLines, takeDropped, unplacedLines } from "../../src/editor/dropped-annotations.mjs";
import { blockEdits, blockSteps, editsFrom, lineReview, noteReview, touchedBy } from "../../src/editor/annotations-review.mjs";
import { keepVersionIn, listVersionsIn, readVersionIn } from "../../src/editor/history.mjs";
import { htmlFormat } from "../../src/editor/formats.mjs";
import { blockWords } from "../../src/editor/source/changes.mjs";
import { pageText, readText } from "../../src/editor/page/annotate/anchors.mjs";
import { JSDOM } from "jsdom";

// 批注 (src/shared/annotations.mjs, src/editor/annotations.mjs): finding an anchor's words again after
// edits (several places alike told apart by their hint, else said to be ambiguous), the check that keeps an annotation whose
// words are gone (lost) and follows a quote edited in part, page order, the Markdown 复制批注 hands an Agent, the markers' stacking and that they ask nothing of the page's layout, and the file
// the server keeps (put, remove, clear, restore, the check after the report was written).

// ---------- finding a quote ----------
{
  const text = "共用同一个 712px 的阅读宽度，读者可以在右上角切换成全宽。";
  const found = findQuote(text, { quote: "读者可以在右上角切换成全宽" });
  assert.deepEqual(found, { start: text.indexOf("读者"), end: text.indexOf("。"), exact: true });
  // White space does not count: the page and the file space words differently around tags.
  assert.equal(findQuote("Agent 先理解材料", { quote: "Agent先理解" })?.exact, true);
  // Of two, the one whose words before and after agree.
  const twice = "第一处：同样的话在这里。第二处：同样的话在这里。";
  const second = findQuote(twice, { quote: "同样的话在这里", prefix: "第二处：", suffix: "。" });
  assert.equal(second.start, twice.lastIndexOf("同样的话"), "the second time, by its prefix");
  // W7 (the assessment's P1-5): the same words twice, the words around them alike, are never the first taken silently.
  assert.deepEqual(findQuote(twice, { quote: "同样的话在这里" }), { ambiguous: true, count: 2, places: [{ start: twice.indexOf("同样的话"), end: twice.indexOf("。") }, { start: twice.lastIndexOf("同样的话"), end: twice.length - 1 }] }, "without context: ambiguous, both places said");
  assert.equal(findQuote(twice, { quote: "同样的话在这里", hint: { occurrence: 2, of: 2 } }).start, twice.lastIndexOf("同样的话"), "its hint names the second");
  assert.equal(findQuote(twice, { quote: "同样的话在这里", hint: { occurrence: 1, of: 2 } }).start, twice.indexOf("同样的话"), "or the first");
  assert.equal(findQuote(`${twice}第三处：同样的话在这里。`, { quote: "同样的话在这里", hint: { occurrence: 2, of: 2 } }).count, 3, "three now: the hint tells nothing (which one it was is not told by counting)");
  assert.equal(findQuote(twice, { quote: "同样的话在这里" }, { exact: true }).ambiguous, true, "the page's first look as well");
  // The assessment's own: twice 甲×32 查看详情 乙×32, the second picked at 102.
  const alike = `${"甲".repeat(32)}查看详情${"乙".repeat(32)}分隔${"甲".repeat(32)}查看详情${"乙".repeat(32)}`;
  const picked = excerptOf(alike, 102, 106);
  assert.deepEqual([picked.quote, picked.hint], ["查看详情", { occurrence: 2, of: 2, before: `${"乙".repeat(30)}分隔`, after: "" }], "the excerpt says which of the two alike it is, and what is further around it (the text's end that near)");
  assert.deepEqual(cleanAnchor({ kind: "text", blocks: [], ...picked }).hint, picked.hint, "kept as written");
  assert.equal(findQuote(alike, picked).start, 102, "found there again, not at 32");
  assert.equal(excerptOf(alike, 32, 36).hint.occurrence, 1);
  assert.equal(findQuote(alike, { ...picked, hint: undefined }).ambiguous, true, "without its hint (an older file's): ambiguous, not the first");
  assert.equal(excerptOf(twice, 3, 10).hint, undefined, "words around that tell it apart: no hint");
  assert.equal(findQuote(`前${twice}`, { quote: "同样的话在这里", prefix: "第一处：" }).start, 5, "context that tells them apart: no hint needed");
  // The hint tells the places alike apart only while what is around the one it names, out to twice CONTEXT on each side, is
  // as it was (W7 review): an Agent's edit that keeps their number but moves them (one deleted and one added elsewhere,
  // what lies between swapped) leaves it ambiguous, never on another of them.
  const X = `${"甲".repeat(32)}查看详情${"乙".repeat(32)}`;
  const two = `开头${X}中间一${X}结尾`;
  const second2 = excerptOf(two, two.lastIndexOf("查看详情"), two.lastIndexOf("查看详情") + 4);
  assert.deepEqual([second2.hint.occurrence, second2.hint.of], [2, 2]);
  assert.equal(findQuote(two, second2).start, two.lastIndexOf("查看详情"), "as it was: found by its hint");
  assert.equal(findQuote(`前面加一句话，和这里隔得很远很远很远很远很远很远很远很远很远很远很远很远很远很远。${two}`, second2).exact, true, "words added far before: found still");
  const shifted = `开头中间一${X}结尾${X}`; // the first deleted, one added after 结尾: still two
  assert.equal(findQuote(shifted, second2).ambiguous, true, "one deleted and one added: ambiguous, not the one added");
  const three = `开头${X}中间一${X}中间二${X}结尾`;
  const middle = excerptOf(three, three.indexOf("查看详情", 40), three.indexOf("查看详情", 40) + 4);
  assert.deepEqual([middle.hint.occurrence, middle.hint.of], [2, 3]);
  assert.equal(findQuote(`开头${X}中间二${X}中间一${X}结尾`, middle).ambiguous, true, "what lies between swapped: ambiguous");
  assert.equal(findQuote(`开头${X}中间一${X}中间二改${X}结尾`, middle).ambiguous, true, "what follows it out to 64 characters changed: ambiguous");
  assert.equal(sameWords({ kind: "text", blocks: [], ...middle }, { kind: "text", blocks: [], ...excerptOf(`开头${X}中间一${X}中间二改${X}结尾`, three.indexOf("查看详情", 40), three.indexOf("查看详情", 40) + 4) }), false, "the page tells the server of it");
  // Several blocks' texts apart (its own blocks gone): the same, across them.
  assert.deepEqual(findAmong(["别的", "第二处：同样的话在这里。"], { quote: "同样的话在这里", prefix: "第二处：", suffix: "。" }), { index: 1, start: 4, end: 11, exact: true });
  assert.deepEqual(findAmong(["同样的话在这里", "同样的话在这里"], { quote: "同样的话在这里" }), { ambiguous: true, count: 2, places: [{ index: 0, start: 0, end: 7 }, { index: 1, start: 0, end: 7 }] });
  assert.equal(findAmong(["第一处：同样的话在这里", "第二处：同样的话在这里"], { quote: "同样的话在这里", prefix: "第二处：" }).index, 1);
  assert.equal(findAmong(["别的"], { quote: "同样的话在这里" }), null);
  // Its own blocks gone, its words are taken elsewhere only where they stand as they stood (what was right around them
  // still there; W7 review): a lost one never moves onto the same short words in a paragraph written later, nor onto the one
  // of several that shares a character of what was around it.
  const short = excerptOf("这一段讲性能问题，需要再看一下。", 4, 6);
  assert.equal(findAmong(["数据库的性能很好。"], short), null, "the same word elsewhere, nothing around it as it was: not it");
  assert.equal(findAmong(["数据库的性能很好。", "内存讲性能一般。"], short), null, "nor the one of several sharing a character");
  assert.deepEqual(findAmong(["别的。", "这一段讲性能问题，需要再看一下。"], short), { index: 1, start: 4, end: 6, exact: true }, "the paragraph as it was (an Agent's rewrite without its id): found");
  assert.equal(findAmong(["性能很好"], excerptOf("性能问题很少", 0, 2)), null, "at a block's start: what follows it must stand too");
  assert.equal(findAmong(["性能问题很少"], excerptOf("性能问题很少", 0, 2)).start, 0, "and does");
  assert.equal(findAmong(["开头性能问题很少"], excerptOf("性能问题很少", 0, 2)), null, "where nothing was before it, nothing is");
  // Edited in part: kept while at least half of its characters are there in order, where it stood.
  const quote = "标题和分割线也只是普通的块";
  const context = { prefix: "正文可以分成分区：里面都是普通的块。", suffix: "，按需要加。" };
  const typed = "正文可以分成分区：里面都是普通的块。标题、引言和分割线其实也只是很普通的块，按需要加。";
  const moved = findQuote(typed, { quote, ...context });
  assert.ok(moved && !moved.exact, "found though words were typed into it");
  assert.equal(typed.slice(moved.start, moved.end), "标题、引言和分割线其实也只是很普通的块", "the stretch the words are in now");
  assert.equal(findQuote("标题和其他", { quote }), null, "fewer than half of its characters: gone");
  assert.equal(findQuote("完全不一样的一句话，没有那些字。", { quote }), null);
  assert.equal(findQuote("读者可以在右上角", { quote: "读者可以在右上角切" }), null, "a quote under ten characters is found only as it is");
  // A quote deleted never moves onto words that were there all along: a stretch not found as it is
  // must stand where the quote stood, its context (or its block's edge) on both sides of it.
  assert.equal(findQuote("另一个指标的变化很大，主要是因为口径变了。", { quote: "这个指标的变化不大，主要是因为样本量太小。", prefix: "", suffix: "另一个指标的变化很大，主要是因为口径变了。" }), null, "deleted: not the parallel sentence after it");
  assert.equal(findQuote("数据集，时间范围是去年。数据的口径以官方为准，来自官网的公告。", { quote: "来自公开的数据", prefix: "数据", suffix: "集，时间范围是去年。" }), null, "a short quote deleted: not three of its characters elsewhere");
  assert.equal(findQuote("The model reduces latency by half on long documents.", { quote: "improves recall on long documents", prefix: "The model ", suffix: " and reduces latency by half." }), null, "deleted: not the end of another phrase");
  const plan = { quote: "我们认为这个方案可以在下个季度上线", prefix: "前文前文。", suffix: "。后文后文。" };
  assert.equal(findQuote("前文前文。我们认为这个方案可以在明年上线。后文后文。", plan) !== null, true, "edited in part, what is around it kept: followed");
  assert.equal(findQuote("前文前文。我们认为这个方案可以在明年上线。新的后文。", plan), null, "edited in part and what follows it rewritten: gone (nothing says it stands there)");
  const sentence = { quote: "再选择能够准确表达关系的组件", prefix: "Agent 先理解材料和组织结论，", suffix: "；" };
  const kept = (text) => { const found = findQuote(text, sentence); return found && text.slice(found.start, found.end); };
  assert.equal(kept("Agent 先理解材料和组织结论，再选择能够准确表达关系的图表；最终产物。"), "再选择能够准确表达关系的", "one word changed at its end: kept");
  assert.equal(kept("Agent 先理解材料和组织结论，然后选择能够准确表达关系的组件；"), "选择能够准确表达关系的组件", "one word changed at its start: kept");
  assert.equal(kept("Agent 先理解材料和组织结论，再选择能够更准确地表达关系的组件；"), "再选择能够更准确地表达关系的组件", "words typed inside: kept");
  assert.equal(findQuote("anything", { quote: "  " }), null, "an empty quote finds nothing");
  // Only as it is (the page's first look, before it follows the reader's edit).
  assert.equal(findQuote("Agent 先理解材料和组织结论，再选择能够更准确地表达关系的组件；", sentence, { exact: true }), null, "edited: not found as it is");
  assert.equal(findQuote("Agent 先理解材料和组织结论，再选择能够准确表达关系的组件；", sentence, { exact: true })?.exact, true);
  // No longer than one and a half times the quote.
  assert.equal(findQuote("标xxxxxxxxxxxxxxxxxxxxxxxxxxxxxx题和分割线也只是普通的", { quote: "标题和分割线也只是普通的", prefix: "xxx", suffix: "" })?.start, "标xxxxxxxxxxxxxxxxxxxxxxxxxxxxxx".length, "the far-off character left out");
  // The alignment itself: the most kept, then the shortest.
  assert.deepEqual(alignQuote("abcdef", "xxabcyydefzz"), { start: 2, end: 10, kept: 6 });
  assert.equal(alignQuote("", "abc"), null);
  // A text too long to look through is no proof the words are gone.
  assert.deepEqual(findQuote("字".repeat(30000), { quote: "这是一段并不存在于这里的很长的话".repeat(10) }), { unknown: true });
}

// ---------- excerpts ----------
{
  const text = `前面的话${"很长".repeat(20)}。被批注的话\n下一块的开头`;
  const start = text.indexOf("被批注");
  const excerpt = excerptOf(text, start, start + 5);
  assert.equal(excerpt.quote, "被批注的话");
  assert.equal(excerpt.prefix.length, 32, "32 characters before it");
  assert.ok(text.slice(0, start).endsWith(excerpt.prefix));
  assert.equal(excerpt.suffix, "下一块的开头", "a line break read as a space, the ends trimmed");
  assert.equal(tidyLines("  a  b \n\n c "), "a b\nc");
  assert.equal(squash(" a\u200b b\n c "), "abc");
}

// ---------- the check ----------
const unit = (id, text, parent = null) => ({ id, text, parent, where: [] });
const textNote = (id, blocks, quote, extra = {}) => ({ id, created: "2026-10-23T00:00:00.000Z", updated: "2026-10-23T00:00:00.000Z", text: `建议 ${id}`, anchor: { kind: "text", blocks, quote, prefix: "", suffix: "", ...extra } });
{
  const units = [unit("aaaaaaaa", "第一段：读者可以在右上角切换成全宽。"), unit("bbbbbbbb", "第二段：标题和分割线也只是普通的块。"), unit("cccccccc", "第三段。")];
  // Found as it was: unchanged, in page order.
  const later = textNote("n1aaaaaa", ["bbbbbbbb"], "标题和分割线也只是普通的块", { prefix: "第二段：", suffix: "。" });
  const earlier = textNote("n2aaaaaa", ["aaaaaaaa"], "读者可以在右上角切换成全宽", { prefix: "第一段：", suffix: "。" });
  const same = checkAnnotations([later, earlier], units);
  assert.deepEqual(same.items.map((item) => item.id), ["n2aaaaaa", "n1aaaaaa"], "page order");
  assert.equal(same.changed, true, "reordered: the file is written");
  assert.equal(same.items[0], earlier, "an anchor found as it was stays the same object");
  assert.equal(checkAnnotations([earlier, later], units).changed, false, "nothing to write");
  // Its words deleted (an Agent rewrote the sentence): the annotation stays as it was, lost (W7: never deleted for it; the
  // reader places it again or deletes it). Its block deleted: the same.
  const edited = [unit("aaaaaaaa", "第一段。"), unit("bbbbbbbb", "第二段：标题、引言和分割线其实也只是很普通的块。")];
  const after = checkAnnotations([earlier, later], edited);
  assert.equal(after.dropped, undefined, "nothing dropped");
  assert.deepEqual(after.items.map((item) => item.id), ["n2aaaaaa", "n1aaaaaa"], "both kept: the lost one by its block still there, after what is found in it");
  assert.equal(after.items[0], earlier, "the lost one as it was: its words, its anchor");
  assert.deepEqual([...after.states], [["n2aaaaaa", { state: "lost" }]], "and said to be lost");
  assert.deepEqual(after.places.get("n2aaaaaa"), { at: 0, offset: Infinity });
  assert.equal(after.items[1].anchor.quote, "标题、引言和分割线其实也只是很普通的块", "a quote edited in part follows the edit");
  assert.equal(after.items[1].anchor.prefix, "第二段：");
  assert.equal(after.states.has("n1aaaaaa"), false, "found: no state");
  const gone = checkAnnotations([earlier, later], [unit("cccccccc", "别的。"), unit("bbbbbbbb", "第二段：标题和分割线也只是普通的块。")]);
  assert.deepEqual([gone.items.map((item) => item.id), [...gone.states.keys()]], [["n1aaaaaa", "n2aaaaaa"], ["n2aaaaaa"]], "its block gone, the words nowhere else: lost, after all");
  assert.equal(checkAnnotations([earlier], [unit("cccccccc", "别的。")]).changed, false, "lost alone: nothing to write");
  // Lost (its block deleted), kept: a paragraph written later with the same words in other words around never takes it (W7
  // review: before W7 it was deleted at once, so nothing written later could).
  const word = { ...earlier, id: "n7aaaaaa", anchor: { kind: "text", blocks: ["qqqqqqqq"], ...excerptOf("这一段讲性能问题，需要再看一下。", 4, 6) } };
  const later2 = checkAnnotations([word], [unit("cccccccc", "别的。"), unit("rrrrrrrr", "数据库的性能很好。")]);
  assert.deepEqual([...later2.states], [["n7aaaaaa", { state: "lost" }]], "still lost, not on the paragraph written later");
  assert.equal(later2.items[0], word, "as it was");
  // The same words twice in its block, the words around alike: kept as it was, ambiguous, by its block.
  const doubled = checkAnnotations([earlier, later], [unit("aaaaaaaa", "读者可以在右上角切换成全宽，读者可以在右上角切换成全宽"), unit("bbbbbbbb", "第二段：标题和分割线也只是普通的块。")]);
  assert.deepEqual([...doubled.states], [["n2aaaaaa", { state: "ambiguous", count: 2 }]]);
  assert.equal(doubled.items[0], earlier, "as it was");
  assert.equal(doubled.changed, false);
  // One kept stays as it was sent, whatever the file says yet, until it holds what it is about.
  const waiting = checkAnnotations([earlier], [unit("cccccccc", "别的。")], { keep: new Set(["n2aaaaaa"]) });
  assert.deepEqual(waiting.items, [earlier]);
  assert.deepEqual([...waiting.waiting], ["n2aaaaaa"]);
  const named = { ...earlier, id: "n6aaaaaa", anchor: { kind: "blocks", blocks: ["aaaaaaaa", "pppppppp"], quote: "两块" } };
  const partly = checkAnnotations([named], units, { keep: new Set(["n6aaaaaa"]) });
  assert.deepEqual(partly.items[0].anchor.blocks, ["aaaaaaaa", "pppppppp"], "one of its blocks not in the file yet: none taken from it");
  assert.deepEqual(partly.places.get("n6aaaaaa"), { at: 0, offset: 0 }, "and placed by those there are");
  assert.equal(checkAnnotations([earlier], units, { keep: new Set(["n2aaaaaa"]) }).waiting.size, 0, "found whole: it waits no more");
  // An Agent rewrote the block without its id: the words found once elsewhere, in the innermost block holding them.
  const rewritten = [unit("dddddddd", "列表"), unit("eeeeeeee", "第一段：读者可以在右上角切换成全宽。", 0), unit("ffffffff", "另一项", 0)];
  rewritten[0].text = "列表\n第一段：读者可以在右上角切换成全宽。\n另一项";
  const found = locateAnchor(earlier.anchor, rewritten);
  assert.deepEqual(found.anchor.blocks, ["eeeeeeee"], "the item, not the list holding it");
  assert.equal(found.at, 1);
  assert.deepEqual(locateAnchor(earlier.anchor, [unit("x0000000", "第一段：读者可以在右上角切换成全宽。"), unit("y0000000", "第一段：读者可以在右上角切换成全宽。")]), { ambiguous: true, count: 2, at: 0 }, "found twice: neither taken for it, ambiguous");
  assert.equal(locateAnchor(earlier.anchor, [unit("x0000000", "读者可以在右上角切换成全宽"), unit("y0000000", "读者可以在右上角切换成全宽")]), null, "nothing around them as it was: neither (W7 review)");
  assert.deepEqual(locateAnchor(earlier.anchor, [unit("x0000000", "第一段：读者可以在右上角切换成全宽。"), unit("y0000000", "读者可以在右上角切换成全宽")]).anchor.blocks, ["x0000000"], "twice, the words around telling one: that one");
  // A block not named yet (the page's commit naming it is on its way): its blocks stay as the page proposed.
  assert.deepEqual(locateAnchor(textNote("n3aaaaaa", ["pppppppp"], "切换成全宽", { prefix: "读者可以在右上角" }).anchor, [unit(null, "读者可以在右上角切换成全宽")]).anchor.blocks, ["pppppppp"]);
  // A blocks anchor: kept while one of its blocks is there, its quote their text now.
  const blocks = { id: "n4aaaaaa", text: "整块", anchor: { kind: "blocks", blocks: ["aaaaaaaa", "zzzzzzzz"], quote: "旧的" } };
  assert.deepEqual(locateAnchor(blocks.anchor, units).anchor, { kind: "blocks", blocks: ["aaaaaaaa"], quote: "第一段：读者可以在右上角切换成全宽。" });
  assert.equal(locateAnchor(blocks.anchor, [unit("cccccccc", "x")]), null);
  // Across blocks: the words of two blocks joined by a line break.
  const across = locateAnchor(textNote("n5aaaaaa", ["aaaaaaaa", "bbbbbbbb"], "切换成全宽。\n第二段：标题").anchor, units);
  assert.deepEqual(across.anchor.blocks, ["aaaaaaaa", "bbbbbbbb"]);
  // Split by Enter in its middle (a new block right after its own): found as it is across the two, its blocks both.
  const split = [unit("aaaaaaaa", "第一段：读者可以在右上角"), unit("dddddddd", "切换成全宽。"), unit("cccccccc", "第三段。")];
  const halves = locateAnchor(earlier.anchor, split);
  assert.deepEqual(halves.anchor.blocks, ["aaaaaaaa", "dddddddd"], "split: both halves' blocks");
  assert.equal(halves.anchor.quote, "读者可以在右上角\n切换成全宽");
  assert.equal(locateAnchor(earlier.anchor, [unit("aaaaaaaa", "第一段：读者可以在右上角"), unit("cccccccc", "第三段。"), unit("dddddddd", "切换成全宽。")]), null, "not with a block further on");
  assert.equal(locateAnchor(earlier.anchor, [unit("aaaaaaaa", "第一段：别的话。"), unit("ssssssss", "选项卡\n读者可以在右上角切换成全宽。")]), null, "nor the same words of their own in the next one (a container holding them further on)");
  const nested = [unit("aaaaaaaa", "第一段：读\n嵌套"), unit("eeeeeeee", "嵌套", 0), unit("dddddddd", "者可以在右上角切换成全宽。")];
  assert.deepEqual(locateAnchor(textNote("n6aaaaaa", ["aaaaaaaa"], "读\n嵌套\n者可以在右上角切换成全宽").anchor, nested)?.anchor.blocks, ["aaaaaaaa", "dddddddd"], "the block after it and what it holds");
}

// ---------- anchors the page tells ----------
{
  const anchor = { kind: "text", blocks: ["aaaaaaaa"], quote: "自动列宽、数值对齐", prefix: "表格支持排序、", suffix: "和合计行。" };
  assert.equal(sameWords(anchor, { ...anchor, quote: "自动列宽、 数值对齐" }), true, "white space aside");
  assert.equal(sameWords(anchor, { ...anchor, prefix: "别的话、表格支持排序、" }), true, "only the ends of its context the check looks at");
  assert.equal(sameWords(anchor, { ...anchor, quote: "自动列宽和、数值对齐" }), false, "a word typed into it");
  assert.equal(sameWords(anchor, { ...anchor, suffix: "合计行。" }), false, "what follows it changed");
  assert.equal(sameWords(anchor, { ...anchor, blocks: ["aaaaaaaa", "bbbbbbbb"] }), false, "split");
  assert.deepEqual(cleanAnchor({ ...anchor, blocks: ["aaaaaaaa", "BAD"], prefix: "p".repeat(40) }), { ...anchor, prefix: "p".repeat(32) });
  assert.equal(cleanAnchor({ kind: "text", blocks: [], quote: " " }), null);
  assert.deepEqual(cleanAnchor({ ...anchor, hint: { occurrence: 2, of: 3 } }).hint, { occurrence: 2, of: 3 }, "a hint kept");
  for (const hint of [{ occurrence: 0, of: 2 }, { occurrence: 3, of: 2 }, { occurrence: 1, of: 1 }, { occurrence: "1", of: 2 }, { occurrence: 1.5, of: 2 }, null]) assert.equal("hint" in cleanAnchor({ ...anchor, hint }), false, `no hint of ${JSON.stringify(hint)}`);
  assert.equal("hint" in cleanAnchor({ kind: "blocks", blocks: [], quote: "q", hint: { occurrence: 1, of: 2 } }), false, "a blocks anchor has none");
  assert.equal(sameWords({ ...anchor, hint: { occurrence: 1, of: 2 } }, { ...anchor, hint: { occurrence: 2, of: 2 } }), false, "placed at the other of two alike");
  assert.equal(sameWords({ ...anchor, hint: { occurrence: 1, of: 2 } }, anchor), false);
  assert.equal(sameWords({ ...anchor, hint: { occurrence: 1, of: 2 } }, { ...anchor, hint: { occurrence: 1, of: 2 } }), true);
}

// ---------- what the file holds ----------
{
  assert.equal(cleanItem({ id: "short", text: "x", anchor: { kind: "text", blocks: [], quote: "q" } }), null, "an id of eight letters and digits");
  // An annotation has words (the user's, 2026-11-06): one with none is none, a file's too.
  assert.equal(cleanItem({ id: "abcdefgh", text: "", anchor: { kind: "text", blocks: [], quote: "q" } }), null, "no words: none");
  assert.equal(cleanItem({ id: "abcdefgh", text: " \n ", anchor: { kind: "text", blocks: [], quote: "q" } }), null, "white space is none");
  assert.deepEqual(readItems(JSON.stringify({ v: 1, items: [{ id: "abcdefgh", text: "", anchor: { kind: "blocks", blocks: ["k3j9x2ab"], quote: "q" } }, { id: "abcdefgj", text: "x", anchor: { kind: "blocks", blocks: ["k3j9x2ab"], quote: "q" } }] })).map((item) => item.id), ["abcdefgj"], "a file's item with no words read as none");
  const clean = cleanItem({ id: "abcdefgh", text: "a\r\nb", anchor: { kind: "text", blocks: ["k3j9x2ab", "NOT-AN-ID"], quote: " q  r ", prefix: "p".repeat(40), suffix: "s" } }, "2026-10-23T10:00:00.000Z");
  assert.deepEqual(clean, { id: "abcdefgh", created: "2026-10-23T10:00:00.000Z", updated: "2026-10-23T10:00:00.000Z", text: "a\nb", anchor: { kind: "text", blocks: ["k3j9x2ab"], quote: "q r", prefix: "p".repeat(32), suffix: "s" }, status: "open" }, "every one says where it stands (W7)");
  assert.deepEqual(readItems("not json"), []);
  assert.deepEqual(readItems(JSON.stringify({ v: 1, items: [clean, clean, { id: 1 }] })).map((item) => item.id), ["abcdefgh"], "each once, what is none left out");
}

// ---------- the Markdown of 复制批注 ----------
{
  const text = annotationsMarkdown({
    title: "组件与报告模板示例",
    path: "D:\\reports\\chart-kit-gallery\\report.html",
    items: [
      { where: ["正文", "页面结构"], blocks: ["k3j9x2ab"], whole: false, quote: "读者可以在右上角切换成全宽", text: "补一句：在工作台里编辑时这个按钮是隐藏的。" },
      { where: [], blocks: ["m2p8q1zc", "n5k2a9bb"], whole: true, quote: "读取原始材料。\n确认口径与分母。", text: "第一行\n第二行" },
      { where: ["状态"], blocks: [], whole: false, quote: "还没有 id 的块", text: "按原文找" },
    ],
  });
  assert.equal(text, [
    "以下是我对这份文档的批注，共 3 条。请逐条按“建议”修改底稿；每条给出它在文档里的位置、块的 data-block-id、批注的原文和批注 id。改好以后，用一条 `gallery notes done <文件> <批注 id>…` 把改好的一起标为已完成。",
    "",
    "- 文档：组件与报告模板示例",
    "- 底稿：D:\\reports\\chart-kit-gallery\\report.html",
    "",
    "## 1. 正文 › 页面结构",
    "",
    "块：`data-block-id=\"k3j9x2ab\"`",
    "",
    "> 读者可以在右上角切换成全宽",
    "",
    "建议：补一句：在工作台里编辑时这个按钮是隐藏的。",
    "",
    "## 2. 正文",
    "",
    "块：`data-block-id=\"m2p8q1zc\"`，`data-block-id=\"n5k2a9bb\"`（整块）",
    "",
    "> 读取原始材料。",
    "> 确认口径与分母。",
    "",
    "建议：第一行",
    "",
    "第二行",
    "",
    "## 3. 状态",
    "",
    "块：（还没有 id，按原文找）",
    "",
    "> 还没有 id 的块",
    "",
    "建议：按原文找",
    "",
  ].join("\n"));
  const english = annotationsMarkdown({ title: "T", path: "/r/report.html", items: [] }, { head: "My {0} annotations.", report: "Report", source: "Source", colon: ": " });
  assert.ok(english.startsWith("My 0 annotations.\n\n- Report: T\n- Source: /r/report.html"), "its words given in the UI's language");
  // One: said as one. Before the first heading: 页首 (not 正文, which a tab or a heading may be named).
  // A suggestion's blank lines make no more paragraphs.
  const one = annotationsMarkdown({ title: "T", path: "/r", items: [{ where: [], top: true, blocks: ["k3j9x2ab"], quote: "开头的话", text: "第一段\n\n\n第二段\n  \n第三段  " }] });
  assert.ok(one.startsWith("以下是我对这份文档的一条批注。"), "one annotation");
  assert.ok(one.includes("## 1. 页首\n"), "before the first heading");
  assert.ok(one.endsWith("建议：第一段\n\n第二段\n\n第三段\n"), "one blank line between its lines, however many it had");
  assert.ok(annotationsMarkdown({ title: "T", path: "/r", items: [{ where: [], blocks: [], quote: "q", text: "x" }] }).includes("\n建议：x\n"), "each with its 建议 line");
  assert.ok(annotationsMarkdown({ title: "T", path: "/r", items: [{ where: [], blocks: [], quote: "q", text: "x" }] }, { headOne: "My annotation." }).startsWith("My annotation.\n"), "its words for one");
  // Those not placed (W7): lost says so instead of its blocks, ambiguous after them.
  const unplacedText = annotationsMarkdown({ title: "T", path: "/r", items: [{ where: [], blocks: ["k3j9x2ab"], quote: "旧的话", text: "x", state: "lost" }, { where: ["小节"], blocks: ["m2p8q1zc"], quote: "同样的话", text: "y", state: "ambiguous", count: 3 }] });
  assert.ok(unplacedText.includes("块：（找不到原来的位置了：这段原文已经改过或删掉，下面是批注时的原文）\n\n> 旧的话\n"), "lost: said, its words as they were");
  assert.ok(unplacedText.includes("块：`data-block-id=\"m2p8q1zc\"`（文档里有 3 处一样的字，分不清是哪一处）\n"), "ambiguous: how many");
  // What the reader added sending one back (W7: again) after its suggestion; what they changed themselves since the last copy
  // (edited, by block) before the notes, the rest counted.
  const sentBack = annotationsMarkdown({ title: "T", path: "/r", items: [{ where: [], blocks: ["k3j9x2ab"], quote: "q", text: "改短", again: "还是太长\n\n第二句" }], edited: [{ block: "m2p8q1zc", before: "旧的字", after: "新的字" }, { block: "", before: "", after: "加的一段" }], editedMore: 3 });
  assert.ok(sentBack.includes("\n建议：改短\n\n上次没改好，我补充：还是太长\n\n第二句\n"), sentBack);
  assert.ok(sentBack.includes("\n## 我已经直接改过的（不用再改，也不要改回去）\n\n- 块 `data-block-id=\"m2p8q1zc\"`：「旧的字」→「新的字」\n- 块 （还没有 id，按原文找）：「」→「加的一段」\n- 还有 3 处，见底稿\n"), sentBack);
  assert.ok(sentBack.indexOf("我已经直接改过的") < sentBack.indexOf("## 1."), "before the notes");
  assert.ok(!annotationsMarkdown({ title: "T", path: "/r", items: [{ where: [], blocks: [], quote: "q", text: "x" }] }).includes("我已经直接改过的"), "none: no such part");
}

// ---------- 待你确认's 对比 and the reader's own edits, block by block (W7) ----------
{
  const doc = (body) => `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>示例</title></head><body><main class="doc-page"><header class="doc-header"><h1 class="doc-title">示例</h1></header>${body}</main></body></html>`;
  const before = doc('<p data-block-id="paraaaaa">第一段的字。</p><ul><li data-block-id="itemaaaa">一项<ul><li data-block-id="itembbbb">子项</li></ul></li></ul><p data-block-id="parbbbbb">第二段。</p><p data-block-id="parcccc1">第三段。</p><p data-block-id="parcccc2">第四段。</p><p data-block-id="parcccc3">第五段。</p><p>没有 id 的一段</p>');
  const after = before.replace("第一段的字。", "第一段改过的字。").replace("<p>没有 id 的一段</p>", "<p>新写的一段</p>");
  const [a, b] = [blockWords(before), blockWords(after)];
  assert.deepEqual(a.map((block) => [block.id, block.within.join(), block.text]), [[null, "", "示例"], ["paraaaaa", "", "第一段的字。"], ["itemaaaa", "", "一项"], ["itembbbb", "itemaaaa", "子项"], ["parbbbbb", "", "第二段。"], ["parcccc1", "", "第三段。"], ["parcccc2", "", "第四段。"], ["parcccc3", "", "第五段。"], [null, "", "没有 id 的一段"]], "each block with words of its own, its id, those it is in");
  assert.deepEqual(blockSteps(a, b).map((step) => step.kind).join(""), ["same", "del", "add", "same", "same", "same", "same", "same", "same", "del", "add"].join(""), "a block of one id changed: taken out, put in; one of none by its words");
  // By its blocks' ids: the blocks around it, one each side (a changed one both its rows), the change side by side.
  const near = noteReview(a, b, { blocks: ["paraaaaa"], quote: "第一段" });
  assert.deepEqual([near.unit, near.near, near.changed, near.rows.map((row) => `${row.kind}:${row.text}`)], ["block", true, 3, ["same:示例", "del:第一段的字。", "add:第一段改过的字。", "same:一项"]]);
  // A note whose blocks did not change: no row a change, the changes elsewhere counted.
  const far = noteReview(a, b, { blocks: ["parcccc1"], quote: "第三段" });
  assert.deepEqual([far.near, far.changed, far.rows.map((row) => row.text)], [false, 3, ["第二段。", "第三段。", "第四段。"]]);
  // In a block's list item: found by the item it is in. By its words where its blocks are none (no id): the first block holding them.
  assert.equal(noteReview(a, b, { blocks: ["itemaaaa"], quote: "子项" }).rows.length > 0, true);
  assert.deepEqual(noteReview(a, b, { blocks: [], quote: "没有 id 的一段" }).rows.map((row) => row.kind), ["same", "del", "add"], "by its words, the window kept whole at its end");
  assert.equal(noteReview(a, b, { blocks: ["nowhere1"], quote: "哪里都没有" }), null, "neither: null (lineReview then)");
  // By the files' lines: where the first words of its quote were.
  const lines = lineReview(before.replace(/<p/g, "\n<p"), after.replace(/<p/g, "\n<p"), { quote: "第一段的字" });
  assert.deepEqual([lines.unit, lines.line, lines.near], ["line", 2, true]);
  assert.equal(lineReview("a\nb", "a\nc", { quote: "不在里面" }).line, null, "no line: the first rows of what changed");
  // The reader's own edits: a block's words changed as the part that changed (a few characters round it), one taken out or added whole.
  const edits = blockEdits(a, b);
  assert.deepEqual(edits, { edited: [{ block: "paraaaaa", before: "第一段的字。", after: "第一段改过的字。" }, { block: "", before: "没有 id 的一段", after: "" }, { block: "", before: "", after: "新写的一段" }], more: 0 });
  const long = (n) => blockWords(doc(Array.from({ length: n }, (_, at) => `<p data-block-id="p${String(at).padStart(7, "0")}">第 ${at} 段</p>`).join("")));
  const many = blockEdits(long(30), blockWords(doc(Array.from({ length: 30 }, (_, at) => `<p data-block-id="p${String(at).padStart(7, "0")}">第 ${at} 段改了</p>`).join(""))));
  assert.deepEqual([many.edited.length, many.more], [20, 10], "twenty at most, the rest counted");
  assert.deepEqual(blockEdits(a, a), { edited: [], more: 0 }, "nothing changed: none");
}

// ---------- the margin ----------
{
  // Three markers on one line: the first at its line, the others below it, 4px apart.
  assert.deepEqual(stackItems([{ ideal: 200, height: 24, marker: true }, { ideal: 200, height: 24, marker: true }, { ideal: 200, height: 24, marker: true }]), [200, 228, 256]);
  // The card shown keeps its line; the marker before it goes up, the one after it down, 8px from a card.
  assert.deepEqual(stackItems([{ ideal: 300, height: 24, marker: true }, { ideal: 300, height: 80, active: true }, { ideal: 310, height: 24, marker: true }]), [268, 300, 388]);
  // Nothing above the page's top room: pushed down instead.
  assert.deepEqual(stackItems([{ ideal: 40, height: 24, marker: true }, { ideal: 60, height: 24, marker: true, active: true }], { top: 52 }), [52, 80]);
  // The format bar where it reaches into the margin is stepped over, on the side nearer the item's line.
  assert.deepEqual(stackItems([{ ideal: 100, height: 40 }], { obstacles: [{ top: 90, bottom: 130 }] }), [138], "below it, nearer");
  assert.deepEqual(stackItems([{ ideal: 100, height: 40 }], { obstacles: [{ top: 120, bottom: 160 }] }), [72], "above it, nearer");
  assert.deepEqual(stackItems([{ ideal: 60, height: 40 }], { top: 52, obstacles: [{ top: 70, bottom: 110 }] }), [118], "above it would pass the top room: below");
  // Nothing past the page's end: pushed up instead (a card near the end never makes the page longer).
  assert.deepEqual(stackItems([{ ideal: 900, height: 24, marker: true }, { ideal: 950, height: 80, active: true }], { bottom: 1000 }), [888, 920]);
  assert.deepEqual(stackItems([{ ideal: 40, height: 24, marker: true }, { ideal: 50, height: 200, active: true }], { top: 52, bottom: 200 }), [52, 84], "the top room wins over the end");
  assert.deepEqual(stackItems([]), []);
  // They ask nothing of the right side's layout (editor/page/margin.mjs): the markers stand in the
  // column's right room (the edge room, 64px; 52 at the least beside the outline in full), the card in
  // the column, so neither the column nor the outline moves for them.
  assert.ok(RAIL.markerAt + RAIL.marker <= 64, "the markers in the column's gutter");
  assert.equal(RAIL.bar, undefined, "a block anchor's bar stands left of its blocks (fills.mjs SIDE_BAR), none right of the column");
  // The one place of a marker and of the button beside a block: right of the column, the middle of the
  // line, kept in the window, and at the column's edge, in it, where the gutter is too narrow.
  assert.equal(markerLeft(1000, 1440), 1010);
  assert.equal(markerLeft(1000, 1030), 1004, "the window's edge first");
  assert.equal(markerLeft(1000, 1000), 976, "at the column's edge at most");
  assert.equal(markerLeft(1000, 1440, 1028), 1028, "past a section's strip");
  assert.equal(markerLeft(1000, 1440, 1011), 1011, "the strip stays clear of the closer marker");
  assert.equal(markerLeft(1000, 1040, 1028), 1014, "the window's edge first");
  assert.equal(markerTop({ top: 100, height: 26 }), 101, "the middle of the line");
  assert.equal(markerTop({ top: 100, height: 400 }), 288, "several blocks: their middle");
  // Cards in the margin (cardTops): by place, each with its first line's middle (19 under its
  // top) level with that of what it is on, pushed down by
  // the one above, 10 between them; the one in front back beside its anchor, only those it would meet
  // making way, each just as far as clears it (the user's 2026-12-17), those after it staying.
  const places = (list, front) => cardTops(list, front).map(({ id, top }) => `${id}:${top}`).join(" ");
  const stack = [{ id: "c", line: 101, height: 50, created: "3" }, { id: "a", line: 101, height: 50, created: "1" }, { id: "b", line: 101, height: 50, created: "2" }, { id: "d", line: 401, height: 50, created: "4" }];
  assert.equal(places(stack), "a:82 b:142 c:202 d:382", "level with each other, the one made first first");
  assert.equal(places(stack, "a"), "a:82 b:142 c:202 d:382", "the first in front is where it was");
  assert.equal(places(stack, "c"), "a:-38 b:22 c:82 d:382", "the last in front: back at its anchor, those before it up, the one after it where it was");
  assert.equal(places(stack, "b"), "a:22 b:82 c:202 d:382", "the middle one in front: the one before it up, the one after it where it was");
  // Some room above: the one before goes up only as far as clears the one moved, not as far as it moved.
  const close = [{ id: "a", line: 99, height: 20, created: "1" }, { id: "b", line: 151, height: 20, created: "2" }, { id: "c", line: 151, height: 20, created: "3" }, { id: "d", line: 319, height: 20, created: "4" }];
  assert.equal(places(close), "a:80 b:132 c:162 d:300", "by default c pushed down by b");
  assert.equal(places(close, "c"), "a:72 b:102 c:132 d:300", "c in front: b up 30, a (8 to spare of 30) up 22, d where it was");
  assert.equal(places(close, null), places(close), "none in front: the default again");
  assert.equal(places([{ id: "a", line: 11, height: 20, created: "1" }, { id: "b", line: 61, height: 20, created: "2" }]), "a:0 b:42", "on the page's first line: at the page's top, never above it");
  assert.equal(places([{ id: "a", line: 101, height: 20, created: "1" }, { id: "b", line: 121, height: 20, created: "2" }, { id: "c", line: 401, height: 20, created: "3" }, { id: "d", line: 401, height: 20, created: "4" }], "d"), "a:82 b:112 c:352 d:382", "only those touching go up: a gap stops them");
  assert.equal(places([{ id: "x", line: 101, height: 20, created: "1" }, { id: "y", line: 101, height: 20, created: "1" }]), "x:82 y:112", "made together: by id");
  assert.deepEqual([CARD.line, CARD.gap, CARD.end], [19, 10, 50]);
  assert.deepEqual([cardTop(119), cardTop(19), cardTop(8)], [100, 0, 0], "a card alone: the same");
  // A card and what stands right of the column: the cards stand where a marker does (the user's
  // 2026-11-12), the button beside a block showing only where no card stands (annotate/ markerSpot);
  // past a section's strip the button ends 52 out; the button stands clear of the bar, the strip and all.
  assert.equal(BAR.reach + RAIL.marker, 52);
  assert.equal(MARGIN.lane, RAIL.markerAt, "a card as near the column as a marker");
  assert.ok(BAR.reach >= BAR.gap + BAR.width, "the pointer finds a section's strip at least across it");
  assert.ok(BAR.reach + RAIL.marker <= 64, "a marker past a section's strip in the column's gutter");
  for (const width of [1635, 1155, 1032, 1009, 1008, 995]) {
    const room = rightRoom(marginLayout({ width, outline: true }));
    assert.ok(RAIL.markerAt + RAIL.marker <= room, `${width}: the markers clear of the outline's guide and its grip (4px left of it), or of its strip`);
    assert.ok(BAR.gap + BAR.width + RAIL.marker <= room, `${width}: and past a section's strip`);
  }
}

// What stands beside another keeps the handle across its width (no 批注 button): the definitions say so,
// a row of columns always, a flowchart's node when a node shares its line.
{
  const column = { getBoundingClientRect: () => ({ top: 0, left: 0, right: 100, width: 100 }) };
  const list = { localName: "ol", classList: { contains: (name) => name === "doc-flow" } };
  const node = (left, top, before = null) => {
    const element = { localName: "li", parentElement: list, previousElementSibling: before, nextElementSibling: null, getBoundingClientRect: () => ({ top, left, right: left + 100, width: 100 }) };
    if (before) before.nextElementSibling = element;
    return element;
  };
  assert.equal(standsBeside("columns", column), true, "a row of columns");
  assert.equal(standsBeside("paragraph", column), false, "a paragraph");
  assert.equal(standsBeside("nothing such", column), false, "what the definitions do not know");
  const first = node(0, 0);
  const second = node(130, 0, first);
  assert.ok(standsBeside("step", first) && standsBeside("step", second), "two nodes on a line, both");
  const third = node(0, 200, second);
  assert.equal(standsBeside("step", third), false, "a node on a line of its own");
}

// ---------- a report's units, as the server reads them ----------
const REPORT = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>示例</title></head><body>
<main class="doc-page" data-doc-id="demo">
  <header class="doc-header"><h1 class="doc-title">示例报告</h1></header>
  <p data-block-id="leadaaaa">开头的概括。</p>
  <section class="doc-sheet-shell" data-doc-sheets="s">
    <div class="doc-sheet-tabs" role="tablist">
      <button class="doc-sheet-tab" type="button" data-sheet-tab="a" aria-controls="sheet-a" data-block-id="tabaaaaa">正文</button>
      <button class="doc-sheet-tab" type="button" data-sheet-tab="b" aria-controls="sheet-b" data-block-id="tabbbbbb">状态</button>
    </div>
    <div id="sheet-a" data-doc-sheet="a" role="tabpanel">
      <h2 data-block-id="headaaaa">页面结构</h2>
      <p data-block-id="paraaaaa">公式 <span class="doc-math-inline">\\(x^2\\)</span> 在 <strong>这里</strong>，读者可以在右上角切换成全宽。</p>
      <h3 data-block-id="headbbbb">小节</h3>
      <ul data-block-id="listaaaa">
        <li data-block-id="itemaaaa">读取原始材料。</li>
        <li data-block-id="itembbbb">确认口径与分母。</li>
      </ul>
      <details class="doc-details" data-block-id="detaaaaa"><summary><span class="doc-details-summary-label">展开看</span></summary><div class="doc-details-content"><p data-block-id="parbbbbb">折叠里的话。</p></div></details>
    </div>
    <div id="sheet-b" data-doc-sheet="b" role="tabpanel" hidden>
      <p data-block-id="parccccc">另一张表里的话。</p>
    </div>
  </section>
</main>
</body></html>
`;
{
  const units = reportUnits(REPORT);
  const byId = Object.fromEntries(units.filter((each) => each.id).map((each) => [each.id, each]));
  assert.equal(byId.paraaaaa.text, String.raw`公式 \(x^2\) 在 这里，读者可以在右上角切换成全宽。`, "a formula as the file writes it (its TeX in its delimiters, so an Agent finds the quote), the tags out");
  assert.deepEqual(byId.paraaaaa.where, ["正文", "页面结构"], "the tab's name, then the headings above it");
  assert.deepEqual(byId.itembbbb.where, ["正文", "页面结构", "小节"]);
  assert.deepEqual(byId.headbbbb.where, ["正文", "页面结构"], "a heading is under the ones before it, not itself");
  assert.deepEqual(byId.parbbbbb.where, ["正文", "页面结构", "小节", "展开看"], "a disclosure's title last");
  assert.equal(byId.parccccc.where[0], "状态", "another tab's panel names its tab");
  assert.equal(units[units.indexOf(byId.itemaaaa)].parent, units.indexOf(byId.listaaaa), "an item's parent is its list");
  assert.ok(units.indexOf(byId.headaaaa) < units.indexOf(byId.itemaaaa) && units.indexOf(byId.itemaaaa) < units.indexOf(byId.itembbbb), "page order (the items too)");
}

// ---------- the page's text of its blocks, for looking through all of them ----------
// An annotation the page shows nowhere is looked for in every block of the page (editor/page/annotate/anchors.mjs locate), by each
// block's text read once a pass (pageText) without where each character is (readText's `places: false`, by runs of characters):
// the same text as with them, white space one space, zero-width characters out, a formula its TeX, what the editor adds aside.
{
  const { window } = new JSDOM(`<main class="doc-page"><header class="doc-header"><h1 class="doc-title" data-ge-unit="0">标题</h1><p class="doc-subtitle" data-ge-unit="1">副标题的一行</p></header>
<p data-ge-unit="2">  甲乙 \u00a0丙\u200b丁\ufeff<strong>戊</strong>\t\n 己<button>不读</button>\u200b </p>
<ul data-ge-unit="3"><li data-ge-unit="4">一项 <em>斜</em> </li><li data-ge-unit="5">  二项\n\n<b>三</b><ul><li data-ge-unit="6">子 项</li></ul></li></ul>
<p data-ge-unit="7"><span class="katex"><span class="katex-mathml"><math><semantics><annotation encoding="application/x-tex">a^2 +  b</annotation></semantics></math></span><span aria-hidden="true">a2+b</span></span> 之后</p>
<p data-ge-unit="8">   </p><p data-ge-unit="9">\u200b\ufeff</p><pre data-ge-unit="10"><code>const a = 1;\n  return a;</code></pre>
<p data-ge-unit="11" data-block-id="b11">  第\u200b一 <em>句</em>\u00a0话\t<br>下一行 </p></main>`);
  const { document } = window;
  const units = [...document.querySelectorAll("[data-ge-unit]")];
  for (const elements of [...units.map((unit) => [unit]), units, units.slice(2, 6)]) {
    const read = readText(elements);
    const bare = readText(elements, { places: false });
    assert.equal(bare.text, read.text, `the same text: ${elements.map((unit) => unit.getAttribute("data-ge-unit")).join()}`);
    assert.equal(bare.at, null, "no places");
    assert.equal(read.at.length, read.text.length);
  }
  assert.equal(readText([units[2]], { places: false }).text, "甲乙 丙丁戊 己");
  assert.equal(readText([units[7]], { places: false }).text, String.raw`\(a^2 + b\) 之后`);
  const was = globalThis.document;
  const wasCss = globalThis.CSS;
  globalThis.document = document;
  // jsdom has no CSS.escape: the ids here need none.
  globalThis.CSS = window.CSS?.escape ? window.CSS : { escape: (value) => String(value) };
  try {
    const page = pageText();
    const listed = page.units();
    assert.deepEqual(listed.map((unit) => unit.getAttribute("data-ge-unit")), ["1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11"], "the page's blocks an annotation may name, the title not, in page order");
    // White space aside, as read (a block of words alone by its text nodes' words, one with what is read otherwise by readText).
    for (const unit of listed) assert.equal(page.flat(unit), squash(readText([unit]).text), `its words: ${unit.getAttribute("data-ge-unit")}`);
    assert.equal(page.flat(units[11]), "第一句话下一行");
    assert.equal(page.units(), listed, "read once");
    assert.equal(page.asked, 2, "how many times the whole page was looked through");
    for (const unit of listed) assert.equal(page.text(unit), readText([unit]).text);
    assert.deepEqual(page.elementsOf(["nosuchid", "b11", "nosuchid"]), [units[11]], "the blocks of the ids the page has");
    units[11].removeAttribute("data-block-id");
    assert.deepEqual(page.elementsOf(["b11"]), [units[11]], "each id looked for once a pass (the page does not change in one)");
    units[11].setAttribute("data-block-id", "b11");
    assert.equal(page.read(units[4]), page.read(units[4]), "a block's places read once");
    assert.equal(page.read(units[4]).text, readText([units[4]]).text);
  } finally {
    globalThis.document = was;
    globalThis.CSS = wasCss;
  }
}

// ---------- the file on the server ----------
{
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "annotations-"));
  const directory = path.join(root, "demo");
  await fs.mkdir(directory, { recursive: true });
  let source = REPORT;
  await fs.writeFile(path.join(directory, "doc.html"), source);
  const where = { titleOf: async () => "示例报告", fileOf: (slug) => path.join(root, slug, "annotations.json"), sourceOf: (slug) => path.join(root, slug, "doc.html") };
  const store = createAnnotations({ ...where, read: async (slug) => (slug === "demo" ? { text: source } : null) });
  const file = () => fs.readFile(path.join(directory, "annotations.json"), "utf8").catch(() => null);
  const note = { id: "note0001", text: "补一句", anchor: { kind: "text", blocks: ["paraaaaa"], quote: "读者可以在右上角切换成全宽", prefix: "，", suffix: "。" } };

  let [status, body] = await store.list("demo");
  assert.equal(status, 200);
  assert.deepEqual(body.items, [], "none yet");
  assert.equal(await file(), null, "and no file");
  [status, body] = await store.change({ slug: "demo", put: note });
  assert.equal(status, 200);
  assert.equal(body.items.length, 1);
  assert.equal(JSON.parse(await file()).v, 1, "written");
  const created = body.items[0].created;
  [, body] = await store.change({ slug: "demo", put: { ...note, text: "补一句：按钮是隐藏的。" } });
  assert.equal(body.items[0].text, "补一句：按钮是隐藏的。", "changed by its id");
  assert.equal(body.items[0].created, created, "made when it was first saved");
  assert.deepEqual(await store.change({ slug: "demo", put: { ...note, text: "" } }), [400, { ok: false, reason: "item" }], "no words: refused");
  assert.equal(JSON.parse(await file()).items[0].text, "补一句：按钮是隐藏的。", "the file as it was");

  // Where the reader's edit took its words (typed into: a quote under ten characters the check would not
  // follow), told by the page before its commit: written as told, only for annotations the file has;
  // the check after the commit finds them as they are.
  const short = { id: "note0003", text: "短的", anchor: { kind: "text", blocks: ["paraaaaa"], quote: "右上角", prefix: "读者可以在", suffix: "切换成全宽" } };
  await store.change({ slug: "demo", put: short });
  [, body] = await store.change({ slug: "demo", anchors: { note0003: { ...short.anchor, quote: "右上方角" }, nothere1: short.anchor } });
  assert.equal(body.items.find((item) => item.id === "note0003").anchor.quote, "右上方角", "the anchor as the page has it");
  assert.ok(!body.items.some((item) => item.id === "nothere1"), "none made of an anchor");
  source = source.replace("右上角", "右上方角"); // the commit
  await store.afterWrite("demo");
  [, body] = await store.list("demo");
  assert.equal(body.items.find((item) => item.id === "note0003")?.anchor.quote, "右上方角", "found after the commit");
  [, body] = await store.change({ slug: "demo", remove: "note0003" });
  source = REPORT;

  // The words deleted (an Agent's write): the check after it keeps the annotation, lost (W7).
  [, body] = await store.change({ slug: "demo", put: { id: "note0002", text: "整块的建议", anchor: { kind: "blocks", blocks: ["listaaaa"], quote: "读取原始材料。" } } });
  const [, copied] = await store.copy("demo");
  assert.equal(copied.title, "示例报告");
  assert.equal(copied.path, path.resolve(root, "demo", "doc.html"));
  assert.deepEqual(copied.items.map((item) => [item.where.join(" › "), item.blocks.join(","), item.whole]), [["正文 › 页面结构", "paraaaaa", false], ["正文 › 页面结构 › 小节", "listaaaa", true]]);
  assert.deepEqual(copied.items.map((item) => item.id), ["note0001", "note0002"], "复制批注: each with its id (for the Agent's gallery notes done)");
  assert.match(annotationsMarkdown(copied), /## 1\. 正文 › 页面结构\n\n块：`data-block-id="paraaaaa"`\n\n批注 id：note0001\n\n> /, "the copy says each one's id under its block");
  assert.ok(copied.items.every((item) => !item.top));
  await store.change({ slug: "demo", put: { id: "note0004", text: "开头", anchor: { kind: "text", blocks: ["leadaaaa"], quote: "开头的概括" } } });
  const [, lead] = await store.copy("demo");
  assert.deepEqual([lead.items[0].where, lead.items[0].top], [[], true], "before the first heading: 页首 (not 正文, a tab's name here)");
  await store.change({ slug: "demo", remove: "note0004" });
  source = source.replace("读者可以在右上角切换成全宽。", "别的话。");
  const unplacedNow = await store.afterWrite("demo");
  assert.deepEqual(unplacedNow, { lost: [{ id: "note0001", text: "补一句：按钮是隐藏的。", quote: "读者可以在右上角切换成全宽", kind: "text" }], ambiguous: [] }, "the check after a write says those not placed (for gallery check)");
  [, body] = await store.list("demo");
  assert.deepEqual(body.items.map((item) => item.id).sort(), ["note0001", "note0002"], "the annotation stays, its words gone");
  assert.equal(body.dropped, undefined, "nothing dropped any more");
  assert.deepEqual(body.states, { note0001: { state: "lost" } }, "the answer says it is lost");
  assert.equal(JSON.parse(await file()).items.find((item) => item.id === "note0001").anchor.quote, "读者可以在右上角切换成全宽", "the file keeps it as it was");
  const [, lostCopy] = await store.copy("demo");
  assert.deepEqual(lostCopy.items.map((item) => [item.quote, item.state ?? null]).slice(0, 1), [["读者可以在右上角切换成全宽", "lost"]], "复制批注 has it, said lost, by its block still there");
  assert.deepEqual(lostCopy.items.map((item) => item.state ?? null), ["lost", null]);
  // Placed again (重新指定位置: the page puts a new anchor, the words the same): found there, lost no more.
  [, body] = await store.change({ slug: "demo", put: { ...note, text: "补一句：按钮是隐藏的。", anchor: { kind: "text", blocks: ["paraaaaa"], quote: "别的话", prefix: "", suffix: "。" } } });
  assert.deepEqual(body.states ?? {}, {}, "placed again");
  assert.equal(body.items.find((item) => item.id === "note0001").text, "补一句：按钮是隐藏的。", "its words unchanged");
  await store.change({ slug: "demo", put: note }); // back on its old words, which the undo brings back
  source = REPORT; // the words back (the undo's commit)
  await store.afterWrite("demo");
  [, body] = await store.list("demo");
  assert.deepEqual(body.states, {}, "its words back: found again");

  // 删除批注, then 撤销.
  [, body] = await store.change({ slug: "demo", clear: true });
  assert.equal(body.items.length, 0);
  assert.equal(body.removed.length, 2, "what was removed, for 撤销");
  assert.equal(await file(), null, "nothing left: no file");
  const removed = body.removed;
  [, body] = await store.change({ slug: "demo", restore: removed });
  assert.deepEqual(body.items.map((item) => item.id).sort(), ["note0001", "note0002"].sort(), "put back as they were");
  // A restore never takes one back to a text older than the file's (typed offline, sent late).
  [, body] = await store.change({ slug: "demo", put: { ...note, text: "新的" } });
  [, body] = await store.change({ slug: "demo", restore: [{ ...note, text: "旧的", updated: "2000-01-01T00:00:00.000Z" }] });
  assert.equal(body.items.find((item) => item.id === "note0001").text, "新的", "the newer text kept");
  [, body] = await store.change({ slug: "demo", restore: [{ ...note, text: "更新的", updated: "2999-01-01T00:00:00.000Z" }] });
  assert.equal(body.items.find((item) => item.id === "note0001").text, "更新的", "a newer one taken");
  [, body] = await store.change({ slug: "demo", remove: "note0002" });
  assert.deepEqual(body.items.map((item) => item.id), ["note0001"]);
  [, body] = await store.change({ slug: "demo", restore: [{ ...note, id: "note0008", text: "有字的" }, { ...note, id: "note0009", text: "" }] });
  assert.deepEqual(body.items.map((item) => item.id), ["note0001", "note0008"], "a restore leaves out one with no words");
  assert.equal((await store.list("missing"))[0], 404);
  assert.equal((await store.change({ slug: "../x", clear: true }))[0], 400);
  await fs.rm(root, { recursive: true, force: true });
}

// ---------- what the file does not hold yet ----------
// Blocks an Agent wrote have no id until a commit names them, words just typed are not in the file
// until a commit writes them, and a commit can be slower than the reader. A new annotation stands as
// it was sent until the file holds what it is about, whatever else is saved or written meanwhile; from
// then on it is judged as any other. One whose commit never comes goes after a while.
{
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "annotations-waiting-"));
  await fs.mkdir(path.join(root, "demo"), { recursive: true });
  const page = (body) => `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>示例</title></head><body><main class="doc-page" data-doc-id="demo"><header class="doc-header"><h1 class="doc-title">示例</h1></header>${body}</main></body></html>`;
  let source = page('<p data-block-id="namedaaa">有名字的第一段。</p><p>还没有名字的第二段。</p><p>还没有名字的第三段。</p><hr>');
  let time = 1_000_000;
  const store = createAnnotations({ fileOf: (slug) => path.join(root, slug, "annotations.json"), sourceOf: (slug) => path.join(root, slug, "doc.html"), read: async () => ({ text: source }), now: () => time });
  const lostOf = (body) => Object.keys(body.states ?? {}).filter((id) => body.states[id].state === "lost").sort();
  const alone = { id: "wait0001", text: "一块", anchor: { kind: "blocks", blocks: ["newaaaaa"], quote: "还没有名字的第二段。" } };
  const both = { id: "wait0002", text: "两块", anchor: { kind: "blocks", blocks: ["namedaaa", "newbbbbb"], quote: "有名字的第一段。\n还没有名字的第三段。" } };
  const across = { id: "wait0003", text: "跨块的字", anchor: { kind: "text", blocks: ["namedaaa", "newaaaaa"], quote: "第一段。\n还没有名字", prefix: "有名字的", suffix: "的第二段" } };
  const rule = { id: "wait0004", text: "分隔线", anchor: { kind: "blocks", blocks: ["newccccc"], quote: "" } };
  const typed = { id: "wait0005", text: "刚打的字", anchor: { kind: "text", blocks: ["namedaaa"], quote: "刚打的字", prefix: "", suffix: "" } };
  const ids = (body) => body.items.map((item) => item.id).sort();
  let body;
  for (const item of [alone, both, across, rule, typed]) [, body] = await store.change({ slug: "demo", put: item });
  assert.deepEqual(ids(body), ["wait0001", "wait0002", "wait0003", "wait0004", "wait0005"], "each saved leaves those before it, what they are about not in the file yet");
  assert.deepEqual(body.items.find((item) => item.id === "wait0002").anchor.blocks, ["namedaaa", "newbbbbb"], "its blocks as sent, one named and one not");
  await store.afterWrite("demo"); // a commit that was under way, naming none of them
  [, body] = await store.list("demo");
  assert.equal(body.items.length, 5, "nor does a write that does not hold them take them");
  assert.deepEqual(lostOf(body), [], "nor are they said lost while waited for");

  // The commit lands: the file names them, the words are in it, and they stand in page order.
  source = page('<p data-block-id="namedaaa">刚打的字有名字的第一段。</p><p data-block-id="newaaaaa">还没有名字的第二段。</p><p data-block-id="newbbbbb">还没有名字的第三段。</p><hr data-block-id="newccccc">');
  await store.afterWrite("demo");
  [, body] = await store.list("demo");
  assert.deepEqual(body.items.find((item) => item.id === "wait0002").anchor.blocks, ["namedaaa", "newbbbbb"], "both blocks, the file naming them");
  assert.equal(body.items.find((item) => item.id === "wait0002").anchor.quote, "刚打的字有名字的第一段。\n还没有名字的第三段。", "its text as the file has it now");
  assert.deepEqual(body.items.at(-1).id, "wait0004", "in page order");

  // From then on it is judged as any other: what is gone of it, lost (kept: W7).
  source = page('<p data-block-id="namedaaa">别的话。</p><p data-block-id="newbbbbb">还没有名字的第三段。</p>');
  await store.afterWrite("demo");
  [, body] = await store.list("demo");
  assert.deepEqual(ids(body), ["wait0001", "wait0002", "wait0003", "wait0004", "wait0005"], "none deleted");
  assert.deepEqual(lostOf(body), ["wait0001", "wait0003", "wait0004", "wait0005"], "those whose block and words are gone, lost");
  for (const id of ["wait0001", "wait0003", "wait0004", "wait0005"]) await store.change({ slug: "demo", remove: id });

  // A commit that never comes (the page closed first): what never was in the file is waited for a while, then lost.
  await store.change({ slug: "demo", put: alone });
  time += 5 * 60 * 1000;
  await store.afterWrite("demo");
  [, body] = await store.list("demo");
  assert.deepEqual([ids(body).includes("wait0001"), lostOf(body).includes("wait0001")], [true, false], "five minutes on, still waited for");
  time += 6 * 60 * 1000;
  await store.afterWrite("demo");
  [, body] = await store.list("demo");
  assert.deepEqual([ids(body).includes("wait0001"), lostOf(body).includes("wait0001")], [true, true], "past that: lost, never deleted");
  await store.change({ slug: "demo", remove: "wait0001" });

  // What waited in the browser comes the same way, its commit possibly still behind it.
  await store.change({ slug: "demo", restore: [alone] });
  await store.afterWrite("demo");
  assert.ok(ids((await store.list("demo"))[1]).includes("wait0001"), "a restored one is waited for too");
  await store.change({ slug: "demo", remove: "wait0001" });

  // An annotation the file has and the reader goes on writing is kept for that save alone.
  source = page('<p data-block-id="namedaaa">有名字的第一段。</p>');
  const words = { id: "wait0006", text: "一", anchor: { kind: "text", blocks: ["namedaaa"], quote: "有名字的第一段", prefix: "", suffix: "。" } }; // as the file has it (its anchor another: placed again, waited for)
  await store.change({ slug: "demo", put: words });
  source = page('<p data-block-id="namedaaa">别的话。</p>');
  await store.change({ slug: "demo", put: { ...words, text: "一二" } });
  await store.afterWrite("demo");
  [, body] = await store.list("demo");
  assert.deepEqual([ids(body).includes("wait0006"), lostOf(body).includes("wait0006"), body.items.find((item) => item.id === "wait0006").text], [true, true, "一二"], "its words gone: the next check says it is lost, its text as written");
  await fs.rm(root, { recursive: true, force: true });
}

// ---------- those the check could not place, said to the Agent (W7) ----------
// gallery check and gallery export say a document's 批注 whose words are gone (lost) or in several places alike (ambiguous),
// those not done, at each command while they stay so: the server's check after its write (afterWrite: unplaced), else worked
// out here from the files (unplacedIn), in unplacedLines.
{
  const page = (body) => `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>示例</title></head><body><main class="doc-page"><header class="doc-header"><h1 class="doc-title">示例</h1></header>${body}</main></body></html>`;
  const note = (id, quote, extra = {}) => ({ id, created: "2026-12-14T00:00:00.000Z", updated: "2026-12-14T00:00:00.000Z", text: `建议 ${id}`, anchor: { kind: "text", blocks: ["paraaaaa"], quote, prefix: "", suffix: "" }, ...extra });
  const notes = JSON.stringify({ v: 1, items: [note("lostaaaa", "原来的那句话"), note("twiceaaa", "同样的话"), note("foundaaa", "还在的话"), note("doneaaaa", "另一句没了的话", { done: true }), note("revwaaaa", "Agent 改掉的话", { status: "review", reviewAt: "2026-12-14T01:00:00.000Z" })] });
  const view = page('<p data-block-id="paraaaaa">同样的话，同样的话，还在的话。</p>');
  assert.deepEqual(unplacedIn(notes, view), {
    lost: [{ id: "lostaaaa", text: "建议 lostaaaa", quote: "原来的那句话", kind: "text" }],
    ambiguous: [{ id: "twiceaaa", text: "建议 twiceaaa", quote: "同样的话", kind: "text", count: 2 }],
  }, "lost and ambiguous, the open ones alone (W7: one resolved, one an Agent said it acted on, left out)");
  assert.deepEqual(unplacedIn(null, view), { lost: [], ambiguous: [] }, "no notes: none");
  assert.deepEqual(unplaced([note("aaaaaaaa", "x")], new Map()), { lost: [], ambiguous: [] });
  const file = path.join(os.tmpdir(), "demo", "annotations.json");
  const lines = unplacedLines(file, unplacedIn(notes, view));
  assert.deepEqual(lines, [
    `annotations ${path.resolve(file)}: 1 批注 (annotation) no longer finds where it was (its words rewritten or deleted): Gallery keeps it, for the reader to place again or delete in Gallery:`,
    '  lostaaaa "建议 lostaaaa" on "原来的那句话"',
    `annotations ${path.resolve(file)}: 1 批注 (annotation) finds its words in several places alike and cannot tell which: the reader picks one in Gallery:`,
    '  twiceaaa "建议 twiceaaa" on "同样的话" (2 places)',
    "  they are the reader's: say in your hand-off which your edit carried out (gallery notes done <file> <id>… marks them); never delete them or write them back",
  ]);
  assert.match(unplacedLines(file, { lost: [{ id: "a", text: "x", quote: "q", kind: "blocks" }, { id: "b", text: "y", quote: "r", kind: "text" }] })[0], /: 2 批注 \(annotations\) no longer find where they were \(their words rewritten or deleted\): Gallery keeps them,/);
  assert.equal(unplacedLines(file, { lost: [{ id: "a", text: "x", quote: "q", kind: "blocks" }] })[1], '  a "x" on the blocks "q"');
  assert.deepEqual(unplacedLines(file, { lost: [], ambiguous: [] }), [], "none: nothing");
  assert.deepEqual(unplacedLines(file), []);
  // Where they stand (W7), one line while any is open (one of before in review, 待你确认, counted 已完成 since 2026-12-16).
  assert.deepEqual(standingLines("demo.html", notes), [`annotations ${path.resolve("demo.html")}: 3 open (gallery notes <file> lists them; gallery notes done <file> <id>… marks those you acted on), 2 completed`]);
  assert.deepEqual(standingLines("demo.html", JSON.stringify({ v: 1, items: [note("revwaaaa", "x", { status: "review" })] })), [], "only one of before in review: nothing (已完成)");
  assert.deepEqual(standingLines("demo.html", JSON.stringify({ v: 1, items: [note("doneaaaa", "x", { done: true })] })), [], "only resolved ones: nothing");
  assert.deepEqual(standingLines("demo.html", null), []);
}

// ---------- what the check deleted before W7, said to the Agent ----------
// Before W7 the edit service kept each deletion in its state directory (dropped-annotations.mjs; none is kept now, those
// from before still said once);
// gallery check and gallery export take them and say them once: each annotation its id, its text and
// the words it was on, but one back in annotations.json since (an undo brought its words back); the
// dev server's log says them as they happen (droppedLines without a time).
{
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "annotations-dropped-"));
  const folderOfDocs = path.join(root, "docs");
  const stateDirectory = path.join(root, ".edit-state");
  await fs.mkdir(path.join(folderOfDocs, "demo"), { recursive: true });
  const file = path.join(folderOfDocs, "demo", "annotations.json");
  const item = (id, text, quote, kind = "text") => ({ id, text, anchor: { kind, blocks: ["paraaaaa"], quote, prefix: "", suffix: "" } });
  const gone = [item("lob25hue", "这里补一句：编辑时这个按钮是隐藏的", "按钮在右上角"), item("sfahd3m1", "整段改短一点", "第一段\n第二段", "blocks")].map(droppedOf);
  const time = "2026-10-25T09:05:00.000Z";
  await keepDropped({ stateDirectory, slug: "demo", time, items: gone });
  await keepDropped({ stateDirectory, slug: "demo", time, items: [droppedOf(item("backback", "回来的", "撤销带回来的字"))] });
  // One put back since (an undo): in the file again, so not said.
  await fs.writeFile(file, JSON.stringify({ v: 1, items: [{ ...item("backback", "回来的", "撤销带回来的字"), created: time, updated: time }] }));
  const entries = await takeDropped({ stateDirectory, notes: file, slug: "demo" });
  assert.deepEqual(entries, [{ time, items: gone }], "the deletion kept, the one back left out");
  const at = new Date(time);
  const clock = `${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}`;
  const lines = droppedReportLines(file, entries, { today: at });
  assert.deepEqual(lines.slice(1), [
    '  lob25hue "这里补一句：编辑时这个按钮是隐藏的" on "按钮在右上角"',
    '  sfahd3m1 "整段改短一点" on the blocks "第一段 第二段"',
    "  they were the reader's: say in your hand-off which your edit carried out and which you left, and never write them back",
  ]);
  assert.equal(lines[0].split(" ")[1], `${file}:`, "the file as the system writes its path");
  assert.match(lines[0], new RegExp(`^annotations \\S*demo[\\\\/]annotations\\.json: at ${clock}, Gallery deleted 2 批注 \\(annotations\\) whose words are gone from the document \\(rewritten or deleted\\):$`));
  assert.deepEqual(await takeDropped({ stateDirectory, notes: file, slug: "demo" }), [], "said once: taken away");
  assert.deepEqual(droppedReportLines(file, []), [], "none: nothing");
  assert.match(droppedLines(file, { items: gone.slice(0, 1) })[0], /: Gallery deleted 1 批注 \(annotation\) whose words are gone/, "the log's: no time");
  await fs.rm(root, { recursive: true, force: true });
}

// ---------- 复制批注's reader's edits and 待你确认's 对比 against a document's real history (W7b's review) ----------
// The edit engine's history (history.mjs: thinned to the last KEEP_ALL and the last of each hour) and its HTML format's view, as
// service.mjs gives them to createAnnotations. #0: an Agent's document with no block ids, the note's first save having the next
// commit write the id alone: no edit of the reader's said. #1: history thinned between (an Agent's version gone): the edits
// said unsure, never the Agent's told as the reader's, never none. #2: the note's version thinned away: the 对比 from the last
// kept by when it was made, never "no version kept". #3: who wrote between: the reader's own rows said so, an Agent that wrote
// nothing said so.
{
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "annotations-history-"));
  const format = htmlFormat();
  const view = (source) => format.view(source).text;
  const page = (body) => `<!doctype html>\n<html lang="zh-CN">\n<head>\n<meta charset="utf-8">\n<title>示例</title>\n</head>\n<body>\n<main class="doc-page">\n<header class="doc-header"><h1 class="doc-title">示例</h1></header>\n${body}\n</main>\n</body>\n</html>\n`;
  let worlds = 0;
  const world = async (initial, start = "2026-12-14T10:00:00.000Z") => {
    const dir = path.join(root, `doc${worlds++}`);
    await fs.mkdir(dir, { recursive: true });
    const docFile = path.join(dir, "demo.html");
    const notesFile = path.join(dir, "annotations.json");
    const historyDir = path.join(dir, "history");
    await fs.writeFile(docFile, initial);
    let clock = Date.parse(start);
    const history = {
      keep: (slug, source) => keepVersionIn(historyDir, source, { kind: "write" }, { now: clock }),
      list: () => listVersionsIn(historyDir),
      read: (slug, id) => readVersionIn(historyDir, id),
      view: (slug, source) => view(source),
    };
    const annotations = createAnnotations({
      sourceOf: () => docFile, fileOf: () => notesFile, now: () => clock, history,
      read: async (slug) => (slug === "demo" ? { source: await fs.readFile(docFile, "utf8"), text: view(await fs.readFile(docFile, "utf8")) } : null),
    });
    return {
      annotations, notesFile,
      now: () => clock,
      tick: (ms) => { clock += ms; },
      at: (iso) => { clock = Date.parse(iso); },
      // Someone writes the file, kept as the service keeps it: a commit of the reader's (by reader), else another's write (agent).
      async write(text, by = null) {
        await fs.writeFile(docFile, text);
        await keepVersionIn(historyDir, text, by ? { by, kind: "commit" } : { kind: "write" }, { now: clock });
      },
      file: () => fs.readFile(docFile, "utf8"),
      notes: async () => JSON.parse(await fs.readFile(notesFile, "utf8")),
      put: (data) => fs.writeFile(notesFile, `${JSON.stringify(data, null, 2)}\n`),
      versions: () => listVersionsIn(historyDir),
    };
  };
  const textNote = (id, block, quote, now, extra = {}) => ({ id, created: now, updated: now, text: `建议 ${id}`, anchor: { kind: "text", blocks: [block], quote, prefix: "", suffix: "" }, status: "open", ...extra });

  // #0 An Agent's document with no ids; the note's first save, its commit writing that block's id alone (the HTML format's put of
  // the view with the id added, as a commit does): nothing of the reader's to say. The reader then changing a block that had none
  // (written with its id): one change of that block, by its id, the words that changed.
  {
    const V0 = page("<p>第一段的字。</p>\n<p>第二段，读者批注这里。</p>\n<p>第三段。</p>");
    const w = await world(V0);
    await w.write(V0);
    const shown = format.view(V0);
    const named = format.put(V0, shown, shown.text.replace(/<p([^>]*)>第二段/, '<p$1 data-block-id="parbbbbb">第二段')).file;
    assert.equal(named, V0.replace("<p>第二段", '<p data-block-id="parbbbbb">第二段'), "the commit writes the id alone");
    w.tick(2000);
    await w.write(named, "reader");
    await w.put({ v: 1, items: [textNote("note0001", "parbbbbb", "读者批注这里", "2026-12-14T10:00:01.000Z")] });
    w.tick(1000);
    const [status, copy] = await w.annotations.copy("demo");
    assert.deepEqual([status, copy.edited, copy.editedUnsure], [200, undefined, undefined], `an id written alone is no edit of the reader's: ${JSON.stringify(copy.edited)}`);
    assert.ok(!annotationsMarkdown(copy).includes("我已经直接改过的"), "nothing said before the notes");
    const now = view(await w.file());
    const edited = format.put(await w.file(), format.view(await w.file()), now.replace(/<p([^>]*)>第三段。/, '<p$1 data-block-id="parcccc1">第三段，读者加了半句。')).file;
    w.tick(2000);
    await w.write(edited, "reader");
    w.tick(1000);
    assert.deepEqual((await w.annotations.copy("demo"))[1].edited, [{ block: "parcccc1", before: "第三段。", after: "第三段，读者加了半句。" }], "a block given its id as the reader changed it: that block's change");
    // The same, pure: ids given on one side alone are the same blocks; one dropped by an Agent the same.
    const plain = blockWords(page("<p>甲。</p><p>乙。</p>"));
    const withIds = blockWords(page('<p data-block-id="paraaaaa">甲。</p><p data-block-id="parbbbbb">乙。</p>'));
    assert.deepEqual([blockEdits(plain, withIds), blockEdits(withIds, plain)], [{ edited: [], more: 0 }, { edited: [], more: 0 }]);
    assert.deepEqual(blockSteps(plain, withIds).map((step) => step.kind), ["same", "same", "same"]);
    assert.equal(noteReview(plain, withIds, { blocks: ["parbbbbb"], quote: "乙" }).changed, 0, "nothing changed: none counted");
    const changedOne = noteReview(plain, blockWords(page('<p>甲。</p><p data-block-id="parbbbbb">乙，改了。</p>')), { blocks: ["parbbbbb"], quote: "乙" });
    assert.deepEqual([changedOne.changed, changedOne.rows.map((row) => row.kind)], [1, ["same", "del", "add"]], "a block changed as it was given its id: one block changed");
  }

  // #1 Where the reader's edits start (editsFrom), pure: the copy's version, an Agent's write after it, never past `whole`.
  {
    const v = (version, time, by) => ({ version: version.padEnd(16, "0"), time: `2026-12-14T${time}:00.000Z`, by });
    const list = [v("a", "10:00", null), v("b", "10:01", "reader"), v("c", "10:02", "reader"), v("d", "10:03", "agent"), v("e", "10:04", "reader")];
    assert.deepEqual(editsFrom(list), { from: 3 }, "never copied: from the last write of another's");
    assert.deepEqual(editsFrom(list.slice(0, 3), { copied: "2026-12-14T10:01:30.000Z", copiedVersion: "b".padEnd(16, "0") }), { from: 1 }, "from the version the copy was of");
    assert.deepEqual(editsFrom(list.slice(0, 3), { copied: "2026-12-14T10:01:30.000Z" }), { from: 1 }, "a copy that kept no version: the last kept by then");
    assert.deepEqual(editsFrom([...list, v("b", "10:05", "reader")], { copied: "2026-12-14T10:01:30.000Z", copiedVersion: "b".padEnd(16, "0") }), { from: 3 }, "the copy's words again after an Agent's write: not where it starts");
    assert.deepEqual(editsFrom(list.slice(1, 3), { copied: "2026-12-14T10:00:30.000Z", copiedVersion: "a".padEnd(16, "0"), whole: 1 }), { unsure: true }, "reaching what history may have thinned away: unsure");
    assert.deepEqual(editsFrom(list.slice(1, 3), { copied: "2026-12-14T10:00:30.000Z", copiedVersion: "a".padEnd(16, "0") }), { from: -1 }, "nothing thinned, none before: nothing");
  }

  // #1 The same against the real history, thinned: (a) an Agent's write between, gone; (b) the copy's version gone in one hour.
  for (const [label, copyAt, agentAt] of [["across hours", "2026-12-14T10:59:00.000Z", "2026-12-14T11:01:00.000Z"], ["in one hour", "2026-12-14T10:10:00.000Z", "2026-12-14T10:11:00.000Z"]]) {
    const doc = (p2, p3) => page(`<p data-block-id="paraaaaa">第一段。</p>\n<p data-block-id="parbbbbb">${p2}</p>\n<p data-block-id="parcccc1">${p3}</p>`);
    const w = await world(doc("第二段原文。", "第三段 v0"));
    await w.write(await w.file());
    w.tick(60_000);
    await w.write(doc("第二段原文。", "第三段 v0（读者改过）"), "reader");
    await w.put({ v: 1, items: [textNote("note0001", "paraaaaa", "第一段", "2026-12-14T10:00:30.000Z")] });
    w.at(copyAt);
    assert.equal((await w.annotations.copy("demo"))[1].edited.length, 1, `${label}: the first copy says the reader's edit`);
    assert.match((await w.notes()).copiedVersion, /^[a-f0-9]{16}$/, "the version it was of kept beside when");
    w.at(agentAt);
    await w.write(doc("第二段：Agent 按批注改写的新句子。", "第三段 v0（读者改过）"));
    // A few saves of the reader's: the Agent's version still kept, only the reader's said.
    for (let i = 1; i <= 3; i++) {
      w.tick(20_000);
      await w.write(doc("第二段：Agent 按批注改写的新句子。", `第三段 v${i}`), "reader");
    }
    w.tick(1000);
    const [, early] = await w.annotations.copy("demo");
    assert.deepEqual([early.edited.map((edit) => edit.block), early.editedUnsure], [["parcccc1"], undefined], `${label}: the reader's alone`);
    // The Agent writes again; then the reader saves past what history keeps of the stretch.
    w.tick(20_000);
    await w.write(doc("第二段：Agent 又改了一次。", "第三段 v3"));
    for (let i = 4; i <= 34; i++) {
      w.tick(20_000);
      await w.write(doc("第二段：Agent 又改了一次。", `第三段 v${i}`), "reader");
    }
    assert.ok(!(await w.versions()).some((version) => version.by === "agent"), `${label}: the Agent's version thinned away`);
    w.tick(5000);
    const [, late] = await w.annotations.copy("demo");
    assert.deepEqual([late.edited, late.editedUnsure], [undefined, true], `${label}: unsure, the Agent's never told as the reader's, nor nothing said: ${JSON.stringify(late.edited)}`);
    const said = annotationsMarkdown(late);
    assert.ok(said.includes("## 我已经直接改过的（不用再改，也不要改回去）\n\n我在 Gallery 里直接改过一些字，但这段时间的历史版本没有留全") && !said.includes("Agent 又改了一次"), said);
    // Copied again with nothing new: nothing (the copy's own version is the start).
    w.tick(5000);
    const [, again] = await w.annotations.copy("demo");
    assert.deepEqual([again.edited, again.editedUnsure], [undefined, undefined], `${label}: copied again, nothing new`);
  }

  // #2 The note's version thinned away by the reader's own saves before the Agent's done: the 对比 from the last kept by when it
  // was made (the first kept here), never "no version kept". When it was made is the store's clock (`now`), the one history keeps
  // versions by, never the real one: run with the test's clock set apart from the real one (the day it was written, a day
  // before and after the real time, a year before and after; each on the hour, so history thins the same hours). Made by the
  // real clock before (2026-12-14), it passed only while the real time was before the test's and failed from that day's 10:05 on.
  const hour = 3_600_000;
  const real = Math.floor(Date.now() / hour) * hour;
  for (const start of ["2026-12-14T10:00:00.000Z", real - 24 * hour, real + 24 * hour, real - 365 * 24 * hour, real + 365 * 24 * hour].map((at) => new Date(at).toISOString())) {
    const doc = (p1, p3) => page(`<p data-block-id="paraaaaa">${p1}</p>\n<p data-block-id="parbbbbb">第二段。</p>\n<p data-block-id="parcccc1">${p3}</p>`);
    const w = await world(doc("第一段原来很长很长的句子。", "第三段 v0"), start);
    await w.write(await w.file());
    w.tick(5 * 60_000);
    const madeAt = new Date(w.now()).toISOString();
    await w.annotations.change({ slug: "demo", put: { id: "note0001", text: "这句改短", anchor: { kind: "text", blocks: ["paraaaaa"], quote: "原来很长很长的句子", prefix: "第一段", suffix: "。" } } });
    const [note] = (await w.notes()).items;
    assert.deepEqual([note.created, note.updated], [madeAt, madeAt], `${start}: made by the store's clock, not the real one`);
    const made = note.version;
    for (let i = 1; i <= 31; i++) {
      w.tick(20_000);
      await w.write(doc("第一段原来很长很长的句子。", `第三段 v${i}`), "reader");
    }
    w.tick(60_000);
    await w.write(doc("第一段改短了。", "第三段 v31"));
    await w.annotations.change({ slug: "demo", done: ["note0001"] });
    assert.ok(!(await w.versions()).some((version) => version.version === made), `${start}: the note's version thinned away`);
    const [, shown] = await w.annotations.review("demo", "note0001");
    assert.deepEqual(shown.rows?.filter((row) => row.kind !== "same").map((row) => `${row.kind}:${row.text}`), ["del:第一段原来很长很长的句子。", "add:第一段改短了。"], `${start}: ${JSON.stringify(shown)}`);
    assert.equal(shown.rows.some((row) => row.mine), false, "who wrote between not known (thinned): nothing said the reader's");
  }

  // #3 Who wrote between the note's version and the one the Agent said it acted on at: the reader's own rows `mine`; an Agent that
  // wrote nothing said so (agentWrote false).
  {
    const doc = (p1, p2) => page(`<p data-block-id="paraaaaa">${p1}</p>\n<p data-block-id="parbbbbb">${p2}</p>\n<p data-block-id="parcccc1">第三段。</p>`);
    const w = await world(doc("第一段原来很长很长的句子。", "第二段。"));
    await w.write(await w.file());
    w.tick(1000);
    await w.annotations.change({ slug: "demo", put: { id: "note0001", text: "这句改短", anchor: { kind: "text", blocks: ["paraaaaa"], quote: "原来很长很长的句子", prefix: "第一段", suffix: "。" } } });
    w.tick(5000);
    await w.write(doc("第一段原来很长的句子。", "第二段。"), "reader");
    w.tick(60_000);
    await w.annotations.change({ slug: "demo", done: ["note0001"] });
    let [, shown] = await w.annotations.review("demo", "note0001");
    assert.deepEqual([shown.agentWrote, shown.near, shown.rows.filter((row) => row.kind !== "same").map((row) => [row.kind, row.mine === true])], [false, true, [["del", true], ["add", true]]], `no Agent's write between: said so, the reader's own rows theirs: ${JSON.stringify(shown)}`);
    // The reader changes the next block, the Agent then rewrites the note's own: that one the Agent's, the reader's beside it theirs.
    await w.annotations.change({ slug: "demo", reopen: ["note0001"] });
    await w.annotations.change({ slug: "demo", put: { id: "note0001", text: "这句再改短", anchor: { kind: "text", blocks: ["paraaaaa"], quote: "原来很长的句子", prefix: "第一段", suffix: "。" } } });
    w.tick(5000);
    await w.write(doc("第一段原来很长的句子。", "第二段，读者加了半句。"), "reader");
    w.tick(60_000);
    await w.write(doc("第一段短了。", "第二段，读者加了半句。"));
    await w.annotations.change({ slug: "demo", done: ["note0001"] });
    [, shown] = await w.annotations.review("demo", "note0001");
    assert.equal(shown.agentWrote, undefined);
    assert.deepEqual(shown.rows.filter((row) => row.kind !== "same").map((row) => `${row.kind}:${row.text}:${row.mine === true}`), ["del:第一段原来很长的句子。:false", "add:第一段短了。:false", "del:第二段。:true", "add:第二段，读者加了半句。:true"], JSON.stringify(shown.rows));
    // Only the Agent's between: nothing said the reader's.
    const withIdsOf = (one, two) => blockWords(page(`<p data-block-id="paraaaaa">${one}</p><p data-block-id="parbbbbb">${two}</p>`));
    const pure = noteReview(withIdsOf("甲。", "乙。"), withIdsOf("甲，改了。", "乙。"), { blocks: ["paraaaaa"], quote: "甲" }, { agent: touchedBy([blockSteps(withIdsOf("甲。", "乙。"), withIdsOf("甲，改了。", "乙。"))]) });
    assert.equal(pure.rows.some((row) => row.mine), false);
  }
  await fs.rm(root, { recursive: true, force: true });
}

console.log("Checked 批注: quotes found again (as they are, only as they are, by context, half kept in order, split across a block and the next; several places alike told apart by the hint, else ambiguous, never the first), the check keeping what lost its words or blocks (lost) or finds them in several places (ambiguous) and following a partial edit, page order, ids not given yet, a new annotation the file does not hold yet standing as it was sent, the anchors the page tells (sameWords, cleanAnchor), the Markdown of 复制批注 (one, 页首, blank lines), the markers' stacking and their room beside the outline (they ask nothing of the layout), a document's units and places, and the file (put, remove, clear, restore, the page's anchors before a commit, checked after a write), those not placed said to the Agent (unplaced, unplacedIn, unplacedLines: the open ones), where they stand (standingLines), 待你确认's 对比 and the reader's own edits block by block (blockWords, noteReview, lineReview, blockEdits), what the reader added and changed in the copy, those against a real history (an id written alone no edit, a thinned stretch said unsure, a thinned note version compared from the last kept by then, the reader's own rows in 对比 and an Agent that wrote nothing said so), and what a check deleted before W7 said once to the Agent (those back since left out).");
