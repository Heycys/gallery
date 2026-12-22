import fs from "node:fs/promises";
import path from "node:path";
import { addByCommand } from "./folder-sidebar.mjs";

// What 3p gives a local folder's column (docs/folders.md "The lifecycle"; the user's words:
// 在文件夹里删除不弹确认框：进系统回收站，底部提示受影响的引用，可以撤销；拖动时的提示「移动文件」；只排顺序时没有提示，用户 2026-12-17 第 38 条去掉了「调整位置」).
// folderDeleteRecycle: 移到回收站 on a document's row: no question, the file in the system's bin (the studio's: GALLERY_SYSTEM_TRASH),
// the toast at the bottom in the middle 「已把「a.md」移到回收站」 with what names it in small print below (另一篇文档的链接) and 撤销, which
// puts it back with its id; a folder the same. folderDragAcross: a document dragged from one local folder onto another's column:
// no badge on the ghost over its own folder's rows (an order alone: the line; 调整位置 until the user's 2026-12-17), 移动文件 over the other folder (that column's head in blue, 移到「…」
// under the ghost until the user's 2026-12-18 item 86, nothing since); let go, the other documents that link to it asked about the way a move inside one folder asks (有 1 篇文档引用了它，
// 要一并更新链接吗？ 只移动文件 / 一并更新, with one before-and-after example, 0.5.2), 只移动文件: the file moved for real, its own link to the old folder's page written at once
// (a relative path from where it is now), the other document left as it was, its picture copied beside it into the new folder's assets/ and shown when it is opened, its row in the new
// column with its id, the open tab following it.
// acrossMoveUpdate / acrossMoveBack (0.5.2, the plan 2026-12-21 cross-folder move; the server's half src/server/document-lifecycle.mjs moveAcross, the reading side folder-runtime.mjs acrossAnswer):
// 项目计划.md dragged from 甲 into the vault 乙库, 一并更新: the two files linking each way written as relative paths across the folders (the document that linked to it, the document's own
// link to 会议记录.md#结论), the links open the other folder's page from either side, the heading link lands on the heading and is not drawn as missing in the vault, the picture shows;
// then dragged back, 一并更新 again: no refusal for the attachment already there with the same bytes, both files as they were first, byte for byte.
// acrossAskShapes: the question's shapes the page draws from what the server says (askLinks.ts askAcross, no server needed): the example line, the lines about [[ ]], web pages,
// embeds, pictures and drives, the batch's 它们, the question with nothing left to update (取消 / 仍然移动), and what the toast says after.

const write = async (file, text) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, text);
};
const exists = (file) => fs.stat(file).then(() => true, () => false);
const SHOTS = process.env.GALLERY_3P_SHOTS ?? "";
const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a4c40000000049454e44ae426082", "hex");
// A picture of its own for each theme (SHOTS: light, then dark, the same moment).
async function shot(t, name, again = null) {
  if (!SHOTS) return;
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  await t.sleep(250);
  await t.page.screenshot({ path: path.join(SHOTS, `${name}-light.png`) });
  if (!again) return;
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "dark" }]);
  await t.sleep(250);
  await again(`${name}-dark`);
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
}

async function makeFolder(t, { openHome, workbenchPost }, name, files, after = "docs") {
  const root = path.join(t.root, name);
  await fs.rm(root, { recursive: true, force: true });
  for (const [file, text] of Object.entries(files)) await write(path.join(root, ...file.split("/")), text);
  const folder = { root, id: null, state: null };
  await openHome(t);
  t.check((await addByCommand(t, workbenchPost, folder, after)).status === 200, `the folder ${name} registered`);
  await openHome(t);
  return folder;
}
const section = (folder) => `.section[data-folder="${folder.id}"]`;
const docRow = (folder, relative) => `${section(folder)} .row.folder-doc[data-path="${relative}"]`;
const rowsOf = (t, folder) => t.page.evaluate((selector) => [...document.querySelectorAll(`${selector} .row[data-scope="folder"]`)].map((row) => row.dataset.path), section(folder));
const boxOf = (t, selector) => t.page.evaluate((selector) => { const rect = document.querySelector(selector).getBoundingClientRect(); return { x: rect.left + 60, y: rect.top + rect.height / 2, top: rect.top, bottom: rect.bottom }; }, selector);
const idOfRow = (t, selector) => t.page.evaluate((selector) => document.querySelector(selector)?.dataset.id ?? null, selector);
const toastNow = (t) => t.page.evaluate(() => {
  const toast = document.querySelector(".toast.show");
  if (!toast) return null;
  return { text: toast.querySelector(".toast-text")?.firstChild?.textContent ?? toast.querySelector("span")?.textContent ?? "", detail: toast.querySelector(".toast-detail")?.textContent ?? null, centred: Math.abs((toast.getBoundingClientRect().left + toast.getBoundingClientRect().right) / 2 - innerWidth / 2) <= 2 && innerHeight - toast.getBoundingClientRect().bottom <= 40 && !toast.classList.contains("left"), button: toast.querySelector("button")?.textContent ?? null };
});
const clickToast = (t, words) => t.page.evaluate((words) => [...document.querySelectorAll(".toast.show button")].find((node) => node.textContent === words)?.click(), words);
async function rowMenu(t, selector, label) {
  await t.page.hover(selector);
  await t.page.evaluate((selector) => document.querySelector(`${selector} .row-act[aria-label="更多操作"]`).click(), selector);
  await t.page.waitForSelector(".menu-item", { timeout: 5000 });
  const labels = await t.page.evaluate(() => [...document.querySelectorAll(".menu .menu-item .mi-label")].map((node) => node.textContent));
  if (label) await t.page.evaluate((label) => [...document.querySelectorAll(".menu-item")].find((item) => item.querySelector(".mi-label")?.textContent === label).click(), label);
  return labels;
}
// A drag with the mouse from row `from` to point `to`, `look(t)` asked (and `held(t)` run: a picture) while it is held there.
async function dragRow(t, from, to, { look = null, held = null } = {}) {
  const start = await boxOf(t, from);
  await t.page.mouse.move(start.x, start.y);
  await t.page.mouse.down();
  await t.page.mouse.move(start.x, start.y + 8, { steps: 3 });
  await t.page.mouse.move(to.x, to.y, { steps: 12 });
  await t.sleep(300);
  const seen = look ? await look(t) : null;
  if (held) await held(t);
  await t.page.mouse.up();
  await t.sleep(400);
  return seen;
}
const ghostNow = (t) => t.page.evaluate(() => ({
  badge: document.querySelector(".drag-ghost .drag-badge:not([hidden])")?.textContent ?? null,
  where: document.querySelector(".drag-where:not([hidden])")?.textContent ?? null,
  blue: [...document.querySelectorAll(".drop-inside")].map((node) => node.dataset.path ?? (node.classList.contains("sec-head") ? `head:${node.dataset.folder}` : node.className)),
  line: Boolean(document.querySelector(".drop-line.show")),
  pill: Boolean(document.querySelector(".drag-ghost .drag-badge:not([hidden])")),
}));

