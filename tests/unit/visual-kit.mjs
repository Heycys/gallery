import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { loadKitFile } from "../../src/render/kit-build.mjs";
import { STYLE_WORDS, kitWords } from "../../src/render/kit/words.js";
import { LANGUAGES, guessLanguage, visualLanguage } from "../../src/shared/code-languages.mjs";
import { autoLanguage, grammarOf, grammarsFor, pageGrammars } from "../../src/shared/code-grammars.mjs";
import { VIEW_ATTRIBUTES, VIEW_VISUAL, VISUAL_LOOK, codeFileOf, codeViewOf, fitCodeView, setVisualLook, visualLookOf } from "../../src/shared/code-view.mjs";
import { COMPONENTS, usedComponents, vocabulary } from "../../src/shared/components/index.mjs";
import { ASSETS } from "../../src/render/assets.mjs";
import { parseReport } from "../../src/render/report-tree.mjs";
import { FOLDER_FILE_ROUTE } from "../../src/shared/media.mjs";
import { PICTURES_GLOBAL } from "../../src/shared/workspace-address.mjs";

// 可视化块 (0.5.2, its two looks 0.5.4; docs/render.md "Visual blocks", docs/components/code.md): a code block whose code the kit
// (code.js visual.js) draws as a card, in a frame after its pre; one look at a time, the card or the code.
//   - which open as their card: gallery (any case) and code starting with < or empty, a gallery-card one the converter reads
//     (visual-cards.js, a script the page loads for it alone); which open as their code with a switch: html, svg, xml and code of no
//     language read as HTML, starting with a tag, that shows something; none: a gallery block of YAML (another tool's), HTML that
//     shows nothing, a card the converter cannot read (its tags do not pair), one of a script (jsx);
//   - an AI answer's card of what the converter does not know (a button, a field, an expression) its card all the same, what it
//     does not show said by its switch, in the page's words;
//   - the frame (there exactly while the card shows): div.doc-visual after the pre, contenteditable="false", data-doc-dev (no component starts in it, the editor and an
//     export take none of it), numbered (data-doc-visual) and its ids gv<n>-, two blocks of the same class names each its own scope;
//   - an empty one (data-doc-visual-empty: the stylesheet's grey line, its word --doc-word-visual-empty), one too large to draw
//     (its code, a line above it saying so, no switch), one with what it does not show (the phrases said by its switch, no line);
//   - the switch: in the toolbar before copy, the words and the mark of the look a press shows; the kit's attribute where the page
//     does not edit and the editor's where it does, gone at the block's own look; a folded block folded still, whichever look; copy takes
//     the code alone; HTML code's card alone kept in this browser (codeViewOf), for the language it was shown for;
//   - drawn again (DocCode.draw, DocCode.visual with the editor's text), its language changed: what it drew gone;
//   - pictures: one of the web not loaded where the folder shows none (main[data-ge-remote-off]), one of a path through the
//     page's resolver (DocCode.visualImages), else the folder's picture route the page names (PICTURES_GLOBAL, the server's
//     script: server/page-pipeline.mjs picturesScript), none where it names none (an export: its alt);
//   - an export of the view: DocKit.dehydrate takes the frame, its line and the kit's mark off, as the export's cleaning does what
//     is data-doc-dev; the grammars it carries HTML's (the kit's reading and the command's), the code script with it;
//   - its language: HTML in the bar, both; not in the menu of languages, never guessed (自动识别), colored as HTML (gallery-card as JSX).

const sources = Object.fromEntries(await Promise.all(["runtime", "state", "tokens", "visual-cards", "code"].map(async (name) => [name, await loadKitFile(`${name}.js`)])));

