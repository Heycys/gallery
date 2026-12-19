import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { asKind, choose, makeData, open, pressIn } from "./folder-data.mjs";

// A data file's table under the table core's controls (U8 of the unified tables, docs/folders.md "The table's selection" and
// "Changing a data file's structure"): a range selected by a press and Shift (or the pointer dragged), copied as the file's
// words (TSV and an HTML table; rows not read yet read first, 10,000 cells at most), Delete, Ctrl+D and one value pasted over
// it each one request and one undo step, Ctrl+A (folderDataSelect); 单击格子先选中, on unless 表格设置 says not, Gallery's
// own and the file untouched (folderDataClickSelect); the + between rows and between columns, a column menu's 在右侧插入
// and 删除, a CSV's file rewritten, a JSONL's key placed only until a value is typed (folderDataInsert); a row's six dots
// dragged, its menu instead while sorted, a header dragged (a CSV's file rewritten, a JSONL's order alone), a column's
// width (folderDataDrag); the bar over the table while the file is rewritten, no other change of its structure taken
// meanwhile, a refusal said with why (folderDataStructureHeld); a status's option renamed (its cells rewritten), renamed to
// another's name asked first and merged, a JSONL's key renamed in every line (folderDataOptionRename).
// GALLERY_TEST_SHOTS=<folder> keeps each look in light and dark.

const SHOTS = process.env.GALLERY_TEST_SHOTS || null;
const ORDERS = "订单,城市,金额,备注";
const cellOf = (place, col) => `.dv-row[data-place="${place}"] .dv-cell[data-col="${col}"]`;
const hashOf = async (file) => {
  const stat = await fs.stat(file);
  return `${createHash("sha256").update(await fs.readFile(file)).digest("hex")} ${stat.mtimeMs}`;
};
const cursorAt = (frame) => frame.evaluate(() => {
  const cell = document.querySelector(".dv-cell[data-cursor]");
  return cell ? `${cell.closest(".dv-row").dataset.place}:${cell.dataset.col}` : null;
});
const selected = (frame) => frame.evaluate(() => [...document.querySelectorAll(".dv-cell.in-sel")]
  .map((cell) => `${cell.closest(".dv-row").dataset.place}:${cell.dataset.col}`).sort().join(","));
const fieldOpen = (frame) => frame.evaluate(() => Boolean(document.querySelector(".dv-editor, .dv-card")));
const fieldValue = (frame) => frame.evaluate(() => (document.activeElement?.classList.contains("dv-editor") ? document.activeElement.value : null));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function keys(t, ...names) {
  for (const name of names.slice(0, -1)) await t.page.keyboard.down(name);
  await t.page.keyboard.press(names.at(-1));
  for (const name of names.slice(0, -1).reverse()) await t.page.keyboard.up(name);
}
// A press with Shift held (the range to it).
async function shiftPress(t, frame, selector) {
  await t.page.keyboard.down("Shift");
  await pressIn(t, frame, selector, { once: true });
  await t.page.keyboard.up("Shift");
}
// The copy (or cut) the browser fires for Ctrl+C on what has the focus: what the page put on the clipboard.
const clip = (frame, kind = "copy") => frame.evaluate((kind) => {
  const transfer = new DataTransfer();
  const event = new ClipboardEvent(kind, { clipboardData: transfer, bubbles: true, cancelable: true });
  (document.activeElement ?? document.body).dispatchEvent(event);
  return { plain: transfer.getData("text/plain"), html: transfer.getData("text/html"), taken: event.defaultPrevented };
}, kind);
// Ctrl+V of `text` where the focus is.
const pasteText = (frame, text) => frame.evaluate((text) => {
  const transfer = new DataTransfer();
  transfer.setData("text/plain", text);
  (document.activeElement ?? document.body).dispatchEvent(new ClipboardEvent("paste", { clipboardData: transfer, bubbles: true, cancelable: true }));
}, text);
// The page's clipboard written by navigator.clipboard.write (rows read first): its text/plain and text/html kept to look at.
const catchClipboard = (frame) => frame.evaluate(() => {
  window.__clip = null;
  const write = async (items) => {
    const item = items[0];
    const read = async (type) => (item.types.includes(type) ? (await item.getType(type)).text() : null);
    window.__clip = { plain: await read("text/plain"), html: await read("text/html") };
  };
  Object.defineProperty(navigator, "clipboard", { value: { write, writeText: async (words) => { window.__clip = { plain: words, html: null }; } }, configurable: true });
});
// The page's requests to the folder's data routes from now on (data-edit, data-paste), their ops' kinds.
function requestsOf(t) {
  const seen = [];
  const listen = (request) => {
    if (request.method() !== "POST" || !/\/__gallery\/folder\/data-(paste|edit)\b/.test(request.url())) return;
    let kind = null;
    try {
      kind = JSON.parse(request.postData() ?? "{}").op?.kind ?? (request.url().includes("data-paste") ? "paste" : null);
    } catch {}
    seen.push(kind ?? (request.url().includes("data-paste") ? "paste" : "?"));
  };
  t.page.on("request", listen);
  return { kinds: () => seen.slice(), stop: () => t.page.off("request", listen) };
}
const toastSays = (t, words) => t.page.evaluate((words) => [...document.querySelectorAll(".toast")].some((node) => node.textContent.includes(words)), words);
const toastText = (t) => t.page.evaluate(() => [...document.querySelectorAll(".toast")].map((node) => node.textContent).join(" | "));
// The workbench and the viewer in `value` (the page's own theme and the system's; null: as the system says).
async function scheme(t, frame, value) {
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: value ?? "" }]);
  if (value) {
    await t.page.evaluate((value) => document.documentElement.setAttribute("data-theme", value), value);
    await frame.evaluate((value) => { document.documentElement.dataset.theme = value; }, value);
  } else {
    await t.page.evaluate(() => document.documentElement.removeAttribute("data-theme"));
    await frame.evaluate(() => { delete document.documentElement.dataset.theme; });
  }
  await sleep(250);
}
// The workbench's window as a picture in light and dark into GALLERY_TEST_SHOTS (nothing without it).
async function shots(t, frame, name) {
  if (!SHOTS) return;
  await fs.mkdir(SHOTS, { recursive: true });
  for (const value of ["light", "dark"]) {
    await scheme(t, frame, value);
    await t.page.screenshot({ path: path.join(SHOTS, `${name}-${value}.png`) });
  }
  await scheme(t, frame, null);
}
// The viewer's frame of the file named `name`, shown, its rows drawn (another file clicked in the sidebar).
async function viewerNamed(t, waitFor, name) {
  let found = null;
  await waitFor(t, async () => {
    for (const frame of t.page.frames()) {
      if (frame.isDetached() || !frame.url().includes("/generated/")) continue;
      const element = await frame.frameElement().catch(() => null);
      if (!element || !(await element.evaluate((node) => !node.hasAttribute("data-pending")).catch(() => false))) continue;
      if (await frame.evaluate((name) => document.title === name && Boolean(document.querySelector(".dv-row:not(.wait), .dv-rec")), name).catch(() => false)) found = frame;
    }
    return Boolean(found);
  }, 15000);
  return found;
}
// The page loaded again (its state from the server: Gallery's own, table.json, as it now is).
async function reloaded(t, waitFor, frame, name) {
  await frame.evaluate(() => { window.__gone = true; window.__galleryEditReload(); });
  let again = null;
  await waitFor(t, async () => {
    again = (await viewerNamed(t, async (_t, check) => check(), name).catch(() => null)) ?? null;
    if (!again) return false;
    return again.evaluate(() => !window.__gone).catch(() => false);
  }, 15000);
  return again;
}
// A JSONL shown as 表格 (the top bar's).
async function asTable(t, waitFor, frame) {
  await t.page.evaluate(() => document.querySelector('.tb-data [data-tool="grid"]').click());
  return waitFor(t, () => frame.evaluate(() => Boolean(document.querySelector(".dv-head-row > .dv-th")) && Boolean(document.querySelector(".dv-row:not(.wait) .dv-cell"))), 5000);
}
const headNames = (frame) => frame.evaluate(() => [...document.querySelectorAll(".dv-head-row > .dv-th")].sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left).map((th) => th.querySelector(".th-name, .dv-th-name")?.textContent ?? "").join("|"));
// A point of the viewer's frame, in the window's pixels.
async function windowPoint(frame, x, y) {
  const box = await (await frame.frameElement()).boundingBox();
  return { x: box.x + x, y: box.y + y };
}
const rectOf = (frame, selector) => frame.evaluate((selector) => {
  const node = document.querySelector(selector);
  if (!node) return null;
  const rect = node.getBoundingClientRect();
  return { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom, width: rect.width, height: rect.height };
}, selector);
// A header's menu (its name pressed: the core opens it, its name typed in it).
async function headerMenu(t, waitFor, frame, col) {
  await frame.evaluate((col) => document.querySelector(`.dv-head-row > .dv-th[data-col="${col}"]`).click(), col);
  return waitFor(t, () => frame.evaluate(() => document.querySelectorAll(".popover .menu-item").length > 0), 3000);
}
// The new column's menu (the core's): its name typed, a kind pressed.
async function newColumnNamed(t, waitFor, frame, name, type = "text") {
  const came = await waitFor(t, () => frame.evaluate(() => document.activeElement?.tagName === "INPUT" && Boolean(document.activeElement.closest(".popover")) && Boolean(document.querySelector(".popover .type-btn"))), 3000);
  if (!came) return false;
  await t.page.keyboard.type(name);
  return frame.evaluate((type) => {
    const button = document.querySelector(`.popover .type-btn[data-type="${type}"]`);
    button?.click();
    return Boolean(button);
  }, type);
}
// A row of 4 columns and 3,000 rows (most not read at first: its windows come as it scrolls).
async function bigCsv(root) {
  const lines = ["id,name,city,v"];
  for (let n = 1; n <= 3000; n++) lines.push(`${n},名${n},${["上海", "北京", "广州"][n % 3]},${n * 7}`);
  await fs.writeFile(path.join(root, "big.csv"), `${lines.join("\r\n")}\r\n`);
}

