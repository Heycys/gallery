import fs from "node:fs/promises";
import path from "node:path";
import { addByCommand } from "./folder-sidebar.mjs";
import { cancelConversion } from "./folder-convert.mjs";
import { pickLanguage } from "./menu-tidy.mjs";

// The sidebar's rows, the user's 2026-12-16 (his feedback's items 15, 23 and 24; docs/workbench.md "Opening a second tab", "The title is content";
// docs/folders.md "Converting"):
// - treeMenusShots: pictures alone (GALLERY_TEST_SHOTS=<folder>): a row's ··· and the 首页 tab's right click, in a browser and in the
//   desktop app's window, 首页's top bar ···, a row at rest and renaming, a name typed with another extension, a rename that converts
//   asking of its links and its toast after, its lossy dialog, light and dark, 2x.
// - treeMenusNoNewTab, renameSteady, renameConverts: each said above its function below.

const write = async (file, text) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, text);
};
const WINDOWS_BUTTONS = 137;

// The page told it is the desktop app's window on Windows before its first script runs, unless sessionStorage's test:browser says 1
// (as scenarios/doc-tabs-open.mjs does).
async function fakeDesktop(t) {
  await fakeDesktopOn(t.page);
}
async function fakeDesktopOn(page) {
  await page.evaluateOnNewDocument((buttons) => {
    try { if (sessionStorage.getItem("test:browser") === "1") return; } catch { return; }
    window.galleryDesktop = { titleBar: "overlay", platform: "win32", setTitleBar() {} };
    const area = Object.assign(new EventTarget(), { visible: true, getTitlebarAreaRect: () => new DOMRect(0, 0, innerWidth - buttons, 44) });
    Object.defineProperty(navigator, "windowControlsOverlay", { configurable: true, get: () => area });
    const mark = () => document.documentElement.style.setProperty("--frame-right", `${buttons}px`);
    if (document.documentElement) mark();
    else new MutationObserver((_, observer) => { if (document.documentElement) { mark(); observer.disconnect(); } }).observe(document, { childList: true });
  }, WINDOWS_BUTTONS);
}

async function mood(t, scheme) {
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }, { name: "prefers-reduced-motion", value: "reduce" }]);
  await t.sleep(250);
}

// A folder of the studio's root, registered (its column in the sidebar): { root, id, state }.
async function makeFolder(t, { openHome, workbenchPost }, name, files) {
  const root = path.join(t.root, name);
  await fs.rm(root, { recursive: true, force: true });
  for (const [file, text] of Object.entries(files)) await write(path.join(root, ...file.split("/")), text);
  const folder = { root, id: null, state: null };
  await openHome(t);
  t.check((await addByCommand(t, workbenchPost, folder)).status === 200, "the folder registered");
  await openHome(t);
  return folder;
}
const section = (folder) => `.section[data-folder="${folder.id}"]`;
const docRow = (folder, relative) => `${section(folder)} .row.folder-doc[data-path="${relative}"]`;

// The labels of the menu open now.
const menuLabels = (t) => t.page.evaluate(() => [...document.querySelectorAll(".menu-item .mi-label")].map((node) => node.textContent));
const closeMenu = async (t) => { await t.page.keyboard.press("Escape"); await t.sleep(200); };
// A row's ··· pressed (the pointer on the row first, so that the button shows): the menu's labels.
async function moreOf(t, row) {
  const box = await t.page.evaluate((row) => { const node = document.querySelector(row); node.scrollIntoView({ block: "nearest" }); const rect = node.getBoundingClientRect(); return { x: rect.left + 40, y: rect.top + rect.height / 2 }; }, row);
  await t.page.mouse.move(box.x, box.y);
  await t.sleep(150);
  await t.page.evaluate((row) => document.querySelector(`${row} .row-act[aria-label="更多操作"], ${row} .row-act[aria-label="More actions"]`)?.click(), row); // in English too
  await t.page.waitForSelector(".menu-item", { timeout: 5000 });
  await t.sleep(250);
  return menuLabels(t);
}
// A right click on `selector`: the menu's labels.
async function rightClick(t, selector) {
  const box = await t.page.evaluate((selector) => { const rect = document.querySelector(selector).getBoundingClientRect(); return { x: rect.left + Math.min(30, rect.width / 2), y: rect.top + rect.height / 2 }; }, selector);
  await t.page.mouse.click(box.x, box.y, { button: "right" });
  await t.page.waitForSelector(".menu-item", { timeout: 5000 });
  await t.sleep(250);
  return menuLabels(t);
}
// A row's rename as the user starts it (a double click opens a tab since the user's 2026-12-17, item 56): a press on its name, then F2.
const renameTitle = async (t, selector) => {
  const at = await t.page.evaluate((selector) => { const box = document.querySelector(selector).getBoundingClientRect(); return { x: box.left + Math.min(10, box.width / 2), y: box.top + box.height / 2 }; }, selector);
  await t.page.mouse.click(at.x, at.y);
  await t.sleep(150);
  await t.page.keyboard.press("F2");
};

