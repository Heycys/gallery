import fs from "node:fs/promises";
import path from "node:path";
import { PICK_FILE } from "../../fixtures/web-inplace/index.mjs";
import { HOST_UI, sampleFrames } from "../shift-meter.mjs";
import { cardTyping, expectedErrors, frameBox, layerOf, lightIfAsked, makeSite, notesOnDisk, openSite, png, pressTool, webFrames, write } from "./folder-web.mjs";

// 批注 in a plain page's live preview (W5 of the plain-page annotate and edit work, hi-pick since the user's 2026-12-18: the top
// bar's 选取 named 批注, no pill; docs/folders.md "An element or an area picked"; src/server/web-pick-frame.mjs,
// src/editor/page/web-notes.mjs). folderWebPick, on the sample page (its plans drawn as cards): 批注 on in the top bar; the
// pointer over the second card (its own padding): a thin line round the whole card, 卡片 · section at its top left; over its
// words none (the pointer an I-beam there); a press on the price's paragraph beside its words: picked, its card at once, ↑ the
// whole card (the card following it); a note typed: kept as an element's (its kind, its selector, its line in the file, the
// script's price said), drawn as a line round the card, its numbered bubble at the frame's right edge; a link pressed while it
// is on is never followed and picks nothing; an area dragged in the card: dashed as it is drawn, its card once let go, noted:
// dashed, a second bubble, and as the window narrows it follows the card; 复制批注 says the card, its selector, its line and that
// the price is the script's; Esc, a step at a time, ends it and a link pressed is followed again. Then a heading's words edited
// where they stand (a double-click, the caret in it, Enter: written) and the picture double-clicked: the file picker at once,
// the picture put in assets/ beside the page, its src alone written, put in place (the page not loaded again). folderWebPickGuard:
// the page's own script saying pick, hover and area messages of its own (out of their bounds: dropped; an attribute too long:
// cut; while 批注 is off: nothing), and hearing no press of the reader's while 批注 is on (its pointer, mouse and click
// listeners on its window and document), all of them again once it is off. With GALLERY_MF4_SHOTS=<folder> folderWebPick takes
// its pictures (w5-*-light.png, w5-*-dark.png). W5's review: folderWebPickTwins (a picture picked by what it is, not by its path
// after a script's clone), folderWebPickFrames (an <iframe> while it picks: its page hears nothing, the frame picked),
// folderWebPickWide (an area over the body's blocks). The marks, bubbles and 批注's boxes are the frame's own (a layer in a
// closed shadow root of the page: folder-web.mjs's layerOf reads it through the DevTools protocol).

const PAGE = (script = "") => `<!doctype html><html lang="zh"><head><meta charset="utf-8"><title>套餐对比</title>
<style>body { font: 16px/1.6 system-ui, sans-serif; margin: 24px 32px; } .plan { border: 1px solid #d6d6d6; border-radius: 10px; padding: 12px 18px; margin: 16px 0; } .price { font-size: 20px; }</style></head><body>
<h1>套餐对比</h1>
<section class="plan"><h2>基础版</h2><p class="price">¥99/月</p>
  <p>适合个人，<strong>五万</strong>字以内。</p><a href="#basic">查看详情</a></section>
<section class="plan"><h2>专业版</h2><p class="price" id="pro-price"></p>
  <p>适合团队，预算<strong>五万</strong>元。</p><a href="#pro">查看详情</a></section>
<p><img src="plan.png" alt="套餐图" width="160" height="80"></p>
<script>window.heardPresses = [];
for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "click"]) {
  addEventListener(type, () => heardPresses.push(type), true);
  document.addEventListener(type, () => heardPresses.push("document:" + type));
}
window.forge = (message) => parent.postMessage({ gallery: "web-frame", ...message }, "*");
document.getElementById("pro-price").textContent = "¥" + 299 + "/月";${script} document.body.dataset.ready = "1";</script>
</body></html>
`;
const SHOTS = process.env.GALLERY_MF4_SHOTS ?? "";
// A picture of the window, light and dark (GALLERY_MF4_SHOTS): `name`-light.png, `name`-dark.png.
async function shotBoth(t, name) {
  if (!SHOTS) return;
  await fs.mkdir(SHOTS, { recursive: true });
  for (const scheme of ["light", "dark"]) {
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }]);
    await t.sleep(450);
    await t.page.screenshot({ path: path.join(SHOTS, `${name}-${scheme}.png`) });
  }
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  await t.sleep(200);
}
// The `index`-th element `selector` finds in the page: its box in the frame's view.
const boxIn = (inner, selector, index = 0) => inner.evaluate(({ selector, index }) => {
  const box = document.querySelectorAll(selector)[index].getBoundingClientRect();
  return { x: box.left, y: box.top, w: box.width, h: box.height };
}, { selector, index });
// What the frame's layer draws with each of `classes` (dot-separated, `!name` for one it has not: "note.!area"), shown: its box in
// the host page's coordinates and its words (a box's label with it); null when it draws none.
async function drawn(t, frames, classes) {
  const names = classes.split(".");
  const one = (await layerOf(t, frames)).find((each) => each.opacity > 0 && names.every((name) => (name.startsWith("!") ? !each.classes.includes(name.slice(1)) : each.classes.includes(name))));
  if (!one) return null;
  const at = await frameBox(frames.host);
  return { x: one.x + at.x, y: one.y + at.y, w: one.w, h: one.h, words: one.words, area: one.classes.includes("area") };
}
// The notes' bubbles the frame draws: their numbers, top to bottom.
const numbersOf = async (t, frames) => (await layerOf(t, frames)).filter((one) => one.classes.includes("bubble") && one.opacity > 0).sort((a, b) => a.y - b.y).map((one) => Number(one.words));
const near = (a, b, by = 3) => Boolean(a && b) && Math.abs(a.x - b.x) <= by && Math.abs(a.y - b.y) <= by && Math.abs(a.w - b.w) <= by && Math.abs(a.h - b.h) <= by;
const toolNow = (t, id) => t.page.evaluate((id) => {
  const button = document.querySelector(`.topbar .tb-data [data-tool="${id}"]`);
  return button ? { on: button.classList.contains("on"), label: button.getAttribute("aria-label") } : null;
}, id);
// Whether the host page shows a note's card.
const cardOpen = (host) => host.evaluate(() => {
  const node = document.querySelector(".web-note-float .ge-note-card");
  return Boolean(node && !node.hidden && node.isConnected);
});
// 复制批注's words, caught from the clipboard's write.
const catchCopies = (t) => t.page.evaluate(() => {
  window.__copied = "";
  navigator.clipboard.write = async (items) => { window.__copied = await (await items[0].getType("text/plain")).text(); };
  navigator.clipboard.writeText = async (text) => { window.__copied = text; };
});
// A note typed into the card a pick opened at once (hi-pick 80), Esc: kept on the server.
async function noteOnPick(t, waitFor, frames, words) {
  if (!(await waitFor(t, () => cardTyping(frames.host), 3000))) return false;
  await t.page.keyboard.type(words);
  await t.press("Escape");
  return waitFor(t, async () => (await notesOnDisk(t, frames.doc)).some((item) => item.text === words), 6000);
}
// The frame given the keys (its window focused from the host page), as 批注 leaves them.
const keysToFrame = (host) => host.evaluate(() => document.querySelector("iframe.web-frame").focus());
// Esc in the page until 批注 is off (the plan's 3.5, the pill's step gone since hi-pick: a card, the pick, then 批注, one step
// each): how many it took, or 0 when four did not.
async function escUntilOff(t, waitFor, frames) {
  for (let presses = 1; presses <= 4; presses++) {
    await keysToFrame(frames.host);
    await t.press("Escape");
    if (await waitFor(t, async () => (await toolNow(t, "pick"))?.on === false, 600)) return presses;
  }
  return 0;
}
// A picture of the frame double-clicked at its middle with the file picker caught: the picker, or null when none came.
async function pictureChooser(t, frames, selector) {
  const box = await boxIn(frames.inner, selector);
  const frameAt = await (await frames.inner.frameElement()).boundingBox();
  const at = { x: frameAt.x + box.x + box.w / 2, y: frameAt.y + box.y + box.h / 2 };
  const [chooser] = await Promise.all([t.page.waitForFileChooser({ timeout: 5000 }), t.page.mouse.click(at.x, at.y, { count: 2 })]).catch(() => [null]);
  return chooser;
}

