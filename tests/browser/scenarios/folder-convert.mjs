import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parse as parseHtml } from "parse5";
import { addByCommand } from "./folder-sidebar.mjs";
import { pageId } from "../../../src/shared/page-links.mjs";

// 转换为 › (MF-18a; docs/folders.md "Converting"; the user's words: “三个点按钮里面有一个转换为选项……无损的不用确认”).
// folderConvertLossless: a Markdown file's row menu has 转换为 after 移动到… (the user's groups of 2026-12-17), its submenu the two targets it converts into (Gallery
//   文档, 文本（TXT）); 文本（TXT） converts it with no question: 笔记.txt where 笔记.md was (its place in the column kept), the
//   original in the system's bin (the studio's: GALLERY_SYSTEM_TRASH), the toast 「已转换为文本（TXT）」 at the bottom in the middle with 撤销,
//   its favorite following it (favorites.json and 收藏's row); 撤销 puts 笔记.md back with its id and its favorite, 笔记.txt gone.
//   A Markdown file open converted from the top bar's 更多操作 into a Gallery document: the tab follows it (its address, its row
//   selected, its page drawn).
// folderConvertLossy: a Gallery document with a callout and a line break in a paragraph converted into Markdown from its row's
//   right click: the dialog lists what goes (提示块, 标题里的换行) with a single 转换 button. Escape keeps the original
//   bytes and creates no .md. Explicit confirmation converts it.
// folderConvertReadOnly: what Gallery does not convert has no 转换为: a .txt past 2 MB (its row's menu and its page's 更多操作: it
//   edits up to 20 MB since the size tiers of 2026-12-12, 转换为 reads whole up to 2 MB alone), a plain web page; a Markdown file
//   beside them has it, and a small CSV (MF-18b: into a JSONL).
// With GALLERY_MF18A_SHOTS=<folder> they save screenshots there, light and dark: the submenu, the dialog, the toast.

const write = async (file, text) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, text);
};
const exists = (file) => fs.stat(file).then(() => true, () => false);
const SHOTS = process.env.GALLERY_MF18A_SHOTS ?? "";
// A picture of each theme (the same moment): light, then dark.
async function shot(t, name) {
  if (!SHOTS) return;
  for (const scheme of ["light", "dark"]) {
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }]);
    await t.sleep(300);
    await t.page.screenshot({ path: path.join(SHOTS, `${name}-${scheme}.png`) });
  }
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
}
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
const rowsOf = (t, folder) => t.page.evaluate((selector) => [...document.querySelectorAll(`${selector} .row.folder-doc`)].map((row) => row.dataset.path), section(folder));
const idOfRow = (t, selector) => t.page.evaluate((selector) => document.querySelector(selector)?.dataset.id ?? null, selector);
const FAV = '.section[data-section="fav"]';
const favIds = (t) => t.page.evaluate((area) => [...document.querySelectorAll(`${area} .row`)].map((row) => row.dataset.id), FAV);
const stored = async (t) => Object.values(JSON.parse((await fs.readFile(path.join(t.root, "data", "favorites.json"), "utf8").catch(() => "")) || "{}").workspaces ?? {}).flat();
// The labels of the menu last opened (a submenu once it is open).
const lastMenu = (t) => t.page.evaluate(() => { const menu = [...document.querySelectorAll(".menu")].at(-1); return menu ? [...menu.querySelectorAll(".menu-item .mi-label")].map((node) => node.textContent) : []; });
const pickIn = (t, label) => t.page.evaluate((label) => {
  const item = [...[...document.querySelectorAll(".menu")].at(-1).querySelectorAll(".menu-item")].find((node) => node.querySelector(".mi-label")?.textContent === label);
  item?.click();
  return Boolean(item);
}, label);
// A row's ··· menu (or its right click): its labels.
async function rowMenu(t, selector, right = false) {
  if (right) {
    const at = await t.page.evaluate((selector) => { const rect = document.querySelector(selector).getBoundingClientRect(); return { x: rect.left + 40, y: rect.top + rect.height / 2 }; }, selector);
    await t.page.mouse.click(at.x, at.y, { button: "right" });
  } else {
    await t.page.hover(selector);
    await t.page.evaluate((selector) => document.querySelector(`${selector} .row-act[aria-label="更多操作"]`).click(), selector);
  }
  await t.page.waitForSelector(".menu-item", { timeout: 5000 });
  await t.sleep(150);
  return lastMenu(t);
}
// 转换为's submenu opened from the menu open now: its labels.
async function convertSubmenu(t, topbar = false) {
  await pickIn(t, topbar ? "转换为" : "转换为其他格式");
  await t.page.waitForSelector(".menu-sub .menu-item", { timeout: 5000 }).catch(() => {});
  await t.sleep(200);
  return lastMenu(t);
}
const closeMenus = async (t) => {
  for (let i = 0; i < 3 && (await t.page.$(".menu")); i++) {
    await t.press("Escape");
    await t.sleep(200);
  }
};
const toastNow = (t) => t.page.evaluate(() => {
  const toast = document.querySelector(".toast.show");
  if (!toast) return null;
  return { text: toast.querySelector(".toast-text")?.firstChild?.textContent ?? toast.querySelector("span")?.textContent ?? "", centred: Math.abs((toast.getBoundingClientRect().left + toast.getBoundingClientRect().right) / 2 - innerWidth / 2) <= 2 && innerHeight - toast.getBoundingClientRect().bottom <= 40 && !toast.classList.contains("left"), button: toast.querySelector("button")?.textContent ?? null };
});
const clickToast = (t, words) => t.page.evaluate((words) => [...document.querySelectorAll(".toast.show button")].find((node) => node.textContent === words)?.click(), words);
const dialogNow = (t) => t.page.evaluate(() => {
  const dialog = document.querySelector(".dialog");
  if (!dialog) return null;
  return {
    title: dialog.querySelector(".dialog-title")?.textContent ?? "",
    message: dialog.querySelector(".dialog-message")?.textContent ?? "",
    items: [...dialog.querySelectorAll(".dialog-list li")].map((node) => node.textContent),
    buttons: [...dialog.querySelectorAll(".dialog-btn")].map((button) => ({ text: button.textContent, primary: button.classList.contains("primary"), danger: button.classList.contains("danger") })),
  };
});
const clickDialog = (t, text) => t.page.evaluate((text) => [...document.querySelectorAll(".dialog .dialog-btn")].find((button) => button.textContent === text)?.click(), text);
// The lossy dialog initially focuses its container so repeating Enter after a rename cannot confirm a conversion.
export async function cancelConversion(t, method) {
  const focused = await t.page.waitForSelector(".dialog:focus", { timeout: 3000 }).catch(() => null);
  t.check(Boolean(focused), "the dialog takes focus before any action");
  if (focused) {
    await t.page.keyboard.press("Enter");
    t.check(Boolean(await t.page.$(".dialog:focus")), "Enter alone leaves the conversion pending");
  }
  if (method === "Escape") {
    await t.page.keyboard.press("Tab");
    t.check(Boolean(await t.page.$('.dialog [data-choice="convert"]:focus')), "Tab reaches 转换");
    await t.page.keyboard.press("Escape");
  } else {
    await t.page.mouse.click(4, 4);
  }
  await t.page.waitForSelector(".dialog", { hidden: true, timeout: 3000 }).catch(() => {});
  t.check(!(await t.page.$(".dialog")), `${method} closes the dialog`);
}
const selectedRow = (t) => t.page.evaluate(() => document.querySelector(".row.folder-doc.selected")?.dataset.path ?? null);
// Whether the workbench's address is document `entry`'s (a folder's: #~<folder>/<name>-<page id>).
const opened = (t, entry) => t.page.evaluate((slug, page) => history.state?.slug === slug && decodeURIComponent(location.hash).endsWith("-" + page), entry, pageId(entry.slice(entry.indexOf("/") + 1)));

