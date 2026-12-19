import { openSettingsSection, pickLanguage } from "../settings-window.mjs";
import fs from "node:fs/promises";
import path from "node:path";
import { addByCommand } from "./folder-sidebar.mjs";

// The sidebar's menus as the user set them on 2026-12-17 (his feedback's items 62 to 69; docs/workbench.md "The settings menu",
// "The sidebar's blank", "Collections", "New documents", "A folder's rows"):
// - menuTidySettings: no document import, one interface language control in 常规, bilingually labelled choices and a real round trip.
// - menuTidyBlank: a right click on the tree where no row, head or button is: no browser menu (its default prevented), Gallery's:
//   添加文件夹… / 导入为 Gallery 文档… / a line / 新建合集 / 全部展开 or 全部折叠 (one row that flips in place: 全部折叠 while any folder or
//   page of the sidebar is open); the same at the blank of the top row (between Gallery and the search), of the pages' tabs (right of the
//   last) and of the foot (between 设置 and the theme's button: menu-tidy's visual check, 2026-12-17, found the browser's menu there);
//   全部折叠 shuts every one, 全部展开 opens the folders; a row, a column's head and a page's tab keep their own menus;
//   导入为 Gallery 文档… opens the import into 我的文档; 新建合集 makes the first collection, its area showing then, the name being typed.
// - menuTidyCollections: no collections, no area; one: the heading's right click 新建合集, 全部展开 / 删除合集 and its foot (two groups);
//   全部展开 opening the collections and flipping in place to 全部折叠, the menu kept, 全部折叠 shutting them and flipping back;
//   删除合集 pressed: the area gone, the toast's 撤销 bringing it back as it was; two: 删除所有合集 with its foot in the plural, both gone
//   at once and both back with 撤销 (names, order, what they hold), the files untouched.
// - menuTidyNew: the top-left 新建 and every ＋ name 新建其他… (its icon the page with three dots, not 四个方块) with a › submenu; a
//   folder's ＋ is 新建 Gallery 文档 / 新建 Markdown / 新建其他… / a line / 新建文件夹 / 导入为 Gallery 文档…; a Markdown page's ＋ the same
//   with 新建 Markdown first.
// - menuTidyRows: both ways to open the document menu, its four groups and nested destinations; the choosing rows (选择, 全选) in the first group; the 首页 tab's right click with no
//   在新标签页打开, 在右侧打开 in the group of 复制路径 and 在文件夹中显示 (not alone); in the desktop app's window 在新窗口中打开 right
//   after 在右侧打开.
// - menuTidyShots: pictures alone (GALLERY_TEST_SHOTS=<folder>), light and dark at 2x, what is there before and after.

const write = async (file, text) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, text);
};
const GALLERY = (title, body = "<p>正文。</p>") => `<!DOCTYPE html>\n<html lang="zh-CN">\n<head>\n<meta charset="utf-8">\n<meta name="gallery:format" content="1">\n<title>${title}</title>\n</head>\n<body>\n<main class="doc-page"><header class="doc-header"><h1 class="doc-title">${title}</h1></header>${body}</main>\n</body>\n</html>\n`;
const FILES = {
  "周报.html": GALLERY("周报", "<p>这一周把侧栏的菜单理顺了。</p>"),
  "会议纪要.md": "# 会议纪要\n\n周一的会。\n",
  "计划.md": "# 计划\n\n下一步。\n",
  "计划/第一步.md": "# 第一步\n",
  "资料/附录.md": "# 附录\n",
};

// A folder of the studio's root, registered (its column in the sidebar): { root, id }.
async function makeFolder(t, { openHome, workbenchPost }, name, files = FILES) {
  const root = path.join(t.root, name);
  await fs.rm(root, { recursive: true, force: true });
  for (const [file, text] of Object.entries(files)) await write(path.join(root, ...file.split("/")), text);
  const folder = { root, id: null };
  await openHome(t);
  t.check((await addByCommand(t, workbenchPost, folder)).status === 200, "the folder registered");
  await openHome(t);
  await t.page.waitForSelector(docRow(folder, "会议纪要.md"), { timeout: 15000 });
  return folder;
}
const section = (folder) => `.section[data-folder="${folder.id}"]`;
const docRow = (folder, relative) => `${section(folder)} .row.folder-doc[data-path="${relative}"]`;
const dirRow = (folder, relative) => `${section(folder)} .row.folder-dir[data-path="${relative}"]`;