export async function folderWebPick(t, helpers) {
  const { waitFor } = helpers;
  await lightIfAsked(t);
  const site = await makeSite(t, "picked");
  const file = path.join(site.root, "report.html");
  await write(file, PAGE());
  await write(path.join(site.root, "plan.png"), png(160, 80, [200, 200, 196]));
  const picked = path.join(t.root, "picked", "新图.png");
  await write(picked, png(160, 80, [64, 132, 214]));
  const doc = await openSite(t, helpers, site);
  let frames = await webFrames(t, waitFor, site, doc);
  t.check(Boolean(frames), "opened");
  if (!frames) return;
  frames.doc = doc;
  const outer = async () => (await frames.inner.frameElement()).boundingBox();
  const at = await frameBox(frames.host);
  const inHost = (box) => ({ x: at.x + box.x, y: at.y + box.y, w: box.w, h: box.h });
  const tool = await toolNow(t, "pick");
  t.check(tool?.on === false && /批注/.test(tool.label ?? ""), "批注 in the top bar, off", JSON.stringify(tool));
  await pressTool(t, "pick");
  t.check(await waitFor(t, async () => (await toolNow(t, "pick"))?.on === true, 3000), "批注 on", JSON.stringify(await toolNow(t, "pick")));
  // The pointer over the second card (its own padding): a thin line round the whole card, its kind at its top left.
  let frameAt = await outer();
  let card = await boxIn(frames.inner, "section.plan", 1);
  await t.page.mouse.move(frameAt.x + card.x + 6, frameAt.y + card.y + card.h / 2);
  t.check(await waitFor(t, async () => near(await drawn(t, frames, "hover"), inHost(card)), 3000), "hover: a line round the whole card", JSON.stringify({ hover: await drawn(t, frames, "hover"), card: inHost(card) }));
  t.check((await drawn(t, frames, "hover"))?.words === "卡片 · section", "卡片 · section at its top left", JSON.stringify(await drawn(t, frames, "hover")));
  await shotBoth(t, "w5-1-hover");
  // Over its words: no box (hi-pick 80: the pointer an I-beam, a drag there selects them).
  const words = await boxIn(frames.inner, "section.plan p", 3);
  await t.page.mouse.move(frameAt.x + words.x + 12, frameAt.y + words.y + words.h / 2, { steps: 3 });
  t.check(await waitFor(t, async () => !(await drawn(t, frames, "hover")), 2000), "over its words: no box", JSON.stringify(await drawn(t, frames, "hover")));
  // A press on the price's paragraph beside its words: picked, its card at once; ↑ (nothing typed yet): the whole card.
  const price = await boxIn(frames.inner, "#pro-price");
  await t.page.mouse.click(frameAt.x + price.x + price.w - 24, frameAt.y + price.y + price.h / 2);
  t.check(await waitFor(t, async () => near(await drawn(t, frames, "picked"), inHost(price)), 3000), "beside the price's words: its paragraph picked", JSON.stringify({ picked: await drawn(t, frames, "picked"), price: inHost(price) }));
  t.check(await waitFor(t, () => cardTyping(frames.host), 3000), "its card at once, the keys in it (no 批注 to press)");
  await t.press("ArrowUp");
  t.check(await waitFor(t, async () => near(await drawn(t, frames, "picked"), inHost(card)), 3000), "↑: the whole card", JSON.stringify({ picked: await drawn(t, frames, "picked"), card: inHost(card) }));
  t.check(await waitFor(t, () => cardTyping(frames.host), 3000), "its card with it");
  t.check(await noteOnPick(t, waitFor, frames, "价格写清楚是不是含税"), "a note on the card, kept");
  await waitFor(t, async () => (await notesOnDisk(t, doc)).find((item) => item.text === "价格写清楚是不是含税")?.anchor?.source?.line > 0, 5000);
  const element = (await notesOnDisk(t, doc)).find((item) => item.text === "价格写清楚是不是含税");
  const anchor = element?.anchor ?? {};
  t.check(anchor.target === "element" && anchor.element?.kind === "card" && anchor.element?.tag === "section" && anchor.element?.selector === "section.plan:nth-of-type(2)", "kept as the card's: its kind, its selector", JSON.stringify(anchor));
  t.check(anchor.source?.line === 6 && JSON.stringify(anchor.scripted) === JSON.stringify(["¥299/月"]), "its line in the file, the price the script's", JSON.stringify(anchor));
  t.check((await toolNow(t, "pick"))?.on === true, "批注 still on");
  // Drawn: a line round the card, its bubble (1) at the frame's right edge.
  t.check(await waitFor(t, async () => near(await drawn(t, frames, "note.!area"), inHost(card)), 4000), "marked: a line round the card", JSON.stringify(await drawn(t, frames, "note.!area")));
  t.check(await waitFor(t, async () => JSON.stringify(await numbersOf(t, frames)) === "[1]", 4000), "its bubble: 1", JSON.stringify(await numbersOf(t, frames)));
  await t.page.mouse.move(frameAt.x + card.x + card.w - 8, frameAt.y + card.y + 8);
  await shotBoth(t, "w5-2-element-note");
  // A link pressed while it is on: never followed, nothing picked, no card.
  const link = await boxIn(frames.inner, "a", 1);
  await t.page.mouse.click(frameAt.x + link.x + 6, frameAt.y + link.y + link.h / 2);
  await t.sleep(400);
  t.check((await frames.inner.evaluate(() => location.hash)) === "", "a link pressed: never followed");
  t.check(!(await cardOpen(frames.host)), "nor a card");
  // An area dragged in the card: dashed as it is drawn; let go: picked, its card at once; noted, a second bubble.
  card = await boxIn(frames.inner, "section.plan", 1);
  const from = { x: frameAt.x + card.x + card.w * 0.5, y: frameAt.y + card.y + 10 };
  const to = { x: from.x + card.w * 0.3, y: from.y + card.h * 0.5 };
  await t.page.mouse.move(from.x, from.y);
  await t.page.mouse.down();
  await t.page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 4 });
  t.check(await waitFor(t, async () => Boolean(await drawn(t, frames, "drag")), 2000), "dashed while it is drawn");
  await t.page.mouse.move(to.x, to.y, { steps: 4 });
  await t.page.mouse.up();
  const dragged = { x: from.x - frameAt.x + at.x, y: from.y - frameAt.y + at.y, w: to.x - from.x, h: to.y - from.y };
  t.check(await waitFor(t, async () => {
    const picked = await drawn(t, frames, "picked");
    return picked?.area && near(picked, dragged, 3);
  }, 3000), "let go: the area picked", JSON.stringify({ picked: await drawn(t, frames, "picked"), dragged }));
  t.check(await noteOnPick(t, waitFor, frames, "这一块留白太多"), "its card at once: a note on the area, kept");
  const areaNote = (await notesOnDisk(t, doc)).find((item) => item.text === "这一块留白太多");
  const area = areaNote?.anchor?.area;
  t.check(areaNote?.anchor?.target === "area" && areaNote.anchor.element?.kind === "card" && Math.abs(area?.x - 0.5) < 0.02 && Math.abs(area?.w - 0.3) < 0.02 && Math.abs(area?.h - 0.5) < 0.03, "kept as a part of the card, by its parts", JSON.stringify(areaNote?.anchor));
  t.check(await waitFor(t, async () => near(await drawn(t, frames, "note.area"), dragged, 3), 4000), "marked: dashed", JSON.stringify(await drawn(t, frames, "note.area")));
  t.check(await waitFor(t, async () => JSON.stringify([...(await numbersOf(t, frames))].sort()) === "[1,2]", 4000), "two bubbles: 1, 2", JSON.stringify(await numbersOf(t, frames)));
  await t.page.mouse.move(frameAt.x + 4, frameAt.y + 4);
  await shotBoth(t, "w5-3-area-note");
  // The window narrower: the card narrower, the area in the same part of it.
  const viewport = t.page.viewport();
  await t.page.setViewport({ ...viewport, width: viewport.width - 260 });
  t.check(await waitFor(t, async () => (await boxIn(frames.inner, "section.plan", 1)).w < card.w - 100, 4000), "the card narrower");
  const narrow = await boxIn(frames.inner, "section.plan", 1);
  const followed = await waitFor(t, async () => {
    const mark = await drawn(t, frames, "note.area");
    const atNow = await frameBox(frames.host);
    if (!mark) return false;
    const x = (mark.x - (atNow.x + narrow.x)) / narrow.w;
    const w = mark.w / narrow.w;
    return Math.abs(x - area.x) < 0.02 && Math.abs(w - area.w) < 0.02;
  }, 4000);
  t.check(followed, "the area follows the card", JSON.stringify({ mark: await drawn(t, frames, "note.area"), card: narrow, area }));
  await t.page.setViewport(viewport);
  await t.sleep(300);
  // 复制批注: the card, its selector, its line, the price the script's.
  await catchCopies(t);
  await t.page.evaluate(() => { if (!document.querySelector(".annot-list")) document.querySelector(".annot-btn")?.click(); });
  await waitFor(t, () => t.page.evaluate(() => Boolean(document.querySelector(".annot-list"))), 4000);
  await t.page.evaluate(() => [...document.querySelectorAll(".annot-list .menu-item")].find((node) => node.textContent.includes("复制批注"))?.click());
  t.check(await waitFor(t, () => t.page.evaluate(() => window.__copied.includes("这一块留白太多")), 6000), "copied", await t.page.evaluate(() => window.__copied));
  const copied = await t.page.evaluate(() => window.__copied);
  t.check(/## \d\. 元素：卡片 `section\.plan:nth-of-type\(2\)`（页面上的路径 body › section\[2\]），源文件第 6 行/.test(copied), "the card: its selector, its path, its line", copied);
  t.check(copied.includes("其中「¥299/月」是页面脚本写的，源文件里没有"), "the price the script's", copied);
  t.check(/## \d\. 区域：卡片 `section\.plan:nth-of-type\(2\)`（页面上的路径 body › section\[2\]）里的一块（从左边 50%/.test(copied), "the area: where in the card", copied);
  await t.page.evaluate(() => { if (document.querySelector(".annot-list")) document.querySelector(".annot-btn")?.click(); });
  await t.sleep(300);
  // Esc in the page, one step each (a card, the pick, then 批注): off; a link pressed is followed again.
  if ((await toolNow(t, "pick"))?.on !== true) await pressTool(t, "pick");
  t.check(await waitFor(t, async () => (await toolNow(t, "pick"))?.on === true, 3000), "批注 on again");
  t.check(await escUntilOff(t, waitFor, frames) > 0, "Esc, a step at a time: 批注 off");
  t.check(!(await drawn(t, frames, "hover")) && !(await drawn(t, frames, "picked")), "nothing of it drawn");
  frameAt = await outer();
  const linkNow = await boxIn(frames.inner, "a", 1);
  await t.page.mouse.click(frameAt.x + linkNow.x + 6, frameAt.y + linkNow.y + linkNow.h / 2);
  t.check(await waitFor(t, () => frames.inner.evaluate(() => location.hash === "#pro").catch(() => false), 3000), "a link pressed: followed as ever");
  t.check((await fs.readFile(file, "utf8")) === PAGE(), "the page's file untouched");
  // A heading's words edited where they stand (hi-inplace): double-clicked, the caret in it, typed, Enter: written.
  frameAt = await outer();
  const heading = await boxIn(frames.inner, "h2", 1);
  await t.page.mouse.click(frameAt.x + heading.x + 8, frameAt.y + heading.y + heading.h / 2, { count: 2 });
  t.check(await waitFor(t, () => frames.inner.evaluate(() => document.activeElement?.localName === "h2" && document.activeElement.isContentEditable).catch(() => false), 4000), "a heading double-clicked: the caret in it");
  await t.page.keyboard.press("End");
  await t.page.keyboard.type("（团队）");
  await t.press("Enter");
  const retexted = PAGE().replace("<h2>专业版</h2>", "<h2>专业版（团队）</h2>");
  t.check(await waitFor(t, async () => (await fs.readFile(file, "utf8")) === retexted, 6000), "written: those words alone", await fs.readFile(file, "utf8"));
  // The picture double-clicked (hi-pick 80: 换图 is that): the file picker at once, the picture beside the page, its src alone
  // written, put in place (D34: the page not loaded again).
  await frames.inner.evaluate(() => { window.kept = "before 换图"; });
  const chooser = await pictureChooser(t, frames, "img");
  t.check(Boolean(chooser), "the picture double-clicked: the file picker");
  if (!chooser) return;
  await chooser.accept([picked]);
  let text = "";
  t.check(await waitFor(t, async () => /<img src="assets\/image-[0-9a-f]{12}\.png" alt="套餐图"/.test(text = await fs.readFile(file, "utf8")), 10000), "written: the picture's address", text);
  const names = (await fs.readdir(path.join(site.root, "assets")).catch(() => [])).sort();
  t.check(names.length === 1 && text === retexted.replace('src="plan.png"', `src="assets/${names[0]}"`), "its src alone, the picture beside the page", JSON.stringify(names));
  t.check(await waitFor(t, async () => (await frames.inner.evaluate(() => [document.querySelector("img")?.getAttribute("src") ?? "", window.kept]).catch(() => ["", null])).join("|") === `assets/${names[0]}|before 换图`, 6000), "the new picture in the page, never loaded again");
  expectedErrors(t, "folderWebPick");
}

export async function folderWebPickGuard(t, helpers) {
  const { waitFor } = helpers;
  const site = await makeSite(t, "pickguard");
  const file = path.join(site.root, "report.html");
  await write(file, PAGE());
  const doc = await openSite(t, helpers, site);
  const frames = await webFrames(t, waitFor, site, doc);
  t.check(Boolean(frames), "opened");
  if (!frames) return;
  frames.doc = doc;
  const outer = async () => (await frames.inner.frameElement()).boundingBox();
  const view = { w: 800, h: 600, sx: 0, sy: 0 };
  const sane = { type: "pick", id: 7, rect: [20, 40, 300, 120], view, quote: "专业版", prefix: "", suffix: "", hint: null, element: { tag: "section", kind: "card", selector: null, attrs: {} }, level: 0, levels: 1 };
  const nothingDrawn = async () => !(await drawn(t, frames, "picked")) && !(await drawn(t, frames, "hover")) && !(await cardOpen(frames.host));
  // 批注 off: the page's pick, hover and area are nothing.
  await frames.inner.evaluate((sane) => {
    forge(sane);
    forge({ type: "hover", rect: [0, 0, 100, 100], kind: "card", tag: "section" });
    forge({ ...sane, type: "area", done: true, area: { x: 0, y: 0, w: 0.5, h: 0.5 } });
    forge({ type: "picking", on: true });
  }, sane);
  await t.sleep(500);
  t.check(await nothingDrawn(), "批注 off: nothing of the page's taken");
  t.check((await toolNow(t, "pick"))?.on === false, "the page cannot turn it on");
  await pressTool(t, "pick");
  t.check(await waitFor(t, async () => (await toolNow(t, "pick"))?.on === true, 3000), "批注 on");
  // Out of their bounds: dropped (no card).
  await frames.inner.evaluate((sane) => {
    const long = "字".repeat(100000);
    forge({ ...sane, quote: long });
    forge({ ...sane, element: { ...sane.element, selector: "s".repeat(300) } });
    forge({ ...sane, element: { ...sane.element, selector: "a`b" } });
    forge({ ...sane, element: { ...sane.element, attrs: { title: long } } });
    forge({ ...sane, element: { ...sane.element, attrs: { onclick: "steal()" } } });
    forge({ ...sane, element: { ...sane.element, kind: "<img src=x onerror=alert(1)>" } });
    forge({ ...sane, levels: 999 });
    forge({ ...sane, id: -1 });
    forge({ ...sane, rect: [Number.NaN, 0, 10, 10] });
    forge({ ...sane, view: null });
    forge({ ...sane, words: { quote: long, rects: [[0, 0, 1, 1]], view: sane.view } });
    forge({ type: "hover", rect: [0, 0, 1e12, 10], kind: "card", tag: "section" });
    forge({ type: "hover", rect: [0, 0, 10, 10], kind: "<b>", tag: "section" });
    forge({ ...sane, type: "area", done: true, area: { x: 1e9, y: 0, w: 1, h: 1 } });
    forge({ ...sane, type: "area", done: true, area: { x: 0, y: 0, w: 0, h: 1 } });
    forge({ type: "select", done: true, quote: long });
    for (let index = 0; index < 300; index++) forge({ type: "hover", rect: [index, 0, 10, 10], kind: "card", tag: "x".repeat(index) });
  }, sane);
  await t.sleep(700);
  t.check(!(await cardOpen(frames.host)), "picks out of their bounds: dropped, no card");
  // A valid-looking pick, drag or bubble in an ordinary postMessage cannot give a card the keys.
  await frames.inner.evaluate((sane) => {
    forge(sane);
    forge({ ...sane, type: "area", done: true, area: { x: 0, y: 0, w: 0.5, h: 0.5 } });
    forge({ type: "select", done: true, quote: "示例", rects: [sane.rect], view: sane.view });
    forge({ type: "gesture", data: sane });
  }, sane);
  await t.sleep(400);
  t.check(!(await cardOpen(frames.host)), "the page cannot open a card or focus its field");
  t.check((await notesOnDisk(t, doc)).length === 0, "none of the page's own kept", JSON.stringify(await notesOnDisk(t, doc)));
  // The page hears none of the reader's presses while 批注 is on (a press on words, a drag beside them).
  await frames.inner.evaluate(() => { heardPresses.length = 0; });
  const frameAt = await outer();
  const heading = await boxIn(frames.inner, "h1");
  await t.page.mouse.click(frameAt.x + heading.x + 10, frameAt.y + heading.y + heading.h / 2);
  await t.page.mouse.move(frameAt.x + heading.x + 10, frameAt.y + heading.y + 60);
  await t.page.mouse.down();
  await t.page.mouse.move(frameAt.x + heading.x + 200, frameAt.y + heading.y + 140, { steps: 6 });
  await t.page.mouse.up();
  await t.sleep(300);
  t.check(JSON.stringify(await frames.inner.evaluate(() => heardPresses)) === "[]", "the page heard no press while it is on", JSON.stringify(await frames.inner.evaluate(() => heardPresses)));
  // Off (Esc, a step at a time): the page's presses its own again.
  t.check(await escUntilOff(t, waitFor, frames) > 0, "Esc: off");
  await t.page.mouse.click(frameAt.x + heading.x + 10, frameAt.y + heading.y + heading.h / 2);
  t.check(await waitFor(t, async () => (await frames.inner.evaluate(() => heardPresses)).includes("click"), 2000), "off: the page hears its presses", JSON.stringify(await frames.inner.evaluate(() => heardPresses)));
  // Off, a pick said by the page: nothing.
  await frames.inner.evaluate((sane) => forge({ ...sane, id: 9 }), sane);
  await t.sleep(400);
  t.check(await nothingDrawn(), "off: the page's pick is nothing");
  t.check((await fs.readFile(file, "utf8")) === PAGE(), "the page's file untouched");
  expectedErrors(t, "folderWebPickGuard");
}

// ---------- W5's review ----------
const COVERS = `<!doctype html><html lang="zh"><head><meta charset="utf-8"><title>封面</title></head><body>
<h1>两年的封面</h1>
<div class="row">
<img src="a2023/cover.png" alt="" width="120" height="60">
<img src="a2024/cover.png" alt="" width="120" height="60">
</div>
<script>document.querySelector(".row").insertAdjacentHTML("afterbegin", '<img src="a2024/cover.png" alt="" width="120" height="60">'); document.body.dataset.ready = "1";</script>
</body></html>
`;
// #0: a script puts a picture of the same file name before the two of the file (a carousel's clone): the page's second picture
// is the file's first by what it is, its path the file's second's. Its note says the first's line; 换图 writes the first.
export async function folderWebPickTwins(t, helpers) {
  const { waitFor } = helpers;
  const site = await makeSite(t, "covers");
  const file = path.join(site.root, "report.html");
  await write(file, COVERS);
  await write(path.join(site.root, "a2023", "cover.png"), png(120, 60, [220, 40, 40]));
  await write(path.join(site.root, "a2024", "cover.png"), png(120, 60, [40, 180, 40]));
  const chosen = path.join(t.root, "picked", "new.png");
  await write(chosen, png(120, 60, [40, 40, 220]));
  const doc = await openSite(t, helpers, site);
  const frames = await webFrames(t, waitFor, site, doc);
  t.check(Boolean(frames), "opened");
  if (!frames) return;
  frames.doc = doc;
  await pressTool(t, "pick");
  t.check(await waitFor(t, async () => (await toolNow(t, "pick"))?.on === true, 3000), "批注 on");
  const outer = await (await frames.inner.frameElement()).boundingBox();
  const cover = await boxIn(frames.inner, "img", 1);
  t.check((await frames.inner.evaluate(() => document.querySelectorAll("img")[1].getAttribute("src"))) === "a2023/cover.png", "the page's second picture: the 2023 cover");
  await t.page.mouse.click(outer.x + cover.x + cover.w / 2, outer.y + cover.y + cover.h / 2);
  t.check(await noteOnPick(t, waitFor, frames, "这张换成新的"), "the picture pressed: its card at once, a note kept");
  await waitFor(t, async () => (await notesOnDisk(t, doc)).find((item) => item.text === "这张换成新的")?.anchor?.source?.line > 0, 5000);
  const note = (await notesOnDisk(t, doc)).find((item) => item.text === "这张换成新的");
  t.check(note?.anchor?.source?.line === 4, "its line: the 2023 cover's (4), not the 2024 one's at its path (5)", JSON.stringify(note?.anchor?.source));
  // 换图 of it: double-clicked while 批注 is on (it ends 批注, the card the first press opened put away), the file picker.
  const chooser = await pictureChooser(t, frames, "img:nth-of-type(2)");
  t.check(Boolean(chooser), "double-clicked: the file picker");
  if (!chooser) return;
  t.check(await waitFor(t, async () => (await toolNow(t, "pick"))?.on === false && !(await cardOpen(frames.host)), 3000), "批注 off, no card", JSON.stringify(await toolNow(t, "pick")));
  await chooser.accept([chosen]);
  let text = "";
  await waitFor(t, async () => (text = await fs.readFile(file, "utf8")) !== COVERS, 10000);
  const changed = text === COVERS ? "nothing" : !text.includes('src="a2023/cover.png"') && text.includes('src="a2024/cover.png"') ? "the 2023 cover (the one picked)" : text.includes('src="a2023/cover.png"') ? "the 2024 cover (not the one picked)" : "?";
  t.check(changed === "the 2023 cover (the one picked)", `换图 wrote ${changed}`, text);
  t.check(/<img src="assets\/image-[0-9a-f]+\.png" alt="" width="120" height="60">\n<img src="a2024\/cover\.png"/.test(text), "its src alone, the first of the file's", text);
  expectedErrors(t, "folderWebPickTwins");
}

const FRAMED = `<!doctype html><html lang="zh"><head><meta charset="utf-8"><title>嵌入</title></head><body>
<h1>嵌入的子页</h1>
<iframe id="child" src="child.html" style="width: 420px; height: 160px; border: 1px solid #ccc"></iframe>
<p>后面的一段字。</p>
<script>document.body.dataset.ready = "1";</script>
</body></html>
`;
const CHILD = `<!doctype html><html><head><meta charset="utf-8"><title>子页</title></head><body style="margin:0">
<a id="go" href="#went" style="display:block; padding: 40px; font-size: 24px">子页里的链接</a>
<button id="buy" onclick="window.bought = (window.bought || 0) + 1">下单</button>
<script>window.heard = []; for (const type of ["pointerdown", "click"]) addEventListener(type, () => heard.push(type), true);</script>
</body></html>
`;
// #1: a page that holds another page of its folder (an <iframe>): while it picks, the child page hears no press (its link not
// followed, its button not pressed) and the frame itself is picked; off, the child's link is followed again.
// #1: a page that holds another page of its folder (an <iframe>): while 批注 is on, the child page hears no press (its link not
// followed, its button not pressed) and the frame itself is picked (its card); off, the child's link is followed again.
export async function folderWebPickFrames(t, helpers) {
  const { waitFor } = helpers;
  const site = await makeSite(t, "framed");
  await write(path.join(site.root, "report.html"), FRAMED);
  await write(path.join(site.root, "child.html"), CHILD);
  const doc = await openSite(t, helpers, site);
  const frames = await webFrames(t, waitFor, site, doc);
  t.check(Boolean(frames), "opened");
  if (!frames) return;
  let child = null;
  await waitFor(t, async () => {
    child = frames.inner.childFrames().find((each) => each.url().endsWith("/child.html")) ?? null;
    return Boolean(child) && (await child.evaluate(() => Array.isArray(window.heard)).catch(() => false));
  }, 5000);
  t.check(Boolean(child), "the child page loaded");
  if (!child) return;
  await pressTool(t, "pick");
  t.check(await waitFor(t, async () => (await toolNow(t, "pick"))?.on === true, 3000), "批注 on");
  const outer = await (await frames.inner.frameElement()).boundingBox();
  const iframe = await boxIn(frames.inner, "#child");
  const at = await frameBox(frames.host);
  const round = { x: at.x + iframe.x, y: at.y + iframe.y, w: iframe.w, h: iframe.h };
  await t.page.mouse.move(outer.x + iframe.x + 60, outer.y + iframe.y + 50);
  t.check(await waitFor(t, async () => near(await drawn(t, frames, "hover"), round), 3000), "hover: a line round the frame", JSON.stringify(await drawn(t, frames, "hover")));
  await t.page.mouse.click(outer.x + iframe.x + 60, outer.y + iframe.y + 50);
  await t.sleep(300);
  const button = await child.evaluate(() => { const b = document.getElementById("buy").getBoundingClientRect(); return { x: b.left, y: b.top, w: b.width, h: b.height }; });
  await t.page.mouse.click(outer.x + iframe.x + 1 + button.x + button.w / 2, outer.y + iframe.y + 1 + button.y + button.h / 2);
  await t.sleep(300);
  const heard = await child.evaluate(() => ({ hash: location.hash, heard: window.heard, bought: window.bought ?? 0 }));
  t.check(heard.hash === "" && heard.bought === 0 && heard.heard.length === 0, "while it is on, the child page heard no press", JSON.stringify(heard));
  t.check(await waitFor(t, async () => near(await drawn(t, frames, "picked"), round), 3000), "the frame picked", JSON.stringify(await drawn(t, frames, "picked")));
  t.check(await cardOpen(frames.host), "its card");
  // Off: the child's own again.
  await pressTool(t, "pick");
  t.check(await waitFor(t, async () => (await toolNow(t, "pick"))?.on === false, 3000), "off");
  await t.page.mouse.click(outer.x + iframe.x + 60, outer.y + iframe.y + 50);
  t.check(await waitFor(t, async () => (await child.evaluate(() => location.hash).catch(() => "")) === "#went", 3000), "off: the child's link followed");
  expectedErrors(t, "folderWebPickFrames");
}

const WIDE = `<!doctype html><html lang="zh"><head><meta charset="utf-8"><title>区域</title><style>section { border: 1px solid #ccc; margin: 12px; padding: 8px; height: 80px; }</style></head><body>
<h1>大区域</h1>
<section><p>第一块</p></section>
<section><p>第二块</p></section>
<section><p>第三块</p></section>
<section><p>第四块</p></section>
<script>document.body.dataset.ready = "1";</script>
</body></html>
`;
// #2: an area dragged over four blocks of the body (none of them, nothing but the body round all of it): picked, noted on the
// body, drawn where it was dragged.
export async function folderWebPickWide(t, helpers) {
  const { waitFor } = helpers;
  const site = await makeSite(t, "wide");
  await write(path.join(site.root, "report.html"), WIDE);
  const doc = await openSite(t, helpers, site);
  const frames = await webFrames(t, waitFor, site, doc);
  t.check(Boolean(frames), "opened");
  if (!frames) return;
  frames.doc = doc;
  await pressTool(t, "pick");
  t.check(await waitFor(t, async () => (await toolNow(t, "pick"))?.on === true, 3000), "批注 on");
  const outer = await (await frames.inner.frameElement()).boundingBox();
  const at = await frameBox(frames.host);
  const first = await boxIn(frames.inner, "section", 0);
  const last = await boxIn(frames.inner, "section", 3);
  const from = { x: outer.x + first.x + 10, y: outer.y + first.y + 10 };
  const to = { x: outer.x + last.x + last.w - 10, y: outer.y + last.y + last.h - 10 };
  await t.page.mouse.move(from.x, from.y);
  await t.page.mouse.down();
  await t.page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 5 });
  await t.page.mouse.move(to.x, to.y, { steps: 5 });
  await t.page.mouse.up();
  const dragged = { x: from.x - outer.x + at.x, y: from.y - outer.y + at.y, w: to.x - from.x, h: to.y - from.y };
  t.check(await waitFor(t, async () => {
    const picked = await drawn(t, frames, "picked");
    return picked?.area && near(picked, dragged, 3);
  }, 3000), "the area over the four picked", JSON.stringify({ picked: await drawn(t, frames, "picked"), dragged }));
  t.check(await noteOnPick(t, waitFor, frames, "这一整片太挤了"), "its card at once: a note on it, kept");
  const note = (await notesOnDisk(t, doc)).find((item) => item.text === "这一整片太挤了");
  t.check(note?.anchor?.target === "area" && note.anchor.element?.tag === "body" && note.anchor.element?.kind === "group", "kept on the body", JSON.stringify(note?.anchor?.element));
  t.check(await waitFor(t, async () => near(await drawn(t, frames, "note.area"), dragged, 3), 4000), "marked where it was dragged", JSON.stringify(await drawn(t, frames, "note.area")));
  await waitFor(t, async () => (await notesOnDisk(t, doc)).find((item) => item.text === "这一整片太挤了")?.anchor?.checked, 5000);
  const checked = (await notesOnDisk(t, doc)).find((item) => item.text === "这一整片太挤了")?.anchor;
  t.check(checked?.source?.line === 1, "its line: the body's start tag", JSON.stringify({ source: checked?.source, unread: checked?.unread }));
  expectedErrors(t, "folderWebPickWide");
}

