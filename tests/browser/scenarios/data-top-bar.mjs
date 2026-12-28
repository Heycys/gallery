import fs from "node:fs/promises";
import path from "node:path";
import { fieldOf, storesBook } from "./folder-sheet-edit.mjs";
import { openBook, press } from "./folder-sheet-view.mjs";
import { shownFrame, sourceFolder } from "./source-view.mjs";

// What a table's page has the top bar say for it (docs/folders.md "The viewer", "A line that does not read"; the user's of 2026-12-28).
// dataBarFind: the search's field in the top bar itself (`.tb-find`), in its button's place, nothing over the table: opened by the
//   button and by Ctrl+F in the table, the words and the rows they leave in it, Enter to the table with the words kept, Esc and
//   ×, an empty one gone as the reader presses elsewhere, no 有 N 行新内容 after it is cleared; beside another page, in a
//   column too narrow for the other tools, still in the bar with its own whole width.
// dataBarFindTyped: Ctrl+F in a workbook and in a CSV and the words after it at once, no key waiting for the one before, at the
//   machine's own speed and with its processor slowed ten times: every letter in the field, an input method's word begun there too,
//   none in a cell, the files as they were.
// dataBarMark: the records that do not read a mark in the top bar, the table right under the bar with them as without: its card on
//   resting there (the focus left where it was) and gone with the pointer, on a press till the next, a line of it the 原文 view at it.

const BAD = [17, 41, 200];
const lines = Array.from({ length: 260 }, (_, at) => `${at + 1},${["上海", "北京", "广州", "深圳"][at % 4]},${(at * 37) % 500},第 ${at + 1} 单`);
for (const n of BAD) lines[n - 1] = `${n},北京,"8"8,引号没写对`;
const ORDERS = `订单,城市,金额,备注\n${lines.join("\n")}\n`;
const FIELD = ".topbar .tb-find input";

const barNow = (t) => t.page.evaluate((selector) => {
  const field = document.querySelector(selector);
  const box = document.querySelector(".topbar .tb-find")?.getBoundingClientRect();
  const bar = document.querySelector(".topbar")?.getBoundingClientRect();
  return { open: Boolean(field), focused: Boolean(field) && document.activeElement === field, words: field?.value ?? null, said: document.querySelector(".topbar .tb-find-said")?.textContent ?? "",
    inside: Boolean(box && bar) && box.top >= bar.top && box.bottom <= bar.bottom && box.left >= bar.left && box.right <= bar.right, width: Math.round(field?.getBoundingClientRect().width ?? 0) };
}, FIELD);
// The first row's first cell, and where it stands under the page's top; anything over the table that is not its head.
const tableNow = (frame) => frame.evaluate(() => ({
  first: document.querySelector('.dv-row[data-place="0"] .dv-cell[data-col="0"]')?.textContent.trim() ?? null,
  top: Math.round(document.querySelector('.dv-row[data-place="0"]')?.getBoundingClientRect().top ?? -1),
  over: [...document.querySelectorAll(".dv-line, .dv-chips-row, .dv-card, .ge-pop, .dv-newer")].filter((node) => node.getBoundingClientRect().height > 0).map((node) => node.className),
  inTable: document.hasFocus() && document.activeElement !== null,
})).catch(() => ({}));
async function findKey(t) {
  await t.page.keyboard.down("Control");
  await t.page.keyboard.press("f");
  await t.page.keyboard.up("Control");
}

