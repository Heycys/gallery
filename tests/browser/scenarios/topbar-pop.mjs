import fs from "node:fs/promises";
import path from "node:path";
import { addByCommand } from "./folder-sidebar.mjs";

// The top bar's 显示 (its 字体大小 a row of its own), its 查找 and 搜索 lit while open, and a second press of a button closing what its
// first opened (the user's of 2026-12-16, items 11 to 13: docs/folders.md "The size of the text", docs/workbench.md "The top bar's
// tools", docs/editor.md "A second press"):
//   topbarTextSize  a .txt's 显示: no 字体大小 title, one row 字体大小 with ＋, its number (15.5, the text font's px) and −; ＋ once
//                   16.5px at once (the card open, the page not made again), − twice 14.5px, the keys (→ to −, Enter); kept for the
//                   file (made again it shows it), the server's look the step; at the least size − is off; a .log in the code's
//                   monospace shows 13 and its steps; a second press of 显示 closes the card, a third opens it again.
//   topbarFindLit   the top bar's 查找 of a .txt: blue while its find bar is open (the same blue as the top bar's other tools that are
//                   on), back to the icon's grey when a second press closes it; a JSONL's 搜索 blue while its card is open, grey when a
//                   second press closes it with nothing typed, blue again with words kept.
//   popSecondPress  a second press closes what the first opened, at six places of the workbench: the top bar's ⋯, the sidebar's ＋
//                   (新建), its 设置, a column's ⋯, a .txt's 显示, a CSV's 筛选 (its table).
//   popSecondPressPage  and at nine of a document's page (by the pointer, as the reader does): the block handle's menu, the format
//                   bar's 更多 and 转换为 opened by a click (resting on 更多 opened it: the click after keeps it, the next closes it), a
//                   table's column grip, an empty picture's placeholder (its media menu), a database's 筛选 and 排序 with none yet,
//                   its 搜索 with nothing typed, its ＋ (添加视图) and its view's tab.
// GALLERY_TOPBAR_POP_SHOTS=<folder> takes the pictures (light and dark: <name>-light.png, <name>-dark.png, the top bar's right
// end and what it opened: <name>-zoom-light.png…).

const SHOTS = process.env.GALLERY_TOPBAR_POP_SHOTS ?? "";
// `ready()`: what is to be seen opened again once the scheme changed (a card of the page closes as its window's look changes); the
// pointer then put where it hovers nothing of the top bar or a card (the sidebar's foot), unless `still` (a hover to be seen).
const shot = async (t, name, { clip = null, ready = null, still = false } = {}) => {
  if (!SHOTS) return;
  await fs.mkdir(SHOTS, { recursive: true });
  for (const scheme of ["light", "dark"]) {
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }]);
    await t.sleep(350);
    if (ready) await ready();
    if (!still) await t.page.mouse.move(140, 820);
    await t.sleep(700);
    await t.page.screenshot({ path: path.join(SHOTS, `${name}-${scheme}.png`) });
    const area = clip ?? (await zoomArea(t));
    // The viewport left as it is (a clip beyond it resizes the window, which closes a card of the page).
    if (area) await t.page.screenshot({ path: path.join(SHOTS, `${name}-zoom-${scheme}.png`), clip: area, captureBeyondViewport: false });
  }
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  await t.sleep(300);
  if (ready) await ready();
  await t.sleep(150);
};
// The top bar's right end and what stands under it (a card of the page, its find bar): the right 520px of the window's top 360px.
const zoomArea = (t) => t.page.evaluate(() => ({ x: Math.max(0, innerWidth - 520), y: 0, width: Math.min(520, innerWidth), height: Math.min(360, innerHeight) }));
const write = async (file, data) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, data);
};
const docRow = (folder, name) => `.section[data-folder="${folder.id}"] .row.folder-doc[data-path="${name}"]`;

const TXT = "一篇普通的文字，读起来舒服。\n第二行写着别的事。\n".repeat(24);
const LOG = `${Array.from({ length: 40 }, (_, at) => `2026-12-16 09:${String(at).padStart(2, "0")}:00 INFO 第 ${at} 条：服务正常 port=8080`).join("\n")}\n`;
const JSONL = `${Array.from({ length: 30 }, (_, at) => JSON.stringify({ id: at + 1, city: ["上海", "北京", "广州"][at % 3], amount: (at * 37) % 500 })).join("\n")}\n`;
const CSV = `订单,城市,金额\n${Array.from({ length: 30 }, (_, at) => `${at + 1},${["上海", "北京", "广州"][at % 3]},${(at * 37) % 500}`).join("\n")}\n`;

