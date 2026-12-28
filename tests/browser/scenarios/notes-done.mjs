import fs from "node:fs/promises";
import path from "node:path";
import { cardTyping, dragWords, expectedErrors, frameBox, layerOf, makeSite, marksOf, notesOnDisk, noting, openSite, webFrames, write } from "./folder-web.mjs";
import { NAMES, caretIn, closeList, listNow, noteOn, openBoth, openList, pressTab, rowAction, wordsAt } from "./notes-align.mjs";
import { WITH_BODIES } from "../database-bodies.mjs";

// A note's card says where it stands (the 2026-12-17 check package: "Gallery 文档和 Markdown 的批注卡片也给「勾」和「恢复为未处理」"), and
// what is resolved is gone (the user's 2026-12-17, 58–61: “如果有两行及以上的话就放到删除按钮的下面”, “点击已完成就直接淡出消失就好”,
// “已完成的，光标停在对应的原文也不要再出现什么已完成卡片或什么高亮的任何提示”, “点击哪一个项就自动滚动到哪一个，然后列表选项卡不消失”;
// docs/editor.md "Cards in the margin", "Where each stands"; docs/folders.md "Where each stands"; docs/workbench.md the list).
// (标为已完成 on a card is called the check here: an empty square since 2026-12-26, its check drawn as it is pressed, notes-first.mjs)
// notesDoneCards  a Gallery document and a Markdown page: an open card's 标为已完成 left of its delete while its words are
//                 one line, to the pixel at deviceScaleFactor 1.25, 1.5 and 2 and the same on both pages, its tooltip; pressed, the
//                 card and its words' mark fade out together (frame by frame: its opacity only down, the other cards still, no
//                 已完成 said on it, its words in ge-note-going then in no mark) and it is resolved; the card below up into its room;
//                 its words under the pointer bring nothing (no card, no mark); the list's tabs 未处理 2 · 已完成 1; its row in 已完成
//                 brings it in front, the list still open, saying 已完成 with 恢复为未处理; another row puts it away, the list open;
//                 Esc closing the list, a press elsewhere, each put it away (an open one's left in front by Esc); 恢复为未处理 on it: open, drawn at rest again; 标为已完成 in
//                 the row's ··· fades it out the same; with no room its marker put away, its words bring nothing, its row brings its
//                 card by its words; a card whose words go to two lines at that width has its check under its delete, the field
//                 wider, its words not moving (deviceScaleFactor 1, 1.25, 1.5 and 2), and back left of it only once they are one line
//                 there again; Restore to open inside the card in English.
// notesDoneBlocks a resolved block anchor: no card, no bar, its blocks or its bar's lane under the pointer bring nothing; its row
//                 brings its card and its bar whole, the list open; an open block anchor's check fades its card and bar out; with no
//                 room no marker.
// notesDoneWeb    a plain page: the check where it stood; pressed, the card and its marks fade out together, its marker gone; a press on
//                 its words opens nothing; its row in 已完成 opens its card with its marker, the list open; Esc closing the list
//                 closes the card; 恢复为未处理: open, its marker back.
// notesDoneMeanwhile an Agent's done (gallery notes done's request) while the note's card is open, a Gallery document and a Markdown page:
//                 the card is never taller than it was and never moves (until 2026-12-25 it grew by 已完成 and 恢复为未处理 where it stood,
//                 32px, and by its words near the window's bottom went over them). Only looked at (its words pressed in the margin,
//                 its marker under the pointer with no room), it fades out as from its own check; being written, it stays as it
//                 was, its check on it, and goes as it closes; its words written on meanwhile, it is open again and stays.
// notesDoneWebMeanwhile the same on a plain page: the card a bubble's hover opened, one a press on its words opened, one written in.
// notesListCentre the list's row (open or resolved; words or blocks): the list stays open, its words at the middle of what shows of
//                 the page (the frame's window: the workbench's top bar is outside it), measured to the pixel on a Gallery document, a
//                 Markdown page, a plain page and in a database record's details; near the page's start or end as far as it goes.
// GALLERY_NOTES_DONE_SHOTS=<folder>: the pictures, light and dark, at deviceScaleFactor 2 (GALLERY_NOTES_DONE_SCALE another;
// GALLERY_NOTES_DONE_KINDS=md or html one page alone; GALLERY_NOTES_DONE_LANG=en the pictures in English).

const SHOTS = process.env.GALLERY_NOTES_DONE_SHOTS ?? "";
const KINDS = (process.env.GALLERY_NOTES_DONE_KINDS ?? "md,html").split(","); // one of the two pages alone (to take its pictures again)
const SCALE = Number(process.env.GALLERY_NOTES_DONE_SCALE ?? 2) || 2;
const LIGHT_DARK = ["light", "dark"];
const WIDE = { width: 1440, height: 900 };
const NARROW = { width: 1180, height: 900 };
// The measures (the centre's pixels on each kind of page), written next to the pictures and said in the scenario's checks.
const MEASURED = {};

// Five one-line paragraphs one after another: three notes' cards close enough that each pushes the next down.
const PARAS = ["第一段：项目按计划推进，接口联调完成。", "第二段：本周修了三个问题，登录超时最急。", "第三段：服务器扩容还没有批下来。", "第四段：准备发布候选版本。", "第五段：下周一开评审会。"];
const MD = ["# 周报", "", ...PARAS.flatMap((text) => [text, ""])].join("\n");
const htmlOf = (paras) => `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="gallery:format" content="1">
<title>周报</title>
</head>
<body>
<main class="doc-page" data-doc-id="draft">
  <header class="doc-header"><h1 class="doc-title">周报</h1></header>
${paras.map((text, index) => `  <p data-block-id="p${String(index + 1).padStart(7, "0")}">${text}</p>`).join("\n")}
</main>
</body>
</html>
`;
const HTML = htmlOf(PARAS);
// [name, the words it is on, what it says]
const NOTES = [["A", "接口联调完成", "写清是谁做的"], ["B", "登录超时", "补上超时多久"], ["C", "服务器扩容", "催一下审批"]];
const textOf = (name) => NOTES.find((note) => note[0] === name)[2];

async function shoot(t, name) {
  if (!SHOTS) return;
  await fs.mkdir(SHOTS, { recursive: true });
  for (const value of LIGHT_DARK) {
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value }]);
    await t.sleep(450);
    await t.page.screenshot({ path: path.join(SHOTS, `${name}-${value}.png`) });
  }
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  await t.sleep(200);
}
const away = async (t) => {
  await t.page.mouse.move(200, 860, { steps: 4 });
  await t.sleep(900);
};
const listOpen = (t) => t.page.evaluate(() => Boolean(document.querySelector(".annot-list")));
// A row of the list pressed by the pointer (its words), the list's own tab chosen first.
async function pressRow(t, tab, words) {
  await pressTab(t, tab);
  await t.sleep(250);
  const at = await t.page.evaluate((words) => {
    const node = [...document.querySelectorAll(".annot-list .menu-scroll .menu-item")].find((each) => each.textContent.includes(words));
    if (!node) return null;
    node.scrollIntoView({ block: "nearest" });
    const rect = node.getBoundingClientRect();
    return { x: rect.left + 40, y: rect.top + rect.height / 2 };
  }, words);
  if (!at) return false;
  await t.page.mouse.move(at.x, at.y, { steps: 2 });
  await t.page.mouse.click(at.x, at.y);
  await t.sleep(500);
  return true;
}

// The cards the page draws (by their words): their box (window coordinates of the frame), whether resolved, in front, the check
// under the delete (low); their check, delete and 恢复为未处理 (box, opacity, name, shown), the field's box, the face's opacity, what
// is said under the field; the first line's top of each note's words; the markers (by note id); the marks.
const looksOf = (frame) => frame.evaluate((notes) => {
  const box = (node) => { if (!node) return null; const rect = node.getBoundingClientRect(); return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, width: rect.width, height: rect.height }; };
  const shows = (node) => Boolean(node) && node.getClientRects().length > 0 && getComputedStyle(node).display !== "none" && getComputedStyle(node).visibility !== "hidden";
  const control = (node) => (node ? { ...box(node), opacity: getComputedStyle(node).opacity, label: node.getAttribute("aria-label"), shown: shows(node), tabindex: node.getAttribute("tabindex") } : null);
  const cards = {};
  for (const node of document.querySelectorAll(".ge-note-card")) {
    if (!shows(node)) continue;
    const field = node.querySelector("textarea");
    const value = field?.value ?? "";
    const name = notes.find((note) => value.startsWith(note[2]))?.[0] ?? value;
    const stand = node.querySelector(".ge-note-stand");
    const back = [...node.querySelectorAll(".ge-note-stand .ge-btn")].find((each) => shows(each));
    cards[name] = { ...box(node), id: node.dataset.note, done: node.hasAttribute("data-done"), front: node.hasAttribute("data-front"), low: node.hasAttribute("data-low"), status: node.dataset.status ?? null,
      opacity: Number(getComputedStyle(node).opacity), faceBg: getComputedStyle(node.querySelector(".ge-note-face")).backgroundColor, ink: getComputedStyle(field).color,
      field: { ...box(field), scrollTop: field.scrollTop, clientLeft: field.clientLeft }, tick: control(node.querySelector(".ge-note-tick")), erase: control(node.querySelector(".ge-note-delete")),
      stand: stand && shows(stand) ? stand.textContent : "", back: back ? { ...control(back), text: back.textContent } : null };
  }
  const anchors = {};
  for (const [name, words] of notes) {
    const walker = document.createTreeWalker(document.querySelector("main"), NodeFilter.SHOW_TEXT);
    for (let node; (node = walker.nextNode());) {
      const at = node.data.indexOf(words);
      if (at < 0) continue;
      const range = document.createRange();
      range.setStart(node, at);
      range.setEnd(node, at + 1);
      const line = range.getBoundingClientRect();
      anchors[name] = line.top + line.height / 2;
      break;
    }
  }
  const markers = [...document.querySelectorAll(".ge-note-marker")].filter(shows).map((node) => ({ id: node.dataset.note, ...box(node), hot: node.hasAttribute("data-hot"), done: node.hasAttribute("data-done") }));
  const marks = Object.fromEntries(["ge-note-going", "ge-note", "ge-note-hot"].map((name) => [name, [...(CSS.highlights.get(name) ?? [])].map((range) => range.toString())]));
  const bars = [...document.querySelectorAll(".ge-note-bar")].filter(shows).map((node) => ({ ...box(node), hot: node.hasAttribute("data-hot") }));
  return { cards, anchors, markers, marks, bars, margin: document.querySelector(".ge-note-layer")?.hasAttribute("data-margin") ?? false };
}, NOTES);
const marked = (looks, words) => Object.values(looks.marks).some((list) => list.includes(words));

// The default layout (shared/annotations.mjs cardTops with none in front) of `names`' cards, by their anchors (the middle of their first
// line) and heights: each with its own first line level with it, pushed down by the one above with 10 between.
function defaultTops(looks, names, heights) {
  const order = names.slice().sort((a, b) => looks.anchors[a] - looks.anchors[b]);
  const tops = {};
  let floor = -Infinity;
  for (const name of order) {
    tops[name] = Math.max(looks.anchors[name] - 19, floor);
    floor = tops[name] + heights[name] + 10;
  }
  return tops;
}
const near = (a, b, within = 1) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= within;

