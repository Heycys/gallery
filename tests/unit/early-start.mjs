import "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import * as esbuild from "esbuild";
import { JSDOM } from "jsdom";
import { projectRoot } from "../../src/shared/paths.mjs";
import { earlyScript, withEarlyScript } from "../../src/workbench/early-script.mjs";

// The workbench's page's first script (docs/workbench.md "Starting"): what it is made of and where it stands in the page; what it asks
// for and begins by the address (src/workbench/app/early/start.ts); what the workbench takes of it (taken.ts). In a real browser:
// earlyStart (tests/browser/scenarios/early-start.mjs).

const app = path.join(projectRoot, "src", "workbench", "app");
const built = await earlyScript();
assert.ok(built.files.every((file) => file.startsWith(path.join(projectRoot, "src") + path.sep)), `it holds no package: ${built.files.join(", ")}`);
assert.ok(built.text.length < 9000, `it is in every page, so it stays small: ${built.text.length} bytes`);

// Where it stands: the first script, before what Vite adds (the stylesheet, the module) and the source's own module.
const source = fs.readFileSync(path.join(app, "index.html"), "utf8");
const page = withEarlyScript(source, built.text);
assert.ok(page.indexOf("<script>") > page.indexOf("<meta charset") && page.indexOf("<script>") < page.indexOf("<title>"), "right after the charset");
assert.equal(page.replace(/\n {4}<script>[\s\S]*?<\/script>/, ""), source, "nothing else changed");
assert.match(withEarlyScript('<meta charset="utf-8"><p>', 'a("</script>$&<!--")'), /<script>a\("<\\\/script>\$&<\\!--"\)<\/script><p>$/, "nothing in it ends the script, and $ is no pattern");
assert.throws(() => withEarlyScript("<p>", "1"), /no <meta charset>/);

const FOLDER = `fp-${"a".repeat(26)}`, FILE = "b".repeat(26);
const taken = await esbuild.build({ stdin: { contents: 'export * from "./early/taken.ts"', resolveDir: app, loader: "ts" }, bundle: true, format: "iife", globalName: "taken", write: false });

// The page at `hash` with the script run: what was asked, in turn, and what it left.
async function start(hash, { answers = {}, stored = {}, search = "", moves = true, mini = false, wide = true } = {}) {
  const asked = [];
  const known = { "/__gallery/workspace/outline": { ok: true, folders: {} }, "/__gallery/workspace/resolve?page=k3xv9q2a": { ok: true, entry: `~${FOLDER}/${FILE}` },
    [`/~${FOLDER}/__gallery/folder/doc?id=${encodeURIComponent("周报-k3xv9q2a")}`]: { ok: true, doc: { id: FILE, name: "周报.md" } }, [`/~${FOLDER}/__gallery/folder/doc?id=${FILE}`]: { ok: true, doc: { id: FILE, name: "周报.md" } }, ...answers };
  const dom = new JSDOM('<!DOCTYPE html><html><head></head><body><div id="root"></div><div class="view"></div></body></html>', {
    url: `http://127.0.0.1:8080/${search}${hash ? `#${encodeURI(hash)}` : ""}`, runScripts: "outside-only", pretendToBeVisual: true,
    beforeParse(window) {
      window.fetch = async (address) => { asked.push(address); const answer = known[address]; if (answer === undefined) throw new TypeError("Failed to fetch"); return { json: async () => answer }; };
      window.matchMedia = () => ({ matches: !wide });
      if (mini) window.galleryDesktop = { windowKind: "mini" };
      if (moves) window.Element.prototype.moveBefore = function (node, child) { this.insertBefore(node, child); };
      for (const [key, value] of Object.entries(stored)) window.localStorage.setItem(key, JSON.stringify(value));
    },
  });
  const { window } = dom;
  window.eval(built.text);
  const early = window.galleryEarly;
  await early.outline;
  const doc = await early.doc;
  await new Promise((resolve) => setTimeout(resolve, 5));
  window.eval(taken.outputFiles[0].text.replace(/^"use strict";\s*var taken/, "globalThis.taken"));
  return { window, early, doc, asked, taken: window.taken, frame: window.document.querySelector("body > iframe"), view: window.document.querySelector(".view"), close: () => window.close() };
}
const PAGE = `/~${FOLDER}/generated/${FILE}.html`;