// Folder `name` of these files registered and the workbench opened on it.
async function popFolder(t, { openHome, workbenchPost }, name, files) {
  const root = path.join(t.root, name);
  for (const [relative, data] of Object.entries(files)) await write(path.join(root, relative), data);
  const folder = { root, id: null, state: null };
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  await openHome(t);
  t.check((await addByCommand(t, workbenchPost, folder)).status === 200, "the folder registered");
  await openHome(t);
  await t.page.waitForSelector(docRow(folder, Object.keys(files)[0]), { timeout: 10000 });
  return folder;
}
// The frame of folder `folder`'s page of `name` (its title) once `ready` finds something in it; null when none comes in `timeout`.
async function pageFrame(t, waitFor, folder, name, ready, timeout = 20000) {
  let found = null;
  await waitFor(t, async () => {
    found = null;
    for (const each of t.page.frames()) {
      if (!each.url().includes(`/~${folder.id}/generated/`) || each.isDetached()) continue;
      // A frame let go between the two (the page made again): puppeteer throws at once rather than rejecting.
      try {
        const element = await each.frameElement().catch(() => null);
        if (!element || !(await element.evaluate((node) => !node.hasAttribute("data-pending")).catch(() => false))) continue;
        if (await each.evaluate((name, ready) => document.title === name && document.documentElement.hasAttribute("data-doc-ready") && Boolean(document.querySelector(ready)), name, ready).catch(() => false)) found = each;
      } catch {
        continue;
      }
    }
    return Boolean(found);
  }, timeout);
  return found;
}
const openFile = async (t, waitFor, folder, name, ready = "[data-tv-editor] .cm-content") => {
  await t.page.evaluate((selector) => document.querySelector(selector).click(), docRow(folder, name));
  return pageFrame(t, waitFor, folder, name, ready);
};
// A tool of the top bar pressed with the pointer (as the reader does: the page keeps the focus, the button takes none).
const toolSelector = (id) => `.topbar .tb-data-tool[data-tool="${id}"]`;
const pressTool = async (t, id) => {
  await t.page.click(toolSelector(id));
  await t.sleep(250);
};
const cardShown = (frame) => frame.evaluate(() => {
  const card = document.querySelector(".ge-pop");
  return Boolean(card?.isConnected && card.getBoundingClientRect().width > 0);
}).catch(() => false);
// The 显示 card's 字体大小 row: its words, the number, its two buttons (their names, off or not), the titles of the card.
const sizeRowOf = (frame) => frame.evaluate(() => {
  const row = document.querySelector(".ge-pop .tv-size-row");
  const button = (step) => {
    const node = row?.querySelector(`[data-text-step="${step}"]`);
    return node ? { label: node.getAttribute("aria-label"), off: node.disabled, box: node.getBoundingClientRect().toJSON() } : null;
  };
  return {
    titles: [...document.querySelectorAll(".ge-pop .ge-pop-title")].map((node) => node.textContent),
    words: row?.querySelector(".tv-size-words")?.textContent ?? null,
    number: row?.querySelector("[data-text-size-number]")?.textContent ?? null,
    order: row ? [...row.querySelectorAll("[data-text-step], [data-text-size-number]")].map((node) => node.dataset.textStep ?? "number") : [],
    plus: button("up"),
    minus: button("down"),
    card: document.querySelector(".ge-pop")?.getBoundingClientRect().toJSON() ?? null,
    row: row?.getBoundingClientRect().toJSON() ?? null,
  };
});
const pressStep = (frame, step) => frame.evaluate((step) => {
  const button = document.querySelector(`.ge-pop .tv-size-row [data-text-step="${step}"]`);
  button?.click();
  return Boolean(button);
}, step);
// How the text reads now: the editor's font size and line height, its numbers' size.
const lookOf = (frame) => frame.evaluate(() => {
  const content = document.querySelector(".cm-content");
  const line = document.querySelector(".cm-line");
  return {
    size: document.querySelector(".tv")?.dataset.size ?? "",
    font: document.querySelector(".tv")?.dataset.font ?? "",
    px: content ? getComputedStyle(content).fontSize : "",
    line: line ? getComputedStyle(line).lineHeight : "",
    numbers: getComputedStyle(document.querySelector(".cm-gutters") ?? document.body).fontSize,
  };
});
// A tool's colors as drawn: the button's color (its icon strokes in currentColor) and its icon's stroke, and whether it says it is on.
const toolLook = (t, id) => t.page.evaluate((selector) => {
  const button = document.querySelector(selector);
  if (!button) return null;
  const path = button.querySelector("svg path, svg circle");
  return { color: getComputedStyle(button).color, stroke: path ? getComputedStyle(path).stroke : "", on: button.classList.contains("on"), pressed: button.getAttribute("aria-pressed") };
}, toolSelector(id));
// The workbench's blue for a tool that is on (topbar.css `.tb-right .icon-btn.tb-data-tool.on`: --blueTex) and the icons' grey (--icoPri), as computed.
const tokens = (t) => t.page.evaluate(() => {
  const probe = document.createElement("span");
  document.body.append(probe);
  probe.style.color = "var(--blueTex)";
  const blue = getComputedStyle(probe).color;
  probe.style.color = "var(--icoPri)";
  const grey = getComputedStyle(probe).color;
  probe.remove();
  return { blue, grey };
});

