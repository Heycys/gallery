import fs from "node:fs/promises";
import path from "node:path";
import { cardTyping, dragWords, expectedErrors, frameBox, layerOf, makeSite, notesOnDisk, noting, openSite, webFrames, write } from "./folder-web.mjs";
import { NAMES, caretIn, openBoth, openList, wordsAt } from "./notes-align.mjs";
import { SOURCE_VIEW, cardOf, ctrlAltM, dragSource, marksOf } from "./md-notes-source.mjs";
import { shownFrame, sourceFolder, toggle } from "./source-view.mjs";

// 标为已完成 on a note's card: when it is there and what its press draws (the user's 2026-12-26: “第一次写批注不应该在两行的时候就直接出现
// ‘已完成’的打钩按钮，这个很误导，用户以为是确认，应该是这个批注已经编辑完毕了，焦点跑到外面了，或在第二次及以后打开的时候，才出现这个打钩图标，建议这个
// 图标换成圆角矩形，然后点一下里面有一个打钩的动画”; docs/editor.md "Cards in the margin").
// notesFirstWriting       a Gallery document and a Markdown page: a new note written over two lines and saved, an input method composing in it,
//                 Ctrl+Z, another tab and back: no 标为已完成 all along, its field as wide as with none; the keys out of it, it is there
//                 under the pointer (at rest never seen, no flash of it), its words where they were; its card pressed and written in again,
//                 it stays; the page loaded again while one is first written, it is there; with no room, none by its words, there from its marker. At rest an empty square;
//                 pressed, the check is drawn first (whole before the card begins to fade), the server refusing it empties the square again;
//                 nothing may move (prefers-reduced-motion): the check there at once, then the card gone; the list's row ··· has the same mark,
//                 its check drawn before the list closes.
// notesFirstWritingWeb    the same on a plain page: none while it is first written, the page pressed beside it, from its bubble it is there.
// notesFirstWritingSource a Markdown file's source view: a new note's card has none; from its dot it is there, and pressed the check is drawn,
//                 the card fades and its dot goes; from the list's row, its card open, the same.
// GALLERY_NOTES_FIRST_SHOTS=<folder>: pictures of each state, light and dark, at GALLERY_NOTES_FIRST_SCALE (1.25).

const SHOTS = process.env.GALLERY_NOTES_FIRST_SHOTS ?? "";
const SCALE = Number(process.env.GALLERY_NOTES_FIRST_SCALE ?? 1.25) || 1.25;
const KINDS = (process.env.GALLERY_NOTES_FIRST_KINDS ?? "html,md").split(",");
const WIDE = { width: 1440, height: 900 };
const NARROW = { width: 1180, height: 900 };
const LONG = "补上超时多久，以及是哪一个接口超时，最好附上日志里的那一行";
const SHORT = "写清是谁做的";

async function shoot(t, name) {
  if (!SHOTS) return;
  await fs.mkdir(SHOTS, { recursive: true });
  for (const value of ["light", "dark"]) {
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value }]);
    await t.sleep(350);
    await t.page.screenshot({ path: path.join(SHOTS, `${name}-${value}.png`) });
  }
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  await t.sleep(200);
}

// The card whose words start `value`: whether the keys are in it, its 标为已完成 (whether there and seen, what it draws: an empty
// square is one line and no check), its field against its delete, and where its field's first character stands.
const cardNow = (frame, value, { card = ".ge-note-card", tick = ".ge-note-tick", erase = ".ge-note-delete" } = {}) => frame.evaluate(({ value, card, tick, erase }) => {
  const node = [...document.querySelectorAll(card)].find((each) => each.querySelector("textarea")?.value.startsWith(value) && each.getClientRects().length);
  if (!node) return null;
  const box = (each) => { const rect = each.getBoundingClientRect(); return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, width: rect.width, height: rect.height }; };
  const field = node.querySelector("textarea");
  const mark = node.querySelector(tick);
  const shows = Boolean(mark) && mark.getClientRects().length > 0;
  return {
    ...box(node), typing: node.contains(document.activeElement), front: node.hasAttribute("data-front"), low: node.hasAttribute("data-low"), field: box(field), value: field.value,
    tick: shows ? { ...box(mark), seen: getComputedStyle(mark).opacity === "1", label: mark.getAttribute("aria-label"), drawn: mark.querySelector("svg").hasAttribute("data-drawn"), lines: mark.querySelectorAll("svg > *").length } : null,
    erase: node.querySelector(erase) ? box(node.querySelector(erase)) : null,
  };
}, { value, card, tick, erase });

