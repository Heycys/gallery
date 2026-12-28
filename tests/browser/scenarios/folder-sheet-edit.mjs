import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { EDIT_DIR } from "../../fixtures/xlsx/edit/edits.mjs";
import { EXCEL_DIR } from "../../fixtures/xlsx/index.mjs";
import { STYLES, book, fx, inl, modifyPassword, num, row, ws } from "../../fixtures/xlsx/book.mjs";
import { entriesOf } from "../../fixtures/xlsx/patched.mjs";
import { zipBuffer } from "../../fixtures/xlsx/zipwrite.mjs";
import { studioEnv } from "../harness.mjs";
import { typePinyin } from "../ime-keys.mjs";
import { docRow } from "./folder-data.mjs";
import { bytesOf, clip, hashOf, keys, openBook, pause, pointOf, press, selOf, toastSays, toastText } from "./folder-sheet-view.mjs";
import { addByCommand } from "./folder-sidebar.mjs";

// An Excel workbook's cells edited on its page (docs/folders.md "Editing a workbook", XE5: src/editor/page/sheet-view/ field.mjs, acts.mjs,
// edit.mjs, kept.mjs, menu.mjs), each change looked for in the file itself:
// folderSheetEdit: typing over a cell, Enter down, Tab along and Enter back under the row's first; F2 and a double click with the whole
//   value (12.5%, never the 13% shown), Alt+Enter; a formula's own words, one with a mistake refused under the field with its words kept; Esc;
//   Delete, Ctrl+Z, Ctrl+Y; another sheet's tab pressed with a cell open; an input method's word (CDP: its keys and its composition) in
//   the cell itself and in the open field; the right press's menu; a protected form, its open cells alone; a workbook with a password
//   to modify it: 只读 and why.
// folderSheetPaste: a block pasted (Excel's table and words), one value over a range, a copy inside the workbook by its whole values, a cut,
//   Ctrl+D, Ctrl+R, one cell too long and more than 10,000 cells refused, each one step to undo. (Formulas: ./folder-sheet-formula.mjs.)
// folderSheetConflict: another program writes the row as it is typed into (a card with both, 保留我的, 用文件里的), another row (both kept),
//   a row put in above (the words in the row they were typed for), a column put in before one with nothing in that row (a card, 保留我的 in the
//   column as it stands now), its two sheets given each other's names (the words in the sheet they were typed in).
// folderSheetHeld (Windows: a PowerShell holds the file as Excel does): the changes drawn and waiting, the top bar's mark, written once it
//   is let go; the other program saving meanwhile; the workbook left and opened again, its changes kept in this browser and written then.
// folderSheetCalc: a formula Gallery does not work out (未计算, the foot's words, a press going to it), the foot of each sheet its own (one
//   with none says there are some on others), there again as the workbook is opened anew; a workbook calculated by hand, 3,000 formulas
//   that follow one cell.
// folderSheetHands: what the keys and the pointer say of a cell, a column, a row: a letter pressed under a title merged across the table (that
//   column alone, its first cell typed into, emptied without the title), a number, a letter far down a long sheet; typing with nothing
//   chosen, Esc on the cells' menu; a sheet emptied and brought back; a cell opened in the type it has, its card not over it; copies inside
//   the workbook onto percent cells, with a formula Gallery has no result of, one with an array's that has none, onto part of a merged cell; Ctrl+Home.
// folderSheetLeft: the workbook left with a conflict asking, and with one that comes as it is left: the card there again, said meanwhile; the
//   rows added under the last one while another program saves (Windows), taken back while it holds the file, a cell emptied before it is in
//   the file.
// GALLERY_XLSX_SHOTS=<folder> takes the pictures, light and dark, at 1536 by 864 and 1.25.

const SHOTS = process.env.GALLERY_XLSX_SHOTS ?? "";
const LETTERS = "ABCDEFGHIJ";
const STORES = ["华东一店", "华东二店", "华北一店", "华北二店", "华南一店", "华南二店", "西南一店", "西北一店", "东北一店", "华中一店"];
const PEOPLE = ["张敏", "李强", "王芳", "赵磊", "陈静", "刘洋", "杨帆", "黄蕾", "周杰", "吴桐"];
// The samples' styles and one more: 11 an open cell of a protected sheet.
const OPEN = 11;
const EDIT_STYLES = STYLES.replace('<cellXfs count="11">', '<cellXfs count="12">').replace("</cellXfs>", '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyProtection="1"><protection locked="0"/></xf></cellXfs>');

export const storesBook = () => {
  const rows = STORES.map((store, at) => row(at + 2, [inl(`A${at + 2}`, store), inl(`B${at + 2}`, PEOPLE[at]), num(`C${at + 2}`, 1200 + at * 35, 4), num(`D${at + 2}`, `0.${11 + at}5`, 2), num(`E${at + 2}`, 46357 + at, 1), fx(`F${at + 2}`, `C${at + 2}*2`, (1200 + at * 35) * 2)]));
  const total = STORES.reduce((sum, _, at) => sum + 1200 + at * 35, 0);
  const month = ws([row(1, ["门店", "负责人", "销售额", "占比", "日期", "两倍"].map((word, at) => inl(`${LETTERS[at]}1`, word, 5))), ...rows, row(12, [inl("A12", "合计", 5), fx("C12", "SUM(C2:C11)", total, { style: 4 })])].join(""), { head: '<cols><col min="1" max="6" width="14" customWidth="1"/></cols>' });
  const sum = ws([row(1, [inl("A1", "一月合计"), fx("B1", "SUM(一月!C2:C11)", total, { style: 4 })]), row(2, [inl("A2", "平均每店"), fx("B2", "B1/10", total / 10, { style: 4 })])].join(""));
  return zipBuffer(book({ sheets: [{ name: "一月", xml: month }, { name: "汇总", xml: sum }], styles: EDIT_STYLES }));
};
const formBook = () => zipBuffer(book({ sheets: [{ name: "报销单", xml: ws([row(1, [inl("A1", "报销单", 5)]), row(2, [inl("A2", "姓名"), inl("B2", "张敏", OPEN)]), row(3, [inl("A3", "金额"), num("B3", 320, OPEN)]), row(4, [inl("A4", "两倍"), fx("B4", "B3*2", 640)])].join(""), { tail: '<sheetProtection sheet="1" objects="1" scenarios="1"/>' }) }], styles: EDIT_STYLES }));
const lockedBook = () => zipBuffer(modifyPassword(book({ sheets: [{ name: "一", xml: ws([row(1, [inl("A1", "项目"), inl("B1", "数")]), row(2, [inl("A2", "预算"), num("B2", 100)])].join("")) }] })));

// `more` (name → bytes): workbooks put beside these.
async function makeFolder(t, { openHome, waitFor, workbenchPost }, more = {}) {
  const root = path.join(t.root, "books-edit");
  await fs.mkdir(root, { recursive: true });
  await fs.writeFile(path.join(root, "门店.xlsx"), storesBook());
  await fs.writeFile(path.join(root, "报销单.xlsx"), formBook());
  await fs.writeFile(path.join(root, "预算.xlsx"), lockedBook());
  await fs.copyFile(path.join(EXCEL_DIR, "merges-hidden-frozen.xlsx"), path.join(root, "报表.xlsx"));
  await fs.copyFile(path.join(EDIT_DIR, "base.xlsx"), path.join(root, "库存.xlsx"));
  for (const [name, bytes] of Object.entries(more)) await fs.writeFile(path.join(root, name), bytes);
  const folder = { root, id: null };
  await openHome(t);
  t.check((await addByCommand(t, workbenchPost, folder)).status === 200, "registered");
  await openHome(t);
  t.check(await waitFor(t, () => t.page.evaluate((selector) => Boolean(document.querySelector(selector)), docRow(folder, "门店.xlsx")), 10000), "listed");
  return folder;
}
export const textAt = (frame, at) => frame.evaluate((at) => document.querySelector(`.sv-cell[data-at="${at}"]`)?.textContent ?? null, at);
export const fieldOf = (frame) => frame.evaluate(() => {
  const node = document.querySelector(".sv-field");
  const layer = node?.closest(".sv-field-layer");
  if (!node || !layer || layer.hidden || !node.offsetWidth) return null;
  return { value: node.value, start: node.selectionStart, end: node.selectionEnd, focused: document.activeElement === node };
});
export const saidOf = (frame) => frame.evaluate(() => { const node = document.querySelector(".sv-say"); return node && !node.hidden ? node.textContent : ""; });
export const badgeOf = (t) => t.page.evaluate(() => [...document.querySelectorAll(".session-badge")].map((node) => node.textContent).join("|"));
export { bytesOf };
export const sheetXml = async (file, at = 1) => (await entriesOf(await bytesOf(file))).get(`xl/worksheets/sheet${at}.xml`).text();
/** Cell `ref` as sheet text `xml` writes it ("" where it does not). */
export const cellXml = (xml, ref) => new RegExp(`<c r="${ref}"(?:[^>]*/>|[^>]*>.*?</c>)`, "s").exec(xml)?.[0] ?? "";
export async function shot(t, name, { schemes = ["light", "dark"] } = {}) {
  if (!SHOTS) return;
  await fs.mkdir(SHOTS, { recursive: true });
  for (const scheme of schemes) {
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }]);
    await pause(250);
    await t.page.screenshot({ path: path.join(SHOTS, `${name}-${scheme}.png`) });
  }
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
}

