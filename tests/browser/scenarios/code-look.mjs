import fs from "node:fs/promises";
import path from "node:path";
import { sourceFolder } from "./source-view.mjs";

// A code block's height, its bar beside a scrollbar, and its two looks switched in place (0.5.4; docs/editor.md "Visual blocks",
// docs/components/code.md):
// codeLook  a Markdown note of visual blocks, HTML code and plain code, short and long, titled and not, in a window that draws its
//           scrollbars, at the zooms 1.25 and 2.25:
//   - code past 29 lines 600px tall, scrolling down in its frame;
//   - an untitled block's bar clear of its code's scrollbar by the width it is measured at, over the corner where there is none,
//     and again once the reader dragged its frame to its code's height;
//   - a visual block its card alone (a ```gallery-card one too: converted on the page), HTML code its code alone; the switch,
//     copy and "…" where they were on the screen after a press at one point and after a second, which puts the block back as it
//     was: untitled and titled, with a scrollbar and without, and at the page's end; the block's top where it was, too;
//   - the wheel at the end of a code's scroll goes on with the page; the caret that goes down past its last line shown, or an Enter
//     there, scrolls the code with it;
//   - HTML in the bar for a visual block's code, no 可视化块 in the menu of languages; the "…" of code: 显示标题, 全部折叠, of a card:
//     下载为图片, no line between them;
//   - HTML code shown as its card kept so in this browser (the page opened again), a visual block's code not; the copy of the view
//     (导出当前视图副本) as the page shows it; the .md's bytes as they were after all of it.
//   A Gallery document's code block and diff, both 600px tall, on its page, its read-only page (演示视图: the switch there too, its
//   language HTML), and its offline export; a height the file writes kept; every line of them for printing; what the cleaning takes
//   out of a visual block out of HTML code shown as its card as well.
// With GALLERY_CODE_LOOK_SHOTS=<folder>, pictures of the note's blocks, light and dark, at 1.25 and 2.25.

const SHOTS = process.env.GALLERY_CODE_LOOK_SHOTS ?? "";
const TILE = '<style>\n.tile { display: flex; gap: 12px; }\n.tile > div { flex: 1; padding: 12px 16px; border-radius: 10px; background: color-mix(in srgb, var(--doc-text) 5%, transparent); }\n.tile b { display: block; font-size: 24px; color: var(--doc-success); }\n</style>\n<div class="tile">\n  <div><b>18</b>完成</div>\n  <div><b>5</b>进行中</div>\n  <div><b>2</b>阻塞</div>\n</div>';
const LONG_TILE = TILE.replace("</style>", `${Array.from({ length: 40 }, (_, i) => `.r${i + 1} { padding: ${i + 1}px; }`).join("\n")}\n</style>`);
const LIST = (words, count) => `<ul>\n${Array.from({ length: count }, (_, i) => `  <li>${words} ${i + 1}</li>`).join("\n")}\n</ul>`;
const SCRIPT = (count) => Array.from({ length: count }, (_, i) => `const value${i + 1} = ${i + 1};`).join("\n");
const CARD = "<card padding={4}>\n  <title>周报</title>\n  <text>完成 **三项**</text>\n</card>";
// (What a paste of 0.5.3 left as code: a card of a tag its converter did not know.)
const CARD_PART = '<card><title>报名情况</title><text>还差两位志愿者</text><Button label="报名"/></card>';
const fence = (word, code) => `\`\`\`${word}\n${code}\n\`\`\``;
const NOTE = ["# 代码", "前文", fence("gallery", TILE), "第一段", fence("html", LIST("短", 3)), "第二段", fence("html", LIST("项目", 60)), "第三段", fence('html title="清单.html"', LIST("条目", 60)), "第四段", fence("gallery", LONG_TILE), "第五段", fence("gallery-card", CARD), "第六段", fence("gallery-card", CARD_PART), "第七段", fence("js", SCRIPT(60)), "第八段", fence('js title="长.js"', SCRIPT(60)), "第九段", fence("gallery", LONG_TILE), "尾段"].join("\n\n") + "\n";

// Twenty-two short paragraphs and a visual block of sixty lines of code at the end, its card short: one sheet of A4.
const PAPER = TILE.replace("</style>", `${Array.from({ length: 50 }, (_, i) => `.p${i + 1} { margin: 0; }`).join("\n")}\n</style>`);
const PRINTED = ["# 打印", ...Array.from({ length: 22 }, (_, i) => `第 ${i + 1} 段`), fence("gallery", PAPER)].join("\n\n") + "\n";