export async function folderDeleteRecycle(t, { openHome, waitFor, workbenchPost, settingsMenu }) {
  const folder = await makeFolder(t, { openHome, workbenchPost }, "recycled", { "a.md": "# A\n\n正文。\n", "b.md": "# B\n\n见 [A](a.md)。\n", "旧/c.md": "# C\n" });
  await t.page.waitForSelector(docRow(folder, "a.md"), { timeout: 10000 });
  const id = await idOfRow(t, docRow(folder, "a.md"));
  const bin = path.join(t.root, "system-trash", "files");
  const labels = await rowMenu(t, docRow(folder, "a.md"), null);
  t.check(labels.includes("移到回收区") && !labels.includes("移到回收站"), "the document menu says 移到回收区", JSON.stringify(labels));
  if (SHOTS) await shot(t, "delete-menu", (name) => t.page.screenshot({ path: path.join(SHOTS, `${name}.png`) }));
  await t.page.evaluate(() => [...document.querySelectorAll(".menu-item")].find((item) => item.querySelector(".mi-label")?.textContent === "移到回收区").click());
  t.check(await waitFor(t, async () => !(await exists(path.join(folder.root, "a.md"))), 10000), "the file out of the folder");
  t.check(!(await t.page.evaluate(() => Boolean(document.querySelector(".dialog")))), "no question asked");
  const archive = path.join(folder.state, "trash");
  t.check(await waitFor(t, async () => (await fs.readdir(archive).catch(() => [])).length === 1, 5000) && !(await exists(path.join(bin, "a.md"))), "small item in Gallery only");
  t.check(await waitFor(t, async () => !(await rowsOf(t, folder)).includes("a.md"), 8000), "out of the column");
  await waitFor(t, async () => Boolean((await toastNow(t))?.detail), 5000);
  const toast = await toastNow(t);
  t.check(toast?.text === "「a.md」已移至回收区" && toast.centred && toast.button === "撤销", "the toast at the bottom in the middle, with 撤销", JSON.stringify(toast));
  t.check(toast?.detail === "有 1 篇文档链接到它（b.md），这些链接会失效", "what names it, in small print below", JSON.stringify(toast));
  if (SHOTS) await shot(t, "delete-toast", (name) => t.page.screenshot({ path: path.join(SHOTS, `${name}.png`) }));
  await clickToast(t, "撤销");
  t.check(await waitFor(t, () => exists(path.join(folder.root, "a.md")), 8000), "撤销: back where it was");
  t.check(!(await exists(path.join(bin, "a.md"))), "out of the bin");
  t.check(await waitFor(t, () => t.page.evaluate((selector, id) => document.querySelector(selector)?.dataset.id === id, docRow(folder, "a.md"), id), 8000), "with its id");
  await settingsMenu(t, "回收区");
  const limits = await t.page.evaluate(() => [...document.querySelectorAll('[data-setting="trashLimit"] [role="radio"]')].map(b => [b.innerText, b.getAttribute("aria-checked")]));
  t.check(JSON.stringify(limits) === JSON.stringify([["10 MB", "false"], ["100 MB", "true"], ["不保留", "false"]]), "three limits, 100 MB by default", JSON.stringify(limits));
  await t.page.click('[data-setting="trashLimit"] [data-value="10"]');
  await t.press("Escape");
  await t.sleep(300);
  await fs.writeFile(path.join(folder.root, "旧", "large.bin"), "");
  await fs.truncate(path.join(folder.root, "旧", "large.bin"), 11 * 1024 * 1024);
  // The whole folder exceeds the limit, even though c.md does not.
  await t.page.waitForSelector(`${section(folder)} .row.folder-dir[data-path="旧"]`, { timeout: 5000 });
  await rowMenu(t, `${section(folder)} .row.folder-dir[data-path="旧"]`, "移到回收站");
  t.check(await waitFor(t, async () => !(await exists(path.join(folder.root, "旧"))), 10000), "a folder out of the folder");
  await waitFor(t, async () => (await toastNow(t))?.text === "已把「旧」移到系统回收站", 5000);
  const folderToast = await toastNow(t);
  t.check(folderToast?.text === "已把「旧」移到系统回收站" && folderToast.detail === null, "its toast, nothing named", JSON.stringify(folderToast));
  await clickToast(t, "撤销");
  t.check(await waitFor(t, () => exists(path.join(folder.root, "旧", "c.md")), 8000), "back, with what it held");
  // Only Gallery entries survive in the settings list. Test the no-retention
  // option on a small file as well as a directory over the per-item limit.
  await t.page.waitForSelector(docRow(folder, "a.md"), { timeout: 8000 });
  await settingsMenu(t, "回收区");
  await t.page.click('[data-setting="trashLimit"] [data-value="0"]');
  await t.press("Escape");
  await t.sleep(250);
  await rowMenu(t, docRow(folder, "b.md"), "移到回收区");
  t.check(await waitFor(t, () => exists(path.join(bin, "b.md")), 8000), "keep none bypasses Gallery even for small files");
  await settingsMenu(t, "回收区");
  await t.page.click('[data-setting="trashLimit"] [data-value="100"]');
  await t.press("Escape");
  await t.sleep(250);
  await rowMenu(t, docRow(folder, "a.md"), "移到回收区");
  t.check(await waitFor(t, async () => (await fs.readdir(archive)).length === 1, 8000), "a second small archive");
  const [key] = await fs.readdir(archive);
  await t.restart();
  await openHome(t);
  await settingsMenu(t, "回收区");
  const local = '.trash-item[aria-label="a.md"]';
  await t.page.waitForSelector(local + " .setting-recover", { timeout: 8000 });
  const shown = await t.page.evaluate(local => {
    const row = document.querySelector(local);
    const rect = name => row.querySelector(name).getBoundingClientRect();
    return { hidden: !document.querySelector('.trash-item[aria-label="b.md"]'),
      inline: Math.abs(rect(".t").top - rect(".trash-where").top) < 4 && rect(".trash-where").left > rect(".t").right,
      aligned: Math.abs(row.getBoundingClientRect().right - rect(".icon-btn").right) < 2 };
  }, local);
  t.check(shown.hidden && shown.inline && shown.aligned, "only retained entries, path beside title, delete at right", JSON.stringify(shown));
  await t.page.click(".trash-clear");
  await t.page.waitForSelector(".dialog-btn", { timeout: 5000 });
  await t.press("Enter");
  t.check(await waitFor(t, () => exists(path.join(bin, key, "item", "a.md")), 8000), "clearing recycles the whole item with metadata");
  t.check(await exists(path.join(bin, "b.md")), "already recycled items are left alone");
  await t.page.waitForSelector(local, { hidden: true, timeout: 8000 });
  await fs.rename(path.join(bin, key), path.join(archive, key));
  await t.page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await t.page.waitForSelector(local + ' .setting-recover:not(:disabled)', { timeout: 8000 });
  await t.page.click(local + ' .setting-recover');
  t.check(await waitFor(t, () => exists(path.join(folder.root, "a.md")), 8000), "OS restored archive can be put back from Gallery");
  await t.press("Escape");
}

