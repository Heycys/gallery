import fs from "node:fs/promises";
import path from "node:path";
import { recordsOnDisk } from "../../registry-records.mjs";
import { addByCommand } from "./folder-sidebar.mjs";

// What stage P4b gives a local folder's column (docs/folders.md "Files and folders", "The settings").
// folderRenameLinks: a document's row menu (the groups of a Gallery
// document's), 重命名 on the row with the name's stem selected, the question when other documents link to it (一并更新 /
// 只改名), the file renamed and the link written again, a folder renamed too, a new folder named on its row.
// folderTrashRestore: where the system's bin cannot take a file (3p: the server started with GALLERY_SYSTEM_TRASH=off, a network
// drive's case), 移到回收站 asks first (这里用不了系统回收站: 取消 / 移到回收区), then into Gallery's own trash (the file out of the
// folder), 撤销, 设置 › 回收区 listing it with its folder's name and putting it back with its id; back where something holds its
// path, a new name asked. (The system's bin itself: folder-lifecycle.mjs folderDeleteRecycle.)
// folderSettingsCard: the column's menu (文件夹设置…, 移除文件夹), the settings card written into settings.json in
// Gallery's data folder, an excluded folder leaving the column. folderRemoveColumn: 移除文件夹 forgets the folder alone
// (its state kept), 撤销 puts the column back where it was. folderColumnMenu (the user's of 2026-12-13): the column's menu in their
// order with no heading row, 全部折叠 turning into 全部展开 in its place with the menu left open, 重命名 naming the column alone, a
// folder row showing no number, folded or open, in 文档 or 全部文件 (0.5.2). folderColumnMenuFiles (find-and-text, 2026-12-13): no 全部折叠 or 全部展开 in
// the menu of a column that holds files alone.
// folderRenameProps (ob-relink, the check's review): in an Obsidian vault, links of a front matter Gallery leaves as written (an
// anchor of the value, a quote the new name breaks) are said: only such links, the question has no 一并更新 (取消 / 仍然改名, why
// listed under it); beside links it can update, one more line under 一并更新's question; afterwards the toast names the files.

const write = async (file, text) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, text);
};
const exists = (file) => fs.stat(file).then(() => true, () => false);
const SHOTS = process.env.GALLERY_P4B_SHOTS ?? "";
const shot = async (t, name) => { if (SHOTS) await t.page.screenshot({ path: path.join(SHOTS, `${name}.png`) }); };

async function makeFolder(t, { openHome, workbenchPost }, name, files) {
  const root = path.join(t.root, name);
  await fs.rm(root, { recursive: true, force: true });
  for (const [file, text] of Object.entries(files)) await write(path.join(root, file), text);
  const folder = { root, id: null, state: null };
  if (SHOTS) await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  await openHome(t);
  t.check((await addByCommand(t, workbenchPost, folder)).status === 200, "the folder registered");
  await openHome(t);
  return folder;
}
const section = (folder) => `.section[data-folder="${folder.id}"]`;
const docRow = (folder, relative) => `${section(folder)} .row.folder-doc[data-path="${relative}"]`;
const dirRow = (folder, relative) => `${section(folder)} .row.folder-dir[data-path="${relative}"]`;
const rowsOf = (t, folder) => t.page.evaluate((selector) => [...document.querySelectorAll(`${selector} .row[data-scope="folder"]`)].map((row) => row.dataset.path), section(folder));
// A row's ＋ menu (MF-17; the user's 2026-12-17 order: 新建 Gallery 文档, 新建 Markdown, 新建其他… / 新建文件夹, 导入为 Gallery 文档…): its labels, `label` chosen (none: closed again).
async function folderPlusMenu(t, selector, label = null) {
  await t.page.hover(selector);
  // A real click (not a synthetic .click()): a document open elsewhere may still hold focus in its iframe,
  // and Escape's window listener never sees the key unless a real click first takes focus back.
  await t.page.click(`${selector} .row-act[aria-label="在这个文件夹里新建文档"]`);
  await t.page.waitForSelector(".menu-item", { timeout: 5000 });
  const labels = await t.page.evaluate(() => [...document.querySelectorAll(".menu .menu-item, .menu .menu-sep")].map((node) => (node.classList.contains("menu-sep") ? "—" : node.querySelector(".mi-label")?.textContent)));
  if (label) await t.page.evaluate((label) => [...document.querySelectorAll(".menu-item")].find((item) => item.querySelector(".mi-label")?.textContent === label).click(), label);
  else await t.press("Escape");
  await t.sleep(250);
  return labels;
}
// A row's ··· menu (or a right click on it): its labels, `label` chosen (none: closed again).
async function folderRowMenu(t, selector, label = null, right = false) {
  if (right) {
    const at = await t.page.evaluate((selector) => { const rect = document.querySelector(selector).getBoundingClientRect(); return { x: rect.left + 40, y: rect.top + rect.height / 2 }; }, selector);
    await t.page.mouse.click(at.x, at.y, { button: "right" });
  } else {
    await t.page.hover(selector);
    await t.page.evaluate((selector) => document.querySelector(`${selector} .row-act[aria-label="更多操作"]`).click(), selector);
  }
  await t.page.waitForSelector(".menu-item", { timeout: 5000 });
  const labels = await t.page.evaluate(() => [...document.querySelectorAll(".menu .menu-item, .menu .menu-sep")].map((node) => (node.classList.contains("menu-sep") ? "—" : node.querySelector(".mi-label")?.textContent)));
  if (label) await t.page.evaluate((label) => [...document.querySelectorAll(".menu-item")].find((item) => item.querySelector(".mi-label")?.textContent === label).click(), label);
  else await t.press("Escape");
  await t.sleep(250);
  return labels;
}
// The name typed into the row's rename box (what is selected replaced), Enter.
async function typeName(t, words) {
  await t.page.waitForSelector(".row-rename", { timeout: 5000 });
  await t.page.keyboard.type(words);
  await t.press("Enter");
}
const dialogButtons = (t) => t.page.evaluate(() => [...document.querySelectorAll(".dialog .dialog-btn")].map((button) => ({ text: button.textContent, primary: button.classList.contains("primary") })));
const clickDialog = (t, text) => t.page.evaluate((text) => [...document.querySelectorAll(".dialog .dialog-btn")].find((button) => button.textContent === text).click(), text);