const MARK = "<script>window.__ran = true</script><img src=x onerror=\"window.__ran = true\"><p onclick=\"window.__ran = true\">看得到</p>";
const escapeHtml = (text) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const code = (language, text, extra = "") => `  <div class="doc-code doc-code--notitle" data-language="${language}"${extra}><div class="doc-code-title"></div><pre><code>${escapeHtml(text)}</code></pre></div>`;
const DOCUMENT = ["<!doctype html>", '<html lang="zh-CN">', "<head>", '<meta charset="utf-8">', '<meta name="viewport" content="width=device-width, initial-scale=1">', '<meta name="gallery:format" content="1">', "<title>文档</title>", "</head>", "<body>", '<main class="doc-page">',
  '  <header class="doc-header"><h1 class="doc-title">文档</h1></header>', "  <p>前文</p>",
  code("gallery-card", CARD), code("html", MARK), code("javascript", SCRIPT(60)),
  code("javascript", SCRIPT(60), ' style="--doc-code-height: 160px"'),
  `  <div class="doc-diff"><div class="doc-code-title">长.js</div><script type="application/json">${JSON.stringify({ language: "javascript", lines: SCRIPT(60).split("\n").map((content, at) => ({ type: at % 2 ? "added" : "unchanged", content, lineNumber: at + 1 })) })}</script></div>`,
  `  <div class="doc-code doc-code--folded" data-language="html"><div class="doc-code-title">折.html</div><pre><code>${escapeHtml(LIST("折", 5))}</code></pre></div>`,
  "  <p>尾段</p>", "</main>", "</body>", "</html>", ""].join("\n");

export async function codeLook(t, { openHome, waitFor, workbenchPost, viewCopy }) {
  const made = await sourceFolder(t, { openHome, workbenchPost }, "code-look", { "代码.md": NOTE, "打印.md": PRINTED, "文档.html": DOCUMENT });
  await waitFor(t, () => made.idOf("代码.md"), 10000);
  const origin = new URL(t.home()).origin;
  const addressOf = async (name) => `${origin}/~${made.folder.id}/generated/${await made.idOf(name)}.html`;
  const address = await addressOf("代码.md");
  if (SHOTS) return codeLookShots(t, address, waitFor);
  const file = path.join(made.root, "代码.md");
  for (const scale of [1.25, 2.25]) {
    await scaled(t, scale, async (browser) => {
      const page = await opened(t, browser, address);
      const errors = [];
      page.on("pageerror", (error) => errors.push(String(error)));
      await looksSwitched(t, page, scale);
      if (scale === 1.25) await codeEdited(t, page, { waitFor, viewCopy, address, browser });
      if (scale === 1.25) await foldedSwitched(t, page);
      t.check(errors.length === 0, `${scale}: no page error`, errors.join("; "));
      await page.close();
    });
  }
  t.check((await fs.readFile(file, "utf8")) === NOTE, "the .md's bytes as they were");
  await printedAfterSwitch(t, await addressOf("打印.md"));
  await documentLook(t, { waitFor, made, address: await addressOf("文档.html"), id: await made.idOf("文档.html") });
}

// A browser whose window draws its scrollbars, at a zoom; the note's page of its own in it, edited.
const scaled = (t, scale, use) => t.withBrowser({ defaultViewport: null, ignoreDefaultArgs: ["--hide-scrollbars"], args: [`--force-device-scale-factor=${scale}`, "--window-size=1240,960"] }, use);
async function opened(t, browser, address, ready = "html[data-ge-editing]") {
  const page = await browser.newPage();
  await page.evaluateOnNewDocument(() => { try { localStorage.setItem("gallery:preferences", JSON.stringify({ editFrame: false, showChanges: false })); } catch {} });
  await page.goto(address, { waitUntil: "load" });
  await page.waitForSelector(ready, { timeout: 20000 });
  await t.sleep(900);
  return page;
}