export async function treeMenusShots(t, context) {
  const shots = process.env.GALLERY_TEST_SHOTS;
  if (!shots) { t.check(true, "no GALLERY_TEST_SHOTS: no pictures"); return; }
  const { waitFor } = context;
  await fs.mkdir(shots, { recursive: true });
  await t.page.setViewport({ width: 1280, height: 800, deviceScaleFactor: 2 });
  const shoot = async (name, clip = null) => {
    await t.page.screenshot({ path: path.join(shots, `${name}.png`), captureBeyondViewport: false, ...(clip ? { clip } : {}) });
  };
  const both = async (name, before = async () => {}, clip = null) => {
    for (const scheme of ["light", "dark"]) {
      await mood(t, scheme);
      await before();
      await shoot(`${name}-${scheme}`, clip);
    }
    await mood(t, "light");
  };
  t.gallery("page", "new", "home", "首页");
  t.gallery("page", "new", "reading", "读书");
  await t.restart();
  const weekly = '<!DOCTYPE html>\n<html lang="zh-CN">\n<head>\n<meta charset="utf-8">\n<meta name="gallery:format" content="1">\n<title>周报</title>\n</head>\n<body>\n<main class="doc-page"><header class="doc-header"><h1 class="doc-title">周报</h1></header><h2>第一行<br>第二行</h2><aside class="doc-callout"><p>记得周五前交。</p></aside></main>\n</body>\n</html>\n';
  const folder = await makeFolder(t, context, "notes", { "会议纪要.md": "# 会议纪要\n\n周一的会。\n", "Weekly notes.md": "# Weekly notes\n\nMonday.\n", "草稿.txt": "一段字。\n", "甲.md": "# 甲\n", "乙.md": "# 乙\n\n见 [甲](甲.md)。\n", "周报.html": weekly });
  await t.page.waitForSelector(docRow(folder, "会议纪要.md"), { timeout: 15000 });
  const sidebarClip = await t.page.evaluate(() => { const rect = document.querySelector(".sidebar").getBoundingClientRect(); return { x: 0, y: 0, width: Math.ceil(rect.right) + 260, height: 560 }; });

  // A browser: a row's ···, the 首页 tab's right click.
  for (const scheme of ["light", "dark"]) {
    await mood(t, scheme);
    await moreOf(t, docRow(folder, "会议纪要.md"));
    await shoot(`browser-row-menu-${scheme}`);
    await closeMenu(t);
    await rightClick(t, '.sb-page[data-page="home"]');
    await shoot(`browser-home-menu-${scheme}`);
    await closeMenu(t);
  }
  await mood(t, "light");
  // 首页's top bar ···: 在新标签页打开 kept there (the top bar is none of the sidebar's menus).
  const topMenu = async (name) => {
    await t.page.click('.sb-page[data-page="home"]');
    await waitFor(t, () => t.page.evaluate(() => Boolean(document.querySelector('.tb-right [aria-label="操作"]'))), 10000);
    await t.sleep(500);
    await both(name, async () => { await closeMenu(t); await t.page.click('.tb-right [aria-label="操作"]'); await t.page.waitForSelector(".menu-item", { timeout: 5000 }).catch(() => {}); await t.sleep(250); });
    await closeMenu(t);
  };
  await topMenu("browser-home-topbar-menu");

  // A row renaming: at rest, then its field (the same row, 4x zoom of the picture: clip of the row alone).
  const rowClip = await t.page.evaluate((row) => { const rect = document.querySelector(row).getBoundingClientRect(); return { x: Math.floor(rect.left), y: Math.floor(rect.top) - 4, width: Math.ceil(rect.width), height: Math.ceil(rect.height) + 8 }; }, docRow(folder, "会议纪要.md"));
  for (const scheme of ["light", "dark"]) {
    await mood(t, scheme);
    await t.page.click(`${docRow(folder, "Weekly notes.md")} .row-title`);
    await t.sleep(600);
    await t.page.mouse.move(900, 600);
    await t.sleep(200);
    await shoot(`rename-rest-${scheme}`, rowClip);
    await renameTitle(t, `${docRow(folder, "会议纪要.md")} .row-title`);
    await waitFor(t, () => t.page.evaluate(() => Boolean(document.querySelector(".row-rename"))), 3000);
    await t.sleep(250);
    await t.page.mouse.move(900, 600);
    await shoot(`rename-field-${scheme}`, rowClip);
    await t.page.keyboard.press("Escape");
    await t.sleep(250);
  }
  await mood(t, "light");

  // A name typed with another extension: 会议纪要.txt for 会议纪要.md, then the column.
  await renameTitle(t, `${docRow(folder, "会议纪要.md")} .row-title`);
  await waitFor(t, () => t.page.evaluate(() => Boolean(document.querySelector(".row-rename"))), 3000);
  await t.page.keyboard.press("End");
  for (let at = 0; at < 2; at++) await t.page.keyboard.press("Backspace");
  await t.page.keyboard.type("txt");
  await shoot("rename-typed-ext-light", sidebarClip);
  await t.page.keyboard.press("Enter");
  await t.sleep(2500);
  await both("rename-ext-result", async () => {}, sidebarClip);
  // The whole window with its toast (a conversion's 已转换为… and 撤销, since 2026-12-16), its text page drawn, then a name of a format it
  // does not convert into.
  await waitFor(t, async () => {
    for (const frame of t.page.frames()) {
      if (frame.isDetached()) continue;
      if (await frame.evaluate(() => Boolean(document.querySelector(".cm-content")?.textContent)).catch(() => false)) return true;
    }
    return false;
  }, 10000);
  await t.sleep(400);
  await both("rename-ext-toast");
  const typedRow = (await t.page.$(docRow(folder, "会议纪要.txt"))) ? docRow(folder, "会议纪要.txt") : docRow(folder, "会议纪要.md");
  await renameTitle(t, `${typedRow} .row-title`);
  await waitFor(t, () => t.page.evaluate(() => Boolean(document.querySelector(".row-rename"))), 3000);
  await t.page.keyboard.press("End");
  for (let at = 0; at < 3; at++) await t.page.keyboard.press("Backspace");
  await t.page.keyboard.type("pdf");
  await t.page.keyboard.press("Enter");
  await t.sleep(1200);
  await both("rename-kept-toast");
  // A rename that converts a file other documents link to: asked as a rename asks; 一并更新, its toast saying so.
  await t.sleep(6500);
  await renameTitle(t, `${docRow(folder, "甲.md")} .row-title`);
  await waitFor(t, () => t.page.evaluate(() => Boolean(document.querySelector(".row-rename"))), 3000);
  await t.page.keyboard.press("End");
  for (let at = 0; at < 2; at++) await t.page.keyboard.press("Backspace");
  await t.page.keyboard.type("txt");
  await t.page.keyboard.press("Enter");
  await t.page.waitForSelector(".dialog", { timeout: 8000 }).catch(() => {});
  await t.sleep(400);
  await both("rename-links-dialog");
  await t.page.evaluate(() => [...document.querySelectorAll(".dialog .dialog-btn")].find((button) => button.textContent === "一并更新")?.click());
  await waitFor(t, () => t.page.evaluate(() => Boolean(document.querySelector(".toast.show .toast-detail"))), 10000);
  await t.sleep(600);
  await both("rename-links-toast");
  // Its lossy dialog: the old name and the new.
  await t.sleep(7000);
  await renameTitle(t, `${docRow(folder, "周报.html")} .row-title`);
  await waitFor(t, () => t.page.evaluate(() => Boolean(document.querySelector(".row-rename"))), 3000);
  await t.page.evaluate(() => { const field = document.querySelector(".row-rename"); const range = document.createRange(); range.selectNodeContents(field); getSelection().removeAllRanges(); getSelection().addRange(range); });
  await t.page.keyboard.type("周报 定稿.md");
  await t.page.keyboard.press("Enter");
  await t.page.waitForSelector(".dialog", { timeout: 8000 }).catch(() => {});
  await t.sleep(400);
  await both("rename-lossy-dialog");
  await t.page.keyboard.press("Escape");
  await t.sleep(500);
  // The sidebar's other fields: a custom page's tab, a column's title (its menu's 重命名), Chinese and English names in rows renaming.
  await renameTitle(t, '.sb-page[data-page="reading"] .sb-tab-label');
  await waitFor(t, () => t.page.evaluate(() => Boolean(document.querySelector(".sb-page .row-rename"))), 3000);
  await t.page.mouse.move(900, 600);
  await both("page-tab-rename", async () => {}, sidebarClip);
  await t.page.keyboard.press("Escape");
  await t.sleep(250);
  await t.page.evaluate((id) => document.querySelector(`.sec-head[data-column="${id}"] .row-act[aria-label="这一栏的操作"]`)?.click(), folder.id);
  await t.page.waitForSelector(".menu-item", { timeout: 5000 }).catch(() => {});
  await t.page.evaluate(() => [...document.querySelectorAll(".menu-item")].find((item) => item.querySelector(".mi-label")?.textContent === "重命名")?.click());
  await waitFor(t, () => t.page.evaluate(() => Boolean(document.querySelector(".sec-head .row-rename"))), 3000);
  await t.page.mouse.move(900, 600);
  await both("column-rename", async () => {}, sidebarClip);
  await t.page.keyboard.press("Escape");
  await t.sleep(250);
  await renameTitle(t, `${docRow(folder, "Weekly notes.md")} .row-title`);
  await waitFor(t, () => t.page.evaluate(() => Boolean(document.querySelector(".row-rename"))), 3000);
  await t.page.mouse.move(900, 600);
  await both("english-row-rename", async () => {}, sidebarClip);
  await t.page.keyboard.press("Escape");
  await t.sleep(250);
  // A narrow window: a row's ···.
  await t.page.setViewport({ width: 760, height: 640, deviceScaleFactor: 2 });
  await t.sleep(500);
  await both("narrow-row-menu", async () => { await closeMenu(t); await moreOf(t, docRow(folder, "Weekly notes.md")); });
  await closeMenu(t);
  await t.page.setViewport({ width: 1280, height: 800, deviceScaleFactor: 2 });
  await t.sleep(400);

  // The desktop app's window: a row's ···, the 首页 tab's right click.
  await fakeDesktop(t);
  await context.openHome(t);
  await t.page.waitForSelector(`${section(folder)} .row.folder-doc`, { timeout: 15000 });
  const anyDoc = `${section(folder)} .row.folder-doc[data-path="Weekly notes.md"]`;
  for (const scheme of ["light", "dark"]) {
    await mood(t, scheme);
    await moreOf(t, anyDoc);
    await shoot(`desktop-row-menu-${scheme}`);
    await closeMenu(t);
    await rightClick(t, '.sb-page[data-page="home"]');
    await shoot(`desktop-home-menu-${scheme}`);
    await closeMenu(t);
  }
  await mood(t, "light");
  await topMenu("desktop-home-topbar-menu");
  // Two tabs (a Ctrl+click), then split (在右侧打开): the row's menu says 在左侧打开 or 在右侧打开 as the side is; a custom page renamed in its tab.
  await t.page.click('.sb-page[data-page="reading"]');
  await t.sleep(800);
  const press = async (row, key) => { const box = await t.page.evaluate((row) => { const rect = document.querySelector(`${row} .row-title`).getBoundingClientRect(); return { x: rect.left + 10, y: rect.top + rect.height / 2 }; }, row); if (key) await t.page.keyboard.down(key); await t.page.mouse.click(box.x, box.y); if (key) await t.page.keyboard.up(key); };
  await press(anyDoc, "Control");
  await t.sleep(1500);
  await both("desktop-two-tabs-row-menu", async () => { await closeMenu(t); await moreOf(t, docRow(folder, "草稿.txt")); });
  await closeMenu(t);
  await t.page.evaluate(() => [...document.querySelectorAll(".topbar .doc-tab")].find((tab) => tab.textContent.includes("读书"))?.click());
  await t.sleep(800);
  await t.page.click('.tb-right [aria-label="操作"]').catch(() => {});
  await t.page.waitForSelector(".menu-item", { timeout: 5000 }).catch(() => {});
  await t.page.evaluate(() => [...document.querySelectorAll(".menu-item")].find((item) => item.querySelector(".mi-label")?.textContent === "重命名")?.click());
  await t.sleep(500);
  await t.page.mouse.move(900, 600);
  await both("desktop-tab-rename");
  await t.page.keyboard.press("Escape");
  await t.sleep(300);
  await moreOf(t, docRow(folder, "草稿.txt"));
  await t.page.evaluate(() => [...document.querySelectorAll(".menu-item")].find((item) => item.querySelector(".mi-label")?.textContent === "在右侧打开")?.click());
  await t.sleep(2000);
  await both("desktop-split-row-menu", async () => { await closeMenu(t); await moreOf(t, anyDoc); });
  await closeMenu(t);
  await t.page.evaluate(() => sessionStorage.setItem("test:browser", "1"));
  // English: a row's menu, a conversion's toast.
  await context.openHome(t);
  await t.page.waitForSelector(`${section(folder)} .row.folder-doc`, { timeout: 15000 });
  const settings = async (label) => {
    await pickLanguage(t, label); // 设置 › 界面语言 › English or 简体中文
    await t.sleep(800);
  };
  await settings("English");
  await t.page.waitForFunction(() => document.documentElement.lang === "en", { timeout: 20000 }).catch(() => {});
  await t.sleep(800);
  await both("english-row-menu", async () => { await closeMenu(t); await moreOf(t, docRow(folder, "Weekly notes.md")); });
  await closeMenu(t);
  await renameTitle(t, `${docRow(folder, "Weekly notes.md")} .row-title`);
  await waitFor(t, () => t.page.evaluate(() => Boolean(document.querySelector(".row-rename"))), 3000);
  await t.page.keyboard.press("End");
  for (let at = 0; at < 2; at++) await t.page.keyboard.press("Backspace");
  await t.page.keyboard.type("png");
  await t.page.keyboard.press("Enter");
  await t.sleep(1200);
  await both("english-kept-toast");
  await settings("中文");
  await t.page.setViewport({ width: 1280, height: 900, deviceScaleFactor: 1 });
}

