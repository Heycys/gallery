import { clip, keys, openBook, pointOf, press, selOf, toastSays, toastText } from "./folder-sheet-view.mjs";
import { cardPress, cardsOf, cellXml, fieldOf, pasteWords, saidOf, sheetXml, shot, started, textAt } from "./folder-sheet-edit.mjs";

// Formulas on an Excel workbook's page (docs/folders.md "Editing a workbook", XE6: src/editor/page/sheet-view/ formula.mjs, formula-words.mjs,
// acts.mjs), each looked for in the file itself:
// folderSheetFormula: a formula typed: the functions offered (by their names, by what they do), Tab takes one; a cell pressed, a range dragged,
//   a column's letter, the arrows put the address in; each address in its colour, its cells framed in it; F4; a sheet's, a table's and a column's
//   name; signs of a Chinese input method; a mistake selected and said, the words kept, by a press elsewhere on a card and opened again; one
//   Gallery does not work out: 未计算; a key pressed as fast as it comes after Enter.
// folderSheetFill: Ctrl+D and Ctrl+R with formulas, their references moved, the fixed ones left; copied inside the workbook, to another sheet, the
//   format with it; one that shows nothing; cut (each goes on reading what it read); pasted from elsewhere, what is none here left as text; each one
//   step to undo.
// GALLERY_XLSX_SHOTS=<folder> takes the pictures, light and dark, at 1536 by 864 and 1.25.

const offersOf = (frame) => frame.evaluate(() => {
  const card = document.querySelector(".sv-offers");
  return !card || card.hidden ? null : { list: [...card.children].map((row) => row.innerText.replace(/\s+/g, " ")), lit: [...card.children].findIndex((row) => row.getAttribute("aria-selected") === "true") };
});
// The addresses of the open formula as they are coloured, and the frames on the sheet.
const drawnOf = (frame) => frame.evaluate(() => {
  const tone = (node) => /sv-tone-(\d)/.exec(node.className)?.[1] ?? null;
  const ink = document.querySelector(".sv-field-ink");
  const cells = [...document.querySelectorAll(".sv-cell")].map((node) => [node.dataset.at, node.getBoundingClientRect()]);
  const nearest = (x, y) => cells.find(([, box]) => x >= box.left - 1 && x <= box.right && y >= box.top - 1 && y <= box.bottom)?.[0];
  return {
    ink: ink && !ink.hidden ? [...ink.querySelectorAll("span")].map((node) => [node.textContent, tone(node)]) : null,
    frames: [...document.querySelectorAll(".sv-ref")].map((node) => {
      const box = node.getBoundingClientRect();
      return `${nearest(box.left + 3, box.top + 3)}-${nearest(box.right - 3, box.bottom - 3)} ${tone(node)}`;
    }).sort(),
  };
});
const valueOf = async (frame) => (await fieldOf(frame))?.value ?? null;
async function drag(t, frame, from, to) {
  const [a, b] = [await pointOf(frame, from), await pointOf(frame, to)];
  await t.page.mouse.move(a.x, a.y);
  await t.page.mouse.down();
  await t.page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 3 });
  await t.page.mouse.move(b.x, b.y, { steps: 3 });
  await t.page.mouse.up();
}
async function headPoint(frame, selector) {
  const own = await (await frame.frameElement()).boundingBox();
  const at = await frame.evaluate((selector) => { const { left, top, width, height } = document.querySelector(selector).getBoundingClientRect(); return { x: left + width / 2, y: top + height / 2 }; }, selector);
  return { x: own.x + at.x, y: own.y + at.y };
}