export async function folderSheetEdit(t, helpers) {
  const { waitFor } = helpers;
  if (SHOTS) await t.page.setViewport({ width: 1536, height: 864, deviceScaleFactor: 1.25 });
  const folder = await makeFolder(t, helpers);
  const file = path.join(folder.root, "门店.xlsx");
  const frame = await openBook(t, waitFor, folder, "门店.xlsx");
  t.check(Boolean(frame), "门店.xlsx opened", JSON.stringify(openBook.seen));
  if (!frame) return;
  t.check(!(await badgeOf(t)).includes("只读"), "not 只读 in the top bar", await badgeOf(t));
  await shot(t, "01-open");
  const holds = async (ref, wanted, at = 1) => waitFor(t, async () => wanted.test(cellXml(await sheetXml(file, at), ref)), 8000);
  const shows = async (at, wanted) => waitFor(t, async () => (await textAt(frame, at)) === wanted, 6000);

  // ---------- typing replaces, Enter saves and goes down, Tab right ----------
  await press(t, frame, "1:2");
  await t.page.keyboard.type("1500");
  t.check((await fieldOf(frame))?.value === "1500", "typing opens the cell with what is typed", JSON.stringify(await fieldOf(frame)));
  await shot(t, "02-typing");
  await keys(t, "Enter");
  t.check((await selOf(frame)) === "2:2:2:2", "Enter: the cell below", await selOf(frame));
  t.check(await shows("1:2", "1,500.00"), "shown in the cell's format", await textAt(frame, "1:2"));
  t.check(await holds("C2", /<v>1500<\/v>/), "in the file", cellXml(await sheetXml(file), "C2"));
  t.check((await shows("1:5", "3000")) && (await shows("11:2", "13,875.00")), "the formulas follow: beside it, and the total", `${await textAt(frame, "1:5")} ${await textAt(frame, "11:2")}`);
  t.check(await holds("F2", /<v>3000<\/v>/), "their results in the file too", cellXml(await sheetXml(file), "F2"));
  t.check(await waitFor(t, async () => (await badgeOf(t)).includes("已保存"), 4000), "已保存", await badgeOf(t));
  await shot(t, "03-saved");
  // Along a row by Tab, Enter back under the first.
  await press(t, frame, "12:0");
  for (const words of ["华中二店", "郑洁", "1600"]) {
    await t.page.keyboard.type(words);
    await keys(t, "Tab");
  }
  t.check((await selOf(frame)) === "12:3:12:3", "Tab: the next cell to the right", await selOf(frame));
  await t.page.keyboard.type("15%");
  await keys(t, "Enter");
  t.check((await selOf(frame)) === "13:0:13:0", "Enter after Tabs: back under the first of the row", await selOf(frame));
  t.check(await holds("D13", /<v>0\.15<\/v>/), "15% a number", cellXml(await sheetXml(file), "D13"));
  t.check((await shows("12:3", "15%")) && (await shows("12:0", "华中二店")), "a row under the sheet's last", JSON.stringify([await textAt(frame, "12:0"), await textAt(frame, "12:3")]));

  // ---------- F2, a double click: the cell's whole words, the caret at their end ----------
  await press(t, frame, "2:3");
  await keys(t, "F2");
  t.check(await waitFor(t, async () => (await fieldOf(frame))?.value === "12.5%", 3000), "F2: the value itself (12.5%, the cell shows 13%)", JSON.stringify(await fieldOf(frame)));
  const caret = await fieldOf(frame);
  t.check(caret?.start === 5 && caret.end === 5 && caret.focused, "the caret at the end", JSON.stringify(caret));
  await shot(t, "04-f2-percent");
  await keys(t, "Escape");
  t.check(!(await fieldOf(frame)) && (await textAt(frame, "2:3")) === "13%", "Esc: closed, as it was", await textAt(frame, "2:3"));
  const cell = await pointOf(frame, "2:1");
  await t.page.mouse.click(cell.x, cell.y, { count: 2 });
  t.check(await waitFor(t, async () => (await fieldOf(frame))?.value === "李强", 3000), "a double click: the cell opened", JSON.stringify(await fieldOf(frame)));
  await t.page.keyboard.type("（代）");
  await keys(t, "Alt", "Enter");
  await t.page.keyboard.type("周三起");
  await shot(t, "05-two-lines");
  await keys(t, "Enter");
  t.check(await holds("B3", /李强（代）\n周三起/), "Alt+Enter: a line break in the cell", cellXml(await sheetXml(file), "B3"));
  await shot(t, "06-two-lines-saved");
  await press(t, frame, "2:5");
  await keys(t, "F2");
  t.check(await waitFor(t, async () => (await fieldOf(frame))?.value === "=C3*2", 3000), "a formula's cell opens with its formula", JSON.stringify(await fieldOf(frame)));
  await shot(t, "07-formula-open");
  await keys(t, "Escape");

  // ---------- a formula with a mistake: said in one sentence at the cell, what was typed stays ----------
  const before = await hashOf(file);
  await press(t, frame, "14:2");
  await t.page.keyboard.type("=SUM(C2:C3");
  await keys(t, "Enter");
  t.check((await waitFor(t, async () => (await saidOf(frame)).includes("括号"), 3000)) && (await fieldOf(frame))?.value === "=SUM(C2:C3", "a formula not closed: said why not, the words kept in the field", `${await saidOf(frame)} ${JSON.stringify(await fieldOf(frame))}`);
  await shot(t, "08-formula-refused");
  await keys(t, "Escape");
  t.check(!(await fieldOf(frame)) && !(await saidOf(frame)) && (await hashOf(file)) === before, "Esc: gone, nothing written");

  // ---------- Delete, and taken back ----------
  await press(t, frame, "3:2");
  await press(t, frame, "4:3", { shift: true });
  await keys(t, "Delete");
  t.check((await shows("3:2", "")) || (await textAt(frame, "3:2")) === null, "Delete: the range emptied", await textAt(frame, "3:2"));
  t.check((await holds("C4", /^<c r="C4" s="4"\/>$/)) && (await holds("D5", /^<c r="D5" s="2"\/>$/)), "their formats kept", cellXml(await sheetXml(file), "C4"));
  await keys(t, "Control", "z");
  t.check((await shows("3:2", "1,270.00")) && (await shows("4:3", "15%")), "Ctrl+Z: back", `${await textAt(frame, "3:2")} ${await textAt(frame, "4:3")}`);
  t.check((await holds("C4", /<v>1270<\/v>/)) && (await holds("D5", /<v>0\.145<\/v>/)), "in the file too");
  await keys(t, "Control", "y");
  t.check(await holds("C4", /^<c r="C4" s="4"\/>$/), "Ctrl+Y: emptied again");
  await keys(t, "Control", "z");
  t.check(await shows("3:2", "1,270.00"), "and back");

  // ---------- another sheet's formulas follow; what was being typed is saved as the sheet changes ----------
  await press(t, frame, "5:2");
  await t.page.keyboard.type("2000");
  await frame.evaluate(() => document.querySelector('.sv-tab[data-sheet="1"]').click());
  t.check(await holds("C6", /<v>2000<\/v>/), "a sheet's tab pressed while typing: what was typed is saved", cellXml(await sheetXml(file), "C6"));
  const total = await waitFor(t, async () => (await textAt(frame, "0:1")) === "14,535.00", 6000);
  t.check(total, "the other sheet's sum of it follows", await textAt(frame, "0:1"));
  await shot(t, "09-other-sheet");
  await frame.evaluate(() => document.querySelector('.sv-tab[data-sheet="0"]').click());
  await waitFor(t, async () => (await textAt(frame, "0:0")) === "门店", 5000);

  // ---------- a Chinese input method: in the cell itself, and in the open field ----------
  await press(t, frame, "6:1");
  let composing = null;
  const typed = await typePinyin(t.page, "liuyang", "刘阳", { frame, during: async (composed) => { if (composed === "liuyang") { composing = await frame.evaluate(() => { const node = document.querySelector(".sv-type-catch"); const field = document.querySelector(".sv-field"); return { value: node?.value, shown: node?.classList.contains("is-composing"), opacity: node ? getComputedStyle(node).opacity : null, field: field?.offsetWidth ? field.value : null }; }); await shot(t, "10-ime-cell"); } } });
  t.check(typed.plain === "" && typed.composed === "liuyang", "the first key composes: no letter lost to the cell", JSON.stringify(typed));
  t.check((composing?.value === "liuyang" && composing.opacity === "1") || composing?.field === "liuyang", "the letters shown on the cell as they are composed", JSON.stringify(composing));
  t.check(await waitFor(t, async () => (await fieldOf(frame))?.value === "刘阳", 2000), "the word chosen: in the cell's field, once", JSON.stringify(await fieldOf(frame)));
  await typePinyin(t.page, "dian", "店", { frame, during: async (composed) => { if (composed === "dian") await shot(t, "11-ime-field"); } });
  t.check((await fieldOf(frame))?.value === "刘阳店", "the next one in the open field", JSON.stringify(await fieldOf(frame)));
  await keys(t, "Enter");
  t.check(await holds("B7", />刘阳店</), "saved, nothing lost or doubled", cellXml(await sheetXml(file), "B7"));
  await press(t, frame, "7:1");
  await keys(t, "F2");
  await waitFor(t, async () => (await fieldOf(frame))?.value === "杨帆", 3000);
  await typePinyin(t.page, "zhang", "长", { frame });
  await keys(t, "Enter");
  t.check(await holds("B8", />杨帆长</), "F2, then composed after what is there", cellXml(await sheetXml(file), "B8"));

  // ---------- the cells' menu ----------
  const point = await pointOf(frame, "8:1");
  await t.page.mouse.click(point.x, point.y, { button: "right" });
  t.check(await waitFor(t, () => frame.evaluate(() => Boolean(document.querySelector(".ge-menu, [role=menu]"))), 2000), "a right click: the cells' menu");
  const items = await frame.evaluate(() => [...document.querySelectorAll("[role=menuitem]")].map((node) => node.textContent));
  t.check(["剪切", "复制", "粘贴", "清除内容", "加粗", "斜体", "字色", "底色", "对齐", "数字格式"].every((words, at) => items[at]?.startsWith(words)) && items.length === 10, "剪切、复制、粘贴、清除内容、加粗、斜体、字色、底色、对齐、数字格式, nothing else", JSON.stringify(items));
  await shot(t, "12-menu");
  // (by the mouse itself: a press on the menu keeps what is selected)
  await (await frame.evaluateHandle(() => [...document.querySelectorAll("[role=menuitem]")].find((node) => node.textContent.includes("清除内容")))).asElement()?.click();
  t.check(await holds("B9", /^(<c r="B9"[^>]*\/>)?$/), "清除内容 empties it", cellXml(await sheetXml(file), "B9"));

  // ---------- a long sentence: the field grows over the cells beside it, then downward ----------
  await press(t, frame, "13:0");
  const long = "国庆假期客流比去年同期多了三成，建议把周末的排班多加两个人，收银台也再开一个，先试到月底看看效果再定";
  await t.page.keyboard.type(long);
  const grown = await frame.evaluate(() => { const box = document.querySelector(".sv-field")?.getBoundingClientRect(); const cell = document.querySelector('.sv-cell[data-at="8:0"]')?.getBoundingClientRect(); const pane = document.querySelector(".sv-scroll")?.getBoundingClientRect(); return { width: box?.width, cell: cell?.width, right: box?.right, pane: pane?.right, scrolls: (document.querySelector(".sv-field")?.scrollHeight ?? 0) - (document.querySelector(".sv-field")?.clientHeight ?? 0) }; });
  t.check(grown.width > grown.cell * 2 && grown.right <= grown.pane && grown.scrolls <= 1, "a long sentence shows whole as it is typed, inside the window", JSON.stringify(grown));
  await shot(t, "15-long");
  await keys(t, "Enter");
  t.check(await holds("A14", new RegExp(long)), "and is saved whole", cellXml(await sheetXml(file), "A14"));

  // ---------- a number wider than its column: never its first digits alone ----------
  await press(t, frame, "9:2");
  await t.page.keyboard.type("123456789012");
  await keys(t, "Enter");
  t.check(await holds("C10", /<v>123456789012<\/v>/), "a large number saved", cellXml(await sheetXml(file), "C10"));
  t.check(await waitFor(t, async () => /^#{4,}$/.test(await textAt(frame, "9:2")), 4000), "#### where it does not fit", await textAt(frame, "9:2"));
  await press(t, frame, "9:2");
  t.check(await waitFor(t, () => frame.evaluate(() => [...document.querySelectorAll(".sv-card")].some((node) => !node.hidden && node.textContent.includes("123456789012"))), 3000), "chosen: whole on its card", await frame.evaluate(() => document.querySelector(".sv-card")?.textContent ?? null));
  await shot(t, "17-hashed");
  await keys(t, "Control", "z");
  t.check(await shows("9:2", "1,480.00"), "taken back: a number that fits, whole", await textAt(frame, "9:2"));

  // ---------- 更多操作: the workbook as it was before today's first change ----------
  await t.page.evaluate(() => document.querySelector('.tb-right [aria-label="操作"]').click());
  const offered = await waitFor(t, () => t.page.evaluate(() => [...document.querySelectorAll(".menu .menu-item")].some((node) => node.textContent.includes("另存一份改之前的"))), 4000);
  t.check(offered, "另存一份改之前的… in 更多操作");
  await shot(t, "16-original");
  await t.page.evaluate(() => [...document.querySelectorAll(".menu .menu-item")].find((node) => node.textContent.includes("另存一份改之前的"))?.click());
  t.check(await waitFor(t, () => toastSays(t, "已在旁边另存一份"), 5000), "said, with its name", await toastText(t));
  const beside = (await fs.readdir(folder.root)).filter((name) => name.startsWith("门店") && name !== "门店.xlsx");
  t.check(beside.length === 1 && /<v>1200<\/v>/.test(cellXml(await sheetXml(path.join(folder.root, beside[0] ?? "门店.xlsx")), "C2")), "beside it, as it was", JSON.stringify(beside));

  // ---------- a protected form: its open cells alone ----------
  const form = path.join(folder.root, "报销单.xlsx");
  const formFrame = await openBook(t, waitFor, folder, "报销单.xlsx");
  t.check(Boolean(formFrame), "报销单.xlsx opened", JSON.stringify(openBook.seen));
  if (!formFrame) return;
  await press(t, formFrame, "2:0");
  await pause(500); // (the server has said of it: before that a field opens, and says the same under it)
  await t.page.keyboard.type("5");
  t.check((await waitFor(t, async () => (await saidOf(formFrame)).includes("受保护"), 3000)), "a locked cell typed into: said at the cell", await saidOf(formFrame));
  await shot(t, "13-locked-cell");
  t.check(!(await fieldOf(formFrame)) , "no field on it", JSON.stringify(await fieldOf(formFrame)));
  await press(t, formFrame, "2:1");
  await t.page.keyboard.type("450");
  await keys(t, "Enter");
  t.check(await waitFor(t, async () => /<v>450<\/v>/.test(cellXml(await sheetXml(form), "B3")) && /<v>900<\/v>/.test(cellXml(await sheetXml(form), "B4")), 8000), "an open cell written, its formula too", cellXml(await sheetXml(form), "B4"));

  // ---------- a workbook that cannot be edited: 只读, and why ----------
  const lockedFrame = await openBook(t, waitFor, folder, "预算.xlsx");
  t.check(Boolean(lockedFrame), "预算.xlsx opened", JSON.stringify(openBook.seen));
  if (!lockedFrame) return;
  t.check(await waitFor(t, async () => (await badgeOf(t)).includes("只读"), 5000), "只读 in the top bar", await badgeOf(t));
  await press(t, lockedFrame, "1:1");
  await t.page.keyboard.type("9");
  t.check(await waitFor(t, () => toastSays(t, "修改密码"), 3000), "a key typed: why it cannot be edited", await toastText(t));
  await shot(t, "14-readonly");
}

/** Workbook `file` with `change` made of its first sheet's text, as another program writes it. */
async function changedBytes(file, change, part = "xl/worksheets/sheet1.xml") {
  const parts = [];
  for (const [name, entry] of await entriesOf(await bytesOf(file))) parts.push({ name, data: name === part ? change(await entry.text()) : await entry.text() });
  return zipBuffer(parts);
}
export const cardsOf = (frame) => frame.evaluate(() => [...document.querySelectorAll(".dv-conflicts .ge-conflict")].map((node) => node.innerText));
export const cardPress = (frame, words) => frame.evaluate((words) => { const button = [...document.querySelectorAll(".dv-conflicts .ge-btn")].find((node) => node.textContent === words); button?.click(); return Boolean(button); }, words);
/** The words of the top bar's mark ("": none): the file held by another program, the server away. */
export const lineOf = (frame) => frame.page().evaluate(() => document.querySelector(".topbar .tb-mark-label")?.textContent ?? "");
/** The card under the mark, the pointer resting on it: its words, what can be done, the gray words under. */
export async function markSaid(t) {
  const place = await (await t.page.waitForSelector(".topbar .tb-mark", { timeout: 4000 })).boundingBox();
  await t.page.mouse.move(place.x + place.width / 2, place.y + place.height / 2);
  await t.page.waitForSelector("body > .bar-mark-card", { timeout: 4000 });
  return t.page.evaluate(() => document.querySelector("body > .bar-mark-card").innerText);
}
export const pasteWords = (frame, plain, html = "") => frame.evaluate((plain, html) => {
  const transfer = new DataTransfer();
  transfer.setData("text/plain", plain);
  if (html) transfer.setData("text/html", html);
  (document.activeElement ?? document.body).dispatchEvent(new ClipboardEvent("paste", { clipboardData: transfer, bubbles: true, cancelable: true }));
}, plain, html);
// A step's own checks said by `at` of the page: 门店.xlsx of a folder of its own, opened.
export async function started(t, helpers, name = "门店.xlsx", more = {}, opening = {}) {
  if (SHOTS) await t.page.setViewport({ width: 1536, height: 864, deviceScaleFactor: 1.25 });
  const folder = await makeFolder(t, helpers, more);
  const file = path.join(folder.root, name);
  const frame = await openBook(t, helpers.waitFor, folder, name, opening);
  t.check(Boolean(frame), `${name} opened`, JSON.stringify(openBook.seen));
  if (!frame) return null;
  return {
    folder, file, frame,
    holds: (ref, wanted, at = 1) => helpers.waitFor(t, async () => wanted.test(cellXml(await sheetXml(file, at).catch(() => ""), ref)), 8000),
    shows: (at, wanted, ms = 6000) => helpers.waitFor(t, async () => (await textAt(frame, at)) === wanted, ms),
    inFile: async (ref, at = 1) => cellXml(await sheetXml(file, at), ref),
  };
}

export async function folderSheetPaste(t, helpers) {
  const { waitFor } = helpers;
  const at = await started(t, helpers);
  if (!at) return;
  const { frame, file, holds, shows, inFile } = at;
  // ---------- from another program ----------
  await press(t, frame, "13:0");
  await pasteWords(frame, "西安一店\t何平\t1700\t12.5%\r\n西安二店\t\"高兰\n（兼）\"\t1,750\t13%\r\n");
  t.check((await holds("A14", />西安一店</)) && (await holds("C15", /<v>1750<\/v>/)) && (await holds("B15", /高兰\n（兼）/)) && (await holds("D14", /<v>0\.125<\/v>/)), "a block pasted: numbers, a percent, a cell of two lines", `${await inFile("C15")} ${await inFile("B15")} ${await inFile("D14")}`);
  t.check((await selOf(frame)) === "14:3:13:0", "what was pasted is selected, the keys at its first cell", await selOf(frame));
  await shot(t, "20-pasted");
  await keys(t, "Control", "z");
  t.check(await waitFor(t, async () => (await inFile("A14")) === "" && (await inFile("C15")) === "", 8000), "Ctrl+Z: one step, all of it gone", await inFile("A14"));

  // ---------- inside the workbook: the whole values, not the rounded ones shown ----------
  await press(t, frame, "1:3");
  await press(t, frame, "2:4", { shift: true });
  const copied = await clip(frame);
  t.check(copied.plain.split(/\r?\n/)[0] === "12%\t2026/12/1", "the copy: as the cells show", JSON.stringify(copied.plain));
  await press(t, frame, "13:3");
  await pasteWords(frame, copied.plain, copied.html);
  t.check((await holds("D14", /<v>0\.115<\/v>/)) && (await holds("D15", /<v>0\.125<\/v>/)) && (await holds("E14", /<v>46357<\/v>/)), "pasted here: the values the file keeps", `${await inFile("D14")} ${await inFile("E14")}`);
  t.check((await shows("13:3", "11.50%")) || (await textAt(frame, "13:3")) === "12%", "in a cell with no format of its own the words bring theirs", await textAt(frame, "13:3"));
  await press(t, frame, "1:5");
  const formula = await clip(frame);
  await press(t, frame, "13:5");
  await pasteWords(frame, formula.plain, formula.html);
  t.check(await holds("F14", /<f>C14\*2<\/f><v>0<\/v>/), "a formula's cell pasted: the formula, of its new row", await inFile("F14"));
  // One value over a selection of several: all of them.
  await press(t, frame, "1:0");
  const one = await clip(frame);
  await press(t, frame, "15:0");
  await press(t, frame, "16:1", { shift: true });
  await pasteWords(frame, one.plain, one.html);
  t.check((await holds("A16", />华东一店</)) && (await holds("B17", />华东一店</)), "one cell over four: each of them");

  // ---------- cut: put there, and gone here ----------
  await press(t, frame, "2:0");
  await press(t, frame, "2:1", { shift: true });
  const cut = await clip(frame, "cut");
  t.check(cut.plain === "华东二店\t李强", "Ctrl+X: the cells on the clipboard", JSON.stringify(cut.plain));
  t.check(await waitFor(t, async () => /^<c r="A3"[^>]*\/>$|^$/.test(await inFile("A3")), 8000), "and emptied here", await inFile("A3"));
  await press(t, frame, "18:0");
  await pasteWords(frame, cut.plain, cut.html);
  t.check(await holds("B19", />李强</), "pasted there", await inFile("B19"));

  // ---------- the menu's own 复制 and 粘贴 (the system's clipboard) ----------
  const menuAt = async (cell, words) => {
    const point = await pointOf(frame, cell);
    await t.page.mouse.click(point.x, point.y, { button: "right" });
    await waitFor(t, () => frame.evaluate(() => Boolean(document.querySelector("[role=menuitem]"))), 2000);
    await frame.evaluate((words) => [...document.querySelectorAll("[role=menuitem]")].find((node) => node.textContent.startsWith(words))?.click(), words);
  };
  await t.page.browserContext().overridePermissions(new URL(t.home()).origin, ["clipboard-read", "clipboard-write", "clipboard-sanitized-write"]);
  await menuAt("7:1", "复制");
  await pause(300);
  await menuAt("22:1", "粘贴");
  t.check(await holds("B23", />杨帆</), "复制, then 粘贴 from the menu", `${await inFile("B23")} ${await toastText(t)}`);

  // ---------- filled down and right ----------
  await press(t, frame, "3:1");
  await press(t, frame, "5:1", { shift: true });
  await keys(t, "Control", "d");
  t.check((await holds("B5", />王芳</)) && (await holds("B6", />王芳</)), "Ctrl+D: the first row's down", await inFile("B6"));
  await press(t, frame, "20:0");
  await t.page.keyboard.type("0.5");
  await keys(t, "Enter");
  await press(t, frame, "20:0");
  await press(t, frame, "20:3", { shift: true });
  await keys(t, "Control", "r");
  t.check(await holds("D21", /<v>0\.5<\/v>/), "Ctrl+R: the first column's to the right", await inFile("D21"));
  const before = await hashOf(file);

  // ---------- all of it or none ----------
  await press(t, frame, "0:7");
  await pasteWords(frame, Array.from({ length: 101 }, () => Array.from({ length: 100 }, () => "1").join("\t")).join("\n"));
  t.check(await waitFor(t, async () => (await saidOf(frame)).includes("10,000"), 5000), "more than 10,000 cells: none, said", await saidOf(frame));
  await press(t, frame, "0:7");
  await pasteWords(frame, `1\t${"长".repeat(32_768)}\n2\t3`);
  t.check(await waitFor(t, async () => (await saidOf(frame)).includes("没有粘贴。I1"), 5000), "one of them too long: none written, which cell and why said", await saidOf(frame));
  await shot(t, "21-paste-refused");
  t.check((await hashOf(file)) === before && (await waitFor(t, async () => !(await textAt(frame, "1:7")), 3000)), "the file as it was, the cells too", await textAt(frame, "1:7"));
}

export async function folderSheetConflict(t, helpers) {
  const { waitFor } = helpers;
  const at = await started(t, helpers);
  if (!at) return;
  const { frame, file, holds, shows, inFile } = at;
  // 门店.xlsx as another program leaves it: `change` of its month sheet's text.
  const rewritten = async (change, part) => fs.writeFile(file, await changedBytes(file, change, part));
  // ---------- another row's edit: both kept ----------
  await press(t, frame, "1:1");
  await t.page.keyboard.type("张敏敏");
  await rewritten((xml) => xml.replace(">王芳<", ">王芳芳<"));
  t.check(await shows("3:1", "王芳芳", 10000), "the other program's change shown while a cell is open", await textAt(frame, "3:1"));
  t.check((await fieldOf(frame))?.value === "张敏敏", "what is being typed stands", JSON.stringify(await fieldOf(frame)));
  await keys(t, "Enter");
  t.check((await holds("B2", />张敏敏</)) && /王芳芳/.test(await inFile("B4")), "another row's: both in the file", `${await inFile("B2")} ${await inFile("B4")}`);
  t.check((await cardsOf(frame)).length === 0, "no card", JSON.stringify(await cardsOf(frame)));

  // ---------- the same row: a card, the reader's words and the file's ----------
  await press(t, frame, "4:2");
  await t.page.keyboard.type("9999");
  await rewritten((xml) => xml.replace(/<c r="C5" s="4"><v>1305<\/v><\/c>/, '<c r="C5" s="4"><v>1310</v></c>'));
  t.check(await waitFor(t, async () => (await frame.evaluate(() => document.querySelector(".sv")?.dataset.version ?? "")) !== null && /1310/.test(await inFile("C5")), 3000), "row 5 written by another program");
  await pause(1500);
  await keys(t, "Enter");
  t.check(await waitFor(t, async () => (await cardsOf(frame)).length === 1, 8000), "the same row's: a card", JSON.stringify(await cardsOf(frame)));
  const [card] = await cardsOf(frame);
  t.check(/C5/.test(card ?? "") && /9999/.test(card ?? "") && /1310|1,310/.test(card ?? ""), "the cell, the reader's words, the file's", card);
  t.check(/<v>1310<\/v>/.test(await inFile("C5")), "the other program's words not written over", await inFile("C5"));
  await shot(t, "30-conflict");
  t.check(await waitFor(t, async () => /1 处/.test(await badgeOf(t)), 3000), "the top bar says one waits", await badgeOf(t));
  t.check(await cardPress(frame, "保留我的"), "保留我的 there");
  t.check((await holds("C5", /<v>9999<\/v>/)) && (await cardsOf(frame)).length === 0, "保留我的: the reader's", await inFile("C5"));
  await press(t, frame, "5:2");
  await t.page.keyboard.type("8888");
  await rewritten((xml) => xml.replace(/<c r="C6" s="4"><v>1340<\/v><\/c>/, '<c r="C6" s="4"><v>1345</v></c>'));
  await pause(2000);
  await keys(t, "Enter");
  await waitFor(t, async () => (await cardsOf(frame)).length === 1, 8000);
  t.check(await cardPress(frame, "用文件里的"), "用文件里的 there", JSON.stringify(await cardsOf(frame)));
  t.check((await shows("5:2", "1,345.00")) && /<v>1345<\/v>/.test(await inFile("C6")), "用文件里的: the file's, shown", `${await textAt(frame, "5:2")} ${await inFile("C6")}`);

  // ---------- a row put in above: never written into what stands there now ----------
  await press(t, frame, "7:1");
  await t.page.keyboard.type("不该写到别人那行");
  await rewritten((xml) => xml.replace(/<row r="(\d+)"([^>]*)>([\s\S]*?)<\/row>/g, (all, r, more, inside) => (Number(r) < 3 ? all : `<row r="${Number(r) + 1}"${more}>${inside.replace(/ r="([A-Z]+)\d+"/g, (_, letters) => ` r="${letters}${Number(r) + 1}"`)}</row>`)));
  await pause(2000);
  await keys(t, "Enter");
  t.check(await waitFor(t, async () => (await cardsOf(frame)).length === 1, 8000), "a row put in above: a card", JSON.stringify(await cardsOf(frame)));
  t.check(!/不该写到/.test(await sheetXml(file)), "nothing written into the row that stands there now");
  await cardPress(frame, "用文件里的");

  // ---------- a column put in before one that is empty in this row ----------
  await press(t, frame, "0:6");
  await t.page.keyboard.type("备注");
  await keys(t, "Enter");
  t.check(await holds("G1", />备注</), "a heading after the last", await inFile("G1"));
  await pause(800);
  await press(t, frame, "9:6");
  await t.page.keyboard.type("已付");
  await rewritten((xml) => xml.replace(/<c r="G1"([^>]*)>(.*?)<\/c>/s, (_, more, inside) => `<c r="G1"${more}>${inside.replace("备注", "复核人")}</c><c r="H1"${more}>${inside}</c>`));
  t.check(await shows("0:7", "备注"), "the column put in shown", await textAt(frame, "0:7"));
  await keys(t, "Enter");
  t.check(await waitFor(t, async () => (await cardsOf(frame)).length === 1, 8000), "a column put in: a card", JSON.stringify(await cardsOf(frame)));
  t.check(/那一列/.test((await cardsOf(frame))[0] ?? "") && /H10/.test((await cardsOf(frame))[0] ?? ""), "it says where the column is now", JSON.stringify(await cardsOf(frame)));
  t.check(!/已付/.test(await sheetXml(file)), "nothing written under the new heading", await inFile("G10"));
  await shot(t, "31-column");
  t.check(await cardPress(frame, "保留我的"), "保留我的 there");
  t.check((await holds("H10", />已付</)) && !(await inFile("G10")) && (await cardsOf(frame)).length === 0, "保留我的: in the column it was typed for", `${await inFile("G10")} ${await inFile("H10")}`);

  // ---------- the two sheets given each other's names, as Excel does it: their numbers stay ----------
  const swapped = () => rewritten((xml) => xml.replace(/name="(一月|汇总)"/g, (_, name) => `name="${name === "一月" ? "汇总" : "一月"}"`), "xl/workbook.xml");
  const heading = async (wanted) => waitFor(t, async () => (await textAt(frame, "0:0")) === wanted, 10000);
  await pause(800);
  await press(t, frame, "5:6");
  await t.page.keyboard.type("在原来那张");
  await swapped();
  t.check(await heading("一月合计"), "the sheet of that name now shown", await textAt(frame, "0:0"));
  await keys(t, "Enter");
  t.check(await holds("G6", />在原来那张</), "into the sheet it was typed in", `${await inFile("G6")} ${JSON.stringify(await cardsOf(frame))}`);
  t.check(!/在原来那张/.test(await sheetXml(file, 2)) && (await cardsOf(frame)).length === 0, "not into the other, and no card", JSON.stringify(await cardsOf(frame)));
  await pause(800);
  await swapped();
  t.check(await heading("门店"), "their names given back", await textAt(frame, "0:0"));

  // ---------- another document opened while a cell is open ----------
  await press(t, frame, "8:1");
  await t.page.keyboard.type("半截的字");
  await t.page.evaluate((selector) => document.querySelector(selector)?.click(), docRow(at.folder, "报销单.xlsx"));
  t.check(await holds("B9", />半截的字</), "another document opened while typing: what was typed is saved", await inFile("B9"));
}

const handsBook = () => {
  const styles = STYLES.replace('<cellXfs count="11">', '<cellXfs count="12">').replace("</cellXfs>", '<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf></cellXfs>');
  const long = "这一格的话很长，格子里放不下，要点开才看得全，后面还有许多字，一直写到看不见的地方";
  const report = ws([
    row(1, [inl("A1", "季度报表", 5)]),
    row(2, ["门店", "备注", "数", "占比", "算不出", "长"].map((word, at) => inl(`${LETTERS[at]}2`, word, 5))),
    ...[["东店", 0.5, "0.1"], ["南店", 1, "0.2"], ["西店", 2, "0.3"], ["北店", 1234567.891, "0.4"]].map(([name, value, share], at) => row(at + 3, [inl(`A${at + 3}`, name, at ? undefined : 11), inl(`B${at + 3}`, at === 1 ? long : "短", at ? undefined : 10), num(`C${at + 3}`, value, 4), num(`D${at + 3}`, share, 2), fx(`E${at + 3}`, `OFFSET(C${at + 3},0,0)*2`, value * 2)])),
    row(8, [inl("A8", "跨两行"), '<c r="E8"><f t="array" ref="E8">SUM(C3:C6*2)</f></c>']), // (an array's, with no result)
  ].join(""), { head: '<cols><col min="2" max="2" width="14" customWidth="1"/><col min="3" max="3" width="15" customWidth="1"/></cols>', tail: '<mergeCells count="2"><mergeCell ref="A1:F1"/><mergeCell ref="A8:B9"/></mergeCells>' });
  const list = ws([row(1, [inl("A1", "品名"), inl("B1", "数"), inl("C1", "两倍")]), ...[1, 2, 3].map((at) => row(at + 1, [inl(`A${at + 1}`, `品${at}`), num(`B${at + 1}`, at), `<c r="C${at + 1}"><f t="shared"${at === 1 ? ' ref="C2:C4"' : ""} si="0">${at === 1 ? "B2*2" : ""}</f><v>${at * 2}</v></c>`]))].join(""));
  const many = ws(Array.from({ length: 5000 }, (_, at) => row(at + 1, [inl(`A${at + 1}`, `第${at + 1}行`), num(`B${at + 1}`, at + 1)])).join(""));
  return zipBuffer(book({ sheets: [{ name: "报表", xml: report }, { name: "清单", xml: list }, { name: "长", xml: many }], styles }));
};
// A column's letter or a row's number (`p`, `d`: places as shown) pressed.
async function pressHead(t, frame, { p = null, d = null }) {
  const box = await (await frame.frameElement()).boundingBox();
  const rect = await frame.evaluate((p, d) => {
    const { left, top, width, height } = document.querySelector(p === null ? `.sv-rownum[data-d="${d}"]` : `.sv-col[data-p="${p}"]`).getBoundingClientRect();
    return { x: left + Math.min(width / 2, 12), y: top + height / 2 };
  }, p, d);
  await t.page.mouse.click(box.x + rect.x, box.y + rect.y);
}
const footOf = (frame) => frame.evaluate(() => document.querySelector(".sv-foot")?.innerText.replace(/\s+/g, " ") ?? "");

export async function folderSheetHands(t, helpers) {
  const { waitFor } = helpers;
  if (SHOTS) await t.page.setViewport({ width: 1536, height: 864, deviceScaleFactor: 1.25 });
  const folder = await makeFolder(t, helpers);
  const file = path.join(folder.root, "手感.xlsx");
  await fs.writeFile(file, handsBook());
  t.check(await waitFor(t, () => t.page.evaluate((selector) => Boolean(document.querySelector(selector)), docRow(folder, "手感.xlsx")), 10000), "listed");
  const frame = await openBook(t, waitFor, folder, "手感.xlsx");
  t.check(Boolean(frame), "手感.xlsx opened", JSON.stringify(openBook.seen));
  if (!frame) return;
  const inFile = async (ref, at = 1) => cellXml(await sheetXml(file, at), ref);
  const holds = (ref, wanted, at = 1) => waitFor(t, async () => wanted.test(await inFile(ref, at).catch(() => "?")), 8000);
  const toSheet = async (name) => {
    await frame.evaluate((name) => [...document.querySelectorAll(".sv-tab")].find((node) => node.title === name)?.click(), name);
    return waitFor(t, () => frame.evaluate((name) => document.querySelector(".sv-tab[aria-selected=true]")?.title === name && document.querySelector(".sv")?.dataset.done === "1", name), 8000);
  };

  // ---------- nothing chosen yet ----------
  await frame.evaluate(() => document.querySelector(".sv").focus());
  await t.page.keyboard.type("a");
  await pause(300);
  t.check(!(await toastText(t)).includes("只能看"), "a key typed with no cell chosen: never said to be read only", await toastText(t));

  // ---------- a letter under a title merged across the table ----------
  await pressHead(t, frame, { p: 2 });
  await pause(150);
  t.check(await frame.evaluate(() => { const lit = [...document.querySelectorAll(".sv-col.on")].map((node) => node.textContent); return lit.join() === "C"; }), "C pressed: that letter alone lit");
  await shot(t, "50-column", { schemes: ["light"] });
  await t.page.keyboard.type("7");
  t.check(await waitFor(t, async () => (await fieldOf(frame))?.value === "7", 3000), "typed: a cell opens", JSON.stringify(await fieldOf(frame)));
  t.check((await selOf(frame)).endsWith(":1:2"), "in the column's first cell of its own", await selOf(frame));
  await keys(t, "Escape");
  await pressHead(t, frame, { p: 2 });
  await keys(t, "Delete");
  t.check((await holds("C3", /^(<c r="C3" s="4"\/>)?$/)) && (await holds("C6", /^(<c r="C6" s="4"\/>)?$/)), "Delete: the column emptied", `${await inFile("C3")} ${await inFile("C6")}`);
  t.check(/季度报表/.test(await inFile("A1")) && /东店/.test(await inFile("A3")) && /<v>0\.1<\/v>/.test(await inFile("D3")), "the title and the other columns as they were", `${await inFile("A1")} ${await inFile("D3")}`);
  await keys(t, "Control", "z");
  t.check(await holds("C6", /1234567\.891/), "Ctrl+Z: back", await inFile("C6"));
  await pressHead(t, frame, { d: 5 });
  await t.page.keyboard.type("北二店");
  await keys(t, "Enter");
  t.check(await holds("A6", />北二店</), "a row's number, then typed: its first cell", await inFile("A6"));

  // ---------- Esc on the menu of the cells ----------
  await press(t, frame, "3:0");
  const point = await pointOf(frame, "3:0");
  await t.page.mouse.click(point.x, point.y, { button: "right" });
  t.check(await waitFor(t, () => frame.evaluate(() => Boolean(document.querySelector("[role=menuitem]"))), 2000), "a right press: the menu");
  await keys(t, "Escape");
  await pause(200);
  t.check(!(await frame.evaluate(() => Boolean(document.querySelector("[role=menuitem]")))) && (await selOf(frame)) === "3:0:3:0", "Esc: the menu gone, the cell chosen still", await selOf(frame));
  await keys(t, "Escape");
  await t.page.keyboard.type("南二店");
  await keys(t, "Enter");
  t.check((await holds("A4", />南二店</)) && !(await toastText(t)).includes("只能看"), "and typing goes into it", `${await inFile("A4")} ${await toastText(t)}`);

  // ---------- a cell opened as it stands: bold, in the middle, wrapped; its card not over it ----------
  await press(t, frame, "2:0");
  await keys(t, "F2");
  const look = await frame.evaluate(() => { const style = getComputedStyle(document.querySelector(".sv-field")); return [Number(style.fontWeight) >= 600, style.textAlign, style.whiteSpace.includes("wrap")].join(); });
  t.check(look === "true,center,true", "a bold cell in the middle opens bold and in the middle", look);
  await shot(t, "51-look", { schemes: ["light"] });
  await keys(t, "Escape");
  const cut = await pointOf(frame, "3:1");
  const cardShown = () => frame.evaluate(() => [...document.querySelectorAll(".sv-card")].some((node) => !node.hidden && node.offsetWidth > 0));
  await press(t, frame, "2:2");
  await t.page.mouse.click(cut.x, cut.y, { count: 2 });
  t.check(await waitFor(t, async () => (await fieldOf(frame))?.value.startsWith("这一格的话很长"), 3000), "a long cell opened by a double click");
  await pause(700);
  t.check(!(await cardShown()), "its card not under the open field");
  await shot(t, "52-long-open", { schemes: ["light"] });
  await keys(t, "Escape");
  await pause(500);
  t.check(!(await cardShown()), "nor after Esc");
  await press(t, frame, "2:2");
  await pause(200);
  await press(t, frame, "3:1");
  t.check(await waitFor(t, cardShown, 3000), "pressed again: the card, as before");
  await keys(t, "Escape");

  // ---------- the find closed as a cell is typed into already ----------
  await keys(t, "Control", "f");
  t.check(await waitFor(t, () => t.page.evaluate(() => document.activeElement?.matches(".topbar .tb-find input") ?? false), 3000), "Ctrl+F: the top bar's field");
  await t.page.keyboard.type("三");
  await press(t, frame, "2:0");
  await t.page.keyboard.type("1");
  await t.page.evaluate(() => document.querySelector(".topbar .tb-find-close").click());
  t.check(await waitFor(t, () => t.page.evaluate(() => !document.querySelector(".topbar .tb-find")), 3000), "closed, the word of it after the first digit");
  await t.page.keyboard.type("50");
  t.check((await fieldOf(frame))?.value === "150", "the open cell keeps the keys", JSON.stringify(await fieldOf(frame)));
  await keys(t, "Escape");

  // ---------- copies inside the workbook ----------
  const copyTo = async (from, to, at) => {
    await press(t, frame, from);
    await press(t, frame, to, { shift: true });
    const { plain, html } = await clip(frame);
    await pause(300);
    await press(t, frame, at);
    await pasteWords(frame, plain, html);
  };
  await copyTo("2:2", "4:2", "2:3");
  t.check((await holds("D4", /<v>1<\/v>/)) && (await holds("D3", /<v>0\.5<\/v>/)) && (await holds("D5", /<v>2<\/v>/)), "numbers onto percent cells: the numbers, no hundredths", `${await inFile("D3")} ${await inFile("D4")} ${await inFile("D5")}`);
  t.check(await waitFor(t, async () => (await textAt(frame, "3:3")) === "1.00", 4000), "and shown as where they were copied, as in Excel", await textAt(frame, "3:3"));
  await press(t, frame, "2:3");
  await press(t, frame, "4:3", { shift: true });
  await press(t, frame, "2:2");
  await t.page.keyboard.type("0.7");
  await keys(t, "Enter");
  t.check((await holds("C3", /<v>0\.7<\/v>/)) && (await holds("E3", /<\/f><\/c>$/)), "a formula Gallery does not work out: no result in the file", await inFile("E3"));
  await pause(500);
  const before = await hashOf(file);
  await copyTo("5:2", "7:4", "12:2");
  t.check(await waitFor(t, async () => (await toastText(t)).includes("E8") || (await saidOf(frame)).includes("E8"), 4000), "a block with an array's formula that has no result: which, said", `${await saidOf(frame)} | ${await toastText(t)}`);
  await pause(500);
  t.check((await hashOf(file)) === before && !(await textAt(frame, "12:2")), "and nothing pasted, no rounded numbers", await textAt(frame, "12:2"));
  await shot(t, "53-copy-refused", { schemes: ["light"] });
  await press(t, frame, "6:1");
  await pasteWords(frame, "一\r\n二\r\n三\r\n");
  t.check(await waitFor(t, async () => (await saidOf(frame)).includes("A8:B9"), 4000), "a block onto part of a merged cell: refused, which said", await saidOf(frame));
  t.check(/跨两行/.test(await inFile("A8")) && (await hashOf(file)) === before, "the merged cell as it was", await inFile("A8"));
  await copyTo("2:2", "5:4", "12:2");
  t.check((await holds("C16", /<v>1234567\.891<\/v>/)) && (await holds("E13", /<f>OFFSET\(C13,0,0\)\*2<\/f><\/c>$/)) && (await holds("E16", /<f>OFFSET\(C16,0,0\)\*2<\/f>/)), "with formulas of its own that have none: they go along, the numbers whole", `${await inFile("C16")} ${await inFile("E13")} ${await inFile("E16")}`);

  // ---------- a sheet emptied, and brought back ----------
  await toSheet("清单");
  const foot = await footOf(frame);
  await press(t, frame, "0:0");
  await keys(t, "Control", "a");
  await keys(t, "Delete");
  t.check(await waitFor(t, async () => !/<v>/.test(await sheetXml(file, 2)), 8000), "Ctrl+A, Delete: the sheet emptied");
  await pause(1200);
  await keys(t, "Control", "z");
  t.check(await waitFor(t, async () => /<v>6<\/v>/.test(await sheetXml(file, 2)), 8000), "Ctrl+Z: back in the file");
  t.check(await waitFor(t, async () => (await textAt(frame, "3:2")) === "6" && !(await frame.evaluate(() => { const node = document.querySelector(".sv-empty"); return node && !node.hidden && node.offsetWidth ? node.textContent : ""; })), 6000), "shown, no 这个工作表是空的 over it", await textAt(frame, "3:2"));
  t.check(await waitFor(t, async () => (await footOf(frame)) === foot, 5000), "the foot's size as it was", `${foot} | ${await footOf(frame)}`);
  await shot(t, "54-back", { schemes: ["light"] });

  // ---------- a long sheet: a letter pressed far down it ----------
  await toSheet("长");
  await frame.evaluate(() => { document.querySelector(".sv-scroll").scrollTop = 60000; });
  await pause(1200);
  await pressHead(t, frame, { p: 1 });
  await t.page.keyboard.type("77", { delay: 30 });
  await keys(t, "Enter");
  t.check(await holds("B1", /<v>77<\/v>/, 3), "typed: the column's first cell", await inFile("B1", 3));
  await pressHead(t, frame, { p: 0 });
  await frame.evaluate(() => { document.querySelector(".sv-scroll").scrollTop = 90000; });
  await pause(1000);
  const number = await frame.evaluate(() => { const at = [...document.querySelectorAll(".sv-rownum")].find((node) => node.getBoundingClientRect().top > 200); return Number(at?.dataset.d ?? -1); });
  await pressHead(t, frame, { d: number });
  await t.page.keyboard.type("行头");
  await keys(t, "Enter");
  t.check(await holds(`A${number + 1}`, />行头</, 3), "a number far down: its row's first", `${number} ${await inFile(`A${number + 1}`, 3)}`);
  await keys(t, "Control", "Home");
  t.check(await waitFor(t, () => frame.evaluate(() => document.querySelector(".sv-scroll").scrollTop === 0), 3000), "Ctrl+Home: the sheet's start in view");
}

// What the top bar says of saving while the mark stands beside it: every word of it seen from `watchBadge` on.
const watchBadge = (t) => t.page.evaluate(() => {
  window.__beside?.watch.disconnect();
  const words = new Set();
  const look = () => {
    const badge = document.querySelector(".topbar .session-badge")?.textContent;
    if (badge && document.querySelector(".topbar .tb-mark-label")) words.add(badge);
  };
  const watch = new MutationObserver(look);
  watch.observe(document.body, { subtree: true, childList: true, characterData: true });
  window.__beside = { words, watch };
});
const wordsBeside = (t) => t.page.evaluate(() => [...window.__beside.words]);

// Another program holding `file` (Windows: read by others, written by none, as Excel holds a workbook), and saving the bytes of file
// `saves` in it as it closes: { locked, free() }.
export async function holding(file, saves = null) {
  const quoted = (each) => `'${each.replace(/'/g, "''")}'`;
  const saving = saves ? `$b = [IO.File]::ReadAllBytes(${quoted(saves)}); $f.SetLength(0); $f.Write($b, 0, $b.Length); ` : "";
  const holder = spawn("powershell.exe", ["-NoProfile", "-Command", `$f = [IO.File]::Open(${quoted(file)}, 'Open', 'ReadWrite', 'Read'); Write-Output locked; [void][Console]::In.ReadLine(); ${saving}$f.Close()`], { stdio: ["pipe", "pipe", "ignore"] });
  const over = new Promise((resolve) => holder.on("exit", resolve));
  const locked = await new Promise((resolve) => {
    holder.stdout.on("data", (chunk) => String(chunk).includes("locked") && resolve(true));
    holder.on("exit", () => resolve(false));
    setTimeout(() => resolve(false), 15000);
  });
  return { locked, async free() { holder.stdin.end("\n"); await over; } };
}

export async function folderSheetHeld(t, helpers) {
  const { waitFor } = helpers;
  const at = await started(t, helpers);
  if (!at) return;
  const { frame, file, holds, shows, inFile } = at;
  if (process.platform !== "win32") return; // (Windows alone tells: elsewhere the lock file beside it, tests/unit/sheet-write.mjs)
  const other = path.join(t.root, "excel-saved.xlsx");
  await fs.writeFile(other, await changedBytes(file, (xml) => xml.replace(">王芳<", ">王芳芳<")));
  const first = await holding(file, other);
  t.check(first.locked, "another program has 门店.xlsx open");
  const topOf = () => frame.evaluate(() => document.querySelector('.sv-cell[data-at="0:0"]').getBoundingClientRect().top);
  const stands = await topOf();
  await press(t, frame, "1:2");
  await watchBadge(t);
  await t.page.keyboard.type("1500");
  await keys(t, "Enter");
  t.check(await waitFor(t, async () => (await lineOf(frame)) === "Excel 正开着", 6000), "a mark in the top bar", await lineOf(frame));
  t.check((await wordsBeside(t)).join() === "待保存", "from its first moment on 待保存 beside it, never 已保存", JSON.stringify(await wordsBeside(t)));
  const said = await markSaid(t);
  t.check(said.includes("Excel 正开着这个文件，关掉以后会自动存进去") && !said.includes("仍然写进去"), "the pointer on it: it is saved once that closes it", said);
  await shot(t, "40-held-said");
  t.check((await topOf()) === stands, "the sheet stands where it stood", `${await topOf()} ${stands}`);
  t.check((await textAt(frame, "1:2")) === "1500", "the words stand in the cell", await textAt(frame, "1:2"));
  await t.page.keyboard.type("1600");
  await keys(t, "Enter");
  // Another cell of the first row: written after it, that row then as this page's own write left it.
  await press(t, frame, "1:1");
  await t.page.keyboard.type("张敏敏");
  await keys(t, "Enter");
  t.check(await waitFor(t, async () => (await badgeOf(t)).includes("待保存"), 6000), "the top bar: 待保存", await badgeOf(t));
  await shot(t, "40-held");
  t.check(/<v>1200<\/v>/.test(await inFile("C2")), "nothing in the file yet");
  await first.free();
  t.check((await holds("C2", /<v>1500<\/v>/)) && (await holds("C3", /<v>1600<\/v>/)) && (await holds("B2", />张敏敏</)), "saved by the other program and let go: all three written by themselves", `${await inFile("C2")} ${await inFile("C3")} ${await inFile("B2")}`);
  t.check(/王芳芳/.test(await inFile("B4")), "what the other program saved is there", await inFile("B4"));
  t.check((await cardsOf(frame)).length === 0, "no card: a page is not in conflict with itself", JSON.stringify(await cardsOf(frame)));
  t.check((await waitFor(t, async () => (await lineOf(frame)) === "", 4000)) && (await shows("1:2", "1,500.00")), "the mark gone", await lineOf(frame));
  t.check(await waitFor(t, async () => (await badgeOf(t)).includes("已保存"), 4000), "已保存", await badgeOf(t));

  // ---------- another document opened while it is held: kept in this browser, written as the workbook opens next ----------
  const second = await holding(file);
  t.check(second.locked, "open there again");
  await press(t, frame, "3:2");
  await t.page.keyboard.type("1700");
  await keys(t, "Enter");
  await waitFor(t, async () => (await lineOf(frame)) !== "", 6000);
  await t.page.evaluate((selector) => document.querySelector(selector)?.click(), docRow(at.folder, "报销单.xlsx"));
  await pause(2500);
  t.check(!(await toastText(t)).includes("没写进文件"), "nothing said to be lost", await toastText(t));
  await watchBadge(t);
  const again = await openBook(t, waitFor, at.folder, "门店.xlsx");
  t.check(await waitFor(t, async () => (await textAt(again, "3:2")) === "1700" && (await lineOf(again)) !== "", 8000), "back: the change stands, waiting", `${await textAt(again, "3:2")} ${await lineOf(again)}`);
  t.check((await wordsBeside(t)).join() === "待保存", "待保存 beside the mark there too", JSON.stringify(await wordsBeside(t)));
  await second.free();
  t.check(await holds("C4", /<v>1700<\/v>/), "written once it is let go", await inFile("C4"));
  const keptIn = (page) => page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith("gallery-sheet-edits:")).length);
  t.check(await waitFor(t, async () => (await keptIn(again)) === 0, 3000), "nothing kept in the browser after");

  // ---------- the window loaded again while it is held: the same ----------
  const third = await holding(file);
  t.check(third.locked, "open there once more");
  await press(t, again, "4:2");
  await t.page.keyboard.type("1800");
  await keys(t, "Enter");
  t.check(await waitFor(t, async () => (await lineOf(again)) !== "" && (await keptIn(again)) === 1, 6000), "kept in this browser from the moment it waits", `${await lineOf(again)} ${await keptIn(again)}`);
  await t.page.reload({ waitUntil: "load" });
  const back = await openBook(t, waitFor, at.folder, "门店.xlsx");
  t.check(await waitFor(t, async () => (await textAt(back, "4:2")) === "1800" && (await lineOf(back)) !== "", 8000), "loaded again: the change stands, waiting", `${await textAt(back, "4:2")} ${await lineOf(back)}`);
  await third.free();
  t.check(await holds("C5", /<v>1800<\/v>/), "written once it is let go", await inFile("C5"));
  t.check(await waitFor(t, async () => (await badgeOf(t)).includes("已保存"), 4000), "已保存", await badgeOf(t));

  // ---------- the server away: typed on, kept in this browser, written once it is back ----------
  const away = {};
  await t.restart({
    between: async () => {
      await press(t, back, "5:2");
      await t.page.keyboard.type("1900");
      await keys(t, "Enter");
      await t.page.keyboard.type("1950");
      await keys(t, "Enter");
      away.badge = await waitFor(t, async () => (await badgeOf(t)).includes("离线"), 8000);
      away.mark = await lineOf(back);
      away.words = `${await lineOf(back)} ${await badgeOf(t)}`;
      away.cells = [await textAt(back, "5:2"), await textAt(back, "6:2")];
      away.kept = await keptIn(back);
      await shot(t, "42-offline");
    },
  });
  t.check(away.badge && away.mark === "", "the server away: 离线 in the top bar, and no mark that says it again", away.words);
  t.check(away.cells.join() === "1900,1950" && away.kept === 1, "typed on all the same, kept in this browser", JSON.stringify(away));
  t.check((await holds("C6", /<v>1900<\/v>/)) && (await holds("C7", /<v>1950<\/v>/)), "the server back: written by themselves", `${await inFile("C6")} ${await inFile("C7")}`);
  // (The development service's page loads again as its server comes back, sooner or later: its frame then another one.)
  let after = null;
  const quiet = async () => {
    try {
      after ??= await openBook(t, waitFor, at.folder, "门店.xlsx");
      return (await lineOf(after)) === "" && (await badgeOf(t)).includes("已保存") && (await keptIn(after)) === 0;
    } catch (error) {
      if (!/detached|destroyed|closed/i.test(error.message)) throw error;
      after = null;
      return false;
    }
  };
  t.check(await waitFor(t, quiet, 10000), "已保存, no mark, nothing kept", await badgeOf(t));
}

