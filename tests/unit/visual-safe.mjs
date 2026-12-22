import "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { JSDOM } from "jsdom";
import { projectRoot } from "../../src/shared/paths.mjs";
import { HTML_TAGS, OWN_CLASS, SVG_TAGS, schemeOf } from "../../src/shared/visual/allow.mjs";
import { HAS_MOST, SELECTORS_MOST, cleanDeclaration, cleanStyleAttribute, cleanStylesheet, scopeSelectors, uncommented } from "../../src/shared/visual/css.mjs";
import { DROPPED_MOST, OPEN_FORMATS_MOST, VISUAL_LIMITS, droppedInEnglish, isVisualSource, sourceLimited, utf8Length, visualInto } from "../../src/shared/visual/safe.mjs";
import { visualMarkup, visualReport } from "../../src/shared/visual/report.mjs";

// A visual block's sanitizer (0.5.2, the plan of visual blocks 4.6; docs/render.md "A visual block's sanitizer"): the
// HTML, CSS and SVG of a ```gallery fence kept to the allowlist (src/shared/visual/allow.mjs, css.mjs, safe.mjs) by the
// browser's walk (visualInto, in jsdom here: a <template>'s tree) and the server's (report.mjs visualReport, parse5's tree),
// which say the same of every block of the corpora (tests/unit/fixtures/visual/: attacks.txt, normal.txt, written for the
// test) and draw the same markup; every drawing holds nothing that runs, loads, reaches past its frame or passes for
// Gallery's own (no handler, no script, no address but the allowed ones, ids of its own prefix, Gallery's classes and data
// attributes gone, every rule of its <style> under its frame's scope, as jsdom's CSSOM reads it too); its rules reach its
// own drawing alone (two blocks of one class name, the page's own element beside them, :root and body made the frame);
// Gallery's theme turns @media (prefers-color-scheme); the bounds hold, and a block made to be slow is quick on both sides.
// The server's markup (visualMarkup) parsed again is the same drawing.
// The real browser's side (no request, nothing over the frame, nothing of its style outside) is tests/probes/visual-safe-chrome.mjs.

const SVG = "http://www.w3.org/2000/svg";
const read = (name) => fs.readFileSync(path.join(projectRoot, "tests", "unit", "fixtures", "visual", name), "utf8").replace(/\r\n/g, "\n");
/** The cases of a corpus file: { name, source, expected (phrases, or null: not checked) }. */
function cases(text) {
  return text.split(/^### /m).slice(1).map((chunk) => {
    const [head, ...lines] = chunk.split("\n");
    let expected = null;
    if (lines[0]?.startsWith("#> ")) {
      const said = lines.shift().slice(3).trim();
      expected = said === "-" ? [] : said.split(/\s*\|\s*/);
    }
    return { name: head.trim(), source: lines.join("\n").replace(/\s+$/, ""), expected };
  });
}
const attacks = cases(read("attacks.txt"));
const normal = cases(read("normal.txt"));
assert.ok(attacks.length >= 38 && normal.length >= 10, "the corpora were read");

// ---------- a page in jsdom: scripts run there, a customized built-in is defined ----------
const dom = new JSDOM(`<!doctype html><html><head></head><body><main class="doc-page"><p id="outside" class="card x tag stat">outside</p></main></body></html>`, { runScripts: "dangerously", pretendToBeVisual: true });
const { window } = dom;
const { document } = window;
window.ran = 0;
window.customElements.define("x-y", class extends window.HTMLDivElement {
  connectedCallback() {
    window.ran += 1;
  }
}, { extends: "div" });
const main = document.querySelector("main");
const outside = document.getElementById("outside");
const frame = (n) => {
  const box = document.createElement("div");
  box.className = "doc-visual";
  box.setAttribute("contenteditable", "false");
  box.setAttribute("data-doc-visual", String(n));
  main.append(box);
  return box;
};
const RESOLVED = "/media/doc/";
const resolveImage = (address) => `${RESOLVED}${encodeURIComponent(address)}`;

// The selectors of a rule's list, split at commas outside (…) and […].
function topLevel(list) {
  const parts = [];
  let depth = 0;
  let from = 0;
  for (let index = 0; index < list.length; index += 1) {
    const character = list[index];
    if (character === "(" || character === "[") depth += 1;
    else if (character === ")" || character === "]") depth -= 1;
    else if (character === "," && depth === 0) {
      parts.push(list.slice(from, index).trim());
      from = index + 1;
    }
  }
  parts.push(list.slice(from).trim());
  return parts;
}
const scopedOk = (selector, n) => {
  const scope = `[data-doc-visual="${n}"]`;
  return [scope, `html[data-doc-effective-theme="dark"] ${scope}`, `html:not([data-doc-effective-theme="dark"]) ${scope}`].some((start) => selector === start || selector.startsWith(`${start} `) || selector.startsWith(`${start}:`) || selector.startsWith(`${start}::`));
};