export async function folderConvertLossless(t, { openHome, waitFor, workbenchPost }) {
  const folder = await makeFolder(t, { openHome, workbenchPost }, "转换", {
    "笔记.md": "# 笔记\n\n一段话。\n",
    "报告.md": "# 报告\n\n正文第一段。\n",
    "附录.md": "# 附录\n",
  });
  const bin = path.join(t.root, "system-trash", "files");
  try {
    await t.page.waitForSelector(docRow(folder, "笔记.md"), { timeout: 10000 });
    const note = await idOfRow(t, docRow(folder, "笔记.md"));
    const before = await rowsOf(t, folder);
    // Keep a favorite across conversion and undo.
    await t.page.$eval(docRow(folder, "笔记.md"), async el => (await import("/src/workbench/app/workspace/commands.ts")).toggleFavorite(el.dataset.id));
    t.check(await waitFor(t, async () => (await stored(t)).includes(note), 8000), "starred", JSON.stringify(await stored(t)));
    // The conversion submenu follows the destination picker.
    const labels = await rowMenu(t, docRow(folder, "笔记.md"));
    t.check(labels.indexOf("转换为其他格式") === labels.indexOf("移动到文件夹") + 1, "转换为 after 移动到文件夹", JSON.stringify(labels));
    const targets = await convertSubmenu(t);
    t.check(JSON.stringify(targets) === JSON.stringify(["Gallery 文档", "文本（TXT）"]), "its submenu: Gallery 文档, 文本（TXT）", JSON.stringify(targets));
    await shot(t, "convert-menu");
    await pickIn(t, "文本（TXT）");
    t.check(await waitFor(t, () => exists(path.join(folder.root, "笔记.txt")), 10000), "笔记.txt written");
    t.check(await fs.readFile(path.join(folder.root, "笔记.txt"), "utf8") === "# 笔记\n\n一段话。\n", "its bytes as they were");
    t.check(await waitFor(t, async () => !(await exists(path.join(folder.root, "笔记.md"))) && (await exists(path.join(bin, "笔记.md"))), 8000), "the original in the system's bin");
    t.check(!(await t.page.$(".dialog")), "no question asked (nothing lost)");
    t.check(await waitFor(t, async () => (await toastNow(t))?.text === "已转换为文本（TXT）", 5000), "the toast", JSON.stringify(await toastNow(t)));
    const toast = await toastNow(t);
    t.check(toast?.centred && toast.button === "撤销", "at the bottom in the middle, with 撤销", JSON.stringify(toast));
    await shot(t, "convert-toast");
    t.check(await waitFor(t, async () => JSON.stringify(await rowsOf(t, folder)) === JSON.stringify(before.map((each) => (each === "笔记.md" ? "笔记.txt" : each))), 8000), "笔记.txt in the column where 笔记.md was", JSON.stringify(await rowsOf(t, folder)));
    const made = await idOfRow(t, docRow(folder, "笔记.txt"));
    t.check(Boolean(made) && made !== note, "a new file, an id of its own", JSON.stringify({ note, made }));
    t.check(await waitFor(t, async () => JSON.stringify(await stored(t)) === JSON.stringify([made]), 8000), "its favorite follows it (favorites.json)", JSON.stringify(await stored(t)));
    t.check(await waitFor(t, async () => JSON.stringify(await favIds(t)) === JSON.stringify([made]), 8000), "收藏's row too", JSON.stringify(await favIds(t)));
    // 撤销: the original back with its id, the converted file gone.
    await clickToast(t, "撤销");
    t.check(await waitFor(t, () => exists(path.join(folder.root, "笔记.md")), 8000), "撤销: 笔记.md back");
    t.check(await waitFor(t, async () => !(await exists(path.join(folder.root, "笔记.txt"))), 8000), "笔记.txt gone");
    t.check(await waitFor(t, async () => (await idOfRow(t, docRow(folder, "笔记.md"))) === note, 8000), "with its id");
    t.check(await waitFor(t, async () => JSON.stringify(await stored(t)) === JSON.stringify([note]), 8000), "its favorite back", JSON.stringify(await stored(t)));
    t.check(await waitFor(t, async () => JSON.stringify(await favIds(t)) === JSON.stringify([note]), 8000), "收藏's row back", JSON.stringify(await favIds(t)));
    t.check(await waitFor(t, async () => (await toastNow(t))?.text === "已撤销转换", 5000), "said", JSON.stringify(await toastNow(t)));

    // A file open, converted from the top bar: the tab follows it.
    await t.page.click(docRow(folder, "报告.md"));
    const report = await idOfRow(t, docRow(folder, "报告.md"));
    t.check(await waitFor(t, async () => (await opened(t, report)) && (await selectedRow(t)) === "报告.md", 10000), "报告.md opened");
    await t.sleep(800);
    await t.page.click('.topbar .icon-btn[aria-label="操作"]');
    await t.page.waitForSelector(".menu-item", { timeout: 5000 });
    const more = await lastMenu(t);
    t.check(more.includes("转换为"), "the top bar's 更多操作 has 转换为", JSON.stringify(more));
    const topTargets = await convertSubmenu(t, true);
    t.check(JSON.stringify(topTargets) === JSON.stringify(["Gallery 文档", "文本（TXT）"]), "the same targets", JSON.stringify(topTargets));
    await pickIn(t, "Gallery 文档");
    t.check(await waitFor(t, () => exists(path.join(folder.root, "报告.html")), 10000), "报告.html written");
    const html = await fs.readFile(path.join(folder.root, "报告.html"), "utf8").catch(() => "");
    t.check(/<meta name="gallery:format" content="1">/.test(html) && /<meta name="gallery:id" content="[0-9a-f-]{36}">/.test(html) && html.includes("正文第一段。"), "a Gallery document of its own (gallery:format, a Native ID)", html.slice(0, 400));
    t.check(await waitFor(t, async () => (await selectedRow(t)) === "报告.html", 10000), "its row selected", String(await selectedRow(t)));
    const madeReport = await idOfRow(t, docRow(folder, "报告.html"));
    t.check(await waitFor(t, () => opened(t, madeReport), 8000), "the tab at its address", await t.page.evaluate(() => location.hash));
    const drawn = async () => {
      for (const frame of t.page.frames()) {
        if (frame.isDetached() || !frame.url().includes("/~fp-")) continue;
        if (await frame.evaluate(() => Boolean(document.querySelector("main.doc-page .doc-title")) && document.body.textContent.includes("正文第一段。")).catch(() => false)) return true;
      }
      return false;
    };
    t.check(await waitFor(t, drawn, 15000), "its page shown (a Gallery document's)");
    t.check(!(await t.page.evaluate(() => [...document.querySelectorAll(".toast.show")].some((toast) => toast.textContent.includes("没有找到")))), "nothing said missing");
    // 撤销 while the converted file is open (its page wrote nothing of its own): the original back, the tab following it again.
    const written = await fs.readFile(path.join(folder.root, "报告.html"), "utf8");
    t.check(await waitFor(t, async () => (await toastNow(t))?.button === "撤销", 3000), "its toast's 撤销 still there", JSON.stringify(await toastNow(t)));
    await clickToast(t, "撤销");
    t.check(await waitFor(t, () => exists(path.join(folder.root, "报告.md")), 8000), "撤销 with it open: 报告.md back", JSON.stringify({ toast: await toastNow(t), same: (await fs.readFile(path.join(folder.root, "报告.html"), "utf8").catch(() => null)) === written }));
    t.check(await waitFor(t, async () => !(await exists(path.join(folder.root, "报告.html"))), 8000), "报告.html gone");
    t.check(await waitFor(t, async () => (await selectedRow(t)) === "报告.md" && (await opened(t, report)), 10000), "the tab back on the original, its row selected", JSON.stringify({ row: await selectedRow(t), hash: await t.page.evaluate(() => location.hash) }));
  } finally {
    await closeMenus(t);
    await workbenchPost(t, "folder-remove", { id: folder.id }).catch(() => {});
    await t.page.evaluate(() => { localStorage.removeItem("gallery/workbench:favorites"); localStorage.removeItem("gallery/workbench:favorites:synced"); }).catch(() => {});
    await fs.rm(path.join(t.root, "data", "favorites.json"), { force: true });
  }
}