export async function dataBarFind(t, { openHome, waitFor, workbenchPost }) {
  const { click, idOf } = await sourceFolder(t, { openHome, workbenchPost }, "顶栏搜索", { "orders.csv": ORDERS, "说明.md": "# 说明\n\n一段话。\n" });
  await click("orders.csv");
  const frame = await shownFrame(t, waitFor, await idOf("orders.csv"));
  if (!frame) return void t.check(false, "the table shows");
  await waitFor(t, async () => (await tableNow(frame)).first === "1", 6000);
  const top = (await tableNow(frame)).top;
  await t.page.click('.topbar .tb-data [data-tool="search"]');
  t.check(await waitFor(t, async () => (await barNow(t)).focused, 4000), "搜索: its field in the top bar, focused", JSON.stringify(await barNow(t)));
  await t.page.keyboard.type("上海");
  t.check(await waitFor(t, async () => (await barNow(t)).said === "63 行", 5000), "上海: 63 rows, said in the field", JSON.stringify(await barNow(t)));
  let table = await tableNow(frame);
  t.check(table.top === top && table.over.length === 0, "nothing over the table, its rows where they were", JSON.stringify({ top, table }));
  t.check((await barNow(t)).inside, "the field inside the bar");
  await t.page.keyboard.press("Enter");
  t.check(await waitFor(t, async () => { const now = await barNow(t); return now.open && !now.focused && now.words === "上海"; }, 3000), "Enter: the table's, the words kept in the field", JSON.stringify(await barNow(t)));
  await findKey(t);
  t.check(await waitFor(t, async () => (await barNow(t)).focused, 3000), "Ctrl+F in the table: the field again");
  await t.page.keyboard.type("没有这个词");
  t.check(await waitFor(t, async () => (await barNow(t)).said === "没有找到", 5000), "none: 没有找到", JSON.stringify(await barNow(t)));
  await t.page.keyboard.press("Escape");
  t.check(await waitFor(t, async () => !(await barNow(t)).open && (await tableNow(frame)).first === "1", 5000), "Esc: the bar as it was, every row");
  await t.sleep(400);
  table = await tableNow(frame);
  t.check(table.over.length === 0, "its rows back are not new ones of the file (no 有 N 行新内容)", JSON.stringify(table));
  // Opened by the key, left empty: a press in the table closes it; with words, × does.
  const box = await (await frame.frameElement()).boundingBox();
  await findKey(t);
  await waitFor(t, async () => (await barNow(t)).focused, 3000);
  await t.page.mouse.click(box.x + 300, box.y + 200);
  t.check(await waitFor(t, async () => !(await barNow(t)).open, 3000), "left empty: gone as the table is pressed");
  await findKey(t);
  await waitFor(t, async () => (await barNow(t)).focused, 3000);
  await t.page.keyboard.type("广州");
  await waitFor(t, async () => (await barNow(t)).said !== "", 5000);
  await t.page.click(".topbar .tb-find-close");
  t.check(await waitFor(t, async () => !(await barNow(t)).open && (await tableNow(frame)).first === "1", 5000), "×: closed, every row");

  // Beside another page in a window of 1100: the other tools in ···, the field in the bar.
  const other = await t.page.$(`.row.folder-doc[data-path="说明.md"]`);
  const at = await other.boundingBox();
  await t.page.keyboard.down("Alt");
  await t.page.mouse.click(at.x + 60, at.y + at.height / 2);
  await t.page.keyboard.up("Alt");
  await t.page.waitForSelector(".topbar.tb-split", { timeout: 8000 });
  await t.page.setViewport({ width: 1100, height: 700 });
  await t.sleep(600);
  await t.page.mouse.click(box.x + 200, box.y + 200);
  await findKey(t);
  t.check(await waitFor(t, async () => (await barNow(t)).focused, 4000), "side by side: Ctrl+F, the field");
  await t.page.keyboard.type("北京");
  await waitFor(t, async () => (await barNow(t)).said !== "", 5000);
  const narrow = await barNow(t);
  const shown = await t.page.evaluate(() => [...document.querySelectorAll('.topbar:has(.tb-find) .tb-data-tool:not([data-tool="search"])')].filter((node) => node.getBoundingClientRect().width > 0).length);
  t.check(narrow.inside && narrow.width >= 100 && shown === 0, "still in the bar, its width its own, the other tools given way", JSON.stringify({ narrow, shown }));
  t.check(t.takeErrors().length === 0, "no page error");
}