// ---------- hi-pick (the plan's 7.5, and 80–83 of the user's 2026-12-18): 批注's double-click, its Esc, its card, a link's address, 换图 ----------
// On the sample (tests/fixtures/web-inplace/pick.html). folderWebPickDouble (D21, 83): a double-click on words while 批注 is on
// edits them where they stand (a paragraph's, a link's in its paragraph never followed, a button's never pressed, a <summary>'s
// never toggled), the caret at the point, 批注 off, frame by frame no card, no notice and no word selected on the way, no word
// moved, the yellow flash where the caret came; on words that do not change (a script's): 批注 stays, no card, why said at the
// bottom. folderWebPickEsc (3.5, the pill's step gone): one step for each Esc (a card, the pick, 批注), the page hearing none of
// them, the fourth its own; the page saying escape: a step back, no more. folderWebPickCard (80: “出现选取框后点击也就是直接出现
// 那个批注输入框”): the picture, a button, a section pressed: each one's card, within a few frames of the press, standing still
// for 500 ms, the keys in it. folderWebPickLink (80: the address under a link the caret is in): a link's words edited, the line
// under it with the file's address; relative, https:, #id written, the href alone, put in place: the page's clock not reset,
// its scroll as it was; javascript: and out of the folder refused, why under the field, nothing written; the caret out of the
// link: the line gone. folderWebPickPicture (D34, 80): the picture double-clicked while 批注 is on: 批注 off, the file picker,
// put in place, no reload. folderWebPickPictureRetry: the write lost, 重试 in the notice: written, the picture put once.
const PICK = await fs.readFile(PICK_FILE, "utf8");
async function openPick(t, helpers, folder) {
  const site = await makeSite(t, folder);
  const file = path.join(site.root, "pick.html");
  await write(file, PICK);
  await write(path.join(site.root, "chart.png"), png(320, 160, [120, 170, 220]));
  const doc = await openSite(t, helpers, site, "pick.html");
  const frames = await webFrames(t, helpers.waitFor, site, doc);
  t.check(Boolean(frames), "opened");
  if (frames) frames.doc = doc;
  return { site, file, doc, frames };
}
// The window's point over character `index` of `selector`'s first words (scrolled into view first; the frame keeps the text node
// and the place as window.__at, to say where the caret went).
async function wordAt(t, inner, selector, index = 2) {
  const at = await inner.evaluate((selector, index) => {
    const element = document.querySelector(selector);
    const top = element.getBoundingClientRect().top;
    if (top < 60 || top > innerHeight - 180) window.scrollTo({ top: Math.max(0, top + scrollY - innerHeight / 3), behavior: "instant" });
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode()) && node.data.trim().length < 2);
    const place = Math.min(node.data.search(/\S/) + index, node.data.length - 1);
    window.__at = { node, place };
    const range = document.createRange();
    range.setStart(node, place);
    range.setEnd(node, place + 1);
    const box = range.getBoundingClientRect();
    return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
  }, selector, index);
  await t.sleep(150);
  const frame = await (await inner.frameElement()).boundingBox();
  return { x: frame.x + at.x, y: frame.y + at.y };
}
// A double-click at a person's pace (two presses 110 ms apart).
async function doubleClick(t, at) {
  await t.page.mouse.move(at.x, at.y);
  await t.page.mouse.down({ clickCount: 1 });
  await t.sleep(40);
  await t.page.mouse.up({ clickCount: 1 });
  await t.sleep(110);
  await t.page.mouse.down({ clickCount: 2 });
  await t.sleep(40);
  await t.page.mouse.up({ clickCount: 2 });
}
// What the page edits now: the element with the caret, whether it holds `selector`, and whether the caret is at window.__at (±1).
const editingNow = (inner, selector = null) => inner.evaluate((selector) => {
  const active = document.activeElement;
  if (!active?.isContentEditable) return null;
  const selection = getSelection();
  const at = window.__at;
  return { id: active.id, tag: active.localName, holds: selector ? active.matches(selector) || Boolean(active.querySelector(selector)) || Boolean(active.closest(selector)) : null, there: Boolean(at) && selection.isCollapsed && selection.anchorNode === at.node && Math.abs(selection.anchorOffset - at.place) <= 1 };
}, selector).catch(() => null);
const toastNow = (host) => host.evaluate(() => {
  const toast = document.querySelector(".web-live-toast[data-show]");
  return toast ? { text: toast.querySelector("span")?.textContent ?? toast.textContent, buttons: [...toast.querySelectorAll("button")].map((node) => node.textContent) } : null;
});
const pickOn = async (t, waitFor) => {
  if ((await toolNow(t, "pick"))?.on !== true) await pressTool(t, "pick");
  return waitFor(t, async () => (await toolNow(t, "pick"))?.on === true, 3000);
};
const clickAt = async (t, at) => {
  await t.page.mouse.click(at.x, at.y);
  await t.sleep(60);
};
// The frame given the keys, then Esc pressed there (the picker's: told to Gallery).
const escInPage = async (t, frames) => {
  await keysToFrame(frames.host);
  await t.press("Escape");
  await t.sleep(250);
};
// The line under a link the caret is in (hi-pick 80): its address (or why not), whether it says why, its box; null when hidden.
const linkBarNow = (host) => host.evaluate(() => {
  const bar = document.querySelector(".web-live-linkbar");
  if (!bar || bar.hidden || !bar.offsetWidth) return null;
  const box = bar.getBoundingClientRect();
  const why = bar.querySelector(".web-live-address-why");
  return { value: bar.querySelector(".web-live-address")?.value ?? "", said: bar.hasAttribute("data-said"), why: why && !why.hidden ? why.textContent : null, x: box.left, y: box.top, w: box.width, h: box.height };
});
const pickBoxShown = async (t, frames) => Boolean(await drawn(t, frames, "picked"));

