import "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { JSDOM } from "jsdom";
import { serializeOuter } from "parse5";
import { tidyLines } from "../../src/shared/annotations.mjs";
import { LOCATE_LIMITS, samePath, webAround, webElementPath, webHint, webMark } from "../../src/shared/web-locate.mjs";
import { TEXT_LINES, TEXT_SKIPPED, cleanSelect, cleanWebAnchor, webGlyphs } from "../../src/shared/web-notes.mjs";
import { RUN_BOUNDS, RUN_NODES_MOST, RUN_TEXTS_MOST, cleanRun, webRun } from "../../src/shared/web-run.mjs";
import { EDIT_MOST, readPage } from "../../src/formats/web-html/projection.mjs";
import { sourcePlaces, wordsOf } from "../../src/formats/web-html/notes.mjs";
import { paragraphOf } from "../../src/formats/web-html/paragraph.mjs";
import { TREE_READ } from "../../src/formats/web-html/twins.mjs";
import { HEADING_MOST, webTarget, webTitleTarget } from "../../src/formats/web-html/target.mjs";
import { titleOf } from "../../src/formats/web-html/index.mjs";
import { planTextEdit } from "../../src/formats/web-html/put.mjs";
import { foldTitle, titleAfter, titleTouches } from "../../src/editor/page/web-title.mjs";
import { stopPool, targetInWorker } from "../../src/formats/web-html/parse-pool.mjs";
import { createFolderRuntime } from "../../src/server/folder-runtime.mjs";

// 改字's edit target (W3; src/formats/web-html/target.mjs;
// docs/folders.md "Words changed where they stand"): words selected in a plain page's live preview (the frame's select: its
// words, context and hint, the page's word) looked for in the file itself. Its first rule: it answers the very text selected,
// or that it cannot; never another. Checked by table on the plan's 套餐对比 page (4.0: two 查看详情, two 五万 in other
// context, a price a script writes, a paragraph of bold), refusals (a script's words, across two blocks, across bold, SVG, a
// file past 2 MB or not UTF-8), by a property (random pages of repeated words, read by jsdom as a browser reads them, scripts
// adding, changing and removing words after; a random selection read as the frame reads it: the target is that text at those
// words, or a refusal), and through the folder runtime's route: target and write of the live preview (Gallery's origin and
// the token alone; the version the page shows, else "changed"; one text operation alone; written, the stream's version of the
// very bytes written, none where the file is another's by then). W4b: the whole paragraph's card (`card` "paragraph": a selection
// across its bold, the frame's word of its paragraph the file's, else `reshaped`; a hidden span a bound; a crowded paragraph
// `mixed`), the frame's webRun of the DOM the server's of the file's tree on every random page, and a paragraph's write by route.

const RUNS = Number(process.env.WEB_TARGET_RUNS || 2500);

const PLANS = (cards) => `<!doctype html><html lang="zh"><head><meta charset="utf-8"><title>套餐对比</title></head><body>
<h1>套餐对比</h1>
${cards}
<script>const price = document.getElementById("pro-price"); if (price) price.textContent = "¥" + 299 + "/月";</script>
</body></html>
`;
const BASIC = `<section class="plan"><h2>基础版</h2><p class="price">¥99/月</p>
  <p>适合个人，<strong>五万</strong>字以内。</p><a href="#basic">查看详情</a></section>`;
const PRO = `<section class="plan"><h2>专业版</h2><p class="price" id="pro-price"></p>
  <p>适合团队，预算<strong>五万</strong>元。</p><a href="#pro">查看详情</a></section>`;
const PAGE = PLANS(`${BASIC}\n${PRO}`);
// 改链接's page (hi-pick): a link of the file's, and one a script puts in.
const LINKS = `<!doctype html><html lang="zh"><head><meta charset="utf-8"><title>链接</title></head><body>
<p>详见<a href="borrow.html" class="go">借阅明细</a>。</p>
<p id="holder"></p>
<script>document.getElementById("holder").innerHTML = '<a href="live.html">脚本放的链接</a>';</script>
</body></html>
`;
// An element anchor of link `el` as the frame's describe makes one (src/server/web-pick-frame.mjs: its words, href, path, mark).
const linkAnchor = (el) => {
  const mark = webMark(el, DOM_READ, SKIP_KEYS, true);
  return { kind: "web", target: "element", quote: el.textContent, prefix: "", suffix: "", hint: { occurrence: 0, of: 1, rival: -1, reach: -1, path: webElementPath(el), marks: marksOf(el) }, element: { tag: "a", kind: "link", selector: null, attrs: { href: el.getAttribute("href") }, mark } };
};

// ---------- the frame's reading of a DOM (src/server/web-notes-frame.mjs build, selected): its words, each text's place ----------
const SKIP = new Set(TEXT_SKIPPED);
const LINES = new Set(TEXT_LINES);
function frameWords(document) {
  let text = "";
  const nodes = [];
  const starts = [];
  const stack = [document.body];
  while (stack.length) {
    const node = stack.pop();
    if (node === 0) {
      text += "\n";
      continue;
    }
    if (node.nodeType === 3) {
      starts.push(text.length);
      nodes.push(node);
      text += node.data;
      continue;
    }
    if (node.nodeType !== 1 || SKIP.has(String(node.localName).toLowerCase())) continue;
    if (LINES.has(String(node.localName).toLowerCase())) {
      text += "\n";
      stack.push(0);
    }
    for (let child = node.lastChild; child; child = child.previousSibling) stack.push(child);
  }
  return { text, nodes, starts };
}
// The frame's marks of an element (src/server/web-notes-frame.mjs marksOf: webMark of it and each element round it up to the body,
// its own first, LOCATE_LIMITS.marks at most, a digest in the first LOCATE_LIMITS.digests; past the digest's bound once, none round
// it either).
const DOM_READ = {
  tag: (node) => (node && node.nodeType === 1 ? String(node.localName).toLowerCase() : null),
  text: (node) => (node && node.nodeType === 3 ? node.data : null),
  attributes: (node) => Array.from(node.attributes ?? [], (attribute) => [String(attribute.name).toLowerCase(), attribute.value]),
  children: (node) => node.childNodes ?? [],
};
const SKIP_KEYS = Object.fromEntries(TEXT_SKIPPED.map((name) => [name, 1]));
function marksOf(element) {
  const marks = [];
  let digest = true;
  for (let node = element; node && node.nodeType === 1 && marks.length < LOCATE_LIMITS.marks; node = node.parentElement) {
    const name = String(node.localName).toLowerCase();
    if (name === "body" || name === "html") break;
    const want = digest && marks.length < LOCATE_LIMITS.digests;
    const mark = webMark(node, DOM_READ, SKIP_KEYS, want);
    if (want && mark[0] === null) digest = false;
    marks.push(mark);
  }
  return marks;
}
// The DOM as the frame's webRun reads it (src/server/web-notes-frame.mjs RUN_READ).
const RUN_DOM_READ = { ...DOM_READ, html: (node) => Boolean(node) && node.nodeType === 1 && node.namespaceURI === "http://www.w3.org/1999/xhtml", parent: (node) => node.parentNode || null };
// The file's tree as the server's webRun reads it (src/formats/web-html/target.mjs RUN_READ).
const RUN_FILE_READ = { ...TREE_READ, html: (node) => node?.namespaceURI === "http://www.w3.org/1999/xhtml", parent: (node) => node?.parentNode ?? null };
// The text the frame's words from `start` stand in (their first character not white: src/server/web-notes-frame.mjs runAt), or null.
function firstTextAt(model, start) {
  const glyphs = webGlyphs(model.text);
  let low = 0;
  let high = glyphs.at.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (glyphs.at[middle] < start) low = middle + 1;
    else high = middle;
  }
  if (low >= glyphs.at.length) return null;
  const at = lastAtMost(model.starts, glyphs.at[low]);
  return at >= 0 ? model.nodes[at] : null;
}
// A selection from `start` to `end` of the frame's words made the frame's select and cleaned as the host cleans it, then as the
// server takes it: { quote, prefix, suffix, hint, run? } or null (none: no words, too long). `run` false: the frame's word of the
// paragraph left out (a page that said none).
function anchorAt(model, start, end, { run = true } = {}) {
  const quote = model.text.slice(start, end);
  if (!quote.replace(/\s+/g, "")) return null;
  const around = webAround(model.text, start, end);
  const glyphs = webGlyphs(model.text);
  const node = firstTextAt(model, start);
  const paragraph = node ? webRun(node, RUN_DOM_READ, RUN_BOUNDS) : null;
  const told = paragraph ? { signature: paragraph.signature, marks: paragraph.marks, words: paragraph.words } : null;
  const hint = webHint(glyphs, start, tidyLines(quote), around.prefix, around.suffix);
  if (hint) {
    let low = 0;
    let high = glyphs.at.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (glyphs.at[middle] < start) low = middle + 1;
      else high = middle;
    }
    const index = glyphs.at[low];
    const at = lastAtMost(model.starts, index);
    const element = at >= 0 ? model.nodes[at].parentElement : null;
    hint.path = element ? webElementPath(element) : null;
    if (element) {
      hint.marks = marksOf(element);
      hint.text = [...element.childNodes].filter((child) => child.nodeType === 3).indexOf(model.nodes[at]);
    }
  }
  const said = cleanSelect({ quote, prefix: around.prefix, suffix: around.suffix, hint, rects: [[0, 0, 1, 1]], view: { w: 1, h: 1 }, run: told });
  if (!said?.quote) return null;
  const anchor = cleanWebAnchor({ kind: "web", quote: said.quote, prefix: said.prefix, suffix: said.suffix, hint: said.hint }, { page: true });
  // As the route takes it (src/server/folder-runtime.mjs webEditTarget: cleanRun of the body's run).
  const cleaned = run ? cleanRun(said.run) : null;
  if (anchor && cleaned) anchor.run = cleaned;
  return anchor;
}
function lastAtMost(list, value) {
  let low = 0;
  let high = list.length - 1;
  let pick = -1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    if (list[middle] <= value) {
      pick = middle;
      low = middle + 1;
    } else high = middle - 1;
  }
  return pick;
}
// The words `quote` of the frame's text at the first selection of them (a test's own choosing): start and end.
const placeOf = (model, words, nth = 0) => {
  let at = -1;
  for (let index = 0; index <= nth; index++) at = model.text.indexOf(words, at + 1);
  assert.ok(at >= 0, `the page has ${words} ${nth + 1} times`);
  return [at, at + words.length];
};
// The page as a browser reads it (jsdom's DOMParser: parse5, as the file's reading; one window for all: a window each run would hold its memory).
const parser = new new JSDOM("").window.DOMParser();
const live = (html) => parser.parseFromString(html, "text/html");
const targetOf = (html, document, words, nth = 0, options = {}) => {
  const model = frameWords(document);
  const [start, end] = placeOf(model, words, nth);
  return webTarget(html, anchorAt(model, start, end, options));
};