const exists = (file) => fs.stat(file).then(() => true, () => false);
const NEW_TAB = ["在新标签页打开", "在新标签页中打开"];
// The menu open now, by its rows: an item's label, "—" a line, "head:" a head (what its groups look like).
const menuShape = (t) => t.page.evaluate(() => [...document.querySelectorAll(".menu:last-of-type .menu-head, .menu:last-of-type .menu-item, .menu:last-of-type .menu-sep")]
  .filter((node) => getComputedStyle(node).display !== "none").map((node) => (node.classList.contains("menu-sep") ? "—" : node.classList.contains("menu-head") ? `head:${node.textContent}` : node.querySelector(".mi-label")?.textContent ?? "")));
// A menu's rows as they ought to be: no line first or last, none after another or after a head.
const tidyShape = (shape) => shape.length > 0 && shape[0] !== "—" && shape.at(-1) !== "—" && shape.every((each, at) => each !== "—" || (shape[at - 1] !== "—" && !shape[at - 1]?.startsWith("head:")));
const toastNow = (t) => t.page.evaluate(() => {
  const toast = [...document.querySelectorAll(".toast.show")].at(-1);
  if (!toast) return null;
  return { text: toast.querySelector(".toast-text")?.firstChild?.textContent ?? toast.querySelector("span")?.textContent ?? "", detail: toast.querySelector(".toast-detail")?.textContent ?? null, button: toast.querySelector("button")?.textContent ?? null };
});
const clickToast = (t, words) => t.page.evaluate((words) => [...document.querySelectorAll(".toast.show button")].find((node) => node.textContent === words)?.click(), words);
const dialogNow = (t) => t.page.evaluate(() => {
  const dialog = document.querySelector(".dialog");
  return dialog ? { title: dialog.querySelector(".dialog-title")?.textContent ?? "", message: dialog.querySelector(".dialog-message")?.textContent ?? "", buttons: [...dialog.querySelectorAll(".dialog-btn")].map((button) => button.textContent) } : null;
});
const clickDialog = (t, text) => t.page.evaluate((text) => [...document.querySelectorAll(".dialog .dialog-btn")].find((button) => button.textContent === text)?.click(), text);
const rowsOf = (t, folder) => t.page.evaluate((selector) => [...document.querySelectorAll(`${selector} .row.folder-doc`)].map((row) => row.dataset.path), section(folder));
const idOfRow = (t, selector) => t.page.evaluate((selector) => document.querySelector(selector)?.dataset.id ?? null, selector);
const fieldNow = (t) => t.page.evaluate(() => { const field = document.querySelector(".row-rename"); return field ? { value: field.value, from: field.selectionStart, to: field.selectionEnd, focused: document.activeElement === field } : null; });
// A name typed into a document row's box (F2 on it): the box's words replaced whole, Enter.
async function renameTo(t, waitFor, row, name) {
  await renameTitle(t, `${row} .row-title`);
  t.check(await waitFor(t, async () => (await fieldNow(t))?.focused === true, 3000), `the box of ${row}`);
  await t.page.keyboard.down("Control");
  await t.page.keyboard.press("a");
  await t.page.keyboard.up("Control");
  await t.page.keyboard.type(name);
  await t.page.keyboard.press("Enter");
}

