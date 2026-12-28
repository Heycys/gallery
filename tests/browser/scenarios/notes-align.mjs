import fs from "node:fs/promises";
import path from "node:path";
import { shownFrame, sourceFolder } from "./source-view.mjs";

// 批注 on a Gallery document and on a Markdown file are one system (docs/editor.md "Annotations"; the user's 2026-12-16: "我的理解是
// 应该是共用一套批注系统，怎么会不一样"): the same document written both ways in one folder, the same notes made on each the reader's
// way, and what is drawn measured on both side by side.
// notesAlignLook    the marks, the block's bar (left of its block, as the user knows it: "gallery的不是在选中块的左侧吗"), the markers,
//                   the cards in the margin, a card in front, under the pointer, a marker's card, a done one: the same place, size and
//                   colour on both pages, each against its own column and block.
// notesAlignList    the workbench's list with many: its tabs 未处理 and 已完成 (no 待你确认), their counts and 下一条's n/N inside
//                   the list's right edge (the user's: "下一条右侧出现灰色数字的时候，圆角矩形会超出右边界"), in English too.
// notesAlignDone    an Agent's gallery notes done: the note goes to 已完成 at once (no 待你确认 to confirm it in); 恢复为未处理 there
//                   brings it back to 未处理, what 复制批注 copies again; a note of before kept as "review" reads as 已完成. Its row in
//                   已完成 drawn as any row (not muted: the 2026-12-16 visual check, its second line all but unseen), with 恢复为未处理 as a
//                   button at its end beside ··· under the pointer.
// notesAlignCopyLang 复制批注 in the UI's language as the reader set it in 设置 (English: the words around the notes English) on both
//                   pages, each note with its 批注 id and the line saying to run gallery notes done once it is acted on (the 2026-12-16
//                   visual check: a Gallery document's said neither, a Markdown file's no id).
// notesAlignStack   the cards in the margin, one pressed (the user's 2026-12-17: "怎么是把右侧的所有批注全部都往上移了，明明上面还有空间的"):
//                   it goes beside its paragraph, those above it go up only as far as clear of it, one after another, one with
//                   room staying; those below where they were; a press elsewhere, the default layout again. Both pages.
// notesAlignBars    a block anchor's bar beside an Agent's change (the 2026-12-16 visual check: the two on one line, the yellow over
//                   the green, the change could not be told): side by side, 2px apart, an open one's and a done one's hot (a done
//                   one's bar none at rest since the user's 2026-12-17, 60); back on
//                   the line once the change is kept; and in a quote, a callout and (a Gallery document's) a colored
//                   disclosure, on the line of the blocks around them (not just inside the quote's border), an Agent's change's
//                   bar there too.
// GALLERY_NOTES_ALIGN_SHOTS=<folder>: the pictures, light and dark, each state of both pages and the two side by side.

const SHOTS = process.env.GALLERY_NOTES_ALIGN_SHOTS ?? "";
const LIGHT_DARK = ["light", "dark"];