export async function folderDataSelect(t, helpers) {
  const { waitFor } = helpers;
  const folder = await makeData(t);
  await bigCsv(folder.root);
  const file = path.join(folder.root, "orders.csv");
  const before = await fs.readFile(file);
  const frame = await open(t, helpers, folder, "orders.csv");
  t.check(Boolean(frame), "opened");
  if (!frame) return;
  // A press: the cell selected, no field (单击格子先选中, the table's default).
  await pressIn(t, frame, cellOf(3, 2), { once: true });
  t.check(await waitFor(t, async () => (await cursorAt(frame)) === "3:2", 3000), "a press: the cell selected", await cursorAt(frame));
  t.check(!(await fieldOpen(frame)), "and no field open");
  // Shift and a press: the range; its cells marked, the one the keys are at framed.
  await pressIn(t, frame, cellOf(0, 1), { once: true });
  await shiftPress(t, frame, cellOf(2, 3));
  t.check(await waitFor(t, async () => (await selected(frame)) === "0:1,0:2,0:3,1:1,1:2,1:3,2:1,2:2,2:3", 3000), "Shift and a press: the range of 3 rows and 3 columns", await selected(frame));
  await shots(t, frame, "data-select-range");
  // Copied: the file's words as TSV (a cell's line break and quotes quoted) and an HTML table.
  const copied = await clip(frame);
  const lines = copied.plain.split("\n");
  t.check(copied.taken && lines[0] === "上海\t0.5\t发票, 抬头" && copied.plain.includes('"他说""好"""') && copied.plain.includes('"多'), "Ctrl+C: the range's words as TSV, a cell's quotes and line break quoted", JSON.stringify(copied.plain));
  t.check(copied.html.includes("<table>") && copied.html.includes("<td") && copied.html.includes("发票, 抬头"), "and as an HTML table", copied.html.slice(0, 200));
  // Delete: the range's cells emptied in one request; Ctrl+Z the whole of it back.
  const requests = requestsOf(t);
  await pressIn(t, frame, cellOf(3, 2), { once: true });
  await shiftPress(t, frame, cellOf(4, 2));
  await keys(t, "Delete");
  t.check(await waitFor(t, async () => (await fs.readFile(file, "utf8")).includes("\r\n4,上海,,\r\n5,北京,,\r\n"), 5000), "Delete: the two cells emptied in the file");
  t.check(requests.kinds().join(",") === "paste", "one request", requests.kinds().join(","));
  await keys(t, "Control", "z");
  t.check(await waitFor(t, async () => (await fs.readFile(file)).equals(before), 5000), "Ctrl+Z: the file byte for byte as it was");
  // Ctrl+D: the range's first row down it.
  await pressIn(t, frame, cellOf(3, 1), { once: true });
  await shiftPress(t, frame, cellOf(5, 1));
  await keys(t, "Control", "d");
  t.check(await waitFor(t, async () => (await fs.readFile(file, "utf8")).includes("\r\n4,上海,111.5,\r\n5,上海,148.5,\r\n6,上海,185.5,\r\n"), 5000), "Ctrl+D: 上海 filled down the range", JSON.stringify({ toast: await toastText(t), kinds: requests.kinds(), sel: await selected(frame), rows: (await fs.readFile(file, "utf8")).split("\r\n").slice(5, 8) }));
  await keys(t, "Control", "z");
  t.check(await waitFor(t, async () => (await fs.readFile(file)).equals(before), 5000), "Ctrl+Z: as it was");
  // One value pasted over a range: every cell of it.
  await pressIn(t, frame, cellOf(3, 3), { once: true });
  await shiftPress(t, frame, cellOf(5, 3));
  await pasteText(frame, "已核");
  t.check(await waitFor(t, async () => (await fs.readFile(file, "utf8")).includes("\r\n4,上海,111.5,已核\r\n5,北京,148.5,已核\r\n6,广州,185.5,已核\r\n"), 5000), "one value pasted over three cells: each of them", JSON.stringify({ toast: await toastText(t), kinds: requests.kinds(), sel: await selected(frame), rows: (await fs.readFile(file, "utf8")).split("\r\n").slice(5, 8) }));
  await keys(t, "Control", "z");
  t.check(await waitFor(t, async () => (await fs.readFile(file)).equals(before), 5000), "Ctrl+Z: as it was");
  // Ctrl+X: the range's words on the clipboard, then emptied; Ctrl+Z.
  await pressIn(t, frame, cellOf(6, 1), { once: true });
  await shiftPress(t, frame, cellOf(7, 2));
  const cut = await clip(frame, "cut");
  t.check(cut.taken && cut.plain.replace(/\r?\n$/, "") === "上海\t222.5\n北京\t259.5", "Ctrl+X: the range's words on the clipboard", JSON.stringify(cut));
  t.check(await waitFor(t, async () => (await fs.readFile(file, "utf8")).includes("\r\n7,,,\r\n8,,,\r\n"), 5000), "and the range emptied in the file");
  await keys(t, "Control", "z");
  t.check(await waitFor(t, async () => (await fs.readFile(file)).equals(before), 5000), "Ctrl+Z: as it was");
  // Searched (北京: rows 2, 5, 8, … shown): one value pasted over the second and third rows shown writes rows 5 and 8.
  await t.page.evaluate(() => document.querySelector('.tb-data [data-tool="search"]').click());
  t.check(await waitFor(t, () => frame.evaluate(() => document.activeElement?.closest?.(".dv-search") !== null && document.activeElement?.tagName === "INPUT"), 3000), "搜索: its field");
  await t.page.keyboard.type("北京");
  await keys(t, "Enter");
  t.check(await waitFor(t, () => frame.evaluate(() => document.querySelector('.dv-row[data-place="1"] .dv-cell[data-col="0"]')?.textContent.trim() === "5" && document.querySelector('.dv-row[data-place="2"] .dv-cell[data-col="0"]')?.textContent.trim() === "8"), 5000), "searched: rows 5 and 8 the second and third shown");
  await pressIn(t, frame, cellOf(1, 3), { once: true });
  await shiftPress(t, frame, cellOf(2, 3));
  await pasteText(frame, "查过");
  t.check(await waitFor(t, async () => {
    const now = await fs.readFile(file, "utf8");
    return now.includes("\r\n5,北京,148.5,查过\r\n6,广州,185.5,\r\n7,上海,222.5,\r\n8,北京,259.5,查过\r\n");
  }, 5000), "pasted while searched: rows 5 and 8 of the file, the rows between untouched");
  await keys(t, "Control", "z");
  t.check(await waitFor(t, async () => (await fs.readFile(file)).equals(before), 5000), "Ctrl+Z: as it was");
  await t.page.evaluate(() => document.querySelector('.tb-data [data-tool="search"]').click());
  await waitFor(t, () => frame.evaluate(() => document.activeElement?.closest?.(".dv-search") !== null && document.activeElement?.tagName === "INPUT"), 3000);
  await keys(t, "Escape");
  t.check(await waitFor(t, () => frame.evaluate(() => document.querySelector('.dv-row[data-place="1"] .dv-cell[data-col="0"]')?.textContent.trim() === "2"), 5000), "the search cleared: every row");
  t.check(requests.kinds().every((kind) => kind === "paste" || kind === "undo" || kind === null || kind === "?"), "every change of cells a paste's request", requests.kinds().join(","));
  requests.stop();
  // The pointer dragged from a cell: the range it went over.
  const from = await rectOf(frame, cellOf(1, 0));
  const to = await rectOf(frame, cellOf(4, 2));
  const start = await windowPoint(frame, from.left + 10, from.top + from.height / 2);
  const end = await windowPoint(frame, to.left + 10, to.top + to.height / 2);
  await t.page.mouse.move(start.x, start.y);
  await t.page.mouse.down();
  for (let step = 1; step <= 8; step++) await t.page.mouse.move(start.x + ((end.x - start.x) * step) / 8, start.y + ((end.y - start.y) * step) / 8);
  await t.page.mouse.up();
  const dragged = await selected(frame);
  t.check(dragged.split(",").length === 12 && dragged.includes("1:0") && dragged.includes("4:2") && (await cursorAt(frame)) === "4:2", "the pointer dragged over four rows and three columns: that range", dragged);
  // Ctrl+A: every cell.
  await keys(t, "Control", "a");
  t.check(await waitFor(t, () => frame.evaluate(() => document.querySelectorAll(".dv-row:not(.wait) .dv-cell").length > 0 && document.querySelectorAll(".dv-row:not(.wait) .dv-cell:not(.in-sel)").length === 0), 2000), "Ctrl+A: every cell drawn in the range");
  t.check(!(await fieldOpen(frame)) && (await fs.readFile(file)).equals(before), "nothing opened or written by selecting");

  // A file of 3,000 rows: a range down to its last row (most not read yet) copied as they come; 12,000 cells refused.
  await t.page.evaluate(() => document.querySelector('.section .row.folder-doc[data-path="big.csv"]').click());
  const big = await viewerNamed(t, waitFor, "big.csv");
  t.check(Boolean(big), "big.csv opened");
  if (!big) return;
  await catchClipboard(big);
  await pressIn(t, big, cellOf(0, 0), { once: true });
  await shiftPress(t, big, cellOf(0, 2));
  await keys(t, "Control", "Shift", "ArrowDown");
  t.check(await waitFor(t, () => big.evaluate(() => {
    const cell = document.querySelector(".dv-cell[data-cursor]");
    return cell?.closest(".dv-row")?.dataset.place === "2999" && cell.dataset.col === "2";
  }), 5000), "Ctrl+Shift+↓: the range to the last row (row 3,000)", await cursorAt(big));
  const unread = await big.evaluate(() => document.querySelectorAll(".dv-row").length < 3000);
  const at = Date.now();
  const taken = await clip(big);
  t.check(taken.taken && taken.plain === "", "Ctrl+C: taken by the page (its rows read first, the clipboard written as they come)", JSON.stringify(taken).slice(0, 120));
  t.check(await waitFor(t, () => big.evaluate(() => Boolean(window.__clip)), 15000), "the clipboard written", String(Date.now() - at));
  const got = await big.evaluate(() => window.__clip);
  const rows = got?.plain?.split("\n") ?? [];
  t.check(unread && rows.length === 3000 && rows[0] === "1\t名1\t北京" && rows[2999] === "3000\t名3000\t上海", "9,000 cells, most of their rows not read before: every row's words in order", JSON.stringify({ unread, count: rows.length, first: rows[0], last: rows.at(-1) }));
  t.check(Boolean(got?.html?.startsWith("<table>")) && got.html.split("<tr>").length === 3001, "and as an HTML table");
  await big.evaluate(() => { window.__clip = null; });
  await keys(t, "Control", "a");
  const refused = await clip(big);
  t.check(refused.taken && (await waitFor(t, () => toastSays(t, "一次最多复制"), 3000)), "Ctrl+A, Ctrl+C: 12,000 cells refused, said", await toastText(t));
  await sleep(300);
  t.check(await big.evaluate(() => window.__clip === null), "nothing copied");
  { const errors = t.takeErrors(); t.check(errors.length === 0, "no page error", JSON.stringify(errors)); }
}