// treeMenusNoNewTab: 在新标签页打开 gone from every sidebar row's menu and from the 首页 tab's (the user's 2026-12-16: 去掉左侧页面树的
// 更多按钮选项卡里面的“在新标签页打开”的选项，“首页”的右键选项卡也是), the desktop app's 在新标签页中打开 with it: a document's row (its ···
// and its right click), a folder's, a favorite's, the 首页 tab and another page's (a right click); in the desktop app's window (在右侧打开
// and 在新窗口中打开 kept, in that order); in a browser 在右侧打开 alone (the user's 2026-12-17, item 54: 彻底删掉网页版菜单里的「在新标签页打开」
// ……只留「在右侧打开」; item 46 had put a browser's tab there); no menu left with a line first, last or doubled.
// The top bar's ··· of a custom page: 在右侧打开, 在新标签页打开 in a browser, 在右侧打开, 在新标签页中打开, 在新窗口中打开 in the desktop app (not
// in item 54). Ctrl+click on a row and the middle button on the 首页 tab still open a new tab there.
export async function treeMenusNoNewTab(t, context) {
  const { waitFor, openHome, workbenchPost } = context;
  t.gallery("page", "new", "home", "首页");
  t.gallery("page", "new", "reading", "读书");
  await t.restart();
  const folder = await makeFolder(t, context, "menus", { "会议纪要.md": "# 会议纪要\n", "周报.html": "<!DOCTYPE html>\n<html lang=\"zh-CN\">\n<head>\n<meta charset=\"utf-8\">\n<meta name=\"gallery:format\" content=\"1\">\n<title>周报</title>\n</head>\n<body>\n<main class=\"doc-page\"><header class=\"doc-header\"><h1 class=\"doc-title\">周报</h1></header><p>正文。</p></main>\n</body>\n</html>\n", "资料/附录.md": "# 附录\n" });
  const FAV = '.section[data-section="fav"]';
  try {
    await t.page.waitForSelector(docRow(folder, "会议纪要.md"), { timeout: 15000 });
    // Starred, so that 收藏 has its row.
    await t.page.$eval(docRow(folder, "会议纪要.md"), async el => (await import("/src/workbench/app/workspace/commands.ts")).toggleFavorite(el.dataset.id));
    t.check(await waitFor(t, () => t.page.evaluate((area) => Boolean(document.querySelector(`${area} .row`)), FAV), 8000), "starred: its row in 收藏");
    const TOP = "首页's top bar ···";
    const check = async (where, labels, shape, desktop) => {
      if (where !== TOP && desktop) t.check(!labels.some((label) => NEW_TAB.includes(label)), `${where}: no 在新标签页打开`, JSON.stringify(labels));
      if (where !== TOP && !desktop) t.check(!labels.some((label) => NEW_TAB.includes(label)), `${where}: no 在新标签页打开 in a browser either`, JSON.stringify(labels));
      t.check(tidyShape(shape), `${where}: its lines between groups alone`, JSON.stringify(shape));
    };
    const menus = async (desktop) => {
      const seen = {};
      const row = async (where, open) => {
        const labels = await open();
        const shape = await menuShape(t);
        await check(where, labels, shape, desktop);
        seen[where] = labels;
        await closeMenu(t);
      };
      await row("a Markdown file's ···", () => moreOf(t, docRow(folder, "会议纪要.md")));
      await row("its right click", () => rightClick(t, `${docRow(folder, "会议纪要.md")} .row-title`));
      await row("a Gallery document's ···", () => moreOf(t, docRow(folder, "周报.html")));
      await row("a folder's ···", () => moreOf(t, `${section(folder)} .row.folder-dir[data-path="资料"]`));
      await row("a favorite's ···", () => moreOf(t, `${FAV} .row`));
      await row("the 首页 tab's right click", () => rightClick(t, '.sb-page[data-page="home"]'));
      await row("another page's right click", () => rightClick(t, '.sb-page[data-page="reading"]'));
      // The custom page's top bar ···: the same items as its tab's (one function, pageMenuEntries).
      await t.page.click('.sb-page[data-page="home"]');
      t.check(await waitFor(t, () => t.page.evaluate(() => document.querySelector('.sb-page[data-page="home"]')?.classList.contains("selected") && Boolean(document.querySelector('.tb-right [aria-label="操作"]'))), 10000), "首页 open");
      await t.sleep(500);
      await row(TOP, async () => {
        await t.page.click('.tb-right [aria-label="操作"]');
        await t.page.waitForSelector(".menu-item", { timeout: 5000 });
        await t.sleep(250);
        const labels = await menuLabels(t);
        t.check(labels.includes("新建页面") && labels.includes("移到回收区"), "the custom page's own menu (pageMenuEntries)", JSON.stringify(labels));
        return labels;
      });
      for (const [where, labels] of Object.entries(seen)) {
        const elsewhere = labels.filter((label) => ["在右侧打开", "在左侧打开", "在新窗口中打开", ...NEW_TAB].includes(label));
        if (where === TOP) {
          const want = desktop ? ["在右侧打开", "在新标签页中打开", "在新窗口中打开"] : ["在右侧打开", "在新标签页打开"];
          t.check(JSON.stringify(elsewhere) === JSON.stringify(want) && labels.indexOf(want.at(-1)) === labels.indexOf(want[0]) + want.length - 1, `${desktop ? "the desktop app" : "the browser"}, ${where}: ${want.join(", ")} kept`, JSON.stringify(labels));
        } else if (!desktop && where === "a folder's ···") t.check(elsewhere.length === 0, `the browser, ${where}: nothing opening it elsewhere`, JSON.stringify(labels));
        else if (!desktop) t.check(JSON.stringify(elsewhere) === '["在右侧打开"]', `the browser, ${where}: 在右侧打开 alone`, JSON.stringify(labels));
        else if (where !== "a folder's ···") t.check(JSON.stringify(elsewhere) === '["在右侧打开","在新窗口中打开"]' && labels.indexOf("在新窗口中打开") === labels.indexOf("在右侧打开") + 1, `the desktop app, ${where}: 在右侧打开, 在新窗口中打开`, JSON.stringify(labels));
      }
      return seen;
    };
    const browser = await menus(false);
    t.check(JSON.stringify(browser["the 首页 tab's right click"]) === '["重命名","更换图标","复制路径","在文件夹中显示","在右侧打开","新建页面","移到回收区"]', "the browser, the 首页 tab: 重命名, 更换图标, 复制路径, 在文件夹中显示, 在右侧打开 / 新建页面 / 移到回收区", JSON.stringify(browser["the 首页 tab's right click"]));

    // The desktop app's window.
    await fakeDesktop(t);
    await openHome(t);
    await t.page.waitForSelector(docRow(folder, "会议纪要.md"), { timeout: 15000 });
    t.check(await t.page.evaluate(() => Boolean(window.galleryDesktop)), "the desktop app's window now");
    await menus(true);
    // A new tab the other ways: Ctrl+click on a row, the middle button on the 首页 tab.
    const tabs = () => t.page.evaluate(() => document.querySelectorAll(".topbar .doc-tab").length);
    await t.page.click('.sb-page[data-page="reading"]');
    await t.sleep(600);
    const box = await t.page.evaluate((row) => { const rect = document.querySelector(`${row} .row-title`).getBoundingClientRect(); return { x: rect.left + 10, y: rect.top + rect.height / 2 }; }, docRow(folder, "会议纪要.md"));
    await t.page.keyboard.down("Control");
    await t.page.mouse.click(box.x, box.y);
    await t.page.keyboard.up("Control");
    t.check(await waitFor(t, async () => (await tabs()) === 2, 8000), "Ctrl+click on a row: a second tab", String(await tabs()));
    const home = await t.page.evaluate(() => { const rect = document.querySelector('.sb-page[data-page="home"]').getBoundingClientRect(); return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }; });
    await t.page.mouse.click(home.x, home.y, { button: "middle" });
    t.check(await waitFor(t, async () => (await tabs()) === 3, 8000), "the middle button on the 首页 tab: a third", String(await tabs()));
  } finally {
    await t.page.evaluate(() => sessionStorage.setItem("test:browser", "1")).catch(() => {});
    await workbenchPost(t, "folder-remove", { id: folder.id }).catch(() => {});
    await t.page.evaluate(() => { localStorage.removeItem("gallery/workbench:favorites"); localStorage.removeItem("gallery/workbench:favorites:synced"); }).catch(() => {});
    await fs.rm(path.join(t.root, "data", "favorites.json"), { force: true });
  }
}

