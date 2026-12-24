import { showAlternate } from "../menu-alternate.mjs";
// The split view and the tab strip in a browser (the user's 2026-12-17, his feedback's items 45, 46 and 47: 网页版和桌面端核心能力对齐，
// 只在浏览器不可控的地方做减法; docs/workbench.md "Document tabs", "Opening a second tab", "Split view, the entries"). The real browser,
// never told it is the desktop app's window (no `window.galleryDesktop`): a folder of Markdown documents opened in the workbench.
// - webSplitEntries: the top bar's ··· has 在右侧打开源码, which puts the document view and its source side by side, both editing as in
//   the desktop app (split-live: the source writes with the focus, the document view follows; a press in the document view and words
//   typed at once there are written; no line over either page); a row's ··· has 在右侧打开 alone (the user's 2026-12-17, item 54),
//   none of the desktop app's 在新窗口中打开 or 在新标签页中打开; 在右侧打开 opens a second pane, Alt+click on a row a third document in the pane without the focus; the
//   tab's right click: 交换两侧, 关闭这一侧, 取消分屏, 关闭标签页, 关闭其他标签页, 复制路径 (no 在新标签页打开, a browser's tab: the visual check of
//   2026-12-17, the user's item 54 taking it out of a browser's menus); the divider's menu.
//   A CSV: the same ··· item puts its table and its raw lines side by side, the raw lines writing, the table following, no line over either.
// - webTabsStrip: one tab, no strip and the crumbs; split, two strips of one tab each; folded, the strip; 取消分屏 leaves two tabs and the strip in one pane; the search's
//   Ctrl+Enter opens a third tab of the window's own; × back to one: no strip, the top bar as before; the strip's tab as tall and as high
//   as the crumb it replaces at 1.25, 1.5 and 2 device pixels a pixel.
// - webTabsKeys: Ctrl+T, Ctrl+W, Ctrl+Tab, Ctrl+Shift+Tab, Ctrl+1, Ctrl+2 and Ctrl+P left to the browser (no keydown's default prevented,
//   in the workbench and in a page's frame, nothing changed in the window) while there are tabs and a split; Ctrl+Shift+\ is the
//   workbench's (the quick open for the side).
// - webTabsMouse (the user's 2026-12-17, items 54–56): in a browser, the sidebar's ways to a second tab are the desktop app's: Ctrl+click
//   and the middle button on a document's row, on a custom page's tab in the sidebar's head and on a result of the search open a tab of
//   the window's (its strip right there, 像 vscode.dev), no browser's tab; the middle button's press and its auxclick kept from the browser
//   (no scrolling by the pointer, no page of its own); the same file never twice. 在新标签页打开 is in no sidebar menu (a row's ···, its
//   right click, the 首页 tab's right click: 在右侧打开 alone, a group of its own), the top bar's ··· keeping it. A double click on a row
//   gives its file a tab of its own, the tab clicked in back on what it showed, the document area never showing that one again or nothing
//   meanwhile (each animation frame read), the page left kept (not loaded again) when the double click is quick; a slow one (200 ms between
//   the clicks) said as measured; one open in another tab only gone to; a row right-clicked and its menu closed by Esc (the focus back on
//   it as the keyboard's), then double-clicked, or another row opened by the middle button: no keyboard's focus left in the sidebar, one
//   row lit with no ring (the visual check of 2026-12-17); a double click renames nothing, F2 does; a custom page's tab double-clicked: a
//   tab of its own too.
// - webTabsKept: three tabs and a split, reloaded: the tabs, the split, its ratio and the focus back (the window's session storage);
//   words not yet written in the pane without the focus, reloaded: the browser asks (beforeunload), and they are written after it;
//   a tab with words kept nowhere closed by its ×: the workbench's own dialog, 取消 keeps the tab and the words, 仍然关闭 closes it.
// - webSplitShots: pictures alone (GALLERY_TEST_SHOTS=<folder>): one document, the row's menu, the top bar's ···, one file's two views,
//   two files side by side, the tab's menu, two tabs in one pane, a narrow window, the English tab menu, the 首页 tab's right click;
//   webTabsKept with it the split after a reload and the dialog on ×; light and dark, 2x. Where an
//   entry is not there (the main before 2026-12-17) the picture of what is there.
import fs from "node:fs/promises";
import path from "node:path";
import { sourceFolder } from "./source-view.mjs";
import { bySide, foldBars, clickTab, doc, fakeDesktop, keysIn, origin, paneFrame, panes, pressAtEnd, say, state } from "./split-view-nav.mjs";
import { faceFrame } from "./split-view-live.mjs";
import { pickLanguage } from "./menu-tidy.mjs";

// The folder `name` of `files` registered and its first file opened in the browser: { made, ids, entries, a, read }.
async function openedWeb(t, { openHome, waitFor, workbenchPost }, name, files, { width = 1400, height = 820, scale = 1 } = {}) {
  await t.page.setViewport({ width, height, deviceScaleFactor: scale });
  const made = await sourceFolder(t, { openHome, workbenchPost }, name, files);
  t.check(await t.page.evaluate(() => window.galleryDesktop === undefined), "a browser's window (no desktop app)");
  const names = Object.keys(files);
  const ids = {};
  const entries = {};
  for (const file of names) {
    await t.page.waitForSelector(rowOf(made, file), { timeout: 10000 });
    ids[file] = await made.idOf(file);
    entries[file] = await t.page.evaluate((selector) => document.querySelector(selector)?.dataset.id ?? null, rowOf(made, file));
  }
  await made.click(names[0]);
  if (!(await paneFrame(t, waitFor, "a", ids[names[0]]))) { t.check(false, `${names[0]} shown in pane a`); return null; }
  await t.sleep(1200); // the page may load itself again as it opens
  const a = await paneFrame(t, waitFor, "a", ids[names[0]]);
  return { made, ids, entries, a, read: (file) => fs.readFile(path.join(made.root, file), "utf8") };
}
const rowOf = (made, file) => `.section[data-folder="${made.folder.id}"] .row.folder-doc[data-path="${file}"]`;
// Where to press a row of the folder: on its name.
const rowAt = (t, made, file) => t.page.evaluate((selector) => {
  const node = document.querySelector(`${selector} .row-title`);
  if (!node) return null;
  node.scrollIntoView({ block: "nearest" });
  const box = node.getBoundingClientRect();
  return { x: box.left + Math.min(12, box.width / 2), y: box.top + box.height / 2 };
}, rowOf(made, file));
const tabAt = (t, slug) => t.page.evaluate((slug) => {
  const box = [...document.querySelectorAll(".topbar .doc-tab")].find((node) => node.dataset.key.replace(/\?view=(source|raw)$/, "") === slug && node.getClientRects().length)?.getBoundingClientRect();
  return box?.width ? { x: box.left + Math.min(28, box.width / 3), y: box.top + box.height / 2 } : null;
}, slug);
const menu = (t) => t.page.evaluate(() => [...document.querySelectorAll(".menu .menu-item")].map((node) => ({ label: node.querySelector(".mi-label")?.textContent ?? "", off: node.classList.contains("off") })));
const labels = async (t) => (await menu(t)).map((item) => item.label);
// The menu's rows and lines in order ("—" a line).
const menuShape = (t) => t.page.evaluate(() => [...document.querySelectorAll(".menu .menu-item, .menu .menu-sep")].map((node) => (node.classList.contains("menu-sep") ? "—" : node.querySelector(".mi-label")?.textContent ?? "")));
const pick = (t, label) => t.page.evaluate((label) => {
  const item = [...document.querySelectorAll(".menu .menu-item")].find((each) => each.querySelector(".mi-label")?.textContent === label);
  item?.click();
  return Boolean(item);
}, label);
const closeMenu = async (t, waitFor) => { await t.page.keyboard.press("Escape"); await waitFor(t, async () => (await menu(t)).length === 0, 3000); };
async function rightClick(t, waitFor, at) {
  if (!at) return false;
  await t.page.mouse.click(at.x, at.y, { button: "right" });
  const shown = await waitFor(t, async () => (await menu(t)).length > 0, 5000);
  await t.sleep(250);
  return shown;
}
// A row's ··· pressed (the pointer on the row first, so that the button shows).
async function rowMore(t, waitFor, made, file) {
  const at = await rowAt(t, made, file);
  if (!at) return false;
  await t.page.mouse.move(at.x + 30, at.y);
  await t.sleep(150);
  await t.page.evaluate((selector) => document.querySelector(`${selector} .row-act[aria-label="更多操作"], ${selector} .row-act[aria-label="More actions"]`)?.click(), rowOf(made, file));
  const shown = await waitFor(t, async () => (await menu(t)).length > 0, 5000);
  await t.sleep(250);
  return shown;
}
// The top bar's 更多 pressed.
async function topMore(t, waitFor) {
  await t.page.mouse.move(5, 600);
  await t.page.click('.tb-right [aria-label="操作"]').catch(() => {});
  const shown = await waitFor(t, async () => (await menu(t)).length > 0, 5000);
  await t.sleep(250);
  return shown;
}
// The frame shown in pane `pane` of document `id`, face `face` (?view=), once its source is ready.
async function sourceFrame(t, waitFor, pane, id, face = "source", timeout = 15000) {
  let found = null;
  await waitFor(t, async () => {
    found = null;
    const handle = await t.page.$(`.report-view[data-pane="${pane}"] > iframe.report-frame:not([data-pending])`);
    const src = handle ? await handle.evaluate((node) => node.getAttribute("src") ?? "") : "";
    if (!src.includes(`/generated/${id}.html`) || !src.endsWith(`?view=${face}`)) return false;
    const frame = await handle.contentFrame();
    const ready = frame ? await frame.evaluate(() => document.documentElement.hasAttribute("data-doc-ready") && Boolean(document.querySelector(".cm-content"))).catch(() => false) : false;
    if (ready) found = frame;
    return ready;
  }, timeout);
  return found;
}
// A file's two views side by side (split-live, docs/workbench.md "Split view, the writer follows the focus"): a text page's gate
// (`edit`, `read:split`) and a page's split role (`write`, `follow`).
const gateOf = (frame) => frame.evaluate(() => document.documentElement.dataset.editGate ?? null).catch(() => null);
const roleOf = (frame) => frame.evaluate(() => document.documentElement.dataset.splitRole ?? null).catch(() => null);
// What over the pages or in the top bar would say which side writes (none since split-live: the old line beside with 去另一栏 and
// 在这里编辑, the held page's line, the top bar's 只读).
async function sayWhich(t, frames) {
  const lines = [];
  for (const frame of frames) lines.push(...(await frame.evaluate(() => [...document.querySelectorAll("[data-tv-beside], [data-dv-held], [data-folder-banner='held']")].map((node) => node.textContent.trim())).catch(() => [])));
  const top = await t.page.evaluate(() => [...document.querySelectorAll(".topbar .tb-readonly")].map((node) => node.getAttribute("data-tip") ?? node.textContent));
  return [...lines, ...top];
}
// A real press at the end of the paragraph (the document view) or the source's line holding `words` in pane `pane`, the caret at its
// end (no key after it: what is typed at once goes to that pane).
async function pressEnd(t, pane, words) {
  const at = await t.page.evaluate((pane, words) => {
    const frame = document.querySelector(`.report-view[data-pane="${pane}"] > iframe.report-frame:not([data-pending])`);
    const node = [...(frame?.contentDocument?.querySelectorAll("main p, .cm-line") ?? [])].find((each) => each.textContent.includes(words));
    if (!frame || !node) return null;
    const range = frame.contentDocument.createRange();
    range.selectNodeContents(node);
    const last = [...range.getClientRects()].at(-1) ?? node.getBoundingClientRect();
    const outer = frame.getBoundingClientRect();
    return { x: outer.left + Math.min(last.right + 1, node.getBoundingClientRect().right - 1), y: outer.top + last.top + last.height / 2 };
  }, pane, words);
  if (!at) return false;
  await t.page.mouse.click(at.x, at.y);
  return true;
}
const strip = (t) => t.page.evaluate(() => ({
  tabs: [...document.querySelectorAll(".topbar .doc-tab")].filter(node => node.getClientRects().length).map((node) => ({ key: node.dataset.key, active: node.classList.contains("active"), aside: node.classList.contains("aside") })),
  tabbed: Boolean(document.querySelector(".topbar.tb-tabbed")),
  crumbs: Boolean(document.querySelector(".topbar .crumbs")),
  height: Math.round(document.querySelector(".topbar")?.getBoundingClientRect().height ?? 0),
}));
const chord = async (t, key, ...modifiers) => {
  for (const modifier of modifiers) await t.page.keyboard.down(modifier);
  await t.page.keyboard.press(key);
  for (const modifier of [...modifiers].reverse()) await t.page.keyboard.up(modifier);
};

