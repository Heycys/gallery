import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { loadKitFile } from "../../src/render/kit-build.mjs";
import { STYLE_WORDS, kitWords } from "../../src/render/kit/words.js";
import { LANGUAGES, guessLanguage, visualLanguage } from "../../src/shared/code-languages.mjs";
import { autoLanguage, grammarOf, grammarsFor, pageGrammars } from "../../src/shared/code-grammars.mjs";
import { VIEW_ATTRIBUTES, VIEW_VISUAL, VISUAL_SOURCE, setVisualSource, visualSourceNow } from "../../src/shared/code-view.mjs";
import { COMPONENTS, usedComponents, vocabulary } from "../../src/shared/components/index.mjs";
import { parseReport } from "../../src/render/report-tree.mjs";
import { FOLDER_FILE_ROUTE } from "../../src/shared/media.mjs";
import { PICTURES_GLOBAL } from "../../src/shared/workspace-address.mjs";

// 可视化块 (0.5.2; docs/render.md "Visual blocks", docs/components/code.md): a code block of data-language="gallery" whose code is
// empty or starts with `<`, which the kit (code.js visual.js) draws in a frame after its pre; any other a code block as it was.
//   - which blocks draw: gallery (any case) and code starting with < or empty; html, a gallery block of YAML (another tool's), a
//     block of no language whose title is x.gallery none;
//   - the frame: div.doc-visual after the pre, contenteditable="false", data-doc-dev (no component starts in it, the editor and an
//     export take none of it), numbered (data-doc-visual) and its ids gv<n>-, two blocks of the same class names each its own scope;
//   - an empty one (data-doc-visual-empty: the stylesheet's grey line, its word --doc-word-visual-empty), one too large to draw
//     (data-doc-visual-limited, its line saying so, no </>), one with what it does not show (its line, the phrases under the pointer);
//   - </>: in the toolbar before copy, the kit's mark where the page does not edit and the editor's where it does (never kept:
//     no attribute of VIEW_ATTRIBUTES), aria-pressed and its words; copy takes the code alone;
//   - drawn again (DocCode.draw, DocCode.visual with the editor's text), its language changed (decorate): what it drew gone;
//   - pictures: one of the web not loaded where the folder shows none (main[data-ge-remote-off]), one of a path through the
//     page's resolver (DocCode.visualImages), else the folder's picture route the page names (PICTURES_GLOBAL, the server's
//     script: server/page-pipeline.mjs picturesScript), none where it names none (an export: its alt);
//   - an export of the view: DocKit.dehydrate takes the frame, its line and the kit's mark off, as the export's cleaning does what
//     is data-doc-dev; the grammars it carries HTML's (the kit's reading and the command's), the code script with it;
//   - its language: in the menu (可视化块, Visual block), never guessed (自动识别), colored as HTML (gallery-card as JSX).

const sources = Object.fromEntries(await Promise.all(["runtime", "state", "tokens", "code"].map(async (name) => [name, await loadKitFile(`${name}.js`)])));

function environment(body, { lang = "zh-CN", root = "", globals = {} } = {}) {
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
  for (const name of ["runtime", "state", "tokens", "code"]) w.eval(sources[name]);
  w.document.dispatchEvent(new w.Event("DOMContentLoaded"));
  return { dom, w, document: w.document, errors };
}

const block = (id, language, code, { title = "", attrs = "" } = {}) => `<div class="doc-code" id="${id}"${language === null ? "" : ` data-language="${language}"`}${attrs}><div class="doc-code-title">${title}</div><pre><code>${code}</code></pre></div>`;
const esc = (text) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const CARD = `<style>.stat { display: flex; gap: 16px; } .stat > div { color: var(--doc-success); }</style>\n<div class="stat" id="top"><div><b>18</b></div><div><b>5</b></div></div>`;
const OTHER = `<style>.stat { color: var(--doc-danger); }</style><div class="stat">x</div>`;
const SCRIPTED = `<div onclick="go()">a</div><script>window.ran = true</script>`;
const big = `<div>${"<span>x</span>".repeat(20000)}</div>`; // 300 KB: past the limit of the source's size

