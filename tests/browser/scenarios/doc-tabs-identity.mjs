// A tab follows its file (TB7: src/workbench/app/state/tabFiles.ts, features/topbar/TabBar.tsx, features/report/TabMissing.tsx;
// docs/workbench.md "A tab follows its file"). In the desktop app's window (a browser told it is, as doc-tabs-bar.mjs does), four tabs
// over two added folders:
// - two files of one name (周报.md in 增长项目 and in 资料库): each its own tab, told apart by its folder's name;
// - renamed by another program (an inactive tab and the active one): the tab's name the new one, the same tab and key;
// - dragged into the other folder in the sidebar (an inactive tab's file): the tab's key the new folder's entry, its place in the strip
//   kept, a click on it opens the file where it is now;
// - the active tab's file moved to the bin: the tab kept, grey, its tooltip why; the content area 找不到「…」, where it was last and
//   why (never a file of the same name put in its stead); 撤销 and the tab and the document are back;
// - a folder removed from the sidebar: its two tabs grey (one of them a same-named one), the other tabs as they were; the page says
//   so; 撤销 (the folder added again): both back by themselves;
// - the active tab's file in the bin again and the other tabs closed: down to one tab, the window moves on as it always did.
// GALLERY_TEST_SHOTS=<folder>: pictures, light and dark, of the two names, the missing page, the removed folder's tabs.
import fs from "node:fs/promises";
import path from "node:path";
import { pageId } from "../../../src/shared/page-links.mjs";
import { addByCommand } from "./folder-sidebar.mjs";
import { openUnifiedHome } from "./unified-sidebar.mjs";

const WINDOWS_BUTTONS = 137; // Windows: the three buttons' room at the right (doc-tabs-bar.mjs)

// The page told it is the desktop app's window on Windows before its first script runs (doc-tabs-bar.mjs's fakeDesktop, win32 alone).
async function fakeDesktop(t) {
  await t.page.evaluateOnNewDocument((buttons) => {
    window.galleryDesktop = { titleBar: "overlay", platform: "win32", setTitleBar() {} };
    const area = Object.assign(new EventTarget(), { visible: true, getTitlebarAreaRect: () => new DOMRect(0, 0, innerWidth - buttons, 44) });
    Object.defineProperty(navigator, "windowControlsOverlay", { configurable: true, get: () => area });
    const mark = () => {
      document.documentElement.style.setProperty("--frame-left", "0px");
      document.documentElement.style.setProperty("--frame-right", `${buttons}px`);
    };
    if (document.documentElement) mark();
    else new MutationObserver((_, observer) => { if (document.documentElement) { mark(); observer.disconnect(); } }).observe(document, { childList: true });
  }, WINDOWS_BUTTONS);
}

async function mood(t, scheme) {
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }, { name: "prefers-reduced-motion", value: "reduce" }]);
  await t.sleep(200);
}

// A picture of the window, light and dark, the window's three buttons drawn where Windows draws them.
async function shoot(t, name) {
  const shots = process.env.GALLERY_TEST_SHOTS;
  if (!shots) return;
  await fs.mkdir(shots, { recursive: true });
  for (const scheme of ["light", "dark"]) {
    await mood(t, scheme);
    await t.page.mouse.move(640, 600);
    await t.page.evaluate((buttons) => {
      const ink = getComputedStyle(document.documentElement).getPropertyValue("--icoPri").trim() || "#5c5a55";
      const box = document.body.appendChild(document.createElement("div"));
      box.id = "test-window-buttons";
      box.style.cssText = `position:fixed;right:0;top:0;width:${buttons}px;height:44px;z-index:2147483647;pointer-events:none;display:flex`;
      for (const glyph of ["—", "▢", "✕"]) {
        const cell = box.appendChild(document.createElement("span"));
        cell.textContent = glyph;
        cell.style.cssText = `flex:1;display:flex;align-items:center;justify-content:center;font:12px system-ui;color:${ink}`;
      }
    }, WINDOWS_BUTTONS);
    await t.sleep(250);
    await t.page.screenshot({ path: path.join(shots, `${name}-${scheme}.png`), captureBeyondViewport: false });
    await t.page.evaluate(() => document.getElementById("test-window-buttons")?.remove());
  }
  await mood(t, "light");
}

