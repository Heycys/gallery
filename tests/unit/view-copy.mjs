import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { loadKitFile } from "../../src/render/kit-build.mjs";

// 导出视图副本 of a local folder's Gallery document (src/render/kit/ui.js serializableHtml; 5a-Q, docs/render.md "A view copy"):
// a file given to another, so nothing in it is this computer's. Its file id (the main's data-doc-file, which the server serves
// the page with, 2a) is not carried: the copy goes by the document's own id (data-doc-id, its Native ID), its edition named by
// it. A link to the reader's own computer (a file: address, a path of a disk or of a network share, a path from the root of
// the server that showed the page, Gallery's address on this computer written whole) is taken out, its words kept, as a link
// to another document is; a path from the page's folder to a file (../资料/x.pdf), a web address, mailto:, a block of the page
// and a dev server of this computer the author wrote stay; a link with no scheme of its own (//host/…) becomes the http
// address the page read it as, never a share of the network a copy on a disk would read it as.

const sources = Object.fromEntries(await Promise.all(["runtime", "state", "tokens", "ui"].map(async (name) => [name, await loadKitFile(`${name}.js`)])));
const NATIVE = "c5250c06-1b2a-4c3d-8e4f-5a6b7c8d9e0f";
const FILE_ID = "k3m5n7p9q2r4s6t8v1w3x5y7za";
const FOLDER = "fp-ffffffffffffffffffffffffff";

const LINKS = {
  file: ["file:///C:/Users/me/秘密.docx", null],
  drive: ["C:\\Users\\me\\报表.pdf", null],
  driveSlash: ["D:/data/x.csv", null],
  share: ["\\\\server\\share\\账目.xlsx", null],
  shareMixed: ["\\/server/share/x", null],
  workbench: ["http://127.0.0.1:8080/#~fp-aaaaaaaaaaaaaaaaaaaaaaaaaa/计划-abc", null],
  served: ["http://localhost:8080/~fp-aaaaaaaaaaaaaaaaaaaaaaaaaa/generated/bbbbbbbbbbbbbbbbbbbbbbbbba.html", null],
  ipv6: ["http://[::1]:7000/generated/notes.html", null],
  oldPage: ["http://127.0.0.1:4173/notes/doc.html#para0001", null],
  root: [`/~${FOLDER}/generated/bbbbbbbbbbbbbbbbbbbbbbbbba.html`, null],
  rootHash: ["/#计划", null],
  document: ["../计划/计划.html", null],
  sibling: ["../资料/x.pdf", "../资料/x.pdf"],
  web: ["https://example.com/a?b=1", "https://example.com/a?b=1"],
  mail: ["mailto:a@example.com", "mailto:a@example.com"],
  block: ["#para0001", "#para0001"],
  dev: ["http://localhost:3000/api", "http://localhost:3000/api"],
  schemeless: ["//example.org/x", "http://example.org/x"],
};
// Links of other kinds (5a-Q2's review): an SVG one by its xlink:href alone, an SVG one whose href is a web address and whose
// xlink:href (which the browser does not open beside it) a path of this computer, an image map's <area>, an href written twice
// (the browser takes the first).
const OTHERS = `<svg width="10" height="10"><a id="svgx" xlink:href="file:///C:/Users/me/svg.txt"><text>字-svgx</text></a><a id="svgboth" href="https://example.com/svg" xlink:href="file:///C:/Users/me/both.txt"><text>字-svgboth</text></a></svg><img usemap="#m" alt="" src="data:image/gif;base64,R0lGODlhAQABAAAAACw="><map name="m"><area id="area" shape="rect" coords="0,0,1,1" href="file:///C:/Users/me/area.txt" alt="区域"><area id="areaweb" shape="rect" coords="1,1,2,2" href="https://example.com/area" alt="网页"></map><a id="dup" href="file:///C:/Users/me/dup.txt" href="https://example.com/dup">字-dup</a>`;
const anchors = Object.entries(LINKS).map(([id, [href]]) => `<a id="${id}" href="${href.replaceAll("&", "&amp;").replaceAll('"', "&quot;")}">字-${id}</a>`).join(" ");