// The menu open now (the last card that is not a submenu), by its rows: a label, "|" a line, "#…" a head, "foot" its foot.
const shapeNow = (t, sub = false) => t.page.evaluate((sub) => {
  const cards = [...document.querySelectorAll(sub ? ".menu.menu-sub" : ".menu.controlled:not(.menu-sub)")];
  const card = cards.at(-1);
  if (!card) return null;
  const rows = [];
  const walk = (node) => {
    for (const child of node.children) {
      if (child.classList.contains("menu-item")) rows.push(child.querySelector(".mi-label")?.textContent ?? "");
      else if (child.classList.contains("menu-sep")) rows.push("|");
      else if (child.classList.contains("menu-head")) rows.push(`#${child.textContent}`);
      else if (child.classList.contains("menu-foot")) rows.push("foot");
      else if (child.classList.contains("menu-scroll") || child.classList.contains("menu-nested")) walk(child);
    }
  };
  walk(card);
  return rows;
}, sub);
// One row of the menu open now: its label, kbd, icon's markup, red or not, a submenu's ›, a ✓.
const rowLook = (t, label, sub = false) => t.page.evaluate((label, sub) => {
  const cards = [...document.querySelectorAll(sub ? ".menu.menu-sub" : ".menu.controlled:not(.menu-sub)")];
  const row = [...(cards.at(-1)?.querySelectorAll(".menu-item") ?? [])].find((node) => node.querySelector(".mi-label")?.textContent === label);
  if (!row) return null;
  // the danger's red as this theme has it (--btnDanTex)
  const probe = document.body.appendChild(document.createElement("span"));
  probe.style.color = "var(--btnDanTex)";
  const red = getComputedStyle(probe).color;
  probe.remove();
  return {
    kbd: row.querySelector(".mi-kbd")?.textContent ?? null, icon: row.querySelector(".mi-icon")?.innerHTML ?? "", danger: row.classList.contains("danger"), arrow: Boolean(row.querySelector(".mi-arrow")), check: Boolean(row.querySelector(".mi-check")),
    hover: row.matches(":hover") || row.classList.contains("active"), color: getComputedStyle(row.querySelector(".mi-label")).color, iconColor: row.querySelector(".mi-icon") ? getComputedStyle(row.querySelector(".mi-icon")).color : null, red,
  };
}, label, sub);
const groupsOf = (shape) => (shape ?? []).filter((row) => row !== "foot" && !row.startsWith("#")).join("\n").split("|").map((group) => group.split("\n").filter(Boolean));
const say = (value) => JSON.stringify(value);
const closeMenu = async (t) => { await t.page.keyboard.press("Escape"); await t.sleep(220); };
const pressRow = (t, label, sub = false) => t.page.evaluate((label, sub) => {
  const cards = [...document.querySelectorAll(sub ? ".menu.menu-sub" : ".menu.controlled:not(.menu-sub)")];
  const row = [...(cards.at(-1)?.querySelectorAll(".menu-item") ?? [])].find((node) => node.querySelector(".mi-label")?.textContent === label);
  row?.click();
  return Boolean(row);
}, label, sub);
// The pointer on a row of the menu open now (a submenu opens after 120ms).
async function hoverRow(t, label) {
  const at = await t.page.evaluate((label) => {
    const cards = [...document.querySelectorAll(".menu.controlled:not(.menu-sub)")];
    const row = [...(cards.at(-1)?.querySelectorAll(".menu-item") ?? [])].find((node) => node.querySelector(".mi-label")?.textContent === label);
    if (!row) return null;
    const box = row.getBoundingClientRect();
    return { x: box.left + 40, y: box.top + box.height / 2 };
  }, label);
  if (!at) return false;
  await t.page.mouse.move(at.x - 4, at.y);
  await t.page.mouse.move(at.x, at.y);
  await t.sleep(400);
  return true;
}
const waitMenu = async (t) => { await t.page.waitForSelector(".menu.controlled .menu-item", { timeout: 5000 }).catch(() => {}); await t.sleep(250); };
async function openSettings(t) { await openSettingsSection(t); }
// A row's ··· pressed (the pointer on the row first, so that it shows): the menu's shape.
async function moreOf(t, row) {
  const box = await t.page.evaluate((row) => { const node = document.querySelector(row); node.scrollIntoView({ block: "nearest" }); const rect = node.getBoundingClientRect(); return { x: rect.left + 40, y: rect.top + rect.height / 2 }; }, row);
  await t.page.mouse.move(box.x, box.y);
  await t.sleep(150);
  await t.page.evaluate((row) => document.querySelector(`${row} .row-act[aria-label="更多操作"], ${row} .row-act[aria-label="More actions"]`)?.click(), row);
  await waitMenu(t);
  return shapeNow(t);
}
// A row's (or a column's head's) ＋ pressed: the menu's shape.
async function plusOf(t, row) {
  const box = await t.page.evaluate((row) => { const node = document.querySelector(row); node.scrollIntoView({ block: "nearest" }); const rect = node.getBoundingClientRect(); return { x: rect.left + 40, y: rect.top + rect.height / 2 }; }, row);
  await t.page.mouse.move(box.x, box.y);
  await t.sleep(150);
  await t.page.evaluate((row) => [...document.querySelectorAll(`${row} .row-act`)].find((button) => button.querySelector("svg") && button.getAttribute("aria-haspopup") === "menu" && !/更多|操作|More|actions/.test(button.getAttribute("aria-label") ?? ""))?.click(), row);
  await waitMenu(t);
  return shapeNow(t);
}
// A right click at the middle of `selector` (or at a point): the menu's shape.
async function rightClick(t, where) {
  const box = typeof where === "string"
    ? await t.page.evaluate((selector) => { const rect = document.querySelector(selector).getBoundingClientRect(); return { x: rect.left + Math.min(30, rect.width / 2), y: rect.top + rect.height / 2 }; }, where)
    : where;
  await t.page.mouse.click(box.x, box.y, { button: "right" });
  await waitMenu(t);
  return shapeNow(t);
}
// A point of the sidebar's tree where nothing is (below its last row): { x, y } and what is under it.
const blankPoint = (t) => t.page.evaluate(() => {
  const box = document.querySelector(".sb-scroll").getBoundingClientRect();
  const x = Math.round(box.left + box.width / 2);
  for (let y = Math.round(box.bottom) - 8; y > box.top + 40; y -= 6) {
    const under = document.elementFromPoint(x, y);
    if (under && under.closest(".sb-scroll") && !under.closest(".row, .sec-head, button, a, input, .sb-note")) return { x, y, under: under.className };
  }
  return null;
});
// A blank point of one part of the sidebar outside the tree (".sb-top": between Gallery and the search; ".sb-tabs": right of the last tab;
// ".sb-foot": between 设置 and the theme's button), from its right to its left along its middle: { x, y, under } or null.
const blankIn = (t, selector) => t.page.evaluate((selector) => {
  const part = document.querySelector(selector);
  if (!part) return null;
  const box = part.getBoundingClientRect();
  if (box.width < 4 || box.height < 4) return null;
  const y = Math.round(box.top + box.height / 2);
  for (let x = Math.round(box.right) - 3; x > box.left + 3; x -= 3) {
    const under = document.elementFromPoint(x, y);
    if (under && under.closest(selector) && !under.closest(".row, .sec-head, .sb-tab, button, a, input, [role='button'], .sb-note")) return { x, y, under: under.className };
  }
  return null;
}, selector);
// The browser's own menu would show unless the contextmenu event's default was prevented: the last one's.
const watchDefault = (t) => t.page.evaluate(() => {
  window.__menuTidyDefault = null;
  if (window.__menuTidyWatched) return;
  window.__menuTidyWatched = true;
  document.addEventListener("contextmenu", (event) => { window.__menuTidyDefault = event.defaultPrevented; });
});
const prevented = (t) => t.page.evaluate(() => window.__menuTidyDefault);
const expandedKeys = (t) => t.page.evaluate(async () => Object.keys((await import("/src/workbench/app/state/tree.ts")).treeStore.get().expanded));
const toastNow = (t) => t.page.evaluate(() => {
  const toast = [...document.querySelectorAll(".toast.show")].at(-1);
  if (!toast) return null;
  return { text: toast.textContent, button: toast.querySelector("button")?.textContent ?? null };
});
const clickToast = (t, words) => t.page.evaluate((words) => [...document.querySelectorAll(".toast.show button")].find((node) => node.textContent === words)?.click(), words);
// The collections kept now: [{ title, items: [file ids] }].
const collectionsNow = (t) => t.page.evaluate(async () => {
  const { collectionsStore } = await import("/src/workbench/app/state/collections.ts");
  const items = (list) => list.map((item) => (item.kind === "coll" ? { coll: item.title, items: items(item.children ?? []) } : item.file));
  return collectionsStore.get().list.map((collection) => ({ id: collection.id, title: collection.title, items: items(collection.items) }));
});
// A collection named `title` holding the documents `files` (file ids), made through the workbench's own call.
const makeCollection = (t, title, files) => t.page.evaluate(async (title, files) => {
  const api = await import("/src/workbench/app/workspace/api.ts");
  const { takeCollections } = await import("/src/workbench/app/state/collections.ts");
  let answer = await api.changeCollection("create", { title, ...(files[0] ? { file: files[0] } : {}) });
  const id = answer.id;
  for (const file of files.slice(1)) answer = await api.changeCollection("add", { id, file });
  takeCollections(true, answer.collections);
  return id;
}, title, files);
const fileOf = (t, row) => t.page.evaluate((row) => document.querySelector(row)?.dataset.id?.split("/").slice(1).join("/") ?? null, row);
const collectionsArea = (t) => t.page.evaluate(() => Boolean(document.querySelector('.section[data-section="collections"]')));

