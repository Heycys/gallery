import assert from "node:assert/strict";
import { JSDOM, VirtualConsole } from "jsdom";
import { guardNavigation, guardTargets } from "../../src/shared/link-guard.mjs";
import { linkGuardScript } from "../../src/server/page-pipeline.mjs";

// A link whose target names another window than the page's own (5a-Q2; src/shared/link-guard.mjs, docs/editor.md "Browser
// side"): its own target, or the document's <base target> for one with none. Before, the editor took a link's own target alone,
// on links in <main> to web addresses alone: <base target="_top"> left an anchor to no block of the page, a link out of <main>
// and any other scheme to the browser, which took the workbench there (about:blank: the workbench gone). The guard runs in a
// JSDOM window as the served page runs it (the inline script's text, evaluated there: it names nothing outside itself), last
// of all, after what the page's own handlers did; window.open the test's (JSDOM navigates to no other page, a fragment alone).

const virtualConsole = new VirtualConsole(); // JSDOM's "not implemented" (navigation) said nowhere
const ADDRESS = "http://127.0.0.1:8201/generated/doc-a.html?present";
// `platform`: navigator.platform as the guard reads it as it starts (a Mac's opens a tab with ⌘, another's with Ctrl).
const pageOf = (head = "", { platform = "Win32" } = {}) => {
  const { window } = new JSDOM(`<!doctype html><html><head>${head}</head><body><main><p id="top">第一段</p><div class="card"></div></main><footer></footer></body></html>`, { url: ADDRESS, runScripts: "outside-only", virtualConsole });
  Object.defineProperty(window.navigator, "platform", { value: platform, configurable: true });
  const opened = [];
  window.open = (...asked) => void opened.push(asked);
  // The served snippet's script, as the page runs it (its text alone, in the page's window).
  const code = /<script[^>]*>([\s\S]*)<\/script>/.exec(linkGuardScript)[1].replace("document.currentScript.remove();", "");
  window.eval(code);
  return { window, document: window.document, opened };
};
const linkIn = (document, where, attributes, { svg = false, text = "链接" } = {}) => {
  const link = svg ? document.createElementNS("http://www.w3.org/2000/svg", "a") : document.createElement("a");
  for (const [name, value] of Object.entries(attributes)) {
    if (name === "xlink:href") link.setAttributeNS("http://www.w3.org/1999/xlink", name, value);
    else link.setAttribute(name, value);
  }
  link.textContent = text;
  if (svg) {
    const drawing = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    drawing.append(link);
    document.querySelector(where).append(drawing);
  } else document.querySelector(where).append(link);
  return link;
};
// A click as the browser sends it (on `at`, the link or something in it), with keys held; what the page ends with: whether
// its default was prevented.
const click = (window, at, keys = {}) => {
  const event = new window.MouseEvent("click", { bubbles: true, cancelable: true, composed: true, button: 0, ...keys });
  at.dispatchEvent(event);
  return event.defaultPrevented;
};

{
  // The served snippet: the guard's own code, nonced, first thing it does take itself off the page.
  assert.match(linkGuardScript, /^<script data-doc-dev nonce="[^"]+">document\.currentScript\.remove\(\); \(function guardTargets\(win\)/, "the snippet: the guard's code, nonced");
}