// renameConverts: a document's rename with another extension (the user's 2026-12-16: 重命名的时候是可以修改后缀的……如果修改后是支持转换的
// 格式，那就一起转换了; docs/folders.md "A rename that converts"): 会议纪要.md typed 会议纪要.txt (its stem kept: End, two Backspaces,
// "txt") converted with no question, 会议纪要.txt in its place, the original in the bin, the toast 已转换为文本（TXT） with 撤销; 撤销 the
// original back by its name and id, the .txt gone. A Gallery document typed with a new stem and .md: Escape dismisses the warning
// and leaves its bytes, name and row unchanged. 转换 uses the name typed. A Markdown file open with words typed and not saved yet,
// renamed .txt: the words in the text, the tab following it. A name of a format it does not convert into (.pdf): the extension as it was, the stem renamed, the
// toast saying why; a dot that reads as words of the name (one Gallery does not know, .foo; a code file's, Node.js): the name typed, its own
// extension after it, nothing said; a name taken: nothing done, said. A file other documents link to (the review of 2026-12-16): asked as a
// rename asks, 一并更新 the link written to the new name and said under the toast with the history left on the original, 撤销 writing it back;
// the lossy dialog names the old name and the new.
export async function renameConverts(t, context) {
  const { waitFor, workbenchPost } = context;
  const GALLERY = (title, body) => `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="gallery:format" content="1">
<title>${title}</title>
</head>
<body>
<main class="doc-page" data-doc-id="draft">
  <header class="doc-header"><h1 class="doc-title">${title}</h1></header>
${body}
</main>
</body>
</html>
`;
  const rich = GALLERY("周报", '  <h2>第一行<br>第二行</h2>\n  <aside class="doc-callout"><p>记得周五前交。</p></aside>');
  const folder = await makeFolder(t, context, "renamed", { "会议纪要.md": "# 会议纪要\n\n周一的会。\n", "周报.html": rich, "草稿.md": "# 草稿\n\n第一段\n", "备注.md": "# 备注\n", "已有.txt": "x\n", "其他.md": "# 其他\n", "甲.md": "# 甲\n\n一段。\n", "乙.md": "# 乙\n\n见 [甲](甲.md)。\n" });
  const bin = path.join(t.root, "system-trash", "files");
  const at = (name) => path.join(folder.root, name);
  try {
    await t.page.waitForSelector(docRow(folder, "会议纪要.md"), { timeout: 15000 });
    // Lossless: the stem kept, the extension changed as one would (End, two Backspaces, "txt").
    const note = await idOfRow(t, docRow(folder, "会议纪要.md"));
    const before = await rowsOf(t, folder);
    await renameTitle(t, `${docRow(folder, "会议纪要.md")} .row-title`);
    t.check(await waitFor(t, async () => (await fieldNow(t))?.focused === true, 3000), "its box");
    const field = await fieldNow(t);
    t.check(field?.value === "会议纪要.md" && field.from === 0 && field.to === 4, "its whole name in the box, the stem selected", JSON.stringify(field));
    await t.page.keyboard.press("End");
    for (let i = 0; i < 2; i++) await t.page.keyboard.press("Backspace");
    await t.page.keyboard.type("txt");
    t.check((await fieldNow(t))?.value === "会议纪要.txt", "typed: 会议纪要.txt", JSON.stringify(await fieldNow(t)));
    await t.page.keyboard.press("Enter");
    t.check(await waitFor(t, () => exists(at("会议纪要.txt")), 10000), "Enter: 会议纪要.txt written");
    t.check(await fs.readFile(at("会议纪要.txt"), "utf8") === "# 会议纪要\n\n周一的会。\n", "its bytes as they were (lossless)");
    t.check(await waitFor(t, async () => !(await exists(at("会议纪要.md"))) && (await exists(path.join(bin, "会议纪要.md"))), 8000), "the original in the system's bin");
    t.check(!(await exists(at("会议纪要.txt.md"))) && !(await exists(at("会议纪要 2.txt"))), "no 会议纪要.txt.md (the extension once put back), no ' 2'");
    t.check(!(await t.page.$(".dialog")), "no question (nothing lost)");
    t.check(await waitFor(t, async () => (await toastNow(t))?.text === "已转换为文本（TXT）" && (await toastNow(t))?.button === "撤销", 5000), "the toast with 撤销", JSON.stringify(await toastNow(t)));
    t.check(await waitFor(t, async () => JSON.stringify(await rowsOf(t, folder)) === JSON.stringify(before.map((each) => (each === "会议纪要.md" ? "会议纪要.txt" : each))), 8000), "its row where the original's was", JSON.stringify(await rowsOf(t, folder)));
    // It was open (the double click's first click opened it): the tab follows it, the text's page drawn with its words.
    const textShown = async () => {
      for (const frame of t.page.frames()) {
        if (frame.isDetached()) continue;
        try {
          if (await frame.evaluate(() => document.title === "会议纪要.txt" && (document.querySelector(".cm-content")?.textContent ?? "").includes("会议纪要"))) return true;
        } catch {} // a frame taken away meanwhile
      }
      return false;
    };
    t.check(await waitFor(t, textShown, 15000), "the tab on 会议纪要.txt, its text page drawn", JSON.stringify(t.page.frames().map((each) => each.url())));
    await clickToast(t, "撤销");
    t.check(await waitFor(t, async () => (await exists(at("会议纪要.md"))) && !(await exists(at("会议纪要.txt"))), 8000), "撤销: 会议纪要.md back, 会议纪要.txt gone (one step)");
    t.check(await waitFor(t, async () => (await idOfRow(t, docRow(folder, "会议纪要.md"))) === note, 8000), "with its id");
    t.check(await waitFor(t, async () => (await toastNow(t))?.text === "已撤销转换", 5000), "said", JSON.stringify(await toastNow(t)));

    // Lossy: a Gallery document named anew with .md, asked first.
    // The simulated system bin survives between scenarios and may hold an earlier 周报.html.
    const binState = async () => JSON.stringify({
      files: (await fs.readdir(bin)).sort(),
      original: await fs.readFile(path.join(bin, "周报.html"), "utf8").catch(error => {
        if (error.code !== "ENOENT") throw error;
        return null;
      }),
    });
    const binBefore = await binState();
    const ask = async () => {
      await renameTo(t, waitFor, docRow(folder, "周报.html"), "周报 定稿.md");
      await t.page.waitForSelector(".dialog", { timeout: 8000 }).catch(() => {});
      return dialogNow(t);
    };
    const rows = await rowsOf(t, folder);
    const dialog = await ask();
    t.check(dialog?.title === "转换为 Markdown 会丢掉一些内容" && JSON.stringify(dialog.buttons) === '["转换"]', "the same warning and single 转换 action as in the conversion menu", JSON.stringify(dialog));
    t.check(dialog?.message === "「周报.html」改名为「周报 定稿.md」并转换以后，下面这些不会照原样保留。原文件会移到系统回收站。", "the dialog names the old name and the new", JSON.stringify(dialog));
    await cancelConversion(t, "Escape");
    const unchanged = await fs.readFile(at("周报.html"), "utf8");
    t.check(unchanged === rich, "Escape leaves the original bytes in place", JSON.stringify(unchanged));
    t.check(!(await exists(at("周报 定稿.md"))) && !(await exists(at("周报.md"))), "Escape creates no Markdown file");
    t.check(await binState() === binBefore, "Escape adds nothing to the bin and preserves any earlier copy");
    t.check(JSON.stringify(await rowsOf(t, folder)) === JSON.stringify(rows), "its row and name as they were", JSON.stringify(await rowsOf(t, folder)));
    const again = await ask();
    t.check(again?.message === dialog?.message && Boolean(again?.message), "the same rename needs confirmation again", JSON.stringify(again));
    await clickDialog(t, "转换");
    t.check(await waitFor(t, () => exists(at("周报 定稿.md")), 10000), "转换: the file of the name typed");
    t.check((await fs.readFile(at("周报 定稿.md"), "utf8")).includes("记得周五前交。"), "its words in it");
    t.check(await waitFor(t, async () => !(await exists(at("周报.html"))), 8000), "the original in the bin");
    t.check(await waitFor(t, async () => (await toastNow(t))?.text === "已转换为 Markdown", 5000), "its toast", JSON.stringify(await toastNow(t)));

    // Words typed in a file open and not saved yet: saved first, in what it converts into (a Markdown file into a text, the same bytes).
    await t.page.click(`${docRow(folder, "草稿.md")} .row-title`);
    const draft = (await idOfRow(t, docRow(folder, "草稿.md")))?.split("/").pop(); // the row's id is its slug, ~<folder>/<file id>
    let frame = null;
    t.check(await waitFor(t, async () => {
      frame = null;
      for (const each of t.page.frames()) {
        if (each.isDetached() || !each.url().includes(`/~${folder.id}/generated/${draft}.html`)) continue;
        const element = await each.frameElement().catch(() => null);
        const shown = element && (await element.evaluate((node) => node.isConnected && !node.hasAttribute("data-pending")).catch(() => false));
        if (shown && (await each.evaluate(() => Boolean(document.querySelector("[data-doc-ready]")) && document.documentElement.hasAttribute("data-ge-save")).catch(() => false))) frame = each;
      }
      return Boolean(frame);
    }, 15000), "草稿.md open, its page editing", JSON.stringify({ draft, frames: t.page.frames().map((each) => each.url()) }));
    if (!frame) return;
    // The caret at the end of 第一段 (as the harness's t.caret, in the frame), then typed: the page's save is within its wait.
    t.check(await frame.evaluate(() => {
      const host = [...document.querySelectorAll("[data-ge-block], [data-ge-new]")].find((node) => node.textContent.includes("第一段") && node.getClientRects().length > 0);
      if (!host) return false;
      globalThis.__galleryPrepareNear?.(host);
      host.focus();
      const walker = document.createTreeWalker(host, NodeFilter.SHOW_TEXT);
      for (let node; (node = walker.nextNode());) {
        if (!node.data.includes("第一段")) continue;
        const range = document.createRange();
        range.setStart(node, node.data.indexOf("第一段") + 3);
        range.collapse(true);
        getSelection().removeAllRanges();
        getSelection().addRange(range);
        return true;
      }
      return false;
    }), "the caret after 第一段");
    await t.page.keyboard.type("还没存的字");
    const state = await frame.evaluate(() => document.documentElement.getAttribute("data-ge-save"));
    await renameTo(t, waitFor, docRow(folder, "草稿.md"), "草稿.txt");
    t.check(await waitFor(t, () => exists(at("草稿.txt")), 15000), "renamed .txt: 草稿.txt written", `its page was ${state}`);
    t.check((await fs.readFile(at("草稿.txt"), "utf8").catch(() => "")) === "# 草稿\n\n第一段还没存的字\n", "the words typed in it (saved first)", await fs.readFile(at("草稿.txt"), "utf8").catch(() => ""));
    t.check(await waitFor(t, async () => !(await exists(at("草稿.md"))), 8000), "the original in the bin");
    t.check(await waitFor(t, () => t.page.evaluate((row) => document.querySelector(row)?.classList.contains("selected") ?? false, docRow(folder, "草稿.txt")), 10000), "the tab follows the new file, its row selected");

    // An extension Gallery knows that a Markdown file does not convert into: the extension as it was, said why.
    await renameTo(t, waitFor, docRow(folder, "备注.md"), "备注.pdf");
    t.check(await waitFor(t, async () => (await toastNow(t))?.text === "「备注.md」不能转换成 .pdf，只能转换成 .html、.txt；扩展名没改", 5000), "said: 不能转换成 .pdf", JSON.stringify(await toastNow(t)));
    await t.sleep(800);
    t.check((await exists(at("备注.md"))) && !(await exists(at("备注.pdf"))) && !(await exists(at("备注.pdf.md"))), "备注.md as it was");
    await renameTo(t, waitFor, docRow(folder, "备注.md"), "备忘.pdf");
    t.check(await waitFor(t, () => exists(at("备忘.md")), 8000) && !(await exists(at("备注.md"))), "another stem with .pdf: renamed 备忘.md, the extension as it was");
    t.check(await waitFor(t, async () => (await toastNow(t))?.text?.startsWith("「备注.md」不能转换成 .pdf"), 5000), "said", JSON.stringify(await toastNow(t)));
    // Words of the name (one Gallery does not know, a code file's): the name typed, its own extension after it, nothing said.
    await t.sleep(6500); // the toast before gone
    await renameTo(t, waitFor, docRow(folder, "备忘.md"), "备忘.foo");
    t.check(await waitFor(t, () => exists(at("备忘.foo.md")), 8000), "备忘.foo: 备忘.foo.md, as a rename always did");
    await renameTo(t, waitFor, docRow(folder, "备忘.foo.md"), "Node.js");
    t.check(await waitFor(t, () => exists(at("Node.js.md")), 8000), "Node.js: Node.js.md, never cut to Node.md");
    t.check(!(await exists(at("Node.md"))), "no Node.md");
    t.check(!(await toastNow(t)), "nothing said of either", JSON.stringify(await toastNow(t)));
    // A name taken: nothing done, said.
    await renameTo(t, waitFor, docRow(folder, "其他.md"), "已有.txt");
    t.check(await waitFor(t, async () => (await toastNow(t))?.text?.includes("这个文件夹里已经有「已有.txt」了"), 8000), "a name taken: said", JSON.stringify(await toastNow(t)));
    t.check((await fs.readFile(at("已有.txt"), "utf8")) === "x\n" && (await exists(at("其他.md"))) && !(await exists(at("已有 2.txt"))), "nothing changed, nothing written over");

    // Links to it: asked as a rename asks; 一并更新 writes them, said under the toast with the history left on the original; 撤销 writes them back.
    await t.sleep(6500);
    await renameTo(t, waitFor, docRow(folder, "甲.md"), "丙.txt");
    await t.page.waitForSelector(".dialog", { timeout: 8000 }).catch(() => {});
    const links = await dialogNow(t);
    t.check(links?.title === "有 1 篇文档引用了它，要一并更新链接吗？" && JSON.stringify(links.buttons) === '["只改名","一并更新"]', "asked of its links, as a rename", JSON.stringify(links));
    t.check(!(await exists(at("丙.txt"))) && (await exists(at("甲.md"))), "asked: nothing done yet");
    await clickDialog(t, "一并更新");
    t.check(await waitFor(t, () => exists(at("丙.txt")), 10000), "一并更新: 丙.txt written");
    t.check(await waitFor(t, async () => (await fs.readFile(at("乙.md"), "utf8")) === "# 乙\n\n见 [甲](丙.txt)。\n", 8000), "乙.md's link to the new name", await fs.readFile(at("乙.md"), "utf8"));
    t.check(await waitFor(t, async () => (await toastNow(t))?.text === "已转换为文本（TXT）" && (await toastNow(t))?.detail?.startsWith("更新了 1 篇文档里的链接"), 5000), "the toast says the link updated", JSON.stringify(await toastNow(t)));
    await clickToast(t, "撤销");
    t.check(await waitFor(t, async () => (await exists(at("甲.md"))) && !(await exists(at("丙.txt"))), 8000), "撤销: 甲.md back");
    t.check(await waitFor(t, async () => (await fs.readFile(at("乙.md"), "utf8")) === "# 乙\n\n见 [甲](甲.md)。\n", 8000), "撤销: the link written back", await fs.readFile(at("乙.md"), "utf8"));
  } finally {
    await workbenchPost(t, "folder-remove", { id: folder.id }).catch(() => {});
  }
}