{
  const body = `<main class="doc-page">`
    + block("v1", "gallery", esc(CARD))
    + block("v2", "Gallery", esc(OTHER))
    + block("html", "html", esc("<div>not drawn</div>"))
    + block("yaml", "gallery", esc("kind: chart\nvalue: 3"))
    + block("titled", null, esc("<div>no language</div>"), { title: "x.gallery" })
    + block("empty", "gallery", "")
    + block("scripted", "gallery", esc(SCRIPTED))
    + block("big", "gallery", esc(big))
    + `</main>`;
  const { w, document, errors } = environment(body);
  const $ = (id) => document.getElementById(id);
  const frameOf = (id) => $(id).querySelector(":scope > .doc-visual");

  // Which draw.
  for (const id of ["v1", "v2", "empty", "scripted", "big"]) assert.ok(frameOf(id), `${id}: a visual block has its frame`);
  for (const id of ["html", "yaml", "titled"]) assert.equal(frameOf(id), null, `${id}: no visual block, no frame`);
  assert.equal(w.DocCode.isVisual($("v1")), true);
  assert.equal(w.DocCode.isVisual($("yaml")), false, "a gallery block whose code does not start with < is a code block");
  assert.equal(w.DocCode.isVisual($("titled")), false, "a title's extension makes none");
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

  // Its toolbar: </> before copy, saying what it does.
  const source = $("v1").querySelector(".doc-code-toolbar > .doc-code-source");
  assert.ok(source, "a visual block has its </>");
  assert.equal(source.nextElementSibling, $("v1").querySelector(".doc-code-copy"), "</> stands before copy");
  assert.equal(source.getAttribute("aria-pressed"), "false");
  assert.equal(source.getAttribute("aria-label"), "查看源码");
  assert.equal($("html").querySelector(".doc-code-source"), null, "a code block has none");
  assert.equal($("v1").querySelector(".doc-code-language").textContent, "可视化块", "its language says 可视化块");

  // </> on a page that does not edit: the kit's mark, pressed; again, off.
  source.click();
  assert.ok($("v1").hasAttribute(VISUAL_SOURCE) && !$("v1").hasAttribute(VIEW_VISUAL), "the kit's mark where the page does not edit");
  assert.equal(source.getAttribute("aria-pressed"), "true");
  assert.equal(source.getAttribute("aria-label"), "收起源码");
  source.click();
  assert.ok(!$("v1").hasAttribute(VISUAL_SOURCE), "pressed again: its drawing alone");
  // Where the page edits: the editor's attribute (its own click answers it there; the kit's sets the same).
  document.documentElement.setAttribute("data-ge-editing", "");
  source.click();
  assert.equal($("v1").getAttribute(VIEW_VISUAL), "source", "the editor's attribute where the page edits");
  assert.ok(!$("v1").hasAttribute(VISUAL_SOURCE));
  assert.ok(!VIEW_ATTRIBUTES.includes(VIEW_VISUAL), "never kept in the browser with the reading state");
  source.click();
  assert.ok(!$("v1").hasAttribute(VIEW_VISUAL));
  document.documentElement.removeAttribute("data-ge-editing");

  // Empty; too large; what it does not show.
  assert.ok(frameOf("empty").hasAttribute("data-doc-visual-empty"), "an empty one is marked: its grey line");
  assert.equal(frameOf("empty").childNodes.length, 0);
  assert.ok(STYLE_WORDS["visual-empty"] && kitWords().code["visual-empty"].zh === "空的可视化块", "its line the stylesheet's word");
  assert.ok(frameOf("big").hasAttribute("data-doc-visual-limited"), "past the limit: nothing drawn");
  assert.equal(frameOf("big").childNodes.length, 0);
  const bigNote = $("big").querySelector(":scope > .doc-visual-note");
  assert.equal(bigNote?.textContent, "这一块太大，只显示源码");
  assert.ok(bigNote.hasAttribute("data-doc-visual-limited") && bigNote.hasAttribute("data-doc-dev"));
  assert.equal($("big").querySelector(".doc-code-source")?.getAttribute("aria-pressed") ?? "false", "false");
  const said = $("scripted").querySelector(":scope > .doc-visual-note");
  assert.ok(said && /^有 \d+ 处 Gallery 不显示$/.test(said.textContent), "what it does not show, counted");
  assert.ok(/<script>/.test(said.getAttribute("data-doc-tip")) && /onclick/i.test(said.getAttribute("data-doc-tip")), "named under the pointer");
  assert.equal(said.previousElementSibling, frameOf("scripted"), "the line right after the frame");
  assert.equal(frameOf("scripted").querySelector("script, [onclick]"), null);
  assert.equal(w.ran, undefined, "nothing ran");
  assert.equal($("v1").querySelector(":scope > .doc-visual-note"), null, "nothing to say, no line");

  // Drawn again: with the editor's text (its pre holding line numbers then); taken away when it is no visual block any more.
  const redrawn = w.DocCode.visual($("v1"), `<p id="again">again</p>`);
  assert.deepEqual([...redrawn.dropped], []);
  assert.equal(redrawn.limited, null);
  assert.equal(frameOf("v1").querySelector(`#gv${n1}-again`)?.textContent, "again", "drawn again in the same frame, the same number");
  assert.equal(w.DocCode.visual($("v1"), "plain words"), null, "code no longer starting with <: none");
  assert.equal(frameOf("v1"), null, "its frame gone");
  assert.equal($("v1").querySelector(".doc-code-source"), null, "its </> gone");
  w.DocCode.draw($("v1"));
  assert.ok(frameOf("v1"), "DocCode.draw draws it again from its pre");
  $("v1").setAttribute("data-language", "html");
  w.DocCode.decorate($("v1"));
  assert.equal(frameOf("v1"), null, "its language changed: no frame");
  $("html").setAttribute("data-language", "gallery");
  w.DocCode.draw($("html"));
  assert.equal(frameOf("html")?.textContent, "not drawn", "an HTML block made a visual block (its language menu) drawn");

  // An export of the view: what the kit drew comes off (dehydrate), the export's cleaning taking what is data-doc-dev besides.
  setVisualSource($("v2"), true);
  const copy = document.querySelector("main").cloneNode(true);
  w.DocKit.dehydrate(copy);
  assert.equal(copy.querySelector(".doc-visual, .doc-visual-note, .doc-code-source"), null, "an export of the view holds no drawing");
  assert.equal(copy.querySelector(`[${VISUAL_SOURCE}]`), null, "nor the kit's mark");
  assert.equal(copy.querySelector("#v2 > pre").textContent, OTHER, "its code as it is");
  assert.deepEqual([...w.DocCode.grammarsUsed(copy)].sort(), ["css", "html", "javascript"], "the copy carries HTML's grammar for it");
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
  const { w, document } = environment(`<main class="doc-page">${block("v", "gallery", esc("<b>x</b>"))}${block("c", "gallery-card", esc("<card></card>"))}</main>`, { lang: "en" });
  assert.equal(document.querySelector("#v .doc-code-language").textContent, "Visual block");
  assert.equal(document.querySelector("#v .doc-code-source").getAttribute("aria-label"), "View source");
  assert.equal(w.DocCode.languageName("gallery-card"), "ChatGPT card");
  assert.equal(document.querySelector("#c > .doc-visual"), null, "a ChatGPT card kept as it came is a code block");
}

