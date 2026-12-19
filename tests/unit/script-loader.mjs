import assert from "node:assert/strict";
import { JSDOM } from "jsdom";

// The editor's one loader of a script the page was served without (page/ui.mjs loadScript: the
// kit's tables and code scripts, KaTeX, mhchem): one load per address however often it is asked
// for, the promise saying whether the script is there once it has loaded, a failure forgotten so
// that the next call tries again, a script already there not loaded at all.
const dom = new JSDOM("<!doctype html><html><head></head><body></body></html>");
const saved = globalThis.document;
globalThis.document = dom.window.document;
const { loadScript, noteScript } = await import("../../src/editor/page/ui.mjs");
const scripts = () => [...document.head.querySelectorAll("script")];
const finish = (script, type) => script.dispatchEvent(new dom.window.Event(type));

let there = false;
assert.equal(await loadScript("/a.js", () => true), true, "already there: nothing loaded");
assert.equal(scripts().length, 0);

const first = loadScript("/a.js", () => there);
const second = loadScript("/a.js", () => there);
assert.equal(scripts().length, 1, "two asks, one script");
assert.equal(scripts()[0].getAttribute("src"), "/a.js");
assert.equal(scripts()[0].hasAttribute("data-doc-dev"), true, "the editor's own: an export drops it");
// In the order put in, as the kit's tags are (kit.mjs tagFrom): a kit file put after it that needs it (math.js, its mhchem,
// needs KaTeX), its own tag skipped as this file held already, runs after it, not as soon as it comes.
assert.equal(scripts()[0].async, false, "not async: runs before the kit's tags put after it");
there = true;
finish(scripts()[0], "load");
assert.deepEqual(await Promise.all([first, second]), [true, true], "loaded and there");
assert.equal(await loadScript("/a.js", () => there), true);
assert.equal(scripts().length, 1);

// Loaded but not what was wanted: false, and not tried again by itself.
const hollow = loadScript("/b.js", () => false);
finish(scripts().at(-1), "load");
assert.equal(await hollow, false);

// A failure leaves no script behind and the next call loads again; `before` runs once per load.
let before = 0;
const failing = loadScript("/c.js", () => false, { before: () => before++ });
loadScript("/c.js", () => false, { before: () => before++ });
assert.equal(before, 1, "before runs as the load starts, once");
const count = scripts().length;
finish(scripts().at(-1), "error");
assert.equal(await failing, false);
assert.equal(scripts().length, count - 1, "the failed script is taken out");
loadScript("/c.js", () => false, { before: () => before++ });
assert.equal(before, 2, "after a failure, a new load");
assert.equal(scripts().at(-1).getAttribute("src"), "/c.js");

// One load per file, by its path (5a-Y: a file of the kit run twice throws, its component registered already): an address
// with another query is the same file, and a script another put on the page, told by noteScript (page/kit.mjs, what a
// block made on the page brings), is waited for, not loaded again.
there = false;
const tagged = loadScript("/d.js?v=1", () => there);
loadScript("/d.js?v=2#x", () => there);
assert.equal(scripts().filter((script) => script.getAttribute("src").startsWith("/d.js")).length, 1, "another query: the same file, one script");
there = true;
finish(scripts().at(-1), "load");
assert.equal(await tagged, true);
there = false;
const brought = document.createElement("script");
brought.setAttribute("src", "/e.js?v=3");
document.head.append(brought);
noteScript(brought);
const waiting = loadScript("/e.js", () => there);
assert.equal(scripts().filter((script) => script.getAttribute("src").startsWith("/e.js")).length, 1, "a script put on the page and told: waited for, none added");
there = true;
finish(brought, "load");
assert.equal(await waiting, true);

if (saved === undefined) delete globalThis.document;
else globalThis.document = saved;
dom.window.close();
console.log("Checked the editor's script loader: one load per file (its path, its query left out, a script another put on the page and told waited for), the promise saying whether the script is there, a failure forgotten, a script already there left alone.");
