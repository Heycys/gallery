import fs from "node:fs/promises";
import path from "node:path";
import { cardTyping, dragWords, expectedErrors, frameBox, layerOf, makeSite, notesOnDisk, noting, openSite, webFrames, write } from "./folder-web.mjs";
import { NAMES, caretIn, noteOn, openBoth, openList, pressTab, wordsAt } from "./notes-align.mjs";
import { cardOf, ctrlAltM, dragSource } from "./md-notes-source.mjs";
import { shownFrame, sourceFolder, toggle } from "./source-view.mjs";

// Where a note's card stands and what 批注 brings where the notes are all 已完成 (the user's 2026-12-28; docs/editor.md "Cards in the
// margin", "Starting one").
// notesLevel      a Gallery document and a Markdown page, 1536 by 864 at deviceScaleFactor 1 and 1.25 (“单行批注框的左侧中点水平对齐选中行的
//                 上边界线，这个如果是单行对单行的话，会感觉批注位置偏高”): the first line of a card in the margin level with the first line of
//                 what it is on, to the pixel: words of one line, of several, of a paragraph's later line, of a heading, of a table's
//                 cell, a code block, a paragraph and several blocks taken whole; as it is made, as it grows to several lines (its
//                 first line never moving), left, and opened again; a picture, which has no line: its top with the picture's; what is on
//                 the page's first line stays on the page, on its last line or by the window's foot in the window.
// notesLevelWeb   a plain page: the card from a note's bubble, its first line level with the bubble.
// notesAfterDone  “都标记为已完成了，那么重新点击那个的批注的时候就不需要显示旧的批注了，就直接是新的空白批注”: words and a block of a Gallery
//                 document and of a Markdown page whose only note is 已完成: 批注 on them again (Ctrl+Alt+M, the button beside the
//                 block) an empty card of a new note, the old one as it was; one open and one 已完成 on the same words: the open one's
//                 card; the old one from the list's 已完成 as ever.
// notesAfterDoneElsewhere the same on a plain page, and on a Markdown file's source view, whose dot opens the open one of a line that has
//                 an older 已完成 one too.
// GALLERY_NOTES_LEVEL_SHOTS=<folder>: pictures of each state (GALLERY_NOTES_LEVEL_DARK=1: dark ones too).

const SHOTS = process.env.GALLERY_NOTES_LEVEL_SHOTS ?? "";
const THEMES = process.env.GALLERY_NOTES_LEVEL_DARK ? ["light", "dark"] : ["light"];
const KINDS = (process.env.GALLERY_NOTES_LEVEL_KINDS ?? "html,md").split(",");
const VIEW = { width: 1536, height: 864 };

async function shoot(t, name) {
  if (!SHOTS) return;
  await fs.mkdir(SHOTS, { recursive: true });
  for (const value of THEMES) {
    if (THEMES.length > 1) {
      await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value }]);
      await t.sleep(350);
    }
    await t.page.screenshot({ path: path.join(SHOTS, `${name}${value === "dark" ? "-dark" : ""}.png`) });
  }
  if (THEMES.length > 1) {
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
    await t.sleep(200);
  }
}