export async function folderRenameLinks(t, { openHome, waitFor, workbenchPost, dialogTitle }) {
  const folder = await makeFolder(t, { openHome, workbenchPost }, "renamed", {
    "a.md": "# 首页\n\n看 [计划](项目/计划.md#目标)。\n",
    "项目/计划.md": "# 计划\n\n## 目标\n\n写完。\n",
    "其他.md": "没人引用。\n",
  });
  t.check(await waitFor(t, () => t.page.evaluate((selector) => Boolean(document.querySelector(selector)), dirRow(folder, "项目")), 10000), "its rows");
  await t.page.evaluate((selector) => document.querySelector(selector).click(), dirRow(folder, "项目"));
  await t.page.waitForSelector(docRow(folder, "项目/计划.md"), { timeout: 8000 });
  const id = await t.page.evaluate((selector) => document.querySelector(selector).dataset.id, docRow(folder, "项目/计划.md"));

  // A document's row: ··· beside it; its menu in a Gallery document's groups, no 新建 (a folder's row has them).
  const docLabels = await folderRowMenu(t, docRow(folder, "项目/计划.md"));
  t.check(JSON.stringify(docLabels) === JSON.stringify(["重命名", "复制路径", "选择多个", "—", "创建副本", "在右侧打开", "在文件夹中显示", "—", "添加到合集", "移动到文件夹", "转换为其他格式", "—", "移到回收区"]), "a document's four groups with three submenus and 移到回收区 on its own", JSON.stringify(docLabels));
  const dirLabels = await folderRowMenu(t, dirRow(folder, "项目"), null, true);
  t.check(JSON.stringify(dirLabels) === JSON.stringify(["重命名", "—", "复制路径", "打开本地文件夹", "—", "选择多个", "移动到…", "—", "移到回收站"]), "a folder's (a right click): its own actions in the same groups, no 新建 or 导入 (MF-17: they are its ＋ menu's)", JSON.stringify(dirLabels));
  const plusLabels = await folderPlusMenu(t, dirRow(folder, "项目"));
  t.check(JSON.stringify(plusLabels) === JSON.stringify(["新建 Gallery 文档", "新建 Markdown", "新建其他…", "—", "新建文件夹", "导入为 Gallery 文档…"]), "a folder's ＋ menu: 新建 Gallery 文档, 新建 Markdown, 新建其他… ›, a line, 新建文件夹, 导入为 Gallery 文档…", JSON.stringify(plusLabels));
  if (SHOTS) {
    await t.page.hover(docRow(folder, "项目/计划.md"));
    await t.page.evaluate((selector) => document.querySelector(`${selector} .row-act[aria-label="更多操作"]`).click(), docRow(folder, "项目/计划.md"));
    await t.page.waitForSelector(".menu-item", { timeout: 5000 });
    await shot(t, "1-doc-row-menu");
    await t.press("Escape");
    await t.sleep(250);
  }
  const flat = await t.page.evaluate(() => [...document.querySelectorAll(".dialog-btn, .row-act")].every((node) => getComputedStyle(node).borderTopWidth === "0px"));
  t.check(flat, "no button with a border line");

  // 重命名: the box on the row, the stem selected; others link to it: asked, 一并更新 / 只改名; 一并更新 writes the link.
  await folderRowMenu(t, docRow(folder, "项目/计划.md"), "重命名");
  await t.page.waitForSelector(".row-rename", { timeout: 5000 });
  const box = await t.page.evaluate(() => { const input = document.querySelector(".row-rename"); return { value: input.value, from: input.selectionStart, to: input.selectionEnd }; });
  t.check(box.value === "计划.md" && box.from === 0 && box.to === 2, "the box on the row holds its name, the stem selected", JSON.stringify(box));
  await typeName(t, "计划书");
  t.check((await dialogTitle(t)) === "有 1 篇文档引用了它，要一并更新链接吗？", "asked, as the user said it", await dialogTitle(t));
  const buttons = await dialogButtons(t);
  t.check(JSON.stringify(buttons) === JSON.stringify([{ text: "只改名", primary: false }, { text: "一并更新", primary: true }]), "只改名, 一并更新 (the primary)", JSON.stringify(buttons));
  await t.sleep(300);
  await shot(t, "2-rename-asked");
  await clickDialog(t, "一并更新");
  t.check(await waitFor(t, () => exists(path.join(folder.root, "项目", "计划书.md")), 8000), "the file renamed");
  t.check(!(await exists(path.join(folder.root, "项目", "计划.md"))), "the old name gone");
  t.check(await waitFor(t, async () => (await fs.readFile(path.join(folder.root, "a.md"), "utf8")) === "# 首页\n\n看 [计划](项目/计划书.md#目标)。\n", 8000), "the link written again, its anchor kept, nothing else");
  t.check(await waitFor(t, () => t.page.evaluate((selector, id) => document.querySelector(selector)?.dataset.id === id, docRow(folder, "项目/计划书.md"), id), 8000), "its row under its new name, its id the same");

  // No one links to it: renamed at once, no question.
  await t.page.waitForSelector(docRow(folder, "其他.md"));
  await folderRowMenu(t, docRow(folder, "其他.md"), "重命名");
  await typeName(t, "别的");
  t.check(await waitFor(t, () => exists(path.join(folder.root, "别的.md")), 8000), "renamed at once");
  t.check(!(await t.page.evaluate(() => Boolean(document.querySelector(".dialog")))), "no question");

  // A folder renamed: links into it asked about; 只改名 leaves the link.
  await folderRowMenu(t, dirRow(folder, "项目"), "重命名");
  await t.page.waitForSelector(".row-rename", { timeout: 5000 });
  await t.page.keyboard.type("项目 2026");
  await t.press("Enter");
  t.check((await dialogTitle(t))?.startsWith("有 1 篇文档引用了它"), "a link into it: asked");
  await clickDialog(t, "只改名");
  t.check(await waitFor(t, () => exists(path.join(folder.root, "项目 2026", "计划书.md")), 8000), "the folder renamed");
  t.check((await fs.readFile(path.join(folder.root, "a.md"), "utf8")).includes("(项目/计划书.md#目标)"), "只改名: the link as it was");
  t.check(await waitFor(t, () => t.page.evaluate((selector, id) => document.querySelector(selector)?.dataset.id === id, docRow(folder, "项目 2026/计划书.md"), id), 8000), "what it holds under the new folder, open still, its id the same");

  // 新建文件夹 (a folder's menu): made in it, named on its row.
  await folderPlusMenu(t, dirRow(folder, "项目 2026"), "新建文件夹");
  await t.page.waitForSelector(".row-rename", { timeout: 8000 });
  t.check(await exists(path.join(folder.root, "项目 2026", "新建文件夹")), "新建文件夹 made");
  await t.page.keyboard.type("草稿");
  await t.press("Enter");
  t.check(await waitFor(t, () => exists(path.join(folder.root, "项目 2026", "草稿")), 8000), "named on its row");
  t.check(await waitFor(t, async () => (await rowsOf(t, folder)).includes("项目 2026/草稿"), 8000), "listed, though empty");
}

export async function folderRenameProps(t, { openHome, waitFor, workbenchPost, dialogTitle }) {
  const folder = await makeFolder(t, { openHome, workbenchPost }, "vault-props", {
    ".obsidian/app.json": "{}",
    "甲.md": "# 甲\n",
    "乙.md": "# 乙\n",
    "锚.md": "---\nup: &a \"[[甲]]\"\n---\n只有属性带锚点指向甲。\n",
    "混.md": "---\nup: '[[乙]]'\nrel: \"[[乙]]\"\n---\n正文 [[乙]]\n",
  });
  t.check(await waitFor(t, () => t.page.evaluate((selector) => Boolean(document.querySelector(selector)), docRow(folder, "甲.md")), 10000), "its rows");
  const dialogItems = () => t.page.evaluate(() => [...document.querySelectorAll(".dialog .dialog-list li")].map((item) => item.textContent));
  const dark = async (on) => { if (SHOTS) await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: on ? "dark" : "light" }]); };
  const both = async (name) => {
    if (!SHOTS) return;
    await t.sleep(300);
    await shot(t, `${name}-light`);
    await dark(true);
    await t.sleep(300);
    await shot(t, `${name}-dark`);
    await dark(false);
    await t.sleep(200);
  };

  // Only a link with an anchor of its own: nothing Gallery could update, so no 一并更新; why, under the question.
  await folderRowMenu(t, docRow(folder, "甲.md"), "重命名");
  await typeName(t, "甲甲");
  t.check((await dialogTitle(t)) === "有 1 篇文档引用了它，Gallery 没法更新这些链接", "asked, no 一并更新 to offer", await dialogTitle(t));
  t.check(JSON.stringify(await dialogButtons(t)) === JSON.stringify([{ text: "取消", primary: false }, { text: "仍然改名", primary: true }]), "取消, 仍然改名 (the primary)", JSON.stringify(await dialogButtons(t)));
  const why = await dialogItems();
  t.check(why.length === 1 && why[0].startsWith("1 篇的链接在属性里，带锚点"), "why, a line under it", JSON.stringify(why));
  t.check((await t.page.evaluate(() => document.querySelector(".dialog .dialog-message")?.textContent ?? "")).includes("锚.md"), "the file named");
  await both("1-props-only-asked");
  await clickDialog(t, "仍然改名");
  t.check(await waitFor(t, () => exists(path.join(folder.root, "甲甲.md")), 8000), "renamed");
  t.check((await fs.readFile(path.join(folder.root, "锚.md"), "utf8")) === "---\nup: &a \"[[甲]]\"\n---\n只有属性带锚点指向甲。\n", "its link as written");

  // Beside links it can update (a name with a quote: the single-quoted one stays): 一并更新 asked, one more line under it; the toast
  // names the file whose property link stayed.
  await t.page.waitForSelector(docRow(folder, "乙.md"), { timeout: 8000 });
  await folderRowMenu(t, docRow(folder, "乙.md"), "重命名");
  await typeName(t, "Bob's");
  t.check((await dialogTitle(t)) === "有 1 篇文档引用了它，要一并更新链接吗？", "asked as before", await dialogTitle(t));
  const line = await dialogItems();
  t.check(line.length === 1 && line[0].startsWith("其中 1 篇属性里的链接带锚点、类型标签，或者改了 YAML 会读成别的值"), "one more line under it", JSON.stringify(line));
  await both("2-props-some-asked");
  await clickDialog(t, "一并更新");
  t.check(await waitFor(t, async () => (await fs.readFile(path.join(folder.root, "混.md"), "utf8")) === "---\nup: '[[乙]]'\nrel: \"[[Bob's]]\"\n---\n正文 [[Bob's]]\n", 8000), "the others written, the single-quoted one as it was");
  let toast = null;
  await waitFor(t, async () => (toast = await t.page.evaluate(() => {
    const node = document.querySelector(".toast.show");
    return node ? { text: node.querySelector(".toast-text")?.firstChild?.textContent ?? node.textContent, detail: node.querySelector(".toast-detail")?.textContent ?? null } : null;
  })), 5000);
  t.check(toast?.text === "已改名，更新了 1 篇文档里的链接" && toast?.detail === "1 篇文档属性里的链接没有改（带锚点、类型标签，或者改了 YAML 会读成别的值）：混.md", "the toast names it", JSON.stringify(toast));
  await both("3-props-left-toast");
  const flat = await t.page.evaluate(() => [...document.querySelectorAll(".dialog-btn, .toast button")].every((node) => getComputedStyle(node).borderTopWidth === "0px"));
  t.check(flat, "no button with a border line");
}