// What a block shows, and where: its two looks, its frame, its bar and the bar's buttons on the screen, its code's scrollbar.
const lookOf = (page, index) => page.evaluate((index) => {
  const block = document.querySelectorAll("main :is(.doc-code, .doc-diff)")[index];
  const pre = block.querySelector(":scope > :is(pre, .doc-diff-body)");
  const shown = (node) => Boolean(node) && getComputedStyle(node).display !== "none" && node.getClientRects().length > 0;
  const placed = (node) => { const rect = node?.getBoundingClientRect(); return rect && node.getClientRects().length > 0 ? [rect.left, rect.top, rect.right, rect.bottom].map((each) => Math.round(each * 100) / 100) : null; };
  const said = (box) => { const words = box?.cloneNode(true); words?.querySelectorAll("style").forEach((style) => style.remove()); return words?.textContent.replace(/\s+/g, " ").trim() ?? null; };
  const part = (name) => placed(block.querySelector(`.doc-code-${name}`));
  return {
    code: shown(pre), card: shown(block.querySelector(":scope > .doc-visual")), words: said(block.querySelector(":scope > .doc-visual")),
    says: block.querySelector(".doc-code-source")?.getAttribute("aria-label") ?? null, language: shown(block.querySelector(".doc-code-language")) ? block.querySelector(".doc-code-language").textContent : null,
    top: placed(block)[1], frame: placed(block), pre: placed(pre), tall: pre.offsetHeight, bar: part("toolbar"), switch: part("source"), copy: part("copy"), more: part("more"),
    scrollbar: pre.offsetWidth - pre.clientWidth, scroll: scrollY,
  };
}, index);
// The pointer over a block, its top `from` px below the window's; then its switch pressed twice at one point.
async function pointAt(t, page, index, from = 60) {
  await page.mouse.move(4, 4);
  await page.evaluate(({ index, from }) => { const node = document.querySelectorAll("main :is(.doc-code, .doc-diff)")[index]; scrollTo(0, node.getBoundingClientRect().top + scrollY - from); }, { index, from });
  await t.sleep(500);
  const { frame } = await lookOf(page, index);
  await page.mouse.move((frame[0] + frame[2]) / 2, frame[1] + 16, { steps: 3 });
  await t.sleep(300);
}
// A folded block (its title row shown): its header alone, its card at a press of its switch, folded again at a second press at the
// same point, as it was.
async function foldedTwice(t, page, index, label) {
  await pointAt(t, page, index);
  const first = await lookOf(page, index);
  t.check(!first.card && !first.code && Boolean(first.switch), `${label}: its header alone, the switch in its bar`, JSON.stringify(first));
  if (!first.switch) return;
  await page.mouse.move(...middle(first.switch), { steps: 2 });
  await t.sleep(200);
  const seen = [];
  for (let press = 0; press < 2; press++) {
    await page.mouse.down();
    await page.mouse.up();
    await t.sleep(400);
    seen.push(await lookOf(page, index));
  }
  const [other, back] = seen;
  t.check(other.card && !other.code && kept(first, other), `${label}: pressed, its card alone`, JSON.stringify({ first, other }));
  t.check(!back.card && !back.code && kept(first, back) && near(first.frame, back.frame), `${label}: pressed again at the same point, folded as it was`, JSON.stringify({ first, back }));
}

// Where one button of the bar was, it is: a page that is only read has no "…".
const kept = (one, other) => ["switch", "copy", "more"].every((name) => (one[name] === null && other[name] === null && name === "more") || near(one[name], other[name]));
const near = (one, other, least = .6) => Boolean(one) && Boolean(other) && one.every((each, at) => Math.abs(each - other[at]) <= least);
const middle = (rect) => [(rect[0] + rect[2]) / 2, (rect[1] + rect[3]) / 2];

async function switchedTwice(t, page, index, label, { from = 60, card = false } = {}) {
  await pointAt(t, page, index, from);
  const first = await lookOf(page, index);
  t.check(first.card === card && first.code !== card && Boolean(first.switch) && first.says === (card ? "查看源码" : "显示可视化卡片"), `${label}: ${card ? "its card" : "its code"} alone, the switch in its bar`, JSON.stringify(first));
  if (!first.switch) return;
  await page.mouse.move(...middle(first.switch), { steps: 2 });
  await t.sleep(200);
  const seen = [];
  for (let press = 0; press < 2; press++) {
    await page.mouse.down();
    await page.mouse.up();
    await t.sleep(400);
    seen.push(await lookOf(page, index));
  }
  const [other, back] = seen;
  t.check(other.card !== card && other.code === card, `${label}: pressed, ${card ? "its code" : "its card"} alone`, JSON.stringify(other));
  t.check(kept(first, other) && Math.abs(first.top - other.top) <= .6, `${label}: the switch, copy, "…" and the block's top where they were`, JSON.stringify({ first, other }));
  await page.mouse.move(4, 4);
  await t.sleep(500);
  t.check(await page.evaluate((index) => getComputedStyle(document.querySelectorAll("main :is(.doc-code, .doc-diff)")[index].querySelector(":scope > .doc-code-tools")).opacity === "0", index), `${label}: the pointer gone, its bar too`);
  t.check(back.card === card && back.code !== card && kept(first, back) && near(first.frame, back.frame) && Math.abs(back.scroll - first.scroll) <= .6, `${label}: pressed again at the same point, as it was`, JSON.stringify({ first, back }));
}

