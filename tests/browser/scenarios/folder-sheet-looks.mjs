import path from "node:path";
import { STYLES, book, fx, inl, num, row, ws } from "../../fixtures/xlsx/book.mjs";
import { entriesOf } from "../../fixtures/xlsx/patched.mjs";
import { zipBuffer } from "../../fixtures/xlsx/zipwrite.mjs";
import { bytesOf, cellXml, fieldOf, saidOf, sheetXml, shot, started, textAt } from "./folder-sheet-edit.mjs";
import { hashOf, keys, openBook, pause, pointOf, press, selOf } from "./folder-sheet-view.mjs";

// How the cells of a workbook look, changed on its page (docs/folders.md "Editing a workbook", "A look": src/editor/page/sheet-view/
// looks.mjs), each change looked for in the file itself:
// folderSheetFormat: Ctrl+B on a cell, on a range with both kinds (all on, then all off), on the first cell of a shared formula and those
//   after it (their formulas and results as they were); the menu's rows and its number formats, the one the cell has marked; a decimal more
//   and fewer over cells of several formats; 对齐 over numbers and words, the side the cell has marked, back to 自动; an empty cell made bold and typed into; a whole column; Ctrl+Z and Ctrl+Y; a protected
//   sheet, said why; the page opened again: the very cells it showed.

const BOLD = 5;
const looksBook = () => {
  const head = row(1, ["门店", "负责人", "销售额", "占比", "日期", "两倍"].map((word, at) => inl(`${"ABCDEF"[at]}1`, word, BOLD)));
  const rows = ["华东一店", "华东二店", "华北一店", "华北二店", "华南一店"].map((store, at) => {
    const r = at + 2;
    const sales = 1200.5 + at * 35;
    // F2 the first cell of a shared formula, F3 to F6 the ones after it
    const twice = at === 0 ? `<c r="F2"><f t="shared" ref="F2:F6" si="0">C2*2</f><v>${sales * 2}</v></c>` : `<c r="F${r}"><f t="shared" si="0"/><v>${sales * 2}</v></c>`;
    return row(r, [inl(`A${r}`, store), inl(`B${r}`, ["张敏", "李强", "王芳", "赵磊", "陈静"][at]), num(`C${r}`, sales), num(`D${r}`, `0.${11 + at}5`, 2), num(`E${r}`, 46357 + at, 1), twice]);
  });
  const month = ws([head, ...rows, row(7, [inl("A7", "合计", BOLD), fx("C7", "SUM(C2:C6)", 6352.5, { style: 4 })])].join(""), { head: '<cols><col min="1" max="6" width="14" customWidth="1"/></cols>' });
  return zipBuffer(book({ sheets: [{ name: "一月", xml: month }], styles: STYLES }));
};

