import path from "node:path";
import { stylesOf } from "../../fixtures/xlsx/colors.mjs";
import { book, fx, inl, num, row, ws } from "../../fixtures/xlsx/book.mjs";
import { entriesOf } from "../../fixtures/xlsx/patched.mjs";
import { zipBuffer } from "../../fixtures/xlsx/zipwrite.mjs";
import { SHEET_COLORS } from "../../../src/shared/sheet-colors.mjs";
import { blankWorkbook } from "../../../src/server/new-files.mjs";
import { badgeOf, bytesOf, cardsOf, cellXml, fieldOf, holding, lineOf, pasteWords, saidOf, sheetXml, shot, started, textAt } from "./folder-sheet-edit.mjs";
import { seenIn } from "./folder-sheet-colours.mjs";
import { colsOf, edgeOf, said, widthsOf } from "./folder-sheet-widths.mjs";
import { clip, keys, openBook, pause, pointOf, press } from "./folder-sheet-view.mjs";

// How a workbook's cells look, with everything else that is edited in it (docs/folders.md "Editing a workbook"; each alone:
// folderSheetFormat, folderSheetColours, folderSheetWidths, folderSheetNew), looked for in the file:
// folderSheetDressed: a blank workbook given words, a formula, bold, a number format, colours, a place, a column's width and a sheet more,
//   all of it undone to its first parts and done again; a cell copied: its look with it, at once and in the file, on a merged area, from another
//   sheet, one step to undo; filled down; words from outside: none; a colour on a formula with no result, on a cell with a list, on a
//   whole column, and a formula typed there; a column drawn wider while a formula is typed, while a list is open, a frozen one, one with a
//   colour of its own, and with another program's write in between; (Windows) every kind while another program has the file open, the
//   page loaded again meanwhile, written in their order once it is let go.
// GALLERY_XLSX_SHOTS=<folder> takes the pictures, light and dark, at 1536 by 864 and 1.25.

const PALE = "e2efda";
// Sheet 一月: row 1 and column A frozen; B money, C a list, D on a colour of the column's own, E formulas, F2 one Gallery has no result of,
// A8:C8 one cell.
const dressedBook = () => {
  const styles = stylesOf([{ number: 164 }, { ground: `rgb="FF${PALE.toUpperCase()}"` }, { bold: true }], { codes: [[164, "&quot;¥&quot;#,##0.00"]] });
  const rows = ["王芳", "赵磊", "陈静", "刘洋", "杨帆"].map((who, at) => row(at + 2, [
    inl(`A${at + 2}`, who), num(`B${at + 2}`, 21_000 + at * 500, 1), inl(`C${at + 2}`, ["交通", "住宿"][at % 2]), num(`D${at + 2}`, at + 1, 2), fx(`E${at + 2}`, `B${at + 2}*2`, 42_000 + at * 1000, { style: 1 }),
    ...(at === 0 ? ['<c r="F2"><f>INDIRECT("D2")</f></c>'] : []),
  ]));
  const month = ws([row(1, ["姓名", "金额", "类别", "件数", "两倍", "别处"].map((word, at) => inl(`${"ABCDEF"[at]}1`, word, 3))), ...rows, row(8, [inl("A8", "合并的一格", 3)])].join(""), {
    head: '<sheetViews><sheetView workbookViewId="0"><pane xSplit="1" ySplit="1" topLeftCell="B2" activePane="bottomRight" state="frozen"/></sheetView></sheetViews><cols><col min="1" max="3" width="14" customWidth="1"/><col min="4" max="4" width="14" style="2" customWidth="1"/><col min="5" max="6" width="14" customWidth="1"/></cols>',
    tail: '<mergeCells count="1"><mergeCell ref="A8:C8"/></mergeCells><dataValidations count="1"><dataValidation type="list" allowBlank="1" showErrorMessage="1" sqref="C2:C20"><formula1>"交通,住宿,餐饮"</formula1></dataValidation></dataValidations>',
  });
  return zipBuffer(book({ sheets: [{ name: "一月", xml: month }, { name: "二月", xml: ws(row(1, [num("A1", 1)])) }], styles }));
};
const colour = (label) => SHEET_COLORS.find((each) => each.label === label);
const textsOf = async (bytes) => JSON.stringify([...await Promise.all([...await entriesOf(bytes)].map(async ([name, entry]) => [name, await entry.text()]))].sort(([a], [b]) => (a < b ? -1 : 1)));