export async function folderWebPickDouble(t, helpers) {
  const { waitFor } = helpers;
  await lightIfAsked(t);
  const { file, frames } = await openPick(t, helpers, "pickdouble");
  if (!frames) return;
  t.check(await pickOn(t, waitFor), "批注 on");
  // A paragraph's words double-clicked while 批注 is on: frame by frame.
  let at = await wordAt(t, frames.inner, "#lede", 6);
  await t.page.mouse.move(at.x, at.y);
  await t.sleep(300);
  t.check(!(await drawn(t, frames, "hover")), "over the words: no box");
  const scaled = { page: t.page, host: frames.host, inner: frames.inner, cdp: null };
  const result = await sampleFrames(scaled, () => doubleClick(t, at), { target: "#lede", until: async () => Boolean(await editingNow(frames.inner)), timeout: 4000 });
  const edit = await editingNow(frames.inner, "#lede");
  t.check(edit?.id === "lede", "double-clicked while 批注 is on: the paragraph edited where it stands", JSON.stringify(edit));
  t.check(edit?.there === true, "the caret at the point double-clicked", JSON.stringify(edit));
  t.check(await waitFor(t, async () => (await toolNow(t, "pick"))?.on === false, 2000), "批注 off");
  const caret = result.frame.find((sample) => sample.t >= result.start && sample.edit?.focused);
  const extra = result.host.filter((sample) => sample.t >= result.start && (sample.things?.noteCard || sample.things?.toast)).length;
  const selected = result.frame.filter((sample) => sample.t >= result.start && sample.selection?.type === "Range").length;
  t.check(Boolean(caret) && extra === 0, "frame by frame: no card, no notice on the way to the caret", JSON.stringify({ caret: caret ? Math.round(caret.t - result.start) : null, extra }));
  t.check(selected === 0, "no word selected in any frame (83)", String(selected));
  t.check(result.maxShift === 0, "no word moved", JSON.stringify({ maxShift: result.maxShift }));
  await t.page.keyboard.type("（改）");
  const typed = await frames.inner.evaluate(() => document.getElementById("lede").textContent);
  await t.press("Enter");
  t.check(await waitFor(t, async () => (await fs.readFile(file, "utf8")) === PICK.replace(/(id="lede">)[^<]*/, `$1${typed}`), 6000), "written: those words alone", typed);
  let expected = PICK.replace(/(id="lede">)[^<]*/, `$1${typed}`);
  // The yellow flash where the caret comes (83): each time words are entered, as tall as the caret, a little wider, gone after.
  at = await wordAt(t, frames.inner, "#borrow-words", 3);
  await doubleClick(t, at);
  let flashes = [];
  const until = Date.now() + 600;
  while (Date.now() < until && !flashes.length) flashes = (await layerOf(t, frames)).filter((one) => one.classes.includes("flash"));
  const caretBox = await frames.inner.evaluate(() => { const range = getSelection().rangeCount ? getSelection().getRangeAt(0) : null; const box = range?.getClientRects()[0] ?? range?.getBoundingClientRect(); return box ? { x: box.left, y: box.top, h: box.height } : null; });
  t.check(flashes.length === 1 && caretBox && Math.abs(flashes[0].x + flashes[0].w / 2 - caretBox.x) <= 2 && Math.abs(flashes[0].h - caretBox.h) <= 2 && flashes[0].w >= 2 && flashes[0].w <= 4, "the flash where the caret came, as tall as it", JSON.stringify({ flashes, caretBox }));
  await t.sleep(600);
  t.check(!(await layerOf(t, frames)).some((one) => one.classes.includes("flash")), "gone after");
  await t.press("Escape");
  t.check(await waitFor(t, async () => !(await editingNow(frames.inner)), 3000), "Esc: put back");
  // A link's words: edited in its paragraph, never followed, the page not loaded again.
  const loadedAt = await frames.inner.evaluate(() => window.loadedAt);
  const href = await frames.inner.evaluate(() => location.href);
  t.check(await pickOn(t, waitFor), "批注 on again");
  at = await wordAt(t, frames.inner, "#borrow-link", 1);
  await doubleClick(t, at);
  t.check(await waitFor(t, async () => (await editingNow(frames.inner, "#borrow-link"))?.holds === true, 4000), "a link's words double-clicked: edited", JSON.stringify(await editingNow(frames.inner, "#borrow-link")));
  t.check((await editingNow(frames.inner, "#borrow-link"))?.there === true, "the caret at the point");
  await t.sleep(300);
  t.check((await frames.inner.evaluate(() => [location.href, window.loadedAt]).catch(() => null))?.join() === [href, loadedAt].join(), "never followed, the page as it was");
  t.check((await toolNow(t, "pick"))?.on === false, "批注 off");
  await t.press("Escape");
  t.check(await waitFor(t, async () => !(await editingNow(frames.inner)), 3000), "Esc: put back");
  // A button's words: edited, never pressed; written.
  t.check(await pickOn(t, waitFor), "批注 on for the button");
  at = await wordAt(t, frames.inner, "#print", 2);
  await doubleClick(t, at);
  t.check(await waitFor(t, async () => (await editingNow(frames.inner, "#print"))?.holds === true, 4000), "a button's words double-clicked: edited", JSON.stringify(await editingNow(frames.inner, "#print")));
  await t.page.keyboard.press("End");
  await t.page.keyboard.type("（A4）");
  await t.press("Enter");
  expected = expected.replace(">打印这一页</button>", ">打印这一页（A4）</button>");
  t.check(await waitFor(t, async () => (await fs.readFile(file, "utf8")) === expected, 6000), "written: the button's words alone", await fs.readFile(file, "utf8"));
  t.check((await frames.inner.evaluate(() => window.clicks)) === 0, "the button never pressed");
  // A <summary>'s: edited, a space typed (never its toggle), put back.
  t.check(await pickOn(t, waitFor), "批注 on for the summary");
  at = await wordAt(t, frames.inner, "#fold-summary", 2);
  await doubleClick(t, at);
  t.check(await waitFor(t, async () => (await editingNow(frames.inner, "#fold-summary"))?.holds === true, 4000), "a summary's words double-clicked: edited", JSON.stringify(await editingNow(frames.inner, "#fold-summary")));
  await t.page.keyboard.type(" 新");
  await t.sleep(200);
  const folded = await frames.inner.evaluate(() => ({ text: document.getElementById("fold-summary").textContent, open: document.getElementById("fold").open, toggles: window.toggles ?? 0 }));
  t.check(folded.text.includes(" 新") && folded.open === false && folded.toggles === 0, "a space typed, never toggled", JSON.stringify(folded));
  await t.press("Escape");
  t.check(await waitFor(t, async () => !(await editingNow(frames.inner)), 3000), "Esc: put back");
  // Words a script writes: 批注 stays, no card, why said.
  t.check(await pickOn(t, waitFor), "批注 on for a script's words");
  at = await wordAt(t, frames.inner, "#dynamic", 3);
  await doubleClick(t, at);
  t.check(await waitFor(t, async () => /脚本/.test((await toastNow(frames.host))?.text ?? ""), 4000), "why said at the bottom", JSON.stringify(await toastNow(frames.host)));
  t.check(!(await editingNow(frames.inner)), "not edited");
  t.check((await toolNow(t, "pick"))?.on === true && !(await cardOpen(frames.host)), "批注 as it was, no card", JSON.stringify({ tool: await toolNow(t, "pick") }));
  t.check((await frames.inner.evaluate(() => getSelection().type)) !== "Range", "no word selected");
  t.check((await fs.readFile(file, "utf8")) === expected, "nothing else written");
  expectedErrors(t, "folderWebPickDouble");
}