// How many device pixels differ between two screenshots of the same clip (decoded by the page's own canvas), and how far the ink's
// centre moved down (dy, in device pixels): what a word one pixel lower shows.
const apartOf = (page, a, b) => page.evaluate(async (a, b) => {
  const load = (data) => new Promise((resolve, reject) => { const image = new Image(); image.onload = () => resolve(image); image.onerror = reject; image.src = `data:image/png;base64,${data}`; });
  const [one, two] = await Promise.all([load(a), load(b)]);
  if (one.width !== two.width || one.height !== two.height) return { apart: -1, dy: null };
  const pixels = (image) => { const canvas = document.createElement("canvas"); canvas.width = image.width; canvas.height = image.height; const context = canvas.getContext("2d"); context.drawImage(image, 0, 0); return context.getImageData(0, 0, image.width, image.height).data; };
  const [p, q] = [pixels(one), pixels(two)];
  const centre = (data) => { let sum = 0, weight = 0; for (let y = 0; y < one.height; y++) for (let x = 0; x < one.width; x++) { const i = (y * one.width + x) * 4; const ink = Math.abs(data[i] - data[0]) + Math.abs(data[i + 1] - data[1]) + Math.abs(data[i + 2] - data[2]); sum += ink * y; weight += ink; } return weight ? sum / weight : 0; };
  let apart = 0;
  for (let i = 0; i < p.length; i += 4) if (Math.abs(p[i] - q[i]) + Math.abs(p[i + 1] - q[i + 1]) + Math.abs(p[i + 2] - q[i + 2]) > 6) apart += 1;
  return { apart, dy: Math.round((centre(q) - centre(p)) * 100) / 100 };
}, a, b);
// Where a row's words are, at rest (a Range over the title's own text, its extension's span apart) or while renaming (a Range over
// the field's text, cut where the stem ends).
const wordBoxes = (page, row, stem) => page.evaluate((row, stem) => {
  const box = (range) => { const rect = range.getBoundingClientRect(); return { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom }; };
  const field = document.querySelector(`${row} .row-rename`);
  const words = field ? field.firstChild : document.querySelector(`${row} .row-title`)?.firstChild;
  if (!words || words.nodeType !== Node.TEXT_NODE) return null;
  const range = document.createRange();
  range.setStart(words, 0);
  range.setEnd(words, Math.min(stem, words.length));
  const out = { stem: box(range), ext: null, scale: devicePixelRatio };
  if (field && words.length > stem) { range.setStart(words, stem); range.setEnd(words, words.length); out.ext = box(range); }
  const ext = !field && document.querySelector(`${row} .row-title .row-ext`);
  if (ext) { range.selectNodeContents(ext); out.ext = box(range); }
  return out;
}, row, stem);
const moved = (a, b) => (a && b ? Math.max(Math.abs(a.left - b.left), Math.abs(a.top - b.top), Math.abs(a.right - b.right), Math.abs(a.bottom - b.bottom)) : Infinity);