export async function topbarTextSize(t, { openHome, waitFor, workbenchPost }) {
  const folder = await popFolder(t, { openHome, workbenchPost }, "pop-size", { "说明.txt": TXT, "运行.log": LOG });
  const before = { txt: await fs.readFile(path.join(folder.root, "说明.txt"), "utf8"), log: await fs.readFile(path.join(folder.root, "运行.log"), "utf8") };
  const txt = await openFile(t, waitFor, folder, "说明.txt");
  t.check(Boolean(txt), "the .txt's page shows");
  if (!txt) return;
  const first = await lookOf(txt);
  t.check(first.font === "sans" && first.px === "15.5px" && first.line === "27px", "a .txt at its default: 15.5px on 27px lines", JSON.stringify(first));

  // ---------- 显示: 字体大小 one row, ＋ its number − ----------
  await pressTool(t, "view");
  t.check(await waitFor(t, () => cardShown(txt), 6000), "显示 opens its card");
  const row = await sizeRowOf(txt);
  t.check(!row.titles.includes("字体大小"), "no 字体大小 title over the row", JSON.stringify(row.titles));
  t.check(row.words === "字体大小" && row.number === "15.5", "one row: 字体大小 and the number 15.5", JSON.stringify(row));
  t.check(JSON.stringify(row.order) === JSON.stringify(["up", "number", "down"]), "＋, the number, − in that order", JSON.stringify(row.order));
  t.check(row.plus?.label === "增大字号" && row.minus?.label === "减小字号" && !row.plus.off && !row.minus.off, "the two buttons named, both on", JSON.stringify(row));
  t.check(row.row && row.card && row.row.right <= row.card.right - 3 && row.row.left >= row.card.left + 3 && row.plus.box.right <= row.card.right - 3, "the row inside the card", JSON.stringify(row));
  // Lined up with the card's rows: its words where 字体's are, −'s line ending where 字体's › does.
  const ends = await txt.evaluate(() => {
    const font = [...document.querySelectorAll(".ge-pop .ge-pop-row")].find((row) => row.querySelector(".ge-pop-arrow"));
    const box = (node) => node?.getBoundingClientRect() ?? null;
    return { words: box(document.querySelector(".ge-pop .tv-size-row .tv-size-words"))?.left, label: box(font?.querySelector(".ge-pop-label"))?.left, minus: box(document.querySelector(".ge-pop .tv-size-row [data-text-step='down'] svg path"))?.right, arrow: box(font?.querySelector(".ge-pop-arrow svg path"))?.right };
  });
  t.check(Math.abs(ends.words - ends.label) <= 1 && Math.abs(ends.minus - ends.arrow) <= 1, "its words where 字体's are, −'s line ending where 字体's › does", JSON.stringify(ends));
  const sizeCard = async () => { if (!(await cardShown(txt))) await pressTool(t, "view"); };
  await shot(t, "text-size-card", { ready: sizeCard });
  await txt.evaluate(() => { window.__sizeMark = "kept"; });
  t.check(await pressStep(txt, "up"), "＋ pressed");
  t.check(await waitFor(t, async () => (await lookOf(txt)).px === "16.5px", 4000), "＋: 16.5px at once", JSON.stringify(await lookOf(txt)));
  t.check((await sizeRowOf(txt)).number === "16.5" && await cardShown(txt), "the number 16.5, the card still open", JSON.stringify(await sizeRowOf(txt)));
  t.check(await pressStep(txt, "down") && await pressStep(txt, "down"), "− pressed twice");
  t.check(await waitFor(t, async () => (await lookOf(txt)).px === "14.5px", 4000), "−, −: 14.5px", JSON.stringify(await lookOf(txt)));
  t.check((await lookOf(txt)).line === "25px" && (await sizeRowOf(txt)).number === "14.5", "on 25px lines, the number 14.5", JSON.stringify(await lookOf(txt)));
  t.check(await txt.evaluate(() => window.__sizeMark === "kept"), "the page was not made again");
  // The keys: the card's grid of two (→ moves from ＋ to −, Enter presses it).
  await txt.evaluate(() => document.querySelector(".ge-pop .tv-size-row [data-text-step='up']").dispatchEvent(new PointerEvent("pointermove", { bubbles: true })));
  await t.page.keyboard.press("ArrowRight");
  await t.page.keyboard.press("Enter");
  t.check(await waitFor(t, async () => (await lookOf(txt)).px === "13.5px", 4000), "→ then Enter: − once more, 13.5px", JSON.stringify(await lookOf(txt)));
  // To the least: − off there.
  for (let at = 0; at < 6; at++) await pressStep(txt, "down");
  const least = await sizeRowOf(txt);
  t.check(least.number === "12.5" && least.minus?.off && !least.plus?.off, "the least, 12.5: − off, ＋ on", JSON.stringify(least));
  await shot(t, "text-size-least", { ready: sizeCard });
  // ＋ under the pointer (the card row's grey), and − highlighted by the keys.
  const hoverPlus = async () => {
    await sizeCard();
    const box = await (await txt.frameElement()).boundingBox();
    const at = await txt.evaluate(() => document.querySelector(".ge-pop .tv-size-row [data-text-step='up']")?.getBoundingClientRect().toJSON() ?? null);
    if (box && at) await t.page.mouse.move(box.x + at.x + at.width / 2, box.y + at.y + at.height / 2);
  };
  await shot(t, "text-size-hover", { ready: hoverPlus, still: true });
  await pressStep(txt, "up");
  await pressStep(txt, "up");
  const keysOnMinus = async () => {
    await sizeCard();
    await t.page.mouse.move(5, 300);
    await txt.evaluate(() => document.querySelector(".ge-pop .tv-size-row [data-text-step='up']").dispatchEvent(new PointerEvent("pointermove", { bubbles: true })));
    await t.page.mouse.move(5, 320);
    await t.page.keyboard.press("ArrowRight");
  };
  await shot(t, "text-size-keys", { ready: keysOnMinus, still: true });
  // The pointer left on ＋ and → to −: − alone grey (one highlight, the pointer's and the keys' the same, as the card's other rows;
  // the visual check of 2026-12-16 saw both grey).
  const pointerThenKeys = async () => {
    await hoverPlus();
    await t.sleep(150);
    await t.page.keyboard.press("ArrowRight");
    await t.sleep(150);
  };
  await pointerThenKeys();
  const greys = await txt.evaluate(() => [...document.querySelectorAll(".ge-pop .tv-size-row .tv-step")].map((node) => ({ step: node.dataset.textStep, fill: getComputedStyle(node).backgroundColor })));
  const filled = greys.filter((each) => !/^rgba\(0, 0, 0, 0\)$|^transparent$/.test(each.fill)).map((each) => each.step);
  t.check(filled.length === 1 && filled[0] === "down", "the pointer on ＋, → to −: − alone grey", JSON.stringify(greys));
  await shot(t, "text-size-pointer-keys", { ready: pointerThenKeys, still: true });
  for (let at = 0; at < 2; at++) await pressStep(txt, "down");
  for (let at = 0; at < 4; at++) await pressStep(txt, "up");
  t.check(await waitFor(t, async () => (await sizeRowOf(txt)).number === "16.5", 4000), "＋ four times: 16.5", JSON.stringify(await sizeRowOf(txt)));
  await shot(t, "text-size-larger", { ready: sizeCard });

  // ---------- a second press of 显示 closes it, a third opens it again ----------
  await pressTool(t, "view");
  t.check(await waitFor(t, async () => !(await cardShown(txt)), 3000), "a second press of 显示 closes its card");
  await pressTool(t, "view");
  t.check(await waitFor(t, () => cardShown(txt), 3000) && (await sizeRowOf(txt)).number === "16.5", "a third opens it again, at 16.5");
  await pressTool(t, "view");
  t.check(await waitFor(t, async () => !(await cardShown(txt)), 3000), "and a fourth closes it");

  // ---------- kept for the file (Gallery's data folder, never the file) ----------
  await t.sleep(600);
  await t.page.reload({ waitUntil: "load" });
  await t.page.waitForSelector(docRow(folder, "说明.txt"), { timeout: 15000 });
  const again = await pageFrame(t, waitFor, folder, "说明.txt", "[data-tv-editor] .cm-content");
  t.check(Boolean(again) && await waitFor(t, async () => (await lookOf(again)).px === "16.5px", 6000), "made again: 16.5px, kept for the file", again ? JSON.stringify(await lookOf(again)) : "no page");

  // ---------- a .log in the code's monospace: 13, its steps ----------
  const log = await openFile(t, waitFor, folder, "运行.log");
  t.check(Boolean(log), "the .log's page shows");
  if (log) {
    const mono = await lookOf(log);
    t.check(mono.font === "mono" && mono.px === "13px" && mono.line === "20px" && mono.numbers === "12px", "a .log at its default: 13px on 20px, numbers 12px", JSON.stringify(mono));
    await pressTool(t, "view");
    t.check(await waitFor(t, () => cardShown(log), 6000) && (await sizeRowOf(log)).number === "13", "its 显示 says 13");
    await pressStep(log, "up");
    await pressStep(log, "up");
    t.check(await waitFor(t, async () => (await lookOf(log)).px === "15px", 4000), "＋ twice: 15px", JSON.stringify(await lookOf(log)));
    const larger = await lookOf(log);
    t.check(larger.line === "22px" && larger.numbers === "13px" && (await sizeRowOf(log)).number === "15", "on 22px lines (大号 of before), numbers 13px, the number 15", JSON.stringify(larger));
    const logCard = async () => { if (!(await cardShown(log))) await pressTool(t, "view"); };
    await shot(t, "log-size-card", { ready: logCard });
    for (let at = 0; at < 16; at++) await pressStep(log, "up");
    const most = await sizeRowOf(log);
    t.check(most.number === "28" && most.plus?.off && !most.minus?.off && (await lookOf(log)).px === "28px", "the most, 28: ＋ off, − on", JSON.stringify(most));
    await shot(t, "log-size-most", { ready: logCard });
    await pressTool(t, "view");
  }
  t.check(await fs.readFile(path.join(folder.root, "说明.txt"), "utf8") === before.txt && await fs.readFile(path.join(folder.root, "运行.log"), "utf8") === before.log, "the files untouched");
}

