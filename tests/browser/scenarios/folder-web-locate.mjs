import fs from "node:fs/promises";
import path from "node:path";
import { addShown, cardTyping, dragWords, docRow, expectedErrors, frameBox, layerOf, lightIfAsked, makeSite, marksOf, noteListNow, notesOnDisk, noting, notingNow, openSite, shot, webFrames, write } from "./folder-web.mjs";

// Where a plain page's 批注 words are (W2 of the plain-page annotate and edit work; docs/folders.md "Notes on a plain
// page"; src/shared/web-locate.mjs). folderWebNoteAmbiguous: the sample page (two cards, each its 查看详情, one price a
// script's), the second card's 查看详情 annotated: marked on the second, shown again still there; the first card deleted outside:
// still on the one it was on; the two cards made alike outside (the note's context around both): it cannot tell, the list says
// so (有几处分不清, 页面上有 2 处一样的字) with each place, no line for the Agent, nothing drawn; 第 2 处 pressed: on the second,
// shown again still there. folderWebNoteRepoint: its sentence rewritten outside, the note under 找不到原来的位置; its card's
// 重新指定位置, new words selected, 挂到这里: on them, its text, status (W6: 已完成, under the list's tab of that name) and creation
// as they were. With GALLERY_MF4_SHOTS=<folder>
// (GALLERY_MF4_LIGHT=1 or GALLERY_MF4_DARK=1) the pictures of the change (w2-*.png).

const PLANS = (cards) => `<!doctype html><html lang="zh"><head><meta charset="utf-8"><title>套餐对比</title></head><body>
<h1>套餐对比</h1>
${cards}
<script>window.heard = []; addEventListener("message", (event) => { try { heard.push(JSON.stringify(event.data)); } catch {} }, true);
const price = document.getElementById("pro-price"); if (price) price.textContent = "¥" + 299 + "/月"; document.body.dataset.ready = "1";</script>
</body></html>
`;
const BASIC = `<section class="plan"><h2>基础版</h2><p class="price">¥99/月</p>
  <p>适合个人，<strong>五万</strong>字以内。</p><a href="#basic">查看详情</a></section>`;
const PRO = `<section class="plan"><h2>专业版</h2><p class="price" id="pro-price"></p>
  <p>适合团队，预算<strong>五万</strong>元。</p><a href="#pro">查看详情</a></section>`;
const lineAt = (text, index) => text.slice(0, index).split("\n").length;
// A picture of the change (GALLERY_MF4_SHOTS), after a menu closing has gone.
const picture = async (t, name) => {
  if (!process.env.GALLERY_MF4_SHOTS) return;
  await t.sleep(350);
  await shot(t, name);
};