export async function folderDataClickSelect(t, helpers) {
  const { waitFor } = helpers;
  const folder = await makeData(t);
  const file = path.join(folder.root, "orders.csv");
  let frame = await open(t, helpers, folder, "orders.csv");
  t.check(Boolean(frame), "opened");
  if (!frame) return;
  const before = await hashOf(file);
  t.check(await asKind(t, waitFor, frame, 1), "城市 as words: a text cell's field");
  // On (the default): a press selects, a second press on it opens its field, a key typed opens it with the key.
  await pressIn(t, frame, cellOf(2, 1), { once: true });
  t.check(await waitFor(t, async () => (await cursorAt(frame)) === "2:1", 3000) && !(await fieldOpen(frame)), "a press: selected, no field");
  await pressIn(t, frame, cellOf(2, 1), { once: true });
  t.check(await waitFor(t, async () => (await fieldValue(frame)) === "广州", 3000), "a second press on it: its field, its words", await fieldValue(frame));
  await keys(t, "Escape");
  await waitFor(t, async () => !(await fieldOpen(frame)), 2000);
  await t.page.keyboard.type("z");
  t.check(await waitFor(t, async () => (await fieldValue(frame)) === "z", 3000), "a key typed on the cell selected: its field with the key", await fieldValue(frame));
  await keys(t, "Escape");
  await waitFor(t, async () => !(await fieldOpen(frame)), 2000);
  // An input method composing on the cell selected (CDP's imeSetComposition): its words in the field, Enter writes them.
  await pressIn(t, frame, cellOf(5, 1), { once: true });
  await waitFor(t, async () => (await cursorAt(frame)) === "5:1", 3000);
  const client = await t.page.createCDPSession();
  for (const step of ["s", "sh", "shen"]) await client.send("Input.imeSetComposition", { text: step, selectionStart: step.length, selectionEnd: step.length });
  await client.send("Input.insertText", { text: "深圳" });
  await client.detach();
  t.check(await waitFor(t, async () => (await fieldValue(frame)) === "深圳", 3000), "an input method on the cell selected: its words in the field", String(await fieldValue(frame)));
  await keys(t, "Enter");
  t.check(await waitFor(t, async () => (await fs.readFile(file, "utf8")).includes("\r\n6,深圳,185.5,\r\n"), 5000), "Enter: written");
  await keys(t, "Control", "z");
  t.check(await waitFor(t, async () => (await hashOf(file)).split(" ")[0] === before.split(" ")[0], 5000), "Ctrl+Z: as it was");
  const restored = await hashOf(file);
  // 表格设置 › 单击格子先选中: on; turned off.
  const settings = async () => {
    await t.page.evaluate(() => document.querySelector('.tb-data [data-tool="settings"]').click());
    return waitFor(t, () => frame.evaluate(() => Boolean(document.querySelector('.dv-settings[data-page="main"]'))), 3000);
  };
  const switchOf = () => frame.evaluate(() => {
    const row = [...document.querySelectorAll(".dv-settings .menu-item")].find((node) => node.textContent.includes("单击格子先选中"));
    return row ? row.getAttribute("aria-checked") ?? (row.querySelector('[aria-checked="true"], .on, .is-on') ? "true" : "false") : null;
  });
  t.check(await settings(), "表格设置: its card");
  t.check((await switchOf()) === "true", "单击格子先选中: on", String(await switchOf()));
  await shots(t, frame, "data-settings-click-select");
  await choose(frame, "单击格子先选中");
  t.check(await waitFor(t, async () => (await switchOf()) === "false", 3000), "turned off", String(await switchOf()));
  await keys(t, "Escape");
  await waitFor(t, () => frame.evaluate(() => !document.querySelector(".dv-settings")), 3000);
  // Off: a press opens the field at once.
  await pressIn(t, frame, cellOf(4, 1), { once: true });
  t.check(await waitFor(t, async () => (await fieldValue(frame)) === "北京", 3000), "off: a press opens its field at once", await fieldValue(frame));
  await keys(t, "Escape");
  // Kept (Gallery's own, table.json): the page loaded again.
  frame = await reloaded(t, waitFor, frame, "orders.csv");
  t.check(Boolean(frame), "loaded again");
  if (!frame) return;
  await pressIn(t, frame, cellOf(5, 1), { once: true });
  t.check(await waitFor(t, async () => (await fieldValue(frame)) === "广州", 3000), "kept: a press still opens its field", await fieldValue(frame));
  await keys(t, "Escape");
  await waitFor(t, async () => !(await fieldOpen(frame)), 2000);
  // On again.
  t.check(await settings(), "表格设置 again");
  await choose(frame, "单击格子先选中");
  t.check(await waitFor(t, async () => (await switchOf()) === "true", 3000), "turned on again");
  await keys(t, "Escape");
  await waitFor(t, () => frame.evaluate(() => !document.querySelector(".dv-settings")), 3000);
  await pressIn(t, frame, cellOf(7, 1), { once: true });
  t.check(await waitFor(t, async () => (await cursorAt(frame)) === "7:1", 3000) && !(await fieldOpen(frame)), "on: a press selects again");
  t.check((await hashOf(file)) === restored, "the file's bytes and time the same since: the switch is Gallery's own");
  { const errors = t.takeErrors(); t.check(errors.length === 0, "no page error", JSON.stringify(errors)); }
}