async function shots(t, name) {
  const folder = process.env.GALLERY_TEST_SHOTS;
  if (!folder) return;
  await fs.mkdir(folder, { recursive: true });
  for (const scheme of ["light", "dark"]) {
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }, { name: "prefers-reduced-motion", value: "reduce" }]);
    await t.sleep(450);
    await t.page.screenshot({ path: path.join(folder, `${name}-${scheme}.png`), captureBeyondViewport: false });
  }
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
}

const FILES = {
  "甲.md": doc("甲", "甲的第一段，写在网页版里。", "甲的第二段。"),
  "乙.md": doc("乙", "乙的第一段。", "乙的第二段。"),
  "丙.md": doc("丙", "丙的第一段。"),
};

export async function webSplitEntries(t, helpers) {
  const { waitFor } = helpers;
  const f = await openedWeb(t, helpers, "web-entries", { ...FILES, "数.csv": "名字,年龄\n甲,30\n乙,40\n" });
  if (!f) return;
  const [甲, 乙, 丙] = ["甲.md", "乙.md", "丙.md"].map((file) => f.entries[file]);
  const originA = await origin(f.a);
  t.check((await strip(t)).tabs.length === 0, "one tab, one pane: no strip");

  // ---------- one file's two views: the top bar's ··· ----------
  t.check(await topMore(t, waitFor), "the top bar's ··· opens");
  let rows = await labels(t);
  t.check(rows.includes("切换为源码视图") && await showAlternate(t.page, "在右侧打开源码"), "the top bar's ···: 在右侧打开源码", say(rows));
  t.check(await pick(t, "在右侧打开源码"), "在右侧打开源码 pressed");
  const source = await sourceFrame(t, waitFor, "b", f.ids["甲.md"]);
  t.check(Boolean(source), "甲's source shown in the second pane");
  let now = await state(t);
  t.check(now.focus === "b" && now.other?.pane === "a" && now.other.slug === 甲 && now.current === 甲 && say(now.tabs) === say([甲]), "the source the focus pane, the document view the other, one tab", say(now));
  t.check(now.drawn.length === 2 && now.bars.length === 2 && now.bars.every(bar => !bar.plain && bar.tabs.length === 1 && bar.close), "two strips of the one tab, each with its × (one tab in both panes)", say(now.drawn));
  t.check((await origin(f.a)) === originA, "the document view's page not loaded again");
  const sides = await bySide(t);
  t.check(sides.length === 2 && sides[0].pane === "a" && sides[1].pane === "b" && sides.every((pane) => pane.visibility === "visible"), "the document view left, its source right", say(sides));
  if (source) {
    // both views edit, as in the desktop app (split-live): the source writes with the focus, the document view follows, nothing says so
    t.check(await waitFor(t, async () => (await gateOf(source)) === "edit" && (await roleOf(f.a)) === "follow", 6000), "the source writes (the focus there), the document view follows", say({ gate: await gateOf(source), role: await roleOf(f.a) }));
    const which = await sayWhich(t, [source, f.a]);
    t.check(which.length === 0, "nothing over either page or in the top bar says which side writes (no 去另一栏, 在这里编辑 or 只读)", say(which));
    // words typed in the source, then a press in the document view and words typed there at once: both written, the focus there
    t.check(await pressEnd(t, "b", "甲的第一段，写在网页版里。"), "the source's line 甲的第一段 pressed at its end");
    await t.page.keyboard.type("右");
    t.check(await pressEnd(t, "a", "甲的第二段。"), "the document view's 甲的第二段。 pressed at once");
    await t.page.keyboard.type("左");
    t.check(await waitFor(t, async () => { const text = await f.read("甲.md"); return text.includes("甲的第一段，写在网页版里。右") && text.includes("甲的第二段。左"); }, 10000), "both in the file, in their places", await f.read("甲.md"));
    const page = await paneFrame(t, waitFor, "a", f.ids["甲.md"]);
    t.check(Boolean(page) && await waitFor(t, async () => (await state(t)).focus === "a" && (await roleOf(page)) === "write" && (await gateOf(source)) === "read:split", 5000),
      "the press: the focus on the document view, which writes now, the source following", say({ focus: (await state(t)).focus, role: page && await roleOf(page), gate: await gateOf(source) }));
    t.check((await sayWhich(t, [source, ...(page ? [page] : [])])).length === 0, "still nothing said on either page");
  }
  // 取消分屏 from the tab's menu: one pane again
  const wide = await foldBars(t, waitFor);
  t.check(await rightClick(t, waitFor, await tabAt(t, 甲)), "the tab's menu opens");
  rows = await labels(t);
  t.check(rows.includes("取消分屏"), "the tab's menu: 取消分屏", say(rows));
  await pick(t, "取消分屏");
  t.check(await waitFor(t, async () => !(await state(t)).other, 5000), "取消分屏: one pane", say(await state(t)));
  t.check(await waitFor(t, async () => (await strip(t)).tabs.length === 0, 3000), "one tab, one pane: the strip gone");

  await wide();

  // ---------- a row's ···: 在右侧打开 alone (item 54) ----------
  t.check(await rowMore(t, waitFor, f.made, "甲.md"), "甲's ··· opens");
  let items = await menu(t);
  t.check(items.find((item) => item.label === "在右侧打开")?.off === true, "on the document that is shown, one pane: 在右侧打开 off", say(items));
  await closeMenu(t, waitFor);
  t.check(await rowMore(t, waitFor, f.made, "乙.md"), "乙's ··· opens");
  items = await menu(t);
  const elsewhere = items.map((item) => item.label).filter((label) => ["在右侧打开", "在左侧打开", "在新标签页打开", "在新标签页中打开", "在新窗口中打开"].includes(label));
  t.check(say(elsewhere) === say(["在右侧打开"]), "a row's ···: 在右侧打开 alone; not the desktop app's two, no browser's tab", say(items));
  const at = items.findIndex((item) => item.label === "在右侧打开");
  t.check(items[at]?.off === false, "…在右侧打开 on", say(items));
  t.check(await pick(t, "在右侧打开"), "在右侧打开 pressed");
  t.check(Boolean(await paneFrame(t, waitFor, "b", f.ids["乙.md"])), "乙 shown in the second pane");
  now = await state(t);
  t.check(now.focus === "b" && now.current === 乙 && now.other?.slug === 甲 && now.tabs.length === 2, "split: 乙 the focus pane, 甲 the other, two tabs", say(now));
  t.check((await origin(f.a)) === originA, "甲's page not loaded again");
  t.check(now.bars.length === 2 && now.bars.every(bar => !bar.plain && bar.tabs.length === 1 && bar.close) && now.drawn.length === 2, "one tab each, two strips of one tab with its ×", say(now));
  const back = await foldBars(t, waitFor);
  const drawn = await strip(t);
  t.check(drawn.tabs.length === 2 && drawn.tabs.find((tab) => tab.aside)?.key === 甲 && drawn.tabs.find((tab) => tab.active)?.key === 乙, "the strip: 甲 .aside, 乙 .active", say(drawn));

  await back();

  // ---------- Alt+click on a row: to the side ----------
  const at丙 = await rowAt(t, f.made, "丙.md");
  await t.page.keyboard.down("Alt");
  await t.page.mouse.click(at丙.x, at丙.y);
  await t.page.keyboard.up("Alt");
  t.check(Boolean(await paneFrame(t, waitFor, "a", f.ids["丙.md"])), "Alt+click: 丙 in the pane without the focus (a)");
  now = await state(t);
  t.check(now.focus === "a" && now.current === 丙 && now.other?.slug === 乙 && now.tabs.length === 3, "丙 the focus, 乙 the other, three tabs", say(now));

  // ---------- the tab's menu ----------
  t.check(now.bars.find(bar => bar.pane === "b")?.tabs.length === 1 && now.bars.find(bar => bar.pane === "a")?.tabs.length === 2, "two tabs in a's strip, one in b's", say(now));
  const again = await foldBars(t, waitFor);
  t.check(await rightClick(t, waitFor, await tabAt(t, 乙)), "乙's tab (aside): a menu");
  rows = await labels(t);
  // no 在新标签页打开 (a browser's tab) in a browser: "new tab" means a tab of the window's there (item 55), and the user's item 54 has it
  // taken out of a browser's menus (彻底删掉网页版菜单里的「在新标签页打开」; the visual check of 2026-12-17 found the tab's still had it)
  t.check(say(await menuShape(t)) === say(["交换两侧", "关闭这一侧", "取消分屏", "—", "关闭标签页", "关闭其他标签页", "—", "复制路径"]), "a tab shown in a pane: 交换两侧, 关闭这一侧, 取消分屏 / 关闭标签页, 关闭其他标签页 / 复制路径, no 在新标签页打开", say(await menuShape(t)));
  await closeMenu(t, waitFor);
  await again();
  t.check(await rightClick(t, waitFor, await tabAt(t, 甲)), "甲's tab (in no pane): a menu");
  rows = await labels(t);
  t.check(rows[0] === "在右侧打开" && rows.includes("取消分屏") && rows.at(-2) === "关闭其他标签页" && rows.at(-1) === "复制路径" && !rows.includes("在新标签页打开") && !rows.includes("在新窗口中打开"), "a tab in no pane: 在右侧打开 first, 复制路径 last, no 在新标签页打开", say(rows));
  await closeMenu(t, waitFor);

  // ---------- the divider's menu ----------
  const divider = await t.page.evaluate(() => { const box = document.querySelector(".split-divider")?.getBoundingClientRect(); return box ? { x: box.left + box.width / 2, y: box.top + box.height / 2 } : null; });
  t.check(Boolean(divider), "the divider is there");
  if (divider) {
    t.check(await rightClick(t, waitFor, divider), "the divider's menu opens");
    rows = await labels(t);
    t.check(rows.includes("交换两侧") && rows.includes("关闭左侧") && rows.includes("关闭右侧"), "the divider's menu: 交换两侧, 关闭左侧, 关闭右侧", say(rows));
    t.check(await pick(t, "交换两侧"), "交换两侧 pressed");
    t.check(await waitFor(t, async () => (await state(t)).left === "b", 3000), "the sides swapped", say(await state(t)));
  }
  t.check((await panes(t)).length === 2, "still two panes");

  // ---------- a CSV: its table and its raw lines side by side (the same ··· item) ----------
  t.check(await rightClick(t, waitFor, await tabAt(t, (await state(t)).current)) && await pick(t, "取消分屏"), "取消分屏 again");
  t.check(await waitFor(t, async () => !(await state(t)).other, 5000), "one pane again");
  t.check((await state(t)).tabs.length > 1, "unsplitting preserved the other tabs");
  await t.page.evaluate(async () => {
    const { closeOtherTabs } = await import("/src/workbench/app/state/navigation.ts");
    const { tabsStore } = await import("/src/workbench/app/state/tabs.ts");
    await closeOtherTabs(tabsStore.get().active);
  });
  t.check((await state(t)).tabs.length === 1, "back to one tab for the paired raw view");
  await f.made.click("数.csv");
  const csv = f.entries["数.csv"];
  t.check(await waitFor(t, async () => (await state(t)).current === csv, 8000), "the CSV shown", say(await state(t)));
  await t.sleep(800);
  t.check(await topMore(t, waitFor), "the CSV's ··· opens");
  rows = await labels(t);
  await showAlternate(t.page, "在右侧打开源码");
  t.check(await pick(t, "在右侧打开源码"), "the CSV's ···: 在右侧打开源码 (its raw lines)", say(rows));
  const rawShown = () => t.page.evaluate((id) => {
    const srcs = [...document.querySelectorAll('.report-view[data-pane] > iframe.report-frame:not([data-pending]):not([data-warm])')].map((node) => node.getAttribute("src") ?? "");
    return srcs.length === 2 && srcs.every((src) => src.includes(`/generated/${id}.html`)) && srcs.some((src) => src.endsWith("?view=raw"));
  }, f.ids["数.csv"]);
  t.check(await waitFor(t, rawShown, 15000), "the CSV's raw lines shown beside its table");
  const rawFrame = await sourceFrame(t, waitFor, "b", f.ids["数.csv"], "raw");
  const tableFrame = await faceFrame(t, waitFor, "a", f.ids["数.csv"]);
  t.check(Boolean(rawFrame && tableFrame) && await waitFor(t, async () => (await gateOf(rawFrame)) === "edit" && (await roleOf(tableFrame)) === "follow", 6000),
    "the raw lines write (the focus there), the table follows", say({ gate: rawFrame && await gateOf(rawFrame), role: tableFrame && await roleOf(tableFrame) }));
  if (rawFrame && tableFrame) {
    const which = await sayWhich(t, [rawFrame, tableFrame]);
    t.check(which.length === 0, "…nothing over either page or in the top bar says which side writes", say(which));
  }
  now = await state(t);
  t.check(now.current === csv && now.other?.slug === csv && now.tabs.filter((key) => key === csv).length === 1, "one tab, its two views in the two panes", say(now));
}

