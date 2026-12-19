import fs from "node:fs/promises";
import path from "node:path";
import { addByCommand } from "./folder-sidebar.mjs";

// What 3p gives a local folder's column (docs/folders.md "The lifecycle"; the user's words:
// 在文件夹里删除不弹确认框：进系统回收站，底部提示受影响的引用，可以撤销；拖动时的提示「移动文件」；只排顺序时没有提示，用户 2026-12-17 第 38 条去掉了「调整位置」).
// folderDeleteRecycle: 移到回收站 on a document's row: no question, the file in the system's bin (the studio's: GALLERY_SYSTEM_TRASH),
// the toast at the bottom in the middle 「已把「a.md」移到回收站」 with what names it in small print below (另一篇文档的链接) and 撤销, which
// puts it back with its id; a folder the same. folderDragAcross: a document dragged from one local folder onto another's column:
// no badge on the ghost over its own folder's rows (an order alone: the line; 调整位置 until the user's 2026-12-17), 移动文件 over the other folder (that column's head in blue, 移到「…」
// under the ghost until the user's 2026-12-18 item 86, nothing since); let go, the links that will lead nowhere asked (仍然移动), the file moved for real, its picture copied beside it
// into the new folder's assets/ and shown when it is opened, its row in the new column with its id, the open tab following it.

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
  // Let go: links that will lead nowhere asked (计划.md links to it; it links to 计划.md).
  await waitFor(t, async () => Boolean(await dialogTitle(t)), 8000);
  t.check((await dialogTitle(t)) === "移到「去处」以后，有 2 处链接会断开", "asked first", await dialogTitle(t));
  t.check(await exists(path.join(from.root, "周报", "第 48 周.md")), "asked: nothing moved yet");
  if (SHOTS) await shot(t, "drag-across-ask", (name) => t.page.screenshot({ path: path.join(SHOTS, `${name}.png`) }));
  await t.page.evaluate(() => [...document.querySelectorAll(".dialog .dialog-btn")].find((button) => button.textContent === "仍然移动").click());
  t.check(await waitFor(t, () => exists(path.join(to.root, "第 48 周.md")), 10000), "仍然移动: the file in the other folder");
  t.check(!(await exists(path.join(from.root, "周报", "第 48 周.md"))), "its old place empty");
  t.check(await exists(path.join(to.root, "assets", "走势.png")) && (await exists(path.join(from.root, "图", "走势.png"))), "its picture copied beside it, the old one left");
  // Its references are written later in the same request (moveAcross: the file moved, its records, then its links), so waited
  // for: read the moment the file shows there, it may still be as it was (the server writing them 20 to 500 ms after the move).
  const written = "# 第 48 周\n\n![走势](assets/走势.png)\n\n上周见 [计划](计划.md)。\n";
  let text = null;
  await waitFor(t, async () => (text = await fs.readFile(path.join(to.root, "第 48 周.md"), "utf8")) === written, 8000);
  t.check(text === written, "its picture's reference written to the copy, its link to the old folder's page as it was", text);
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