// Words of the `index`-th element `selector` finds, from `from` to `to` of its first text, selected by a range of the page's own.
const selectAt = (inner, selector, index, from, to) => inner.evaluate(({ selector, index, from, to }) => {
  const text = document.querySelectorAll(selector)[index].firstChild;
  const range = document.createRange();
  range.setStart(text, from);
  range.setEnd(text, to);
  const selection = getSelection();
  selection.removeAllRanges();
  selection.addRange(range);
  const box = range.getBoundingClientRect();
  return { x: box.left, y: box.top, w: box.width, h: box.height };
}, { selector, index, from, to });
// Where those words are in the frame's view, the page's selection left as it was before.
const wordsAt = async (inner, selector, index, from, to) => {
  const box = await selectAt(inner, selector, index, from, to);
  await inner.evaluate(() => getSelection().removeAllRanges());
  return box;
};
// Whether a mark stands right over words at `box` of the frame's view (`at`: the frame's place in the host).
const markOver = (marks, at, box) => marks.some((mark) => Math.abs(mark.x - (at.x + box.x)) <= 2 && Math.abs(mark.y - (at.y + box.y)) <= 3 && Math.abs(mark.w - box.w) <= 3);
// A note on words (hi-pick 80): 批注 on, the words dragged over (let go: the card on them, the keys in its field), `words` typed,
// Esc; 批注 off again.
async function noteAt(t, waitFor, frames, [selector, index, from, to], words, pictured = "") {
  t.check(await noting(t, waitFor, true), "批注 on");
  await dragWords(t, frames, { selector, index, from, to });
  const typing = await waitFor(t, () => cardTyping(frames.host), 3000);
  t.check(typing, `${selector} ${index}: words let go, its card open, the keys in its field`);
  if (!typing) return false;
  if (pictured) await picture(t, pictured);
  await t.page.keyboard.type(words);
  await t.press("Escape");
  const kept = await waitFor(t, async () => (await notesOnDisk(t, frames.doc)).some((item) => item.text === words), 5000);
  await noting(t, waitFor, false);
  await frames.inner.evaluate(() => getSelection().removeAllRanges());
  return kept;
}
// The page shown again after the file changed outside: its new frames (another inner page than `old`).
async function shownAgain(t, waitFor, site, doc, old) {
  let frames = null;
  const came = await waitFor(t, async () => {
    const now = await webFrames(t, waitFor, site, doc, { timeout: 500 });
    if (!now || now.inner === old) return false;
    frames = { ...now, doc };
    return true;
  }, 15000);
  return came ? frames : null;
}
// The page opened again from the sidebar (another visit).
async function reopen(t, { openHome, waitFor }, site, doc) {
  await openHome(t);
  await t.page.evaluate((selector) => document.querySelector(selector).click(), docRow(site, "report.html"));
  const frames = await webFrames(t, waitFor, site, doc);
  return frames ? { ...frames, doc } : null;
}
const openList = async (t, waitFor, until) => {
  await t.page.evaluate(() => { if (!document.querySelector(".annot-list")) document.querySelector(".annot-btn")?.click(); });
  await waitFor(t, async () => until(await noteListNow(t)), 5000);
  return noteListNow(t);
};