function environment(body, { lang = "zh-CN", root = "", globals = {}, cards = false } = {}) {
  const dom = new JSDOM(`<!doctype html><html lang="${lang}"${root}><head></head><body>${body}</body></html>`, { url: "https://report.test/~fp-abcdefghijklmnopqrstuvwxyz/generated/doc1.html", runScripts: "outside-only" });
  const w = dom.window;
  w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  w.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
  const frames = new Map();
  let frame = 0;
  w.requestAnimationFrame = (fn) => { frames.set(++frame, fn); return frame; };
  w.cancelAnimationFrame = (id) => frames.delete(id);
  w.HTMLElement.prototype.getBoundingClientRect = () => ({ width: 400, height: 300, x: 0, y: 0, left: 0, top: 0, right: 400, bottom: 300 });
  const errors = [];
  w.console.error = (...args) => errors.push(args.map((arg) => String(arg?.message ?? arg)).join(" "));
  Object.assign(w, globals); // what the server's scripts in the head say before the kit runs
  for (const name of ["runtime", "state", "tokens", ...(cards ? ["visual-cards"] : []), "code"]) w.eval(sources[name]);
  w.document.dispatchEvent(new w.Event("DOMContentLoaded"));
  return { dom, w, document: w.document, errors };
}

const block = (id, language, code, { title = "", attrs = "" } = {}) => `<div class="doc-code" id="${id}"${language === null ? "" : ` data-language="${language}"`}${attrs}><div class="doc-code-title">${title}</div><pre><code>${code}</code></pre></div>`;
const esc = (text) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const CARD = `<style>.stat { display: flex; gap: 16px; } .stat > div { color: var(--doc-success); }</style>\n<div class="stat" id="top"><div><b>18</b></div><div><b>5</b></div></div>`;
const OTHER = `<style>.stat { color: var(--doc-danger); }</style><div class="stat">x</div>`;
const SCRIPTED = `<div onclick="go()">a</div><script>window.ran = true</script>`;
const CARD_OK = "<card padding={4}>\n  <title>周报</title>\n  <text>完成 **三项**</text>\n</card>";
const CARD_PART = '<card>\n  <title>报名情况</title>\n  <Button label="报名" onClickAction={{type: "go"}}/>\n  <text>{done ? "完成" : "进行中"}</text>\n  <Image src="http://example.test/a.png" alt="合影"/>\n</card>';
const CARD_BAD = "<card>\n  <row>\n  <text>点我</text>\n</card>";
const big = `<div>${"<span>x</span>".repeat(20000)}</div>`; // 300 KB: past the limit of the source's size