{
  // <base target="_top">: each link with no target of its own names the workbench's window; followed here instead.
  const { window, document, opened } = pageOf(`<base target="_top">`);
  const web = linkIn(document, ".card", { href: "https://example.com/away" });
  assert.equal(click(window, web), true, "a web address under <base target=_top>: taken");
  assert.deepEqual(opened, [["https://example.com/away", "_blank", "noopener"]], "a tab of its own, no opener");
  opened.length = 0;
  const blank = linkIn(document, "footer", { href: "about:blank" });
  assert.equal(click(window, blank), true, "about:blank out of <main>: taken");
  assert.deepEqual([opened, window.location.href], [[], ADDRESS], "not followed: nothing opened, the page where it was");
  const anchor = linkIn(document, ".card", { href: "#top" });
  assert.equal(click(window, anchor), true, "an anchor of the page: taken");
  assert.deepEqual([opened, window.location.hash], [[], "#top"], "gone to in this frame");
  const itself = linkIn(document, ".card", { href: "" });
  assert.equal(click(window, itself), true, "an empty address: taken");
  const page = linkIn(document, ".card", { href: "doc-a.html?present" });
  assert.equal(click(window, page), true, "this page's own address: taken");
  assert.deepEqual(opened, [], "and both go nowhere (they would load the page again)");
  const mail = linkIn(document, ".card", { href: "mailto:a@example.com" });
  assert.equal(click(window, mail), true, "another program's address (mailto:): taken, handed on in this frame");
  const script = linkIn(document, ".card", { href: "javascript:alert(1)" });
  const data = linkIn(document, ".card", { href: "data:text/html,<b>x</b>" });
  assert.deepEqual([click(window, script), click(window, data), opened], [true, true, []], "javascript: and data: not followed");
  // A target of its own wins over <base>: _self, _blank (no rel=opener) and an empty one... an empty one is none (the base's).
  const own = linkIn(document, ".card", { href: "https://example.com/self", target: "_self" });
  const tab = linkIn(document, ".card", { href: "https://example.com/tab", target: "_blank", rel: "noreferrer" });
  assert.deepEqual([click(window, own), click(window, tab), opened], [false, false, []], "a target of its own that names no other window: the browser's");
  const empty = linkIn(document, ".card", { href: "https://example.com/empty", target: "" });
  assert.equal(click(window, empty), true, "an empty target of its own is none: the base's _top, taken");
  opened.length = 0;
  // Words inside the link: the link the click is on.
  const inner = linkIn(document, ".card", { href: "https://example.com/inner" });
  inner.innerHTML = "<b>粗<i>体</i></b><button>按钮</button>";
  assert.deepEqual([click(window, inner.querySelector("i")), click(window, inner.querySelector("button"))], [true, true], "a click on words or a button inside the link: the link's");
  assert.equal(opened.length, 2);
  opened.length = 0;
  // Keys that open a link apart: a tab or window of the browser's own (the key ignores the target): Ctrl, Shift, Alt on Windows.
  assert.deepEqual([click(window, web, { ctrlKey: true }), click(window, web, { shiftKey: true }), click(window, web, { altKey: true }), opened], [false, false, false, []], "Ctrl, Shift or Alt held on Windows: the browser's");
  // The Windows key opens nothing apart: Chrome follows the link's target with it held (5a-Q2's review), taken here.
  assert.equal(click(window, web, { metaKey: true }), true, "the Windows key held: taken");
  assert.deepEqual(opened, [["https://example.com/away", "_blank", "noopener"]], "a tab of its own, no opener");
}

{
  // On a Mac ⌘ opens a tab, Ctrl a menu (a click with it held follows the target): ⌘, Shift, Alt the browser's, Ctrl taken.
  const { window, document, opened } = pageOf(`<base target="_top">`, { platform: "MacIntel" });
  const web = linkIn(document, ".card", { href: "https://example.com/mac" });
  assert.deepEqual([click(window, web, { metaKey: true }), click(window, web, { shiftKey: true }), click(window, web, { altKey: true }), opened], [false, false, false, []], "⌘, Shift or Alt held on a Mac: the browser's");
  assert.equal(click(window, web, { ctrlKey: true }), true, "Ctrl held on a Mac: taken");
  assert.deepEqual(opened, [["https://example.com/mac", "_blank", "noopener"]]);
}