const MD = [
  "# 周报", "",
  "## 进展", "",
  "第一段：项目按计划推进，接口联调完成。", "",
  "第二段：本周修了三个问题，登录超时（最急）。", "",
  "## 风险", "",
  "第三段：服务器扩容还没有批下来，需要再催一次。", "",
  "## 下周", "",
  "第四段：准备发布候选版本。", "",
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
  <header class="doc-header"><h1 class="doc-title">周报</h1></header>
  <h2 data-block-id="h2a00001">进展</h2>
  <p data-block-id="p0000001">第一段：项目按计划推进，接口联调完成。</p>
  <p data-block-id="p0000002">第二段：本周修了三个问题，登录超时（最急）。</p>
  <h2 data-block-id="h2a00002">风险</h2>
  <p data-block-id="p0000003">第三段：服务器扩容还没有批下来，需要再催一次。</p>
  <h2 data-block-id="h2a00003">下周</h2>
  <p data-block-id="p0000004">第四段：准备发布候选版本。</p>
</main>
</body>
</html>
`;
const NAMES = { md: "周报.md", html: "周报.html" };

const ctrlAltM = async (t) => {
  await t.page.keyboard.down("Control");
  await t.page.keyboard.down("Alt");
  await t.page.keyboard.press("KeyM");
  await t.page.keyboard.up("Alt");
  await t.page.keyboard.up("Control");
  await t.sleep(300);
};
// Where words are in the frame, in the workbench's coordinates.
async function wordsAt(frame, words) {
  const box = await (await frame.frameElement()).boundingBox();
  const at = await frame.evaluate((words) => {
    const walker = document.createTreeWalker(document.querySelector("main"), NodeFilter.SHOW_TEXT);
    for (let node; (node = walker.nextNode());) {
      const start = node.data.indexOf(words);
      if (start < 0 || !node.parentElement.getClientRects().length) continue;
      const range = document.createRange();
      range.setStart(node, start);
      range.setEnd(node, start + words.length);
      const rects = [...range.getClientRects()];
      return { left: rects[0].left, top: rects[0].top + rects[0].height / 2, right: rects.at(-1).right, bottom: rects.at(-1).top + rects.at(-1).height / 2 };
    }
    return null;
  }, words);
  if (!at) throw new Error(`no words ${words}`);
  return { left: box.x + at.left, top: box.y + at.top, right: box.x + at.right, bottom: box.y + at.bottom };
}
async function caretIn(t, frame, words) {
  const at = await wordsAt(frame, words);
  await t.page.mouse.click(at.left + 2, at.top);
  await t.sleep(250);
}
async function dragOver(t, frame, words) {
  const at = await wordsAt(frame, words);
  await t.page.mouse.move(at.left + 1, at.top);
  await t.page.mouse.down();
  await t.page.mouse.move(at.right - 1, at.bottom, { steps: 8 });
  await t.page.mouse.up();
  await t.sleep(400);
}

// The folder with both files, `kind`'s page open (its frame), and its notes' route.
async function openBoth(t, context, name, files = { [NAMES.md]: MD, [NAMES.html]: HTML }) {
  const { openHome, waitFor, workbenchPost } = context;
  await t.page.setViewport({ width: 1440, height: 900 });
  const made = await sourceFolder(t, { openHome, workbenchPost }, name, files);
  const ids = { md: await made.idOf(NAMES.md), html: await made.idOf(NAMES.html) };
  const origin = new URL(t.home()).origin;
  const route = async (kind, method, { query = "", body = null } = {}) => {
    const { token } = await (await fetch(`${origin}/__gallery/workspace/info`)).json();
    const response = await fetch(`${origin}/~${made.folder.id}/__gallery/edit/annotations${method === "GET" ? `?slug=${ids[kind]}${query}` : ""}`, {
      method, headers: { "Content-Type": "application/json", Origin: origin, "X-Gallery-Token": token }, ...(body ? { body: JSON.stringify({ slug: ids[kind], ...body }) } : {}),
    });
    return response.json();
  };
  const open = async (kind) => {
    await openHome(t);
    await waitFor(t, () => made.idOf(NAMES[kind]), 10000);
    await made.click(NAMES[kind]);
    const frame = await shownFrame(t, waitFor, ids[kind]);
    t.check(Boolean(frame), `the ${kind} page shows`);
    await t.sleep(600);
    return frame;
  };
  const items = async (kind) => (await route(kind, "GET")).items ?? [];
  const byText = async (kind, words) => (await items(kind)).find((item) => item.text === words) ?? null;
  return { ...made, ids, route, open, items, byText };
}

// A note made the reader's way: `words` selected (else the caret's block, `block`), Ctrl+Alt+M, `text` typed, Enter once saved.
async function noteOn(t, context, at, kind, frame, { words = null, block = null, text }) {
  if (words) await dragOver(t, frame, words);
  else await caretIn(t, frame, block);
  await ctrlAltM(t);
  await t.type(text);
  const saved = await context.waitFor(t, async () => Boolean(await at.byText(kind, text)), 8000);
  await t.press("Enter");
  await t.sleep(300);
  t.check(saved, `${kind}: ${text} saved`);
  return saved;
}

// What the page draws of its notes, each against its own column and blocks: the column, each block with a note, the bars (their
// left against their block's left and right edges, their width, colour), the markers, the cards, the marks' colours.
const drawn = (frame) => frame.evaluate(() => {
  const main = document.querySelector("main.doc-page").getBoundingClientRect();
  const box = (node) => { const rect = node.getBoundingClientRect(); return { left: Math.round(rect.left), right: Math.round(rect.right), top: Math.round(rect.top), bottom: Math.round(rect.bottom), width: Math.round(rect.width), height: Math.round(rect.height) }; };
  const blockOf = (words) => [...document.querySelectorAll("main [data-ge-block]")].find((node) => node.textContent.includes(words));
  const text = (node) => {
    const range = document.createRange();
    range.selectNodeContents(node);
    const rects = [...range.getClientRects()];
    return rects.length ? { left: Math.round(rects[0].left), right: Math.round(Math.max(...rects.map((rect) => rect.right))) } : null;
  };
  const third = blockOf("第三段");
  const style = (node, ...names) => { const css = getComputedStyle(node); return Object.fromEntries(names.map((name) => [name, css[name]])); };
  return {
    column: { left: Math.round(main.left), right: Math.round(main.right) },
    block: third ? { ...box(third), text: text(third) } : null,
    bars: [...document.querySelectorAll(".ge-note-bar")].filter((node) => node.isConnected && node.getClientRects().length).map((node) => ({ ...box(node), ...style(node, "backgroundColor", "opacity") })),
    markers: [...document.querySelectorAll(".ge-note-marker")].filter((node) => node.getClientRects().length).map((node) => ({ ...box(node), ...style(node, "color", "opacity") })),
    cards: [...document.querySelectorAll(".ge-note-card")].filter((node) => node.getClientRects().length).map((node) => ({ ...box(node), front: node.hasAttribute("data-front"), done: node.hasAttribute("data-done"), said: node.querySelector(".ge-note-stand:not([hidden])")?.textContent ?? "", face: style(node.querySelector(".ge-note-face"), "borderTopWidth", "borderTopColor", "borderTopLeftRadius", "backgroundColor", "boxShadow", "paddingLeft", "opacity") })),
    standing: window.__galleryOverlays?.().annotations?.standing ?? null,
  };
});

async function shoot(t, name) {
  if (!SHOTS) return [];
  await fs.mkdir(SHOTS, { recursive: true });
  const files = [];
  for (const value of LIGHT_DARK) {
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value }]);
    await t.sleep(450);
    const file = path.join(SHOTS, `${name}-${value}.png`);
    await t.page.screenshot({ path: file });
    files.push(file);
  }
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  await t.sleep(200);
  return files;
}
// The two pictures of state `name` side by side (`clip` of each: the part that matters), light and dark: Markdown left, Gallery right
// (one above the other where a part is wider than 900).
async function sideBySide(t, name, clip = { x: 640, y: 0, width: 800, height: 900 }, scale = 1) {
  if (!SHOTS) return;
  const page = await t.page.browser().newPage();
  try {
    for (const value of LIGHT_DARK) {
      const data = async (kind) => (await fs.readFile(path.join(SHOTS, `${kind}-${name}-${value}.png`)).catch(() => null))?.toString("base64") ?? null;
      const [md, html] = [await data("md"), await data("html")];
      if (!md || !html) continue;
      const half = (src, label) => `<figure><figcaption>${label}</figcaption><div style="width:${clip.width}px;height:${clip.height}px;overflow:hidden;position:relative;border:1px solid #8884"><img src="data:image/png;base64,${src}" style="position:absolute;left:${-clip.x}px;top:${-clip.y}px${scale === 1 ? "" : ";width:1440px"}"></div></figure>`;
      const tall = clip.width > 900;
      await page.setViewport(tall ? { width: clip.width + 20, height: clip.height * 2 + 80, deviceScaleFactor: scale } : { width: clip.width * 2 + 48, height: clip.height + 44, deviceScaleFactor: scale });
      await page.setContent(`<!DOCTYPE html><body style="margin:0;display:flex;flex-direction:${tall ? "column" : "row"};gap:16px;padding:8px;background:${value === "dark" ? "#222" : "#fff"};color:${value === "dark" ? "#ddd" : "#333"};font:13px system-ui"><style>figure{margin:0}figcaption{height:20px}</style>${half(md, "Markdown")}${half(html, "Gallery 文档")}</body>`);
      await page.screenshot({ path: path.join(SHOTS, `pair-${name}-${value}.png`) });
    }
  } finally {
    await page.close();
  }
}

