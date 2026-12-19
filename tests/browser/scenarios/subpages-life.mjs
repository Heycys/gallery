import fs from "node:fs/promises";
import path from "node:path";
import { addByCommand } from "./folder-sidebar.mjs";

// Subpages' S2a in the workbench (docs/folders.md "Subpages"; the server's src/server/document-lifecycle.mjs rename, the workbench's
// workspace/commands.ts renameFolderEntry and workspace/askLinks.ts askMixed). Since S3 a pair is one row of the sidebar, the page's,
// its folder opened by the page's arrow (pageRow: the page's row, its data-kids its folder); what this sees is what a rename of the page does to them.
// subpagesRenameMixed: a page renamed in the sidebar's rename field takes its folder of its name along (only pages and pictures in
// it: no question; the folder open in the sidebar stays open under its new name); one whose folder holds a file of others' asks
// first, Gallery's own dialog (「方案」文件夹里还有别的文件, 取消 / 只改这一页 / 连同文件夹一起 the primary, flat buttons), each
// doing what it says. GALLERY_SHOTS: the dialog, light and dark.

const SHOTS = process.env.GALLERY_SHOTS ?? "";
const write = async (file, text) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, text);
};
const exists = (file) => fs.stat(file).then(() => true, () => false);
const readOr = (file) => fs.readFile(file, "utf8").catch(() => null);
const section = (folder) => `.section[data-folder="${folder.id}"]`;
const docRow = (folder, relative) => `${section(folder)} .row.folder-doc[data-path="${relative}"]`;
const dirRow = (folder, relative) => `${section(folder)} .row.folder-dir[data-path="${relative}"]`;
// A page's row with its folder of its name (S3: a pair is one row, the page's; its arrow opens the folder)
const pageRow = (folder, relative, dir) => `${section(folder)} .row.folder-doc[data-path="${relative}"][data-kids="${dir}"]`;
const openArrow = (t, selector) => t.page.evaluate((selector) => { const row = document.querySelector(selector); if (row?.getAttribute("aria-expanded") !== "true") row?.querySelector(".row-chevron")?.click(); }, selector);
const dialogOf = (t) => t.page.evaluate(() => {
  const dialog = document.querySelector(".dialog");
  if (!dialog) return null;
  const buttons = [...dialog.querySelectorAll(".dialog-btn")];
  return {
    title: dialog.querySelector(".dialog-title, h2, h3")?.textContent ?? "",
    text: dialog.textContent,
    buttons: buttons.map((button) => ({ text: button.textContent, primary: button.classList.contains("primary") })),
    flat: buttons.every((button) => getComputedStyle(button).borderTopWidth === "0px" && !/inset/.test(getComputedStyle(button).boxShadow)),
  };
});
const clickDialog = (t, text) => t.page.evaluate((text) => [...document.querySelectorAll(".dialog .dialog-btn")].find((button) => button.textContent === text).click(), text);
async function shot(t, name) {
  if (!SHOTS) return;
  await fs.mkdir(SHOTS, { recursive: true });
  await t.sleep(300);
  await t.page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
}
// The rename field of a document's row, opened by F2 on it (a double click opens a tab since the user's 2026-12-17, item 56), `name`
// typed over its stem, Enter.
async function renameRow(t, waitFor, selector, name) {
  await t.page.waitForSelector(selector, { timeout: 10000 });
  const at = await t.page.evaluate((selector) => { const box = document.querySelector(`${selector} .row-title`).getBoundingClientRect(); return { x: box.left + Math.min(10, box.width / 2), y: box.top + box.height / 2 }; }, selector);
  await t.page.mouse.click(at.x, at.y);
  await t.sleep(150);
  await t.page.keyboard.press("F2");
  t.check(await waitFor(t, () => t.page.evaluate(() => Boolean(document.querySelector(".row-rename"))), 3000), "the rename field");
  await t.page.keyboard.type(name);
  await t.press("Enter");
}