// The dialog on screen now: its words, its list, its buttons and the primary one's, or null.
const dialogNow = (t) => t.page.evaluate(() => {
  const node = document.querySelector(".dialog");
  return node ? { title: node.querySelector(".dialog-title")?.textContent ?? "", message: node.querySelector(".dialog-message")?.textContent ?? "", items: [...node.querySelectorAll(".dialog-list li")].map((item) => item.textContent), buttons: [...node.querySelectorAll(".dialog-btn")].map((button) => button.textContent), primary: node.querySelector(".dialog-btn.primary")?.textContent ?? null } : null;
});
const pressDialog = (t, words) => t.page.evaluate((words) => [...document.querySelectorAll(".dialog .dialog-btn")].find((button) => button.textContent === words)?.click(), words);
// A path as the links of a document at `file` write it to `target`: relative, with /.
const written = (file, target) => path.relative(path.dirname(file), target).split(path.sep).join("/");

export async function folderDragAcross(t, { openHome, waitFor, workbenchPost, dialogTitle }) {
  const from = await makeFolder(t, { openHome, workbenchPost }, "来源", {
    "周报/第 48 周.md": "# 第 48 周\n\n![走势](../图/走势.png)\n\n上周见 [计划](计划.md)。\n",
    "周报/计划.md": "# 计划\n\n看 [第 48 周](第%2048%20周.md)。\n",
  });
  await write(path.join(from.root, "图", "走势.png"), PNG);
  const to = await makeFolder(t, { openHome, workbenchPost }, "去处", { "已有.md": "# 已有\n" });
  await t.page.waitForSelector(`${section(from)} .row.folder-dir[data-path="周报"]`, { timeout: 10000 });
  await t.page.evaluate((selector) => document.querySelector(selector).click(), `${section(from)} .row.folder-dir[data-path="周报"]`);
  await t.page.waitForSelector(docRow(from, "周报/第 48 周.md"), { timeout: 5000 });
  await t.page.waitForSelector(docRow(to, "已有.md"), { timeout: 10000 });
  const id = await idOfRow(t, docRow(from, "周报/第 48 周.md"));
  const doc = id.slice(id.indexOf("/") + 1);
  // Opened first: its tab follows it.
  await t.page.evaluate((selector) => document.querySelector(selector).click(), docRow(from, "周报/第 48 周.md"));
  t.check(await waitFor(t, () => t.page.evaluate((entry) => history.state?.slug === entry, id), 10000), "opened first", await t.page.evaluate(() => location.hash));
  await t.sleep(800);
  // Over its own folder's rows: no badge, the line (tree-place: 调整位置 taken away); over the other folder's head: 移动文件, that head in blue, nothing under the ghost (item 86).
  const own = await boxOf(t, docRow(from, "周报/计划.md"));
  const ordering = await dragRow(t, docRow(from, "周报/第 48 周.md"), { x: own.x, y: own.top + 4 }, { look: ghostNow });
  t.check(ordering?.badge === null && !ordering.pill && ordering.where === null && ordering.line, "over its own folder's rows: no badge (调整位置 gone), the drop line", JSON.stringify(ordering));
  // Held over a document's row of the other folder: into its folder (the root here), that column's head in blue.
  const over = await boxOf(t, docRow(to, "已有.md"));
  const held = await dragRow(t, docRow(from, "周报/第 48 周.md"), { x: over.x + 40, y: over.y }, {
    look: ghostNow,
    held: async () => { if (SHOTS) await shot(t, "drag-across", (name) => t.page.screenshot({ path: path.join(SHOTS, `${name}.png`) })); },
  });
  t.check(held?.badge === "移动文件" && held.where === null, "over the other folder's row: 移动文件, nothing under the ghost (the user's 2026-12-18 item 86)", JSON.stringify(held));
  t.check(JSON.stringify(held?.blue) === JSON.stringify([`head:${to.id}`]), "the other column's head in blue", JSON.stringify(held?.blue));
  // Let go: asked about the other documents that link to it (计划.md does; its own link to 计划.md is written whatever is answered, and not asked about), the way a move inside one folder asks.
  await waitFor(t, async () => Boolean(await dialogTitle(t)), 8000);
  const asked = await dialogNow(t);
  t.check(asked?.title === "有 1 篇文档引用了它，要一并更新链接吗？" && JSON.stringify(asked.buttons) === JSON.stringify(["只移动文件", "一并更新"]) && asked.primary === "一并更新", "asked first the way a move inside one folder asks: 只移动文件, 一并更新", JSON.stringify(asked));
  const [names, example] = (asked?.message ?? "").split("\n");
  const after = written(path.join(from.root, "周报", "计划.md"), path.join(to.root, "第 48 周.md"));
  t.check(names === "计划.md" && example === `例如 计划.md 里的 第%2048%20周.md 会改成 ${after.replace(/ /g, "%20")}`, "its words: the name and one example of what is written (a relative path, not an absolute one)", JSON.stringify(asked?.message));
  t.check(await exists(path.join(from.root, "周报", "第 48 周.md")), "asked: nothing moved yet");
  if (SHOTS) await shot(t, "drag-across-ask", (name) => t.page.screenshot({ path: path.join(SHOTS, `${name}.png`) }));
  await pressDialog(t, "只移动文件");
  t.check(await waitFor(t, () => exists(path.join(to.root, "第 48 周.md")), 10000), "只移动文件: the file in the other folder");
  t.check(!(await exists(path.join(from.root, "周报", "第 48 周.md"))), "its old place empty");
  t.check(await exists(path.join(to.root, "assets", "走势.png")) && (await exists(path.join(from.root, "图", "走势.png"))), "its picture copied beside it, the old one left");
  // Its references are written later in the same request (moveAcross: the file moved, its records, then its links), so waited
  // for: read the moment the file shows there, it may still be as it was (the server writing them 20 to 500 ms after the move).
  const wrote = `# 第 48 周\n\n![走势](assets/走势.png)\n\n上周见 [计划](${written(path.join(to.root, "第 48 周.md"), path.join(from.root, "周报", "计划.md"))})。\n`;
  let text = null;
  await waitFor(t, async () => (text = await fs.readFile(path.join(to.root, "第 48 周.md"), "utf8")) === wrote, 8000);
  t.check(text === wrote, "its picture's reference written to the copy, its own link to the old folder's page a relative path from where it is now (written whatever was answered)", text);
  t.check((await fs.readFile(path.join(from.root, "周报", "计划.md"), "utf8")) === "# 计划\n\n看 [第 48 周](第%2048%20周.md)。\n", "只移动文件: the other document left as it was");
  t.check(await waitFor(t, () => t.page.evaluate((selector) => Boolean(document.querySelector(selector)), docRow(to, "第 48 周.md")), 8000), "its row in the other column");
  t.check(await waitFor(t, async () => !(await rowsOf(t, from)).includes("周报/第 48 周.md"), 8000), "out of the first");
  t.check((await idOfRow(t, docRow(to, "第 48 周.md"))) === `~${to.id}/${doc}`, "its file id the same, under the new folder");
  await waitFor(t, async () => (await toastNow(t))?.text === "已移至 去处/", 8000);
  const toast = await toastNow(t);
  t.check(toast?.text === "已移至 去处/" && toast.detail === "一起复制了 1 个附件到新位置旁边的 assets/", "said at the bottom in the middle", JSON.stringify(toast));
  if (SHOTS) await shot(t, "drag-across-done", (name) => t.page.screenshot({ path: path.join(SHOTS, `${name}.png`) }));
  // The open tab followed it; its picture shows.
  t.check(await waitFor(t, () => t.page.evaluate((entry) => history.state?.slug === entry, `~${to.id}/${doc}`), 8000), "the open tab follows its file into the new folder", await t.page.evaluate(() => location.hash));
  let frame = null;
  const shows = await waitFor(t, async () => {
    frame = t.page.frames().find((each) => each.url().includes(`/~${to.id}/generated/${doc}.html`) && !each.isDetached()) ?? null;
    return Boolean(frame) && (await frame.evaluate(() => [...document.querySelectorAll("main img")].some((img) => img.complete && img.naturalWidth > 0)).catch(() => false));
  }, 15000);
  t.check(shows, "its picture shows in the new folder");
}