async function looksSwitched(t, page, scale) {
  const at = (name) => `${scale}, ${name}`;
  await switchedTwice(t, page, 0, at("a visual block"), { card: true });
  await switchedTwice(t, page, 1, at("short HTML code"));
  await switchedTwice(t, page, 2, at("long HTML code, its scrollbar"));
  await switchedTwice(t, page, 3, at("long HTML code, titled"));
  await switchedTwice(t, page, 4, at("a visual block of long code"), { card: true });
  await switchedTwice(t, page, 5, at("a card of an AI answer"), { card: true });
  await switchedTwice(t, page, 9, at("a visual block of long code at the page's end"), { card: true, from: 640 });
  t.check((await lookOf(page, 5)).words === "周报 完成 三项", at("a card of an AI answer drawn"), JSON.stringify(await lookOf(page, 5)));
  await switchedTwice(t, page, 6, at("a card of a button"), { card: true });
  t.check((await lookOf(page, 6)).words === "报名情况 还差两位志愿者 报名", at("a card of a button drawn"), JSON.stringify(await lookOf(page, 6)));

  for (const [index, name] of [[2, "long HTML code"], [7, "long code"]]) {
    await pointAt(t, page, index);
    const long = await lookOf(page, index);
    t.check(long.tall === 600 && long.scrollbar > 0, at(`${name}: 600px, scrolling down`), JSON.stringify(long));
    t.check(long.bar[2] <= long.pre[2] - long.scrollbar + .1 && long.bar[2] >= long.pre[2] - long.scrollbar - 10, at(`${name}: its bar beside its scrollbar`), JSON.stringify(long));
  }
  await pointAt(t, page, 8);
  const titled = await lookOf(page, 8);
  t.check(titled.tall === 600 && titled.bar[3] <= titled.pre[1] + 6 && titled.pre[2] - titled.bar[2] <= 10, at("long code, titled: its bar in its title row, at its right end"), JSON.stringify(titled));
  await pointAt(t, page, 1);
  const short = await lookOf(page, 1);
  t.check(short.scrollbar === 0 && short.pre[2] - short.bar[2] <= 10, at("short code: its bar at its corner"), JSON.stringify(short));
}

// The rows of the menu open now, and whether a line stands between two of them.
const rowsOf = (page) => page.evaluate(() => ({
  rows: [...document.querySelectorAll(".ge-pop .ge-pop-row")].filter((row) => row.getClientRects().length > 0).map((row) => row.querySelector(".ge-pop-label")?.textContent ?? row.textContent.trim()),
  lines: [...document.querySelectorAll(".ge-pop .ge-pop-sep")].filter((line) => line.getClientRects().length > 0).length,
}));
async function pressPart(t, page, index, name) {
  await pointAt(t, page, index);
  const rect = await page.evaluate(({ index, name }) => {
    const node = document.querySelectorAll("main :is(.doc-code, .doc-diff)")[index].querySelector(`.doc-code-${name}`)?.getBoundingClientRect();
    return node ? [node.left, node.top, node.right, node.bottom] : null;
  }, { index, name });
  if (!rect) return false;
  await page.mouse.move(...middle(rect), { steps: 2 });
  await t.sleep(150);
  await page.mouse.down();
  await page.mouse.up();
  await t.sleep(350);
  return true;
}