// Where a frame's element is in the workbench, its middle (or `dx` from its left).
async function pointAt(frame, rect, dx = null) {
  const box = await (await frame.frameElement()).boundingBox();
  return { x: box.x + (dx === null ? rect.left + rect.width / 2 : rect.left + dx), y: box.y + rect.top + rect.height / 2 };
}
async function moveTo(t, frame, rect, { dx = null, steps = 4 } = {}) {
  const at = await pointAt(frame, rect, dx);
  await t.page.mouse.move(at.x, at.y, { steps });
  return at;
}
async function hoverWords(t, frame, words, steps = 4) {
  const at = await wordsAt(frame, words);
  await t.page.mouse.move((at.left + at.right) / 2, at.top, { steps });
}

// Frame by frame (requestAnimationFrame, for `ms`), the card whose words start `value` (`selector` the cards'): whether it is drawn,
// its opacity, its box, what is said under its field, whether it says 已完成; the other cards' tops; the marks of `words`. Read by traced().
const trace = (frame, { value, words = "", ms = 1500, selector = ".ge-note-card" }) => frame.evaluate(({ value, words, ms, selector }) => {
  const card = [...document.querySelectorAll(selector)].find((node) => node.querySelector("textarea")?.value.startsWith(value));
  const others = [...document.querySelectorAll(selector)].filter((node) => node !== card && node.getClientRects().length);
  const frames = [];
  window.__fadeTrace = frames;
  window.__fadeTraceDone = false;
  const start = performance.now();
  const marksOf = () => ["ge-note-going", "ge-note", "ge-note-hot"].filter((name) => [...(CSS.highlights.get(name) ?? [])].some((range) => range.toString() === words));
  const step = () => {
    const shown = Boolean(card?.isConnected && card.getClientRects().length && !card.hidden);
    const stand = card?.querySelector(".ge-note-stand");
    const rect = shown ? card.getBoundingClientRect() : null;
    frames.push({ t: Math.round(performance.now() - start), shown, opacity: shown ? Number(getComputedStyle(card).opacity) : null, box: rect && [rect.left, rect.top, rect.width, rect.height].map((value) => Math.round(value * 10) / 10).join(), said: stand && !stand.hidden ? stand.textContent : "",
      done: Boolean(card?.hasAttribute("data-done")), others: others.map((node) => (node.isConnected ? Math.round(node.getBoundingClientRect().top * 100) / 100 : null)), marks: words ? marksOf() : [] });
    if (performance.now() - start < ms) requestAnimationFrame(step);
    else window.__fadeTraceDone = true;
  };
  requestAnimationFrame(step);
  return Boolean(card);
}, { value, words, ms, selector });
// (Once it is done, or 150ms of frames after the card went, the machine as busy as it may be.)
const traced = (frame) => frame.evaluate(() => new Promise((resolve) => {
  const start = performance.now();
  const look = () => {
    const frames = window.__fadeTrace ?? [];
    const gone = frames.find((each) => !each.shown);
    if (window.__fadeTraceDone || (gone && frames.at(-1).t - gone.t >= 150) || performance.now() - start > 4000) resolve(frames);
    else setTimeout(look, 50);
  };
  look();
}));
// What a fade's frames say: it fades (opacity only down, from about 1 to under 0.1 while drawn), is gone `by` ms after it began to
// fade (the press itself may wait on a busy machine), none of the others moving while it is drawn, nothing of 已完成 said on it meanwhile.
function fadeOf(frames, by = 400) {
  const drawn = frames.filter((each) => each.shown);
  const gone = frames.find((each) => !each.shown);
  const began = drawn.find((each) => each.opacity < 0.999) ?? gone;
  const down = drawn.every((each, index) => index === 0 || each.opacity <= drawn[index - 1].opacity + 0.001);
  const still = drawn.every((each) => JSON.stringify(each.others) === JSON.stringify(drawn[0].others));
  return {
    fades: drawn.length >= 2 && drawn[0].opacity >= 0.85 && down && drawn.some((each) => each.opacity < 0.5),
    goneBy: gone ? gone.t - began.t : Infinity,
    gone: Boolean(gone) && gone.t - began.t <= by && frames.slice(frames.indexOf(gone)).every((each) => !each.shown),
    still,
    quiet: drawn.every((each) => each.said === "" && !each.done),
    boxes: [...new Set(drawn.map((each) => each.box))], // one: it neither grew nor moved
    steps: drawn.map((each) => `${each.t}:${each.opacity.toFixed(2)}`).join(" "),
  };
}