const LONG_PARA = "第二段写得长一些，好让它在页面上占到三行：这周先把登录超时的问题查清楚，再把接口的错误码统一成一张表，然后请测试同学按新的表跑一遍回归，最后把结论写进周报里，方便下周一开评审会的时候大家对着同一份材料讨论，不用再各自去翻聊天记录找当时是怎么说的。";
const PICTURE = `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="180"><rect width="480" height="180" fill="#dfe7f3"/><circle cx="120" cy="90" r="46" fill="#8fb0dd"/><rect x="220" y="62" width="200" height="14" fill="#8fb0dd"/><rect x="220" y="92" width="140" height="14" fill="#b9cdea"/></svg>`;
const CODE = ["const total = rows.length;", "const failed = rows.filter((row) => !row.ok);", "report({ total, failed });"];
const MD = [
  "首行没有标题，这一行就是页面最上面的一行。", "",
  "第一段只有一行，接口联调完成。", "",
  LONG_PARA, "",
  "## 本周的风险", "",
  "第三段在标题下面，需要再催一次。", "",
  "| 事项 | 负责人 |", "| --- | --- |", "| 扩容审批 | 小林 |", "| 回归测试 | 小周 |", "",
  "```js", ...CODE, "```", "",
  "![示意图](pic.svg)", "",
  "第四段准备发布候选版本。", "",
  "第五段下周一开评审会。", "",
  ...Array.from({ length: 8 }, (_, index) => [`补充说明第 ${index + 1} 条，和批注没有关系。`, ""]).flat(),
  "最后一段在页面最下面。", "",
].join("\n");
const HTML = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="gallery:format" content="1">
<title>周报</title>
</head>
<body>
<main class="doc-page" data-doc-id="draft">
  <p data-block-id="p0000001">首行没有标题，这一行就是页面最上面的一行。</p>
  <p data-block-id="p0000002">第一段只有一行，接口联调完成。</p>
  <p data-block-id="p0000003">${LONG_PARA}</p>
  <h2 data-block-id="h0000001">本周的风险</h2>
  <p data-block-id="p0000004">第三段在标题下面，需要再催一次。</p>
  <table data-block-id="t0000001"><thead><tr><th>事项</th><th>负责人</th></tr></thead><tbody><tr><td>扩容审批</td><td>小林</td></tr><tr><td>回归测试</td><td>小周</td></tr></tbody></table>
  <pre data-block-id="c0000001"><code class="language-js">${CODE.join("\n").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")}</code></pre>
  <figure data-block-id="f0000001"><img src="pic.svg" alt="示意图"></figure>
  <p data-block-id="p0000005">第四段准备发布候选版本。</p>
  <p data-block-id="p0000006">第五段下周一开评审会。</p>
${Array.from({ length: 8 }, (_, index) => `  <p data-block-id="q000000${index + 1}">补充说明第 ${index + 1} 条，和批注没有关系。</p>`).join("\n")}
  <p data-block-id="p0000009">最后一段在页面最下面。</p>
</main>
</body>
</html>
`;

// The card shown or drawn whose words start `value` (the empty one for ""): its box, where its field's first line stands (its middle: the
// field's top and half a line), whether the keys are in it; and what it is on, `on` (words, or the start of a block's text; "picture"):
// the middle of its first line, its top. Window coordinates of the frame.
const levelOf = (frame, value, on) => frame.evaluate(({ value, on }) => {
  const node = [...document.querySelectorAll(".ge-note-card")].find((each) => each.getClientRects().length && (value === "" ? each.querySelector("textarea").value === "" : each.querySelector("textarea").value.startsWith(value)));
  const card = node?.getBoundingClientRect();
  const field = node?.querySelector("textarea").getBoundingClientRect();
  let line = null;
  if (on === "picture") {
    const rect = document.querySelector("main figure img, main img").getBoundingClientRect();
    line = { top: rect.top, middle: null };
  } else {
    const walker = document.createTreeWalker(document.querySelector("main"), NodeFilter.SHOW_TEXT);
    for (let text; (text = walker.nextNode());) {
      const start = text.data.indexOf(on);
      if (start < 0 || !text.parentElement.getClientRects().length) continue;
      const range = document.createRange();
      range.setStart(text, start);
      range.setEnd(text, start + 1);
      const rect = range.getClientRects()[0];
      line = { top: rect.top, middle: rect.top + rect.height / 2 };
      break;
    }
  }
  return { line, card: card && { top: card.top, bottom: card.bottom, height: card.height, left: card.left, middle: field.top + 11, typing: node.contains(document.activeElement), front: node.hasAttribute("data-front"), moving: node.getAnimations?.().length > 0 }, height: document.documentElement.clientHeight, scroll: scrollY };
}, { value, on });
const near = (a, b, within = 1) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= within;

// The button beside a block (the pointer right of its middle line, then on it), pressed.
async function besideBlock(t, waitFor, frame, words) {
  const box = await (await frame.frameElement()).boundingBox();
  const at = await frame.evaluate((words) => {
    const node = words === "picture" ? document.querySelector("main figure, main img") : [...document.querySelectorAll("main [data-ge-block]")].find((each) => each.textContent.includes(words));
    const rect = node.getBoundingClientRect();
    return { x: rect.right - 30, y: rect.top + Math.min(rect.height / 2, 14) };
  }, words);
  await t.page.mouse.move(box.x + at.x - 60, box.y + at.y, { steps: 3 });
  await t.page.mouse.move(box.x + at.x, box.y + at.y, { steps: 3 });
  const button = () => frame.evaluate(() => { const node = document.querySelector(".ge-note-add"); if (!node?.isConnected || !node.getClientRects().length) return null; const rect = node.getBoundingClientRect(); return { x: rect.left + 12, y: rect.top + 12 }; });
  if (!(await waitFor(t, async () => Boolean(await button()), 3000))) return null;
  await t.sleep(150);
  const spot = await button();
  await t.page.mouse.move(box.x + spot.x, box.y + spot.y, { steps: 4 });
  await t.page.mouse.click(box.x + spot.x, box.y + spot.y);
  await t.sleep(400);
  return spot;
}
// Words over one line or several selected by the pointer, 批注 by its key.
async function onWords(t, frame, words) {
  const at = await wordsAt(frame, words);
  await t.page.mouse.move(at.left + 1, at.top);
  await t.page.mouse.down();
  await t.page.mouse.move(at.right - 1, at.bottom, { steps: 8 });
  await t.page.mouse.up();
  await t.sleep(300);
  await ctrlAltM(t);
  await t.sleep(200);
}
async function scrollTo(t, frame, words, at = 200) {
  await frame.evaluate(({ words, at }) => {
    const node = words === "picture" ? document.querySelector("main figure, main img") : [...document.querySelectorAll("main > *, main [data-ge-block]")].find((each) => each.textContent.includes(words));
    scrollTo({ top: node.getBoundingClientRect().top + scrollY - at, behavior: "instant" });
  }, { words, at });
  await t.sleep(300);
}

// [name, how it is made, what it is on (levelOf's), its words selected or block]
const CASES = [
  ["one-line", "words", "接口联调", "接口联调完成"],
  ["several-lines", "words", "第二段写得长", LONG_PARA],
  ["later-line", "words", "不用再各自", "不用再各自去翻"],
  ["heading", "words", "本周的风险", "本周的风险"],
  ["cell", "words", "回归测试", "回归测试"],
  ["code", "words", "JavaScript", "failed"], // (a code block is taken whole: its first row, its title's and its language's)
  ["paragraph", "block", "第三段在", "第三段在标题下面"],
  ["picture", "block", "picture", "picture"],
];

async function levelsOf(t, context, at, kind, scale) {
  const { waitFor } = context;
  const label = `${kind} at ${scale * 100}%`;
  await t.page.setViewport({ ...VIEW, deviceScaleFactor: scale });
  const frame = await at.open(kind);
  if (!frame) return;
  await waitFor(t, () => frame.evaluate(() => [...document.images].every((image) => image.complete)), 5000);
  const measured = {};
  for (const [name, how, on, words] of CASES) {
    const level = (now) => (name === "picture" ? near(now.card?.top, now.line.top) : near(now.card?.middle, now.line.middle));
    const off = (now) => (now.card ? +(name === "picture" ? now.card.top - now.line.top : now.card.middle - now.line.middle).toFixed(2) : null);
    await scrollTo(t, frame, on);
    if (how === "words") await onWords(t, frame, words);
    else await besideBlock(t, waitFor, frame, words);
    let now = await levelOf(frame, "", on);
    const seen = { made: off(now) };
    t.check(level(now) && now.card.typing, `${label}, ${name}: a new one's first line level with it (${seen.made}px off)`, JSON.stringify(now));
    if (scale === 1.25) await shoot(t, `${kind}-${name}-1-new`);
    // Its words written on to four lines: its first line where it was.
    const text = `${name}：这里先改一下说法，写清是谁在什么时候做的，结果怎么样，再把下一步要做的事列出来，最后附上相关的链接，免得别人再来问一遍。`;
    const tops = new Set([now.card?.middle]);
    for (let index = 0; index < text.length; index += 14) {
      await t.type(text.slice(index, index + 14));
      now = await levelOf(frame, name, on);
      tops.add(now.card?.middle);
    }
    const grown = now.card?.height;
    t.check(tops.size === 1 && grown >= 90, `${label}, ${name}: written on to several lines (${Math.round(grown)}px tall), its first line does not move`, JSON.stringify([...tops]));
    if (scale === 1.25) await shoot(t, `${kind}-${name}-2-grown`);
    await waitFor(t, async () => Boolean(await at.byText(kind, text)), 8000);
    await t.press("Escape");
    await t.sleep(700);
    now = await levelOf(frame, name, on);
    seen.left = off(now);
    t.check(level(now) && !now.card.front && now.card.middle === [...tops][0], `${label}, ${name}: left, where it stood (${seen.left}px off)`, JSON.stringify({ now, tops: [...tops] }));
    // Opened again by a press in it.
    const box = await (await frame.frameElement()).boundingBox();
    await t.page.mouse.click(box.x + now.card.left + 60, box.y + now.card.middle);
    await t.sleep(600);
    now = await levelOf(frame, name, on);
    seen.again = off(now);
    t.check(level(now) && now.card.typing, `${label}, ${name}: opened again, the same (${seen.again}px off)`, JSON.stringify(now));
    measured[name] = seen;
    await t.press("Escape");
    const kept = await at.byText(kind, text);
    if (kept) await at.route(kind, "POST", { body: { removeIds: [kept.id] } });
    await waitFor(t, () => frame.evaluate(() => !document.querySelector(".ge-note-card")), 5000);
  }
  // Several blocks taken whole: by the first one's first line.
  await scrollTo(t, frame, "第四段");
  await caretIn(t, frame, "第四段");
  await t.press("Escape");
  await t.page.keyboard.down("Shift");
  await t.press("ArrowDown");
  await t.page.keyboard.up("Shift");
  await t.sleep(200);
  await ctrlAltM(t);
  let now = await levelOf(frame, "", "第四段");
  t.check(near(now.card?.middle, now.line.middle), `${label}: two blocks taken whole, level with the first one's line`, JSON.stringify(now));
  if (scale === 1.25) await shoot(t, `${kind}-blocks`);
  await t.press("Escape");
  await t.sleep(200);
  // By the window's foot, the line shown and little under it: the card whole in the window.
  const foot = await frame.evaluate(() => { const node = [...document.querySelectorAll("main > *, main [data-ge-block]")].find((each) => each.textContent.startsWith("补充说明第 3 条")); scrollTo({ top: node.getBoundingClientRect().bottom + scrollY - document.documentElement.clientHeight + 2, behavior: "instant" }); return scrollY; });
  await t.sleep(300);
  await besideBlock(t, waitFor, frame, "补充说明第 3 条"); // (a press in the words there: the editor brings the caret up first)
  now = await levelOf(frame, "", "补充说明第 3 条");
  t.check(foot > 0 && now.scroll === foot && now.card?.typing && now.card.bottom <= now.height && now.card.bottom > now.height - 20, `${label}: by the window's foot, whole in the window, the page not moved`, JSON.stringify({ foot, now }));
  if (scale === 1.25) await shoot(t, `${kind}-foot`);
  await t.press("Escape");
  await t.sleep(200);
  // The page's first line: the card whole on the page; its last line, the page at its end: whole in the window.
  await frame.evaluate(() => scrollTo({ top: 0, behavior: "instant" }));
  await onWords(t, frame, "首行没有标题");
  now = await levelOf(frame, "", "首行没有标题");
  t.check(now.card && now.card.top >= 0 && near(now.card.middle, now.line.middle), `${label}: on the page's first line, whole on the page and level`, JSON.stringify(now));
  if (scale === 1.25) await shoot(t, `${kind}-first-line`);
  await t.press("Escape");
  await frame.evaluate(() => scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" }));
  await t.sleep(300);
  await onWords(t, frame, "最后一段在页面");
  now = await levelOf(frame, "", "最后一段在页面");
  t.check(now.card && now.card.bottom <= now.height && near(now.card.middle, now.line.middle), `${label}: on the page's last line, in the window and level`, JSON.stringify(now));
  await t.type("这一条写得长一些，看看它在页面最下面的时候会不会伸到窗口外面去，写清是谁在什么时候做的，结果怎么样，再把下一步列出来。");
  await t.sleep(300);
  now = await levelOf(frame, "这一条", "最后一段在页面");
  t.check(now.card && near(now.card.middle, now.line.middle) && now.card.bottom <= now.height, `${label}: written on there, in the window and level`, JSON.stringify(now));
  if (scale === 1.25) await shoot(t, `${kind}-last-line`);
  await t.press("Escape");
  await t.sleep(300);
  await at.route(kind, "POST", { body: { clear: true } });
  console.log(`      ${label}: ${JSON.stringify(measured)}`);
}