async function codeEdited(t, page, { waitFor, viewCopy, address, browser }) {
  // The menus.
  t.check(await pressPart(t, page, 7, "more"), "long code's \"…\"");
  let menu = await rowsOf(page);
  t.check(JSON.stringify(menu) === JSON.stringify({ rows: ["显示标题", "全部折叠"], lines: 0 }), "code's \"…\": 显示标题, 全部折叠, no line between them", JSON.stringify(menu));
  await page.keyboard.press("Escape");
  t.check(await pressPart(t, page, 5, "more"), "a card's \"…\"");
  menu = await rowsOf(page);
  t.check(JSON.stringify(menu) === JSON.stringify({ rows: ["下载为图片"], lines: 0 }), "a card's \"…\": 下载为图片 alone", JSON.stringify(menu));
  await page.keyboard.press("Escape");
  await pressPart(t, page, 0, "source");
  t.check((await lookOf(page, 0)).language === "HTML", "a visual block's code: HTML in its bar", JSON.stringify(await lookOf(page, 0)));
  t.check(await pressPart(t, page, 0, "language"), "its language");
  menu = await rowsOf(page);
  t.check(menu.rows.length > 10 && menu.rows.includes("HTML") && !menu.rows.some((row) => /可视化|gallery|卡片|ChatGPT/i.test(row)), "the menu of languages: languages, no 可视化块", JSON.stringify(menu));
  await page.keyboard.type("可视化");
  await t.sleep(250);
  menu = await rowsOf(page);
  t.check(!menu.rows.some((row) => /可视化/.test(row)), "none found by the words 可视化 either", JSON.stringify(menu));
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");

  // From the keyboard: the switch keeps the focus, each Enter the other look.
  await pointAt(t, page, 1);
  await page.evaluate(() => document.querySelectorAll("main .doc-code")[1].querySelector(".doc-code-source").focus());
  const pressed = [];
  for (let press = 0; press < 2; press++) {
    await page.keyboard.press("Enter");
    await t.sleep(300);
    pressed.push({ card: (await lookOf(page, 1)).card, focused: await page.evaluate(() => document.activeElement === document.querySelectorAll("main .doc-code")[1].querySelector(".doc-code-source")) });
  }
  t.check(JSON.stringify(pressed) === JSON.stringify([{ card: true, focused: true }, { card: false, focused: true }]), "Enter on the switch: the other look and back, the focus kept", JSON.stringify(pressed));

  // The wheel at the end of a code's scroll: the page goes on.
  const scrolls = () => page.evaluate(() => ({ page: Math.round(scrollY), code: Math.round(document.querySelectorAll("main .doc-code")[7].querySelector(":scope > pre").scrollTop) }));
  await pointAt(t, page, 7, 120);
  const { frame } = await lookOf(page, 7);
  await page.mouse.move(frame[0] + 200, frame[1] + 300);
  const start = await scrolls();
  await page.mouse.wheel({ deltaY: 300 });
  await t.sleep(600);
  const inside = await scrolls();
  t.check(inside.code > start.code && inside.page === start.page, "the wheel over long code scrolls the code", JSON.stringify({ start, inside }));
  await page.mouse.wheel({ deltaY: 3000 });
  await t.sleep(1000);
  const end = await scrolls();
  await page.mouse.wheel({ deltaY: 200 });
  await t.sleep(800);
  const past = await scrolls();
  t.check(end.code > inside.code && past.code === end.code && past.page > end.page, "at its end, the page", JSON.stringify({ end, past }));

  // The caret down past the last line shown, and Enter there: the code scrolls with it. (Undone after.)
  const caretSeen = () => page.evaluate(() => {
    const pre = document.querySelectorAll("main .doc-code")[7].querySelector(":scope > pre").getBoundingClientRect();
    const range = getSelection().getRangeAt(0).cloneRange();
    const rects = [...range.getClientRects()];
    const node = range.startContainer.nodeType === 3 ? range.startContainer.parentElement : range.startContainer;
    const rect = rects[0] ?? node.getBoundingClientRect();
    return { top: rect.top, bottom: Math.min(rect.bottom, rect.top + 24), pre: [pre.top, pre.bottom] };
  });
  const seen = (caret) => caret.top >= caret.pre[0] - 1 && caret.bottom <= caret.pre[1] + 1;
  await page.evaluate(() => { document.querySelectorAll("main .doc-code")[7].querySelector(":scope > pre").scrollTop = 0; });
  await pointAt(t, page, 7, 120);
  const box = (await lookOf(page, 7)).pre;
  await page.mouse.click(box[0] + 260, box[1] + 14 + 20 * 26 + 10);
  await t.sleep(300);
  const placed = await scrolls();
  for (let press = 0; press < 12; press++) await page.keyboard.press("ArrowDown");
  await t.sleep(300);
  t.check((await scrolls()).code > placed.code && seen(await caretSeen()), "the caret down past the last line shown: the code scrolls with it", JSON.stringify({ placed, now: await scrolls(), caret: await caretSeen() }));
  await page.keyboard.press("End");
  for (let press = 0; press < 6; press++) await page.keyboard.press("ArrowUp");
  for (let press = 0; press < 30; press++) await page.keyboard.press("ArrowUp");
  await t.sleep(300);
  t.check(seen(await caretSeen()), "and up again", JSON.stringify(await caretSeen()));
  await page.evaluate(() => { document.querySelectorAll("main .doc-code")[7].querySelector(":scope > pre").scrollTop = 0; });
  await page.mouse.click(box[0] + 260, box[1] + 14 + 20 * 27 + 10);
  await page.keyboard.press("End");
  for (let press = 0; press < 5; press++) await page.keyboard.press("Enter");
  await page.keyboard.type("x");
  await t.sleep(400);
  t.check(seen(await caretSeen()), "Enter at the last line shown: the caret in sight", JSON.stringify(await caretSeen()));
  await page.keyboard.down("Control");
  for (let press = 0; press < 8; press++) await page.keyboard.press("z");
  await page.keyboard.up("Control");
  await waitFor(t, async () => !(await page.evaluate(() => /\n\n|x\n/.test(document.querySelectorAll("main .doc-code")[7].querySelector("code").textContent))), 5000);

  // Its frame dragged to its code's height: no scrollbar, its bar back at the corner.
  await page.evaluate(() => { const node = document.querySelectorAll("main .doc-code")[7]; scrollTo(0, node.getBoundingClientRect().bottom + scrollY - 100); });
  await t.sleep(400);
  const foot = await lookOf(page, 7);
  await page.mouse.move(foot.frame[0] + 300, foot.frame[3] - 40, { steps: 3 });
  await t.sleep(300);
  await page.mouse.move(foot.frame[0] + 300, foot.frame[3] + 2, { steps: 3 });
  await t.sleep(250);
  await page.mouse.down();
  await page.mouse.move(foot.frame[0] + 300, foot.frame[3] + 300, { steps: 8 });
  await page.mouse.move(foot.frame[0] + 300, foot.frame[3] + 640, { steps: 8 });
  await t.sleep(200);
  await page.mouse.up();
  await t.sleep(500);
  await pointAt(t, page, 7);
  const dragged = await lookOf(page, 7);
  t.check(dragged.tall > 1000 && dragged.scrollbar === 0 && dragged.pre[2] - dragged.bar[2] <= 10, "its frame dragged to its code's height: no scrollbar, its bar at the corner", JSON.stringify(dragged));

  // Kept in this browser: HTML code's card; not a visual block's code. The copy of the view as the page shows it.
  await pressPart(t, page, 1, "source");
  t.check((await lookOf(page, 1)).card && (await lookOf(page, 0)).code, "HTML code's card shown, a visual block's code");
  const copy = await viewCopy(page);
  const copied = await browser.newPage();
  await copied.setContent(copy, { waitUntil: "load" });
  await t.sleep(900);
  const [ownCode, itsCard] = [await lookOf(copied, 0), await lookOf(copied, 1)];
  await copied.evaluate(() => document.querySelectorAll("main .doc-code")[5].scrollIntoView());
  await t.sleep(600);
  const card = await lookOf(copied, 5);
  t.check(ownCode.code && !ownCode.card && itsCard.card && !itsCard.code && itsCard.words === "短 1 短 2 短 3" && card.card && card.words === "周报 完成 三项", "the copy of the view: each block's look as the page shows it", JSON.stringify({ ownCode, itsCard, card }));
  t.check(!/data-ge-view-visual|class="doc-visual"/.test(/<main[\s\S]*<\/main>/.exec(copy)?.[0] ?? ""), "no drawing, no mark of the editor's in it");
  await copied.close();
  await page.goto(address, { waitUntil: "load" });
  await page.waitForSelector("html[data-ge-editing]", { timeout: 20000 });
  await t.sleep(900);
  await pointAt(t, page, 1);
  const again = [await lookOf(page, 0), await lookOf(page, 1)];
  t.check(again[1].card && !again[1].code && again[1].words === "短 1 短 2 短 3", "opened again: HTML code's card kept", JSON.stringify(again[1]));
  t.check(again[0].card && !again[0].code, "a visual block its card", JSON.stringify(again[0]));
}

