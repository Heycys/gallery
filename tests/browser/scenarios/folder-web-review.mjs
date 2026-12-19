import fs from "node:fs/promises";
import path from "node:path";
import { readPage } from "../../../src/formats/web-html/projection.mjs";
import { addShown, bubblesOf, cardTyping, dragWords, marksOf, noting, expectedErrors, lightIfAsked, makeSite, notesOnDisk, openSite, shot, webFrames, write } from "./folder-web.mjs";

// Where a plain page's 批注 stand (W6 of the plain-page annotate and edit work; docs/folders.md "Notes on
// a plain page"; src/shared/note-status.mjs). folderWebNoteReview: three notes; the reader changes a line in Gallery (the live
// preview's write, asked from its host page as 改字 asks it);
// 复制批注 says that change first (我已经直接改过的) and the three; the Agent rewrites the file and says two are done (gallery notes
// done): they are 已完成 at once (2026-12-16: no 待你确认), on the page (their marks paler) and in the list's tab of that name;
// 下一条 goes through them in the page's order, each one's card saying 已完成 with 恢复为未处理; 恢复为未处理 on one's card puts it
// back to open, and the next 复制批注 carries it, leaves the completed one out and says no change of the reader's again; gallery
// notes lists the open ones and counts the rest. With GALLERY_MF4_SHOTS=<folder> (GALLERY_MF4_LIGHT=1 or GALLERY_MF4_DARK=1) the
// pictures of it (w6-*.png).

const PAGE = ({ one, two, three, four }) => `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>季度报告</title></head>
<body><h1>季度报告</h1>
<p id="one">${one}</p>
<p id="two">${two}</p>
<p id="three">${three}</p>
<p id="four">${four}</p>
<script>document.body.dataset.ready = "1";</script>
</body></html>
`;
const FIRST = { one: "第一季度的销售额增长了百分之十二。", two: "第二季度持平，原因见附表。", three: "第三季度的毛利率下降。", four: "全年预算五万元。" };