const dom = new JSDOM(`<!doctype html><html><head><title>带链接的文档</title></head><body><main class="doc-page" data-doc-id="${NATIVE}" data-doc-file="${FILE_ID}"><header class="doc-header"><h1 class="doc-title">带链接的文档</h1></header><p data-block-id="para0001">${anchors}</p><p data-block-id="para0002">${OTHERS}</p></main></body></html>`, { url: `http://127.0.0.1:8080/~${FOLDER}/generated/${FILE_ID}.html`, runScripts: "outside-only" });
const w = dom.window;
w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
w.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
// Frames run when the test says (flush), none after the window is gone.
const frames = new Map();
let frame = 0;
w.requestAnimationFrame = (fn) => (frames.set(++frame, fn), frame);
w.cancelAnimationFrame = (id) => frames.delete(id);
const flush = () => {
  for (let pass = 0; frames.size && pass < 10; pass++) {
    const pending = [...frames.values()];
    frames.clear();
    pending.forEach((fn) => fn());
  }
};
w.HTMLCanvasElement.prototype.getContext = () => null;
for (const name of ["runtime", "state", "tokens", "ui"]) w.eval(sources[name]);
await new Promise((resolve) => setTimeout(resolve, 0));
flush();

let exported = null;
w.showSaveFilePicker = async () => ({ createWritable: async () => ({ write: async (value) => (exported = value), close: async () => {} }) });
const button = w.document.querySelector("[data-doc-export-copy]");
assert.ok(button, "the display menu's 导出视图副本");
button.click();
for (let wait = 0; exported === null && wait < 100; wait++) await new Promise((resolve) => setTimeout(resolve, 10));
assert.ok(exported, "the copy written");

const copy = new JSDOM(exported).window.document;
const main = copy.querySelector("main.doc-page");
assert.deepEqual([main.hasAttribute("data-doc-file"), main.getAttribute("data-doc-id")], [false, NATIVE], "the file id off the main, the Native ID on it");
assert.match(copy.querySelector('meta[name="doc-export-id"]')?.content ?? "", new RegExp(`^${NATIVE}\\.v1-`), "its edition named by the document's own id");
assert.equal(exported.includes(FILE_ID), false, "nothing of this computer's file id anywhere in it");
for (const [id, [href, kept]] of Object.entries(LINKS)) {
  const link = copy.getElementById(id);
  if (kept === null) {
    assert.equal(link, null, `${href}: no link`);
    assert.ok(main.textContent.includes(`字-${id}`), `${href}: its words kept`);
  } else {
    assert.equal(link?.getAttribute("href"), kept, `${href}: kept${kept === href ? "" : ` as ${kept}`}`);
  }
}
// The other kinds: the SVG link of xlink:href alone and the href written twice (its first a path of this computer) taken out, their
// words kept; the SVG link's xlink:href beside its href off, its href kept; the area's href off, the area and the web one's kept.
const XLINK = "http://www.w3.org/1999/xlink";
assert.deepEqual([copy.getElementById("svgx"), copy.getElementById("dup")], [null, null], "an SVG link by its xlink:href to this computer, an href written twice whose first is: no link");
assert.ok(main.textContent.includes("字-svgx") && main.textContent.includes("字-dup"), "their words kept");
const both = copy.getElementById("svgboth");
assert.deepEqual([both?.getAttribute("href"), both?.getAttributeNS(XLINK, "href")], ["https://example.com/svg", null], "an SVG link's xlink:href to this computer beside its web href: off, its href kept");
assert.deepEqual([copy.getElementById("area")?.hasAttribute("href"), copy.getElementById("areaweb")?.getAttribute("href")], [false, "https://example.com/area"], "an area's href to this computer off, a web one's kept");
assert.equal(exported.includes("file:///C:/"), false, "no file: address of this computer anywhere in it");
// The page itself untouched: its links and its file id as they were (the two others with an href among them).
assert.equal(w.document.querySelectorAll("main a[href]").length, Object.keys(LINKS).length + 2, "the page's own links all there");
assert.equal(w.document.querySelector("main").dataset.docFile, FILE_ID);
flush();
frames.clear();
dom.window.close();