// Every frame for `ms`: the card's opacity (null: gone), how much of its check is drawn (0 to 1; null: an empty square), how much of
// the square's line is left out for it.
const filmed = (frame, { value, ms = 1200, card = ".ge-note-card", tick = ".ge-note-tick" }) => frame.evaluate(({ value, ms, card, tick }) => {
  const node = [...document.querySelectorAll(card)].find((each) => each.querySelector("textarea")?.value.startsWith(value));
  const frames = (window.__markFilm = []);
  const start = performance.now();
  const dash = (path) => { const [on, off] = getComputedStyle(path).strokeDasharray.split(",").map(parseFloat); return Number.isFinite(on) ? { on, off } : null; };
  const step = () => {
    const shown = Boolean(node?.isConnected && node.getClientRects().length);
    const svg = node?.querySelector(`${tick} svg`);
    const [square, check] = svg?.hasAttribute("data-drawn") ? svg.querySelectorAll("path") : [];
    const line = check && dash(check);
    const whole = check ? Number(check.getAttribute("pathLength")) : 1;
    frames.push({ t: Math.round(performance.now() - start), opacity: shown ? Number(getComputedStyle(node).opacity) : null, check: check ? Math.min(1, line ? line.on / whole : 1) : null, gap: square ? dash(square)?.off ?? 0 : null });
    if (performance.now() - start < ms) requestAnimationFrame(step);
    else window.__markFilmed = true;
  };
  window.__markFilmed = false;
  requestAnimationFrame(step);
  return Boolean(node);
}, { value, ms, card, tick });
// Every frame from now till it is read (`leftFilm`: each that differs from the one before): how much of the card's 标为已完成 is seen
// (null: not there), and of its delete.
const filmLeaving = (frame, value) => frame.evaluate((value) => {
  const node = [...document.querySelectorAll(".ge-note-card")].find((each) => each.querySelector("textarea")?.value.startsWith(value));
  const seen = (each) => (each?.getClientRects().length ? Number(getComputedStyle(each).opacity) : null);
  const film = (window.__leftFilm = { on: true, frames: [] });
  const step = () => {
    film.frames.push([seen(node?.querySelector(".ge-note-tick")), seen(node?.querySelector(".ge-note-delete"))]);
    if (film.on) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}, value);
const leftFilm = async (frame) => (await frame.evaluate(() => { window.__leftFilm.on = false; return window.__leftFilm.frames; }))
  .filter((each, index, all) => index === 0 || String(each) !== String(all[index - 1]));
// The keys left a card written for the first time, no pointer on it: its 标为已完成 comes unseen, never there for a moment and gone.
const unseen = (frames) => frames.some(([tick]) => tick === 0) && frames.every(([tick]) => !tick) && frames.at(-1)[1] === 0;
const film = async (t, waitFor, frame) => {
  await waitFor(t, () => frame.evaluate(() => window.__markFilmed === true), 6000);
  return frame.evaluate(() => window.__markFilm);
};
// What a film says: the check goes from none to whole while the card is whole, the square's line gives way for it, and only then the
// card fades, gone within `by` ms of the check's first frame.
function markOf(frames, by = 700) {
  const first = frames.find((each) => each.check !== null);
  const drawing = frames.filter((each) => each.check !== null && each.check < 0.995);
  const fading = frames.find((each) => each.opacity !== null && each.opacity < 0.995);
  const gone = frames.find((each) => each.opacity === null || each.opacity === 0);
  const before = first ? frames.filter((each) => each.t >= first.t && (!fading || each.t < fading.t)) : [];
  return {
    drawn: drawing.length >= 3 && drawing.every((each, index) => index === 0 || each.check >= drawing[index - 1].check - 0.001) && drawing.every((each) => each.opacity === 1),
    whole: Boolean(fading) && fading.check >= 0.995 && fading.gap > 8,
    gives: before.some((each) => each.gap < 0.2) && before.some((each) => each.gap > 8),
    gone: Boolean(gone && first) && gone.t - first.t <= by,
    steps: frames.filter((each) => each.check !== null && each.opacity).map((each) => `${each.t}:${each.check.toFixed(2)}/${each.gap.toFixed(1)}/${each.opacity.toFixed(2)}`).join(" "),
  };
}

const pointIn = async (frame, rect) => {
  const box = await (await frame.frameElement()).boundingBox();
  return [box.x + rect.left + rect.width / 2, box.y + rect.top + rect.height / 2];
};
const press = async (t, frame, rect) => {
  const at = await pointIn(frame, rect);
  await t.page.mouse.move(...at, { steps: 3 });
  await t.page.mouse.click(...at);
};
const over = async (t, frame, rect) => {
  const [x] = await pointIn(frame, rect);
  const box = await (await frame.frameElement()).boundingBox();
  await t.page.mouse.move(x - 40, box.y + rect.top + 12, { steps: 4 });
  await t.sleep(350);
};
const away = async (t) => {
  await t.page.mouse.move(200, 860, { steps: 4 });
  await t.sleep(700);
};
// Another tab in front, then this one again.
async function leaveAndBack(t) {
  const other = await t.page.browser().newPage();
  await other.bringToFront();
  await t.sleep(500);
  await t.page.bringToFront();
  await other.close();
  await t.sleep(400);
}
async function composed(t, letters, words) {
  const cdp = await t.page.createCDPSession();
  try {
    await cdp.send("Input.imeSetComposition", { text: letters, selectionStart: letters.length, selectionEnd: letters.length });
    await t.sleep(200);
    return async () => { await cdp.send("Input.insertText", { text: words }); };
  } finally {
    setTimeout(() => cdp.detach().catch(() => {}), 2000);
  }
}
const undo = async (t) => {
  await t.page.keyboard.down("Control");
  await t.page.keyboard.press("KeyZ");
  await t.page.keyboard.up("Control");
};

async function firstOf(t, context, at, kind) {
  const { waitFor } = context;
  await t.page.setViewport({ ...WIDE, deviceScaleFactor: SHOTS ? SCALE : 1 });
  let frame = await at.open(kind);
  if (!frame) return;
  const none = async (label, value = LONG) => {
    const now = await cardNow(frame, value.slice(0, 4));
    t.check(Boolean(now) && now.typing && now.tick === null && !now.low && Math.abs(now.right - now.field.right - 40) <= 1, `${kind}, ${label}: no 标为已完成 while it is first written, its field as wide as with none`, JSON.stringify(now));
    return now;
  };
  const start = async (words) => {
    const spot = await wordsAt(frame, words);
    await t.page.mouse.move(spot.left + 1, spot.top);
    await t.page.mouse.down();
    await t.page.mouse.move(spot.right - 1, spot.bottom, { steps: 8 });
    await t.page.mouse.up();
    await t.sleep(400);
    await ctrlAltM(t);
  };
  // Written for the first time, over two lines, saved meanwhile.
  await start("登录超时");
  await t.type(LONG);
  t.check(await waitFor(t, async () => Boolean(await at.byText(kind, LONG)), 8000), `${kind}: saved while it is written`);
  await t.sleep(900);
  const written = await none("two lines, saved");
  t.check(written?.field.height === 44, `${kind}: its words on two lines`, JSON.stringify(written));
  await shoot(t, `${kind}-1-first-writing`);
  const commit = await composed(t, "ni hao", "你好");
  await none("an input method composing");
  await commit();
  await t.sleep(200);
  await undo(t);
  await t.sleep(200);
  await none("Ctrl+Z");
  await leaveAndBack(t);
  await none("another tab and back");
  // The keys out of it: there, under the pointer; its words where they were.
  const was = await cardNow(frame, LONG.slice(0, 4));
  await away(t);
  await filmLeaving(frame, LONG.slice(0, 4));
  if (kind === "md") await t.press("Enter");
  else await caretIn(t, frame, "第一段");
  await away(t);
  const left = await leftFilm(frame);
  t.check(unseen(left), `${kind}: left by ${kind === "md" ? "Enter" : "a press elsewhere"}: 标为已完成 comes unseen, no flash of it`, JSON.stringify(left));
  const rest = await cardNow(frame, LONG.slice(0, 4));
  t.check(rest && !rest.typing && rest.tick && !rest.tick.seen, `${kind}: the keys out, at rest: its buttons put away`, JSON.stringify(rest));
  await over(t, frame, rest);
  let now = await cardNow(frame, LONG.slice(0, 4));
  t.check(now?.tick?.seen && now.tick.label === "标为已完成" && now.low && now.tick.top >= now.erase.bottom - 3, `${kind}: under the pointer 标为已完成 is there, under its delete`, JSON.stringify(now));
  t.check(now.tick.lines === 1 && !now.tick.drawn, `${kind}: an empty square, no check in it`, JSON.stringify(now.tick));
  t.check(was && Math.abs(now.field.width - was.field.width) <= 0.5 && now.field.height === was.field.height, `${kind}: its words as they were: the field neither wider nor taller`, JSON.stringify({ was: was?.field, now: now.field }));
  await shoot(t, `${kind}-2-left-hover`);
  // Opened again and written in: it stays.
  await press(t, frame, now.field);
  await t.sleep(400);
  await t.page.keyboard.press("End");
  await t.type("啊");
  await t.sleep(300);
  now = await cardNow(frame, LONG.slice(0, 4));
  t.check(now?.typing && now.tick?.seen, `${kind}: opened again, written in: 标为已完成 stays`, JSON.stringify(now));
  await t.press("Escape");
  await t.sleep(700);
  // A new one of one line, the page loaded again while it is written: at rest after it, 标为已完成 left of its delete.
  await start("接口联调完成");
  await t.type(SHORT);
  await waitFor(t, async () => Boolean(await at.byText(kind, SHORT)), 8000);
  await none("one line, saved", SHORT);
  frame = await at.open(kind);
  await waitFor(t, async () => Boolean(await cardNow(frame, SHORT)), 8000);
  await away(t);
  await over(t, frame, await cardNow(frame, SHORT));
  now = await cardNow(frame, SHORT);
  t.check(now?.tick?.seen && !now.low && now.tick.right <= now.erase.left, `${kind}: loaded again: 标为已完成 left of its delete`, JSON.stringify(now));
  await shoot(t, `${kind}-3-one-line-hover`);
  // The server refusing: the square empty again, the card whole.
  await frame.evaluate(() => {
    const fetched = window.fetch;
    window.fetch = (url, init) => (typeof init?.body === "string" && init.body.includes('"resolve"') ? Promise.resolve(new Response(JSON.stringify({ ok: false, reason: "error" }), { status: 500, headers: { "Content-Type": "application/json" } })) : fetched(url, init));
    window.__fetched = fetched;
  });
  await press(t, frame, now.tick);
  await t.sleep(900);
  await over(t, frame, await cardNow(frame, SHORT) ?? now);
  now = await cardNow(frame, SHORT);
  t.check(now?.tick && !now.tick.drawn && now.tick.lines === 1, `${kind}: refused by the server: its card back, the square empty`, JSON.stringify(now));
  await frame.evaluate(() => { window.fetch = window.__fetched; });
  // Pressed: the check drawn, then the card fades.
  await filmed(frame, { value: SHORT });
  await press(t, frame, now.tick);
  const pressed = markOf(await film(t, waitFor, frame));
  t.check(pressed.drawn && pressed.whole && pressed.gives && pressed.gone, `${kind}: pressed, the check is drawn and the square's line gives way, then the card fades (${pressed.steps})`, JSON.stringify(pressed));
  t.check(await waitFor(t, async () => (await at.byText(kind, SHORT))?.status === "resolved", 5000), `${kind}: resolved`);
  // Nothing may move: the check there at once, the card whole till it goes.
  await t.page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
  await away(t);
  await over(t, frame, await cardNow(frame, LONG.slice(0, 4)));
  await filmed(frame, { value: LONG.slice(0, 4) });
  await press(t, frame, (await cardNow(frame, LONG.slice(0, 4))).tick);
  const still = (await film(t, waitFor, frame)).filter((each) => each.check !== null);
  const held = still.filter((each) => each.opacity === 1);
  t.check(held.length >= 3 && still.every((each) => each.check === 1 && (each.opacity === 1 || !each.opacity)) && held.at(-1).t - held[0].t >= 150, `${kind}: nothing may move: the check there at once, no fade`, JSON.stringify(still));
  await t.page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "no-preference" }]);
  await waitFor(t, async () => (await at.items(kind)).every((item) => item.status === "resolved"), 5000);

  // The list's row: the same mark, its check drawn before the list closes.
  const note = (await at.items(kind)).find((item) => item.text.startsWith(LONG.slice(0, 4)));
  await at.route(kind, "POST", { body: { reopen: [note.id] } });
  await openList(t, context);
  await waitFor(t, () => t.page.evaluate((words) => [...document.querySelectorAll(".annot-list .menu-scroll .menu-item")].some((node) => node.textContent.includes(words)), LONG.slice(0, 4)), 5000);
  await context.noteRowMore(t, note.text);
  await waitFor(t, () => t.page.evaluate(() => [...document.querySelectorAll(".menu-sub .mi-label")].some((node) => node.textContent === "标为已完成")), 4000);
  const row = () => t.page.evaluate(() => {
    const item = [...document.querySelectorAll(".menu-sub .menu-item")].find((node) => node.querySelector(".mi-label")?.textContent === "标为已完成");
    const svg = item?.querySelector(".mi-icon svg");
    if (!svg) return null;
    const rect = item.getBoundingClientRect();
    return { x: rect.left + 40, y: rect.top + rect.height / 2, lines: svg.children.length, drawn: svg.hasAttribute("data-drawn") };
  });
  const before = await row();
  t.check(before && before.lines === 1 && !before.drawn, `${kind}: the list's 标为已完成: the same empty square`, JSON.stringify(before));
  await shoot(t, `${kind}-4-list-row`);
  if (before) {
    await t.page.mouse.move(before.x, before.y, { steps: 3 });
    await t.sleep(200);
    await t.page.evaluate(() => {
      window.__rowFilm = [];
      const start = performance.now();
      const step = () => {
        const svg = [...document.querySelectorAll(".menu-sub .menu-item")].find((node) => node.querySelector(".mi-label")?.textContent === "标为已完成")?.querySelector(".mi-icon svg");
        const check = svg?.hasAttribute("data-drawn") ? svg.querySelectorAll("path")[1] : null;
        window.__rowFilm.push(!svg ? "gone" : check ? Math.min(1, (Number.isNaN(parseFloat(getComputedStyle(check).strokeDasharray)) ? 99 : parseFloat(getComputedStyle(check).strokeDasharray)) / Number(check.getAttribute("pathLength"))) : "empty");
        if (performance.now() - start < 1200) requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    });
    await t.page.mouse.click(before.x, before.y);
    await t.sleep(1300);
    const rows = await t.page.evaluate(() => window.__rowFilm);
    const drawing = rows.filter((each) => typeof each === "number");
    // (The list closes by a timer as long as the check takes, a frame or two before the check's own last one: its tip, at the most, is not seen.)
    t.check(drawing.length >= 4 && drawing[0] < 0.5 && drawing.at(-1) >= 0.9 && rows.at(-1) === "gone", `${kind}: pressed there, its check is drawn, then the list closes`, JSON.stringify(rows));
    t.check(await waitFor(t, async () => (await at.items(kind)).every((item) => item.status === "resolved"), 5000) && !(await t.page.evaluate(() => Boolean(document.querySelector(".annot-list")))), `${kind}: resolved, the list closed`);
  }

  // With no room: by its words none; closed, from its marker it is there.
  await t.page.setViewport({ ...NARROW, deviceScaleFactor: SHOTS ? SCALE : 1 });
  await t.sleep(700);
  await start("服务器扩容");
  await t.type(LONG);
  await waitFor(t, async () => (await at.items(kind)).filter((item) => item.text === LONG).length > 0, 8000);
  await t.sleep(500);
  await none("with no room");
  await shoot(t, `${kind}-5-narrow-first`);
  await t.press("Escape");
  await away(t);
  const marker = await frame.evaluate(() => { const node = [...document.querySelectorAll(".ge-note-marker")].find((each) => each.getClientRects().length); if (!node) return null; const rect = node.getBoundingClientRect(); return { left: rect.left, top: rect.top, width: rect.width, height: rect.height }; });
  if (marker) {
    await t.page.mouse.move(...(await pointIn(frame, marker)), { steps: 6 });
    await waitFor(t, async () => Boolean(await cardNow(frame, LONG.slice(0, 4))), 3000);
    await t.sleep(300);
  }
  now = await cardNow(frame, LONG.slice(0, 4));
  t.check(now?.tick?.seen && now.low, `${kind}: with no room, from its marker: 标为已完成 there`, JSON.stringify(now));
  await shoot(t, `${kind}-6-narrow-marker`);
  // Its press from a hover: the card stays till the check is drawn and it has faded, though no pointer reaches it.
  if (now?.tick) {
    await filmed(frame, { value: LONG.slice(0, 4) });
    await press(t, frame, now.tick);
    const shown = markOf(await film(t, waitFor, frame));
    t.check(shown.drawn && shown.whole && shown.gone, `${kind}: with no room, the check drawn, then the card fades (${shown.steps})`, JSON.stringify(shown));
  }
}