// A block the reader folded (long HTML code, titled): switched to its card and back it is folded still, in this browser too. Only
// going from its card into its code (Enter on it selected, the focus come into its code) opens it.
async function foldedSwitched(t, page) {
  t.check(await pressPart(t, page, 3, "fold"), "its fold arrow");
  const state = () => page.evaluate(() => {
    const node = document.querySelectorAll("main .doc-code")[3];
    const entries = Object.values(JSON.parse(localStorage.getItem("gallery-edit:view-state") ?? "{}").docs ?? {}).flatMap((blocks) => Object.entries(blocks));
    const [key, entry] = entries.find(([name]) => name === `b:${node.getAttribute("data-block-id")}` || name.startsWith("c:清单")) ?? [null, null];
    return { view: node.getAttribute("data-ge-view-fold"), kept: entry?.fold ?? null, key, keys: entries.map(([name]) => name), focused: Boolean(document.activeElement?.closest?.(".doc-code > pre")) && node.contains(document.activeElement) };
  });
  await foldedTwice(t, page, 3, "a folded block");
  await t.sleep(500);
  let now = await state();
  t.check(now.view === "1" && now.kept === true, "folded still, in this browser too", JSON.stringify(now));
  await pressPart(t, page, 3, "source");
  const before = await page.evaluate(() => {
    const node = [...document.querySelectorAll("main p")].find((each) => each.textContent === "第三段");
    node.scrollIntoView({ block: "center" });
    const rect = node.getBoundingClientRect();
    return { x: rect.left + 4, y: rect.top + rect.height / 2 };
  });
  await page.mouse.click(before.x, before.y);
  await page.keyboard.press("End");
  await page.keyboard.press("ArrowDown");
  await t.sleep(250);
  await page.keyboard.press("Enter");
  await t.sleep(400);
  now = await state();
  let look = await lookOf(page, 3);
  t.check(look.code && !look.card && now.view !== "1" && now.focused, "Enter on its card selected: its code open, the caret in it", JSON.stringify({ look, now }));
  await pressPart(t, page, 3, "fold");
  await pressPart(t, page, 3, "source");
  t.check((await lookOf(page, 3)).card && (await state()).view === "1", "folded again, its card", JSON.stringify(await state()));
  await page.evaluate(() => document.querySelectorAll("main .doc-code")[3].querySelector(":scope > pre code").dispatchEvent(new FocusEvent("focusin", { bubbles: true })));
  await t.sleep(300);
  now = await state();
  look = await lookOf(page, 3);
  t.check(look.code && !look.card && now.view !== "1", "the focus come into its code: open", JSON.stringify({ look, now }));
}