export async function folderDataInsert(t, helpers) {
  const { waitFor } = helpers;
  const folder = await makeData(t);
  const file = path.join(folder.root, "orders.csv");
  const before = await fs.readFile(file);
  const frame = await open(t, helpers, folder, "orders.csv");
  t.check(Boolean(frame), "opened");
  if (!frame) return;
  // The + between two rows: the pointer at the left of the rows, at row 6's bottom edge.
  const row = await rectOf(frame, '.dv-row[data-place="5"]');
  const num = await rectOf(frame, '.dv-row[data-place="5"] .dv-num');
  const near = await windowPoint(frame, num.left + num.width - 6, row.bottom - 2);
  await t.page.mouse.move(near.x - 20, near.y - 8);
  await t.page.mouse.move(near.x, near.y);
  t.check(await waitFor(t, () => frame.evaluate(() => Boolean(document.querySelector(".dv-body-area > .edge-plus, .edge-plus"))), 3000), "at the left of the rows, near an edge: its +");
  const plus = await rectOf(frame, ".edge-plus");
  const plusAt = await windowPoint(frame, plus.left + plus.width / 2, plus.top + plus.height / 2);
  await t.page.mouse.move(plusAt.x, plusAt.y);
  await shots(t, frame, "data-insert-row-plus");
  await t.page.mouse.down();
  await t.page.mouse.up();
  t.check(await waitFor(t, async () => (await fs.readFile(file, "utf8")).includes("\r\n6,广州,185.5,\r\n,,,\r\n7,上海,222.5,\r\n"), 5000), "pressed: a row of empty cells put in after row 6");
  t.check(await waitFor(t, async () => (await cursorAt(frame))?.startsWith("6:"), 3000), "the new row selected", await cursorAt(frame));
  await keys(t, "Control", "z");
  t.check(await waitFor(t, async () => (await fs.readFile(file)).equals(before), 5000), "Ctrl+Z: the file byte for byte as it was");
  // The + between two columns (城市 and 金额): its kind chosen on the new column's menu; the file rewritten.
  await frame.evaluate(() => {
    window.__barSeen = false;
    const bar = document.querySelector(".dv-rewrite");
    if (bar) new MutationObserver(() => { if (!bar.hidden) window.__barSeen = true; }).observe(bar, { attributes: true });
  });
  const th = await rectOf(frame, '.dv-head-row > .dv-th[data-col="1"]');
  const edge = await windowPoint(frame, th.right - 1, th.top + th.height / 2);
  await t.page.mouse.move(edge.x - 30, edge.y);
  await t.page.mouse.move(edge.x, edge.y);
  t.check(await waitFor(t, () => frame.evaluate(() => Boolean(document.querySelector(".edge-plus"))), 3000), "on the header, near a column's edge: its +");
  const colPlus = await rectOf(frame, ".edge-plus");
  const colAt = await windowPoint(frame, colPlus.left + colPlus.width / 2, colPlus.top + colPlus.height / 2);
  await t.page.mouse.move(colAt.x, colAt.y);
  await t.page.mouse.down();
  await t.page.mouse.up();
  await shots(t, frame, "data-insert-column-menu");
  t.check(await newColumnNamed(t, waitFor, frame, "状态"), "pressed: the new column's menu, its name and its kinds");
  t.check(await waitFor(t, async () => (await fs.readFile(file, "utf8")).startsWith("订单,城市,状态,金额,备注\r\n"), 8000), "the header a cell longer where it was put", (await fs.readFile(file, "utf8")).split("\r\n")[0]);
  const after = (await fs.readFile(file, "utf8")).split("\r\n");
  t.check(after.includes("4,上海,,111.5,") && after.includes('1,上海,,0.5,"发票, 抬头"') && after.includes('3,广州,,74.5,"他说""好"""'), "each row an empty cell there, the quoted cells as they were");
  t.check(await frame.evaluate(() => window.__barSeen), "the bar over the table while it was rewritten");
  t.check(await waitFor(t, async () => (await headNames(frame)) === "订单|城市|状态|金额|备注", 4000), "the new column shown", await headNames(frame));
  await keys(t, "Escape");
  await keys(t, "Control", "z");
  t.check(await waitFor(t, async () => (await fs.readFile(file)).equals(before), 8000), "Ctrl+Z: the file byte for byte as it was");
  // A column's menu: 在右侧插入 (a number), then 删除.
  await waitFor(t, async () => (await headNames(frame)) === `${ORDERS.replaceAll(",", "|")}`, 4000);
  t.check(await headerMenu(t, waitFor, frame, 2), "金额's menu");
  t.check(await choose(frame, "在右侧插入"), "在右侧插入");
  t.check(await newColumnNamed(t, waitFor, frame, "税", "number"), "the new column's menu: 税, a number");
  t.check(await waitFor(t, async () => (await fs.readFile(file, "utf8")).startsWith("订单,城市,金额,税,备注\r\n"), 8000), "put in right of 金额");
  t.check(await waitFor(t, () => frame.evaluate(() => document.querySelector('.dv-head-row > .dv-th[data-col="3"]')?.dataset.type === "number"), 4000), "a number, as chosen (Gallery's own)");
  await keys(t, "Escape");
  t.check(await headerMenu(t, waitFor, frame, 3), "税's menu");
  t.check(await choose(frame, "删除"), "删除");
  t.check(await waitFor(t, async () => (await fs.readFile(file, "utf8")) === before.toString("utf8"), 8000), "taken out: the file as it was");
  // A row's ⋯ › 创建副本: the row again right after it (its quoted cell as written); Ctrl+Z.
  await keys(t, "Escape");
  await pressIn(t, frame, cellOf(2, 0), { once: true });
  await frame.evaluate(() => document.querySelector('.dv-row[data-place="2"] .dv-row-more')?.click());
  t.check(await waitFor(t, () => frame.evaluate(() => [...document.querySelectorAll(".ge-pop-row")].some((row) => row.textContent.trim() === "创建副本")), 3000), "row 3's ⋯: 创建副本");
  await choose(frame, "创建副本");
  const twice = '\r\n3,广州,74.5,"他说""好"""\r\n3,广州,74.5,"他说""好"""\r\n4,';
  t.check(await waitFor(t, async () => (await fs.readFile(file, "utf8")).includes(twice), 5000), "创建副本: the row again right after it, as written");
  await frame.evaluate(() => document.activeElement?.blur());
  await keys(t, "Control", "z");
  t.check(await waitFor(t, async () => (await fs.readFile(file)).equals(before), 5000), "Ctrl+Z: the file byte for byte as it was");

  // A JSONL: a key placed among the columns (the file as it is), written once a value is typed.
  const jsonl = path.join(folder.root, "log.jsonl");
  const jsonlBefore = await hashOf(jsonl);
  await t.page.evaluate(() => document.querySelector('.section .row.folder-doc[data-path="log.jsonl"]').click());
  let log = await viewerNamed(t, waitFor, "log.jsonl");
  t.check(Boolean(log) && (await asTable(t, waitFor, log)), "the JSONL as 表格");
  if (!log) return;
  const keysAt = await headNames(log);
  t.check(keysAt.startsWith("id|level|"), "its keys as they came", keysAt);
  const idHead = await rectOf(log, '.dv-head-row > .dv-th[data-col="id"]');
  const idEdge = await windowPoint(log, idHead.right - 1, idHead.top + idHead.height / 2);
  await t.page.mouse.move(idEdge.x - 30, idEdge.y);
  await t.page.mouse.move(idEdge.x, idEdge.y);
  await waitFor(t, () => log.evaluate(() => Boolean(document.querySelector(".edge-plus"))), 3000);
  const keyPlus = await rectOf(log, ".edge-plus");
  const keyAt = await windowPoint(log, keyPlus.left + keyPlus.width / 2, keyPlus.top + keyPlus.height / 2);
  await t.page.mouse.move(keyAt.x, keyAt.y);
  await t.page.mouse.down();
  await t.page.mouse.up();
  t.check(await newColumnNamed(t, waitFor, log, "tag"), "the + after id: a key named tag");
  t.check(await waitFor(t, async () => (await headNames(log)).startsWith("id|tag|level|"), 3000), "shown after id", await headNames(log));
  await sleep(500);
  t.check((await hashOf(jsonl)) === jsonlBefore, "the file untouched: no line has it yet");
  await keys(t, "Escape");
  // A key's first value saves the line, then its type and position. Keep the
  // last request on this page while the workbench is asked to load it again.
  await log.evaluate(() => {
    const send = window.fetch;
    window.fetch = async (...args) => {
      if (String(args[0]).endsWith("/folder/data-table") && Array.isArray(JSON.parse(args[1].body).order)) {
        window.fetch = send;
        await new Promise((release) => { window.__releaseOrder = release; });
      }
      return send(...args);
    };
  });
  await pressIn(t, log, cellOf(0, (await headNames(log)).split("|").indexOf("tag")));
  await waitFor(t, () => log.evaluate(() => document.activeElement?.classList.contains("dv-editor")), 3000);
  await t.page.keyboard.type("t1");
  await keys(t, "Enter");
  t.check(await waitFor(t, async () => (await fs.readFile(jsonl, "utf8")).split("\n")[0].includes('"tag":"t1"'), 5000), "a value typed: written into its line", (await fs.readFile(jsonl, "utf8")).split("\n")[0]);
  t.check(await waitFor(t, () => log.evaluate(() => Boolean(window.__releaseOrder)), 6000), "the position write is waiting");
  const loading = reloaded(t, waitFor, log, "log.jsonl");
  try {
    await waitFor(t, () => log.evaluate(() => Boolean(window.__gone)).catch(() => false), 2000);
    const held = await log.evaluate(async () => {
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      return window.__gone && window.frameElement && !window.frameElement.inert;
    }).catch(() => false);
    t.check(held, "the old table remains active until the column order can be sent");
  } finally {
    await log.evaluate(() => window.__releaseOrder?.()).catch(() => {});
  }
  log = await loading;
  t.check(Boolean(log) && (await waitFor(t, async () => (await headNames(log)).startsWith("id|tag|level|"), 5000)), "loaded again: tag where it was put", log ? await headNames(log) : "");
  { const errors = t.takeErrors(); t.check(errors.length === 0, "no page error", JSON.stringify(errors)); }
}

