import fs from "node:fs/promises";
import path from "node:path";
import { addByCommand } from "./folder-sidebar.mjs";

// The sidebar's in-place rename (of a local folder's rows) and its folder icons (the user's 2026-12-06: 我希望左侧栏所有的页面项，都支持像vscode
// 等等一样，双击标题可以直接重命名，不需要有那个输入框的蓝色圆角矩形样式，同时文字不偏移；文件夹也支持设置图标; since the user's
// 2026-12-17, item 56, a double click opens a page in a tab of its own and the rename is F2's, the row's ··· and right click's;
// docs/workbench.md "The title is content", docs/folders.md "The icon and the look").
// folderRenameInPlace: a local folder's folder row (a double click opening it once, not opened and shut again, and no field; F2 then
// its name selected) and document row (a double click no field; F2 its stem selected, its words where they were), renamed on disk.
// folderDirIcon: a folder row's icon a button: the picker (emoji and icons), its pick in Gallery's data folder (meta.json's dirs),
// shown on the row, following a rename and a drag into another folder, 移除 taking it away; the folder never written.

const write = async (file, text) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, text);
};
const exists = (file) => fs.stat(file).then(() => true, () => false);

// How many pixels differ between two screenshots of the same clip (decoded by the page's own canvas).
async function pixelsApart(t, a, b) {
  return t.page.evaluate(async (a, b) => {
    const load = (data) => new Promise((resolve, reject) => { const image = new Image(); image.onload = () => resolve(image); image.onerror = reject; image.src = `data:image/png;base64,${data}`; });
    const [one, two] = await Promise.all([load(a), load(b)]);
    if (one.width !== two.width || one.height !== two.height) return -1;
    const pixels = (image) => { const canvas = document.createElement("canvas"); canvas.width = image.width; canvas.height = image.height; const context = canvas.getContext("2d"); context.drawImage(image, 0, 0); return context.getImageData(0, 0, image.width, image.height).data; };
    const [p, q] = [pixels(one), pixels(two)];
    let apart = 0;
    for (let at = 0; at < p.length; at += 4) if (Math.abs(p[at] - q[at]) + Math.abs(p[at + 1] - q[at + 1]) + Math.abs(p[at + 2] - q[at + 2]) > 6) apart += 1;
    return apart;
  }, a, b);
}
// A clip of the page as base64 PNG.
const clipShot = (t, clip) => t.page.screenshot({ clip, encoding: "base64" });
// Where a row's title words are (a Range over its text, so the words, not the box) and how they are drawn.
const wordsOf = (t, selector) => t.page.evaluate((selector) => {
  const title = document.querySelector(selector);
  if (!title) return null;
  const range = document.createRange();
  range.selectNodeContents(title);
  const box = range.getBoundingClientRect();
  const style = getComputedStyle(title);
  return { left: box.left, top: box.top, bottom: box.bottom, width: box.width, font: [style.fontFamily, style.fontSize, style.fontWeight, style.lineHeight, style.color].join(" | ") };
}, selector);
// The rename field: what it holds, what is selected, how it is drawn (its text's left edge: its box's, as it has no padding or border).
const fieldOf = (t) => t.page.evaluate(() => {
  const input = document.querySelector(".row-rename");
  if (!input) return null;
  const style = getComputedStyle(input);
  const box = input.getBoundingClientRect();
  const row = input.closest(".row, .sb-tab");
  return {
    value: input.value, from: input.selectionStart, to: input.selectionEnd, focused: document.activeElement === input,
    left: box.left + parseFloat(style.paddingLeft) + parseFloat(style.borderLeftWidth), top: box.top, height: box.height,
    font: [style.fontFamily, style.fontSize, style.fontWeight, style.lineHeight, style.color].join(" | "),
    look: { border: style.borderTopWidth, radius: style.borderTopLeftRadius, shadow: style.boxShadow, outline: style.outlineStyle, fill: style.backgroundColor },
    rowFill: row ? getComputedStyle(row).backgroundColor : null,
  };
});
// The caret hidden and the selection taken away (what the pixels compare: the words alone).
const stillField = (t) => t.page.evaluate(() => {
  const input = document.querySelector(".row-rename");
  input.style.caretColor = "transparent";
  input.setSelectionRange(input.value.length, input.value.length);
  input.scrollLeft = 0;
});
// A real press on a row's name (`count` 2: a double click).
const pressTitle = async (t, selector, count = 1) => {
  const at = await t.page.evaluate((selector) => { const box = document.querySelector(selector).getBoundingClientRect(); return { x: box.left + Math.min(10, box.width / 2), y: box.top + box.height / 2 }; }, selector);
  await t.page.mouse.click(at.x, at.y, { count });
};
// The rename of a row as the user starts it (the user's 2026-12-17: a double click opens a tab): a press on its name, then F2.
const renameTitle = async (t, selector) => {
  await pressTitle(t, selector);
  await t.sleep(150);
  await t.page.keyboard.press("F2");
};
const away = async (t) => { await t.page.mouse.move(900, 600); await t.sleep(250); };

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
const dirRow = (folder, relative) => `${section(folder)} .row.folder-dir[data-path="${relative}"]`;