// The notes of one page made the reader's way (words, a block, and words to be done), each state drawn measured and shot.
async function lookOf(t, context, at, kind) {
  const { waitFor, clickIn, hoverIn } = context;
  let frame = await at.open(kind);
  if (!frame) return null;
  const looks = {};
  await noteOn(t, context, at, kind, frame, { words: "接口联调完成", text: "写清是谁做的" });
  await noteOn(t, context, at, kind, frame, { block: "第三段", text: "催谁" });
  await noteOn(t, context, at, kind, frame, { words: "登录超时", text: "这一条已经改好" });
  const done = await at.byText(kind, "这一条已经改好");
  if (done) await at.route(kind, "POST", { body: { resolve: [done.id] } });
  frame = await at.open(kind);
  // The resolved one's card put away at rest (since 2026-12-17: notes-done.mjs): two cards.
  await waitFor(t, async () => (await drawn(frame)).cards.length === 2, 6000);
  await t.page.mouse.move(200, 860);
  await t.sleep(500);
  looks.wide = await drawn(frame);
  await shoot(t, `${kind}-wide`);
  // Under the pointer, then in front.
  await hoverIn(t, frame, ".ge-note-card:not([data-done]) textarea");
  looks.hover = await drawn(frame);
  await shoot(t, `${kind}-wide-hover`);
  await clickIn(t, frame, ".ge-note-card:not([data-done]) textarea");
  await t.sleep(500);
  looks.front = await drawn(frame);
  await shoot(t, `${kind}-wide-front`);
  await t.press("Escape");
  await t.page.mouse.move(200, 860);
  await t.sleep(300);
  // No room: markers, one's card by its words.
  await t.page.setViewport({ width: 1180, height: 900 });
  await waitFor(t, async () => (await drawn(frame)).markers.length === 2, 5000);
  await t.sleep(400);
  looks.narrow = await drawn(frame);
  await shoot(t, `${kind}-narrow`);
  await hoverIn(t, frame, ".ge-note-marker:not([data-done])");
  await t.sleep(400);
  looks.markerCard = await drawn(frame);
  await shoot(t, `${kind}-narrow-card`);
  await t.page.mouse.move(200, 860);
  await t.sleep(600);
  await t.page.setViewport({ width: 1440, height: 900 });
  await t.sleep(500);
  return looks;
}

export async function notesAlignLook(t, context) {
  const at = await openBoth(t, context, "notes-align");
  const md = await lookOf(t, context, at, "md");
  const html = await lookOf(t, context, at, "html");
  if (SHOTS) {
    await fs.writeFile(path.join(SHOTS, "drawn.json"), JSON.stringify({ md, html }, null, 2));
    // The page from left of its column (the bars) to the cards or the markers, down to the last block.
    for (const name of ["wide", "wide-hover", "wide-front"]) await sideBySide(t, name, { x: 330, y: 150, width: 1110, height: 330 });
    for (const name of ["narrow", "narrow-card"]) await sideBySide(t, name, { x: 320, y: 150, width: 860, height: 330 });
  }
  if (!md || !html) return;
  // The block's bar: left of its block, on both, the same way (the user's "在选中块的左侧").
  for (const [kind, looks] of Object.entries({ md, html })) {
    for (const state of ["wide", "narrow"]) {
      const { block, bars } = looks[state];
      const bar = bars.find((each) => Math.abs(each.top - block.top) <= 2);
      t.check(Boolean(bar) && bar.right <= block.left && block.left - bar.right <= 12 && bar.width === 2, `${kind} ${state}: the block's bar 2px left of its block`, JSON.stringify({ block, bars }));
    }
  }
  // The same on both: each measure against its own column and block.
  const relative = (looks) => {
    const { column, block } = looks;
    return {
      bars: looks.bars.map((bar) => ({ left: bar.left - block.left, top: bar.top - block.top, width: bar.width, height: bar.height, color: bar.backgroundColor, opacity: bar.opacity })),
      markers: looks.markers.map((marker) => ({ left: marker.left - column.right, width: marker.width, color: marker.color, opacity: marker.opacity })).sort((a, b) => a.left - b.left),
      cards: looks.cards.map((card) => ({ left: card.left - column.right, width: card.width, front: card.front, done: card.done, said: card.said, face: card.face })).sort((a, b) => Number(a.done) - Number(b.done) || Number(a.front) - Number(b.front)),
    };
  };
  for (const state of ["wide", "hover", "front", "narrow", "markerCard"]) {
    const a = relative(md[state]);
    const b = relative(html[state]);
    t.check(JSON.stringify(a) === JSON.stringify(b), `${state}: what is drawn the same on the Markdown page and on the Gallery document`, JSON.stringify({ md: a, html: b }));
  }
}

// The workbench's list of 批注: its tabs and 下一条, each box against the list's.
const listBoxes = (t) => t.page.evaluate(() => {
  const list = document.querySelector(".menu.annot-list");
  if (!list) return null;
  const box = (node) => { const rect = node.getBoundingClientRect(); return { left: rect.left, right: rect.right, width: rect.width }; };
  const tabs = list.querySelector(".annot-tabs");
  return {
    list: box(list),
    row: tabs ? { ...box(tabs), scroll: tabs.scrollWidth, client: tabs.clientWidth } : null,
    tabs: [...list.querySelectorAll(".annot-tab, .annot-next")].map((node) => ({ name: node.dataset.tab ?? "next", text: node.textContent, ...box(node) })),
  };
});

async function listCheck(t, context, at, kind, label) {
  const { clickAt, waitFor } = context;
  const frame = await at.open(kind);
  if (!frame) return;
  await clickAt(t, ".annot-btn");
  await waitFor(t, async () => Boolean(await listBoxes(t)), 5000);
  const inside = (boxes) => boxes && boxes.row && boxes.row.scroll <= boxes.row.client + 0.5 && boxes.tabs.every((tab) => tab.right <= boxes.row.right + 0.5 && tab.left >= boxes.list.left - 0.5) && boxes.row.right <= boxes.list.right + 0.5;
  const opened = await listBoxes(t);
  t.check(inside(opened), `${label}: its tabs inside the list`, JSON.stringify(opened));
  t.check(opened?.tabs.map((tab) => tab.name).join() === "open,resolved,next", `${label}: 未处理, 已完成 and 下一条`, JSON.stringify(opened?.tabs));
  // A Markdown note's second line says its lines as a line begins: "Line 5 (whole block)" in English (it said "line 5 (whole)").
  if (kind === "md") {
    const detail = await t.page.evaluate(() => document.querySelector(".annot-list .menu-scroll .menu-item .mi-detail")?.textContent ?? "");
    t.check(label === "en" ? /^Line \d+ \(whole block\) · /.test(detail) : /^第 \d+ 行（整块） · /.test(detail), `${label}: a row's second line, its lines first`, detail);
  }
  await shoot(t, `${kind}-${label}-list`);
  // 下一条 pressed past ten: its n/N beside it, still inside.
  for (let n = 0; n < 11; n += 1) await t.page.evaluate(() => document.querySelector(".annot-list .annot-next")?.click());
  await t.sleep(300);
  const counted = await listBoxes(t);
  t.check(inside(counted) && /11\/1[2-9]/.test(counted?.tabs.at(-1)?.text ?? ""), `${label}: 下一条 with 11/N inside the list`, JSON.stringify(counted));
  await shoot(t, `${kind}-${label}-list-next`);
  await t.page.keyboard.press("Escape");
  await t.sleep(300);
}