export async function notesLevel(t, context) {
  const at = await openBoth(t, context, "notes-level", { [NAMES.md]: MD, [NAMES.html]: HTML, "pic.svg": PICTURE });
  for (const kind of KINDS) for (const scale of [1, 1.25]) await levelsOf(t, context, at, kind, scale);
}

// ---------- 批注 where what is there is 已完成 ----------

const AFTER_MD = ["# 周报", "", "第一段：接口联调完成，写进周报。", "", "第二段：登录超时最急，本周修好。", "", "第三段：服务器扩容还没有批下来。", "", "第四段：准备发布候选版本。", ""].join("\n");
const AFTER_HTML = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="gallery:format" content="1">
<title>周报</title>
</head>
<body>
<main class="doc-page" data-doc-id="draft">
  <header class="doc-header"><h1 class="doc-title">周报</h1></header>
  <p data-block-id="p0000001">第一段：接口联调完成，写进周报。</p>
  <p data-block-id="p0000002">第二段：登录超时最急，本周修好。</p>
  <p data-block-id="p0000003">第三段：服务器扩容还没有批下来。</p>
  <p data-block-id="p0000004">第四段：准备发布候选版本。</p>
</main>
</body>
</html>
`;
const cardsNow = (frame) => frame.evaluate(() => [...document.querySelectorAll(".ge-note-card")].filter((node) => node.getClientRects().length).map((node) => ({ id: node.dataset.note, value: node.querySelector("textarea").value, typing: node.contains(document.activeElement), front: node.hasAttribute("data-front"), said: node.querySelector(".ge-note-stand:not([hidden])")?.textContent ?? "" })));

async function afterDoneOf(t, context, at, kind) {
  const { waitFor } = context;
  await t.page.setViewport({ ...VIEW, deviceScaleFactor: SHOTS ? 1.25 : 1 });
  const frame = await at.open(kind);
  if (!frame) return;
  const resolve = async (text) => {
    const item = await at.byText(kind, text);
    await at.route(kind, "POST", { body: { resolve: [item.id] } });
    t.check(await waitFor(t, async () => (await cardsNow(frame)).every((card) => card.value !== text), 5000), `${kind}: 「${text}」已完成, put away`, JSON.stringify(await cardsNow(frame)));
    return item;
  };
  // Words.
  await noteOn(t, context, at, kind, frame, { words: "登录超时", text: "补上超时多久" });
  const done = await resolve("补上超时多久");
  const was = await at.byText(kind, "补上超时多久");
  await shoot(t, `${kind}-after-1-done`);
  await onWords(t, frame, "登录超时");
  let cards = await cardsNow(frame);
  t.check(cards.length === 1 && cards[0].typing && cards[0].value === "" && cards[0].id !== done.id && cards[0].said === "", `${kind}: 批注 on the same words again: one empty card of a new note, the old one not shown`, JSON.stringify(cards));
  await shoot(t, `${kind}-after-2-again`);
  await t.type("改成分钟");
  t.check(await waitFor(t, async () => Boolean(await at.byText(kind, "改成分钟")), 8000), `${kind}: saved`);
  await t.press("Escape");
  await t.sleep(300);
  const fresh = await at.byText(kind, "改成分钟");
  const old = await at.byText(kind, "补上超时多久");
  t.check(fresh?.status === "open" && JSON.stringify(old) === JSON.stringify(was), `${kind}: the new one open; the old one as it was, its words, its time, 已完成`, JSON.stringify({ fresh, old, was }));
  // One open, one 已完成 on the same words: the open one's card.
  await onWords(t, frame, "登录超时");
  cards = await cardsNow(frame);
  t.check(cards.length === 1 && cards[0].id === fresh?.id && cards[0].typing && cards[0].value === "改成分钟", `${kind}: again on the same words: the open one's card, not the 已完成 one's nor a third`, JSON.stringify(cards));
  await t.press("Escape");
  // A block, from the button beside it, then by the key.
  await besideBlock(t, waitFor, frame, "第三段");
  await t.type("催一下审批");
  await waitFor(t, async () => Boolean(await at.byText(kind, "催一下审批")), 8000);
  await t.press("Escape");
  await resolve("催一下审批");
  const pressed = await besideBlock(t, waitFor, frame, "第三段");
  cards = (await cardsNow(frame)).filter((card) => card.front);
  t.check(Boolean(pressed) && cards.length === 1 && cards[0].typing && cards[0].value === "" && cards[0].said === "", `${kind}: the button beside a block whose note is 已完成: an empty card`, JSON.stringify(cards));
  await t.press("Escape");
  await t.sleep(200);
  await caretIn(t, frame, "第三段");
  await ctrlAltM(t);
  cards = (await cardsNow(frame)).filter((card) => card.front);
  t.check(cards.length === 1 && cards[0].typing && cards[0].value === "", `${kind}: Ctrl+Alt+M in it: an empty card`, JSON.stringify(cards));
  await t.press("Escape");
  await t.sleep(200);
  // The old one from the list's 已完成: as ever.
  await openList(t, context);
  await pressTab(t, "resolved");
  await t.sleep(250);
  const row = await t.page.evaluate(() => { const node = [...document.querySelectorAll(".annot-list .menu-scroll .menu-item")].find((each) => each.textContent.includes("催一下审批")); if (!node) return null; const rect = node.getBoundingClientRect(); return { x: rect.left + 40, y: rect.top + rect.height / 2 }; });
  if (row) await t.page.mouse.click(row.x, row.y);
  t.check(Boolean(row) && (await waitFor(t, async () => (await cardsNow(frame)).some((card) => card.value === "催一下审批" && card.said === "已完成恢复为未处理"), 4000)), `${kind}: its row in 已完成 opens it as ever`, JSON.stringify(await cardsNow(frame)));
  await t.sleep(400); // (its card whole)
  await shoot(t, `${kind}-after-3-from-list`);
  await t.press("Escape");
  await t.sleep(300);
  // What an Agent reads: the new one open, the old ones 已完成.
  const read = JSON.parse(t.gallery("notes", path.join(at.root, NAMES[kind]), "--all", "--json"));
  const said = (read.items ?? read.notes ?? []).map((item) => `${item.text}:${item.status}`).sort();
  t.check(said.join() === ["催一下审批:resolved", "改成分钟:open", "补上超时多久:resolved"].sort().join(), `${kind}: gallery notes: the new one open, the old ones 已完成`, JSON.stringify(said));
}

export async function notesAfterDone(t, context) {
  const at = await openBoth(t, context, "notes-after-done", { [NAMES.md]: AFTER_MD, [NAMES.html]: AFTER_HTML });
  for (const kind of KINDS) await afterDoneOf(t, context, at, kind);
}

const WEB_PAGE = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>季报</title><style>body{font:16px/1.7 system-ui;margin:40px;max-width:720px}</style></head>
<body data-ready="1"><h1>季报</h1><p id="one">第一季度销售额上涨了两成。</p><p id="two">第二季度和上季持平。</p><p id="three">第三季度毛利率下降。</p></body></html>
`;
const webCard = (frames) => frames.host.evaluate(() => {
  const node = document.querySelector(".web-note-float .ge-note-card");
  if (!node?.getClientRects().length) return null;
  const rect = node.getBoundingClientRect();
  return { id: node.dataset.note, value: node.querySelector("textarea").value, top: rect.top, middle: node.querySelector("textarea").getBoundingClientRect().top + 11, said: node.querySelector(".ge-note-stand:not([hidden])")?.textContent ?? "" };
});
async function webPage(t, context, name) {
  const { waitFor } = context;
  await t.page.setViewport({ ...VIEW, deviceScaleFactor: SHOTS ? 1.25 : 1 });
  const site = await makeSite(t, name);
  await write(path.join(site.root, "report.html"), WEB_PAGE);
  const doc = await openSite(t, context, site);
  const frames = await webFrames(t, waitFor, site, doc);
  t.check(Boolean(frames), "the plain page opened");
  return frames && { frames, doc, site };
}
async function webNote(t, waitFor, { frames, doc }, text) {
  await noting(t, waitFor, true);
  await dragWords(t, frames, { selector: "#two", from: 0, to: 4 });
  const opened = await waitFor(t, () => cardTyping(frames.host), 4000);
  const card = await webCard(frames);
  await t.page.keyboard.type(text);
  await waitFor(t, async () => (await notesOnDisk(t, doc)).some((item) => item.text === text), 6000);
  await t.press("Escape");
  await noting(t, waitFor, false);
  await frames.inner.evaluate(() => getSelection().removeAllRanges());
  await waitFor(t, async () => !(await webCard(frames)), 3000);
  return opened && card;
}