export async function webTabsStrip(t, helpers) {
  const { waitFor } = helpers;
  const f = await openedWeb(t, helpers, "web-strip", FILES);
  if (!f) return;
  const [甲, 乙, 丙] = ["甲.md", "乙.md", "丙.md"].map((file) => f.entries[file]);
  const alone = await strip(t);
  t.check(alone.tabs.length === 0 && !alone.tabbed && alone.crumbs, "one tab: no strip, the crumbs", say(alone));

  // split → two strips of one tab each (0.5.2; plain bars until then); folded → one strip; 取消分屏 → two tabs in one pane
  t.check(await rowMore(t, waitFor, f.made, "乙.md") && await pick(t, "在右侧打开"), "乙 to the side");
  t.check(Boolean(await paneFrame(t, waitFor, "b", f.ids["乙.md"])), "乙 in the second pane");
  const split = await state(t);
  t.check(split.bars.length === 2 && split.bars.every(bar => !bar.plain && bar.tabs.length === 1 && bar.close) && split.drawn.length === 2, "split: two strips of one tab each, with ×", say(split));
  const wide = await foldBars(t, waitFor);
  t.check(await rightClick(t, waitFor, await tabAt(t, 乙)) && await pick(t, "取消分屏"), "取消分屏");
  t.check(await waitFor(t, async () => !(await state(t)).other, 5000), "one pane");
  await wide();
  let drawn = await strip(t);
  t.check(drawn.tabs.length === 2 && drawn.tabbed && !drawn.crumbs && drawn.height === alone.height, "two tabs in one pane: the strip in the top bar's left, the bar as tall", say({ drawn, alone }));

  // the search's Ctrl+Enter: a tab of the window's own (not the browser's)
  const born = [];
  const heard = (target) => { if (target.type() === "page") born.push(target); };
  t.page.browserContext().on("targetcreated", heard);
  try {
    await t.page.evaluate(() => document.querySelector(".sb-new")?.focus()); // the workbench (in a page Ctrl+K is the editor's link)
    await chord(t, "k", "Control");
    t.check(await waitFor(t, () => t.page.evaluate(() => Boolean(document.querySelector(".search-panel"))), 5000), "Ctrl+K: the search");
    await t.page.type(".search-bar input", "丙");
    await waitFor(t, () => t.page.evaluate(() => [...document.querySelectorAll(".search-item")].some((node) => node.textContent.includes("丙"))), 10000);
    await t.sleep(300);
    await chord(t, "Enter", "Control");
    t.check(await waitFor(t, async () => (await state(t)).tabs.length === 3, 8000), "Ctrl+Enter in the search: a third tab", say(await state(t)));
    t.check(Boolean(await paneFrame(t, waitFor, (await state(t)).focus, f.ids["丙.md"])), "丙 shown in the one pane");
    t.check((await state(t)).active === 丙 && born.length === 0, "丙 active, no browser's tab", say({ now: await state(t), born: born.length }));
  } finally {
    t.page.browserContext().off("targetcreated", heard);
  }

  // the strip's geometry at 1.25, 1.5 and 2: the tab centred in the bar as the crumb was
  const crumbAt = async () => t.page.evaluate(() => {
    const bar = document.querySelector(".topbar").getBoundingClientRect();
    const node = document.querySelector(".topbar .doc-tab.active") ?? document.querySelector(".topbar .crumb[data-current]");
    const box = node?.getBoundingClientRect();
    return box ? { top: +(box.top - bar.top).toFixed(2), bottom: +(bar.bottom - box.bottom).toFixed(2), bar: +bar.height.toFixed(2), left: +box.left.toFixed(2) } : null;
  });
  for (const scale of [1.25, 1.5, 2]) {
    await t.page.setViewport({ width: 1400, height: 820, deviceScaleFactor: scale });
    await t.sleep(400);
    const tab = await crumbAt();
    t.check(tab && Math.abs(tab.top - tab.bottom) <= 1 && Math.abs(tab.bar - 44) <= 0.5, `at ${scale}: the active tab centred in a bar of 44`, say(tab));
  }
  await t.page.setViewport({ width: 1400, height: 820, deviceScaleFactor: 1 });

  // × on the tabs down to one: no strip, the crumbs, the bar as tall
  for (const key of [乙, 丙]) {
    t.check(await clickTab(t, key, true), `×'s of ${key}`);
    await t.sleep(900);
    // a dialog of the workbench's (words kept nowhere) would wait: none here
    t.check(!(await t.page.$(".dialog")), "no dialog: nothing waiting in the page");
  }
  t.check(await waitFor(t, async () => (await state(t)).tabs.length === 1, 6000), "one tab", say(await state(t)));
  drawn = await strip(t);
  t.check(drawn.tabs.length === 0 && !drawn.tabbed && drawn.crumbs && drawn.height === alone.height, "one tab again: no strip, the crumbs, the bar as before", say(drawn));
  t.check((await state(t)).current === 甲, "甲 what is open");
}