// A document's address, whole or short: the outline first, which file it is, its page begun where the report area will be.
for (const hash of [`~${FOLDER}/周报-k3xv9q2a`, "以前的名字-k3xv9q2a", `~${FOLDER}/周报-k3xv9q2a/b-1`]) {
  const at = await start(hash);
  assert.equal(at.asked[0], "/__gallery/workspace/outline", "the sidebar's data asked for first");
  assert.equal(at.frame?.getAttribute("src"), PAGE, `${hash}: its page`);
  assert.match(at.frame.style.cssText, /left: 270px; top: 44px;.*opacity: 0; pointer-events: none/);
  assert.equal(at.doc.doc.id, FILE);
  at.close();
}
// The report area by the sidebar kept in the browser: as wide as it was left, none folded, on a narrow window or in the small window.
for (const [options, left] of [[{ stored: { "gallery/workbench:sidebar": { expanded: true, width: 320 } } }, 320], [{ stored: { "gallery/workbench:sidebar": { expanded: true, width: 9000 } } }, 480],
  [{ stored: { "gallery/workbench:sidebar": { expanded: false, width: 320 } } }, 0], [{ wide: false }, 0], [{ mini: true }, 0]]) {
  const at = await start(`~${FOLDER}/周报-k3xv9q2a`, options);
  assert.equal(at.frame.style.left, `${left}px`, JSON.stringify(options));
  at.close();
}
// Another view of it, where the address says no block (a block is the document view's).
for (const [hash, src] of [[`~${FOLDER}/周报-k3xv9q2a?view=source`, `${PAGE}?view=source`], [`~${FOLDER}/周报-k3xv9q2a?view=source&line=3`, `${PAGE}?view=source`], [`~${FOLDER}/周报-k3xv9q2a/b-1?view=source`, PAGE]]) {
  const at = await start(hash);
  assert.equal(at.frame.getAttribute("src"), src, hash);
  at.close();
}
// Nothing begun: no address, a page of one's own, an extension's entry, a file with no record, a document not there, the server away, a
// window made ready for a tab with nothing written of it yet (?waiting=1), a browser that would load a moved frame again.
for (const [hash, options, asks] of [["", {}, 1], ["@home", {}, 1], ["~notion/e-1", {}, 1], [`~${FOLDER}?file=a.pdf`, {}, 1], ["没有-zzzzzzz9", { answers: { "/__gallery/workspace/resolve?page=zzzzzzz9": { ok: true, entry: null } } }, 2],
  [`~${FOLDER}/没有-zzzzzzz9`, { answers: { [`/~${FOLDER}/__gallery/folder/doc?id=${encodeURIComponent("没有-zzzzzzz9")}`]: { ok: false, reason: "missing" } } }, 2], [`~${FOLDER}/周报-aaaaaaaa`, {}, 2],
  [`~${FOLDER}/周报-k3xv9q2a`, { search: "?waiting=1" }, 1], ["", { search: "?waiting=1" }, 1], [`~${FOLDER}/周报-k3xv9q2a`, { moves: false }, 2]]) {
  const at = await start(hash, options);
  assert.equal(at.frame, null, `${hash} ${JSON.stringify(options)}: no page begun`);
  assert.equal(at.asked.length, asks, `${hash}: ${at.asked.join(" ")}`);
  at.close();
}
// A tab of another window (?handoff=, or ?waiting= in the window made ready for it: windowHandoff.ts): its page begun with the reader's
// place of the record, waiting behind as the report area has such a page wait; no record, or none with a place, as any address.
const ID = "abcdefghijklmnopqrst", HANDOFF = `gallery-workbench:handoff:${ID}`, VIEW = { x: 0, y: 480, unit: "p9", offset: 4 };
const handedOver = (name, view = VIEW) => ({ search: `?${name}=${ID}`, stored: { [HANDOFF]: { v: 1, id: ID, at: 1, hash: "x", view } } });
for (const name of ["handoff", "waiting"]) {
  const at = await start(`~${FOLDER}/周报-k3xv9q2a`, handedOver(name));
  assert.equal(at.frame?.getAttribute("src"), PAGE, name);
  assert.deepEqual(JSON.parse(at.frame.getAttribute("data-view")), VIEW, `${name}: where the reader was`);
  assert.ok(at.frame.hasAttribute("data-pending") && at.frame.hasAttribute("data-no-focus"), `${name}: shown once drawn there, the caret back with the focus`);
  assert.equal(at.taken.earlyPage(PAGE, at.view, { ...VIEW }), at.frame, `${name}: taken, wanted at that place`);
  at.close();
}
for (const options of [handedOver("handoff", null), { search: "?handoff=1" }]) {
  const at = await start(`~${FOLDER}/周报-k3xv9q2a`, options);
  assert.ok(at.frame && !at.frame.hasAttribute("data-view") && !at.frame.hasAttribute("data-pending"), JSON.stringify(options));
  assert.equal(at.taken.earlyPage(PAGE, at.view), at.frame);
  at.close();
}
// Wanted at another place than it was begun at: loaded anew.
for (const left of [null, { x: 0, y: 500 }]) {
  const at = await start(`~${FOLDER}/周报-k3xv9q2a`, handedOver("handoff"));
  assert.equal(at.taken.earlyPage(PAGE, at.view, left), null);
  assert.equal(at.window.document.querySelector("iframe"), null);
  at.close();
}
// The window made ready takes a tab: its page kept for the handoff it was begun for, gone for another's (the words or the place changed since).
{
  const at = await start(`~${FOLDER}/周报-k3xv9q2a`, handedOver("waiting"));
  at.taken.keepEarly(ID);
  assert.ok(at.frame.isConnected, "its own");
  at.taken.keepEarly("t".repeat(20));
  assert.ok(!at.frame.isConnected, "another's: nothing old is shown");
  assert.equal(at.taken.earlyPage(PAGE, at.view, VIEW), null);
  at.close();
  const own = await start(`~${FOLDER}/周报-k3xv9q2a`);
  own.taken.keepEarly(ID);
  assert.ok(own.frame.isConnected, "a window that waits for nothing: its own page stays");
  own.close();
}
// The theme picked is on <html> at once; none picked, or something else kept there: the system's.
for (const [theme, shown] of [["dark", "dark"], ["light", "light"], [null, null], ["blue", null]]) {
  const at = await start("", { stored: { "gallery/workbench:theme": theme } });
  assert.equal(at.window.document.documentElement.getAttribute("data-theme"), shown);
  at.close();
}