export async function subpagesRenameMixed(t, { openHome, waitFor, workbenchPost }) {
  const root = path.join(t.root, "subpages");
  await fs.rm(root, { recursive: true, force: true });
  const files = {
    "方案.md": "# 方案\n\n看 [调研](方案/调研.md)\n",
    "方案/调研.md": "# 调研\n\n回 [方案](../方案.md)\n",
    "笔记.md": "# 笔记\n",
    "笔记/摘录.md": "# 摘录\n\n回 [笔记](../笔记.md)\n",
    "笔记/代码.ts": "export const x = 1;\n",
  };
  for (const [file, text] of Object.entries(files)) await write(path.join(root, ...file.split("/")), text);
  const folder = { root, id: null };
  await openHome(t);
  t.check((await addByCommand(t, workbenchPost, folder)).status === 200, "the folder registered");
  await openHome(t);
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  await t.page.waitForSelector(pageRow(folder, "方案.md", "方案"), { timeout: 10000 });
  t.check(!(await t.page.$(dirRow(folder, "方案"))), "one row for the pair (no folder row)");

  // Only pages in its folder: renamed with it, no question; the folder open in the sidebar stays open by its new name.
  await openArrow(t, pageRow(folder, "方案.md", "方案"));
  t.check(await waitFor(t, () => t.page.evaluate((selector) => document.querySelector(selector)?.getAttribute("aria-expanded") === "true", pageRow(folder, "方案.md", "方案")), 5000), "its folder opened");
  await renameRow(t, waitFor, docRow(folder, "方案.md"), "计划");
  t.check(await waitFor(t, async () => (await exists(path.join(root, "计划.md"))) && (await exists(path.join(root, "计划", "调研.md"))), 8000), "the page and its folder renamed on disk");
  t.check(!(await exists(path.join(root, "方案"))) && (await dialogOf(t)) === null, "no question, nothing left by the old name");
  t.check(await waitFor(t, async () => (await readOr(path.join(root, "计划", "调研.md"))) === "# 调研\n\n回 [方案](../计划.md)\n", 8000), "its subpage's link written, asked of no one", await readOr(path.join(root, "计划", "调研.md")));
  t.check(await waitFor(t, () => t.page.evaluate((selector) => document.querySelector(selector)?.getAttribute("aria-expanded") === "true", pageRow(folder, "计划.md", "计划")), 8000), "the folder still open, by its new name");

  // A file of others' in its folder: asked first, nothing done until answered.
  await renameRow(t, waitFor, docRow(folder, "笔记.md"), "随笔");
  t.check(await waitFor(t, async () => Boolean(await dialogOf(t)), 5000), "asked");
  const asked = await dialogOf(t);
  t.check(asked.title === "「笔记」文件夹里还有别的文件" && asked.text.includes("里面除了子页面还有 1 个别的文件（例如 代码.ts）"), "the question, as the plan says it", JSON.stringify(asked));
  t.check(JSON.stringify(asked.buttons) === JSON.stringify([{ text: "取消", primary: false }, { text: "只改这一页", primary: false }, { text: "连同文件夹一起", primary: true }]), "取消, 只改这一页, 连同文件夹一起 (the primary)", JSON.stringify(asked.buttons));
  t.check(asked.flat, "no button with a border line");
  t.check(await exists(path.join(root, "笔记.md")), "asked: nothing renamed yet");
  await shot(t, "mixed-light");
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "dark" }]);
  await shot(t, "mixed-dark");
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  await clickDialog(t, "取消");
  await t.sleep(400);
  t.check((await exists(path.join(root, "笔记.md"))) && (await exists(path.join(root, "笔记", "代码.ts"))), "取消: nothing done");

  await renameRow(t, waitFor, docRow(folder, "笔记.md"), "随笔");
  t.check(await waitFor(t, async () => Boolean(await dialogOf(t)), 5000), "asked again");
  await clickDialog(t, "只改这一页");
  // The page alone: its subpage's link to it is another document's now (the folder stays), asked as a rename asks.
  t.check(await waitFor(t, async () => (await dialogOf(t))?.title === "有 1 篇文档引用了它，要一并更新链接吗？", 5000), "只改这一页: its subpage's link asked about, as another's", JSON.stringify(await dialogOf(t)));
  await clickDialog(t, "一并更新");
  t.check(await waitFor(t, () => exists(path.join(root, "随笔.md")), 8000), "只改这一页: the page renamed");
  t.check((await exists(path.join(root, "笔记", "代码.ts"))) && (await waitFor(t, async () => (await readOr(path.join(root, "笔记", "摘录.md"))) === "# 摘录\n\n回 [笔记](../随笔.md)\n", 8000)), "its folder left where it is (the pair parted), the link as answered");

  await renameRow(t, waitFor, docRow(folder, "随笔.md"), "笔记");
  t.check(await waitFor(t, async () => (await dialogOf(t))?.title === "有 1 篇文档引用了它，要一并更新链接吗？", 5000), "back to its folder's name: the link asked about again");
  await clickDialog(t, "一并更新");
  t.check(await waitFor(t, () => exists(path.join(root, "笔记.md")), 8000), "back to its folder's name: a pair again");
  await renameRow(t, waitFor, docRow(folder, "笔记.md"), "札记");
  t.check(await waitFor(t, async () => Boolean(await dialogOf(t)), 5000), "asked once more");
  await clickDialog(t, "连同文件夹一起");
  t.check(await waitFor(t, async () => (await exists(path.join(root, "札记.md"))) && (await exists(path.join(root, "札记", "代码.ts"))), 8000), "连同文件夹一起: both renamed");
  t.check(await waitFor(t, async () => (await readOr(path.join(root, "札记", "摘录.md"))) === "# 摘录\n\n回 [笔记](../札记.md)\n", 8000), "its subpage's link written", await readOr(path.join(root, "札记", "摘录.md")));
  t.check(await waitFor(t, () => t.page.evaluate((selector) => Boolean(document.querySelector(selector)), pageRow(folder, "札记.md", "札记")), 8000), "the sidebar lists the pair by its new name");
  await shot(t, "renamed-light");
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "dark" }]);
  await shot(t, "renamed-dark");
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
}