export async function folderWebPickEsc(t, helpers) {
  const { waitFor } = helpers;
  const { file, frames } = await openPick(t, helpers, "pickesc");
  if (!frames) return;
  const escs = () => frames.inner.evaluate(() => window.escCount);
  t.check(await pickOn(t, waitFor), "批注 on");
  // A section picked (its own padding): its card at once.
  const borrow = await boxIn(frames.inner, "#borrow");
  const frameAt = await (await frames.inner.frameElement()).boundingBox();
  await clickAt(t, { x: frameAt.x + borrow.x + 6, y: frameAt.y + borrow.y + borrow.h / 2 });
  t.check(await waitFor(t, () => cardTyping(frames.host), 3000), "a section picked: its card, the keys in it");
  // 1: the card put away (nothing typed), the pick kept.
  await t.press("Escape");
  t.check(await waitFor(t, async () => !(await cardOpen(frames.host)), 2000) && (await pickBoxShown(t, frames)), "Esc 1: the card put away, the pick kept");
  t.check((await escs()) === 0 && (await toolNow(t, "pick"))?.on === true, "the page heard none, 批注 on");
  // 2: the pick put away, 批注 on.
  await escInPage(t, frames);
  t.check(await waitFor(t, async () => !(await pickBoxShown(t, frames)), 2000) && (await toolNow(t, "pick"))?.on === true, "Esc 2: the pick put away, 批注 still on");
  // 3: 批注 off.
  await escInPage(t, frames);
  t.check(await waitFor(t, async () => (await toolNow(t, "pick"))?.on === false, 2000), "Esc 3: 批注 off");
  t.check((await escs()) === 0, "the page heard none of the three", String(await escs()));
  // 4: the page's own.
  await escInPage(t, frames);
  t.check(await waitFor(t, async () => (await escs()) === 1, 2000), "Esc 4: the page's own", String(await escs()));
  // A card open, the keys in the page: Esc puts it away, the pick kept.
  t.check(await pickOn(t, waitFor), "批注 on again");
  await clickAt(t, { x: frameAt.x + borrow.x + 6, y: frameAt.y + borrow.y + borrow.h / 2 });
  t.check(await waitFor(t, () => cardTyping(frames.host), 3000), "a card open");
  await escInPage(t, frames);
  t.check(await waitFor(t, async () => !(await cardOpen(frames.host)), 2000) && (await pickBoxShown(t, frames)) && (await toolNow(t, "pick"))?.on === true, "Esc in the page: the card put away, the pick kept");
  // The page saying escape (it may, whenever it likes): one step back, no more.
  await t.sleep(200);
  await frames.inner.evaluate(() => parent.postMessage({ gallery: "web-frame", type: "escape" }, "*"));
  await t.sleep(400);
  t.check((await toolNow(t, "pick"))?.on === true, "the page's escape: 批注 still on");
  t.check((await escs()) === 1 && (await fs.readFile(file, "utf8")) === PICK, "the page's count, its file as they were");
  expectedErrors(t, "folderWebPickEsc");
}

