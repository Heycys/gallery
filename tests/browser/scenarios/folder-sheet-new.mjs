import fs from "node:fs/promises";
import path from "node:path";
import { entriesOf } from "../../fixtures/xlsx/patched.mjs";
import { blankWorkbook } from "../../../src/server/new-files.mjs";
import { addByCommand } from "./folder-sidebar.mjs";
import { badgeOf, bytesOf, cellXml, fieldOf, saidOf, sheetXml, shot, textAt } from "./folder-sheet-edit.mjs";
import { keys, openBook, pause, press, selOf } from "./folder-sheet-view.mjs";

// A new blank workbook in the real browser (docs/folders.md "Editing a workbook", "A new workbook"; its file, its route and its commands:
// tests/unit/sheet-new.mjs, tests/unit/cli-sheet-new.mjs):
// folderSheetNew: 新建其他… › Excel 工作簿, after JSONL; the file 未命名.xlsx, the very bytes Gallery makes; its row in its rename box, its
//   page beside it with A1 chosen and nothing said over the grid; a name typed, Enter and the next words with no wait between: the file
//   renamed, the words in A1; Tab, a percent, 已保存; bold; a sheet more; no 另存一份改之前的… in the page's menu; everything taken back to
//   the parts it was made of, done again; the page loaded anew; a second one, its name left by Esc, typed into; a third, its box left by a
//   press elsewhere: the keys stay there; one made in a folder of the column; one made by a program with the page not the shown one.
// GALLERY_XLSX_SHOTS=<folder> takes the pictures, light and dark, at 1536 by 864 and 1.25.

const exists = (file) => fs.stat(file).then(() => true, () => false);
const namesIn = async (dir) => (await fs.readdir(dir)).filter((name) => /\.xls/.test(name)).sort().join(" ");
const renameBox = (t) => t.page.evaluate(() => {
  const input = document.querySelector(".row-rename");
  return input ? { value: input.value, from: input.selectionStart, to: input.selectionEnd, focused: document.activeElement === input, row: input.closest(".row")?.getAttribute("data-path") ?? null } : null;
});
/** Where the keys are, as the workbench and the page in front have it: "grid", "field", "frame" (the page, none of its parts), or the workbench's own. */
const keysAt = async (t, frame) => {
  if (!(await t.page.evaluate(() => document.activeElement?.tagName === "IFRAME"))) return t.page.evaluate(() => document.activeElement?.className || document.activeElement?.tagName);
  return frame.evaluate(() => (document.activeElement === document.body ? "frame" : document.activeElement.closest(".sv-field") ? "field" : document.activeElement.closest(".sv") ? "grid" : document.activeElement.className));
};
async function sameParts(file, wanted) {
  const [has, made] = [await entriesOf(await bytesOf(file)).catch(() => null), await entriesOf(wanted)];
  if (!has || [...has.keys()].sort().join() !== [...made.keys()].sort().join()) return false;
  for (const [name, entry] of made) if ((await has.get(name).text()) !== (await entry.text())) return false;
  return true;
}

