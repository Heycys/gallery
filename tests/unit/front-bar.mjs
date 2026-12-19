import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { view } from "../../src/formats/markdown/index.mjs";

// The property table of a local folder's Markdown page (src/editor/page/front-bar/, docs/folders.md "The properties") and
// the file read again after a pull (GET /__gallery/md/properties, `reload`), the page's own changes on their way meanwhile.
// A read of the file and a change of the page's own overlap: the read may give the front matter before that change or the
// one it wrote, and either can be answered before the change's own answer. What it read is never drawn over a bar the
// page's own changes drew since it was asked (the table shown as the file was some changes ago, the caret lost: scenario
// folderProperties, 5a-G); someone else's write it read is drawn, once the reader is out of the bar. The server is a mock:
// each change and each read held until the test answers it, the bars the Markdown view's own.

const FILES = {
  a: "---\ntitle: 测试\nfinished: false\npublic: false\n---\n\n正文。\n",
  b: "---\ntitle: 测试\nfinished: true\npublic: false\n---\n\n正文。\n",
  c: "---\ntitle: 测试\nfinished: true\npublic: true\n---\n\n正文。\n",
  d: "---\ntitle: 测试\nfinished: true\npublic: true\nstatus: 外面写的\n---\n\n正文。\n",
};
const barOf = (text) => view(text, { doc: "s1", name: "测试.md" }).frontMatter.bar;
const mdOf = (html) => /data-md="([0-9a-f]+)"/.exec(html)?.[1] ?? null;
const MD = Object.fromEntries(Object.entries(FILES).map(([name, text]) => [name, mdOf(barOf(text))]));
assert.equal(new Set(Object.values(MD)).size, 4, "four front matters, four bars");

const { window } = new JSDOM(`<!doctype html><html><head></head><body><main><div class="doc-header"><h1 class="doc-title">测试</h1>${barOf(FILES.a)}</div><p>正文。</p><p><button id="away">外面</button></p></main></body></html>`, { url: "http://127.0.0.1:8600/~fp-aaaaaaaaaaaaaaaaaaaaaaaaaa/generated/s1.html", pretendToBeVisual: true });
const names = ["window", "document", "Node", "Element", "HTMLElement", "MutationObserver", "KeyboardEvent", "MouseEvent", "getSelection", "sessionStorage", "localStorage", "requestAnimationFrame", "cancelAnimationFrame", "getComputedStyle", "location", "navigator", "CSS"];
const before = Object.fromEntries(names.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
for (const name of names) Object.defineProperty(globalThis, name, { value: name === "window" ? window : typeof window[name] === "function" && !/^[A-Z]/.test(name) ? window[name].bind(window) : window[name], configurable: true, writable: true });
const fetchBefore = globalThis.fetch;

// The server: the file as it is now; a change and a read answered when the test says (a read held only while `holdReads`).
let file = FILES.a;
let holdReads = false;
const posts = [];
const reads = [];
let readsAsked = 0;
const reply = (value) => ({ ok: true, status: 200, json: async () => value });
globalThis.fetch = (url, init = {}) => {
  if (init.method === "POST") return new Promise((resolve) => posts.push({ body: JSON.parse(init.body), resolve }));
  readsAsked++;
  if (holdReads) return new Promise((resolve) => reads.push(resolve));
  return Promise.resolve(reply({ ok: true, bar: barOf(file) }));
};
// The change asked first answered: written (the file `next` now), or refused.
const written = (next) => {
  file = next;
  posts.shift().resolve(reply({ ok: true, wrote: true, bar: barOf(next), change: null }));
};
const refused = () => posts.shift().resolve(reply({ ok: false, reason: "changed" }));
// The read asked first answered with the file as it was at `text` (read then).
const readAs = (text) => reads.shift()(reply({ ok: true, bar: barOf(text) }));
const settle = async () => {
  for (let i = 0; i < 20; i++) await new Promise((resolve) => setTimeout(resolve, 0));
};
let pulls = 0;
const pulled = () => document.documentElement.setAttribute("data-ge-pulls", String(++pulls));
const box = (key) => [...document.querySelectorAll(".doc-md-table > .doc-md-row")].find((row) => row.querySelector('.doc-md-cell[data-col="key"]')?.textContent.trim() === key)?.querySelector("button.doc-md-check");
const press = (key) => box(key).dispatchEvent(new window.MouseEvent("click", { bubbles: true, cancelable: true }));
const shown = () => api.bar.getAttribute("data-md");

const said = [];
sessionStorage.setItem("gallery-md-front:s1", "1"); // opened (the tab remembers): its table drawn
const { createFrontBar } = await import("../../src/editor/page/front-bar/index.mjs");
const api = createFrontBar({ slug: "s1", token: "t".repeat(32), say: (text) => said.push(text) });
assert.ok(api && box("finished") && box("public"), "the table drawn, a box a row");
assert.equal(shown(), MD.a);

try {
  // 1. A read asked while two changes wait (the second queued behind the first), answered with the file the first wrote
  //    before that change's own answer came: the bar it drew passed by the second's, never drawn after it.
  holdReads = true;
  press("finished");
  await settle();
  press("public");
  await settle();
  assert.equal(posts.length, 1, "one change at a time");
  pulled();
  await settle();
  assert.equal(reads.length, 1, "the bar read again after the pull");
  readAs(FILES.b); // read after the first change wrote, answered before it was
  await settle();
  holdReads = false;
  written(FILES.b);
  await settle();
  assert.equal(shown(), MD.b, "the first change's answer drawn");
  written(FILES.c);
  await settle();
  assert.equal(shown(), MD.c, "a read asked before the page's own changes were answered: never drawn over the bar they drew");
  document.getElementById("away").focus(); // out of the bar: a write of someone else's waiting would be drawn now
  await settle();
  assert.equal(shown(), MD.c, "nor once the reader leaves the bar");

  // 2. A read asked while a change is on its way, answered after the change's answer with the file before it.
  holdReads = true;
  press("public");
  await settle();
  pulled();
  await settle();
  holdReads = false;
  written(FILES.b);
  await settle();
  assert.equal(shown(), MD.b, "the change's answer drawn");
  readAs(FILES.c); // read before the change wrote
  await settle();
  assert.equal(shown(), MD.b, "a read of the file before the page's own change, answered after it: not drawn");

  // 3. Someone else's write read while a change of the page's own waits, which the file then refuses: drawn.
  holdReads = true;
  file = FILES.d;
  press("finished");
  await settle();
  pulled();
  await settle();
  readAs(FILES.d);
  await settle();
  holdReads = false;
  refused();
  await settle();
  document.getElementById("away").focus();
  await settle();
  assert.equal(shown(), MD.d, "someone else's write, read while a change was on its way that the file refused: drawn");
  assert.ok(said.length === 1, "the refusal said (no conflict panel here)");

  // 4. Someone else's write read with nothing on its way: drawn at once.
  file = FILES.c;
  pulled();
  await settle();
  assert.equal(shown(), MD.c, "someone else's write after a pull: drawn");
  assert.ok(readsAsked >= 6, "read again where it had to be");
} finally {
  globalThis.fetch = fetchBefore;
  for (const name of names) {
    if (before[name]) Object.defineProperty(globalThis, name, before[name]);
    else delete globalThis[name];
  }
  window.close();
}
console.log("front-bar: ok");