export async function folderRenameInPlace(t, context) {
  const { waitFor } = context;
  const folder = await makeFolder(t, context, "renaming", { "笔记/会议记录.md": "# 会议\n", "a.md": "# A\n" });
  await t.page.waitForSelector(dirRow(folder, "笔记"), { timeout: 10000 });

  // A folder row double-clicked on its name: opened once (not opened and shut again), no field (the user's 2026-12-17); F2 on it: the
  // field with its name selected.
  await away(t);
  const dirWords = await wordsOf(t, `${dirRow(folder, "笔记")} .row-title`);
  t.check((await t.page.evaluate((selector) => document.querySelector(selector).getAttribute("aria-expanded"), dirRow(folder, "笔记"))) === "false", "the folder shut");
  await pressTitle(t, `${dirRow(folder, "笔记")} .row-title`, 2);
  await t.sleep(400);
  const open = await t.page.evaluate((selector) => document.querySelector(selector).getAttribute("aria-expanded"), dirRow(folder, "笔记"));
  t.check(open === "true", "the double-click opened it once (the second click did not shut it again)", open);
  t.check(!(await fieldOf(t)), "…and no field: a double click renames nothing");
  await t.page.keyboard.press("F2");
  t.check(await waitFor(t, async () => Boolean(await fieldOf(t)), 3000), "F2 on the folder's row: the field");
  await t.sleep(300);
  const dirField = await fieldOf(t);
  t.check(dirField?.value === "笔记" && dirField.from === 0 && dirField.to === 2 && Math.abs(dirField.left - dirWords.left) < 0.01 && dirField.font === dirWords.font, "its name selected, where it was, drawn as it was", JSON.stringify({ dirField, dirWords }));
  await t.page.keyboard.type("笔记本");
  await t.press("Enter");
  t.check(await waitFor(t, () => exists(path.join(folder.root, "笔记本", "会议记录.md")), 8000), "Enter renames the folder on disk");

  // A document row: its file's stem selected; its stem's pixels where they were (the extension, dimmer at rest, is the field's colour).
  await t.page.waitForSelector(docRow(folder, "a.md"), { timeout: 8000 });
  await t.page.click(`${docRow(folder, "a.md")} .row-title`);
  await t.sleep(1200);
  await away(t);
  const words = await wordsOf(t, `${docRow(folder, "a.md")} .row-title`);
  const stem = await t.page.evaluate((selector) => { const title = document.querySelector(selector); const range = document.createRange(); range.setStart(title.firstChild, 0); range.setEnd(title.firstChild, title.firstChild.textContent.length); const box = range.getBoundingClientRect(); return { x: Math.floor(box.left), y: Math.floor(box.top), width: Math.floor(box.width), height: Math.ceil(box.height) }; }, `${docRow(folder, "a.md")} .row-title`);
  const before = await clipShot(t, stem);
  await pressTitle(t, `${docRow(folder, "a.md")} .row-title`, 2);
  await t.sleep(400);
  t.check(!(await fieldOf(t)), "a document's row double-clicked: no field");
  await t.page.keyboard.press("F2");
  t.check(await waitFor(t, async () => Boolean(await fieldOf(t)), 3000), "F2 on it: the field");
  const field = await fieldOf(t);
  t.check(field?.value === "a.md" && field.from === 0 && field.to === 1 && Math.abs(field.left - words.left) < 0.01, "its file name, the stem selected, where the words were", JSON.stringify({ field, words }));
  t.check(field && field.look.shadow === "none" && field.look.border === "0px" && field.look.fill === "rgba(0, 0, 0, 0)", "no box", JSON.stringify(field?.look));
  await stillField(t);
  await away(t);
  const apart = await pixelsApart(t, before, await clipShot(t, stem));
  t.check(apart === 0, "its stem's pixels while renaming the same as at rest", String(apart));
  await t.press("Escape");
  t.check(!(await fieldOf(t)) && (await exists(path.join(folder.root, "a.md"))), "Esc: nothing renamed");
  await renameTitle(t, `${docRow(folder, "a.md")} .row-title`);
  await t.page.waitForSelector(".row-rename", { timeout: 3000 });
  await t.page.keyboard.type("计划");
  await t.press("Enter");
  t.check(await waitFor(t, () => exists(path.join(folder.root, "计划.md")), 8000), "typed over the stem: renamed to 计划.md");
}