const PARAS = ["第一段：项目按计划推进，接口联调完成。", "第二段：本周修了三个问题，登录超时最急。", "第三段：服务器扩容还没有批下来。", "第四段：准备发布候选版本。"];
const MD = ["# 周报", "", ...PARAS.flatMap((text) => [text, ""])].join("\n");
const HTML = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="gallery:format" content="1">
<title>周报</title>
</head>
<body>
<main class="doc-page" data-doc-id="draft">
  <header class="doc-header"><h1 class="doc-title">周报</h1></header>
${PARAS.map((text, index) => `  <p data-block-id="p${String(index + 1).padStart(7, "0")}">${text}</p>`).join("\n")}
</main>
</body>
</html>
`;

export async function notesFirstWriting(t, context) {
  const at = await openBoth(t, context, "notes-first", { [NAMES.md]: MD, [NAMES.html]: HTML });
  for (const kind of KINDS) await firstOf(t, context, at, kind);
}

const WEB_PAGE = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>季报</title><style>body{font:16px/1.7 system-ui;margin:40px;max-width:720px}</style></head>
<body data-ready="1"><h1>季报</h1><p id="one">第一季度销售额上涨了两成。</p><p id="two">第二季度和上季持平。</p><p id="three">第三季度毛利率下降。</p></body></html>
`;