// renameSteady: the words do not move when a row's title becomes its rename field (the user's 2026-12-16: 重命名的时候，标题文字仍然会有一个
// 向下偏移一两个像素的感觉，这个还是得修; docs/workbench.md "The title is content"), at the device scales a screen has (1, 1.25, 1.5, 2: a
// Chrome of `--force-device-scale-factor` each, as a screen's scale draws), light and dark, a Chinese name with an extension, an
// English one, a folder's (none): the words' boxes (a Range over the title, then over the field) within 0.5 px each side, the
// extension's too, and the stem's pixels the same (the rows' fill held the same both times; the extension is dimmer at rest). The
// same of a column's head (its ··· › 重命名; the visual check of 2026-12-16 found its words a device pixel higher at 1.5 and 2), its
// field's look apart (the toggle's box filled --fill, its words --texPri, as a renaming row's; made the label's for the pixels), and of
// a custom page's tab in the desktop app's top bar with two tabs (its ··· › 重命名; a device pixel higher at 1.25 and 1.5 before).
export async function renameSteady(t, context) {
  const { waitFor } = context;
  t.gallery("page", "new", "reading", "读书");
  await t.restart();
  const folder = await makeFolder(t, context, "steady", { "会议纪要.md": "# 会议纪要\n", "Weekly notes.md": "# Weekly\n", "资料/附录.md": "# 附录\n" });
  await t.page.waitForSelector(docRow(folder, "会议纪要.md"), { timeout: 15000 });
  const rows = [
    { label: "会议纪要.md", row: docRow(folder, "会议纪要.md"), stem: 4, open: true },
    { label: "Weekly notes.md", row: docRow(folder, "Weekly notes.md"), stem: 12, open: true },
    { label: "the folder 资料", row: `${section(folder)} .row.folder-dir[data-path="资料"]`, stem: 2 },
  ];
  const seen = [];
  for (const scale of [1, 1.25, 1.5, 2]) {
    await t.withScale(scale, async (page) => {
      await page.evaluate(() => document.fonts.ready);
      // The rows' own fill the same at rest and while renaming (a renaming row is filled as the open one): what the pixels compare is the words.
      await page.addStyleTag({ content: ".sidebar .row, .sidebar .row.renaming, .sidebar .row.selected, .sidebar .row:hover { background: transparent !important; } .row-new { display: none !important; }" });
      for (const scheme of ["light", "dark"]) {
        await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }, { name: "prefers-reduced-motion", value: "reduce" }]);
        await new Promise((resolve) => setTimeout(resolve, 300));
        for (const each of rows) {
          const where = `${scale}x ${scheme} ${each.label}`;
          await page.waitForSelector(each.row, { timeout: 20000 });
          // A document's row opened first: its title in the open row's colour, as a renaming row's (a folder's is the same open or not).
          if (each.open) {
            await page.click(`${each.row} .row-title`);
            await page.waitForFunction((row) => document.querySelector(row)?.classList.contains("selected"), { timeout: 10000 }, each.row).catch(() => {});
            await new Promise((resolve) => setTimeout(resolve, 1000));
          }
          await page.mouse.move(900, 700);
          await new Promise((resolve) => setTimeout(resolve, 250));
          const rest = await wordBoxes(page, each.row, each.stem);
          if (!rest) { t.fail(`${where}: its words at rest`); continue; }
          const clip = { x: Math.floor(rest.stem.left), y: Math.floor(rest.stem.top) - 2, width: Math.max(1, Math.floor(rest.stem.right) - Math.floor(rest.stem.left)), height: Math.ceil(rest.stem.bottom - rest.stem.top) + 4 };
          const before = await page.screenshot({ clip, encoding: "base64" });
          const point = await page.evaluate((row) => { const rect = document.querySelector(`${row} .row-title`).getBoundingClientRect(); return { x: rect.left + Math.min(8, rect.width / 2), y: rect.top + rect.height / 2 }; }, each.row);
          // F2 on the row (a double click opens a tab since the user's 2026-12-17, item 56)
          await page.mouse.click(point.x, point.y);
          await new Promise((resolve) => setTimeout(resolve, 150));
          await page.keyboard.press("F2");
          const came = await page.waitForSelector(`${each.row} .row-rename`, { timeout: 5000 }).then(() => true, () => false);
          if (!came) { t.fail(`${where}: its field`); continue; }
          // The caret and the selection out of the picture: the words alone.
          await page.evaluate(() => { const field = document.querySelector(".row-rename"); field.style.caretColor = "transparent"; getSelection().removeAllRanges(); field.scrollLeft = 0; });
          await page.mouse.move(900, 700);
          await new Promise((resolve) => setTimeout(resolve, 250));
          const during = await wordBoxes(page, each.row, each.stem);
          const after = await page.screenshot({ clip, encoding: "base64" });
          const pixels = await apartOf(page, before, after);
          const stemMoved = moved(rest.stem, during?.stem);
          const extMoved = rest.ext ? Math.max(Math.abs(rest.ext.left - (during?.ext?.left ?? Infinity)), Math.abs(rest.ext.top - (during?.ext?.top ?? Infinity)), Math.abs(rest.ext.bottom - (during?.ext?.bottom ?? Infinity))) : 0;
          seen.push(`${where}: ${stemMoved.toFixed(3)} / ${extMoved.toFixed(3)} px, ${pixels.apart} pixels apart, dy ${pixels.dy}`);
          t.check(rest.scale === scale, `${where}: drawn at ${scale}x`, String(rest.scale));
          t.check(stemMoved < 0.5, `${where}: the stem's words within 0.5 px`, JSON.stringify({ rest: rest.stem, during: during?.stem }));
          t.check(extMoved < 0.5, `${where}: the extension's too`, JSON.stringify({ rest: rest.ext, during: during?.ext }));
          t.check(pixels.apart === 0, `${where}: the stem's pixels the same`, JSON.stringify(pixels));
          await page.keyboard.press("Escape");
          await page.waitForFunction(() => !document.querySelector(".row-rename"), { timeout: 5000 }).catch(() => {});
        }
        // The column's head.
        await steadyField(t, page, {
          where: `${scale}x ${scheme} the column's head`, scale, seen,
          words: `.sec-head[data-column="${folder.id}"] .sec-label`, field: `.sec-head[data-column="${folder.id}"] .row-rename`,
          open: async () => {
            await page.evaluate((head) => document.querySelector(`${head} .row-act[aria-label="这一栏的操作"]`)?.click(), `.sec-head[data-column="${folder.id}"]`);
            await page.waitForSelector(".menu-item", { timeout: 5000 });
            await page.evaluate(() => [...document.querySelectorAll(".menu-item")].find((item) => item.querySelector(".mi-label")?.textContent === "重命名")?.click());
          },
          look: async (labelColor) => {
            const look = await page.evaluate((head) => {
              const probe = document.createElement("div");
              probe.style.cssText = "background: var(--fill); color: var(--texPri)";
              document.querySelector(".sidebar").append(probe);
              const want = getComputedStyle(probe);
              const out = { want: [want.backgroundColor, want.color], got: [`${head}.renaming .sec-toggle`, `${head} .row-rename`].map((selector, at) => { const node = document.querySelector(selector); return node ? getComputedStyle(node)[at ? "color" : "backgroundColor"] : null; }) };
              probe.remove();
              return out;
            }, `.sec-head[data-column="${folder.id}"]`);
            t.check(JSON.stringify(look.got) === JSON.stringify(look.want), `${scale}x ${scheme} the column's head: its field filled --fill, its words --texPri, as a renaming row's`, JSON.stringify(look));
            // For the pixels: the label's own colour, no fill.
            return page.addStyleTag({ content: `.sec-head.renaming .sec-toggle { background: transparent !important; } .sec-head .row-rename { color: ${labelColor} !important; }` });
          },
        });
      }
      // A custom page's tab in the desktop app's top bar, two tabs open (读书 and a document).
      await fakeDesktopOn(page);
      await page.reload({ waitUntil: "load" });
      await page.waitForSelector(docRow(folder, "会议纪要.md"), { timeout: 20000 });
      await page.addStyleTag({ content: ".row-new { display: none !important; }" });
      await page.click('.sb-page[data-page="reading"]');
      await page.waitForFunction(() => document.querySelector('.sb-page[data-page="reading"]')?.classList.contains("selected"), { timeout: 10000 }).catch(() => {});
      await new Promise((resolve) => setTimeout(resolve, 800));
      const at = await page.evaluate((row) => { const rect = document.querySelector(`${row} .row-title`).getBoundingClientRect(); return { x: rect.left + 10, y: rect.top + rect.height / 2 }; }, docRow(folder, "Weekly notes.md"));
      await page.keyboard.down("Control");
      await page.mouse.click(at.x, at.y);
      await page.keyboard.up("Control");
      const two = await page.waitForFunction(() => document.querySelectorAll(".topbar .doc-tab").length === 2, { timeout: 10000 }).then(() => true, () => false);
      t.check(two, `${scale}x: the desktop app's top bar with two tabs`);
      await page.evaluate(() => [...document.querySelectorAll(".topbar .doc-tab")].find((tab) => tab.textContent.includes("读书"))?.click());
      await page.waitForFunction(() => document.querySelector(".topbar .doc-tab.active")?.textContent.includes("读书"), { timeout: 10000 }).catch(() => {});
      await new Promise((resolve) => setTimeout(resolve, 800));
      for (const scheme of ["light", "dark"]) {
        await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }, { name: "prefers-reduced-motion", value: "reduce" }]);
        await new Promise((resolve) => setTimeout(resolve, 300));
        await steadyField(t, page, {
          where: `${scale}x ${scheme} the top bar's tab`, scale, seen,
          words: ".topbar .doc-tab.active .doc-tab-name", field: ".topbar .doc-tab .row-rename",
          open: async () => {
            await page.evaluate(() => (document.querySelector('.tb-right [aria-label="操作"]') ?? [...document.querySelectorAll(".topbar .tb-right .icon-btn")].pop())?.click());
            await page.waitForSelector(".menu-item", { timeout: 5000 });
            await page.evaluate(() => [...document.querySelectorAll(".menu-item")].find((item) => item.querySelector(".mi-label")?.textContent === "重命名")?.click());
          },
        });
      }
    }, t.home(), { ready: `${docRow(folder, "会议纪要.md")}` });
  }
  for (const line of seen) console.log(`    ${line}`);
}