export async function folderDirIcon(t, context) {
  const { waitFor } = context;
  const folder = await makeFolder(t, context, "iconic", { "项目/计划.md": "# 计划\n", "归档/old.md": "旧。\n", "a.md": "# A\n" });
  await t.page.waitForSelector(dirRow(folder, "项目"), { timeout: 10000 });
  const meta = async () => { try { return JSON.parse(await fs.readFile(path.join(folder.state, "meta.json"), "utf8")); } catch { return {}; } };
  // Every file of the folder (its folders aside), by its path: what Gallery wrote into it, if anything.
  const files = async () => (await fs.readdir(folder.root, { recursive: true, withFileTypes: true })).filter((entry) => entry.isFile()).map((entry) => entry.name).sort().join(",");
  const filesBefore = await files();
  const picker = () => t.page.frames().find((each) => each.url().includes("/__gallery/edit/icon-picker"));
  const rowIcon = (relative) => t.page.evaluate((selector) => { const icon = document.querySelector(`${selector} .row-icon`); return icon ? { tag: icon.localName, text: icon.textContent, img: icon.querySelector("img")?.getAttribute("alt") ?? null, svg: Boolean(icon.querySelector("svg")) } : null; }, dirRow(folder, relative));

  // Its icon a button: the picker (emoji and icons, no 上传), the folder not opened by it.
  t.check((await rowIcon("项目"))?.tag === "button", "a folder row's icon is a button");
  await t.page.click(`${dirRow(folder, "项目")} .row-icon`);
  t.check(await waitFor(t, () => t.page.evaluate(() => Boolean(document.querySelector(".icon-picker-frame.open"))), 10000), "the picker opens");
  const inside = picker();
  await inside.waitForSelector(".ge-picker-cell[data-emoji]", { timeout: 10000 });
  const tabs = await inside.evaluate(() => [...document.querySelectorAll(".ge-picker-tab")].map((tab) => tab.textContent));
  t.check(JSON.stringify(tabs) === '["表情符号","图标"]', "emoji and icons", JSON.stringify(tabs));
  const emoji = await inside.$$eval(".ge-picker-cell[data-emoji]", (cells) => { cells[4].click(); return cells[4].dataset.emoji; });
  await waitFor(t, () => t.page.evaluate(() => !document.querySelector(".icon-picker-frame.open")), 5000);
  t.check((await t.page.evaluate((selector) => document.querySelector(selector).getAttribute("aria-expanded"), dirRow(folder, "项目"))) === "false", "the click on the icon opened no folder");
  t.check(await waitFor(t, async () => (await meta()).dirs?.["项目"]?.icon === emoji, 8000), "kept in Gallery's data folder: meta.json's dirs, by its path", JSON.stringify(await meta()));
  t.check(await waitFor(t, async () => !(await rowIcon("项目"))?.svg, 5000), "the row shows it", JSON.stringify(await rowIcon("项目")));

  // Renamed (F2 on its row): the icon along.
  await renameTitle(t, `${dirRow(folder, "项目")} .row-title`);
  await t.page.waitForSelector(".row-rename", { timeout: 3000 });
  await t.page.keyboard.type("项目 2026");
  await t.press("Enter");
  t.check(await waitFor(t, async () => (await meta()).dirs?.["项目 2026"]?.icon === emoji && !(await meta()).dirs?.["项目"], 8000), "renamed: its icon under its new path", JSON.stringify(await meta()));
  await t.page.waitForSelector(dirRow(folder, "项目 2026"), { timeout: 8000 });
  t.check(!(await rowIcon("项目 2026"))?.svg, "its row still shows it");

  // Dragged into 归档 (a real move): the icon along.
  const boxOf = (selector) => t.page.evaluate((selector) => { const rect = document.querySelector(selector).getBoundingClientRect(); return { x: rect.left + 60, y: rect.top + rect.height / 2 }; }, selector);
  const start = await boxOf(dirRow(folder, "项目 2026"));
  const target = await boxOf(dirRow(folder, "归档"));
  await t.page.mouse.move(start.x, start.y);
  await t.page.mouse.down();
  await t.page.mouse.move(start.x, start.y + 8, { steps: 3 });
  await t.page.mouse.move(target.x, target.y, { steps: 10 });
  await t.sleep(250);
  await t.page.mouse.up();
  t.check(await waitFor(t, () => exists(path.join(folder.root, "归档", "项目 2026", "计划.md")), 8000), "moved into 归档 for real");
  t.check(await waitFor(t, async () => (await meta()).dirs?.["归档/项目 2026"]?.icon === emoji, 8000), "its icon along to its new path", JSON.stringify(await meta()));
  await t.page.waitForSelector(dirRow(folder, "归档/项目 2026"), { timeout: 8000 });
  t.check(!(await rowIcon("归档/项目 2026"))?.svg, "its row in 归档 shows it");

  // 移除: the folder icon again, nothing kept.
  await t.page.click(`${dirRow(folder, "归档/项目 2026")} .row-icon`);
  await waitFor(t, () => t.page.evaluate(() => Boolean(document.querySelector(".icon-picker-frame.open"))), 10000);
  await picker().waitForSelector('.ge-picker-text-button[data-act="remove"]', { timeout: 5000 });
  await picker().evaluate(() => document.querySelector('.ge-picker-text-button[data-act="remove"]').click());
  t.check(await waitFor(t, async () => !(await meta()).dirs, 8000), "移除: nothing kept", JSON.stringify(await meta()));
  t.check(await waitFor(t, async () => (await rowIcon("归档/项目 2026"))?.svg, 5000), "the folder icon again");
  t.check((await files()) === filesBefore, "nothing of Gallery's written into the folder", await files());
}