export async function folderConvertLossy(t, { openHome, waitFor, workbenchPost }) {
  const rich = GALLERY("周报", '  <h2>第一行<br>第二行</h2>\n  <aside class="doc-callout"><p>记得周五前交。</p></aside>');
  const folder = await makeFolder(t, { openHome, workbenchPost }, "有损", { "周报.html": rich, "其他.md": "# 其他\n" });
  try {
    await t.page.waitForSelector(docRow(folder, "周报.html"), { timeout: 10000 });
    const rows = await rowsOf(t, folder);
    const ask = async () => {
      await rowMenu(t, docRow(folder, "周报.html"), true);
      const targets = await convertSubmenu(t);
      t.check(JSON.stringify(targets) === JSON.stringify(["Markdown", "文本（TXT）"]), "a Gallery document's targets: Markdown, 文本（TXT）", JSON.stringify(targets));
      await pickIn(t, "Markdown");
      await t.page.waitForSelector(".dialog", { timeout: 8000 }).catch(() => {});
      return dialogNow(t);
    };
    const dialog = await ask();
    t.check(dialog?.title === "转换为 Markdown 会丢掉一些内容", "a question first", JSON.stringify(dialog));
    t.check(dialog?.message === "「周报.html」转换以后，下面这些不会照原样保留。原文件会移到系统回收站。", "what it says", JSON.stringify(dialog));
    t.check(JSON.stringify(dialog?.items) === JSON.stringify(["换行 1 处（Markdown 里写不出来：会和下一行连成一行，或分成两段）"]), "what goes, listed (a 提示块 none since 0.5.2: written [!callout])", JSON.stringify(dialog?.items));
    t.check(JSON.stringify(dialog?.buttons) === JSON.stringify([{ text: "转换", primary: true, danger: false }]), "转换 alone uses the primary style without danger styling", JSON.stringify(dialog?.buttons));
    const primary = await t.page.evaluate(() => { const button = document.querySelector(".dialog .dialog-btn.primary"); const style = button && getComputedStyle(button); return style ? { border: style.borderTopWidth, background: style.backgroundColor } : null; });
    t.check(primary?.border === "0px" && primary.background !== "rgba(0, 0, 0, 0)", "its primary button a light fill, no border", JSON.stringify(primary));
    await shot(t, "convert-dialog");
    await cancelConversion(t, "Escape");
    t.check((await fs.readFile(path.join(folder.root, "周报.html"), "utf8")) === rich && !(await exists(path.join(folder.root, "周报.md"))), "取消: nothing changed");
    t.check(JSON.stringify(await rowsOf(t, folder)) === JSON.stringify(rows), "the column as it was", JSON.stringify(await rowsOf(t, folder)));
    // 转换 this time.
    const again = await ask();
    t.check(JSON.stringify(again?.items) === JSON.stringify(dialog?.items), "the same list again");
    await clickDialog(t, "转换");
    t.check(await waitFor(t, () => exists(path.join(folder.root, "周报.md")), 10000), "转换: 周报.md written");
    const md = await fs.readFile(path.join(folder.root, "周报.md"), "utf8").catch(() => "");
    t.check(md.startsWith("# 周报\n") && md.includes("记得周五前交。"), "its words in it", md);
    // The new file is written before the original goes to the bin (its version kept first): waited for, as the CSV's below.
    t.check(await waitFor(t, async () => !(await exists(path.join(folder.root, "周报.html"))), 8000), "the original in the bin");
    t.check(await waitFor(t, async () => (await toastNow(t))?.text === "已转换为 Markdown", 5000), "the toast", JSON.stringify(await toastNow(t)));
  } finally {
    await closeMenus(t);
    await workbenchPost(t, "folder-remove", { id: folder.id }).catch(() => {});
  }
}

