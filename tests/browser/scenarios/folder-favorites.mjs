import fs from "node:fs/promises";
import path from "node:path";
import { pageId } from "../../../src/shared/page-links.mjs";
import { addByCommand } from "./folder-sidebar.mjs";
import { openUnifiedHome } from "./unified-sidebar.mjs";

// The sidebar's 收藏 of the documents of the added folders (stage 3f of the unified folders; docs/folders.md
// "Favorites", docs/workbench.md "Favorites"): an entry "~fp-<folder id>/<file id>" in the data folder's favorites.json (<studio>/data/)
// and the browser's own list.
// folderFavorites: a Markdown starred from the top bar, a Gallery document from the top bar's star, a
//   CSV dragged into 收藏, a plain web page; each row its file's name (a Gallery document's without .html), its source
//   only in its tooltip (来自 增长项目 › 周报); dragged into another order; a click opens it; renamed on its 收藏 row (the file renamed,
//   the same entry, opened still); the order and names after a reload; 取消收藏 from its row's menu and from the top bar.
// folderFavoritesMissing: on the studio's server started again, a starred document dragged into another added folder (its entry renamed
//   to the new folder in favorites.json, its place in 收藏 kept, opened there); one moved to the bin (the toast says 它在收藏里, its row
//   缺失, 撤销 and it is back; in the bin again: its page says where it was and why, 找回… and 取消收藏 in its menu, taken out); its
//   folder removed from the sidebar (缺失, why in the tooltip) and added again (back); a restart keeps the list.

const write = async (file, text) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, text);
};
const exists = (file) => fs.stat(file).then(() => true, () => false);

const NATIVE = "3f3f3f3f-0000-4000-8000-000000000001";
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
const DEMO = {
  "周报/第 48 周周报.md": "# 第 48 周周报\n\n本周完成了留存分析。\n",
  "访谈纪要.html": galleryDoc("访谈纪要"),
  "数据/留存.csv": "周,留存\n48,0.42\n49,0.45\n",
  "网页/介绍.html": "<!doctype html><html><head><meta charset=\"utf-8\"><title>介绍</title></head><body><h1>介绍</h1><p>一个普通网页。</p></body></html>\n",
};