export async function topbarFindLit(t, { openHome, waitFor, workbenchPost }) {
  const folder = await popFolder(t, { openHome, workbenchPost }, "pop-find", { "说明.txt": TXT, "订单.jsonl": JSONL });
  const { blue, grey } = await tokens(t);
  t.check(blue !== grey, "the top bar's blue and grey apart", JSON.stringify({ blue, grey }));
  const txt = await openFile(t, waitFor, folder, "说明.txt");
  t.check(Boolean(txt), "the .txt's page shows");
  if (!txt) return;
  const barShown = () => txt.evaluate(() => Boolean(document.querySelector(".cm-search")));
  const rest = await toolLook(t, "search");
  t.check(rest && !rest.on && rest.color === grey, "查找 at rest: the icons' grey", JSON.stringify({ rest, grey }));
  await pressTool(t, "search");
  t.check(await waitFor(t, barShown, 4000), "查找 opens the find bar");
  t.check(await waitFor(t, async () => (await toolLook(t, "search"))?.color === blue, 4000), "查找 blue while the bar is open", JSON.stringify({ now: await toolLook(t, "search"), blue }));
  const lit = await toolLook(t, "search");
  t.check(lit.on && lit.pressed === "true" && lit.stroke === blue, "its icon's lines blue, aria-pressed", JSON.stringify(lit));
  await shot(t, "text-find-open", { ready: async () => { if (!(await barShown())) await pressTool(t, "search"); } });
  await pressTool(t, "search");
  t.check(await waitFor(t, async () => !(await barShown()), 4000), "a second press closes the bar");
  t.check(await waitFor(t, async () => (await toolLook(t, "search"))?.color === grey, 4000), "查找 grey again", JSON.stringify(await toolLook(t, "search")));
  // Esc in the bar closes it too: the button follows.
  await pressTool(t, "search");
  await waitFor(t, barShown, 4000);
  await txt.evaluate(() => document.querySelector(".cm-search input")?.focus());
  await t.page.keyboard.press("Escape");
  t.check(await waitFor(t, async () => !(await barShown()) && (await toolLook(t, "search"))?.color === grey, 4000), "Esc closes it: grey again", JSON.stringify(await toolLook(t, "search")));

  // ---------- a JSONL's 搜索 ----------
  await t.page.evaluate((selector) => document.querySelector(selector).click(), docRow(folder, "订单.jsonl"));
  const data = await pageFrame(t, waitFor, folder, "订单.jsonl", ".dv-row:not(.wait), .dv-rec");
  t.check(Boolean(data), "the JSONL's page shows");
  if (!data) return;
  const searchField = () => t.page.evaluate(() => Boolean(document.querySelector(".topbar .tb-find input")));
  t.check((await toolLook(t, "search"))?.color === grey, "搜索 at rest grey", JSON.stringify(await toolLook(t, "search")));
  await pressTool(t, "search");
  t.check(await waitFor(t, searchField, 4000), "搜索 opens its field in the bar");
  t.check(await waitFor(t, async () => (await toolLook(t, "search"))?.color === blue, 4000), "搜索 blue while its field is open", JSON.stringify(await toolLook(t, "search")));
  await shot(t, "jsonl-search-open", { ready: async () => { if (!(await searchField())) await pressTool(t, "search"); } });
  await pressTool(t, "search");
  t.check(await waitFor(t, async () => !(await searchField()), 4000), "a second press with nothing typed closes it");
  t.check(await waitFor(t, async () => (await toolLook(t, "search"))?.color === grey, 4000), "nothing typed: grey again", JSON.stringify(await toolLook(t, "search")));
  await pressTool(t, "search");
  await waitFor(t, searchField, 4000);
  await t.page.keyboard.type("上海");
  await t.page.keyboard.press("Enter");
  t.check(await waitFor(t, async () => (await searchField()) && (await toolLook(t, "search"))?.color === blue && (await data.evaluate(() => document.hasFocus())), 6000), "Enter goes to the table, the field and its words kept: blue", JSON.stringify(await toolLook(t, "search")));
}