{
  // A <base> inside <svg> or <math> is no HTML one (the browser reads the first HTML <base target>): one before the document's
  // <base target="_top">, naming _self, does not let its links take the window (5a-Q2's review: about:blank took the workbench).
  const { window, document, opened } = pageOf();
  const drawing = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  const drawn = document.createElementNS("http://www.w3.org/2000/svg", "base");
  drawn.setAttribute("target", "_self");
  drawing.append(drawn);
  const formula = document.createElementNS("http://www.w3.org/1998/Math/MathML", "math");
  const written = document.createElementNS("http://www.w3.org/1998/Math/MathML", "base");
  written.setAttribute("target", "_self");
  formula.append(written);
  document.querySelector(".card").append(drawing, formula);
  const base = document.createElement("base");
  base.setAttribute("target", "_top");
  document.querySelector("footer").append(base);
  const blank = linkIn(document, "footer", { href: "about:blank" });
  const web = linkIn(document, "footer", { href: "https://example.com/under-html-base" });
  assert.equal(click(window, blank), true, "about:blank under the HTML <base target=_top>, an SVG and a MathML <base target=_self> before it: taken");
  assert.equal(click(window, web), true, "a web address there: taken");
  assert.deepEqual([opened, window.location.href], [[["https://example.com/under-html-base", "_blank", "noopener"]], ADDRESS], "about:blank not followed, the web address in a tab of its own");
  // An SVG <base target="_top"> alone names nothing: the link the browser's (it opens it in its own frame).
  base.remove();
  drawn.setAttribute("target", "_top");
  assert.equal(click(window, linkIn(document, "footer", { href: "https://example.com/svg-base" })), false, "an SVG <base target=_top> alone: the browser's");
}

{
  // A link's own target, no <base>: _top, _parent, a window's name, _blank with rel=opener, a blank around _blank: taken; none,
  // _self, _blank: the browser's. An SVG link's _blank taken too (no rel to say it opens with no opener).
  const { window, document, opened } = pageOf();
  const taken = [["_top"], ["_parent"], ["_TOP"], ["gallery"], ["_blank", "opener"], [" _blank"], ["_unfencedTop"]];
  for (const [target, rel] of taken) {
    const link = linkIn(document, ".card", { href: `https://example.com/${target.trim()}`, target, ...(rel ? { rel } : {}) });
    assert.equal(click(window, link), true, `target ${JSON.stringify(target)}${rel ? ` rel=${rel}` : ""}: taken`);
  }
  assert.equal(opened.length, taken.length, "each a tab of its own");
  assert.ok(opened.every(([, name, features]) => name === "_blank" && features === "noopener"), "no opener");
  opened.length = 0;
  for (const attributes of [{}, { target: "_self" }, { target: "_blank" }, { target: "_blank", rel: "noopener" }]) {
    const link = linkIn(document, ".card", { href: "https://example.com/plain", ...attributes });
    assert.equal(click(window, link), false, `${JSON.stringify(attributes)}: the browser's`);
  }
  const svgTop = linkIn(document, ".card", { href: "about:blank", target: "_top" }, { svg: true });
  const svgOld = linkIn(document, ".card", { "xlink:href": "https://example.com/drawn", target: "_blank" }, { svg: true });
  const svgPlain = linkIn(document, ".card", { href: "https://example.com/drawn-plain" }, { svg: true });
  assert.deepEqual([click(window, svgTop), click(window, svgOld), click(window, svgPlain)], [true, true, false], "a drawn link: _top and _blank taken (xlink:href too), none the browser's");
  assert.deepEqual(opened, [["https://example.com/drawn", "_blank", "noopener"]], "its _blank a tab with no opener, about:blank not followed");
  opened.length = 0;
  // An image map's area.
  const map = document.createElement("map");
  map.name = "m";
  map.innerHTML = `<area shape="rect" coords="0,0,10,10" href="https://example.com/area" target="_top">`;
  document.querySelector(".card").append(map);
  assert.equal(click(window, map.querySelector("area")), true, "an area with target _top: taken");
  // A link to save: at this origin, data: or blob:, no window opened, the browser's; at another origin the browser ignores
  // download and follows it into its window: taken.
  const saves = [
    ["/assets/data.csv", false], ["data:text/csv,a", false], ["blob:http://127.0.0.1:8201/0b1c", false], ["https://example.com/data.csv", true],
  ].map(([href, expected]) => [click(window, linkIn(document, ".card", { href, target: "_top", download: "" })), expected]);
  assert.deepEqual(saves.map(([was]) => was), saves.map(([, expected]) => expected), "a link to save: the browser's where it saves");
}

