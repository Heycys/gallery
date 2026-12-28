import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { JSDOM } from "jsdom";
import { newFolderId } from "../../src/core/ids.mjs";
import { lineOf, lineStarts, sourcePlaces } from "../../src/formats/web-html/notes.mjs";
import { placesInWorker, stopPool } from "../../src/formats/web-html/parse-pool.mjs";
import { frameScript } from "../../src/server/content-source.mjs";
import { frameInplace } from "../../src/server/web-inplace-frame.mjs";
import { frameNotes } from "../../src/server/web-notes-frame.mjs";
import { createDocumentLifecycle } from "../../src/server/document-lifecycle.mjs";
import { createDocumentStates } from "../../src/server/document-states.mjs";
import { sharedFileRegistry } from "../../src/server/file-registry.mjs";
import { createFolderRuntime } from "../../src/server/folder-runtime.mjs";
import { createWebNotes } from "../../src/server/web-notes.mjs";
import { CONTEXT, QUOTE_MOST, asideOf, cleanItem, itemsText } from "../../src/shared/annotations.mjs";
import { WEB_NOTE_LIMITS, cleanCandidates, cleanHit, cleanPlaces, cleanRects, cleanSelect, cleanWebItem, createRate, readWebItems, webExcerpt, webGlyphs, webItemsText, webMatch, webNotesMarkdown, sourceState } from "../../src/shared/web-notes.mjs";
import { RUN_BOUNDS, webRun } from "../../src/shared/web-run.mjs";

// JSDOM has no private MessagePort or browser editing APIs. Capture its gesture stream separately.
// The browser scenarios exercise the real, authenticated channel and reject forged window messages.
function runNotes(window, origin, gestures) {
  window.recordGesture = (data) => gestures.push(data);
  window.eval(frameScript(origin).replace(frameInplace(), "var inplace = { gesture: window.recordGesture };"));
}

// The host's messages are taken only from a trusted event (hi-inplace, 6.2 item 8 of its plan): a test's own MessageEvent
// dispatched trusted, as the browser's postMessage fires its own (jsdom's event and window behind their wrappers: a wrapper's
// dispatchEvent makes any event untrusted).
const jsdomIdl = createRequire(import.meta.url)("jsdom/lib/generated/idl/utils.js");
const dispatchTrusted = (target, event) => {
  const impl = jsdomIdl.implForWrapper(event);
  impl.isTrusted = true;
  return jsdomIdl.tryImplForWrapper(target)._dispatch(impl);
};

// 批注 of a plain page (MF-12; docs/folders.md "Notes on a plain page"): the anchors (webGlyphs, webMatch: a quote found as it is
// with white space aside, of several the one whose context agrees, none where its context says it is gone), where they are in the
// file (src/formats/web-html/notes.mjs sourcePlaces: a static text's line, a script's words none), every message of the frame's
// checked one bad field at a time (cleanSelect, cleanPlaces, cleanHit, cleanRects) and the rate, the frame's own part in a JSDOM
// page (select, find -> places, hit; nothing of a note's text sent to it), the server's store (src/server/web-notes.mjs: made,
// changed, done, removed, restored, read again where the file moved on), the folder runtime's route (the token, a plain page's
// own store beside a Gallery document's), the notes following the file id through a rename, a move, the bin and back, and
// gallery notes <a plain page> with no server. The browser's side: tests/browser/scenarios/folder-web.mjs (folderWebNote*).

const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "gallery-web-notes-"));
const write = async (file, text) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, text);
};

