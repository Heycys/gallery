import "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { JSDOM } from "jsdom";
import ts from "typescript";
import { sourcePlaces } from "../../src/formats/web-html/notes.mjs";
import { placesInWorker, stopPool, targetInWorker } from "../../src/formats/web-html/parse-pool.mjs";
import { webElementTarget, webImageTarget, webTarget } from "../../src/formats/web-html/target.mjs";
import { frameScript } from "../../src/server/content-source.mjs";
import { elementFields } from "../../src/server/web-notes.mjs";
import EN from "../../src/shared/i18n/en.mjs";
import { inLanguage, t } from "../../src/shared/i18n/index.mjs";
import { projectRoot } from "../../src/shared/paths.mjs";
import { LOCATE_LIMITS, WEB_ELEMENT_ATTRS, webAttrValue, webElementPath, webElementWords, webLeftOver, webMark, webWordsRelation } from "../../src/shared/web-locate.mjs";
import { TEXT_SKIPPED, WEB_ELEMENT_LIMITS, WEB_MARKDOWN_WORDS, cleanArea, cleanAreaMessage, cleanElement, cleanHover, cleanPick, cleanWebAnchor, cleanWebItem, readWebItems, webNotesMarkdown, webPathWords } from "../../src/shared/web-notes.mjs";

// The host's messages are taken only from a trusted event (hi-inplace, 6.2 item 8 of its plan): a test's own MessageEvent
// dispatched trusted, as the browser's postMessage fires its own (jsdom's event and window behind their wrappers: a wrapper's
// dispatchEvent makes any event untrusted).
const jsdomIdl = createRequire(import.meta.url)("jsdom/lib/generated/idl/utils.js");
const dispatchTrusted = (target, event) => {
  const impl = jsdomIdl.implForWrapper(event);
  impl.isTrusted = true;
  return jsdomIdl.tryImplForWrapper(target)._dispatch(impl);
};

// 选取 on a plain page (W5; docs/folders.md "An element or an
// area picked"): the frame's pick, hover and area messages checked one bad field at a time (cleanPick, cleanHover,
// cleanAreaMessage, cleanElement, cleanArea), an element's and an area's anchor kept and read again, the words of an element as
// the page and the file have them (webElementWords, webWordsRelation, webLeftOver, webAttrValue), the static tree's check
// (src/formats/web-html/notes.mjs elementIn through sourcePlaces, and in the folder's parse worker: the element as written, one
// whose words a script wrote in part, one a script made, one changed or of a path the page no longer has), 换图's picture
// (target.mjs webImageTarget), 复制批注's Markdown of them, and the frame's part in jsdom (an element note found again by its
// selector or its words, a page's own events never picking, the host's word turning it on and off); and W5's review (what the element
// is tells it, never its path alone; many of a tag; an address a script changed). The browser's side:
// tests/browser/scenarios/folder-web-pick.mjs (folderWebPick, folderWebPickGuard, folderWebPickTwins, folderWebPickFrames,
// folderWebPickWide).

const PAGE = `<!doctype html><html lang="zh"><head><meta charset="utf-8"><title>套餐对比</title></head><body>
<h1>套餐对比</h1>
<section class="plan"><h2>基础版</h2><p class="price">¥99/月</p>
  <p>适合个人，<strong>五万</strong>字以内。</p><a href="#basic">查看详情</a></section>
<section class="plan"><h2>专业版</h2><p class="price" id="pro-price"></p>
  <p>适合团队，预算<strong>五万</strong>元。</p><a href="#pro">查看详情</a></section>
<script>document.getElementById("pro-price").textContent = "¥" + 299 + "/月";</script>
</body></html>`;
const VIEW = { w: 1000, h: 800, sx: 0, sy: 0 };
// A page's DOM as the frame reads it (its NOTE_READ, NOTE_SKIP: webMark's, webElementWords').
const READ = { tag: (node) => (node && node.nodeType === 1 ? String(node.localName).toLowerCase() : null), text: (node) => (node && node.nodeType === 3 ? node.data : null), attributes: (node) => [...(node.attributes || [])].map((each) => [each.name.toLowerCase(), each.value]), children: (node) => node.childNodes || [] };
const SKIP = Object.fromEntries(TEXT_SKIPPED.map((name) => [name, 1]));
// What the frame's describe says of element `el` of a page its scripts ran in (src/server/web-pick-frame.mjs): its words,
// attributes and mark, its hint (which of how many of its tag and words, its path, the marks round it: marksOf's).
const said = (el, kind, version = "h:v") => {
  const attrs = {};
  for (const name of WEB_ELEMENT_ATTRS) {
    const raw = el.getAttribute(name);
    const value = raw === null ? "" : webAttrValue(name, raw);
    if (value) attrs[name] = value;
  }
  const words = webElementWords(el, READ, SKIP, WEB_ELEMENT_LIMITS.words);
  const all = [...el.ownerDocument.getElementsByTagName(el.localName)];
  let occurrence = 0;
  let of = 0;
  if (all.length <= 1000) for (const other of all) {
    if (other === el) occurrence = of;
    const theirs = other === el ? words : webElementWords(other, READ, SKIP, WEB_ELEMENT_LIMITS.words);
    if (theirs.squashed === words.squashed && theirs.more === words.more) of++;
  }
  if (of < 1) [occurrence, of] = [0, 1];
  const marks = [];
  for (let node = el, digest = true; node && node.nodeType === 1 && marks.length < LOCATE_LIMITS.marks; node = node.parentElement) {
    if (node.localName === "body" || node.localName === "html") break;
    const want = digest && marks.length < LOCATE_LIMITS.digests;
    const mark = webMark(node, READ, SKIP, want);
    if (want && mark[0] === null) digest = false;
    marks.push(mark);
  }
  return { kind: "web", target: "element", quote: words.display, prefix: "", suffix: "", hint: { occurrence, of, rival: -1, reach: -1, path: webElementPath(el), marks, version }, element: { tag: el.localName, kind, selector: null, attrs, ...(words.more ? { more: true } : {}), mark: webMark(el, READ, SKIP, true) } };
};
const shownOf = (html) => new JSDOM(html, { runScripts: "dangerously" }).window.document;
const CARD = { tag: "section", kind: "card", selector: "section.plan:nth-of-type(2)", attrs: {} };
const pick = (fields = {}) => ({ type: "pick", id: 3, rect: [10, 20, 300, 200], view: VIEW, quote: "专业版¥299/月适合团队，预算五万元。查看详情", prefix: "字以内。查看详情", suffix: "", hint: { occurrence: 0, of: 1, rival: -1, reach: -1, path: [["section", 1]] }, element: CARD, level: 0, levels: 3, ...fields });