export async function folderSheetFormula(t, helpers) {
  const { waitFor } = helpers;
  const at = await started(t, helpers);
  if (!at) return;
  const { frame, file, holds, shows, inFile } = at;
  const offered = (test) => waitFor(t, async () => test(await offersOf(frame)), 5000);
  const type = (words) => t.page.keyboard.type(words);

  // ---------- the names offered, the cells pressed ----------
  await press(t, frame, "14:2");
  await type("=su");
  t.check(await offered((now) => now?.lit === 0 && now.list[0] === "SUM 求和"), "=su: SUM first, what it does beside it", JSON.stringify(await offersOf(frame)));
  await shot(t, "30-offers");
  await keys(t, "Tab");
  t.check((await valueOf(frame)) === "=SUM(" && !(await offersOf(frame)), "Tab: taken, its bracket open", await valueOf(frame));
  await drag(t, frame, "1:2", "4:2");
  t.check((await valueOf(frame)) === "=SUM(C2:C5", "cells dragged over: their address", await valueOf(frame));
  t.check((await fieldOf(frame))?.focused, "the field has the keys still");
  await press(t, frame, "3:2");
  t.check((await valueOf(frame)) === "=SUM(C4", "another press: that one in its place", await valueOf(frame));
  await press(t, frame, "9:2", { shift: true });
  t.check((await valueOf(frame)) === "=SUM(C4:C10", "Shift and a press: as far as that", await valueOf(frame));
  await type(")*$C$2-");
  await keys(t, "ArrowUp");
  t.check((await valueOf(frame)) === "=SUM(C4:C10)*$C$2-C14", "an arrow after a sign: the cell beside the formula's", await valueOf(frame));
  await keys(t, "ArrowLeft");
  await t.page.keyboard.down("Shift");
  await keys(t, "ArrowUp");
  await t.page.keyboard.up("Shift");
  t.check((await valueOf(frame)) === "=SUM(C4:C10)*$C$2-B13:B14", "the arrows go on from it, with Shift a range", await valueOf(frame));
  const drawn = await drawnOf(frame);
  t.check(JSON.stringify(drawn.ink) === JSON.stringify([["C4:C10", "0"], ["$C$2", "1"], ["B13:B14", "2"]]), "each address in a colour of its own", JSON.stringify(drawn.ink));
  t.check(JSON.stringify(drawn.frames) === JSON.stringify(["12:1-13:1 2", "1:2-1:2 1", "3:2-9:2 0"]), "its cells framed in it", JSON.stringify(drawn.frames));
  await shot(t, "31-colours");
  for (let left = 0; left < "-B13:B14".length; left += 1) await keys(t, "Backspace");
  await keys(t, "Enter");
  t.check(await holds("C15", /<f>SUM\(C4:C10\)\*\$C\$2<\/f><v>\d+<\/v>/), "written, with its result", await inFile("C15"));
  t.check((await selOf(frame)) === "15:2:15:2" && !(await fieldOf(frame)), "Enter: closed, the cell below", await selOf(frame));
  t.check((await drawnOf(frame)).frames.length === 0, "the frames gone with it");
  t.check(await shows("14:2", "11550000"), "shown", await textAt(frame, "14:2"));

  // ---------- a column's letter, F4, what a function does as its name ----------
  await type("=求平均");
  t.check(await offered((now) => now?.list[0]?.startsWith("AVERAGE ")), "求平均: AVERAGE", JSON.stringify(await offersOf(frame)));
  await keys(t, "Enter");
  const letter = await headPoint(frame, '.sv-col[data-p="3"]');
  await t.page.mouse.click(letter.x, letter.y);
  t.check((await valueOf(frame)) === "=AVERAGE(D:D", "a column's letter pressed: the column", await valueOf(frame));
  await type(")+C2");
  await keys(t, "F4");
  t.check((await valueOf(frame)) === "=AVERAGE(D:D)+$C$2", "F4: fixed", await valueOf(frame));
  await keys(t, "F4");
  await keys(t, "F4");
  await keys(t, "F4");
  await keys(t, "Enter");
  t.check(await holds("C16", /<f>AVERAGE\(D:D\)\+C2<\/f>/), "written", await inFile("C16"));

  // ---------- an input method's signs, and the formula as it is opened again ----------
  await press(t, frame, "16:2");
  await type("＝sum（c2：c4，10）");
  t.check((await drawnOf(frame)).ink?.[0]?.[0] === "c2：c4", "（，） typed as they come: an address all the same", JSON.stringify(await drawnOf(frame)));
  await keys(t, "Enter");
  t.check(await holds("C17", /<f>SUM\(C2:C4,10\)<\/f>/), "the plain ones in the file", await inFile("C17"));
  await press(t, frame, "16:2");
  await keys(t, "F2");
  t.check(await waitFor(t, async () => (await valueOf(frame)) === "=SUM(C2:C4,10)", 3000), "opened again: as Excel has it", await valueOf(frame));
  t.check((await drawnOf(frame)).ink?.[0]?.[0] === "C2:C4", "in its colours", JSON.stringify(await drawnOf(frame)));
  await keys(t, "Escape");

  // ---------- a mistake: where it is, the words kept ----------
  await press(t, frame, "17:2");
  await type("=SUMM(C2:C4)+1");
  await keys(t, "Enter");
  t.check(await waitFor(t, async () => (await saidOf(frame)).includes("没有 SUMM 这个函数"), 4000), "no such function: said", await saidOf(frame));
  const wrong = await fieldOf(frame);
  t.check(wrong?.value.slice(wrong.start, wrong.end) === "SUMM" && wrong.focused, "it is selected in the field", JSON.stringify(wrong));
  await shot(t, "32-mistake");
  await type("SUM");
  await keys(t, "Escape");
  if (!(await fieldOf(frame))) t.check(false, "Esc with names offered put the field away");
  await keys(t, "Enter");
  t.check(await holds("C18", /<f>SUM\(C2:C4\)\+1<\/f>/), "put right, written", await inFile("C18"));
  // Left by a press elsewhere (a formula that is complete): on a card, and back in the cell from there.
  await press(t, frame, "18:2");
  await type("=SUMM(C2)");
  await press(t, frame, "18:0");
  t.check(await waitFor(t, async () => (await cardsOf(frame)).some((words) => words.includes("没有 SUMM 这个函数") && words.includes("=SUMM(C2)")), 6000), "a press elsewhere: the words on a card, and why", JSON.stringify(await cardsOf(frame)));
  await shot(t, "33-card");
  await cardPress(frame, "接着改");
  t.check(await waitFor(t, async () => (await valueOf(frame)) === "=SUMM(C2)", 3000), "接着改: open again with them", await valueOf(frame));
  const again = await fieldOf(frame);
  t.check(again?.value.slice(again.start, again.end) === "SUMM", "the mistake selected", JSON.stringify(again));
  await keys(t, "Escape");
  t.check(!(await fieldOf(frame)) && !/<f>/.test(await inFile("C19")), "Esc: nothing written", await inFile("C19"));

  // ---------- another sheet, one not worked out here, a key as fast as it comes ----------
  await press(t, frame, "18:3");
  await type("=汇");
  t.check(await offered((now) => now?.list[0] === "汇总 工作表"), "a sheet's name", JSON.stringify(await offersOf(frame)));
  await keys(t, "Tab");
  await type("B1/2");
  await t.page.keyboard.press("Enter");
  await t.page.keyboard.type("7");
  await keys(t, "Enter");
  t.check(await holds("D19", /<f>汇总!B1\/2<\/f><v>[\d.]+<\/v>/), "another sheet's cell", await inFile("D19"));
  t.check(await holds("D20", /<v>7<\/v>/), "a key pressed right after Enter: the next cell's", await inFile("D20"));
  await press(t, frame, "19:3");
  await type("=SUM(");
  const tab = await headPoint(frame, '.sv-tab[data-sheet="1"]');
  await t.page.mouse.click(tab.x, tab.y);
  t.check((await valueOf(frame)) === "=SUM(汇总!" && (await textAt(frame, "0:0")) === "门店" && (await saidOf(frame)).includes("接着打「汇总」里的单元格"), "another sheet's tab pressed: its name put in, this sheet still shown", `${await valueOf(frame)} ${await saidOf(frame)}`);
  await shot(t, "36-sheet");
  await type("B1:B2)");
  await keys(t, "Enter");
  t.check(await holds("D20", /<f>SUM\(汇总!B1:B2\)<\/f><v>[\d.]+<\/v>/), "with the cells typed after it", await inFile("D20"));
  await frame.evaluate(() => document.querySelector('.sv-tab[data-sheet="1"]').click());
  t.check(await waitFor(t, async () => (await textAt(frame, "0:0")) === "一月合计", 5000), "the tab is a tab again");
  await frame.evaluate(() => document.querySelector('.sv-tab[data-sheet="0"]').click());
  await waitFor(t, async () => (await textAt(frame, "0:0")) === "门店", 5000);
  await press(t, frame, "20:3");
  await type("=NOW()");
  await keys(t, "Enter");
  t.check((await holds("D21", /<f>NOW\(\)<\/f><\/c>/)) && (await shows("20:3", "未计算")), "one Gallery does not work out: written, 未计算", `${await inFile("D21")} ${await textAt(frame, "20:3")}`);
  await shot(t, "34-uncalculated");

  // ---------- a workbook with a table, a name, a hidden row ----------
  const stock = `${at.folder.root}/库存.xlsx`;
  const inStock = async (ref) => cellXml(await sheetXml(stock), ref);
  const other = await openBook(t, waitFor, at.folder, "库存.xlsx");
  await press(t, other, "18:7");
  await type("=SUM(sales");
  t.check(await waitFor(t, async () => (await offersOf(other))?.list[0] === "SalesTable 表格", 6000), "a table's name", JSON.stringify(await offersOf(other)));
  await keys(t, "Tab");
  await type("[数");
  t.check(await waitFor(t, async () => (await offersOf(other))?.list[0] === "数量 列", 3000), "its columns after [", JSON.stringify(await offersOf(other)));
  await shot(t, "35-columns");
  await keys(t, "Enter");
  await type(")*rat");
  t.check(await waitFor(t, async () => (await offersOf(other))?.list.includes("Rate 名称"), 3000), "a name of the workbook", JSON.stringify(await offersOf(other)));
  await keys(t, "Tab");
  await type("+sum(");
  await drag(t, other, "7:2", "8:2");
  t.check((await valueOf(other)) === "=SUM(SalesTable[数量])*Rate+sum(C8:C10", "a range over a hidden row: the sheet's own rows", await valueOf(other));
  await type(")");
  await keys(t, "Enter");
  t.check(await waitFor(t, async () => /<f>SUM\(SalesTable\[数量\]\)\*Rate\+SUM\(C8:C10\)<\/f>/.test(await inStock("H20")), 8000), "written", await inStock("H20"));
}