// A row put into sheet text `xml` above its row `from` (as another program writes it): the rows from there on one lower.
const rowPutIn = (xml, from, words = "") => xml.replace(/<row r="(\d+)"([^>]*)>([\s\S]*?)<\/row>/g, (all, r, more, inside) => {
  if (Number(r) < from) return all;
  const lower = `<row r="${Number(r) + 1}"${more}>${inside.replace(/ r="([A-Z]+)\d+"/g, (_, letters) => ` r="${letters}${Number(r) + 1}"`)}</row>`;
  return Number(r) === from ? `${words}${lower}` : lower;
});

export async function folderSheetLeft(t, helpers) {
  const { waitFor } = helpers;
  const at = await started(t, helpers);
  if (!at) return;
  const { frame, file, holds, inFile } = at;
  const rewritten = async (change) => fs.writeFile(file, await changedBytes(file, change));
  const other = () => t.page.evaluate((selector) => document.querySelector(selector)?.click(), docRow(at.folder, "报销单.xlsx"));
  const kept = () => t.page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith("gallery-sheet-edits:")).length);

  // ---------- a conflict that asks still as another document is opened ----------
  await press(t, frame, "4:2");
  await t.page.keyboard.type("9999");
  await rewritten((xml) => xml.replace(/<c r="C5" s="4"><v>1305<\/v><\/c>/, '<c r="C5" s="4"><v>1310</v></c>'));
  await pause(1500);
  await keys(t, "Enter");
  t.check(await waitFor(t, async () => (await cardsOf(frame)).length === 1, 8000), "a card", JSON.stringify(await cardsOf(frame)));
  t.check((await kept()) === 1, "kept in this browser from the moment it stands", String(await kept()));
  // (toastText has the words of one that is gone too.)
  const upNow = () => t.page.evaluate(() => [...document.querySelectorAll(".toast.show")].map((node) => node.textContent).join(" | "));
  await waitFor(t, async () => (await upNow()) === "", 12000); // (文件已更新, of the row written)
  await other();
  await pause(1500);
  t.check((await upNow()) === "", "left: nothing said, for nothing is lost", await upNow());
  await t.page.reload({ waitUntil: "load" });
  await waitFor(t, () => t.page.evaluate((selector) => Boolean(document.querySelector(selector)), docRow(at.folder, "门店.xlsx")), 10000);
  let back = await openBook(t, waitFor, at.folder, "门店.xlsx");
  t.check(await waitFor(t, async () => (await cardsOf(back)).length === 1, 8000), "opened again, the window loaded anew: the card there", JSON.stringify(await cardsOf(back)));
  t.check(/9999/.test((await cardsOf(back))[0] ?? "") && /1310|1,310/.test((await cardsOf(back))[0] ?? ""), "with the reader's words and the file's", (await cardsOf(back))[0]);
  await shot(t, "60-card-back");
  t.check(await cardPress(back, "保留我的"), "保留我的 there");
  t.check((await holds("C5", /<v>9999<\/v>/)) && (await waitFor(t, async () => (await kept()) === 0, 4000)), "written, nothing kept after", `${await inFile("C5")} ${await kept()}`);

  // ---------- one that comes as it is left, the very words the row above has; a row put in above ----------
  await press(t, back, "6:1");
  await t.page.keyboard.type("陈静"); // (B7, 刘洋's; what stands there with a row more above it is 陈静's own)
  await rewritten((xml) => rowPutIn(xml, 3, '<row r="3"><c r="A3" t="inlineStr"><is><t>新店</t></is></c><c r="B3" t="inlineStr"><is><t>周岩</t></is></c></row>'));
  await pause(1500);
  await other();
  t.check(await waitFor(t, async () => (await toastText(t)).includes("1 处修改没有保存"), 6000), "said over the next document: one is not saved, in which", await toastText(t));
  t.check((await toastText(t)).includes("左下方"), "and where it is found", await toastText(t));
  await shot(t, "61-left");
  back = await openBook(t, waitFor, at.folder, "门店.xlsx");
  t.check(await waitFor(t, async () => (await cardsOf(back)).length === 1, 8000), "opened again: the card", JSON.stringify(await cardsOf(back)));
  const [card] = await cardsOf(back);
  t.check(/第 8 行/.test(card) && /B8/.test(card), "it says the row stands lower now, and where 保留我的 writes", card);
  t.check((await upNow()) === "", "the notice gone with it, not over the card", await upNow());
  await shot(t, "62-moved");
  await cardPress(back, "保留我的");
  t.check((await holds("B8", />陈静</)) && />华南二店</.test(await inFile("A8")), "保留我的: in the row it was typed for", `${await inFile("A8")} ${await inFile("B8")}`);
  t.check(!/刘洋/.test(await sheetXml(file)) && />陈静</.test(await inFile("B7")), "the one that stands at its address now as it was", await inFile("B7"));

  // ---------- a clearing whose cell reads empty already, in another's row ----------
  await press(t, back, "3:1");
  await keys(t, "F2");
  t.check(await waitFor(t, async () => (await fieldOf(back))?.value === "李强", 3000), "opened with its words", JSON.stringify(await fieldOf(back)));
  await keys(t, "Control", "a");
  await keys(t, "Backspace");
  await rewritten((xml) => rowPutIn(xml, 4, '<row r="4"/>'));
  await pause(1500);
  await keys(t, "Enter");
  t.check(await waitFor(t, async () => (await cardsOf(back)).length === 1, 8000), "a cell emptied, an empty row put in above: a card, not dropped", JSON.stringify(await cardsOf(back)));
  await cardPress(back, "用文件里的");

  if (process.platform !== "win32") return;
  // ---------- while another program holds the file: taken back, emptied, rows added under the last one ----------
  const quick = await holding(file);
  t.check(quick.locked, "another program has it open");
  await press(t, back, "4:6");
  await t.page.keyboard.type("写错了");
  await keys(t, "Enter");
  t.check(await waitFor(t, async () => (await lineOf(back)) !== "", 6000), "waiting", await lineOf(back));
  await press(t, back, "4:6");
  await keys(t, "Delete");
  t.check(await waitFor(t, async () => (await textAt(back, "4:6") ?? "") === "", 2000), "Delete on words that wait in an empty cell: gone", await textAt(back, "4:6"));
  await keys(t, "Control", "z");
  t.check(await waitFor(t, async () => (await textAt(back, "4:6")) === "写错了", 2000), "Ctrl+Z: the words again", await textAt(back, "4:6"));
  await keys(t, "Control", "z");
  t.check(await waitFor(t, async () => (await lineOf(back)) === "", 3000), "Ctrl+Z of all that waited: the mark gone", await lineOf(back));
  await quick.free();
  await pause(3500);
  const saved = path.join(t.root, "excel-saved.xlsx");
  await fs.writeFile(saved, await changedBytes(file, (xml) => xml.replace(">黄蕾<", ">黄小蕾<")));
  const second = await holding(file, saved);
  t.check(second.locked, "open there again");
  const last = Number([...(await sheetXml(file)).matchAll(/<row r="(\d+)"/g)].at(-1)[1]);
  await press(t, back, `${last}:0`);
  for (const words of ["续一", "续二", "续三"]) {
    await t.page.keyboard.type(words);
    await keys(t, "Enter");
  }
  t.check(await waitFor(t, async () => (await lineOf(back)) !== "", 6000), "three rows added under the last one, waiting");
  await second.free();
  t.check((await holds(`A${last + 1}`, />续一</)) && (await holds(`A${last + 2}`, />续二</)) && (await holds(`A${last + 3}`, />续三</)), "all three in the file", `${await inFile(`A${last + 1}`)} ${await inFile(`A${last + 3}`)}`);
  t.check((await cardsOf(back)).length === 0 && /黄小蕾/.test(await sheetXml(file)), "no card, the other program's change kept", JSON.stringify(await cardsOf(back)));

  // ---------- the workbook taken away for a while, a cell open ----------
  await press(t, back, "1:1");
  await t.page.keyboard.type("打到一半");
  t.check((await fieldOf(back))?.value === "打到一半", "a cell open", JSON.stringify(await fieldOf(back)));
  const aside = path.join(t.root, "aside.xlsx");
  await fs.rename(file, aside);
  await pause(3000);
  await fs.rename(aside, file);
  await waitFor(t, () => t.page.evaluate((selector) => Boolean(document.querySelector(selector)), docRow(at.folder, "门店.xlsx")), 10000);
  const again = await openBook(t, waitFor, at.folder, "门店.xlsx");
  t.check(Boolean(again), "there again, and opened");
  if (!again) return;
  if ((await fieldOf(again))?.value === "打到一半") await keys(t, "Enter"); // (the page that had it open stood all along)
  t.check(await holds("B2", />打到一半</), "the words typed by then are not lost", await inFile("B2"));
}