// The toast on now (the last one shown): its words, its second line, its button.
const toastNow = (t) => t.page.evaluate(() => {
  const toast = [...document.querySelectorAll(".toast.show")].at(-1);
  if (!toast) return null;
  return { text: toast.querySelector(".toast-text")?.firstChild?.textContent ?? toast.querySelector("span")?.textContent ?? "", detail: toast.querySelector(".toast-detail")?.textContent ?? null, button: toast.querySelector("button")?.textContent ?? null };
});
const clickToast = (t, words) => t.page.evaluate((words) => [...document.querySelectorAll(".toast.show button")].find((node) => node.textContent === words)?.click(), words);
const expanded = (t, selector) => t.page.evaluate((selector) => document.querySelector(selector)?.getAttribute("aria-expanded") ?? null, selector);
// The rename field of a document's row (F2 on it), its whole name replaced by `name` (Ctrl+A first: a name with another extension), Enter.
async function renameWhole(t, waitFor, selector, name) {
  await t.page.waitForSelector(selector, { timeout: 10000 });
  const at = await t.page.evaluate((selector) => { const box = document.querySelector(`${selector} .row-title`).getBoundingClientRect(); return { x: box.left + Math.min(10, box.width / 2), y: box.top + box.height / 2 }; }, selector);
  await t.page.mouse.click(at.x, at.y);
  await t.sleep(150);
  await t.page.keyboard.press("F2");
  t.check(await waitFor(t, () => t.page.evaluate(() => document.activeElement?.classList.contains("row-rename") ?? false), 3000), "the rename field");
  await t.page.keyboard.down("Control");
  await t.page.keyboard.press("a");
  await t.page.keyboard.up("Control");
  await t.page.keyboard.type(name);
  await t.press("Enter");
}