export async function webTabsKeys(t, helpers) {
  const { waitFor } = helpers;
  const f = await openedWeb(t, helpers, "web-keys", FILES);
  if (!f) return;
  // two tabs, split
  t.check(await rowMore(t, waitFor, f.made, "乙.md") && await pick(t, "在右侧打开"), "乙 to the side");
  const b = await paneFrame(t, waitFor, "b", f.ids["乙.md"]);
  t.check(Boolean(b), "乙 in the second pane");
  const before = await state(t);
  // Whether a keydown's default was prevented, read after the event has gone through every listener.
  const watch = (target) => target.evaluate(() => {
    window.__keysSeen = [];
    if (window.__keysWatched) return;
    window.__keysWatched = true;
    window.addEventListener("keydown", (event) => {
      if ((!event.ctrlKey && !event.metaKey) || ["Control", "Meta", "Shift", "Alt"].includes(event.key)) return;
      setTimeout(() => window.__keysSeen.push({ key: event.key, code: event.code, shift: event.shiftKey, prevented: event.defaultPrevented }), 0);
    }, true);
  });
  const seen = (target) => target.evaluate(() => window.__keysSeen);
  const KEYS = [["t"], ["w"], ["Tab"], ["Tab", "Shift"], ["1"], ["2"], ["p"]];
  const press = async () => { for (const [key, extra] of KEYS) { await chord(t, key, "Control", ...(extra ? [extra] : [])); await t.sleep(120); } };

  // the focus in the workbench (the sidebar's head)
  await watch(t.page);
  await t.page.evaluate(() => { document.activeElement?.blur?.(); document.querySelector(".sb-new")?.focus(); });
  await press();
  await t.sleep(300);
  let heard = await seen(t.page);
  t.check(heard.length === KEYS.length && heard.every((each) => !each.prevented), "in the workbench: Ctrl+T, W, Tab, Shift+Tab, 1, 2 and P not taken (the browser's)", say(heard));
  let now = await state(t);
  t.check(now.focus === before.focus && now.active === before.active && say(now.tabs) === say(before.tabs) && Boolean(now.other) && !(await t.page.$(".search-panel")), "…nothing changed in the window", say(now));

  // the focus in a page's frame (the second pane's editor)
  if (b) {
    await pressAtEnd(t, "b", "乙的第一段");
    t.check((await keysIn(t)) === "b", "the keyboard in 乙's page");
    await watch(b);
    await press();
    await t.sleep(300);
    heard = await seen(b);
    t.check(heard.length === KEYS.length && heard.every((each) => !each.prevented), "in a page: the same keys not taken", say(heard));
    now = await state(t);
    t.check(now.focus === before.focus && say(now.tabs) === say(before.tabs) && Boolean(now.other) && (await keysIn(t)) === "b" && !(await t.page.$(".search-panel")), "…nothing changed: the focus pane, the tabs, the split", say(now));
    t.check(!(await f.read("乙.md")).includes("tw") && !(await f.read("乙.md")).includes("12"), "…no letters typed into the page", await f.read("乙.md"));
  }

  // Ctrl+Shift+\: the workbench's own (no browser's key): the quick open for the side
  await t.page.evaluate(() => document.querySelector(".sb-new")?.focus());
  await chord(t, "Backslash", "Control", "Shift");
  t.check(await waitFor(t, () => t.page.evaluate(() => Boolean(document.querySelector(".search-panel"))), 4000), "Ctrl+Shift+\\: the quick open for the side");
  const hint = await t.page.evaluate(() => document.querySelector(".search-bar input")?.getAttribute("placeholder") ?? "");
  t.check(/在(左|右)侧打开/.test(hint), "its words name the side", hint);
  await t.page.keyboard.press("Escape");
}