export async function folderSheetNew(t, helpers) {
  const { waitFor, openHome, workbenchPost } = helpers;
  if (process.env.GALLERY_XLSX_SHOTS) await t.page.setViewport({ width: 1536, height: 864, deviceScaleFactor: 1.25 });
  const root = path.join(t.root, "sheet-new");
  await fs.mkdir(path.join(root, "二季度"), { recursive: true });
  await fs.writeFile(path.join(root, "说明.md"), "# 说明\n\n这个文件夹里放预算。\n");
  await fs.writeFile(path.join(root, "二季度", "计划.md"), "# 计划\n");
  const folder = { root, id: null };
  await openHome(t);
  t.check((await addByCommand(t, workbenchPost, folder)).status === 200, "a folder");
  const section = `.section[data-folder="${folder.id}"]`;
  await t.page.waitForSelector(`${section} .row.folder-doc[data-path="说明.md"]`, { timeout: 10000 });
  await t.page.click(`${section} .row.folder-doc[data-path="说明.md"]`);
  await pause(600);

  // The ＋ of the column (or of folder `dir`), 新建其他… ›, Excel 工作簿.
  const menu = async (dir = "") => {
    const plus = dir ? `${section} .row.folder-dir[data-path="${dir}"] .row-act[aria-label="在这个文件夹里新建文档"]` : `.sec-head[data-folder="${folder.id}"] .row-act[aria-label="在这个文件夹里新建文档"]`;
    await waitFor(t, async () => {
      await t.page.evaluate((selector) => document.querySelector(selector)?.click(), plus);
      if (!(await waitFor(t, () => t.page.evaluate(() => Boolean(document.querySelector(".menu-item"))), 2000))) return false;
      await t.page.evaluate(() => [...document.querySelectorAll(".menu-item")].find((each) => each.querySelector(".mi-label")?.textContent === "新建其他…")?.click());
      return waitFor(t, () => t.page.evaluate(() => Boolean(document.querySelector(".menu-sub .menu-item"))), 2000);
    }, 15000);
  };
  const choose = () => t.page.evaluate(() => [...document.querySelectorAll(".menu-sub .menu-item")].find((each) => each.querySelector(".mi-label")?.textContent === "Excel 工作簿")?.click());
  const holds = (file, ref, wanted, at = 1) => waitFor(t, async () => wanted.test(cellXml(await sheetXml(file, at).catch(() => ""), ref)), 8000);
  const shows = (frame, at, wanted) => waitFor(t, async () => (await textAt(frame, at)) === wanted, 6000);

  // ---------- made ----------
  await menu();
  const labels = await t.page.evaluate(() => [...document.querySelectorAll(".menu-sub .mi-label")].map((node) => node.textContent));
  t.check(labels[0] === "Excel 工作簿" && labels[1] === "表格（CSV）", "Excel 工作簿 first of the other kinds, 表格（CSV） after it", JSON.stringify(labels));
  await shot(t, "80-menu");
  await choose();
  const first = path.join(root, "未命名.xlsx");
  t.check(await waitFor(t, () => exists(first), 10000), "未命名.xlsx made", await namesIn(root));
  t.check((await bytesOf(first)).equals(blankWorkbook("zh")), "the blank workbook, byte for byte");
  t.check(await waitFor(t, async () => (await renameBox(t))?.row === "未命名.xlsx", 10000), "its row in its rename box", JSON.stringify(await renameBox(t)));
  const box = await renameBox(t);
  t.check(box?.value === "未命名.xlsx" && box.from === 0 && box.to === 3 && box.focused, "the stem selected, the keys in it", JSON.stringify(box));
  let frame = await openBook(t, waitFor, folder, "未命名.xlsx", { click: false, empty: true });
  t.check(Boolean(frame), "its page beside it", JSON.stringify(openBook.seen));
  if (!frame) return;
  t.check(await waitFor(t, async () => (await selOf(frame)) === "0:0:0:0", 4000), "A1 chosen", await selOf(frame));
  t.check(await frame.evaluate(() => document.querySelector(".sv-empty")?.hidden !== false && ![...document.querySelectorAll(".sv-say")].some((node) => !node.hidden && node.textContent)) && !(await t.page.$(".topbar .tb-mark")), "nothing said over the grid, nor in the top bar");
  t.check(!(await badgeOf(t)).includes("只读"), "not 只读", await badgeOf(t));
  t.check((await renameBox(t))?.focused, "the page opening left the keys in the rename box", JSON.stringify(await renameBox(t)));
  await shot(t, "81-naming");

  // ---------- named, and typed into with no wait ----------
  const file = path.join(root, "预算.xlsx");
  await t.page.keyboard.type("预算");
  await t.page.keyboard.press("Enter");
  await t.page.keyboard.type("项目");
  await t.page.keyboard.press("Tab");
  await t.page.keyboard.type("12.5%");
  t.check((await fieldOf(frame))?.value === "12.5%", "the words after Enter go into the cells", `${JSON.stringify(await fieldOf(frame))} ${await keysAt(t, frame)}`);
  await shot(t, "82-typing");
  await t.page.keyboard.press("Enter");
  t.check(await waitFor(t, async () => (await namesIn(root)) === "预算.xlsx", 8000), "the file has the name typed", await namesIn(root));
  t.check((await shows(frame, "0:0", "项目")) && (await shows(frame, "0:1", "12.50%")), "shown", `${await textAt(frame, "0:0")} ${await textAt(frame, "0:1")}`);
  t.check((await holds(file, "A1", />项目</)) && (await holds(file, "B1", /<v>0\.125<\/v>/)), "in the file");
  t.check((await selOf(frame)) === "1:0:1:0", "Enter after a Tab: the row's first, one down", await selOf(frame));
  t.check(await waitFor(t, async () => (await badgeOf(t)).includes("已保存"), 5000), "已保存", await badgeOf(t));
  t.check(!(await exists(first)), "no 未命名.xlsx come back");
  const crumb = () => t.page.evaluate(() => [document.querySelector(".topbar .crumb[data-current] .t")?.textContent, document.title]);
  t.check((await crumb()).join() === "预算.xlsx,预算.xlsx · Gallery", "the top bar and the browser's tab have the name typed", JSON.stringify(await crumb()));
  await shot(t, "83-saved");

  // ---------- bold, a sheet more ----------
  await press(t, frame, "0:0");
  await keys(t, "Control", "b");
  t.check(await holds(file, "A1", /<c r="A1" s="\d+"/), "Ctrl+B: a style in the file", cellXml(await sheetXml(file), "A1"));
  await frame.evaluate(() => document.querySelector(".sv-add").click());
  t.check(await waitFor(t, () => frame.evaluate(() => document.querySelector(".sv-naming input")?.value === "Sheet2"), 4000), "the plus: Sheet2");
  await t.page.keyboard.press("Enter");
  t.check(await waitFor(t, async () => (await entriesOf(await bytesOf(file))).has("xl/worksheets/sheet2.xml"), 8000), "a second sheet in the file");
  t.check(await waitFor(t, async () => (await selOf(frame)) === "0:0:0:0", 4000), "its A1", await selOf(frame));
  await t.page.keyboard.type("7");
  await t.page.keyboard.press("Enter");
  t.check(await holds(file, "A1", /<v>7<\/v>/, 2), "typed into it");
  await shot(t, "84-second");
  t.check((await saidOf(frame)) === "", "nothing refused", await saidOf(frame));

  // ---------- how it was before: none to put beside it ----------
  await t.page.evaluate(() => document.querySelector('.tb-right [aria-label="操作"]').click());
  const more = async () => t.page.evaluate(() => [...document.querySelectorAll(".menu .mi-label")].map((node) => node.textContent));
  t.check(await waitFor(t, async () => (await more()).length > 0, 4000), "the page's menu");
  t.check(!(await more()).some((label) => label.includes("改之前")), "no 另存一份改之前的…: it was blank", JSON.stringify(await more()));
  await shot(t, "85-more", { schemes: ["light"] });
  await t.page.keyboard.press("Escape");
  await waitFor(t, async () => (await more()).length === 0, 3000);

  // ---------- all taken back, and on again ----------
  await press(t, frame, "2:0");
  for (let step = 0; step < 5; step += 1) await keys(t, "Control", "z");
  t.check(await waitFor(t, () => sameParts(file, blankWorkbook("zh")).catch(() => false), 10000), "all taken back: the parts it was made of", (await bytesOf(file)).length);
  t.check(await waitFor(t, () => frame.evaluate(() => document.querySelectorAll(".sv-tab").length === 1 && ![...document.querySelectorAll(".sv-cell span")].some((node) => node.textContent)), 4000), "one sheet, nothing in it");
  await shot(t, "86-undone", { schemes: ["light"] });
  for (let step = 0; step < 5; step += 1) await keys(t, "Control", "y");
  t.check((await holds(file, "A1", /s="\d+".*>项目</)) && (await holds(file, "A1", /<v>7<\/v>/, 2)), "and on again");

  // ---------- loaded anew ----------
  await t.page.reload({ waitUntil: "load" });
  frame = await openBook(t, waitFor, folder, "预算.xlsx", { click: false, ms: 20000 }) ?? await openBook(t, waitFor, folder, "预算.xlsx");
  t.check(Boolean(frame), "the page loaded anew", JSON.stringify(openBook.seen));
  await frame?.evaluate(() => document.querySelector('.sv-tab[title="Sheet1"]').click()); // (it opens on the sheet last shown)
  t.check(frame && (await shows(frame, "0:0", "项目")) && (await shows(frame, "0:1", "12.50%")), "as it was left");

  // ---------- a second: its name left by Esc ----------
  await menu();
  await choose();
  t.check(await waitFor(t, async () => (await renameBox(t))?.row === "未命名.xlsx" && (await renameBox(t)).focused, 10000), "a second one, in its rename box", JSON.stringify(await renameBox(t)));
  frame = await openBook(t, waitFor, folder, "未命名.xlsx", { click: false, empty: true });
  await t.page.keyboard.press("Escape");
  await t.page.keyboard.type("Q3");
  await t.page.keyboard.press("Enter");
  t.check((await holds(first, "A1", />Q3</)) && (await namesIn(root)) === "未命名.xlsx 预算.xlsx", "Esc: its name stays, the next words in A1", `${await namesIn(root)} ${await keysAt(t, frame)}`);

  // ---------- a third: Enter before its page is there; a fourth: a press elsewhere ----------
  await menu();
  await choose();
  t.check(await waitFor(t, async () => (await renameBox(t))?.focused, 10000), "a third one");
  await t.page.keyboard.press("Enter");
  frame = await openBook(t, waitFor, folder, "未命名 2.xlsx", { click: false, empty: true });
  t.check(frame && (await waitFor(t, async () => (await keysAt(t, frame)) === "grid", 4000)), "Enter at once: the keys are its cells' as soon as it is there", frame && await keysAt(t, frame));
  await menu("二季度");
  await choose();
  t.check(await waitFor(t, async () => (await renameBox(t))?.row === "二季度/未命名.xlsx", 10000), "in a folder of the column, by its own ＋", JSON.stringify(await renameBox(t)));
  frame = await openBook(t, waitFor, folder, "未命名.xlsx", { click: false, empty: true });
  await press(t, frame, "2:2");
  t.check(await waitFor(t, async () => (await renameBox(t)) === null, 4000), "a press on the grid ends the box");
  t.check(await waitFor(t, async () => (await selOf(frame)) === "2:2:2:2", 3000), "the cell pressed is the one chosen, not A1", await selOf(frame));
  await t.page.keyboard.type("1");
  await t.page.keyboard.press("Enter");
  t.check(await holds(path.join(root, "二季度", "未命名.xlsx"), "C3", /<v>1<\/v>/), "typed there");
}