export async function folderDataDrag(t, helpers) {
  const { waitFor } = helpers;
  const folder = await makeData(t);
  const file = path.join(folder.root, "orders.csv");
  const before = await fs.readFile(file);
  let frame = await open(t, helpers, folder, "orders.csv");
  t.check(Boolean(frame), "opened");
  if (!frame) return;
  // A row's six dots dragged below row 7: row 5 moved there, one undo step.
  const num = await rectOf(frame, '.dv-row[data-place="4"] .dv-num');
  const over = await windowPoint(frame, num.left + num.width / 2, num.top + num.height / 2);
  await t.page.mouse.move(over.x, over.y);
  t.check(await waitFor(t, () => frame.evaluate(() => {
    const grip = document.querySelector('.dv-row[data-place="4"] .dv-row-grip');
    return Boolean(grip) && getComputedStyle(grip).display !== "none";
  }), 2000), "a row under the pointer: its six dots and its ⋯");
  await shots(t, frame, "data-row-handle");
  const grip = await rectOf(frame, '.dv-row[data-place="4"] .dv-row-grip');
  const target = await rectOf(frame, '.dv-row[data-place="6"]');
  const gripAt = await windowPoint(frame, grip.left + grip.width / 2, grip.top + grip.height / 2);
  const dropAt = await windowPoint(frame, grip.left + grip.width / 2, target.top + target.height * 0.8);
  await t.page.mouse.move(gripAt.x, gripAt.y);
  await t.page.mouse.down();
  for (let step = 1; step <= 10; step++) await t.page.mouse.move(gripAt.x, gripAt.y + ((dropAt.y - gripAt.y) * step) / 10);
  await shots(t, frame, "data-row-drag");
  await t.page.mouse.up();
  t.check(await waitFor(t, async () => (await fs.readFile(file, "utf8")).includes("\r\n4,上海,111.5,\r\n6,广州,185.5,\r\n7,上海,222.5,\r\n5,北京,148.5,\r\n8,北京,259.5,\r\n"), 5000), "dragged below row 7: row 5 moved there in the file");
  await keys(t, "Control", "z");
  t.check(await waitFor(t, async () => (await fs.readFile(file)).equals(before), 5000), "Ctrl+Z: the file byte for byte as it was");
  // Sorted: no drag, the six dots pressed open the row's menu.
  t.check(await headerMenu(t, waitFor, frame, 2), "金额's menu");
  await choose(frame, "降序排列");
  t.check(await waitFor(t, () => frame.evaluate(() => Boolean(document.querySelector('.dv-chip[data-chip="sort"]'))), 4000), "sorted by 金额");
  await keys(t, "Escape");
  await sleep(300);
  const sortedNum = await rectOf(frame, '.dv-row[data-place="1"] .dv-num');
  const sortedOver = await windowPoint(frame, sortedNum.left + sortedNum.width / 2, sortedNum.top + sortedNum.height / 2);
  await t.page.mouse.move(sortedOver.x, sortedOver.y);
  const sortedGrip = await rectOf(frame, '.dv-row[data-place="1"] .dv-row-grip');
  const sortedAt = await windowPoint(frame, sortedGrip.left + sortedGrip.width / 2, sortedGrip.top + sortedGrip.height / 2);
  await t.page.mouse.move(sortedAt.x, sortedAt.y);
  await t.page.mouse.down();
  await t.page.mouse.move(sortedAt.x, sortedAt.y + 80);
  await t.page.mouse.up();
  t.check(await waitFor(t, () => frame.evaluate(() => [...document.querySelectorAll(".ge-pop-row")].map((row) => row.textContent.trim()).join("|").includes("创建副本|删除")), 3000), "sorted: its menu (创建副本, 删除), no drag");
  t.check(await frame.evaluate(() => document.querySelector('.dv-row[data-place="1"] .dv-row-grip')?.title.includes("排序、筛选或搜索时不能拖动")), "its tip says why");
  await keys(t, "Escape");
  t.check((await fs.readFile(file)).equals(before), "nothing written");
  await frame.evaluate(() => document.querySelector('.dv-chip[data-chip="sort"]').click());
  await waitFor(t, () => frame.evaluate(() => document.querySelectorAll(".ge-pop-row, .popover .menu-item").length > 0), 3000);
  await choose(frame, "删除排序");
  await waitFor(t, () => frame.evaluate(() => !document.querySelector('.dv-chip[data-chip="sort"]')), 3000);
  // A CSV's header dragged: 金额 before 城市, the file rewritten.
  const amount = await rectOf(frame, '.dv-head-row > .dv-th[data-col="2"]');
  const city = await rectOf(frame, '.dv-head-row > .dv-th[data-col="1"]');
  const pick = await windowPoint(frame, amount.left + amount.width / 2, amount.top + amount.height / 2);
  const put = await windowPoint(frame, city.left + 8, city.top + city.height / 2);
  await t.page.mouse.move(pick.x, pick.y);
  await t.page.mouse.down();
  for (let step = 1; step <= 10; step++) await t.page.mouse.move(pick.x + ((put.x - pick.x) * step) / 10, pick.y);
  await shots(t, frame, "data-column-drag");
  await t.page.mouse.up();
  t.check(await waitFor(t, async () => (await fs.readFile(file, "utf8")).startsWith("订单,金额,城市,备注\r\n"), 8000), "金额 dragged before 城市: the file's columns in that order", (await fs.readFile(file, "utf8")).split("\r\n")[0]);
  t.check((await fs.readFile(file, "utf8")).includes("\r\n4,111.5,上海,\r\n"), "each row's cells moved with it");
  await keys(t, "Escape");
  await keys(t, "Control", "z");
  t.check(await waitFor(t, async () => (await fs.readFile(file)).equals(before), 8000), "Ctrl+Z: as it was");
  // A column's width: its edge dragged (Gallery's own; the file untouched).
  const hash = await hashOf(file);
  await waitFor(t, async () => (await headNames(frame)) === ORDERS.replaceAll(",", "|"), 4000);
  const was = (await rectOf(frame, '.dv-head-row > .dv-th[data-col="1"]')).width;
  const resizer = await rectOf(frame, '.dv-head-row > .dv-th[data-col="1"] .resizer');
  t.check(Boolean(resizer), "城市's edge");
  if (resizer) {
    const grab = await windowPoint(frame, resizer.left + resizer.width / 2, resizer.top + resizer.height / 2);
    await t.page.mouse.move(grab.x, grab.y);
    await t.page.mouse.down();
    for (let step = 1; step <= 6; step++) await t.page.mouse.move(grab.x + step * 10, grab.y);
    await t.page.mouse.up();
    t.check(await waitFor(t, async () => Math.abs((await rectOf(frame, '.dv-head-row > .dv-th[data-col="1"]')).width - (was + 60)) <= 2, 3000), "dragged 60px: as much wider", String((await rectOf(frame, '.dv-head-row > .dv-th[data-col="1"]')).width - was));
    await sleep(600);
    frame = await reloaded(t, waitFor, frame, "orders.csv");
    t.check(Boolean(frame) && Math.abs((await rectOf(frame, '.dv-head-row > .dv-th[data-col="1"]')).width - (was + 60)) <= 2, "kept: loaded again");
    t.check((await hashOf(file)) === hash, "the file's bytes and time the same");
  }
  if (!frame) return;
  // A JSONL's header dragged: the order alone (table.json), its lines as they are.
  const jsonl = path.join(folder.root, "log.jsonl");
  const jsonlBefore = await hashOf(jsonl);
  await t.page.evaluate(() => document.querySelector('.section .row.folder-doc[data-path="log.jsonl"]').click());
  let log = await viewerNamed(t, waitFor, "log.jsonl");
  t.check(Boolean(log) && (await asTable(t, waitFor, log)), "the JSONL as 表格");
  if (!log) return;
  const level = await rectOf(log, '.dv-head-row > .dv-th[data-col="level"]');
  const id = await rectOf(log, '.dv-head-row > .dv-th[data-col="id"]');
  const from = await windowPoint(log, level.left + level.width / 2, level.top + level.height / 2);
  const to = await windowPoint(log, id.left + 8, id.top + id.height / 2);
  await t.page.mouse.move(from.x, from.y);
  await t.page.mouse.down();
  for (let step = 1; step <= 10; step++) await t.page.mouse.move(from.x + ((to.x - from.x) * step) / 10, from.y);
  await t.page.mouse.up();
  t.check(await waitFor(t, async () => (await headNames(log)).startsWith("level|id|"), 4000), "level dragged before id: shown so", await headNames(log));
  await sleep(600);
  t.check((await hashOf(jsonl)) === jsonlBefore, "the file untouched (a JSONL's keys have no order of their own)");
  log = await reloaded(t, waitFor, log, "log.jsonl");
  t.check(Boolean(log) && (await waitFor(t, async () => (await headNames(log)).startsWith("level|id|"), 5000)), "kept: loaded again", log ? await headNames(log) : "");
  { const errors = t.takeErrors(); t.check(errors.length === 0, "no page error", JSON.stringify(errors)); }
}