export async function notesAlignList(t, context) {
  const at = await openBoth(t, context, "notes-align-list");
  // Twelve open and 108 done on each (counts of three digits), made through the route on the blocks of each page.
  for (const kind of ["md", "html"]) {
    const frame = await at.open(kind);
    if (!frame) return;
    const blocks = await frame.evaluate(() => [...document.querySelectorAll("main p[data-block-id]")].map((node) => ({ id: node.getAttribute("data-block-id"), text: node.textContent })));
    const notes = [];
    for (let n = 0; n < 120; n += 1) {
      const block = blocks[n % blocks.length];
      notes.push({ id: `${kind === "md" ? "m" : "h"}l${String(n).padStart(6, "0")}`, text: `第 ${n + 1} 条批注，写得长一点看看会不会超出`, anchor: { kind: "blocks", blocks: [block.id], quote: block.text } });
    }
    for (const note of notes) await at.route(kind, "POST", { body: { put: note } });
    const resolve = notes.slice(12).map((note) => note.id);
    const answer = await at.route(kind, "POST", { body: { resolve } });
    t.check(answer.ok === true, `${kind}: 108 resolved`, JSON.stringify(answer).slice(0, 200));
  }
  for (const kind of ["md", "html"]) await listCheck(t, context, at, kind, "zh");
  await t.page.evaluate(() => localStorage.setItem("gallery:language", "en"));
  for (const kind of ["md", "html"]) await listCheck(t, context, at, kind, "en");
  await t.page.evaluate(() => localStorage.removeItem("gallery:language"));
  if (SHOTS) for (const label of ["zh", "en"]) for (const name of [`${label}-list`, `${label}-list-next`]) await sideBySide(t, name, { x: 1020, y: 0, width: 420, height: 520 });
}

// The list's tabs as they read (`name:count`, the one chosen `*`) and its rows' first lines.
const listNow = (t) => t.page.evaluate(() => {
  const list = document.querySelector(".annot-list");
  if (!list) return null;
  return {
    tabs: [...list.querySelectorAll(".annot-tab")].map((node) => `${node.dataset.tab}:${node.querySelector(".annot-tab-n")?.textContent}${node.classList.contains("on") ? "*" : ""}`).join(" "),
    names: [...list.querySelectorAll(".annot-tab")].map((node) => node.firstChild?.textContent ?? ""),
    rows: [...list.querySelectorAll(".menu-scroll .menu-item")].map((node) => (node.querySelector(".mi-line") ?? node.querySelector(".mi-label"))?.textContent ?? node.textContent),
    empty: list.querySelector(".menu-empty, .mi-empty")?.textContent ?? "",
  };
});
// The first row of the list: whether it is muted, its words' and second line's opacity ("1": whole), its buttons at its end.
const doneRow = (t) => t.page.evaluate(() => {
  const row = document.querySelector(".annot-list .menu-scroll .menu-item");
  if (!row) return null;
  const box = (node) => { if (!node) return null; const rect = node.getBoundingClientRect(); return { left: Math.round(rect.left), right: Math.round(rect.right), opacity: getComputedStyle(node).opacity, label: node.getAttribute("aria-label") }; };
  const opacity = (selector) => { const node = row.querySelector(selector); return node ? getComputedStyle(node).opacity : null; };
  return { muted: row.classList.contains("muted"), label: opacity(".mi-label"), detail: opacity(".mi-detail"), aside: box(row.querySelector(".mi-aside")), more: box(row.querySelector(".mi-more")) };
});
const pressTab = (t, name) => t.page.evaluate((name) => { const tab = document.querySelector(`.annot-list .annot-tab[data-tab="${name}"]`); tab?.click(); return Boolean(tab); }, name);
async function openList(t, { clickAt, waitFor }) {
  if (!(await t.page.evaluate(() => Boolean(document.querySelector(".annot-list"))))) await clickAt(t, ".annot-btn");
  return waitFor(t, async () => Boolean((await listNow(t))?.tabs), 5000);
}
async function closeList(t, { waitFor }) {
  await t.page.keyboard.press("Escape");
  return waitFor(t, () => t.page.evaluate(() => !document.querySelector(".annot-list")), 3000);
}
// A row's ··· opened and its `label` pressed (false and the labels there when it has none such).
async function rowAction(t, context, row, label) {
  await context.noteRowMore(t, row);
  const labels = () => t.page.evaluate(() => [...document.querySelectorAll(".menu-sub .mi-label")].map((node) => node.textContent));
  if (!(await context.waitFor(t, async () => (await labels()).includes(label), 4000))) return labels();
  await t.page.evaluate((label) => [...document.querySelectorAll(".menu-sub .menu-item")].find((node) => node.querySelector(".mi-label")?.textContent === label).click(), label);
  await t.sleep(300);
  return true;
}