// What the workbench takes: each thing once; an answer the server refused, or of another address, is none.
{
  const at = await start(`~${FOLDER}/周报-k3xv9q2a`);
  const own = async () => "its own";
  assert.deepEqual([(await at.taken.earlyOutline(own)).ok, await at.taken.earlyOutline(own)], [true, "its own"]);
  assert.equal(at.taken.earlyDoc("别的"), null, "said at once, no promise");
  assert.deepEqual([(await at.taken.earlyDoc(`~${FOLDER}/周报-k3xv9q2a`)).link, at.taken.earlyDoc(`~${FOLDER}/周报-k3xv9q2a`)], ["周报-k3xv9q2a", null]);
  const heard = [];
  // Said by the page before the workbench listened, and after it took the frame: heard once each, in turn.
  const says = (data) => at.window.dispatchEvent(new at.window.MessageEvent("message", { data, origin: "http://127.0.0.1:8080", source: at.frame.contentWindow }));
  says("ready");
  at.window.dispatchEvent(new at.window.MessageEvent("message", { data: "another's", source: at.window }));
  at.window.addEventListener("message", ({ data, source, origin }) => heard.push([data, Boolean(source), origin]));
  assert.equal(at.taken.earlyPage(PAGE, at.view), at.frame);
  assert.ok(at.frame.parentElement === at.view && !at.frame.hasAttribute("style") && !at.frame.hasAttribute("aria-hidden"), "in the report area, as any page of it");
  await Promise.resolve();
  says("state");
  assert.deepEqual(heard, [["ready", true, "http://127.0.0.1:8080"], ["state", true, "http://127.0.0.1:8080"]]);
  assert.equal(at.taken.earlyPage(PAGE, at.view), null, "once");
  at.close();
}
// Asked to be loaded anew before the workbench took it (its file written meanwhile, a page that does not follow by itself): what it shows
// is the old text, so it is not taken.
{
  const at = await start(`~${FOLDER}/周报-k3xv9q2a`);
  for (const type of ["state", "reload"]) at.window.dispatchEvent(new at.window.MessageEvent("message", { data: { protocol: "gallery/session", type }, origin: "null", source: at.frame.contentWindow }));
  assert.equal(at.taken.earlyPage(PAGE, at.view), null, "asked to be loaded anew: nothing old is shown");
  assert.equal(at.window.document.querySelector("iframe"), null);
  at.close();
}
for (const url of [`${PAGE}?view=source`, null]) {
  const at = await start(`~${FOLDER}/周报-k3xv9q2a`);
  assert.equal(at.taken.earlyPage(url, at.view), null);
  assert.equal(at.window.document.querySelector("iframe"), null, "another page wanted: this one is taken away");
  at.close();
}
{
  const at = await start("", { answers: { "/__gallery/workspace/outline": { ok: false, reason: "host" } } });
  assert.equal(await at.taken.earlyOutline(async () => "asked again"), "asked again", "a refusal is asked for again, and said as ever");
  at.close();
}
console.log("early start: the page's first script, what it begins, what the workbench takes");