export async function folderDataStructureHeld(t, helpers) {
  const { waitFor } = helpers;
  const folder = await makeData(t);
  const file = path.join(folder.root, "orders.csv");
  const before = await fs.readFile(file);
  const frame = await open(t, helpers, folder, "orders.csv");
  t.check(Boolean(frame), "opened");
  if (!frame) return;
  // The rewrite's request held back 2.5 s on its way (as a file of some size takes): what the page does meanwhile.
  const held = (request) => {
    if (request.isInterceptResolutionHandled()) return;
    if (request.method() === "POST" && request.url().includes("/folder/data-edit") && (request.postData() ?? "").includes('"column-insert"')) {
      setTimeout(() => request.continue().catch(() => {}), 2500);
      return;
    }
    request.continue().catch(() => {});
  };
  await t.page.setRequestInterception(true);
  t.page.on("request", held);
  try {
    t.check(await headerMenu(t, waitFor, frame, 2), "金额's menu");
    await choose(frame, "在左侧插入");
    t.check(await newColumnNamed(t, waitFor, frame, "备用"), "在左侧插入: 备用");
    t.check(await waitFor(t, () => frame.evaluate(() => {
      const bar = document.querySelector(".dv-rewrite");
      return Boolean(bar) && !bar.hidden && bar.textContent.startsWith("正在插入一列，改写文件") && document.querySelector(".dv-rewriting") !== null;
    }), 2000), "while it is rewritten: the bar over the table says so", await frame.evaluate(() => document.querySelector(".dv-rewrite")?.textContent ?? ""));
    t.check(await frame.evaluate(() => {
      const add = document.querySelector(".dv-th-add");
      return Boolean(add) && Number(getComputedStyle(add).opacity) < 1;
    }), "the header's + grayed");
    await shots(t, frame, "data-rewrite-bar");
    // Another change of the structure meanwhile: said, not made.
    await frame.evaluate(() => document.querySelector(".dv-th-add").click());
    t.check(await waitFor(t, () => toastSays(t, "正在改写文件，等它写完再改"), 2000), "the header's + pressed: 正在改写文件, wait", await toastText(t));
    t.check(await frame.evaluate(() => !document.querySelector(".popover .type-btn")), "no new column's menu");
    // Cells cleared meanwhile: said, nothing sent.
    await pressIn(t, frame, cellOf(3, 3), { once: true });
    await keys(t, "Delete");
    await sleep(200);
    t.check((await fs.readFile(file)).equals(before), "the file not yet touched");
    // Done: the bar gone, the column there, the window read again.
    t.check(await waitFor(t, () => frame.evaluate(() => document.querySelector(".dv-rewrite")?.hidden === true && !document.querySelector(".dv-rewriting")), 8000), "written: the bar gone");
    t.check((await fs.readFile(file, "utf8")).startsWith("订单,城市,备用,金额,备注\r\n"), "the column put in");
    t.check(await waitFor(t, async () => (await headNames(frame)) === "订单|城市|备用|金额|备注" && (await frame.evaluate(() => document.querySelector('.dv-row[data-place="3"] .dv-cell[data-col="3"]')?.textContent === "111.5")), 4000), "the table as the file is now", await headNames(frame));
  } finally {
    t.page.off("request", held);
    await t.page.setRequestInterception(false);
  }
  await keys(t, "Escape");
  await keys(t, "Control", "z");
  t.check(await waitFor(t, async () => (await fs.readFile(file)).equals(before), 8000), "Ctrl+Z: as it was");
  // Another program appending to the file (a log's way): a rewrite refused, a card says why; 放弃.
  await waitFor(t, async () => (await headNames(frame)) === ORDERS.replaceAll(",", "|"), 4000);
  await fs.appendFile(file, "301,上海,1.5,\r\n");
  await waitFor(t, () => frame.evaluate(() => [...document.querySelectorAll(".dv-num-words")].length > 0), 2000);
  await sleep(1500);
  t.check(await headerMenu(t, waitFor, frame, 2), "金额's menu again");
  await choose(frame, "在左侧插入");
  t.check(await newColumnNamed(t, waitFor, frame, "备用"), "在左侧插入 again");
  t.check(await waitFor(t, () => frame.evaluate(() => document.querySelector(".ge-conflicts .ge-conflict p")?.textContent.startsWith("这个文件正被别的程序打开着")), 10000), "refused while another program appends: a card says why", await frame.evaluate(() => document.querySelector(".ge-conflicts")?.textContent ?? ""));
  await shots(t, frame, "data-rewrite-refused");
  t.check(await frame.evaluate(() => document.querySelector(".dv-rewrite")?.hidden === true), "the bar gone");
  await frame.evaluate(() => [...document.querySelectorAll(".ge-conflict .ge-btn")].find((button) => button.textContent === "放弃")?.click());
  t.check(await waitFor(t, () => frame.evaluate(() => !document.querySelector(".ge-conflict")), 3000), "放弃: the card gone");
  t.check((await fs.readFile(file, "utf8")).startsWith(`${ORDERS}\r\n`) && (await fs.readFile(file, "utf8")).endsWith("\r\n301,上海,1.5,\r\n"), "the file as the other program left it");
  { const errors = t.takeErrors(); t.check(errors.length === 0, "no page error", JSON.stringify(errors)); }
}