export async function folderTrashRestore(t, { openHome, waitFor, workbenchPost, settingsMenu }) {
  await t.restart({ env: { GALLERY_SYSTEM_TRASH: "off" } });
  try {
    await gallerysTrash(t, { openHome, waitFor, workbenchPost, settingsMenu });
  } finally {
    await t.restart();
  }
}
// 移到回收站 with no system bin: asked (取消 leaves it, 移到回收区 goes on), into Gallery's own trash.
async function trashAsked(t, selector) {
  await folderRowMenu(t, selector, "移到回收区");
}
async function gallerysTrash(t, { openHome, waitFor, workbenchPost, settingsMenu }) {
  const folder = await makeFolder(t, { openHome, workbenchPost }, "thrown", { "a.md": "# A\n\n正文。\n", "b.md": "# B\n", "large/keep.md": "# Keep\n" });
  await t.page.waitForSelector(docRow(folder, "a.md"), { timeout: 10000 });
  const id = await t.page.evaluate((selector) => document.querySelector(selector).dataset.id, docRow(folder, "a.md"));
  await t.page.evaluate((selector) => document.querySelector(selector).click(), docRow(folder, "a.md"));
  await t.sleep(800);
  await fs.writeFile(path.join(folder.root, "large", "bulk.bin"), "");
  await fs.truncate(path.join(folder.root, "large", "bulk.bin"), 101 * 1024 * 1024);
  await folderRowMenu(t, '.section[data-folder="' + folder.id + '"] .row.folder-dir[data-path="large"]', "移到回收站");
  await t.page.waitForSelector(".dialog .dialog-btn", { timeout: 8000 });
  const asked0 = await t.page.evaluate(() => ({ title: document.querySelector(".dialog-title")?.textContent, buttons: [...document.querySelectorAll(".dialog .dialog-btn")].map((button) => ({ text: button.textContent, primary: button.classList.contains("primary") })) }));
  t.check(asked0.title === "这里用不了系统回收站" && JSON.stringify(asked0.buttons) === JSON.stringify([{ text: "取消", primary: false }, { text: "移到回收区", primary: true }]), "no system bin: asked first", JSON.stringify(asked0));
  await shot(t, "1-no-bin-ask");
  await t.page.evaluate(() => [...document.querySelectorAll(".dialog .dialog-btn")].find((button) => button.textContent === "取消").click());
  await t.sleep(400);
  t.check(await exists(path.join(folder.root, "large", "bulk.bin")), "取消: nothing done");
  // The open document thrown away, the folder's reads (folder/tree) held back as a slow disk would until the toast is shown: the
  // column read after it finds the open document gone, and the workbench, going to another, says nothing over the toast and its
  // 撤销 (navigation.ts goneQuietly; the order a loaded machine gave).
  await t.page.evaluate(() => {
    const read = window.fetch;
    window.__treeHeld = new Promise((resolve) => { window.__treeGo = resolve; });
    window.fetch = async (...request) => {
      if (String(request[0]).includes("folder/tree")) await window.__treeHeld;
      return read(...request);
    };
  });
  const toastNow = () => t.page.evaluate(() => document.querySelector(".toast.show")?.textContent ?? "");
  await trashAsked(t, docRow(folder, "a.md"));
  t.check(await waitFor(t, async () => !(await exists(path.join(folder.root, "a.md"))), 8000), "the file out of the folder");
  const trash = path.join(folder.state, "trash");
  const entries = await fs.readdir(trash).catch(() => []);
  t.check(entries.length === 1 && (await exists(path.join(trash, entries[0], "item", "a.md"))), "in Gallery's own trash (its data folder), not the system's", JSON.stringify(entries));
  await waitFor(t, async () => (await toastNow()).includes("已移至回收区"), 8000);
  await t.page.evaluate(() => { window.__treeGo(); window.__treeHeld = null; });
  t.check(await waitFor(t, async () => !(await rowsOf(t, folder)).includes("a.md"), 8000), "out of the column");
  await t.sleep(400);
  const toast = await toastNow();
  t.check(toast.includes("「a.md」已移至回收区") && toast.includes("撤销"), "the toast, with 撤销, nothing said over it", toast);
  await t.page.evaluate(() => [...document.querySelectorAll(".toast button")].find((node) => node.textContent === "撤销").click());
  t.check(await waitFor(t, () => exists(path.join(folder.root, "a.md")), 8000), "撤销: back");
  t.check(await waitFor(t, () => t.page.evaluate((selector, id) => document.querySelector(selector)?.dataset.id === id, docRow(folder, "a.md"), id), 8000), "with its id");

  // 设置 › 回收区: listed with its folder's name; 恢复 puts it back.
  await trashAsked(t, docRow(folder, "a.md"));
  await waitFor(t, async () => !(await exists(path.join(folder.root, "a.md"))), 8000);
  await settingsMenu(t, "回收区");
  await t.page.waitForSelector(".trash-item", { timeout: 5000 });
  const listed = await t.page.evaluate(() => [...document.querySelectorAll(".trash-item")].map((item) => ({ title: item.querySelector(".trash-name")?.textContent, tip: item.querySelector(".trash-name")?.getAttribute("data-tip") })));
  t.check(listed.some((item) => item.title === "a.mdthrown" && item.tip === "a.md"), "in 回收区 with its folder's name, its place under the pointer", JSON.stringify(listed));
  await shot(t, "3-trash-list");
  await t.page.evaluate(() => [...document.querySelectorAll(".trash-item")].find((item) => item.querySelector(".trash-name")?.textContent.startsWith("a.md")).querySelector('.setting-recover').click());
  t.check(await waitFor(t, () => exists(path.join(folder.root, "a.md")), 8000), "恢复: back where it was");
  await t.press("Escape");
  t.check(await waitFor(t, () => t.page.evaluate((selector, id) => document.querySelector(selector)?.dataset.id === id, docRow(folder, "a.md"), id), 8000), "its id again");

  // Its path taken meanwhile: a new name asked, a free one offered; Enter restores it under that one.
  await trashAsked(t, docRow(folder, "a.md"));
  await waitFor(t, async () => !(await exists(path.join(folder.root, "a.md"))), 8000);
  await write(path.join(folder.root, "a.md"), "新的一篇。\n");
  // Its toast's 撤销 (shown once the workbench has read the list again: on a loaded machine after the file is gone).
  t.check(await waitFor(t, async () => (await toastNow()).includes("「a.md」已移至回收区"), 8000), "thrown away again: its toast", await toastNow());
  await t.page.evaluate(() => [...document.querySelectorAll(".toast button")].find((node) => node.textContent === "撤销")?.click());
  await t.page.waitForSelector(".dialog input.dialog-input", { timeout: 8000 });
  const asked = await t.page.evaluate(() => ({ title: document.querySelector(".dialog-title").textContent, value: document.querySelector(".dialog-input").value, buttons: [...document.querySelectorAll(".dialog .dialog-btn")].map((button) => button.textContent) }));
  t.check(asked.title === "「a.md」那里已经有同名的了" && asked.value === "a 2.md" && JSON.stringify(asked.buttons) === JSON.stringify(["取消", "恢复"]), "a new name asked, a free one offered", JSON.stringify(asked));
  await t.sleep(400);
  await shot(t, "4-restore-name");
  await t.press("Enter");
  t.check(await waitFor(t, () => exists(path.join(folder.root, "a 2.md")), 8000), "restored under the name given");
  t.check((await fs.readFile(path.join(folder.root, "a.md"), "utf8")) === "新的一篇。\n", "the new file left as it is");
  t.check(await waitFor(t, () => t.page.evaluate((selector, id) => document.querySelector(selector)?.dataset.id === id, docRow(folder, "a 2.md"), id), 8000), "its own id with it");

  // r7-trash-fix: its folder off the sidebar (移除这一栏), its entry still listed under the folder's name; 恢复 says to add the
  // folder back first and writes nothing; added back by its path (its id with it), listed once, and 恢复 puts it back.
  await trashAsked(t, docRow(folder, "b.md"));
  t.check(await waitFor(t, async () => !(await exists(path.join(folder.root, "b.md"))), 8000), "b.md into Gallery's trash");
  await t.press("Escape");
  t.check((await workbenchPost(t, "folder-remove", { id: folder.id })).status === 200, "the folder off the sidebar");
  await settingsMenu(t, "回收区");
  const bRows = () => t.page.evaluate(() => [...document.querySelectorAll(".trash-item")].filter((item) => item.querySelector(".trash-name .t")?.textContent === "b.md").map((item) => item.querySelector(".trash-name")?.textContent));
  t.check(await waitFor(t, async () => JSON.stringify(await bRows()) === JSON.stringify(["b.mdthrown"]), 8000), "still in 回收区, under its folder's name", JSON.stringify(await bRows()));
  await shot(t, "5-trash-away");
  await t.page.evaluate(() => [...document.querySelectorAll(".trash-item")].find((item) => item.querySelector(".trash-name .t")?.textContent === "b.md").querySelector(".setting-recover").click());
  const awayToast = await waitFor(t, async () => (await toastNow()).includes("所在的文件夹已经从侧栏移除了"), 8000);
  t.check(awayToast && (await toastNow()).includes(`${path.basename(folder.root)}」添加回侧栏`), "恢复: says to add the folder back, by its place", await toastNow());
  await t.sleep(400);
  t.check(!(await exists(path.join(folder.root, "b.md"))), "nothing written");
  await t.press("Escape");
  t.check((await workbenchPost(t, "folder-add", { path: folder.root })).status === 200, "added back");
  await settingsMenu(t, "回收区");
  t.check(await waitFor(t, async () => (await bRows()).length === 1, 8000) && (await bRows()).length === 1, "listed once", JSON.stringify(await bRows()));
  await t.page.evaluate(() => [...document.querySelectorAll(".trash-item")].find((item) => item.querySelector(".trash-name .t")?.textContent === "b.md").querySelector(".setting-recover").click());
  t.check(await waitFor(t, () => exists(path.join(folder.root, "b.md")), 8000), "恢复 once added back: back where it was");
  await t.press("Escape");
}