const NATIVE = "3f3f3f3f-0000-4000-8000-0000000000b7";
const galleryDoc = (title) => `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="gallery:format" content="1">
<meta name="gallery:id" content="${NATIVE}">
<title>${title}</title>
</head>
<body>
<main class="doc-page">
  <header class="doc-header"><h1 class="doc-title">${title}</h1></header>
  <p>访谈了五位用户。</p>
</main>
</body>
</html>
`;

const write = async (file, text) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, text);
};
const exists = (file) => fs.stat(file).then(() => true, () => false);
async function makeFolder(t, workbenchPost, name, files) {
  const root = path.join(t.root, name);
  await fs.rm(root, { recursive: true, force: true });
  for (const [file, text] of Object.entries(files)) await write(path.join(root, ...file.split("/")), text);
  const folder = { root, id: null, state: null };
  await openUnifiedHome(t);
  t.check((await addByCommand(t, workbenchPost, folder)).status === 200, `the folder ${name} registered`);
  await openUnifiedHome(t);
  return folder;
}
const section = (folder) => `.section[data-folder="${folder.id}"]`;
const docRow = (folder, relative) => `${section(folder)} .row.folder-doc[data-path="${relative}"]`;
const idOf = (t, selector) => t.page.evaluate((selector) => document.querySelector(selector)?.dataset.id ?? null, selector);
const fileOf = (entry) => entry.slice(entry.indexOf("/") + 1);
const boxOf = (t, selector) => t.page.evaluate((selector) => { const rect = document.querySelector(selector).getBoundingClientRect(); return { x: rect.left + 60, y: rect.top + rect.height / 2 }; }, selector);
async function dragTo(t, from, to) {
  const start = await boxOf(t, from);
  await t.page.mouse.move(start.x, start.y);
  await t.page.mouse.down();
  await t.page.mouse.move(start.x, start.y + 8, { steps: 3 });
  await t.page.mouse.move(to.x, to.y, { steps: 14 });
  await t.sleep(350);
  await t.page.mouse.up();
  await t.sleep(450);
}
async function openRowMenu(t, selector) {
  await t.page.hover(selector);
  await t.page.evaluate((selector) => document.querySelector(`${selector} .row-act[aria-label="更多操作"]`).click(), selector);
  await t.page.waitForSelector(".menu-item", { timeout: 5000 });
  await t.sleep(150);
}
const menuItem = (t, label) => t.page.evaluate((label) => {
  const item = [...[...document.querySelectorAll(".menu")].at(-1).querySelectorAll(".menu-item")].find((node) => node.querySelector(".mi-label")?.textContent === label);
  item?.click();
  return Boolean(item);
}, label);
const toastText = (t) => t.page.evaluate(() => document.querySelector(".toast.show .toast-text")?.firstChild?.textContent ?? document.querySelector(".toast.show span")?.textContent ?? null);
const clickToast = (t, words) => t.page.evaluate((words) => { const button = [...document.querySelectorAll(".toast.show button")].find((node) => node.textContent === words); button?.click(); return Boolean(button); }, words);
// Whether the workbench shows document `entry` of its folder (its address, as folder-favorites.mjs reads it).
const opened = (t, entry) => t.page.evaluate((slug, page) => history.state?.slug === slug && decodeURIComponent(location.hash).endsWith("-" + page), entry, pageId(fileOf(entry)));

