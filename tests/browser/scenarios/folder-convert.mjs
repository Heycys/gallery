import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parse as parseHtml } from "parse5";
import { STYLES, book, fx, inl, num, row as sheetRow, ws } from "../../fixtures/xlsx/book.mjs";
import { zipBuffer } from "../../fixtures/xlsx/zipwrite.mjs";
import { addByCommand } from "./folder-sidebar.mjs";
import { badgeOf, holding, lineOf, textAt } from "./folder-sheet-edit.mjs";
import { openBook, press } from "./folder-sheet-view.mjs";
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
//   beside them has it, and a small CSV (MF-18b: into a workbook or a JSONL).
// folderConvertSheets: a CSV's row menu › Excel 工作簿: 价目.xlsx where it was, opened with the codes as they were and Gallery's look of a
//   table; 撤销 puts the CSV back. A workbook of three sheets (one hidden) open on its second, from the top bar › 表格（CSV）: the card asks
//   which, the one on the page ticked, the hidden one said so, 转换 grey with none ticked; the CSV made has the words of the
//   cell still open, and is opened, the workbook staying; 撤销 takes the CSV away and shows the workbook again. (Windows) Another program has the
//   file open: words typed wait, so nothing is made and why is said, on its page and, with another file shown, from its row too; let go of and
//   written, it converts. A sheet's name typed over its tab with no Enter is the CSV's. From its row, all of them: three CSV files right below it.
//   A workbook whose formulas have no result (an array's over three cells among them): the page's foot and the toast say one number, the
//   toast of both sheets that it is of both.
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
    // A CSV converts since MF-18b, a small one.
    const table = await rowMenu(t, docRow(folder, "表.csv"));
    t.check(table.includes("转换为其他格式"), "表.csv: 转换为 (MF-18b)", JSON.stringify(table));
    t.check(JSON.stringify(await convertSubmenu(t)) === JSON.stringify(["Excel 工作簿", "JSONL"]), "into a workbook or a JSONL");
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