// Switched at the page's end (its card again, shorter than its code): printed, and as a PDF, on one sheet as before.
async function printedAfterSwitch(t, address) {
  await scaled(t, 1.25, async (browser) => {
    const page = await opened(t, browser, address);
    const sheets = async () => (Buffer.from(await page.pdf({ format: "A4", printBackground: true })).toString("latin1").match(/\/Type\s*\/Page(?![a-zA-Z])/g) ?? []).length;
    const press = async () => {
      const rect = await page.evaluate(() => {
        const node = document.querySelector("main .doc-code .doc-code-source").getBoundingClientRect();
        return [node.left, node.top, node.right, node.bottom];
      });
      await page.mouse.move(...middle(rect), { steps: 2 });
      await t.sleep(200);
      await page.mouse.down();
      await page.mouse.up();
      await t.sleep(500);
    };
    const before = await sheets();
    await pointAt(t, page, 0);
    await press();
    await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
    await t.sleep(400);
    await page.mouse.move(4, 4);
    await t.sleep(300);
    await pointNear(t, page);
    await press();
    const held = await page.evaluate(() => [...document.body.children].some((node) => node.hasAttribute("data-doc-dev") && node.style.position === "absolute" && node.style.top !== ""));
    const after = await sheets();
    t.check(held, "the page held at its foot (its card shorter than its code, at the end)");
    t.check(before === 1 && after === 1, "printed (and as a PDF) on one sheet of A4, as before the switches", JSON.stringify({ before, after }));
    await page.close();
  });
}
// The pointer over the block, where it stands, no scrolling.
async function pointNear(t, page) {
  const at = await page.evaluate(() => {
    const rect = document.querySelector("main .doc-code").getBoundingClientRect();
    return { x: (rect.left + rect.right) / 2, y: Math.max(rect.top + 16, 20) };
  });
  await page.mouse.move(at.x, at.y, { steps: 3 });
  await t.sleep(300);
}

async function documentLook(t, { waitFor, made, address, id }) {
  const heights = (page, note, printed = false) => page.evaluate(() => [...document.querySelectorAll("main :is(.doc-code, .doc-diff)")].slice(2, 5).map((block) => {
    const pre = block.querySelector(":scope > :is(pre, .doc-diff-body)");
    return { tall: pre.offsetHeight, whole: pre.scrollHeight };
  })).then((tall) => t.check(printed ? tall.every((each) => each.tall === each.whole && each.tall > 1100) : tall[0].tall === 600 && tall[1].tall === 160 && tall[2].tall === 600, note, JSON.stringify(tall)));
  await scaled(t, 1.25, async (browser) => {
    let page = await opened(t, browser, address);
    await heights(page, "a Gallery document's code and diff: 600px, and the height its file writes");
    await switchedTwice(t, page, 0, "a Gallery document's card of an AI answer", { card: true });
    await switchedTwice(t, page, 1, "a Gallery document's HTML code");
    await foldedTwice(t, page, 5, "a Gallery document's block its file folds");
    t.check(await page.evaluate(() => document.querySelectorAll("main :is(.doc-code, .doc-diff)")[5].getAttribute("data-ge-view-fold")) === null, "folded as its file says, nothing of the reader's kept");
    await pressPart(t, page, 1, "source");
    const cleaned = await page.evaluate(() => ({ ran: window.__ran ?? null, html: document.querySelectorAll("main .doc-code")[1].querySelector(".doc-visual").innerHTML, tip: document.querySelectorAll("main .doc-code")[1].querySelector(".doc-code-source").getAttribute("data-doc-tip") }));
    t.check(cleaned.ran === null && !/<script|onerror|onclick/i.test(cleaned.html) && cleaned.html.includes("看得到") && /没有显示/.test(cleaned.tip ?? ""), "HTML code's card cleaned as a visual block's is, what it does not show said by the switch", JSON.stringify(cleaned));
    await page.close();

    page = await opened(t, browser, `${address}?present`, "main .doc-code .doc-code-toolbar");
    t.check(!(await page.evaluate(() => document.documentElement.hasAttribute("data-ge-editing"))), "the read-only page");
    await heights(page, "read-only: the same heights");
    await switchedTwice(t, page, 0, "read-only, a card of an AI answer", { card: true });
    await switchedTwice(t, page, 1, "read-only, HTML code");
    await foldedTwice(t, page, 5, "read-only, a folded block");
    await page.emulateMediaType("print");
    await t.sleep(300);
    await heights(page, "printed: every line", true);
    await page.close();

    const exported = await t.page.evaluate(async ({ folder, id }) => {
      const { token } = await (await fetch("/__gallery/workspace/info")).json();
      return (await fetch(`/~${folder}/__gallery/transfer/export`, { method: "POST", headers: { "Content-Type": "application/json", "X-Gallery-Token": token }, body: JSON.stringify({ slug: id, options: { format: "html", content: "everything", subpages: false, folders: false, paper: "A4", scale: 1 } }) })).text();
    }, { folder: made.folder.id, id });
    page = await browser.newPage();
    await page.setContent(exported, { waitUntil: "load" });
    await waitFor(t, () => page.evaluate(() => Boolean(document.querySelector("main .doc-visual > *"))), 8000);
    await heights(page, "the offline export: the same heights");
    await switchedTwice(t, page, 0, "the offline export, a card of an AI answer", { card: true });
    await switchedTwice(t, page, 1, "the offline export, HTML code");
    await foldedTwice(t, page, 5, "the offline export, a folded block");
    await page.close();
  });
  t.check((await fs.readFile(path.join(made.root, "文档.html"), "utf8")).split("<main")[1] === DOCUMENT.split("<main")[1], "the document's file as it was");
}