// ---------- 0.5.2: moving into another folder updates the links across (the plan 2026-12-21 cross-folder move) ----------

const PLAN_FILE = "# 项目计划\n\n![图](assets/diagram.png)\n\n结论见 [会议结论](笔记/会议记录.md#结论)。\n";
const MEETING_FILE = "# 会议记录\n\n## 结论\n\n定了。\n\n回头看 [演示文档](../项目计划.md)。\n";

// 甲 (a plain folder: 项目计划.md and 笔记/会议记录.md linking to each other, a picture) and the vault 乙库, both registered, with the ids of the two documents.
async function acrossPair(t, context) {
  const { openHome, workbenchPost, waitFor } = context;
  const from = await makeFolder(t, { openHome, workbenchPost }, "甲", { "说明.md": "# 说明\n", "项目计划.md": PLAN_FILE, "笔记/会议记录.md": MEETING_FILE });
  await write(path.join(from.root, "assets", "diagram.png"), PNG);
  const lib = await makeFolder(t, { openHome, workbenchPost }, "乙库", { ".obsidian/app.json": "{}\n", "已有.md": "# 已有\n" });
  await t.page.waitForSelector(docRow(from, "项目计划.md"), { timeout: 15000 });
  await t.page.waitForSelector(docRow(lib, "已有.md"), { timeout: 15000 });
  const plan = (await idOfRow(t, docRow(from, "项目计划.md"))).split("/").pop();
  const meeting = await t.page.evaluate(async (id) => (await (await fetch(`/~${id}/__gallery/folder/tree?dir=${encodeURIComponent("笔记")}`)).json()).documents?.find((each) => each.path === "笔记/会议记录.md")?.id ?? null, from.id);
  t.check(Boolean(plan && meeting), "both documents listed", JSON.stringify({ plan, meeting }));
  return { from, lib, plan, meeting, files: { plan: path.join(from.root, "项目计划.md"), meeting: path.join(from.root, "笔记", "会议记录.md"), moved: path.join(lib.root, "项目计划.md") } };
}
// Row `rowSelector` dragged onto the row `target` of the other folder (into that folder's root), the question asked.
async function dragAcrossAsking(t, rowSelector, target, waitFor, dialogTitle) {
  const over = await boxOf(t, target);
  await dragRow(t, rowSelector, { x: over.x + 40, y: over.y });
  await waitFor(t, async () => Boolean(await dialogTitle(t)), 8000);
  return dialogNow(t);
}
// A page of folder `folder` by its file id, its editor started.
async function openPageOf(t, folder, id) {
  await t.page.goto(`${new URL(t.home()).origin}/~${folder.id}/generated/${id}.html`, { waitUntil: "load" });
  await t.ready();
  await t.page.mouse.move(2, 2);
  await t.sleep(300);
}
// A click on the link whose words are `words` in the page shown, then where the window lands (the page's pathname once it has changed).
async function followLink(t, waitFor, words) {
  const before = await t.page.evaluate(() => location.pathname);
  const spot = await t.page.evaluate((words) => {
    const node = [...document.querySelectorAll("main a")].find((each) => each.textContent.trim() === words);
    if (!node) return null;
    node.scrollIntoView({ block: "center" });
    const rect = node.getBoundingClientRect();
    return { x: rect.left + Math.min(10, rect.width / 2), y: rect.top + rect.height / 2 };
  }, words);
  if (!spot) return null;
  await t.page.mouse.click(spot.x, spot.y);
  await waitFor(t, () => t.page.evaluate((before) => location.pathname !== before, before), 15000);
  await t.ready();
  await t.sleep(600);
  return t.page.evaluate(() => location.pathname);
}