export async function folderWebNoteAmbiguous(t, helpers) {
  const { openHome, waitFor } = helpers;
  await lightIfAsked(t);
  const site = await makeSite(t, "plans");
  const file = path.join(site.root, "report.html");
  const page = PLANS(`${BASIC}\n${PRO}`);
  await write(file, page);
  const doc = await openSite(t, helpers, site);
  let frames = await webFrames(t, waitFor, site, doc);
  t.check(Boolean(frames), "opened");
  if (!frames) return;
  frames.doc = doc;
  // The second card's 查看详情: its hint (the second of two, its element's path), the line of the second in the file.
  t.check(await noteAt(t, waitFor, frames, ["a", 1, 0, 4], "专业版的详情链接要改", "w2-1-select"), "the note kept");
  let [note] = await notesOnDisk(t, doc);
  const second = page.lastIndexOf("查看详情");
  t.check(note?.anchor?.hint?.occurrence === 1 && note.anchor.hint.of === 2 && JSON.stringify(note.anchor.hint.path) === JSON.stringify([["section", 1], ["a", 0]]) && note.anchor.hint.version === note.anchor.version, "its hint: the second of two, its element's path, the version it was taken on", JSON.stringify(note?.anchor));
  t.check(note?.anchor?.source?.line === lineAt(page, second) && note.anchor.source.occurrence === 1 && note.anchor.source.of === 2, "the second's line, which of two", JSON.stringify(note?.anchor?.source));
  // Shown again: marked on the second, never the first.
  frames = await reopen(t, helpers, site, doc);
  t.check(Boolean(frames), "opened again");
  if (!frames) return;
  t.check(await waitFor(t, async () => (await marksOf(frames.host)).length >= 1, 6000), "marked again");
  let at = await frameBox(frames.host);
  let marks = await marksOf(frames.host);
  t.check(marks.length === 1 && markOver(marks, at, await wordsAt(frames.inner, "a", 1, 0, 4)) && !markOver(marks, at, await wordsAt(frames.inner, "a", 0, 0, 4)), "on the second card's 查看详情, not the first's", JSON.stringify(marks));
  // The first card deleted outside: still on the one it was on.
  const onlyPro = PLANS(PRO);
  await write(file, onlyPro);
  frames = await shownAgain(t, waitFor, site, doc, frames.inner);
  t.check(Boolean(frames), "shown again, the first card gone");
  if (!frames) return;
  t.check(await waitFor(t, async () => (await marksOf(frames.host)).length === 1, 6000), "still marked");
  at = await frameBox(frames.host);
  t.check(markOver(await marksOf(frames.host), at, await wordsAt(frames.inner, "a", 0, 0, 4)), "on the 专业版 card's 查看详情");
  t.check(await waitFor(t, async () => (await notesOnDisk(t, doc))[0]?.anchor?.source?.line === lineAt(onlyPro, onlyPro.indexOf("查看详情")), 5000), "its line in the file now", JSON.stringify((await notesOnDisk(t, doc))[0]?.anchor));
  // Both cards made alike outside (the note's context around both): it cannot tell; nothing drawn, no line.
  [note] = await notesOnDisk(t, doc);
  const alike = PLANS(`<section><p>${note.anchor.prefix}</p><a href="#a">查看详情</a></section>\n<section><p>${note.anchor.prefix}</p><a href="#b">查看详情</a></section>`);
  await write(file, alike);
  frames = await shownAgain(t, waitFor, site, doc, frames.inner);
  t.check(Boolean(frames), "shown again, the two alike");
  if (!frames) return;
  const listed = await openList(t, waitFor, (rows) => rows?.includes("head:有几处分不清"));
  await picture(t, "w2-2-ambiguous-list");
  const head = listed?.indexOf("head:有几处分不清") ?? -1;
  t.check(head >= 0 && listed[head + 1]?.includes("专业版的详情链接要改") && listed[head + 1].includes("页面上有 2 处一样的字") && listed[head + 2]?.startsWith("第 1 处") && listed[head + 3]?.startsWith("第 2 处"), "the list: 有几处分不清, the note saying 2 places, each place a row", JSON.stringify(listed));
  t.check((await marksOf(frames.host)).length === 0, "drawn nowhere");
  const unsure = (await notesOnDisk(t, doc))[0]?.anchor;
  t.check(unsure?.source === null && unsure.ambiguous === 2 && unsure.static === true, "on the server: 2 places, no line (复制批注 and gallery notes give none)", JSON.stringify(unsure));
  // Its card: the places listed, drawn dashed with their number; one pressed: scrolled to, marked as chosen.
  await t.page.evaluate(() => [...document.querySelectorAll(".annot-list .menu-item")].find((node) => node.textContent.includes("专业版的详情链接要改"))?.click());
  const listedInCard = await waitFor(t, async () =>
    (await frames.host.evaluate(() => document.querySelectorAll(".web-note-float .web-note-spot-row").length === 2)) &&
    (await layerOf(t, frames)).filter((node) => node.classes.includes("spot")).map((node) => node.words).join() === "1,2", 4000);
  t.check(listedInCard, "its card lists the 2 places, both drawn dashed over the page");
  t.check(await frames.host.evaluate(() => document.querySelector(".web-note-float .web-note-lost-head")?.textContent === "页面上有 2 处一样的字，分不清是哪一处"), "its card says why");
  // (The list stays open since 2026-12-17 and may stand over the card: Esc closes it, the open one's card left.)
  await t.press("Escape");
  t.check(await waitFor(t, async () => !(await t.page.$(".annot-list")) && (await frames.host.evaluate(() => document.querySelectorAll(".web-note-float .web-note-spot-row").length === 2)), 3000), "Esc: the list closed, the card left");
  await frames.host.focus(".web-note-float .web-note-spot-row");
  await t.press("Enter");
  t.check(await waitFor(t, () => frames.host.evaluate(() => {
    const first = document.querySelector(".web-note-float .web-note-spot-row");
    return first === document.activeElement && first?.matches('.ge-btn[data-primary][aria-pressed="true"]') && getComputedStyle(first).borderRadius === "6px";
  }), 3000), "Enter selects the first place with the editor's small control and keeps focus on it");
  await (await frames.host.$$(".web-note-float .web-note-spot-row"))[1].click();
  t.check(await waitFor(t, () => frames.host.evaluate(() => {
    const [first, second] = document.querySelectorAll(".web-note-float .web-note-spot-row");
    return first?.matches('.ge-btn[data-quiet][aria-pressed="false"]') && second?.matches('.ge-btn[data-primary][aria-pressed="true"]') &&
      document.querySelector(".web-note-float .web-note-where-row .ge-btn[data-primary]:enabled") !== null;
  }), 3000), "第 2 处 chosen, 就是这一处 on");
  await picture(t, "w2-3-ambiguous-card");
  await t.press("Escape");
  // 第 2 处 pressed in the list: on the second, at once and shown again. (The page holds 查看详情 four times: the note's prefix,
  // taken where the first card's was before it, is in each card's paragraph; the second card's link is the last of them.)
  const count = alike.split("查看详情").length - 1;
  await openList(t, waitFor, (rows) => rows?.some((row) => row.startsWith("第 2 处")));
  await t.page.evaluate(() => [...document.querySelectorAll(".annot-list .menu-item")].find((node) => node.textContent.startsWith("第 2 处"))?.click());
  const pressedAt = Date.now();
  const picked = await waitFor(t, async () => {
    const anchor = (await notesOnDisk(t, doc))[0]?.anchor;
    return anchor?.source?.line === lineAt(alike, alike.lastIndexOf("查看详情")) && anchor.source.occurrence === count - 1 && anchor.source.of === count && anchor.ambiguous === undefined;
  }, 6000);
  t.check(picked, "picked: the second card's line, the last of them", JSON.stringify((await notesOnDisk(t, doc))[0]));
  const kept = (await notesOnDisk(t, doc))[0];
  t.check(kept?.text === "专业版的详情链接要改" && kept.created === note.created, "its text and creation as they were");
  t.check(await waitFor(t, async () => (await marksOf(frames.host)).length === 1, 5000), "marked again");
  at = await frameBox(frames.host);
  t.check(markOver(await marksOf(frames.host), at, await wordsAt(frames.inner, "a", 1, 0, 4)), "on the second");
  await picture(t, "w2-4-picked");
  // The page's answer is the command's own (the note's id sent as `note`, never over the command's id): no 批注没有挂上 in the
  // 10 s the workbench waits for it (W3, a leftover of W2's that W7 found).
  let failed = false;
  while (!failed && Date.now() - pressedAt < 10_800) {
    failed = await t.page.evaluate(() => [...document.querySelectorAll(".toast")].some((node) => node.textContent.includes("批注没有挂上")));
    await t.sleep(250);
  }
  t.check(!failed, "no 批注没有挂上 in the 10 s after: the reply was the command's");
  frames = await reopen(t, helpers, site, doc);
  t.check(Boolean(frames), "opened again");
  if (!frames) return;
  t.check(await waitFor(t, async () => (await marksOf(frames.host)).length === 1, 6000), "marked once");
  at = await frameBox(frames.host);
  marks = await marksOf(frames.host);
  t.check(markOver(marks, at, await wordsAt(frames.inner, "a", 1, 0, 4)) && !markOver(marks, at, await wordsAt(frames.inner, "a", 0, 0, 4)), "shown again: still the second, never the first", JSON.stringify(marks));
  expectedErrors(t, "folderWebNoteAmbiguous");
}