// ---------- helpers other scenarios use ----------

export { pickLanguage };

/** The sidebar's blank right-clicked (below its last row) and its row `label` clicked (添加文件夹…, 导入为 Gallery 文档…, 新建合集…): true when it was there. */
export async function blankMenuPick(t, label) {
  const point = await blankPoint(t);
  if (!point) return false;
  await t.page.mouse.click(point.x, point.y, { button: "right" });
  await t.page.waitForSelector(".menu.controlled .menu-item", { timeout: 5000 }).catch(() => {});
  await t.sleep(150);
  return pressRow(t, label);
}

async function fakeDesktop(t) {
  await t.page.evaluateOnNewDocument(() => {
    try { if (sessionStorage.getItem("test:browser") === "1") return; } catch { return; }
    window.galleryDesktop = { titleBar: "overlay", platform: "win32", setTitleBar() {} };
    const area = Object.assign(new EventTarget(), { visible: true, getTitlebarAreaRect: () => new DOMRect(0, 0, innerWidth - 137, 44) });
    Object.defineProperty(navigator, "windowControlsOverlay", { configurable: true, get: () => area });
  });
}

// ---------- 设置 ----------
export async function menuTidySettings(t, context) {
  const { waitFor } = context;
  await makeFolder(t, context, "settings");
  await openSettingsSection(t, "files");
  const tabs = await t.page.$$eval(".settings-tabs button", nodes => nodes.map(node => node.textContent));
  t.check(tabs.includes("回收区") && !tabs.some(text => /导入|语言/.test(text)), "no import or separate language tab", say(tabs));
  t.check(await t.page.$eval(".settings-page", el => !el.textContent.includes("导入") && !!el.querySelector(".settings-trash")), "recovery, no document import");
  await openSettingsSection(t, "general");
  const language = async () => {
    await t.page.click('.setting-select');
    await t.page.waitForSelector('.menu-select .mi-label', { visible: true });
    const result = await t.page.evaluate(() => ({
      label: document.querySelector('[data-setting="language"] .setting-label > span').textContent,
      names: [...document.querySelectorAll('.menu-select .mi-label')].map(item => item.textContent),
      selected: document.querySelector('.menu-select .mi-check')?.parentElement.querySelector('.mi-label')?.textContent,
    }));
    await t.page.keyboard.press('Escape');
    return result;
  };
  const zh = await language();
  t.check(zh.label === "界面语言" && zh.selected === "简体中文" && say(zh.names) === say(["简体中文", "English"]), "界面语言: current choice and both languages", say(zh));
  t.check(await pickLanguage(t, "English"), "English selected");
  t.check(await waitFor(t, () => t.page.evaluate(() => document.documentElement.lang === "en" && document.querySelector(".ws-name")?.textContent === "Settings"), 20000), "English chosen in the submenu: the workbench in English");
  await t.sleep(800);
  await openSettingsSection(t, "general");
  const english = await language();
  t.check(english.label === "Language" && english.selected === "English", "in English: Language, English selected", say(english));
  t.check(say(english.names) === say(["简体中文", "English"]), "each language named in itself", say(english));
  t.check(await pickLanguage(t, "简体中文"), "简体中文 selected");
  t.check(await waitFor(t, () => t.page.evaluate(() => document.querySelector(".ws-name")?.textContent === "设置"), 20000), "back to 简体中文");
}