export async function folderWebPickCard(t, helpers) {
  const { waitFor } = helpers;
  await lightIfAsked(t);
  const { file, frames } = await openPick(t, helpers, "pickcard");
  if (!frames) return;
  t.check(await pickOn(t, waitFor), "批注 on");
  const scaled = { page: t.page, host: frames.host, inner: frames.inner, cdp: null };
  for (const [selector, side] of [["#chart", false], ["#print", false], ["#borrow", true]]) {
    const box = await boxIn(frames.inner, selector);
    const frameAt = await (await frames.inner.frameElement()).boundingBox();
    const at = side ? { x: frameAt.x + box.x + 6, y: frameAt.y + box.y + box.h / 2 } : { x: frameAt.x + box.x + box.w / 2, y: frameAt.y + box.y + box.h / 2 };
    // Nothing picked before it (Esc: the card, then the pick), the pointer over it already.
    for (let step = 0; step < 3 && ((await pickBoxShown(t, frames)) || (await cardOpen(frames.host))); step++) await escInPage(t, frames);
    t.check(!(await pickBoxShown(t, frames)) && !(await cardOpen(frames.host)) && (await toolNow(t, "pick"))?.on === true, `${selector}: nothing picked before`);
    await t.page.mouse.move(at.x, at.y);
    await t.sleep(250);
    const began = Date.now();
    const result = await sampleFrames(scaled, () => t.page.mouse.click(at.x, at.y), { target: "#lede", until: async () => Date.now() - began > 800, stable: 4, timeout: 3000 });
    const after = result.host.filter((sample) => sample.t >= result.start);
    const card = after.find((sample) => sample.things?.noteCard);
    t.check(Boolean(card) && card.t - result.start <= 150, `${selector}: its card within a few frames of the press (no 批注 to press, no wait on the server)`, JSON.stringify({ card: card && Math.round(card.t - result.start) }));
    const boxes = after.filter((sample) => card && sample.t >= card.t && sample.t <= card.t + 500).map((sample) => (sample.things?.noteCard ? sample.things.noteCard.box.slice(0, 4).map((value) => Math.round(value * 64) / 64).join() : null));
    t.check(boxes.length > 5 && boxes.every((each) => each === boxes[0]), `${selector}: where it stands for 500 ms`, JSON.stringify([...new Set(boxes)]));
    t.check(await cardTyping(frames.host), `${selector}: the keys in it`);
    t.check(after.every((sample) => !sample.things?.toast), `${selector}: nothing said`);
  }
  t.check((await frames.inner.evaluate(() => window.clicks)) === 0, "the button never pressed");
  t.check((await fs.readFile(file, "utf8")) === PICK, "the file as it was");
  expectedErrors(t, "folderWebPickCard");
}