try {
  // ---------- the frame's words: one bad field at a time ----------
  {
    const good = cleanPick(pick());
    assert.ok(good, "a pick as the frame says it");
    assert.deepEqual([good.id, good.rect, good.level, good.levels, good.words, good.image], [3, { x: 10, y: 20, w: 300, h: 200 }, 0, 3, null, false]);
    assert.deepEqual([good.anchor.target, good.anchor.element, good.anchor.quote, good.anchor.hint.path], ["element", { tag: "section", kind: "card", selector: "section.plan:nth-of-type(2)", attrs: {} }, "专业版¥299/月适合团队，预算五万元。查看详情", [["section", 1]]]);
    assert.deepEqual(cleanPick({ type: "pick", id: 0 }), { id: 0 }, "none picked any more");
    const refused = {
      "id a string": { id: "3" }, "id past its bound": { id: WEB_ELEMENT_LIMITS.serial + 1 }, "id a fraction": { id: 1.5 }, "id NaN": { id: Number.NaN },
      "no rect": { rect: null }, "a rect of NaN": { rect: [Number.NaN, 0, 10, 10] }, "a rect of no width": { rect: [0, 0, 0, 10] }, "no view": { view: null },
      "too many levels": { levels: WEB_ELEMENT_LIMITS.levels + 1 }, "a level past them": { level: 3 }, "a level a string": { level: "0" },
      "a selector too long": { element: { ...CARD, selector: `section${".a".repeat(130)}` } }, "a selector with a backtick": { element: { ...CARD, selector: "a`b" } }, "a selector with a line break": { element: { ...CARD, selector: "a\nb" } },
      "a kind of none": { element: { ...CARD, kind: "widget" } }, "a tag of none": { element: { ...CARD, tag: "<x>" } }, "an attribute of another name": { element: { ...CARD, attrs: { onclick: "x" } } },
      "an attribute too long": { element: { ...CARD, attrs: { title: "长".repeat(WEB_ELEMENT_LIMITS.attr * 4 + 1) } } }, "an attribute a number": { element: { ...CARD, attrs: { id: 3 } } },
      "no element": { element: null }, "words too long": { quote: "字".repeat(WEB_ELEMENT_LIMITS.words * 8 + 1) }, "a hint of none": { hint: { of: 0 } },
      "words of no select": { words: { quote: "x" } },
    };
    for (const [why, fields] of Object.entries(refused)) assert.equal(cleanPick(pick(fields)), null, why);
    assert.equal(cleanPick(null), null);
    assert.equal(cleanPick("pick"), null);
    // Cut, not refused: an attribute's value to 120, a quote to one line.
    const cut = cleanPick(pick({ element: { ...CARD, attrs: { title: `  ${"长".repeat(300)} ` } }, quote: "专业版\n\n¥299/月" }));
    assert.deepEqual([cut.anchor.element.attrs.title.length, cut.anchor.quote], [WEB_ELEMENT_LIMITS.attr, "专业版 ¥299/月"]);
    // A picture's: 换图 for an <img> alone; words of an element of words alone (its select).
    assert.equal(cleanPick(pick({ image: true, element: { tag: "img", kind: "image", selector: null, attrs: { src: "a.png" } }, quote: "" })).image, true);
    assert.equal(cleanPick(pick({ image: true })).image, false, "a section is no picture");
    // A link's (hi-pick): 改链接 for an <a> alone, only as true.
    const link = { tag: "a", kind: "link", selector: null, attrs: { href: "a.html" } };
    assert.equal(cleanPick(pick({ link: true, element: link })).link, true);
    assert.equal(cleanPick(pick({ link: true })).link, false, "a section is no link");
    assert.equal(cleanPick(pick({ link: "yes", element: link })).link, false, "true alone");
    const select = { type: "select", quote: "专业版", prefix: "", suffix: "", rects: [[10, 20, 40, 18]], view: VIEW, hint: { occurrence: 0, of: 1, rival: -1, reach: -1, path: [["section", 1], ["h2", 0]] } };
    assert.equal(cleanPick(pick({ words: select })).words.quote, "专业版", "an element's words as a selection");
    // Hover: its kind and tag, or none; an area while drawn and once let go.
    assert.deepEqual(cleanHover({ type: "hover", rect: [1, 2, 3, 4], kind: "card", tag: "section" }), { rect: { x: 1, y: 2, w: 3, h: 4 }, kind: "card", tag: "section" });
    assert.deepEqual(cleanHover({ type: "hover", rect: null }), { rect: null });
    for (const bad of [{ rect: [1, 2, 3, 4], kind: "x", tag: "p" }, { rect: [1, 2, 3, 4], kind: "card", tag: "a b" }, { rect: [1, 2, Infinity, 4], kind: "card", tag: "p" }, { rect: "1,2,3,4", kind: "card", tag: "p" }]) assert.equal(cleanHover(bad), null, JSON.stringify(bad));
    assert.deepEqual(cleanAreaMessage({ type: "area", rect: [5, 6, 70, 80], done: false }), { rect: { x: 5, y: 6, w: 70, h: 80 }, done: false });
    const area = cleanAreaMessage({ ...pick(), type: "area", done: true, area: { x: 0.123456, y: 0.5, w: 0.25, h: 1 } });
    assert.deepEqual([area.done, area.id, area.anchor.target, area.anchor.area], [true, 3, "area", { x: 0.1235, y: 0.5, w: 0.25, h: 1 }], "an area's place in its element, to four places");
    for (const [why, place] of Object.entries({ "no width": { x: 0, y: 0, w: 0, h: 1 }, "x past 2": { x: 3, y: 0, w: 1, h: 1 }, "y below -1": { x: 0, y: -2, w: 1, h: 1 }, "h past 2": { x: 0, y: 0, w: 1, h: 2.5 }, "NaN": { x: Number.NaN, y: 0, w: 1, h: 1 }, "a string": { x: "0", y: 0, w: 1, h: 1 } })) {
      assert.equal(cleanAreaMessage({ ...pick(), type: "area", done: true, area: place }), null, why);
      assert.equal(cleanArea(place), null, why);
    }
    assert.equal(cleanAreaMessage({ ...pick(), type: "area", done: true, id: undefined, area: { x: 0, y: 0, w: 1, h: 1 } }), null, "an area let go has its id");
    assert.equal(cleanElement({ tag: "p", kind: "paragraph", selector: "   " }), null, "a selector of nothing");
  }

  // ---------- an element's and an area's anchor, kept and read again ----------
  {
    const anchor = cleanWebAnchor({ kind: "web", target: "area", quote: "专业版¥299/月", prefix: "", suffix: "", hint: { occurrence: 0, of: 1, rival: -1, reach: -1, path: [["section", 1]] }, element: { ...CARD, mark: [123, [5, 9]] }, area: { x: 0.1, y: 0.2, w: 0.5, h: 0.3 }, version: "h:abc", checked: "h:abc", static: true, source: { line: 5, column: 1, offset: 240 }, scripted: ["¥299/月", 3, "x".repeat(60), "a", "b"] });
    assert.ok(anchor, "kept");
    assert.deepEqual([anchor.target, anchor.area, anchor.element.selector, anchor.scripted], ["area", { x: 0.1, y: 0.2, w: 0.5, h: 0.3 }, "section.plan:nth-of-type(2)", ["¥299/月", "x".repeat(40), "a"]], "scripted: three strings of 40 at most");
    const item = cleanWebItem({ id: "pick0001", text: "这一块换个颜色", anchor });
    const again = readWebItems(JSON.stringify({ items: [item] }));
    assert.deepEqual(again[0].anchor, anchor, "read again as it was written");
    assert.equal(cleanWebAnchor({ ...anchor, target: "box" }), null, "a target of none");
    assert.equal(cleanWebAnchor({ ...anchor, area: undefined }), null, "an area without its place");
    assert.equal(cleanWebAnchor({ ...anchor, element: undefined }), null, "an element's without its element");
    const picture = cleanWebAnchor({ kind: "web", target: "element", quote: "", element: { tag: "img", kind: "image", selector: null, attrs: { src: "a.png", alt: "图" } } });
    assert.deepEqual([picture.quote, picture.element.attrs], ["", { src: "a.png", alt: "图" }], "a picture: no words");
    assert.equal(cleanWebAnchor({ kind: "web", quote: "", prefix: "", suffix: "" }), null, "a text note still needs words");
    assert.deepEqual(cleanWebAnchor({ ...anchor, version: undefined }, { page: true }).scripted, undefined, "a page never says scripted");
    // What the server says of one (describe's), and the path in words.
    assert.deepEqual(elementFields(anchor), { target: "area", element: { kind: "card", tag: "section", selector: "section.plan:nth-of-type(2)" }, path: [["section", 1]], area: { x: 0.1, y: 0.2, w: 0.5, h: 0.3 }, scripted: ["¥299/月", "x".repeat(40), "a"] });
    assert.deepEqual(elementFields({ ...anchor, target: undefined }), {});
    assert.equal(webPathWords([["section", 1], ["p", 0]]), "body › section[2] › p[1]");
  }

  // ---------- an element's words, the page's and the file's ----------
  {
    const { window } = new JSDOM(`<div id="a">  专业版 <b>¥299</b>/月<script>x()</script><style>p{}</style> 适合团队 </div>`);
    const read = { text: (node) => (node.nodeType === 3 ? node.data : null), tag: (node) => (node.nodeType === 1 ? node.tagName.toLowerCase() : null), children: (node) => [...node.childNodes] };
    const words = webElementWords(window.document.getElementById("a"), read, { script: 1, style: 1 }, 200);
    assert.deepEqual(words, { squashed: "专业版¥299/月适合团队", display: "专业版 ¥299/月 适合团队", more: false }, "scripts and styles none of its words");
    assert.deepEqual(webElementWords(window.document.getElementById("a"), read, { script: 1, style: 1 }, 5), { squashed: "专业版¥2", display: "专业版 ¥2", more: true }, "past most: more");
    assert.deepEqual(webWordsRelation("专业版¥299/月适合团队", false, { squashed: "专业版¥299/月适合团队", more: false }).relation, "exact");
    assert.deepEqual(webWordsRelation("专业版¥299/月适合团队，预算五万元。", false, { squashed: "专业版适合团队，预算五万元。", more: false }), { relation: "partial", scripted: ["¥299/月"] }, "the script's words the page has and the file does not");
    assert.equal(webWordsRelation("¥299/月", false, { squashed: "¥99/月", more: false }).relation, "none", "too short to be taken in part");
    assert.equal(webWordsRelation("完全不一样的一段字写在这里", false, { squashed: "另外一些毫不相干的字", more: false }).relation, "none");
    assert.deepEqual(webLeftOver("ab12cd", "abcd"), [[2, 4]]);
    assert.equal(webLeftOver("abc", "xyz"), null);
    assert.equal(webAttrValue("href", "https://a.example/x?y=1#z"), "https://a.example/x");
    assert.equal(webAttrValue("href", "#pro"), "#pro");
    assert.equal(webAttrValue("src", "assets/pictures/a.png?v=2"), "a.png");
    assert.equal(webAttrValue("src", "data:image/png;base64,AAAA"), "data:");
    assert.equal(webAttrValue("title", `  多个\n 空格 `), "多个 空格");
  }

  // ---------- the static tree's check: the element as written, in part a script's, a script's, changed ----------
  {
    const at = (path) => ({ occurrence: 0, of: 1, rival: -1, reach: -1, path, version: "h:v" });
    const element = (quote, fields, hint = null) => ({ quote, prefix: "", suffix: "", hint, target: "element", element: fields, fresh: Boolean(hint) });
    const { places } = sourcePlaces(PAGE, [
      element("专业版¥299/月适合团队，预算五万元。查看详情", CARD, at([["section", 1]])),
      element("基础版¥99/月适合个人，五万字以内。查看详情", { ...CARD, selector: "section.plan:nth-of-type(1)" }, at([["section", 0]])),
      element("¥299/月", { tag: "p", kind: "paragraph", selector: "#pro-price", attrs: { id: "pro-price" } }),
      element("查看详情", { tag: "a", kind: "link", selector: "#x", attrs: {} }),
      element("查看详情", { tag: "a", kind: "link", selector: null, attrs: {} }, { ...at([["section", 1], ["a", 0]]), occurrence: 1, of: 2 }),
      element("一个脚本画出来的框", { tag: "div", kind: "card", selector: "div.made", attrs: {} }),
      element("专业版¥299/月适合团队，预算六万元。查看详情", CARD, at([["section", 1]])),
    ]);
    assert.ok(Array.isArray(places), JSON.stringify(places));
    assert.deepEqual(places[0], { line: 5, column: 1, offset: 240, scripted: ["¥299/月"] }, "the card: its start tag's line, the price a script's");
    assert.deepEqual(places[1], { line: 3, column: 1, offset: 106 }, "the first card as written");
    assert.deepEqual([places[2].line, places[2].scripted], [5, ["¥299/月"]], "the price by its id: written by a script");
    assert.deepEqual(places[3], { ambiguous: 2 }, "two links alike, nothing told: no line");
    assert.deepEqual([places[4].line, places[4].occurrence, places[4].of], [6, 1, 2], "the second by its path");
    assert.equal(places[5], null, "a script's element: none");
    assert.deepEqual([places[6].line, places[6].moved], [5, true], "words changed (五万 → 六万) at its path: found, moved");
    // A path changed: the card moved before the first (the file rewritten); not fresh, it is found by its words alone.
    const swapped = PAGE.replace(/(<section class="plan"><h2>基础版[\s\S]*?<\/section>)\n(<section class="plan"><h2>专业版[\s\S]*?<\/section>)/, "$2\n$1");
    const { places: moved } = sourcePlaces(swapped, [element("专业版¥299/月适合团队，预算五万元。查看详情", CARD, { ...at([["section", 1]]) })]);
    assert.equal(moved[0].line, 3, "its words tell it where its path no longer does");
    // In the folder's worker: the same.
    const worker = await placesInWorker(PAGE, [{ ...element("专业版¥299/月适合团队，预算五万元。查看详情", CARD, at([["section", 1]])) }]);
    assert.deepEqual(worker[0], places[0], "the worker's answer");
  }

  // ---------- 换图's picture ----------
  {
    const html = `<!doctype html><html><head><title>t</title></head><body>
<h1>图</h1>
<section><img src="assets/a.png" alt="甲"></section>
<section><img src="assets/b.png" alt="乙"></section>
<section><img src="assets/b.png" alt="乙"></section>
<img srcset="x.png 1x" src="c.png">
</body></html>`;
    const bytes = new TextEncoder().encode(html);
    // The frame's words of the page's pictures (and of another page's, whose script put a picture of z.png at its end).
    const pictures = [...shownOf(html).querySelectorAll("img"), shownOf(html.replace("</body>", `<script>document.body.insertAdjacentHTML("beforeend", '<img src="z.png">');</script></body>`)).querySelectorAll("img")[4]];
    const anchor = (index) => said(pictures[index], "image");
    assert.deepEqual(anchor(2).hint, { ...anchor(2).hint, occurrence: 2, of: 4 }, "which of the page's four pictures (of no words) it is");
    assert.deepEqual(webImageTarget(bytes, anchor(0)), { editable: true, kind: "image", ordinal: 0, value: "assets/a.png" });
    assert.deepEqual(webImageTarget(bytes, anchor(2)), { editable: true, kind: "image", ordinal: 2, value: "assets/b.png" }, "the second of two alike by where it is: the page holds as many pictures as the file");
    const unsaid = (index) => ({ ...anchor(index), hint: { of: anchor(index).hint.of, rival: -1, reach: -1 } });
    assert.deepEqual(webImageTarget(bytes, unsaid(2)), { editable: false, reason: "ambiguous", count: 2 }, "alike, its place not said");
    assert.deepEqual(webImageTarget(bytes, anchor(3)), { editable: false, reason: "srcset" });
    assert.deepEqual(webImageTarget(bytes, anchor(4)), { editable: false, reason: "dynamic" }, "a script's picture");
    assert.deepEqual(webImageTarget(bytes, { ...anchor(0), element: { tag: "p", kind: "paragraph", selector: null, attrs: {} } }), { editable: false, reason: "body" }, "no picture");
    assert.deepEqual(webTarget(bytes, anchor(0)), webImageTarget(bytes, anchor(0)), "the edit target's route of an element");
    assert.deepEqual(await targetInWorker(bytes, anchor(0)), { editable: true, kind: "image", ordinal: 0, value: "assets/a.png" }, "in the worker");
    assert.deepEqual(webElementTarget(bytes, anchor(0)), webImageTarget(bytes, anchor(0)), "webElementTarget of an <img>: 换图's");
  }

  // ---------- 改链接's link (hi-pick, the plan's 7.5): webElementTarget of an <a> ----------
  {
    const html = `<!doctype html><html><head><title>t</title></head><body>
<p>详见<a href="borrow.html">借阅明细</a>，或者看<a href="https://example.com/r?a=1&amp;b=2">总馆的年报</a>。</p>
<p><a href="#plan">下季度的计划</a></p>
<ul><li><a href="same.html">同名</a></li><li><a href="same.html">同名</a></li></ul>
<p><a>没有地址</a> <a href="javascript:void 0">脚本地址</a> <a href="x.html" data-gallery-href="y.html">自己写的</a></p>
<p id="holder"></p>
<script>document.getElementById("holder").innerHTML = '<a href="live.html">脚本放的链接</a>';</script>
</body></html>`;
    const bytes = new TextEncoder().encode(html);
    const links = [...shownOf(html).querySelectorAll("a")];
    const anchor = (index) => said(links[index], "link");
    // The file's address, never the page's (an &amp; read as the file has it, its query kept: the field's value), its ordinal among the file's links.
    assert.deepEqual(webElementTarget(bytes, anchor(0)), { editable: true, kind: "link", ordinal: 0, value: "borrow.html" }, "a link: its ordinal and the file's address");
    assert.deepEqual(webElementTarget(bytes, anchor(1)), { editable: true, kind: "link", ordinal: 1, value: "https://example.com/r?a=1&b=2" }, "its query kept, the reference read");
    assert.deepEqual(webElementTarget(bytes, anchor(2)), { editable: true, kind: "link", ordinal: 2, value: "#plan" }, "a link to a place on the page");
    assert.deepEqual(webElementTarget(bytes, anchor(4)), { editable: true, kind: "link", ordinal: 4, value: "same.html" }, "the second of two alike by where it is");
    const unsaid = { ...anchor(4), hint: { of: anchor(4).hint.of, rival: -1, reach: -1 } };
    assert.deepEqual(webElementTarget(bytes, unsaid), { editable: false, reason: "ambiguous", count: 2 }, "alike, its place not said");
    assert.deepEqual(webElementTarget(bytes, anchor(5)), { editable: false, reason: "unaddressed" }, "no href");
    assert.deepEqual(webElementTarget(bytes, anchor(6)), { editable: false, reason: "scripted" }, "a javascript: address");
    assert.deepEqual(webElementTarget(bytes, anchor(7)), { editable: false, reason: "projected" }, "a data-gallery-href of its own");
    assert.deepEqual(webElementTarget(bytes, anchor(8)), { editable: false, reason: "dynamic" }, "a script's link");
    assert.deepEqual(webTarget(bytes, anchor(0)), webElementTarget(bytes, anchor(0)), "the edit target's route of an element: a link's too");
    assert.deepEqual(webImageTarget(bytes, anchor(0)), { editable: false, reason: "body" }, "换图 of a link: none");
    assert.deepEqual(await targetInWorker(bytes, anchor(1)), { editable: true, kind: "link", ordinal: 1, value: "https://example.com/r?a=1&b=2" }, "in the worker");
    // A script that changed its address: refused, as a picture's.
    const MOVED = html.replace("</body>", `<script>document.querySelector('a[href="borrow.html"]').setAttribute("href", "borrow-2026.html");</script></body>`);
    assert.equal(webElementTarget(bytes, said(shownOf(MOVED).querySelectorAll("a")[0], "link")).editable, false, "its address a script's: refused");
  }

  // ---------- W5's review: what the element is tells it, never its place alone (#0); many of its tag (#3); an address a script changed (#4) ----------
  {
    const bytesOf = (html) => new TextEncoder().encode(html);

    // #0: a script puts a picture of the same file name in front (a carousel's clone): the page's paths after it each one on.
    const COVERS = `<!doctype html><html><head><title>t</title></head><body>
<div class="row">
<img src="a2023/cover.png" alt="">
<img src="a2024/cover.png" alt="">
</div>
<script>document.querySelector(".row").insertAdjacentHTML("afterbegin", '<img src="a2024/cover.png" alt="">');</script>
</body></html>`;
    const covers = shownOf(COVERS);
    const cover2023 = said(covers.querySelectorAll("img")[1], "image"); // the page's second: the 2023 cover
    assert.deepEqual(cover2023.hint.path, [["div", 0], ["img", 1]], "its path in the page: the file's 2024 cover's");
    assert.deepEqual(webImageTarget(bytesOf(COVERS), cover2023), { editable: true, kind: "image", ordinal: 0, value: "a2023/cover.png" }, "换图: the picture picked, not the one at its path");
    assert.equal(sourcePlaces(COVERS, [{ ...cover2023, fresh: true }]).places[0].line, 3, "its note: the 2023 cover's line");
    const cover2024 = said(covers.querySelectorAll("img")[2], "image");
    assert.deepEqual(webImageTarget(bytesOf(COVERS), cover2024), { editable: true, kind: "image", ordinal: 1, value: "a2024/cover.png" }, "the 2024 cover, by what it is");
    // Nothing tells it but where it is, and the page holds more of them than the file: never its place.
    const bare = { ...cover2023, hint: { ...cover2023.hint, marks: undefined }, element: { ...cover2023.element, mark: undefined } };
    assert.deepEqual(sourcePlaces(COVERS, [{ ...bare, fresh: true }]).places[0], { ambiguous: 2 }, "no mark, three on the page and two in the file: it cannot tell");
    assert.deepEqual(webImageTarget(bytesOf(COVERS), bare).editable, false, "换图 of no mark: refused");
    // A picture of the same file name a script put where the file has one: 换图 refused (another picture of the file's name).
    const ONE = `<!doctype html><html><head><title>t</title></head><body>
<div class="row"><img src="a2023/cover.png" alt=""></div>
<script>document.querySelector(".row").insertAdjacentHTML("afterbegin", '<img src="a2024/cover.png" alt="">');</script>
</body></html>`;
    assert.deepEqual(webImageTarget(bytesOf(ONE), said(shownOf(ONE).querySelectorAll("img")[0], "image")), { editable: false, reason: "altered" }, "the script's picture: not the file's one of that name");
    assert.equal(webImageTarget(bytesOf(ONE), said(shownOf(ONE).querySelectorAll("img")[1], "image")).editable, true, "the file's own");
    // A class a script added (the file's attributes all still there): still the file's picture.
    const LOADED = `<!doctype html><html><head><title>t</title></head><body><p><img src="a.png" alt="甲" style="opacity:0"></p><script>const i = document.querySelector("img"); i.classList.add("loaded"); i.style.opacity = 1;</script></body></html>`;
    assert.equal(webImageTarget(bytesOf(LOADED), said(shownOf(LOADED).querySelector("img"), "image")).editable, true, "a class added, a style changed: the file's picture");
    // A card: a script pins a copy of the second (it holds a picture) before the first; the first picked.
    const PINNED = `<!doctype html><html><head><title>t</title></head><body>
<main>
<section class="card"><h2>更新日志</h2><p>修复若干问题</p></section>
<section class="card"><h2>更新日志</h2><p>修复若干问题</p><img src="old.png"></section>
</main>
<script>const m = document.querySelector("main"); m.insertBefore(m.children[1].cloneNode(true), m.firstChild);</script>
</body></html>`;
    const pinned = shownOf(PINNED);
    const first = said(pinned.querySelectorAll("section")[1], "card");
    assert.deepEqual([first.hint.of, first.hint.path], [3, [["main", 0], ["section", 1]]]);
    assert.equal(sourcePlaces(PINNED, [{ ...first, fresh: true }]).places[0].line, 3, "the card picked (line 3), not the one at its path (line 4)");
    // Alike all through: what it is tells nothing; where it is tells only where the page holds as many of them as the file.
    const TWINS = `<!doctype html><html><head><title>t</title></head><body>
<ul>
<li>待定</li>
<li>已定</li>
<li>待定</li>
</ul>
</body></html>`;
    const twins = shownOf(TWINS);
    const third = said(twins.querySelectorAll("li")[2], "item");
    assert.deepEqual(sourcePlaces(TWINS, [{ ...third, fresh: true }]).places[0], { line: 5, column: 1, offset: TWINS.lastIndexOf("<li>"), occurrence: 1, of: 2 }, "the second of two alike, the page as the file");
    assert.deepEqual(sourcePlaces(TWINS, [{ ...third, fresh: false, hint: { of: third.hint.of, rival: -1, reach: -1, marks: third.hint.marks } }]).places[0], { ambiguous: 2 }, "the file changed since: it cannot tell");
    const MORE = TWINS.replace("</ul>", `</ul><script>document.querySelector("ul").insertAdjacentHTML("afterbegin", "<li>待定</li>");</script>`);
    const more = shownOf(MORE);
    assert.deepEqual(sourcePlaces(MORE, [{ ...said(more.querySelectorAll("li")[3], "item"), fresh: true }]).places[0], { ambiguous: 2 }, "a script added one of them: where it is tells nothing");

    // #3: a table of 1200 cells (past the 1000 of a tag read one by one): a cell picked, on the version it was picked on.
    const rows = Array.from({ length: 300 }, (_, index) => `<tr><td>第${index}行</td><td>${index * 7}</td><td>${index % 3 ? "正常" : "复核"}</td><td>备注${index}</td></tr>`).join("\n");
    const TABLE = `<!doctype html><html><head><meta charset="utf-8"><title>t</title></head><body>
<h1>明细</h1>
<table>
${rows}
</table>
</body></html>`;
    const table = shownOf(TABLE);
    const cell = said(table.querySelectorAll("tr")[123].children[3], "cell");
    const [manyAt] = sourcePlaces(TABLE, [{ ...cell, fresh: true }]).places;
    assert.deepEqual([manyAt?.line, manyAt?.column], [127, 42], `a cell of 1200: its line (${JSON.stringify(manyAt)})`);
    const okCell = said(table.querySelectorAll("tr")[124].children[2], "cell"); // 正常, alike to 199 others
    assert.equal(sourcePlaces(TABLE, [{ ...okCell, fresh: true }]).places[0]?.line, 128, "正常 of 200 alike: by its row's mark");
    const stale = { ...cell, fresh: false, hint: { of: 1, rival: -1, reach: -1, marks: cell.hint.marks } };
    assert.deepEqual(sourcePlaces(TABLE, [stale]).places[0], { unread: true }, "the file changed since: not checked, never a script's");
    assert.deepEqual(await placesInWorker(TABLE, [{ ...cell, fresh: true }]), [manyAt], "the worker's answer");
    // Its Markdown: not checked, never a script's.
    const unread = webNotesMarkdown({ title: "t", path: "t.html", items: [{ quote: "备注123", prefix: "", suffix: "", target: "element", element: { kind: "cell", tag: "td", selector: null }, path: cell.hint.path, line: null, state: "unread", text: "这个数不对" }] });
    assert.ok(!unread.includes("这个元素是页面脚本生成的"), unread);
    assert.match(unread, /^没有在源文件里核对这个元素/m, unread);

    // #4: pictures a script loads late (its data-src into its src): the picture by its other attributes, its address said changed.
    const LAZY = `<!doctype html><html><head><meta charset="utf-8"><title>t</title></head><body>
<h1>相册</h1>
<img class="lazy" src="blank.gif" data-src="photos/beach.jpg" alt="海边">
<img class="lazy" src="blank.gif" data-src="photos/hill.jpg" alt="山">
<script>for (const img of document.querySelectorAll("img.lazy")) img.src = img.dataset.src;</script>
</body></html>`;
    const beach = said(shownOf(LAZY).querySelectorAll("img")[0], "image");
    assert.deepEqual(beach.element.attrs, { alt: "海边", src: "beach.jpg" });
    const [lazyAt] = sourcePlaces(LAZY, [{ ...beach, fresh: true }]).places;
    assert.deepEqual([lazyAt?.line, lazyAt?.moved, lazyAt?.readdressed], [3, true, true], `its line, its address a script's (${JSON.stringify(lazyAt)})`);
    assert.deepEqual(webImageTarget(bytesOf(LAZY), beach), { editable: false, reason: "readdressed" }, "换图: refused, its address the script's");
    const lazyWords = webNotesMarkdown({ title: "t", path: "t.html", items: [{ quote: "", prefix: "", suffix: "", target: "element", element: { kind: "image", tag: "img", selector: null }, path: beach.hint.path, line: 3, state: "moved", readdressed: true, text: "换一张" }] });
    assert.match(lazyWords, /^## 1\. 元素：图片（页面上的路径 body › img\[1\]），源文件第 3 行（页面脚本改过它的地址/m, lazyWords);
    // Of no other attribute that names it: not found (a picture of the file's another's address is no proof).
    const nameless = { ...beach, element: { ...beach.element, attrs: { src: "beach.jpg" } } };
    assert.equal(sourcePlaces(LAZY, [{ ...nameless, fresh: true }]).places[0], null);

    // #2: an area over the whole page (the frame keeps it on the body): the body's start tag, its words a script's all or not.
    const WIDE = `<!doctype html><html><head><meta charset="utf-8"><title>t</title></head>
<body class="page">
<section><p>第一块</p></section>
<section><p>第二块</p></section>
</body></html>`;
    const page = said(shownOf(WIDE).body, "group");
    assert.deepEqual([page.element.tag, page.hint.path], ["body", []]);
    const area = { ...page, target: "area", area: { x: 0.1, y: 0.1, w: 0.8, h: 0.6 } };
    assert.equal(sourcePlaces(WIDE, [area]).places[0]?.line, 2, "an area over the body: the body's start tag");
    const rewritten = { ...area, quote: "全是脚本写的字", hint: { ...area.hint, of: 1 } };
    assert.deepEqual([sourcePlaces(WIDE, [rewritten]).places[0]?.line, sourcePlaces(WIDE, [rewritten]).places[0]?.moved], [2, true], "its words a script's all: the body, moved");
  }

  // ---------- 复制批注's Markdown ----------
  {
    const markdown = webNotesMarkdown({ title: "套餐对比", path: "套餐对比.html", items: [
      { quote: "专业版¥299/月适合团队，预算五万元。查看详情", prefix: "", suffix: "", target: "element", element: { kind: "card", tag: "section", selector: "section.plan:nth-of-type(2)" }, path: [["section", 1]], line: 5, state: "found", scripted: ["¥299/月"], text: "价格放大一点" },
      { quote: "专业版", prefix: "", suffix: "", target: "area", element: { kind: "card", tag: "section", selector: "section.plan:nth-of-type(2)" }, path: [["section", 1]], area: { x: 0.1, y: 0.2, w: 0.5, h: 0.25 }, line: null, state: "dynamic", text: "这里空了一块" },
      { quote: "", prefix: "", suffix: "", target: "element", element: { kind: "image", tag: "img", selector: null }, path: null, line: null, state: "ambiguous", count: 3, text: "换一张" },
    ] });
    assert.match(markdown, /^## 1\. 元素：卡片 `section\.plan:nth-of-type\(2\)`（页面上的路径 body › section\[2\]），源文件第 5 行$/m, markdown);
    assert.match(markdown, /^> 文字开头：专业版¥299\/月适合团队，预算五万元。查看详情$/m);
    assert.match(markdown, /^其中「¥299\/月」是页面脚本写的，源文件里没有$/m);
    assert.match(markdown, /^建议：价格放大一点$/m);
    assert.match(markdown, /^## 2\. 区域：卡片 `section\.plan:nth-of-type\(2\)`（页面上的路径 body › section\[2\]）里的一块（从左边 10%、上边 20% 起，宽 50%、高 25%）$/m, markdown);
    assert.match(markdown, /^这个元素是页面脚本生成的，源文件里没有（按选择器和文字找）$/m);
    assert.match(markdown, /^## 3\. 元素：图片$/m);
    assert.match(markdown, /^源文件里有 3 个一样的元素，分不清是哪一个（没有行号，按选择器和文字找）$/m);
    assert.ok(!markdown.includes("> 文字开头：\n"), "a picture: no words line");

    // The workbench says it in the UI's language (annotate.ts webWords through t()): the same keys and Chinese as WEB_MARKDOWN_WORDS, each with its
    // English, and the line of an element's or an area's note one sentence: "source file, line 5", never the words glued to the number.
    const annotate = path.join(projectRoot, "src/workbench/app/features/annotate/annotate.ts");
    const passed = {}; // key -> the literal t() is given
    const visit = (node) => {
      if (ts.isVariableDeclaration(node) && node.name.getText() === "webWords") {
        const body = node.initializer?.body;
        const object = body && ts.isParenthesizedExpression(body) ? body.expression : body;
        assert.ok(object && ts.isObjectLiteralExpression(object), "webWords is an object of t() calls");
        for (const property of object.properties) {
          assert.ok(ts.isPropertyAssignment(property) && ts.isCallExpression(property.initializer) && property.initializer.expression.getText() === "t", `${property.name.getText()}: a t() call`);
          const [first] = property.initializer.arguments;
          assert.ok(first && (ts.isStringLiteral(first) || ts.isNoSubstitutionTemplateLiteral(first)), `${property.name.getText()}: t() of a literal`);
          passed[property.name.text] = first.text;
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(ts.createSourceFile(annotate, fs.readFileSync(annotate, "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TS));
    const own = (word) => /^([\s\S]*)@[a-z]+$/.exec(word)?.[1] ?? word; // a word's @ suffix tells English which it is (t())
    assert.deepEqual(Object.keys(passed).sort(), Object.keys(WEB_MARKDOWN_WORDS).sort(), "annotate.ts says every word of WEB_MARKDOWN_WORDS, and no other");
    for (const [key, literal] of Object.entries(passed)) {
      assert.equal(own(literal), WEB_MARKDOWN_WORDS[key], `${key}: annotate.ts says what WEB_MARKDOWN_WORDS has`);
      assert.equal(typeof EN[literal], "string", `${key}: ${literal.slice(0, 30)}… has its English`);
    }
    const wordsIn = (language) => Object.fromEntries(Object.entries(passed).map(([key, literal]) => [key, inLanguage(language, () => t(literal))]));
    assert.deepEqual(wordsIn("zh"), WEB_MARKDOWN_WORDS, "in Chinese, t() gives WEB_MARKDOWN_WORDS' own words");
    const english = wordsIn("en");
    assert.ok(!Object.values(english).some((word) => /[\u4e00-\u9fff]/.test(word)), "in English, no word is left in Chinese");
    const englishItems = [
      { quote: "专业版¥299/月适合团队，预算五万元。查看详情", prefix: "", suffix: "", target: "element", element: { kind: "card", tag: "section", selector: "section.plan:nth-of-type(2)" }, path: [["section", 1]], line: 5, state: "found", text: "make the price bigger" },
      { quote: "", prefix: "", suffix: "", target: "area", element: { kind: "image", tag: "img", selector: null }, path: [["img", 0]], area: { x: 0.1, y: 0.2, w: 0.5, h: 0.25 }, line: 3, state: "moved", readdressed: true, text: "swap it" },
    ];
    const inEnglish = webNotesMarkdown({ title: "Plans", path: "plans.html", items: englishItems }, english);
    assert.match(inEnglish, /^## 1\. Element: Card `section\.plan:nth-of-type\(2\)` \(on the page at body › section\[2\]\), source file, line 5$/m, inEnglish);
    assert.match(inEnglish, /^## 2\. Area: a part of Image \(on the page at body › img\[1\]\) \(10% from the left, 20% from the top, 50% wide, 25% high\), source file, line 3 \(the page's script changed its address/m, inEnglish);
    assert.doesNotMatch(inEnglish, /fileLine|file, Line|Source file\w/, "the line is not glued to the words before it");
    assert.equal(webNotesMarkdown({ title: "Plans", path: "plans.html", items: englishItems }, wordsIn("zh")), webNotesMarkdown({ title: "Plans", path: "plans.html", items: englishItems }), "in Chinese: the default words' own");
  }

  // ---------- the frame's part, in a page ----------
  {
    const HOST = "http://127.0.0.1:4800";
    const dom = new JSDOM(`<!doctype html><body>${PAGE.slice(PAGE.indexOf("<h1>"), PAGE.indexOf("<script>"))}<a id="away" href="#elsewhere">别处</a><div class="pair"><span title="x">一样的字</span><span title="y">一样的字</span></div><div class="many">${Array.from({ length: 1001 }, (_, index) => `<i>格${index}</i>`).join("")}</div></body>`, { url: "http://127.0.0.1:5555/c/cap/fp-aaa/page.html", runScripts: "outside-only", pretendToBeVisual: true });
    const { window } = dom;
    window.document.getElementById("pro-price").textContent = "¥299/月";
    // JSDOM lays nothing out: each element a box by its place in the page.
    const all = () => [...window.document.body.querySelectorAll("*")];
    window.HTMLElement.prototype.getBoundingClientRect = function () {
      const index = all().indexOf(this);
      const top = index * 20;
      return { left: 10, top, right: 410, bottom: top + 18, width: 400, height: 18, x: 10, y: top };
    };
    window.Range.prototype.getClientRects = () => [];
    window.Range.prototype.getBoundingClientRect = () => ({ left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 });
    const sent = [];
    const host = { location: { origin: HOST }, postMessage: (message) => sent.push(message) };
    Object.defineProperty(window, "parent", { value: host, configurable: true });
    window.eval(frameScript(HOST));
    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    const told = (message) => {
      const event = new window.MessageEvent("message", { data: { gallery: "web-host", ...message }, origin: HOST });
      Object.defineProperty(event, "source", { value: host });
      dispatchTrusted(window, event);
    };
    // An element note found again: by its selector, by its words where the selector names none, a script's words in part.
    const card = window.document.querySelectorAll("section")[1];
    const spans = window.document.querySelectorAll("div.pair > span");
    const cells = window.document.querySelectorAll("div.many > i");
    const digestOf = (node) => webMark(node, READ, SKIP, true)[0];
    const boxOf = (node) => { const got = node.getBoundingClientRect(); return [[got.left, got.top, got.width, got.height]]; };
    told({ type: "find", gen: 2, anchors: [
      ["e0", "专业版¥299/月适合团队，预算五万元。查看详情", "", "", null, { target: "element", tag: "section", selector: "section.plan:nth-of-type(2)", attrs: {}, more: false, digest: null }],
      ["e1", "专业版¥299/月适合团队，预算五万元。查看详情", "", "", null, { target: "element", tag: "section", selector: "section.gone", attrs: {}, more: false, digest: null }],
      ["e2", "查看详情", "", "", null, { target: "element", tag: "a", selector: null, attrs: {}, more: false, digest: null }],
      ["e3", "专业版¥299/月适合团队，预算五万元。查看详情", "", "", null, { target: "area", tag: "section", selector: "section.plan:nth-of-type(2)", attrs: {}, more: false, digest: null, area: { x: 0.5, y: 0, w: 0.25, h: 1 } }],
      ["e4", "从来没有的元素的字", "", "", null, { target: "element", tag: "div", selector: null, attrs: {}, more: false, digest: null }],
      // W5's review: its selector names the first of a pair of the same words, its digest the second (a script moved them about).
      ["e5", "一样的字", "", "", { of: 2, rival: -1, reach: -1 }, { target: "element", tag: "span", selector: "div.pair > span:nth-of-type(1)", attrs: {}, more: false, digest: digestOf(spans[1]) }],
      // 1001 of its tag: the one at its path, where what it is is the note's.
      ["e6", "格500", "", "", { of: 1, rival: -1, reach: -1, occurrence: 0, path: [["div", 1], ["i", 500]] }, { target: "element", tag: "i", selector: null, attrs: {}, more: false, digest: digestOf(cells[500]) }],
      ["e7", "格500", "", "", { of: 1, rival: -1, reach: -1, occurrence: 0, path: [["div", 1], ["i", 501]] }, { target: "element", tag: "i", selector: null, attrs: {}, more: false, digest: digestOf(cells[500]) }],
    ] });
    await wait(150);
    const places = JSON.parse(JSON.stringify(sent.filter((message) => message.type === "places").at(-1))); // (out of the page's realm)
    const byKey = new Map(places.places.map((entry) => [entry[0], entry]));
    const box = card.getBoundingClientRect();
    assert.deepEqual(byKey.get("e0").slice(2, 4), [[[box.left, box.top, box.width, box.height]], "found"], "by its selector: its box");
    assert.deepEqual(byKey.get("e1").slice(2, 4), [[[box.left, box.top, box.width, box.height]], "found"], "by its words where its selector names none");
    assert.deepEqual([byKey.get("e2")[3], byKey.get("e2")[4]], ["ambiguous", 2], "two links alike: none drawn");
    assert.deepEqual(byKey.get("e3")[2], [[box.left + 200, box.top, 100, 18]], "an area: its place in the box");
    assert.equal(byKey.has("e4"), false, "none found: none");
    assert.deepEqual(byKey.get("e5")?.slice(2, 4), [boxOf(spans[1]), "found"], "the one its digest names, not the one its selector does");
    assert.deepEqual(byKey.get("e6")?.slice(2, 4), [boxOf(cells[500]), "found"], "1001 of its tag: at its path, being what it is");
    assert.equal(byKey.has("e7"), false, "at its path another: none");
    // A find whose element is out of its bounds: refused whole.
    told({ type: "find", gen: 3, anchors: [["e0", "x", "", "", null, { target: "element", tag: "section", selector: "x".repeat(WEB_ELEMENT_LIMITS.selector + 1), attrs: {} }]] });
    told({ type: "find", gen: 4, anchors: [["e0", "x", "", "", null, { target: "element", tag: "<p>", selector: null, attrs: {} }]] });
    told({ type: "find", gen: 5, anchors: [["e0", "x", "", "", null, { target: "area", tag: "p", selector: null, attrs: {}, area: { x: Number.NaN, y: 0, w: 1, h: 1 } }]] });
    await wait(150);
    assert.equal(sent.filter((message) => message.type === "places" && message.gen >= 3).length, 0, "elements out of their bounds: nothing");
    // 选取 on: the page's own events (untrusted, as a page's script makes them) never pick, a link pressed is the page's.
    const heard = [];
    window.document.addEventListener("click", () => heard.push("click"));
    told({ type: "picking", on: true });
    await wait(50);
    window.document.getElementById("away").dispatchEvent(new window.MouseEvent("pointerdown", { bubbles: true, button: 0, clientX: 20, clientY: 5 }));
    window.document.getElementById("away").dispatchEvent(new window.MouseEvent("pointerup", { bubbles: true, button: 0, clientX: 20, clientY: 5 }));
    window.document.getElementById("away").dispatchEvent(new window.MouseEvent("click", { bubbles: true, button: 0, clientX: 20, clientY: 5 }));
    await wait(100);
    assert.deepEqual(heard, ["click"], "a script's click is its own: never taken, never a pick");
    assert.equal(sent.filter((message) => message.type === "pick" && message.id > 0).length, 0, "no pick of a page's event");
    // Esc in the page: told the host (a script's key: nothing).
    window.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await wait(50);
    assert.equal(sent.filter((message) => message.type === "picking").length, 0, "a script's Esc says nothing");
    told({ type: "level", step: 1 });
    told({ type: "level", step: 9 });
    told({ type: "unpick" });
    told({ type: "picking", on: false });
    await wait(50);
    assert.ok(sent.every((message) => !JSON.stringify(message).includes("改")), "nothing of a note's text is ever in what it says");
    dom.window.close();
  }
} finally {
  stopPool();
}
console.log("web-pick: ok");