export async function folderDataOptionRename(t, helpers) {
  const { waitFor } = helpers;
  const folder = await makeData(t);
  const file = path.join(folder.root, "orders.csv");
  const before = await fs.readFile(file);
  const frame = await open(t, helpers, folder, "orders.csv");
  t.check(Boolean(frame), "opened");
  if (!frame) return;
  t.check(await waitFor(t, () => frame.evaluate(() => document.querySelector('.dv-head-row > .dv-th[data-col="1"]')?.dataset.type === "select"), 4000), "城市 a status (three cities)");
  // 城市's menu › 编辑选项 › 上海: its name typed.
  const optionNamed = async (name) => {
    t.check(await headerMenu(t, waitFor, frame, 1), "城市's menu");
    await choose(frame, "编辑选项");
    await waitFor(t, () => frame.evaluate(() => document.querySelectorAll(".opt-row").length > 0), 3000);
    const clicked = await frame.evaluate((name) => {
      const row = [...document.querySelectorAll(".opt-row")].find((node) => node.textContent.includes(name));
      row?.click();
      return Boolean(row);
    }, name);
    return clicked && waitFor(t, () => frame.evaluate(() => document.activeElement?.dataset.field === "option-name"), 3000);
  };
  t.check(await optionNamed("上海"), "上海's menu: its name in a field");
  await keys(t, "Control", "a");
  await t.page.keyboard.type("申城");
  await keys(t, "Enter");
  t.check(await waitFor(t, async () => {
    const text = await fs.readFile(file, "utf8");
    return text.includes('\r\n1,申城,0.5,"发票, 抬头"\r\n') && text.includes("\r\n4,申城,111.5,\r\n") && !text.includes("上海");
  }, 8000), "renamed: every 上海 in 城市 written 申城");
  t.check(await waitFor(t, () => frame.evaluate(() => document.querySelector('.dv-row[data-place="3"] .dv-cell[data-col="1"]')?.textContent.includes("申城")), 4000), "shown so");
  t.check(!(await toastSays(t, "正在改写文件")), "sent once (Enter, the menu's close and the field's blur: one rewrite, none said held)", await toastText(t));
  await keys(t, "Escape");
  await keys(t, "Escape");
  await frame.evaluate(() => document.activeElement?.blur());
  await keys(t, "Control", "z");
  t.check(await waitFor(t, async () => (await fs.readFile(file)).equals(before), 8000), "Ctrl+Z: the file byte for byte as it was");
  // Renamed to another's name: said under the field, asked once Enter is pressed; merged.
  await waitFor(t, () => frame.evaluate(() => document.querySelector('.dv-row[data-place="3"] .dv-cell[data-col="1"]')?.textContent.includes("上海")), 4000);
  t.check(await optionNamed("北京"), "北京's menu");
  await keys(t, "Control", "a");
  await t.page.keyboard.type("广州");
  t.check(await frame.evaluate(() => {
    const line = document.querySelector(".popover .input-error");
    return Boolean(line) && !line.hidden && line.textContent.includes("已有这个选项，改完会问是否合并");
  }), "another's name: said under the field");
  await keys(t, "Enter");
  t.check(await waitFor(t, () => frame.evaluate(() => Boolean(document.querySelector(".dv-merge")) && document.querySelector(".dv-merge").textContent.includes("合并选项")), 3000), "asked: 合并选项");
  await shots(t, frame, "data-option-merge");
  t.check((await fs.readFile(file)).equals(before), "nothing written before the answer");
  await choose(frame, "合并到「广州」");
  t.check(await waitFor(t, async () => {
    const text = await fs.readFile(file, "utf8");
    return text.includes('\r\n2,广州,37.5,"多') && text.includes("\r\n5,广州,148.5,\r\n") && !text.includes("北京");
  }, 8000), "merged: every 北京 written 广州");
  await keys(t, "Escape");
  await frame.evaluate(() => document.activeElement?.blur());
  await keys(t, "Control", "z");
  t.check(await waitFor(t, async () => (await fs.readFile(file)).equals(before), 8000), "Ctrl+Z: as it was");
  // Asked, 取消: nothing written.
  await waitFor(t, () => frame.evaluate(() => document.querySelector('.dv-row[data-place="4"] .dv-cell[data-col="1"]')?.textContent.includes("北京")), 4000);
  t.check(await optionNamed("广州"), "广州's menu");
  await keys(t, "Control", "a");
  await t.page.keyboard.type("上海");
  await keys(t, "Enter");
  await waitFor(t, () => frame.evaluate(() => Boolean(document.querySelector(".dv-merge"))), 3000);
  await choose(frame, "取消");
  await sleep(600);
  t.check((await fs.readFile(file)).equals(before), "取消: nothing written");

  // A JSONL's key renamed in its header: every line's.
  const jsonl = path.join(folder.root, "log.jsonl");
  const jsonlBefore = await fs.readFile(jsonl);
  await keys(t, "Escape");
  await t.page.evaluate(() => document.querySelector('.section .row.folder-doc[data-path="log.jsonl"]').click());
  const log = await viewerNamed(t, waitFor, "log.jsonl");
  t.check(Boolean(log) && (await asTable(t, waitFor, log)), "the JSONL as 表格");
  if (!log) return;
  await log.evaluate(() => document.querySelector('.dv-head-row > .dv-th[data-col="level"]').click());
  t.check(await waitFor(t, () => log.evaluate(() => document.activeElement?.classList.contains("th-input")), 3000), "level's name typed where it stands");
  await keys(t, "Control", "a");
  await t.page.keyboard.type("lvl");
  await keys(t, "Enter");
  t.check(await waitFor(t, async () => {
    const lines = (await fs.readFile(jsonl, "utf8")).split("\n");
    return lines[0].includes('"lvl":"info"') && !lines.some((line) => line.includes('"level"')) && lines[1] === "{bad json";
  }, 8000), "renamed: every line's key, the bad line as it was", (await fs.readFile(jsonl, "utf8")).split("\n").slice(0, 2).join(" / "));
  await log.evaluate(() => document.activeElement?.blur());
  await keys(t, "Control", "z");
  t.check(await waitFor(t, async () => (await fs.readFile(jsonl)).equals(jsonlBefore), 8000), "Ctrl+Z: the file byte for byte as it was");
  { const errors = t.takeErrors(); t.check(errors.length === 0, "no page error", JSON.stringify(errors)); }
}

// U8's review (2026-12-14): a change of a CSV's columns names its column by the place the reader saw it at, and the file as
// the reader saw it then (its generation, its header's hash: the server refuses it when the file is another since), never as
// the page knows it once its turn comes. Ctrl+Z of a column put in (its undoing a rewrite of the file too) and, in the same
// moment, 金额 taken out by its menu: the bar shows as it is undone, the 删除 held (正在改写文件), the file as it was before
// the insert, no 删除 sent. A 删除 waiting behind a cell's write (held on its way), another program changing the header
// meanwhile (金额 and 备注 named the other way round): refused and said, the header as the other program left it.
export async function folderDataUndoStructure(t, helpers) {
  const { waitFor } = helpers;
  const folder = await makeData(t);
  const file = path.join(folder.root, "orders.csv");
  const before = await fs.readFile(file, "utf8");
  const frame = await open(t, helpers, folder, "orders.csv");
  t.check(Boolean(frame), "opened");
  if (!frame) return;
  t.check(await headerMenu(t, waitFor, frame, 1), "城市's menu");
  t.check(await choose(frame, "在右侧插入"), "在右侧插入");
  t.check(await newColumnNamed(t, waitFor, frame, "新列"), "named 新列");
  t.check(await waitFor(t, async () => (await fs.readFile(file, "utf8")).startsWith("订单,城市,新列,金额,备注\r\n"), 8000), "the file: 新列 put in", (await fs.readFile(file, "utf8")).split("\r\n")[0]);
  t.check(await waitFor(t, async () => (await headNames(frame)) === "订单|城市|新列|金额|备注" && (await frame.evaluate(() => !document.querySelector(".dv-rewriting"))), 5000), "the page shows it", await headNames(frame));
  await keys(t, "Escape");
  await sleep(300);
  const requests = requestsOf(t);
  // One moment of the page's: Ctrl+Z (the insert undone), then 金额's menu (at place 3 as shown) › 删除.
  const did = await frame.evaluate(() => {
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true, cancelable: true }));
    const bar = document.querySelector(".dv-rewrite");
    const shown = Boolean(bar) && !bar.hidden && Boolean(document.querySelector(".dv-rewriting"));
    const words = bar?.textContent ?? "";
    const th = document.querySelector('.dv-head-row > .dv-th[data-col="3"]');
    const name = th?.querySelector(".th-name, .dv-th-name")?.textContent;
    th?.click();
    const item = [...document.querySelectorAll(".popover .menu-item")].find((node) => node.textContent.trim() === "删除");
    item?.click();
    return { name, item: Boolean(item), shown, words };
  });
  t.check(did.name === "金额" && did.item, "Ctrl+Z, then 金额's 删除 in the same moment", JSON.stringify(did));
  t.check(did.shown && did.words.startsWith("正在撤销，改写文件"), "the bar over the table while the insert is undone", JSON.stringify(did));
  t.check(await waitFor(t, () => toastSays(t, "正在改写文件，等它写完再改"), 2000), "the 删除 held: said", await toastText(t));
  t.check(await waitFor(t, async () => (await fs.readFile(file, "utf8")) === before, 8000), "Ctrl+Z: the file as it was before the insert, no column taken out", (await fs.readFile(file, "utf8")).split("\r\n")[0]);
  t.check(await waitFor(t, () => frame.evaluate(() => !document.querySelector(".dv-rewriting") && document.querySelector(".dv-rewrite")?.hidden === true), 5000), "undone: the bar gone");
  await sleep(600);
  t.check(!requests.kinds().includes("column-delete"), "no column-delete sent", JSON.stringify(requests.kinds()));
  requests.stop();
  t.check(await waitFor(t, async () => (await headNames(frame)) === ORDERS.replaceAll(",", "|"), 5000), "the table as the file is", await headNames(frame));

  // A 删除 waiting behind a cell's write (held on its way), the header changed by another program meanwhile.
  let release = null;
  const gate = new Promise((resolve) => (release = resolve));
  const hold = (request) => {
    if (request.isInterceptResolutionHandled()) return;
    if (request.method() === "POST" && request.url().includes("/folder/data-edit") && (request.postData() ?? "").includes('"kind":"cell"')) {
      gate.then(() => request.continue().catch(() => {}));
      return;
    }
    request.continue().catch(() => {});
  };
  await t.page.setRequestInterception(true);
  t.page.on("request", hold);
  try {
    t.check(await pressIn(t, frame, cellOf(3, 3)), "row 4's 备注 opened");
    t.check(await waitFor(t, () => fieldOpen(frame), 2000), "its field");
    await t.page.keyboard.type("x");
    await keys(t, "Enter");
    await sleep(300);
    t.check(await headerMenu(t, waitFor, frame, 2), "金额's menu (place 2)");
    t.check(await choose(frame, "删除"), "删除, behind the cell's write");
    const text = await fs.readFile(file, "utf8");
    await fs.writeFile(file, text.replace(`${ORDERS}\r\n`, "订单,城市,备注,金额\r\n"));
    await sleep(1500);
    release();
    const row4 = async () => (await fs.readFile(file, "utf8")).split("\r\n").find((line) => line.startsWith("4,"));
    t.check(await waitFor(t, async () => (await row4()) === "4,上海,111.5,x", 8000), "the cell's write landed", await row4());
    await waitFor(t, () => frame.evaluate(() => !document.querySelector(".dv-rewriting")), 8000);
  } finally {
    release();
    t.page.off("request", hold);
    await t.page.setRequestInterception(false);
  }
  await sleep(800);
  const header = (await fs.readFile(file, "utf8")).split("\r\n")[0];
  t.check(header === "订单,城市,备注,金额", "the header as the other program left it: no column taken out by a place the reader never saw", header);
  t.check(await waitFor(t, () => toastSays(t, "这个文件在外部改过了"), 3000), "said: the file changed outside", await toastText(t));
  { const errors = t.takeErrors(); t.check(errors.length === 0, "no page error", JSON.stringify(errors)); }
}

