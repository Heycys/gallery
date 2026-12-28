import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { earlyKeysScript, typedEarly } from "../../src/editor/page/early-keys.mjs";
import { carryKeyOf, takeCarried } from "../../src/editor/page/split-follow.mjs";

// The keys typed in a page alone in its tab that loads itself again, before its editor (docs/editor.md "Typed as the page is shown
// again"; src/editor/page/early-keys.mjs): the script of its head run on a stand-in window (the events a reader makes are trusted, which
// jsdom's are not). In a real browser: typedAsShownAgain (tests/browser/scenarios/typed-as-shown-again.mjs).

const VIEW = "gallery-edit:doc:view", CARRY = "doc:document";

function start({ view = { x: 0, y: 0, offset: 3 }, framed = false } = {}) {
  const dom = new JSDOM("<!DOCTYPE html><html><head></head><body><main><p>一段。</p></main></body></html>", { url: "http://127.0.0.1:8080/generated/doc.html" });
  const { document, sessionStorage } = dom.window;
  if (view) sessionStorage.setItem(VIEW, JSON.stringify(view));
  const heard = new Map();
  const window = {};
  window.parent = framed ? {} : window;
  const cleared = [];
  let anchor = document.documentElement; // Chrome's selection with a field focused: at the field, in what holds it
  const selection = { get anchorNode() { return anchor; }, removeAllRanges: () => { cleared.push(anchor); anchor = null; } };
  const run = new Function("window", "document", "sessionStorage", "addEventListener", "removeEventListener", "getSelection", "setTimeout", earlyKeysScript(VIEW, CARRY));
  run(window, document, sessionStorage, (type, listener) => heard.set(type, listener), (type, listener) => { if (heard.get(type) === listener) heard.delete(type); }, () => selection, (act) => { window.late = act; });
  const field = () => document.querySelector("[data-split-typed]");
  const fire = (type, event = {}) => {
    let prevented = false;
    heard.get(type)?.({ type, isTrusted: true, target: document.body, preventDefault: () => { prevented = true; }, ...event });
    return prevented;
  };
  return { window, document, sessionStorage, heard, field, fire, cleared, press: (node) => { anchor = node; fire("pointerdown"); }, key: (key, more) => fire("keydown", { key, ...more }) };
}

// Only where the page before asked to be shown again with a caret, and never in a frame (the workbench's: the page before it has the keys).
for (const none of [start({ view: null }), start({ view: { x: 0, y: 0, offset: null } }), start({ framed: true })]) {
  assert.equal(none.field(), null);
  assert.equal(none.heard.size, 0, "nothing heard");
  assert.deepEqual(await typedEarly(none.window), []);
}

// The caret kept by its words (editor.mjs caretWords: a block with no id, of a document nobody has edited yet) will do.
{
  const page = start({ view: { x: 0, y: 0, offset: null, caret: { index: 0, offset: 1, text: "一段。", before: "一", after: "段。" } } });
  assert.ok(page.field(), "a caret known by its words");
  page.key("a");
  assert.deepEqual(await typedEarly(page.window), [{ text: "a", back: 0 }]);
}

{
  // Its field at once, focused, out of the body; what comes with no key goes to it, a key that finds the focus elsewhere too, in turn.
  const page = start();
  assert.ok(page.field() && page.field().parentNode === page.document.documentElement && page.document.activeElement === page.field(), "the field, before there is a body to hold it");
  page.field().value = "子丑";
  assert.equal(page.key("a"), true);
  assert.equal(page.key("Enter"), true);
  assert.equal(page.key("b"), true);
  assert.equal(page.key("Backspace"), true);
  for (const other of [["Shift"], ["ArrowLeft"], ["s", { ctrlKey: true }], ["q", { isComposing: true }]]) assert.equal(page.key(...other), false, `${other[0]}: none of its`);
  assert.equal(page.field().value, "子丑a\n");
  assert.deepEqual(await typedEarly(page.window), [{ text: "子丑a\n", back: 0 }]);
  assert.equal(page.field(), null, "the field gone");
  assert.deepEqual(page.cleared, [page.document.documentElement], "its selection with it: left behind, it is taken for a press at the page's last words");
  assert.equal(page.heard.size, 0, "nothing heard any more");
  assert.deepEqual(await typedEarly(page.window), [], "once");
}

{
  // Backspace with nothing typed: what stood before the caret, in the field or not. A press: a stretch of its own, the caret left there.
  const page = start();
  page.key("Backspace", { target: page.field() });
  page.key("Backspace");
  page.key("甲");
  const text = page.document.querySelector("p").firstChild;
  page.press(text);
  page.key("乙");
  page.key("Backspace");
  page.key("Backspace");
  page.key("丙");
  assert.deepEqual(await typedEarly(page.window), [{ text: "甲", back: 2 }, { text: "丙", back: 1, pressed: true }]);
  assert.deepEqual(page.cleared, [], "the press's caret stays (early-start.mjs pressedEarly)");
}

{
  // A word an input method composes is waited for.
  const page = start();
  page.field().dispatchEvent(new page.document.defaultView.Event("compositionstart"));
  page.field().value = "ni";
  let typed = null;
  const told = typedEarly(page.window).then((list) => (typed = list));
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(typed, null, "waits");
  page.field().value = "你";
  page.field().dispatchEvent(new page.document.defaultView.Event("compositionend"));
  await told;
  assert.deepEqual(typed, [{ text: "你", back: 0 }]);
}

{
  // The page goes before its editor starts: carried to the next, after what the page before carried (its editor never took it).
  const page = start();
  page.sessionStorage.setItem(carryKeyOf(CARRY), JSON.stringify({ parts: [{ text: "先", kept: { offset: 3 }, back: 0 }], at: Date.now() - 500 }));
  page.field().value = "后";
  page.fire("pagehide");
  assert.deepEqual(takeCarried(CARRY, page.sessionStorage), [{ text: "先", kept: { offset: 3 }, back: 0 }, { text: "后", back: 0, kept: null }]);
  // nothing typed, nothing carried
  const idle = start();
  idle.fire("pagehide");
  assert.equal(takeCarried(CARRY, idle.sessionStorage), null);
}

console.log("early keys: ok");