export async function notesFirstWritingWeb(t, context) {
  const { waitFor } = context;
  await t.page.setViewport({ ...WIDE, deviceScaleFactor: SHOTS ? SCALE : 1 });
  const site = await makeSite(t, "noted-first");
  await write(path.join(site.root, "report.html"), WEB_PAGE);
  const doc = await openSite(t, context, site);
  const frames = await webFrames(t, waitFor, site, doc);
  t.check(Boolean(frames), "opened");
  if (!frames) return;
  const value = LONG.slice(0, 4);
  const now = () => cardNow(frames.host, value, { card: ".web-note-float .ge-note-card" });
  const none = async (label) => {
    const card = await now();
    t.check(Boolean(card) && card.typing && card.tick === null && !card.low && Math.abs(card.right - card.field.right - 40) <= 1, `${label}: no 标为已完成 while it is first written, its field as wide as with none`, JSON.stringify(card));
  };
  t.check(await noting(t, waitFor, true), "批注 on");
  await dragWords(t, frames, { selector: "#two", from: 0, to: 4 });
  t.check(await waitFor(t, () => cardTyping(frames.host), 4000), "words let go: a card, the keys in it");
  await t.page.keyboard.type(LONG);
  t.check(await waitFor(t, async () => (await notesOnDisk(t, doc)).some((item) => item.text === LONG), 6000), "saved while it is written");
  await t.sleep(700);
  await none("two lines, saved");
  await shoot(t, "web-1-first-writing");
  const commit = await composed(t, "ni hao", "你好");
  await none("an input method composing");
  await commit();
  await undo(t);
  await t.sleep(300);
  await none("Ctrl+Z");
  await leaveAndBack(t);
  await none("another tab and back");
  await t.press("Escape");
  await noting(t, waitFor, false);
  await frames.inner.evaluate(() => getSelection().removeAllRanges());
  t.check(await waitFor(t, async () => !(await now()), 3000), "Esc: put away");
  await t.page.mouse.move(200, 860);
  await t.sleep(400);
  // From its bubble: there; written in, it stays.
  const bubble = async () => { const one = (await layerOf(t, frames)).find((each) => each.classes.includes("bubble") && each.opacity > 0); const box = await frameBox(frames.host); return one ? { left: one.x + box.x, top: one.y + box.y, width: one.w, height: one.h } : null; };
  t.check(await waitFor(t, async () => Boolean(await bubble()), 4000), "its bubble");
  await press(t, frames.host, await bubble());
  await waitFor(t, async () => (await now())?.typing, 4000);
  await t.sleep(300);
  let card = await now();
  t.check(card?.tick?.seen && card.low && card.tick.lines === 1 && !card.tick.drawn, "opened again: 标为已完成 there, an empty square under its delete", JSON.stringify(card));
  await shoot(t, "web-2-again");
  await t.page.keyboard.press("End");
  await t.type("啊");
  await t.sleep(200);
  t.check(Boolean((await now())?.tick), "written in: it stays", JSON.stringify(await now()));
  await t.sleep(900);
  card = await now();
  // Pressed: the check drawn, the bubble whole till the card fades.
  await filmed(frames.host, { value, card: ".web-note-float .ge-note-card" });
  if (card?.tick) await press(t, frames.host, card.tick);
  await t.sleep(90);
  const meanwhile = await bubble();
  const shown = markOf(await film(t, waitFor, frames.host));
  t.check(shown.drawn && shown.whole && shown.gives && shown.gone, `pressed, the check is drawn, then the card fades (${shown.steps})`, JSON.stringify(shown));
  t.check(Boolean(meanwhile), "its bubble there while the check is drawn");
  t.check(await waitFor(t, async () => (await notesOnDisk(t, doc)).every((item) => item.status === "resolved"), 5000) && (await waitFor(t, async () => !(await bubble()), 3000)), "resolved, its bubble gone");
  expectedErrors(t, "notesFirstWritingWeb");
}

