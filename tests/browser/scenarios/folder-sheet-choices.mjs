import fs from "node:fs/promises";
import path from "node:path";
import { book, inl, num, row, ws } from "../../fixtures/xlsx/book.mjs";
import { zipBuffer } from "../../fixtures/xlsx/zipwrite.mjs";
import { typePinyin } from "../ime-keys.mjs";
import { docRow } from "./folder-data.mjs";
import { cardPress, cardsOf, cellXml, fieldOf, pasteWords, saidOf, sheetXml, shot, textAt } from "./folder-sheet-edit.mjs";
import { keys, openBook, pause, press, selOf } from "./folder-sheet-view.mjs";
import { addByCommand } from "./folder-sidebar.mjs";

// The rules a workbook sets for its cells, on its page (docs/folders.md "The rules of cells", "The choices of a cell"; XE7:
// src/editor/page/sheet-view/choices.mjs, ruled.mjs, src/server/sheet-rules.mjs), each change looked for in the file:
// folderSheetChoices: the mark at the right of a cell with a list, gone from one without; the list by the mark, Alt+↓ and typing, taken by a
//   press, Enter and Tab, Esc leaving the cell as it was; what is typed narrowing it, an input method's word too (nothing narrowed while
//   it composes); words on no list said under the field, which stays; one step to undo; 10,000 entries with a few rows drawn, scrolled and
//   narrowed; the workbook's own hint beside the cell; a number out of its limits on a card with the workbook's words, gone on with; a
//   rule that only warns asked and written; one nobody judges written and said; a pasted block with one cell wrong not written at all.
// GALLERY_XLSX_SHOTS=<folder> takes the pictures, light and dark, at 1536 by 864 and 1.25.

const LONG = 10_000;
export function claimsBook() {
  const on = 'allowBlank="1" showInputMessage="1" showErrorMessage="1"';
  const rule = (attributes, f1, f2 = "") => `<dataValidation ${attributes}><formula1>${f1}</formula1>${f2 ? `<formula2>${f2}</formula2>` : ""}</dataValidation>`;
  const rules = [
    rule(`type="list" ${on} promptTitle="部门" prompt="从名单里选，名单在隐藏的表「名单」里" sqref="B2:B40"`, "部门"),
    rule(`type="list" ${on} errorTitle="类别不对" error="请选交通、住宿、餐饮或其他" sqref="C2:C40"`, '"交通,住宿,餐饮,其他"'),
    rule(`type="decimal" ${on} errorTitle="金额" error="单笔不超过 5000，超过的分开报" sqref="D2:D40"`, "1", "5000"),
    rule(`type="list" errorStyle="warning" ${on} error="一般填是或否" sqref="E2:E40"`, '"是,否"'),
    rule(`type="custom" ${on} sqref="F2:F40"`, "LEN(F2)&gt;3"),
    rule(`type="list" ${on} sqref="G2:G40"`, "门店"),
  ];
  const data = [["研发部", "交通", 86.5, "是", "BX-001"], ["市场部", "住宿", 420, "否", "BX-002"], ["研发部", "餐饮", 138, "是", "BX-003"], ["行政部", "其他", 59, "否", "BX-004"]];
  const claims = ws([
    row(1, ["报销人", "部门", "类别", "金额", "已垫付", "编号", "门店"].map((word, at) => inl(`${"ABCDEFG"[at]}1`, word, 5))),
    ...data.map(([part, kind, sum, paid, code], at) => row(at + 2, [inl(`A${at + 2}`, ["张敏", "李强", "王芳", "赵磊"][at]), inl(`B${at + 2}`, part), inl(`C${at + 2}`, kind), num(`D${at + 2}`, sum, 4), inl(`E${at + 2}`, paid), inl(`F${at + 2}`, code), inl(`G${at + 2}`, `门店 ${at + 1}`)])),
  ].join(""), { head: '<cols><col min="1" max="7" width="13" customWidth="1"/></cols>', tail: `<dataValidations count="${rules.length}">${rules.join("")}</dataValidations>` });
  const PARTS = ["研发部", "市场部", "行政部", "财务部", "人力资源部"];
  const lists = ws(Array.from({ length: LONG }, (_, at) => row(at + 1, [...(at < PARTS.length ? [inl(`A${at + 1}`, PARTS[at])] : []), inl(`B${at + 1}`, `门店 ${at + 1}`)])).join(""));
  return zipBuffer(book({
    sheets: [{ name: "报销", xml: claims }, { name: "名单", xml: lists, state: "hidden" }],
    bookExtra: `<definedNames><definedName name="部门">名单!$A$1:$A$${PARTS.length}</definedName><definedName name="门店">名单!$B$1:$B$${LONG}</definedName></definedNames>`,
  }));
}