export async function folderConvertSheets(t, { openHome, waitFor, workbenchPost }) {
  if (SHOTS) await t.page.setViewport({ width: 1536, height: 864, deviceScaleFactor: 1.25 });
  const PRICES = "编号,名称,单价,进货日\n007,螺丝,1.50,2026/1/5\n010,\"垫片,大\",12.00,2026/12/28\n1-2,=SUM(A1),0.35,2026/3/1\n";
  const sheets = [
    { name: "一月", xml: ws(sheetRow(1, [inl("A1", "项目", 5), inl("B1", "金额", 5)]) + sheetRow(2, [inl("A2", "房租"), num("B2", "3500", 4)])) },
    { name: "二月", xml: ws(sheetRow(1, [inl("A1", "项目", 5), inl("B1", "金额", 5)]) + sheetRow(2, [inl("A2", "水电"), num("B2", "1234.5", 4)])) },
    { name: "底稿", state: "hidden", xml: ws(sheetRow(1, [inl("A1", "草稿")])) },
  ];
  const workbook = zipBuffer(book({ sheets, styles: STYLES }));
  const folder = await makeFolder(t, { openHome, workbenchPost }, "互转", { "价目.csv": PRICES, "账本.xlsx": workbook, "说明.md": "# 说明\n" });
  const at = (name) => path.join(folder.root, name);
  const checksNow = () => t.page.evaluate(() => [...document.querySelectorAll(".dialog .dialog-tick")].map((node) => [node.querySelector(".dialog-tick-name").textContent, node.getAttribute("aria-checked"), node.querySelector(".dialog-tick-note")?.textContent ?? ""]));
  const tick = (name) => t.page.evaluate((name) => [...document.querySelectorAll(".dialog .dialog-tick")].find((node) => node.querySelector(".dialog-tick-name").textContent === name)?.click(), name);
  const greyed = () => t.page.evaluate(() => document.querySelector(".dialog .dialog-btn.primary")?.disabled ?? null);
  const crumb = () => t.page.evaluate(() => document.querySelector(".topbar .crumb[data-current] .t")?.textContent ?? "");
  const said = async (words) => t.check(await waitFor(t, async () => (await toastNow(t))?.text === words, 8000), `the toast: ${words}`, JSON.stringify(await toastNow(t)));
  try {
    // ---------- a CSV into a workbook, and back ----------
    await t.page.waitForSelector(docRow(folder, "价目.csv"), { timeout: 10000 });
    await rowMenu(t, docRow(folder, "价目.csv"));
    const targets = await convertSubmenu(t);
    t.check(JSON.stringify(targets) === JSON.stringify(["Excel 工作簿", "JSONL"]), "a CSV's targets", JSON.stringify(targets));
    await shot(t, "csv-menu");
    await pickIn(t, "Excel 工作簿");
    t.check(await waitFor(t, () => exists(at("价目.xlsx")), 15000), "价目.xlsx written", JSON.stringify(await dialogNow(t)));
    await said("已转换为 Excel 工作簿");
    t.check(!(await exists(at("价目.csv"))) && !(await dialogNow(t)), "价目.csv in the bin, nothing asked");
    await shot(t, "csv-done");
    let frame = await openBook(t, waitFor, folder, "价目.xlsx");
    t.check(Boolean(frame), "it opens", JSON.stringify(openBook.seen));
    if (!frame) return;
    const cells = await Promise.all(["0:0", "1:0", "1:2", "1:3", "2:1", "3:0", "3:1"].map((place) => textAt(frame, place)));
    t.check(JSON.stringify(cells) === JSON.stringify(["编号", "007", "1.50", "2026/1/5", "垫片,大", "1-2", "=SUM(A1)"]), "every word as the CSV had it", JSON.stringify(cells));
    await shot(t, "csv-as-workbook");
    await rowMenu(t, docRow(folder, "价目.xlsx"));
    const of = await convertSubmenu(t);
    t.check(JSON.stringify(of) === JSON.stringify(["表格（CSV）"]), "a workbook's target", JSON.stringify(of));
    await shot(t, "xlsx-menu");
    await closeMenus(t);
    await clickToast(t, "撤销");
    t.check(await waitFor(t, async () => (await fs.readFile(at("价目.csv"), "utf8").catch(() => "")) === PRICES && !(await exists(at("价目.xlsx"))), 8000), "撤销: the CSV back, the workbook gone", JSON.stringify(await toastNow(t)));
    t.check(await waitFor(t, async () => (await crumb()) === "价目.csv", 8000), "the page back on it", await crumb());

    // ---------- the sheet on the page, from the top bar ----------
    frame = await openBook(t, waitFor, folder, "账本.xlsx");
    t.check(Boolean(frame), "账本.xlsx opened", JSON.stringify(openBook.seen));
    if (!frame) return;
    await frame.evaluate(() => [...document.querySelectorAll(".sv-tab")].find((node) => node.textContent === "二月").click());
    t.check(await waitFor(t, async () => (await textAt(frame, "1:0")) === "水电", 5000), "on 二月");
    await press(t, frame, "1:1");
    await t.page.keyboard.type("1300.25"); // (no Enter: the cell still open)
    await t.page.click('.topbar .icon-btn[aria-label="操作"]');
    await t.page.waitForSelector(".menu-item", { timeout: 5000 });
    await convertSubmenu(t, true);
    await shot(t, "xlsx-topbar");
    await pickIn(t, "表格（CSV）");
    t.check(await waitFor(t, async () => (await checksNow()).length === 4, 8000), "the card asks which", JSON.stringify(await checksNow()));
    t.check(JSON.stringify(await checksNow()) === JSON.stringify([["全部工作表", "mixed", ""], ["一月", "false", ""], ["二月", "true", ""], ["底稿", "false", "隐藏"]]), "the one on the page ticked, the hidden one said so", JSON.stringify(await checksNow()));
    await shot(t, "sheets");
    await tick("二月");
    t.check((await greyed()) === true, "none ticked: 转换 grey");
    await tick("二月");
    await clickDialog(t, "转换");
    t.check(await waitFor(t, () => exists(at("账本-二月.csv")), 10000), "账本-二月.csv written", JSON.stringify(await toastNow(t)));
    await said("已转换为表格（CSV）");
    t.check((await fs.readFile(at("账本-二月.csv"), "utf8")) === "项目,金额\n水电,1300.25\n" && (await exists(at("账本.xlsx"))), "its values in full, the one just typed too; the workbook where it was", await fs.readFile(at("账本-二月.csv"), "utf8"));
    t.check(await waitFor(t, async () => (await crumb()) === "账本-二月.csv", 8000), "the CSV on the page", await crumb());
    await t.sleep(600);
    await shot(t, "xlsx-as-csv");
    await clickToast(t, "撤销");
    t.check(await waitFor(t, async () => !(await exists(at("账本-二月.csv"))) && (await crumb()) === "账本.xlsx", 8000), "撤销: the CSV gone, the workbook on the page", await crumb());

    const asCsv = async () => {
      await t.page.click('.topbar .icon-btn[aria-label="操作"]');
      await t.page.waitForSelector(".menu-item", { timeout: 5000 });
      await convertSubmenu(t, true);
      await pickIn(t, "表格（CSV）");
    };
    const csvs = async () => (await fs.readdir(folder.root)).filter((name) => /^账本-/.test(name)).join();
    const second = async () => {
      frame = await openBook(t, waitFor, folder, "账本.xlsx");
      await frame.evaluate(() => [...document.querySelectorAll(".sv-tab")].at(-1).click());
      return waitFor(t, async () => (await textAt(frame, "1:0")) === "水电", 8000);
    };
    // ---------- while another program has the file open ----------
    if (process.platform === "win32") {
      t.check(await second(), "on 二月 again");
      const held = await holding(at("账本.xlsx"));
      t.check(held.locked, "open in another program");
      await press(t, frame, "1:1");
      await t.page.keyboard.type("1400");
      await asCsv();
      await said("Excel 正开着这个文件，改动还没存进去。先关掉 Excel，再试一次");
      t.check((await csvs()) === "" && !(await dialogNow(t)) && (await textAt(frame, "1:1")) === "1400" && (await lineOf(frame)) === "Excel 正开着", "nothing made, the words where they are", `${await csvs()} ${await textAt(frame, "1:1")} ${await lineOf(frame)}`);
      await shot(t, "xlsx-held");
      await t.page.click(docRow(folder, "价目.csv"));
      t.check(await waitFor(t, async () => (await crumb()) === "价目.csv", 8000), "another file shown", await crumb());
      await rowMenu(t, docRow(folder, "账本.xlsx"), true);
      await convertSubmenu(t);
      await pickIn(t, "表格（CSV）");
      await said("「账本.xlsx」里有改动还没存进文件。先打开它，等存好以后再转换");
      t.check((await csvs()) === "" && !(await dialogNow(t)), "from its row: nothing made either", await csvs());
      await clickToast(t, "打开");
      t.check(await waitFor(t, async () => (await crumb()) === "账本.xlsx", 8000), "opened from there", await crumb());
      await held.free();
      frame = await openBook(t, waitFor, folder, "账本.xlsx");
      t.check(await waitFor(t, async () => (await badgeOf(t)).includes("已保存") && (await lineOf(frame)) === "", 15000), "let go: written by itself", `${await badgeOf(t)} ${await lineOf(frame)}`);
    }

    // ---------- a sheet's name typed over its tab, no Enter ----------
    t.check(await second(), "二月 once more");
    const last = await frame.evaluate(() => { const { left, top, width, height } = [...document.querySelectorAll(".sv-tab")].at(-1).getBoundingClientRect(); return { x: left + width / 2, y: top + height / 2 }; });
    const outer = await (await frame.frameElement()).boundingBox();
    await t.page.mouse.click(outer.x + last.x, outer.y + last.y, { count: 2 });
    await waitFor(t, () => frame.evaluate(() => Boolean(document.querySelector(".sv-naming input"))), 3000);
    await t.page.keyboard.type("水电费");
    await asCsv();
    t.check(await waitFor(t, async () => (await checksNow()).length === 4, 8000), "the card asks which", JSON.stringify(await toastNow(t)));
    t.check(JSON.stringify((await checksNow()).filter(([, on]) => on === "true")) === JSON.stringify([["水电费", "true", ""]]), "by the name just typed, the sheet on the page ticked", JSON.stringify(await checksNow()));
    await clickDialog(t, "转换");
    t.check(await waitFor(t, async () => (await csvs()) === "账本-水电费.csv", 10000), "账本-水电费.csv written", await csvs());
    const words = await fs.readFile(at("账本-水电费.csv"), "utf8").catch(() => "");
    t.check(words === `项目,金额\n水电,${process.platform === "win32" ? "1400" : "1300.25"}\n`, "what waited for the other program in it", words);
    await said("已转换为表格（CSV）");
    await clickToast(t, "撤销");
    t.check(await waitFor(t, async () => (await csvs()) === "" && (await crumb()) === "账本.xlsx", 8000), "撤销", `${await csvs()} ${await crumb()}`);

    // ---------- every sheet, from its row ----------
    await rowMenu(t, docRow(folder, "账本.xlsx"), true);
    await convertSubmenu(t);
    await pickIn(t, "表格（CSV）");
    await waitFor(t, async () => (await checksNow()).length === 4, 8000);
    await tick("全部工作表");
    t.check((await checksNow()).every(([, on]) => on === "true"), "全部工作表 ticks them all", JSON.stringify(await checksNow()));
    await shot(t, "sheets-all");
    await clickDialog(t, "转换");
    await said("已转换为 3 个 CSV 文件");
    const wanted = ["账本.xlsx", "账本-一月.csv", "账本-水电费.csv", "账本-底稿.csv"];
    t.check(await waitFor(t, async () => { const rows = await rowsOf(t, folder); return JSON.stringify(rows.slice(rows.indexOf("账本.xlsx"), rows.indexOf("账本.xlsx") + 4)) === JSON.stringify(wanted); }, 8000), "the three right below it", JSON.stringify(await rowsOf(t, folder)));
    t.check((await crumb()) === "账本.xlsx", "the workbook stays on the page", await crumb());
    await shot(t, "xlsx-as-csvs");
    await clickToast(t, "撤销");
    t.check(await waitFor(t, async () => (await fs.readdir(folder.root)).sort().join() === ["价目.csv", "账本.xlsx", "说明.md"].sort().join(), 8000), "撤销: all three gone", (await fs.readdir(folder.root)).join());

    // ---------- formulas without a result: counted alike at the page's foot and after converting ----------
    const none = (ref) => `<c r="${ref}"/>`;
    await fs.writeFile(at("没算.xlsx"), zipBuffer(book({ sheets: [
      { name: "甲", xml: ws([sheetRow(1, [num("A1", 3), '<c r="B1"><f t="array" ref="B1:B3">A1:A3*10</f></c>', fx("C1", "NOW()+A1", null)]), sheetRow(2, [num("A2", 4), none("B2")]), sheetRow(3, [num("A3", 5), none("B3")])].join("")) },
      { name: "乙", xml: ws(sheetRow(1, [num("A1", 1), fx("B1", "NOW()", null)])) },
    ] })));
    await t.page.waitForSelector(docRow(folder, "没算.xlsx"), { timeout: 10000 });
    frame = await openBook(t, waitFor, folder, "没算.xlsx");
    t.check(Boolean(frame), "没算.xlsx opened", JSON.stringify(openBook.seen));
    if (!frame) return;
    const foot = () => frame.evaluate(() => { const node = document.querySelector(".sv-note"); return node && !node.hidden ? node.textContent : ""; });
    t.check(await waitFor(t, async () => (await foot()) === "2 个公式还没有重新算，用 Excel 打开就会算", 4000), "its foot as it opens: two formulas", await foot());
    const detail = () => t.page.evaluate(() => document.querySelector(".toast.show")?.textContent ?? "");
    await asCsv();
    await waitFor(t, async () => (await checksNow()).length === 3, 8000);
    await clickDialog(t, "转换");
    t.check(await waitFor(t, async () => (await detail()).includes("有 2 个公式没有算好的结果，它们的格子在 CSV 里空着"), 8000), "converted: the same two, their cells blank", await detail());
    t.check((await fs.readFile(at("没算-甲.csv"), "utf8")) === "3\n4\n5\n", "blank in the CSV", await fs.readFile(at("没算-甲.csv"), "utf8"));
    await clickToast(t, "撤销");
    t.check(await waitFor(t, async () => !(await exists(at("没算-甲.csv"))) && (await crumb()) === "没算.xlsx", 8000), "撤销", await crumb());
    await rowMenu(t, docRow(folder, "没算.xlsx"), true);
    await convertSubmenu(t);
    await pickIn(t, "表格（CSV）");
    await waitFor(t, async () => (await checksNow()).length === 3, 8000);
    await tick("全部工作表");
    await clickDialog(t, "转换");
    t.check(await waitFor(t, async () => (await detail()).includes("这 2 个工作表一共有 3 个公式没有算好的结果"), 8000), "both sheets: said to be of both", await detail());
    await shot(t, "xlsx-uncalculated");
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
    for (const [name, expected] of [["配置.json", ["YAML"]], ["服务.yaml", ["JSON"]], ["表.csv", ["Excel 工作簿", "JSONL"]], ["记录.jsonl", ["表格（CSV）"]], ["笔记.md", ["Gallery 文档", "文本（TXT）"]]]) {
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
    for (const [name, expected] of [["表.csv", ["Excel 工作簿", "JSONL"]], ["服务.yaml", ["JSON"]]]) {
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