// The strip of tabs: each tab's name (its extension too), hint, key, whether active and grey, its tooltip.
const tabsNow = (t) => t.page.evaluate(() => [...document.querySelectorAll(".topbar .doc-tab")].map((node) => ({
  id: node.dataset.tab, key: node.dataset.key, name: node.querySelector(".doc-tab-name")?.textContent ?? "", hint: node.querySelector(".doc-tab-hint")?.textContent ?? "",
  active: node.getAttribute("aria-selected") === "true", missing: node.classList.contains("missing"), tip: node.dataset.tip ?? "", sub: node.dataset.sub ?? "",
  grey: getComputedStyle(node.querySelector(".doc-tab-name")).color,
})));
// The content area's missing page, if it shows.
const missingPage = (t) => t.page.evaluate(() => {
  const page = document.querySelector(".tab-missing");
  return page ? { title: page.querySelector("h1")?.textContent ?? "", text: page.querySelector("p")?.textContent ?? "", why: page.dataset.why, buttons: [...page.querySelectorAll("button")].map((button) => button.textContent) } : null;
});
const call = (t, name, ...args) => t.page.evaluate(async (name, args) => (await import("/src/workbench/app/state/navigation.ts"))[name](...args), name, args);
const shownFrame = (t) => t.page.evaluate(() => Boolean(document.querySelector("iframe.report-frame:not([data-pending])")?.getClientRects().length));