export async function notesAlignDone(t, context) {
  const { waitFor, toastText } = context;
  const at = await openBoth(t, context, "notes-align-done");
  for (const kind of ["md", "html"]) {
    let frame = await at.open(kind);
    if (!frame) return;
    await noteOn(t, context, at, kind, frame, { block: "第三段", text: "催一下审批" });
    const note = await at.byText(kind, "催一下审批");
    if (!note) return;
    // What gallery notes done sends (src/cli/notes.mjs done): resolved at once, no 待你确认 between.
    const done = await at.route(kind, "POST", { body: { done: [note.id] } });
    t.check(done.ok === true && (await at.byText(kind, "催一下审批"))?.status === "resolved", `${kind}: an Agent's done is resolved (已完成) at once`, JSON.stringify(await at.byText(kind, "催一下审批")));
    frame = await at.open(kind);
    await t.sleep(800);
    // Its card put away at rest (since 2026-12-17: notes-done.mjs); out in front from its row it says 已完成 with 恢复为未处理 (notesDoneCards).
    const card = await waitFor(t, async () => (await drawn(frame)).cards.length === 0, 6000);
    t.check(card, `${kind}: its card put away`, JSON.stringify((await drawn(frame)).cards));
    await openList(t, context);
    const listed = await listNow(t);
    t.check(listed?.tabs === "open:0* resolved:1" && listed.names.join() === "未处理,已完成", `${kind}: two tabs, 未处理 0 and 已完成 1 (no 待你确认)`, JSON.stringify(listed));
    await pressTab(t, "resolved");
    await t.sleep(200);
    t.check((await listNow(t))?.rows.some((row) => row.includes("催一下审批")), `${kind}: it is in 已完成`, JSON.stringify(await listNow(t)));
    const look = await doneRow(t);
    t.check(look && !look.muted && look.label === "1" && look.detail === "1", `${kind}: its row not drawn as one that cannot be used (its words and its second line whole)`, JSON.stringify(look));
    await shoot(t, `${kind}-done-list`);
    const row = await t.page.$eval(".annot-list .menu-scroll .menu-item", (node) => { const rect = node.getBoundingClientRect(); return { x: rect.left + 60, y: rect.top + rect.height / 2 }; });
    await t.page.mouse.move(row.x, row.y, { steps: 3 });
    await t.sleep(350);
    const hovered = await doneRow(t);
    t.check(hovered?.aside?.label === "恢复为未处理" && hovered.aside.opacity === "1" && hovered.aside.right <= hovered.more.left && hovered.more.left - hovered.aside.right <= 4, `${kind}: under the pointer, 恢复为未处理 at its end beside ···`, JSON.stringify(hovered));
    await shoot(t, `${kind}-done-row-hover`);
    // 恢复为未处理 from its ···: open again, in 未处理, what 复制批注 copies.
    const pressed = await rowAction(t, context, "催一下审批", "恢复为未处理");
    t.check(pressed === true, `${kind}: its ··· has 恢复为未处理`, JSON.stringify(pressed));
    t.check(await waitFor(t, async () => (await at.byText(kind, "催一下审批"))?.status === "open", 5000), `${kind}: restored to open`, JSON.stringify(await at.byText(kind, "催一下审批")));
    t.check(/已移回「未处理」/.test(await toastText(t)), `${kind}: said 已移回「未处理」`, await toastText(t));
    await closeList(t, context);
    await openList(t, context);
    t.check(await waitFor(t, async () => (await listNow(t))?.tabs === "open:1* resolved:0", 5000), `${kind}: in 未处理 again`, JSON.stringify(await listNow(t)));
    // And from 未处理, 标为已完成.
    const marked = await rowAction(t, context, "催一下审批", "标为已完成");
    t.check(marked === true && (await waitFor(t, async () => (await at.byText(kind, "催一下审批"))?.status === "resolved", 5000)), `${kind}: 标为已完成 resolves it`, JSON.stringify(marked));
    // 恢复为未处理 by the button at the row's end: the list stays open, the row in 未处理. (A row's ··· pressed closed the list.)
    await openList(t, context);
    await pressTab(t, "resolved");
    await t.sleep(250);
    const spot = await t.page.$eval(".annot-list .menu-scroll .menu-item", (node) => { const rect = node.getBoundingClientRect(); return { x: rect.left + 60, y: rect.top + rect.height / 2 }; });
    await t.page.mouse.move(spot.x, spot.y, { steps: 3 });
    await t.sleep(300);
    const aside = await t.page.$eval(".annot-list .menu-scroll .menu-item .mi-aside", (node) => { const rect = node.getBoundingClientRect(); return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }; }).catch(() => null);
    if (aside) await t.page.mouse.click(aside.x, aside.y);
    t.check(Boolean(aside) && (await waitFor(t, async () => (await at.byText(kind, "催一下审批"))?.status === "open", 5000)), `${kind}: the row's button restores it`, JSON.stringify(await at.byText(kind, "催一下审批")));
    t.check(await waitFor(t, async () => (await listNow(t))?.tabs === "open:1 resolved:0*", 4000), `${kind}: the list stays open, 已完成 empty now`, JSON.stringify(await listNow(t)));
    await closeList(t, context);
    // A note of before an Agent's done left waiting (status "review", 待你确认): read as 已完成.
    const file = path.join(t.root, "data", "documents", at.ids[kind], "annotations.json");
    const kept = JSON.parse(await fs.readFile(file, "utf8"));
    const at2 = new Date(Date.now() - 60000).toISOString();
    kept.items = kept.items.map((item) => ({ ...item, status: "review", reviewAt: at2, reviewVersion: item.anchor?.version ?? "", resolvedAt: undefined }));
    await fs.writeFile(file, JSON.stringify(kept));
    frame = await at.open(kind);
    await t.sleep(800);
    const old = (await at.items(kind)).find((item) => item.text === "催一下审批");
    t.check(old && (old.status === "resolved" || old.status === "review"), `${kind}: the old one listed`, JSON.stringify(old));
    await openList(t, context);
    t.check(await waitFor(t, async () => (await listNow(t))?.tabs === "open:0* resolved:1", 5000), `${kind}: one kept as review reads as 已完成`, JSON.stringify(await listNow(t)));
    await closeList(t, context);
  }
  if (SHOTS) await sideBySide(t, "done-list", { x: 1020, y: 0, width: 420, height: 520 });
}

const catchCopies = (t) => t.page.evaluate(() => {
  window.__copied = null;
  navigator.clipboard.write = async (items) => { window.__copied = await (await items[0].getType("text/plain")).text(); };
  navigator.clipboard.writeText = async (text) => { window.__copied = text; };
});
const copiedNow = (t) => t.page.evaluate(() => window.__copied);

export async function notesAlignCopyLang(t, context) {
  const { waitFor, noteListRow } = context;
  const at = await openBoth(t, context, "notes-align-copy");
  const ours = /周报|第[一二三四]段|项目按计划推进|接口联调完成|本周修了三个问题|登录超时|最急|服务器扩容还没有批下来|需要再催一次|准备发布候选版本|进展|风险|下周|写清是谁做的|催谁|[：，。（）]/g;
  for (const language of ["zh", "en"]) {
    if (language === "en") await t.page.evaluate(() => localStorage.setItem("gallery:language", "en"));
    for (const kind of ["md", "html"]) {
      const frame = await at.open(kind);
      if (!frame) return;
      if (language === "zh") {
        await noteOn(t, context, at, kind, frame, { words: "接口联调完成", text: "写清是谁做的" });
        await noteOn(t, context, at, kind, frame, { block: "第三段", text: "催谁" });
      }
      await openList(t, context);
      await catchCopies(t);
      await noteListRow(t, language === "en" ? "Copy annotations" : "复制批注");
      t.check(await waitFor(t, async () => Boolean(await copiedNow(t)), 8000), `${language} ${kind}: copied`);
      const text = (await copiedNow(t)) ?? "";
      if (SHOTS) await fs.writeFile(path.join(SHOTS, `copied-${kind}-${language}.md`), text);
      // Each note's id under it, and the first line saying what to run with it once it is acted on (both pages alike).
      const ids = (await at.items(kind)).filter((item) => item.status === "open").map((item) => item.id);
      const idLabel = language === "en" ? "Annotation id: " : "批注 id：";
      t.check(ids.length === 2 && ids.every((id) => text.includes(`\n${idLabel}${id}\n`)), `${language} ${kind}: each note's id in the copy`, JSON.stringify({ ids, text }));
      const run = language === "en" ? "When you have made the changes, mark the ones you acted on together with one `gallery notes done <file> <annotation id>…`." : "改好以后，用一条 `gallery notes done <文件> <批注 id>…` 把改好的一起标为已完成。";
      t.check(text.split("\n")[0].endsWith(run), `${language} ${kind}: its first line says what to run once one is acted on`, text.split("\n")[0]);
      if (language === "en") {
        t.check(/^These are my 2 annotations on this/.test(text) && !text.includes("undefined"), `en ${kind}: its first line in English, with how many (annotations on both)`, text.slice(0, 300));
        t.check(!/[一-鿿]/.test(text.replace(ours, "").replace(/\n/g, "")), `en ${kind}: nothing in Chinese but the document's and the notes' own words`, text);
      } else t.check(/^以下是我对这/.test(text), `zh ${kind}: its first line in Chinese`, text.slice(0, 300));
      await closeList(t, context);
    }
  }
  await t.page.evaluate(() => localStorage.removeItem("gallery:language"));
}