export async function notesLevelWeb(t, context) {
  const { waitFor } = context;
  const at = await webPage(t, context, "noted-level");
  if (!at) return;
  await webNote(t, waitFor, at, "写清持平的原因");
  const bubble = async () => { const one = (await layerOf(t, at.frames)).find((each) => each.classes.includes("bubble") && each.opacity > 0); const box = await frameBox(at.frames.host); return one ? { x: box.x + one.x + one.w / 2, middle: box.y + one.y + one.h / 2 } : null; }; // in the host page, as its card
  await waitFor(t, async () => Boolean(await bubble()), 4000);
  const mark = await bubble();
  const host = await (await at.frames.host.frameElement()).boundingBox();
  await t.page.mouse.move(host.x + mark.x, host.y + mark.middle, { steps: 4 });
  t.check(await waitFor(t, async () => Boolean(await webCard(at.frames)), 4000), "the pointer over its bubble: its card");
  await t.sleep(300);
  const card = await webCard(at.frames);
  t.check(near(card?.middle, mark.middle), `its first line level with the bubble (${card ? (card.middle - mark.middle).toFixed(2) : "none"}px off)`, JSON.stringify({ card, mark }));
  await shoot(t, "web-bubble");
  expectedErrors(t, "notesLevelWeb");
}