// A second press of the button that opened something closes it, at six places of the workbench and its pages.
export async function popSecondPress(t, { openHome, waitFor, workbenchPost }) {
  const folder = await popFolder(t, { openHome, workbenchPost }, "pop-press", { "说明.txt": TXT, "订单.csv": CSV });
  const popover = () => t.page.evaluate(() => Boolean(document.querySelector("body > .menu")?.getBoundingClientRect().width));
  // A button of the workbench pressed twice with the pointer: open after the first, closed after the second.
  const twice = async (selector, label) => {
    const box = await t.page.evaluate((selector) => document.querySelector(selector)?.getBoundingClientRect().toJSON() ?? null, selector);
    t.check(Boolean(box), `${label}: its button`, selector);
    if (!box) return;
    await t.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await t.page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    t.check(await waitFor(t, popover, 3000), `${label}: the first press opens it`);
    await t.page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    t.check(await waitFor(t, async () => !(await popover()), 3000), `${label}: the second press closes it`);
    await t.sleep(200);
  };
  await twice(".topbar .tb-right > button[aria-label='操作']", "the top bar's ⋯");
  if (SHOTS) {
    // The top bar's ⋯ open, to set beside 显示 open (text-size-card): the same grey.
    const more = async () => { if (!(await popover())) await t.page.evaluate(() => document.querySelector(".topbar .tb-right > button[aria-label='操作']").click()); };
    await more();
    await shot(t, "topbar-more-open", { ready: more });
    await t.page.keyboard.press("Escape");
    await t.sleep(200);
  }
  await twice(".sb-new", "the sidebar's ＋");
  await t.page.click(".sb-foot .ws-btn");
  await t.page.waitForSelector('.settings-shell[aria-modal="true"]', { visible: true });
  t.check(!await popover(), "settings is a modal window");
  await t.page.mouse.click(2, 2);
  t.check(await waitFor(t, () => t.page.evaluate(() => !document.querySelector(".settings-shell")), 3000), "an outside press closes settings");
  await t.page.hover(`.section[data-folder="${folder.id}"] .sec-head`);
  await twice(`.section[data-folder="${folder.id}"] .sec-head .sec-actions button[aria-haspopup="menu"]`, "a column's ⋯");


  // A .txt's 显示 (its card in the page).
  const txt = await openFile(t, waitFor, folder, "说明.txt");
  t.check(Boolean(txt), "the .txt's page shows");
  if (txt) {
    await pressTool(t, "view");
    t.check(await waitFor(t, () => cardShown(txt), 4000), "显示: the first press opens its card");
    await pressTool(t, "view");
    t.check(await waitFor(t, async () => !(await cardShown(txt)), 3000), "显示: the second press closes it");
  }
  // A CSV's 筛选 (its table's column picker in the page).
  await t.page.evaluate((selector) => document.querySelector(selector).click(), docRow(folder, "订单.csv"));
  const csv = await pageFrame(t, waitFor, folder, "订单.csv", ".dv-row:not(.wait)");
  t.check(Boolean(csv), "the CSV's page shows");
  if (csv) {
    await t.page.waitForSelector(toolSelector("filter"), { timeout: 5000 }).catch(() => {});
    await pressTool(t, "filter");
    t.check(await waitFor(t, () => cardShown(csv), 4000), "筛选: the first press opens its menu");
    const open = await t.page.evaluate((selector) => { const node = document.querySelector(selector); return { open: node?.classList.contains("menu-open"), expanded: node?.getAttribute("aria-expanded"), tip: node?.getAttribute("data-tip") }; }, toolSelector("filter"));
    t.check(open.open && open.expanded === "true" && open.tip === null, "筛选 open: its button grey (menu-open), aria-expanded, no tooltip", JSON.stringify(open));
    await shot(t, "csv-filter-open", { ready: async () => { if (!(await cardShown(csv))) await pressTool(t, "filter"); } });
    await pressTool(t, "filter");
    t.check(await waitFor(t, async () => !(await cardShown(csv)), 3000), "筛选: the second press closes it");
    t.check(await waitFor(t, () => t.page.evaluate((selector) => !document.querySelector(selector)?.classList.contains("menu-open") && !document.querySelector(selector)?.hasAttribute("aria-expanded"), toolSelector("filter")), 3000), "and its button back as it was");
    // The table's core in it (src/shared/grid): a column's kind icon (更改类型) and the header's ＋ past the last column (新建一列),
    // each pressed twice with the pointer: no card after the second, none made anew by it (the visual check of 2026-12-16 counted one
    // closed and opened again).
    if (SHOTS) await fs.mkdir(SHOTS, { recursive: true });
    await csv.evaluate(() => {
      window.__added = 0;
      new MutationObserver((records) => {
        for (const record of records) for (const node of record.addedNodes) if (node instanceof Element && node.matches(".popover")) window.__added++;
      }).observe(document.body, { childList: true, subtree: true });
    });
    const cards = () => csv.evaluate(() => ({ shown: [...document.querySelectorAll(".popover")].filter((node) => node.isConnected && node.getBoundingClientRect().width > 0).length, added: window.__added })).catch(() => ({ shown: -1, added: -1 }));
    // A selector of the CSV's page, its middle in the window's coordinates (the frame's place added).
    const inFrame = async (selector) => {
      const frame = await (await csv.frameElement()).boundingBox();
      const box = await csv.evaluate((selector) => document.querySelector(selector)?.getBoundingClientRect().toJSON() ?? null, selector);
      return box && frame ? { x: frame.x + box.x + box.width / 2, y: frame.y + box.y + box.height / 2 } : null;
    };
    const twiceIn = async (selector, label) => {
      const at = await inFrame(selector);
      t.check(Boolean(at), `${label}: its button`, selector);
      if (!at) return;
      await t.page.mouse.move(at.x, at.y, { steps: 3 });
      await t.sleep(150);
      const before = await cards();
      await t.page.mouse.click(at.x, at.y);
      await t.sleep(450);
      const first = await cards();
      t.check(first.shown === 1 && first.added === before.added + 1, `${label}: the first press opens its card`, JSON.stringify({ before, first }));
      await t.page.mouse.click(at.x, at.y);
      await t.sleep(500);
      const second = await cards();
      t.check(second.shown === 0 && second.added === first.added, `${label}: the second press closes it, none opened anew`, JSON.stringify({ first, second }));
      await t.page.mouse.move(at.x, at.y + 120, { steps: 2 });
      await t.sleep(200);
    };
    const amount = await csv.evaluate(() => {
      const th = [...document.querySelectorAll(".dv-head-row > .dv-th")].find((each) => each.querySelector(".th-name")?.textContent === "金额");
      return th ? `.dv-head-row > .dv-th[data-col="${th.dataset.col}"] .th-type` : null;
    });
    t.check(Boolean(amount), "the CSV's column 金额");
    if (amount) await twiceIn(amount, "the CSV's kind icon of 金额 (更改类型)");
    if (SHOTS) {
      const at = amount && (await inFrame(amount));
      if (at) {
        await t.page.mouse.click(at.x, at.y);
        await t.sleep(500);
        await t.page.mouse.click(at.x, at.y);
        await t.sleep(600);
        await t.page.screenshot({ path: path.join(SHOTS, "csv-kind-second-press-light.png") });
        await t.page.screenshot({ path: path.join(SHOTS, "csv-kind-second-press-zoom-light.png"), clip: { x: Math.min(Math.max(0, at.x - 360), 640), y: Math.min(Math.max(0, at.y - 60), 480), width: 640, height: 420 }, captureBeyondViewport: false });
      }
    }
    await twiceIn(".dv-head-row > .dv-th-add", "the CSV's ＋ past the last column (新建一列)");
    if (SHOTS) {
      const at = await inFrame(".dv-head-row > .dv-th-add");
      if (at) {
        await t.page.mouse.click(at.x, at.y);
        await t.sleep(500);
        await t.page.mouse.click(at.x, at.y);
        await t.sleep(600);
        await t.page.screenshot({ path: path.join(SHOTS, "csv-add-second-press-light.png") });
        await t.page.screenshot({ path: path.join(SHOTS, "csv-add-second-press-zoom-light.png"), clip: { x: Math.min(Math.max(0, at.x - 400), 640), y: Math.min(Math.max(0, at.y - 60), 480), width: 640, height: 420 }, captureBeyondViewport: false });
      }
    }
  }
}