/** What the grid draws: each cell's words, bold, italic, side. */
const drawn = (frame) => frame.evaluate(() => Object.fromEntries([...document.querySelectorAll(".sv-pane .sv-cell")].filter((node) => node.textContent).map((node) => [node.dataset.at, `${node.textContent}|${node.classList.contains("b") ? "b" : ""}${node.classList.contains("i") ? "i" : ""}|${/\bal-(\w+)/.exec(node.className)?.[1]}`])));
const isBold = (frame, at) => frame.evaluate((at) => document.querySelector(`.sv-cell[data-at="${at}"]`)?.classList.contains("b") ?? null, at);
/** The cell formats of the file: each { number (its id or its code), bold, italic, align }. */
async function formatsOf(file) {
  const xml = await (await entriesOf(await bytesOf(file))).get("xl/styles.xml").text();
  const codes = new Map([...xml.matchAll(/<numFmt numFmtId="(\d+)" formatCode="([^"]*)"/g)].map(([, id, code]) => [id, code.replaceAll("&quot;", '"')]));
  const fonts = [...xml.slice(xml.indexOf("<fonts"), xml.indexOf("</fonts>")).matchAll(/<font>(.*?)<\/font>/gs)].map(([, font]) => ({ bold: font.includes("<b/>"), italic: font.includes("<i/>") }));
  return [...xml.slice(xml.indexOf("<cellXfs"), xml.indexOf("</cellXfs>")).matchAll(/<xf [^>]*numFmtId="(\d+)" fontId="(\d+)"[^>]*?(?:\/>|>(.*?)<\/xf>)/g)].map(([, id, font, inside]) => ({ number: codes.get(id) ?? Number(id), ...fonts[Number(font)], align: /horizontal="(\w+)"/.exec(inside ?? "")?.[1] ?? null }));
}
const menuRows = (frame) => frame.evaluate(() => [...document.querySelectorAll(".ge-pop")].filter((node) => node.offsetWidth).map((card) => [...card.querySelectorAll(".ge-pop-row")].map((node) => `${node.querySelector(".ge-pop-label")?.textContent}${node.getAttribute("aria-checked") === "true" ? "*" : ""}`)));

/** The letter of column place `p` pressed. */
async function pressLetter(t, frame, p) {
  const outer = await (await frame.frameElement()).boundingBox();
  const own = await frame.evaluate((p) => { const { left, top, width, height } = document.querySelector(`.sv-col[data-p="${p}"]`).getBoundingClientRect(); return { x: left + width / 2, y: top + height / 2 }; }, p);
  await t.page.mouse.click(outer.x + own.x, outer.y + own.y);
}

export async function folderSheetFormat(t, helpers) {
  const { waitFor } = helpers;
  const at = await started(t, helpers, "格式.xlsx", { "格式.xlsx": looksBook() });
  if (!at) return;
  const { frame, file, folder, holds, shows, inFile } = at;
  // The look the file gives cell `ref`, waited for.
  const looks = async (ref, wanted, about) => {
    let seen = null;
    const right = await waitFor(t, async () => {
      const xml = cellXml(await sheetXml(file).catch(() => ""), ref);
      seen = { xml, ...(await formatsOf(file).catch(() => []))[Number(/ s="(\d+)"/.exec(xml)?.[1] ?? 0)] };
      return Object.entries(wanted).every(([key, value]) => seen[key] === value);
    }, 8000);
    t.check(right, about, JSON.stringify(seen));
  };
  const menuAt = async (place) => {
    const point = await pointOf(frame, place);
    await t.page.mouse.click(point.x, point.y, { button: "right" });
    return waitFor(t, async () => (await menuRows(frame)).length === 1, 3000);
  };
  const rowOf = async (words) => {
    const found = await frame.evaluateHandle((words) => [...document.querySelectorAll(".ge-pop-row")].find((node) => node.offsetWidth && node.querySelector(".ge-pop-label")?.textContent === words) ?? null, words);
    return found.asElement();
  };
  const choose = async (place, row, words, name = "") => {
    if (!(await menuAt(place))) return false;
    await (await rowOf(row))?.hover();
    if (!(await waitFor(t, async () => (await menuRows(frame)).length === 2, 3000))) return false;
    if (name) await shot(t, name);
    await (await rowOf(words))?.click();
    return waitFor(t, async () => (await menuRows(frame)).length === 0, 3000);
  };

  const number = (place, words, name) => choose(place, "数字格式", words, name);

  // ---------- Ctrl+B ----------
  await press(t, frame, "1:2");
  await keys(t, "Control", "b");
  t.check(await waitFor(t, () => isBold(frame, "1:2"), 500), "Ctrl+B: bold at once");
  await looks("C2", { bold: true, italic: false, number: 0 }, "in the file, its number format as it was");
  t.check(/<v>1200\.5<\/v>/.test(await inFile("C2")), "its value as it was", await inFile("C2"));
  await press(t, frame, "0:1");
  await press(t, frame, "2:2", { shift: true });
  await keys(t, "Control", "b");
  t.check(await waitFor(t, async () => (await isBold(frame, "1:1")) && (await isBold(frame, "2:2")) && isBold(frame, "0:1"), 2000), "a range with both: all of it bold");
  await shot(t, "40-bold-range");
  await keys(t, "Control", "b");
  t.check(await waitFor(t, async () => !(await isBold(frame, "0:1")) && !(await isBold(frame, "1:2")), 2000), "again: none of it");
  await looks("B1", { bold: false }, "in the file");
  await looks("C2", { bold: false }, "and the first one too");

  // ---------- a shared formula's first cell, and those after it ----------
  await press(t, frame, "1:5");
  await keys(t, "Control", "i");
  await looks("F2", { italic: true }, "the first cell of a shared formula");
  t.check(/<f t="shared" ref="F2:F6" si="0">C2\*2<\/f><v>2401<\/v>/.test(await inFile("F2")), "its formula, its result as they were", await inFile("F2"));
  await press(t, frame, "2:5");
  await press(t, frame, "3:5", { shift: true });
  await keys(t, "Control", "b");
  await looks("F4", { bold: true }, "two of those after it");
  t.check(/<f t="shared" si="0"\/><v>2541<\/v>/.test(await inFile("F4")) && (await textAt(frame, "3:5")) === "2541", "their formulas and results too", await inFile("F4"));

  // ---------- the menu ----------
  await press(t, frame, "2:5");
  await pause(400);
  t.check(await menuAt("2:5"), "the cells' menu");
  const [rows] = await menuRows(frame);
  t.check(JSON.stringify(rows) === JSON.stringify(["剪切", "复制", "粘贴", "清除内容", "加粗*", "斜体", "字色", "底色", "对齐", "数字格式"]), "加粗 marked where the cell is", JSON.stringify(rows));
  await shot(t, "41-menu");
  await (await rowOf("加粗"))?.click();
  await looks("F3", { bold: false }, "chosen: no more bold");
  await press(t, frame, "1:2");
  await press(t, frame, "5:2", { shift: true });
  t.check(await number("2:2", "千分位", "42-number-formats"), "数字格式 › 千分位");
  t.check(await shows("1:2", "1,200.50"), "shown so", await textAt(frame, "1:2"));
  await looks("C6", { number: 4 }, "in the file");
  await press(t, frame, "2:2");
  await pause(400);
  await menuAt("2:2");
  await (await rowOf("数字格式"))?.hover();
  await waitFor(t, async () => (await menuRows(frame)).length === 2, 3000);
  const [, formats] = await menuRows(frame);
  t.check(JSON.stringify(formats) === JSON.stringify(["常规", "数字", "千分位*", "货币", "百分比", "日期", "时间", "文本", "增加小数位", "减少小数位"]), "the formats, the cell's own marked", JSON.stringify(formats));
  await shot(t, "43-number-current");
  await keys(t, "Escape");
  await keys(t, "Escape");
  t.check(await number("2:2", "货币"), "货币");
  t.check(await shows("2:2", "¥1,235.50"), "money", await textAt(frame, "2:2"));

  // ---------- a decimal more, fewer ----------
  await press(t, frame, "1:2");
  await press(t, frame, "2:4", { shift: true });
  t.check(await number("1:3", "增加小数位"), "增加小数位");
  t.check((await shows("1:2", "1,200.500")) && (await shows("2:2", "¥1,235.500")) && (await shows("1:3", "11.5%")) && (await textAt(frame, "1:4")) === "2026/12/1", "each in its own format, the date as it was", JSON.stringify([await textAt(frame, "1:2"), await textAt(frame, "2:2"), await textAt(frame, "1:3"), await textAt(frame, "1:4")]));
  await shot(t, "44-decimals");
  await looks("D2", { number: "0.0%" }, "in the file, a format of its own");
  await number("1:3", "减少小数位");
  t.check(await shows("1:3", "12%"), "and fewer", await textAt(frame, "1:3"));
  await press(t, frame, "1:4");
  await number("1:4", "减少小数位");
  t.check(await waitFor(t, async () => (await saidOf(frame)).includes("没有能增减小数位的数"), 3000), "a date alone: said that there is nothing to change", await saidOf(frame));
  await shot(t, "45-nothing-to-change");

  // ---------- across ----------
  const sides = (...places) => frame.evaluate((places) => places.map((place) => /\bal-(\w+)/.exec(document.querySelector(`.sv-cell[data-at="${place}"]`)?.className)?.[1]).join(" "), places);
  await press(t, frame, "3:1");
  await press(t, frame, "4:2", { shift: true });
  t.check((await sides("3:1", "3:2")) === "left right", "a text at the left, a number at the right by themselves", await sides("3:1", "3:2"));
  t.check(await choose("3:2", "对齐", "居中", "49-align"), "对齐 › 居中");
  t.check(await waitFor(t, async () => (await sides("3:1", "3:2", "4:1", "4:2")) === "center center center center", 500), "at once", await sides("3:1", "3:2", "4:1", "4:2"));
  await looks("C5", { align: "center", number: 4 }, "in the file, its number format as it was");
  await press(t, frame, "3:2");
  await pause(400);
  await menuAt("3:2");
  await (await rowOf("对齐"))?.hover();
  await waitFor(t, async () => (await menuRows(frame)).length === 2, 3000);
  t.check(JSON.stringify((await menuRows(frame))[1]) === JSON.stringify(["自动", "左对齐", "居中*", "右对齐"]), "the sides, the cell's own marked", JSON.stringify(await menuRows(frame)));
  await (await rowOf("自动"))?.click();
  t.check(await waitFor(t, async () => (await sides("3:2", "4:2")) === "right center", 500), "自动: a number at the right again", await sides("3:2", "4:2"));
  await looks("C4", { align: null }, "in the file");
  await keys(t, "Control", "z");
  t.check(await waitFor(t, async () => (await sides("3:2")) === "center", 4000), "Ctrl+Z");
  t.check(await choose("3:1", "对齐", "右对齐"), "右对齐");
  t.check(await waitFor(t, async () => (await sides("3:1")) === "right", 500), "a text at the right", await sides("3:1"));

  // ---------- an empty cell made bold, then typed into ----------
  await press(t, frame, "8:1");
  const before = await hashOf(file);
  await keys(t, "Control", "b");
  t.check(await waitFor(t, async () => (await hashOf(file)) !== before, 8000), "an empty cell's look is written");
  await t.page.keyboard.type("制表人");
  t.check(await waitFor(t, () => frame.evaluate(() => document.querySelector(".sv-field")?.classList.contains("b")), 2000), "the field bold as it is typed into", JSON.stringify(await fieldOf(frame)));
  await shot(t, "46-empty-bold");
  await keys(t, "Enter");
  t.check((await holds("B9", />制表人</)) && (await isBold(frame, "8:1")), "and the cell", await inFile("B9"));
  await looks("B9", { bold: true }, "in the file");

  // ---------- a whole column: as far as the sheet goes ----------
  await pressLetter(t, frame, 0);
  await keys(t, "Control", "i");
  await looks("A9", { italic: true }, "a column chosen by its letter");
  await looks("A1", { italic: true, bold: true }, "from its first cell, what it had kept");
  t.check((await inFile("A10")) === "", "not a cell under the sheet's last row", `${await inFile("A10")} ${await inFile("A11")} ${await frame.evaluate(() => document.querySelector(".sv-status")?.textContent)}`);

  // ---------- back, and on again ----------
  const now = await drawn(frame);
  await keys(t, "Control", "z");
  t.check(await waitFor(t, async () => (await drawn(frame))["1:0"] === "华东一店||left", 4000), "Ctrl+Z: the column as it was", (await drawn(frame))["1:0"]);
  await looks("A2", { italic: false }, "in the file");
  await keys(t, "Control", "y");
  await looks("A2", { italic: true }, "Ctrl+Y");
  t.check(await waitFor(t, async () => JSON.stringify(await drawn(frame)) === JSON.stringify(now), 4000), "the same cells again");
  await press(t, frame, "9:4");
  await shot(t, "47-all");

  // ---------- opened again: what the file says is what was shown ----------
  const other = await openBook(t, waitFor, folder, "报销单.xlsx");
  if (other) {
    const form = path.join(folder.root, "报销单.xlsx");
    const was = await hashOf(form);
    await press(t, other, "2:1");
    await keys(t, "Control", "b");
    t.check(await waitFor(t, async () => (await saidOf(other)).includes("不让改格式"), 4000), "a protected form: said why not", await saidOf(other));
    await shot(t, "48-protected");
    t.check((await hashOf(form)) === was && !(await isBold(other, "2:1")), "nothing written, nothing drawn");
  }
  const again = await openBook(t, waitFor, folder, "格式.xlsx");
  t.check(Boolean(again), "opened again");
  if (again) t.check(await waitFor(t, async () => JSON.stringify(await drawn(again)) === JSON.stringify(now), 6000), "the very cells it showed", `${JSON.stringify(await drawn(again))} ${JSON.stringify(now)} ${await selOf(again)}`);
}