export async function folderSheetDressed(t, helpers) {
  const { waitFor } = helpers;
  const at = await started(t, helpers, "空白.xlsx", { "空白.xlsx": blankWorkbook("zh"), "合用.xlsx": dressedBook() }, { empty: true });
  if (!at) return;
  const { folder } = at;
  let { file, frame } = at;
  const type = (words) => t.page.keyboard.type(words);
  const put = async (where, words, key = "Enter") => { await press(t, frame, where); await type(words); await keys(t, key); };
  const saved = () => waitFor(t, async () => (await badgeOf(t)).includes("已保存"), 10000);
  const shows = (where, wanted, ms = 8000) => waitFor(t, async () => (await textAt(frame, where)) === wanted, ms);
  const inFile = async (ref, sheet = 1) => cellXml(await sheetXml(file, sheet), ref);
  const styleOf = async (ref, sheet = 1) => / s="(\d+)"/.exec(await inFile(ref, sheet))?.[1] ?? "0";
  const holds = (ref, wanted, sheet = 1) => waitFor(t, async () => wanted.test(await inFile(ref, sheet).catch(() => "")), 8000);
  const settledTo = (ref, of, sheet = 1, ofSheet = 1) => waitFor(t, async () => (await styleOf(ref, sheet)) === (await styleOf(of, ofSheet)), 8000);
  const cellNow = (where) => frame.evaluate((where) => {
    const node = document.querySelector(`.sv-pane .sv-cell[data-at="${where}"]`);
    return node ? { words: node.textContent, bold: node.classList.contains("b"), align: getComputedStyle(node).justifyContent, uncalculated: node.classList.contains("s-uncalculated") } : null;
  }, where);
  const groundOf = async (where) => (await seenIn(frame))[where]?.on ?? null;
  const rowOf = async (words) => (await frame.evaluateHandle((words) => [...document.querySelectorAll(".ge-pop-row, .sv-swatch")].findLast((node) => node.offsetWidth && (node.getAttribute("aria-label") ?? node.querySelector(".ge-pop-label")?.textContent) === words) ?? null, words)).asElement();
  const cards = () => frame.evaluate(() => [...document.querySelectorAll(".ge-pop")].filter((node) => node.offsetWidth).length);
  /** Row `words` of the menu of the cell at `where`, then `of` on its card. */
  const choose = async (where, words, of = "", picture = "") => {
    const point = await pointOf(frame, where);
    await pause(250); // (what the cell has is asked as the keys rest on it)
    await t.page.mouse.click(point.x, point.y, { button: "right" });
    if (!(await waitFor(t, async () => (await cards()) === 1, 3000))) return false;
    if (of) {
      await (await rowOf(words)).hover();
      if (!(await waitFor(t, async () => (await cards()) === 2, 3000))) return false;
    }
    if (picture) await shot(t, picture);
    await (await rowOf(of || words))?.click();
    return waitFor(t, async () => (await cards()) === 0, 3000);
  };
  /** The right edge of column `letter` drawn by `dx`. */
  const draw = async (letter, dx) => {
    const edge = await edgeOf(frame, letter);
    await t.page.mouse.move(edge.x, edge.y);
    await t.page.mouse.down();
    await t.page.mouse.move(edge.x + dx, edge.y + 40, { steps: 6 });
    await t.page.mouse.up();
  };
  const wide = async (letter) => (await widthsOf(frame))[letter];
  const colSaid = (px, letter) => waitFor(t, async () => (await colsOf(file).catch(() => "")).split(" ").some((run) => run.startsWith(`${letter}:${said(px)}`)), 8000);
  const copy = async (from, to = from) => {
    await press(t, frame, from);
    if (to !== from) await press(t, frame, to, { shift: true });
    const taken = await clip(frame);
    await pause(300);
    return (where) => press(t, frame, where).then(() => pasteWords(frame, taken.plain, taken.html));
  };

  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);

  // ---------- a blank workbook takes all of it ----------
  const first = await textsOf(blankWorkbook("zh"));
  await put("0:0", "项目", "Tab");
  await type("¥21000");
  await keys(t, "Enter");
  await put("1:0", "两倍", "Tab");
  await type("=B1*2");
  await keys(t, "Enter");
  t.check((await shows("1:1", "42000")) && (await textAt(frame, "0:1")) === "¥21,000", "money, a formula", `${await textAt(frame, "0:1")} ${await textAt(frame, "1:1")}`);
  await press(t, frame, "0:0");
  await press(t, frame, "0:1", { shift: true });
  await keys(t, "Control", "b");
  t.check((await choose("0:1", "底色", "黄色")) && (await choose("0:1", "字色", "蓝色")), "colours");
  t.check((await choose("0:1", "对齐", "居中")) && (await choose("1:1", "数字格式", "千分位")), "a place, a number format");
  await draw("A", 60);
  await frame.evaluate(() => document.querySelector(".sv-add").click());
  await waitFor(t, () => frame.evaluate(() => Boolean(document.querySelector(".sv-naming input"))), 4000);
  await keys(t, "Enter");
  t.check(await waitFor(t, () => frame.evaluate(() => document.querySelector(".sv-tab[aria-selected=true]")?.textContent === "Sheet2"), 8000), "a sheet more, shown");
  await put("0:0", "=Sheet1!B2");
  t.check(await shows("0:0", "42000"), "a formula over to the first", await textAt(frame, "0:0"));
  await frame.evaluate(() => document.querySelector('.sv-tab[title="Sheet1"]').click());
  await shows("1:1", "42,000.00");
  await saved();
  const dressed = await cellNow("0:1");
  t.check((await textAt(frame, "0:0")) === "项目" && dressed.words === "¥21,000" && dressed.bold && dressed.align === "center" && (await groundOf("0:1")) === colour("黄色").ground && (await wide("A")) === 132, "as it was given", `${JSON.stringify(dressed)} ${await groundOf("0:1")} ${await wide("A")}`);
  await shot(t, "01-blank-filled");
  const last = await textsOf(await bytesOf(file));
  let steps = 0;
  for (; steps < 24 && (await textsOf(await bytesOf(file))) !== first; steps += 1) {
    await keys(t, "Control", "z");
    await pause(250);
    await saved();
  }
  t.check((await textsOf(await bytesOf(file))) === first, `Ctrl+Z ${steps} times: the parts it was made of`, `${steps} ${await saidOf(frame)}`);
  t.check((await wide("A")) === 72 && (await groundOf("0:1")) === null && (await frame.evaluate(() => document.querySelectorAll(".sv-tab").length)) === 1, "and the page with it", `${await wide("A")} ${await groundOf("0:1")}`);
  for (let step = 0; step < steps; step += 1) {
    await keys(t, "Control", "y");
    await pause(250);
    await saved();
  }
  t.check((await textsOf(await bytesOf(file))) === last, "Ctrl+Y as often: as it was left", await saidOf(frame));

  // ---------- a copy brings the look ----------
  file = path.join(folder.root, "合用.xlsx");
  frame = await openBook(t, waitFor, folder, "合用.xlsx");
  t.check(Boolean(frame), "合用.xlsx opened", JSON.stringify(openBook.seen));
  if (!frame) return;
  t.check((await groundOf("2:3")) === PALE && (await groundOf("12:3")) === PALE, "a column on its own colour");
  await press(t, frame, "1:1");
  await keys(t, "Control", "b");
  t.check((await choose("1:1", "底色", "黄色")) && (await choose("1:1", "字色", "红色")) && (await choose("1:1", "对齐", "居中")), "B2 dressed");
  await saved();
  const [yellow, red] = [colour("黄色"), colour("红色")];
  const inkOf = async (where) => (await seenIn(frame))[where]?.ink ?? null;
  const ink = await inkOf("1:1");
  t.check(/^[0-9a-f]{6}$/.test(ink ?? "") && ink !== await inkOf("2:1"), "red words", `${ink} ${red.ink}`);
  await (await copy("1:1", "2:1"))("9:4");
  await pause(60);
  const taken = await cellNow("9:4");
  t.check(taken?.words === "¥21,000.00" && taken.bold && taken.align === "center" && (await groundOf("9:4")) === yellow.ground && (await inkOf("9:4")) === ink, "pasted: its money, its bold, its colours, its place, at once", `${JSON.stringify(taken)} ${await groundOf("9:4")} ${await inkOf("9:4")}`);
  t.check((await cellNow("10:4"))?.words === "¥21,500.00" && !(await cellNow("10:4")).bold && (await groundOf("10:4")) === null, "the plain one under it plain", JSON.stringify(await cellNow("10:4")));
  t.check((await holds("E10", /<v>21000<\/v>/)) && (await settledTo("E10", "B2")) && (await settledTo("E11", "B3")), "in the file by the same style", `${await inFile("E10")} ${await inFile("B2")}`);
  t.check((await groundOf("9:3")) === PALE && (await groundOf("8:3")) === PALE, "the coloured column beside it as it was", `${await groundOf("9:3")}`);
  await shot(t, "02-pasted-with-its-look");
  await saved();
  await keys(t, "Control", "z");
  t.check(await waitFor(t, async () => (await inFile("E10")) === "" && (await groundOf("9:4")) === null, 8000), "Ctrl+Z: the words and the look in one step", await inFile("E10"));
  // off a coloured column's empty cell; onto the merged area; from outside
  await (await copy("9:3"))("9:5");
  t.check((await waitFor(t, async () => (await groundOf("9:5")) === PALE, 6000)) && (await settledTo("F10", "D2")), "a cell with nothing in it brings its ground", `${await groundOf("9:5")} ${await inFile("F10")}`);
  await (await copy("1:1"))("7:0");
  t.check((await waitFor(t, async () => (await groundOf("7:0")) === yellow.ground && (await textAt(frame, "7:0")) === "¥21,000.00", 6000)) && (await settledTo("A8", "B2")), "onto a merged area: all of it", `${await groundOf("7:0")} ${await inFile("A8")}`);
  await shot(t, "03-merged-area");
  await press(t, frame, "1:1");
  await pasteWords(frame, "3\r\n");
  t.check((await shows("1:1", "¥3.00")) && (await groundOf("1:1")) === yellow.ground, "words from elsewhere: the cell keeps its look", `${await textAt(frame, "1:1")} ${await groundOf("1:1")}`);
  // filled down, over a formula and a dressed cell
  await press(t, frame, "1:1");
  await press(t, frame, "4:1", { shift: true });
  await keys(t, "Control", "d");
  t.check((await shows("4:1", "¥3.00")) && (await groundOf("4:1")) === yellow.ground && (await cellNow("4:1")).align === "center" && (await settledTo("B5", "B2")), "Ctrl+D: the look too", `${await textAt(frame, "4:1")} ${await groundOf("4:1")}`);
  t.check((await shows("4:4", "¥6.00")), "what reads them follows", await textAt(frame, "4:4"));
  await shot(t, "04-filled-down");
  // to another sheet, a formula
  const paste = await copy("1:4");
  await frame.evaluate(() => document.querySelector('.sv-tab[title="二月"]').click());
  await waitFor(t, async () => (await textAt(frame, "0:0")) === "1", 4000);
  await paste("2:4");
  t.check((await holds("E3", /<f>B3\*2<\/f>/, 2)) && (await settledTo("E3", "E2", 2, 1)) && (await shows("2:4", "¥0.00")), "to another sheet: the formula and its format", `${await inFile("E3", 2)} ${await textAt(frame, "2:4")}`);
  await frame.evaluate(() => document.querySelector('.sv-tab[title="一月"]').click());
  await shows("1:1", "¥3.00");

  // ---------- a colour on what is not a plain value ----------
  t.check((await cellNow("1:5"))?.uncalculated, "F2: 未计算", JSON.stringify(await cellNow("1:5")));
  await press(t, frame, "1:5");
  t.check((await choose("1:5", "底色", "绿色")) && (await choose("1:5", "对齐", "居中")), "a colour and a place on it");
  t.check((await waitFor(t, async () => (await groundOf("1:5")) === colour("绿色").ground, 6000)) && (await cellNow("1:5")).uncalculated && (await holds("F2", /<f>INDIRECT\("D2"\)<\/f><\/c>/)), "未计算 still, on green", `${await groundOf("1:5")} ${await inFile("F2")}`);
  await press(t, frame, "2:2");
  t.check((await choose("2:2", "底色", "蓝色")) && (await waitFor(t, () => frame.evaluate(() => { const node = document.querySelector(".sv-choose"); return Boolean(node && !node.hidden && node.offsetWidth); }), 3000)), "a cell with a list: its mark stands on the colour");
  await shot(t, "05-colours-on-a-list-and-uncalculated");
  await press(t, frame, "3:3");
  await type("=SUM(B2:B4)*$B$2+B3");
  const open = () => frame.evaluate(() => ({ ground: getComputedStyle(document.querySelector(".sv-field")).backgroundColor, inks: document.querySelectorAll(".sv-field-ink span").length }));
  t.check((await waitFor(t, async () => (await open()).inks >= 3, 3000)) && (await open()).ground === "rgb(226, 239, 218)", "a formula typed on a coloured column: its addresses coloured, on the cell's ground", JSON.stringify(await open()));
  await shot(t, "06-formula-on-a-colour");

  // ---------- a column drawn wider with something open ----------
  await draw("D", 40);
  t.check((await holds("D4", /<f>SUM\(B2:B4\)\*\$B\$2\+B3<\/f>/)) && (await colSaid(138, "D")) && (await fieldOf(frame)) === null, "while a formula is typed: the formula written, then the width", `${await inFile("D4")} ${await colsOf(file)}`);
  t.check(/<col min="4" max="4"[^>]* style="2"/.test(await sheetXml(file)) && (await groundOf("12:3")) === PALE, "the column keeps its colour", /<cols>.*?<\/cols>/.exec(await sheetXml(file))?.[0]);
  await press(t, frame, "3:2");
  await keys(t, "Alt", "ArrowDown");
  const listed = () => frame.evaluate(() => { const node = document.querySelector(".sv-choices"); return Boolean(node && !node.hidden && node.offsetWidth); });
  t.check(await waitFor(t, listed, 3000), "a list open");
  await draw("C", 30);
  t.check((await colSaid(128, "C")) && !(await listed()) && (await textAt(frame, "3:2")) === "交通", "the width; the list away, the cell as it was", `${await colsOf(file)} ${await textAt(frame, "3:2")}`);
  await draw("A", 26);
  t.check((await colSaid(124, "A")) && (await wide("A")) === 124, "a frozen column", await colsOf(file));
  // another program writes while the pointer holds the edge
  await saved();
  const edge = await edgeOf(frame, "B");
  await t.page.mouse.move(edge.x, edge.y);
  await t.page.mouse.down();
  await t.page.mouse.move(edge.x + 20, edge.y + 30, { steps: 4 });
  const others = [...await entriesOf(await bytesOf(file))];
  const { writeFile } = await import("node:fs/promises");
  await writeFile(file, zipBuffer(await Promise.all(others.map(async ([name, entry]) => ({ name, data: name.endsWith("sheet1.xml") ? (await entry.text()).replace(">刘洋<", ">刘小洋<") : await entry.text() })))));
  await pause(1500);
  await t.page.mouse.move(edge.x + 50, edge.y + 30, { steps: 4 });
  await t.page.mouse.up();
  t.check((await colSaid(148, "B")) && (await shows("4:0", "刘小洋")) && /刘小洋/.test(await inFile("A5")), "another program wrote meanwhile: both", `${await colsOf(file)} ${await textAt(frame, "4:0")} ${await saidOf(frame)}`);
  await shot(t, "07-widths");

  // ---------- each kind while another program has it open ----------
  if (process.platform !== "win32") return;
  await saved();
  const held = await holding(file);
  t.check(held.locked, "another program has it open");
  await put("9:0", "先写的字");
  t.check(await waitFor(t, async () => (await lineOf(frame)) !== "", 6000), "held", await lineOf(frame));
  await put("9:1", "=B4+1");
  await press(t, frame, "9:0");
  await keys(t, "Control", "b");
  t.check((await choose("9:0", "底色", "红色")) && (await choose("9:0", "字色", "蓝色")) && (await choose("9:0", "对齐", "右对齐")), "a colour, a place");
  await (await copy("9:0"))("11:0"); // (the look of a cell that is in the file no more than its colour is)
  await press(t, frame, "9:0");
  t.check(await choose("9:0", "底色", "无"), "and none again, after the copy");
  await draw("B", 24);
  await press(t, frame, "9:1");
  await press(t, frame, "12:1", { shift: true });
  await keys(t, "Control", "d");
  await frame.evaluate(() => document.querySelector(".sv-add").click());
  await waitFor(t, () => frame.evaluate(() => Boolean(document.querySelector(".sv-naming input"))), 4000);
  await keys(t, "Enter");
  await pause(500);
  const drawn = async () => {
    const seen = await seenIn(frame);
    return JSON.stringify([...["9:0", "11:0"].map((where) => [seen[where]?.words, seen[where]?.on, seen[where]?.ink]), (await cellNow("11:0")).align, (await cellNow("11:0")).bold, await wide("B")]);
  };
  const before = await drawn();
  t.check((await groundOf("11:0")) !== null && (await wide("B")) === 172 && (await inFile("A10")) === "", "drawn, none of it in the file", before);
  await shot(t, "08-each-kind-held");
  await t.page.reload({ waitUntil: "load" });
  frame = await openBook(t, waitFor, folder, "合用.xlsx");
  t.check(await waitFor(t, async () => (await lineOf(frame)) !== "" && (await drawn()) === before, 10000), "loaded again: all of it stands, waiting", `${await drawn()}\n${before}`);
  await held.free();
  t.check(await waitFor(t, async () => (await entriesOf(await bytesOf(file)).catch(() => new Map())).has("xl/worksheets/sheet3.xml"), 15000), "let go: the last of them, the sheet, is there", `${JSON.stringify(await cardsOf(frame))} ${await saidOf(frame)}`);
  await saved();
  t.check(/先写的字/.test(await inFile("A10")) && /<f>B4\+1<\/f>/.test(await inFile("B10")) && /<f>B7\+1<\/f>/.test(await inFile("B13")) && (await colsOf(file)).includes(`B:${said(172)}`), "words, a formula, its fill, a width", `${await inFile("A10")} ${await inFile("B10")} ${await inFile("B13")} ${await colsOf(file)}`);
  t.check((await styleOf("A12")) !== (await styleOf("A10")) && (await styleOf("A12")) !== "0" && (await drawn()) === before, "in the order they were made: the copy has the colour the cell had then", `${await styleOf("A10")} ${await styleOf("A12")} ${await drawn()}\n${before}`);
  t.check((await cardsOf(frame)).length === 0, "nothing refused", JSON.stringify(await cardsOf(frame)));
  t.check((await textAt(frame, "9:1")) === "¥4.00" && (await textAt(frame, "12:1")) === "¥1.00", "the formulas worked out", `${await textAt(frame, "9:1")} ${await textAt(frame, "12:1")}`);
  await shot(t, "09-written");
}
