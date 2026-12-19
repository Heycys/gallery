import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { htmlOf, readPaste, readWords, tableClip, tableOf, tsvOf } from "../../src/shared/grid/clipboard.mjs";

// A table's clipboard (src/shared/grid/clipboard.mjs; docs/render.md "A table's controls"): its cells copied as TSV and as
// a table, a paste read as cells, a web page's or a spreadsheet's table first (a database's table reads it since U4; a data
// file's paste.mjs did already).
const { window } = new JSDOM("<!doctype html><html><body></body></html>");
const hadParser = globalThis.DOMParser;
globalThis.DOMParser = window.DOMParser;

// A paste's DataTransfer: its kinds and their contents.
const transfer = (kinds) => ({ types: Object.keys(kinds), getData: (kind) => kinds[kind] ?? "" });

// 1. Copied: TSV a spreadsheet reads (a cell of a tab, a line break or a quote in quotes), and a table of the same cells.
const block = [["任务", "说明"], ["写方案", "第一行\n第二行"], ['他说 "好"', "a\tb"], ["<b>&", ""]];
const words = tsvOf(block);
assert.equal(words, '任务\t说明\n写方案\t"第一行\n第二行"\n"他说 ""好"""\t"a\tb"\n<b>&\t');
assert.deepEqual(readWords(words), block, "its TSV read back: the same cells");
const html = htmlOf(block);
assert.match(html, /^<table><tbody><tr><td[^>]*>任务<\/td>/);
assert.match(html, /&lt;b&gt;&amp;/, "its words escaped");
assert.match(html, /第一行<br style="mso-data-placement:same-cell">第二行/, "a line break kept in its cell (Excel's same-cell break)");
assert.deepEqual(tableOf(html), block, "its table read back: the same cells");

// 2. Pasted: the clipboard's table, where it holds one; a web page's merged cells blank where they reach.
const merged = '<meta charset="utf-8"><table><tr><td rowspan="2">一期</td><td colspan="2">评审</td></tr><tr><td>写</td><td>测</td></tr></table>';
assert.deepEqual(readPaste(transfer({ "text/plain": "一期\t评审\n写\t测", "text/html": merged })), [["一期", "评审", ""], ["", "写", "测"]]);
// Its words alone where it holds no table (a text editor's), or one with words outside it (a page's paragraph).
assert.deepEqual(readPaste(transfer({ "text/plain": "a\tb\r\nc\td\r\n" })), [["a", "b"], ["c", "d"]]);
assert.deepEqual(readPaste(transfer({ "text/plain": "x\ty", "text/html": "<p>前言</p><table><tr><td>z</td></tr></table>" })), [["x", "y"]]);
// What the table copied itself: read from its words (its cells as copied, exactly), even with the system's CRLF.
tableClip.last = words;
assert.deepEqual(readPaste(transfer({ "text/plain": words.replace(/\n/g, "\r\n"), "text/html": "<table><tr><td>别的</td></tr></table>" })), block);
tableClip.last = "";
// Nothing: no cells.
assert.equal(readPaste(transfer({ "text/plain": "" })), null);
assert.equal(readPaste(transfer({ "text/plain": "\r\n" })), null);
assert.equal(readPaste(null), null);
assert.equal(readWords(""), null);

globalThis.DOMParser = hadParser;
window.close();
console.log("Checked a table's clipboard: copied as TSV and as a table, a paste read from its table first, its own copy from its words.");