export async function acrossMoveUpdate(t, context) {
  const { waitFor, dialogTitle } = context;
  const pair = await acrossPair(t, context);
  const { from, lib, plan, meeting, files } = pair;
  // 项目计划.md onto the vault's row: asked about 会议记录.md, the one other document that links to it (its own link to 会议记录.md is written whatever is answered).
  const asked = await dragAcrossAsking(t, docRow(from, "项目计划.md"), docRow(lib, "已有.md"), waitFor, dialogTitle);
  t.check(asked?.title === "有 1 篇文档引用了它，要一并更新链接吗？" && JSON.stringify(asked.buttons) === JSON.stringify(["只移动文件", "一并更新"]) && asked.primary === "一并更新", "asked: 有 1 篇文档引用了它，要一并更新链接吗？ 只移动文件 / 一并更新", JSON.stringify(asked));
  const [names, example] = (asked?.message ?? "").split("\n");
  t.check(names === "会议记录.md" && example === `例如 会议记录.md 里的 ../项目计划.md 会改成 ${written(files.meeting, files.moved)}`, "one example, the relative path the link will have", JSON.stringify(asked?.message));
  t.check(await exists(files.plan) && (await fs.readFile(files.meeting, "utf8")) === MEETING_FILE, "asked: nothing moved, nothing written");
  if (SHOTS) await shot(t, "across-ask", (name) => t.page.screenshot({ path: path.join(SHOTS, `${name}.png`) }));
  await pressDialog(t, "一并更新");
  t.check(await waitFor(t, () => exists(files.moved), 10000), "一并更新: the file in the vault");
  t.check(!(await exists(files.plan)), "its old place empty");
  const planNow = `# 项目计划\n\n![图](assets/diagram.png)\n\n结论见 [会议结论](${written(files.moved, files.meeting)}#结论)。\n`;
  const meetingNow = `# 会议记录\n\n## 结论\n\n定了。\n\n回头看 [演示文档](${written(files.meeting, files.moved)})。\n`;
  let planText = null;
  let meetingText = null;
  await waitFor(t, async () => (planText = await fs.readFile(files.moved, "utf8")) === planNow && (meetingText = await fs.readFile(files.meeting, "utf8")) === meetingNow, 10000);
  t.check(planText === planNow, "its own link to 会议记录.md#结论 a relative path across, the picture's still beside it", planText);
  t.check(meetingText === meetingNow, "the other document's link to it a relative path across, no absolute path", meetingText);
  t.check(!/[A-Za-z]:[\\/]|file:/.test(`${planText}${meetingText}`), "no drive letter or file: address anywhere");
  t.check(await exists(path.join(lib.root, "assets", "diagram.png")), "the picture copied into the vault's assets/");
  await waitFor(t, async () => Boolean((await toastNow(t))?.detail), 8000);
  const toast = await toastNow(t);
  t.check(toast?.text === "已移至 乙库/" && toast.detail === "一起复制了 1 个附件到新位置旁边的 assets/；移到另一个文件夹的不能撤销：要改回来，把它拖回原处，再选「一并更新」" && !toast.button, "said: moved, the picture copied, cannot be undone and how to change it back, no 撤销", JSON.stringify(toast));
  if (SHOTS) await shot(t, "across-done", (name) => t.page.screenshot({ path: path.join(SHOTS, `${name}.png`) }));
  // The links work from either side (the reading side: folder-runtime.mjs acrossAnswer).
  await openPageOf(t, from, meeting);
  const forth = await followLink(t, waitFor, "演示文档");
  t.check(forth === `/~${lib.id}/generated/${plan}.html`, "in 甲: 演示文档 opens the page in the vault", String(forth));
  const drawn = await t.page.evaluate(() => ({ missing: [...document.querySelectorAll("main a[data-ge-missing]")].map((node) => node.textContent), picture: [...document.querySelectorAll("main img")].some((img) => img.complete && img.naturalWidth > 0), hint: document.body.innerText.includes("不在了") || document.body.innerText.includes("没有这个标题") }));
  t.check(drawn.picture, "its picture shows in the vault", JSON.stringify(drawn));
  t.check(!drawn.missing.includes("会议结论"), "in the vault: the link out of it is not drawn as one to nothing (it opens)", JSON.stringify(drawn));
  const back = await followLink(t, waitFor, "会议结论");
  t.check(back === `/~${from.id}/generated/${meeting}.html`, "in the vault: 会议结论 opens 会议记录 in 甲", String(back));
  const landed = await t.page.evaluate(() => { const heading = [...document.querySelectorAll("main h2")].find((node) => node.textContent.trim() === "结论"); const rect = heading?.getBoundingClientRect(); return { heading: Boolean(heading), inView: Boolean(rect && rect.top >= 0 && rect.bottom <= innerHeight), said: document.body.innerText.includes("这个块已经不在了") || document.body.innerText.includes("这篇文档里没有这个标题") }; });
  t.check(landed.heading && landed.inView && !landed.said, "it lands on the heading 结论 and says nothing is missing", JSON.stringify(landed));
}