// ---------- the sidebar's blank ----------
export async function menuTidyBlank(t, context) {
  const { waitFor, workbenchPost } = context;
  // a page, so that the head has its row of tabs
  t.gallery("page", "new", "home", "首页");
  await t.restart();
  const folder = await makeFolder(t, context, "blank");
  try {
    await watchDefault(t);
    // nothing open: 全部展开
    await t.page.evaluate(async () => { const { treeStore } = await import("/src/workbench/app/state/tree.ts"); treeStore.set((s) => ({ ...s, expanded: {} })); });
    await t.sleep(300);
    const point = await blankPoint(t);
    t.check(Boolean(point), "a blank place in the tree", say(point));
    if (!point) return;
    let shape = await rightClick(t, point);
    t.check(await prevented(t) === true, "no browser menu there (its default prevented)");
    t.check(say(shape) === say(["添加文件夹…", "导入为 Gallery 文档…", "|", "新建合集", "全部展开"]), "Gallery's menu: 添加文件夹… / 导入为 Gallery 文档… / 新建合集, 全部展开", say(shape));
    // The sidebar hosts the context menu, but clicking elsewhere in it is an outside click.
    const other = await blankIn(t, ".sb-top");
    t.check(Boolean(other), "a second blank spot in the sidebar");
    if (!other) return;
    await t.page.mouse.click(other.x, other.y);
    t.check(await waitFor(t, async () => !(await shapeNow(t)), 1500), "another blank in the sidebar dismisses the menu");
    // the blank outside the tree: the top row, the tabs' row, the foot (the browser's menu there until menu-tidy's visual check)
    for (const [where, selector] of [["the top row's blank (between Gallery and the search)", ".sb-top"], ["the tabs' row's blank (right of the last tab)", ".sb-tabs"], ["the foot's blank (between 设置 and the theme)", ".sb-foot"]]) {
      const spot = await blankIn(t, selector);
      t.check(Boolean(spot), `${where}: there`, say(spot));
      if (!spot) continue;
      await watchDefault(t);
      const there = await rightClick(t, spot);
      t.check(await prevented(t) === true, `${where}: no browser menu`, say(spot));
      t.check(say(there) === say(["添加文件夹…", "导入为 Gallery 文档…", "|", "新建合集", "全部展开"]), `${where}: Gallery's blank menu`, say({ spot, there }));
      await closeMenu(t);
    }
    // a page's tab: its own menu still
    const tab = await rightClick(t, '.sb-page[data-page="home"]');
    t.check(tab.includes("重命名") && tab.includes("更换图标") && !tab.includes("新建合集"), "a page's tab: its own menu", say(tab));
    await closeMenu(t);
    shape = await rightClick(t, (await blankPoint(t)) ?? point);
    // 全部展开: the folders opened (资料, 计划's subpages), the row flipping to 全部折叠, the menu kept
    await pressRow(t, "全部展开");
    t.check(await waitFor(t, async () => (await expandedKeys(t)).some((key) => key === `${folder.id}:资料`), 8000), "全部展开: 资料 open", say(await expandedKeys(t)));
    t.check(await waitFor(t, async () => (await expandedKeys(t)).some((key) => key === `${folder.id}:计划`), 8000), "全部展开: 计划's subpages open", say(await expandedKeys(t)));
    t.check(say(await shapeNow(t)) === say(["添加文件夹…", "导入为 Gallery 文档…", "|", "新建合集", "全部折叠"]), "the menu kept, the row now 全部折叠", say(await shapeNow(t)));
    await closeMenu(t);
    // something open: 全部折叠, which shuts every one
    shape = await rightClick(t, (await blankPoint(t)) ?? point);
    t.check(shape.at(-1) === "全部折叠", "a folder open: 全部折叠", say(shape));
    await pressRow(t, "全部折叠");
    t.check(await waitFor(t, async () => (await expandedKeys(t)).length === 0, 5000), "全部折叠: nothing open", say(await expandedKeys(t)));
    await closeMenu(t);
    // Clicking a folder dismisses the menu and still opens the folder on that click.
    await rightClick(t, (await blankPoint(t)) ?? point);
    await t.page.click(`${dirRow(folder, "资料")} .row-title`);
    t.check(await waitFor(t, async () => !(await shapeNow(t)) && (await expandedKeys(t)).includes(`${folder.id}:资料`), 2000), "a folder opens on the same click that dismisses the menu");
    shape = await rightClick(t, (await blankPoint(t)) ?? point);
    t.check(shape.at(-1) === "全部折叠", "one folder opened by hand: 全部折叠", say(shape));
    await closeMenu(t);
    // A button still owns its toggle: pointerdown must not close it just before click reopens it.
    const row = docRow(folder, "会议纪要.md");
    t.check((await moreOf(t, row))?.includes("重命名"), "the row button opens its menu");
    await t.page.click(`${row} .row-act[aria-label="更多操作"]`);
    t.check(await waitFor(t, async () => !(await shapeNow(t)), 1500), "a second press on the trigger dismisses its menu");
    // a row, a column's head: their own menus still
    shape = await rightClick(t, `${docRow(folder, "会议纪要.md")} .row-title`);
    t.check(shape.includes("重命名") && !shape.includes("新建合集"), "a row's right click: its own menu", say(shape));
    await closeMenu(t);
    shape = await rightClick(t, `${section(folder)} .sec-head .sec-label`);
    t.check(shape.includes("移除文件夹") && !shape.includes("新建合集"), "a column's head: its own menu", say(shape));
    await closeMenu(t);
    // 导入为 Gallery 文档…: the import into 我的文档
    await rightClick(t, (await blankPoint(t)) ?? point);
    await pressRow(t, "导入为 Gallery 文档…");
    t.check(await waitFor(t, () => t.page.evaluate(() => Boolean(document.querySelector(".xf-overlay"))), 5000), "导入为 Gallery 文档… opens the import");
    const into = await t.page.evaluate(() => document.querySelector(".xf-overlay")?.textContent ?? "");
    t.check(into.includes("我的文档"), "into 我的文档", into.slice(0, 200));
    await t.page.keyboard.press("Escape");
    await t.sleep(400);
    await t.page.evaluate(() => document.querySelector(".xf-overlay")?.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })));
    await t.sleep(300);
    // 添加文件夹…: its card
    await rightClick(t, (await blankPoint(t)) ?? point);
    await pressRow(t, "添加文件夹…");
    t.check(await waitFor(t, () => t.page.evaluate(() => Boolean(document.querySelector(".folder-form-one"))), 5000), "添加文件夹… opens its card");
    await t.page.mouse.click(other.x, other.y);
    t.check(await waitFor(t, () => t.page.evaluate(() => !document.querySelector(".folder-form-one")), 1500), "a sidebar click dismisses the add-folder form too");
    // 新建合集: no area before, the first collection's row being named, the area there
    t.check(!(await collectionsArea(t)), "no collections: no area");
    await rightClick(t, (await blankPoint(t)) ?? point);
    await pressRow(t, "新建合集");
    t.check(await waitFor(t, () => t.page.evaluate(() => Boolean(document.querySelector('.section[data-section="collections"] .row-rename'))), 6000), "新建合集: the area shows, the new one's name typed on its row");
    await t.page.keyboard.type("从空白处建的");
    await t.page.keyboard.press("Enter");
    t.check(await waitFor(t, async () => (await collectionsNow(t)).some((each) => each.title === "从空白处建的"), 6000), "named", say(await collectionsNow(t)));
  } finally {
    await t.page.evaluate(async () => {
      const api = await import("/src/workbench/app/workspace/api.ts");
      const { collectionsStore, takeCollections } = await import("/src/workbench/app/state/collections.ts");
      let answer = null;
      for (const each of collectionsStore.get().list) answer = await api.changeCollection("delete", { id: each.id });
      if (answer) takeCollections(true, answer.collections);
    }).catch(() => {});
    await workbenchPost(t, "folder-remove", { id: folder.id }).catch(() => {});
  }
}