// The address under the link the caret is in: its field pressed, `address` typed over all of it, Enter; the field's words before.
async function relink(t, waitFor, frames, address) {
  if (!(await waitFor(t, async () => Boolean((await linkBarNow(frames.host))?.value), 4000))) return null;
  const before = (await linkBarNow(frames.host)).value;
  await (await frames.host.$(".web-live-linkbar .web-live-address")).click();
  if (!(await waitFor(t, () => frames.host.evaluate(() => document.activeElement?.classList.contains("web-live-address")), 3000))) return null;
  await t.page.keyboard.down("Control");
  await t.page.keyboard.press("a");
  await t.page.keyboard.up("Control");
  await t.page.keyboard.type(address);
  await t.press("Enter");
  return { value: before };
}
// A link's words double-clicked (批注 on first: a link's first press is the page's otherwise): its words edited, the line under it.
async function intoLink(t, waitFor, frames, selector) {
  if (!(await pickOn(t, waitFor))) return false;
  await doubleClick(t, await wordAt(t, frames.inner, selector, 1));
  return waitFor(t, async () => (await editingNow(frames.inner, selector))?.holds === true, 4000);
}

export async function folderWebPickLink(t, helpers) {
  const { waitFor } = helpers;
  const { file, frames } = await openPick(t, helpers, "picklink");
  if (!frames) return;
  await frames.inner.evaluate(() => window.scrollTo({ top: 90, behavior: "instant" }));
  await t.sleep(200);
  const before = await frames.inner.evaluate(() => ({ loadedAt: window.loadedAt, scrollY, ticks: window.ticks }));
  let expected = PICK;
  // Relative, https:, a place on the page: each written, its href alone, put in place.
  for (const [selector, from, to] of [["#borrow-link", "borrow.html", "borrow-2026.html"], ["#borrow-link", "borrow-2026.html", "https://example.com/library/2026?q=借阅"], ["#plan-link", "#plan", "#top"]]) {
    const entered = await intoLink(t, waitFor, frames, selector);
    t.check(entered, `${selector}: its words edited`, JSON.stringify(await frames.host.evaluate(() => document.querySelector(".web-live-toast")?.textContent)));
    if (!entered) return;
    const bar = await waitFor(t, async () => (await linkBarNow(frames.host))?.value === from, 4000);
    const shown = await linkBarNow(frames.host);
    const link = await frames.inner.evaluate((selector) => { const box = document.querySelector(selector).getBoundingClientRect(); return { x: box.left, bottom: box.bottom }; }, selector);
    const at = await frameBox(frames.host);
    t.check(bar && shown && !shown.said && Math.abs(shown.y - (at.y + link.bottom + 6)) <= 2, `${selector}: the line under it, the file's address`, JSON.stringify({ shown, link, at }));
    const scrolled = await frames.inner.evaluate(() => scrollY);
    const field = await relink(t, waitFor, frames, to);
    t.check(field?.value === from, `${selector}: the field the file's address`, JSON.stringify(field));
    expected = expected.replace(`href="${from}"`, `href="${to.replaceAll("&", "&amp;")}"`);
    t.check(await waitFor(t, async () => (await fs.readFile(file, "utf8")) === expected, 6000), `${to}: written, its href alone`, await fs.readFile(file, "utf8"));
    t.check(await waitFor(t, () => frames.inner.evaluate((selector) => document.querySelector(selector)?.getAttribute("href"), selector).catch(() => null).then((href) => href === to), 4000), `${to}: put in place on the page's link`);
    t.check(await waitFor(t, async () => !(await linkBarNow(frames.host)), 3000), "the line put away");
    t.check(/已改链接/.test((await toastNow(frames.host))?.text ?? ""), "已改链接 said", JSON.stringify(await toastNow(frames.host)));
    t.check(Math.abs((await frames.inner.evaluate(() => scrollY)) - scrolled) < 1, `${to}: the page's scroll as it was`);
  }
  const now = await frames.inner.evaluate(() => ({ loadedAt: window.loadedAt, ticks: window.ticks }));
  t.check(now.loadedAt === before.loadedAt && now.ticks > before.ticks, "the page never loaded again: its clock on", JSON.stringify({ before, now }));
  // A link can share its label with a heading. The element mark must disambiguate them before either can be changed.
  t.check(await intoLink(t, waitFor, frames, "#plan-link"), "the repeated caption is an identified link");
  await frames.inner.evaluate(() => getSelection().collapse(document.querySelector("#plan-link").firstChild, 4));
  await t.page.keyboard.type("新");
  await t.press("Enter");
  expected = expected.replace('id="plan-link">下季度的计划', 'id="plan-link">下季度的新计划');
  const saved = await waitFor(t, async () => (await fs.readFile(file, "utf8")) === expected, 4500);
  t.check(saved, "only the link caption written, the heading unchanged", JSON.stringify({ caption: (await fs.readFile(file, "utf8")).match(/id="plan-link">[^<]*/)?.[0], toast: await toastNow(frames.host) }));
  // Refused: javascript:, out of the folder; why under the field, the field kept, nothing written; Esc: the line put away.
  for (const [to, why] of [["javascript:alert(1)", /相对地址|http/], ["../outside.html", /文件夹外面/]]) {
    t.check(await intoLink(t, waitFor, frames, "#borrow-link"), `${to}: the link's words edited`);
    const field = await relink(t, waitFor, frames, to);
    t.check(Boolean(field), `${to}: its field`);
    t.check(await waitFor(t, async () => why.test((await linkBarNow(frames.host))?.why ?? ""), 4000), `${to}: why under the field`, JSON.stringify(await linkBarNow(frames.host)));
    t.check(await frames.host.evaluate(() => document.activeElement?.classList.contains("web-live-address")), `${to}: the field kept`);
    t.check((await fs.readFile(file, "utf8")) === expected, `${to}: nothing written`);
    await t.press("Escape");
    t.check(await waitFor(t, async () => !(await linkBarNow(frames.host)), 2000), "Esc: the line put away");
  }
  // The caret out of the link (a word of its paragraph's before it): the line gone.
  t.check(await intoLink(t, waitFor, frames, "#borrow-link"), "into the link once more");
  t.check(await waitFor(t, async () => Boolean(await linkBarNow(frames.host)), 4000), "the line under it");
  await t.page.keyboard.press("Home");
  t.check(await waitFor(t, async () => !(await linkBarNow(frames.host)), 3000), "the caret out of it: the line gone", JSON.stringify(await linkBarNow(frames.host)));
  await t.press("Escape");
  t.check((await frames.inner.evaluate(() => window.loadedAt)) === before.loadedAt, "never loaded again");
  t.check((await fs.readFile(file, "utf8")) === expected, "nothing else written");
  expectedErrors(t, "folderWebPickLink");
}