export async function acrossMoveBack(t, context) {
  const { waitFor, dialogTitle } = context;
  const pair = await acrossPair(t, context);
  const { from, lib, files } = pair;
  const picture = await fs.readFile(path.join(from.root, "assets", "diagram.png"));
  // Out into the vault with 一并更新 ...
  await dragAcrossAsking(t, docRow(from, "项目计划.md"), docRow(lib, "已有.md"), waitFor, dialogTitle);
  await pressDialog(t, "一并更新");
  t.check(await waitFor(t, async () => (await exists(files.moved)) && (await fs.readFile(files.meeting, "utf8")) !== MEETING_FILE, 10000), "out into the vault, the other document's link written");
  await waitFor(t, () => t.page.evaluate((selector) => Boolean(document.querySelector(selector)), docRow(lib, "项目计划.md")), 8000);
  await t.sleep(5600); // the toast gone
  // ... and back to where it was: 会议记录.md links to it across now, so asked again; the picture is in 甲 already with the same bytes, so no refusal.
  const asked = await dragAcrossAsking(t, docRow(lib, "项目计划.md"), docRow(from, "说明.md"), waitFor, dialogTitle);
  t.check(asked?.title === "有 1 篇文档引用了它，要一并更新链接吗？" && asked.message.startsWith("会议记录.md") && !asked.message.includes("乙库/项目计划.md\n"), "asked again, about 会议记录.md", JSON.stringify(asked));
  await pressDialog(t, "一并更新");
  t.check(await waitFor(t, () => exists(files.plan), 10000), "一并更新: back where it was, not refused for the attachment of the same name");
  t.check(!(await exists(files.moved)), "gone from the vault");
  let planText = null;
  let meetingText = null;
  await waitFor(t, async () => (planText = await fs.readFile(files.plan, "utf8")) === PLAN_FILE && (meetingText = await fs.readFile(files.meeting, "utf8")) === MEETING_FILE, 10000);
  t.check(planText === PLAN_FILE, "its own links as they were first, byte for byte", planText);
  t.check(meetingText === MEETING_FILE, "the other document's link as it was first, byte for byte", meetingText);
  t.check((await fs.readFile(path.join(from.root, "assets", "diagram.png"))).equals(picture), "the picture in 甲 untouched");
  t.check(!(await toastNow(t))?.text?.includes("没能更新"), "no link left unupdated", JSON.stringify(await toastNow(t)));
}