export async function folderSheetCalc(t, helpers) {
  const { waitFor } = helpers;
  const root = path.join(t.root, "books-calc");
  await fs.mkdir(root, { recursive: true });
  // (D3 to D6 one array: one formula, however many cells it fills.)
  const array = (r) => (r < 3 ? [] : [`<c r="D${r}">${r === 3 ? '<f t="array" ref="D3:D6">A3:A6*3</f>' : ""}<v>${(r - 1) * 3}</v></c>`]);
  const odd = ws([row(1, [inl("A1", "数"), inl("B1", "两倍"), inl("C1", "算不出")]), ...Array.from({ length: 5 }, (_, at) => row(at + 2, [num(`A${at + 2}`, at + 1), fx(`B${at + 2}`, `A${at + 2}*2`, (at + 1) * 2), fx(`C${at + 2}`, `CUBEVALUE("销售",A${at + 2})`, at + 1), ...array(at + 2)]))].join(""));
  const follows = ws(row(1, [inl("A1", "跟着一"), fx("B1", 'CUBEVALUE("销售",一!A3)', 7)]));
  await fs.writeFile(path.join(root, "算不出.xlsx"), zipBuffer(book({ sheets: [{ name: "一", xml: odd }, { name: "二", xml: follows }, { name: "三", xml: ws(row(1, [inl("A1", "没有公式")])) }] })));
  await fs.copyFile(path.join(root, "算不出.xlsx"), path.join(root, "换得快.xlsx"));
  const plain = ws([row(1, [num("A1", 2), fx("B1", "A1*2", 4), fx("C1", 'CUBEVALUE("销售",A1)', 7)]), row(2, [inl("A2", "下面")])].join(""));
  await fs.writeFile(path.join(root, "手动.xlsx"), zipBuffer(book({ sheets: [{ name: "一", xml: plain }], calc: 'calcId="191029" calcMode="manual"' })));
  // A cell 3,000 formulas read: more than one answer names.
  const wide = ws(Array.from({ length: 3000 }, (_, at) => row(at + 1, [at === 0 ? num("A1", 2) : num(`A${at + 1}`, at), fx(`B${at + 1}`, `$A$1*${at + 1}`, 2 * (at + 1))])).join(""));
  await fs.writeFile(path.join(root, "很多.xlsx"), zipBuffer(book({ sheets: [{ name: "一", xml: wide }] })));
  const folder = { root, id: null };
  if (SHOTS) await t.page.setViewport({ width: 1536, height: 864, deviceScaleFactor: 1.25 });
  await helpers.openHome(t);
  t.check((await addByCommand(t, helpers.workbenchPost, folder)).status === 200, "registered");
  await helpers.openHome(t);
  await waitFor(t, () => t.page.evaluate((selector) => Boolean(document.querySelector(selector)), docRow(folder, "算不出.xlsx")), 10000);
  const noteOf = (frame) => frame.evaluate(() => { const node = document.querySelector(".sv-note"); return node && !node.hidden ? node.textContent : ""; });

  const frame = await openBook(t, waitFor, folder, "算不出.xlsx");
  t.check(Boolean(frame), "算不出.xlsx opened", JSON.stringify(openBook.seen));
  if (!frame) return;
  t.check((await noteOf(frame)) === "", "nothing said before a change", await noteOf(frame));
  await press(t, frame, "2:0");
  await t.page.keyboard.type("20");
  await keys(t, "Enter");
  t.check(await waitFor(t, async () => (await textAt(frame, "2:1")) === "40", 6000), "what can be worked out follows", await textAt(frame, "2:1"));
  const foot = "2 个公式还没有重新算，用 Excel 打开就会算"; // (C3, and the array)
  t.check(await waitFor(t, async () => (await noteOf(frame)) === foot, 6000), "the foot: how many of this sheet could not", await noteOf(frame));
  t.check((await textAt(frame, "3:3")) === "未计算" && (await textAt(frame, "5:3")) === "未计算", "each cell of the array shows it", `${await textAt(frame, "3:3")} ${await textAt(frame, "5:3")}`);
  t.check((await textAt(frame, "2:2")) !== "2", "that cell shows no old number", await textAt(frame, "2:2"));
  t.check((await textAt(frame, "3:2")) === "3", "the ones it does not touch stay", await textAt(frame, "3:2"));
  await shot(t, "50-uncalculated");
  await press(t, frame, "0:0");
  await frame.evaluate(() => document.querySelector(".sv-note").click());
  t.check(await waitFor(t, async () => (await selOf(frame)) === "2:2:2:2", 3000), "pressed: the first of them", await selOf(frame));
  await pause(800);
  await shot(t, "51-uncalculated-card");
  const tab = (page, name) => page.evaluate((name) => [...document.querySelectorAll(".sv-tab")].find((node) => node.textContent === name).click(), name);
  await tab(frame, "二");
  t.check(await waitFor(t, async () => (await noteOf(frame)) === "1 个公式还没有重新算，用 Excel 打开就会算", 4000), "another sheet's foot: its own one", await noteOf(frame));
  await tab(frame, "三");
  t.check(await waitFor(t, async () => (await noteOf(frame)) === "别的工作表里有 3 个公式还没有重新算，用 Excel 打开就会算", 4000), "one with none: they are on others", await noteOf(frame));
  await shot(t, "51-uncalculated-others");
  await frame.evaluate(() => document.querySelector(".sv-note").click());
  t.check(await waitFor(t, async () => (await selOf(frame)) === "2:2:2:2" && (await textAt(frame, "0:0")) === "数", 4000), "pressed: the first of them, on its sheet", await selOf(frame));
  // Opened anew (nothing written in this page): the same is true, and said.
  await t.page.reload({ waitUntil: "load" });
  const anew = await openBook(t, waitFor, folder, "算不出.xlsx");
  t.check(Boolean(anew), "算不出.xlsx opened again", JSON.stringify(openBook.seen));
  if (!anew) return;
  await tab(anew, "一");
  t.check(await waitFor(t, async () => (await noteOf(anew)) === foot && (await textAt(anew, "2:2")) === "未计算", 5000), "opened again: 未计算 in the cells, and the foot says how many", `${await noteOf(anew)} ${await textAt(anew, "2:2")}`);
  await tab(anew, "三");
  t.check(await waitFor(t, async () => (await textAt(anew, "0:0")) === "没有公式" && (await noteOf(anew)) === "", 4000), "a sheet with none says nothing", await noteOf(anew));
  await tab(anew, "一");
  await waitFor(t, async () => (await noteOf(anew)) === foot, 4000);
  await press(t, anew, "1:0");
  await t.page.keyboard.type("9");
  await keys(t, "Enter");
  t.check(await waitFor(t, async () => (await noteOf(anew)).startsWith("3 个公式"), 6000), "one more after a change", await noteOf(anew));
  await keys(t, "Control", "z");
  t.check(await waitFor(t, async () => (await noteOf(anew)) === foot, 6000), "and one less as it is taken back", await noteOf(anew));

  // The other sheet shown before the answer of a change on the first is here: its foot follows all the same.
  const quick = await openBook(t, waitFor, folder, "换得快.xlsx");
  t.check(Boolean(quick) && (await noteOf(quick)) === "", "换得快.xlsx opened, every formula with its result");
  if (!quick) return;
  await press(t, quick, "2:0");
  await t.page.keyboard.type("20");
  await keys(t, "Enter");
  await tab(quick, "二");
  t.check(await waitFor(t, async () => (await noteOf(quick)) === "1 个公式还没有重新算，用 Excel 打开就会算" && (await textAt(quick, "0:1")) === "未计算", 5000), "a sheet gone to at once: its own formula counted once it follows", `${await noteOf(quick)} ${await textAt(quick, "0:1")}`);

  const manual = await openBook(t, waitFor, folder, "手动.xlsx");
  t.check(Boolean(manual), "手动.xlsx opened", JSON.stringify(openBook.seen));
  if (!manual) return;
  await press(t, manual, "0:0");
  await t.page.keyboard.type("5");
  await keys(t, "Enter");
  t.check(await waitFor(t, async () => (await noteOf(manual)).includes("手动计算"), 6000), "a workbook set to be calculated by hand: said so", await noteOf(manual));
  t.check((await textAt(manual, "0:1")) === "10", "what can be worked out is right all the same", await textAt(manual, "0:1"));
  await shot(t, "52-manual");
  await t.page.reload({ waitUntil: "load" });
  const later = await openBook(t, waitFor, folder, "手动.xlsx");
  t.check(Boolean(later) && (await waitFor(t, async () => (await noteOf(later)).includes("手动计算"), 5000)), "opened again: said so too", later ? await noteOf(later) : "");

  const many = await openBook(t, waitFor, folder, "很多.xlsx");
  t.check(Boolean(many), "很多.xlsx opened", JSON.stringify(openBook.seen));
  if (!many) return;
  await press(t, many, "0:0");
  await t.page.keyboard.type("3");
  await keys(t, "Enter");
  t.check(await waitFor(t, async () => (await textAt(many, "9:1")) === "30", 8000), "3,000 formulas follow", await textAt(many, "9:1"));
  await keys(t, "Control", "End");
  t.check(await waitFor(t, async () => (await textAt(many, "2999:1")) === "9000", 8000), "the last of them too, past what one answer names", await textAt(many, "2999:1"));
}