export async function folderConvertReadOnly(t, { openHome, waitFor, workbenchPost }) {
  const folder = await makeFolder(t, { openHome, workbenchPost }, "只读", {
    "大.txt": `${"一行字，凑够两兆。\n".repeat(80_000)}`,
    "表.csv": "名称,数量\n苹果,3\n",
    "页面.html": "<!DOCTYPE html><html><head><title>页面</title></head><body><p>普通网页</p></body></html>\n",
    "笔记.md": "# 笔记\n",
  });
  try {
    await t.page.waitForSelector(docRow(folder, "大.txt"), { timeout: 10000 });
    t.check((await fs.stat(path.join(folder.root, "大.txt"))).size > 2_000_000, "大.txt past 2 MB");
    for (const name of ["大.txt", "页面.html"]) {
      const labels = await rowMenu(t, docRow(folder, name));
      await closeMenus(t);
      t.check(labels.length > 0 && !labels.includes("转换为其他格式"), `${name}: no 转换为 in its menu`, JSON.stringify(labels));
    }
    const labels = await rowMenu(t, docRow(folder, "笔记.md"), true);
    await closeMenus(t);
    t.check(labels.includes("转换为其他格式"), "笔记.md beside them: 转换为", JSON.stringify(labels));
    // A CSV converts since MF-18b (into a JSONL alone), a small one.
    const table = await rowMenu(t, docRow(folder, "表.csv"));
    t.check(table.includes("转换为其他格式"), "表.csv: 转换为 (MF-18b)", JSON.stringify(table));
    t.check(JSON.stringify(await convertSubmenu(t)) === JSON.stringify(["JSONL"]), "into a JSONL alone");
    await closeMenus(t);
    // Its page (edited: past 2 MB, under 20 MB), no 转换为 in 更多操作.
    await t.page.click(docRow(folder, "大.txt"));
    const shown = async () => {
      for (const frame of t.page.frames()) {
        if (frame.isDetached()) continue;
        try {
          if (await frame.evaluate(() => document.title === "大.txt" && Boolean(document.querySelector(".cm-content")))) return true;
        } catch {} // a frame taken away meanwhile (puppeteer says so at once, not as a rejection)
      }
      return false;
    };
    t.check(await waitFor(t, shown, 15000), "大.txt opened");
    t.check(!(await t.page.evaluate(() => Boolean(document.querySelector(".topbar .tb-readonly")))), "it edits (no 只读)");
    await t.page.click('.topbar .icon-btn[aria-label="操作"]');
    await t.page.waitForSelector(".menu-item", { timeout: 5000 });
    const more = await lastMenu(t);
    t.check(more.length > 0 && !more.includes("转换为"), "its 更多操作: no 转换为", JSON.stringify(more));
  } finally {
    await closeMenus(t);
    await workbenchPost(t, "folder-remove", { id: folder.id }).catch(() => {});
  }
}