{
  const body = `<main class="doc-page">`
    + block("v1", "gallery", esc(CARD))
    + block("v2", "Gallery", esc(OTHER))
    + block("html", "html", esc("<div>its card</div>"))
    + block("nothing", "html", esc("<div></div>"))
    + block("words", "html", "no tag first")
    + block("svg", "svg", esc('<svg viewBox="0 0 10 10"><rect width="10" height="10"/></svg>'))
    + block("script", "javascript", esc("<b>x</b>"))
    + block("card", "gallery-card", esc(CARD_OK))
    + block("part", "gallery-card", esc(CARD_PART))
    + block("unread", "gallery-card", esc(CARD_BAD))
    + block("yaml", "gallery", esc("kind: chart\nvalue: 3"))
    + block("titled", null, esc("<div>no language</div>"), { title: "x.gallery" })
    + block("empty", "gallery", "")
    + block("scripted", "gallery", esc(SCRIPTED))
    + block("big", "gallery", esc(big))
    + `</main>`;
  const { w, document, errors } = environment(body, { cards: true });
  const $ = (id) => document.getElementById(id);
  const switchOf = (id) => $(id).querySelector(".doc-code-toolbar > .doc-code-source");
  const frameOf = (id) => $(id).querySelector(":scope > .doc-visual");

  // Which draw.
  for (const id of ["v1", "v2", "empty", "scripted", "card", "part"]) assert.ok(frameOf(id) && switchOf(id)?.getAttribute("aria-label") === "查看源码", `${id}: opens as its card, its switch showing its code`);
  for (const id of ["html", "svg", "titled"]) assert.ok(!frameOf(id) && switchOf(id)?.getAttribute("aria-label") === "显示可视化卡片", `${id}: opens as its code, its switch showing its card`);
  for (const id of ["yaml", "nothing", "words", "script", "unread", "big"]) assert.ok(!frameOf(id) && !switchOf(id), `${id}: a code block, no switch`);
  assert.equal(frameOf("card").querySelector("style") !== null && frameOf("card").textContent.includes("周报"), true, "an AI answer's card converted as the page draws it");
  assert.equal($("card").querySelector(":scope > pre").textContent, CARD_OK, "its code the card as it was written");
  // One of what the converter does not know: drawn, its button no button, its code as written, what is not there said.
  const words = [...frameOf("part").querySelector(".card").children].map((node) => node.textContent.trim());
  assert.deepEqual(words, ["报名情况", "报名", '{done ? "完成" : "进行中"}', "合影"]);
  assert.ok(frameOf("part").querySelector("span.button") && !frameOf("part").querySelector("button, img, [onclick]"), "a button's look, nothing to press; a picture of http its alt");
  assert.equal($("part").querySelector(":scope > pre").textContent, CARD_PART);
  assert.equal(switchOf("part").getAttribute("data-doc-tip"), '查看源码。这张卡片里没有显示：<Button> 的动作、{done ? "完成" : "进行中"} 的结果、http: 图片');
  assert.equal(switchOf("card").getAttribute("data-doc-tip"), null, "a card drawn whole says nothing");
  assert.equal(w.DocCode.languageOf($("titled")), "html", "自动识别 reads it as HTML, never as a visual block");

  // The frame, after its pre: the page's alone, numbered, its ids and styles its own.
  const one = frameOf("v1");
  assert.equal(one.previousElementSibling, $("v1").querySelector(":scope > pre"), "the frame stands right after the pre");
  assert.equal(one.getAttribute("contenteditable"), "false");
  assert.ok(one.hasAttribute("data-doc-dev"), "data-doc-dev: no editor or export takes it, no component starts in it");
  const n1 = one.getAttribute("data-doc-visual");
  const n2 = frameOf("v2").getAttribute("data-doc-visual");
  assert.match(n1, /^\d+$/);
  assert.notEqual(n1, n2, "each frame its own number");
  assert.equal(one.firstElementChild?.localName, "style", "its styles first");
  assert.ok(one.querySelector(":scope > style").textContent.includes(`[data-doc-visual="${n1}"]`), "its rules scoped to its frame");
  assert.ok(!frameOf("v2").querySelector(":scope > style").textContent.includes(`[data-doc-visual="${n1}"]`), "the other's to its own");
  assert.equal(one.querySelector(`#gv${n1}-top`)?.className, "stat", "its ids prefixed gv<n>-");
  assert.equal(document.getElementById("top"), null);
  assert.equal(one.querySelector(".stat b").textContent, "18");
  assert.equal($("v1").querySelector(":scope > pre").textContent, CARD, "its code as it was");

  // Copy takes the code alone: what the kit's copy reads (codeText) holds nothing of the drawing.
  let copied = null;
  Object.defineProperty(w.navigator, "clipboard", { value: { writeText: async (text) => { copied = text; } }, configurable: true });
  $("v1").querySelector(".doc-code-copy").click();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(copied, CARD, "copy takes its code");

  // Its toolbar: the switch before copy, copy before nothing else of the kit's (the editor's "…" comes after it), wrap before both.
  const source = switchOf("v1");
  assert.equal(source.nextElementSibling, $("v1").querySelector(".doc-code-copy"), "the switch stands before copy");
  assert.deepEqual([...$("v1").querySelector(".doc-code-toolbar").children].map((node) => node.className), ["doc-code-language", "doc-code-separator", "doc-code-wrap", "doc-code-source", "doc-code-copy"]);
  assert.equal(source.getAttribute("aria-pressed"), null, "a switch between two looks, no state of its own");
  for (const id of ["v1", "card", "unread"]) assert.equal($(id).querySelector(".doc-code-language").textContent, "HTML", `${id}: its language says HTML`);

  // The switch on a page that does not edit: the kit's attribute; again, off.
  source.click();
  assert.ok(visualLookOf($("v1")) === "source" && $("v1").getAttribute(VISUAL_LOOK) === "source" && !$("v1").hasAttribute(VIEW_VISUAL), "the kit's attribute where the page does not edit");
  assert.ok(!frameOf("v1") && source.getAttribute("aria-label") === "显示可视化卡片" && source.getAttribute("data-doc-look") === "card" && switchOf("v1") === source, "its code alone, the same button showing its card");
  source.click();
  assert.ok(!$("v1").hasAttribute(VISUAL_LOOK) && frameOf("v1")?.querySelector(".stat b")?.textContent === "18" && source.getAttribute("aria-label") === "查看源码", "pressed again: its card alone, drawn anew");
  // HTML code's card.
  switchOf("html").click();
  assert.ok(frameOf("html")?.textContent === "its card" && $("html").getAttribute(VISUAL_LOOK) === "card", "HTML code's card");
  switchOf("html").click();
  assert.ok(!frameOf("html") && !$("html").hasAttribute(VISUAL_LOOK), "and its code again");
  // Folding is none of the switch's: a folded block's code comes back folded, and its card again.
  $("v2").classList.add("doc-code--folded");
  switchOf("v2").click();
  assert.ok($("v2").classList.contains("doc-code--folded") && !frameOf("v2"), "a folded block's code shown is folded still");
  switchOf("v2").click();
  assert.ok($("v2").classList.contains("doc-code--folded") && frameOf("v2"), "and its card again");
  $("v2").classList.remove("doc-code--folded");
  // Where the page edits: the editor's attribute (its own click answers it there; the kit's sets the same).
  document.documentElement.setAttribute("data-ge-editing", "");
  source.click();
  assert.equal($("v1").getAttribute(VIEW_VISUAL), "source", "the editor's attribute where the page edits");
  assert.ok(!$("v1").hasAttribute(VISUAL_LOOK));
  source.click();
  assert.ok(!$("v1").hasAttribute(VIEW_VISUAL));
  document.documentElement.removeAttribute("data-ge-editing");
  // The editor's own way (DocCode.look): the look asked, from the text it gives; none for code that draws nothing.
  assert.equal(w.DocCode.look($("html"), "card", "<i>typed</i>"), "card");
  assert.equal(frameOf("html").textContent, "typed", "drawn from the editor's text");
  assert.equal(w.DocCode.look($("html"), "source"), "source");
  assert.equal(w.DocCode.look($("yaml"), "card"), null);

  // Empty; too large; what it does not show.
  assert.ok(frameOf("empty").hasAttribute("data-doc-visual-empty"), "an empty one is marked: its grey line");
  assert.equal(frameOf("empty").childNodes.length, 0);
  assert.ok(STYLE_WORDS["visual-empty"] && kitWords().code["visual-empty"].zh === "空的可视化块", "its line the stylesheet's word");
  const bigNote = $("big").querySelector(":scope > .doc-visual-note");
  assert.equal(bigNote?.textContent, "这一块太大，只显示源码", "past the limit: its code, a line saying why");
  assert.ok(bigNote.hasAttribute("data-doc-dev"));
  const said = switchOf("scripted").getAttribute("data-doc-tip");
  assert.ok(said.startsWith("查看源码。这张卡片里没有显示：") && /<script>/.test(said) && /onclick/i.test(said), "what its card does not show, said by its switch");
  assert.equal($("scripted").querySelector(":scope > .doc-visual-note"), null, "no line under the card");
  switchOf("scripted").click();
  assert.equal(switchOf("scripted").getAttribute("data-doc-tip"), null, "its code shown, nothing left out");
  switchOf("scripted").click();
  assert.equal(frameOf("scripted").querySelector("script, [onclick]"), null);
  assert.equal(w.ran, undefined, "nothing ran");
  assert.equal($("v1").querySelector(":scope > .doc-visual-note"), null, "nothing to say, no line");

  // Drawn again: with the editor's text (its pre holding line numbers then); taken away when it is no visual block any more.
  const redrawn = w.DocCode.visual($("v1"), `<p id="again">again</p>`);
  assert.deepEqual([...redrawn.dropped], []);
  assert.equal(redrawn.limited, null);
  assert.equal(redrawn.look, "card");
  const drawnNow = frameOf("v1").getAttribute("data-doc-visual");
  assert.equal(frameOf("v1").querySelector(`#gv${drawnNow}-again`)?.textContent, "again", "drawn again, its ids its frame's");
  assert.equal(w.DocCode.visual($("v1"), "plain words"), null, "code no longer starting with <: none");
  assert.equal(frameOf("v1"), null, "its frame gone");
  assert.equal($("v1").querySelector(".doc-code-source"), null, "its </> gone");
  w.DocCode.draw($("v1"));
  assert.ok(frameOf("v1"), "DocCode.draw draws it again from its pre");
  $("v1").setAttribute("data-language", "css");
  w.DocCode.draw($("v1"));
  assert.ok(!frameOf("v1") && !switchOf("v1"), "its language changed to one that draws nothing: no frame, no switch");
  $("html").setAttribute("data-language", "gallery");
  w.DocCode.draw($("html"));
  assert.equal(frameOf("html")?.textContent, "its card", "an HTML block written a visual block (another program's write) drawn");
  $("html").setAttribute("data-language", "html");
  w.DocCode.draw($("html"));

  // An export of the view: what the kit drew comes off (dehydrate), the export's cleaning taking what is data-doc-dev besides; the
  // looks the page shows put on its copy (DocCode.copyLooks, ui.js), whichever attribute the page keeps them in.
  setVisualLook($("v2"), "source");
  setVisualLook($("html"), "card", { editing: true });
  const copy = document.querySelector("main").cloneNode(true);
  const looks = w.DocCode.copyLooks(document.querySelector("main"), copy);
  w.DocKit.dehydrate(copy);
  assert.equal(copy.querySelector(".doc-visual, .doc-visual-note, .doc-code-source"), null, "an export of the view holds no drawing");
  assert.equal(copy.querySelector(`[${VISUAL_LOOK}]`), null, "nor the kit's mark");
  looks();
  assert.deepEqual([...copy.querySelectorAll(`[${VISUAL_LOOK}]`)].map((node) => [node.id, node.getAttribute(VISUAL_LOOK)]), [["v2", "source"], ["html", "card"]], "each look of the reader's on its copy");
  assert.equal(copy.querySelector("#v2 > pre").textContent, OTHER, "its code as it is");
  assert.deepEqual([...w.DocCode.grammarsUsed(copy)].sort(), ["css", "html", "javascript", "jsx"], "the copy carries HTML's grammar for it, JSX's for an AI answer's card");
  assert.deepEqual(errors, []);
}