async function makeFolder(t, { openHome, workbenchPost }, name, files) {
  const root = path.join(t.root, name);
  await fs.rm(root, { recursive: true, force: true });
  for (const [file, text] of Object.entries(files)) await write(path.join(root, ...file.split("/")), text);
  const folder = { root, id: null, state: null };
  await openHome(t);
  t.check((await addByCommand(t, workbenchPost, folder)).status === 200, `the folder ${name} registered`);
  await openHome(t);
  return folder;
}
const section = (folder) => `.section[data-folder="${folder.id}"]`;
const docRow = (folder, relative) => `${section(folder)} .row.folder-doc[data-path="${relative}"]`;
const FAV = '.section[data-section="fav"]';
const favRow = (entry) => `${FAV} .row.fav-file[data-id="${entry}"]`;
const idOf = (t, selector) => t.page.evaluate((selector) => document.querySelector(selector)?.dataset.id ?? null, selector);
const fileOf = (entry) => entry.slice(entry.indexOf("/") + 1);
// What 收藏 shows: each row's entry, title, tooltip, the name under it, whether missing and selected.
const favNow = (t) => t.page.evaluate((area) => [...document.querySelectorAll(`${area} .row`)].map((row) => {
  const title = row.querySelector(".row-title");
  return { id: row.dataset.id, file: row.classList.contains("fav-file"), title: title?.textContent ?? row.querySelector(".row-rename")?.value ?? "", tip: title?.dataset.tip ?? null, sub: title?.dataset.sub ?? null, tag: row.querySelector(".row-tag")?.textContent ?? null, missing: row.classList.contains("fav-missing"), selected: row.classList.contains("selected") };
}), FAV);
const favIds = async (t) => (await favNow(t)).map((row) => row.id);
const stored = async (t) => Object.values(JSON.parse((await fs.readFile(path.join(t.root, "data", "favorites.json"), "utf8").catch(() => "")) || "{}").workspaces ?? {}).flat();
const local = (t) => t.page.evaluate(() => JSON.parse(localStorage.getItem("gallery/workbench:favorites") ?? "[]"));
const rowMenu = ".menu.controlled:not(.menu-sub)";
const menuText = (t) => t.page.evaluate(() => [...document.querySelectorAll(".menu")].map((menu) => menu.textContent).join(" | "));
async function openRowMenu(t, selector) {
  await t.page.hover(selector);
  await t.page.evaluate((selector) => document.querySelector(`${selector} .row-act[aria-label="更多操作"]`).click(), selector);
  await t.page.waitForSelector(rowMenu + " .menu-item .mi-label", { visible: true, timeout: 5000 });
  return t.page.$$eval(rowMenu + " .menu-item .mi-label", nodes => nodes.map(node => node.textContent));
}
const menuItem = (t, label) => t.page.evaluate((label, rowMenu) => {
  const item = [...document.querySelectorAll(rowMenu + " .menu-item")].find((node) => node.querySelector(".mi-label")?.textContent === label);
  item?.click();
  return Boolean(item);
}, label, rowMenu);
async function openFolderDir(t, folder, dir) {
  const selector = `${section(folder)} .row.folder-dir[data-path="${dir}"]`;
  await t.page.waitForSelector(selector, { timeout: 10000 });
  if ((await t.page.evaluate((selector) => document.querySelector(selector).getAttribute("aria-expanded"), selector)) !== "true") await t.page.click(selector);
}
const boxOf = (t, selector) => t.page.evaluate((selector) => { const rect = document.querySelector(selector).getBoundingClientRect(); return { x: rect.left + 60, y: rect.top + rect.height / 2, top: rect.top, bottom: rect.bottom }; }, selector);
// A drag with the mouse from row `from` to point `to`.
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
const toastNow = (t) => t.page.evaluate(() => {
  const toast = document.querySelector(".toast.show");
  if (!toast) return null;
  return { text: toast.querySelector(".toast-text")?.firstChild?.textContent ?? toast.querySelector("span")?.textContent ?? "", detail: toast.querySelector(".toast-detail")?.textContent ?? null, button: toast.querySelector("button")?.textContent ?? null };
});
const clickToast = (t, words) => t.page.evaluate((words) => [...document.querySelectorAll(".toast.show button")].find((node) => node.textContent === words)?.click(), words);
const STAR = '.topbar .icon-btn[aria-label="收藏"]';
const starPressed = (t) => t.page.evaluate((star) => document.querySelector(star)?.getAttribute("aria-pressed") ?? null, STAR);
// Whether the workbench shows document `entry` of its folder (its address, as folder-page.mjs reads it).
const opened = (t, entry) => t.page.evaluate((slug, page) => history.state?.slug === slug && decodeURIComponent(location.hash).endsWith("-" + page), entry, pageId(fileOf(entry)));

// What a scenario left: the favorites (the shared list and this browser's), its folders out of the sidebar.
async function favoritesEnd(t, workbenchPost, folders) {
  for (const folder of folders) if (folder?.id) await workbenchPost(t, "folder-remove", { id: folder.id }).catch(() => {});
  await t.page.evaluate(() => { localStorage.removeItem("gallery/workbench:favorites"); localStorage.removeItem("gallery/workbench:favorites:synced"); }).catch(() => {});
  await fs.rm(path.join(t.root, "data", "favorites.json"), { force: true });
}