// ---------- 合集's heading ----------
export async function menuTidyCollections(t, context) {
  const { waitFor, workbenchPost } = context;
  const folder = await makeFolder(t, context, "colls");
  const before = await Promise.all(Object.keys(FILES).map((file) => fs.readFile(path.join(folder.root, ...file.split("/")), "utf8")));
  try {
    t.check(!(await collectionsArea(t)), "no collections: no area");
    const weekly = await fileOf(t, docRow(folder, "周报.html"));
    const minutes = await fileOf(t, docRow(folder, "会议纪要.md"));
    const plan = await fileOf(t, docRow(folder, "计划.md"));
    await makeCollection(t, "周会", [weekly, minutes]);
    t.check(await waitFor(t, () => collectionsArea(t), 5000), "one collection: the area");
    const head = '.section[data-section="collections"] .sec-head .sec-label';
    const footNow = () => t.page.evaluate(() => [...document.querySelectorAll(".menu.controlled:not(.menu-sub)")].at(-1)?.querySelector(".menu-foot")?.textContent ?? null);
    const collOpen = async () => (await expandedKeys(t)).some((key) => key.startsWith("coll:"));
    await t.page.evaluate(async () => { const { treeStore } = await import("/src/workbench/app/state/tree.ts"); treeStore.set((s) => ({ ...s, expanded: Object.fromEntries(Object.entries(s.expanded).filter(([key]) => !key.startsWith("coll:"))) })); });
    await t.sleep(200);
    let shape = await rightClick(t, head);
    t.check(say(groupsOf(shape)) === say([["新建合集", "全部展开"], ["删除合集"]]) && shape.at(-1) === "foot" && !shape.includes("删除所有合集"),
      "one collection, shut: two groups, 新建合集, 全部展开 / 删除合集, the foot under it (menu-tidy's visual check: no group of one)", say(shape));
    t.check(await footNow() === "删除合集只删这份组织，文件都不动。", "its foot in the singular", await footNow());
    t.check((await rowLook(t, "删除合集"))?.danger === false, "删除合集 not red (as 删除这个合集)");
    // 全部展开 ⇄ 全部折叠, one row flipping in place (as the blank's), the menu kept
    await pressRow(t, "全部展开");
    t.check(await waitFor(t, collOpen, 3000), "全部展开: the collections open", say(await expandedKeys(t)));
    t.check(await waitFor(t, async () => say(await shapeNow(t)) === say(["新建合集", "全部折叠", "|", "删除合集", "foot"]), 2000), "the menu kept, the row now 全部折叠", say(await shapeNow(t)));
    await pressRow(t, "全部折叠");
    t.check(await waitFor(t, async () => !(await collOpen()), 3000), "全部折叠: every collection shut", say(await expandedKeys(t)));
    t.check(await waitFor(t, async () => (await shapeNow(t))?.[1] === "全部展开", 2000), "…and the row back to 全部展开", say(await shapeNow(t)));
    await closeMenu(t);
    // one open by hand: 全部折叠
    await t.page.evaluate(async (id) => { const { setExpandedKey } = await import("/src/workbench/app/state/tree.ts"); setExpandedKey(`coll:${id}`, true); }, (await collectionsNow(t))[0].id);
    await t.sleep(200);
    shape = await rightClick(t, head);
    t.check(shape[1] === "全部折叠", "one collection open: 全部折叠", say({ shape, keys: await expandedKeys(t) }));
    await closeMenu(t);
    shape = await rightClick(t, head);
    const one = await collectionsNow(t);
    await pressRow(t, "删除合集");
    t.check(await waitFor(t, async () => !(await collectionsArea(t)), 5000), "删除合集: the area gone");
    const toast = await toastNow(t);
    t.check(toast?.button === "撤销", "a toast with 撤销", say(toast));
    await clickToast(t, "撤销");
    t.check(await waitFor(t, () => collectionsArea(t), 5000), "撤销: the area back");
    const back = await collectionsNow(t);
    t.check(say(back) === say(one), "the collection back as it was (its id, name and references)", say({ one, back }));
    // two: 删除所有合集
    await makeCollection(t, "计划", [plan]);
    const two = await collectionsNow(t);
    t.check(two.length === 2, "two collections", say(two));
    shape = await rightClick(t, head);
    t.check(shape.at(-2) === "删除所有合集" && !shape.includes("删除合集"), "two collections: 删除所有合集", say(shape));
    t.check(await footNow() === "只删这些合集，文件都不动。", "its foot in the plural", await footNow());
    await pressRow(t, "删除所有合集");
    t.check(await waitFor(t, async () => !(await collectionsArea(t)) && (await collectionsNow(t)).length === 0, 5000), "删除所有合集: every one gone, the area too", say(await collectionsNow(t)));
    const said = await toastNow(t);
    t.check(said?.button === "撤销" && /2/.test(said.text), "a toast saying two, with 撤销", say(said));
    const files = await Promise.all(Object.keys(FILES).map((file) => fs.readFile(path.join(folder.root, ...file.split("/")), "utf8")));
    t.check(say(files) === say(before), "the files untouched");
    await clickToast(t, "撤销");
    t.check(await waitFor(t, async () => (await collectionsNow(t)).length === 2, 5000), "撤销: both back");
    t.check(say(await collectionsNow(t)) === say(two), "in their order, with their names and references", say({ two, now: await collectionsNow(t) }));
  } finally {
    await t.page.evaluate(async () => {
      const api = await import("/src/workbench/app/workspace/api.ts");
      const { collectionsStore, takeCollections } = await import("/src/workbench/app/state/collections.ts");
      let answer = null;
      for (const each of collectionsStore.get().list) answer = await api.changeCollection("delete", { id: each.id });
      if (answer) takeCollections(true, answer.collections);
    }).catch(() => {});
    await workbenchPost(t, "folder-remove", { id: folder.id }).catch(() => {});
  }
}

// ---------- 新建 and the ＋ ----------
const KINDS = ["新建 Gallery 文档", "新建 Markdown", "新建其他…"];
export async function menuTidyNew(t, context) {
  const { waitFor, workbenchPost } = context;
  const folder = await makeFolder(t, context, "news");
  try {
    const icons = await t.page.evaluate(rows => rows.map(selector => {
      const svg = document.querySelector(`${selector} .pg-icon svg`);
      return { outline: svg.querySelector("path").getAttribute("d"), box: svg.getAttribute("viewBox"),
        width: getComputedStyle(svg).width, height: getComputedStyle(svg).height, stroke: getComputedStyle(svg).strokeWidth };
    }), [docRow(folder, "周报.html"), docRow(folder, "会议纪要.md")]);
    t.check(icons[0].width === "18px" && say(icons[0]) === say(icons[1]), "Gallery and Markdown have the same visible file outline", say(icons));
    // the top-left 新建
    await t.page.evaluate(() => document.querySelector(".sb-new")?.click());
    await waitMenu(t);
    let shape = await shapeNow(t);
    t.check(say(shape) === say([...KINDS, "|", "添加文件夹…"]), "新建: document kinds, a line, 添加文件夹…", say(shape));
    const other = await rowLook(t, "新建其他…");
    t.check(other?.arrow && !/rect x="3" y="3"/.test(other.icon) && /<circle/.test(other.icon) && /M14 2v5/.test(other.icon), "新建其他…: ›, the page with three dots (no 四个方块)", say(other));
    await pressRow(t, "新建其他…");
    await waitFor(t, () => t.page.evaluate(() => Boolean(document.querySelector(".menu.menu-sub .menu-item"))), 3000);
    const sub = await shapeNow(t, true);
    t.check(sub.includes("表格（CSV）") && sub.includes("JSONL") && sub.includes("LaTeX"), "its submenu: the other kinds", say(sub));
    await closeMenu(t);
    await closeMenu(t);
    // a folder's ＋ (the column's head and a folder's row)
    for (const [where, row] of [["the column's ＋", `${section(folder)} .sec-head`], ["a folder's ＋", dirRow(folder, "资料")]]) {
      shape = await plusOf(t, row);
      t.check(say(shape) === say([...KINDS, "|", "新建文件夹", "导入为 Gallery 文档…"]), `${where}: 新建 Gallery 文档, 新建 Markdown, 新建其他… / 新建文件夹, 导入为 Gallery 文档…`, say(shape));
      t.check((await rowLook(t, "新建其他…"))?.icon === other?.icon, `${where}: 新建其他…'s icon the same as 新建's`);
      await closeMenu(t);
    }
    // a page's ＋: a Markdown page's first 新建 Markdown
    shape = await plusOf(t, docRow(folder, "会议纪要.md"));
    t.check(say(shape) === say(["新建 Markdown", "新建 Gallery 文档", "新建其他…", "|", "新建文件夹", "导入为 Gallery 文档…"]), "a Markdown page's ＋: 新建 Markdown first", say(shape));
    await closeMenu(t);
    shape = await plusOf(t, docRow(folder, "周报.html"));
    t.check(say(shape) === say([...KINDS, "|", "新建文件夹", "导入为 Gallery 文档…"]), "a Gallery document's ＋: 新建 Gallery 文档 first", say(shape));
    await pressRow(t, "导入为 Gallery 文档…");
    t.check(await waitFor(t, () => t.page.evaluate(() => Boolean(document.querySelector(".xf-overlay"))), 5000), "导入为 Gallery 文档… opens the import");
    await t.page.keyboard.press("Escape");
    await t.sleep(300);
  } finally {
    await workbenchPost(t, "folder-remove", { id: folder.id }).catch(() => {});
  }
}