// Pictures: of the web not loaded where the folder shows none; of a path through the page's resolver, a local folder's media
// route by default (the page served under its folder's prefix, its main's file id, at the route the server's script names).
{
  const pictures = `<img id="web" src="https://example.test/a.png" alt="web"><img id="near" src="pics/a.png" alt="near">`;
  const off = environment(`<main class="doc-page" data-ge-remote-off="" data-doc-id="doc1">${block("p", "gallery", esc(pictures))}</main>`, { globals: { [PICTURES_GLOBAL]: FOLDER_FILE_ROUTE } });
  assert.equal(off.document.querySelector(".doc-visual img[alt='web']"), null, "a picture of the web is not loaded where the folder shows none");
  const stand = off.document.querySelector(".doc-visual .doc-visual-image--off");
  assert.ok(stand && stand.getAttribute("aria-label") === "web" && stand.getAttribute("title") === "https://example.test/a.png", "its alt words in its place, its address under the pointer");
  const near = off.document.querySelector(".doc-visual img[alt='near']");
  assert.match(near?.getAttribute("src") ?? "", /^\/~fp-abcdefghijklmnopqrstuvwxyz\/__gallery\/folder\/file\/doc1\?src=pics%2Fa\.png/, "a path through the folder's media route");
  off.w.DocCode.visualImages((src) => `/media/${src}`);
  assert.equal(off.document.querySelector(".doc-visual img[alt='near']")?.getAttribute("src"), "/media/pics/a.png", "the page's resolver, drawn again");
  // A page that names no picture route (an export: the server's scripts are none of it, and the kit names no address of the
  // server's), even under a folder's prefix with a file id: no address, its alt words in its place.
  const unnamed = environment(`<main class="doc-page" data-doc-id="doc1">${block("p", "gallery", esc(pictures))}</main>`);
  assert.equal(unnamed.document.querySelector(".doc-visual img[alt='near']"), null, "no picture of a path where the page names no route");
  assert.deepEqual([...unnamed.document.querySelectorAll(".doc-visual .doc-visual-image--alt")].map((each) => each.getAttribute("aria-label")), ["near"], "its alt words in its place");
  assert.ok(!sources.code.includes("/__gallery/"), "code.js names no address of the server's");
  // A path the browser reads as another host's (\\host\…, /\host/…: the cleaning hands it over as a path), given back as it
  // came by the page's resolver: no address, its alt words in its place.
  const hosts = `<img src="\\\\example.test\\a.png" alt="unc"><img src="/\\example.test/b.png" alt="slashes">`;
  const raw = environment(`<main class="doc-page">${block("h", "gallery", esc(hosts))}</main>`);
  raw.w.DocCode.visualImages((src) => src);
  assert.equal(raw.document.querySelector(".doc-visual img"), null, "no picture of another host through the resolver");
  assert.deepEqual([...raw.document.querySelectorAll(".doc-visual .doc-visual-image--alt")].map((each) => each.getAttribute("aria-label")), ["unc", "slashes"]);
  const on = environment(`<main class="doc-page">${block("p", "gallery", esc(pictures))}</main>`);
  assert.equal(on.document.querySelector(".doc-visual img[alt='web']")?.getAttribute("src"), "https://example.test/a.png", "shown where the folder shows them");
}