// ---------- a note's bar beside an Agent's change, and in a quote and a callout ----------

const BARS_MD = [
  "# 周报", "",
  "## 进展", "",
  "第一段：项目按计划推进，接口联调完成。", "",
  "> 引用：需要再催一次。", "",
  "> [!NOTE]", "> 提示：周五前交。", "",
  "第三段：服务器扩容还没有批下来。", "",
  "第四段：准备发布候选版本。", "",
].join("\n");
const BARS_HTML = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="gallery:format" content="1">
<title>周报</title>
</head>
<body>
<main class="doc-page" data-doc-id="draft">
  <header class="doc-header"><h1 class="doc-title">周报</h1></header>
  <h2 data-block-id="h2a00001">进展</h2>
  <p data-block-id="p0000001">第一段：项目按计划推进，接口联调完成。</p>
  <blockquote data-block-id="q0000001"><p data-block-id="q0000002">引用：需要再催一次。</p></blockquote>
  <div class="doc-callout" data-block-id="c0000001"><p data-block-id="c0000002">提示：周五前交。</p></div>
  <p data-block-id="p0000003">第三段：服务器扩容还没有批下来。</p>
  <details class="doc-details doc-highlight-yellow" open data-block-id="d0000001"><summary><span class="doc-details-summary-label">折叠提示</span></summary><div class="doc-details-content"><p data-block-id="d0000002">折叠里的字：下周再看。</p></div></details>
  <p data-block-id="p0000004">第四段：准备发布候选版本。</p>
</main>
</body>
</html>
`;

// The bars beside the blocks: each note's (visible ones), each change's, and the blocks' left edges (the column's, the quote's, the callout's).
const barsNow = (frame) => frame.evaluate(() => {
  const box = (node) => { const rect = node.getBoundingClientRect(); return { left: Math.round(rect.left), right: Math.round(rect.right), top: Math.round(rect.top), bottom: Math.round(rect.bottom) }; };
  const shows = (node) => node.getClientRects().length > 0 && getComputedStyle(node).visibility !== "hidden" && getComputedStyle(node).display !== "none";
  const blockOf = (words) => [...document.querySelectorAll("main [data-ge-block]")].find((node) => node.textContent.includes(words)) ?? null;
  const at = (words) => { const node = blockOf(words); return node ? box(node) : null; };
  return {
    column: box(document.querySelector("main.doc-page")),
    para: at("第一段"), third: at("第三段"), quote: at("引用："), callout: at("提示："), fold: at("折叠里的字"),
    quoteBox: (() => { const node = blockOf("引用：")?.closest("blockquote"); return node ? box(node) : null; })(),
    notes: [...document.querySelectorAll(".ge-note-bar")].filter(shows).map((node) => ({ ...box(node), hot: node.hasAttribute("data-hot"), done: node.hasAttribute("data-done"), inside: node.hasAttribute("data-inside"), color: getComputedStyle(node).backgroundColor })),
    changes: [...document.querySelectorAll('.ge-diff-bar[data-ge-overlay="changes"]')].filter(shows).map((node) => ({ ...box(node), color: getComputedStyle(node).backgroundColor })),
  };
});
const across = (a, b) => a.top < b.bottom && a.bottom > b.top; // one over the other's rows
const apart = (a, b) => a.right <= b.left - 1 || a.left >= b.right + 1; // never on the same pixels across
const beside = (bars, block) => bars.filter((bar) => block && across(bar, block));

export async function notesAlignBars(t, context) {
  const { waitFor, hoverIn, clickIn } = context;
  const at = await openBoth(t, context, "notes-align-bars", { [NAMES.md]: BARS_MD, [NAMES.html]: BARS_HTML });
  // An Agent's changes shown (the harness has them off).
  await t.page.evaluate(() => localStorage.setItem("gallery:preferences", JSON.stringify({ ...JSON.parse(localStorage.getItem("gallery:preferences") ?? "{}"), showChanges: true })));
  for (const kind of ["md", "html"]) {
    let frame = await at.open(kind);
    if (!frame) return;
    await noteOn(t, context, at, kind, frame, { block: "第三段", text: "催谁" });
    await noteOn(t, context, at, kind, frame, { block: "引用：", text: "引用批注" });
    await noteOn(t, context, at, kind, frame, { block: "提示：", text: "提示批注" });
    if (kind === "html") await noteOn(t, context, at, kind, frame, { block: "折叠里的字", text: "折叠批注" });
    await t.page.mouse.move(200, 860);
    await t.sleep(600);
    let now = await barsNow(frame);
    const lane = beside(now.notes, now.third)[0];
    t.check(Boolean(lane) && lane.right === now.third.left - 8 && lane.left === now.third.left - 10, `${kind}: a paragraph's note bar 10 to 8px left of it`, JSON.stringify(now));
    // In a quote, a callout (a Markdown file's GitHub alert, a Gallery document's 提示块) and a Gallery document's colored
    // disclosure (a box by its fill, as an Obsidian callout is): on the line of the blocks around them, left of the quote's
    // border (not just inside it).
    for (const name of ["quote", "callout", ...(kind === "html" ? ["fold"] : [])]) {
      const bar = beside(now.notes, now[name])[0];
      t.check(Boolean(bar && lane) && bar.left === lane.left && bar.right === lane.right, `${kind}: the note bar of a block in a ${name} on the paragraphs' line`, JSON.stringify({ bar, lane, block: now[name], quoteBox: now.quoteBox }));
    }
    t.check(Boolean(now.quoteBox) && beside(now.notes, now.quote).every((bar) => bar.right <= now.quoteBox.left), `${kind}: left of the quote's border`, JSON.stringify(now));
    await shoot(t, `${kind}-bars-blocks`);
    await t.sleep(1500); // what the page has seen kept first: a write then is an Agent's change to it
    // An Agent changes 第三段 and the quote's words.
    const file = path.join(at.root, NAMES[kind]);
    const text = await fs.readFile(file, "utf8");
    await fs.writeFile(file, text.replace("还没有批下来。", "还没有批下来，已经找了张三。").replace("需要再催一次。", "需要再催一次，周三。"));
    t.check(await waitFor(t, async () => (await barsNow(frame).catch(() => ({ changes: [] }))).changes.length >= 2, 10000), `${kind}: the Agent's changes marked`);
    await t.sleep(800);
    frame = (await shownFrame(t, waitFor, at.ids[kind])) ?? frame;
    await t.page.mouse.move(200, 860);
    await t.sleep(600);
    now = await barsNow(frame);
    for (const name of ["third", "quote"]) {
      const notes = beside(now.notes, now[name]);
      const changes = beside(now.changes, now[name]);
      t.check(notes.length === 1 && changes.length === 1, `${kind} ${name}: a note bar and a change's bar beside it`, JSON.stringify(now));
      if (notes.length !== 1 || changes.length !== 1) continue;
      t.check(apart(notes[0], changes[0]) && notes[0].left === changes[0].right + 2 && notes[0].right <= now[name].left, `${kind} ${name}: side by side, 2px apart, the note's inside the change's`, JSON.stringify({ note: notes[0], change: changes[0], block: now[name] }));
      t.check(changes[0].left === lane.left && changes[0].right === lane.right, `${kind} ${name}: the change's bar on the line`, JSON.stringify({ change: changes[0], lane }));
    }
    await shoot(t, `${kind}-bars-agent`);
    // 第三段's note done (as gallery notes done): no bar of it at rest (the user's 2026-12-17: “都已经完成了还显示这个干嘛？”; faint
    // there from that day's visual check till then), the change's alone; out from its row, beside the change's, never over it.
    const note = await at.byText(kind, "催谁");
    if (note) await at.route(kind, "POST", { body: { done: [note.id] } });
    frame = await at.open(kind);
    await t.page.mouse.move(200, 860);
    await t.sleep(800);
    now = await barsNow(frame);
    t.check(beside(now.notes, now.third).length === 0 && beside(now.changes, now.third).length === 1, `${kind}: done, no bar of it at rest, the change's alone on 第三段`, JSON.stringify(now));
    // Its card put away (since 2026-12-17): out in front from its row in the list's 已完成, its bar with it.
    await openList(t, context);
    await pressTab(t, "resolved");
    await t.sleep(250);
    await context.noteListRow(t, "催谁");
    await waitFor(t, () => frame.evaluate(() => Boolean(document.querySelector(".ge-note-card[data-done][data-front]"))), 4000);
    await t.sleep(400); // (the list stays open: closed, its card goes)
    now = await barsNow(frame);
    const hot = beside(now.notes, now.third)[0];
    const change = beside(now.changes, now.third)[0];
    t.check(Boolean(hot?.hot && change) && apart(hot, change), `${kind}: a done one's card in front: its bar beside the change's, not over it`, JSON.stringify({ hot, change }));
    await shoot(t, `${kind}-bars-done-hot`);
    await caretIn(t, frame, "进展"); // a press elsewhere: put away again, the list closed
    await t.page.mouse.move(200, 860);
    await t.sleep(300);
    // The changes kept (确认): the quote's note bar back on the line.
    await clickIn(t, frame, '.ge-changes button[data-action="accept"]');
    t.check(await waitFor(t, async () => (await barsNow(frame)).changes.length === 0, 6000), `${kind}: 确认 takes the change's bars away`);
    const back = await waitFor(t, async () => { const each = beside((await barsNow(frame)).notes, now.quote)[0]; return Boolean(each) && each.left === lane.left && !each.inside; }, 4000);
    t.check(back, `${kind}: the quote's note bar back on the line`, JSON.stringify(await barsNow(frame)));
  }
  if (SHOTS) for (const name of ["bars-blocks", "bars-agent", "bars-done-hot"]) await sideBySide(t, name, { x: 330, y: 100, width: 1110, height: 420 });
}