// A document whose page has a paragraph, a table, an empty picture and a database (no filter, no sort), each with what opens.
const PAGE_BODY = `
    <header class="doc-header"><h1 class="doc-title">再按一下</h1></header>
    <p>第一段写着一些字，用来选中。</p>
    <div class="doc-table-wrap"><table class="doc-table"><thead><tr><th>项目</th><th>数量</th></tr></thead><tbody><tr><td>甲</td><td>3</td></tr><tr><td>乙</td><td>5</td></tr></tbody></table></div>
    <figure class="doc-image"></figure>
    <div class="doc-database" data-block-id="popdbase">
      <script type="application/json">
      { "columns": [{ "id": "title", "name": "任务", "type": "title", "width": 220 }, { "id": "est", "name": "估时", "type": "number" }],
        "views": [{ "id": "v1", "name": "全部任务", "layout": "table" }] }
      </script>
      <table>
        <thead><tr><th data-column="title">任务</th><th data-column="est">估时</th></tr></thead>
        <tbody><tr><td>写说明</td><td>2</td></tr><tr><td>拍图</td><td>1</td></tr></tbody>
      </table>
    </div>
    <p>结尾一段。</p>
  `;

export async function popSecondPressPage(t) {
  await t.agentEdit((text) => text.replace(/<main([^>]*)>[\s\S]*<\/main>/, (_, more) => `<main${more}>${PAGE_BODY}</main>`));
  await t.open();
  const { page } = t;
  if (SHOTS) {
    await fs.mkdir(SHOTS, { recursive: true });
    await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  }
  // The window as it is now (light), and its part around the database at full size (<name>-zoom-light.png).
  const pageShot = async (name) => {
    await page.screenshot({ path: path.join(SHOTS, `${name}-light.png`) });
    const area = await page.evaluate(() => {
      const box = document.querySelector(".doc-database-app")?.getBoundingClientRect();
      if (!box) return null;
      const x = Math.max(0, box.left - 20);
      const y = Math.max(0, box.top - 20);
      return { x, y, width: Math.min(box.width + 80, innerWidth - x), height: Math.min(innerHeight - y, 520) };
    });
    if (area) await page.screenshot({ path: path.join(SHOTS, `${name}-zoom-light.png`), clip: area, captureBeyondViewport: false });
  };
  await page.waitForFunction(() => document.querySelector(".doc-database-app .db-head") && document.documentElement.hasAttribute("data-ge-editing"), { polling: 50, timeout: 15000 });
  const before = await t.read();
  const centerOf = (selector) => page.evaluate((selector) => {
    const node = document.querySelector(selector);
    if (!node) return null;
    const rect = node.getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  }, selector);
  const into = (selector) => page.evaluate((selector) => document.querySelector(selector)?.scrollIntoView({ block: "center" }), selector);
  const shown = (selector) => page.evaluate((selector) => [...document.querySelectorAll(selector)].some((node) => !node.hidden && node.isConnected && node.getBoundingClientRect().width > 0 && getComputedStyle(node).visibility !== "hidden"), selector);
  const waitShown = async (selector, on, ms = 3000) => {
    const until = Date.now() + ms;
    while (Date.now() < until) {
      if ((await shown(selector)) === on) return true;
      await t.sleep(60);
    }
    return false;
  };
  // What the page puts in (a card opened anew counted: one closed and opened again by the same press shows as closed for a moment).
  await page.evaluate(() => {
    window.__added = [];
    new MutationObserver((records) => {
      for (const record of records) for (const node of record.addedNodes) if (node instanceof Element) window.__added.push(node);
    }).observe(document.body, { childList: true, subtree: true });
  });
  const mark = () => page.evaluate(() => window.__added.length);
  const addedSince = (from, selector) => page.evaluate((from, selector) => window.__added.slice(from).filter((node) => node.matches(selector) || node.querySelector(selector)).length, from, selector);
  // Whether the card `opened` stands clear of `opener` (no part of the one over the other).
  const clearOf = (opener, opened) => page.evaluate((opener, opened) => {
    const a = document.querySelector(opener)?.getBoundingClientRect();
    const card = [...document.querySelectorAll(opened)].find((node) => node.getBoundingClientRect().width > 0)?.getBoundingClientRect();
    if (!a || !card) return { clear: false };
    const clear = card.bottom <= a.top || card.top >= a.bottom || card.right <= a.left || card.left >= a.right;
    return { clear, anchor: a.toJSON(), card: card.toJSON(), scrolls: [...document.querySelectorAll(opened)].some((node) => node.scrollHeight > node.clientHeight + 1) };
  }, opener, opened);
  // `opener` pressed twice with the pointer (the pointer moved onto it first, `before` shows it): `opened` shows after the
  // first, not after the second; `fresh`, none of it put in by the second press either; `clear`, the card clear of its opener.
  const twice = async (label, opener, opened, { before: ready = null, fresh = false, clear = false } = {}) => {
    if (ready) await ready();
    const at = await centerOf(opener);
    t.check(Boolean(at), `${label}: what opens it`, opener);
    if (!at) return;
    await page.mouse.move(at.x, at.y, { steps: 3 });
    await t.sleep(80);
    await page.mouse.click(at.x, at.y);
    t.check(await waitShown(opened, true), `${label}: the first press opens it`);
    await t.sleep(450);
    if (clear) {
      const where = await clearOf(opener, opened);
      t.check(where.clear, `${label}: its card clear of what opened it`, JSON.stringify(where));
    }
    const from = await mark();
    // Where it stands now (the database's 搜索 moves left as its field opens beside it).
    const now = (await centerOf(opener)) ?? at;
    if (now.x !== at.x || now.y !== at.y) await page.mouse.move(now.x, now.y, { steps: 3 });
    await page.mouse.click(now.x, now.y);
    t.check(await waitShown(opened, false), `${label}: the second press closes it`);
    await t.sleep(250);
    if (fresh) {
      t.check(!(await shown(opened)), `${label}: still closed a moment after`);
      t.check((await addedSince(from, opened)) === 0, `${label}: the second press opened none anew`, String(await addedSince(from, opened)));
    }
  };
  // The pointer on a block's text (the handle beside it shows).
  const pointAt = async (selector) => {
    await into(selector);
    await t.sleep(150);
    const at = await centerOf(selector);
    if (at) await page.mouse.move(at.x, at.y, { steps: 4 });
    await t.sleep(350);
  };
  // Words of the first paragraph selected (the format bar over them).
  const selectWords = async () => {
    await into("main p");
    await page.evaluate(() => {
      const node = document.querySelector("main p");
      const text = node.firstChild;
      const range = document.createRange();
      range.setStart(text, 0);
      range.setEnd(text, 3);
      node.focus();
      const selection = getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
    });
    await page.waitForSelector(".ge-format:not([hidden])", { visible: true, timeout: 5000 });
    await t.sleep(250);
  };

  await twice("the block handle", ".ge-handle .ge-grip", ".ge-pop", { before: () => pointAt("main p") });
  await page.mouse.move(5, 5);
  await twice("the format bar's 更多", '.ge-format:not([hidden]) .ge-tool[data-tool="more"]', ".ge-format .ge-more", { before: selectWords });
  // Resting on it opened it: the click after keeps it, the next closes it.
  const more = await centerOf('.ge-format:not([hidden]) .ge-tool[data-tool="more"]');
  if (more) {
    await page.mouse.move(more.x, more.y - 40);
    await t.sleep(200);
    await page.mouse.move(more.x, more.y, { steps: 3 });
    await t.sleep(400);
    t.check(await shown(".ge-format .ge-more"), "更多: resting on it opens it");
    await page.mouse.click(more.x, more.y);
    await t.sleep(250);
    t.check(await shown(".ge-format .ge-more"), "the click right after keeps it open");
    await t.sleep(500);
    await page.mouse.click(more.x, more.y);
    t.check(await waitShown(".ge-format .ge-more", false), "the next click closes it");
  }
  await page.mouse.move(5, 5);
  await t.sleep(300);
  await twice("the format bar's 转换为", ".ge-format:not([hidden]) .ge-format-turn", ".ge-format .ge-format-sub", { before: selectWords });
  await t.press("Escape");
  await page.mouse.move(5, 5);
  await t.sleep(300);
  // (The column's grip at the table's top edge over it.)
  const atColumn = async () => {
    await into("main .doc-table");
    await t.sleep(150);
    const cell = await page.evaluate(() => { const r = document.querySelector("main .doc-table tbody td").getBoundingClientRect(); return { x: r.left + 10, y: r.top + 10, top: document.querySelector("main .doc-table").getBoundingClientRect().top + 3 }; });
    await page.mouse.move(cell.x, cell.y, { steps: 2 });
    await page.mouse.move(cell.x, cell.top, { steps: 3 });
    await t.sleep(250);
  };
  await twice("a table's column grip", '.ge-tgrip[data-axis="column"]', ".ge-pop", { before: atColumn });
  await page.mouse.move(5, 5);
  await t.press("Escape");
  await t.sleep(300);
  await twice("an empty picture's placeholder", "main figure.doc-image > .ge-image-empty", ".nmedia-menu", { before: () => into("main figure.doc-image") });
  await page.mouse.move(5, 5);
  await t.sleep(300);
  // The database's own (its tools show with the pointer over it).
  const overDatabase = async () => {
    await into(".doc-database-app");
    await t.sleep(150);
    const head = await centerOf(".doc-database-app .db-head");
    if (head) await page.mouse.move(head.x, head.y, { steps: 3 });
    await t.sleep(300);
  };
  await twice("the database's 筛选 (none yet)", ".doc-database-app .tool-filter", ".doc-database-app ~ .popover, body .popover", { before: overDatabase });
  await twice("its 排序 (none yet)", ".doc-database-app .tool-sort", "body .popover", { before: overDatabase });
  await twice("its 搜索 (nothing typed)", ".doc-database-app .tool-search", ".doc-database-app .search.open input", { before: overDatabase });
  // 搜索 blue while its field is open, words or none (as the top bar's 查找 and 搜索: the visual check of 2026-12-16), in the
  // database's blue (its sort's arrow's, --blue); its icon's grey closed.
  const searchLook = () => page.evaluate(() => {
    const button = document.querySelector(".doc-database-app .tool-search");
    const probe = document.createElement("span");
    probe.style.color = "var(--blue)";
    button.parentElement.append(probe);
    const blue = getComputedStyle(probe).color;
    probe.remove();
    return { accent: button.classList.contains("accent"), color: getComputedStyle(button).color, blue, open: Boolean(document.querySelector(".doc-database-app .search.open")) };
  });
  await overDatabase();
  const searchAt = await centerOf(".doc-database-app .tool-search");
  if (searchAt) {
    const rest = await searchLook();
    t.check(!rest.accent && rest.color !== rest.blue, "its 搜索 at rest: not blue", JSON.stringify(rest));
    await page.mouse.click(searchAt.x, searchAt.y);
    await t.sleep(400);
    const open = await searchLook();
    t.check(open.open && open.accent && open.color === open.blue, "its 搜索 open, nothing typed: blue", JSON.stringify(open));
    if (SHOTS) await pageShot("db-search-open-empty");
    const now = (await centerOf(".doc-database-app .tool-search")) ?? searchAt;
    await page.mouse.click(now.x, now.y);
    await t.sleep(400);
    const closed = await searchLook();
    t.check(!closed.open && !closed.accent && closed.color !== closed.blue, "closed again: not blue", JSON.stringify(closed));
  }
  // The table's core in it: a column's kind icon (更改类型) and the header's ＋ past the last column (新建属性).
  await twice("its column's kind icon (估时)", '.doc-database-app .th[data-head="est"] .th-type', "body .popover", { before: overDatabase, fresh: true });
  if (SHOTS) {
    await overDatabase();
    const at = await centerOf('.doc-database-app .th[data-head="est"] .th-type');
    if (at) {
      await page.mouse.click(at.x, at.y);
      await t.sleep(500);
      await page.mouse.click(at.x, at.y);
      await t.sleep(600);
      await pageShot("db-kind-second-press");
    }
  }
  await twice("its ＋ past the last column (新建属性)", ".doc-database-app .fill-add", "body .popover", { before: overDatabase, fresh: true });
  if (SHOTS) {
    await overDatabase();
    const at = await centerOf(".doc-database-app .fill-add");
    if (at) {
      await page.mouse.move(at.x, at.y, { steps: 3 });
      await page.mouse.click(at.x, at.y);
      await t.sleep(500);
      await page.mouse.click(at.x, at.y);
      await t.sleep(600);
      await pageShot("db-add-second-press");
    }
  }
  // 视图设置 (a card taller than the room under it and over it in a window 900 high): clear of its button, so the second press
  // reaches the button and closes it (the visual check of 2026-12-16: it stood over the button, the press selected its name).
  await twice("its 视图设置", ".doc-database-app .tool-settings", "body .popover.settings", { before: overDatabase, fresh: true, clear: true });
  if (SHOTS) {
    await overDatabase();
    const at = await centerOf(".doc-database-app .tool-settings");
    if (at) {
      await page.mouse.click(at.x, at.y);
      await t.sleep(500);
      await pageShot("db-settings-open");
      await page.mouse.click(at.x, at.y);
      await t.sleep(600);
      await pageShot("db-settings-second-press");
    }
  }
  await twice("its ＋ (添加视图)", ".doc-database-app .tab-add", "body .popover", { before: overDatabase });
  await twice("its view's tab", ".doc-database-app .tabs > .tab", "body .popover", { before: overDatabase });
  t.check((await t.read()) === before, "nothing written by opening and closing");
}