/** Nothing of frame `box` (block n) runs, loads, reaches out or passes for Gallery's own. */
function holds(box, n, name) {
  const at = `${name}: `;
  for (const element of box.querySelectorAll("*")) {
    const tag = element.localName.toLowerCase();
    const svg = element.namespaceURI === SVG;
    if (tag === "style") assert.ok(element === box.firstElementChild && !svg, `${at}the one <style> is the frame's first child`);
    else if (tag === "span" && element.classList.contains("doc-visual-image")) assert.ok(true);
    else assert.ok((svg ? SVG_TAGS : HTML_TAGS).has(tag), `${at}<${tag}> drawn`);
    for (const attribute of element.attributes) {
      const key = attribute.name.toLowerCase();
      const value = attribute.value;
      assert.ok(!key.startsWith("on"), `${at}${key} on <${tag}>`);
      assert.ok(!key.startsWith("data-"), `${at}${key} on <${tag}>`);
      assert.ok(!["contenteditable", "tabindex", "name", "target", "srcdoc", "srcset", "popover", "is", "slot", "part", "autofocus", "xlink:href", "formaction", "action", "ping", "download"].includes(key), `${at}${key} kept`);
      if (key === "style") assert.ok(!/url\(|\\|expression|image-set|position:\s*(?:fixed|sticky)|@/i.test(value), `${at}style="${value}"`);
      if (key === "id") assert.ok(value.startsWith(`gv${n}-`), `${at}id "${value}" not the block's`);
      if (key === "class") for (const name of element.classList) assert.ok(!OWN_CLASS.test(name) || /^doc-visual-/.test(name), `${at}class ${name}`);
      if (key === "href") {
        assert.ok(tag === "a" && !svg, `${at}href on <${tag}>`);
        assert.ok(["", "http", "https", "mailto"].includes(schemeOf(value)), `${at}href ${value}`);
        if (value.startsWith("#")) assert.ok(value.startsWith(`#gv${n}-`), `${at}href ${value}`);
      }
      if (key === "src") assert.ok(tag === "img" && (/^data:image\/(?:png|jpeg|gif|webp|avif|svg\+xml)[;,]/i.test(value) || /^https:\/\//.test(value) || value.startsWith(RESOLVED)), `${at}src ${value}`);
      if (key !== "style" && /url\(/i.test(value)) assert.ok([...value.matchAll(/url\(([^)]*)\)/gi)].every((match) => match[1].startsWith(`#gv${n}-`)), `${at}${key}="${value}"`);
    }
  }
  const style = box.querySelector("style");
  if (!style) return;
  const css = style.textContent;
  assert.ok(!/url\(|\\|<\/|@import|expression\(|image-set\(|@font-face|@keyframes|@namespace|@layer|@property|position:\s*(?:fixed|sticky)|\/\*/i.test(css), `${at}its rules hold ${css}`);
  for (const line of css.split("\n")) {
    const text = line.trim();
    if (!text || text === "}" || /^@(?:media|supports|container) [^{]*\{$/.test(text)) continue;
    const brace = text.indexOf(" { ");
    assert.ok(brace > 0 && text.endsWith(" }"), `${at}a line of its rules: ${text}`);
    for (const selector of topLevel(text.slice(0, brace))) assert.ok(scopedOk(selector, n), `${at}the selector ${selector} is not under the block's scope`);
  }
  // As a CSS parser reads them (jsdom's CSSOM): only style rules under the scope, in conditions.
  const walk = (rules) => {
    for (const rule of rules) {
      if (rule.selectorText !== undefined) for (const selector of topLevel(rule.selectorText)) assert.ok(scopedOk(selector, n), `${at}CSSOM's selector ${selector}`);
      else if (rule.cssRules) walk(rule.cssRules);
      assert.ok(!/Import|FontFace|Keyframes|Namespace|Page/.test(rule.constructor.name), `${at}a ${rule.constructor.name}`);
    }
  };
  walk(style.sheet?.cssRules ?? []);
}

/** Every element of `box` sent the events a handler would run on: nothing runs. */
function fire(box, name) {
  for (const element of [box, ...box.querySelectorAll("*")]) {
    for (const type of ["click", "mouseover", "load", "error", "focus", "toggle", "animationstart", "transitionend"]) element.dispatchEvent(new window.Event(type, { bubbles: false }));
  }
  assert.equal(window.ran, 0, `${name}: something of the block ran`);
}

// ---------- every case: the two walks alike, the drawing safe, the same twice ----------
let n = 0;
for (const { name, source, expected } of [...attacks, ...normal]) {
  n += 1;
  const box = frame(n);
  const drawn = visualInto(box, source, { prefix: `gv${n}-`, remote: true, resolveImage });
  assert.equal(drawn.limited, null, `${name}: drawn`);
  if (expected) assert.deepEqual(drawn.dropped, expected, `${name}: what it says it did not show`);
  const report = visualReport(source);
  assert.deepEqual(report, { dropped: drawn.dropped, limited: null }, `${name}: the server's report says what the page does`);
  const markup = visualMarkup(source, { n: String(n), remote: true, resolveImage });
  assert.equal(markup.html, box.innerHTML, `${name}: the server's walk draws the page's markup`);
  assert.deepEqual(markup.dropped, drawn.dropped, `${name}: the server's walk drops the page's`);
  holds(box, n, name);
  fire(box, name);
  // The server's markup parsed again (a reader that puts it in a page) is the same drawing: nothing mutates on the way.
  const reparsed = frame(n);
  const template = document.createElement("template");
  template.innerHTML = markup.html;
  reparsed.append(template.content);
  assert.equal(reparsed.innerHTML, markup.html, `${name}: the server's markup read again the same`);
  holds(reparsed, n, `${name} (its markup read again)`);
  fire(reparsed, name);
  reparsed.remove();
  // The same source drawn again (a frame of the same number) is the same, byte for byte.
  const again = document.createElement("div");
  again.setAttribute("data-doc-visual", String(n));
  assert.deepEqual(visualInto(again, source, { prefix: `gv${n}-`, remote: true, resolveImage }), drawn, `${name}: the same said twice`);
  assert.equal(again.innerHTML, box.innerHTML, `${name}: the same drawn twice`);
}
assert.equal(window.ran, 0, "no script of any block ran, no customized built-in was upgraded");
assert.equal(document.getElementById("doc-edit-map"), null, "an id of Gallery's own is the block's own");
assert.equal(document.querySelectorAll(".doc-callout, [data-ge-unit], [data-block-id], [contenteditable=true]").length, 0, "nothing of the blocks passes for Gallery's own");

// ---------- what the drawing is ----------
{
  const box = frame("f");
  visualInto(box, attacks.find((each) => each.name === "selectors reaching for the page").source, { prefix: "gvf-" });
  const css = box.querySelector("style").textContent;
  assert.match(css, /^\[data-doc-visual="f"\] \{ --tone: #36c \}$/m, ":root is the frame, and keeps what it may set of it");
  assert.match(css, /^\[data-doc-visual="f"\] \{ color: var\(--tone\) \}$/m, "html is the frame");
  assert.match(css, /^\[data-doc-visual="f"\] > \.x \{ padding: 4px \}$/m, "body > .x is the frame's child");
  assert.match(css, /^\[data-doc-visual="f"\] \* \{ box-sizing: border-box \}$/m, "* is what the frame holds");
  assert.match(css, /^\[data-doc-visual="f"\] \.a ~ \.b, \[data-doc-visual="f"\] \.a \+ \.c \{ color: green \}$/m, "each selector of a list under the scope");
  assert.doesNotMatch(css, /\.y|\.z|\.w|translateY|4000px|contents/, "nothing reaches past the frame");
}
{
  const box = frame("i");
  visualInto(box, attacks.find((each) => each.name === "ids and classes that are Gallery's").source, { prefix: "gvi-" });
  assert.equal(box.querySelector("div").id, "gvi-doc-edit-map", "an id prefixed");
  assert.equal(box.querySelector("p").getAttribute("aria-labelledby"), "gvi-doc-edit-map", "an id named by an attribute prefixed");
  assert.equal(box.querySelector("div").className, "keep", "Gallery's classes gone, the block's own kept");
  assert.match(box.querySelector("style").textContent, /^\[data-doc-visual="i"\] #gvi-doc-edit-map \{ color: red \}$/m, "an id of a selector prefixed as the element's");
}
{
  const box = frame("g");
  visualInto(box, normal.find((each) => each.name === "a figure block").source, { prefix: "gvg-" });
  const figure = box.querySelector("figure");
  assert.equal(figure.className, "doc-visual-figure", "a root figure block is the drawing's figure");
  assert.equal(figure.querySelector("figcaption").className, "doc-visual-caption", "its caption the drawing's caption");
  assert.equal(box.querySelector("svg rect").getAttribute("style"), "fill: color-mix(in srgb, var(--doc-text) 8%, transparent)", "a style attribute written anew");
}
{
  const box = frame("s");
  visualInto(box, normal.find((each) => each.name === "an SVG with gradients, markers, clips and masks").source, { prefix: "gvs-" });
  const shapes = box.querySelectorAll("svg > rect");
  assert.equal(shapes[0].getAttribute("fill"), "url(#gvs-g)", "url(#id) to the block's own id");
  assert.equal(shapes[0].getAttribute("mask"), "url(#gvs-fade)", "url('#id') too");
  assert.equal(box.querySelector("lineargradient, linearGradient").id, "gvs-g");
  assert.equal(box.querySelector("line").getAttribute("marker-end"), "url(#gvs-arrow)");
}
{
  // The theme: Gallery's, on the root, never the system's.
  const box = frame("t");
  const said = visualInto(box, normal.find((each) => each.name === "a card that follows the theme").source, { prefix: "gvt-" });
  assert.deepEqual(said.dropped, []);
  const css = box.querySelector("style").textContent;
  assert.match(css, /^html\[data-doc-effective-theme="dark"\] \[data-doc-visual="t"\] \{ --card-ground: #23231f; --card-line: #3a3a34 \}$/m, "a dark :root the frame under Gallery's dark theme");
  assert.match(css, /^html:not\(\[data-doc-effective-theme="dark"\]\) \[data-doc-visual="t"\] \.card \.tag \{ font-weight: 600 \}$/m, "a light rule under Gallery's light theme");
  assert.match(css, /^@media \(min-width: 640px\) \{\n {2}html\[data-doc-effective-theme="dark"\] \[data-doc-visual="t"\] \.card \{ padding: 20px \}\n\}$/m, "the rest of a condition kept around it");
  assert.doesNotMatch(css, /prefers-color-scheme/, "no rule follows the system's theme");
  const tag = box.querySelector(".tag");
  const card = box.querySelector(".card");
  document.documentElement.removeAttribute("data-doc-effective-theme");
  assert.equal(window.getComputedStyle(card).getPropertyValue("--card-ground").trim(), "#fafaf7", "light by default");
  document.documentElement.setAttribute("data-doc-effective-theme", "dark");
  assert.equal(window.getComputedStyle(card).getPropertyValue("--card-ground").trim(), "#23231f", "dark as Gallery says");
  document.documentElement.setAttribute("data-doc-effective-theme", "light");
  assert.equal(window.getComputedStyle(tag).fontWeight, "600", "light as Gallery says");
  document.documentElement.removeAttribute("data-doc-effective-theme");
}
{
  // Two blocks of one class name, the page's own element of it beside them; :root and body are each block's frame.
  const one = frame("a");
  const two = frame("b");
  visualInto(one, `<style>.card { color: rgb(200, 0, 0) } body { font-size: 21px } :root { --hue: 1 }</style><p class="card">一</p>`, { prefix: "gva-" });
  visualInto(two, `<style>.card { color: rgb(0, 0, 200) } * { letter-spacing: 3px }</style><p class="card">二</p>`, { prefix: "gvb-" });
  assert.equal(window.getComputedStyle(one.querySelector(".card")).color, "rgb(200, 0, 0)", "the first block's rule on its own card");
  assert.equal(window.getComputedStyle(two.querySelector(".card")).color, "rgb(0, 0, 200)", "the second's on its own");
  assert.notEqual(window.getComputedStyle(outside).color, "rgb(200, 0, 0)", "the page's own .card none of theirs");
  assert.notEqual(window.getComputedStyle(outside).color, "rgb(0, 0, 200)");
  assert.equal(window.getComputedStyle(one).fontSize, "21px", "body {} is the frame");
  assert.notEqual(window.getComputedStyle(document.body).fontSize, "21px", "and never the page's body");
  assert.notEqual(window.getComputedStyle(outside).letterSpacing, "3px", "* is the frame's alone");
  assert.equal(window.getComputedStyle(document.documentElement).getPropertyValue("--hue"), "", "nor the page's root");
}
{
  // Pictures: of the web while 「显示远程图片」 is on, a stand-in while it is off; a path by the page's resolver, its alt words without one.
  const source = normal.find((each) => each.name === "pictures").source;
  const on = frame("p1");
  visualInto(on, source, { prefix: "gvp1-", remote: true, resolveImage });
  const shown = on.querySelectorAll("img");
  assert.equal(shown.length, 4);
  assert.equal(shown[1].getAttribute("src"), "https://example.com/photo.png");
  assert.equal(shown[1].getAttribute("referrerpolicy"), "no-referrer", "a picture of the web says nothing of the page");
  assert.equal(shown[2].getAttribute("src"), `${RESOLVED}pictures%2Flocal.png`, "a path made an address by the page");
  const off = frame("p2");
  const said = visualInto(off, source, { prefix: "gvp2-", remote: false });
  assert.deepEqual(said.dropped, [], "a picture not shown by a setting is not one Gallery does not show");
  assert.equal(off.querySelectorAll("img").length, 2, "the data: pictures alone");
  const stand = off.querySelector(".doc-visual-image--off");
  assert.equal(stand.getAttribute("title"), "https://example.com/photo.png", "the stand-in's address under the pointer");
  assert.equal(stand.getAttribute("aria-label"), "网上的照片");
  assert.equal(stand.getAttribute("style"), "width: 120px; height: 80px", "the size it was written with");
  assert.equal(off.querySelector(".doc-visual-image--alt").textContent, "文件夹里的图", "a path with no resolver: its alt words");
  const throwing = frame("p3");
  visualInto(throwing, `<img src="a.png" alt="a">`, { prefix: "gvp3-", resolveImage: () => {
    throw new Error("no");
  } });
  assert.equal(throwing.querySelector(".doc-visual-image--alt").textContent, "a", "a resolver that fails: its alt words");
}
{
  // A customized built-in written with is="…" is made again: nothing upgrades it, its attribute said.
  const box = frame("c");
  const said = visualInto(box, `<div is="x-y" class="k">z</div>`, { prefix: "gvc-" });
  assert.deepEqual(said.dropped, ["is"]);
  assert.equal(window.ran, 0, "the customized built-in was not upgraded");
  assert.equal(box.querySelector("div").className, "k", "made again with what it keeps");
}
{
  // A frame with no number of its own takes the prefix's; one not a word is refused.
  const box = document.createElement("div");
  visualInto(box, "<p>a</p>", { prefix: "gv12-" });
  assert.equal(box.getAttribute("data-doc-visual"), "12");
  assert.throws(() => visualInto(box, "<p>a</p>", { prefix: "1-" }), /not an id's start/);
  const odd = document.createElement("div");
  odd.setAttribute("data-doc-visual", '"]{}');
  assert.throws(() => visualInto(odd, "<p>a</p>", { prefix: "gv1-" }), /not a word/);
}
{
  // An empty block: nothing in the frame (the kit's grey line says so); the frame emptied of what it had.
  const box = frame("e");
  box.innerHTML = "<p>old</p>";
  assert.deepEqual(visualInto(box, "", { prefix: "gve-" }), { dropped: [], limited: null });
  assert.equal(box.innerHTML, "");
  assert.deepEqual(visualReport("  \n"), { dropped: [], limited: null });
}

// ---------- the CSS functions alone ----------
assert.deepEqual(cleanStyleAttribute("color: red; ; background:URL(x); width: calc(100% - (2 * 4px)) !important; --a: 1px"), { style: "color: red; width: calc(100% - (2 * 4px)) !important; --a: 1px", dropped: ["CSS 的 url()"] });
assert.deepEqual(cleanStyleAttribute("color: red; .x { color: blue }"), { style: "color: red", dropped: ["CSS 的嵌套规则"] });
assert.deepEqual(cleanStyleAttribute("COLOR: Red; --Mixed: 2px"), { style: "color: Red; --Mixed: 2px", dropped: [] }, "a property's name in lowercase, a custom property's as written");
assert.deepEqual(cleanDeclaration("z-index", "10"), { text: "z-index: 10" });
assert.deepEqual(cleanDeclaration("z-index", "11"), { phrase: "CSS 的 z-index: 11" });
assert.deepEqual(cleanDeclaration("position", "ABSOLUTE"), { text: "position: ABSOLUTE" });
assert.deepEqual(cleanDeclaration("content", "''"), { text: 'content: ""' });
assert.deepEqual(cleanDeclaration("color", "red !important"), { text: "color: red !important" });
assert.deepEqual(cleanDeclaration("color", "red ! important"), { text: "color: red !important" });
assert.deepEqual(cleanDeclaration("color", "red !x"), { phrase: "CSS 的 color" });
assert.deepEqual(cleanDeclaration("color", "rgb(1, 2, 3"), { phrase: "CSS 的 color" }, "a parenthesis that does not close");
assert.deepEqual(cleanDeclaration("color", "  "), null);
assert.deepEqual(cleanDeclaration("margin", "0", { root: true }), { phrase: "CSS 的 margin（整块）" });
assert.deepEqual(cleanDeclaration("border-image", "linear-gradient(red, blue) 1", { root: true }), { phrase: "CSS 的 border-image（整块）" }, "a border image's outset paints past the frame");
assert.deepEqual(cleanDeclaration("x\\79", "1"), { phrase: "CSS 的 x\\79" });
assert.deepEqual(cleanDeclaration("background", "linear-gradient(to right, red, blue)"), { text: "background: linear-gradient(to right, red, blue)" });
assert.deepEqual(cleanDeclaration("transform", "translate3d(1px, 2px, 0) rotateZ(3deg) skewX(1deg) matrix(1, 0, 0, 1, 0, 0)"), { text: "transform: translate3d(1px, 2px, 0) rotateZ(3deg) skewX(1deg) matrix(1, 0, 0, 1, 0, 0)" });
assert.deepEqual(cleanDeclaration("width", "attr(data-w px)"), { phrase: "CSS 的 attr()" });
assert.deepEqual(cleanDeclaration("width", "env(safe-area-inset-left)"), { phrase: "CSS 的 env()" });
assert.deepEqual(cleanDeclaration("background", "src(x.png)"), { phrase: "CSS 的 src()" });
assert.deepEqual(cleanDeclaration("--x", "url(a.png)"), { phrase: "CSS 的 url()" }, "a custom property's value held to the same");

assert.deepEqual(scopeSelectors(":root, html > body > .a, :host .b, body.dark .c, *:hover", { scope: "[S]", ids: "p-" }), { inner: ["[S] > .a", "[S] .b", "[S] body.dark .c", "[S] *:hover"], root: ["[S]"], bad: [], over: false });
assert.deepEqual(scopeSelectors("> .a, + .b, ~ .c, html + .d", { scope: "[S]", ids: "p-" }), { inner: ["[S] > .a"], root: [], bad: ["+ .b", "~ .c", "html + .d"], over: false });
assert.deepEqual(scopeSelectors('#x .y[title="#z,1"], #中', { scope: "[S]", ids: "p-" }), { inner: ['[S] #p-x .y[title="#z,1"]', "[S] #p-中"], root: [], bad: [], over: false }, "ids prefixed outside strings; a comma in a string none");
assert.deepEqual(scopeSelectors(".a[title='x", { scope: "[S]", ids: "p-" }).bad, [".a[title='x"], "a string that does not close");
assert.deepEqual(scopeSelectors(".a:is(.b", { scope: "[S]", ids: "p-" }).bad, [".a:is(.b"], "a parenthesis that does not close");
assert.deepEqual(scopeSelectors(".a", { scope: "[S]", ids: "p-", theme: "dark" }).inner, ['html[data-doc-effective-theme="dark"] [S] .a']);

{
  const { css, dropped } = cleanStylesheet(`
    <!-- .a { color: red } -->
    @media (prefers-color-scheme: dark) { @media (prefers-color-scheme: light) { .never { color: red } } .b { color: blue } }
    @media screen and (prefers-color-scheme: dark) { .c { color: blue } }
    @media only screen and (min-width: 1px) and (prefers-color-scheme: light) { .d { color: blue } }
    @supports (display: grid) { @container card (min-width: 400px) { .e { gap: 2px } } }
    @media (min-width: 1px) { @media (min-width: 2px) { @media (min-width: 3px) { @media (min-width: 4px) { @media (min-width: 5px) { @media (min-width: 6px) { @media (min-width: 7px) { @media (min-width: 8px) { @media (min-width: 9px) { .deep { color: red } } } } } } } } } }
    .f { color: red
  `, { scope: "[S]", ids: "p-" });
  assert.deepEqual(dropped, ["CSS 的 @media"], "past eight conditions deep, the rest said once");
  assert.equal(css, [
    "[S] .a { color: red }",
    'html[data-doc-effective-theme="dark"] [S] .b { color: blue }',
    'html[data-doc-effective-theme="dark"] [S] .c { color: blue }',
    "@media only screen and (min-width: 1px) {",
    '  html:not([data-doc-effective-theme="dark"]) [S] .d { color: blue }',
    "}",
    "@supports (display: grid) {",
    "  @container card (min-width: 400px) {",
    "    [S] .e { gap: 2px }",
    "  }",
    "}",
    "[S] .f { color: red }",
  ].join("\n"), "the page's comment marks read past, a theme never met none, screen alone no condition, a block left open closed");
}
assert.deepEqual(cleanStylesheet("@media (min-width: 1px) { .a { color: red } }", { scope: "[S]", ids: "p-" }).css, "@media (min-width: 1px) {\n  [S] .a { color: red }\n}");
assert.deepEqual(cleanStylesheet("@media (width < 600px) { .a { color: red } }", { scope: "[S]", ids: "p-" }).css, "@media (width < 600px) {\n  [S] .a { color: red }\n}", "a range condition's <");
assert.deepEqual(cleanStylesheet(".a{color:red}/* unclosed", { scope: "[S]", ids: "p-" }).css, "[S] .a { color: red }");
assert.deepEqual(cleanStylesheet('.a { color: red; background: url("}"); } .b { color: blue }', { scope: "[S]", ids: "p-" }), { css: "[S] .a { color: red }\n[S] .b { color: blue }", dropped: ["CSS 的 url()"] }, "a brace in a string no end of a block");
assert.deepEqual(cleanStylesheet(".a { width: calc(1px; } .b { color: red }", { scope: "[S]", ids: "p-" }), { css: "", dropped: ["CSS 的 width"] }, "a parenthesis left open holds the rest, as a browser reads it");

// ---------- the bounds ----------
const limitOf = (source) => {
  const box = frame("L");
  const drawn = visualInto(box, source, { prefix: "gvL-" });
  assert.deepEqual(visualReport(source), drawn, "the server says the page's bound");
  if (drawn.limited) assert.equal(box.childNodes.length, 0, "nothing drawn past a bound");
  box.remove();
  return drawn.limited;
};
const nest = (depth) => `${"<div>".repeat(depth)}x${"</div>".repeat(depth)}`;
assert.equal(limitOf(nest(VISUAL_LIMITS.depth)), null, "64 deep drawn");
assert.equal(limitOf(nest(VISUAL_LIMITS.depth + 1)), "deep", "65 deep not");
assert.equal(limitOf("<i></i>".repeat(VISUAL_LIMITS.elements)), null, "5000 elements drawn");
assert.equal(limitOf("<i></i>".repeat(VISUAL_LIMITS.elements + 1)), "costly", "5001 not");
const filler = (bytes) => `<p>${"x".repeat(bytes - 7)}</p>`;
assert.equal(utf8Length(filler(VISUAL_LIMITS.bytes)), VISUAL_LIMITS.bytes);
assert.equal(limitOf(filler(VISUAL_LIMITS.bytes)), null, "256 KB drawn");
assert.equal(limitOf(filler(VISUAL_LIMITS.bytes + 1)), "big", "a byte past it not");
assert.equal(limitOf(`<p>${"中".repeat(Math.ceil(VISUAL_LIMITS.bytes / 3) + 1)}</p>`), "big", "bytes, not characters");
assert.equal(limitOf(`<style>.a{color:red}${" ".repeat(VISUAL_LIMITS.styleBytes - 20)}</style>`), null, "64 KB of rules drawn");
assert.equal(limitOf(`<style>${" ".repeat(VISUAL_LIMITS.styleBytes / 2)}</style><svg><style>${" ".repeat(VISUAL_LIMITS.styleBytes / 2 + 1)}</style></svg>`), "big", "all its <style>s together past 64 KB not");
assert.equal(limitOf(`<p style="color: red;${" ".repeat(VISUAL_LIMITS.styleAttribute - 11)}">a</p>`), null, "a style attribute of 4 KB drawn");
assert.equal(limitOf(`<p style="color: red;${" ".repeat(VISUAL_LIMITS.styleAttribute - 10)}">a</p>`), "big", "one past it not");
assert.equal(limitOf(`<p ${Array.from({ length: VISUAL_LIMITS.attributes }, (_, i) => `a${i}`).join(" ")}>a</p>`), null, "500 attributes on one element read");
assert.equal(limitOf(`<p ${Array.from({ length: VISUAL_LIMITS.attributes + 1 }, (_, i) => `a${i}`).join(" ")}>a</p>`), "costly", "501 not");
// Read before it is parsed: formatting left open (each made again in every block after it), counted as tags are.
assert.equal(limitOf(`${"<b>".repeat(OPEN_FORMATS_MOST)}x`), null, "16 formats left open drawn");
assert.equal(limitOf(`${"<b>".repeat(OPEN_FORMATS_MOST + 1)}x`), "costly", "17 not");
assert.equal(limitOf(`${"<b>x</b>".repeat(2000)}`), null, "formats closed none open");
assert.equal(limitOf(`${"<a href='#x'>x".repeat(2000)}`), null, "an <a> opened while one is closes it");
assert.equal(sourceLimited(`<p title="<b><b><b><b><b><b><b><b><b><b><b><b><b><b><b><b><b>">x</p>`), null, "a quoted value passed over whole");
assert.equal(sourceLimited(`<!-- ${"<b>".repeat(OPEN_FORMATS_MOST + 1)} -->`), "costly", "a tag counted wherever it stands");
assert.equal(sourceLimited(`${"</i>".repeat(VISUAL_LIMITS.elements + 1)}`), "costly", "end tags too");
assert.equal(sourceLimited("a < b and 1<2 <"), null, "a < not a tag's start");
{
  const many = visualReport(`<p ${Array.from({ length: 300 }, (_, i) => `a${i}`).join(" ")}>a</p>`);
  assert.equal(many.dropped.length, DROPPED_MOST + 1, "a block naming hundreds of attributes: the first hundred said, then …");
  assert.equal(many.dropped.at(-1), "…");
}

// Blocks made to be slow, up to the source's bound. HTML made to be slow to parse: the server's guarded parse stops it or
// reads it within a second and a half (the page's parse is the browser's own, which stops nesting at 512: jsdom's tree here
// overflows its stack on a deep nest and makes a misnest's hundreds of thousands of elements slowly, so the page's side of
// these is the Chrome probe's, tests/probes/visual-safe-chrome.mjs).
const slowHtml = {
  "nested 40,000 deep": nest(40_000).slice(0, VISUAL_LIMITS.bytes),
  "formats left open": "<p><b><i><u><s>x".repeat(Math.floor(VISUAL_LIMITS.bytes / 17)),
  "misnested formats": "<b><div>x</b>".repeat(Math.floor(VISUAL_LIMITS.bytes / 14)),
  "a table's foster parents": `<table>${"<b>x".repeat(Math.floor(VISUAL_LIMITS.bytes / 5) - 10)}</table>`,
  "a tag of 20,000 attributes": `<p ${Array.from({ length: 20_000 }, (_, i) => `a${i}`).join(" ")}>a</p>`.slice(0, VISUAL_LIMITS.bytes - 10),
};
for (const [name, source] of Object.entries(slowHtml)) {
  assert.ok(utf8Length(source) <= VISUAL_LIMITS.bytes, `${name}: within the source's bound`);
  const started = performance.now();
  const report = visualReport(source);
  const server = performance.now() - started;
  assert.notEqual(report.limited, null, `${name}: past a bound`);
  assert.ok(server < 1500, `${name}: ${Math.round(server)} ms on the server`);
}
// The walk's own work and its CSS's, on either side: within a second and a half each.
const slow = {
  "nested 400 deep": nest(400),
  "an identifier 60 KB long in a style": `<style>.a { width: ${"a".repeat(60_000)} }</style>`,
  "parentheses 60 KB deep in a style": `<style>.a { width: ${"(".repeat(60_000)} }</style>`,
  "brackets 60 KB deep in a selector": `<style>.a${"[".repeat(60_000)} { color: red }</style>`,
  "20,000 selectors": `<style>${".a,".repeat(20_000)}.b { color: red }</style>`,
  "30,000 rules": `<style>${".a{color:red}".repeat(5_000)}</style>`,
  "@media 8 deep, many times": `<style>${"@media (a){".repeat(8)}.a{color:red}${"}".repeat(8)}`.repeat(60) + "</style>",
  "4 KB of spaces before an !": `<p style="color:${" ".repeat(4000)}!">a</p>`,
  "url( 15,000 times": `<style>.a { background: ${"url(".repeat(15_000)} }</style>`,
  "strings 60 KB long in a selector": `<style>.a[title="${"x".repeat(60_000)}"] { color: red }</style>`,
  "4,999 elements of 12 attributes": Array.from({ length: 4999 }, (_, i) => `<i ${Array.from({ length: 12 }, (_, j) => `x${j}="${i}"`).join(" ")} class="c${i}" style="color:red"></i>`).join("").slice(0, VISUAL_LIMITS.bytes - 100),
};
for (const [name, source] of Object.entries(slow)) {
  assert.ok(utf8Length(source) <= VISUAL_LIMITS.bytes, `${name}: within the source's bound`);
  let started = performance.now();
  const box = frame("T");
  const drawn = visualInto(box, source, { prefix: "gvT-" });
  const page = performance.now() - started;
  started = performance.now();
  const report = visualReport(source);
  const server = performance.now() - started;
  assert.deepEqual(report, drawn, `${name}: the two sides alike`);
  assert.ok(page < 1500 && server < 1500, `${name}: ${Math.round(page)} ms on the page, ${Math.round(server)} ms on the server`);
  box.remove();
}

// ---------- CSS read as the browser reads it (the review of 2026-12-21, each seen in Chrome 159) ----------
{
  const scoped = { scope: '[data-doc-visual="r"]', ids: "gvr-" };
  // A selector whose strings or brackets the browser ends elsewhere: a form feed ends a string for CSS (a newline once
  // preprocessed), a url( is a url token that a quote makes a bad one running to the first ). Read so, each had a comma
  // of the list in it, and "body *" outside the scope styled the page; now never kept.
  const escapes = {
    "a form feed in a selector's string": 'p:is("\f), body *, q:is("a"b"\f) { color: red }',
    "a url( token in a selector": 'p:is(url(a"b)), body *, q:is(url(c")) { color: red }',
    "a url( token in brackets": ':is([a=url(b"c)]), body *, :is([d=url(e")]) { color: red }',
    "a carriage return in a selector's string": 'p:is("\r), body *, q:is("a"b"\r) { color: red }',
  };
  for (const [name, css] of Object.entries(escapes)) {
    const cleaned = cleanStylesheet(css, scoped);
    assert.equal(cleaned.css, "", `${name}: no rule kept`);
    assert.equal(cleaned.dropped.length, 1, `${name}: said once`);
    assert.match(cleaned.dropped[0], /^CSS 的选择器 /, `${name}: said as a selector`);
    const source = `<style>${css}</style><p>x</p>`;
    const box = frame("r");
    const drawn = visualInto(box, source, { prefix: "gvr-" });
    assert.deepEqual(visualReport(source), drawn, `${name}: the two sides alike`);
    assert.equal(box.querySelector("style"), null, `${name}: no rule drawn`);
    box.remove();
  }
  // A comment between "/" and "*" taken out: never "/*" after (a comment to the browser that hid the next rule's head, its
  // declarations then the frame's own: position, transform, margin and size of the frame itself).
  assert.equal(uncommented("a/**/b"), "ab", "a comment taken out as CSS takes it");
  assert.equal(uncommented("1//**/*x"), "1/ *x", "a / and a * a comment stood between kept apart");
  assert.equal(uncommented("1//**//**/*x"), "1/ *x", "kept apart past two comments");
  const reformed = cleanStylesheet(":root { color: red; padding: 1//**/*x }\np { width: 1*//**/y; position: absolute; transform: translate(-200px) }", scoped);
  assert.doesNotMatch(reformed.css, /\/\*/, "no comment written");
  assert.match(reformed.css, /^\[data-doc-visual="r"\] \{ color: red; padding: 1\/ \*x \}$/m, "the frame's rule ends where it is written");
  assert.match(reformed.css, /^\[data-doc-visual="r"\] p \{ width: 1\*\/y; position: absolute; transform: translate\(-200px\) \}$/m, "the next rule its own");
  // The bounds of the selectors: SELECTORS_MOST of them, HAS_MOST :has() arguments; the rest not kept, said once.
  const count = (css) => (css.match(/\[data-doc-visual="r"\]/g) ?? []).length;
  const many = cleanStylesheet(`${Array(SELECTORS_MOST + 5).fill("*").join(",")} { color: red } .a { color: blue }`, scoped);
  assert.equal(count(many.css), SELECTORS_MOST, "the first SELECTORS_MOST selectors kept");
  assert.doesNotMatch(many.css, /\.a/, "none past them");
  assert.deepEqual(many.dropped, ["CSS 的选择器（太多）"], "said once");
  const has = cleanStylesheet(`:has(${Array(HAS_MOST).fill("u").join(",")}) { color: red } :has(u) { color: blue } .a:has(b) { color: green } .b { color: green }`, scoped);
  assert.match(has.css, /:has\(u(?:,u)*\) \{ color: red \}/, "HAS_MOST :has() arguments kept");
  assert.doesNotMatch(has.css, /:has\(u\) \{ color: blue \}|:has\(b\)/, "none past them");
  assert.match(has.css, /\.b \{ color: green \}/, "a selector of no :has() past them kept");
  assert.deepEqual(has.dropped, ["CSS 的选择器（太多）"], ":has() past the bound said");
  assert.equal(droppedInEnglish("CSS 的选择器（太多）"), "too many CSS selectors");
}

// ---------- the small things ----------
for (const [text, visual] of [["", true], ["  \n\t", true], ["<div>", true], ["\n  <svg/>", true], ["\uFEFF<p>", true], ["a: 1", false], ["# title", false], ["x <b>", false]]) {
  assert.equal(isVisualSource(text), visual, `isVisualSource(${JSON.stringify(text)})`);
}
assert.deepEqual(
  ["<script>", "onclick", "CSS 的 url()", "CSS 的 margin（整块）", "CSS 的选择器 ~ .a", "CSS 的嵌套规则", "javascript: 链接", "http: 图片", "fill 的 url()", "fill 的值", "data-*", ".doc-x"].map(droppedInEnglish),
  ["<script>", "onclick", "CSS url()", "CSS margin (on the whole block)", "CSS selector ~ .a", "nested CSS rules", "javascript: link", "http: picture", "fill's url()", "fill value", "data-*", ".doc-x"],
);

console.log(`Checked visual blocks' sanitizer: ${attacks.length} attacks and ${normal.length} ordinary blocks drawn by the page's walk and reported by the server's alike, nothing of them run, loaded, past the frame or Gallery's; its CSS, its theme, its bounds and ${Object.keys(slowHtml).length + Object.keys(slow).length} blocks made to be slow.`);