export async function folderSettingsCard(t, { openHome, waitFor, workbenchPost, sideColumnMenu }) {
  const folder = await makeFolder(t, { openHome, workbenchPost }, "settled", { "a.md": "# A\n\n![远](https://example.com/a.png)\n", "归档/old.md": "旧的。\n" });
  await t.page.waitForSelector(dirRow(folder, "归档"), { timeout: 10000 });
  if (SHOTS) {
    await t.page.evaluate((id) => document.querySelector(`.sec-head[data-column="${id}"] .row-act[aria-label="这一栏的操作"]`).click(), folder.id);
    await t.page.waitForSelector(".menu-item", { timeout: 5000 });
    await shot(t, "6-column-menu");
    await t.press("Escape");
    await t.sleep(250);
  }
  const labels = await sideColumnMenu(t, folder.id);
  t.check(!labels.includes("刷新列表"), "the folder menu has no manual refresh");
  for (const label of ["复制本地路径", "打开本地文件夹", "文件夹设置…", "移除文件夹"]) t.check(labels.includes(label), `the column's menu: ${label}`, JSON.stringify(labels));
  await sideColumnMenu(t, folder.id, "文件夹设置…");
  await t.page.waitForSelector(".folder-settings .folder-exclude", { timeout: 8000 });
  const projectFile = path.join(folder.state, "settings.json");
  const stored = async () => JSON.parse(await fs.readFile(projectFile, "utf8").catch(() => "{}"));
  const open = () => t.page.evaluate(() => Boolean(document.querySelector(".folder-settings")));
  // A real click on the card's head (a click event alone moves no focus): the box that had it loses it.
  const clickHead = async () => {
    const at = await t.page.evaluate(() => { const rect = document.querySelector(".folder-settings-head").getBoundingClientRect(); return { x: rect.left + 10, y: rect.top + rect.height / 2 }; });
    await t.page.mouse.click(at.x, at.y);
  };
  const toasts = () => t.page.evaluate(() => [...document.querySelectorAll(".toast.show")].map((node) => node.textContent));
  // The four switches of the folder (显示的格式's are blocks with a box, a format each since MF-1, apart: folderTextFormats).
  const switches = () => t.page.evaluate(() => [...document.querySelectorAll('.folder-settings [role="switch"]')].map((node) => [node.dataset.key, node.getAttribute("aria-checked")]));
  const card = await t.page.evaluate(() => ({
    head: document.querySelector(".folder-settings-head")?.textContent, focused: document.activeElement?.className ?? "",
    buttons: [...document.querySelectorAll(".folder-settings button")].filter((node) => !["switch", "checkbox"].includes(node.getAttribute("role"))).map((node) => node.textContent),
    save: document.querySelectorAll(".folder-settings-save").length, selects: document.querySelectorAll(".folder-settings select").length,
  }));
  t.check(card.head === "文件夹设置settled" && card.focused.includes("folder-exclude"), "its head; the caret in its one box", JSON.stringify(card));
  t.check(JSON.stringify(await switches()) === JSON.stringify([["gitignore", "true"], ["remoteImages", "true"], ["subpages", "true"], ["trust", "false"]]), "four switches: three on (同名文件夹作为子页面 too, S3 of the subpages), 允许联网 off (restricted, the default)", JSON.stringify(await switches()));
  t.check(card.save === 0 && JSON.stringify(card.buttons) === '["添加新格式"]' && card.selects === 0, "no 保存 and no button but the switches and 添加新格式 (0.5.2: folderOwnFormats); no browser dropdown", JSON.stringify(card));
  // The card tidied (the user's 2026-12-06: 感觉有些乱; 字太多了，这些灰色字，都不要写，光标可以停那一会以黑色框提示词出现 … 一个运行联网按钮开关不就可以了吗;
  // 这个选项卡不需要加保存按钮): two groups, no line between them, each item its name alone; what the grey lines said is the dark tip
  // under the pointer; the old 信任 and its two choices gone for the one switch 允许联网.
  const layout = await t.page.evaluate(() => {
    const groups = [...document.querySelectorAll(".folder-settings-group")];
    const words = [...document.querySelectorAll(".folder-settings")].map((node) => {
      const copy = node.cloneNode(true);
      for (const each of copy.querySelectorAll("input, textarea")) each.remove();
      return copy.textContent;
    })[0];
    return {
      groups: groups.map((group) => [...group.querySelectorAll(".folder-field-name, .comp-toggle-name, .folder-format-name")].map((node) => node.textContent)),
      words, hints: document.querySelectorAll(".folder-field-hint, .comp-opt-hint, .folder-trust, .folder-trust-opt, [role=radio]").length,
      tips: [...document.querySelectorAll(".folder-field-name, .comp-opt")].map((node) => [node.querySelector(".comp-toggle-name")?.textContent ?? node.textContent, node.dataset.tip]),
      lines: [...document.querySelectorAll(".folder-settings *")].filter((node) => !node.matches("input, textarea") && (parseFloat(getComputedStyle(node).borderTopWidth) > 0 || parseFloat(getComputedStyle(node).borderBottomWidth) > 0 || node.localName === "hr")).length,
    };
  });
  t.check(JSON.stringify(layout.groups) === JSON.stringify([["排除的路径"], ["按 .gitignore 跳过", "显示远程图片", "同名文件夹作为子页面", "允许联网"], ["显示的格式", "Markdown", "网页", "Excel", "CSV", "JSON", "JSONL", "YAML", "文本", "LaTeX", "PDF", "图片", "音视频"]]), "three groups: the excluded paths (no 附件位置 since 2026-12-27), the four switches, the formats shown (MF-1; none of the folder's own after them: no example VSIX, 0.5.2)", JSON.stringify(layout.groups));
  t.check(layout.words === "文件夹设置settled排除的路径按 .gitignore 跳过显示远程图片同名文件夹作为子页面允许联网显示的格式Markdown网页ExcelCSVJSONJSONLYAML文本LaTeXPDF图片音视频添加新格式" && layout.hints === 0, "nothing on the card but the names (no grey line, no 信任 and its choices)", JSON.stringify(layout));
  t.check(layout.lines === 0, "no lines on it", JSON.stringify(layout));
  // 2026-12-13 (settings-cards: “选项卡太宽了”, “不要一个格式一行……一个格式+旁边一个像待办一样的打勾正方形块……一行就可以放几个格式，格式+打勾放到一个个圆角矩形里面”):
  // the card 300 wide (360 before), 显示的格式 as rounded blocks, each a name and a to-do's box (16px, 5px corners; filled blue when ticked),
  // several to a row, none past the card's edge; no switch among them.
  const blocks = await t.page.evaluate(() => {
    const pop = document.querySelector(".folder-settings-pop").getBoundingClientRect();
    const boxes = [...document.querySelectorAll(".folder-settings-formats .folder-format")];
    const rects = boxes.map((node) => node.getBoundingClientRect());
    const tops = rects.map((rect) => Math.round(rect.top));
    const mark = boxes[0]?.querySelector(".folder-check");
    const markStyle = mark ? getComputedStyle(mark) : null;
    return {
      width: Math.round(pop.width), count: boxes.length, roles: [...new Set(boxes.map((node) => node.getAttribute("role")))],
      rows: new Set(tops).size, perRow: Math.max(...tops.map((top) => tops.filter((each) => each === top).length)),
      inside: rects.every((rect) => rect.left >= pop.left && rect.right <= pop.right + 0.5),
      radius: boxes[0] ? getComputedStyle(boxes[0]).borderTopLeftRadius : "", markSize: mark ? [markStyle.width, markStyle.height, markStyle.borderTopLeftRadius] : [],
      ticked: mark ? markStyle.backgroundColor : "", switches: document.querySelectorAll('.folder-settings-formats [role="switch"], .folder-settings-formats .mi-switch').length,
    };
  });
  t.check(blocks.width === 300 && blocks.inside, "the card 300 wide, every block inside it", JSON.stringify(blocks));
  t.check(blocks.count === 12 && JSON.stringify(blocks.roles) === '["checkbox"]' && blocks.switches === 0, "显示的格式: twelve blocks (Excel the fifth, LaTeX the ninth, then PDF, 图片 and 音视频, none after them: no example VSIX), each a checkbox, no switch", JSON.stringify(blocks));
  t.check(blocks.perRow >= 2 && blocks.rows < blocks.count, "several blocks to a row, not one a line", JSON.stringify(blocks));
  t.check(blocks.radius === "8px" && JSON.stringify(blocks.markSize) === JSON.stringify(["16px", "16px", "5px"]) && blocks.ticked !== "rgba(0, 0, 0, 0)", "a rounded block, its box a to-do's (16px, 5px corners), blue when ticked", JSON.stringify(blocks));
  // The acceptance round after it (2026-12-13): the tick 12px in the 16px box like the to-do's (it was 16px, a third too big), the block's resting
  // fill the workbench's grey (--bacIntTra, not the field's 3% that light mode hardly shows).
  const look = await t.page.evaluate(() => {
    const box = document.querySelector(".folder-settings-formats .folder-format");
    const svg = box?.querySelector(".folder-check svg")?.getBoundingClientRect();
    const alpha = (color) => { const m = /rgba?\(([^)]+)\)/.exec(color); const p = m ? m[1].split(/[ ,\/]+/).filter(Boolean).map(Number) : []; return p.length > 3 ? p[3] : 1; };
    const probe = document.createElement("i");
    probe.style.background = "var(--bacIntTra)";
    document.body.append(probe);
    const wanted = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return { tick: svg ? [Math.round(svg.width), Math.round(svg.height)] : [], rest: box ? getComputedStyle(box).backgroundColor : "", wanted, alpha: box ? alpha(getComputedStyle(box).backgroundColor) : 0 };
  });
  t.check(JSON.stringify(look.tick) === "[12,12]" && look.rest === look.wanted && look.alpha >= 0.05, "the tick 12px in its box; the block at rest is the workbench's grey fill", JSON.stringify(look));
  const tips = Object.fromEntries(layout.tips);
  t.check(tips["排除的路径"]?.includes(".gitignore") && tips["按 .gitignore 跳过"]?.includes("不列出") && tips["显示远程图片"]?.includes("灰色方块"), "what the grey lines said is each name's tip", JSON.stringify(tips));
  t.check(tips["允许联网"] === "文件夹里的网页（.html）能访问网上的 https 地址；关着时尽量拦下它们联网，不保证完全隔离", "允许联网: the one sentence of its tip", JSON.stringify(tips));
  // The tip waits for the pointer to rest (the workbench's TIP_DELAY), then the dark box says it.
  const row = await t.page.evaluate(() => { const rect = document.querySelector('.comp-opt[data-key="trust"] .comp-toggle-name').getBoundingClientRect(); return { x: rect.left + 20, y: rect.top + rect.height / 2 }; });
  await t.page.mouse.move(row.x - 30, row.y);
  await t.page.mouse.move(row.x, row.y);
  const tipNow = () => t.page.evaluate(() => { const tip = document.querySelector(".tip.show"); return tip ? tip.textContent : ""; });
  t.check((await tipNow()) === "", "the tip is not there as the pointer arrives");
  t.check(await t.page.$eval('.comp-opt[data-key="trust"]', node => {
    const style = getComputedStyle(node);
    return style.cursor === "pointer" && style.backgroundColor !== "rgba(0, 0, 0, 0)";
  }), "folder settings still give the full clickable row hover feedback");
  t.check(await waitFor(t, async () => (await tipNow()) === tips["允许联网"], 4000), "the pointer rests on 允许联网: its tip shows", await tipNow());
  // A key reaching a format block draws the blue ring (base.css, as on any block grey at rest); a click leaves none.
  await t.page.mouse.move(2, 2);
  await t.page.focus(".folder-settings-formats .folder-format");
  await t.page.keyboard.press("Tab");
  const ring = await t.page.evaluate(() => {
    const node = document.activeElement;
    return { onBlock: !!node?.matches?.(".folder-settings-formats .folder-format"), shadow: node ? getComputedStyle(node).boxShadow : "", outline: node ? getComputedStyle(node).outlineStyle : "" };
  });
  t.check(ring.onBlock && ring.shadow !== "none" && ring.shadow.includes("0px 0px 0px 4px") && ring.outline === "none", "a key reaching a format block draws the ring (not the browser's outline)", JSON.stringify(ring));
  await shot(t, "card-focus-light");
  await t.page.evaluate(() => document.activeElement?.blur());
  if (SHOTS) {
    await shot(t, "card-tip");
    await t.page.mouse.move(2, 2);
    await t.sleep(300);
    await shot(t, "card-light");
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "dark" }]);
    await t.sleep(400);
    await shot(t, "card-dark");
    await t.page.mouse.move(row.x - 30, row.y);
    await t.page.mouse.move(row.x, row.y);
    await t.sleep(900);
    await shot(t, "card-tip-dark");
    await t.page.mouse.move(2, 2);
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
    await t.sleep(300);
  }
  await t.page.mouse.move(2, 2);

  // No 保存: a switch turned is written at once, the card stays, nothing said.
  await t.page.evaluate(() => document.querySelector('.folder-settings [data-key="remoteImages"]').click());
  t.check(await waitFor(t, async () => (await stored()).remoteImages === false, 6000), "显示远程图片 off: written into settings.json at once", JSON.stringify(await stored()));
  await t.page.evaluate(() => document.querySelector('.folder-settings [data-key="trust"]').click());
  t.check(await waitFor(t, async () => (await stored()).trust === "trusted", 6000), "允许联网 on: trust \"trusted\"", JSON.stringify(await stored()));
  await t.page.evaluate(() => document.querySelector('.folder-settings [data-key="trust"]').click());
  t.check(await waitFor(t, async () => (await stored()).trust === "restricted", 6000), "允许联网 off again: trust \"restricted\"", JSON.stringify(await stored()));
  await t.page.evaluate(() => document.querySelector('.folder-settings [data-key="trust"]').click());
  t.check(await waitFor(t, async () => (await stored()).trust === "trusted", 6000), "允许联网 on once more: trusted (what the other test reads)", JSON.stringify(await stored()));
  await t.page.evaluate(() => document.querySelector('.folder-settings [data-key="gitignore"]').click());
  t.check(await waitFor(t, async () => (await stored()).gitignore === false, 6000), "按 .gitignore 跳过 off: written at once", JSON.stringify(await stored()));
  t.check(JSON.stringify(await switches()) === JSON.stringify([["gitignore", "false"], ["remoteImages", "false"], ["subpages", "true"], ["trust", "true"]]), "the switches show what was turned", JSON.stringify(await switches()));
  t.check((await open()) && (await toasts()).length === 0, "the card stays open and nothing is said", JSON.stringify(await toasts()));

  // 排除的路径 (many lines: Enter makes a new line, nothing written until the box loses the focus).
  await t.page.focus(".folder-exclude");
  await t.page.keyboard.type("归档/");
  await t.page.keyboard.press("Enter");
  await t.page.keyboard.type("*.tmp");
  t.check((await t.page.evaluate(() => document.querySelector(".folder-exclude").value)) === "归档/\n*.tmp", "Enter in the lines box is a new line");
  await t.sleep(500);
  t.check(!((await stored()).exclude ?? []).includes("归档/"), "…and nothing is written while it is typed in", JSON.stringify(await stored()));
  await clickHead();
  t.check(await waitFor(t, async () => JSON.stringify((await stored()).exclude) === JSON.stringify(["归档/", "*.tmp"]), 6000), "it loses the focus: the lines are written", JSON.stringify(await stored()));
  t.check(await waitFor(t, async () => !(await rowsOf(t, folder)).includes("归档"), 8000), "the excluded folder leaves the column");
  t.check((await open()) && (await toasts()).length === 0, "the card stays open and nothing is said", JSON.stringify(await toasts()));
  // Lines that cannot be (one past 500 characters): a red line under the box, the words kept, nothing written, the card open; typing
  // again takes the line away.
  const lines = async (text) => {
    await t.page.focus(".folder-exclude");
    await t.page.keyboard.down("Control");
    await t.page.keyboard.press("KeyA");
    await t.page.keyboard.up("Control");
    await t.page.keyboard.type(text);
  };
  const long = "x".repeat(501);
  await lines(long);
  await clickHead();
  await waitFor(t, () => t.page.evaluate(() => Boolean(document.querySelector(".folder-field-error"))), 6000);
  const wrong = await t.page.evaluate(() => {
    const line = document.querySelector(".folder-field-error");
    const field = document.querySelector(".folder-exclude");
    return { line: line?.textContent ?? "", color: line ? getComputedStyle(line).color : "", under: line ? line.getBoundingClientRect().top >= field.getBoundingClientRect().bottom - 1 : false, value: field.value, count: document.querySelectorAll(".folder-field-error").length };
  });
  const kept = async () => JSON.stringify((await stored()).exclude);
  t.check(wrong.line === "排除的路径不对" && wrong.under && wrong.count === 1, "a bad line: one red line under the box says so", JSON.stringify(wrong));
  t.check(wrong.value === long && (await kept()) === JSON.stringify(["归档/", "*.tmp"]) && (await open()), "the words kept, nothing written, the card open", await kept());
  await shot(t, "card-error");
  await t.page.focus(".folder-exclude");
  await t.page.keyboard.type("x");
  t.check(await t.page.evaluate(() => document.querySelectorAll(".folder-field-error").length === 0), "typing again takes the red line away");
  // Esc: what is being typed is written first (the card closes either way).
  await lines("归档/\n*.bak");
  await t.press("Escape");
  t.check(await waitFor(t, async () => !(await open()), 4000), "Esc closes the card");
  t.check(await waitFor(t, async () => (await kept()) === JSON.stringify(["归档/", "*.bak"]), 6000), "Esc: the lines being typed were written first", await kept());
  t.check((await toasts()).length === 0, "and nothing is said", JSON.stringify(await toasts()));
  // Open again: it all reads back.
  await sideColumnMenu(t, folder.id, "文件夹设置…");
  await t.page.waitForSelector(".folder-settings .folder-exclude", { timeout: 8000 });
  const again = await t.page.evaluate(() => ({ exclude: document.querySelector(".folder-exclude").value, switches: [...document.querySelectorAll('.folder-settings [role="switch"]')].map((node) => [node.dataset.key, node.getAttribute("aria-checked")]) }));
  t.check(again.exclude === "归档/\n*.bak" && JSON.stringify(again.switches) === JSON.stringify([["gitignore", "false"], ["remoteImages", "false"], ["subpages", "true"], ["trust", "true"]]), "opened again: everything as it was left", JSON.stringify(again));
  // A click outside: the lines being typed are written first.
  await t.page.focus(".folder-exclude");
  await t.page.keyboard.down("Control");
  await t.page.keyboard.press("End");
  await t.page.keyboard.up("Control");
  await t.page.keyboard.type("\n临时/");
  await t.page.mouse.click(900, 500);
  t.check(await waitFor(t, async () => !(await open()), 4000), "a click outside closes the card");
  t.check(await waitFor(t, async () => JSON.stringify((await stored()).exclude) === JSON.stringify(["归档/", "*.bak", "临时/"]), 6000), "a click outside: the lines being typed were written first", JSON.stringify(await stored()));
  // A bad line when the card closes on it: nowhere to put a red line, so the toast says so; nothing is written.
  await sideColumnMenu(t, folder.id, "文件夹设置…");
  await t.page.waitForSelector(".folder-settings .folder-exclude", { timeout: 8000 });
  await lines(long);
  await t.press("Escape");
  t.check(await waitFor(t, async () => (await toasts()).some((text) => text.includes("排除的路径不对")), 6000), "closed on a bad line: the toast says so", JSON.stringify(await toasts()));
  t.check((await kept()) === JSON.stringify(["归档/", "*.bak", "临时/"]), "and nothing was written", await kept());
  // The two refusals above are the server's 400s, seen by the console; nothing else.
  const refused = t.takeErrors();
  t.check(refused.length === 2 && refused.every((text) => /status of 400 \(Bad Request\)/.test(text)), "the two refused lines are the only page errors", refused.join(" | "));
  const project = await stored();
  t.check(project.remoteImages === false && project.trust === "trusted" && project.gitignore === false && !("attachments" in project), "everything written into settings.json in Gallery's data folder", JSON.stringify(project));
  t.check(!(await fs.readdir(folder.root)).some((name) => name.startsWith(".") || name.endsWith(".json")), "nothing in the folder");
  await fs.writeFile(path.join(folder.root, "added.md"), "# New\n");
  t.check(await waitFor(t, async () => (await rowsOf(t, folder)).includes("added.md"), 8000), "the watcher lists a new file without refreshing");
}