export async function folderSheetFill(t, helpers) {
  const { waitFor } = helpers;
  const at = await started(t, helpers);
  if (!at) return;
  const { frame, file, holds, shows, inFile } = at;
  const type = (words) => t.page.keyboard.type(words);
  // ---------- filled down and right: what is not fixed moves along ----------
  await press(t, frame, "1:6");
  await type("=C2/$C$12");
  await keys(t, "Enter");
  t.check(await holds("G2", /<f>C2\/\$C\$12<\/f><v>[\d.]+<\/v>/), "one typed", await inFile("G2"));
  await press(t, frame, "1:6");
  await press(t, frame, "10:6", { shift: true });
  await keys(t, "Control", "d");
  t.check((await holds("G11", /<f>C11\/\$C\$12<\/f><v>[\d.]+<\/v>/)) && /<f>C7\/\$C\$12<\/f>/.test(await inFile("G7")), "Ctrl+D: each its own row, the total's cell fixed", `${await inFile("G7")} ${await inFile("G11")}`);
  t.check(await waitFor(t, () => toastSays(t, "已向下填充 9 行"), 3000), "said", await toastText(t));
  await shot(t, "40-filled");
  await press(t, frame, "1:5");
  await press(t, frame, "2:7", { shift: true });
  await keys(t, "Control", "r");
  t.check((await holds("G2", /<f>D2\*2<\/f>/)) && (await holds("H3", /<f>E3\*2<\/f>/)), "Ctrl+R: each its own column", `${await inFile("G2")} ${await inFile("H3")}`);
  await keys(t, "Control", "z");
  t.check((await holds("G2", /<f>C2\/\$C\$12<\/f>/)) && (await holds("H3", /^$|\/>$/)), "Ctrl+Z: one step", `${await inFile("G2")} ${await inFile("H3")}`);

  // ---------- copied inside the workbook ----------
  await press(t, frame, "11:2");
  const total = await clip(frame);
  await press(t, frame, "11:3");
  await pasteWords(frame, total.plain, total.html);
  t.check(await holds("D12", /<c r="D12" s="4"><f>SUM\(D2:D11\)<\/f><v>[\d.]+<\/v>/), "copied to the next column: its sum, its number format with it", await inFile("D12"));
  await frame.evaluate(() => document.querySelector('.sv-tab[data-sheet="1"]').click());
  await waitFor(t, async () => (await textAt(frame, "0:0")) === "一月合计", 5000);
  await press(t, frame, "0:1");
  const other = await clip(frame);
  await press(t, frame, "5:1");
  await pasteWords(frame, other.plain, other.html);
  t.check(await holds("B6", /<f>SUM\(一月!C7:C16\)<\/f>/, 2), "one of another sheet's cells: moved along in that sheet", await inFile("B6", 2));
  await frame.evaluate(() => document.querySelector('.sv-tab[data-sheet="0"]').click());
  await waitFor(t, async () => (await textAt(frame, "0:0")) === "门店", 5000);
  // One that shows nothing.
  await press(t, frame, "1:8");
  await type('=IF(C2>0,"",1)');
  await keys(t, "Enter");
  await holds("I2", /<f>IF/);
  await press(t, frame, "1:8");
  const nothing = await clip(frame);
  await press(t, frame, "2:8");
  await pasteWords(frame, nothing.plain, nothing.html);
  t.check(nothing.plain === "" && (await holds("I3", /<f>IF\(C3&gt;0,"",1\)<\/f>/)), "a formula that shows nothing goes as the formula it is", `${JSON.stringify(nothing)} ${await inFile("I3")}`);

  // ---------- cut: it goes on reading what it read ----------
  await press(t, frame, "2:5");
  await press(t, frame, "2:6", { shift: true });
  const cut = await clip(frame, "cut");
  t.check(await holds("F3", /^$|\/>$/), "cut: gone here", await inFile("F3"));
  await press(t, frame, "16:5");
  await pasteWords(frame, cut.plain, cut.html);
  t.check((await holds("F17", /<f>C3\*2<\/f>/)) && (await holds("G17", /<f>C3\/\$C\$12<\/f>/)), "put elsewhere: the same cells read", `${await inFile("F17")} ${await inFile("G17")}`);
  await press(t, frame, "16:5");
  const out = await clip(frame, "cut");
  await holds("F17", /^$|\/>$/);
  await frame.evaluate(() => document.querySelector('.sv-tab[data-sheet="1"]').click());
  await waitFor(t, async () => (await textAt(frame, "0:0")) === "一月合计", 5000);
  await press(t, frame, "8:1");
  await pasteWords(frame, out.plain, out.html);
  t.check(await holds("B9", /<f>一月!C3\*2<\/f>/, 2), "on another sheet: by the sheet's name", await inFile("B9", 2));

  // ---------- from elsewhere ----------
  await press(t, frame, "11:0");
  await pasteWords(frame, "=B1*2\t=WEBSERVICE(\"x\")\n=[1]S!A1\t3");
  t.check((await holds("A12", /<f>B1\*2<\/f>/, 2)) && /WEBSERVICE/.test(await inFile("B12", 2)) && !/<f>/.test(await inFile("B12", 2)) && !/<f>/.test(await inFile("A13", 2)), "a formula as typed; one that is none here as its words", `${await inFile("A12", 2)} ${await inFile("B12", 2)} ${await inFile("A13", 2)}`);
  t.check(await waitFor(t, () => toastSays(t, "其中 2 格的公式这里用不了"), 3000), "and that is said", await toastText(t));
  await shot(t, "41-pasted-as-text");
}