export async function docTabsIdentity(t, { waitFor, workbenchPost }) {
  let work = null;
  let library = null;
  try {
    await fakeDesktop(t);
    await t.page.setViewport({ width: 1280, height: 800, deviceScaleFactor: process.env.GALLERY_TEST_SHOTS ? 2 : 1 });
    await mood(t, "light");
    work = await makeFolder(t, workbenchPost, "增长项目", { "周报.md": "# 周报\n\n增长项目这一周。\n", "访谈纪要.html": galleryDoc("访谈纪要"), "计划.md": "# 计划\n\n下周的计划。\n" });
    library = await makeFolder(t, workbenchPost, "资料库", { "周报.md": "# 周报\n\n资料库里的另一份周报。\n", "已有.md": "# 已有\n" });
    for (const [folder, relative] of [[work, "周报.md"], [work, "访谈纪要.html"], [work, "计划.md"], [library, "周报.md"], [library, "已有.md"]]) await t.page.waitForSelector(docRow(folder, relative), { timeout: 10000 });
    const weekly = await idOf(t, docRow(work, "周报.md"));
    const interview = await idOf(t, docRow(work, "访谈纪要.html"));
    const plan = await idOf(t, docRow(work, "计划.md"));
    const other = await idOf(t, docRow(library, "周报.md"));

    // Four tabs: two files of one name, each its own, told apart by its folder.
    await t.page.click(docRow(work, "周报.md"));
    t.check(await waitFor(t, () => opened(t, weekly), 10000), "the first opened");
    for (const entry of [other, plan, interview]) t.check(await call(t, "openReport", entry, { intent: "new" }), `${entry}: opened in a new tab`);
    t.check(await waitFor(t, async () => (await tabsNow(t)).length === 4 && (await opened(t, interview)) && (await shownFrame(t)), 10000), "four tabs, the last one shown", JSON.stringify(await tabsNow(t)));
    let tabs = await tabsNow(t);
    t.check(tabs[0].name === "周报.md" && tabs[1].name === "周报.md" && tabs[0].hint === "增长项目" && tabs[1].hint === "资料库" && tabs[0].key === weekly && tabs[1].key === other,
      "two of one name: each its own tab, its folder's name beside it", JSON.stringify(tabs));
    const ids = tabs.map((tab) => tab.id);
    await shoot(t, "identity-two-names");

    // Renamed by another program: an inactive tab and the active one take the new names; the same tabs, the same keys.
    await fs.rename(path.join(work.root, "计划.md"), path.join(work.root, "计划（终版）.md"));
    await fs.rename(path.join(work.root, "访谈纪要.html"), path.join(work.root, "访谈记录.html"));
    t.check(await waitFor(t, async () => { const now = await tabsNow(t); return now[2]?.name === "计划（终版）.md" && now[3]?.name === "访谈记录"; }, 15000), "renamed elsewhere: the new names on the tabs", JSON.stringify(await tabsNow(t)));
    tabs = await tabsNow(t);
    t.check(JSON.stringify(tabs.map((tab) => tab.id)) === JSON.stringify(ids) && tabs[2].key === plan && tabs[3].key === interview && tabs[3].active && !tabs.some((tab) => tab.missing),
      "the same tabs and keys, none grey", JSON.stringify(tabs));
    t.check(await opened(t, interview), "the active one shown still", await t.page.evaluate(() => location.hash));

    // Dragged into the other folder in the sidebar (an inactive tab's file): its key the new folder's entry, its place kept; opened there.
    await t.page.waitForSelector(docRow(work, "计划（终版）.md"), { timeout: 10000 });
    const over = await boxOf(t, docRow(library, "已有.md"));
    await dragTo(t, docRow(work, "计划（终版）.md"), { x: over.x + 40, y: over.y });
    t.check(await waitFor(t, () => exists(path.join(library.root, "计划（终版）.md")), 10000), "the file moved into 资料库");
    const moved = `~${library.id}/${fileOf(plan)}`;
    t.check(await waitFor(t, async () => (await tabsNow(t))[2]?.key === moved, 10000), "its tab: the new folder's entry", JSON.stringify(await tabsNow(t)));
    tabs = await tabsNow(t);
    t.check(JSON.stringify(tabs.map((tab) => tab.id)) === JSON.stringify(ids) && tabs[2].name === "计划（终版）.md" && !tabs[2].missing && tabs[3].active, "the same tab in its place, its name, the active one as it was", JSON.stringify(tabs));
    await t.page.click(`.topbar .doc-tab[data-tab="${ids[2]}"]`);
    t.check(await waitFor(t, () => opened(t, moved), 10000), "a click on it: opened where it is now", await t.page.evaluate(() => location.hash));
    await t.page.click(`.topbar .doc-tab[data-tab="${ids[3]}"]`);
    t.check(await waitFor(t, async () => (await opened(t, interview)) && (await shownFrame(t)), 10000), "back to the interview");

    // The active tab's file moved to the bin: the tab kept, grey, why in its tooltip; the content area says where it was and why.
    await openRowMenu(t, docRow(work, "访谈记录.html"));
    t.check(await menuItem(t, "移到回收区"), "移到回收区 in its row's menu");
    t.check(await waitFor(t, async () => (await toastText(t)) === "「访谈记录.html」已移至回收区", 8000), "the toast", String(await toastText(t)));
    t.check(await waitFor(t, async () => (await tabsNow(t))[3]?.missing && (await missingPage(t))?.why === "trashed", 10000), "its tab grey, the missing page", JSON.stringify({ tabs: await tabsNow(t), page: await missingPage(t) }));
    tabs = await tabsNow(t);
    t.check(tabs.length === 4 && tabs[3].active && tabs[3].name === "访谈记录" && tabs[3].tip === "访谈记录 · 在回收站里" && tabs[3].key === interview, "the tab kept where it was, its name, why in its tooltip", JSON.stringify(tabs));
    t.check(tabs[3].grey !== tabs[0].grey && !tabs.slice(0, 3).some((tab) => tab.missing), "its name grey, the others as they were", JSON.stringify(tabs.map((tab) => [tab.name, tab.grey])));
    let page = await missingPage(t);
    t.check(page.title === "找不到「访谈记录」" && page.text.includes("上次在 增长项目 › 访谈记录.html。") && page.text.includes("它在回收站里") && page.buttons.includes("关闭标签页"),
      "找不到「访谈记录」, where it was last and why, 关闭标签页", JSON.stringify(page));
    t.check(!(await shownFrame(t)), "no document shown in its stead (no file of the same name guessed)");
    await shoot(t, "identity-missing");
    t.check(await clickToast(t, "撤销"), "撤销 on the toast");
    t.check(await waitFor(t, () => exists(path.join(work.root, "访谈记录.html")), 8000), "撤销: the file back");
    t.check(await waitFor(t, async () => !(await tabsNow(t))[3]?.missing && !(await missingPage(t)) && (await shownFrame(t)), 10000), "the tab and the document back by themselves", JSON.stringify({ tabs: await tabsNow(t), page: await missingPage(t) }));
    t.check((await tabsNow(t))[3].name === "访谈记录" && (await opened(t, interview)), "the same document, the same tab");
    await shoot(t, "identity-back");

    // A folder removed from the sidebar: its two tabs grey (one of the two 周报), the others as they were; 撤销: both back.
    await t.page.evaluate(async (id) => (await import("/src/workbench/app/workspace/commands.ts")).removeFolderColumn(id), library.id);
    t.check(await waitFor(t, async () => { const now = await tabsNow(t); return now[1]?.missing && now[2]?.missing && now[1].tip.includes("所在的文件夹") && now[2].tip.includes("所在的文件夹"); }, 10000), "资料库's two tabs grey, told why", JSON.stringify(await tabsNow(t)));
    tabs = await tabsNow(t);
    t.check(tabs[1].name === "周报.md" && tabs[2].name === "计划（终版）.md" && tabs[1].tip.includes("所在的文件夹已从侧栏移除") && tabs[2].tip.includes("所在的文件夹已从侧栏移除") && !tabs[0].missing && !tabs[3].missing && tabs[3].active,
      "their names as last known, why in their tooltips; the others as they were", JSON.stringify(tabs));
    t.check(await opened(t, interview) && (await shownFrame(t)), "the active document shown still");
    await t.page.click(`.topbar .doc-tab[data-tab="${ids[1]}"]`);
    t.check(await waitFor(t, async () => (await missingPage(t))?.why === "folder", 8000), "a click on one: its missing page", JSON.stringify(await missingPage(t)));
    page = await missingPage(t);
    t.check(page.title === "找不到「周报.md」" && page.text.includes("它所在的文件夹已从侧栏移除"), "where and why", JSON.stringify(page));
    t.check(!(await opened(t, weekly)), "not the other 周报.md in its stead");
    await t.sleep(600);
    t.check((await tabsNow(t))[3].tip === "访谈记录", "the page left answered as it went (the report area not rebuilt for the missing page): no dot on its tab", JSON.stringify((await tabsNow(t))[3]));
    await shoot(t, "identity-folder-removed");
    t.check(await clickToast(t, "撤销"), "撤销: 资料库 added again");
    t.check(await waitFor(t, async () => { const now = await tabsNow(t); return now.length === 4 && !now.some((tab) => tab.missing); }, 15000), "both tabs back by themselves", JSON.stringify(await tabsNow(t)));
    tabs = await tabsNow(t);
    library.id = tabs[1].key.slice(1, tabs[1].key.indexOf("/"));
    t.check(tabs[1].name === "周报.md" && tabs[2].name === "计划（终版）.md" && fileOf(tabs[1].key) === fileOf(other) && fileOf(tabs[2].key) === fileOf(plan) && tabs[1].active, "the same files, the active one of them", JSON.stringify(tabs));
    t.check(await waitFor(t, async () => !(await missingPage(t)) && (await opened(t, tabs[1].key)) && (await shownFrame(t)), 10000), "and shown", await t.page.evaluate(() => location.hash));

    // Down to one tab while the active one is missing: the window moves on as it always did.
    await t.page.click(`.topbar .doc-tab[data-tab="${ids[3]}"]`);
    t.check(await waitFor(t, async () => (await opened(t, interview)) && (await shownFrame(t)), 10000), "the interview again");
    await openRowMenu(t, docRow(work, "访谈记录.html"));
    await menuItem(t, "移到回收区");
    t.check(await waitFor(t, async () => (await missingPage(t))?.why === "trashed", 10000), "in the bin again: missing", JSON.stringify(await missingPage(t)));
    for (const id of ids.slice(0, 3)) await call(t, "closeTab", id);
    t.check(await waitFor(t, async () => (await tabsNow(t)).length === 0 && !(await missingPage(t)) && (await shownFrame(t)), 10000), "one tab left: no strip, another document shown, no missing page", JSON.stringify({ tabs: await tabsNow(t), page: await missingPage(t), hash: await t.page.evaluate(() => location.hash) }));
    t.check(!(await opened(t, interview)), "not the one in the bin");
  } finally {
    for (const folder of [work, library]) if (folder?.id) await workbenchPost(t, "folder-remove", { id: folder.id }).catch(() => {});
    await mood(t, "light").catch(() => {});
  }
}