// A folder's own configuration that counted for nothing (Astra's security review of 2026-12-12: a .gitignore past 1 MB, read by its
// handle within that and no more): the settings card says which in one grey line under its title, nothing else on it changed; in
// light and dark (GALLERY_P4B_SHOTS: 6-settings-unread-light.png and -dark.png, the card alone).
export async function folderSettingsUnread(t, { openHome, waitFor, workbenchPost, sideColumnMenu }) {
  const folder = await makeFolder(t, { openHome, workbenchPost }, "unread", { "a.md": "# A\n", "ignored.md": "# B\n", ".gitignore": `${"x".repeat(1024 * 1024)}\n` });
  await t.page.waitForSelector(docRow(folder, "a.md"), { timeout: 10000 });
  for (const scheme of ["light", "dark"]) {
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }]);
    await sideColumnMenu(t, folder.id, "文件夹设置…");
    await t.page.waitForSelector(".folder-settings .folder-exclude", { timeout: 8000 });
    const note = await t.page.evaluate(() => {
      const node = document.querySelector(".folder-settings-note");
      if (!node) return null;
      const style = getComputedStyle(node);
      const head = document.querySelector(".folder-settings-top").getBoundingClientRect();
      const box = node.getBoundingClientRect();
      return { text: node.textContent, size: style.fontSize, color: style.color, below: box.top >= head.bottom - 1, role: node.getAttribute("role") };
    });
    t.check(note?.text === ".gitignore 太大或读不了，按没有处理", `${scheme}: the line names the file`, JSON.stringify(note));
    t.check(note?.size === "13px" && note.below && note.role === null, `${scheme}: 13px, under the title, no alert`, JSON.stringify(note));
    const red = await t.page.evaluate(() => getComputedStyle(document.querySelector(".folder-settings-note")).color === getComputedStyle(document.body).getPropertyValue("--btnDanTex").trim());
    t.check(!red, `${scheme}: grey, not the red of a refusal`);
    if (SHOTS) {
      // The card opened whole (its fade and scale done), the pointer off it; the viewport left as it is (a clip beyond it resizes
      // the window, which closes the card).
      await t.page.mouse.move(2, 2);
      await t.page.evaluate(() => Promise.race([Promise.all(document.getAnimations().map((each) => each.finished.catch(() => {}))), new Promise((resolve) => setTimeout(resolve, 1500))]));
      await t.sleep(400);
      const box = await t.page.evaluate(() => { const rect = (document.querySelector(".folder-settings-pop") ?? document.querySelector(".folder-settings")).getBoundingClientRect(); return { x: rect.left, y: rect.top, width: rect.width, height: rect.height }; });
      await t.page.screenshot({ path: path.join(SHOTS, `6-settings-unread-${scheme}.png`), clip: { x: Math.max(0, box.x - 16), y: Math.max(0, box.y - 16), width: box.width + 32, height: box.height + 32 }, captureBeyondViewport: false });
    }
    await t.press("Escape");
    await t.sleep(250);
  }
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  // A valid replacement .gitignore takes effect in the open column without a manual rescan.
  await t.page.waitForSelector(docRow(folder, "ignored.md"), { timeout: 8000 });
  await write(path.join(folder.root, ".gitignore"), "ignored.md\n");
  t.check(await waitFor(t, () => t.page.evaluate((selector) => !document.querySelector(selector), docRow(folder, "ignored.md")), 8000), "the watcher applies the new .gitignore");
  await sideColumnMenu(t, folder.id, "文件夹设置…");
  await t.page.waitForSelector(".folder-settings .folder-exclude", { timeout: 8000 });
  t.check(await waitFor(t, () => t.page.evaluate(() => !document.querySelector(".folder-settings-note")), 3000), "a .gitignore that reads: no line");
  await t.press("Escape");
}