// subpagesUnconvertFolder: a page renamed with another extension (转.md to 换.html: a rename that converts) takes its folder along
// (the folder open in the sidebar open by its new name); the toast's 撤销 brings both back, the folder open again by its old name,
// said as routine (已撤销转换, nothing more). Where the folder cannot go back (another program made a 转/ meanwhile: the server's
// `folderLeft`), the toast says so (子页面的文件夹没能改回原来的名字，它在「换」), the folder left at 换 with what it holds, still open there.
// GALLERY_SHOTS: that toast, light and dark.
export async function subpagesUnconvertFolder(t, { openHome, waitFor, workbenchPost }) {
  const root = path.join(t.root, "subpages-unconvert");
  await fs.rm(root, { recursive: true, force: true });
  const files = { "转.md": "# 转\n\n看 [子](转/子.md)\n", "转/子.md": "# 子\n\n回 [转](../转.md)\n", "另.md": "# 另\n" };
  for (const [file, text] of Object.entries(files)) await write(path.join(root, ...file.split("/")), text);
  const folder = { root, id: null };
  await openHome(t);
  t.check((await addByCommand(t, workbenchPost, folder)).status === 200, "the folder registered");
  await openHome(t);
  await t.page.waitForSelector(pageRow(folder, "转.md", "转"), { timeout: 10000 });
  await openArrow(t, pageRow(folder, "转.md", "转"));
  t.check(await waitFor(t, async () => (await expanded(t, pageRow(folder, "转.md", "转"))) === "true", 5000), "its folder opened");

  // Renamed with another extension, converted (a lossy conversion asked: 转换), the toast's 撤销 waited for.
  const convert = async () => {
    await renameWhole(t, waitFor, docRow(folder, "转.md"), "换.html");
    t.check(await waitFor(t, async () => {
      if ((await t.page.evaluate(() => document.querySelector(".dialog .dialog-btn.primary")?.textContent ?? null)) === "转换") await t.page.evaluate(() => document.querySelector(".dialog .dialog-btn.primary").click());
      return (await exists(path.join(root, "换.html"))) && (await exists(path.join(root, "换", "子.md"))) && !(await exists(path.join(root, "转.md")));
    }, 10000), "converted, its folder along");
    t.check(await waitFor(t, async () => (await toastNow(t))?.text === "已转换为 Gallery 文档" && (await toastNow(t))?.button === "撤销", 5000), "the toast with 撤销", JSON.stringify(await toastNow(t)));
    t.check(await waitFor(t, async () => (await expanded(t, pageRow(folder, "换.html", "换"))) === "true", 8000), "the folder still open, by its new name");
  };

  await convert();
  await clickToast(t, "撤销");
  t.check(await waitFor(t, async () => (await exists(path.join(root, "转.md"))) && (await exists(path.join(root, "转", "子.md"))) && !(await exists(path.join(root, "换"))) && !(await exists(path.join(root, "换.html"))), 10000), "撤销: the page and its folder back");
  t.check(await waitFor(t, async () => (await toastNow(t))?.text === "已撤销转换", 5000) && (await toastNow(t))?.detail === null, "said as routine, nothing more", JSON.stringify(await toastNow(t)));
  t.check(await waitFor(t, async () => (await expanded(t, pageRow(folder, "转.md", "转"))) === "true", 8000), "the folder open again, by its old name", await expanded(t, pageRow(folder, "转.md", "转")));

  // Another program's 转/ made meanwhile: the folder cannot go back, said; it stays at 换 with its subpage, open there.
  await convert();
  await fs.mkdir(path.join(root, "转"));
  await clickToast(t, "撤销");
  t.check(await waitFor(t, () => exists(path.join(root, "转.md")), 10000), "撤销: the page back");
  t.check(await waitFor(t, async () => (await toastNow(t))?.text === "已撤销转换" && (await toastNow(t))?.detail === "子页面的文件夹没能改回原来的名字，它在「换」", 5000), "said: the folder left at 换", JSON.stringify(await toastNow(t)));
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  await shot(t, "unconvert-left-light");
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "dark" }]);
  await shot(t, "unconvert-left-dark");
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  t.check((await exists(path.join(root, "换", "子.md"))) && (await fs.readdir(path.join(root, "转"))).length === 0, "its folder at 换 with its subpage, the other program's 转/ untouched");
  t.check(await waitFor(t, async () => (await expanded(t, dirRow(folder, "换"))) === "true", 8000), "the folder open where it is", await expanded(t, dirRow(folder, "换")));
}

// The row's ··· menu (更多操作), the item of `label` clicked.
async function rowMenu(t, selector, label) {
  await t.page.waitForSelector(selector, { timeout: 10000 });
  await t.page.hover(selector);
  await t.page.evaluate((selector) => document.querySelector(`${selector} .row-act[aria-label="更多操作"]`).click(), selector);
  await t.page.waitForSelector(".menu-item", { timeout: 5000 });
  await t.page.evaluate((label) => [...document.querySelectorAll(".menu-item")].find((item) => item.querySelector(".mi-label")?.textContent === label).click(), label);
  await t.sleep(250);
}