// The question's shapes (workspace/askLinks.ts askAcross), asked from the page with what the server says: no server's answer needed.
export async function acrossAskShapes(t, { openHome }) {
  await openHome(t);
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }, { name: "prefers-reduced-motion", value: "reduce" }]);
  const ask = (asked, many, across) => t.page.evaluate((asked, many, across) => {
    window.__asked = undefined;
    import("/src/workbench/app/workspace/askLinks.ts").then(async (module) => { window.__asked = (await module.askLinks(asked, "move", many, across)) ?? "none"; });
  }, asked, many, across);
  const answered = async () => { for (let i = 0; i < 40; i += 1) { const value = await t.page.evaluate(() => window.__asked); if (value !== undefined && value !== null) return value; await t.sleep(50); } return null; };
  const shown = async () => { for (let i = 0; i < 60; i += 1) { const now = await dialogNow(t); if (now) return now; await t.sleep(50); } return null; };
  const sample = { name: "会议记录.md", before: "../项目计划.md", after: "../../乙库/项目计划.md" };

  // The question with something to update: the way a move inside one folder asks, one example below the names, then what cannot be done.
  await ask({ count: 2, names: ["会议记录.md", "周报.md"] }, false, { where: "乙库", wikis: 1, left: { embeds: 1, props: 1, pictures: 2, drives: 1 }, sample });
  let now = await shown();
  t.check(now?.title === "有 2 篇文档引用了它，要一并更新链接吗？" && JSON.stringify(now.buttons) === JSON.stringify(["只移动文件", "一并更新"]) && now.primary === "一并更新", "with something to update: the same title and buttons as inside one folder", JSON.stringify(now));
  t.check(now?.message === "会议记录.md、周报.md\n例如 会议记录.md 里的 ../项目计划.md 会改成 ../../乙库/项目计划.md", "the names, then the example on the next line", JSON.stringify(now?.message));
  t.check(JSON.stringify(now?.items) === JSON.stringify([
    "1 个 [[ ]] 链接会改成 [名字](路径) 的写法：[[ ]] 到不了别的文件夹",
    "2 处是 ![[ ]] 嵌入或属性里的链接，Gallery 不改，会断开",
    "2 处引用的图片或附件跟着搬走了：Gallery 不显示文件夹外面的图片，这几处不改",
    "1 处在另一个磁盘上：Markdown 里写不了相对路径，不改",
  ]), "the lines: [[ ]] written as a Markdown link, embeds and properties together, pictures, another drive", JSON.stringify(now?.items));
  const look = await t.page.evaluate(() => { const node = document.querySelector(".dialog"); const message = node.querySelector(".dialog-message"); return { lines: Math.round(message.getBoundingClientRect().height / parseFloat(getComputedStyle(message).lineHeight)), pre: getComputedStyle(message).whiteSpace, border: [...node.querySelectorAll(".dialog-btn")].map((button) => getComputedStyle(button).borderTopWidth) }; });
  t.check(look.pre === "pre-line" && look.lines >= 2 && look.border.every((width) => width === "0px"), "the example on a line of its own, the buttons without a border", JSON.stringify(look));
  if (SHOTS) await shot(t, "across-shape-update", (name) => t.page.screenshot({ path: path.join(SHOTS, `${name}.png`) }));
  await pressDialog(t, "一并更新");
  t.check((await answered()) === "update", "一并更新 answers update");

  await ask({ count: 7, names: ["a.md", "b.md", "c.md", "d.md", "e.md"], more: true }, false, { where: "乙库", sample });
  now = await shown();
  t.check(now?.message?.startsWith("a.md、b.md、c.md、d.md、e.md 等\n") && now.items.length === 0, "more than the names given: 等, no lines when there is nothing else to say", JSON.stringify(now));
  await pressDialog(t, "只移动文件");
  t.check((await answered()) === "keep", "只移动文件 answers keep");

  // A batch: 它们; a web page among the documents is not counted as one to update, it has its line.
  await ask({ count: 3, names: ["a.md", "b.html", "c.md"], pages: 1 }, true, { where: "乙库", left: { pages: 1 }, sample });
  now = await shown();
  t.check(now?.title === "有 2 篇文档引用了它们，要一并更新链接吗？" && JSON.stringify(now.items) === JSON.stringify(["1 个网页引用了它们：Gallery 不改网页，那里的链接会断开"]), "a batch says 它们, the web page counted apart with its line", JSON.stringify(now));
  await t.page.keyboard.press("Escape");
  t.check((await answered()) === "none", "Esc answers nothing: nothing is moved");

  // Nothing to update, things that cannot be: the question names them, 取消 / 仍然移动.
  await ask({ count: 0, names: [] }, false, { where: "乙库", left: { embeds: 2, drives: 1 } });
  now = await shown();
  t.check(now?.title === "移到「乙库」以后，有 3 处链接会断开" && now.message === "" && JSON.stringify(now.buttons) === JSON.stringify(["取消", "仍然移动"]) && now.primary === "仍然移动", "only what cannot be updated: 移到「乙库」以后，有 3 处链接会断开, 取消 / 仍然移动", JSON.stringify(now));
  t.check(JSON.stringify(now?.items) === JSON.stringify(["2 处是 ![[ ]] 嵌入或属性里的链接，Gallery 不改，会断开", "1 处在另一个磁盘上：Markdown 里写不了相对路径，不改"]), "each of them said", JSON.stringify(now?.items));
  if (SHOTS) await shot(t, "across-shape-left", (name) => t.page.screenshot({ path: path.join(SHOTS, `${name}.png`) }));
  await pressDialog(t, "仍然移动");
  t.check((await answered()) === "keep", "仍然移动 answers keep");

  await ask({ count: 1, names: ["本周进展.html"], pages: 1 }, false, { where: "乙库", left: { pages: 1 } });
  now = await shown();
  t.check(now?.title === "移到「乙库」以后，有 1 处链接会断开" && now.message === "本周进展.html" && JSON.stringify(now.items) === JSON.stringify(["1 个网页引用了它：Gallery 不改网页，那里的链接会断开"]), "only a web page links to it: named, and that Gallery leaves web pages", JSON.stringify(now));
  await t.page.keyboard.press("Escape");
  t.check((await answered()) === "none", "Esc here answers nothing too");

  // Inside one folder nothing changed.
  await ask({ count: 1, names: ["a.md"] }, false, undefined);
  now = await shown();
  t.check(now?.title === "有 1 篇文档引用了它，要一并更新链接吗？" && now.message === "a.md" && now.items.length === 0 && JSON.stringify(now.buttons) === JSON.stringify(["只移动文件", "一并更新"]), "inside one folder: as before", JSON.stringify(now));
  await t.page.keyboard.press("Escape");
  await answered();

  // What the toast says after (the lines, what the reader answered deciding).
  const after = await t.page.evaluate(async () => {
    const { acrossAfterLines, acrossUndoSaid } = await import("/src/workbench/app/workspace/askLinks.ts");
    const done = { wikis: 2, left: { pages: 1, embeds: 1, pictures: 3 } };
    return { update: acrossAfterLines(done, "update"), keep: acrossAfterLines(done, "keep"), none: acrossAfterLines({}, undefined), batch: acrossAfterLines({ left: { pages: 2 } }, "update", true), undo: acrossUndoSaid("update"), noUndo: acrossUndoSaid("keep") };
  });
  t.check(JSON.stringify(after.update) === JSON.stringify(["2 个 [[ ]] 链接改成了 [名字](路径) 的写法", "1 个网页引用了它：Gallery 不改网页，那里的链接会断开", "1 处是 ![[ ]] 嵌入或属性里的链接，Gallery 不改，会断开", "3 处引用的图片或附件跟着搬走了：Gallery 不显示文件夹外面的图片，这几处不改"]), "after 一并更新: the [[ ]] written as links, then what was left", JSON.stringify(after.update));
  t.check(JSON.stringify(after.keep) === JSON.stringify(["2 个 [[ ]] 链接改成了 [名字](路径) 的写法"]) && after.none.length === 0, "after 只移动文件: only its own [[ ]]; nothing asked, nothing said", JSON.stringify(after));
  t.check(after.batch[0] === "2 个网页引用了它们：Gallery 不改网页，那里的链接会断开" && after.undo === "移到另一个文件夹的不能撤销：要改回来，把它拖回原处，再选「一并更新」" && after.noUndo === null, "a batch says 它们; how to change it back only after 一并更新", JSON.stringify(after));
  if (SHOTS) {
    await t.page.evaluate(async (said) => { (await import("/src/workbench/app/components/Toast.tsx")).toast("已移至 乙库/", { detail: said, duration: 60000 }); }, [...after.update, after.undo].join("；"));
    await t.sleep(600);
    await shot(t, "across-shape-toast", (name) => t.page.screenshot({ path: path.join(SHOTS, `${name}.png`) }));
  }
}