async function codeLookShots(t, address, waitFor) {
  await fs.mkdir(SHOTS, { recursive: true });
  for (const scale of [1.25, 2.25]) {
    await t.withBrowser({ defaultViewport: null, ignoreDefaultArgs: ["--hide-scrollbars"], args: [`--force-device-scale-factor=${scale}`, `--window-size=${Math.round(1240)},${Math.round(960)}`] }, async (browser) => {
      const page = await browser.newPage();
      await page.evaluateOnNewDocument(() => { try { localStorage.setItem("gallery:preferences", JSON.stringify({ editFrame: false, showChanges: false })); } catch {} });
      for (const scheme of ["light", "dark"]) {
        await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }]);
        await page.goto(address, { waitUntil: "load" });
        await page.waitForSelector("html[data-ge-editing]", { timeout: 20000 });
        await t.sleep(900);
        const shoot = async (name) => page.screenshot({ path: path.join(SHOTS, `${name}-${scheme}-${scale}.png`) });
        const over = async (index, part = null) => {
          await page.evaluate((index) => { const node = document.querySelectorAll("main .doc-code")[index]; scrollTo(0, node.getBoundingClientRect().top + scrollY - 60); }, index);
          await t.sleep(500);
          const at = await page.evaluate(({ index, part }) => {
            const node = document.querySelectorAll("main .doc-code")[index];
            const target = part ? node.querySelector(part) : node;
            if (!target || target.getClientRects().length === 0) return null;
            const rect = target.getBoundingClientRect();
            return { x: rect.left + rect.width / 2, y: part ? rect.top + rect.height / 2 : rect.top + 20 };
          }, { index, part });
          if (!at) return false;
          await page.mouse.move(at.x - 30, at.y + 4);
          await page.mouse.move(at.x, at.y, { steps: 3 });
          await t.sleep(450);
          return true;
        };
        const press = async (index, part) => {
          await over(index);
          if (!(await over(index, part))) return false;
          await page.mouse.down();
          await page.mouse.up();
          await t.sleep(500);
          return true;
        };
        await over(0);
        await shoot("01-card");
        if (await press(0, ".doc-code-source")) {
          await shoot("02-card-source");
          await press(0, ".doc-code-source");
        }
        await over(2);
        await shoot("03-html-long-notitle");
        await over(3);
        await shoot("04-html-long-title");
        await over(5);
        await shoot("05-gallery-card");
        await over(6);
        await shoot("10-gallery-card-button");
        await over(7);
        await shoot("06-js-long");
        if (await press(5, ".doc-code-more")) await shoot("07-gallery-card-more");
        await page.keyboard.press("Escape");
        if (await press(7, ".doc-code-more")) await shoot("08-js-more");
        await page.keyboard.press("Escape");
        if (await press(2, ".doc-code-language")) await shoot("09-languages");
        await page.keyboard.press("Escape");
      }
      await page.close();
    });
  }
}