const picture = async (t, name) => {
  if (!process.env.GALLERY_MF4_SHOTS) return;
  await t.sleep(350);
  await shot(t, name);
};
// Words of the element `selector`, from `from` to `to` of its first text, selected by a range of the page's own.
const selectAt = (inner, selector, from, to) => inner.evaluate(({ selector, from, to }) => {
  const text = document.querySelector(selector).firstChild;
  const range = document.createRange();
  range.setStart(text, from);
  range.setEnd(text, to);
  getSelection().removeAllRanges();
  getSelection().addRange(range);
}, { selector, from, to });
// A note on those words (hi-pick 80): 批注 on, the words dragged over, `words` typed into the card that opens, Esc, 批注 off;
// kept on the server.
async function noteAt(t, waitFor, frames, [selector, from, to], words) {
  if (!(await noting(t, waitFor, true))) return false;
  await dragWords(t, frames, { selector, from, to });
  if (!(await waitFor(t, () => cardTyping(frames.host), 3000))) return false;
  await t.page.keyboard.type(words);
  await t.press("Escape");
  const kept = await waitFor(t, async () => (await notesOnDisk(t, frames.doc)).some((item) => item.text === words), 5000);
  await noting(t, waitFor, false);
  await frames.inner.evaluate(() => getSelection().removeAllRanges());
  return kept;
}
// The page shown again after its file changed (another inner page than `old`).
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
// The workbench's list as it reads: its tabs (name:count, * the one chosen), 下一条, its heads and rows.
const listNow = (t) => t.page.evaluate(() => {
  const list = document.querySelector(".annot-list");
  if (!list) return null;
  return {
    tabs: [...list.querySelectorAll(".annot-tab")].map((node) => `${node.dataset.tab}:${node.querySelector(".annot-tab-n")?.textContent}${node.classList.contains("on") ? "*" : ""}`).join(" "),
    next: list.querySelector(".annot-next")?.textContent ?? null,
    rows: [...list.querySelectorAll(".menu-head, .menu-scroll .menu-item")].map((node) => (node.classList.contains("menu-head") ? `head:${node.textContent}` : node.querySelector(".mi-line")?.textContent ?? node.textContent)),
  };
});
const openList = async (t, waitFor, until = (list) => Boolean(list?.tabs)) => {
  await t.page.evaluate(() => { if (!document.querySelector(".annot-list")) document.querySelector(".annot-btn")?.click(); });
  await waitFor(t, async () => until(await listNow(t)), 5000);
  return listNow(t);
};
const closeList = async (t, waitFor) => {
  await t.page.evaluate(() => { if (document.querySelector(".annot-list")) document.querySelector(".annot-btn")?.click(); });
  await waitFor(t, () => t.page.evaluate(() => !document.querySelector(".annot-list")), 3000);
};
const press = (t, selector, words = "") => t.page.evaluate(({ selector, words }) => {
  const node = [...document.querySelectorAll(selector)].find((each) => each.textContent.includes(words));
  node?.click();
  return Boolean(node);
}, { selector, words });
// The card open over the page: its note, where it stands, what it says under its field.
const cardNow = (host) => host.evaluate(() => {
  const card = document.querySelector(".web-note-float .ge-note-card");
  if (!card || card.hidden) return null;
  const stand = card.querySelector(".ge-note-stand");
  return {
    id: card.dataset.note,
    text: card.querySelector("textarea").value,
    status: card.dataset.status ?? null,
    tick: !card.querySelector(".ge-note-tick").hidden,
    stand: stand && !stand.hidden ? stand.textContent : "",
  };
});
// 复制批注's words, caught from the clipboard's write.
const catchCopies = (t) => t.page.evaluate(() => {
  window.__copied = "";
  navigator.clipboard.write = async (items) => { window.__copied = await (await items[0].getType("text/plain")).text(); };
  navigator.clipboard.writeText = async (text) => { window.__copied = text; };
});
const copiedNow = (t) => t.page.evaluate(() => window.__copied);
// A text of the page written as the live preview writes it (the route's target for the version the page is served at, then its
// write: Gallery's origin, the token of the host page's config), asked from the host page itself: only a test asks it so.
const liveWrite = (host, ordinal, before, after) => host.evaluate(async ({ ordinal, before, after }) => {
  const config = JSON.parse(document.getElementById("gallery-web").textContent);
  const base = location.pathname.slice(0, location.pathname.indexOf("/generated/"));
  const post = async (body) => (await fetch(`${base}/__gallery/folder/web-edit`, { method: "POST", headers: { "Content-Type": "application/json", "X-Gallery-Token": config.edit.token }, body: JSON.stringify({ slug: config.slug, ...body }) })).json();
  const asked = await post({ action: "target", shown: config.notes.version, anchor: { quote: before, prefix: "", suffix: "", hint: null } });
  if (!asked?.version) return asked;
  return post({ action: "write", version: asked.version, request: `review-${Date.now().toString(36)}`, edits: [{ op: "text", ordinal, before, after }] });
}, { ordinal, before, after });

