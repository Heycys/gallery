import assert from "node:assert/strict";
import { JSDOM, VirtualConsole } from "jsdom";

// A link with a target of its own outside editable text on the editing page (5a-Q; src/editor/page/links/index.mjs followOutside,
// docs/editor.md "Browser side"), by 演示视图's rule (shared/page-address.mjs browserTarget): only _blank with no rel=opener is
// left to the browser; _top, _parent, _self, a frame's name and _blank with rel=opener are read as none, a web address opened in a
// tab of its own with no opener, a document gone to by the editor, a block of the page (or one not there) by its step. Before, any
// target was the browser's: a card an Agent wrote with target="_top" took the whole workbench to the page it named. In JSDOM, the
// module's globals its window's; the editor's hands (connectLinks) the test's.

const saved = new Map();
const setGlobal = (name, value) => {
  if (!saved.has(name)) saved.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
  Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
};
const virtualConsole = new VirtualConsole(); // JSDOM's "not implemented" (navigation) said nowhere
const { window } = new JSDOM(`<!doctype html><html><head></head><body><main>
<p data-block-id="b1">第一段</p>
<div class="card" contenteditable="false"><h3 id="card-title">卡片</h3></div>
</main></body></html>`, { url: "http://127.0.0.1:8080/generated/doc-a.html", virtualConsole });
try {
  for (const name of ["window", "document", "location", "navigator", "CustomEvent", "Element", "HTMLElement", "HTMLDialogElement", "Node", "MutationObserver", "getSelection"]) {
    setGlobal(name, name === "window" ? window : typeof window[name] === "function" && !/^[A-Z]/.test(name) ? window[name].bind(window) : window[name]);
  }
  setGlobal("addEventListener", window.addEventListener.bind(window));
  setGlobal("CSS", { escape: (text) => String(text).replace(/["\\]/g, "\\$&") });
  const { connectLinks } = await import("../../src/editor/page/links/index.mjs");
  const went = [];
  const revealed = [];
  connectLinks({
    active: () => true,
    closing: () => false,
    slug: "doc-a",
    reveal: (id) => revealed.push(id),
    go: (place) => went.push(place.slug),
    say: () => {},
    served: (file) => file,
  });
  const tabs = [];
  window.open = (...asked) => void tabs.push(asked);
  const card = window.document.querySelector(".card");
  const linkOf = (href, target = null, rel = null) => {
    const link = window.document.createElement("a");
    link.setAttribute("href", href);
    if (target !== null) link.setAttribute("target", target);
    if (rel !== null) link.setAttribute("rel", rel);
    link.textContent = `${target} ${href}`;
    card.append(link);
    return link;
  };
  // The click as it reaches the document (followOutside listens there, last of all): whether the page took it.
  const click = (link) => {
    const event = new window.MouseEvent("click", { bubbles: true, cancelable: true, button: 0 });
    link.dispatchEvent(event);
    return event.defaultPrevented;
  };
  const AWAY = "https://example.com/away";

  // Read as none: a web address in a tab of its own, no opener. A blank around _blank makes it a window's name to the browser
  // (which takes none off: the tab it opens keeps window.opener), so it is read as none too.
  for (const target of ["_top", "_parent", "_self", "  _TOP ", "a-frame", "", " _blank", "_blank ", "\t_blank", "_blank\n"]) {
    tabs.length = 0;
    assert.equal(click(linkOf(AWAY, target)), true, `target "${target}": taken`);
    assert.deepEqual(tabs, [[AWAY, "_blank", "noopener"]], `target "${target}": a tab of its own, no opener`);
  }
  tabs.length = 0;
  assert.equal(click(linkOf(AWAY, "_blank", "opener")), true, "_blank with rel=opener: taken");
  assert.deepEqual(tabs, [[AWAY, "_blank", "noopener"]], "a tab with no opener");
  // The browser's: _blank with no rel=opener (a bookmark's card).
  tabs.length = 0;
  assert.equal(click(linkOf(AWAY, "_blank")), false, "_blank: the browser's");
  assert.equal(click(linkOf(AWAY, "_BLANK", "noopener noreferrer")), false, "_BLANK (the keyword in any case), noopener noreferrer: the browser's");
  assert.equal(click(linkOf("mailto:a@example.com", "_top")), false, "another scheme: the browser's, its target as none");
  assert.deepEqual(tabs, [], "nothing opened by the page");
  // A document of the workspace with a target: gone to by the editor, as with none.
  assert.equal(click(linkOf("../doc-b/doc.html", "_top")), true, "a document with target _top: taken");
  assert.deepEqual(went, ["doc-b"], "the editor goes there");
  // An anchor with a target: the editor's step, a block of the page, an element's id or one not there (it says so) alike;
  // with no target, one that names no block stays the kit's.
  assert.equal(click(linkOf("#b1", "_top")), true, "a block of the page with target _top: taken");
  assert.equal(click(linkOf("#card-title", "_parent")), true, "an element's id with target _parent: taken");
  assert.equal(click(linkOf("#没有", "_top")), true, "a block not there with target _top: taken");
  assert.equal(click(linkOf("#", "_top")), true, "# with target _top: taken");
  assert.deepEqual(revealed, ["b1", "card-title", "没有", "top"], "each by the editor's step (# the top of the page)");
  assert.equal(click(linkOf("#card-title")), false, "an element's id with no target: the kit's");
  assert.equal(click(linkOf("#b1")), true, "a block of the page with no target: the editor's, as before");
  assert.deepEqual(revealed.at(-1), "b1");
  assert.deepEqual(tabs, [], "no tab for any of them");
  // An image map's area is such a link too, its map in main or outside it (the picture that names it is the page's): a target of
  // the workbench's read as none, _blank the browser's. (A real click on one: the scenarios linkClick and pageLinkPresentList.)
  const areaOf = (holder, target) => {
    const map = window.document.createElement("map");
    map.setAttribute("name", `m-${holder.childElementCount}`);
    const area = window.document.createElement("area");
    area.setAttribute("shape", "rect");
    area.setAttribute("coords", "0,0,40,40");
    area.setAttribute("href", AWAY);
    area.setAttribute("target", target);
    map.append(area);
    holder.append(map);
    return area;
  };
  for (const holder of [card, window.document.body]) {
    tabs.length = 0;
    assert.equal(click(areaOf(holder, "_top")), true, `an area with target _top (its map ${holder === card ? "in main" : "outside it"}): taken`);
    assert.deepEqual(tabs, [[AWAY, "_blank", "noopener"]], "a tab of its own, no opener");
  }
  tabs.length = 0;
  assert.equal(click(areaOf(card, "_blank")), false, "an area with target _blank: the browser's");
  assert.deepEqual(tabs, []);
} finally {
  for (const [name, descriptor] of saved) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else delete globalThis[name];
  }
  window.close();
}

console.log("Checked a link with a target outside editable text on the editing page: only _blank with no rel=opener left to the browser; _top, _parent, _self, a frame's name and _blank with rel=opener read as none (a web address in a tab of its own with no opener, a document gone to, an anchor by the editor's step), another scheme left to the browser.");