// A Gallery document's or a Markdown page's, `kind`: notes A, B and C made the reader's way, B's put through all of it.
async function cardsOf(t, context, at, kind) {
  const { waitFor } = context;
  await t.page.setViewport({ ...WIDE, deviceScaleFactor: SHOTS ? SCALE : 1 });
  let frame = await at.open(kind);
  if (!frame) return null;
  for (const [, words, text] of NOTES) await noteOn(t, context, at, kind, frame, { words, text });
  const ids = Object.fromEntries(await Promise.all(NOTES.map(async ([name, , text]) => [name, (await at.byText(kind, text))?.id ?? null])));
  frame = await at.open(kind);
  const three = await waitFor(t, async () => { const now = await looksOf(frame); return now.margin && ["A", "B", "C"].every((name) => now.cards[name]); }, 8000);
  t.check(three, `${kind}: three cards in the margin`, JSON.stringify(await looksOf(frame)));
  if (!three) return null;
  await away(t);
  const rest = await looksOf(frame);
  const heights = Object.fromEntries(Object.entries(rest.cards).map(([name, card]) => [name, card.height]));
  t.check(["A", "B", "C"].every((name) => near(rest.cards[name].top, defaultTops(rest, ["A", "B", "C"], heights)[name])), `${kind}: at rest the default layout, B and C pushed down`, JSON.stringify({ rest, want: defaultTops(rest, ["A", "B", "C"], heights) }));
  t.check(rest.cards.C.top > rest.anchors.C - 19 + 1, `${kind}: C pushed down by B (what putting B away gives back)`, JSON.stringify(rest));
  await shoot(t, `${kind}-1-open-rest`);

  // B's card under the pointer: 标为已完成 (the check) left of its delete, its words one line.
  await moveTo(t, frame, rest.cards.B, { dx: 40 });
  await t.sleep(400);
  let now = await looksOf(frame);
  const card = now.cards.B;
  await shoot(t, `${kind}-2-open-card-hover`);
  t.check(card?.tick?.shown && card.tick.opacity === "1" && card.tick.label === "标为已完成" && card.tick.tabindex === "-1" && !card.low, `${kind}: an open card under the pointer has 标为已完成, left of its delete (one line)`, JSON.stringify(card));
  const offsets = [];
  if (card?.tick && card.erase) {
    for (const scale of [1.25, 1.5, 2]) {
      await t.page.setViewport({ ...WIDE, deviceScaleFactor: scale });
      await t.sleep(400);
      await moveTo(t, frame, (await looksOf(frame)).cards.B ?? card, { dx: 40, steps: 1 });
      await t.sleep(300);
      const each = (await looksOf(frame)).cards.B;
      if (each?.tick && each.erase) offsets.push({ scale, tickRight: +(each.right - each.tick.right).toFixed(2), tickTop: +(each.tick.top - each.top).toFixed(2), eraseRight: +(each.right - each.erase.right).toFixed(2), eraseTop: +(each.erase.top - each.top).toFixed(2), gap: +(each.erase.left - each.tick.right).toFixed(2), size: each.tick.width });
    }
    await t.page.setViewport({ ...WIDE, deviceScaleFactor: SHOTS ? SCALE : 1 });
    await t.sleep(400);
  }
  // A plain page's card stands its check 33px from its right, 7 from its top, its delete 7 and 7 (web-notes.mjs, card.mjs): the margin's card the same, its 1px border counted.
  t.check(offsets.length === 3 && offsets.every((each) => near(each.tickRight, 33, 0.5) && near(each.tickTop, 7, 0.5) && near(each.eraseRight, 7, 0.5) && near(each.eraseTop, 7, 0.5) && near(each.gap, 2, 0.5) && each.size === 24), `${kind}: the check 2px left of the delete, where a plain page's card has it (deviceScaleFactor 1.25, 1.5, 2)`, JSON.stringify(offsets));
  const tickBox = (await looksOf(frame)).cards.B?.tick;
  const restNow = await looksOf(frame);
  if (tickBox?.shown) {
    await moveTo(t, frame, tickBox, { steps: 3 });
    const tip = await waitFor(t, () => frame.evaluate(() => [...document.querySelectorAll(".ge-tip")].some((node) => node.textContent === "标为已完成")), 2500);
    t.check(tip, `${kind}: its tooltip 标为已完成`);
    await shoot(t, `${kind}-2b-open-tick-tooltip`);
    // Pressed (the pointer's own click): the card and its words' mark fade out at once, together; nothing of 已完成 said on it.
    await trace(frame, { value: textOf("B"), words: "登录超时", ms: 2500 });
    const spot = await pointAt(frame, tickBox);
    await t.page.mouse.click(spot.x, spot.y);
    if (SHOTS) {
      await t.sleep(30);
      await t.page.screenshot({ path: path.join(SHOTS, `${kind}-3-fading-light.png`) }); // (as near the middle of the fade as a picture is taken)
    }
  } else {
    t.check(false, `${kind}: no check to press`);
    await at.route(kind, "POST", { body: { resolve: [ids.B] } }); // what it would have done (the pictures go on)
  }
  t.check(await waitFor(t, async () => (await at.byText(kind, textOf("B")))?.status === "resolved", 5000), `${kind}: the check pressed, B resolved`, JSON.stringify(await at.byText(kind, textOf("B"))));
  await t.sleep(1000);
  const frames = await traced(frame);
  const fade = fadeOf(frames);
  MEASURED[`${kind} fade`] = fade.steps;
  t.check(fade.fades && fade.gone, `${kind}: the card fades out and is gone (${fade.steps}; gone at ${fade.goneBy}ms)`, JSON.stringify(frames.slice(0, 30)));
  t.check(fade.still, `${kind}: the other cards stand still while it fades`, JSON.stringify(frames.slice(0, 30).map((each) => each.others)));
  t.check(fade.quiet, `${kind}: nothing of 已完成 said on it as it goes`, JSON.stringify(frames.slice(0, 30)));
  const first = frames.findIndex((each) => each.marks.join() === "ge-note-going");
  t.check(first >= 0 && frames.slice(first).every((each) => each.marks.length === 0 || each.marks.join() === "ge-note-going") && frames.at(-1).marks.length === 0, `${kind}: its words' mark fades with it (ge-note-going), then none`, JSON.stringify(frames.map((each) => each.marks.join("+"))));

  // Gone: C up where the default layout has it with B out, A where it was.
  await away(t);
  now = await looksOf(frame);
  const without = defaultTops(now, ["A", "C"], heights);
  t.check(!now.cards.B, `${kind}: a resolved one's card put away`, JSON.stringify(Object.keys(now.cards)));
  t.check(near(now.cards.A?.top, rest.cards.A.top) && near(now.cards.C?.top, without.C) && now.cards.C.top < rest.cards.C.top - 5, `${kind}: C up into its room, A where it was`, JSON.stringify({ was: rest.cards, now: now.cards, want: without }));
  t.check(!marked(now, "登录超时") && now.marks["ge-note"].length === 2, `${kind}: its words marked no more, the others' as before`, JSON.stringify(now.marks));
  await shoot(t, `${kind}-4-done-rest`);
  // Its words under the pointer: nothing (no card, no mark).
  await hoverWords(t, frame, "登录超时");
  await t.sleep(800);
  now = await looksOf(frame);
  t.check(!now.cards.B && !marked(now, "登录超时") && near(now.cards.C?.top, without.C), `${kind}: its words under the pointer bring nothing`, JSON.stringify({ cards: now.cards, marks: now.marks }));
  await shoot(t, `${kind}-5-done-words-hover`);
  await away(t);

  // The list: 未处理 2 · 已完成 1; B's row in 已完成: in front, saying 已完成 with 恢复为未处理, the list open.
  await openList(t, context);
  t.check(await waitFor(t, async () => (await listNow(t))?.tabs === "open:2* resolved:1", 5000), `${kind}: the list's tabs 未处理 2, 已完成 1`, JSON.stringify(await listNow(t)));
  await pressRow(t, "resolved", textOf("B"));
  t.check(await waitFor(t, async () => (await looksOf(frame)).cards.B?.front === true, 4000), `${kind}: its row in 已完成 brings its card out in front`, JSON.stringify((await looksOf(frame)).cards));
  await t.sleep(400);
  now = await looksOf(frame);
  t.check(await listOpen(t), `${kind}: the list still open`);
  // Beside its words in the margin, or (the list open over its place there, the 2026-12-17 visual check) aside of the list by its
  // words, as with no room: under its words' line, clear of the list.
  const clear = await underList(t, frame, textOf("B"));
  const byWords = clear.card?.aside ? clear.card.top - (await (await frame.frameElement()).boundingBox()).y >= now.anchors.B + 4 && clear.card.top - (await (await frame.frameElement()).boundingBox()).y <= now.anchors.B + 30 : near(now.cards.B?.top, now.anchors.B - 19);
  t.check(now.cards.B?.done && now.cards.B.stand === "已完成恢复为未处理" && byWords && clear.covered === 0 && clear.markersUnder.length === 0 && now.marks["ge-note-hot"].includes("登录超时"), `${kind}: in front by its words, clear of the list (the other cards it covers put away), 已完成 with 恢复为未处理, its words lit`, JSON.stringify({ card: now.cards.B, clear, anchor: now.anchors.B, marks: now.marks }));
  await shoot(t, `${kind}-6-done-front-list-open`);
  // Another row: B put away, that one in front, the list open.
  await pressRow(t, "open", textOf("A"));
  t.check(await waitFor(t, async () => { const each = await looksOf(frame); return !each.cards.B && each.cards.A?.front === true; }, 3000) && (await listOpen(t)), `${kind}: another row: B put away, A in front, the list open`, JSON.stringify((await looksOf(frame)).cards));
  // Esc: the list closed, open A left in front (as when a row's press closed the list), back among the others at a press elsewhere.
  await t.page.keyboard.press("Escape");
  t.check(await waitFor(t, async () => !(await listOpen(t)) && (await looksOf(frame)).cards.A?.front === true, 3000), `${kind}: Esc closes the list, open A left in front`, JSON.stringify((await looksOf(frame)).cards));
  await caretIn(t, frame, "第四段");
  t.check(await waitFor(t, async () => !(await looksOf(frame)).cards.A?.front, 3000), `${kind}: a press elsewhere, A back`, JSON.stringify((await looksOf(frame)).cards));
  // B's row again, then Esc: put away with the list.
  await openList(t, context);
  await pressRow(t, "resolved", textOf("B"));
  await waitFor(t, async () => (await looksOf(frame)).cards.B?.front === true, 3000);
  await t.page.keyboard.press("Escape");
  t.check(await waitFor(t, async () => !(await listOpen(t)) && !(await looksOf(frame)).cards.B, 3000), `${kind}: its row, then Esc: the list closed, B put away`, JSON.stringify((await looksOf(frame)).cards));
  // B's row again, then a press elsewhere: put away, the list closed.
  await openList(t, context);
  await pressRow(t, "resolved", textOf("B"));
  await waitFor(t, async () => (await looksOf(frame)).cards.B?.front === true, 3000);
  await caretIn(t, frame, "第四段");
  t.check(await waitFor(t, async () => !(await listOpen(t)) && !(await looksOf(frame)).cards.B, 3000), `${kind}: its row, then a press elsewhere: B put away, the list closed`, JSON.stringify((await looksOf(frame)).cards));

  // 恢复为未处理 on it (from its row): open, drawn at rest again, C back down.
  await openList(t, context);
  await pressRow(t, "resolved", textOf("B"));
  await waitFor(t, async () => Boolean((await looksOf(frame)).cards.B?.back), 3000);
  now = await looksOf(frame);
  if (now.cards.B?.back) {
    const spot = await pointAt(frame, now.cards.B.back);
    await t.page.mouse.click(spot.x, spot.y);
  } else await at.route(kind, "POST", { body: { reopen: [ids.B] } });
  t.check(await waitFor(t, async () => (await at.byText(kind, textOf("B")))?.status === "open", 5000), `${kind}: 恢复为未处理 pressed, B open`, JSON.stringify(await at.byText(kind, textOf("B"))));
  await t.sleep(400);
  now = await looksOf(frame);
  t.check(now.cards.B && !now.cards.B.done && now.cards.B.tick?.shown && now.cards.B.stand === "", `${kind}: its card open again, 标为已完成 back on it`, JSON.stringify(now.cards.B));
  await t.page.keyboard.press("Escape");
  await caretIn(t, frame, "第五段");
  await away(t);
  now = await looksOf(frame);
  t.check(near(now.cards.B?.top, rest.cards.B.top) && near(now.cards.C?.top, rest.cards.C.top) && now.marks["ge-note"].includes("登录超时"), `${kind}: drawn at rest again, C back down, its words marked`, JSON.stringify({ was: rest.cards, now: now.cards, marks: now.marks }));

  // 标为已完成 in the list's row (its card drawn): it fades out as from its check.
  await openList(t, context);
  await trace(frame, { value: textOf("B"), words: "登录超时", ms: 2500 });
  const pressed = await rowAction(t, context, textOf("B"), "标为已完成");
  t.check(pressed === true && (await waitFor(t, async () => (await at.byText(kind, textOf("B")))?.status === "resolved", 5000)), `${kind}: 标为已完成 in its row`, JSON.stringify(pressed));
  await t.sleep(1000);
  const listed = fadeOf(await traced(frame), 1200);
  t.check(listed.fades && listed.gone && listed.quiet, `${kind}: from the row, it fades out the same (${listed.steps})`, JSON.stringify(await traced(frame)));
  if (await listOpen(t)) await closeList(t, context);
  await away(t);
  now = await looksOf(frame);
  t.check(!now.cards.B && near(now.cards.C?.top, without.C), `${kind}: resolved from the list, its card put away the same`, JSON.stringify(now.cards));

  // With no room: its marker put away the same; its words bring nothing; its row brings its card by its words.
  await t.page.setViewport({ ...NARROW, deviceScaleFactor: SHOTS ? SCALE : 1 });
  const folded = await waitFor(t, async () => { const each = await looksOf(frame); return !each.margin && each.markers.length >= 2; }, 6000);
  await away(t);
  now = await looksOf(frame);
  t.check(folded && now.markers.map((marker) => marker.id).sort().join() === [ids.A, ids.C].sort().join() && !marked(now, "登录超时"), `${kind}: with no room, the resolved one's marker put away, its words unmarked, the others there`, JSON.stringify(now.markers));
  await shoot(t, `${kind}-8-narrow-done-rest`);
  await hoverWords(t, frame, "登录超时");
  await t.sleep(800);
  now = await looksOf(frame);
  t.check(!now.markers.some((marker) => marker.id === ids.B) && !now.cards.B && !marked(now, "登录超时"), `${kind}: with no room, its words under the pointer bring nothing`, JSON.stringify({ markers: now.markers, cards: now.cards }));
  await shoot(t, `${kind}-9-narrow-done-words-hover`);
  await away(t);
  await openList(t, context);
  await pressRow(t, "resolved", textOf("B"));
  // (Its marker out with it, or put away under the list open over it: none half out at the list's edge.)
  const markerB = () => frame.evaluate((id) => { const node = document.querySelector(`.ge-note-marker[data-note="${id}"]`); return node ? { hot: node.hasAttribute("data-hot"), under: node.hasAttribute("data-under") } : null; }, ids.B);
  t.check(await waitFor(t, async () => { const each = await looksOf(frame); const marker = await markerB(); return Boolean(each.cards.B?.back) && Boolean(marker?.hot || marker?.under); }, 3000) && (await listOpen(t)), `${kind}: with no room, its row brings its card by its words and its marker, the list open`, JSON.stringify({ looks: await looksOf(frame), marker: await markerB() }));
  const narrowClear = await underList(t, frame, textOf("B"));
  t.check(narrowClear.covered === 0 && narrowClear.markersUnder.length === 0, `${kind}: with no room, its card clear of the list, no marker half under it`, JSON.stringify(narrowClear));
  await shoot(t, `${kind}-10-narrow-done-from-list`);
  await t.page.keyboard.press("Escape");
  t.check(await waitFor(t, async () => { const each = await looksOf(frame); return !each.cards.B && !each.markers.some((one) => one.id === ids.B); }, 3000), `${kind}: with no room, Esc: marker and card put away`, JSON.stringify(await looksOf(frame)));
  await t.page.setViewport({ ...WIDE, deviceScaleFactor: SHOTS ? SCALE : 1 });
  await t.sleep(600);

  // Two lines (58): A's words written on until they are two lines at the width that leaves its check left of its delete: the check under
  // the delete, on the second line, the field as wide as with none; its words not moving; back left of it only once one line there.
  const lines = [];
  for (const scale of [1, 1.25, 1.5, 2]) {
    await t.page.setViewport({ ...WIDE, deviceScaleFactor: scale });
    await t.sleep(500);
    await away(t);
    const a = (await looksOf(frame)).cards.A;
    if (!a) continue;
    await moveTo(t, frame, a.field, { dx: a.field.width - 4, steps: 2 });
    await t.page.mouse.click(...Object.values(await pointAt(frame, a.field, a.field.width - 4)));
    await t.page.keyboard.press("End");
    const each = { scale, typed: 0, switched: null };
    let before = (await looksOf(frame)).cards.A;
    for (let step = 0; step < 30 && !each.switched; step++) {
      await t.page.keyboard.sendCharacter("长");
      each.typed += 1;
      const after = (await looksOf(frame)).cards.A;
      if (after?.low && !before.low) {
        each.switched = {
          fieldLeft: +(after.field.left - before.field.left).toFixed(2), fieldTop: +(after.field.top - before.field.top).toFixed(2), scroll: after.field.scrollTop,
          wider: +(after.field.width - before.field.width).toFixed(2), tickRight: +(after.right - after.tick.right).toFixed(2), tickTop: +(after.tick.top - after.top).toFixed(2),
          eraseTop: +(after.erase.top - after.top).toFixed(2), under: +(after.tick.top - after.erase.bottom).toFixed(2), height: after.field.height,
        };
      }
      before = after;
    }
    // Two more, then two taken off: still under it (two lines at the narrower width); then off until one line there: left of it again.
    await t.page.keyboard.sendCharacter("长");
    await t.page.keyboard.sendCharacter("长");
    await t.page.keyboard.press("Backspace");
    await t.page.keyboard.press("Backspace");
    each.stays = Boolean((await looksOf(frame)).cards.A?.low);
    if (scale === (SHOTS ? SCALE : 1) && SHOTS) {
      await moveTo(t, frame, (await looksOf(frame)).cards.A, { dx: 40, steps: 1 });
      await t.sleep(300);
      // At the bound (one line at the field's width with no check, two with it left of the delete): the check under it and a line
      // empty; and the other way of it, the check left of the delete and the words on two lines. Both for the user to choose from
      // (the 2026-12-17 visual check).
      await shoot(t, `${kind}-11b-bound-check-under-one-line`);
      await frame.evaluate((text) => {
        const card = [...document.querySelectorAll(".ge-note-card")].find((node) => node.querySelector("textarea")?.value.startsWith(text));
        const field = card?.querySelector("textarea");
        if (!field) return;
        card.removeAttribute("data-low");
        field.style.height = "22px";
        field.style.height = `${field.scrollHeight}px`;
      }, textOf("A"));
      await t.sleep(200);
      await shoot(t, `${kind}-11c-bound-check-left-two-lines`);
      await t.page.keyboard.sendCharacter("长");
      await t.page.keyboard.press("Backspace");
      // Two lines indeed.
      for (let step = 0; step < 8; step++) await t.page.keyboard.sendCharacter("长");
      await t.sleep(300);
      await shoot(t, `${kind}-11-two-lines-check-under-delete`);
      for (let step = 0; step < 8; step++) await t.page.keyboard.press("Backspace");
      await t.sleep(200);
    }
    await t.page.keyboard.press("Backspace");
    each.back = !(await looksOf(frame)).cards.A?.low;
    const left = (await looksOf(frame)).cards.A;
    each.backAt = left ? { tickRight: +(left.right - left.tick.right).toFixed(2), tickTop: +(left.tick.top - left.top).toFixed(2) } : null;
    for (let step = 0; step < each.typed - 1; step++) await t.page.keyboard.press("Backspace");
    await t.page.keyboard.press("Escape");
    lines.push(each);
  }
  MEASURED[`${kind} two lines`] = lines;
  t.check(lines.length === 4 && lines.every((each) => each.switched && each.switched.fieldLeft === 0 && each.switched.fieldTop === 0 && each.switched.scroll === 0), `${kind}: two lines: the field does not move as its check goes under the delete (deviceScaleFactor 1, 1.25, 1.5, 2)`, JSON.stringify(lines));
  t.check(lines.every((each) => each.switched && near(each.switched.wider, 26, 0.5) && near(each.switched.tickRight, 7, 0.5) && near(each.switched.tickTop, 29, 0.5) && near(each.switched.eraseTop, 7, 0.5) && each.switched.height >= 44), `${kind}: two lines: the check under the delete on the second line, the field 26px wider`, JSON.stringify(lines));
  t.check(lines.every((each) => each.stays && each.back && near(each.backAt?.tickRight, 33, 0.5) && near(each.backAt?.tickTop, 7, 0.5)), `${kind}: under it while two lines at the narrower width, left of the delete again at one`, JSON.stringify(lines));
  await t.page.setViewport({ ...WIDE, deviceScaleFactor: SHOTS ? SCALE : 1 });
  await t.sleep(500);
  return { rest, offsets, lines, fade: fade.steps };
}