export async function dataBarFindTyped(t, { openHome, waitFor, workbenchPost }) {
  const files = { "orders.csv": ORDERS, "门店.xlsx": storesBook() };
  const { folder, root, click, idOf } = await sourceFolder(t, { openHome, workbenchPost }, "接着打字", files);
  const client = await t.page.createCDPSession();
  // A key as a keyboard sends it: not waiting for what the one before it did.
  const key = (type, letter, { text, modifiers = 0, code = `Key${letter.toUpperCase()}`, vk = letter.toUpperCase().charCodeAt(0) } = {}) => client.send("Input.dispatchKeyEvent", { type, key: letter, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers, ...(text ? { text, unmodifiedText: text } : {}) });
  const control = { code: "ControlLeft", vk: 17 };
  const opening = () => [key("rawKeyDown", "Control", { ...control, modifiers: 2 }), key("rawKeyDown", "f", { modifiers: 2 }), key("keyUp", "f", { modifiers: 2 }), key("keyUp", "Control", control)];
  const closed = async () => {
    await t.page.keyboard.press("Escape");
    return waitFor(t, async () => !(await barNow(t)).open, 3000);
  };
  const typedInto = async (name, choose, openCell) => {
    for (const [slow, gap] of [[1, 0], [1, 0], [10, 0], [10, 60]]) {
      await choose();
      await t.sleep(400);
      await client.send("Emulation.setCPUThrottlingRate", { rate: slow });
      const sent = opening();
      for (const letter of "abcdef") {
        if (gap) await t.sleep(gap);
        sent.push(key("keyDown", letter, { text: letter }), key("keyUp", letter));
      }
      await Promise.all(sent);
      await client.send("Emulation.setCPUThrottlingRate", { rate: 1 });
      await waitFor(t, async () => (await barNow(t)).words === "abcdef", 1500);
      const now = await barNow(t);
      t.check(now.focused && now.words === "abcdef" && !(await openCell()), `${name}, ${slow} times slower, ${gap} ms between the keys: every letter in the field, none in a cell`, JSON.stringify({ now, cell: await openCell() }));
      t.check(await closed(), `${name}: Esc, closed`);
    }
    // An input method's word, its first letter right after the key.
    await choose();
    await t.sleep(400);
    const composed = opening();
    for (const pinyin of ["b", "be", "bei"]) composed.push(client.send("Input.imeSetComposition", { text: pinyin, selectionStart: pinyin.length, selectionEnd: pinyin.length }));
    composed.push(client.send("Input.insertText", { text: "北" }));
    await Promise.all(composed);
    await waitFor(t, async () => (await barNow(t)).words === "北", 1500);
    t.check((await barNow(t)).words === "北" && !(await openCell()), `${name}: an input method's word begun at once, whole in the field`, JSON.stringify(await barNow(t)));
    t.check(await closed(), `${name}: closed again`);
  };
  const book = await openBook(t, waitFor, folder, "门店.xlsx");
  if (!book) return void t.check(false, "the workbook shows");
  await typedInto("a workbook", () => press(t, book, "3:1"), () => fieldOf(book));
  await click("orders.csv");
  const table = await shownFrame(t, waitFor, await idOf("orders.csv"));
  if (!table) return void t.check(false, "the table shows");
  await waitFor(t, async () => (await tableNow(table)).first === "1", 6000);
  const at = await table.evaluate(() => { const box = document.querySelector('.dv-row[data-place="3"] .dv-cell[data-col="1"]').getBoundingClientRect(); return { x: box.left + 12, y: box.top + box.height / 2 }; });
  const outer = await (await table.frameElement()).boundingBox();
  await typedInto("a CSV", () => t.page.mouse.click(outer.x + at.x, outer.y + at.y), () => table.evaluate(() => { const node = document.activeElement; return node?.matches("textarea, input") && node.value ? node.value : null; }));
  await t.sleep(600);
  for (const [name, bytes] of Object.entries(files)) t.check((await fs.readFile(path.join(root, name))).equals(Buffer.from(bytes)), `${name}: its bytes as they were`);
  await client.detach();
  t.check(t.takeErrors().length === 0, "no page error");
}