// U8's review (2026-12-14): a range copied or cut whose rows are not all read yet (read first, the clipboard written as they
// come) is the rows the reader selected, however the view changes meanwhile. Ctrl+X over name's rows 1 to 2,000 of a file of
// 6,000 (row 801 not read), sorted by id descending at once: the clipboard 名1 to 名2000 in order, the cells emptied those
// rows' (rows 1 to 2,000 of the file), none other; Ctrl+Z puts them back. Ctrl+C over the same range, sorted at once: the
// same words, nothing written.
export async function folderDataCutMoved(t, helpers) {
  const { waitFor } = helpers;
  const folder = await makeData(t);
  const lines = ["id,name,city,v"];
  for (let n = 1; n <= 6000; n++) lines.push(`${n},名${n},${["上海", "北京", "广州"][n % 3]},${n * 7}`);
  const file = path.join(folder.root, "big.csv");
  const original = `${lines.join("\r\n")}\r\n`;
  await fs.writeFile(file, original);
  const frame = await open(t, helpers, folder, "big.csv");
  t.check(Boolean(frame), "opened");
  if (!frame) return;
  const want = Array.from({ length: 2000 }, (_, at) => `名${at + 1}`);
  // name, rows 1 .. 2,000 (most not read yet): a press at row 1, Shift and a press at row 2,000 once scrolled there.
  const range = async () => {
    await frame.evaluate(() => { document.querySelector(".dv-scroll").scrollTop = 0; });
    await waitFor(t, () => frame.evaluate(() => Boolean(document.querySelector('.dv-row[data-place="0"]:not(.wait)'))), 5000);
    await pressIn(t, frame, cellOf(0, 1), { once: true });
    t.check(!await t.page.$(".topbar.scrolled"), "rows at the top: no scroll line");
    await frame.evaluate(() => { document.querySelector(".dv-scroll").scrollTop = 1990 * 34; });
    t.check(await waitFor(t, () => t.page.$(".topbar.scrolled"), 3000), "the top bar follows the table's own scroll position");
    const drawn = await waitFor(t, () => frame.evaluate(() => Boolean(document.querySelector('.dv-row[data-place="1999"]:not(.wait)'))), 8000);
    await shiftPress(t, frame, cellOf(1999, 1));
    return drawn && (await frame.evaluate(() => !document.querySelector('.dv-row[data-place="800"]:not(.wait)')));
  };
  // The view's change in the same moment as the clipboard's event: the id column's menu › 降序.
  const thenSort = (kind) => frame.evaluate((kind) => {
    const transfer = new DataTransfer();
    const event = new ClipboardEvent(kind, { clipboardData: transfer, bubbles: true, cancelable: true });
    (document.activeElement ?? document.body).dispatchEvent(event);
    document.querySelector('.dv-head-row > .dv-th[data-col="0"]').click();
    const item = [...document.querySelectorAll(".popover .menu-item")].find((node) => node.textContent.trim().startsWith("降序"));
    item?.click();
    return { taken: event.defaultPrevented, sorted: Boolean(item) };
  }, kind);
  await catchClipboard(frame);
  t.check(await range(), "rows 1 to 2,000 selected, row 801 not read");
  const cut = await thenSort("cut");
  t.check(cut.taken && cut.sorted, "Ctrl+X taken by the page, then sorted by id descending", JSON.stringify(cut));
  t.check(await waitFor(t, () => frame.evaluate(() => Boolean(window.__clip)), 15000), "the clipboard written");
  const copied = (await frame.evaluate(() => window.__clip?.plain ?? "")).split("\n");
  t.check(JSON.stringify(copied) === JSON.stringify(want), "the clipboard: 名1 to 名2000 in order", `${copied.length}: ${copied[0]} … ${copied.at(-1)}`);
  t.check(await waitFor(t, async () => (await fs.readFile(file, "utf8")) !== original, 10000), "the cut's cells emptied");
  await sleep(1000);
  const now = (await fs.readFile(file, "utf8")).split("\r\n").slice(1).filter(Boolean);
  const emptied = now.filter((line) => line.split(",")[1] === "").map((line) => Number(line.split(",")[0]));
  t.check(emptied.length === 2000 && emptied[0] === 1 && emptied.at(-1) === 2000, "emptied: rows 1 to 2,000 of the file (the rows copied), none other", `${emptied.length}: ${emptied.slice(0, 3).join(",")} … ${emptied.slice(-3).join(",")}`);
  await frame.evaluate(() => document.querySelector(".dv-scroll").focus());
  await keys(t, "Control", "z");
  t.check(await waitFor(t, async () => (await fs.readFile(file, "utf8")) === original, 8000), "Ctrl+Z: as it was");
  // Sorted again by id's menu (ascending: the file's order), then a copy of the same range, sorted the other way at once.
  t.check(await headerMenu(t, waitFor, frame, 0), "id's menu");
  await choose(frame, "升序");
  t.check(await waitFor(t, () => frame.evaluate(() => document.querySelector('.dv-row[data-place="0"] .dv-cell[data-col="0"]')?.textContent.trim() === "1"), 6000), "sorted ascending");
  await keys(t, "Escape");
  await frame.evaluate(() => { window.__clip = null; });
  t.check(await range(), "the range again, row 801 not read");
  const copy = await thenSort("copy");
  t.check(copy.taken && copy.sorted, "Ctrl+C, then sorted descending", JSON.stringify(copy));
  t.check(await waitFor(t, () => frame.evaluate(() => Boolean(window.__clip)), 15000), "the clipboard written");
  const again = (await frame.evaluate(() => window.__clip?.plain ?? "")).split("\n");
  t.check(JSON.stringify(again) === JSON.stringify(want), "the clipboard: 名1 to 名2000 in order", `${again.length}: ${again[0]} … ${again.at(-1)}`);
  await sleep(500);
  t.check((await fs.readFile(file, "utf8")) === original, "a copy writes nothing");
  { const errors = t.takeErrors(); t.check(errors.length === 0, "no page error", JSON.stringify(errors)); }
}

// U8's review (2026-12-14): Delete and Ctrl+D over a range past 10,000 cells (Ctrl+A on a file of 3,000 rows of 4 columns)
// are said at once (一次最多清空, 一次最多向下填充), no cell made of them first, nothing sent, no 已向下填充 said.
export async function folderDataRangeLimit(t, helpers) {
  const { waitFor } = helpers;
  const folder = await makeData(t);
  await bigCsv(folder.root);
  const file = path.join(folder.root, "big.csv");
  const before = await fs.readFile(file);
  const frame = await open(t, helpers, folder, "big.csv");
  t.check(Boolean(frame), "opened");
  if (!frame) return;
  await sleep(500);
  await pressIn(t, frame, cellOf(0, 1), { once: true });
  await keys(t, "Control", "a");
  t.check(await waitFor(t, () => frame.evaluate(() => document.querySelectorAll(".dv-cell.in-sel").length > 0), 2000), "Ctrl+A: selected");
  const requests = requestsOf(t);
  await keys(t, "Delete");
  t.check(await waitFor(t, () => toastSays(t, "一次最多清空 10,000 格"), 2000), "Delete over 12,000 cells: said at once", await toastText(t));
  await keys(t, "Control", "d");
  t.check(await waitFor(t, () => toastSays(t, "一次最多向下填充 10,000 格"), 2000), "Ctrl+D over them: said at once", await toastText(t));
  await sleep(500);
  t.check(!(await toastSays(t, "已向下填充")), "no 已向下填充 said", await toastText(t));
  t.check(requests.kinds().length === 0, "nothing sent", JSON.stringify(requests.kinds()));
  t.check((await fs.readFile(file)).equals(before), "the file untouched");
  requests.stop();
  { const errors = t.takeErrors(); t.check(errors.length === 0, "no page error", JSON.stringify(errors)); }
}