try {
  // ---------- the anchors ----------
  {
    const glyphs = webGlyphs("第一段 有些字\n 接着写。重复的字A。重复的字B。");
    const found = webMatch(glyphs, "有些字 接着", "第一段", "写");
    assert.deepEqual(found, { start: 4, end: 11 }, "white space aside: found as it is, its places in the text");
    const second = webMatch(glyphs, "重复的字", "。", "B");
    assert.equal("第一段 有些字\n 接着写。重复的字A。重复的字B。".slice(second.start, second.end), "重复的字", "of two, the one whose context agrees");
    assert.equal(second.start, 19, "the second, by its suffix");
    assert.equal(webMatch(glyphs, "重复的字", "完全", "不同"), null, "of two, none whose context agrees at all: gone, not moved");
    assert.equal(webMatch(glyphs, "有些字改了", "第一段", ""), null, "an edited excerpt is not found");
    assert.equal(webMatch(webGlyphs("另一处的有些字"), "有些字", "第一段", "接着"), null, "a short quote whose context agrees nowhere: gone");
    assert.ok(webMatch(webGlyphs("这是一段相当长的、只出现一次的原文。"), "这是一段相当长的、只出现一次的原文", "完全", "不同"), "a long quote found once: found, its context changed");
    assert.equal(webMatch(glyphs, "   ", "", ""), null, "no words: none");
    assert.deepEqual(webExcerpt("前面的字。选中的字。后面的字", 5, 9), { quote: "选中的字", prefix: "前面的字。", suffix: "。后面的字" });
    const long = webExcerpt(`${"甲".repeat(100)}乙${"丙".repeat(100)}`, 100, 101);
    assert.deepEqual([long.prefix.length, long.suffix.length], [CONTEXT, CONTEXT], "the context cut to CONTEXT each side");
  }

  // ---------- where they are in the file ----------
  {
    const page = "<!doctype html>\r\n<html><body>\r\n<h1>标题 &amp; 说明</h1>\r\n<p>第一段 有些字\r\n 接着写</p><script>document.body.append(\"动态的字\")</script>\n<p>重复 的字</p><p>重复 的字 第二</p><template>模板里的字</template></body></html>";
    const { places } = sourcePlaces(page, [
      { quote: "有些字 接着", prefix: "", suffix: "" },
      { quote: "& 说明", prefix: "标题", suffix: "" },
      { quote: "动态的字", prefix: "", suffix: "" },
      { quote: "重复的字", prefix: "", suffix: "第二" },
      { quote: "模板里的字", prefix: "", suffix: "" },
    ]);
    assert.deepEqual(places[0], { line: 4, column: 8, offset: page.indexOf("有些字") }, "a static text: its line and column (CRLF one break), its offset");
    assert.equal(places[1].offset, page.indexOf("&amp;"), "a character reference: where the source writes it");
    assert.equal(places[2], null, "words a script writes: in no text of the file");
    assert.equal(places[3].offset, page.lastIndexOf("<p>重复") + 3, "of two, the one its context says");
    assert.equal(places[4], null, "a template's words are no page's words");
    const bom = `﻿${page}`;
    assert.equal(sourcePlaces(bom, [{ quote: "有些字", prefix: "", suffix: "" }]).places[0].offset, bom.indexOf("有些字"), "a BOM counted in the offset");
    assert.deepEqual(sourcePlaces("x".repeat(2_000_001), []), { reason: "large" });
    assert.deepEqual(await placesInWorker(page, [{ quote: "说明", prefix: "", suffix: "" }, { quote: "动态的字", prefix: "", suffix: "" }], { lane: "t" }), [{ line: 3, column: 14, offset: page.indexOf("说明") }, null], "the same, in the folder's worker");
    assert.equal(await placesInWorker("x".repeat(2_000_001), [{ quote: "x" }]), null, "past 2 MB: not read");
    // The line table built once (the review's: each note's line counted from the file's start again): a line's start by binary
    // search, CRLF one break, a lone CR one.
    const lines = "a\r\nbb\rccc\nd";
    const starts = lineStarts(lines);
    assert.deepEqual([0, 1, 3, 5, 6, 9, 10].map((offset) => lineOf(lines, offset, starts)), [{ line: 1, column: 1 }, { line: 1, column: 2 }, { line: 2, column: 1 }, { line: 2, column: 3 }, { line: 3, column: 1 }, { line: 3, column: 4 }, { line: 4, column: 1 }]);
    assert.deepEqual(lineOf(lines, 10), lineOf(lines, 10, starts), "the table made when none is given");
    // The same anchor twice: one search, the same place.
    const twice = sourcePlaces(page, [{ quote: "说明", prefix: "", suffix: "" }, { quote: "说明", prefix: "", suffix: "" }]).places;
    assert.deepEqual(twice[0], twice[1]);
  }

  // ---------- what the frame says: one bad field at a time ----------
  {
    const good = { quote: "选中的字", prefix: "前面", suffix: "后面", rects: [[1, 2, 30, 18]], view: { w: 800, h: 600 } };
    assert.deepEqual(cleanSelect(good), { quote: "选中的字", prefix: "前面", suffix: "后面", rects: [{ x: 1, y: 2, w: 30, h: 18 }], view: { w: 800, h: 600 } });
    assert.deepEqual(cleanSelect({ quote: "" }), { quote: "" }, "nothing selected");
    const bad = {
      "a quote of another kind": { quote: 5 },
      "a quote past its bound": { quote: "字".repeat(QUOTE_MOST * 4 + 1) },
      "a quote longer than a note's": { quote: "字 ".repeat(QUOTE_MOST + 10) },
      "a quote of white space": { quote: "   " },
      "a prefix of another kind": { prefix: {} },
      "a suffix past its bound": { suffix: "x".repeat(CONTEXT * 16 + 1) },
      "rects of another kind": { rects: "1,2,3,4" },
      "no rect": { rects: [] },
      "too many rects": { rects: Array.from({ length: WEB_NOTE_LIMITS.rects + 1 }, () => [0, 0, 1, 1]) },
      "a rect of three numbers": { rects: [[1, 2, 3]] },
      "a rect of NaN": { rects: [[NaN, 2, 3, 4]] },
      "a rect of Infinity": { rects: [[1, Infinity, 3, 4]] },
      "a rect past the bound": { rects: [[1, 2, 3, 2e6]] },
      "a rect of a string": { rects: [["1", 2, 3, 4]] },
      "a negative width": { rects: [[1, 2, -3, 4]] },
      "no view": { view: null },
      "a view of NaN": { view: { w: NaN, h: 2 } },
      "a negative view": { view: { w: -1, h: 2 } },
    };
    for (const [what, fields] of Object.entries(bad)) assert.equal(cleanSelect({ ...good, ...fields }), null, what);
    assert.equal(cleanSelect(null), null);
    assert.equal(cleanSelect("select"), null);
    assert.equal(cleanSelect({ ...good, prefix: "p".repeat(200) }).prefix.length, CONTEXT, "context cut to CONTEXT");
    // W2: the hint of where the words are among the page's (../../src/shared/web-locate.mjs), kept as it comes; a select with a
    // hint that is none refused whole.
    const path = [["section", 1], ["a", 0]];
    assert.deepEqual(cleanSelect({ ...good, hint: { occurrence: 1, of: 2, rival: 4, reach: -1, path } }).hint, { occurrence: 1, of: 2, rival: 4, reach: -1, path });
    assert.deepEqual(cleanSelect({ ...good, hint: { occurrence: 0, of: 1, rival: -1 } }).hint, { occurrence: 0, of: 1, rival: -1, reach: -1, path: null }, "no reach: none could slide in; no path: none");
    const badHints = {
      "a place past how many": { occurrence: 2, of: 2, rival: 0, reach: -1 },
      "of none": { occurrence: 0, of: 0, rival: 0, reach: -1 },
      "of past 5000": { occurrence: 0, of: 5001, rival: 0, reach: -1 },
      "a rival past both sides": { occurrence: 0, of: 2, rival: 65, reach: -1 },
      "a reach of a fraction": { occurrence: 0, of: 2, rival: 1, reach: 1.5 },
      "a path of a tag no plain name": { occurrence: 0, of: 2, rival: 1, reach: -1, path: [["A B", 0]] },
      "a path past 64 steps": { occurrence: 0, of: 2, rival: 1, reach: -1, path: Array.from({ length: 65 }, () => ["div", 0]) },
      "a path of another kind": { occurrence: 0, of: 2, rival: 1, reach: -1, path: "section" },
      "a hint of another kind": "hint",
    };
    for (const [what, hint] of Object.entries(badHints)) assert.equal(cleanSelect({ ...good, hint }), null, what);

    const keys = new Set(["k0", "k1"]);
    const places = { gen: 3, view: { w: 800, h: 600 }, places: [["k0", 12, [[1, 2, 3, 4]]]] };
    assert.equal(cleanPlaces(places, keys, 3).places.get("k0").at, 12);
    const badPlaces = {
      "another find's answer": { gen: 2 },
      "a gen of another kind": { gen: "3" },
      "no view": { view: undefined },
      "places of another kind": { places: {} },
      "more places than anchors": { places: [["k0", 1, [[0, 0, 1, 1]]], ["k1", 1, [[0, 0, 1, 1]]], ["k0", 1, [[0, 0, 1, 1]]]] },
      "a key it was never told": { places: [["k9", 1, [[0, 0, 1, 1]]]] },
      "a key twice": { places: [["k0", 1, [[0, 0, 1, 1]]], ["k0", 2, [[0, 0, 1, 1]]]] },
      "a place of two fields": { places: [["k0", [[0, 0, 1, 1]]]] },
      "a place at a negative": { places: [["k0", -1, [[0, 0, 1, 1]]]] },
      "a place at a fraction": { places: [["k0", 1.5, [[0, 0, 1, 1]]]] },
      "a place with no rect": { places: [["k0", 1, []]] },
      "a place with a rect of NaN": { places: [["k0", 1, [[0, NaN, 1, 1]]]] },
    };
    for (const [what, fields] of Object.entries(badPlaces)) assert.equal(cleanPlaces({ ...places, ...fields }, keys, 3), null, what);
    // W2: how it found each: as it is (the default), edited, or at places it cannot tell apart (drawn nowhere, how many said).
    const stated = cleanPlaces({ ...places, places: [["k0", 12, [[1, 2, 3, 4]], "moved", 1], ["k1", 3, [], "ambiguous", 2]] }, keys, 3).places;
    assert.deepEqual([stated.get("k0").state, stated.get("k1").state, stated.get("k1").count, stated.get("k1").rects], ["moved", "ambiguous", 2, []]);
    assert.equal(cleanPlaces(places, keys, 3).places.get("k0").state, "found");
    const badStates = {
      "an ambiguous one drawn": [["k0", 1, [[0, 0, 1, 1]], "ambiguous", 2]],
      "a found one of two places": [["k0", 1, [[0, 0, 1, 1]], "found", 2]],
      "a state it does not know": [["k0", 1, [[0, 0, 1, 1]], "lost", 1]],
      "an ambiguous one of no count": [["k0", 1, [], "ambiguous", 0]],
      "an ambiguous one past 5000": [["k0", 1, [], "ambiguous", 5001]],
      "a place of six fields": [["k0", 1, [[0, 0, 1, 1]], "found", 1, 0]],
    };
    for (const [what, list] of Object.entries(badStates)) assert.equal(cleanPlaces({ ...places, places: list }, keys, 3), null, what);
    // W2: the places an anchor could be at, each its words there, their context and hint (what a pick moves the note to).
    const spot = [5, [[1, 2, 3, 4]], "前文", "后文", "查看详情", { occurrence: 0, of: 2, rival: 3, reach: -1, path: [["a", 0]] }];
    const candidates = { gen: 3, list: [["k0", [spot, [9, [], `${"甲".repeat(100)}别处`, "", "查看 详情", null]]]] };
    const got = cleanCandidates(candidates, keys, 3).get("k0");
    assert.deepEqual(got.map((place) => [place.at, place.quote, place.prefix.slice(-2), place.prefix.length, place.hint?.of ?? null]), [[5, "查看详情", "前文", 2, 2], [9, "查看 详情", "别处", CONTEXT, null]]);
    const badCandidates = {
      "another find's answer": { gen: 2 },
      "a key it was never told": { list: [["k9", [spot]]] },
      "a key twice": { list: [["k0", [spot]], ["k0", [spot]]] },
      "a place of five fields": { list: [["k0", [spot.slice(0, 5)]]] },
      "a quote of another kind": { list: [["k0", [[5, [], "", "", 7, null]]]] },
      "a place of nine rects": { list: [["k0", [[5, Array.from({ length: 9 }, () => [0, 0, 1, 1]), "", "", "字", null]]]] },
      "a hint that is none": { list: [["k0", [[5, [], "", "", "字", { of: 0 }]]]] },
      "more than 20 places": { list: [["k0", Array.from({ length: 21 }, () => spot)]] },
      "a list of another kind": { list: {} },
    };
    for (const [what, fields] of Object.entries(badCandidates)) assert.equal(cleanCandidates({ ...candidates, ...fields }, keys, 3), null, what);
    assert.equal(cleanHit({ key: "k1" }, keys), "k1");
    assert.equal(cleanHit({ key: "" }, keys), "", "a press elsewhere");
    assert.equal(cleanHit({ key: "k7" }, keys), null, "a key it was never told");
    assert.equal(cleanHit({ key: 1 }, keys), null);
    assert.equal(cleanRects([[0, 0, 1, 1]], 0), null, "more than the most");
    let at = 0;
    const rate = createRate(3, () => at);
    assert.deepEqual([rate.take(), rate.take(), rate.take(), rate.take()], [true, true, true, false], "at most so many a second");
    at = 1000;
    assert.equal(rate.take(), true, "and again the next second");
  }

  // ---------- the notes as the file keeps them ----------
  {
    const item = { id: "abcd1234", text: "改成“说明”", anchor: { kind: "web", quote: "原文", prefix: "前", suffix: "后", version: "h:0123456789abcdef", static: true, source: { line: 3, column: 2, offset: 40 }, checked: "h:0123456789abcdef" }, created: "2026-12-11T00:00:00.000Z" };
    const kept = cleanWebItem(item, "2026-12-11T01:00:00.000Z");
    assert.deepEqual(kept.anchor, item.anchor);
    assert.equal(kept.by, "reader");
    assert.equal(cleanWebItem({ ...item, id: "../x" }), null, "an id of another shape");
    assert.equal(cleanWebItem({ ...item, text: "  " }), null, "no words");
    assert.equal(cleanWebItem({ ...item, anchor: { ...item.anchor, kind: "text" } }), null, "a Gallery document's anchor");
    assert.equal(cleanWebItem({ ...item, anchor: { ...item.anchor, source: { line: 0, column: 1, offset: 1 } } }).anchor.source, null, "a source of no line: none");
    const page = cleanWebItem(item, undefined, { page: true });
    assert.deepEqual(Object.keys(page.anchor).sort(), ["kind", "prefix", "quote", "suffix"], "a page's anchor: its words alone");
    const text = webItemsText([kept]);
    assert.deepEqual(readWebItems(text), [kept], "read back as written");
    assert.deepEqual(readWebItems(`${text.slice(0, -3)}`), [], "a broken file: none");
    assert.deepEqual(readWebItems(JSON.stringify({ v: 1, items: [kept, kept, { id: "zzzz9999" }] })).length, 1, "each once, those that are none left out");
    assert.equal(webItemsText([]), null);
    const markdown = webNotesMarkdown({ title: "首页", path: "/x/首页.html", items: [{ quote: "原文", prefix: "前", suffix: "后", line: 3, state: "found", text: "改掉" }, { quote: "动态", prefix: "甲", suffix: "乙", line: null, state: "dynamic", text: "也改\n第二行" }] });
    assert.match(markdown, /## 1\. 第 3 行\n\n> 原文\n\n建议：改掉/);
    assert.match(markdown, /## 2\. 页面脚本生成的字（源文件里没有）\n\n> 动态\n\n前后文：…甲【动态】乙…\n\n建议：也改\n\n第二行/);
    // W2: which of several places of the same words, edited ones, and one it cannot tell: no line, never a wrong one.
    const told = webNotesMarkdown({ title: "页", path: "页.html", items: [
      { quote: "查看详情", prefix: "五万元。", suffix: "", line: 9, state: "found", occurrence: 1, of: 2, text: "改" },
      { quote: "查看详情", prefix: "甲", suffix: "乙", line: null, state: "ambiguous", count: 2, text: "也改" },
      { quote: "改过的字", prefix: "前", suffix: "后", line: 4, state: "moved", text: "再改" },
    ] });
    assert.match(told, /## 1\. 第 9 行（源文件里有 2 处一样的字，这是第 2 处）\n\n> 查看详情\n\n前后文：…五万元。【查看详情】…/);
    assert.match(told, /## 2\. 源文件里有 2 处一样的字，分不清是哪一处（没有行号，按原文和前后文找）\n\n> 查看详情\n\n前后文：…甲【查看详情】乙…/);
    assert.doesNotMatch(told.split("## 2.")[1].split("## 3.")[0], /第 \d+ 行/, "no line for the one it cannot tell");
    assert.match(told, /## 3\. 第 4 行（这段字改过，按原文和前后文核对）\n\n> 改过的字\n\n前后文：…前【改过的字】后…/);
    assert.equal(sourceState({ source: { line: 1, column: 1, offset: 0 }, moved: true }), "moved");
    assert.equal(sourceState({ source: null, ambiguous: 2, static: true }), "ambiguous");
    const stored = cleanWebItem({ ...item, anchor: { ...item.anchor, source: null, ambiguous: 3, hint: { occurrence: 1, of: 3, rival: 2, reach: -1, path: null, version: "h:0123456789abcdef" } } });
    assert.deepEqual([stored.anchor.ambiguous, stored.anchor.hint.version, stored.anchor.hint.occurrence], [3, "h:0123456789abcdef", 1], "kept: how many places, the hint and the version it was taken on");
    assert.equal(cleanWebItem({ ...item, anchor: { ...item.anchor, ambiguous: 3 } }).anchor.ambiguous, undefined, "a line and ambiguous: the line");
    assert.equal(cleanWebItem({ ...item, anchor: { ...item.anchor, hint: { of: 2, occurrence: 1, rival: 0, version: "h:1" } } }, undefined, { page: true }).anchor.hint.version, undefined, "a page's hint: its version the server's");
  }

  // ---------- the server's store ----------
  {
    const file = path.join(temporary, "store", "page.html");
    const notesFile = path.join(temporary, "store-state", "annotations.json");
    let pageText = "<!doctype html><title>页</title><p>第一段写着一些字。</p><p>第二段写着别的字。</p>";
    await write(file, pageText);
    let clock = Date.parse("2026-12-11T00:00:00.000Z");
    const version = () => `h:${pageText.length.toString(16).padStart(16, "0")}`;
    let reads = 0;
    const notes = createWebNotes({
      fileOf: () => notesFile,
      read: async () => ({ text: pageText, version: version() }),
      places: async (text, anchors) => {
        reads += 1;
        return sourcePlaces(text, anchors).places;
      },
      titleOf: async () => "页",
      pathOf: () => file,
      valid: (docId) => docId === "doc",
      now: () => clock,
    });
    const put = (fields) => notes.change({ slug: "doc", ...fields });
    const [status, made] = await put({ put: { id: "note0001", text: "改一下", anchor: { kind: "web", quote: "一些字", prefix: "第一段写着", suffix: "。", version: "forged", source: { line: 99, column: 1, offset: 1 }, static: true } } });
    assert.equal(status, 200);
    assert.equal(made.items.length, 1);
    const anchor = made.items[0].anchor;
    assert.equal(anchor.version, version(), "its version the server's, never the page's");
    assert.deepEqual([anchor.static, anchor.source.line, anchor.checked], [true, 1, version()], "where its words are, the server's reading of the file");
    assert.equal(made.items[0].by, "reader");
    assert.equal((await put({ put: { id: "note0002", text: "动态的", anchor: { kind: "web", quote: "脚本写的", prefix: "", suffix: "" } } }))[1].items[1].anchor.static, false, "words a script writes: not static");
    assert.equal((await put({ put: { id: "note0003", text: "", anchor: { kind: "web", quote: "别的字", prefix: "", suffix: "" } } }))[0], 400, "a note of no words is none");
    assert.equal((await put({ put: { id: "note0003", text: "x", anchor: { kind: "web", quote: " ", prefix: "", suffix: "" } } }))[0], 400, "nor one on no words");
    assert.equal((await notes.change({ slug: "other", clear: true }))[0], 400, "a document of another kind");
    // Its text changed by a put: the anchor never changes.
    clock += 1000;
    const changed = (await put({ put: { id: "note0001", text: "改成这样" } }))[1].items[0];
    assert.deepEqual([changed.text, changed.anchor.quote, changed.created], ["改成这样", "一些字", "2026-12-11T00:00:00.000Z"]);
    assert.deepEqual((await put({ put: { id: "note0001", text: "别的", anchor: { kind: "web", quote: "第二段", prefix: "", suffix: "" } } })).slice(0, 2), [409, { ok: false, reason: "id" }], "a page's new note on other words with a known id: refused (W1), never its text over that one");
    // The file changed: read again where it moved on (once), the line where it is now, gone where the file no longer has it.
    reads = 0;
    pageText = `<!doctype html><title>页</title>\n\n<p>新的一段。</p>\n<p>第一段写着一些字。</p>`;
    const [, listed] = await notes.list("doc");
    assert.equal(reads, 1, "one reading of the file for those read at another version");
    assert.deepEqual([listed.items[0].anchor.source.line, listed.items[0].anchor.checked], [4, version()]);
    await notes.list("doc");
    assert.equal(reads, 1, "none while the file stays the same");
    pageText = `<!doctype html><title>页</title><p>全换了。</p><script>x</script>`;
    const [, copied] = await notes.copy("doc");
    assert.deepEqual(copied.items.map((item) => [item.quote, item.line, item.state]), [["一些字", null, "gone"], ["脚本写的", null, "dynamic"]], "gone where it was static, a script's where it never was");
    assert.ok(copied.items.every((item) => typeof item.id === "string" && item.id.length > 0), "复制批注: each with its id (for the Agent's gallery notes done)");
    const withIds = webNotesMarkdown(copied);
    assert.match(withIds, /^[^\n]*改好以后，用一条 `gallery notes done <文件> <批注 id>…` 把改好的一起标为已完成。\n/, "what to run once one is acted on");
    assert.match(withIds, new RegExp(`## 1\\. [^\\n]*\\n\\n批注 id：${copied.items[0].id}\\n\\n> 一些字`), "each one's id under its heading");
    assert.equal(copied.kind, "web");
    assert.equal(copied.title, "页");
    // done (W6; 已完成 at once since 2026-12-16, the file's version kept), undone, resolved, removed by id, by done (the resolved ones), all; restored;
    // ids it has not: nothing done.
    assert.deepEqual((await put({ done: ["note0001", "nope0000"] })).slice(0, 2), [404, { ok: false, reason: "ids", ids: ["nope0000"] }]);
    const reviewed = (await put({ done: ["note0001"] }))[1].items[0];
    assert.deepEqual([reviewed.status, reviewed.reviewVersion, reviewed.reviewAt, reviewed.resolvedAt, "done" in reviewed], ["resolved", version(), new Date(clock).toISOString(), new Date(clock).toISOString(), false], "done: 已完成, the file's version then");
    assert.equal((await notes.copy("doc"))[1].items.length, 1, "复制批注 leaves out the done ones");
    const [, all] = await notes.notes("doc");
    assert.deepEqual(all.items.map((item) => [item.id, item.status]), [["note0001", "resolved"], ["note0002", "open"]], "gallery notes: every one, where it stands");
    assert.equal((await put({ undone: ["note0001"] }))[1].items[0].status, "open");
    await put({ resolve: ["note0002"] });
    const [, removedDone] = await put({ removeDone: true, by: "command" });
    assert.deepEqual(removedDone.removed.map((item) => item.id), ["note0002"]);
    assert.deepEqual(removedDone.commandRemoved.items.map((item) => item.id), ["note0002"], "a command's removal offered back for a while");
    clock += 3 * 60 * 1000;
    assert.equal((await notes.list("doc"))[1].commandRemoved, undefined, "and no longer after 2 minutes");
    const forged = { ...removedDone.removed[0], anchor: { ...removedDone.removed[0].anchor, source: { line: 77, column: 1, offset: 5 }, checked: version() } };
    const [, restored] = await put({ restore: [forged] });
    assert.equal(restored.items.find((item) => item.id === "note0002").anchor.source, null, "a restored one read again: never the line it brought back");
    const [, cleared] = await put({ clear: true });
    assert.equal(cleared.removed.length, 2);
    assert.equal(await fs.readFile(notesFile, "utf8").catch(() => null), null, "none left: no file");
    for (let index = 0; index < WEB_NOTE_LIMITS.notes; index++) await fs.writeFile(notesFile, webItemsText(Array.from({ length: WEB_NOTE_LIMITS.notes }, (_, at) => ({ id: `n${String(at).padStart(7, "0")}`, created: "x", updated: "x", text: "x", by: "reader", anchor: { kind: "web", quote: "x", prefix: "", suffix: "", version: "", static: false, source: null, checked: version() } }))));
    assert.deepEqual((await put({ put: { id: "full0000", text: "x", anchor: { kind: "web", quote: "一些", prefix: "", suffix: "" } } })).slice(0, 2), [409, { ok: false, reason: "full" }], "a page holds so many at most");
    await fs.rm(notesFile, { force: true });
    // An id no note has, removed: said (404 ids), nothing written.
    assert.deepEqual((await put({ remove: "nope0000" })).slice(0, 2), [404, { ok: false, reason: "ids", ids: ["nope0000"] }]);
    assert.equal(await fs.readFile(notesFile, "utf8").catch(() => null), null);

    // One annotations.json, a Gallery document's 批注 and a plain page's (the file's <head> lost gallery:format, or gained it):
    // each store keeps the other's as they are, after its own; no file removed while the other's are there (the review's M1).
    const gallery = { id: "gal00001", created: "2026-12-10T00:00:00.000Z", updated: "2026-12-10T00:00:00.000Z", text: "Gallery 的批注", by: "reader", anchor: { kind: "text", blocks: ["b-aaaaaaaa"], quote: "一些字", prefix: "", suffix: "" } };
    const galleryItem = cleanItem(gallery, gallery.updated);
    assert.ok(galleryItem, "a Gallery document's 批注 as its store reads it");
    await write(notesFile, itemsText([galleryItem]));
    const [, mixed] = await put({ put: { id: "web00001", text: "网页的批注", anchor: { kind: "web", quote: "一些字", prefix: "", suffix: "" } } });
    assert.deepEqual(mixed.items.map((item) => item.id), ["web00001"], "the plain page's list: its own alone");
    assert.deepEqual(JSON.parse(await fs.readFile(notesFile, "utf8")).items.map((item) => item.id), ["web00001", "gal00001"], "the Gallery one kept after it");
    assert.equal((await notes.notes("doc"))[1].others, 1, "gallery notes is told how many it does not list");
    await put({ clear: true });
    assert.deepEqual(JSON.parse(await fs.readFile(notesFile, "utf8")).items.map((item) => item.id), ["gal00001"], "cleared: the file stays, the Gallery one in it");
    assert.deepEqual((await put({ removeDone: true }))[1].removed, [], "removeDone with none done: nothing removed, the Gallery one never");
    assert.deepEqual(JSON.parse(await fs.readFile(notesFile, "utf8")).items.map((item) => item.id), ["gal00001"]);
    // The other way: the Gallery store's own text keeps a plain page's.
    const web = JSON.parse(webItemsText([cleanWebItem({ id: "web00002", created: "x", updated: "2026-12-10T00:00:00.000Z", text: "留着", by: "reader", anchor: { kind: "web", quote: "一些字", prefix: "", suffix: "", version: "", static: false, source: null, checked: "" } }, "2026-12-10T00:00:00.000Z")]));
    const both = JSON.stringify({ v: 1, items: [galleryItem, ...web.items] });
    assert.deepEqual(asideOf(both, cleanWebItem, [galleryItem]).map((item) => item.id), ["web00002"], "a Gallery store sets the plain page's aside");
    assert.deepEqual(asideOf(both, cleanItem, web.items).map((item) => item.id), ["gal00001"], "a plain page's store sets the Gallery one's aside");
    assert.deepEqual(JSON.parse(itemsText([], asideOf(both, cleanWebItem, []))).items.map((item) => item.id), ["web00002"], "the Gallery list emptied: the file holds the plain page's");
    assert.equal(itemsText([], []), null, "neither: no file");
    await fs.rm(notesFile, { force: true });

    // A file not read (its text none, or the worker none): unread at this version, read again once the file changes, never at
    // each request (the review's M2, M3).
    let unreadable = true;
    reads = 0;
    const slow = createWebNotes({
      fileOf: () => notesFile,
      read: async () => ({ text: unreadable ? null : pageText, version: version() }),
      places: async (text, anchors) => {
        reads += 1;
        return sourcePlaces(text, anchors).places;
      },
      valid: (docId) => docId === "doc",
      now: () => clock,
    });
    pageText = "<!doctype html><title>页</title><p>第一段写着一些字。</p>";
    const [, unread] = await slow.change({ slug: "doc", put: { id: "unre0001", text: "没读到", anchor: { kind: "web", quote: "一些字", prefix: "第一段写着", suffix: "。" } } });
    assert.deepEqual([unread.items[0].anchor.unread, unread.items[0].anchor.source, sourceState(unread.items[0].anchor)], [true, null, "unread"], "not read: unread, no line");
    await slow.list("doc");
    assert.equal(reads, 0, "never tried at each request while the file is the same");
    const [, said] = await slow.copy("doc");
    assert.equal(said.items[0].state, "unread", "复制批注 says it was not read");
    assert.match(webNotesMarkdown({ title: "页", path: "页.html", items: said.items }), /源文件没有读/);
    unreadable = false;
    pageText += " ";
    const [, readNow] = await slow.list("doc");
    assert.deepEqual([readNow.items[0].anchor.unread, readNow.items[0].anchor.source?.line, sourceState(readNow.items[0].anchor)], [undefined, 1, "found"], "the file changed: read, its line");
    await fs.rm(notesFile, { force: true });

    // W2: the hint stamped with the version the reader saw where it is the file's; the file read with its place and path only
    // there; the same words and context twice: told apart by it, else ambiguous (no line); repoint: the anchor alone changed.
    const card = `<p>${"甲".repeat(32)}</p><a>查看详情</a><p>${"乙".repeat(32)}</p>`;
    pageText = `<!doctype html><title>页</title><section>${card}</section>\n<section>${card}</section>`;
    const twins = createWebNotes({ fileOf: () => notesFile, read: async () => ({ text: pageText, version: version() }), places: async (text, anchors) => sourcePlaces(text, anchors).places, valid: (docId) => docId === "doc", now: () => clock });
    const twinAnchor = { kind: "web", quote: "查看详情", prefix: "甲".repeat(32), suffix: "乙".repeat(32), hint: { occurrence: 1, of: 2, rival: 64, reach: 64, path: [["section", 1], ["a", 0]] } };
    const [, seen] = await twins.change({ slug: "doc", put: { id: "twin0001", text: "第二个", anchor: twinAnchor }, shown: version() });
    const secondTwin = seen.items[0].anchor;
    assert.deepEqual([secondTwin.hint.version, secondTwin.source?.offset, secondTwin.source?.occurrence, secondTwin.source?.of, sourceState(secondTwin)], [version(), pageText.lastIndexOf("查看详情"), 1, 2, "found"], "the hint taken on this version: the second, its line, which of two");
    const [, unsure] = await twins.change({ slug: "doc", put: { id: "twin0002", text: "看不出", anchor: twinAnchor }, shown: "h:another" });
    const otherTwin = unsure.items[1].anchor;
    assert.deepEqual([otherTwin.hint.version, otherTwin.source, otherTwin.ambiguous, sourceState(otherTwin)], ["", null, 2, "ambiguous"], "taken on another version: it cannot tell, no line");
    const [, described] = await twins.copy("doc");
    assert.deepEqual(described.items.map((entry) => [entry.line !== null, entry.state, entry.count ?? null, entry.occurrence ?? null, entry.of ?? null]), [[true, "found", null, 1, 2], [false, "ambiguous", 2, null, null]]);
    assert.doesNotMatch(webNotesMarkdown({ title: "页", path: "页.html", items: [described.items[1]] }), /第 \d+ 行/, "复制批注: no line for it");
    clock += 1000;
    await twins.change({ slug: "doc", done: ["twin0002"] });
    const [, moved] = await twins.change({ slug: "doc", repoint: { id: "twin0002", anchor: { ...twinAnchor, hint: { ...twinAnchor.hint, occurrence: 0, path: [["section", 0], ["a", 0]] } } }, shown: version() });
    const pointed = moved.items.find((entry) => entry.id === "twin0002");
    assert.deepEqual([pointed.text, pointed.status, pointed.created, pointed.anchor.source?.offset, pointed.anchor.ambiguous], ["看不出", "resolved", unsure.items[1].created, pageText.indexOf("查看详情"), undefined], "repoint: put on the first, its text, status and created as they were");
    assert.deepEqual((await twins.change({ slug: "doc", repoint: { id: "nope0000", anchor: twinAnchor } })).slice(0, 2), [404, { ok: false, reason: "ids", ids: ["nope0000"] }], "repoint of a note it has not");
    assert.equal((await twins.change({ slug: "doc", repoint: { id: "twin0002", anchor: { kind: "web", quote: " " } } }))[0], 400, "repoint on no words");
    // The file changed elsewhere: the hint no longer of this version, the second told by context no more (the two alike): ambiguous.
    pageText += " ";
    const [, later] = await twins.list("doc");
    assert.deepEqual(later.items.map((entry) => sourceState(entry.anchor)), ["ambiguous", "ambiguous"], "another version: alike, it cannot tell");
    await fs.rm(notesFile, { force: true });

    // W6: where each stands (../shared/note-status.mjs), 待你确认's 对比 of two of the file's versions, what the reader sent back
    // with it, and the reader's own edits since the last copy, copied first.
    {
      const hexOf = (text) => createHash("sha256").update(text).digest("hex").slice(0, 16);
      const shownNow = () => `h:${hexOf(pageText)}`;
      const kept = [];
      let keepCalls = 0;
      const keepVersion = (text, by) => {
        if (kept.at(-1)?.text === text) return;
        kept.push({ id: `v${kept.length}`, time: new Date(clock).toISOString(), version: hexOf(text), by, kind: "write", text });
      };
      const lines = (...rows) => `${rows.join("\n")}\n`;
      const A = lines("<!doctype html><title>套餐</title>", "<h2>基础版</h2>", "<p>适合个人，五万字以内。</p>", "<p>专业版的价格。</p>", "<p>预算五万元。</p>");
      pageText = A;
      clock += 60 * 1000;
      keepVersion(A, null);
      const staged = createWebNotes({
        fileOf: () => notesFile,
        read: async () => ({ text: pageText, version: shownNow() }),
        places: async (text, anchors) => sourcePlaces(text, anchors).places,
        titleOf: async () => "套餐",
        pathOf: () => "套餐.html",
        valid: (docId) => docId === "doc",
        now: () => clock,
        history: {
          keep: async (docId, text) => { keepCalls += 1; keepVersion(text, kept.length ? "agent" : null); },
          list: async () => kept.map(({ text, ...rest }) => rest),
          read: async (docId, id) => kept.find((each) => each.id === id)?.text ?? null,
        },
      });
      const change = (fields) => staged.change({ slug: "doc", ...fields });
      // A new note is open whatever the page says of where it stands.
      const [, first] = await change({ put: { id: "stat0001", text: "改成十万", status: "resolved", resolvedAt: "2026-12-01T00:00:00.000Z", anchor: { kind: "web", quote: "五万字以内", prefix: "适合个人，", suffix: "。" } } });
      assert.deepEqual([first.items[0].status, "resolvedAt" in first.items[0]], ["open", false], "a new note: open, never what the page says");
      await change({ put: { id: "stat0002", text: "写成具体金额", anchor: { kind: "web", quote: "预算五万元", prefix: "", suffix: "" } } });
      // The reader changes a word in Gallery (a version of theirs): 复制批注 says it first, once.
      clock += 60 * 1000;
      pageText = A.replace("基础版", "入门版");
      keepVersion(pageText, "reader");
      const [, copy1] = await staged.copy("doc");
      assert.deepEqual(copy1.edited, [{ line: 2, before: "<h2>基础版</h2>", after: "<h2>入门版</h2>" }], "the reader's own edit since the notes were last copied");
      assert.ok(JSON.parse(await fs.readFile(notesFile, "utf8")).copied, "when they were copied, kept beside them");
      const markdown = webNotesMarkdown({ title: copy1.title, path: copy1.path, items: copy1.items, edited: copy1.edited });
      assert.match(markdown, /## 我已经直接改过的（不用再改，也不要改回去）\n\n- 第 2 行：「<h2>基础版<\/h2>」→「<h2>入门版<\/h2>」\n\n## 1\. /, markdown);
      clock += 60 * 1000;
      assert.equal((await staged.copy("doc"))[1].edited, undefined, "copied again: nothing new of the reader's");
      clock += 60 * 1000;
      pageText = pageText.replace("预算五万", "预算六万");
      keepVersion(pageText, "reader");
      clock += 60 * 1000;
      assert.deepEqual((await staged.copy("doc"))[1].edited.map((edit) => edit.line), [5], "the next edit alone");
      // The Agent writes the file (no page open: no version kept of it yet) and says it acted on the first note.
      clock += 60 * 1000;
      pageText = pageText.replace("五万字以内", "十万字以内");
      keepCalls = 0;
      const [, reviewed] = await change({ done: ["stat0001"] });
      const inReview = reviewed.items.find((item) => item.id === "stat0001");
      assert.deepEqual([inReview.status, inReview.reviewVersion, keepCalls, kept.at(-1).by], ["resolved", shownNow(), 1, "agent"], "done: 已完成, the file as it is kept among its versions");
      assert.deepEqual((await staged.copy("doc"))[1].items.map((item) => item.text), ["写成具体金额"], "复制批注: the open ones");
      assert.equal((await staged.copy("doc"))[1].edited, undefined, "an Agent's write since: the reader's edits before it are not said again");
      // What was 待你确认's 对比 (the route stays; no page asks it since 2026-12-16): the version its anchor was taken at against the one it was said acted on at, around its line.
      const [, shown] = await staged.review("doc", "stat0001");
      assert.deepEqual([shown.ok, shown.status, shown.line, shown.near, shown.changed], [true, "resolved", 3, true, 6], JSON.stringify(shown));
      assert.deepEqual(shown.rows.filter((row) => row.kind !== "same").map((row) => [row.kind, row.text]), [
        ["del", "<h2>基础版</h2>"], ["del", "<p>适合个人，五万字以内。</p>"], ["add", "<h2>入门版</h2>"], ["add", "<p>适合个人，十万字以内。</p>"], ["del", "<p>预算五万元。</p>"], ["add", "<p>预算六万元。</p>"],
      ], JSON.stringify(shown.rows));
      assert.deepEqual((await staged.review("doc", "stat0002"))[1].rows, null, "no version said acted on: no 对比");
      assert.deepEqual((await staged.review("doc", "nope0000")).slice(0, 2), [404, { ok: false, reason: "ids", ids: ["nope0000"] }]);
      // 恢复为未处理 with a word (as 没改好 sent before 2026-12-16): open again, the word copied after the note's own; 标为已完成: resolved; the Agent cannot take that back.
      clock += 60 * 1000;
      const [, back] = await change({ reopen: ["stat0001"], again: "  还要写上单位  " });
      const sentBack = back.items.find((item) => item.id === "stat0001");
      assert.deepEqual([sentBack.status, sentBack.again, "reviewAt" in sentBack], ["open", "还要写上单位", false]);
      const [, copy2] = await staged.copy("doc");
      assert.equal(copy2.items.find((item) => item.text === "改成十万").again, "还要写上单位");
      assert.match(webNotesMarkdown({ title: "套餐", path: "套餐.html", items: copy2.items }), /建议：改成十万\n\n上次没改好，我补充：还要写上单位\n/);
      assert.equal((await change({ reopen: ["stat0001"], again: 5 }))[0], 400, "again is words");
      await change({ resolve: ["stat0001"] });
      const [, kept1] = await change({ reopen: ["stat0001"] });
      assert.equal(kept1.items.find((item) => item.id === "stat0001").again, undefined, "restored with no word after 已完成: none (the word dropped as it was completed)");
      clock += 1000;
      const [, confirmed] = await change({ done: ["stat0001"] });
      const resolved = confirmed.items.find((item) => item.id === "stat0001");
      assert.deepEqual([resolved.status, resolved.resolvedAt, "again" in resolved, Boolean(resolved.reviewVersion)], ["resolved", new Date(clock).toISOString(), false, true], "an Agent's done: resolved at once, the word dropped");
      assert.equal((await change({ done: ["stat0001"] }))[1].items.find((item) => item.id === "stat0001").status, "resolved", "an Agent's done never takes back the reader's word");
      // The reader rewrites a note: a new request, open; reopened from resolved.
      await change({ done: ["stat0002"] });
      await change({ reopen: ["stat0002"], again: "加上单位" });
      const [, rewritten] = await change({ put: { id: "stat0002", text: "写成具体金额，带单位" } });
      const now2 = rewritten.items.find((item) => item.id === "stat0002");
      assert.deepEqual([now2.status, "again" in now2], ["open", false], "rewritten: open, the word added before dropped");
      assert.equal((await change({ reopen: ["stat0001"] }))[1].items.find((item) => item.id === "stat0001").status, "open", "恢复为未处理");
      await change({ resolve: ["stat0001"] });
      const [, swept] = await change({ removeDone: true });
      assert.deepEqual([swept.removed.map((item) => item.id), swept.items.map((item) => item.id)], [["stat0001"], ["stat0002"]], "删除已完成: the resolved one alone");
      // A version gone from the history: no 对比, said (rows null).
      await change({ done: ["stat0002"] });
      kept.splice(0, kept.length);
      pageText += " ";
      assert.equal((await staged.review("doc", "stat0002"))[1].rows, null, "the versions not kept: no 对比");
      // W7b's review: the stretch since the last copy reaching back past what the history may have thinned away (the copy's version
      // gone, more than KEEP_ALL of the reader's after it): unsure, never an Agent's version gone there told as the reader's.
      clock += 60 * 1000;
      await staged.copy("doc");
      assert.match(JSON.parse(await fs.readFile(notesFile, "utf8")).copiedVersion, /^[a-f0-9]{16}$/, "the version the copy was of kept beside when");
      const before = kept.length;
      for (let i = 0; i < 31; i++) {
        clock += 1000;
        pageText += `<!-- ${i} -->`;
        keepVersion(pageText, "reader");
      }
      kept.splice(0, before);
      const [, thin] = await staged.copy("doc");
      assert.deepEqual([thin.edited, thin.editedUnsure], [undefined, true], JSON.stringify(thin.edited));
      assert.match(webNotesMarkdown({ title: "套餐", path: "套餐.html", items: [], editedUnsure: true }), /## 我已经直接改过的（不用再改，也不要改回去）\n\n我在 Gallery 里直接改过一些字，但这段时间的历史版本没有留全/);
      // An item of before: done: true read as resolved, written as status.
      const old = readWebItems(JSON.stringify({ v: 1, items: [{ id: "olds0001", created: "x", updated: "x", text: "旧的", by: "reader", done: true, anchor: { kind: "web", quote: "旧", prefix: "", suffix: "", version: "", static: false, source: null, checked: "" } }] }));
      assert.deepEqual([old[0].status, "done" in old[0]], ["resolved", false], "an old done one reads as resolved");
      await fs.rm(notesFile, { force: true });
    }

    // One queue a document: a page slow to read never holds another document's notes; one document's requests in order.
    const order = [];
    let release;
    const held = new Promise((resolve) => { release = resolve; });
    const queued = createWebNotes({
      fileOf: (docId) => path.join(temporary, "queue-state", docId, "annotations.json"),
      read: async (docId) => ({ text: pageText, version: `${docId}:${pageText.length}` }),
      places: async (text, anchors) => {
        if (anchors.some((anchor) => anchor.quote === "一些字") && order.length === 0) await held;
        return sourcePlaces(text, anchors).places;
      },
      valid: () => true,
      now: () => clock,
    });
    const first = queued.change({ slug: "slow", put: { id: "slow0001", text: "慢", anchor: { kind: "web", quote: "一些字", prefix: "", suffix: "" } } }).then((answer) => { order.push("slow put"); return answer; });
    const second = queued.list("slow").then((answer) => { order.push("slow list"); return answer; });
    const other = await queued.list("fast");
    order.push("fast list");
    assert.equal(other[0], 200);
    release();
    await Promise.all([first, second]);
    assert.deepEqual(order, ["fast list", "slow put", "slow list"], "another document answered while one waits; one document's in order");
    assert.deepEqual((await second)[1].items.map((item) => item.id), ["slow0001"], "the list after the put sees it");
  }

  // ---------- W1: the page's ids, a retry, a delete behind a save ----------
  {
    const notesFile = path.join(temporary, "w1-state", "annotations.json");
    const pageText = "<!doctype html><title>页</title><p>第一段写着一些字。</p><p>第二段写着别的字。</p>";
    let clock = Date.parse("2026-12-14T00:00:00.000Z");
    let writes = 0;
    let hold = null; // the next reading of the file waits for it
    const notes = createWebNotes({
      fileOf: () => notesFile,
      read: async () => ({ text: pageText, version: "h:00000000000000aa" }),
      places: async (text, anchors) => {
        const waiting = hold;
        hold = null;
        if (waiting) await waiting;
        return sourcePlaces(text, anchors).places;
      },
      write: async (file, text) => {
        writes += 1;
        await write(file, text);
      },
      valid: (docId) => docId === "doc",
      now: () => clock,
    });
    const put = (fields) => notes.change({ slug: "doc", ...fields });
    const fresh = { id: "page0001", text: "页面给的 id", anchor: { kind: "web", quote: "一些字", prefix: "第一段写着", suffix: "。" } };
    // The id the page made is the note's; its format checked (cleanWebItem): another shape refused, nothing written.
    const [, made] = await put({ put: fresh });
    assert.deepEqual(made.items.map((item) => item.id), ["page0001"], "the page's id kept");
    for (const id of ["PAGE0001", "page000", "page00011", "../x0001", "页面00001"]) assert.equal((await put({ put: { ...fresh, id } }))[0], 400, `an id of another shape refused: ${id}`);
    // A note's text on an id it has not (the note gone meanwhile): 404 ids, as a remove of one (the page makes it again on its words).
    assert.deepEqual((await put({ put: { id: "gone0001", text: "它已经没了" } })).slice(0, 2), [404, { ok: false, reason: "ids", ids: ["gone0001"] }], "a text on an id it has not: 404 ids");
    // A retry (its first answer lost: the server had kept it): the same note once, nothing written again, its time as it was.
    const before = writes;
    clock += 5000;
    const [status, retried] = await put({ put: fresh });
    assert.equal(status, 200);
    assert.deepEqual(retried.items.map((item) => [item.id, item.text, item.updated]), [["page0001", "页面给的 id", made.items[0].updated]], "a retry: one note, as it was kept");
    assert.equal(writes, before, "nothing written for it");
    const [, again] = await put({ put: { id: "page0001", text: "页面给的 id" } });
    assert.equal(again.items[0].updated, made.items[0].updated, "a known note's text as it is: nothing changed");
    // A retry whose words changed since (typed after the lost answer): its text, once.
    const [, newer] = await put({ put: { ...fresh, text: "重试时又改了" } });
    assert.deepEqual(newer.items.map((item) => [item.id, item.text]), [["page0001", "重试时又改了"]], "a retry with newer words: the note's text, once");
    // An id the file's Gallery 批注 hold (kept aside): never a plain page's too.
    await put({ clear: true });
    const gallery = cleanItem({ id: "gal00009", created: "x", updated: "2026-12-10T00:00:00.000Z", text: "Gallery 的", by: "reader", anchor: { kind: "text", blocks: ["b-aaaaaaaa"], quote: "一些字", prefix: "", suffix: "" } }, "2026-12-10T00:00:00.000Z");
    await write(notesFile, itemsText([gallery]));
    assert.deepEqual((await put({ put: { ...fresh, id: "gal00009" } })).slice(0, 2), [409, { ok: false, reason: "id" }], "an id the file's Gallery 批注 hold: refused");
    assert.deepEqual(JSON.parse(await fs.readFile(notesFile, "utf8")).items.map((item) => item.id), ["gal00009"], "nothing written over it");
    await fs.rm(notesFile, { force: true });
    // A delete sent while the note's first save is still being read (the page sends it behind the save): the save, then the
    // delete, one after the other in the document's queue; nothing left.
    let open;
    hold = new Promise((resolve) => { open = resolve; });
    const saving = put({ put: { ...fresh, id: "race0001" } });
    const removing = put({ remove: "race0001" });
    await new Promise((resolve) => setTimeout(resolve, 20));
    open();
    assert.equal((await saving)[0], 200, "the save first");
    const [removedStatus, removed] = await removing;
    assert.deepEqual([removedStatus, removed.items.length], [200, 0], "then the delete: nothing left");
    assert.equal(await fs.readFile(notesFile, "utf8").catch(() => null), null, "no file");
  }

  // ---------- the frame's part, in a page ----------
  {
    const HOST = "http://127.0.0.1:4800";
    // Its names its own: none of frameScript's (its report, later: the problems'; an override of them once stopped every
    // problem from being told) declared where frameScript's are, heardNotes alone.
    const quiet = () => 0;
    const declared = new Function("send", "document", "addEventListener", "setInterval", "MutationObserver", `var report = 1, later = 2, said = 3, put = 4, step = 5, target = 6; ${frameNotes()}; return [report, later, said, put, step, target, typeof heardNotes];`)(quiet, { addEventListener: quiet }, quiet, quiet, class { observe() {} });
    assert.deepEqual(declared, [1, 2, 3, 4, 5, 6, "function"], "the frame's 批注 part declares heardNotes alone in frameScript's scope");
    const dom = new JSDOM(`<!doctype html><body><h1>标题</h1><p id="a">第一段写着一些字。</p><p id="b">一些字又出现了。</p><div id="live"></div></body>`, { url: "http://127.0.0.1:5555/c/cap/fp-aaa/page.html", runScripts: "outside-only", pretendToBeVisual: true });
    const { window } = dom;
    // JSDOM lays nothing out: each text's range one box, 10 px a character from its start, a line each paragraph.
    window.Range.prototype.getClientRects = function () {
      const node = this.startContainer;
      const top = [...window.document.body.querySelectorAll("*")].indexOf(node.parentElement) * 20;
      return [{ left: this.startOffset * 10, top, width: (this.endOffset - this.startOffset) * 10, height: 18 }];
    };
    const sent = [];
    const host = { location: { origin: HOST }, postMessage: (message) => sent.push(message) };
    Object.defineProperty(window, "parent", { value: host, configurable: true });
    const gestures = [];
    runNotes(window, HOST, gestures);
    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    const told = (message) => {
      const event = new window.MessageEvent("message", { data: { gallery: "web-host", ...message }, origin: HOST });
      Object.defineProperty(event, "source", { value: host });
      dispatchTrusted(window, event);
    };
    // Selected while 批注 is off: nothing said (hi-pick, 80 of the user's 2026-12-18: the page's own selection is the page's).
    const range = window.document.createRange();
    const text = window.document.querySelector("#a").firstChild;
    range.setStart(text, 5);
    range.setEnd(text, 8);
    window.getSelection().addRange(range);
    window.document.dispatchEvent(new window.Event("selectionchange"));
    await wait(200);
    assert.equal(gestures.filter((message) => message.type === "select").length, 0, "no select while 批注 is off");
    // 批注 on: the words, the context, where they stand.
    told({ type: "picking", on: true });
    window.document.dispatchEvent(new window.Event("selectionchange"));
    await wait(200);
    const select = gestures.filter((message) => message.type === "select").at(-1);
    assert.deepEqual([select.quote, select.prefix.trim().endsWith("第一段写着"), select.suffix.startsWith("。")], ["一些字", true, true], JSON.stringify(select));
    assert.deepEqual(cleanSelect(select).rects, [{ x: 50, y: 20, w: 30, h: 18 }], "its rects, as the host takes them");
    window.getSelection().removeAllRanges();
    window.document.dispatchEvent(new window.Event("selectionchange"));
    await wait(200);
    assert.deepEqual(gestures.filter((message) => message.type === "select").at(-1).quote, "", "nothing selected any more");
    told({ type: "picking", on: false });
    // Found: the one its context says, a script's words as they come.
    told({ type: "find", gen: 4, anchors: [["k0", "一些字", "", "又出现"], ["k1", "后来的字", "", ""], ["k2", "没有的字", "", ""]] });
    await wait(100);
    let places = cleanPlaces(sent.filter((message) => message.type === "places").at(-1), new Set(["k0", "k1", "k2"]), 4);
    assert.deepEqual([...places.places.keys()], ["k0"], "found: the second, by its context; the rest not yet");
    assert.equal(places.places.get("k0").rects[0].y, 40, "the second paragraph's");
    window.document.querySelector("#live").textContent = "这是后来的字";
    await wait(400);
    places = cleanPlaces(sent.filter((message) => message.type === "places").at(-1), new Set(["k0", "k1", "k2"]), 4);
    assert.deepEqual([...places.places.keys()].sort(), ["k0", "k1"], "a script's words found as they come");
    // What the host draws (marks: hi-pick 81, 82): drawn in the page, in a layer of Gallery's after its <body> (a closed shadow
    // root: nothing of it the page's to read), no change of the page's words; a list out of its bounds is refused.
    const before = sent.filter((message) => message.type === "places").length;
    told({ type: "marks", list: [["k0", 1, 0], ["k1", 2, 1]], spot: null });
    await wait(50);
    const layer = window.document.documentElement.lastElementChild;
    assert.equal(layer?.localName, "gallery-marks", "the layer, after the body");
    assert.equal(layer.shadowRoot, null, "its shadow root closed");
    assert.equal(layer.childNodes.length, 0, "nothing of it in the page's tree");
    window.document.querySelector("#live").append("");
    await wait(300);
    assert.equal(sent.filter((message) => message.type === "places").length, before, "the layer's coming no change of the page's");
    told({ type: "marks", list: [["k0", "one", 0]] });
    told({ type: "marks", list: "k0" });
    await wait(50);
    assert.ok(window.document.querySelectorAll("gallery-marks").length === 1, "one layer, whatever is told");
    // A press on the marked words: their key; elsewhere: "".
    const p = window.document.querySelector("#b");
    p.dispatchEvent(new window.MouseEvent("click", { bubbles: true, clientX: 5, clientY: 45, button: 0 }));
    assert.equal(sent.at(-1).type, "hit");
    assert.equal(sent.at(-1).key, "k0");
    p.dispatchEvent(new window.MouseEvent("click", { bubbles: true, clientX: 500, clientY: 45, button: 0 }));
    assert.deepEqual([sent.at(-1).type, sent.at(-1).key], ["hit", ""]);
    // W2: the selection's hint (which of how many places of its words, its element's path); words at two places and no context:
    // it cannot tell (drawn nowhere), each place listed with its words, context and the hint a note there would keep; the
    // hint's place and path tell them apart, a path elsewhere does not.
    assert.equal(JSON.stringify([select.hint.of, select.hint.occurrence, select.hint.path]), JSON.stringify([2, 0, [["p", 0]]]), JSON.stringify(select.hint));
    told({ type: "find", gen: 6, anchors: [["k0", "一些字", "", ""], ["k1", "一些字", "", "", { of: 2, rival: 0, reach: -1, occurrence: 1, path: [["p", 1]] }], ["k2", "一些字", "", "", { of: 2, rival: 0, reach: -1, occurrence: 1, path: [["p", 0]] }]] });
    await wait(150);
    const sixKeys = new Set(["k0", "k1", "k2"]);
    places = cleanPlaces(sent.filter((message) => message.type === "places").at(-1), sixKeys, 6);
    assert.deepEqual([places.places.get("k0").state, places.places.get("k0").count, places.places.get("k0").rects, places.places.get("k1").state, places.places.get("k1").rects[0].y, places.places.get("k2").state], ["ambiguous", 2, [], "found", 40, "ambiguous"]);
    const listed = cleanCandidates(sent.filter((message) => message.type === "candidates").at(-1), sixKeys, 6);
    assert.deepEqual(listed.get("k0").map((place) => [place.quote, place.suffix.slice(0, 1), place.hint.occurrence, place.hint.path, place.rects[0].y]), [["一些字", "。", 0, [["p", 0]], 20], ["一些字", "又", 1, [["p", 1]], 40]], "each place, its context and hint");
    assert.equal(listed.has("k1"), false, "one found as it is: no candidates");
    // Told by another window, or of another origin: nothing.
    const count = sent.length;
    const stranger = new window.MessageEvent("message", { data: { gallery: "web-host", type: "find", gen: 9, anchors: [["k0", "标题", "", ""]] }, origin: HOST });
    window.dispatchEvent(stranger);
    await wait(100);
    assert.equal(sent.filter((message) => message.type === "places" && message.gen === 9).length, 0, "a find of no host's: nothing");
    // The host's window and origin on an event the page made itself (not trusted): nothing either (hi-inplace, 6.2 item 8).
    const forged = new window.MessageEvent("message", { data: { gallery: "web-host", type: "find", gen: 8, anchors: [["k0", "标题", "", ""]] }, origin: HOST });
    Object.defineProperty(forged, "source", { value: host });
    window.dispatchEvent(forged);
    await wait(100);
    assert.equal(sent.filter((message) => message.type === "places" && message.gen === 8).length, 0, "a find on an event the page made: nothing");
    assert.ok(sent.length >= count);
    // A find out of its bounds: nothing changed.
    told({ type: "find", gen: 5, anchors: [["k".repeat(40), "标题", "", ""]] });
    await wait(100);
    assert.equal(sent.filter((message) => message.type === "places" && message.gen === 5).length, 0, "a key past its bound: refused");
    assert.ok(sent.every((message) => !JSON.stringify(message).includes("改")), "nothing of a note's text is ever in what it says");
    dom.window.close();
  }

  // ---------- W4b: the frame's word of a paragraph, and a paragraph's words shown where they stand ----------
  {
    const HOST = "http://127.0.0.1:4800";
    const dom = new JSDOM(`<!doctype html><body><h1>套餐</h1><p id="m">适合团队，预算<strong class="hot">五万</strong>元。</p><p id="n">另一段<b>粗</b>字</p></body>`, { url: "http://127.0.0.1:5555/c/cap/fp-aaa/page.html", runScripts: "outside-only", pretendToBeVisual: true });
    const { window } = dom;
    window.Range.prototype.getClientRects = function () {
      return [{ left: this.startOffset * 10, top: 20, width: 30, height: 18 }];
    };
    const sent = [];
    const host = { location: { origin: HOST }, postMessage: (message) => sent.push(message) };
    Object.defineProperty(window, "parent", { value: host, configurable: true });
    const gestures = [];
    runNotes(window, HOST, gestures);
    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    const told = (message) => {
      const event = new window.MessageEvent("message", { data: { gallery: "web-host", ...message }, origin: HOST });
      Object.defineProperty(event, "source", { value: host });
      dispatchTrusted(window, event);
    };
    told({ type: "picking", on: true }); // a selection said only while 批注 is on (hi-pick, 80)
    const paragraph = window.document.querySelector("#m");
    const range = window.document.createRange();
    range.setStart(paragraph.firstChild, 5);
    range.setEnd(paragraph.lastChild, 1);
    window.getSelection().addRange(range);
    window.document.dispatchEvent(new window.Event("selectionchange"));
    await wait(200);
    const select = gestures.filter((message) => message.type === "select").at(-1);
    assert.equal(select.quote, "预算五万元", JSON.stringify(select));
    // Its run: webRun's of the DOM (the server's reading of a tree alike: tests/unit/web-target.mjs), as the host takes it.
    const read = {
      tag: (node) => (node && node.nodeType === 1 ? String(node.localName).toLowerCase() : null),
      text: (node) => (node && node.nodeType === 3 ? node.data : null),
      attributes: (node) => Array.from(node.attributes ?? [], (attribute) => [String(attribute.name).toLowerCase(), attribute.value]),
      children: (node) => node.childNodes ?? [],
      html: (node) => Boolean(node) && node.nodeType === 1 && node.namespaceURI === "http://www.w3.org/1999/xhtml",
      parent: (node) => node.parentNode || null,
    };
    const run = webRun(paragraph.firstChild, read, RUN_BOUNDS);
    assert.equal(JSON.stringify(select.run), JSON.stringify({ signature: "#<strong>#</strong>#", marks: run.marks, words: run.words }), "its signature, marks and words: webRun's of the DOM");
    assert.equal(JSON.stringify(cleanSelect(select).run), JSON.stringify(select.run), "as the host takes it");
    assert.equal(cleanSelect({ ...select, run: { ...select.run, signature: "<script>" } }).run, undefined, "a run of no shape: left out");
    assert.equal(cleanSelect({ ...select, run: { ...select.run, marks: [-1] } }).run, undefined);
    assert.notEqual(cleanSelect(select), null, "the select kept all the same");
    // A paragraph's retext: each text where all are the before; a signature or a before not the page's: nothing.
    const retexted = async (message) => {
      told({ type: "retext", ...message });
      await wait(60);
      return sent.filter((each) => each.type === "retexted" && each.id === message.id).at(-1)?.ok;
    };
    const at = { quote: select.quote, prefix: select.prefix, suffix: select.suffix, hint: select.hint };
    assert.equal(await retexted({ id: 1, ...at, signature: "#<b>#</b>#", before: ["适合团队，预算", "五万", "元。"], after: ["适合团队，预算", "六万", "元。"] }), false, "another signature");
    assert.equal(await retexted({ id: 2, ...at, signature: "#<strong>#</strong>#", before: ["适合团队，预算", "八万", "元。"], after: ["适合团队，预算", "六万", "元。"] }), false, "a before not the page's");
    assert.equal(await retexted({ id: 3, ...at, signature: "#<strong>#</strong>#", before: ["适合团队，预算", "五万"], after: ["适合团队，预算", "六万"] }), false, "fewer texts than its paragraph");
    assert.equal(paragraph.innerHTML, '适合团队，预算<strong class="hot">五万</strong>元。', "none of them changed it");
    assert.equal(await retexted({ id: 4, ...at, signature: "#<strong>#</strong>#", before: ["适合团队，预算", "五万", "元。"], after: ["适合团队，预算", "六万", "元。"] }), true);
    assert.equal(paragraph.innerHTML, '适合团队，预算<strong class="hot">六万</strong>元。', "the bold's words, the bold as it was");
    // 撤销: by its ref, the same texts.
    assert.equal(await retexted({ id: 5, ref: 4, before: ["适合团队，预算", "六万", "元。"], after: ["适合团队，预算", "五万", "元。"] }), true);
    assert.equal(paragraph.innerHTML, '适合团队，预算<strong class="hot">五万</strong>元。');
    assert.equal(await retexted({ id: 6, ref: 4, before: ["x"], after: ["y"] }), false, "a ref's texts, so many");
    assert.equal(window.document.querySelector("#n").innerHTML, "另一段<b>粗</b>字", "the other paragraph untouched");
    // hi-put: a write that dropped the paragraph's emptied bold. The page shows it so already (the bold gone, two texts side by
    // side): found by the signature after the write (`written`, runWritten's), its texts those whose after is not "".
    const other = window.document.querySelector("#n");
    other.querySelector("b").remove();
    const otherRange = window.document.createRange();
    otherRange.setStart(other.firstChild, 0);
    otherRange.setEnd(other.lastChild, 1);
    window.getSelection().removeAllRanges();
    window.getSelection().addRange(otherRange);
    window.document.dispatchEvent(new window.Event("selectionchange"));
    await wait(200);
    const otherSelect = gestures.filter((message) => message.type === "select").at(-1);
    assert.equal(otherSelect.quote, "另一段字", JSON.stringify(otherSelect));
    const there = { quote: otherSelect.quote, prefix: otherSelect.prefix, suffix: otherSelect.suffix, hint: otherSelect.hint };
    const dropWords = { signature: "#<b>#</b>#", before: ["另一段", "粗", "字"], after: ["另两段", "", "字"] };
    assert.equal(await retexted({ id: 7, ...there, ...dropWords }), false, "no `written`: the signature before it, not the page's");
    assert.equal(await retexted({ id: 8, ...there, ...dropWords, written: "#" }), false, "a `written` not the page's");
    assert.equal(await retexted({ id: 9, ...there, ...dropWords, written: 7 }), false, "a `written` of no shape");
    assert.equal(await retexted({ id: 10, ...there, ...dropWords, before: ["另一段", "粗", "x"], written: "##" }), false, "a before not the page's");
    assert.equal(other.innerHTML, "另一段字", "none of them changed it");
    assert.equal(await retexted({ id: 11, ...there, ...dropWords, written: "##" }), true);
    assert.equal(other.innerHTML, "另两段字", "the words the write left, where they stand");
    assert.equal(paragraph.innerHTML, '适合团队，预算<strong class="hot">五万</strong>元。', "the first paragraph untouched");
    dom.window.close();
  }

  // ---------- the folder runtime: the route, the file id through a rename, a move, the bin and back ----------
  {
    const TOKEN = "f".repeat(32);
    const root = path.join(temporary, "folder");
    await write(path.join(root, "page.html"), "<!doctype html><html><head><title>网页</title></head><body><p>这里有一段要改的字。</p><p id=x></p><script>document.getElementById('x').textContent = '脚本写的字'</script></body></html>");
    await write(path.join(root, "gallery.html"), '<!doctype html><html><head><meta name="gallery:format" content="1"><meta name="gallery:id" content="g-1"><title>G</title></head><body><main class="doc-page"><h1 class="doc-title">G</h1><p>x</p></main></body></html>');
    await write(path.join(root, "sub", "keep.txt"), "x");
    const quiet = { warn() {}, info() {} };
    const lifecycle = createDocumentLifecycle({ files: sharedFileRegistry(), states: createDocumentStates(), logger: quiet });
    const runtime = createFolderRuntime({ id: `fp-${newFolderId()}`, root, state: path.join(temporary, "folder-state"), watch: false, token: TOKEN, logger: quiet, lifecycle });
    await runtime.ready;
    const server = http.createServer((request, response) => runtime.handle(request, response, (error) => { response.statusCode = 500; response.end(String(error?.stack ?? error)); }));
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const origin = `http://127.0.0.1:${server.address().port}`;
    const idAt = (relative) => runtime.store().list().find((doc) => doc.path === relative)?.id ?? null;
    const route = `${origin}/__gallery/edit/annotations`;
    const get = (slug, { as = "", token = TOKEN } = {}) => fetch(`${route}?slug=${encodeURIComponent(slug)}${as ? `&as=${as}` : ""}`, { headers: { "X-Gallery-Token": token } }).then(async (response) => [response.status, await response.json()]);
    const post = (body, { token = TOKEN } = {}) => fetch(route, { method: "POST", headers: { "Content-Type": "application/json", Origin: origin, "X-Gallery-Token": token }, body: JSON.stringify(body) }).then(async (response) => [response.status, await response.json()]);
    try {
      const doc = idAt("page.html");
      assert.ok(doc);
      assert.deepEqual(await get(doc), [200, { ok: true, kind: "web", version: "", items: [] }], "none yet");
      assert.equal((await get(doc, { token: "x" }))[0], 403, "a read with no token: refused");
      assert.equal((await post({ slug: doc, put: { id: "aaaa0001", text: "x", anchor: { kind: "web", quote: "要改的字" } } }, { token: "x" }))[0], 403, "a write with no token: refused");
      const [status, made] = await post({ slug: doc, put: { id: "aaaa0001", text: "改成“要修改的字”", anchor: { kind: "web", quote: "要改的字", prefix: "这里有一段", suffix: "。" } } });
      assert.equal(status, 200, JSON.stringify(made));
      assert.deepEqual([made.items[0].anchor.source.line, made.items[0].anchor.static], [1, true], "the line of a static text");
      await post({ slug: doc, put: { id: "aaaa0002", text: "脚本写的也要改", anchor: { kind: "web", quote: "脚本写的字", prefix: "", suffix: "" } } });
      const [, listed] = await get(doc, { as: "notes" });
      assert.deepEqual(listed.items.map((item) => [item.id, item.line, item.state]), [["aaaa0001", 1, "found"], ["aaaa0002", null, "dynamic"]]);
      // A Gallery document's notes are its engine's, as before.
      const gallery = idAt("gallery.html");
      assert.equal((await get(gallery))[1].kind, undefined, "a Gallery document's: its engine's answer");
      assert.equal((await post({ slug: gallery, put: { id: "aaaa0003", text: "x", anchor: { kind: "web", quote: "x" } } }))[0], 400, "a plain page's note is none of a Gallery document's");
      // Kept in its state by the file id: renamed, moved, deleted to the bin and back, still there.
      const kept = () => get(doc, { as: "notes" }).then(([, answer]) => answer.items?.map((item) => item.id) ?? answer);
      assert.equal((await lifecycle.rename(runtime.side(), { fileId: doc, name: "首页" })).to, "首页.html");
      await runtime.refresh?.();
      assert.equal(idAt("首页.html"), doc, "its file id kept");
      assert.deepEqual(await kept(), ["aaaa0001", "aaaa0002"], "renamed: its notes with it");
      assert.equal((await lifecycle.move(runtime.side(), { fileId: doc, to: "sub" })).moved, true);
      assert.deepEqual(await kept(), ["aaaa0001", "aaaa0002"], "moved: its notes with it");
      const binned = await lifecycle.remove(runtime.side(), { fileId: doc });
      assert.equal(binned.ok, true, JSON.stringify(binned));
      const back = await lifecycle.restore(runtime.side(), { undo: binned.undo });
      assert.equal(back.docs[0].id, doc, JSON.stringify(back));
      assert.deepEqual(await kept(), ["aaaa0001", "aaaa0002"], "deleted and back: its notes with it");

    } finally {
      server.close();
      server.closeAllConnections?.();
      await runtime.close();
    }
  }
  // ---------- gallery notes <a plain page>, no server running: the light mount's answer, every field with --json ----------
  {
    const file = path.join(temporary, "loose", "网页.html");
    await write(file, "<!doctype html><html><head><title>网页</title></head><body><p>这里有一段要改的字。</p><p id=x></p><script>document.getElementById('x').textContent = '脚本写的字'</script></body></html>");
    const { fileNamed } = await import("../../src/cli/markdown-docs.mjs");
    const { askFileNotes } = await import("../../src/cli/notes.mjs");
    const doc = await fileNamed(file, { loose: true });
    assert.deepEqual([doc.format, Boolean(doc.docId)], ["web-html", true], JSON.stringify(doc));
    const made = await askFileNotes(doc, { put: { id: "bbbb0001", text: "改成“要修改的字”", anchor: { kind: "web", quote: "要改的字", prefix: "这里有一段", suffix: "。" } } });
    assert.deepEqual([made.served, made.answer.ok], [false, true], JSON.stringify(made));
    assert.equal((await askFileNotes(doc, { put: { id: "bbbb0002", text: "脚本写的也要改", anchor: { kind: "web", quote: "脚本写的字", prefix: "", suffix: "" } } })).answer.ok, true);
    const cli = path.resolve("src/cli/bin.mjs");
    const env = { ...process.env, GALLERY_NO_BROWSER: "1", GALLERY_NO_SYSTEM_OPEN: "1" };
    const plain = spawnSync(process.execPath, [cli, "notes", file], { env, encoding: "utf8", timeout: 60000 });
    assert.equal(plain.status, 0, plain.stderr);
    assert.match(plain.stdout, /有 2 条未处理的批注：/);
    assert.match(plain.stdout, /源码：第 1 行/);
    assert.match(plain.stdout, /源码：页面脚本生成的字，源码里没有/);
    assert.match(plain.stdout, /前后文：…这里有一段【要改的字】。…/);
    assert.match(plain.stdout, /建议：改成“要修改的字”/);
    // The same in English on a system of another language (MF-16c: the file language; GALLERY_LANGUAGE=en here): its labels, its
    // source's words, its context; --json the same fields in both.
    const englishEnv = { ...env, GALLERY_LANGUAGE: "en" };
    const english = spawnSync(process.execPath, [cli, "notes", file], { env: englishEnv, encoding: "utf8", timeout: 60000 });
    assert.equal(english.status, 0, english.stderr);
    assert.match(english.stdout, /has 2 open annotations:/);
    assert.match(english.stdout, /source: line 1, column \d+/);
    assert.match(english.stdout, /source: words a script of the page writes, not in its source/);
    assert.match(english.stdout, /context: …这里有一段\[要改的字\]。…/);
    assert.match(english.stdout, /quote: “要改的字”/);
    assert.match(english.stdout, /suggestion: 改成“要修改的字”/);
    assert.match(english.stdout, /^提示：mark the ones you have acted on together: gallery notes done /m);
    assert.ok(!/源码|原文|前后文|建议|提示|批注/.test(english.stdout.replace(/^提示：/gm, "")), english.stdout);
    const { webNoteLines, webSourceWords } = await import("../../src/cli/notes.mjs");
    assert.deepEqual(["gone", "unread", "dynamic"].map((state) => webSourceWords({ line: null, state }, "en")), ["the file changed: its source no longer has these words", "the source was not read (over 2 MB, not UTF-8 or too slow): find them by their words and the words around them", "words a script of the page writes, not in its source (find them by their words and the words around them)"]);
    assert.deepEqual(["gone", "unread"].map((state) => webSourceWords({ line: null, state }, "zh")), ["文件改过，源码里找不到这段字了", "源文件没有读（超过 2 MB、不是 UTF-8 或太费时），按原文和前后文找"]);
    assert.equal(webSourceWords({ line: 3, column: 7 }, "en"), "line 3, column 7");
    assert.deepEqual(webNoteLines("页.html", { title: "页", items: [] }, "en"), ["页.html (页) has no annotations."]);
    assert.equal(webNoteLines("x.html", { title: "x.html", items: [{ id: "cccc0001", quote: "a", prefix: "", suffix: "", text: "b", line: 1, column: 1, done: true }] }, "en")[0], "x.html has 1 annotation, 1 completed:", "an item of before: its done read as resolved (W6)");
    assert.equal(webNoteLines("x.html", { title: "x.html", items: [], hidden: { resolved: 3 } }, "zh")[0], "x.html没有未处理的批注（3 条已完成，--all 全部列出）。");
    const englishJson = spawnSync(process.execPath, [cli, "notes", file, "--json"], { env: englishEnv, encoding: "utf8", timeout: 60000 });
    assert.deepEqual(Object.keys(JSON.parse(englishJson.stdout)).sort(), ["document", "file", "kind", "notes", "title"], "--json: the same fields");
    const json = spawnSync(process.execPath, [cli, "notes", file, "--json"], { env, encoding: "utf8", timeout: 60000 });
    assert.equal(json.status, 0, json.stderr);
    const parsed = JSON.parse(json.stdout);
    assert.deepEqual([parsed.kind, path.resolve(parsed.file)], ["web", path.resolve(file)]);
    assert.deepEqual(Object.keys(parsed.notes[0]).sort(), ["column", "created", "id", "line", "offset", "prefix", "quote", "source", "status", "suffix", "text", "updated", "version"]);
    assert.deepEqual(parsed.notes.map((note) => [note.id, note.line, note.source]), [["bbbb0001", 1, "found"], ["bbbb0002", null, "dynamic"]]);
    const done = spawnSync(process.execPath, [cli, "notes", "done", file, "bbbb0001"], { env, encoding: "utf8", timeout: 60000 });
    assert.equal(done.status, 0, done.stderr);
    assert.match(done.stdout, /^已把 1 条批注标为已完成：bbbb0001$/m, "W6: done puts it in 已完成 (2026-12-16: no 待你确认)");
    assert.match(done.stdout, /^提示：页面上它们在「已完成」里/m);
    const again = JSON.parse(spawnSync(process.execPath, [cli, "notes", file, "--json"], { env, encoding: "utf8", timeout: 60000 }).stdout);
    assert.deepEqual([again.notes.map((note) => note.id), again.hidden], [["bbbb0002"], { resolved: 1 }], "gallery notes: the open ones, the done one counted");
    const listedAll = JSON.parse(spawnSync(process.execPath, [cli, "notes", file, "--all", "--json"], { env, encoding: "utf8", timeout: 60000 }).stdout);
    assert.deepEqual([listedAll.notes.map((note) => note.status), listedAll.hidden], [["resolved", "open"], undefined], "--all: every one, where it stands");
    const plainAll = spawnSync(process.execPath, [cli, "notes", file, "--all"], { env, encoding: "utf8", timeout: 60000 });
    assert.match(plainAll.stdout, /有 2 条批注，其中 1 条已完成：/);
    assert.match(plainAll.stdout, /^1\. bbbb0001  已完成$/m);
    const openOnly = spawnSync(process.execPath, [cli, "notes", file], { env, encoding: "utf8", timeout: 60000 });
    assert.match(openOnly.stdout, /有 1 条未处理的批注（另有 1 条已完成，--all 全部列出）：/);
    // The reader restores it with a word (恢复为未处理; as 没改好 sent before 2026-12-16): open again, the word listed under it and copied.
    assert.equal((await askFileNotes(doc, { reopen: ["bbbb0001"], again: "还是太长" })).answer.ok, true);
    const sentBack = spawnSync(process.execPath, [cli, "notes", file], { env, encoding: "utf8", timeout: 60000 });
    assert.match(sentBack.stdout, /^ {3}用户补充（上次没改好）：还是太长$/m, sentBack.stdout);
    assert.equal(JSON.parse(spawnSync(process.execPath, [cli, "notes", file, "--json"], { env, encoding: "utf8", timeout: 60000 }).stdout).notes[0].again, "还是太长");
    await askFileNotes(doc, { done: ["bbbb0001"] });
    // done, --undo and remove said in English too (MF-16c).
    const marked = spawnSync(process.execPath, [cli, "notes", "done", file, "bbbb0002"], { env: englishEnv, encoding: "utf8", timeout: 60000 });
    assert.equal(marked.status, 0, marked.stderr);
    assert.match(marked.stdout, /^Marked 1 annotation completed: bbbb0002$/m);
    assert.match(marked.stdout, /^提示：the page lists them under Completed/m);
    assert.match(marked.stdout, /^提示：Gallery is not running, so annotations\.json was written directly/m);
    const unmarked = spawnSync(process.execPath, [cli, "notes", "done", file, "bbbb0002", "--undo"], { env: englishEnv, encoding: "utf8", timeout: 60000 });
    assert.match(unmarked.stdout, /^Put 1 annotation back to open: bbbb0002$/m, unmarked.stderr);
    // remove --done takes the completed ones (W6): the Agent's done one with them.
    const removed = spawnSync(process.execPath, [cli, "notes", "remove", file, "--done"], { env: englishEnv, encoding: "utf8", timeout: 60000 });
    assert.equal(removed.status, 0, removed.stderr);
    assert.match(removed.stdout, /^Deleted 1 annotation of .*网页\.html:\n {2}bbbb0001 {2}/m, removed.stdout);
    assert.match(removed.stdout, /^提示：Gallery is not running, so annotations\.json was written directly; no page is open, so there is no Undo\.$/m);
    const none = spawnSync(process.execPath, [cli, "notes", "remove", file, "--done"], { env: englishEnv, encoding: "utf8", timeout: 60000 });
    assert.match(none.stdout, /has no completed annotations: nothing deleted\./, none.stdout);
    const data = path.join(temporary, "loose", "数据.csv");
    await write(data, "a,b\n1,2\n");
    const refused = spawnSync(process.execPath, [cli, "notes", data], { env, encoding: "utf8", timeout: 60000 });
    assert.ok(refused.status === 1 && refused.stderr.includes("批注只有 Gallery 文档、普通网页和 Markdown 有"), refused.stderr);
  }
} finally {
  stopPool();
  await fs.rm(temporary, { recursive: true, force: true }).catch(() => {});
}
console.log("web-notes: ok");