export async function webTabsMouse(t, helpers) {
  const { waitFor } = helpers;
  t.gallery("page", "new", "home", "首页");
  t.gallery("page", "new", "reading", "读书");
  await t.restart();
  const files = { ...FILES, "丁.md": doc("丁", "丁的第一段。"), "戊.md": doc("戊", "戊的第一段，麒麟花园。"), "己.md": doc("己", "己的第一段。") };
  const f = await openedWeb(t, helpers, "web-mouse", files);
  if (!f) return;
  const [甲, 乙, 丙, 丁, 戊, 己] = ["甲.md", "乙.md", "丙.md", "丁.md", "戊.md", "己.md"].map((file) => f.entries[file]);
  const born = [];
  const heard = (target) => { if (target.type() === "page") born.push(target); };
  const context = t.page.browserContext();
  context.on("targetcreated", heard);
  const tabsNow = async () => (await state(t)).tabs;
  const pageAt = (slug) => t.page.evaluate((slug) => { const box = document.querySelector(`.sb-page[data-page="${slug}"]`)?.getBoundingClientRect(); return box ? { x: box.left + box.width / 2, y: box.top + box.height / 2 } : null; }, slug);
  const ctrlClick = async (at) => { await t.page.keyboard.down("Control"); await t.page.mouse.click(at.x, at.y); await t.page.keyboard.up("Control"); };
  // back to one tab, 甲
  const oneTab = async () => {
    await t.page.evaluate(async (entry) => {
      const nav = await import("/src/workbench/app/state/navigation.ts");
      const { tabsStore } = await import("/src/workbench/app/state/tabs.ts");
      await nav.openReport(entry);
      const keep = tabsStore.get().active;
      if (keep) await nav.closeOtherTabs(keep);
    }, 甲);
    await waitFor(t, async () => (await tabsNow()).length === 1, 5000);
    await paneFrame(t, waitFor, "a", f.ids["甲.md"]);
    await t.sleep(900);
  };
  // What the document area shows from now, each change of it as it comes (the drawn frame's document id, "" when none; a mutation
  // observer, not animation frames, which a page out of sight gets few of), and when the row's double click and its first press came
  // (ms after the watch began): read by `frames()`.
  const watchFrames = () => t.page.evaluate(() => {
    window.__watch?.disconnect();
    window.__shown = [];
    window.__presses = [];
    const started = performance.now();
    const look = () => {
      const frame = document.querySelector('.report-view[data-pane="a"] > iframe.report-frame:not([data-pending])');
      const id = /\/generated\/([^/?#]+)\.html/.exec(frame?.getAttribute("src") ?? "")?.[1] ?? "";
      const last = window.__shown.at(-1);
      if (!last || last.id !== id) window.__shown.push({ id, at: Math.round(performance.now() - started) });
    };
    look();
    window.__watch = new MutationObserver(look);
    window.__watch.observe(document.querySelector(".report-panes") ?? document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["data-pending", "src"] });
    window.__press ??= (event) => window.__presses?.push({ type: event.type, at: Math.round(performance.now() - window.__pressFrom) });
    window.__pressFrom = started;
    for (const type of ["mousedown", "dblclick"]) { removeEventListener(type, window.__press, true); addEventListener(type, window.__press, true); }
  });
  const frames = () => t.page.evaluate(() => window.__shown ?? []);
  const presses = () => t.page.evaluate(() => window.__presses ?? []);
  // The window's frames as the screen draws them (pictures alone: GALLERY_TEST_SHOTS), `run` done meanwhile, kept as <name>/NN-<ms>.png.
  const filmed = async (name, run) => {
    const folder = process.env.GALLERY_TEST_SHOTS;
    if (!folder) return run();
    const client = await t.page.createCDPSession();
    const pictures = [];
    const started = Date.now();
    client.on("Page.screencastFrame", ({ data, sessionId }) => { pictures.push({ data, at: Date.now() - started }); client.send("Page.screencastFrameAck", { sessionId }).catch(() => {}); });
    await client.send("Page.startScreencast", { format: "png", everyNthFrame: 1 });
    try { return await run(); } finally {
      await t.sleep(300);
      await client.send("Page.stopScreencast").catch(() => {});
      await client.detach().catch(() => {});
      const into = path.join(folder, name);
      await fs.mkdir(into, { recursive: true });
      for (const [at, picture] of pictures.entries()) await fs.writeFile(path.join(into, `${String(at).padStart(2, "0")}-${picture.at}ms.png`), Buffer.from(picture.data, "base64"));
    }
  };
  try {
    // read once the event has gone through every listener (the row's own stops the auxclick going on)
    await t.page.evaluate(() => {
      for (const [type, key] of [["mousedown", "__middleKept"], ["auxclick", "__auxKept"]]) addEventListener(type, (event) => { if (event.button === 1) setTimeout(() => { window[key] = event.defaultPrevented; }, 0); }, true);
    });
    t.check(say(await tabsNow()) === say([甲]) && (await strip(t)).tabs.length === 0, "one tab, no strip", say(await strip(t)));

    // Ctrl+click on a row: a tab of the window's, active, the strip right there; no browser's tab.
    await ctrlClick(await rowAt(t, f.made, "乙.md"));
    t.check(Boolean(await paneFrame(t, waitFor, "a", f.ids["乙.md"])), "Ctrl+click on a row: 乙 shown");
    t.check(say(await tabsNow()) === say([甲, 乙]) && (await state(t)).active === 乙, "…in a new tab of the window's, active", say(await state(t)));
    t.check(await waitFor(t, async () => (await strip(t)).tabs.length === 2, 3000), "…the strip of two tabs", say(await strip(t)));
    // the middle button
    await t.page.mouse.click(...Object.values(await rowAt(t, f.made, "丙.md")), { button: "middle" });
    t.check(Boolean(await paneFrame(t, waitFor, "a", f.ids["丙.md"])), "the middle button on a row: 丙 shown");
    t.check(say(await tabsNow()) === say([甲, 乙, 丙]) && (await state(t)).active === 丙, "…in a new tab, active", say(await tabsNow()));
    t.check(await t.page.evaluate(() => window.__middleKept === true && window.__auxKept === true), "its press and its auxclick kept from the browser (no scrolling by the pointer, no page of its own)", say(await t.page.evaluate(() => [window.__middleKept, window.__auxKept])));
    // the same file never twice
    await ctrlClick(await rowAt(t, f.made, "乙.md"));
    await t.sleep(500);
    t.check(say(await tabsNow()) === say([甲, 乙, 丙]) && (await state(t)).active === 乙, "Ctrl+click on a file open: that tab, none added", say(await state(t)));
    t.check(born.length === 0, "no browser's tab", String(born.length));

    // The menus: 在右侧打开 alone (item 54).
    const ELSEWHERE = ["在右侧打开", "在左侧打开", "在新标签页打开", "在新标签页中打开", "在新窗口中打开"];
    t.check(await rowMore(t, waitFor, f.made, "丁.md"), "丁's ··· opens");
    let rows = await labels(t);
    t.check(say(rows.filter((label) => ELSEWHERE.includes(label))) === say(["在右侧打开"]), "a row's ···: 在右侧打开 alone", say(rows));
    await closeMenu(t, waitFor);
    t.check(await rightClick(t, waitFor, await rowAt(t, f.made, "丁.md")), "丁's right click");
    rows = await labels(t);
    t.check(say(rows.filter((label) => ELSEWHERE.includes(label))) === say(["在右侧打开"]), "its right click: 在右侧打开 alone", say(rows));
    await closeMenu(t, waitFor);
    t.check(await rightClick(t, waitFor, await pageAt("home")), "the 首页 tab's right click");
    t.check(say(await menuShape(t)) === say(["重命名", "更换图标", "—", "复制路径", "在文件夹中显示", "在右侧打开", "—", "新建页面", "—", "移到回收区"]), "the 首页 tab's menu: 在右侧打开 with 复制路径 and 在文件夹中显示, as a document row's second group (menu-tidy's visual check, 2026-12-17: not a group of its own)", say(await menuShape(t)));
    await closeMenu(t, waitFor);

    // A custom page's tab in the sidebar's head: Ctrl+click and the middle button, tabs of the window's.
    await ctrlClick(await pageAt("reading"));
    t.check(await waitFor(t, async () => (await state(t)).active === "reading", 8000), "Ctrl+click on 读书's tab: a tab of the window's, active", say(await state(t)));
    t.check(say(await tabsNow()) === say([甲, 乙, "reading", 丙]), "…right of the one active", say(await tabsNow()));
    await t.page.mouse.click(...Object.values(await pageAt("home")), { button: "middle" });
    t.check(await waitFor(t, async () => (await state(t)).active === "home", 8000), "the middle button on 首页's tab: a tab of its own", say(await state(t)));
    t.check(born.length === 0, "no browser's tab", String(born.length));
    // The top bar's ··· of a custom page keeps 在新标签页打开 (not a menu of the sidebar's).
    t.check(await topMore(t, waitFor), "首页's top bar ···");
    rows = await labels(t);
    t.check(rows.includes("在右侧打开") && rows.includes("在新标签页打开"), "the top bar's ···: 在右侧打开, 在新标签页打开 kept", say(rows));
    // …a browser's tab at its address, opened without an opener (`noopener`: Chrome copies the session storage of the tab that opens
    // one with an opener, the workbench's tabs and the editor's tab id among it; the review of 2026-12-17)
    await t.page.evaluate(() => sessionStorage.setItem("web-split-probe", "the opener's"));
    t.check(await pick(t, "在新标签页打开"), "…its 在新标签页打开 pressed");
    t.check(await waitFor(t, () => born.length > 0, 6000), "…a browser's tab");
    const opened = born.length ? await born.shift().page().catch(() => null) : null;
    await waitFor(t, () => Boolean(opened) && opened.url() !== "about:blank", 4000);
    const address = decodeURIComponent(opened?.url() ?? "");
    const read = await opened?.evaluate(() => ({ probe: sessionStorage.getItem("web-split-probe"), opener: window.opener !== null })).catch(() => null);
    t.check(address.endsWith("#@home"), "…at 首页's address", address);
    t.check(Boolean(read) && read.probe === null && !read.opener, "…without an opener: none of the opener's session storage", say(read));
    await opened?.close().catch(() => {});
    await t.page.bringToFront();
    t.check(say(await tabsNow()) === say([甲, 乙, "reading", "home", 丙]), "…no tab of the window's added", say(await tabsNow()));

    // A result of the search: Ctrl+click a tab of the window's.
    await t.page.evaluate(() => document.querySelector(".sb-new")?.focus());
    await chord(t, "k", "Control");
    await waitFor(t, () => t.page.evaluate(() => Boolean(document.querySelector(".search-panel"))), 5000);
    await t.page.type(".search-bar input", "麒麟花园");
    await waitFor(t, () => t.page.evaluate(() => [...document.querySelectorAll(".search-item")].some((node) => node.textContent.includes("戊"))), 10000);
    await t.sleep(300);
    const hit = await t.page.evaluate(() => { const node = [...document.querySelectorAll(".search-item")].find((each) => each.textContent.includes("戊")); const box = node?.getBoundingClientRect(); return box ? { x: box.left + 40, y: box.top + box.height / 2 } : null; });
    if (hit) {
      await ctrlClick(hit);
      t.check(Boolean(await paneFrame(t, waitFor, "a", f.ids["戊.md"])), "Ctrl+click on a search result: 戊 shown");
      t.check((await state(t)).active === 戊 && (await tabsNow()).length === 6, "…in a new tab of the window's", say(await tabsNow()));
    } else t.check(false, "戊 found in the search");
    await t.page.keyboard.press("Escape").catch(() => {});
    t.check(born.length === 0, "no browser's tab opened by any of them", String(born.length));

    // A double click on a row (item 56), quick (as a test's mouse does it): its file a tab of its own, right of the one clicked in, that
    // one back on 甲; the document area showing 甲 and then 丁, never 甲 again or nothing; 甲's page kept (not loaded again).
    await oneTab();
    const a = await paneFrame(t, waitFor, "a", f.ids["甲.md"]);
    const before = a ? await origin(a) : null;
    await watchFrames();
    const at = await rowAt(t, f.made, "丁.md");
    await filmed("frames-quick-double-click", async () => {
      await t.page.mouse.click(at.x, at.y, { count: 2 });
      t.check(Boolean(await paneFrame(t, waitFor, "a", f.ids["丁.md"])), "a double click on 丁's row: 丁 shown");
    });
    let now = await state(t);
    t.check(say(now.tabs) === say([甲, 丁]) && now.active === 丁 && now.current === 丁, "…in a tab of its own, right of 甲's, active", say(now));
    t.check(!(await t.page.$(".row-rename")), "…no rename field");
    t.check(await waitFor(t, async () => (await strip(t)).tabs.length === 2, 3000), "…the strip of two tabs", say(await strip(t)));
    await t.sleep(400);
    let seen = await frames();
    t.check(say(seen.map((each) => each.id)) === say([f.ids["甲.md"], f.ids["丁.md"]]), "the document area: 甲 and then 丁, never 甲 again or nothing between", say(seen));
    await clickTab(t, 甲);
    const back = await paneFrame(t, waitFor, "a", f.ids["甲.md"]);
    t.check(Boolean(back), "甲's tab: 甲 shown");
    t.check(back && before !== null && (await origin(back)) === before, "…its page kept, not loaded again", say({ before, after: back ? await origin(back) : null }));

    // A slow double click (200 ms between the clicks, as a hand does): the same tabs, the document area 甲 and then 己 alone. 己's page
    // is drawn before the second click (a small file, about 100 ms), so 甲's is not kept: its tab clicked loads it again out of sight
    // and swaps it in once drawn (the document area 己 and then 甲, nothing between); said with the times measured.
    const before2 = back ? await origin(back) : null;
    await watchFrames();
    const at2 = await rowAt(t, f.made, "己.md");
    await filmed("frames-slow-double-click", async () => {
      await t.page.mouse.move(at2.x, at2.y);
      await t.page.mouse.down({ clickCount: 1 });
      await t.page.mouse.up({ clickCount: 1 });
      await t.sleep(200);
      await t.page.mouse.down({ clickCount: 2 });
      await t.page.mouse.up({ clickCount: 2 });
      t.check(Boolean(await paneFrame(t, waitFor, "a", f.ids["己.md"])), "a slow double click on 己's row: 己 shown");
    });
    now = await state(t);
    t.check(say(now.tabs) === say([甲, 己, 丁]) && now.active === 己, "…in a tab of its own, right of 甲's", say(now));
    await t.sleep(400);
    seen = await frames();
    const pressedAt = await presses();
    t.check(say(seen.map((each) => each.id)) === say([f.ids["甲.md"], f.ids["己.md"]]), "the document area: 甲 and then 己, never 甲 again or nothing between", say(seen));
    await watchFrames();
    const clicked = Date.now();
    let back2 = null;
    await filmed("frames-switch-back", async () => {
      await clickTab(t, 甲);
      back2 = await paneFrame(t, waitFor, "a", f.ids["甲.md"]);
    });
    const shownIn = Date.now() - clicked;
    t.check(Boolean(back2), "甲's tab: 甲 shown");
    const swapped = await frames();
    t.check(say(swapped.map((each) => each.id)) === say([f.ids["己.md"], f.ids["甲.md"]]), "…the document area 己 and then 甲, nothing between", say(swapped));
    const kept = Boolean(back2) && (await origin(back2)) === before2;
    console.log(`  NOTE slow double click: presses ${say(pressedAt)}, the document area ${say(seen)}; 甲's page ${kept ? "kept" : "loaded again (out of sight, swapped in once drawn)"}, shown ${swapped.find((each) => each.id === f.ids["甲.md"])?.at ?? "?"} ms after its tab's click (${shownIn} ms with the test's waits)`);

    // One open in another tab: only gone to.
    await t.page.mouse.click(...Object.values(await rowAt(t, f.made, "丁.md")), { count: 2 });
    await t.sleep(600);
    now = await state(t);
    t.check(say(now.tabs) === say([甲, 己, 丁]) && now.active === 丁, "a double click on a row open in another tab: that tab, none added", say(now));

    // Right click, Esc, and then the mouse (the visual check of 2026-12-17): Esc closing the menu gives the focus back to the row as the
    // keyboard's (Chrome's :focus-visible: the selected row's blue ring, another row's grey, its ＋ ··· shown by `data-keys`); a double click
    // on that very row, or the middle button on another, leaves none of it: one row lit, the one opened, with no ring.
    const keyed = () => t.page.evaluate(() => ({
      visible: [...document.querySelectorAll("#sidebar :focus-visible")].map((node) => node.closest(".row, .sb-tab")?.dataset.path ?? node.className),
      keys: [...document.querySelectorAll("#sidebar [data-keys]")].map((node) => node.dataset.path ?? node.className),
    }));
    const lit = () => t.page.evaluate(() => [...document.querySelectorAll("#sidebar .row, #sidebar .sb-tab")].filter((node) => {
      const look = getComputedStyle(node);
      return look.boxShadow !== "none" || !/^(rgba\(0, 0, 0, 0\)|transparent)$/.test(look.backgroundColor);
    }).map((node) => ({ row: node.dataset.path ?? node.dataset.page ?? "?", ring: getComputedStyle(node).boxShadow !== "none" })));
    t.check(await rightClick(t, waitFor, await rowAt(t, f.made, "乙.md")), "乙's right click");
    await closeMenu(t, waitFor);
    await t.sleep(250);
    let keys = await keyed();
    t.check(say(keys.visible) === say(["乙.md"]), "Esc: the focus back on 乙's row, as the keyboard's (what the mouse must not leave)", say(keys));
    const at乙 = await rowAt(t, f.made, "乙.md");
    await t.page.mouse.click(at乙.x, at乙.y, { count: 2 });
    t.check(Boolean(await paneFrame(t, waitFor, "a", f.ids["乙.md"])), "…a double click on that row: 乙 shown");
    t.check(await waitFor(t, async () => (await state(t)).active === 乙 && (await tabsNow()).length === 4, 3000), "…in a tab of its own", say(await state(t)));
    await t.sleep(400);
    keys = await keyed();
    t.check(keys.visible.length === 0 && keys.keys.length === 0, "…no keyboard's focus left in the sidebar (no :focus-visible, no data-keys)", say(keys));
    t.check(say(await lit()) === say([{ row: "乙.md", ring: false }]), "…one row lit, 乙's, with no ring", say(await lit()));
    t.check(await rightClick(t, waitFor, await rowAt(t, f.made, "丙.md")), "丙's right click");
    await closeMenu(t, waitFor);
    await t.sleep(250);
    keys = await keyed();
    t.check(say(keys.visible) === say(["丙.md"]) && say(keys.keys) === say(["丙.md"]), "Esc: the focus back on 丙's row, as the keyboard's, its ＋ ··· shown", say(keys));
    await t.page.mouse.click(...Object.values(await rowAt(t, f.made, "戊.md")), { button: "middle" });
    t.check(await waitFor(t, async () => (await state(t)).active === 戊, 5000), "…the middle button on 戊's row: 戊 in a new tab", say(await state(t)));
    await t.sleep(400);
    keys = await keyed();
    t.check(keys.visible.length === 0 && keys.keys.length === 0, "…丙's row no longer the keyboard's (no :focus-visible, no data-keys)", say(keys));
    t.check(say(await lit()) === say([{ row: "戊.md", ring: false }]), "…one row lit, 戊's: not 丙's grey beside it", say(await lit()));

    // F2 on a row renames (a double click no longer does).
    const title = (await rowAt(t, f.made, "丙.md"));
    await t.page.mouse.click(title.x, title.y);
    await t.sleep(400);
    await t.page.keyboard.press("F2");
    t.check(await waitFor(t, () => t.page.evaluate(() => document.querySelector(".row-rename")?.value === "丙.md"), 3000), "F2 on a row: its name's field");
    await t.page.keyboard.press("Escape");
    await t.sleep(200);
    t.check(!(await t.page.$(".row-rename")), "Esc: nothing renamed");

    // A custom page's tab double-clicked: a tab of its own too.
    const count = (await tabsNow()).length;
    await t.page.mouse.click(...Object.values(await pageAt("reading")), { count: 2 });
    t.check(await waitFor(t, async () => (await state(t)).active === "reading", 8000), "a double click on 读书's tab: 读书 active", say(await state(t)));
    t.check((await tabsNow()).length === count + 1 && !(await t.page.$(".sb-page .row-rename")), "…in a tab of its own, no rename field", say(await tabsNow()));
    t.check(born.length === 0, "no browser's tab at all", String(born.length));
  } finally {
    context.off("targetcreated", heard);
    for (const target of born.splice(0)) await (await target.page().catch(() => null))?.close().catch(() => {});
  }
}

// The frame's commits failing as if the server could not be reached, its localStorage refusing every write (words kept nowhere).
const keptNowhere = (frame, on) => frame.evaluate((on) => {
  window.__realFetch ??= window.fetch;
  window.__realSetItem ??= Storage.prototype.setItem;
  window.fetch = on ? (url, init) => (String(url).includes("/__gallery/edit/commit") ? Promise.reject(new TypeError("Failed to fetch")) : window.__realFetch(url, init)) : window.__realFetch;
  Storage.prototype.setItem = on ? function setItem() { throw new DOMException("The quota has been exceeded.", "QuotaExceededError"); } : window.__realSetItem;
}, on);

// The frame's commits failing as if the server could not be reached, its storage as ever (the words wait in its crash buffer).
const commitsFail = (frame, on) => frame.evaluate((on) => {
  window.__realFetch ??= window.fetch;
  window.fetch = on ? (url, init) => (String(url).includes("/__gallery/edit/commit") ? Promise.reject(new TypeError("Failed to fetch")) : window.__realFetch(url, init)) : window.__realFetch;
}, on);

export async function webTabsKept(t, helpers) {
  const { waitFor } = helpers;
  const f = await openedWeb(t, helpers, "web-kept", FILES, { width: 1280, height: 800, scale: process.env.GALLERY_TEST_SHOTS ? 2 : 1 });
  if (!f) return;
  const [甲, 乙, 丙] = ["甲.md", "乙.md", "丙.md"].map((file) => f.entries[file]);
  // three tabs, a split: 乙 to the side, then 丙 to the side and back (its tab kept), the ratio moved
  t.check(await rowMore(t, waitFor, f.made, "乙.md") && await pick(t, "在右侧打开"), "乙 to the side");
  t.check(Boolean(await paneFrame(t, waitFor, "b", f.ids["乙.md"])), "乙 in b");
  const at丙 = await rowAt(t, f.made, "丙.md");
  await t.page.keyboard.down("Alt");
  await t.page.mouse.click(at丙.x, at丙.y);
  await t.page.keyboard.up("Alt");
  t.check(Boolean(await paneFrame(t, waitFor, "a", f.ids["丙.md"])), "丙 in a (Alt+click)");
  await clickTab(t, 甲);
  t.check(Boolean(await paneFrame(t, waitFor, "a", f.ids["甲.md"])), "甲 back in a");
  await t.page.evaluate(async () => (await import("/src/workbench/app/state/splitNav.ts")).setRatio(0.4));
  await t.sleep(700); // what is kept is written 0.4 s after a change
  const before = await state(t);
  t.check(before.tabs.length === 3 && before.other?.slug === 乙 && before.current === 甲, "three tabs, 甲 and 乙 side by side", say(before));
  const kept = await t.page.evaluate(() => sessionStorage.getItem("gallery-workbench:tabs"));
  t.check(Boolean(kept) && JSON.parse(kept).split, "kept in the window's session storage, the split with them", String(kept).slice(0, 300));

  // reloaded: the tabs, the split, the ratio, the focus back
  await t.page.reload({ waitUntil: "load" });
  t.check(Boolean(await paneFrame(t, waitFor, "a", f.ids["甲.md"], 20000)), "reloaded: 甲 shown");
  t.check(Boolean(await paneFrame(t, waitFor, "b", f.ids["乙.md"], 20000)), "…and 乙 beside it");
  let now = await state(t);
  t.check(say(now.tabs) === say(before.tabs) && now.current === 甲 && now.other?.slug === 乙 && Math.abs(now.ratio - 0.4) < 0.01, "the same tabs, the split, its ratio, the focus on 甲", say({ now, before }));
  t.check(say(now.bars) === say(before.bars) && say(now.drawn) === say(before.drawn) && say(now.drawn) === say([甲, 丙, 乙]) && now.bars.find(bar => bar.pane === "b")?.tabs.length === 1, "the strip of 甲, 丙 on the left and 乙's one tab on the right, as before", say(await strip(t)));
  await t.page.mouse.move(900, 600);
  await shots(t, "web-reloaded-split");
  t.check(await waitFor(t, () => t.page.evaluate(() => document.querySelectorAll(".report-panes iframe.report-frame:not([data-pending])").length === 2), 5000), "two pages, 丙's not loaded");

  // words not yet in the file in the pane without the focus, the browser's tab reloaded (the review of 2026-12-17): the workbench's
  // beforeunload asks (App.tsx anyPending looks at both panes), and the split back, that pane's page writes them from its crash buffer
  const side = await paneFrame(t, waitFor, "b", f.ids["乙.md"]);
  if (!side) return void t.check(false, "乙 in b after the reload");
  await commitsFail(side, true);
  t.check(await pressAtEnd(t, "b", "乙的第二段"), "the caret in 乙 (b)");
  await t.page.keyboard.type("刷新前没写进去");
  await t.sleep(700);
  t.check(await pressAtEnd(t, "a", "甲的第一段") && await waitFor(t, async () => (await state(t)).focus === "a", 3000), "the focus back on 甲 (a)", say(await state(t)));
  t.check(!(await f.read("乙.md")).includes("刷新前没写进去"), "the words not in 乙's file yet");
  t.check(await t.page.evaluate(async () => (await import("/src/workbench/app/session/panes.ts")).anyPending()), "the workbench says a pane has words waiting (b, not the focus)");
  const asked = [];
  const heard = (dialog) => asked.push(dialog.type()); // the harness accepts it
  t.page.on("dialog", heard);
  await t.page.reload({ waitUntil: "load" });
  t.page.off("dialog", heard);
  t.check(asked.includes("beforeunload"), "reloaded: the browser asked first (beforeunload)", say(asked));
  // (the editor's page in b asks too, and Chrome shows one panel for a navigation, saying so on the console: no error of Gallery's)
  const around = t.takeErrors().filter((line) => !line.includes("Blocked attempt to show multiple 'beforeunload' confirmation panels"));
  t.check(around.length === 0, "…no other page error around the reload", around.join(" | ").slice(0, 400));
  t.check(Boolean(await paneFrame(t, waitFor, "b", f.ids["乙.md"], 20000)), "…乙 back in b");
  t.check(await waitFor(t, async () => (await f.read("乙.md")).includes("乙的第二段。刷新前没写进去") || (await f.read("乙.md")).includes("乙的第二段刷新前没写进去"), 20000), "…and the words it kept written into 乙's file", await f.read("乙.md"));
  now = await state(t);
  t.check(now.current === 甲 && now.other?.slug === 乙, "the split as it was", say(now));

  // 取消分屏, then words kept nowhere in 乙: its × asks (the workbench's own dialog)
  await t.page.evaluate(async () => (await import("/src/workbench/app/state/splitNav.ts")).unsplit());
  t.check(await waitFor(t, async () => !(await state(t)).other, 5000), "one pane");
  await clickTab(t, 乙);
  const b = await paneFrame(t, waitFor, "a", f.ids["乙.md"]);
  if (!b) return void t.check(false, "乙 shown");
  await keptNowhere(b, true);
  t.check(await pressAtEnd(t, "a", "乙的第一段"), "the caret in 乙");
  await t.page.keyboard.type("没存住");
  await t.sleep(400);
  t.check(await clickTab(t, 乙, true), "乙's × pressed");
  t.check(await waitFor(t, () => t.page.evaluate(() => Boolean(document.querySelector(".dialog"))), 8000), "asked: a dialog of the workbench's");
  const dialog = await t.page.evaluate(() => { const node = document.querySelector(".dialog"); return node ? { title: node.querySelector(".dialog-title")?.textContent ?? "", buttons: [...node.querySelectorAll(".dialog-btn")].map((button) => button.textContent) } : null; });
  t.check(dialog?.title === "还有修改没存进文件" && say(dialog.buttons) === say(["取消", "仍然关闭"]), "还有修改没存进文件: 取消, 仍然关闭", say(dialog));
  await shots(t, "web-close-ask");
  await t.page.evaluate(() => [...document.querySelectorAll(".dialog .dialog-btn")].find((button) => button.textContent === "取消")?.click());
  await t.sleep(600);
  now = await state(t);
  t.check(now.tabs.includes(乙) && now.current === 乙, "取消: the tab kept, still shown", say(now));
  t.check(await b.evaluate(() => document.querySelector("main")?.innerText.includes("没存住")).catch(() => false), "…the words still on the page");
  t.check(await clickTab(t, 乙, true), "× again");
  t.check(await waitFor(t, () => t.page.evaluate(() => Boolean(document.querySelector(".dialog"))), 8000), "asked again");
  await t.page.evaluate(() => [...document.querySelectorAll(".dialog .dialog-btn")].find((button) => button.textContent === "仍然关闭")?.click());
  t.check(await waitFor(t, async () => !(await state(t)).tabs.includes(乙), 8000), "仍然关闭: the tab closed", say(await state(t)));
  await t.page.evaluate(() => { if (window.__realSetItem) Storage.prototype.setItem = window.__realSetItem; }).catch(() => {});
  void 丙;
}

// Pictures (GALLERY_TEST_SHOTS=<folder>). Where an entry is missing (main before 2026-12-17), the picture of what is there.
export async function webSplitShots(t, helpers) {
  const { waitFor } = helpers;
  if (!process.env.GALLERY_TEST_SHOTS) return void t.check(true, "no pictures asked for");
  t.gallery("page", "new", "home", "首页");
  const f = await openedWeb(t, helpers, "web-shots", {
    "周报.md": doc("周报", "这一周把网页版的分屏和标签条打开了，两栏可以并排看。", "下一周看一看窄窗口下的样子。"),
    "会议纪要.md": doc("会议纪要", "参加的人：甲、乙、丙。", "定下来的事：先做网页版，再看桌面版。"),
    "读书笔记.md": doc("读书笔记", "第一章讲的是排版。"),
  }, { width: 1280, height: 800, scale: 2 });
  if (!f) return;
  const [周报, 会议纪要] = ["周报.md", "会议纪要.md"].map((file) => f.entries[file]);
  await t.page.mouse.move(900, 600);
  await shots(t, "web-one-document");
  if (await rowMore(t, waitFor, f.made, "会议纪要.md")) await shots(t, "web-row-menu");
  await closeMenu(t, waitFor);
  const home = await t.page.evaluate(() => { const box = document.querySelector('.sb-page[data-page="home"]')?.getBoundingClientRect(); return box ? { x: box.left + box.width / 2, y: box.top + box.height / 2 } : null; });
  if (home && (await rightClick(t, waitFor, home))) await shots(t, "web-home-menu");
  await closeMenu(t, waitFor);
  if (await topMore(t, waitFor)) await shots(t, "web-topbar-more");
  await showAlternate(t.page, "在右侧打开源码");
  const sameFile = await pick(t, "在右侧打开源码");
  if (!sameFile) await closeMenu(t, waitFor);
  else {
    await sourceFrame(t, waitFor, "b", f.ids["周报.md"]);
    await t.sleep(1200);
    await t.page.mouse.move(900, 600);
    await shots(t, "web-same-file-two-views");
    // back to the document view alone (the focus on its pane first: 取消分屏 keeps the focus pane's view)
    await t.page.evaluate(async () => { const nav = await import("/src/workbench/app/state/splitNav.ts"); nav.focusPane("a"); await nav.unsplit(); });
    await waitFor(t, async () => !(await state(t)).other, 5000);
    await t.sleep(600);
  }
  if (await rowMore(t, waitFor, f.made, "会议纪要.md") && (await pick(t, "在右侧打开"))) {
    await paneFrame(t, waitFor, "b", f.ids["会议纪要.md"]);
    await t.sleep(1000);
    await t.page.mouse.move(900, 600);
    await shots(t, "web-split-two-files");

    const divider = await t.page.evaluate(() => { const box = document.querySelector(".split-divider")?.getBoundingClientRect(); return box ? { x: box.left + box.width / 2, y: box.top + box.height / 2 } : null; });
    if (divider && (await rightClick(t, waitFor, divider))) await shots(t, "web-divider-menu");
    await closeMenu(t, waitFor);
    const wide = await foldBars(t, waitFor);
    if (await rightClick(t, waitFor, await tabAt(t, 周报))) await shots(t, "web-tab-menu");
    await closeMenu(t, waitFor);
    const closed = await rightClick(t, waitFor, await tabAt(t, 会议纪要)) && (await pick(t, "取消分屏"));
    if (closed) await waitFor(t, async () => !(await state(t)).other, 5000);
    await wide();
    if (closed) {
      await t.sleep(800);
      await t.page.mouse.move(900, 600);
      await shots(t, "web-two-tabs-one-pane");
      // the pointer on the tab not active
      const other = await tabAt(t, 周报);
      if (other) { await t.page.mouse.move(other.x, other.y); await t.sleep(300); await shots(t, "web-two-tabs-hover"); }
      await t.page.setViewport({ width: 760, height: 800, deviceScaleFactor: 2 });
      await t.sleep(800);
      await t.page.mouse.move(700, 600);
      await shots(t, "web-narrow-two-tabs");
      await t.page.setViewport({ width: 1280, height: 800, deviceScaleFactor: 2 });
      await t.sleep(600);
    }
  }
  // English: the tab's menu (or the row's, where there are no tabs)
  await pickLanguage(t, "English"); // 设置 › 界面语言 › English
  await t.page.waitForFunction(() => document.documentElement.lang === "en", { timeout: 20000 }).catch(() => {});
  await t.sleep(1200);
  const tabbed = (await strip(t)).tabs.length > 0;
  if (tabbed ? await rightClick(t, waitFor, await tabAt(t, 周报)) : await rowMore(t, waitFor, f.made, "会议纪要.md")) await shots(t, tabbed ? "web-english-tab-menu" : "web-english-row-menu");
  await closeMenu(t, waitFor);
  await pickLanguage(t, "简体中文");
  await t.sleep(800);
  void 会议纪要;
}

// Pictures of the ways a second tab opens in a browser (the user's 2026-12-17, items 54 to 56; GALLERY_TEST_SHOTS=<folder>): the row's
// ···, its right click and the 首页 tab's right click; the window after Ctrl+click and after the middle button on a row; a double click on
// a row; a tab's right click; a row right-clicked, Esc and then a double click on it, or the middle button on another (the visual check of
// 2026-12-17); F2 on a row; two tabs in a narrow window; the English row menu and tab menu; then the desktop app's window, its row menu, a
// double click and a tab's right click.
// Light and dark, 2x. Taken before the change too (what was there then: 在新标签页打开 in the menus, a browser's tab, the rename field).
export async function webTabsEntryShots(t, helpers) {
  const { waitFor } = helpers;
  if (!process.env.GALLERY_TEST_SHOTS) return void t.check(true, "no pictures asked for");
  t.gallery("page", "new", "home", "首页");
  await t.restart();
  const f = await openedWeb(t, helpers, "web-entry-shots", {
    "周报.md": doc("周报", "这一周把网页版开标签的几种办法理顺了：按住 Ctrl 点、中键点、双击。", "下一周看一看窄窗口下的样子。"),
    "会议纪要.md": doc("会议纪要", "参加的人：甲、乙、丙。", "定下来的事：网页版和桌面版开标签一样。"),
    "读书笔记.md": doc("读书笔记", "第一章讲的是排版。"),
  }, { width: 1280, height: 800, scale: 2 });
  if (!f) return;
  const born = [];
  const heard = (target) => { if (target.type() === "page") born.push(target); };
  const context = t.page.browserContext();
  context.on("targetcreated", heard);
  // the browser's tabs opened (before the change: Ctrl+click and the middle button opened one), closed
  const closeBorn = async () => {
    await t.sleep(600);
    for (const target of born.splice(0)) await (await target.page().catch(() => null))?.close().catch(() => {});
    await t.page.bringToFront();
  };
  // back to one tab, 周报
  const oneTab = async () => {
    await t.page.keyboard.press("Escape").catch(() => {});
    await t.page.evaluate(async (entry) => {
      const nav = await import("/src/workbench/app/state/navigation.ts");
      const { tabsStore } = await import("/src/workbench/app/state/tabs.ts");
      await nav.openReport(entry);
      const keep = tabsStore.get().active;
      if (keep) await nav.closeOtherTabs(keep);
    }, f.entries["周报.md"]);
    await waitFor(t, async () => (await state(t)).tabs.length === 1, 5000);
    await t.sleep(900);
  };
  const away = async () => { await t.page.mouse.move(900, 600); await t.sleep(300); };
  try {
    await away();
    await shots(t, "web-one-tab");
    if (await rowMore(t, waitFor, f.made, "会议纪要.md")) await shots(t, "web-row-more");
    await closeMenu(t, waitFor);
    if (await rightClick(t, waitFor, await rowAt(t, f.made, "会议纪要.md"))) await shots(t, "web-row-right-click");
    await closeMenu(t, waitFor);
    const home = await t.page.evaluate(() => { const box = document.querySelector('.sb-page[data-page="home"]')?.getBoundingClientRect(); return box ? { x: box.left + box.width / 2, y: box.top + box.height / 2 } : null; });
    if (home && (await rightClick(t, waitFor, home))) await shots(t, "web-home-right-click");
    await closeMenu(t, waitFor);

    // Ctrl+click on a row
    let at = await rowAt(t, f.made, "会议纪要.md");
    await t.page.keyboard.down("Control");
    await t.page.mouse.click(at.x, at.y);
    await t.page.keyboard.up("Control");
    await t.sleep(1500);
    await closeBorn();
    await away();
    await shots(t, "web-after-ctrl-click");
    await oneTab();

    // the middle button on a row
    at = await rowAt(t, f.made, "读书笔记.md");
    await t.page.mouse.click(at.x, at.y, { button: "middle" });
    await t.sleep(1500);
    await closeBorn();
    await away();
    await shots(t, "web-after-middle-click");
    await oneTab();

    // a double click on a row
    at = await rowAt(t, f.made, "会议纪要.md");
    await t.page.mouse.click(at.x, at.y, { count: 2 });
    await t.sleep(1500);
    await shots(t, "web-after-double-click");
    // the original tab hovered (what it holds back)
    const first = await tabAt(t, f.entries["周报.md"]);
    if (first) { await t.page.mouse.move(first.x, first.y); await t.sleep(400); await shots(t, "web-double-click-hover-first"); }
    // a tab's right click: no 在新标签页打开 (a browser's tab) in a browser (the visual check of 2026-12-17)
    if (await rightClick(t, waitFor, await tabAt(t, f.entries["周报.md"]))) await shots(t, "web-tab-right-click");
    await closeMenu(t, waitFor);
    await oneTab();

    // a row right-clicked, its menu closed by Esc (the focus back on the row as the keyboard's), then a double click on that row; then
    // another right-clicked and Esc, and the middle button on a third (the visual check of 2026-12-17: no ring, no second row lit)
    at = await rowAt(t, f.made, "会议纪要.md");
    if (await rightClick(t, waitFor, at)) {
      await closeMenu(t, waitFor);
      await t.sleep(300);
      await t.page.mouse.click(at.x, at.y, { count: 2 });
      await t.sleep(1500);
      await shots(t, "web-menu-esc-double-click-fixed");
    }
    await oneTab();
    at = await rowAt(t, f.made, "会议纪要.md");
    if (await rightClick(t, waitFor, at)) {
      await closeMenu(t, waitFor);
      await t.sleep(300);
      at = await rowAt(t, f.made, "读书笔记.md");
      await t.page.mouse.click(at.x, at.y, { button: "middle" });
      await t.sleep(1500);
      await closeBorn();
      await shots(t, "web-menu-esc-middle-click-fixed");
    }
    await oneTab();

    // F2 on a row (the row clicked first: the focus on it)
    at = await rowAt(t, f.made, "周报.md");
    await t.page.mouse.click(at.x, at.y);
    await t.sleep(900);
    await t.page.keyboard.press("F2");
    await t.sleep(500);
    await shots(t, "web-f2-on-row");
    await t.page.keyboard.press("Escape");
    await t.sleep(300);

    // two tabs, a narrow window
    at = await rowAt(t, f.made, "读书笔记.md");
    await t.page.keyboard.down("Control");
    await t.page.mouse.click(at.x, at.y);
    await t.page.keyboard.up("Control");
    await t.sleep(1200);
    await closeBorn();
    await t.page.setViewport({ width: 760, height: 800, deviceScaleFactor: 2 });
    await t.sleep(800);
    await t.page.mouse.move(700, 600);
    await shots(t, "web-narrow-after-ctrl-click");
    await t.page.setViewport({ width: 1280, height: 800, deviceScaleFactor: 2 });
    await t.sleep(600);
    await oneTab();

    // English: the row's ···
    await pickLanguage(t, "English"); // 设置 › 界面语言 › English
    await t.page.waitForFunction(() => document.documentElement.lang === "en", { timeout: 20000 }).catch(() => {});
    await t.sleep(1200);
    if (await rowMore(t, waitFor, f.made, "会议纪要.md")) await shots(t, "web-english-row-more");
    await closeMenu(t, waitFor);
    // …and a tab's right click (two tabs: Ctrl+click on a row)
    at = await rowAt(t, f.made, "读书笔记.md");
    await t.page.keyboard.down("Control");
    await t.page.mouse.click(at.x, at.y);
    await t.page.keyboard.up("Control");
    await t.sleep(1200);
    if (await rightClick(t, waitFor, await tabAt(t, f.entries["周报.md"]))) await shots(t, "web-english-tab-right-click");
    await closeMenu(t, waitFor);
    await oneTab();
    await pickLanguage(t, "简体中文");
    await t.page.waitForFunction(() => document.documentElement.lang !== "en", { timeout: 20000 }).catch(() => {});
    await t.sleep(800);

    // the desktop app's window (a stand-in of its preload): the row's ··· and a double click
    await fakeDesktop(t);
    await t.page.reload({ waitUntil: "load" });
    await waitFor(t, () => t.page.evaluate(() => typeof window.galleryDesktop === "object"), 10000);
    await paneFrame(t, waitFor, "a", f.ids["周报.md"], 20000);
    await oneTab();
    if (await rowMore(t, waitFor, f.made, "会议纪要.md")) await shots(t, "desktop-row-more");
    await closeMenu(t, waitFor);
    at = await rowAt(t, f.made, "会议纪要.md");
    await t.page.mouse.click(at.x, at.y, { count: 2 });
    await t.sleep(1500);
    await shots(t, "desktop-after-double-click");
    // a tab's right click there: 在新窗口中打开 kept (the desktop app's)
    if (await rightClick(t, waitFor, await tabAt(t, f.entries["周报.md"]))) await shots(t, "desktop-tab-right-click");
    await closeMenu(t, waitFor);
    await t.page.keyboard.press("Escape").catch(() => {});
  } finally {
    context.off("targetcreated", heard);
    await closeBorn().catch(() => {});
  }
}