export async function notesAfterDoneElsewhere(t, context) {
  const { openHome, waitFor, workbenchPost } = context;
  const at = await webPage(t, context, "noted-after");
  if (at) {
    await webNote(t, waitFor, at, "写清持平的原因");
    const [old] = await notesOnDisk(t, at.doc);
    t.gallery("notes", "done", path.join(at.site.root, "report.html"), old.id);
    await waitFor(t, async () => (await notesOnDisk(t, at.doc))[0]?.status === "resolved", 5000);
    await t.sleep(500);
    const card = await webNote(t, waitFor, at, "和去年同期也比一下");
    const items = await notesOnDisk(t, at.doc);
    t.check(card && card.value === "" && card.id !== old.id && card.said === "", "a plain page: 批注 on the same words again: an empty card", JSON.stringify(card));
    t.check(items.length === 2 && items.find((item) => item.id === old.id)?.status === "resolved" && items.find((item) => item.id !== old.id)?.status === "open", "the old one 已完成 as it was, the new one open", JSON.stringify(items));
    expectedErrors(t, "notesAfterDoneElsewhere");
  }
  // A Markdown file's source view.
  await t.page.setViewport({ ...VIEW, deviceScaleFactor: SHOTS ? 1.25 : 1 });
  const made = await sourceFolder(t, { openHome, workbenchPost }, "notes-after-source", { "周报.md": AFTER_MD });
  const id = await made.idOf("周报.md");
  const kept = async () => { const held = await fs.readFile(path.join(t.root, "data", "documents", id, "annotations.json"), "utf8").catch(() => null); return held === null ? [] : JSON.parse(held).items; };
  await made.click("周报.md");
  await shownFrame(t, waitFor, id);
  await t.sleep(900);
  await toggle(t, "source", false);
  const source = await shownFrame(t, waitFor, id, "source");
  t.check(Boolean(source), "the source view shows");
  if (!source) return;
  const note = async (text) => {
    await dragSource(t, source, "登录超时");
    await ctrlAltM(t);
    const card = await cardOf(source);
    await t.type(text);
    await t.press("Enter");
    await waitFor(t, async () => (await kept()).some((item) => item.text === text), 6000);
    return card;
  };
  await note("补上超时多久");
  const [first] = await kept();
  t.gallery("notes", "done", path.join(made.root, "周报.md"), first.id);
  await waitFor(t, async () => (await kept())[0]?.status === "resolved", 5000);
  await t.sleep(700);
  const again = await note("改成分钟");
  t.check(Boolean(again) && (again.value ?? again.text ?? "") === "", "the source view: 批注 on the same words again: an empty card", JSON.stringify(again));
  t.check((await kept()).map((item) => `${item.text}:${item.status}`).join() === "补上超时多久:resolved,改成分钟:open", "the old one 已完成 as it was, the new one open", JSON.stringify(await kept()));
  // The dot of that line: the open one's card.
  await t.sleep(500);
  const dot = await source.evaluate(() => { const node = document.querySelector(".cm-gutterElement.cm-note-at"); if (!node) return null; const rect = node.getBoundingClientRect(); return { x: rect.right - 6, y: rect.top + rect.height / 2 }; });
  const box = await (await source.frameElement()).boundingBox();
  if (dot) await t.page.mouse.click(box.x + dot.x, box.y + dot.y);
  t.check(Boolean(dot) && (await waitFor(t, () => source.evaluate(() => document.querySelector(".tvn-card textarea")?.value === "改成分钟"), 3000)), "its line's dot opens the open one, not the 已完成 one before it", await source.evaluate(() => document.querySelector(".tvn-card textarea")?.value ?? "none"));
}