// subpagesTrashPair (S2b; the server's src/server/document-lifecycle.mjs removePair, the workbench's workspace/commands.ts
// trashFolderEntry): a page deleted from its row's menu goes into the bin with its folder of its name, both gone from the disk, the
// toast 已移至回收区：方案 和它的 2 个子页面 with 撤销, which brings both back byte for byte. One whose folder holds a file of others'
// asks first, Gallery's own dialog (「笔记」文件夹里还有别的文件, 取消 / 只删这一页 / 一起移到回收站 the primary, a danger one, flat
// buttons), nothing deleted until answered; 只删这一页 the page alone, its folder left (「笔记.md」已移至回收区). GALLERY_SHOTS: the toast and the dialog,
// light and dark.
export async function subpagesTrashPair(t, { openHome, waitFor, workbenchPost }) {
  const root = path.join(t.root, "subpages-trash");
  await fs.rm(root, { recursive: true, force: true });
  const files = {
    "方案.md": "# 方案\n\n看 [甲](方案/甲.md)\n",
    "方案/甲.md": "# 甲\n\n回 [方案](../方案.md)\n",
    "方案/乙.md": "# 乙\n",
    "笔记.md": "# 笔记\n",
    "笔记/摘录.md": "# 摘录\n",
    "笔记/代码.ts": "export const x = 1;\n",
    "另.md": "# 另\n",
  };
  for (const [file, text] of Object.entries(files)) await write(path.join(root, ...file.split("/")), text);
  const folder = { root, id: null };
  await openHome(t);
  t.check((await addByCommand(t, workbenchPost, folder)).status === 200, "the folder registered");
  await openHome(t);
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  await t.page.waitForSelector(docRow(folder, "方案.md"), { timeout: 10000 });

  // Only pages in its folder: deleted with it, no question; one toast for the two, its 撤销.
  await rowMenu(t, docRow(folder, "方案.md"), "移到回收区");
  t.check(await waitFor(t, async () => !(await exists(path.join(root, "方案.md"))) && !(await exists(path.join(root, "方案"))), 8000), "the page and its folder gone from the disk");
  t.check((await dialogOf(t)) === null, "no question");
  t.check(await waitFor(t, async () => (await toastNow(t))?.text === "已移至回收区：方案 和它的 2 个子页面" && (await toastNow(t))?.button === "撤销", 5000), "the toast says its subpages, with 撤销", JSON.stringify(await toastNow(t)));
  t.check(await waitFor(t, () => t.page.evaluate((selectors) => selectors.every((selector) => !document.querySelector(selector)), [docRow(folder, "方案.md"), dirRow(folder, "方案")]), 8000), "neither row in the sidebar");
  await shot(t, "trash-pair-light");
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "dark" }]);
  await shot(t, "trash-pair-dark");
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  await clickToast(t, "撤销");
  t.check(await waitFor(t, async () => (await exists(path.join(root, "方案.md"))) && (await exists(path.join(root, "方案", "乙.md"))), 10000), "撤销: both back");
  for (const file of ["方案.md", "方案/甲.md", "方案/乙.md"]) t.check((await readOr(path.join(root, ...file.split("/")))) === files[file], `撤销: ${file} byte for byte`);
  t.check(await waitFor(t, () => t.page.evaluate((selector) => Boolean(document.querySelector(selector)), pageRow(folder, "方案.md", "方案")), 8000), "the pair's row back in the sidebar");

  // A file of others' in its folder: asked first, nothing deleted until answered.
  await rowMenu(t, docRow(folder, "笔记.md"), "移到回收区");
  t.check(await waitFor(t, async () => Boolean(await dialogOf(t)), 5000), "asked");
  const asked = await dialogOf(t);
  t.check(asked.title === "「笔记」文件夹里还有别的文件" && asked.text.includes("里面除了子页面还有 1 个别的文件（例如 代码.ts）"), "the question", JSON.stringify(asked));
  t.check(JSON.stringify(asked.buttons) === JSON.stringify([{ text: "取消", primary: false }, { text: "只删这一页", primary: false }, { text: "一起移到回收站", primary: true }]), "取消, 只删这一页, 一起移到回收站 (the primary)", JSON.stringify(asked.buttons));
  t.check(asked.flat, "no button with a border line");
  t.check(await exists(path.join(root, "笔记.md")), "asked: nothing deleted yet");
  await shot(t, "trash-mixed-light");
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "dark" }]);
  await shot(t, "trash-mixed-dark");
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  await clickDialog(t, "取消");
  await t.sleep(400);
  t.check((await exists(path.join(root, "笔记.md"))) && (await exists(path.join(root, "笔记", "代码.ts"))), "取消: nothing done");
  t.check(await waitFor(t, () => t.page.evaluate((selector) => Boolean(document.querySelector(selector)), docRow(folder, "笔记.md")), 5000), "取消: its row back");

  await rowMenu(t, docRow(folder, "笔记.md"), "移到回收区");
  t.check(await waitFor(t, async () => Boolean(await dialogOf(t)), 5000), "asked again");
  await clickDialog(t, "只删这一页");
  t.check(await waitFor(t, async () => !(await exists(path.join(root, "笔记.md"))), 8000), "只删这一页: the page gone");
  t.check((await exists(path.join(root, "笔记", "代码.ts"))) && (await exists(path.join(root, "笔记", "摘录.md"))), "its folder left where it is");
  t.check(await waitFor(t, async () => (await toastNow(t))?.text === "「笔记.md」已移至回收区", 5000), "said as one page's delete", JSON.stringify(await toastNow(t)));
}