export async function folderRemoveColumn(t, { openHome, waitFor, workbenchPost, sideColumnMenu }) {
  const folder = await makeFolder(t, { openHome, workbenchPost }, "removed", { "a.md": "# A\n" });
  await t.page.waitForSelector(docRow(folder, "a.md"), { timeout: 10000 });
  const columns = () => t.page.evaluate(() => [...document.querySelectorAll(".section[data-column]")].map((each) => each.dataset.column));
  const before = await columns();
  await sideColumnMenu(t, folder.id, "移除文件夹");
  t.check(await waitFor(t, async () => !(await columns()).includes(folder.id), 8000), "the column gone");
  const registry = JSON.parse(await fs.readFile(path.join(t.root, "data", "folders.json"), "utf8"));
  // the studio's 我的文档 is a registered folder too, and stays; the one removed alone is forgotten.
  t.check(registry.folders.length === 1 && registry.folders.every((entry) => `fp-${entry.id}` !== folder.id), "forgotten by the registry", JSON.stringify(registry));
  t.check((await exists(path.join(folder.root, "a.md"))) && Object.keys(recordsOnDisk(path.join(t.root, "data"), folder.id.slice(3))).length > 0 && (await exists(folder.state)), "the files and Gallery's state of it kept");
  const toast = await t.page.evaluate(() => document.querySelector(".toast.show")?.textContent ?? "");
  t.check(toast.includes("已从侧边栏移除「removed」") && toast.includes("撤销"), "said, with 撤销", toast);
  await t.page.evaluate(() => [...document.querySelectorAll(".toast button")].find((node) => node.textContent === "撤销").click());
  t.check(await waitFor(t, async () => JSON.stringify(await columns()) === JSON.stringify(before), 8000), "撤销: back where it was", JSON.stringify(await columns()));
  t.check(await waitFor(t, () => t.page.evaluate((selector) => Boolean(document.querySelector(selector)), docRow(folder, "a.md")), 8000), "its rows again");
}