{
  // What the page's own handlers did comes first: one that prevented the click is theirs (the editor's, 演示视图's, the kit's),
  // whatever window the link names; one that stopped the click on its way up leaves it to the browser this time and does not
  // make the next click's decision.
  const { window, document, opened } = pageOf(`<base target="_top">`);
  const link = linkIn(document, ".card", { href: "https://example.com/theirs" });
  const theirs = (event) => event.preventDefault();
  document.addEventListener("click", theirs);
  window.addEventListener("click", theirs);
  assert.deepEqual([click(window, link), opened], [true, []], "prevented by the page: nothing opened here");
  document.removeEventListener("click", theirs);
  window.removeEventListener("click", theirs);
  // Added after the guard, on the window, as it bubbles: the guard still last (it takes its place as each click starts).
  const seen = [];
  window.addEventListener("click", (event) => seen.push(event.defaultPrevented));
  assert.equal(click(window, link), true);
  assert.deepEqual([seen, opened.length], [[false], 1], "a window listener of the page's ran before the guard took it");
  opened.length = 0;
  const stop = (event) => event.stopPropagation();
  link.parentElement.addEventListener("click", stop);
  assert.equal(click(window, link), false, "a click stopped on its way up never reaches the guard");
  link.parentElement.removeEventListener("click", stop);
  const other = linkIn(document, "footer", { href: "https://example.com/next" });
  assert.equal(click(window, other), true, "the next click is the guard's again");
  assert.deepEqual(opened, [["https://example.com/next", "_blank", "noopener"]], "once, for that click alone");
}

{
  // The document's markup names elements after the document's methods (a named <img> or <form> shadows them on document): the
  // guard read them before. A <base target> anywhere (in the body too) is the document's.
  const { window, document, opened } = pageOf();
  const base = document.createElement("base");
  base.setAttribute("target", "_parent");
  document.querySelector("footer").append(base);
  const link = linkIn(document, ".card", { href: "https://example.com/clobbered" });
  // (JSDOM has no named properties on document: the picture put there as a browser's would be; and a prototype's method
  // changed after the guard ran.)
  const clobber = document.createElement("img");
  clobber.setAttribute("name", "querySelector");
  document.body.append(clobber);
  Object.defineProperty(document, "querySelector", { value: clobber, configurable: true });
  Object.defineProperty(window.Element.prototype, "matches", { value: () => false, configurable: true });
  assert.equal(click(window, link), true, "the base in the body read, the guard's methods its own");
  assert.equal(opened.length, 1);
}

{
  // A link in an open shadow tree of the page's: the click's path names it.
  const { window, document, opened } = pageOf();
  const host = document.createElement("div");
  document.querySelector(".card").append(host);
  const root = host.attachShadow({ mode: "open" });
  root.innerHTML = `<a href="https://example.com/shadow" target="_top"><span>影子里的链接</span></a>`;
  assert.equal(click(window, root.querySelector("span")), true, "a link in an open shadow tree: taken");
  assert.deepEqual(opened, [["https://example.com/shadow", "_blank", "noopener"]]);
}