// 转换为 › Gallery 文档 of a Markdown file on the Markdown page's own view (T5's L4; docs/folders.md "Markdown into a Gallery
// document"; the corpus tests/fixtures/markdown-lossless):
// folderConvertMarkdownView: a folder's GitHub-flavoured file of every kind (front matter, footnotes, the five alerts, tasks amid
//   plain items, an aligned table, h5 and h6, a link to a heading, HTML, comments, :shortcodes:, and a part of <script>, <style>,
//   onclick and javascript:) converted from its row's menu with no question: the .html written beside it with the front matter in
//   its head's properties script, its footnotes in the area at the end, its alerts, tasks, alignment and emoji, nothing of its
//   HTML alive (no script but the properties, no style or iframe element, no on* attribute, no javascript: address), the toast
//   with 撤销, 撤销 putting the .md back and taking the .html away. An Obsidian vault's file of callouts, wikilinks, an embedded
//   picture in the vault's attachment folder, ==highlight==, %%comment%% and ^[inline footnote] converted the same way (the vault's
//   dialect: its callouts, the picture's real path), then opened: its callouts drawn, the picture shown; 撤销 with it open.
//   (Footnotes numbered, the properties table, a quote's type menu and a wikilink followed on the converted document are L2a's,
//   L3's and L1's, checked once they land.)
const LOSSLESS = fileURLToPath(new URL("../../fixtures/markdown-lossless/", import.meta.url));
/** What could run or load in Gallery document `text`: its script elements but the properties', dropped elements, on* attributes, live addresses. */
function liveIn(text) {
  const found = [];
  const visit = (node, inBody) => {
    for (const child of node.content?.childNodes ?? node.childNodes ?? []) {
      if (!child.tagName) continue;
      const attrs = child.attrs ?? [];
      if (child.tagName === "script" && !attrs.some((each) => each.name === "data-gallery-properties")) found.push("script");
      if (inBody && ["style", "iframe", "object", "embed", "form", "svg", "link", "meta", "base"].includes(child.tagName)) found.push(child.tagName);
      for (const { name, value } of attrs) {
        if (/^on/i.test(name)) found.push(`${child.tagName}[${name}]`);
        if (["href", "src", "action"].includes(name) && /^\s*(?:javascript|vbscript|data):/i.test(value)) found.push(`${child.tagName}[${name}]`);
      }
      visit(child, inBody || child.tagName === "body");
    }
  };
  visit(parseHtml(text), false);
  return found;
}