// One more field of renameSteady: the words of `words` (a Range over its text) at rest, then those of `field` once `open()` made it (its
// caret and selection out of the picture), within 0.5 px, and their pixels the same (`look()` checks the field's own look and may make
// it the words' at rest for the pixels: a style tag, taken away after).
async function steadyField(t, page, { where, scale, seen, words, field, open, look = null }) {
  const boxOf = (selector) => page.evaluate((selector) => {
    const node = document.querySelector(selector)?.firstChild;
    if (!node || node.nodeType !== Node.TEXT_NODE) return null;
    const range = document.createRange();
    range.selectNodeContents(node);
    const rect = range.getBoundingClientRect();
    return { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom, scale: devicePixelRatio };
  }, selector);
  await page.mouse.move(900, 700);
  await new Promise((resolve) => setTimeout(resolve, 250));
  const rest = await boxOf(words);
  if (!rest) { t.fail(`${where}: its words at rest`); return; }
  const labelColor = look && await page.$eval(words, label => getComputedStyle(label).color);
  // The words' last device pixel column left out, as the rows' (at rest the name's box ends there and clips the last letter's colour fringe).
  const clip = { x: Math.floor(rest.left), y: Math.floor(rest.top) - 2, width: Math.max(1, Math.floor(rest.right) - Math.floor(rest.left)), height: Math.ceil(rest.bottom - rest.top) + 4 };
  const before = await page.screenshot({ clip, encoding: "base64" });
  await open();
  if (!(await page.waitForSelector(field, { timeout: 5000 }).then(() => true, () => false))) { t.fail(`${where}: its field`); return; }
  await page.evaluate((field) => { const node = document.querySelector(field); node.style.caretColor = "transparent"; getSelection().removeAllRanges(); }, field);
  const style = look ? await look(labelColor) : null;
  await page.mouse.move(900, 700);
  await new Promise((resolve) => setTimeout(resolve, 250));
  const during = await boxOf(field);
  const after = await page.screenshot({ clip, encoding: "base64" });
  const pixels = await apartOf(page, before, after);
  const shift = moved(rest, during);
  seen.push(`${where}: ${shift.toFixed(3)} px, ${pixels.apart} pixels apart, dy ${pixels.dy}`);
  t.check(rest.scale === scale, `${where}: drawn at ${scale}x`, String(rest.scale));
  t.check(shift < 0.5, `${where}: the words within 0.5 px`, JSON.stringify({ rest, during }));
  t.check(pixels.apart === 0, `${where}: the words' pixels the same`, JSON.stringify(pixels));
  if (style) await style.evaluate((node) => node.remove());
  await page.keyboard.press("Escape");
  await page.waitForFunction((field) => !document.querySelector(field), { timeout: 5000 }, field).catch(() => {});
}