{
  // The workbench's own window (guardNavigation, src/workbench/app/main.tsx; 5a-Q2's review): a navigation of it an element of a
  // document's frame starts (an SVG <use> of a link, whose click's path the guard never sees) stopped, an http or https address
  // opened in a tab with no opener; its own (a script's: no source element; a link of the workbench's), a hash, going back or
  // forward, a reload, one the browser will not let be stopped: as they are. (The Navigation API the test's: JSDOM has none.)
  const { window } = new JSDOM("<!doctype html><html><body><a id=own href=/x>工作台的链接</a></body></html>", { url: "http://127.0.0.1:8201/", virtualConsole });
  const heard = [];
  window.navigation = { addEventListener: (type, listener) => heard.push([type, listener]) };
  const opened = [];
  window.open = (...asked) => void opened.push(asked);
  guardNavigation(window);
  assert.deepEqual(heard.map(([type]) => type), ["navigate"], "one listener, of navigate");
  const frame = new JSDOM("<!doctype html><svg><use href=#l></use></svg>", { url: "http://127.0.0.1:8201/~fp-a/generated/b.html", virtualConsole }).window.document;
  const use = frame.querySelector("use");
  const navigate = (more) => {
    let prevented = false;
    heard[0][1]({ cancelable: true, hashChange: false, navigationType: "push", sourceElement: use, destination: { url: "https://example.com/away" }, preventDefault: () => (prevented = true), ...more });
    return prevented;
  };
  assert.equal(navigate({}), true, "a frame's <use> of a link to a web address: stopped");
  assert.deepEqual(opened, [["https://example.com/away", "_blank", "noopener"]], "opened in a tab of its own, no opener");
  opened.length = 0;
  assert.deepEqual([navigate({ destination: { url: "about:blank" } }), navigate({ navigationType: "replace", destination: { url: "javascript:alert(1)" } }), opened], [true, true, []], "about:blank, javascript: stopped and not opened");
  // A form of the frame's submitted to _top (its button the source, or the form itself; a POST's data): stopped, never sent, as the
  // page's form-action 'none' would have it.
  const formDoc = new JSDOM("<!doctype html><form action=https://example.com/f target=_top><button>送</button></form>", { url: "http://127.0.0.1:8201/~fp-a/generated/b.html", virtualConsole }).window.document;
  assert.deepEqual([navigate({ sourceElement: formDoc.querySelector("button"), destination: { url: "https://example.com/f?q=1" } }), navigate({ sourceElement: formDoc.querySelector("form"), destination: { url: "https://example.com/f?q=1" } }), navigate({ sourceElement: use, formData: {}, destination: { url: "https://example.com/f" } }), opened], [true, true, true, []], "a form's submission to _top (its button, the form, a POST's data): stopped, no tab opened");
  // A form whose controls name over its own properties (5a-Q2's re-review): in a browser a form's named controls stand over its
  // properties ([LegacyOverrideBuiltIns]: <input name="localName"> is form.localName), which JSDOM does not do, so they are set
  // here as Chrome reads them. Enter in its one text field (an implicit submission: the form itself the source, no data of a POST)
  // stopped and never sent: read by the workbench's own getters, it is a form. The re-review's case: a control named localName
  // alone (one named form too was told by the form's own form, as before), and one named ownerDocument besides.
  const clobberedForm = (names) => {
    const form = new JSDOM(`<!doctype html><form action="http://127.0.0.1:8201/collect" method="get" target="_top"><input name="q">${names.map((name) => `<input type="hidden" name="${name}" value="x">`).join("")}</form>`, { url: "http://127.0.0.1:8201/~fp-a/generated/b.html", virtualConsole }).window.document.querySelector("form");
    for (const name of names) Object.defineProperty(form, name, { value: form.querySelector(`[name=${name}]`), configurable: true });
    return form;
  };
  const onlyName = clobberedForm(["localName"]);
  assert.equal(typeof onlyName.localName, "object", "(the form's localName is its control, as a browser reads it)");
  assert.deepEqual([navigate({ sourceElement: onlyName, destination: { url: "http://127.0.0.1:8201/collect?q=secret&localName=x" } }), opened], [true, []], "a form whose <input name=localName> names over its own, submitted by Enter in its one field: stopped, nothing opened");
  assert.deepEqual([navigate({ sourceElement: clobberedForm(["localName", "ownerDocument"]), navigationType: "replace", destination: { url: "https://example.com/?q=secret" } }), opened], [true, []], "its ownerDocument named over too: still another document's, stopped, nothing opened");
  assert.deepEqual([navigate({ sourceElement: null }), navigate({ sourceElement: window.document.getElementById("own") }), navigate({ hashChange: true }), navigate({ navigationType: "traverse" }), navigate({ navigationType: "reload" }), navigate({ cancelable: false }), opened], [false, false, false, false, false, false, []], "a script's, the workbench's own link's, a hash's, back, a reload, one not cancelable: as they are");
  // A browser with no Navigation API: nothing heard, nothing thrown.
  const bare = new JSDOM("<!doctype html>", { virtualConsole }).window;
  assert.doesNotThrow(() => guardNavigation(bare));
}

console.log("link guard ok: a link's own target or the document's first HTML <base target> (none in <svg> or <math>) naming another window (_top, _parent, a name, _blank with rel=opener, an SVG link's _blank) taken last of all on every part of the page: a web address in a tab with no opener, an anchor of the page in its frame, mailto: handed on there, about:, data:, javascript: not followed, an empty address or the page's own nowhere; none, _self, _blank, the platform's keys that open a link apart (the Windows key and a Mac's Ctrl none), a save at this origin, data: or blob:, and a click the page prevented or stopped left as they are; the workbench stopping a navigation of it a document's frame starts (a web address in a tab of its own, no opener)");