// The document a page is (5a-Q): read by the kit (state.js reportScope, ui.js reportId, runtime/workspace.js ownDocument) and the
// editor (shared/workspace-address.mjs pageDocument) on the page's first HTML main, the element the server writes the file id on
// (folder-runtime.mjs withFileId), never a .doc-page before it, nor an <svg>'s <main>, whose ids the file's author wrote: another
// document's file id there would be that document's reading state, tables and pictures. Before, all four read the first .doc-page.
{
  const VICTIM = "v9v8v7v6v5v4v3v2v1v0w9w8wa";
  const forged = new JSDOM(`<!doctype html><html><head><title>冒名的文档</title></head><body><div class="doc-page" data-doc-file="${VICTIM}" data-doc-id="${VICTIM}"></div><svg width="0" height="0"><main data-doc-file="${VICTIM}" data-doc-id="${VICTIM}"></main></svg><main class="doc-page" data-doc-id="${NATIVE}" data-doc-file="${FILE_ID}"><header class="doc-header"><h1 class="doc-title">冒名的文档</h1></header><p data-block-id="para0001">一段</p></main></body></html>`, { url: `http://127.0.0.1:8080/~${FOLDER}/generated/${FILE_ID}.html`, runScripts: "outside-only" });
  const fw = forged.window;
  fw.matchMedia = w.matchMedia;
  fw.ResizeObserver = w.ResizeObserver;
  fw.requestAnimationFrame = (fn) => (frames.set(++frame, fn), frame);
  fw.cancelAnimationFrame = (id) => frames.delete(id);
  fw.HTMLCanvasElement.prototype.getContext = () => null;
  for (const name of ["runtime", "state", "tokens", "ui"]) fw.eval(sources[name]);
  await new Promise((resolve) => setTimeout(resolve, 0));
  flush();
  const { pageDocument } = await import("../../src/shared/workspace-address.mjs");
  assert.equal(pageDocument(fw.document), FILE_ID, "pageDocument: the first HTML main's file id");
  const document = globalThis.document;
  globalThis.document = fw.document;
  try {
    const { ownDocument } = await import("../../src/render/kit/runtime/workspace.js");
    assert.equal(ownDocument(), FILE_ID, "the kit's ownDocument: the first HTML main's file id");
  } finally {
    globalThis.document = document;
  }
  fw.DocState.create({ id: "probe", version: 1, defaults: { seen: false } }).set("seen", true);
  const keys = Object.keys(fw.localStorage).filter((key) => key.endsWith(":probe"));
  assert.ok(keys.length === 1 && keys[0].endsWith(`gallery:${FILE_ID}:probe`), `the kit's reading state kept under the first HTML main's file id: ${keys}`);
  let copied = null;
  fw.showSaveFilePicker = async () => ({ createWritable: async () => ({ write: async (value) => (copied = value), close: async () => {} }) });
  fw.document.querySelector("[data-doc-export-copy]").click();
  for (let wait = 0; copied === null && wait < 100; wait++) await new Promise((resolve) => setTimeout(resolve, 10));
  assert.match(new JSDOM(copied).window.document.querySelector('meta[name="doc-export-id"]')?.content ?? "", new RegExp(`^${NATIVE}\\.v1-`), "ui.js: its view copy named by the first HTML main's own id, never the one the author wrote before it");
  flush();
  frames.clear();
  forged.window.close();
}
console.log("Checked a local folder's document's view copy (ui.js serializableHtml): its file id (data-doc-file) not carried, its edition named by its Native ID; links to the reader's own computer (file:, a disk's path, a network share, a path from the server's root, Gallery's address on this computer) taken out with their words kept (an SVG link by its xlink:href, an href written twice by its first; an area's href and an SVG link's unopened xlink:href taken off); a file beside it, a web address, mailto:, a block and a dev server kept; //host made the http address the page read.");