const REPORT = (first) => `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>季度报告</title></head>
<body><h1>季度报告</h1>
<p id="one">${first}</p>
<p id="two">第二季度持平。</p>
<script>document.body.dataset.ready = "1";</script>
</body></html>
`;

export async function folderWebNoteRepoint(t, helpers) {
  const { waitFor } = helpers;
  await lightIfAsked(t);
  const site = await makeSite(t, "repointed");
  const file = path.join(site.root, "report.html");
  await write(file, REPORT("第一季度的销售额增长了百分之十二。"));
  const doc = await openSite(t, helpers, site);
  let frames = await webFrames(t, waitFor, site, doc);
  t.check(Boolean(frames), "opened");
  if (!frames) return;
  frames.doc = doc;
  t.check(await noteAt(t, waitFor, frames, ["#one", 0, 5, 8], "写成具体金额"), "the note kept");
  // Done by the Agent (gallery notes done: 已完成, W6): where it stands, which a new place never changes.
  const notesFile = path.join(t.root, "data", "documents", doc, "annotations.json");
  const kept = JSON.parse(await fs.readFile(notesFile, "utf8"));
  Object.assign(kept.items[0], { status: "resolved", resolvedAt: "2026-12-16T10:00:00.000Z" });
  await fs.writeFile(notesFile, JSON.stringify(kept));
  const [made] = kept.items;
  // The sentence rewritten outside: the note under 找不到原来的位置.
  await write(file, REPORT("第一季度的数字还在核对。"));
  frames = await shownAgain(t, waitFor, site, doc, frames.inner);
  t.check(Boolean(frames), "shown again with the new file");
  if (!frames) return;
  await openList(t, waitFor, (rows) => Array.isArray(rows));
  await t.page.evaluate(() => [...document.querySelectorAll(".annot-list .annot-tab")].find((node) => node.dataset.tab === "resolved")?.click());
  const lost = await openList(t, waitFor, (rows) => rows?.includes("head:找不到原来的位置"));
  t.check(lost?.[lost.indexOf("head:找不到原来的位置") + 1]?.includes("写成具体金额"), "listed apart", JSON.stringify(lost));
  await t.page.evaluate(() => [...document.querySelectorAll(".annot-list .menu-item")].find((node) => node.textContent.includes("写成具体金额"))?.click());
  const card = await waitFor(t, () => frames.host.evaluate(() => {
    const where = document.querySelector(".web-note-float .web-note-where");
    return where?.querySelector(".web-note-lost-quote")?.textContent === "销售额" && [...where.querySelectorAll(".ge-btn")].some((node) => node.textContent === "重新指定位置");
  }), 4000);
  t.check(card, "its card: the words it was on, 重新指定位置");
  await picture(t, "w2-5-lost-card");
  // 重新指定位置: the card says to select words, 批注 on for it; the words dragged over, let go: the note put there.
  await frames.host.evaluate(() => [...document.querySelectorAll(".web-note-float .web-note-where .ge-btn")].find((node) => node.textContent === "重新指定位置").click());
  t.check(await waitFor(t, () => frames.host.evaluate(() => document.querySelector(".web-note-float .web-note-lost-head")?.textContent === "在页面上选一段字，批注会挂到那里"), 3000), "its card says to select words");
  t.check(await notingNow(t), "批注 on for it");
  await picture(t, "w2-6-repoint");
  const words = await dragWords(t, frames, { selector: "#one", index: 0, from: 5, to: 7 });
  const moved = await waitFor(t, async () => (await notesOnDisk(t, doc))[0]?.anchor?.quote === "数字", 5000);
  const now = (await notesOnDisk(t, doc))[0];
  t.check(moved && now.text === "写成具体金额" && now.status === "resolved" && now.created === made.created && now.anchor.source?.line === 4, "on 数字: its text, status and creation as they were, its line", JSON.stringify(now));
  await frames.inner.evaluate(() => getSelection().removeAllRanges());
  t.check(await waitFor(t, async () => (await marksOf(frames.host)).length === 1, 5000), "marked");
  const at = await frameBox(frames.host);
  t.check(markOver(await marksOf(frames.host), at, words), "over 数字", JSON.stringify(await marksOf(frames.host)));
  t.check(await waitFor(t, () => frames.host.evaluate(() => !document.querySelector(".web-note-float .web-note-where") || document.querySelector(".web-note-float .web-note-where").hidden), 3000), "its card no longer says where it was");
  await picture(t, "w2-7-repointed");
  await t.press("Escape");
  // (The list may still be open, on 已完成; it reads the page again each second.)
  await openList(t, waitFor, (rows) => Array.isArray(rows));
  await t.page.evaluate(() => [...document.querySelectorAll(".annot-list .annot-tab")].find((node) => node.dataset.tab === "resolved" && !node.classList.contains("on"))?.click());
  const after = await openList(t, waitFor, (rows) => rows?.some((row) => row.includes("写成具体金额")) && !rows.some((row) => row.startsWith("head:")));
  t.check(!after?.some((row) => row.startsWith("head:")), "the list: no group any more", JSON.stringify(after));
  expectedErrors(t, "folderWebNoteRepoint");
}