export async function notesDoneCards(t, context) {
  const at = await openBoth(t, context, "notes-done", { [NAMES.md]: MD, [NAMES.html]: HTML });
  const looks = {};
  for (const kind of KINDS) looks[kind] = await cardsOf(t, context, at, kind);
  if (SHOTS) await fs.writeFile(path.join(SHOTS, "cards.json"), JSON.stringify(looks, null, 2));
  // The same on both pages (one system): the check where it stands, at each scale.
  if (looks.md && looks.html) {
    t.check(JSON.stringify(looks.md.offsets) === JSON.stringify(looks.html.offsets), "the check where it stands the same on both pages", JSON.stringify({ md: looks.md.offsets, html: looks.html.offsets }));
    const placed = (each) => each.lines.map((one) => JSON.stringify({ scale: one.scale, ...one.switched, height: undefined }));
    t.check(JSON.stringify(placed(looks.md)) === JSON.stringify(placed(looks.html)), "the check under the delete the same on both pages", JSON.stringify({ md: looks.md.lines, html: looks.html.lines }));
  }
  // English: 恢复为未处理's words (Restore to open) in the card's width, from the list's row.
  await t.page.evaluate(() => localStorage.setItem("gallery:language", "en"));
  for (const kind of KINDS) {
    const frame = await at.open(kind);
    if (!frame) continue;
    await context.waitFor(t, async () => Object.keys((await looksOf(frame)).cards).length >= 2, 6000);
    await openList(t, context);
    await pressRow(t, "resolved", textOf("B"));
    await context.waitFor(t, async () => Boolean((await looksOf(frame)).cards.B?.back), 3000);
    const card = (await looksOf(frame)).cards.B;
    t.check(card?.back?.text === "Restore to open" && card.back.right <= card.right - 10 && card.back.left >= card.left + 10, `en ${kind}: Restore to open inside its card`, JSON.stringify(card));
    await shoot(t, `${kind}-12-en-done-front`);
    await t.page.keyboard.press("Escape");
    await away(t);
  }
  await t.page.evaluate(() => localStorage.removeItem("gallery:language"));
}

// ---------- resolved by an Agent while its card is open ----------

// The window's height that leaves a card of one line room under B's words, none for one with 已完成 under its field.
const LOW = { width: 1180, height: 296 };

async function meanwhileOf(t, context, at, kind) {
  const { waitFor } = context;
  await t.page.setViewport(WIDE);
  const frame = await at.open(kind);
  if (!frame) return;
  for (const [, words, text] of NOTES) await noteOn(t, context, at, kind, frame, { words, text });
  const id = (await at.byText(kind, textOf("B")))?.id;
  const standsAt = async () => (await at.items(kind)).find((item) => item.id === id)?.status;
  const done = async () => t.check((await at.route(kind, "POST", { body: { done: [id] } })).ok !== false && (await standsAt()) === "resolved", `${kind}: an Agent says B is done`);
  const cardB = async () => (await looksOf(frame)).cards.B ?? null;
  const same = (was, now) => Boolean(was && now) && ["left", "top", "width", "height"].every((side) => near(was[side], now[side], 0.5));
  // Open again and at rest, the pointer away.
  const again = async () => {
    await at.route(kind, "POST", { body: { reopen: [id] } });
    await caretIn(t, frame, "第一段");
    await away(t);
  };
  const press = async (rect, dx = null) => {
    const spot = await pointAt(frame, rect, dx);
    await t.page.mouse.move(spot.x, spot.y, { steps: 2 });
    await t.page.mouse.click(spot.x, spot.y);
    await t.sleep(400);
  };
  // Looked at: one box from the Agent's word till it is gone, its opacity down, nothing said on it.
  const goes = async (label) => {
    const was = await cardB();
    t.check(Boolean(was) && was.stand === "", `${kind}, ${label}: B's card open`, JSON.stringify(await looksOf(frame)));
    await trace(frame, { value: textOf("B"), words: "登录超时", ms: 3000 });
    await done();
    const fade = fadeOf(await traced(frame));
    t.check(fade.boxes.length === 1, `${kind}, ${label}: neither taller nor moved (${fade.boxes.join(" then ")})`);
    t.check(fade.fades && fade.gone && fade.quiet, `${kind}, ${label}: it fades out as from its check (${fade.steps})`, JSON.stringify(fade));
    await t.sleep(300);
    const now = await looksOf(frame);
    t.check(!now.cards.B && !marked(now, "登录超时") && !now.markers.some((marker) => marker.id === id), `${kind}, ${label}: gone, its marker and its words' mark with it`, JSON.stringify(now));
    await again();
  };
  // Written: the box, the check and the keys as they were for all of a second and a half after the Agent's word; gone as it closes.
  const stays = async (label) => {
    const was = await cardB();
    const typing = () => frame.evaluate(() => Boolean(document.activeElement?.closest(".ge-note-card")));
    t.check(Boolean(was?.tick?.shown) && (await typing()), `${kind}, ${label}: B's card open to write in`, JSON.stringify(was));
    await trace(frame, { value: textOf("B"), ms: 1500 });
    await done();
    const written = fadeOf(await traced(frame));
    const now = await cardB();
    t.check(written.boxes.length === 1 && written.quiet && !Number.isFinite(written.goneBy) && same(was, now) && now.tick?.shown && !now.done && (await typing()), `${kind}, ${label}: it stays as it was, the keys in it (${written.boxes.join(" then ")})`, JSON.stringify({ was, now }));
    await t.page.keyboard.press("Escape");
    t.check(await waitFor(t, async () => { const each = await looksOf(frame); return !each.cards.B && !each.markers.some((marker) => marker.id === id) && !marked(each, "登录超时"); }, 3000), `${kind}, ${label}: closed, it goes`, JSON.stringify(await looksOf(frame)));
    t.check((await standsAt()) === "resolved", `${kind}, ${label}: still resolved`);
    await again();
  };

  // In the margin.
  await caretIn(t, frame, "第一段");
  await away(t);
  const words = await wordsAt(frame, "登录超时");
  await t.page.mouse.click((words.left + words.right) / 2, words.top);
  await t.sleep(400);
  await goes("in the margin, looked at");
  await press((await cardB()).field, 40);
  await stays("in the margin, written");
  // Its words written on after the Agent's word, closed before they are saved: open again (note-status.mjs), its card there all along.
  await press((await cardB()).field, 40);
  await t.page.keyboard.press("End");
  await done();
  await t.sleep(500);
  await trace(frame, { value: textOf("B"), ms: 2000 });
  await t.page.keyboard.type("长");
  await t.page.keyboard.press("Enter");
  const kept = fadeOf(await traced(frame));
  t.check(!Number.isFinite(kept.goneBy) && kept.quiet, `${kind}: words written on it meanwhile: its card stays, nothing of 已完成 on it`, JSON.stringify(kept));
  t.check(await waitFor(t, async () => { const item = (await at.items(kind)).find((each) => each.id === id); return item?.status === "open" && item.text === `${textOf("B")}长`; }, 3000), `${kind}: and it is open again with those words`, JSON.stringify(await at.items(kind)));

  // With no room, its words near the window's bottom.
  await t.page.setViewport(LOW);
  await waitFor(t, async () => { const each = await looksOf(frame); return !each.margin && each.markers.some((marker) => marker.id === id); }, 6000);
  await away(t);
  const markerB = async () => (await looksOf(frame)).markers.find((marker) => marker.id === id);
  await moveTo(t, frame, await markerB(), { steps: 6 });
  await waitFor(t, async () => Boolean(await cardB()), 3000);
  await t.sleep(300);
  t.check((await cardB())?.top > (await looksOf(frame)).anchors.B, `${kind}: with no room, its card under its words`, JSON.stringify(await looksOf(frame)));
  await goes("with no room, looked at");
  await press(await markerB());
  await stays("with no room, written");
}

export async function notesDoneMeanwhile(t, context) {
  const at = await openBoth(t, context, "notes-done-meanwhile", { [NAMES.md]: MD, [NAMES.html]: HTML });
  for (const kind of KINDS) await meanwhileOf(t, context, at, kind);
}

// ---------- a resolved block anchor ----------