export async function folderWebPickPicture(t, helpers) {
  const { waitFor } = helpers;
  const { site, file, frames } = await openPick(t, helpers, "pickpicture");
  if (!frames) return;
  const picture = path.join(t.root, "picked", "新图.png");
  await write(picture, png(320, 160, [64, 132, 214]));
  await frames.inner.evaluate(() => window.scrollTo({ top: 120, behavior: "instant" }));
  await t.sleep(200);
  const before = await frames.inner.evaluate(() => ({ loadedAt: window.loadedAt, scrollY, ticks: window.ticks }));
  // Double-clicked while 批注 is on: 批注 off, the card the first press opened put away, the file picker.
  t.check(await pickOn(t, waitFor), "批注 on");
  const chooser = await pictureChooser(t, frames, "#chart");
  t.check(Boolean(chooser), "the picture double-clicked: the file picker");
  if (!chooser) return;
  t.check(await waitFor(t, async () => (await toolNow(t, "pick"))?.on === false && !(await cardOpen(frames.host)), 3000), "批注 off, no card");
  await chooser.accept([picture]);
  let text = "";
  t.check(await waitFor(t, async () => /<img src="assets\/image-[0-9a-f]{12}\.png" alt="借阅走势"/.test(text = await fs.readFile(file, "utf8")), 10000), "written: the picture's address", text);
  const names = (await fs.readdir(path.join(site.root, "assets")).catch(() => [])).sort();
  t.check(names.length === 1 && text === PICK.replace('src="chart.png"', `src="assets/${names[0]}"`), "its src alone, the picture beside the page", JSON.stringify(names));
  t.check(await waitFor(t, () => frames.inner.evaluate(() => document.getElementById("chart").getAttribute("src")).catch(() => "").then((src) => src.startsWith("assets/image-")), 4000), "put in place on the page's picture");
  const now = await frames.inner.evaluate(() => ({ loadedAt: window.loadedAt, scrollY, ticks: window.ticks }));
  t.check(now.loadedAt === before.loadedAt && now.ticks > before.ticks && Math.abs(now.scrollY - before.scrollY) < 1, "the page never loaded again: its clock on, its scroll as it was", JSON.stringify({ before, now }));
  t.check(await waitFor(t, async () => /已换图/.test((await toastNow(frames.host))?.text ?? ""), 3000), "已换图 said", JSON.stringify(await toastNow(frames.host)));
  // A file picker put away with none chosen: nothing written.
  const again = await pictureChooser(t, frames, "#chart");
  t.check(Boolean(again), "double-clicked again: the file picker");
  await again?.cancel();
  await t.sleep(1000);
  t.check((await fs.readFile(file, "utf8")) === text, "none chosen: nothing written");
  // (The watcher's news of the picture put comes some 150 ms after the write, the page having loaded it: the page was loaded again then.)
  t.check((await frames.inner.evaluate(() => window.loadedAt).catch(() => null)) === before.loadedAt, "…nor loaded again once the news of the picture put has come");
  expectedErrors(t, "folderWebPickPicture");
}

export async function folderWebPickPictureRetry(t, helpers) {
  const { waitFor } = helpers;
  const { site, file, frames } = await openPick(t, helpers, "pickretry");
  if (!frames) return;
  const picture = path.join(t.root, "picked", "again.png");
  await write(picture, png(320, 160, [214, 132, 64]));
  // The first write lost on its way (as if the connection dropped), the others as ever.
  await frames.host.evaluate(() => {
    const real = window.fetch;
    let lost = 0;
    window.fetch = (url, init) => (typeof init?.body === "string" && init.body.includes('"action":"write"') && lost++ === 0 ? Promise.reject(new TypeError("lost")) : real(url, init));
  });
  const chooser = await pictureChooser(t, frames, "#chart");
  t.check(Boolean(chooser), "the picture double-clicked: the file picker");
  if (!chooser) return;
  await chooser.accept([picture]);
  t.check(await waitFor(t, async () => (await toastNow(frames.host))?.buttons.includes("重试"), 8000), "not written: 重试 offered", JSON.stringify(await toastNow(frames.host)));
  t.check((await fs.readFile(file, "utf8")) === PICK, "the file as it was");
  const put = (await fs.readdir(path.join(site.root, "assets")).catch(() => [])).sort();
  t.check(put.length === 1, "the picture put beside the page", JSON.stringify(put));
  const retry = (await frames.host.$$(".web-live-toast[data-show] button")).at(0);
  await retry?.click();
  t.check(await waitFor(t, async () => (await fs.readFile(file, "utf8")) === PICK.replace('src="chart.png"', `src="assets/${put[0]}"`), 8000), "重试: written", await fs.readFile(file, "utf8"));
  t.check(JSON.stringify((await fs.readdir(path.join(site.root, "assets"))).sort()) === JSON.stringify(put), "the picture put once");
  t.check(await waitFor(t, () => frames.inner.evaluate(() => document.getElementById("chart").getAttribute("src")).catch(() => "").then((src) => src === `assets/${put[0]}`), 4000), "put in place");
  expectedErrors(t, "folderWebPickPictureRetry");
}