// A registered folder's root renamed away and another folder made at its path (a fresh clone: the second review of stage 1b,
// must 3): its column lists nothing of it and says so in a line, with 接回 and 重新添加 (flat buttons); 接回 lists the folder
// there under the old id; replaced again, 重新添加 gives it a new id, its column where the old one's was.
export async function folderRootReplaced(t, { openHome, waitFor, workbenchPost }) {
  const folder = await makeFolder(t, { openHome, workbenchPost }, "cloned", { "README.md": "# My notes\n" });
  await t.page.waitForSelector(docRow(folder, "README.md"), { timeout: 10000 });
  const columns = () => t.page.evaluate(() => [...document.querySelectorAll(".section[data-folder]")].map((node) => node.dataset.folder));
  const place = (await columns()).indexOf(folder.id);
  const replace = async (suffix, files) => {
    await fs.rename(folder.root, `${folder.root}-${suffix}`);
    for (const [file, text] of Object.entries(files)) await write(path.join(folder.root, file), text);
    await openHome(t);
  };
  await replace("archive", { "README.md": "# Someone else's project\n", "NOTES.md": "# Theirs\n" });
  const note = `${section(folder)} .folder-replaced`;
  t.check(await waitFor(t, async () => Boolean(await t.page.$(note)), 8000), "its column says its place holds another folder");
  const look = await t.page.evaluate((note) => {
    const node = document.querySelector(note);
    const buttons = [...node.querySelectorAll("button")];
    return { text: node.firstChild?.textContent ?? "", labels: buttons.map((button) => button.textContent), flat: buttons.every((button) => getComputedStyle(button).borderTopWidth === "0px" && getComputedStyle(button).boxShadow === "none") };
  }, note);
  t.check(look.text === "这个位置现在是另一个文件夹" && JSON.stringify(look.labels) === JSON.stringify(["接回", "重新添加"]) && look.flat, "one line, 接回 and 重新添加, no border", JSON.stringify(look));
  t.check((await rowsOf(t, folder)).length === 0, "none of the folder there listed meanwhile");
  await shot(t, "root-replaced");
  await t.page.evaluate((note) => [...document.querySelectorAll(`${note} button`)].find((button) => button.textContent === "接回").click(), note);
  const toastOf = () => t.page.evaluate(() => document.querySelector(".toast.show")?.textContent ?? "");
  t.check(await waitFor(t, async () => (await rowsOf(t, folder)).includes("NOTES.md"), 8000), "接回: the folder there listed under the old id", await toastOf());
  await replace("other", { "PLAN.md": "# A third folder\n" });
  t.check(await waitFor(t, async () => Boolean(await t.page.$(note)), 8000), "replaced again: asked again");
  await t.page.evaluate((note) => [...document.querySelectorAll(`${note} button`)].find((button) => button.textContent === "重新添加").click(), note);
  t.check(await waitFor(t, async () => !(await columns()).includes(folder.id) && (await columns()).length > 0, 8000), "重新添加: the old id's column gone");
  const now = await columns();
  const fresh = now[place] ?? null;
  t.check(fresh && fresh !== folder.id && (await waitFor(t, async () => (await rowsOf(t, { ...folder, id: fresh })).includes("PLAN.md"), 8000)), "a new id's column in its place, the folder there listed", JSON.stringify(now));
}