// [name, the block it is on (its words), what it says]: C on 第三段's words, D on 第四段 (a block), E on 第五段 (a block).
const BLOCK_NOTES = [["C", "服务器扩容", "催一下审批"], ["D", "第四段", "这一段写得太简单"], ["E", "第五段", "补上时间"]];
// The cards (by their words), the bars (by their note), a block's box (by its words), all in the frame's coordinates.
const blocksNow = (frame) => frame.evaluate((notes) => {
  const box = (node) => { const rect = node.getBoundingClientRect(); return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, width: rect.width, height: rect.height }; };
  const shows = (node) => node.getClientRects().length > 0 && getComputedStyle(node).display !== "none" && getComputedStyle(node).visibility !== "hidden";
  const cards = {};
  for (const node of document.querySelectorAll(".ge-note-card")) {
    if (!shows(node)) continue;
    const value = node.querySelector("textarea")?.value ?? "";
    const name = notes.find((note) => note[2] === value)?.[0] ?? value;
    const back = [...node.querySelectorAll(".ge-note-stand .ge-btn")].find(shows);
    cards[name] = { ...box(node), done: node.hasAttribute("data-done"), front: node.hasAttribute("data-front"), face: getComputedStyle(node.querySelector(".ge-note-face")).opacity,
      tick: (() => { const tick = node.querySelector(".ge-note-tick"); return tick && shows(tick) ? box(tick) : null; })(), back: back ? { ...box(back), text: back.textContent } : null };
  }
  const blocks = {};
  for (const [name, words] of notes) {
    const node = [...document.querySelectorAll("main [data-ge-block]")].find((each) => each.textContent.includes(words));
    if (node) blocks[name] = box(node);
  }
  const bars = [...document.querySelectorAll(".ge-note-bar")].filter(shows).map((node) => ({ ...box(node), hot: node.hasAttribute("data-hot") }));
  const fills = [...document.querySelectorAll(".ge-note-halo")].filter(shows).length;
  const markers = [...document.querySelectorAll(".ge-note-marker")].filter(shows).map((node) => ({ id: node.dataset.note, ...box(node), hot: node.hasAttribute("data-hot") }));
  return { cards, blocks, bars, fills, markers, margin: document.querySelector(".ge-note-layer")?.hasAttribute("data-margin") ?? false };
}, BLOCK_NOTES);
const barBy = (now, name) => now.bars.find((bar) => now.blocks[name] && bar.top < now.blocks[name].bottom && bar.bottom > now.blocks[name].top && bar.right <= now.blocks[name].left) ?? null;

async function blocksOf(t, context, at, kind) {
  const { waitFor } = context;
  await t.page.setViewport({ ...WIDE, deviceScaleFactor: SHOTS ? SCALE : 1 });
  let frame = await at.open(kind);
  if (!frame) return;
  await noteOn(t, context, at, kind, frame, { words: "服务器扩容", text: "催一下审批" });
  await noteOn(t, context, at, kind, frame, { block: "第四段", text: "这一段写得太简单" });
  await noteOn(t, context, at, kind, frame, { block: "第五段", text: "补上时间" });
  const d = await at.byText(kind, "这一段写得太简单");
  t.check(Boolean(d) && d.anchor?.kind === "blocks", `${kind}: D a block anchor`, JSON.stringify(d));
  if (!d) return;
  await away(t);
  const open = await blocksNow(frame);
  t.check(["C", "D", "E"].every((name) => open.cards[name]) && Boolean(barBy(open, "D")), `${kind}: three cards, D's bar`, JSON.stringify(open));
  const resolved = await at.route(kind, "POST", { body: { resolve: [d.id] } });
  t.check(resolved.ok === true, `${kind}: D resolved`, JSON.stringify(resolved));
  frame = await at.open(kind);
  t.check(await waitFor(t, async () => { const now = await blocksNow(frame); return now.margin && !now.cards.D && Boolean(now.cards.C && now.cards.E); }, 6000), `${kind}: at rest D's card put away`, JSON.stringify(await blocksNow(frame)));
  await away(t);
  const rest = await blocksNow(frame);
  t.check(!barBy(rest, "D") && Boolean(barBy(rest, "E")), `${kind}: at rest no bar beside 第四段 (E's beside 第五段)`, JSON.stringify(rest.bars));
  await shoot(t, `${kind}-13-done-block-rest`);

  // Its blocks under the pointer, or its bar's lane left of them: nothing.
  const words = await wordsAt(frame, "准备发布");
  await t.page.mouse.move((words.left + words.right) / 2, words.top, { steps: 4 });
  await t.sleep(800);
  let now = await blocksNow(frame);
  t.check(!now.cards.D && !barBy(now, "D") && near(now.cards.E?.top, rest.cards.E.top), `${kind}: its blocks under the pointer bring nothing`, JSON.stringify(now));
  await shoot(t, `${kind}-14-done-block-hover`);
  const lane = await pointAt(frame, { left: rest.blocks.D.left - 8, width: 0, top: rest.blocks.D.top, height: rest.blocks.D.height }, 0);
  await t.page.mouse.move(lane.x, lane.y, { steps: 4 });
  await t.sleep(800);
  now = await blocksNow(frame);
  t.check(!now.cards.D && !barBy(now, "D"), `${kind}: its bar's lane under the pointer brings nothing`, JSON.stringify(now));
  await away(t);
  // Its row: its card in front, its bar whole, the list open; a press elsewhere puts them away.
  await openList(t, context);
  await pressRow(t, "resolved", "这一段写得太简单");
  t.check(await waitFor(t, async () => { const each = await blocksNow(frame); return each.cards.D?.front === true && barBy(each, "D")?.hot === true; }, 3000) && (await listOpen(t)), `${kind}: its row brings its card in front and its bar, the list open`, JSON.stringify(await blocksNow(frame)));
  await shoot(t, `${kind}-15-done-block-from-list`);
  await caretIn(t, frame, "服务器扩容");
  t.check(await waitFor(t, async () => { const each = await blocksNow(frame); return !each.cards.D && !barBy(each, "D"); }, 3000), `${kind}: a press elsewhere puts them away`, JSON.stringify(await blocksNow(frame)));
  await away(t);

  // E's check: its card, its bar and its blocks' fill fade out with it (none in front: its blocks filled under the pointer).
  await caretIn(t, frame, "项目按计划");
  await away(t);
  now = await blocksNow(frame);
  if (now.cards.E) {
    await moveTo(t, frame, now.cards.E, { dx: 40 });
    await t.sleep(400);
    const tick = (await blocksNow(frame)).cards.E?.tick;
    const filled = (await blocksNow(frame)).fills;
    await trace(frame, { value: "补上时间", ms: 2500 });
    if (tick) {
      const spot = await pointAt(frame, tick);
      await t.page.mouse.click(spot.x, spot.y);
    }
    t.check(Boolean(tick) && (await waitFor(t, async () => (await at.byText(kind, "补上时间"))?.status === "resolved", 5000)), `${kind}: E's check pressed, resolved`);
    await t.sleep(1000);
    const fade = fadeOf(await traced(frame));
    t.check(fade.fades && fade.gone && fade.quiet, `${kind}: E's card fades out (${fade.steps})`, JSON.stringify(await traced(frame)));
    now = await blocksNow(frame);
    t.check(!now.cards.E && !barBy(now, "E") && now.fills === 0 && filled > 0, `${kind}: its bar and its blocks' fill gone with it`, JSON.stringify({ filled, now }));
  } else t.check(false, `${kind}: E's card`, JSON.stringify(now));

  // With no room: no marker of them, their blocks bring none.
  await t.page.setViewport({ ...NARROW, deviceScaleFactor: SHOTS ? SCALE : 1 });
  await waitFor(t, async () => !(await blocksNow(frame)).margin, 6000);
  await away(t);
  now = await blocksNow(frame);
  t.check(!now.margin && now.markers.length === 1 && !now.markers.some((marker) => marker.id === d.id), `${kind}: with no room, its marker put away`, JSON.stringify(now.markers));
  const narrowWords = await wordsAt(frame, "准备发布");
  await t.page.mouse.move((narrowWords.left + narrowWords.right) / 2, narrowWords.top, { steps: 4 });
  await t.sleep(800);
  t.check(!(await blocksNow(frame)).markers.some((marker) => marker.id === d.id), `${kind}: with no room, its blocks under the pointer bring nothing`, JSON.stringify((await blocksNow(frame)).markers));
  await away(t);
  await t.page.setViewport({ ...WIDE, deviceScaleFactor: SHOTS ? SCALE : 1 });
  await t.sleep(500);
}

export async function notesDoneBlocks(t, context) {
  const at = await openBoth(t, context, "notes-done-blocks", { [NAMES.md]: MD, [NAMES.html]: HTML });
  for (const kind of KINDS) await blocksOf(t, context, at, kind);
}

// ---------- a plain page ----------