export async function folderFavorites(t, { openHome, waitFor, workbenchPost }) {
  let folder = null;
  try {
    folder = await makeFolder(t, { openHome, workbenchPost }, "增长项目", DEMO);
    await openFolderDir(t, folder, "周报");
    await t.page.waitForSelector(docRow(folder, "周报/第 48 周周报.md"), { timeout: 10000 });
    const md = await idOf(t, docRow(folder, "周报/第 48 周周报.md"));
    const gallery = await idOf(t, docRow(folder, "访谈纪要.html"));
    t.check(!(await t.page.$(FAV)), "no 收藏 before the first star");

    // Star a Markdown file from the top bar.
    const labels = await openRowMenu(t, docRow(folder, "周报/第 48 周周报.md"));
    t.check(labels[0] === "重命名" && labels[1] === "复制路径" && !labels.includes("收藏"), "the star lives in the top bar", JSON.stringify(labels));
    await t.press("Escape");
    await t.page.click(docRow(folder, "周报/第 48 周周报.md"));
    await t.page.waitForSelector(STAR + '[aria-pressed="false"]');
    await t.page.click(STAR);
    t.check(await waitFor(t, () => t.page.evaluate((selector) => Boolean(document.querySelector(selector)), favRow(md)), 8000), "its row in 收藏");
    t.check(await waitFor(t, async () => (await stored(t)).includes(md), 8000), "in the data folder's favorites.json by its file id", JSON.stringify(await stored(t)));
    t.check(!(await exists(path.join(folder.root, ".gallery"))), "nothing written in the folder");
    const [first] = await favNow(t);
    t.check(first.title === "第 48 周周报.md" && first.tip === "来自 增长项目 › 周报" && first.sub === "第 48 周周报.md" && !first.missing, "its file's name, its source only in the tooltip", JSON.stringify(first));
    const afterStar = await openRowMenu(t, docRow(folder, "周报/第 48 周周报.md"));
    t.check(JSON.stringify(afterStar) === JSON.stringify(labels), "the document row stays the same after starring", JSON.stringify(afterStar));
    await t.press("Escape");

    // A Gallery document from the top bar's star.
    await t.page.evaluate((selector) => document.querySelector(selector).click(), docRow(folder, "访谈纪要.html"));
    t.check(await waitFor(t, () => opened(t, gallery), 10000), "the Gallery document opened", await t.page.evaluate(() => location.hash));
    t.check(await waitFor(t, async () => (await starPressed(t)) === "false", 8000), "the top bar's star, off");
    await t.page.click(STAR);
    t.check(await waitFor(t, async () => JSON.stringify(await favIds(t)) === JSON.stringify([md, gallery]), 8000), "starred from the top bar: after the first", JSON.stringify(await favIds(t)));
    t.check((await starPressed(t)) === "true", "the star on");
    t.check((await favNow(t))[1].title === "访谈纪要" && (await favNow(t))[1].tip === "来自 增长项目", "a Gallery document's row: its name without .html", JSON.stringify((await favNow(t))[1]));

    // A CSV dragged into 收藏 (onto the lower half of its last row: after it).
    await openFolderDir(t, folder, "数据");
    await t.page.waitForSelector(docRow(folder, "数据/留存.csv"), { timeout: 8000 });
    const csv = await idOf(t, docRow(folder, "数据/留存.csv"));
    const last = await boxOf(t, favRow(gallery));
    await dragTo(t, docRow(folder, "数据/留存.csv"), { x: last.x, y: last.bottom - 3 });
    t.check(await waitFor(t, async () => JSON.stringify(await favIds(t)) === JSON.stringify([md, gallery, csv]), 8000), "dragged into 收藏: added where it was let go", JSON.stringify(await favIds(t)));
    t.check(await waitFor(t, async () => (await stored(t)).includes(csv), 8000), "and in favorites.json");
    t.check(await exists(path.join(folder.root, "数据", "留存.csv")), "the file where it was");

    // A plain web page too.
    await openFolderDir(t, folder, "网页");
    await t.page.waitForSelector(docRow(folder, "网页/介绍.html"), { timeout: 8000 });
    const web = await idOf(t, docRow(folder, "网页/介绍.html"));
    await t.page.$eval(docRow(folder, "网页/介绍.html"), async el => (await import("/src/workbench/app/workspace/commands.ts")).toggleFavorite(el.dataset.id));
    t.check(await waitFor(t, async () => JSON.stringify(await favIds(t)) === JSON.stringify([md, gallery, csv, web]), 8000), "a plain web page too", JSON.stringify(await favIds(t)));

    // Another order: the CSV dragged above the first.
    const top = await boxOf(t, favRow(md));
    await dragTo(t, favRow(csv), { x: top.x, y: top.top + 3 });
    t.check(await waitFor(t, async () => JSON.stringify(await favIds(t)) === JSON.stringify([csv, md, gallery, web]), 8000), "dragged to the top of 收藏", JSON.stringify(await favIds(t)));
    t.check(JSON.stringify(await local(t)) === JSON.stringify([csv, md, gallery, web]), "this browser's order", JSON.stringify(await local(t)));

    // A click opens it.
    await t.page.click(favRow(md));
    t.check(await waitFor(t, () => opened(t, md), 10000), "a click on its 收藏 row opens it", await t.page.evaluate(() => location.hash));
    t.check(await waitFor(t, async () => (await favNow(t)).find((row) => row.id === md)?.selected, 5000), "its 收藏 row selected");

    // Renamed on its 收藏 row (F2: a double click opens a tab since the user's 2026-12-17, item 56): the file renamed, the same entry,
    // opened still.
    await t.page.click(`${favRow(md)} .row-title`);
    await t.sleep(150);
    await t.page.keyboard.press("F2");
    t.check(await waitFor(t, () => t.page.evaluate((selector) => Boolean(document.querySelector(`${selector} .row-rename`)), favRow(md)), 5000), "renamed on its row");
    const box = await t.page.evaluate((selector) => { const input = document.querySelector(`${selector} .row-rename`); return { value: input.value, start: input.selectionStart, end: input.selectionEnd }; }, favRow(md));
    t.check(box.value === "第 48 周周报.md" && box.start === 0 && box.end === "第 48 周周报".length, "the file's name, its stem selected", JSON.stringify(box));
    await t.page.keyboard.type("第 48 周周报（终版）");
    await t.page.keyboard.press("Enter");
    t.check(await waitFor(t, () => exists(path.join(folder.root, "周报", "第 48 周周报（终版）.md")), 8000), "the file renamed on the disk");
    t.check(await waitFor(t, async () => (await favNow(t)).find((row) => row.id === md)?.title === "第 48 周周报（终版）.md", 8000), "its 收藏 row: the new name", JSON.stringify(await favNow(t)));
    t.check(await waitFor(t, () => t.page.evaluate((selector) => Boolean(document.querySelector(selector)), docRow(folder, "周报/第 48 周周报（终版）.md")), 8000), "its folder's row follows");
    t.check((await stored(t)).includes(md), "the same entry stored", JSON.stringify(await stored(t)));
    await t.page.click(favRow(gallery));
    await waitFor(t, () => opened(t, gallery), 10000);
    await t.page.click(favRow(md));
    t.check(await waitFor(t, () => opened(t, md), 10000), "renamed, opened still");

    // A reload: the order and the names as they were.
    await openHome(t);
    await t.page.waitForSelector(favRow(md), { timeout: 10000 });
    t.check(await waitFor(t, async () => JSON.stringify(await favIds(t)) === JSON.stringify([csv, md, gallery, web]), 8000), "after a reload: the same order", JSON.stringify(await favIds(t)));
    t.check(await waitFor(t, async () => (await favNow(t)).find((row) => row.id === md)?.title === "第 48 周周报（终版）.md", 8000), "and the new name");

    // 取消收藏: from its 收藏 row's menu (right after 重命名: the user's first group of 2026-12-17), from the top bar.
    const own = await openRowMenu(t, favRow(md));
    t.check(own[0] === "重命名" && own[1] === "取消收藏" && own.includes("移到回收区"), "its 收藏 row's menu: its folder row's, 取消收藏 right after 重命名", JSON.stringify(own));
    t.check((await menuText(t)).includes("增长项目 › 周报"), "its source in the menu's foot");
    await menuItem(t, "取消收藏");
    t.check(await waitFor(t, async () => !(await favIds(t)).includes(md), 8000), "out of 收藏");
    t.check(await waitFor(t, async () => !(await stored(t)).includes(md), 8000), "out of favorites.json");
    t.check(await exists(path.join(folder.root, "周报", "第 48 周周报（终版）.md")), "the file as it was");
    await t.page.click(favRow(gallery));
    await waitFor(t, () => opened(t, gallery), 10000);
    t.check(await waitFor(t, async () => (await starPressed(t)) === "true", 8000), "its star on in the top bar");
    await t.page.click(STAR);
    t.check(await waitFor(t, async () => !(await favIds(t)).includes(gallery) && (await starPressed(t)) === "false", 8000), "the top bar's star taken off: out of 收藏", JSON.stringify(await favIds(t)));
    t.check(await waitFor(t, async () => JSON.stringify((await stored(t)).slice().sort()) === JSON.stringify([csv, web].sort()), 8000), "the shared list: the two left", JSON.stringify(await stored(t)));
  } finally {
    await favoritesEnd(t, workbenchPost, [folder]);
  }
}