export async function folderConvertMarkdownView(t, { openHome, waitFor, workbenchPost }) {
  const plain = await makeFolder(t, { openHome, workbenchPost }, "转换不丢", { "GitHub 风格.md": await fs.readFile(path.join(LOSSLESS, "GitHub 风格.md"), "utf8") });
  const vaultRoot = path.join(t.root, "转换不丢库");
  await fs.rm(vaultRoot, { recursive: true, force: true });
  await fs.cp(path.join(LOSSLESS, "Obsidian 库"), vaultRoot, { recursive: true });
  const vault = { root: vaultRoot, id: null, state: null };
  const bin = path.join(t.root, "system-trash", "files");
  try {
    t.check((await addByCommand(t, workbenchPost, vault)).status === 200, "the vault registered");
    await openHome(t);
    // The GitHub-flavoured one: from its row's menu, no question.
    const row = docRow(plain, "GitHub 风格.md");
    await t.page.waitForSelector(row, { timeout: 10000 });
    const original = await fs.readFile(path.join(plain.root, "GitHub 风格.md"), "utf8");
    await rowMenu(t, row);
    await convertSubmenu(t);
    await pickIn(t, "Gallery 文档");
    const made = path.join(plain.root, "GitHub 风格.html");
    t.check(await waitFor(t, () => exists(made), 15000), "GitHub 风格.html written", JSON.stringify(await dialogNow(t)));
    t.check(!(await t.page.$(".dialog")), "no question asked (nothing lost)", JSON.stringify(await dialogNow(t)));
    const html = await fs.readFile(made, "utf8");
    const head = html.slice(0, html.indexOf("</head>"));
    t.check(head.includes('<script type="application/yaml" data-gallery-properties>\ntitle: GitHub 风格的综合示例\n状态: 进行中\n"带 引号的键": 值\ntags: [gallery, markdown]\n# 一行注释\n'), "the front matter in the head, as written", head);
    t.check(html.includes('<h1 class="doc-title" data-md-title="front-matter">GitHub 风格的综合示例</h1>'), "its title the front matter's, marked so");
    t.check((html.match(/<div class="doc-md-footnote" data-md-footnote="/g) ?? []).length === 3 && /<section class="doc-md-footnotes">[\s\S]*<\/section>\s*<\/main>/.test(html), "its three footnotes in the area at the end");
    t.check(["note", "tip", "important", "warning", "caution"].every((type) => html.includes(`<div class="doc-callout" data-callout="${type}">`)), "the five alerts: 提示块 of their types (0.5.2)");
    t.check((html.match(/<li data-md-task=""/g) ?? []).length === 3 && html.includes("<li>普通一项</li>"), "tasks amid a plain item");
    t.check(html.includes('class="doc-align-center">b</td>') && html.includes("<h5>第五级标题</h5>") && html.includes("😄"), "alignment, h5, emoji");
    t.check(JSON.stringify(liveIn(html)) === "[]", "nothing of its HTML alive", JSON.stringify(liveIn(html)));
    t.check(html.includes('data-md-src="<script>alert(&quot;x&quot;)</script>"'), "the script read only, its source kept");
    t.check(await waitFor(t, async () => !(await exists(path.join(plain.root, "GitHub 风格.md"))) && (await exists(path.join(bin, "GitHub 风格.md"))), 8000), "the original in the system's bin");
    t.check(await waitFor(t, async () => (await toastNow(t))?.text === "已转换为 Gallery 文档", 5000), "the toast", JSON.stringify(await toastNow(t)));
    await clickToast(t, "撤销");
    t.check(await waitFor(t, async () => (await fs.readFile(path.join(plain.root, "GitHub 风格.md"), "utf8").catch(() => null)) === original, 8000), "撤销: the .md back as it was");
    t.check(await waitFor(t, async () => !(await exists(made)), 8000), "the .html gone");

    // The vault's: its dialect (callouts, the embed's picture in 附件/), opened, then 撤销 with it open.
    const note = docRow(vault, "标注.md");
    await t.page.waitForSelector(note, { timeout: 10000 });
    await rowMenu(t, note, true);
    await convertSubmenu(t);
    await pickIn(t, "Gallery 文档");
    const vaultMade = path.join(vault.root, "标注.html");
    t.check(await waitFor(t, () => exists(vaultMade), 15000), "标注.html written", JSON.stringify(await dialogNow(t)));
    t.check(!(await t.page.$(".dialog")), "no question asked", JSON.stringify(await dialogNow(t)));
    const vaultHtml = await fs.readFile(vaultMade, "utf8");
    t.check(vaultHtml.includes('<img src="附件/图.png" alt="图.png" data-md-src="![[图.png]]">'), "the embed's picture at its real path, its source kept");
    t.check((vaultHtml.match(/<blockquote data-md-callout="/g) ?? []).length === 14 && vaultHtml.includes('data-md-callout="question" data-md-fold="-" data-md-folded') && !vaultHtml.includes("<details"), "the callouts (quotes of their types), folded as written");
    t.check(vaultHtml.includes('<span class="doc-highlight-yellow">高亮</span>') && vaultHtml.includes('data-md-src="%%行内注释%%"') && vaultHtml.includes('data-md-kind="wikilink"'), "==highlight==, %%comment%%, wikilinks");
    t.check(JSON.stringify(liveIn(vaultHtml)) === "[]", "nothing alive", JSON.stringify(liveIn(vaultHtml)));
    t.check(await waitFor(t, async () => (await toastNow(t))?.text === "已转换为 Gallery 文档", 5000), "its toast", JSON.stringify(await toastNow(t)));
    await t.page.click(docRow(vault, "标注.html"));
    const shown = async () => {
      for (const frame of t.page.frames()) {
        if (frame.isDetached() || !frame.url().includes("/~fp-")) continue;
        const seen = await frame.evaluate(() => {
          const picture = document.querySelector("main.doc-page figure.doc-image img");
          return Boolean(document.querySelector('main.doc-page blockquote[data-md-callout="question"][data-md-folded]')) && Boolean(picture?.complete && picture.naturalWidth > 0);
        }).catch(() => false);
        if (seen) return true;
      }
      return false;
    };
    t.check(await waitFor(t, shown, 15000), "opened: its callouts drawn, the picture shown");
    await shot(t, "convert-markdown-vault");
    t.check(await waitFor(t, async () => (await toastNow(t))?.button === "撤销", 3000), "its 撤销 still there", JSON.stringify(await toastNow(t)));
    await clickToast(t, "撤销");
    t.check(await waitFor(t, () => exists(path.join(vault.root, "标注.md")), 8000), "撤销 with it open: 标注.md back", JSON.stringify(await toastNow(t)));
    t.check(await waitFor(t, async () => !(await exists(vaultMade)), 8000), "标注.html gone");

    // Converted once more: a click on its wikilink opens the note it names (the Gallery document's wikilinks, T5's L1).
    await t.page.waitForSelector(note, { timeout: 10000 });
    await rowMenu(t, note, true);
    await convertSubmenu(t);
    await pickIn(t, "Gallery 文档");
    t.check(await waitFor(t, () => exists(vaultMade), 15000), "converted again", JSON.stringify(await dialogNow(t)));
    await t.page.waitForSelector(docRow(vault, "标注.html"), { timeout: 10000 });
    await t.page.click(docRow(vault, "标注.html"));
    const framed = async (test) => {
      for (const frame of t.page.frames()) {
        if (frame.isDetached() || !frame.url().includes("/~fp-")) continue;
        if (await frame.evaluate(test).catch(() => false)) return frame;
      }
      return null;
    };
    const link = 'main.doc-page .doc-md-atom[data-md-kind="wikilink"][data-md-src="[[另一篇]]"]';
    const there = new Function(`return Boolean(document.querySelector(${JSON.stringify(link)}))`);
    const shownAgain = await waitFor(t, async () => Boolean(await framed(there)), 15000);
    t.check(shownAgain, "opened again: its wikilink there");
    const opened = shownAgain ? await framed(there) : null;
    if (opened) {
      await opened.click(link);
      const followed = await waitFor(t, async () => Boolean(await framed(() => [...document.querySelectorAll("main h1, main h2")].some((heading) => heading.textContent.trim() === "某个标题") && !document.querySelector(".doc-md-atom[data-md-kind=wikilink]"))), 10000);
      t.check(followed, "a click on [[另一篇]]: 另一篇 shown");
    }
  } finally {
    await closeMenus(t);
    await workbenchPost(t, "folder-remove", { id: plain.id }).catch(() => {});
    if (vault.id) await workbenchPost(t, "folder-remove", { id: vault.id }).catch(() => {});
  }
}

// 转换为 › of the data and configuration files (MF-18b; docs/folders.md "Converting"; D22: CSV ↔ JSONL, JSON ↔ YAML, within the group only).
// folderConvertConfig: each format's row menu lists the other of its group alone (JSON: YAML; YAML: JSON; CSV: JSONL; JSONL: 表格（CSV）;
//   Markdown still its two): 配置.json into YAML with no question (nothing lost), 配置.yaml written, the original in the system's bin, the
//   toast 「已转换为 YAML」 with 撤销, 撤销 putting 配置.json back as it was; a CSV and a YAML open have 转换为 in their top bar's 更多操作.
// folderConvertDataLossy: a JSONL with a nested array, rows with different keys and numbers into a table: the dialog lists what a table
//   cannot hold (the counts), clicking the backdrop changes nothing, 转换 writes the CSV (the cells as the converter writes them); a YAML with a comment
//   into JSON asked first, cancelled; a JSONL with a bad line refused with its line said (a toast, nothing changed, no dialog).
// With GALLERY_MF18B_SHOTS=<folder> they save screenshots there, light and dark: the JSON file's submenu, the JSONL → CSV dialog.
const SHOTS_B = process.env.GALLERY_MF18B_SHOTS ?? "";
async function shotB(t, name) {
  if (!SHOTS_B) return;
  for (const scheme of ["light", "dark"]) {
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }]);
    await t.sleep(300);
    await t.page.screenshot({ path: path.join(SHOTS_B, `${name}-${scheme}.png`) });
  }
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
}
const JSON_TEXT = '{\n  "name": "示例",\n  "list": [1, 2],\n  "ok": true\n}\n';

export async function folderConvertConfig(t, { openHome, waitFor, workbenchPost }) {
  const folder = await makeFolder(t, { openHome, workbenchPost }, "配置转换", {
    "配置.json": JSON_TEXT,
    "服务.yaml": "name: 示例\nlist:\n  - 1\n  - 2\n",
    "表.csv": "名称,数量\n苹果,3\n香蕉,12\n",
    "记录.jsonl": '{"名称":"苹果","数量":"三个"}\n{"名称":"香蕉","数量":"十二个"}\n',
    "笔记.md": "# 笔记\n",
  });
  const bin = path.join(t.root, "system-trash", "files");
  try {
    await t.page.waitForSelector(docRow(folder, "配置.json"), { timeout: 10000 });
    // The targets of each format: its group's other alone.
    for (const [name, expected] of [["配置.json", ["YAML"]], ["服务.yaml", ["JSON"]], ["表.csv", ["JSONL"]], ["记录.jsonl", ["表格（CSV）"]], ["笔记.md", ["Gallery 文档", "文本（TXT）"]]]) {
      const labels = await rowMenu(t, docRow(folder, name));
      t.check(labels.includes("转换为其他格式"), `${name}: 转换为 in its menu`, JSON.stringify(labels));
      const targets = await convertSubmenu(t);
      t.check(JSON.stringify(targets) === JSON.stringify(expected), `${name}: its targets ${JSON.stringify(expected)}`, JSON.stringify(targets));
      if (name === "配置.json") await shotB(t, "convert-menu-json");
      await closeMenus(t);
    }
    // JSON into YAML: lossless, no question; 撤销.
    const before = await rowsOf(t, folder);
    await rowMenu(t, docRow(folder, "配置.json"));
    await convertSubmenu(t);
    await pickIn(t, "YAML");
    t.check(await waitFor(t, () => exists(path.join(folder.root, "配置.yaml")), 10000), "配置.yaml written");
    t.check(await fs.readFile(path.join(folder.root, "配置.yaml"), "utf8") === "name: 示例\nlist:\n  - 1\n  - 2\nok: true\n", "its YAML as the converter writes it");
    t.check(await waitFor(t, () => exists(path.join(bin, "配置.json")), 8000) && !(await exists(path.join(folder.root, "配置.json"))), "the original in the system's bin");
    t.check(!(await t.page.$(".dialog")), "no question asked (nothing lost)");
    t.check(await waitFor(t, async () => (await toastNow(t))?.text === "已转换为 YAML", 5000), "the toast", JSON.stringify(await toastNow(t)));
    const toast = await toastNow(t);
    t.check(toast?.centred && toast.button === "撤销", "at the bottom in the middle, with 撤销", JSON.stringify(toast));
    t.check(await waitFor(t, async () => (await rowsOf(t, folder)).includes("配置.yaml") && !(await rowsOf(t, folder)).includes("配置.json"), 8000), "配置.yaml in the column", JSON.stringify(await rowsOf(t, folder)));
    await clickToast(t, "撤销");
    t.check(await waitFor(t, () => exists(path.join(folder.root, "配置.json")), 8000), "撤销: 配置.json back");
    t.check(await waitFor(t, async () => !(await exists(path.join(folder.root, "配置.yaml"))), 8000), "配置.yaml gone");
    t.check(await fs.readFile(path.join(folder.root, "配置.json"), "utf8") === JSON_TEXT, "the original as it was");
    t.check(await waitFor(t, async () => JSON.stringify(await rowsOf(t, folder)) === JSON.stringify(before), 8000), "the column as it was", JSON.stringify(await rowsOf(t, folder)));
    // A CSV and a YAML open: 转换为 in the top bar's 更多操作.
    for (const [name, expected] of [["表.csv", ["JSONL"]], ["服务.yaml", ["JSON"]]]) {
      await t.page.click(docRow(folder, name));
      const id = await idOfRow(t, docRow(folder, name));
      t.check(await waitFor(t, async () => (await opened(t, id)) && (await selectedRow(t)) === name, 10000), `${name} opened`);
      await t.sleep(1200);
      await t.page.click('.topbar .icon-btn[aria-label="操作"]');
      await t.page.waitForSelector(".menu-item", { timeout: 5000 });
      const more = await lastMenu(t);
      t.check(more.includes("转换为"), `${name}: the top bar's 更多操作 has 转换为`, JSON.stringify(more));
      const targets = await convertSubmenu(t, true);
      t.check(JSON.stringify(targets) === JSON.stringify(expected), `${name}: the same targets`, JSON.stringify(targets));
      await closeMenus(t);
    }
    // The open CSV converted from its top bar: the new file where it was, the tab and its row following it.
    await t.page.click(docRow(folder, "表.csv"));
    const table = await idOfRow(t, docRow(folder, "表.csv"));
    t.check(await waitFor(t, async () => (await opened(t, table)) && (await selectedRow(t)) === "表.csv", 10000), "表.csv opened again");
    await t.sleep(1200);
    await t.page.click('.topbar .icon-btn[aria-label="操作"]');
    await t.page.waitForSelector(".menu-item", { timeout: 5000 });
    await convertSubmenu(t, true);
    await pickIn(t, "JSONL");
    t.check(await waitFor(t, () => exists(path.join(folder.root, "表.jsonl")), 10000), "表.jsonl written");
    t.check(await fs.readFile(path.join(folder.root, "表.jsonl"), "utf8") === '{"名称":"苹果","数量":"3"}\n{"名称":"香蕉","数量":"12"}\n', "every value its cell's string");
    t.check(!(await t.page.$(".dialog")) && (await waitFor(t, async () => !(await exists(path.join(folder.root, "表.csv"))), 8000)), "no question, the original in the bin");
    t.check(await waitFor(t, async () => (await selectedRow(t)) === "表.jsonl", 10000), "its row selected", String(await selectedRow(t)));
    const made = await idOfRow(t, docRow(folder, "表.jsonl"));
    t.check(await waitFor(t, () => opened(t, made), 8000), "the tab at its address", await t.page.evaluate(() => location.hash));
    t.check(!(await t.page.evaluate(() => [...document.querySelectorAll(".toast.show")].some((toast) => toast.textContent.includes("没有找到")))), "nothing said missing");
  } finally {
    await closeMenus(t);
    await workbenchPost(t, "folder-remove", { id: folder.id }).catch(() => {});
  }
}

export async function folderConvertDataLossy(t, { openHome, waitFor, workbenchPost }) {
  const records = '{"名称":"苹果","数量":3,"标签":["水果","红"]}\n{"名称":"香蕉","数量":12}\n';
  const commented = "# 说明\nname: 示例\n";
  const bad = '{"名称":"苹果"}\n{"名称":\n';
  const folder = await makeFolder(t, { openHome, workbenchPost }, "数据有损", { "记录.jsonl": records, "说明.yaml": commented, "坏.jsonl": bad });
  try {
    await t.page.waitForSelector(docRow(folder, "记录.jsonl"), { timeout: 10000 });
    const rows = await rowsOf(t, folder);
    const ask = async (name, target) => {
      await rowMenu(t, docRow(folder, name), true);
      await convertSubmenu(t);
      await pickIn(t, target);
      await t.page.waitForSelector(".dialog", { timeout: 8000 }).catch(() => {});
      return dialogNow(t);
    };
    // A JSONL into a table: what a table cannot hold, listed.
    const dialog = await ask("记录.jsonl", "表格（CSV）");
    t.check(dialog?.title === "转换为表格（CSV）会丢掉一些内容", "a question first", JSON.stringify(dialog));
    t.check(dialog?.message === "「记录.jsonl」转换以后，下面这些不会照原样保留。原文件会移到系统回收站。", "what it says", JSON.stringify(dialog));
    t.check(JSON.stringify(dialog?.items) === JSON.stringify(["嵌套的对象或数组 1 个（写成一段 JSON 文字）", "各行的键不一样：1 行缺一些列（缺的格是空的）", "数字 2 个（成为文字）"]), "what goes, listed", JSON.stringify(dialog?.items));
    t.check(JSON.stringify(dialog?.buttons) === JSON.stringify([{ text: "转换", primary: true, danger: false }]), "转换 alone uses the primary style without danger styling", JSON.stringify(dialog?.buttons));
    await shotB(t, "convert-dialog-csv");
    await cancelConversion(t, "backdrop");
    t.check((await fs.readFile(path.join(folder.root, "记录.jsonl"), "utf8")) === records && !(await exists(path.join(folder.root, "记录.csv"))), "取消: nothing changed");
    t.check(JSON.stringify(await rowsOf(t, folder)) === JSON.stringify(rows), "the column as it was", JSON.stringify(await rowsOf(t, folder)));
    // 转换 this time: the cells as written, the original in the bin, the toast.
    const again = await ask("记录.jsonl", "表格（CSV）");
    t.check(JSON.stringify(again?.items) === JSON.stringify(dialog?.items), "the same list again");
    await clickDialog(t, "转换");
    t.check(await waitFor(t, () => exists(path.join(folder.root, "记录.csv")), 10000), "转换: 记录.csv written");
    t.check(await fs.readFile(path.join(folder.root, "记录.csv"), "utf8") === '名称,数量,标签\n苹果,3,"[""水果"",""红""]"\n香蕉,12,\n', "its cells as the converter writes them", await fs.readFile(path.join(folder.root, "记录.csv"), "utf8"));
    t.check(await waitFor(t, async () => !(await exists(path.join(folder.root, "记录.jsonl"))), 8000), "the original in the bin");
    t.check(await waitFor(t, async () => (await toastNow(t))?.text === "已转换为表格（CSV）", 5000), "the toast", JSON.stringify(await toastNow(t)));
    // A YAML with a comment into JSON: asked, what goes, cancelled.
    const yaml = await ask("说明.yaml", "JSON");
    t.check(yaml?.title === "转换为 JSON 会丢掉一些内容" && JSON.stringify(yaml?.items) === JSON.stringify(["注释 1 处"]), "a YAML's comment listed", JSON.stringify(yaml));
    await cancelConversion(t, "Escape");
    t.check((await fs.readFile(path.join(folder.root, "说明.yaml"), "utf8")) === commented && !(await exists(path.join(folder.root, "说明.json"))), "取消: nothing changed");
    // A JSONL with a bad line: no question, no file, the line said.
    await rowMenu(t, docRow(folder, "坏.jsonl"), true);
    await convertSubmenu(t);
    await pickIn(t, "表格（CSV）");
    t.check(await waitFor(t, async () => (await toastNow(t))?.text === "第 2 行不是合法的 JSON，没有转换", 8000), "refused, its line said", JSON.stringify(await toastNow(t)));
    t.check(!(await t.page.$(".dialog")) && !(await exists(path.join(folder.root, "坏.csv"))) && (await fs.readFile(path.join(folder.root, "坏.jsonl"), "utf8")) === bad, "nothing asked, nothing written");
  } finally {
    await closeMenus(t);
    await workbenchPost(t, "folder-remove", { id: folder.id }).catch(() => {});
  }
}