// The language, its grammar, its name, never guessed.
assert.ok(LANGUAGES.some(({ id, name, words }) => id === "gallery" && name === "可视化块" && /可视化/.test(words) && /visual/.test(words)), "in the menu");
assert.equal(visualLanguage("Gallery"), true);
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
assert.deepEqual(code.runtime.attrs[".doc-code"], [VISUAL_SOURCE]);
const words = vocabulary();
assert.ok(words.runtime.has("doc-visual") && words.isInternal("doc-code-source") && words.isInternal("data-doc-visual"), "its names the kit's");

// The reading state's helpers.
{
  const { document } = new JSDOM("<div class=\"doc-code\"></div>").window;
  const node = document.querySelector("div");
  assert.equal(setVisualSource(node, true), true);
  assert.ok(node.hasAttribute(VISUAL_SOURCE) && visualSourceNow(node));
  assert.equal(setVisualSource(node, true, { editing: true }), true, "the editor's in its place");
  assert.ok(!node.hasAttribute(VISUAL_SOURCE) && node.getAttribute(VIEW_VISUAL) === "source");
  assert.equal(setVisualSource(node, true, { editing: true }), false, "no change");
  assert.equal(setVisualSource(node, false), true);
  assert.ok(!visualSourceNow(node) && node.getAttributeNames().length === 1);
}

console.log("Checked visual blocks in the kit: which draw, the frame (after the pre, data-doc-dev, numbered, ids and styles its own), empty, too large and what it does not show, </> (the kit's mark, the editor's attribute, never kept), copy, drawing again and taking away, pictures (the folder's remote setting, the page's resolver), an export of the view, the language (its name, its grammar, never guessed).");