// ---------- the cards in the margin, one brought in front: only those it would meet move (the user's 2026-12-17) ----------

// Twelve one-line paragraphs; notes on P1 (Z), P3 (A, two lines: a little room under it), P5, P6, P7 (B, C, D: their cards pushed
// down by the one above) and P11 (E). Each card is known by its words' first letter.
const STACK_TEXTS = Array.from({ length: 12 }, (_, index) => `第${index + 1}段：这一段只有一行字，给批注卡片排位置用。`);
const STACK_MD = ["# 周报", "", ...STACK_TEXTS.flatMap((text) => [text, ""])].join("\n");
const STACK_HTML = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="gallery:format" content="1">
<title>周报</title>
</head>
<body>
<main class="doc-page" data-doc-id="draft">
  <header class="doc-header"><h1 class="doc-title">周报</h1></header>
${STACK_TEXTS.map((text, index) => `  <p data-block-id="s${String(index + 1).padStart(7, "0")}">${text}</p>`).join("\n")}
</main>
</body>
</html>
`;
const STACK_NOTES = [["Z", 1, "Z"], ["A", 3, "A：这一条写得长一些，在卡片里折成两行，下面只留一点空"], ["B", 5, "B"], ["C", 6, "C"], ["D", 7, "D"], ["E", 11, "E"]];
const STACK_CLICKED = "D";

// Each card in the margin (by its note's words): its top and height (window coordinates), the top it is going to (its style's,
// in the layer's coordinates, with the layer's top), whether it is in front, its transition; and the first line's top of each
// note's paragraph (lineOf: its first character's).
const stackNow = (frame) => frame.evaluate((notes) => {
  const layer = document.querySelector(".ge-note-layer");
  const origin = layer ? layer.getBoundingClientRect().top : 0;
  const cards = {};
  for (const node of document.querySelectorAll(".ge-note-card")) {
    if (!node.getClientRects().length) continue;
    const rect = node.getBoundingClientRect();
    cards[(node.querySelector("textarea")?.value ?? "").charAt(0)] = { top: rect.top, height: rect.height, going: origin + parseFloat(node.style.top || "0"), front: node.hasAttribute("data-front"), transition: getComputedStyle(node).transition };
  }
  const anchors = {};
  for (const [name, n] of notes) {
    const block = [...document.querySelectorAll("main p")].find((node) => node.textContent.startsWith(`第${n}段：`));
    const text = block?.firstChild;
    if (!text) continue;
    const range = document.createRange();
    range.setStart(text, 0);
    range.setEnd(text, 1);
    const line = range.getBoundingClientRect();
    anchors[name] = line.top + line.height / 2;
  }
  return { cards, anchors, margin: layer?.hasAttribute("data-margin") ?? false };
}, STACK_NOTES);

export async function notesAlignStack(t, context) {
  const { waitFor } = context;
  const at = await openBoth(t, context, "notes-align-stack", { [NAMES.md]: STACK_MD, [NAMES.html]: STACK_HTML });
  await t.page.setViewport({ width: 1440, height: 900, deviceScaleFactor: SHOTS ? 2 : 1 });
  const all = {};
  for (const kind of ["md", "html"]) {
    let frame = await at.open(kind);
    if (!frame) return;
    // The notes put through the route on whole paragraphs, the page opened again with them.
    const blocks = await frame.evaluate(() => [...document.querySelectorAll("main p[data-block-id]")].map((node) => ({ id: node.getAttribute("data-block-id"), text: node.textContent })));
    for (const [name, n, words] of STACK_NOTES) {
      const block = blocks.find((each) => each.text.startsWith(`第${n}段：`));
      if (!block) continue;
      await at.route(kind, "POST", { body: { put: { id: `${kind === "md" ? "m" : "h"}s${name.toLowerCase()}00001`, text: words, anchor: { kind: "blocks", blocks: [block.id], quote: block.text } } } });
    }
    frame = await at.open(kind);
    const named = STACK_NOTES.map(([name]) => name);
    const ready = await waitFor(t, async () => { const now = await stackNow(frame); return now.margin && named.every((name) => now.cards[name]); }, 8000);
    t.check(ready, `${kind}: six cards in the margin`, JSON.stringify(await stackNow(frame)));
    if (!ready) continue;
    await t.page.mouse.move(200, 860);
    await t.sleep(700);
    const before = await stackNow(frame);
    await shoot(t, `${kind}-stack-default`);
    // The cards of B, C and D pushed down by the one above (they are what the user saw: cards close together).
    t.check(before.cards.C.top > before.anchors.C - 19 + 1 && before.cards.D.top > before.anchors.D - 19 + 1, `${kind}: by default C and D pushed down from their places (the first of them on its own)`, JSON.stringify(before));
    t.check(Math.abs(before.cards.B.top - (before.anchors.B - 19)) <= 1, `${kind}: by default B beside its paragraph`, JSON.stringify(before));
    // D pressed: in front, beside its paragraph.
    const box = await (await frame.frameElement()).boundingBox();
    const field = await frame.evaluate((name) => { const node = [...document.querySelectorAll(".ge-note-card textarea")].find((each) => each.value.charAt(0) === name); const rect = node.getBoundingClientRect(); return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }; }, STACK_CLICKED);
    await t.page.mouse.click(box.x + field.x, box.y + field.y);
    await t.sleep(800);
    const front = await stackNow(frame);
    await shoot(t, `${kind}-stack-front`);
    const order = named.slice().sort((a, b) => before.cards[a].top - before.cards[b].top);
    const k = order.indexOf(STACK_CLICKED);
    t.check(front.cards[STACK_CLICKED].front && Math.abs(front.cards[STACK_CLICKED].top - (front.anchors[STACK_CLICKED] - 19)) <= 1, `${kind}: the card pressed in front, its first line level with its paragraph's`, JSON.stringify({ card: front.cards[STACK_CLICKED], anchor: front.anchors[STACK_CLICKED] }));
    // Above it: each only as far up as clear of the one below it (10 between), none that has room moving at all.
    const want = { [STACK_CLICKED]: front.cards[STACK_CLICKED].top };
    for (let index = k - 1; index >= 0; index -= 1) {
      const name = order[index];
      want[name] = Math.min(before.cards[name].top, want[order[index + 1]] - 10 - before.cards[name].height);
    }
    const moves = Object.fromEntries(order.map((name) => [name, Math.round(before.cards[name].top - front.cards[name].top)]));
    for (const name of order.slice(0, k)) t.check(Math.abs(front.cards[name].top - want[name]) <= 1, `${kind}: ${name} above it only as far up as it would meet it`, JSON.stringify({ name, was: before.cards[name].top, now: front.cards[name].top, want: want[name], moves }));
    // Below it: none moves (the column is not slid up with it).
    for (const name of order.slice(k + 1)) t.check(Math.abs(front.cards[name].top - before.cards[name].top) <= 1, `${kind}: ${name} below it where it was`, JSON.stringify({ name, was: before.cards[name].top, now: front.cards[name].top, moves }));
    t.check(order.slice(0, k).some((name) => moves[name] > 1) && order.slice(0, k).some((name) => Math.abs(moves[name]) <= 1), `${kind}: of those above, those it meets go up and one with room above it stays`, JSON.stringify(moves));
    t.check(order.slice(0, k).some((name) => moves[name] > 1 && moves[name] < moves[STACK_CLICKED] - 1), `${kind}: one with some room goes up less than the card pressed (only what it needs)`, JSON.stringify(moves));
    t.check(order.every((name, index) => index === 0 || front.cards[name].top >= front.cards[order[index - 1]].top + front.cards[order[index - 1]].height + 10 - 1), `${kind}: none over another, 10 between`, JSON.stringify(front.cards));
    // They move as the cards do (top over 350ms), with none under 减少动态效果.
    t.check(/top 0\.35s/.test(front.cards.A.transition), `${kind}: the cards move over 350ms`, front.cards.A.transition);
    await t.page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
    await t.sleep(100);
    const reduced = await stackNow(frame);
    t.check(!/top 0\.35s/.test(reduced.cards.A.transition), `${kind}: with reduced motion, no move`, reduced.cards.A.transition);
    await t.page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "no-preference" }]);
    // A press on nothing (the page's right, past the cards): the default layout again.
    await t.page.mouse.click(box.x + 40, 840);
    await t.sleep(800);
    const back = await stackNow(frame);
    await shoot(t, `${kind}-stack-back`);
    t.check(!back.cards[STACK_CLICKED].front && order.every((name) => Math.abs(back.cards[name].top - before.cards[name].top) <= 1), `${kind}: a press elsewhere, the default layout again`, JSON.stringify({ before: before.cards, back: back.cards }));
    all[kind] = { before, front, back, moves };
  }
  if (SHOTS) {
    await fs.writeFile(path.join(SHOTS, "stack.json"), JSON.stringify(all, null, 2));
    for (const name of ["stack-default", "stack-front", "stack-back"]) await sideBySide(t, name, { x: 330, y: 60, width: 1110, height: 520 }, 2);
  }
}

// What notes-done.mjs takes of these (the same folder of both pages, notes made the reader's way, the list).
export { NAMES, caretIn, closeList, listNow, noteOn, openBoth, openList, pressTab, rowAction, wordsAt };