// English words where the page is English; the language's names.
{
  const { document } = environment(`<main class="doc-page">${block("p", "gallery-card", esc(CARD_PART))}</main>`, { lang: "en", cards: true });
  assert.equal(document.querySelector("#p .doc-code-source").getAttribute("data-doc-tip"), 'View source. Not shown in this card: <Button>\'s action, the result of {done ? "完成" : "进行中"}, http: picture');
}
{
  const { w, document } = environment(`<main class="doc-page">${block("v", "gallery", esc("<b>x</b>"))}${block("c", "gallery-card", esc("<card></card>"))}</main>`, { lang: "en" });
  assert.equal(document.querySelector("#v .doc-code-language").textContent, "HTML");
  assert.equal(document.querySelector("#v .doc-code-source").getAttribute("aria-label"), "View source");
  document.querySelector("#v .doc-code-source").click();
  assert.equal(document.querySelector("#v .doc-code-source").getAttribute("aria-label"), "Show as a visual card");
  assert.equal(w.DocCode.languageName("gallery-card"), "HTML");
  assert.equal(document.querySelector("#c > .doc-visual, #c .doc-code-source"), null, "without its converter an AI answer's card is a code block");
}

// The language, its grammar, its name, never guessed.
assert.ok(!LANGUAGES.some(({ id, name, words }) => /gallery|可视化|卡片/i.test(`${id} ${name} ${words}`)), "no language of the menu");
assert.ok(visualLanguage("Gallery") && visualLanguage("gallery-card") && !visualLanguage("html"));
assert.equal(grammarOf("gallery"), "html");
assert.equal(grammarOf("GALLERY"), "html");
assert.equal(grammarOf("gallery-card"), "jsx");
assert.deepEqual([...grammarsFor(["gallery"])].sort(), ["css", "html", "javascript"]);
assert.equal(autoLanguage("chart.gallery", "<div>x</div>"), "html", "a title's extension never makes a visual block");
for (const sample of ["<div class=\"a\"><b>x</b></div>", "<svg viewBox=\"0 0 10 10\"><path d=\"M0 0\"/></svg>", "```gallery\n<div></div>\n```"]) assert.notEqual(guessLanguage(sample), "gallery");
assert.deepEqual([...pageGrammars(parseReport(`<main>${block("v", "gallery", esc(CARD))}</main>`))].sort(), ["css", "html", "javascript"], "the command's export carries HTML's grammar for it");
const code = COMPONENTS.find((component) => component.id === "code");
assert.deepEqual(usedComponents(`<div class="doc-code" data-language="gallery">`, () => false).map((each) => each.id).filter((id) => id === "code"), ["code"], "a document with one loads the code script");
assert.ok(code.runtime.generated.includes(".doc-visual") && code.runtime.generated.includes(".doc-visual-note"), "the frame and its line are generated");
assert.deepEqual(code.runtime.attrs[".doc-code"], [VISUAL_LOOK]);
// The converter's script: loaded by a page that has such a block alone.
const cards = ASSETS.find((asset) => asset.id === "visual-cards");
assert.ok(cards.uses.test('<div class="doc-code" data-language="gallery-card">') && !cards.uses.test('<div class="doc-code" data-language="gallery">') && !cards.uses.test("<p>gallery-card</p>"));
assert.ok(!sources.code.includes("DocVisualCards = "), "none of it in code.js");
const words = vocabulary();
assert.ok(words.runtime.has("doc-visual") && words.isInternal("doc-code-source") && words.isInternal("data-doc-visual"), "its names the kit's");