export async function dataBarMark(t, { openHome, waitFor, workbenchPost }) {
  const { click, idOf } = await sourceFolder(t, { openHome, workbenchPost }, "没读懂", { "orders.csv": ORDERS, "clean.csv": "a,b\n1,2\n3,4\n" });
  await click("clean.csv");
  const clean = await shownFrame(t, waitFor, await idOf("clean.csv"));
  if (!clean) return void t.check(false, "the clean table shows");
  await waitFor(t, async () => (await tableNow(clean)).first === "1", 6000);
  await t.sleep(600);
  const bare = await tableNow(clean);
  t.check(!(await t.page.$(".topbar .tb-mark")) && bare.over.length === 0, "a table that reads: no mark, nothing over it", JSON.stringify(bare));
  await click("orders.csv");
  const id = await idOf("orders.csv");
  const frame = await shownFrame(t, waitFor, id);
  if (!frame) return void t.check(false, "the table shows");
  const mark = () => t.page.evaluate(() => document.querySelector(".topbar .tb-mark-label")?.textContent ?? null);
  t.check(await waitFor(t, async () => (await mark()) === "3 处没读懂", 8000), "the mark: 3 处没读懂", String(await mark()));
  const table = await tableNow(frame);
  t.check(table.top === bare.top && table.over.length === 0, "the table right under the bar, as one that reads", JSON.stringify({ bare, table }));
  // Rested on: the card, the focus not taken; left: gone.
  const card = () => t.page.evaluate(() => {
    const node = document.querySelector("body > .bar-mark-card");
    return node ? { words: node.querySelector(".menu-note")?.textContent ?? "", rows: [...node.querySelectorAll(".menu-item")].map((row) => [row.querySelector(".mi-label")?.firstChild?.textContent, row.querySelector(".mi-detail")?.textContent]), focused: node.contains(document.activeElement) } : null;
  });
  const at = await (await t.page.$(".topbar .tb-mark")).boundingBox();
  const rest = () => t.page.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
  await rest();
  t.check(await waitFor(t, async () => Boolean(await card()), 3000), "rested on: its card");
  const said = await card();
  t.check(said?.words.includes("3 处") && !said.focused && JSON.stringify(said.rows) === JSON.stringify(BAD.map((n) => [`原文第 ${n + 1} 行`, lines[n - 1]])), "each line's number and what it holds, the focus not taken", JSON.stringify(said));
  await t.page.mouse.move(at.x - 400, at.y + 300);
  t.check(await waitFor(t, async () => !(await card()), 3000), "the pointer away: gone");
  // Pressed: it stays with the pointer away; pressed again: gone; a line of it: the 原文 view there.
  await t.page.mouse.click(at.x + at.width / 2, at.y + at.height / 2);
  t.check(await waitFor(t, async () => Boolean(await card()), 3000), "pressed: its card");
  await t.page.mouse.move(at.x - 400, at.y + 300);
  await t.sleep(500);
  t.check(Boolean(await card()), "it stays with the pointer away");
  await t.page.mouse.click(at.x + at.width / 2, at.y + at.height / 2);
  t.check(await waitFor(t, async () => !(await card()), 3000), "pressed again: gone");
  await t.page.mouse.click(at.x + at.width / 2, at.y + at.height / 2);
  await waitFor(t, async () => Boolean(await card()), 3000);
  await t.page.evaluate(() => document.querySelectorAll("body > .bar-mark-card .menu-item")[1].click());
  const raw = await shownFrame(t, waitFor, id, "raw");
  if (!raw) return void t.check(false, "its second line pressed: the 原文 view");
  const line = () => raw.evaluate(() => {
    const view = document.querySelector(".cm-content")?.cmTile?.root?.view;
    return view ? view.state.doc.lineAt(view.state.selection.main.from).number : null;
  }).catch(() => null);
  t.check(await waitFor(t, async () => (await line()) === 42, 8000), "its second line pressed: the 原文 view at line 42", String(await line()));
  t.check(t.takeErrors().length === 0, "no page error");
}