export async function notesFirstWritingSource(t, context) {
  const { openHome, waitFor, workbenchPost } = context;
  await t.page.setViewport({ ...WIDE, deviceScaleFactor: SHOTS ? SCALE : 1 });
  const made = await sourceFolder(t, { openHome, workbenchPost }, "notes-first-source", { "周报.md": MD });
  const id = await made.idOf("周报.md");
  const notesFile = path.join(t.root, "data", "documents", id, "annotations.json");
  const kept = async () => { const held = await fs.readFile(notesFile, "utf8").catch(() => null); return held === null ? [] : JSON.parse(held).items; };
  await made.click("周报.md");
  t.check(Boolean(await shownFrame(t, waitFor, id)), "the document shows");
  await t.sleep(900);
  await toggle(t, "source", false);
  const source = await shownFrame(t, waitFor, id, "source");
  t.check(Boolean(source), "the source view shows");
  if (!source) return;
  await t.sleep(600);
  const parts = { card: "[data-tv-note-card]", tick: "[data-tv-note-done]", erase: "[data-tv-note-delete]" };
  const now = (value) => cardNow(source, value.slice(0, 4), parts);
  const noteOf = async (words, text) => {
    await dragSource(t, source, words);
    await ctrlAltM(t);
    await waitFor(t, async () => (await cardOf(source))?.of === "new", 3000);
    await t.type(text);
    await t.sleep(900);
    const card = await now(text);
    t.check(card?.typing && card.tick === null && card.erase === null, `${text.slice(0, 6)}…: a new note's card: no 标为已完成`, JSON.stringify(card));
    await t.press("Enter");
    t.check(await waitFor(t, async () => (await kept()).some((item) => item.text === text), 8000) && (await waitFor(t, async () => !(await cardOf(source)), 3000)), `${text.slice(0, 6)}…: kept, its card closed`);
  };
  const dotAt = (line) => source.evaluate(({ VIEW, line }) => {
    const view = eval(VIEW); // eslint-disable-line no-eval
    const dot = [...document.querySelectorAll(".cm-lineNumbers .cm-gutterElement.cm-note-at")].find((node) => Number(node.textContent) === line);
    if (!dot || !view) return null;
    const rect = dot.getBoundingClientRect();
    return { left: rect.right - 12, top: rect.top, width: 12, height: rect.height };
  }, { VIEW: SOURCE_VIEW, line });
  await noteOf("登录超时", LONG);
  await noteOf("服务器扩容", SHORT);
  // From its dot: there, an empty square left of its delete; written in, it stays.
  await waitFor(t, async () => Boolean(await dotAt(5)), 5000);
  await press(t, source, await dotAt(5));
  t.check(await waitFor(t, async () => (await now(LONG))?.typing, 4000), "its dot pressed: its card, the keys in it", JSON.stringify(await cardOf(source)));
  let card = await now(LONG);
  t.check(card?.tick && card.tick.lines === 1 && !card.tick.drawn && card.tick.label === "标为已完成" && card.tick.right <= card.erase.left, "opened again: 标为已完成 there, an empty square left of its delete", JSON.stringify(card));
  await shoot(t, "source-1-again");
  await t.page.keyboard.press("End");
  await t.type("啊");
  t.check(Boolean((await now(LONG))?.tick), "written in: it stays");
  // Pressed: what was typed kept, the check drawn, the card gone, its dot with it.
  card = await now(LONG);
  await filmed(source, { value: LONG.slice(0, 4), card: parts.card, tick: parts.tick });
  if (card?.tick) await press(t, source, card.tick);
  const shown = markOf(await film(t, waitFor, source), 900);
  t.check(shown.drawn && shown.whole && shown.gives && shown.gone, `pressed, the check is drawn, then the card fades (${shown.steps})`, JSON.stringify(shown));
  t.check(await waitFor(t, async () => (await kept()).find((item) => item.text === `${LONG}啊`)?.status === "resolved", 5000), "resolved, with what was typed", JSON.stringify(await kept()));
  t.check(await waitFor(t, async () => { const marks = await marksOf(source); return !marks.dots.includes(5) && marks.dots.includes(7); }, 4000), "its dot gone, the other's there", JSON.stringify(await marksOf(source)));
  // From the list's row, its card open: the check drawn on the card too, then both gone.
  await press(t, source, await dotAt(7));
  await waitFor(t, async () => Boolean(await now(SHORT)), 4000);
  await context.clickAt(t, ".annot-btn");
  await waitFor(t, () => t.page.evaluate((words) => [...document.querySelectorAll(".annot-list .menu-scroll .menu-item")].some((node) => node.textContent.includes(words)), SHORT), 5000);
  await context.noteRowMore(t, SHORT);
  await waitFor(t, () => t.page.evaluate(() => [...document.querySelectorAll(".menu-sub .mi-label")].some((node) => node.textContent === "标为已完成")), 4000);
  const row = await t.page.evaluate(() => { const rect = [...document.querySelectorAll(".menu-sub .menu-item")].find((node) => node.querySelector(".mi-label")?.textContent === "标为已完成").getBoundingClientRect(); return [rect.left + 40, rect.top + rect.height / 2]; });
  await t.page.mouse.click(...row);
  t.check(await waitFor(t, async () => (await kept()).every((item) => item.status === "resolved"), 5000), "from the list's row: resolved", JSON.stringify(await kept()));
  t.check(await waitFor(t, async () => !(await cardOf(source)) && (await marksOf(source)).dots.length === 0, 4000), "its card and its dot gone", JSON.stringify([await cardOf(source), await marksOf(source)]));
  expectedErrors(t, "notesFirstWritingSource");
}