// The column's menu in the user's order of 2026-12-27, no heading row and nothing else: 重命名, 全部折叠 or 全部展开 | 复制本地路径,
// 打开本地文件夹 (the folder opened itself: the server asked for it `inside`; a folder's row the same) | 文件夹设置…, 显示全部文件 (A4's
// switch) | 移除文件夹 (red, as 移到回收区 is: danger); 全部折叠 turns into 全部展开 in its place, the menu left open, and back (全部展开 opening
// every level); 重命名 names the column alone (the outline's title in workbench.json, the folder on the disk as it was; an empty name
// back to the folder's); a folder row shows no number, folded or open, in 文档 or in 全部文件 (0.5.2, the user's of 2026-12-21: it counted
// 文档's documents alone; from 2026-12-13 a folded one showed how many it held).
export async function folderColumnMenu(t, { openHome, waitFor, workbenchPost }) {
  const folder = await makeFolder(t, { openHome, workbenchPost }, "menu-folder", { "a.md": "# A\n", "归档/old.md": "旧的。\n", "归档/深/deep.md": "深的。\n", "归档/assets/note.md": "附件。\n" });
  await t.page.waitForSelector(dirRow(folder, "归档"), { timeout: 10000 });
  const count = () => t.page.evaluate((selector) => document.querySelector(`${selector} .row-count, ${selector} .row-tag`)?.textContent ?? null, dirRow(folder, "归档"));
  await t.sleep(800);
  t.check((await count()) === null, "a folded folder: no number at its end", String(await count()));
  const head = () => t.page.evaluate((id) => { const rect = document.querySelector(`.sec-head[data-column="${id}"]`).getBoundingClientRect(); return { x: rect.left + 40, y: rect.top + rect.height / 2 }; }, folder.id);
  const menuNow = () => t.page.evaluate(() => {
    const menu = [...document.querySelectorAll(".menu")].at(-1);
    if (!menu) return null;
    return {
      rows: [...menu.querySelectorAll(".menu-item, .menu-sep, .menu-head")].map((node) => node.classList.contains("menu-sep") ? "|" : node.querySelector(".mi-label")?.textContent ?? `<${node.className}>`),
      heads: menu.querySelectorAll(".menu-head").length,
    };
  });
  const click = (label) => t.page.evaluate((label) => [...[...document.querySelectorAll(".menu")].at(-1).querySelectorAll(".menu-item")].find((item) => item.querySelector(".mi-label")?.textContent === label)?.click(), label);
  // Nothing open: 全部展开.
  let at = await head();
  await t.page.mouse.click(at.x, at.y, { button: "right" });
  await t.page.waitForSelector(".menu .menu-item", { timeout: 5000 });
  const closed = await menuNow();
  t.check(JSON.stringify(closed?.rows) === JSON.stringify(["重命名", "全部展开", "|", "复制本地路径", "打开本地文件夹", "|", "文件夹设置…", "显示全部文件", "|", "移除文件夹"]) && closed.heads === 0,
    "the column's menu in the user's order, no heading row; nothing open: 全部展开", JSON.stringify(closed));
  t.check(await t.page.evaluate(() => [...[...document.querySelectorAll(".menu")].at(-1).querySelectorAll(".menu-item.danger")].map((item) => item.querySelector(".mi-label")?.textContent).join(",") === "移除文件夹"), "移除文件夹 red as 移到回收区 (danger), nothing else");
  await click("全部展开");
  t.check(await waitFor(t, () => t.page.evaluate((selector) => Boolean(document.querySelector(selector)), docRow(folder, "归档/深/deep.md")), 8000), "全部展开 opens every level");
  t.check(await waitFor(t, async () => JSON.stringify((await menuNow())?.rows) === JSON.stringify(["重命名", "全部折叠", "|", "复制本地路径", "打开本地文件夹", "|", "文件夹设置…", "显示全部文件", "|", "移除文件夹"]), 3000),
    "the menu left open, 全部展开 now 全部折叠 in its place", JSON.stringify(await menuNow()));
  t.check((await count()) === null, "an open folder: none either");
  await click("全部折叠");
  t.check(await waitFor(t, () => t.page.evaluate((selector) => !document.querySelector(selector), docRow(folder, "归档/old.md")), 5000), "全部折叠 folds them");
  t.check(await waitFor(t, async () => (await menuNow())?.rows.includes("全部展开"), 3000), "and turns back into 全部展开, the menu still open", JSON.stringify(await menuNow()));
  // 打开本地文件夹: of the column and of a folder's row, asked of the server `inside` (nothing opened: GALLERY_NO_SYSTEM_OPEN, the tests').
  const asked = [];
  const heard = async (response) => { if (response.url().endsWith("/workspace/reveal")) asked.push({ ...JSON.parse(response.request().postData()), status: response.status(), at: (await response.json().catch(() => ({}))).path }); };
  t.page.on("response", heard);
  await click("打开本地文件夹");
  t.check(await waitFor(t, async () => asked.length === 1, 5000) && JSON.stringify(asked[0]) === JSON.stringify({ folder: folder.id, path: "", inside: true, status: 200, at: folder.root }), "the column's 打开本地文件夹: the folder itself", JSON.stringify(asked));
  const row = await t.page.evaluate((selector) => { const rect = document.querySelector(selector).getBoundingClientRect(); return { x: rect.left + 60, y: rect.top + rect.height / 2 }; }, dirRow(folder, "归档"));
  await t.page.mouse.click(row.x, row.y, { button: "right" });
  await t.page.waitForSelector(".menu .menu-item", { timeout: 5000 });
  const ofRow = await menuNow();
  t.check(ofRow.rows.includes("打开本地文件夹") && !ofRow.rows.includes("在文件夹中显示"), "a folder's row says the same", JSON.stringify(ofRow));
  await click("打开本地文件夹");
  t.check(await waitFor(t, async () => asked.length === 2, 5000) && asked[1].inside === true && asked[1].path === "归档" && asked[1].at === path.join(folder.root, "归档"), "and opens it itself", JSON.stringify(asked));
  t.page.off("response", heard);
  await t.sleep(250);
  // 重命名: the column alone.
  at = await head();
  await t.page.mouse.click(at.x, at.y, { button: "right" });
  await t.page.waitForSelector(".menu .menu-item", { timeout: 5000 });
  await click("重命名");
  t.check(await waitFor(t, () => t.page.evaluate((id) => Boolean(document.querySelector(`.sec-head[data-column="${id}"] .row-rename`)), folder.id), 5000), "重命名: a box on the column's heading");
  await t.page.keyboard.down("Control");
  await t.page.keyboard.press("a");
  await t.page.keyboard.up("Control");
  await t.page.keyboard.type("我的项目");
  await t.page.keyboard.press("Enter");
  const label = () => t.page.evaluate((id) => document.querySelector(`.sec-head[data-column="${id}"] .sec-label`)?.textContent ?? null, folder.id);
  t.check(await waitFor(t, async () => (await label()) === "我的项目", 5000), "the column named 我的项目", String(await label()));
  const stored = async () => JSON.parse(await fs.readFile(path.join(t.root, "data", "workbench.json"), "utf8").catch(() => "{}")).groups?.find((group) => group.folder === folder.id) ?? null;
  t.check(await waitFor(t, async () => (await stored())?.title === "我的项目", 5000), "kept as the column's title in workbench.json", JSON.stringify(await stored()));
  t.check(await exists(path.join(folder.root, "a.md")) && !(await exists(path.join(t.root, "我的项目"))), "the folder on the disk as it was");
  await t.page.reload({ waitUntil: "load" });
  await openHome(t);
  t.check(await waitFor(t, async () => (await label()) === "我的项目", 8000), "still so after a reload", String(await label()));
  // An empty name: back to the folder's own.
  at = await head();
  await t.page.mouse.click(at.x, at.y, { button: "right" });
  await t.page.waitForSelector(".menu .menu-item", { timeout: 5000 });
  await click("重命名");
  await waitFor(t, () => t.page.evaluate((id) => Boolean(document.querySelector(`.sec-head[data-column="${id}"] .row-rename`)), folder.id), 5000);
  await t.page.keyboard.down("Control");
  await t.page.keyboard.press("a");
  await t.page.keyboard.up("Control");
  await t.page.keyboard.press("Backspace");
  await t.page.keyboard.press("Enter");
  t.check(await waitFor(t, async () => (await label()) === "menu-folder", 5000), "an empty name: the folder's own again", String(await label()));
  t.check(await waitFor(t, async () => (await stored()) && !("title" in (await stored())), 5000), "no title kept", JSON.stringify(await stored()));
}

// The column's 全部折叠 ⇄ 全部展开 only where there is a folder to open (find-and-text of the UI polish of 2026-12-13, G): a
// column of files alone (or one whose only folder is an assets/) has no such row (its menu: 重命名 | 复制本地路径, 打开本地文件夹 |
// 文件夹设置…, 显示全部文件 | 移除文件夹, no stray separator), a column with a folder in it has it as before. GALLERY_FOLD_SHOTS=<folder> takes the
// pictures of both menus (<name>-light.png, <name>-dark.png).
export async function folderColumnMenuFiles(t, { openHome, waitFor, workbenchPost }) {
  const SHOTS_FOLD = process.env.GALLERY_FOLD_SHOTS ?? "";
  const pictures = async (name) => {
    if (!SHOTS_FOLD) return;
    await fs.mkdir(SHOTS_FOLD, { recursive: true });
    for (const scheme of ["light", "dark"]) {
      await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }]);
      await t.sleep(250);
      await t.page.screenshot({ path: path.join(SHOTS_FOLD, `${name}-${scheme}.png`) });
    }
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  };
  const plain = await makeFolder(t, { openHome, workbenchPost }, "fold-files", { "a.md": "# A\n", "b.txt": "第二个。\n" });
  await t.page.waitForSelector(docRow(plain, "b.txt"), { timeout: 10000 });
  const menuAt = async (folder) => {
    const at = await t.page.evaluate((id) => { const rect = document.querySelector(`.sec-head[data-column="${id}"]`).getBoundingClientRect(); return { x: rect.left + 40, y: rect.top + rect.height / 2 }; }, folder.id);
    await t.page.mouse.click(at.x, at.y, { button: "right" });
    await t.page.waitForSelector(".menu .menu-item", { timeout: 5000 });
    await t.sleep(150);
    return t.page.evaluate(() => {
      const menu = [...document.querySelectorAll(".menu")].at(-1);
      return [...menu.querySelectorAll(".menu-item, .menu-sep, .menu-head")].map((node) => (node.classList.contains("menu-sep") ? "|" : node.querySelector(".mi-label")?.textContent ?? `<${node.className}>`));
    });
  };
  const rows = await menuAt(plain);
  t.check(JSON.stringify(rows) === JSON.stringify(["重命名", "|", "复制本地路径", "打开本地文件夹", "|", "文件夹设置…", "显示全部文件", "|", "移除文件夹"]), "a column of files alone: no 全部折叠 or 全部展开, no stray line", JSON.stringify(rows));
  await pictures("1-files-only-menu");
  await t.press("Escape");
  await t.sleep(250);

  // Only an assets/ folder (全部展开 does not open it): the same.
  const assets = await makeFolder(t, { openHome, workbenchPost }, "fold-assets", { "a.md": "# A\n", "assets/pic.png": "not a picture" });
  await t.page.waitForSelector(docRow(assets, "a.md"), { timeout: 10000 });
  const assetsRows = await menuAt(assets);
  t.check(!assetsRows.includes("全部展开") && !assetsRows.includes("全部折叠") && !assetsRows.includes("刷新列表"), "a column whose only folder is assets/: none either", JSON.stringify(assetsRows));
  await t.press("Escape");
  await t.sleep(250);

  // A folder in it: as before, and a folder added later turns the row up once the column is read again.
  const deep = await makeFolder(t, { openHome, workbenchPost }, "fold-deep", { "a.md": "# A\n", "归档/old.md": "旧的。\n" });
  await t.page.waitForSelector(dirRow(deep, "归档"), { timeout: 10000 });
  const deepRows = await menuAt(deep);
  t.check(JSON.stringify(deepRows) === JSON.stringify(["重命名", "全部展开", "|", "复制本地路径", "打开本地文件夹", "|", "文件夹设置…", "显示全部文件", "|", "移除文件夹"]), "a column with a folder in it: 全部展开 as before", JSON.stringify(deepRows));
  await pictures("2-with-folder-menu");
  await t.press("Escape");
  await t.sleep(250);
  await write(path.join(plain.root, "新来的", "c.md"), "# C\n");
  t.check(await waitFor(t, () => t.page.evaluate((selector) => Boolean(document.querySelector(selector)), dirRow(plain, "新来的")), 10000), "a folder made in the files-only column shows in it");
  const grown = await menuAt(plain);
  t.check(grown.includes("全部展开"), "and its menu has 全部展开 now", JSON.stringify(grown));
  await t.press("Escape");
}