export async function folderFavoritesMissing(t, { waitFor, workbenchPost }) {
  const openHome = openUnifiedHome; // no documents' tree to wait for
  let work = null;
  let library = null;
  try {
    await t.restart();
    await openHome(t);
    work = await makeFolder(t, { openHome, workbenchPost }, "增长项目", { "周报/第 48 周周报.md": DEMO["周报/第 48 周周报.md"], "访谈纪要.html": DEMO["访谈纪要.html"] });
    library = await makeFolder(t, { openHome, workbenchPost }, "资料库", { "已有.md": "# 已有\n" });
    await openFolderDir(t, work, "周报");
    await t.page.waitForSelector(docRow(work, "周报/第 48 周周报.md"), { timeout: 10000 });
    const md = await idOf(t, docRow(work, "周报/第 48 周周报.md"));
    const gallery = await idOf(t, docRow(work, "访谈纪要.html"));
    for (const [entry, relative] of [[md, "周报/第 48 周周报.md"], [gallery, "访谈纪要.html"]]) {
      await t.page.$eval(docRow(work, relative), async el => (await import("/src/workbench/app/workspace/commands.ts")).toggleFavorite(el.dataset.id));
      await waitFor(t, () => t.page.evaluate((selector) => Boolean(document.querySelector(selector)), favRow(entry)), 8000);
    }
    t.check(JSON.stringify(await favIds(t)) === JSON.stringify([md, gallery]), "two starred", JSON.stringify(await favIds(t)));
    t.check(await waitFor(t, async () => (await stored(t)).length === 2, 8000), "both in favorites.json");

    // Dragged into the other folder: its entry follows it there, its place in 收藏 kept, opened there.
    await t.page.waitForSelector(docRow(library, "已有.md"), { timeout: 10000 });
    const over = await boxOf(t, docRow(library, "已有.md"));
    await dragTo(t, docRow(work, "周报/第 48 周周报.md"), { x: over.x + 40, y: over.y });
    t.check(await waitFor(t, () => exists(path.join(library.root, "第 48 周周报.md")), 10000), "the file moved into 资料库");
    const moved = `~${library.id}/${fileOf(md)}`;
    t.check(await waitFor(t, async () => JSON.stringify(await favIds(t)) === JSON.stringify([moved, gallery]), 10000), "its 收藏 row: the new folder's entry, in its place", JSON.stringify(await favIds(t)));
    t.check(await waitFor(t, async () => JSON.stringify(await stored(t)) === JSON.stringify([moved, gallery]), 8000), "favorites.json renamed", JSON.stringify(await stored(t)));
    t.check(JSON.stringify(await local(t)) === JSON.stringify([moved, gallery]), "this browser's list renamed in place", JSON.stringify(await local(t)));
    t.check(await waitFor(t, async () => (await favNow(t))[0]?.tip === "来自 资料库", 8000), "its source: the new folder", JSON.stringify((await favNow(t))[0]));
    await t.page.click(favRow(moved));
    t.check(await waitFor(t, () => opened(t, moved), 10000), "opened where it is now", await t.page.evaluate(() => location.hash));

    // Moved to the bin from its folder: the toast says so, its row 缺失; 撤销 and it is back.
    const trash = async () => {
      await openRowMenu(t, docRow(work, "访谈纪要.html"));
      await menuItem(t, "移到回收区");
      await waitFor(t, async () => (await toastNow(t))?.text === "「访谈纪要.html」已移至回收区", 8000);
    };
    await trash();
    const toast = await toastNow(t);
    t.check(toast?.detail?.includes("它在收藏里") && toast.button === "撤销", "the toast says it is in 收藏", JSON.stringify(toast));
    t.check(await waitFor(t, async () => (await favNow(t)).find((row) => row.id === gallery)?.missing, 8000), "its 收藏 row 缺失", JSON.stringify(await favNow(t)));
    const missingRow = (await favNow(t)).find((row) => row.id === gallery);
    t.check(missingRow?.tag === "缺失" && missingRow.title === "访谈纪要" && missingRow.tip === "在回收站里；上次在 增长项目", "its name as last known, why in the tooltip", JSON.stringify(missingRow));
    await clickToast(t, "撤销");
    t.check(await waitFor(t, () => exists(path.join(work.root, "访谈纪要.html")), 8000), "撤销: the file back");
    t.check(await waitFor(t, async () => (await favNow(t)).find((row) => row.id === gallery)?.missing === false, 8000), "its 收藏 row back", JSON.stringify(await favNow(t)));
    await t.page.click(favRow(gallery));
    t.check(await waitFor(t, () => opened(t, gallery), 10000), "and opens");

    // In the bin again: its page says where it was and why; 找回… and 取消收藏 in its menu; taken out.
    await t.sleep(500);
    await trash();
    await waitFor(t, async () => (await favNow(t)).find((row) => row.id === gallery)?.missing, 8000);
    await t.page.click(favRow(gallery));
    t.check(await waitFor(t, () => t.page.evaluate(() => Boolean(document.querySelector(".coll-missing-view"))), 5000), "its page: missing");
    const page = await t.page.evaluate(() => ({ title: document.querySelector(".coll-missing-view h1")?.textContent, text: document.querySelector(".coll-missing-view p")?.textContent, tag: document.querySelector(".coll-missing-tag")?.textContent, remove: [...document.querySelectorAll(".coll-missing-view button")].map((button) => button.textContent) }));
    t.check(page.title === "找不到「访谈纪要」" && page.tag === "缺失" && page.text?.includes("上次在 增长项目 › 访谈纪要.html。") && page.text.includes("它在回收站里"), "where it was, and why (a Gallery document named without .html, as a collection's)", JSON.stringify(page));
    t.check(page.remove.includes("取消收藏"), "取消收藏 on its page", JSON.stringify(page));
    await t.press("Escape");
    t.check(await waitFor(t, async () => !(await t.page.$(".coll-missing-view")), 3000), "Esc: closed");
    const menu = await openRowMenu(t, favRow(gallery));
    t.check(JSON.stringify(menu) === JSON.stringify(["找回…", "取消收藏"]), "its menu: 找回… and 取消收藏", JSON.stringify(menu));
    await menuItem(t, "取消收藏");
    t.check(await waitFor(t, async () => JSON.stringify(await favIds(t)) === JSON.stringify([moved]), 8000), "out of 收藏", JSON.stringify(await favIds(t)));
    t.check(await waitFor(t, async () => JSON.stringify(await stored(t)) === JSON.stringify([moved]), 8000), "and favorites.json", JSON.stringify(await stored(t)));

    // Its folder removed from the sidebar: 缺失, why in the tooltip; added again: back.
    t.check((await workbenchPost(t, "folder-remove", { id: library.id })).status === 200, "资料库 removed from the sidebar");
    await openHome(t);
    t.check(await waitFor(t, async () => (await favNow(t)).find((row) => row.id === moved)?.missing, 10000), "its 收藏 row 缺失", JSON.stringify(await favNow(t)));
    t.check((await favNow(t))[0]?.tip === "所在的文件夹已从侧栏移除", "why in the tooltip (the folder's name unknown once removed, as a collection's reference)", JSON.stringify((await favNow(t))[0]));
    const again = { root: library.root, id: null, state: null };
    t.check((await addByCommand(t, workbenchPost, again)).status === 200, "资料库 added again");
    await openHome(t);
    t.check(await waitFor(t, async () => { const row = (await favNow(t))[0]; return row && !row.missing && row.title === "第 48 周周报.md"; }, 10000), "back by itself", JSON.stringify(await favNow(t)));
    library = again;

    // A restart: the same list.
    await t.restart();
    await openHome(t);
    t.check(await waitFor(t, async () => (await favNow(t)).some((row) => row.title === "第 48 周周报.md" && !row.missing), 10000), "after a restart: the same", JSON.stringify(await favNow(t)));
  } finally {
    await favoritesEnd(t, workbenchPost, [work, library]);
    for (const name of ["assets", "data/workbench.json", "data/workbench.lock", "data/settings.json", "data/made.json", "data/hints.json", "data/blocks.json", "data/keys.json", "data/pages", "data/trash", "data/extensions"]) {
      await fs.rm(path.join(t.root, name), { recursive: true, force: true, maxRetries: 5 });
    }
    await t.restart();
  }
}