const WEB_PAGE = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>季度报告</title><style>body { font: 16px/1.6 system-ui; max-width: 640px; margin: 40px auto; }</style></head>
<body><h1>季度报告</h1>
<p id="one">第一季度的销售额增长了百分之十二。</p>
<p id="two">第二季度持平，原因见附表。</p>
<p id="three">第三季度的毛利率下降。</p>
<script>document.body.dataset.ready = "1";</script>
</body></html>
`;
// A note on words (hi-pick 80): 批注 on, the words dragged over, `words` typed into the card that opens, Esc, 批注 off.
async function webNote(t, waitFor, frames, [selector, from, to], words) {
  if (!(await noting(t, waitFor, true))) return false;
  await dragWords(t, frames, { selector, from, to });
  if (!(await waitFor(t, () => cardTyping(frames.host), 3000))) return false;
  await t.page.keyboard.type(words);
  await t.press("Escape");
  const kept = await waitFor(t, async () => (await notesOnDisk(t, frames.doc)).some((item) => item.text === words), 5000);
  await noting(t, waitFor, false);
  return kept;
}
// The plain page's bubbles at the frame's edge (drawn in the page since hi-pick: each its number and the paragraph it stands by,
// `shown` false while it fades), its marks shown (the words' highlights), and its card open: its note, status,
// check, delete and what it says. Boxes in the host page's coordinates.
const webNow = async (t, frames) => {
  const at = await frameBox(frames.host);
  const paras = await frames.inner.evaluate(() => [...document.querySelectorAll("p[id]")].map((node) => {
    const rect = node.getBoundingClientRect();
    return { id: node.id, middle: rect.top + rect.height / 2 };
  }));
  const markers = (await layerOf(t, frames)).filter((one) => one.classes.includes("bubble")).map((one) => {
    const middle = one.y + one.h / 2;
    const para = paras.reduce((best, each) => (Math.abs(each.middle - middle) < Math.abs(best.middle - middle) ? each : best)).id;
    return { para, n: Number(one.words), left: one.x + at.x, top: one.y + at.y, right: one.x + one.w + at.x, bottom: one.y + one.h + at.y, width: one.w, height: one.h, hot: one.classes.includes("hot"), shown: one.opacity > 0 };
  });
  const marks = await marksOf(frames.host);
  const card = await frames.host.evaluate(() => {
    const box = (node) => { if (!node) return null; const rect = node.getBoundingClientRect(); return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, width: rect.width, height: rect.height }; };
    const node = document.querySelector(".web-note-float .ge-note-card");
    return node && !node.hidden && node.isConnected ? {
      id: node.dataset.note, status: node.dataset.status ?? null, ...box(node), low: node.hasAttribute("data-low"), field: box(node.querySelector("textarea")),
      tick: (() => { const tick = node.querySelector(".ge-note-tick"); return tick && !tick.hidden ? { ...box(tick), label: tick.getAttribute("aria-label") } : null; })(),
      erase: box(node.querySelector(".ge-note-delete")),
      stand: (() => { const stand = node.querySelector(".ge-note-stand"); return stand && !stand.hidden ? stand.textContent : ""; })(),
    } : null;
  });
  return { markers: markers.filter((marker) => marker.shown), all: markers, marks, card };
};

export async function notesDoneWeb(t, helpers) {
  const { waitFor } = helpers;
  await t.page.setViewport({ ...WIDE, deviceScaleFactor: SHOTS ? SCALE : 1 });
  const site = await makeSite(t, "noted-done");
  await write(path.join(site.root, "report.html"), WEB_PAGE);
  const doc = await openSite(t, helpers, site);
  const frames = await webFrames(t, waitFor, site, doc);
  t.check(Boolean(frames), "opened");
  if (!frames) return;
  frames.doc = doc;
  t.check(await webNote(t, waitFor, frames, ["#one", 5, 8], "写成具体金额"), "a note on 销售额");
  t.check(await webNote(t, waitFor, frames, ["#two", 0, 3], "写清持平的原因"), "a note on 第二季");
  t.check(await webNote(t, waitFor, frames, ["#three", 5, 8], "补上下降了多少"), "a note on 毛利率");
  await frames.inner.evaluate(() => getSelection().removeAllRanges());
  const ids = Object.fromEntries((await notesOnDisk(t, doc)).map((item) => [item.text, item.id]));
  const two = ids["写清持平的原因"];
  t.check(await waitFor(t, async () => (await webNow(t, frames)).markers.length === 3, 5000), "three numbered bubbles at the frame's edge", JSON.stringify(await webNow(t, frames)));
  t.check((await webNow(t, frames)).markers.map((marker) => `${marker.para}:${marker.n}`).join() === "one:1,two:2,three:3", "numbered in the page's order, each by its words", JSON.stringify((await webNow(t, frames)).markers));
  await t.page.mouse.move(200, 860);
  await t.sleep(400);
  const rest = await webNow(t, frames);
  await shoot(t, "web-1-open-rest");
  // Its card from its marker: 标为已完成 beside its delete (the shared card: 33 and 7 from its right and top).
  const markerBox = rest.markers.find((marker) => marker.para === "two");
  const host = await (await frames.host.frameElement()).boundingBox();
  if (markerBox) await t.page.mouse.click(host.x + markerBox.left + markerBox.width / 2, host.y + markerBox.top + markerBox.height / 2);
  t.check(await waitFor(t, async () => (await webNow(t, frames)).card?.id === two, 4000), "its marker pressed: its card", JSON.stringify(await webNow(t, frames)));
  let now = await webNow(t, frames);
  const card = now.card;
  t.check(card?.tick?.label === "标为已完成" && !card.low && near(card.right - card.tick.right, 33, 0.5) && near(card.tick.top - card.top, 7, 0.5) && near(card.erase.left - card.tick.right, 2, 0.5), "its check where it stood, 2px left of its delete", JSON.stringify(card));
  await shoot(t, "web-2-open-card");
  const tickNow = (await webNow(t, frames)).card?.tick;
  const over = tickNow ? await frames.host.evaluate(({ x, y }) => { const node = document.elementFromPoint(x, y); return node ? `${node.tagName}.${node.className}` : null; }, { x: tickNow.left + 12, y: tickNow.top + 12 }) : null;
  const hostNow = await (await frames.host.frameElement()).boundingBox();
  t.check(/ge-note-tick/.test(over ?? ""), "the check is what is at its place", JSON.stringify({ over, tickNow, host, hostNow }));
  const hotMarks = now.marks.filter((mark) => mark.hot).length;
  await trace(frames.host, { value: "写清持平的原因", ms: 2500, selector: ".web-note-float .ge-note-card" });
  if (tickNow) await t.page.mouse.click(hostNow.x + tickNow.left + 12, hostNow.y + tickNow.top + 12);
  // Its check drawn first (240ms), its bubble there meanwhile; then both fade.
  let fading = null;
  await waitFor(t, async () => { fading = await webNow(t, frames); return !fading.card || fading.all.some((marker) => marker.para === "two" && !marker.shown); }, 1500);
  t.check(await waitFor(t, async () => (await notesOnDisk(t, doc)).find((item) => item.id === two)?.status === "resolved", 5000), "the check pressed: resolved");
  await t.sleep(1000);
  const fade = fadeOf(await traced(frames.host));
  t.check(fade.fades && fade.gone && fade.quiet, `its card fades out and is gone, saying nothing of 已完成 (${fade.steps})`, JSON.stringify(await traced(frames.host)));
  t.check(hotMarks > 0 && (fading.all.some((marker) => marker.para === "two" && !marker.shown) || !fading.card), "its bubble fades with it", JSON.stringify({ hotMarks, fading }));
  now = await webNow(t, frames);
  t.check(!now.card && now.markers.length === 2 && !now.markers.some((marker) => marker.para === "two") && now.marks.length === rest.marks.length - 1, "gone: its bubble and its marks, the others as they were", JSON.stringify({ rest, now }));
  t.check(now.markers.every((marker) => { const was = rest.markers.find((each) => each.para === marker.para); return was && near(was.top, marker.top); }), "the other bubbles where they stood", JSON.stringify({ rest: rest.markers, now: now.markers }));
  t.check(now.markers.map((marker) => marker.n).join() === "1,2", "numbered again: 1, 2 (the list's open ones)", JSON.stringify(now.markers));
  await shoot(t, "web-3-done-gone");
  // A press on its words: nothing.
  const words = await frames.inner.evaluate(() => { const range = document.createRange(); const text = document.querySelector("#two").firstChild; range.setStart(text, 0); range.setEnd(text, 3); const rect = range.getBoundingClientRect(); return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }; });
  const inner = await (await frames.inner.frameElement()).boundingBox();
  await t.page.mouse.click(inner.x + words.x, inner.y + words.y);
  await t.sleep(700);
  now = await webNow(t, frames);
  t.check(!now.card && !now.markers.some((marker) => marker.para === "two"), "a press on its words opens nothing", JSON.stringify(now));
  await t.page.mouse.move(200, 860);
  await shoot(t, "web-4-done-rest");
  // Its row in 已完成: its card open, its marker out with it, the list open; Esc closing the list closes the card.
  await openList(t, helpers);
  await pressRow(t, "resolved", "写清持平的原因");
  t.check(await waitFor(t, async () => (await webNow(t, frames)).card?.id === two, 4000) && (await listOpen(t)), "its row: its card, the list open");
  now = await webNow(t, frames);
  t.check(now.marks.some((mark) => mark.hot) && !now.markers.some((marker) => marker.para === "two") && now.card?.stand === "已完成恢复为未处理", "its words marked with its card (no bubble: 已完成 has no number), saying 已完成 with 恢复为未处理", JSON.stringify(now));
  await shoot(t, "web-5-done-front-list-open");
  await t.page.keyboard.press("Escape");
  t.check(await waitFor(t, async () => !(await listOpen(t)) && !(await webNow(t, frames)).card, 3000), "Esc: the list closed, its card with it", JSON.stringify(await webNow(t, frames)));
  // 恢复为未处理 on its card: open, its marker back at rest.
  await openList(t, helpers);
  await pressRow(t, "resolved", "写清持平的原因");
  await waitFor(t, async () => (await webNow(t, frames)).card?.id === two, 4000);
  const back = await frames.host.evaluate(() => { const node = [...document.querySelectorAll(".web-note-float .ge-note-stand .ge-btn")].find((each) => each.textContent === "恢复为未处理"); if (!node) return null; const rect = node.getBoundingClientRect(); return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }; });
  const hostThen = await (await frames.host.frameElement()).boundingBox();
  if (back) await t.page.mouse.click(hostThen.x + back.x, hostThen.y + back.y);
  t.check(Boolean(back) && (await waitFor(t, async () => (await notesOnDisk(t, doc)).find((item) => item.id === two)?.status === "open", 5000)), "恢复为未处理: open");
  await t.press("Escape");
  await t.page.mouse.move(200, 860);
  t.check(await waitFor(t, async () => (await webNow(t, frames)).markers.length === 3, 3000), "its marker at rest again", JSON.stringify(await webNow(t, frames)));
  expectedErrors(t, "notesDoneWeb");
}

export async function notesDoneWebMeanwhile(t, helpers) {
  const { waitFor } = helpers;
  await t.page.setViewport(WIDE);
  const site = await makeSite(t, "noted-meanwhile");
  await write(path.join(site.root, "report.html"), WEB_PAGE);
  const doc = await openSite(t, helpers, site);
  const frames = await webFrames(t, waitFor, site, doc);
  t.check(Boolean(frames), "opened");
  if (!frames) return;
  frames.doc = doc;
  const text = "写清持平的原因";
  t.check(await webNote(t, waitFor, frames, ["#one", 5, 8], "写成具体金额"), "a note on 销售额");
  t.check(await webNote(t, waitFor, frames, ["#two", 0, 3], text), "a note on 第二季");
  await frames.inner.evaluate(() => getSelection().removeAllRanges());
  const itemOf = async () => (await notesOnDisk(t, doc)).find((item) => item.text.startsWith(text));
  const { id } = await itemOf();
  // What gallery notes done asks the server, and the reader's 恢复为未处理 after it.
  const says = (body) => frames.host.evaluate(async (body) => {
    const config = JSON.parse(document.getElementById("gallery-web").textContent);
    const base = location.pathname.slice(0, location.pathname.indexOf("/generated/"));
    return (await fetch(`${base}/__gallery/edit/annotations`, { method: "POST", headers: { "Content-Type": "application/json", "X-Gallery-Token": config.edit.token }, body: JSON.stringify({ slug: config.slug, ...body }) })).json();
  }, body);
  const done = async () => t.check((await says({ done: [id] })).ok && (await itemOf()).status === "resolved", "an Agent says it is done");
  const bubble = async () => (await webNow(t, frames)).markers.find((marker) => marker.para === "two");
  const open = () => waitFor(t, async () => (await webNow(t, frames)).card?.id === id, 4000);
  const again = async () => {
    await says({ reopen: [id] });
    await t.page.mouse.move(200, 860);
    t.check(await waitFor(t, async () => Boolean(await bubble()) && !(await webNow(t, frames)).card, 4000), "open again, its card away", JSON.stringify(await webNow(t, frames)));
    await t.sleep(300);
  };
  const at = async (rect) => { const host = await (await frames.host.frameElement()).boundingBox(); return [host.x + rect.left + rect.width / 2, host.y + rect.top + rect.height / 2]; };
  const goes = async (label) => {
    t.check(await open(), `${label}: its card`, JSON.stringify(await webNow(t, frames)));
    await t.sleep(300);
    await trace(frames.host, { value: text, ms: 3000, selector: ".web-note-float .ge-note-card" });
    await done();
    const fade = fadeOf(await traced(frames.host));
    t.check(fade.boxes.length === 1, `${label}: neither taller nor moved (${fade.boxes.join(" then ")})`);
    t.check(fade.fades && fade.gone && fade.quiet, `${label}: it fades out as from its check (${fade.steps})`, JSON.stringify(fade));
    t.check(await waitFor(t, async () => { const now = await webNow(t, frames); return !now.card && !now.markers.some((marker) => marker.para === "two"); }, 3000), `${label}: gone, its bubble with it`, JSON.stringify(await webNow(t, frames)));
    await again();
  };
  await t.page.mouse.move(...(await at(await bubble())), { steps: 6 });
  await goes("its bubble under the pointer");
  const words = await frames.inner.evaluate(() => { const range = document.createRange(); const node = document.querySelector("#two").firstChild; range.setStart(node, 0); range.setEnd(node, 3); const rect = range.getBoundingClientRect(); return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }; });
  const inner = await (await frames.inner.frameElement()).boundingBox();
  await t.page.mouse.click(inner.x + words.x, inner.y + words.y);
  await goes("its words pressed");
  // Written in: as it was, its bubble with its number too, till Esc.
  await t.page.mouse.click(...(await at(await bubble())));
  t.check((await open()) && (await waitFor(t, () => cardTyping(frames.host), 3000)), "its bubble pressed: its card, the keys in it");
  await t.sleep(300);
  const was = await webNow(t, frames);
  await trace(frames.host, { value: text, ms: 1500, selector: ".web-note-float .ge-note-card" });
  await done();
  const written = fadeOf(await traced(frames.host));
  const now = await webNow(t, frames);
  t.check(written.boxes.length === 1 && written.quiet && !Number.isFinite(written.goneBy) && now.card?.tick && (await cardTyping(frames.host)), `written in, it stays as it was, the keys in it (${written.boxes.join(" then ")})`, JSON.stringify(now));
  t.check(JSON.stringify(now.markers) === JSON.stringify(was.markers), "and its bubble", JSON.stringify({ was: was.markers, now: now.markers }));
  await t.press("Escape");
  t.check(await waitFor(t, async () => { const each = await webNow(t, frames); return !each.card && !each.markers.some((marker) => marker.para === "two"); }, 3000), "Esc: it goes, its bubble with it", JSON.stringify(await webNow(t, frames)));
  expectedErrors(t, "notesDoneWebMeanwhile");
}

// A plain page's card of two lines and of three (58, as a document's: the 2026-12-17 visual check found a plain page's check left of
// the delete at any length, its field 6px below the delete's line).
export async function notesDoneWebLines(t, helpers) {
  const { waitFor } = helpers;
  await t.page.setViewport({ ...WIDE, deviceScaleFactor: SHOTS ? SCALE : 1 });
  const site = await makeSite(t, "noted-lines");
  await write(path.join(site.root, "report.html"), WEB_PAGE);
  const doc = await openSite(t, helpers, site);
  const frames = await webFrames(t, waitFor, site, doc);
  t.check(Boolean(frames), "opened");
  if (!frames) return;
  frames.doc = doc;
  // The check under the delete on the second line, the field as wide as with none; the delete and the check each at the middle of
  // their line.
  const lines = {};
  await frames.inner.evaluate(() => getSelection().removeAllRanges());
  for (const [range, text, name] of [[["#one", 0, 4], "两行的批注：这里要写清楚是哪个部门负责的事", "two"], [["#three", 0, 4], "这里要补上超时多久，以及是哪一个接口超时，最好附上日志里的那一行，方便查", "three"]]) {
    t.check(await webNote(t, waitFor, frames, range, text), `a note of ${name} lines`);
    await frames.inner.evaluate(() => getSelection().removeAllRanges());
    const id = (await notesOnDisk(t, doc)).find((item) => item.text === text)?.id;
    await t.page.mouse.move(200, 860);
    await t.sleep(400);
    const marker = (await webNow(t, frames)).markers.find((each) => each.para === range[0].slice(1));
    const hostAt = await (await frames.host.frameElement()).boundingBox();
    if (marker) await t.page.mouse.click(hostAt.x + marker.left + marker.width / 2, hostAt.y + marker.top + marker.height / 2);
    await waitFor(t, async () => (await webNow(t, frames)).card?.id === id, 4000);
    await t.sleep(300);
    const open = (await webNow(t, frames)).card;
    lines[name] = open && { low: open.low, lines: Math.round(open.field.height / 22), fieldWidth: open.field.width, cardWidth: open.width,
      tickRight: +(open.right - open.tick?.right).toFixed(2), eraseRight: +(open.right - open.erase.right).toFixed(2), tickUnder: +(open.tick?.top - open.erase.top).toFixed(2),
      eraseMiddle: +((open.erase.top + open.erase.bottom) / 2 - (open.field.top + 11)).toFixed(2), tickMiddle: +((open.tick?.top + open.tick?.bottom) / 2 - (open.field.top + 33)).toFixed(2) };
    await shoot(t, `web-7-${name}-lines-check-under-delete`);
    await t.press("Escape");
    await t.sleep(300);
  }
  MEASURED["web lines"] = lines;
  t.check(["two", "three"].every((name) => { const each = lines[name]; return each && each.low && each.lines === (name === "two" ? 2 : 3) && near(each.tickRight, 7, 0.5) && near(each.eraseRight, 7, 0.5) && near(each.tickUnder, 22, 0.5) && near(each.fieldWidth, each.cardWidth - 24 - 28, 0.5); }),
    "plain page, two lines and three: the check under the delete, the field as wide as with none", JSON.stringify(lines));
  t.check(["two", "three"].every((name) => near(lines[name]?.eraseMiddle, 0, 0.5) && near(lines[name]?.tickMiddle, 0, 0.5)), "plain page: the delete at the middle of the first line, the check of the second", JSON.stringify(lines));
  expectedErrors(t, "notesDoneWebLines");
}

// ---------- the list's row: the list open, what it is on at the middle of the page (61) ----------

// Forty-one paragraphs: notes on 21's words (the middle), 25 (a block), 2 (near the start) and 41 (near the end).
const LONG = Array.from({ length: 41 }, (_, index) => `第${index + 1}段：${index === 20 ? "这里是正中那一条要看的字。" : index === 1 ? "开头附近的字。" : index === 40 ? "结尾附近的字。" : "填满页面的一行字。"}`);
const LONG_MD = ["# 长文", "", ...LONG.flatMap((text) => [text, ""])].join("\n");
const LONG_HTML = htmlOf(LONG).replace("<title>周报</title>", "<title>长文</title>").replace(">周报</h1>", ">长文</h1>");
// Where the words are against the middle of the frame's window (its own coordinates: the workbench's top bar is outside it), the
// page's scroll and how far it goes; the frame's place in the workbench's window.
const centreOf = (frame, words) => frame.evaluate((words) => {
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node; (node = walker.nextNode());) {
    const at = node.data.indexOf(words);
    if (at < 0 || !node.parentElement.getClientRects().length) continue;
    const range = document.createRange();
    range.setStart(node, at);
    range.setEnd(node, at + words.length);
    const rect = range.getBoundingClientRect();
    const height = document.documentElement.clientHeight;
    return { off: Math.round(((rect.top + rect.bottom) / 2 - height / 2) * 100) / 100, top: rect.top, bottom: rect.bottom, height, scroll: scrollY, most: document.documentElement.scrollHeight - height };
  }
  return null;
}, words);
const blockCentreOf = (frame, words) => frame.evaluate((words) => {
  const node = [...document.querySelectorAll("main [data-ge-block]")].find((each) => each.textContent.includes(words));
  if (!node) return null;
  const rect = node.getBoundingClientRect();
  const height = document.documentElement.clientHeight;
  return { off: Math.round(((rect.top + rect.bottom) / 2 - height / 2) * 100) / 100, height, scroll: scrollY };
}, words);

// The card a row of the list brought (by what it says) against the list staying open (the 2026-12-17 visual check: in the margin it
// stood all but whole under it): how much of it is under the list (px², the workbench's window: the frame's place added), its box,
// whether it went aside; the markers and the other cards shown that the list covers any of (none: put away, never a strip of them
// out at its edge).
async function underList(t, frame, text, { card: selector = ".ge-note-card", markers = null } = {}) {
  const list = await t.page.evaluate(() => { const node = document.querySelector(".annot-list"); if (!node) return null; const rect = node.getBoundingClientRect(); return { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom }; });
  const at = await (await frame.frameElement()).boundingBox();
  const inner = await frame.evaluate(({ text, selector, markers }) => {
    const shows = (node) => node.getClientRects().length > 0 && getComputedStyle(node).visibility !== "hidden" && Number(getComputedStyle(node).opacity) > 0;
    const box = (node) => { const rect = node.getBoundingClientRect(); return { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom }; };
    const node = [...document.querySelectorAll(selector)].find((each) => shows(each) && (each.querySelector("textarea")?.value ?? "").startsWith(text));
    const back = node && [...node.querySelectorAll(".ge-note-stand .ge-btn")].find(shows);
    const others = [...document.querySelectorAll(selector)].filter((each) => each !== node && shows(each)).map(box);
    // Plain web pages draw bubbles inside the sandbox. webNow has already mapped them to the host frame.
    const boxes = markers ?? [...document.querySelectorAll(".ge-note-marker")].filter(shows).map(box);
    return { card: node ? { ...box(node), aside: node.hasAttribute("data-aside") } : null, back: back ? box(back) : null, markers: boxes.concat(others) };
  }, { text, selector, markers });
  const move = (box) => box && { ...box, left: box.left + at.x, right: box.right + at.x, top: box.top + at.y, bottom: box.bottom + at.y };
  const card = move(inner.card);
  const across = (a, b) => Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
  const markersUnder = list ? inner.markers.map(move).filter((box) => across(box, list) > 0) : [];
  return { list, card, back: move(inner.back), covered: list && card ? Math.round(across(card, list)) : null, markersUnder };
}

export async function notesListCentre(t, context) {
  const { waitFor } = context;
  const at = await openBoth(t, context, "notes-centre", { [NAMES.md]: LONG_MD, [NAMES.html]: LONG_HTML });
  for (const kind of KINDS) {
    for (const size of [WIDE, NARROW]) {
      await t.page.setViewport({ ...size, deviceScaleFactor: SHOTS ? SCALE : 1 });
      let frame = await at.open(kind);
      if (!frame) return;
      const wide = size === WIDE;
      if (!(await at.byText(kind, "正中这一条"))) {
        await frame.evaluate(() => scrollTo(0, document.documentElement.scrollHeight / 2 - innerHeight / 2));
        await t.sleep(300);
        await noteOn(t, context, at, kind, frame, { words: "正中那一条要看的字", text: "正中这一条" });
        await noteOn(t, context, at, kind, frame, { block: "第25段", text: "整块这一条" });
        await frame.evaluate(() => scrollTo(0, 0));
        await t.sleep(300);
        await noteOn(t, context, at, kind, frame, { words: "开头附近的字", text: "开头这一条" });
        await frame.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
        await t.sleep(300);
        await noteOn(t, context, at, kind, frame, { words: "结尾附近的字", text: "结尾这一条" });
        const middle = await at.byText(kind, "正中这一条");
        if (middle) await at.route(kind, "POST", { body: { resolve: [middle.id] } });
        // Eight more of each tab (through the route, on paragraphs 5–12 resolved and 30–37 open): the list as tall as it goes, over
        // the middle of the page where a row puts what it is on (the 2026-12-17 visual check, twelve of them, found the card it
        // brought under the list).
        const blocks = await frame.evaluate(() => [...document.querySelectorAll("main p[data-block-id]")].map((node) => ({ id: node.getAttribute("data-block-id"), text: node.textContent })));
        const more = [...[5, 6, 7, 8, 9, 10, 11, 12], ...[30, 31, 32, 33, 34, 35, 36, 37]].map((n, index) => ({ n, done: index < 8 }));
        for (const { n } of more) {
          const block = blocks.find((each) => each.text.startsWith(`第${n}段：`));
          if (block) await at.route(kind, "POST", { body: { put: { id: `${kind === "md" ? "m" : "h"}c${String(n).padStart(6, "0")}`, text: `第${n}段的批注`, anchor: { kind: "blocks", blocks: [block.id], quote: block.text } } } });
        }
        await at.route(kind, "POST", { body: { resolve: more.filter((each) => each.done).map(({ n }) => `${kind === "md" ? "m" : "h"}c${String(n).padStart(6, "0")}`) } });
        frame = await at.open(kind);
      }
      await frame.evaluate(() => scrollTo(0, 0));
      await t.sleep(400);
      const label = `${kind} ${wide ? "wide" : "narrow"}`;
      // The middle one, resolved: its row in 已完成.
      await openList(t, context);
      await pressRow(t, "resolved", "正中这一条");
      await t.sleep(300);
      let now = await centreOf(frame, "正中那一条要看的字");
      MEASURED[`${label}: resolved words`] = now?.off;
      t.check(await listOpen(t), `${label}: its row (resolved): the list stays open`);
      t.check(Boolean(now) && Math.abs(now.off) <= 1, `${label}: its words at the middle of the page's window (${now?.off}px off)`, JSON.stringify(now));
      t.check(await waitFor(t, () => frame.evaluate(() => Boolean(document.querySelector(".ge-note-card[data-done]"))), 2000), `${label}: its card shows`);
      let under = await underList(t, frame, "正中这一条");
      MEASURED[`${label}: resolved card under the list`] = under.covered;
      const backClear = Boolean(under.back) && (under.back.right <= under.list.left || under.back.left >= under.list.right || under.back.top >= under.list.bottom || under.back.bottom <= under.list.top);
      t.check(under.covered === 0 && backClear && under.list.bottom > under.card.top, `${label}: its card clear of the list (${under.covered}px² under it, the list down to ${under.list?.bottom}), 恢复为未处理 in sight`, JSON.stringify(under));
      t.check(under.markersUnder.length === 0, `${label}: no marker half under the list`, JSON.stringify(under));
      if (wide) await shoot(t, `${kind}-16-list-centre-resolved`);
      else await shoot(t, `${kind}-16-list-centre-resolved-narrow`);
      // An open one on words, the list still open: the same; a block anchor: its block at the middle.
      await frame.evaluate(() => scrollTo(0, 0));
      await pressRow(t, "open", "整块这一条");
      now = await blockCentreOf(frame, "第25段");
      MEASURED[`${label}: open block`] = now?.off;
      t.check(Boolean(now) && Math.abs(now.off) <= 1 && (await listOpen(t)), `${label}: a block anchor's row: its block at the middle (${now?.off}px off), the list open`, JSON.stringify(now));
      under = await underList(t, frame, "整块这一条");
      MEASURED[`${label}: open block card under the list`] = under.covered;
      t.check(under.covered === 0 && under.markersUnder.length === 0, `${label}: a block anchor's card clear of the list too (${under.covered}px² under it), no marker half under it`, JSON.stringify(under));
      if (wide) await shoot(t, `${kind}-16-list-centre-open-block`);
      // Near the start: as far up as it goes; near the end: as far down.
      await pressRow(t, "open", "开头这一条");
      now = await centreOf(frame, "开头附近的字");
      t.check(Boolean(now) && now.scroll === 0 && now.top >= 0 && now.bottom <= now.height, `${label}: near the start: the page at its top, the words in sight`, JSON.stringify(now));
      await pressRow(t, "open", "结尾这一条");
      now = await centreOf(frame, "结尾附近的字");
      t.check(Boolean(now) && Math.abs(now.scroll - now.most) <= 1 && now.top >= 0 && now.bottom <= now.height, `${label}: near the end: the page at its end, the words in sight`, JSON.stringify(now));
      if (wide) await shoot(t, `${kind}-17-list-centre-end`);
      await closeList(t, context);
      // The list closed (Esc): the open one left in front back in the margin with the others (no longer aside).
      if (wide) {
        await t.sleep(400);
        const looks = await looksOf(frame);
        const end = Object.values(looks.cards).find((card) => card.id && card.front);
        const lefts = [...new Set(Object.values(looks.cards).map((card) => Math.round(card.left)))];
        const aside = await frame.evaluate(() => document.querySelectorAll(".ge-note-card[data-aside]").length);
        t.check(Boolean(end) && aside === 0 && lefts.length === 1, `${label}: Esc: the card left in front back in the margin with the others`, JSON.stringify({ lefts, aside, end }));
      }
    }
  }
  await t.page.setViewport({ ...WIDE, deviceScaleFactor: 1 });

  // A plain page: its words at the middle of the frame's window.
  const site = await makeSite(t, "noted-centre");
  await write(path.join(site.root, "report.html"), `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>长页</title><style>body { font: 16px/1.6 system-ui; max-width: 640px; margin: 40px auto; } p { margin: 0 0 18px; }</style></head>
<body><h1>长页</h1>
${LONG.map((text, index) => `<p id="p${index + 1}">${text}</p>`).join("\n")}
<script>document.body.dataset.ready = "1";</script>
</body></html>
`);
  const doc = await openSite(t, context, site);
  const frames = await webFrames(t, waitFor, site, doc);
  t.check(Boolean(frames), "plain page opened");
  if (frames) {
    frames.doc = doc;
    await frames.inner.evaluate(() => scrollTo(0, document.documentElement.scrollHeight / 2 - innerHeight / 2));
    await t.sleep(300);
    t.check(await webNote(t, waitFor, frames, ["#p21", 4, 13], "网页正中这一条"), "plain page: a note in the middle");
    const id = (await notesOnDisk(t, doc)).find((item) => item.text === "网页正中这一条")?.id;
    await frames.inner.evaluate(() => { getSelection().removeAllRanges(); scrollTo(0, 0); });
    await t.page.mouse.move(200, 860);
    await t.sleep(400);
    for (const tab of ["open", "resolved"]) {
      if (tab === "resolved") {
        await openList(t, context);
        await rowAction(t, context, "网页正中这一条", "标为已完成");
        await waitFor(t, async () => (await notesOnDisk(t, doc)).find((item) => item.id === id)?.status === "resolved", 5000);
        if (await listOpen(t)) await closeList(t, context);
        await frames.inner.evaluate(() => scrollTo(0, 0));
        await t.sleep(400);
      }
      await openList(t, context);
      await pressRow(t, tab, "网页正中这一条");
      await t.sleep(400);
      const now = await centreOf(frames.inner, "这里是正中那一条要看的字");
      MEASURED[`web ${tab}`] = now?.off;
      t.check(Boolean(now) && Math.abs(now.off) <= 1 && (await listOpen(t)), `plain page (${tab}): its words at the middle of the frame's window (${now?.off}px off), the list open`, JSON.stringify(now));
      t.check(await waitFor(t, async () => (await webNow(t, frames)).card?.id === id, 3000), `plain page (${tab}): its card`);
      await t.sleep(200);
      const under = await underList(t, frames.host, "网页正中这一条", { card: ".web-note-float .ge-note-card", markers: (await webNow(t, frames)).markers });
      MEASURED[`web ${tab} card under the list`] = under.covered;
      t.check(under.covered === 0 && under.markersUnder.length === 0, `plain page (${tab}): its card clear of the list (${under.covered}px² under it)`, JSON.stringify(under));
      if (tab === "resolved") await shoot(t, "web-6-list-centre-resolved");
      await closeList(t, context);
    }
    expectedErrors(t, "notesListCentre");
  }

  // A database record's details (a surface of the document's that scrolls): its words at the middle of what shows of them.
  const body = Array.from({ length: 30 }, (_, index) => `<p>正文第${index + 1}段${index === 15 ? "：详情里正中要看的字。" : "：填满详情的一行字。"}</p>`).join("\n          ");
  const records = htmlOf([]).replace("</header>", `</header>\n  ${WITH_BODIES.replace("<p>登录页的正文：先做手机号登录。</p>", body)}`).replace("<title>周报</title>", "<title>任务</title>");
  const atDb = await openBoth(t, context, "notes-centre-db", { [NAMES.md]: LONG_MD, [NAMES.html]: records });
  let frame = await atDb.open("html");
  if (!frame) return;
  const details = async () => {
    await frame.evaluate(() => document.querySelectorAll(".doc-database-app [data-rowid] .open-btn")[0]?.click());
    return waitFor(t, () => frame.evaluate(() => Boolean(document.querySelector(".doc-database-pages[data-doc-peek] [data-doc-shown]"))), 5000);
  };
  t.check(await details(), "record details open");
  await t.sleep(500);
  await frame.evaluate(() => { const panel = document.querySelector(".doc-database-pages[data-doc-peek]"); const para = [...panel.querySelectorAll("p")].find((node) => node.textContent.includes("详情里正中")); panel.scrollTop += para.getBoundingClientRect().top - panel.getBoundingClientRect().top - 200; });
  await t.sleep(300);
  await noteOn(t, context, atDb, "html", frame, { words: "详情里正中要看的字", text: "详情这一条" });
  await frame.evaluate(() => { document.querySelector(".doc-database-pages[data-doc-peek]").scrollTop = 0; });
  await t.page.mouse.move(200, 860);
  await t.sleep(400);
  const inDetails = (frame) => frame.evaluate(() => {
    const panel = document.querySelector(".doc-database-pages[data-doc-peek]");
    if (!panel) return null;
    const para = [...panel.querySelectorAll("p")].find((node) => node.textContent.includes("详情里正中"));
    const text = [...para.childNodes].find((node) => node.nodeType === 3 && node.data.includes("详情里正中"));
    const range = document.createRange();
    range.setStart(text, text.data.indexOf("详情里正中"));
    range.setEnd(text, text.data.indexOf("详情里正中") + 9);
    const rect = range.getBoundingClientRect();
    const box = panel.getBoundingClientRect();
    const top = Math.max(0, box.top + panel.clientTop);
    const bottom = Math.min(document.documentElement.clientHeight, box.top + panel.clientTop + panel.clientHeight);
    return { off: Math.round(((rect.top + rect.bottom) / 2 - (top + bottom) / 2) * 100) / 100, scroll: panel.scrollTop, area: { top, bottom } };
  });
  for (const tab of ["open", "resolved"]) {
    if (tab === "resolved") {
      const note = await atDb.byText("html", "详情这一条");
      if (note) await atDb.route("html", "POST", { body: { resolve: [note.id] } });
      frame = await atDb.open("html");
      await details();
      await t.sleep(500);
    }
    // (The record's band stands over the top bar's buttons while its details show: the list opened by its key, Ctrl+Alt+M with
    // nothing selected in the page.)
    await frame.evaluate(() => getSelection()?.removeAllRanges());
    await t.combo(["Control", "Alt"], "KeyM");
    t.check(await waitFor(t, () => listOpen(t), 3000), `record details (${tab}): the list opened by its key`);
    await pressRow(t, tab, "详情这一条");
    await t.sleep(400);
    const now = await inDetails(frame);
    MEASURED[`record details ${tab}`] = now?.off;
    t.check(Boolean(now) && now.scroll > 0 && Math.abs(now.off) <= 1 && (await listOpen(t)), `record details (${tab}): its words at the middle of what shows of the details (${now?.off}px off), the list open`, JSON.stringify(now));
    const under = await underList(t, frame, "详情这一条");
    MEASURED[`record details ${tab} card under the list`] = under.covered;
    t.check(under.covered === 0 && under.markersUnder.length === 0, `record details (${tab}): its card clear of the list (${under.covered}px² under it)`, JSON.stringify(under));
    if (tab === "resolved") await shoot(t, "html-18-list-centre-record-details");
    await closeList(t, context);
  }
  t.note?.(`centre measures: ${JSON.stringify(MEASURED)}`);
  if (SHOTS) await fs.writeFile(path.join(SHOTS, "centre.json"), JSON.stringify(MEASURED, null, 2));
}