// ---------- a row's ··· and right click ----------
export async function menuTidyRows(t, context) {
  const { waitFor, openHome, workbenchPost } = context;
  t.gallery("page", "new", "home", "首页");
  await t.restart();
  const folder = await makeFolder(t, context, "rows");
  const GONE = ["演示视图", "在新标签页打开", "在新标签页中打开", "在外部编辑器中打开"];
  try {
    const check = (where, shape, want) => {
      t.check(!shape.some((label) => GONE.includes(label)), `${where}: no 演示视图, 在新标签页打开, 在外部编辑器中打开`, say(shape));
      t.check(say(groupsOf(shape)) === say(want), `${where}: its four groups`, say({ shape, want }));
    };
    const docGroups = (opened) => [["重命名", "复制路径", "选择多个"], ["创建副本", ...opened, "在文件夹中显示"], ["添加到合集", "移动到文件夹", "转换为其他格式"], ["移到回收区"]];
    const browser = ["在右侧打开"];
    // The first scan can list .html before the format check has enabled Gallery actions.
    await t.page.waitForSelector(`${docRow(folder, "周报.html")}[data-format="gallery-html"]`, { timeout: 15000 });
    check("a Gallery document's ···", await moreOf(t, docRow(folder, "周报.html")), docGroups(browser));
    t.check((await rowLook(t, "移到回收区"))?.danger === true && (await rowLook(t, "创建副本"))?.danger === false, "移到回收区 red, alone");
    const trash = await rowLook(t, "移到回收区");
    const copy = await rowLook(t, "创建副本");
    const neutral = (row) => !row.hover && row.color === copy.color && row.iconColor === copy.iconColor && row.color !== row.red;
    t.check(neutral(trash), "移到回收区 matches 创建副本 at rest, its icon too", say({ ...trash, icon: undefined }));
    await hoverRow(t, "移到回收区");
    const over = await rowLook(t, "移到回收区");
    t.check(over.hover && over.color === over.red && over.iconColor === over.red, "移到回收区 turns red under the pointer, its icon too");
    await hoverRow(t, "创建副本");
    t.check(neutral(await rowLook(t, "移到回收区")), "移到回收区 returns to its normal colour");
    await closeMenu(t);
    check("a Markdown document's ···", await moreOf(t, docRow(folder, "会议纪要.md")), docGroups(browser));
    await closeMenu(t);
    check("its right click", await rightClick(t, `${docRow(folder, "会议纪要.md")} .row-title`), docGroups(browser));
    for (const label of docGroups(browser)[2]) {
      t.check((await rowLook(t, label))?.arrow, label + " has a submenu");
      await hoverRow(t, label);
      const width = await t.page.$eval(".menu-sub", node => node.offsetWidth);
      t.check(width === 180, label + " uses the compact submenu width", String(width));
    }
    await hoverRow(t, "移动到文件夹");
    await t.page.keyboard.press("ArrowRight");
    await t.page.waitForSelector(".move-picker input:focus", { timeout: 3000 });
    await t.page.waitForSelector('.move-picker [data-dir="资料"] .mi-icon', { timeout: 5000 });
    t.check(await t.page.$eval('.move-picker [data-dir="资料"]', item => {
      const root = [...item.closest('.pop-list').querySelectorAll('[data-kind="column"]')].find(node => node.dataset.column === item.dataset.column);
      const x = row => row.querySelector('.mi-icon').getBoundingClientRect().left;
      return !!root && x(item) > x(root) && item.closest('.move-picker').offsetWidth === 180;
    }), "compact move submenu keeps each folder indented past its parent");
    await t.page.keyboard.type("资料");
    await t.page.waitForSelector(".move-picker .mi-kbd", { timeout: 5000 });
    await t.page.keyboard.press("Backspace");
    await t.page.keyboard.press("Backspace");
    await t.page.keyboard.press("ArrowLeft");
    t.check(!await t.page.$(".move-picker") && !!await t.page.$(".menu.controlled"), "left returns from the folder search to the same menu");

    await closeMenu(t);
    check("a folder's ···", await moreOf(t, dirRow(folder, "资料")), [["重命名"], ["复制路径", "在文件夹中显示"], ["选择多个", "移动到…"], ["移到回收站"]]);
    const folderTrash = await rowLook(t, "移到回收站");
    t.check(neutral(folderTrash), "a folder's 移到回收站 neutral at rest", say({ ...folderTrash, icon: undefined }));
    await closeMenu(t);
    // choosing several: 选择 and 全选 where 选择多个 was
    await moreOf(t, docRow(folder, "会议纪要.md"));
    await pressRow(t, "选择多个");
    await t.sleep(400);
    const picking = await moreOf(t, docRow(folder, "周报.html"));
    t.check(say(groupsOf(picking)[0]) === say(["重命名", "复制路径", "选择", "全选"]), "choosing: 选择, 全选 in the first group", say(picking));
    t.check(neutral(await rowLook(t, "移到回收区")), "choosing: 移到回收区 neutral at rest too");
    await closeMenu(t);
    await t.page.keyboard.press("Escape");
    await t.sleep(300);
    // a collection's item: a folder row's groups (打开 first), no 在外部编辑器中打开
    const weekly = await fileOf(t, docRow(folder, "周报.html"));
    const collection = await makeCollection(t, "周会", [weekly]);
    const item = `.section[data-section="collections"] .row[data-coll="${collection}"][data-item="${weekly}"]`;
    const shown = await waitFor(t, () => t.page.evaluate((item) => Boolean(document.querySelector(item)), item), 8000)
      || await t.page.evaluate((row) => { document.querySelector(row)?.click(); return false; }, `.section[data-section="collections"] .row[data-coll="${collection}"][data-kind="coll"] .row-chevron`).then(() => waitFor(t, () => t.page.evaluate((item) => Boolean(document.querySelector(item)), item), 5000));
    t.check(shown, "the collection's item listed");
    if (shown) {
      const itemMenu = await moreOf(t, item);
      check("a collection's item", itemMenu, [["打开", "重命名", "添加到其他合集…"], ["复制路径", "在文件夹中显示", "在右侧打开"], ["移出合集"]]);
      await closeMenu(t);
    }
    await t.page.evaluate(async (id) => {
      const api = await import("/src/workbench/app/workspace/api.ts");
      const { takeCollections } = await import("/src/workbench/app/state/collections.ts");
      takeCollections(true, (await api.changeCollection("delete", { id })).collections);
    }, collection);
    // 首页's tab
    const home = await rightClick(t, '.sb-page[data-page="home"]');
    t.check(!home.some((label) => GONE.includes(label)) && home.includes("在右侧打开"), "the 首页 tab's right click: 在右侧打开, no 在新标签页打开", say(home));
    t.check(say(groupsOf(home).slice(0, 2)) === say([["重命名", "更换图标"], ["复制路径", "在文件夹中显示", "在右侧打开"]]), "the 首页 tab: 在右侧打开 with 复制路径 and 在文件夹中显示 (a document row's second group), not alone", say(home));
    await closeMenu(t);
    // the desktop app's window: 在新窗口中打开 right after 在右侧打开
    await fakeDesktop(t);
    await openHome(t);
    await t.page.waitForSelector(docRow(folder, "会议纪要.md"), { timeout: 15000 });
    t.check(await t.page.evaluate(() => Boolean(window.galleryDesktop)), "the desktop app's window now");
    check("the desktop app, a document's ···", await moreOf(t, docRow(folder, "会议纪要.md")), docGroups(["在右侧打开", "在新窗口中打开"]));
    await closeMenu(t);
    const desktopHome = await rightClick(t, '.sb-page[data-page="home"]');
    t.check(!desktopHome.some((label) => GONE.includes(label)) && desktopHome.indexOf("在新窗口中打开") === desktopHome.indexOf("在右侧打开") + 1, "the desktop app, the 首页 tab: 在右侧打开, 在新窗口中打开", say(desktopHome));
    t.check(say(groupsOf(desktopHome)[1]) === say(["复制路径", "在文件夹中显示", "在右侧打开", "在新窗口中打开"]), "the desktop app, the 首页 tab: one group of 复制路径, 在文件夹中显示, 在右侧打开, 在新窗口中打开", say(desktopHome));
    await closeMenu(t);
    void waitFor;
  } finally {
    await t.page.evaluate(() => sessionStorage.setItem("test:browser", "1")).catch(() => {});
    await workbenchPost(t, "folder-remove", { id: folder.id }).catch(() => {});
  }
}