export async function folderWebNoteReview(t, helpers) {
  const { waitFor } = helpers;
  await lightIfAsked(t);
  const site = await makeSite(t, "reviewed");
  const file = path.join(site.root, "report.html");
  await write(file, PAGE(FIRST));
  const doc = await openSite(t, helpers, site);
  let frames = await webFrames(t, waitFor, site, doc);
  t.check(Boolean(frames), "opened");
  if (!frames) return;
  frames.doc = doc;
  t.check(await noteAt(t, waitFor, frames, ["#one", 5, 8], "写成具体金额"), "a note on 销售额");
  t.check(await noteAt(t, waitFor, frames, ["#three", 5, 8], "补上下降了多少"), "a note on 毛利率");
  t.check(await noteAt(t, waitFor, frames, ["#four", 4, 7], "换成准确数字"), "a note on 五万元");
  const ids = Object.fromEntries((await notesOnDisk(t, doc)).map((item) => [item.text, item.id]));
  const [sales, margin, budget] = [ids["写成具体金额"], ids["补上下降了多少"], ids["换成准确数字"]];
  t.check((await notesOnDisk(t, doc)).every((item) => item.status === "open"), "each open", JSON.stringify(await notesOnDisk(t, doc)));
  // Open: its card has 标为已完成 beside its delete.
  const [firstBubble] = await bubblesOf(t, frames);
  const inWindow = await (await frames.inner.frameElement()).boundingBox();
  await t.page.mouse.click(inWindow.x + firstBubble.x + firstBubble.w / 2, inWindow.y + firstBubble.y + firstBubble.h / 2);
  t.check(await waitFor(t, async () => (await cardNow(frames.host))?.tick === true, 3000), "an open note's card: 标为已完成 beside its delete", JSON.stringify(await cardNow(frames.host)));
  t.check(await frames.host.evaluate(() => document.querySelector(".web-note-float .ge-note-tick")?.getAttribute("aria-label")) === "标为已完成", "its name: 标为已完成");
  await t.press("Escape");

  // The reader's own change in Gallery (the live preview's write): #two's words.
  const ordinal = readPage(PAGE(FIRST)).texts.find((each) => each.value === FIRST.two)?.ordinal;
  const wrote = await liveWrite(frames.host, ordinal, FIRST.two, "第二季度持平。");
  t.check(wrote?.wrote === true, "the reader's words written by the live preview's write", JSON.stringify(wrote));
  t.check(await waitFor(t, async () => (await fs.readFile(file, "utf8")).includes(`<p id="two">第二季度持平。</p>`), 8000), "…in the file");
  // Not told to show them where they stand (no 改字 card did it): the page shown again with them.
  const live = await shownAgain(t, waitFor, site, doc, frames.inner);
  t.check(Boolean(live), "the live preview of the file now");
  if (!live) return;
  frames = live;

  // 复制批注: the reader's change first (its line, what it was and is), then the three.
  await catchCopies(t);
  let list = await openList(t, waitFor, (now) => now?.tabs === "open:3* resolved:0");
  t.check(list?.tabs === "open:3* resolved:0", "the list's tabs: 未处理 3, 已完成 0 (two tabs)", JSON.stringify(list));
  t.check(JSON.stringify(list?.rows) === JSON.stringify(["写成具体金额", "补上下降了多少", "换成准确数字"]), "the open ones in the page's order", JSON.stringify(list?.rows));
  t.check(await press(t, ".annot-list .menu-item", "复制批注"), "复制批注 pressed");
  t.check(await waitFor(t, async () => (await copiedNow(t)).includes("换成准确数字"), 6000), "copied", await copiedNow(t));
  const first = await copiedNow(t);
  const edited = first.indexOf("我已经直接改过的");
  t.check(edited >= 0 && edited < first.indexOf("写成具体金额") && /- 第 5 行：「[^」]*原因见附表[^」]*」→「[^」]*第二季度持平。[^」]*」/.test(first), "the reader's change said first: line 5, what it was and is", first);
  t.check(first.includes("补上下降了多少") && first.includes("写成具体金额"), "and the three notes");
  await closeList(t, waitFor);

  // The Agent rewrites the file and says two are done.
  const agent = PAGE({ ...FIRST, two: "第二季度持平。", one: "第一季度的销售额为 1,200 万元，增长了百分之十二。", three: "第三季度的毛利率有所下降。" });
  await write(file, agent);
  frames = (await shownAgain(t, waitFor, site, doc, frames.inner)) ?? frames;
  t.gallery("notes", "done", file, sales, margin);
  const completed = await waitFor(t, async () => (await notesOnDisk(t, doc)).filter((item) => item.status === "resolved").map((item) => item.id).sort().join() === [sales, margin].sort().join(), 8000);
  t.check(completed, "gallery notes done: those two 已完成 at once (resolved)", JSON.stringify(await notesOnDisk(t, doc)));
  const said0 = (await notesOnDisk(t, doc)).find((item) => item.id === sales);
  t.check(Boolean(said0?.resolvedAt && said0.reviewVersion), "when, and the version it was done on", JSON.stringify(said0));
  t.check((await notesOnDisk(t, doc)).length === 3, "none gone");
  // (Nothing of a resolved one drawn at rest since the user's 2026-12-17: neither its marks nor its marker; the open one's alone.)
  t.check(await waitFor(t, async () => (await bubblesOf(t, frames)).length === 1 && (await marksOf(frames.host)).length === 1, 8000), "the page hears it: their marks and bubbles put away", JSON.stringify({ bubbles: await bubblesOf(t, frames), marks: await marksOf(frames.host) }));

  // The list: 已完成 2; 下一条 goes through them in the page's order, each one's card saying 已完成.
  list = await openList(t, waitFor, (now) => now?.tabs === "open:1* resolved:2");
  t.check(list?.tabs === "open:1* resolved:2", "the tabs: 未处理 1, 已完成 2", JSON.stringify(list));
  t.check(await press(t, ".annot-list .annot-tab", "已完成"), "已完成 pressed");
  list = await openList(t, waitFor, (now) => now?.tabs === "open:1 resolved:2*");
  t.check(JSON.stringify(list?.rows) === JSON.stringify(["写成具体金额", "补上下降了多少"]), "its rows, in the page's order", JSON.stringify(list?.rows));
  await picture(t, "w6-1-list-tabs");
  const seen = [];
  for (let step = 0; step < 3; step++) {
    t.check(await press(t, ".annot-list .annot-next"), `下一条 ${step + 1}`);
    const want = step === 1 ? margin : sales;
    t.check(await waitFor(t, async () => (await cardNow(frames.host))?.id === want, 4000), `下一条 ${step + 1}: its card`, JSON.stringify(await cardNow(frames.host)));
    seen.push((await cardNow(frames.host))?.id);
  }
  t.check(JSON.stringify(seen) === JSON.stringify([sales, margin, sales]), "下一条: one by one in the page's order, then the first again", JSON.stringify(seen));
  const card = await cardNow(frames.host);
  t.check(card?.status === "resolved" && card.stand === "已完成恢复为未处理" && card.tick === false, "已完成 on its card, with 恢复为未处理; no 标为已完成", JSON.stringify(card));
  t.check((await listNow(t))?.next?.includes("1/2"), "下一条 says 1/2", JSON.stringify(await listNow(t)));
  await picture(t, "w6-2-done");

  // 恢复为未处理 on the other one's card: open again (the list open meanwhile: closing it takes a resolved one's card away).
  t.check(await press(t, ".annot-list .annot-next"), "下一条 to the other");
  t.check(await waitFor(t, async () => (await cardNow(frames.host))?.id === margin, 4000), "its card");
  t.check(await frames.host.evaluate(() => {
    const button = [...document.querySelectorAll(".web-note-float .ge-note-stand .ge-btn")].find((node) => node.textContent === "恢复为未处理");
    button?.click();
    return Boolean(button);
  }), "恢复为未处理 pressed");
  t.check(await waitFor(t, async () => (await notesOnDisk(t, doc)).find((item) => item.id === margin)?.status === "open", 5000), "恢复为未处理: open again", JSON.stringify(await notesOnDisk(t, doc)));
  t.check(await waitFor(t, async () => { const now = await cardNow(frames.host); return now?.status === "open" && now.tick && now.stand === ""; }, 3000), "its card open again: 标为已完成 back, nothing said", JSON.stringify(await cardNow(frames.host)));
  await picture(t, "w6-3-restore");
  await closeList(t, waitFor);
  await t.press("Escape");

  // 复制批注 again: the two open ones; the completed one left out, no change of the reader's again.
  await catchCopies(t);
  list = await openList(t, waitFor, (now) => now?.tabs?.startsWith("open:2"));
  t.check(list?.tabs === "open:2* resolved:1", "the tabs: 未处理 2, 已完成 1", JSON.stringify(list));
  t.check(await press(t, ".annot-list .menu-item", "复制批注"), "复制批注 pressed again");
  t.check(await waitFor(t, async () => (await copiedNow(t)).includes("换成准确数字"), 6000), "copied again");
  const second = await copiedNow(t);
  t.check(/建议：补上下降了多少\n/.test(second), "the one brought back, its suggestion", second);
  t.check(!second.includes("写成具体金额") && !second.includes("我已经直接改过的"), "the completed one left out; nothing of the reader's said again", second);
  await closeList(t, waitFor);
  // gallery notes: the open ones, the completed one counted.
  const said = t.gallery("notes", file);
  t.check(said.includes("有 2 条未处理的批注（另有 1 条已完成，--all 全部列出）") && !said.includes(sales), "gallery notes: the open ones, the completed one counted", said);
  t.check(budget && (await notesOnDisk(t, doc)).find((item) => item.id === budget)?.status === "open", "the third untouched");
  expectedErrors(t, "folderWebNoteReview");
}