const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "gallery-web-target-"));
let server = null;
let runtime = null;
try {
  // ---------- the plan's page, by table ----------
  {
    const page = readPage(PAGE);
    const ordinalOf = (words, nth = 0) => page.texts.filter((text) => text.value === words)[nth]?.ordinal;
    // The page as the live preview shows it: the script's price written.
    const shown = live(PAGE);
    shown.getElementById("pro-price").textContent = "¥299/月";
    const basic = targetOf(PAGE, shown, "基础版");
    assert.equal(basic.editable, true, "基础版: one place, a text of its own");
    assert.equal(basic.ordinal, ordinalOf("基础版"));
    assert.deepEqual([basic.words, basic.start, basic.end, basic.heading, basic.of], ["基础版", 0, 3, "套餐对比", undefined], "its words, the selection in them, the heading it stands under (not its own)");
    assert.equal(basic.paragraph?.ordinal, basic.ordinal, "and the paragraph it stands in (W4b's)");
    assert.equal(basic.card, "text", "a heading of no bold: the text's card");
    assert.equal(basic.range, undefined);
    assert.deepEqual(targetOf(PAGE, shown, "¥299/月"), { editable: false, reason: "dynamic" }, "the price a script wrote: not in the file");
    assert.deepEqual(targetOf(PAGE, shown, "299"), { editable: false, reason: "dynamic" }, "nor a part of it");
    // The second card's 查看详情: its own (the hint of the second of two, its path; the context alone tells it too).
    const second = targetOf(PAGE, shown, "查看详情", 1);
    assert.equal(second.editable, true);
    assert.equal(second.ordinal, ordinalOf("查看详情", 1), "the second 查看详情, never the first");
    assert.deepEqual([second.occurrence, second.of, second.heading], [1, 2, "专业版"], "which of two, under 专业版");
    const first = targetOf(PAGE, shown, "查看详情", 0);
    assert.deepEqual([first.ordinal, first.occurrence, first.heading], [ordinalOf("查看详情", 0), 0, "基础版"]);
    // 五万 twice, in other context: each its own.
    assert.equal(targetOf(PAGE, shown, "五万", 0).ordinal, ordinalOf("五万", 0));
    assert.equal(targetOf(PAGE, shown, "五万", 1).ordinal, ordinalOf("五万", 1));
    // No context, no hint: it cannot tell.
    assert.deepEqual(webTarget(PAGE, { quote: "查看详情", prefix: "", suffix: "" }), { editable: false, reason: "ambiguous", count: 2 });
    // A hint whose path is another element's is no hint (the context alone, which says none).
    assert.equal(webTarget(PAGE, { quote: "查看详情", prefix: "", suffix: "", hint: { occurrence: 1, of: 2, rival: -1, reach: -1, path: [["section", 0], ["a", 0]] } }).reason, "ambiguous");
    // Across the bold of one paragraph (W4b): the whole paragraph's card, the selection in its words; its first text the target's.
    const mixed = targetOf(PAGE, shown, "个人，五万");
    assert.equal(mixed.editable, true, JSON.stringify(mixed));
    assert.deepEqual([mixed.ordinal, mixed.card, mixed.range, mixed.same, mixed.across], [ordinalOf("适合个人，"), "paragraph", [2, 7], true, true]);
    assert.deepEqual(mixed.paragraph.texts.map((text) => text.words), ["适合个人，", "五万", "字以内。"]);
    assert.deepEqual([mixed.paragraph.structure, mixed.paragraph.signature], [[0, ["strong", 1], 2], "#<strong>#</strong>#"]);
    // The plan's acceptance: 适合团队，预算五万元。 whole, under 专业版.
    const whole = targetOf(PAGE, shown, "适合团队，预算五万元。");
    assert.deepEqual([whole.editable, whole.card, whole.range, whole.heading], [true, "paragraph", [0, 11], "专业版"], JSON.stringify(whole));
    // 五万 alone, in its bold: the paragraph's card all the same, 五万 selected in it.
    const bold = targetOf(PAGE, shown, "五万", 1);
    assert.deepEqual([bold.ordinal, bold.words, bold.start, bold.end, bold.card, bold.range], [ordinalOf("五万", 1), "五万", 0, 2, "paragraph", [7, 9]]);
    // A link alone (查看详情): a paragraph of its link, its card.
    assert.equal(targetOf(PAGE, shown, "查看详情", 1).card, "paragraph");
    // No word of the paragraph from the page (a frame that said none): across, reshaped; within a text, the text's card.
    assert.deepEqual(targetOf(PAGE, shown, "个人，五万", 0, { run: false }), { editable: false, reason: "reshaped" });
    const alone = targetOf(PAGE, shown, "五万", 1, { run: false });
    assert.deepEqual([alone.editable, alone.card, alone.range], [true, "text", undefined]);
    // A script that changed the bold (a class on it): its element no more the file's, so across it reshaped; a text of it alone
    // the text's card.
    const tagged = live(PAGE);
    tagged.querySelector("strong").classList.add("hot");
    assert.deepEqual(targetOf(PAGE, tagged, "个人，五万"), { editable: false, reason: "reshaped" });
    assert.deepEqual([targetOf(PAGE, tagged, "适合个人").card, targetOf(PAGE, tagged, "五万", 1).card], ["text", "paragraph"], "the other paragraph's card as it was");
    // One that put a bold of its own where the file has none, or took one out: reshaped.
    const added = live(PAGE);
    const extra = added.createElement("strong");
    extra.textContent = "限时";
    added.querySelectorAll("p")[3].prepend(extra);
    assert.equal(targetOf(PAGE, added, "预算五万").reason, "reshaped");
    const unwrapped = live(PAGE);
    const strong = unwrapped.querySelector("strong");
    strong.replaceWith(strong.firstChild);
    unwrapped.querySelectorAll("p")[1].normalize();
    assert.equal(targetOf(PAGE, unwrapped, "个人，五万").reason, "reshaped", "its words one text where the file has its bold");
    // Words a script changed in a paragraph (its bold's): the card all the same, its words the file's, not the same.
    const reworded = live(PAGE);
    reworded.querySelector("strong").firstChild.data = "八万";
    const kept = targetOf(PAGE, reworded, "适合个人，");
    assert.deepEqual([kept.card, kept.same, kept.paragraph.texts[1].words], ["paragraph", false, "五万"]);
    assert.equal(targetOf(PAGE, reworded, "个人，八万").reason, "dynamic", "across the words it wrote: not the file's");
    assert.deepEqual(targetOf(PAGE, shown, "基础版\n\n¥99"), { editable: false, reason: "blocks" }, "a heading and the price under it");
    // 专业版 twice in the file (the second card's link says 了解专业版), the heading's context not the file's (the script's price):
    // found nowhere, so it cannot tell which, never a script's words.
    const twice = PAGE.replace('<a href="#pro">查看详情</a>', '<a href="#pro">了解专业版</a>');
    const twiceShown = live(twice);
    twiceShown.getElementById("pro-price").textContent = "¥299/月";
    assert.deepEqual(targetOf(twice, twiceShown, "专业版"), { editable: false, reason: "ambiguous", count: 2 });
    // Words in a part of them: the selection's place in the text.
    const part = targetOf(PAGE, shown, "适合团");
    assert.deepEqual([part.words, part.start, part.end], ["适合团队，预算", 0, 3]);
  }

  // ---------- W4b: what a paragraph's card is not given ----------
  {
    const page = (body) => `<!doctype html><html><head><meta charset="utf-8"><title>t</title></head><body>${body}</body></html>`;
    // A hidden span (`hidden`, or a style of display: none) is no part of a paragraph: the text alone, its words never drawn in
    // a card as if they showed; across it, two paragraphs.
    for (const span of ["<span hidden>内部价</span>", '<span style="color: red; display:none !important">内部价</span>']) {
      const html = page(`<p>价格${span}面议，<b>详询</b>客服</p>`);
      const shown = live(html);
      const price = targetOf(html, shown, "价格");
      assert.deepEqual([price.editable, price.card, price.paragraph.texts.length], [true, "text", 1], `${span}: 价格 alone`);
      const after = targetOf(html, shown, "面议，详询");
      assert.deepEqual([after.card, after.paragraph.texts.map((text) => text.words)], ["paragraph", ["面议，", "详询", "客服"]], `${span}: the words after it, a paragraph of their own`);
      assert.equal(targetOf(html, shown, "价格内部价").reason, "blocks", `${span}: across it`);
    }
    // A paragraph past the bounds (more texts than RUN_TEXTS_MOST): across its bold, mixed; a text of it, the text's card.
    const crowded = page(`<p>${Array.from({ length: RUN_TEXTS_MOST }, (_, index) => `字${index}<b>粗${index}</b>`).join("")}</p>`);
    const crowdedShown = live(crowded);
    assert.deepEqual(targetOf(crowded, crowdedShown, "字3粗3"), { editable: false, reason: "mixed" });
    assert.equal(targetOf(crowded, crowdedShown, "粗3").card, "text");
    // A paragraph with a text that does not edit (a reference the table refuses: none here edit across): its reason.
    const comment = page("<p>甲<b>乙</b><!-- 注 -->丙<i>丁</i></p>");
    const commentShown = live(comment);
    assert.equal(targetOf(comment, commentShown, "甲乙").card, "paragraph", "a comment bounds a paragraph");
    assert.equal(targetOf(comment, commentShown, "乙丙").reason, "blocks", "across a comment: two");
    // A line break and a link in one paragraph: its structure as it is, the card's.
    const lines = page('<p>第一行<br>第二行<a href="#x">链接</a></p>');
    const linesTarget = targetOf(lines, live(lines), "第二行链接");
    assert.deepEqual([linesTarget.card, linesTarget.paragraph.signature, linesTarget.range], ["paragraph", "#<br></br>#<a>#</a>", [3, 8]]);
    // The frame's webRun and the server's of the same page alike: on the plan's page, each text of it.
    const plans = readPage(PAGE);
    const shown = live(PAGE);
    const model = frameWords(shown);
    const fileNodes = wordsOf(plans.document).nodes;
    assert.equal(fileNodes.length, model.nodes.length);
    model.nodes.forEach((node, index) => {
      const ours = webRun(node, RUN_DOM_READ, RUN_BOUNDS);
      const theirs = webRun(fileNodes[index].node, RUN_FILE_READ, RUN_BOUNDS);
      assert.deepEqual(ours && { signature: ours.signature, marks: ours.marks, words: ours.words, structure: ours.structure }, theirs && { signature: theirs.signature, marks: theirs.marks, words: theirs.words, structure: theirs.structure }, `text ${index} (${node.data})`);
    });
  }

  // ---------- refusals of the page's and of a text's ----------
  {
    const svg = `<!doctype html><html><head><meta charset="utf-8"><title>t</title></head><body><p>正文</p><svg><text>图里的字</text></svg></body></html>`;
    assert.equal(targetOf(svg, live(svg), "图里的字").reason, "foreign", "SVG's words");
    const big = `<!doctype html><html><head><meta charset="utf-8"><title>t</title></head><body><p>大文件</p><p>${"x".repeat(EDIT_MOST)}</p></body></html>`;
    assert.deepEqual(webTarget(big, { quote: "大文件", prefix: "", suffix: "x" }), { editable: false, reason: "large" });
    const latin = Buffer.from("<!doctype html><html><head><title>t</title></head><body><p>caf\xe9 au lait</p></body></html>", "latin1");
    assert.equal(webTarget(new Uint8Array(latin), { quote: "au", prefix: "caf", suffix: "lait" }).reason, "encoding", "not UTF-8");
    assert.equal(webTarget(PAGE, { quote: "  ", prefix: "", suffix: "" }).reason, "body", "no words");
    assert.equal(webTarget(PAGE, null).reason, "body");
    // A character reference: the words as the page reads them, the text editable (put.mjs writes it back as it was).
    const amp = `<!doctype html><html><head><meta charset="utf-8"><title>t</title></head><body><h2>${"很长的标题".repeat(12)}</h2><p>A &amp; B</p></body></html>`;
    const ampTarget = targetOf(amp, live(amp), "A & B");
    assert.equal(ampTarget.editable, true);
    assert.equal(ampTarget.words, "A & B");
    assert.ok(ampTarget.heading.length === HEADING_MOST && ampTarget.heading.endsWith("…"), "a long heading cut short");
    // Words a script changed as they show: not the file's (the card's notice is the host's; here: dynamic).
    const changed = live(PAGE);
    changed.querySelector("h2").firstChild.data = "入门版";
    assert.equal(targetOf(PAGE, changed, "入门版").reason, "dynamic");
  }

  // ---------- W3's review #0: a script that put another element of the same words in one's place ----------
  {
    // Three downloads, the same words on each link, other files and prices (the review's page).
    const DOWNLOADS = `<!doctype html><html><head><meta charset="utf-8"><title>下载</title></head><body>
<h1>安装包</h1>
<ul id="list">
<li data-id="win" data-price="30"><a href="win.zip">点击下载</a></li>
<li data-id="mac" data-price="10"><a href="mac.zip">点击下载</a></li>
<li data-id="linux" data-price="20"><a href="linux.zip">点击下载</a></li>
</ul>
</body></html>
`;
    const page = readPage(DOWNLOADS);
    // The item of the file a target's text is in (its data-id).
    const itemOf = (ordinal) => {
      let node = page.texts[ordinal]?.node?.parentNode;
      while (node && !(node.attrs ?? []).some((attribute) => attribute.name === "data-id")) node = node.parentNode;
      return node ? node.attrs.find((attribute) => attribute.name === "data-id").value : null;
    };
    // As the file has them (no script): each its own.
    for (let index = 0; index < 3; index++) {
      const target = targetOf(DOWNLOADS, live(DOWNLOADS), "点击下载", index);
      assert.equal(target.editable, true, `the list as written: the ${index + 1}th`);
      assert.equal(itemOf(target.ordinal), ["win", "mac", "linux"][index], "its own");
    }
    // Sorted by price (mac, linux, win), turned round once (a ticker), reversed: the words, their context and the paths as they
    // were, the elements others. Each item shown: its own, or refused (ambiguous); never another's.
    const scripts = {
      sorted: (list) => [...list.children].sort((a, b) => a.dataset.price - b.dataset.price).forEach((item) => list.appendChild(item)),
      turned: (list) => list.appendChild(list.firstElementChild),
      reversed: (list) => [...list.children].reverse().forEach((item) => list.appendChild(item)),
      "sorted, a class each": (list) => {
        [...list.children].sort((a, b) => a.dataset.price - b.dataset.price).forEach((item) => list.appendChild(item));
        for (const item of list.children) item.classList.add("visible");
      },
    };
    for (const [name, script] of Object.entries(scripts)) {
      const shown = live(DOWNLOADS);
      script(shown.getElementById("list"));
      for (let index = 0; index < 3; index++) {
        const id = shown.querySelectorAll("#list > li")[index].dataset.id;
        const target = targetOf(DOWNLOADS, shown, "点击下载", index);
        if (target.editable) assert.equal(itemOf(target.ordinal), id, `${name}: the ${index + 1}th shown is ${id}'s, never another's`);
        else assert.deepEqual(target, { editable: false, reason: "ambiguous", count: 3 }, `${name}: the ${index + 1}th, refused as it cannot tell`);
        if (id !== ["win", "mac", "linux"][index]) assert.equal(target.editable, false, `${name}: the ${index + 1}th, another element in its place: refused`);
      }
    }
    // A script that only adds a class to each (a reveal): each its own all the same (their data-id and href tell them apart).
    const revealed = live(DOWNLOADS);
    for (const item of revealed.querySelectorAll("#list > li")) item.classList.add("visible");
    for (let index = 0; index < 3; index++) assert.equal(itemOf(targetOf(DOWNLOADS, revealed, "点击下载", index).ordinal), ["win", "mac", "linux"][index], `revealed: the ${index + 1}th its own`);
    // 批注 on the first shown of the sorted list: the Agent is told no line (it cannot tell which); as written, mac's line.
    const sorted = live(DOWNLOADS);
    scripts.sorted(sorted.getElementById("list"));
    const sortedModel = frameWords(sorted);
    const [sortedStart, sortedEnd] = placeOf(sortedModel, "点击下载", 0);
    assert.deepEqual(sourcePlaces(DOWNLOADS, [anchorAt(sortedModel, sortedStart, sortedEnd)]).places, [{ ambiguous: 3 }], "a note on the sorted list's first: no line");
    const plainModel = frameWords(live(DOWNLOADS));
    const [plainStart, plainEnd] = placeOf(plainModel, "点击下载", 1);
    const plainPlace = sourcePlaces(DOWNLOADS, [anchorAt(plainModel, plainStart, plainEnd)]).places[0];
    assert.deepEqual([plainPlace.line, plainPlace.occurrence, plainPlace.of], [5, 1, 3], "as written: mac's line");
    // An anchor with no marks (a note made before them) on words the file has at several like places: it cannot tell.
    const bare = anchorAt(plainModel, plainStart, plainEnd);
    delete bare.hint.marks;
    assert.deepEqual(webTarget(DOWNLOADS, bare), { editable: false, reason: "ambiguous", count: 3 }, "no marks: refused");
    // Items alike all through (待定 three times): either is the one selected, so each edits at the place selected.
    const ALIKE = `<!doctype html><html><head><meta charset="utf-8"><title>t</title></head><body><h1>排期</h1><ul><li>待定</li><li>待定</li><li>待定</li></ul></body></html>`;
    const alike = readPage(ALIKE).texts.filter((text) => text.value === "待定").map((text) => text.ordinal);
    for (let index = 0; index < 3; index++) assert.equal(targetOf(ALIKE, live(ALIKE), "待定", index).ordinal, alike[index], `alike: the ${index + 1}th`);
    // Items told apart only by a picture (no attribute on the words' elements, the same words round them): as written, each its
    // own; reversed by a script, refused (its digest says the picture is another's).
    const PICTURES = `<!doctype html><html><head><meta charset="utf-8"><title>t</title></head><body><h1>安装包</h1><ul id="list"><li><img src="win.png"><span>点击下载</span></li><li><img src="mac.png"><span>点击下载</span></li></ul></body></html>`;
    const pictured = readPage(PICTURES).texts.filter((text) => text.value === "点击下载").map((text) => text.ordinal);
    for (let index = 0; index < 2; index++) assert.equal(targetOf(PICTURES, live(PICTURES), "点击下载", index).ordinal, pictured[index], `pictures as written: the ${index + 1}th`);
    const swapped = live(PICTURES);
    scripts.reversed(swapped.getElementById("list"));
    for (let index = 0; index < 2; index++) assert.deepEqual(targetOf(PICTURES, swapped, "点击下载", index), { editable: false, reason: "ambiguous", count: 2 }, `pictures reversed: the ${index + 1}th refused`);
    // Two texts of one element (the path the same for both), a script moving an element from after them to between them: the
    // first text's 下载 then reads, around it, as the second's does in the file. Its own, or refused; never the second's.
    const TWO = `<!doctype html><html><head><meta charset="utf-8"><title>t</title></head><body><div id="d">点击下载<!-- c -->乙乙 点击下载<span>五万 甲</span></div></body></html>`;
    const two = live(TWO);
    const box = two.getElementById("d");
    box.insertBefore(box.querySelector("span"), box.childNodes[1]);
    const firstText = readPage(TWO).texts.find((text) => text.value === "点击下载").ordinal;
    const twoTarget = targetOf(TWO, two, "下载", 0);
    assert.ok(twoTarget.editable ? twoTarget.ordinal === firstText : twoTarget.reason === "ambiguous", `two texts of one element: the first's or none: ${JSON.stringify({ ...twoTarget, paragraph: undefined })}`);
    assert.equal(targetOf(TWO, live(TWO), "下载", 0).ordinal, firstText, "as written: the first's");
  }

  // ---------- W3's second review: what the first fix let through (#0–#2), and what it refused that it need not (#3–#5) ----------
  {
    const doc = (body) => `<!doctype html><html><head><meta charset="utf-8"><title>t</title></head><body>\n${body}\n</body></html>\n`;
    const range = (n) => Array.from({ length: n }, (_, index) => index);
    // The page as a browser reads it, each of its texts the file's it was read from (a script's moves keep that).
    const read = (html) => {
      const shown = live(html);
      const files = wordsOf(readPage(html).document).nodes;
      const nodes = frameWords(shown).nodes;
      assert.equal(nodes.length, files.length, "jsdom and the file's reading meet the same texts");
      return { shown, origin: new Map(nodes.map((node, index) => [node, files[index].node])) };
    };
    // Each place of `words` the page shows: the target the very text selected, or refused; `expect` "edits" or "refused" (or by place).
    const check = (html, { shown, origin }, words, label, expect) => {
      const model = frameWords(shown);
      const page = readPage(html);
      const places = [];
      for (let at = model.text.indexOf(words); at >= 0; at = model.text.indexOf(words, at + 1)) places.push(at);
      assert.ok(places.length, `${label}: the page shows ${words}`);
      places.forEach((at, index) => {
        const anchor = anchorAt(model, at, at + words.length);
        const target = webTarget(html, anchor);
        const selected = origin.get(model.nodes[lastAtMost(model.starts, at)]);
        const said = JSON.stringify({ ...target, paragraph: undefined });
        if (target.editable) assert.equal(page.texts[target.ordinal].node.sourceCodeLocation.startOffset, selected.sourceCodeLocation.startOffset, `${label}: the ${index + 1}th shown, the very text selected: ${said}`);
        const want = typeof expect === "function" ? expect(index) : expect;
        if (want === "edits") assert.equal(target.editable, true, `${label}: the ${index + 1}th edits: ${said}`);
        if (want === "refused") assert.deepEqual([target.editable, target.reason], [false, "ambiguous"], `${label}: the ${index + 1}th refused: ${said}`);
        // 批注 there: the Agent's line is the very text's, or none.
        const place = sourcePlaces(html, [anchor]).places[0];
        if (want === "refused") assert.ok(place?.ambiguous, `${label}: a note on the ${index + 1}th, no line: ${JSON.stringify(place)}`);
        if (want === "edits") assert.equal(place?.offset, selected.sourceCodeLocation.startOffset + selected.value.indexOf(words), `${label}: a note on the ${index + 1}th, its line the very text's`);
      });
    };
    const swap = (one, other) => {
      const mark = one.ownerDocument.createComment("x");
      other.replaceWith(mark);
      one.replaceWith(other);
      mark.replaceWith(one);
    };

    // #0: elements told apart by their style alone (a carousel's pictures), or by what an <iframe>, a <select> or a <textarea>
    // holds: as written each its own; turned round by a script (the first slide to the end), each refused.
    const SLIDES = doc(`<h1>新品</h1>\n<div id="slides">\n${["phone", "watch", "laptop"].map((name) => `<div class="slide" style="background-image:url(${name}.jpg)"><a class="cta" href="/buy">了解更多</a></div>`).join("\n")}\n</div>`);
    check(SLIDES, read(SLIDES), "了解更多", "slides as written", "edits");
    const turned = read(SLIDES);
    turned.shown.getElementById("slides").appendChild(turned.shown.getElementById("slides").firstElementChild);
    check(SLIDES, turned, "了解更多", "slides turned round", "refused");
    const animated = read(SLIDES);
    for (const slide of animated.shown.querySelectorAll(".slide")) slide.style.opacity = "1";
    check(SLIDES, animated, "了解更多", "slides a script fades in (their styles changed, none moved): refused, never another's", "refused");
    for (const [kind, inner] of [["iframe", (n) => `<iframe src="https://player.example/v/${n}"></iframe>`], ["select", (n) => `<select><option>${n} 号尺码</option></select>`], ["textarea", (n) => `<textarea>第 ${n} 份留言</textarea>`]]) {
      const CARDS = doc(`<h1>精选</h1>\n<div id="cards">\n${[1, 2, 3].map((n) => `<div class="card">${inner(n)}<p>在新窗口打开</p></div>`).join("\n")}\n</div>`);
      check(CARDS, read(CARDS), "在新窗口打开", `cards told apart by an ${kind}'s, as written`, "edits");
      const moved = read(CARDS);
      moved.shown.getElementById("cards").appendChild(moved.shown.getElementById("cards").firstElementChild);
      check(CARDS, moved, "在新窗口打开", `cards told apart by an ${kind}'s, turned round`, "refused");
    }

    // #1: the same words at places of other depths (the hero's button, a card's in the list): the card's put in the hero's place
    // (the hero's gone), or the two swapped: refused; as written, each its own.
    const SHOP = doc(`<h1>本周推荐</h1>
<div id="hero"><p class="cta" data-sku="basic"><a href="/buy?sku=basic">立即购买</a></p></div>
<h2>全部商品</h2>
<div id="list"><section class="card"><h3>专业版耳机，降噪，续航四十小时，支持快充</h3><p class="cta" data-sku="pro"><a href="/buy?sku=pro">立即购买</a></p></section><section class="card"><h3>入门版耳机，轻巧，续航二十小时，三种颜色可选</h3></section></div>`);
    check(SHOP, read(SHOP), "立即购买", "the shop as written", "edits");
    const replaced = read(SHOP);
    replaced.shown.querySelector("#hero > p").replaceWith(replaced.shown.querySelector("#list p[data-sku=pro]"));
    check(SHOP, replaced, "立即购买", "the card's button in the hero's place", "refused");
    const swappedShop = read(SHOP);
    swap(swappedShop.shown.querySelector("#hero > p"), swappedShop.shown.querySelector("#list p[data-sku=pro]"));
    check(SHOP, swappedShop, "立即购买", "the hero's and the card's buttons swapped", "refused");
    // Cards of the same words swapped between two sections whose headings tell them apart (the first fix passed it over: the
    // sections swapped would show; the cards swapped do not).
    const SECTIONS = doc(`<section id="a"><h2>华北</h2><div class="card" data-sku="1"><a href="/buy">购买</a></div></section>\n<section id="b"><h2>华南</h2><div class="card" data-sku="2"><a href="/buy">购买</a></div></section>`);
    check(SECTIONS, read(SECTIONS), "购买", "two sections' cards as written", "edits");
    const crossed = read(SECTIONS);
    swap(...crossed.shown.querySelectorAll(".card"));
    check(SECTIONS, crossed, "购买", "the two sections' cards swapped", "refused");

    // #2: items alike all through in the file that a script tells apart by their places (a data-os and a class each) and then
    // sorts: refused (which one it marked, the file cannot say); one it marked without moving any: refused too.
    const ALIKE_DOWNLOADS = doc(`<h1>下载</h1>\n<ul id="dl">\n${'<li><a href="/download">点击下载</a></li>\n'.repeat(3)}</ul>`);
    const decorate = (list) => ["win", "mac", "linux"].forEach((os, index) => {
      list.children[index].dataset.os = os;
      list.children[index].className = `os-${os}`;
    });
    const sortedAlike = read(ALIKE_DOWNLOADS);
    decorate(sortedAlike.shown.getElementById("dl"));
    sortedAlike.shown.getElementById("dl").prepend(sortedAlike.shown.querySelector("[data-os=linux]"));
    check(ALIKE_DOWNLOADS, sortedAlike, "点击下载", "alike items marked by place and sorted", "refused");
    const markedAlike = read(ALIKE_DOWNLOADS);
    decorate(markedAlike.shown.getElementById("dl"));
    check(ALIKE_DOWNLOADS, markedAlike, "点击下载", "alike items marked by place", "refused");
    check(ALIKE_DOWNLOADS, read(ALIKE_DOWNLOADS), "点击下载", "alike items as written", "edits");

    // #3: a class on an item round the words (the reader's system marked, a scroll-reveal library's on every item), its link
    // telling it apart: each its own.
    const LINKS = doc(`<h1>下载</h1>\n<ul id="l">\n${["win", "mac", "linux"].map((name) => `<li><a href="${name}.zip">点击下载</a></li>`).join("\n")}\n</ul>`);
    const recommended = read(LINKS);
    recommended.shown.querySelectorAll("#l > li")[1].classList.add("recommended");
    check(LINKS, recommended, "点击下载", "a class on the reader's system's item", "edits");
    const revealed = read(LINKS);
    for (const item of revealed.shown.querySelectorAll("#l > li")) item.className = "aos-init aos-animate";
    check(LINKS, revealed, "点击下载", "a scroll-reveal library's classes on every item", "edits");

    // #4: nothing moved, elements too large for a digest or deeper than 16 levels: two menus alike, each past 2000 nodes, told apart
    // by their <nav>'s class; a saved page's gallery, each picture a data: address past 100,000 characters; the words 18 levels
    // under two sections told apart by their class. Each its own; the menus or the sections swapped by a script, refused.
    const menu = range(30).map((group) => `<li class="menu-item"><a href="/c/${group}">分类 ${group + 1}</a><ul class="sub-menu">${range(30).map((item) => `<li class="menu-item"><a href="/c/${group}/${item}">子分类 ${group + 1}-${item + 1}</a></li>`).join("")}</ul></li>`).join("");
    const MENUS = doc(`<header><nav class="desktop"><ul class="menu">${menu}</ul></nav>\n<nav class="mobile"><ul class="menu">${menu}</ul></nav></header>`);
    check(MENUS, read(MENUS), "子分类 4-8", "two menus alike past 2000 nodes", "edits");
    const swappedMenus = read(MENUS);
    swap(...swappedMenus.shown.querySelectorAll("nav"));
    check(MENUS, swappedMenus, "子分类 4-8", "the two menus swapped", "refused");
    const picture = (index) => `iVBORw0KGgo${"ABCDEFGHIJKLMNOP".repeat(7000)}${index}`;
    const SAVED = doc(`<div class="gallery">${range(3).map((index) => `<figure class="shot"><img src="data:image/png;base64,${picture(index)}" alt=""><figcaption><a href="#shot-${index}">查看大图</a></figcaption></figure>`).join("\n")}</div>`);
    check(SAVED, read(SAVED), "查看大图", "a saved page's gallery", "edits");
    const deep = (name) => `<section class="${name}">${"<div>".repeat(17)}<a href="/buy">立即购买</a>${"</div>".repeat(17)}</section>`;
    const DEEP = doc(`${deep("desktop")}\n${deep("mobile")}`);
    check(DEEP, read(DEEP), "立即购买", "words 18 levels under two sections", "edits");
    const swappedDeep = read(DEEP);
    swap(...swappedDeep.shown.querySelectorAll("section"));
    check(DEEP, swappedDeep, "立即购买", "the two deep sections swapped", "refused");

    // #5: what a script or the reader changed above the level that tells the places apart: a class on each picture (lazy
    // loading), on each figure (a scroll-reveal library's), on each code block (a copy button's); the reader opening a <details>.
    const OS = doc(`<ul class="downloads">\n${["win", "mac", "linux"].map((name) => `<li class="os"><img src="/os/${name}.svg" alt=""><a class="dl" href="/dl/${name}">点击下载</a></li>`).join("\n")}\n</ul>`);
    const lazy = read(OS);
    for (const image of lazy.shown.querySelectorAll("img")) image.classList.add("lazyloaded");
    check(OS, lazy, "点击下载", "pictures marked lazyloaded", "edits");
    const FIGURES = doc(`<div class="gallery">\n${range(4).map((index) => `<figure class="shot" data-aos="fade-up"><img src="/shots/${index}.png" alt=""><figcaption><a href="/shots/${index}.png">查看大图</a></figcaption></figure>`).join("\n")}\n</div>`);
    const aos = read(FIGURES);
    for (const figure of aos.shown.querySelectorAll("figure")) figure.classList.add("aos-init", "aos-animate");
    check(FIGURES, aos, "查看大图", "figures a scroll-reveal library marked", "edits");
    // (Blocks alike for more than the context round the words, the first fix's branch check could not tell them apart.)
    const CODE = doc(`<article class="doc">\n${range(3).map((index) => `<pre><code class="language-js"><span class="kw">import</span> { defineConfig, loadPlugins } <span class="kw">from</span> "gallery/config";\nconst config = defineConfig({ plugins: loadPlugins() });\nrun(config, ${index});</code></pre>`).join("\n")}\n</article>`);
    const copied = read(CODE);
    for (const block of copied.shown.querySelectorAll("pre")) block.classList.add("has-copy");
    check(CODE, copied, "import", "code blocks a copy button's script marked", "edits");
    const EXAMPLES = doc(`<section class="examples">\n${range(3).map((index) => `<details class="example"><summary>示例 ${index + 1}</summary><pre class="shiki"><code><span class="line"><span class="k">import</span> { defineConfig, loadPlugins } <span class="k">from</span> "gallery/config";</span>\n<span class="line"><span class="k">export</span> default defineConfig({ plugins: loadPlugins() });</span>\n<span class="line">run(${index});</span></code></pre></details>`).join("\n")}\n</section>`);
    const opened = read(EXAMPLES);
    opened.shown.querySelectorAll("details")[1].setAttribute("open", "");
    check(EXAMPLES, opened, "export", "the second of three like examples opened by the reader", "edits");
  }

  // ---------- the property: the target is the very text selected, at those words, or none ----------
  {
    let seed = 20261214;
    const random = () => {
      seed = (seed + 0x6d2b79f5) >>> 0;
      let value = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
      return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
    };
    const pick = (list) => list[Math.floor(random() * list.length)];
    const WORDS = ["查看详情", "五万", "基础版", "甲", "乙乙", "a b", "¥99", "详情", "看", "点击下载"];
    const words = () => Array.from({ length: 1 + Math.floor(random() * 3) }, () => pick(WORDS)).join(pick(["", " ", "", "\n  "]));
    const INLINE = ["strong", "a", "span", "em"];
    const BLOCK = ["p", "div", "section", "li", "h2", "td"];
    // An element's attributes: none mostly, else one of its own (that tells it from its siblings) or a class of a few.
    let serial = 0;
    const attributes = () => {
      const kind = random();
      serial++;
      return kind < 0.6 ? "" : kind < 0.75 ? ` data-n="${serial}"` : kind < 0.85 ? ` class="c${serial % 3}"` : kind < 0.95 ? ` href="#${serial}"` : ` id="i${serial}"`;
    };
    const fragment = (depth) => {
      const parts = [];
      const count = 1 + Math.floor(random() * (depth > 1 ? 2 : 4));
      for (let index = 0; index < count; index++) {
        const kind = random();
        if (kind < 0.4 || depth > 3) parts.push(words());
        else if (kind < 0.6) {
          const tag = pick(INLINE);
          parts.push(`<${tag}${attributes()}>${words()}</${tag}>`);
        } else if (kind < 0.82) {
          const tag = pick(BLOCK);
          const inner = fragment(depth + 1);
          parts.push(tag === "li" ? `<ul><li${attributes()}>${inner}</li></ul>` : tag === "td" ? `<table><tr><td${attributes()}>${inner}</td></tr></table>` : `<${tag}${attributes()}>${inner}</${tag}>`);
        } else if (kind < 0.95) {
          // A run of like items (a list of downloads, a ticker): the same words in each, told apart by an attribute, a link, a
          // picture beside them, their style alone, what an <iframe>, a <select> or a <textarea> in them holds, or nothing at all
          // (W3's review: a script sorting them leaves the words' context and path as they were); one of them, its words a level
          // deeper (the second review: places of other depths).
          const item = words();
          const tag = pick(["li", "p", "div"]);
          const how = random();
          const skipped = pick([(n) => `<iframe src="v${n}.html"></iframe>`, (n) => `<select><option>${n}</option></select>`, (n) => `<textarea>${n}</textarea>`]);
          const deeper = random() < 0.25 ? Math.floor(random() * 2) : -1;
          const many = Array.from({ length: 2 + Math.floor(random() * 3) }, (_, n) => {
            const words = n === deeper ? `<span>${item}</span>` : item;
            return how < 0.25 ? `<${tag} data-n="${n}">${words}</${tag}>`
              : how < 0.4 ? `<${tag}><a href="#d${n}">${words}</a></${tag}>`
                : how < 0.55 ? `<${tag}><img src="${n}.png"><span>${words}</span></${tag}>`
                  : how < 0.65 ? `<${tag} style="color:#${n}${n}${n}">${words}</${tag}>`
                    : how < 0.8 ? `<${tag}>${skipped(n)}${words}</${tag}>`
                      : `<${tag}>${words}</${tag}>`;
          }).join(pick(["", "\n"]));
          parts.push(tag === "li" ? `<ul>${many}</ul>` : many);
        } else parts.push(`<svg><text>${words()}</text></svg>`);
      }
      return parts.join(pick(["", "\n"]));
    };
    // Whether two texts of the file are alike all through: the elements holding them, up to where they part, the same in every
    // tag, attribute and word, and each at the same place in its own (nothing any page could show tells them apart).
    const alikeInFile = (one, other) => {
      const chain = (node) => {
        const list = [node];
        for (let each = node.parentNode; each; each = each.parentNode) list.push(each);
        return list;
      };
      const ours = chain(one);
      const theirs = chain(other);
      const common = ours.find((node) => theirs.includes(node));
      const branch = (list) => list[list.indexOf(common) - 1];
      const steps = (list) => list.slice(0, list.indexOf(common) - 1).map((node) => node.parentNode.childNodes.indexOf(node));
      const a = branch(ours);
      const b = branch(theirs);
      return Boolean(a && b && a !== b && typeof a.tagName === "string" && typeof b.tagName === "string") && serializeOuter(a) === serializeOuter(b) && JSON.stringify(steps(ours)) === JSON.stringify(steps(theirs));
    };
    let editable = 0;
    let refused = 0;
    let scripted = 0;
    let moved = 0;
    let shownOtherwise = 0;
    let alikeTaken = 0;
    let paragraphsAlike = 0;
    let acrossTaken = 0;
    let paragraphCards = 0;
    for (let run = 0; run < RUNS; run++) {
      const html = `<!doctype html><html><head><meta charset="utf-8"><title>t</title></head><body>${fragment(0)}</body></html>`;
      const document = live(html);
      // The file's own texts, as the frame meets them before any script: each its source place (the file's reading's alike).
      const before = frameWords(document);
      const page = readPage(html);
      const fileWords = wordsOf(page.document);
      assert.equal(fileWords.nodes.length, before.nodes.length, "jsdom and the file's reading meet the same texts");
      const origin = new Map(before.nodes.map((node, index) => [node, { file: fileWords.nodes[index].node, data: node.data }]));
      // W4b: the frame's webRun of a text of the page as the file has it, the server's of the file's alike (its paragraph, where
      // given whole, paragraphOf's).
      if (before.nodes.length) {
        const index = Math.floor(random() * before.nodes.length);
        const ours = webRun(before.nodes[index], RUN_DOM_READ, RUN_BOUNDS);
        const fileNode = fileWords.nodes[index].node;
        const theirs = webRun(fileNode, RUN_FILE_READ, RUN_BOUNDS);
        const brief = (run) => run && { signature: run.signature, marks: run.marks, words: run.words, structure: run.structure, texts: run.texts.length };
        assert.deepEqual(brief(ours), brief(theirs), `run ${run}: the frame's webRun the server's: ${html}`);
        const entry = page.texts.find((text) => text.node === fileNode);
        const paragraph = entry ? paragraphOf(page, entry.ordinal) : null;
        if (theirs && paragraph?.whole && paragraph.texts.length === theirs.texts.length && paragraph.texts.every((text, at) => page.texts[text.ordinal].node === theirs.texts[at])) {
          assert.equal(paragraph.signature, theirs.signature, `run ${run}: paragraphOf's signature webRun's: ${html}`);
          paragraphsAlike++;
        }
      }
      // The file's element each element of the page was read from (the two trees walked side by side).
      const elementOrigin = new Map();
      const fileBody = page.document.childNodes.find((node) => node.tagName === "html")?.childNodes.find((node) => node.tagName === "body");
      for (const stack = fileBody ? [[document.body, fileBody]] : []; stack.length;) {
        const [shownNode, fileNode] = stack.pop();
        elementOrigin.set(shownNode, fileNode);
        const shownChildren = [...shownNode.children];
        const fileChildren = (fileNode.childNodes ?? []).filter((node) => typeof node.tagName === "string");
        if (shownChildren.length === fileChildren.length) shownChildren.forEach((child, index) => child.localName === fileChildren[index].tagName && stack.push([child, fileChildren[index]]));
      }
      // Scripts: words added, changed, taken out; elements moved among their siblings (sorted, turned round, reversed), wrapped,
      // copied (a copy's texts the file's they were copied from), moved to another element, swapped with one of the same words
      // elsewhere (or put in its place), a class added, taken out.
      if (random() < 0.6) {
        scripted++;
        const steps = 1 + Math.floor(random() * 3);
        for (let step = 0; step < steps; step++) {
          const all = [...document.body.querySelectorAll("*")].filter((element) => !element.closest("svg"));
          const texts = frameWords(document).nodes;
          const what = random();
          if (what < 0.25 || !texts.length || !all.length) {
            const host = all.length ? pick(all) : document.body;
            const made = document.createElement(pick(["p", "span", "strong", "div"]));
            made.textContent = words();
            host.insertBefore(made, pick([...host.childNodes, null]));
          } else if (what < 0.37) {
            const node = pick(texts);
            node.data = random() < 0.5 ? `${node.data}${pick(WORDS)}` : pick(WORDS);
          } else if (what < 0.45) pick(texts).remove();
          else if (what < 0.62) {
            moved++;
            const element = pick(all);
            const parent = element.parentElement;
            const siblings = [...parent.children];
            if (random() < 0.3) siblings.reverse().forEach((sibling) => parent.appendChild(sibling));
            else if (siblings.length > 1) parent.insertBefore(element, pick([...siblings.filter((sibling) => sibling !== element), null]));
          } else if (what < 0.7) {
            moved++;
            const element = pick(all);
            const wrapper = document.createElement(random() < 0.5 ? element.localName : "span");
            element.parentNode.insertBefore(wrapper, element);
            wrapper.appendChild(element);
          } else if (what < 0.8) {
            moved++;
            const element = pick(all);
            const copy = element.cloneNode(true);
            const walk = (from, to) => {
              if (from.nodeType === 3 && origin.has(from)) origin.set(to, origin.get(from));
              for (let index = 0; index < from.childNodes.length; index++) walk(from.childNodes[index], to.childNodes[index]);
            };
            walk(element, copy);
            element.parentNode.insertBefore(copy, pick([element, element.nextSibling]));
          } else if (what < 0.84) {
            moved++;
            const element = pick(all);
            const to = pick([document.body, ...all.filter((other) => !element.contains(other))]);
            to.insertBefore(element, pick([...to.childNodes, null]));
          } else if (what < 0.9) {
            // Two elements of one tag and the same words, the file's other (the hero's button and a card's, anywhere, at any depth):
            // swapped, or one put in the other's place (the other gone).
            const element = pick(all);
            const file = elementOrigin.get(element);
            const others = file ? all.filter((other) => other !== element && !other.contains(element) && !element.contains(other) && other.localName === element.localName && other.textContent === element.textContent && elementOrigin.has(other) && serializeOuter(elementOrigin.get(other)) !== serializeOuter(file)) : [];
            if (others.length) {
              moved++;
              const other = pick(others);
              if (random() < 0.5) element.replaceWith(other);
              else {
                const mark = document.createComment("x");
                other.replaceWith(mark);
                element.replaceWith(other);
                mark.replaceWith(element);
              }
            }
          } else if (what < 0.95) pick(all).classList.toggle(pick(["visible", "c0", "active"]));
          else pick(all).remove();
        }
      }
      const model = frameWords(document);
      if (!model.text.replace(/\s+/g, "")) continue;
      const start = Math.floor(random() * model.text.length);
      const end = Math.min(model.text.length, start + 1 + Math.floor(random() * (random() < 0.8 ? 6 : 24)));
      const anchor = anchorAt(model, start, end);
      if (!anchor) continue;
      const target = webTarget(html, anchor);
      if (!target.editable) {
        refused++;
        continue;
      }
      editable++;
      // The selection's words (white space aside): in one text of the page, a text of the file's own (or a copy of one), its
      // words as the file has them.
      let first = start;
      while (/\s/.test(model.text[first])) first++;
      let last = end - 1;
      while (/\s/.test(model.text[last])) last--;
      const at = lastAtMost(model.starts, first);
      const node = model.nodes[at];
      const context = `run ${run}: ${JSON.stringify({ html, shown: document.body.innerHTML, quote: anchor.quote, prefix: anchor.prefix, suffix: anchor.suffix, hint: anchor.hint && { ...anchor.hint, marks: undefined }, target: { ...target, paragraph: undefined } })}`;
      // Across texts (W4b): only by the whole paragraph's card, the page's paragraph of the first text's alike the file's (its
      // tags and attributes), the last text selected in it; the range the words selected where the page shows them as the file.
      if (target.card === "paragraph") {
        paragraphCards++;
        const shownRun = webRun(model.nodes[at], RUN_DOM_READ, RUN_BOUNDS);
        assert.ok(shownRun && shownRun.signature === target.paragraph.signature && shownRun.texts.length === target.paragraph.texts.length, `a paragraph's card: the page's paragraph of its signature: ${context}`);
        const lastNode = model.nodes[lastAtMost(model.starts, last)];
        const index = shownRun.texts.indexOf(model.nodes[at]);
        const lastIndex = shownRun.texts.indexOf(lastNode);
        assert.ok(index >= 0 && lastIndex >= index, `the words selected in that paragraph: ${context}`);
        assert.equal(target.paragraph.texts[index].ordinal, target.ordinal, `its first text the target's: ${context}`);
        if (shownRun.texts.every((node, place) => node.data === target.paragraph.texts[place].words)) {
          const offset = (place) => shownRun.texts.slice(0, place).reduce((sum, node) => sum + node.data.length, 0);
          assert.deepEqual(target.range, [offset(index) + first - model.starts[at], offset(lastIndex) + last + 1 - model.starts[lastAtMost(model.starts, last)]], `the range, the words selected: ${context}`);
          assert.equal(target.same, true, `the same words: ${context}`);
        }
      }
      if (target.across) {
        acrossTaken++;
        assert.equal(target.card, "paragraph", `across texts by the paragraph's card alone: ${context}`);
      } else assert.ok(lastAtMost(model.starts, last) === at, `editable, so the selection is in one text: ${context}`);
      const own = origin.get(node);
      assert.ok(own, `editable, so that text is the file's (no script made it): ${context}`);
      const written = page.texts[target.ordinal].node;
      // The very text selected; or one alike all through with it (no page could show which: W3's review).
      if (written !== own.file) {
        assert.ok(alikeInFile(written, own.file), `the very text selected (or one alike all through): ${context}`);
        alikeTaken++;
      }
      assert.equal(target.words, own.data, `its words, the file's: ${context}`);
      // A text a script changed as it shows (the words selected still the file's, at the same path): the same text, its words the
      // file's (the card says the page shows them otherwise: the host's select `whole`); one as the file has it, at the words selected.
      if (node.data !== own.data) shownOtherwise++;
      else if (!target.across) assert.deepEqual([target.start, target.end], [first - model.starts[at], last + 1 - model.starts[at]], `at the words selected: ${context}`);
    }
    console.log(`web-target: the property, ${RUNS} pages: ${editable} editable, ${refused} refused, ${scripted} scripted (${moved} moves), ${shownOtherwise} shown otherwise, ${alikeTaken} taken for one alike all through, ${paragraphCards} paragraph cards (${acrossTaken} across), ${paragraphsAlike} paragraphs alike`);
    assert.ok(paragraphCards > RUNS / 50 && acrossTaken > 0 && paragraphsAlike > RUNS / 10, `paragraph cards met (${paragraphCards}, ${acrossTaken} across, ${paragraphsAlike} alike)`);
    assert.ok(editable > RUNS / 10 && refused > RUNS / 20 && scripted > RUNS / 3 && moved > RUNS / 10, `both answers met, scripts run (${editable} editable, ${refused} refused, ${scripted} scripted, ${moved} moves, ${shownOtherwise} shown otherwise)`);
  }

  // ---------- the title query (hi-title: 「···」 › 修改网页标题; target.mjs webTitleTarget) ----------
  // The file's <title> as it has it (readPage's value: references read, its white space as written), whether it edits here and
  // why not: no <title>, one the parser made or ran to the end, past 2 MB; asked by { target: "title" }, in the worker the same.
  {
    const head = (title) => `<!doctype html><html><head><meta charset="utf-8">${title}</head><body><p>正文</p></body></html>`;
    assert.deepEqual(webTitleTarget(PAGE), { kind: "title", editable: true, value: "套餐对比", fixed: [] }, "editable: its words");
    assert.deepEqual(webTarget(PAGE, { target: "title" }), webTitleTarget(PAGE), "asked by the target");
    assert.deepEqual(webTitleTarget(head("<title>\n  季度\n\n   报告  </title>")), { kind: "title", editable: true, value: "\n  季度\n\n   报告  ", fixed: [] }, "its white space as the file has it (the breadcrumb folds it)");
    assert.deepEqual(webTitleTarget(head("<title>研发 &amp; 测试</title>")), { kind: "title", editable: true, value: "研发 & 测试", fixed: [] }, "references read; an escaped & none of the fixed");
    assert.deepEqual(webTitleTarget(head("<title>报告&nbsp;© 2026</title>")), { kind: "title", editable: true, value: "报告\u00a0© 2026", fixed: [[2, 3]] }, "&nbsp; fixed where it is in the words, a © typed as itself not");
    assert.deepEqual(webTitleTarget(head("<title>&lt;a&gt; &copy;&#x1F600;x</title>")), { kind: "title", editable: true, value: "<a> ©\u{1F600}x", fixed: [[4, 5], [5, 7]] }, "&lt; &gt; none of the fixed; &copy; and a character beyond the BMP (two units) are");
    assert.deepEqual(webTitleTarget(head("<title></title>")), { kind: "title", editable: true, value: "", fixed: [] }, "an empty one edits");
    // The breadcrumb's title (./index.mjs titleOf: the head's, read until the head closes) and the query's are the same <title>, or
    // the item is not offered (hi-title's review: else every write was refused as "before", the breadcrumb's words not the file's).
    for (const [page, why] of [
      ['<!doctype html><html><head><meta charset="utf-8"></head>\n<title>季度报告</title>\n<body><p>正文</p></body></html>', "right after </head>"],
      ['<!doctype html><html><head><meta charset="utf-8"></head><body><title>季度报告</title><p>正文</p></body></html>', "in the body"],
      ['<!doctype html><meta charset="utf-8"><p>前言</p><title>季度报告</title><p>正文</p>', "no <head>, words before it"],
    ]) {
      assert.equal(titleOf(page), "", `${why}: the breadcrumb shows the file's name`);
      assert.deepEqual(webTitleTarget(page), { kind: "title", editable: false, reason: "elsewhere" }, why);
    }
    assert.deepEqual(webTitleTarget('<!doctype html><title>季度  报告</title><p>正文</p>'), { kind: "title", editable: true, value: "季度  报告", fixed: [] }, "no <head> written, the <title> first: the head's all the same");
    assert.deepEqual(webTitleTarget(head("")), { kind: "title", editable: false, reason: "notitle" }, "no <title>");
    assert.deepEqual(webTitleTarget(`<!doctype html><html><head><meta charset="utf-8"><title>没写完`), { kind: "title", editable: false, reason: "parser" }, "running to the file's end: the parser's");
    assert.deepEqual(webTitleTarget(`<!doctype html><html><head><meta charset="utf-8"><title>t</title></head><body><p>${"x".repeat(EDIT_MOST)}</p></body></html>`), { kind: "title", editable: false, reason: "large" }, "past 2 MB");
    assert.deepEqual(await targetInWorker(new Uint8Array(Buffer.from(PAGE)), { target: "title" }, { lane: "test" }), webTitleTarget(PAGE), "the worker's the module's");
    assert.deepEqual(await targetInWorker(new Uint8Array(EDIT_MOST + 1), { target: "title" }), { editable: false, reason: "large" }, "the worker: past 2 MB unread");
    // The page refuses a change over a fixed reference at once (../../src/editor/page/web-title.mjs titleTouches, before asking for
    // a write: hi-title's check): never where put.mjs would write, every time put.mjs refuses it as entity for that reason (the
    // breadcrumb's words edited every way: each place deleted, typed into, a run replaced).
    const titles = ["报告&nbsp;&copy; 2026", "a&nbsp;&nbsp;b", "&copy;", "x &amp; y &lt;z&gt;", "\n  季&nbsp;度  &#x1F600; 报告 ", "&notin;", "无引用的标题"];
    let refusedHere = 0;
    for (const title of titles) {
      const page = head(`<title>${title}</title>`);
      const target = webTitleTarget(page);
      assert.equal(target.editable, true, title);
      const from = foldTitle(target.value);
      const edits = new Set();
      for (let start = 0; start <= from.length; start++) {
        edits.add(from.slice(0, start) + "新" + from.slice(start));
        for (let end = start + 1; end <= Math.min(from.length, start + 3); end++) {
          edits.add(from.slice(0, start) + from.slice(end));
          edits.add(from.slice(0, start) + "Q" + from.slice(end));
        }
      }
      for (const value of edits) {
        const words = foldTitle(value);
        if (!words || words === from || !words.isWellFormed()) continue; // half a character beyond the BMP: none a reader types
        const after = titleAfter(target.value, from, words);
        if (after === null || after === target.value) continue;
        const plan = planTextEdit(page, [{ op: "title", before: target.value, after }], { settled: true });
        const touches = titleTouches(target.value, after, target.fixed);
        if (touches) {
          refusedHere += 1;
          assert.equal(plan.refused?.[0]?.reason, "entity", `refused here, refused by the write: ${JSON.stringify([title, value])}`);
        } else assert.notEqual(plan.refused?.[0]?.reason, "entity", `not refused here, nor by the write: ${JSON.stringify([title, value])}`);
      }
    }
    assert.ok(refusedHere > 20, `changes over a fixed reference refused here (${refusedHere})`);
  }

  // ---------- in the folder's worker ----------
  {
    const bytes = new Uint8Array(Buffer.from(PAGE));
    const shown = live(PAGE);
    const model = frameWords(shown);
    const [start, end] = placeOf(model, "查看详情", 1);
    const answer = await targetInWorker(bytes, anchorAt(model, start, end), { lane: "test" });
    assert.equal(answer.editable, true);
    assert.equal(answer.ordinal, webTarget(PAGE, anchorAt(model, start, end)).ordinal, "the worker's answer the module's");
    assert.deepEqual(await targetInWorker(new Uint8Array(EDIT_MOST + 1), { quote: "x" }), { editable: false, reason: "large" });
  }

  // ---------- the route: target and write of the live preview ----------
  {
    const TOKEN = "f".repeat(32);
    const root = path.join(temporary, "site");
    await fs.mkdir(root, { recursive: true });
    await fs.writeFile(path.join(root, "plans.html"), PAGE);
    await fs.writeFile(path.join(root, "links.html"), LINKS);
    runtime = createFolderRuntime({ id: "fp-ddd444", root, state: path.join(temporary, "state"), watch: false, token: TOKEN, logger: { warn() {}, info() {} } });
    await runtime.ready;
    server = http.createServer((request, response) => runtime.handle(request, response, (error) => { response.statusCode = 500; response.end(String(error?.stack ?? error)); }));
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const origin = `http://127.0.0.1:${server.address().port}`;
    const send = (body, { token = TOKEN, from = origin } = {}) => new Promise((resolve, reject) => {
      const request = http.request({ host: "127.0.0.1", port: server.address().port, path: "/__gallery/folder/web-edit", method: "POST", headers: { Host: new URL(origin).host, Origin: from, "Content-Type": "application/json", "X-Gallery-Token": token } }, (response) => {
        const chunks = [];
        response.on("data", (chunk) => chunks.push(chunk));
        response.on("end", () => {
          let parsed = null;
          try {
            parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
          } catch {}
          resolve({ status: response.statusCode, body: parsed });
        });
      });
      request.on("error", reject);
      request.end(JSON.stringify(body));
    });
    const slug = runtime.store().list().find((doc) => doc.path === "plans.html")?.id;
    assert.ok(slug);
    const file = path.join(root, "plans.html");
    // The host page: the version it was served at (its notes' config), which the target is asked of.
    const host = await new Promise((resolve) => http.get(`${origin}/generated/${slug}.html`, (response) => {
      const chunks = [];
      response.on("data", (chunk) => chunks.push(chunk));
      response.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    }));
    const config = JSON.parse(/id="gallery-web">([^<]*)</.exec(host)[1]);
    const shownVersion = config.notes.version;
    const model = frameWords(live(PAGE));
    const [start, end] = placeOf(model, "基础版");
    const anchor = anchorAt(model, start, end);
    // Gallery's origin and the token alone; a body of its shape.
    assert.equal((await send({ slug, action: "target", shown: shownVersion, anchor }, { token: "x" })).status, 403, "the token");
    assert.equal((await send({ slug, action: "target", shown: shownVersion, anchor }, { from: "null" })).status, 403, "a frame's origin: never");
    assert.equal((await send({ slug, action: "target", shown: shownVersion })).status, 400, "no anchor");
    const target = await send({ slug, action: "target", shown: shownVersion, anchor });
    assert.equal(target.status, 200);
    assert.equal(target.body.target.editable, true);
    assert.equal(target.body.target.words, "基础版");
    assert.equal(target.body.version.source, shownVersion, "of the version the page shows");
    assert.deepEqual((await send({ slug, action: "target", shown: "h:0000000000000000", anchor })).body.target, { editable: false, reason: "changed" }, "the page shows another version: changed");
    assert.equal((await send({ slug, action: "target", shown: shownVersion, anchor: { ...anchor, quote: "字".repeat(2500) } })).body.target.reason, "long");
    // The write: one text operation alone, no session.
    // Request ids of this run's own (the data folder keeps a request's answer: one of another run is another's).
    const run = Date.now().toString(36);
    const operation = { op: "text", ordinal: target.body.target.ordinal, before: "基础版", after: "入门版" };
    assert.equal((await send({ slug, action: "write", version: target.body.version, request: `req-${run}-001`, edits: [operation, operation] })).body.reason, "operation", "one operation");
    assert.equal((await send({ slug, action: "write", version: target.body.version, request: `req-${run}-002`, edits: [{ op: "attribute", kind: "script", ordinal: 0, before: "a", after: "b" }] })).body.reason, "operation", "only text, paragraph, image, link or title");
    assert.equal((await send({ slug, action: "write", version: target.body.version, request: `req-${run}-003`, edits: [operation] }, { from: "null" })).status, 403, "never a frame's");
    assert.equal(await fs.readFile(file, "utf8"), PAGE, "nothing written by any of them");
    const wrote = await send({ slug, action: "write", version: target.body.version, request: `req-${run}-004`, edits: [operation] });
    assert.equal(wrote.body.wrote, true, JSON.stringify(wrote.body));
    const now = await fs.readFile(file, "utf8");
    assert.equal(now, PAGE.replace("<h2>基础版</h2>", "<h2>入门版</h2>"), "those words alone changed");
    assert.match(wrote.body.sse, /^[0-9a-f]{16}-\d+-[tr]$/, "the stream's version of the bytes written");
    // Written again of the version before: a conflict, nothing written.
    const stale = await send({ slug, action: "write", version: target.body.version, request: `req-${run}-005`, edits: [{ ...operation, before: "入门版", after: "x" }] });
    assert.equal(stale.body.wrote, false);
    assert.equal(await fs.readFile(file, "utf8"), now);
    // 撤销: written back the same way, of the version the write answered.
    const undone = await send({ slug, action: "write", version: wrote.body.version, request: `req-${run}-006`, edits: [{ ...operation, before: "入门版", after: "基础版" }] });
    assert.equal(undone.body.wrote, true);
    assert.equal(await fs.readFile(file, "utf8"), PAGE, "the file as it was");
    assert.notEqual(undone.body.sse, wrote.body.sse);
    // New words with an & and a < (W3's review #1): written escaped (&amp;, &lt;), and 撤销 of them written back (the references
    // Gallery wrote, wholly covered, written over), never refused as a reference the file's.
    let version = undone.body.version;
    for (const [index, words] of ["研发 & 测试部", "研发部<北京>", "A &amp; B < C"].entries()) {
      const put = await send({ slug, action: "write", version, request: `req-${run}-1${index}0`, edits: [{ ...operation, before: "基础版", after: words }] });
      assert.equal(put.body.wrote, true, `${words}: written ${JSON.stringify(put.body)}`);
      assert.equal(await fs.readFile(file, "utf8"), PAGE.replace("<h2>基础版</h2>", `<h2>${words.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</h2>`), `${words}: escaped`);
      const back = await send({ slug, action: "write", version: put.body.version, request: `req-${run}-1${index}1`, edits: [{ ...operation, before: words, after: "基础版" }] });
      assert.equal(back.body.wrote, true, `${words}: 撤销 written ${JSON.stringify(back.body)}`);
      assert.equal(await fs.readFile(file, "utf8"), PAGE, `${words}: 撤销, the file as it was`);
      version = back.body.version;
    }
    // W4b: a paragraph's target (the frame's word of it) and its write, one character of it; the operation's shape held.
    const [from, to] = placeOf(model, "适合团队，预算五万元。");
    const paragraphAnchor = anchorAt(model, from, to);
    const told = await send({ slug, action: "target", shown: shownVersion, anchor: { ...paragraphAnchor, run: undefined }, run: paragraphAnchor.run });
    assert.deepEqual([told.body.target.card, told.body.target.range], ["paragraph", [0, 11]], JSON.stringify(told.body));
    assert.equal((await send({ slug, action: "target", shown: shownVersion, anchor: { ...paragraphAnchor, run: undefined } })).body.target.reason, "reshaped", "no run: reshaped");
    assert.equal((await send({ slug, action: "target", shown: shownVersion, anchor: { ...paragraphAnchor, run: undefined }, run: { ...paragraphAnchor.run, marks: ["x"] } })).body.target.reason, "reshaped", "a run of no shape: none");
    const fresh = await send({ slug, action: "target", shown: shownVersion, anchor: { ...paragraphAnchor, run: undefined }, run: paragraphAnchor.run });
    const target2 = fresh.body.target;
    const paragraphOp = { op: "paragraph", ordinal: target2.paragraph.ordinal, signature: target2.paragraph.signature, before: target2.paragraph.texts.map((each) => each.words), after: ["适合团队，预算", "六万", "元。"] };
    for (const [index, bad] of [{ ...paragraphOp, after: ["六万"] }, { ...paragraphOp, signature: 7 }, { ...paragraphOp, before: "适合团队" }, { ...paragraphOp, after: [1, 2, 3] }, { ...paragraphOp, ordinal: -1 }, { ...paragraphOp, before: Array(RUN_TEXTS_MOST + 1).fill("x"), after: Array(RUN_TEXTS_MOST + 1).fill("y") }].entries()) {
      const answer = await send({ slug, action: "write", version, request: `req-${run}-2${index}0`, edits: [bad] });
      assert.equal(answer.body.reason, "operation", `malformed paragraph ${index}: ${JSON.stringify(answer.body)}`);
    }
    assert.equal((await send({ slug, action: "write", version, request: `req-${run}-300`, edits: [paragraphOp, paragraphOp] })).body.reason, "operation", "one paragraph operation alone");
    const otherShape = await send({ slug, action: "write", version, request: `req-${run}-301`, edits: [{ ...paragraphOp, signature: "#<b>#</b>#" }] });
    assert.ok(otherShape.body.wrote !== true, `another signature: not written ${JSON.stringify(otherShape.body)}`);
    assert.equal(await fs.readFile(file, "utf8"), PAGE, "nothing written by any of them");
    const paragraphWrote = await send({ slug, action: "write", version, request: `req-${run}-302`, edits: [paragraphOp] });
    assert.equal(paragraphWrote.body.wrote, true, JSON.stringify(paragraphWrote.body));
    assert.equal(await fs.readFile(file, "utf8"), PAGE.replace("预算<strong>五万</strong>元", "预算<strong>六万</strong>元"), "one character of it, its <strong> kept");
    const paragraphBack = await send({ slug, action: "write", version: paragraphWrote.body.version, request: `req-${run}-303`, edits: [{ ...paragraphOp, before: paragraphOp.after, after: paragraphOp.before }] });
    assert.equal(paragraphBack.body.wrote, true, JSON.stringify(paragraphBack.body));
    assert.equal(await fs.readFile(file, "utf8"), PAGE, "撤销: the file as it was");
    // hi-put: a paragraph's write that drops its emptied bold (`drop`, put.mjs). Of no shape (not a list, not whole numbers, out of
    // order, twice, past the bounds): 400, nothing written; from the content source's origin (a port of its own), a frame's, no
    // token: 403.
    const dropOp = { ...paragraphOp, after: ["适合团队，预算", "", "元。"], drop: [0] };
    let dropVersion = paragraphBack.body.version;
    const malformed = ["0", 0, {}, null, ["0"], [0.5], [-1], [1, 0], [0, 0], [RUN_NODES_MOST], Array.from({ length: RUN_NODES_MOST + 1 }, (_, index) => index)];
    for (const [index, drop] of malformed.entries()) {
      const answer = await send({ slug, action: "write", version: dropVersion, request: `req-${run}-4${String(index).padStart(2, "0")}`, edits: [{ ...dropOp, drop }] });
      assert.deepEqual([answer.status, answer.body.reason], [400, "operation"], `drop of no shape ${index}: ${JSON.stringify(answer.body)}`);
    }
    for (const [index, [options, why]] of [[{ from: "http://127.0.0.1:1" }, "the content source's origin"], [{ from: "null" }, "a frame's"], [{ token: "" }, "no token"], [{ token: "x" }, "another token"]].entries()) {
      assert.equal((await send({ slug, action: "write", version: dropVersion, request: `req-${run}-45${index}`, edits: [dropOp] }, options)).status, 403, why);
    }
    // Words still in it, past its elements: refused (`structure`), nothing written.
    for (const [index, bad] of [{ ...dropOp, after: ["适合团队，预算", "五", "元。"] }, { ...dropOp, drop: [1] }].entries()) {
      const answer = await send({ slug, action: "write", version: dropVersion, request: `req-${run}-46${index}`, edits: [bad] });
      assert.ok(answer.body.wrote !== true && JSON.stringify(answer.body).includes("structure"), `refused: ${JSON.stringify(answer.body)}`);
    }
    assert.equal(await fs.readFile(file, "utf8"), PAGE, "nothing written by any of them");
    const droppedWrote = await send({ slug, action: "write", version: dropVersion, request: `req-${run}-470`, edits: [dropOp] });
    assert.equal(droppedWrote.body.wrote, true, JSON.stringify(droppedWrote.body));
    const droppedPage = PAGE.replace("预算<strong>五万</strong>元", "预算元");
    assert.equal(await fs.readFile(file, "utf8"), droppedPage, "its bold's bytes alone gone");
    dropVersion = droppedWrote.body.version;
    // Read again: one text of the words side by side (runWritten's `joined`), its target the paragraph's words.
    const droppedModel = frameWords(live(droppedPage));
    const again = await send({ slug, action: "target", shown: dropVersion.source, anchor: anchorAt(droppedModel, ...placeOf(droppedModel, "预算元")) });
    assert.deepEqual([again.body.target.editable, again.body.target.words], [true, "适合团队，预算元。"], JSON.stringify(again.body));

    // hi-title: the title query and the title's write (「···」 › 修改网页标题). Asked of the version the page shows (else
    // "changed"), Gallery's origin and the token alone (the content source's origin, a frame's: 403); the write of op "title"
    // with the query's words as its `before`, the file's <title> alone changed.
    await fs.writeFile(file, droppedPage.replace("<title>套餐对比</title>", "<title>\n  套餐\n   对比 &amp; 价格  </title>"));
    let titled = null;
    for (let wait = 0; wait < 100 && !(titled?.body?.target?.editable); wait++) {
      const probe = await send({ slug, action: "target", target: "title", shown: "h:0" });
      const source = probe.body?.version?.source;
      titled = source ? await send({ slug, action: "target", target: "title", shown: source }) : probe;
      if (!titled.body?.target?.editable) await new Promise((resolve) => setTimeout(resolve, 50));
    }
    assert.equal(titled.status, 200, JSON.stringify(titled.body));
    assert.deepEqual(titled.body.target, { kind: "title", editable: true, value: "\n  套餐\n   对比 & 价格  ", fixed: [] }, JSON.stringify(titled.body));
    assert.equal((await send({ slug, action: "target", target: "title", shown: "h:0000000000000000" })).body.target.reason, "changed", "another version: changed");
    assert.equal((await send({ slug, action: "target", target: "title" })).status, 400, "no version shown");
    for (const [options, why] of [[{ from: "http://127.0.0.1:1" }, "the content source's origin"], [{ from: "null" }, "a frame's"], [{ token: "x" }, "another token"]]) {
      assert.equal((await send({ slug, action: "target", target: "title", shown: titled.body.version.source }, options)).status, 403, `the query: ${why}`);
      assert.equal((await send({ slug, action: "write", version: titled.body.version, request: `req-${run}-50${why.length}`, edits: [{ op: "title", before: titled.body.target.value, after: "x" }] }, options)).status, 403, `the write: ${why}`);
    }
    const beforeTitle = await fs.readFile(file, "utf8");
    // Its folded words as `before`: refused (the file's words are another's), nothing written.
    const folded = await send({ slug, action: "write", version: titled.body.version, request: `req-${run}-510`, edits: [{ op: "title", before: "套餐 对比 & 价格", after: "x" }] });
    assert.ok(folded.body.wrote !== true && JSON.stringify(folded.body).includes("before"), JSON.stringify(folded.body));
    assert.equal(await fs.readFile(file, "utf8"), beforeTitle);
    // The query's words, one word changed where it is: the <title>'s bytes alone, its line breaks and spaces kept.
    const retitled = await send({ slug, action: "write", version: titled.body.version, request: `req-${run}-511`, edits: [{ op: "title", before: titled.body.target.value, after: "\n  套餐\n   比较 & 价格  " }] });
    assert.equal(retitled.body.wrote, true, JSON.stringify(retitled.body));
    assert.equal(await fs.readFile(file, "utf8"), beforeTitle.replace("对比 &amp; 价格", "比较 &amp; 价格"), "the <title>'s bytes alone");
    assert.match(retitled.body.sse, /^[0-9a-f]{16}-\d+-[tr]$/);
    // Over a reference other than an &'s (&nbsp;, &copy;): refused (entity), nothing written; beside it, written.
    const nbspPage = beforeTitle.replace(/<title>[^]*?<\/title>/, "<title>报告&nbsp;&copy; 2026</title>");
    await fs.writeFile(file, nbspPage);
    let nbsp = null;
    for (let wait = 0; wait < 100 && nbsp?.body?.target?.value !== "报告\u00a0© 2026"; wait++) {
      const probe = await send({ slug, action: "target", target: "title", shown: "h:0" });
      nbsp = await send({ slug, action: "target", target: "title", shown: probe.body?.version?.source ?? "" });
      if (nbsp.body?.target?.value !== "报告\u00a0© 2026") await new Promise((resolve) => setTimeout(resolve, 50));
    }
    assert.equal(nbsp.body.target.value, "报告\u00a0© 2026", JSON.stringify(nbsp.body));
    const over = await send({ slug, action: "write", version: nbsp.body.version, request: `req-${run}-520`, edits: [{ op: "title", before: "报告\u00a0© 2026", after: "报告 (c) 2026" }] });
    assert.ok(over.body.wrote !== true && JSON.stringify(over.body).includes("entity"), JSON.stringify(over.body));
    assert.equal(await fs.readFile(file, "utf8"), nbspPage, "nothing written");
    const beside = await send({ slug, action: "write", version: nbsp.body.version, request: `req-${run}-521`, edits: [{ op: "title", before: "报告\u00a0© 2026", after: "报告\u00a0© 2027" }] });
    assert.equal(beside.body.wrote, true, JSON.stringify(beside.body));
    assert.equal(await fs.readFile(file, "utf8"), nbspPage.replace("&copy; 2026", "&copy; 2027"), "beside them: written, the references kept");
    // No <title>: the query says so, the write is refused (notitle).
    const bare = nbspPage.replace(/<title>[^]*?<\/title>/, "");
    await fs.writeFile(file, bare);
    let none = null;
    for (let wait = 0; wait < 100 && none?.body?.target?.reason !== "notitle"; wait++) {
      const probe = await send({ slug, action: "target", target: "title", shown: "h:0" });
      none = await send({ slug, action: "target", target: "title", shown: probe.body?.version?.source ?? "" });
      if (none.body?.target?.reason !== "notitle") await new Promise((resolve) => setTimeout(resolve, 50));
    }
    assert.deepEqual(none.body.target, { kind: "title", editable: false, reason: "notitle" }, JSON.stringify(none.body));
    const untitled = await send({ slug, action: "write", version: none.body.version, request: `req-${run}-530`, edits: [{ op: "title", before: "", after: "x" }] });
    assert.ok(untitled.body.wrote !== true && JSON.stringify(untitled.body).includes("notitle"), JSON.stringify(untitled.body));
    assert.equal(await fs.readFile(file, "utf8"), bare);
    // A page in .git (shown, never written: A3's readOnlyOf "vcs"; hi-title's review): its host page has no token to edit with and
    // says why, the title query and the words' target say readonly (no 修改网页标题), a write refused at the mount all the same.
    const vcsPage = PAGE.replace("<title>套餐对比</title>", "<title>仓库里的</title>");
    await fs.mkdir(path.join(root, ".git"), { recursive: true });
    await fs.writeFile(path.join(root, ".git", "vcs.html"), vcsPage);
    const locate = await new Promise((resolve, reject) => {
      const request = http.request({ host: "127.0.0.1", port: server.address().port, path: "/__gallery/folder/locate", method: "POST", headers: { Host: new URL(origin).host, Origin: origin, "Content-Type": "application/json", "X-Gallery-Token": TOKEN } }, (response) => {
        const chunks = [];
        response.on("data", (chunk) => chunks.push(chunk));
        response.on("end", () => resolve(JSON.parse(Buffer.concat(chunks).toString("utf8") || "null")));
      });
      request.on("error", reject);
      request.end(JSON.stringify({ path: ".git/vcs.html" }));
    });
    const vcs = locate?.doc?.id;
    assert.ok(vcs && locate.doc.unlisted === "vcs", JSON.stringify(locate));
    const vcsHost = await new Promise((resolve) => http.get(`${origin}/generated/${vcs}.html`, (response) => {
      const chunks = [];
      response.on("data", (chunk) => chunks.push(chunk));
      response.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    }));
    const vcsConfig = JSON.parse(/id="gallery-web">([^<]*)</.exec(vcsHost)?.[1] ?? "{}");
    assert.deepEqual([vcsConfig.edit, vcsConfig.held, typeof vcsConfig.notes?.token], [null, "vcs", "string"], "no token to edit with, why said, its notes kept");
    const vcsAsked = await send({ slug: vcs, action: "target", target: "title", shown: vcsConfig.notes.version });
    assert.deepEqual(vcsAsked.body?.target, { kind: "title", editable: false, reason: "readonly" }, JSON.stringify(vcsAsked.body));
    const vcsWords = await send({ slug: vcs, action: "target", shown: vcsConfig.notes.version, anchor: { quote: "基础版" } });
    assert.deepEqual([vcsWords.body?.target?.editable, vcsWords.body?.target?.reason], [false, "readonly"], JSON.stringify(vcsWords.body));
    const vcsWrite = await send({ slug: vcs, action: "write", version: vcsAsked.body.version, request: `req-${run}-540`, edits: [{ op: "title", before: "仓库里的", after: "x" }] });
    assert.ok(vcsWrite.body?.wrote !== true, JSON.stringify(vcsWrite.body));
    assert.equal(await fs.readFile(path.join(root, ".git", "vcs.html"), "utf8"), vcsPage, "nothing written");

    // 改链接 (hi-pick, the plan's 7.5): a link's element target (its ordinal among the file's links, the file's address) and its
    // address written by the live write; the address rules (a relative one held to the folder); none but Gallery's own origin.
    const linksSlug = runtime.store().list().find((doc) => doc.path === "links.html")?.id;
    const linksFile = path.join(root, "links.html");
    const linksHost = await new Promise((resolve) => http.get(`${origin}/generated/${linksSlug}.html`, (response) => {
      const chunks = [];
      response.on("data", (chunk) => chunks.push(chunk));
      response.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    }));
    let linksShown = JSON.parse(/id="gallery-web">([^<]*)</.exec(linksHost)[1]).notes.version;
    const linksPage = new JSDOM(LINKS, { runScripts: "dangerously" }).window.document; // its script run, as the preview runs it
    const borrow = linkAnchor(linksPage.querySelector("a.go"));
    const asked = await send({ slug: linksSlug, action: "target", shown: linksShown, anchor: borrow });
    assert.deepEqual([asked.status, asked.body.target], [200, { editable: true, kind: "link", ordinal: 0, value: "borrow.html" }], JSON.stringify(asked.body));
    const scripted = await send({ slug: linksSlug, action: "target", shown: linksShown, anchor: linkAnchor(linksPage.querySelector("#holder a")) });
    assert.deepEqual(scripted.body.target, { editable: false, reason: "dynamic" }, "a script's link: refused");
    assert.equal((await send({ slug: linksSlug, action: "target", shown: linksShown, anchor: borrow }, { from: "http://127.0.0.1:1" })).status, 403, "the content source's origin: a link's target");
    assert.equal((await send({ slug: linksSlug, action: "target", shown: linksShown, anchor: borrow }, { token: "" })).status, 403, "no token: a link's target");
    const linkOp = (after) => ({ op: "attribute", kind: "link", ordinal: 0, before: "borrow.html", after });
    let linkVersion = asked.body.version;
    for (const [index, [options, why]] of [[{ from: "http://127.0.0.1:1" }, "the content source's origin"], [{ token: "" }, "no token"]].entries()) {
      assert.equal((await send({ slug: linksSlug, action: "write", version: linkVersion, request: `req-${run}-60${index}`, edits: [linkOp("x.html")] }, options)).status, 403, `a link's write: ${why}`);
    }
    // Addresses the file does not take from here: refused, with the reason, nothing written.
    for (const [index, [after, reason]] of [["javascript:alert(1)", "scheme"], ["data:text/html,x", "scheme"], ["../outside.html", "outside"], ["/root.html", "outside"], ["C:/x.html", "scheme"], ["", "address"]].entries()) {
      const answer = await send({ slug: linksSlug, action: "write", version: linkVersion, request: `req-${run}-61${index}`, edits: [linkOp(after)] });
      assert.deepEqual([answer.status, answer.body?.wrote, answer.body?.refused?.[0]?.reason], [409, undefined, reason], `${after}: ${JSON.stringify(answer.body)}`);
    }
    assert.equal(await fs.readFile(linksFile, "utf8"), LINKS, "nothing written by any of them");
    // A relative address, https:, a place on the page: the href's value alone written each time.
    let before = "borrow.html";
    let expected = LINKS;
    for (const [index, after] of ["borrow-2026.html", "https://example.com/report?a=1&b=2", "#plan", "sub/../borrow.html"].entries()) {
      const answer = await send({ slug: linksSlug, action: "write", version: linkVersion, request: `req-${run}-62${index}`, edits: [{ ...linkOp(after), before }] });
      assert.equal(answer.body?.wrote, true, `${after}: ${JSON.stringify(answer.body)}`);
      expected = expected.replace(`href="${before.replaceAll("&", "&amp;")}"`, `href="${after.replaceAll("&", "&amp;")}"`);
      assert.equal(await fs.readFile(linksFile, "utf8"), expected, `${after}: the href's value alone`);
      linkVersion = answer.body.version;
      before = after;
    }
    // The live write takes a text, a paragraph, a picture's or a link's address; an attribute of another kind, none.
    const other = await send({ slug: linksSlug, action: "write", version: linkVersion, request: `req-${run}-630`, edits: [{ op: "attribute", kind: "frame", ordinal: 0, before, after: "x.html" }] });
    assert.deepEqual([other.status, other.body?.reason], [400, "operation"], "an attribute of another kind");
  }
  console.log("web-target: ok");
} finally {
  stopPool();
  if (server) {
    await new Promise((resolve) => server.close(resolve));
    server.closeAllConnections?.();
  }
  await runtime?.close();
  await fs.rm(temporary, { recursive: true, force: true });
}