// ---------- pictures ----------
export async function menuTidyShots(t, context) {
  const shots = process.env.GALLERY_TEST_SHOTS;
  if (!shots) { t.check(true, "no GALLERY_TEST_SHOTS: no pictures"); return; }
  const { waitFor, openHome, workbenchPost } = context;
  await fs.mkdir(shots, { recursive: true });
  const size = { width: 1280, height: 800, deviceScaleFactor: Number(process.env.GALLERY_TEST_SHOTS_SCALE || 2) };
  await t.page.setViewport(size);
  const mood = async (scheme) => {
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }, { name: "prefers-reduced-motion", value: "reduce" }]);
    await t.sleep(250);
  };
  const shoot = (name, clip = null) => t.page.screenshot({ path: path.join(shots, `${name}.png`), captureBeyondViewport: false, ...(clip ? { clip } : {}) });
  // `open` run again in each scheme (a menu opened anew: its colors at once), then the picture, then Escape.
  const both = async (name, open, { clip = null, close = true } = {}) => {
    for (const scheme of ["light", "dark"]) {
      await mood(scheme);
      try { await open(); } catch (error) { console.log(`  (${name}: ${error.message})`); }
      await t.sleep(200);
      await shoot(`${name}-${scheme}`, typeof clip === "function" ? await clip() : clip);
      if (close) { await closeMenu(t); await closeMenu(t); }
    }
    await mood("light");
  };
  t.gallery("page", "new", "home", "首页");
  t.gallery("page", "new", "reading", "读书");
  await t.restart();
  await t.page.setViewport(size);
  const folder = await makeFolder(t, context, "notes");
  const away = async () => { await t.page.mouse.move(900, 620); await t.sleep(150); };
  try {
    await t.page.click(`${docRow(folder, "周报.html")} .row-title`);
    await t.sleep(1500);
    await away();
    // The settings window and its language control
    await both("settings-menu", async () => { await away(); await openSettings(t); });
    await both("settings-language", async () => { await away(); await openSettingsSection(t, "general"); });
    // the blank: everything shut (全部展开), one folder open (全部折叠)
    await t.page.evaluate(async () => { const { treeStore } = await import("/src/workbench/app/state/tree.ts"); treeStore.set((s) => ({ ...s, expanded: {} })); });
    await t.sleep(300);
    const blank = async () => { await away(); const point = await blankPoint(t); if (point) await rightClick(t, point); await t.page.mouse.move((point?.x ?? 100) + 30, (point?.y ?? 400) + 8); };
    await both("blank-menu-shut", blank);
    await t.page.click(`${dirRow(folder, "资料")} .row-title`);
    await t.sleep(500);
    await both("blank-menu-open", blank);
    // the blank outside the tree (menu-tidy's visual check): the top row, the tabs' row, the foot
    for (const [name, selector] of [["blank-menu-top", ".sb-top"], ["blank-menu-tabs", ".sb-tabs"], ["blank-menu-foot", ".sb-foot"]]) {
      await both(name, async () => { await away(); const spot = await blankIn(t, selector); if (spot) { await rightClick(t, spot); await t.page.mouse.move(spot.x + 30, spot.y + 8); } });
    }
    await t.page.evaluate(async () => { const { treeStore } = await import("/src/workbench/app/state/tree.ts"); treeStore.set((s) => ({ ...s, expanded: {} })); });
    // 新建 (top left) with 新建其他… open; a column's ＋; a folder's ＋; a Markdown page's ＋; a Gallery document's ＋
    await both("new-button-menu", async () => { await away(); await t.page.evaluate(() => document.querySelector(".sb-new")?.click()); await waitMenu(t); await hoverRow(t, "新建其他…") || await hoverRow(t, "其他格式"); });
    await both("column-plus-menu", async () => { await away(); await plusOf(t, `${section(folder)} .sec-head`); });
    await both("folder-plus-menu", async () => { await away(); await plusOf(t, dirRow(folder, "资料")); });
    await both("markdown-plus-menu", async () => { await away(); await plusOf(t, docRow(folder, "会议纪要.md")); });
    await both("gallery-plus-menu", async () => { await away(); await plusOf(t, docRow(folder, "周报.html")); await hoverRow(t, "新建其他…") || await hoverRow(t, "其他格式"); });
    // a row's ··· and right click; a folder's; choosing several
    await both("gallery-row-more", async () => { await away(); await moreOf(t, docRow(folder, "周报.html")); });
    await both("markdown-row-more", async () => { await away(); await moreOf(t, docRow(folder, "会议纪要.md")); });
    await both("markdown-row-right-click", async () => { await away(); await rightClick(t, `${docRow(folder, "计划.md")} .row-title`); });
    await both("folder-row-more", async () => { await away(); await moreOf(t, dirRow(folder, "资料")); });
    await both("home-tab-menu", async () => { await away(); await rightClick(t, '.sb-page[data-page="home"]'); });
    await both("reading-tab-menu", async () => { await away(); await rightClick(t, '.sb-page[data-page="reading"]'); });
    // choosing several: a row's menu in the choice
    await moreOf(t, docRow(folder, "会议纪要.md"));
    await pressRow(t, "选择多个");
    await t.sleep(400);
    await both("picking-row-more", async () => { await away(); await moreOf(t, docRow(folder, "周报.html")); });
    await t.page.keyboard.press("Escape");
    await t.sleep(300);
    // 合集: one, then two (the heading's right click), then all deleted (the toast, no area)
    const weekly = await fileOf(t, docRow(folder, "周报.html"));
    const minutes = await fileOf(t, docRow(folder, "会议纪要.md"));
    await makeCollection(t, "周会", [weekly, minutes]);
    await waitFor(t, () => collectionsArea(t), 5000);
    const head = '.section[data-section="collections"] .sec-head .sec-label';
    await both("collections-head-one", async () => { await away(); await rightClick(t, head); });
    // its 全部展开 pressed: the collections open, the row flipped to 全部折叠, the menu kept
    await both("collections-head-flipped", async () => {
      await t.page.evaluate(async () => { const { treeStore } = await import("/src/workbench/app/state/tree.ts"); treeStore.set((s) => ({ ...s, expanded: Object.fromEntries(Object.entries(s.expanded).filter(([key]) => !key.startsWith("coll:"))) })); });
      await away(); await rightClick(t, head); await pressRow(t, "全部展开"); await t.sleep(300); await away();
    });
    await makeCollection(t, "计划", [await fileOf(t, docRow(folder, "计划.md"))]);
    await t.sleep(400);
    await both("collections-head-two", async () => { await away(); await rightClick(t, head); });
    await rightClick(t, head);
    if (!(await pressRow(t, "删除所有合集"))) await closeMenu(t);
    await t.sleep(700);
    await away();
    await both("collections-deleted", async () => {}, { close: false });
    await clickToast(t, "撤销");
    await t.sleep(800);
    await both("collections-back", async () => {}, { close: false });
    await t.page.evaluate(async () => {
      const api = await import("/src/workbench/app/workspace/api.ts");
      const { collectionsStore, takeCollections } = await import("/src/workbench/app/state/collections.ts");
      let answer = null;
      for (const each of collectionsStore.get().list) answer = await api.changeCollection("delete", { id: each.id });
      if (answer) takeCollections(true, answer.collections);
    }).catch(() => {});
    await t.sleep(400);
    // the icon up close: 新建其他… beside 新建 Gallery 文档, 新建 Markdown, at 1.25, 1.5 and 2
    for (const scale of [1.25, 1.5, 2]) {
      await t.page.setViewport({ ...size, deviceScaleFactor: scale });
      await t.sleep(400);
      await both(`new-icons-${String(scale).replace(".", "_")}x`, async () => {
        await away();
        await t.page.evaluate(() => document.querySelector(".sb-new")?.click());
        await waitMenu(t);
      }, { clip: () => t.page.evaluate(() => { const box = [...document.querySelectorAll(".menu.controlled:not(.menu-sub)")].at(-1)?.getBoundingClientRect(); return box ? { x: Math.floor(box.left), y: Math.floor(box.top), width: Math.ceil(box.width), height: Math.ceil(box.height) } : null; }) });
    }
    await t.page.setViewport(size);
    await t.sleep(400);
    // a narrow window: a row's ··· and 设置
    await t.page.setViewport({ ...size, width: 760 });
    await t.sleep(600);
    await both("narrow-row-more", async () => { await away(); await moreOf(t, docRow(folder, "会议纪要.md")); });
    await both("narrow-settings", async () => { await away(); await openSettings(t); });
    await t.page.setViewport(size);
    await t.sleep(600);
    // English: 设置 with its submenu, a row's ···, a folder's ＋, the blank
    await openSettings(t);
    if (await pressRow(t, "界面语言")) { await t.sleep(400); await pressRow(t, "English", true); } else await pressRow(t, "English");
    await t.page.waitForFunction(() => document.documentElement.lang === "en", { timeout: 20000 }).catch(() => {});
    await t.sleep(1500);
    await t.page.waitForSelector(docRow(folder, "会议纪要.md"), { timeout: 15000 }).catch(() => {});
    await both("english-settings", async () => { await away(); await openSettingsSection(t, "general"); });
    await both("english-row-more", async () => { await away(); await moreOf(t, docRow(folder, "会议纪要.md")); });
    await both("english-plus-menu", async () => { await away(); await plusOf(t, `${section(folder)} .sec-head`); });
    await both("english-blank-menu", blank);
    await openSettings(t);
    if (await pressRow(t, "Language")) { await t.sleep(400); await pressRow(t, "简体中文", true); } else await pressRow(t, "中文");
    await t.page.waitForFunction(() => document.documentElement.lang !== "en", { timeout: 20000 }).catch(() => {});
    await t.sleep(1200);
    // the desktop app's window: a row's ··· and the 首页 tab
    await fakeDesktop(t);
    await openHome(t);
    await t.page.setViewport(size);
    await t.page.waitForSelector(docRow(folder, "会议纪要.md"), { timeout: 15000 });
    await t.sleep(800);
    await both("desktop-row-more", async () => { await away(); await moreOf(t, docRow(folder, "会议纪要.md")); });
    await both("desktop-home-menu", async () => { await away(); await rightClick(t, '.sb-page[data-page="home"]'); });
  } finally {
    await t.page.evaluate(() => sessionStorage.setItem("test:browser", "1")).catch(() => {});
    await workbenchPost(t, "folder-remove", { id: folder.id }).catch(() => {});
  }
}