// The reading state's helpers.
{
  const { document } = new JSDOM("<div class=\"doc-code\"></div>").window;
  const node = document.querySelector("div");
  setVisualLook(node, "source");
  assert.ok(node.getAttribute(VISUAL_LOOK) === "source" && visualLookOf(node) === "source");
  setVisualLook(node, "source", { editing: true });
  assert.ok(!node.hasAttribute(VISUAL_LOOK) && node.getAttribute(VIEW_VISUAL) === "source", "the editor's in its place");
  setVisualLook(node, null);
  assert.ok(visualLookOf(node) === null && node.getAttributeNames().length === 1);
  // Kept in this browser: HTML code's card, for the language it was shown for; a visual block's code never.
  assert.ok(VIEW_ATTRIBUTES.includes(VIEW_VISUAL));
  node.setAttribute("data-language", "html");
  setVisualLook(node, "source", { editing: true });
  assert.equal(codeViewOf(node)?.visual, undefined, "a block's code shown: not kept");
  setVisualLook(node, "card", { editing: true });
  const kept = codeViewOf(node);
  assert.equal(kept?.visual, "card");
  assert.deepEqual([fitCodeView(kept), fitCodeView({ visual: "source" })], [kept, null], "what a browser keeps of it");
  assert.equal(codeFileOf(node).visual, "html", "its language beside it: another language starts from its code (view-state.mjs)");
}

console.log("Checked visual blocks in the kit: which draw, the frame (after the pre, data-doc-dev, numbered, ids and styles its own), empty, too large and what it does not show, </> (the kit's mark, the editor's attribute, never kept), copy, drawing again and taking away, pictures (the folder's remote setting, the page's resolver), an export of the view, the language (its name, its grammar, never guessed).");