/** The list as it stands: { rows (the entries drawn), lit, note, tall (the px its rows would have), top }, or null. */
const listNow = (frame) => frame.evaluate(() => {
  const card = document.querySelector(".sv-choices");
  if (!card || card.hidden || !card.offsetWidth) return null;
  const note = card.querySelector(".sv-choices-note");
  const list = card.querySelector(".sv-choices-list");
  const rows = [...card.querySelectorAll(".sv-choices-row")].sort((a, b) => a.dataset.row - b.dataset.row);
  const { left, top, right, bottom } = card.getBoundingClientRect();
  return { rows: list.hidden ? [] : rows.map((node) => node.textContent), lit: card.querySelector('.sv-choices-row[aria-selected="true"]')?.textContent ?? null, note: note.hidden ? "" : note.textContent, tall: list.scrollHeight, box: [left, top, right, bottom], inside: left >= 0 && top >= 0 && right <= innerWidth && bottom <= innerHeight };
});
const boxOf = (frame, selector) => frame.evaluate((selector) => {
  const node = document.querySelector(selector);
  if (!node || node.hidden || !node.offsetWidth) return null;
  const { left, top, right, bottom } = node.getBoundingClientRect();
  return { left, top, right, bottom, text: node.textContent };
}, selector);

export async function folderSheetChoices(t, helpers) {
  const { openHome, waitFor, workbenchPost } = helpers;
  if (process.env.GALLERY_XLSX_SHOTS) await t.page.setViewport({ width: 1536, height: 864, deviceScaleFactor: 1.25 });
  const root = path.join(t.root, "books-choices");
  await fs.mkdir(root, { recursive: true });
  const file = path.join(root, "报销.xlsx");
  await fs.writeFile(file, claimsBook());
  const folder = { root, id: null };
  await openHome(t);
  t.check((await addByCommand(t, workbenchPost, folder)).status === 200, "registered");
  await openHome(t);
  t.check(await waitFor(t, () => t.page.evaluate((selector) => Boolean(document.querySelector(selector)), docRow(folder, "报销.xlsx")), 10000), "listed");
  const frame = await openBook(t, waitFor, folder, "报销.xlsx");
  t.check(Boolean(frame), "报销.xlsx opened", JSON.stringify(openBook.seen));
  if (!frame) return;
  const inFile = async (ref) => cellXml(await sheetXml(file).catch(() => ""), ref);
  const holds = (ref, wanted) => waitFor(t, async () => wanted.test(await inFile(ref)), 8000);
  const shows = (at, wanted) => waitFor(t, async () => (await textAt(frame, at)) === wanted, 6000);
  const listed = (test, ms = 5000) => waitFor(t, async () => { const now = await listNow(frame); return Boolean(now) && test(now); }, ms);
  const gone = () => waitFor(t, async () => !(await listNow(frame)) && !(await fieldOf(frame)), 3000);
  const marked = () => waitFor(t, async () => Boolean(await boxOf(frame, ".sv-choose")), 5000);
  const markPress = async () => {
    const at = await boxOf(frame, ".sv-choose");
    const box = await (await frame.frameElement()).boundingBox();
    await t.page.mouse.click(box.x + (at.left + at.right) / 2, box.y + (at.top + at.bottom) / 2);
  };
  const rowPress = async (words) => {
    const at = await frame.evaluate((words) => { const node = [...document.querySelectorAll(".sv-choices-row")].find((one) => one.textContent === words); if (!node) return null; const { left, top, width, height } = node.getBoundingClientRect(); return { x: left + width / 2, y: top + height / 2 }; }, words);
    const box = await (await frame.frameElement()).boundingBox();
    if (at) await t.page.mouse.click(box.x + at.x, box.y + at.y);
    return Boolean(at);
  };

  // ---------- the mark ----------
  await press(t, frame, "1:0");
  await pause(500);
  t.check(!(await boxOf(frame, ".sv-choose")), "a cell with no list: no mark");
  await press(t, frame, "1:2");
  t.check(await marked(), "a cell with a list: a mark");
  const mark = await boxOf(frame, ".sv-choose");
  const cell = await boxOf(frame, '.sv-cell[data-at="1:2"]');
  t.check(mark && cell && mark.left >= cell.right - 1 && mark.left < cell.right + 6 && mark.top >= cell.top - 1 && mark.bottom <= cell.bottom + 1, "at its right, in its row", JSON.stringify([mark, cell]));
  await shot(t, "01-mark");
  await markPress();
  t.check(await listed(({ rows, lit }) => rows.join() === "交通,住宿,餐饮,其他" && lit === "交通"), "pressed: the list, the cell's own entry lit", JSON.stringify(await listNow(frame)));
  t.check((await fieldOf(frame))?.focused === true, "the focus in the cell", JSON.stringify(await fieldOf(frame)));
  await shot(t, "02-list");
  t.check(await rowPress("住宿"), "住宿 pressed");
  t.check((await gone()) && (await shows("1:2", "住宿")) && (await selOf(frame)) === "1:2:1:2", "taken, the cell still chosen", `${await textAt(frame, "1:2")} ${await selOf(frame)}`);
  t.check(await holds("C2", />住宿</), "in the file", await inFile("C2"));
  await keys(t, "Control", "z");
  t.check(await holds("C2", />交通</), "Ctrl+Z: as it was", await inFile("C2"));
  await markPress();
  await listed(({ rows }) => rows.length === 4);
  await markPress();
  t.check(await waitFor(t, async () => !(await listNow(frame)), 3000), "the mark pressed again: the list away");
  await keys(t, "Escape");
  t.check(await gone(), "Esc: the cell closed");

  // ---------- Alt+↓, the arrows, Esc ----------
  await press(t, frame, "2:2");
  await keys(t, "Alt", "ArrowDown");
  t.check(await listed(({ lit }) => lit === "住宿"), "Alt+↓: the list", JSON.stringify(await listNow(frame)));
  await keys(t, "ArrowDown");
  await keys(t, "ArrowDown");
  t.check((await listNow(frame))?.lit === "其他", "↓ ↓: two on", JSON.stringify(await listNow(frame)));
  await keys(t, "Escape");
  t.check((await gone()) && (await textAt(frame, "2:2")) === "住宿", "Esc: as it was", await textAt(frame, "2:2"));
  await keys(t, "Alt", "ArrowDown");
  await listed(({ rows }) => rows.length === 4);
  await keys(t, "ArrowDown");
  await keys(t, "Enter");
  t.check((await shows("2:2", "餐饮")) && (await selOf(frame)) === "2:2:2:2" && (await holds("C3", />餐饮</)), "Enter takes the one lit", `${await textAt(frame, "2:2")} ${await selOf(frame)}`);

  // ---------- typing ----------
  await press(t, frame, "5:2");
  await marked();
  await t.page.keyboard.type("饮");
  t.check(await listed(({ rows, lit }) => rows.join() === "餐饮" && lit === "餐饮"), "typing opens it narrowed", JSON.stringify(await listNow(frame)));
  await shot(t, "03-narrowed");
  await keys(t, "Enter");
  t.check((await shows("5:2", "餐饮")) && (await selOf(frame)) === "6:2:6:2" && (await holds("C6", />餐饮</)), "Enter takes it and goes down", `${await textAt(frame, "5:2")} ${await selOf(frame)}`);
  await marked();
  await t.page.keyboard.type("清单外项目");
  t.check(await listed(({ rows, note }) => !rows.length && note.includes("清单里没有「清单外项目」")), "nothing like it: said in the list", JSON.stringify(await listNow(frame)));
  await keys(t, "Enter");
  t.check((await waitFor(t, async () => (await saidOf(frame)).includes("清单里没有「清单外项目」"), 3000)) && (await fieldOf(frame))?.value === "清单外项目", "Enter: why, and the words stay", `${await saidOf(frame)} ${JSON.stringify(await fieldOf(frame))}`);
  t.check(!(await listNow(frame)), "said once: the empty list is away", JSON.stringify(await listNow(frame)));
  await shot(t, "04-not-listed");
  await keys(t, "Alt", "ArrowDown");
  t.check(await listed(({ rows }) => rows.length === 4), "Alt+↓: all of the list again", JSON.stringify(await listNow(frame)));
  const [under, says] = [(await listNow(frame)).box, await boxOf(frame, ".sv-say")];
  t.check(Boolean(says) && (says.bottom <= under[1] || says.top >= under[3]), "the sentence and the list beside each other, neither over the other", JSON.stringify([says, under]));
  await shot(t, "04b-list-and-sentence");
  await keys(t, "Control", "a");
  await t.page.keyboard.type("其");
  await listed(({ lit }) => lit === "其他");
  await keys(t, "Tab");
  t.check((await holds("C7", />其他</)) && (await selOf(frame)) === "6:3:6:3", "typed over, Tab takes it and goes right", `${await inFile("C7")} ${await selOf(frame)}`);
  // An input method: composed in the cell, then in the open field, nothing narrowed till the word is chosen.
  await press(t, frame, "7:1");
  await marked();
  await typePinyin(t.page, "cai", "财", { frame });
  t.check(await listed(({ rows, lit }) => rows.join() === "财务部" && lit === "财务部"), "an input method's word narrows it", JSON.stringify(await listNow(frame)));
  await keys(t, "Escape");
  await keys(t, "Alt", "ArrowDown");
  await listed(({ rows }) => rows.length === 5);
  const during = [];
  await typePinyin(t.page, "ren", "人", { frame, during: async () => during.push((await listNow(frame))?.rows.length) });
  t.check(during.length === 3 && during.every((count) => count === 5), "not while it composes", JSON.stringify(during));
  t.check(await listed(({ rows }) => rows.join() === "人力资源部"), "then by the word", JSON.stringify(await listNow(frame)));
  await keys(t, "Enter");
  t.check(await holds("B8", />人力资源部</), "written", await inFile("B8"));

  // ---------- the workbook's own hint ----------
  await press(t, frame, "9:1");
  t.check(await waitFor(t, async () => (await boxOf(frame, ".sv-hint"))?.text.includes("从名单里选"), 5000), "the workbook's hint beside the cell", JSON.stringify(await boxOf(frame, ".sv-hint")));
  await shot(t, "05-hint");
  await press(t, frame, "9:0");
  t.check(await waitFor(t, async () => !(await boxOf(frame, ".sv-hint")) && !(await boxOf(frame, ".sv-choose")), 3000), "gone with the cell");

  // ---------- ten thousand entries ----------
  await press(t, frame, "5:6");
  await marked();
  await keys(t, "Alt", "ArrowDown");
  t.check(await listed(({ rows, tall }) => rows.length > 5 && tall > LONG * 28), "10,000 entries", JSON.stringify(await listNow(frame)));
  const drawn = await frame.evaluate(() => document.querySelectorAll(".sv-choices-row").length);
  t.check(drawn < 40, "a few rows of them drawn", String(drawn));
  await shot(t, "06-long");
  await frame.evaluate(() => { document.querySelector(".sv-choices-list").scrollTop = 28 * 5000; });
  t.check(await listed(({ rows }) => rows.includes("门店 5001")), "scrolled to the middle", JSON.stringify(await listNow(frame)));
  await t.page.keyboard.type("门店 9999");
  t.check(await listed(({ rows, lit }) => rows.join() === "门店 9999" && lit === "门店 9999"), "narrowed to one", JSON.stringify(await listNow(frame)));
  const slowest = await frame.evaluate(async () => {
    const field = document.querySelector(".sv-field");
    let most = 0;
    for (const words of ["门", "门店 ", "门店 1", "门店 12", "店 777", ""]) {
      const start = performance.now();
      field.value = words;
      field.dispatchEvent(new InputEvent("input", { bubbles: true }));
      field.getBoundingClientRect();
      most = Math.max(most, performance.now() - start);
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    return Math.round(most);
  });
  t.check(slowest < 400, "a letter does not hold the page up", `${slowest} ms`);
  await keys(t, "Control", "a");
  await t.page.keyboard.type("门店 9999");
  await keys(t, "Enter");
  t.check(await holds("G6", />门店 9999</), "taken", await inFile("G6"));

  // ---------- a number out of its limits: the workbook's words, and on with it ----------
  await press(t, frame, "5:3");
  await t.page.keyboard.type("99999");
  await keys(t, "Enter");
  t.check(await waitFor(t, async () => (await cardsOf(frame)).some((words) => words.includes("只能填 1 到 5000 的数") && words.includes("单笔不超过 5000") && words.includes("99999")), 6000), "refused on a card: what is allowed, the workbook's words, the reader's", JSON.stringify(await cardsOf(frame)));
  t.check((await inFile("D6")) === "", "not in the file", await inFile("D6"));
  await shot(t, "07-refused");
  t.check(await cardPress(frame, "接着改"), "接着改");
  t.check(await waitFor(t, async () => (await fieldOf(frame))?.value === "99999", 3000), "the cell open with the words", JSON.stringify(await fieldOf(frame)));
  await keys(t, "Backspace");
  await keys(t, "Backspace");
  await keys(t, "Enter");
  t.check((await holds("D6", /<v>999<\/v>/)) && (await cardsOf(frame)).length === 0, "put right, written", `${await inFile("D6")} ${JSON.stringify(await cardsOf(frame))}`);

  // ---------- a rule that only warns; one nobody judges ----------
  await press(t, frame, "5:4");
  await marked();
  await t.page.keyboard.type("也许");
  t.check(await listed(({ lit, note }) => lit === null && note.includes("按 Enter 照写")), "a list that lets others stand says so", JSON.stringify(await listNow(frame)));
  await keys(t, "Enter");
  t.check(await waitFor(t, async () => (await cardsOf(frame)).some((words) => words.includes("只是提醒") && words.includes("照样写进去")), 6000), "asked", JSON.stringify(await cardsOf(frame)));
  await shot(t, "08-asked");
  t.check((await inFile("E6")) === "" && (await cardPress(frame, "照样写进去")) && (await holds("E6", />也许</)), "照样写进去: written", await inFile("E6"));
  await press(t, frame, "5:5");
  await t.page.keyboard.type("ab");
  await keys(t, "Enter");
  t.check((await holds("F6", />ab</)) && (await waitFor(t, async () => (await saidOf(frame)).includes("没有核对：F6"), 4000)), "a rule nobody judges: written, and said", `${await inFile("F6")} ${await saidOf(frame)}`);
  await shot(t, "09-unchecked");

  // ---------- a paste: all of it or none ----------
  await press(t, frame, "11:2");
  await pasteWords(frame, "交通\t100\r\n清单外项目\t200\r\n住宿\t9000\r\n");
  t.check(await waitFor(t, async () => /没有粘贴。.*C13：只能填清单里有的.*D14：只能填 1 到 5000 的数/.test(await saidOf(frame)), 6000), "the first cells and why", await saidOf(frame));
  t.check((await inFile("C12")) === "" && (await inFile("D13")) === "", "none of it in the file", `${await inFile("C12")} ${await inFile("D13")}`);
  await shot(t, "10-paste-refused");
  await press(t, frame, "11:2");
  await pasteWords(frame, "交通\t100\r\n其他\t200\r\n");
  t.check((await holds("C13", />其他</)) && (await holds("D13", /<v>200<\/v>/)), "one that fits: written", `${await inFile("C13")} ${await inFile("D13")}`);
  await press(t, frame, "12:2");
  await keys(t, "Delete");
  t.check(await waitFor(t, async () => !/其他/.test(await inFile("C13")), 8000), "an emptied cell is no mistake", await inFile("C13"));

  // ---------- no room: the list over its cell, the mark inside it ----------
  const lowest = await frame.evaluate(() => {
    const cells = document.querySelector(".sv-scroll, .sv-stage")?.getBoundingClientRect().bottom ?? innerHeight;
    return [...document.querySelectorAll('.sv-cell[data-at$=":2"]')].filter((node) => node.getBoundingClientRect().bottom < Math.min(cells, innerHeight - 50)).map((node) => Number(node.dataset.at.split(":")[0])).sort((a, b) => a - b).at(-1);
  });
  await press(t, frame, `${lowest}:2`);
  t.check(lowest < 40 && (await marked()), "a cell near the window's foot has its mark", String(lowest));
  await keys(t, "Alt", "ArrowDown");
  t.check(await listed(({ rows, inside }) => rows.length === 4 && inside), "its list whole in the window", JSON.stringify(await listNow(frame)));
  const [over, here] = [(await listNow(frame)).box, await boxOf(frame, `.sv-cell[data-at="${lowest}:2"]`)];
  t.check(over[3] <= here.top || over[1] >= here.bottom, "not over the cell", JSON.stringify([over, here]));
  await shot(t, "11-near-the-foot");
  await keys(t, "Escape");
  const size = t.page.viewport();
  const right = (await (await frame.frameElement()).boundingBox()).x + (await boxOf(frame, '.sv-cell[data-at="1:6"]')).right;
  await t.page.setViewport({ ...size, width: Math.round(right) + 14 });
  await pause(400);
  await press(t, frame, "1:6");
  await marked();
  const [inner, edge] = [await boxOf(frame, ".sv-choose"), await boxOf(frame, '.sv-cell[data-at="1:6"]')];
  t.check(inner && inner.right <= edge.right && inner.left > edge.left, "at the window's right edge: inside the cell", JSON.stringify([inner, edge]));
  await shot(t, "12-at-the-edge");
  await t.page.setViewport(size);
}
