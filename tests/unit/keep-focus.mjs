import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { keepFocusScript } from "../../src/server/page-pipeline.mjs";

// The focus Chrome takes from a page as a frame in a process of its own joins the window (src/shared/keep-focus.mjs, docs/editor.md
// "The focus Chrome takes away"): when the page takes it back, and when it leaves it. The served snippet's script runs in a frame of a
// JSDOM window as in the workbench; what JSDOM has not is the test's: which window has the focus, what is pressed (:active) or seen, the
// browser's own events (between two listeners of one, what was queued runs; in one a script brings about, it waits). The real
// browser's part is in tests/browser/scenarios/keep-focus.mjs.

const wait = (ms = 40) => new Promise((resolve) => setTimeout(resolve, ms));
const code = /<script[^>]*>([\s\S]*)<\/script>/.exec(keepFocusScript)[1].replace("document.currentScript.remove();", "");
const chromium = (win) => Object.defineProperty(win.navigator, "userAgentData", { value: { brands: [] }, configurable: true });

function made({ browser = true } = {}) {
  const outer = new JSDOM(`<!doctype html><body><input id="field"><iframe></iframe></body>`, { runScripts: "dangerously", url: "http://127.0.0.1:8201/" }).window;
  const frame = outer.document.querySelector("iframe");
  const win = frame.contentWindow, doc = win.document;
  doc.body.innerHTML = `<p tabindex="0">text</p>`;
  const now = { at: "page", window: true, pressed: false }; // where the focus is: "page" (the document's), "outer", a window behind: none
  outer.document.hasFocus = () => now.window;
  doc.hasFocus = () => now.window && now.at === "page";
  frame.checkVisibility = () => !now.hidden;
  const own = outer.document.querySelector.bind(outer.document);
  outer.document.querySelector = (asked) => (asked.startsWith(":root:active") ? (now.pressed ? outer.document.documentElement : null) : own(asked));
  Object.defineProperty(outer.document, "activeElement", { get: () => now.on ?? (now.at === "page" ? frame : outer.document.body), configurable: true });
  const given = [];
  const text = doc.querySelector("p");
  text.focus = (options) => { given.push(["text", options?.preventScroll]); now.at = "page"; };
  win.focus = () => { given.push(["window"]); now.at = "page"; };
  if (browser) chromium(win);
  win.eval(code);
  // The focus lost: by the browser itself, or as a script asked for it.
  const lose = ({ byScript = false, element = true } = {}) => {
    now.at = "outer";
    const queue = win.queueMicrotask;
    if (!byScript) win.queueMicrotask = (run) => run();
    if (element) text.dispatchEvent(new win.FocusEvent("blur"));
    win.dispatchEvent(new win.FocusEvent("blur"));
    win.queueMicrotask = queue;
  };
  return { outer, win, now, given, lose };
}

{
  assert.match(keepFocusScript, /^<script data-doc-dev nonce="[^"]+">document\.currentScript\.remove\(\); \(function keepFocus\(win\)/, "the snippet: its own code, nonced");
}
{
  const { given, lose } = made();
  lose();
  assert.deepEqual(given, [], "not in the middle of the browser's own moving of it");
  await wait();
  assert.deepEqual(given, [["text", true]], "taken by the browser: back to what had it, nothing scrolled");
  lose({ element: false });
  await wait();
  assert.deepEqual(given.slice(1), [["window"]], "nothing on the page had it (a page only read): the page's again");
}
for (const [name, change, how] of [
  ["a press outside", (now) => { now.pressed = true; }],
  ["a script letting it go", () => {}, { byScript: true }],
  ["its frame inert for a moment (the workbench going to the other pane)", (now, outer) => { outer.document.body.toggleAttribute("inert", true); setTimeout(() => outer.document.body.removeAttribute("inert")); }],
  ["its frame out of sight", (now) => { now.hidden = true; }],
  ["another tab or window in front", (now) => { now.window = false; }],
  ["something of the workbench's focused", (now, outer) => { now.on = outer.document.querySelector("#field"); }],
]) {
  const { outer, now, given, lose } = made();
  change(now, outer);
  lose(how);
  await wait();
  assert.deepEqual(given, [], `${name}: left where it is`);
}
{
  // Taken at one moment, and elsewhere by the reader before the page could take it back.
  const { outer, now, given, lose } = made();
  lose();
  now.on = outer.document.querySelector("#field");
  await wait();
  assert.deepEqual(given, [], "the reader in a field meanwhile: left there");
  const tapped = made();
  tapped.lose();
  tapped.outer.document.body.dispatchEvent(new tapped.outer.Event("pointerdown", { bubbles: true }));
  await wait();
  assert.deepEqual(tapped.given, [], "a tap out there meanwhile, over at once: left there");
  tapped.lose();
  await wait();
  assert.deepEqual(tapped.given, [["text", true]], "and the next time it is taken, given back");
}
{
  const { given, lose } = made({ browser: false });
  lose();
  await wait();
  assert.deepEqual(given, [], "another browser than Chromium's: nothing done");
  const { window } = new JSDOM(`<!doctype html><body><p>alone</p></body>`, { runScripts: "outside-only" });
  chromium(window);
  let heard = 0;
  window.addEventListener = () => { heard += 1; };
  window.eval(code);
  assert.equal(heard, 0, "a page with no page around it: nothing heard");
}
console.log("keep-focus: ok");