// folderSheetCommand: `gallery cells` changes the workbook the page has open (a copy of the Excel-made base.xlsx: a chart, a pivot
//   table, a picture, comments, a table, dynamic arrays): the page follows without being loaded again, the reader's next edit and its
//   undo are their own (never the command's), and a row the command writes while a cell of it is open brings the card; a look, a column's
//   width and a sheet more of the command's are on the page too.
const BIN = fileURLToPath(new URL("../../../src/cli/bin.mjs", import.meta.url));
// A gallery command run beside the page, in the studio's environment, so that it finds the studio's server.
const command = (t, args) => new Promise((resolve) => {
  const child = spawn(process.execPath, [BIN, ...args], {
    cwd: path.dirname(path.dirname(path.dirname(BIN))),
    env: { ...process.env, GALLERY_NO_PREVIEW: "1", GALLERY_NO_BROWSER: "1", GALLERY_NO_SYSTEM_OPEN: "1", GALLERY_NO_UPDATE_CHECK: "1", GALLERY_NO_DEFAULT_HOME: "1", GALLERY_NO_WELCOME: "1", GALLERY_NO_PACKS: "1", ...studioEnv(t.root) },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let out = "";
  let said = "";
  child.stdout.on("data", (chunk) => { out += chunk; });
  child.stderr.on("data", (chunk) => { said += chunk; });
  const timer = setTimeout(() => child.kill(), 60_000);
  child.on("close", (code) => {
    clearTimeout(timer);
    let json = null;
    try { json = JSON.parse(out); } catch {}
    resolve({ code, json, out: `${out}${said}`.slice(0, 600) });
  });
});

export async function folderSheetCommand(t, helpers) {
  const { waitFor } = helpers;
  if (SHOTS) await t.page.setViewport({ width: 1536, height: 864, deviceScaleFactor: 1.25 });
  const folder = await makeFolder(t, helpers);
  const file = path.join(folder.root, "经营.xlsx");
  await fs.copyFile(path.join(EDIT_DIR, "base.xlsx"), file);
  t.check(await waitFor(t, () => t.page.evaluate((selector) => Boolean(document.querySelector(selector)), docRow(folder, "经营.xlsx")), 10000), "经营.xlsx listed");
  const parts = async () => entriesOf(await bytesOf(file));
  const before = await parts();
  const frame = await openBook(t, waitFor, folder, "经营.xlsx");
  t.check(Boolean(frame), "经营.xlsx opened", JSON.stringify(openBook.seen));
  if (!frame) return;
  const holds = async (ref, wanted) => waitFor(t, async () => wanted.test(cellXml(await sheetXml(file), ref)), 8000);
  const shows = async (at, wanted) => waitFor(t, async () => (await textAt(frame, at)) === wanted, 8000);
  // (A cell's place is its place as shown: row 9 is hidden, so the table's total, row 12, is at 10.)
  t.check((await shows("1:2", "4")) && (await shows("1:4", "10")) && (await shows("10:4", "904")), "as Excel saved it", `${await textAt(frame, "1:2")} ${await textAt(frame, "1:4")} ${await textAt(frame, "10:4")}`);
  await frame.evaluate(() => { window.__sameLoad = true; });
  await shot(t, "40-command-before");

  // ---------- the command writes; the open page follows ----------
  const wrote = await command(t, ["cells", file, "--set", "销售!C2=40", "--set", "销售!F3=命令改的", "--json"]);
  t.check(wrote.code === 0 && wrote.json?.ok === true, "gallery cells writes it", wrote.out);
  t.check((await shows("1:2", "40")) && (await shows("2:5", "命令改的")), "the cells it wrote, on the page", `${await textAt(frame, "1:2")} ${await textAt(frame, "2:5")}`);
  t.check((await shows("1:4", "100")) && (await shows("1:7", "1165")), "and what follows them: beside it, the sum of the column", `${await textAt(frame, "1:4")} ${await textAt(frame, "1:7")}`);
  // (The table's total is a SUBTOTAL over the rows shown: the hidden one is not in it.)
  t.check((await shows("10:4", "994")) && /<v>994<\/v>/.test(cellXml(await sheetXml(file), "E12")), "and the table's total, below a hidden row", `${await textAt(frame, "10:4")} ${cellXml(await sheetXml(file), "E12")}`);
  t.check(await frame.evaluate(() => window.__sameLoad === true), "without being loaded again");
  await shot(t, "41-command-followed");

  // ---------- an edit on the page, and Ctrl+Z: the reader's alone ----------
  await press(t, frame, "2:2");
  await t.page.keyboard.type("60");
  await keys(t, "Enter");
  t.check((await holds("C3", /<v>60<\/v>/)) && (await shows("2:4", "210")) && (await shows("1:7", "1354")), "the reader's edit over the command's", `${await textAt(frame, "2:4")} ${await textAt(frame, "1:7")}`);
  t.check(await waitFor(t, async () => (await badgeOf(t)).includes("已保存"), 4000), "已保存", await badgeOf(t));
  await shot(t, "42-page-edit");
  await keys(t, "Control", "z");
  t.check((await holds("C3", /<v>6<\/v>/)) && (await shows("2:4", "21")) && (await shows("1:7", "1165")), "Ctrl+Z: the reader's taken back", `${await textAt(frame, "2:2")} ${await textAt(frame, "1:7")}`);
  const undone = await hashOf(file);
  await keys(t, "Control", "z");
  await pause(1500);
  t.check((await hashOf(file)) === undone && (await textAt(frame, "1:2")) === "40", "a second Ctrl+Z: the command's is not the page's to take back", await textAt(frame, "1:2"));
  await shot(t, "43-undone");

  // ---------- the command writes the row a cell of which is open ----------
  await press(t, frame, "3:2");
  await t.page.keyboard.type("80");
  const again = await command(t, ["cells", file, "--set", "销售!C4=90", "--json"]);
  t.check(again.code === 0 && again.json?.ok === true, "gallery cells writes under the open cell", again.out);
  t.check((await shows("3:4", "405")) && (await fieldOf(frame))?.value === "80", "shown around it; what is being typed stands", `${await textAt(frame, "3:4")} ${JSON.stringify(await fieldOf(frame))}`);
  await keys(t, "Enter");
  t.check(await waitFor(t, async () => (await cardsOf(frame)).length === 1, 8000), "a card, nothing written over", JSON.stringify(await cardsOf(frame)));
  t.check(/<v>90<\/v>/.test(cellXml(await sheetXml(file), "C4")), "the command's in the file", cellXml(await sheetXml(file), "C4"));
  await shot(t, "44-command-conflict");
  t.check(await cardPress(frame, "保留我的"), "保留我的 there");
  t.check((await holds("C4", /<v>80<\/v>/)) && (await shows("3:4", "360")), "保留我的: the reader's, and what follows it", await textAt(frame, "3:4"));

  // ---------- what the workbook had, it has ----------
  const after = await parts();
  const kept = [...before.keys()].filter((name) => /^xl\/(charts|drawings|media|pivotTables|pivotCache|tables|richData)\/|^xl\/(comments1\.xml|styles\.xml|metadata\.xml)$/.test(name));
  const changed = [];
  for (const name of kept) if (!after.has(name) || (await after.get(name).text()) !== (await before.get(name).text())) changed.push(name);
  t.check(kept.length > 10 && changed.length === 0, "the chart, the pivot table, the picture, the table, the comments and the styles: every part as it was", `${kept.length} ${changed.join(" ")}`);

  // ---------- a look, a width, a sheet more ----------
  const drawn = () => frame.evaluate(() => {
    const cell = document.querySelector('.sv-cell[data-at="2:1"]');
    const bold = [cell, ...(cell?.querySelectorAll("*") ?? [])].some((node) => node && Number(getComputedStyle(node).fontWeight) >= 600);
    return { bold, grounds: document.querySelectorAll(".sv-ground").length, wide: Math.round(cell?.getBoundingClientRect().width ?? 0), tabs: [...document.querySelectorAll(".sv-tab")].map((node) => node.title) };
  });
  const plain = await drawn();
  const dressed = await command(t, ["cells", file, "--look", "销售!B3=bold fill:blue", "--width", "销售!B=30", "--add-sheet", "小结", "--set", "小结!A1=合计", "--json"]);
  t.check(dressed.code === 0 && dressed.json?.widths?.[0]?.width === 30, "a look, a width and a sheet in one command", dressed.out);
  t.check(await waitFor(t, async () => { const now = await drawn(); return now.bold && !plain.bold && now.grounds > plain.grounds && now.wide > plain.wide + 60 && now.tabs.at(-1) === "小结"; }, 8000), "all of it on the open page", JSON.stringify([plain, await drawn()]));
  t.check(await frame.evaluate(() => window.__sameLoad === true), "still without being loaded again");
  await shot(t, "45-command-dressed");
  if (SHOTS) await fs.copyFile(file, path.join(SHOTS, "经营-after.xlsx"));
}
