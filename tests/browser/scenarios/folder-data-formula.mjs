import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { choose, open, pressIn } from "./folder-data.mjs";

// A data file's formula columns, Gallery's own (U9 of the table plan; docs/folders.md "A formula column"), on 订单.csv
// (数量, 单价, 金额; 3 × 19.9 is 59.7 though binary fractions say otherwise): 核对 made from the header's + (新建公式列),
// its formula typed in the editor that opens, {数量} * {单价} - {金额}, every row 0, the file not a byte different, its header's
// tip saying it is Gallery's alone; 小计 = {数量} * {单价} beside it, sorted by from its header (降序) and summed in the
// calculation row; a file column's 更改类型 listing 公式 gray; its cells never edited (a key, Enter, a paste said why), a copy
// the result; a 数量 edited, the row's results following; 数量 taken out of the file by another program: #错误 with why.

const SHOTS = process.env.GALLERY_TEST_SHOTS || null;
const write = async (file, text) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, text);
};
const hashOf = async (file) => createHash("sha256").update(await fs.readFile(file)).digest("hex");
const ROWS = [["A1", "3", "19.9", "59.7"], ["A2", "2", "5", "10"], ["A3", "10", "0.1", "1"], ["A4", "1", "99.99", "99.99"], ["A5", "7", "3", "21"], ["A6", "4", "2.5", "10"]];
const CSV = `订单,数量,单价,金额\n${ROWS.map((row) => row.join(",")).join("\n")}\n`;
const heads = (frame) => frame.evaluate(() => [...document.querySelectorAll(".dv-head-row > .dv-th")].map((th) => `${(th.querySelector(".th-name") ?? th.querySelector(".th-input"))?.textContent}:${th.dataset.type}${"own" in th.dataset ? "*" : ""}`).join("|"));
const column = (frame, at) => frame.evaluate((at) => [...document.querySelectorAll(".dv-row:not(.wait)")].sort((a, b) => Number(a.dataset.place) - Number(b.dataset.place)).map((row) => row.querySelector(`.dv-cell[data-col="${at}"]`)?.textContent ?? null), at);
const firsts = (frame) => column(frame, 0);
const keys = async (t, ...names) => {
  for (const name of names) {
    if (name.includes("+")) {
      const parts = name.split("+");
      for (const part of parts.slice(0, -1)) await t.page.keyboard.down(part);
      await t.page.keyboard.press(parts.at(-1));
      for (const part of parts.slice(0, -1).reverse()) await t.page.keyboard.up(part);
    } else await t.page.keyboard.press(name);
  }
};
const toastSays = (t, words) => t.page.evaluate((words) => [...document.querySelectorAll(".toast")].some((node) => node.textContent.includes(words)), words);
const toastText = (t) => t.page.evaluate(() => [...document.querySelectorAll(".toast")].map((node) => node.textContent).join(" | "));
// The copy (or cut) the browser fires for Ctrl+C (Ctrl+X) on what has the focus: what the page put on the clipboard.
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
const tables = async (t) => {
  const documents = path.join(t.root, "data", "documents");
  const out = [];
  for (const id of await fs.readdir(documents).catch(() => [])) {
    const text = await fs.readFile(path.join(documents, id, "table.json"), "utf8").catch(() => null);
    if (text) out.push(JSON.parse(text));
  }
  return out;
};
const shot = async (t, frame, name) => {
  if (!SHOTS) return;
  await fs.mkdir(SHOTS, { recursive: true });
  for (const theme of ["light", "dark"]) {
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: theme }]);
    await frame.evaluate((theme) => { document.documentElement.dataset.theme = theme; }, theme);
    await new Promise((resolve) => setTimeout(resolve, 250));
    await t.page.screenshot({ path: path.join(SHOTS, `${name}-${theme}.png`) });
  }
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "" }]);
  await frame.evaluate(() => { delete document.documentElement.dataset.theme; });
};
// The new column's menu (the core's: the header's last +, a column's 在左侧插入 and 在右侧插入) open: its name typed, the kind
// 公式 pressed, its formula typed in the editor that opens, Ctrl+Enter.
async function formulaNamed(t, waitFor, frame, name, formula, { shots = null } = {}) {
  const card = await waitFor(t, () => frame.evaluate(() => document.activeElement?.dataset.field === "name" && Boolean(document.querySelector('.popover .type-btn[data-type="formula"]'))), 3000);
  await t.page.keyboard.type(name);
  if (shots) await shot(t, frame, `${shots}-plus`);
  await frame.evaluate(() => document.querySelector('.popover .type-btn[data-type="formula"]').click());
  const editor = await waitFor(t, () => frame.evaluate(() => document.activeElement?.classList.contains("formula-input")), 4000);
  await t.page.keyboard.type(formula);
  const usable = await waitFor(t, () => frame.evaluate(() => document.querySelector(".formula-status")?.textContent === "公式可用"), 3000);
  const preview = await frame.evaluate(() => [...document.querySelectorAll(".formula-preview .fp-row")].map((row) => row.textContent));
  if (shots) await shot(t, frame, `${shots}-editor`);
  await keys(t, "Control+Enter");
  const closed = await waitFor(t, () => frame.evaluate(() => !document.querySelector(".formula-input")), 3000);
  return { card, editor, usable, preview, closed };
}
// The pointer pressed at `from` (the frame's pixels: its middle), moved to `to` in steps and let go (a header dragged).
async function drag(t, frame, from, to) {
  const box = await (await frame.frameElement()).boundingBox();
  const a = { x: box.x + from.x, y: box.y + from.y };
  const b = { x: box.x + to.x, y: box.y + to.y };
  await t.page.mouse.move(a.x, a.y);
  await t.page.mouse.down();
  for (let step = 1; step <= 10; step++) await t.page.mouse.move(a.x + ((b.x - a.x) * step) / 10, a.y + ((b.y - a.y) * step) / 10);
  await t.page.mouse.up();
}
// A formula column made from the header's last +.
async function addFormula(t, waitFor, frame, name, formula, options) {
  await pressIn(t, frame, ".dv-th-add");
  return formulaNamed(t, waitFor, frame, name, formula, options);
}

export async function folderDataFormula(t, helpers) {
  const { waitFor } = helpers;
  const root = path.join(t.root, "formula");
  const file = path.join(root, "订单.csv");
  await write(file, CSV);
  const frame = await open(t, helpers, { root, id: null }, "订单.csv");
  t.check(Boolean(frame), "opened");
  if (!frame) return;
  const before = await hashOf(file);
  t.check(await waitFor(t, async () => (await heads(frame)) === "订单:text|数量:number|单价:number|金额:number", 6000), "the file's four columns", await heads(frame));
  if (SHOTS) await shot(t, frame, "before");

  // 核对 from the header's +: every row 0; the file not a byte different.
  const made = await addFormula(t, waitFor, frame, "核对", "{数量} * {单价} - {金额}", { shots: "check" });
  t.check(made.card && made.editor && made.usable && made.closed, "the +'s menu: its name, 公式 among the kinds; its formula's editor opened on it, 公式可用, Ctrl+Enter", JSON.stringify(made));
  t.check(made.preview.length === 3 && made.preview[0].startsWith("第 1 行") && made.preview.every((row) => row.endsWith("0")), "its preview: the first rows, 0 each", JSON.stringify(made.preview));
  t.check(await waitFor(t, async () => (await heads(frame)) === "订单:text|数量:number|单价:number|金额:number|核对:formula*", 4000), "核对 past the last, Gallery's own", await heads(frame));
  t.check(await waitFor(t, async () => (await column(frame, 4)).join(",") === "0,0,0,0,0,0", 4000), "every row 0 (3 × 19.9 − 59.7 too)", JSON.stringify(await column(frame, 4)));
  const stored = (await tables(t)).flatMap((table) => table.columns ?? []).find((each) => each.virtual);
  t.check(stored?.name === "核对" && /^\{c\d+\} \* \{c\d+\} - \{c\d+\}$/.test(stored.formula ?? ""), "table.json keeps it, its columns by their ids", JSON.stringify(stored));
  const tip = await frame.evaluate(() => document.querySelector(".dv-head-row > .dv-th[data-own]")?.title ?? "");
  t.check(tip.includes("这一列只在 Gallery 里算，不写进文件"), "its header's tip: Gallery's alone", tip);
  t.check((await hashOf(file)) === before, "the file not a byte different");
  if (SHOTS) await shot(t, frame, "check-made");

  // 小计 = {数量} * {单价}: sorted by from its header (降序), summed in the calculation row.
  await addFormula(t, waitFor, frame, "小计", "{数量} * {单价}");
  t.check(await waitFor(t, async () => (await column(frame, 5)).join(",") === "59.7,10,1,99.99,21,10", 4000), "小计 worked out", JSON.stringify(await column(frame, 5)));
  const sortButton = async () => {
    await frame.evaluate(() => {
      const th = [...document.querySelectorAll(".dv-head-row > .dv-th[data-own]")].find((node) => node.textContent.includes("小计"));
      th.querySelector(".th-sort-btn").click();
    });
  };
  await sortButton();
  t.check(await waitFor(t, async () => (await firsts(frame)).join(",") === "A3,A2,A6,A5,A1,A4", 6000), "升序 by 小计 (the server's: 1, 10, 10, 21, 59.7, 99.99)", JSON.stringify(await firsts(frame)));
  await sortButton();
  t.check(await waitFor(t, async () => (await firsts(frame)).join(",") === "A4,A1,A5,A2,A6,A3", 6000), "降序", JSON.stringify(await firsts(frame)));
  if (SHOTS) await shot(t, frame, "sorted");
  await sortButton();
  await waitFor(t, async () => (await firsts(frame)).join(",") === "A1,A2,A3,A4,A5,A6", 6000);
  const calcCell = (at) => frame.evaluate((at) => { const cell = document.querySelector(`.dv-calc-cell[data-at="${at}"]`); return { kind: cell?.querySelector(".calc-k")?.textContent ?? null, num: cell?.querySelector(".num")?.textContent ?? null }; }, at);
  for (const at of [5, 4]) {
    await frame.evaluate((at) => document.querySelector(`.dv-calc-cell[data-at="${at}"]`).click(), at);
    await waitFor(t, () => frame.evaluate(() => document.querySelectorAll(".popover .menu-item").length > 0), 3000);
    await choose(frame, "求和");
  }
  t.check(await waitFor(t, async () => JSON.stringify(await calcCell(5)) === JSON.stringify({ kind: "求和", num: "201.69" }), 6000), "小计's 求和: 201.69", JSON.stringify(await calcCell(5)));
  t.check(await waitFor(t, async () => (await calcCell(4)).num === "0", 6000), "核对's 求和: 0", JSON.stringify(await calcCell(4)));
  if (SHOTS) await shot(t, frame, "summed");

  // A column of the file: 更改类型 lists 公式 gray, its tip saying why.
  await frame.evaluate(() => document.querySelector('.dv-head-row > .dv-th[data-col="1"] .th-type').click());
  await waitFor(t, () => frame.evaluate(() => [...document.querySelectorAll(".popover .menu-item")].some((row) => row.textContent.trim() === "公式")), 3000);
  const gray = await frame.evaluate(() => {
    const row = [...document.querySelectorAll(".popover .menu-item")].find((node) => node.textContent.trim() === "公式");
    return { disabled: row?.getAttribute("aria-disabled") === "true", tip: row?.title || row?.getAttribute("data-tip") || "" };
  });
  t.check(gray.disabled, "公式 gray on a column of the file's 更改类型", JSON.stringify(gray));
  if (SHOTS) await shot(t, frame, "type-gray");
  await keys(t, "Escape");
  await waitFor(t, () => frame.evaluate(() => !document.querySelector(".popover .menu-item")), 2000);

  // A formula naming itself: refused by the server, said why, its formula not kept; then 删除公式列 from its header's menu.
  await addFormula(t, waitFor, frame, "环", "{环} + 1");
  t.check(await waitFor(t, () => toastSays(t, "公式互相引用成环"), 4000), "a loop: said why");
  const refused = t.takeErrors(); // (the browser's line of the refusal's 400, expected)
  t.check(refused.every((line) => /status of 400/.test(line)), "nothing but the refusal's 400", JSON.stringify(refused));
  const loop = (await tables(t)).flatMap((table) => table.columns ?? []).find((each) => each.virtual && each.name === "环");
  t.check(loop?.formula === "", "its formula not kept", JSON.stringify(loop));
  await frame.evaluate(() => [...document.querySelectorAll(".dv-head-row > .dv-th[data-own]")].find((th) => th.textContent.includes("环")).click());
  await waitFor(t, () => frame.evaluate(() => [...document.querySelectorAll(".popover .menu-item")].some((row) => row.textContent.trim() === "删除公式列")), 3000);
  await choose(frame, "删除公式列");
  t.check(await waitFor(t, async () => (await heads(frame)) === "订单:text|数量:number|单价:number|金额:number|核对:formula*|小计:formula*", 4000), "删除公式列: gone", await heads(frame));
  t.check(await waitFor(t, async () => !(await tables(t)).flatMap((table) => table.columns ?? []).some((each) => each.name === "环"), 4000), "and from table.json");
  t.check(await waitFor(t, () => toastSays(t, "已删除公式列「环」"), 3000), "said");

  // Its cells: framed, never edited. Pressed again, Enter, a key and a paste said why; a copy the result as it shows.
  await pressIn(t, frame, '.dv-row[data-place="0"] .dv-cell[data-col="5"]');
  t.check(await waitFor(t, () => frame.evaluate(() => Boolean(document.querySelector('.dv-row[data-place="0"] .dv-cell[data-col="5"][data-cursor]')) && !document.querySelector(".dv-editor")), 2000), "pressed (twice): framed, no field");
  t.check(await waitFor(t, () => toastSays(t, "公式列的格子不能改"), 2000), "pressed again: said why");
  const copied = await clip(frame);
  t.check(copied.plain === "59.7", "Ctrl+C: the result", JSON.stringify(copied));
  await keys(t, "Enter");
  t.check(await waitFor(t, () => toastSays(t, "公式列的格子不能改"), 2000) && (await frame.evaluate(() => !document.querySelector(".dv-editor"))), "Enter: said why, no field");
  await t.page.keyboard.type("5");
  t.check(await frame.evaluate(() => !document.querySelector(".dv-editor")), "a key typed: no field");
  await frame.evaluate(() => {
    const transfer = new DataTransfer();
    transfer.setData("text/plain", "123");
    (document.activeElement ?? document.body).dispatchEvent(new ClipboardEvent("paste", { clipboardData: transfer, bubbles: true, cancelable: true }));
  });
  await new Promise((resolve) => setTimeout(resolve, 500));
  t.check((await hashOf(file)) === before && (await column(frame, 5))[0] === "59.7", "a key and a paste: nothing written");
  // A block pasted from 金额 across 核对 into 小计: 金额's words written, the formulas' skipped. (Its cell framed with no field
  // open: pressed, Esc.)
  await pressIn(t, frame, '.dv-row[data-place="1"] .dv-cell[data-col="3"]', { dx: 12 });
  await waitFor(t, () => frame.evaluate(() => Boolean(document.activeElement?.closest?.(".dv-edit, .dv-card"))), 3000);
  await keys(t, "Escape");
  await waitFor(t, () => frame.evaluate(() => Boolean(document.querySelector('.dv-row[data-place="1"] .dv-cell[data-col="3"][data-cursor]')) && !document.querySelector(".dv-editor, .dv-card")), 3000);
  await frame.evaluate(() => {
    const transfer = new DataTransfer();
    transfer.setData("text/plain", "11\t99\t98");
    (document.activeElement ?? document.body).dispatchEvent(new ClipboardEvent("paste", { clipboardData: transfer, bubbles: true, cancelable: true }));
  });
  t.check(await waitFor(t, async () => (await fs.readFile(file, "utf8")).includes("\nA2,2,5,11\n"), 5000), "the block's 金额 written alone", (await fs.readFile(file, "utf8")).split("\n")[2]);
  t.check(await waitFor(t, () => toastSays(t, "跳过了公式列的 2 格"), 3000), "said: the formula columns' 2 cells skipped", await toastText(t));
  t.check(await waitFor(t, async () => (await column(frame, 4))[1] === "-1", 4000), "核对 follows the row: 2 × 5 − 11", JSON.stringify(await column(frame, 4)));

  // 数量 taken out of the file by another program: #错误, its tip why.
  const lines = (await fs.readFile(file, "utf8")).split("\n").filter(Boolean).map((line) => line.split(",")).map((cells) => [cells[0], cells[2], cells[3]].join(","));
  await fs.writeFile(file, `${lines.join("\n")}\n`);
  t.check(await waitFor(t, async () => (await heads(frame)) === "订单:text|单价:number|金额:number|核对:formula*|小计:formula*", 8000), "数量 gone, the formula columns kept", await heads(frame));
  const error = await frame.evaluate(() => { const node = document.querySelector('.dv-row[data-place="0"] .dv-cell[data-col="3"] .v-error'); return node ? { text: node.textContent, tip: node.title } : null; });
  t.check(error?.text === "#错误" && error.tip.includes("不在文件里"), "#错误, its tip: a column it names is not in the file", JSON.stringify(error));
  if (SHOTS) await shot(t, frame, "error");
  const errors = t.takeErrors();
  t.check(errors.length === 0, "no page error", JSON.stringify(errors));
}

// A JSONL's formula column (its keys read as their kinds: a JSON number as written, null and a key not there none): 合计 =
// {件} * {价} made from the header's + in 表格, worked out where each row is drawn, sorted by from its header (降序), the file
// not a byte different.
export async function folderDataFormulaJsonl(t, helpers) {
  const { waitFor } = helpers;
  const root = path.join(t.root, "formula-jsonl");
  const file = path.join(root, "单.jsonl");
  const LINES = [{ 名: "甲", 件: 2, 价: 3.5 }, { 名: "乙", 件: 10, 价: null }, { 名: "丙", 价: 1 }, { 名: "丁", 件: 4, 价: 2.5 }];
  await write(file, `${LINES.map((line) => JSON.stringify(line)).join("\n")}\n`);
  const frame = await open(t, helpers, { root, id: null }, "单.jsonl");
  t.check(Boolean(frame), "opened");
  if (!frame) return;
  const before = await hashOf(file);
  await t.page.evaluate(() => document.querySelector('.tb-data [data-tool="grid"]').click());
  t.check(await waitFor(t, async () => (await heads(frame)) === "名:text|件:number|价:number", 6000), "表格: its three keys", await heads(frame));
  const made = await addFormula(t, waitFor, frame, "合计", "{件} * {价}");
  t.check(made.card && made.editor && made.usable && made.closed, "the +'s menu: 公式 among the kinds; its formula's editor, 公式可用", JSON.stringify(made));
  t.check(await waitFor(t, async () => (await heads(frame)) === "名:text|件:number|价:number|合计:formula*", 4000), "合计 past the last", await heads(frame));
  t.check(await waitFor(t, async () => (await column(frame, 3)).join(",") === "7,0,0,10", 4000), "7 (甲), 0 (乙: null), 0 (丙: no 件), 10 (丁)", JSON.stringify(await column(frame, 3)));
  await frame.evaluate(() => document.querySelector(".dv-head-row > .dv-th[data-own] .th-sort-btn").click());
  await waitFor(t, async () => (await firsts(frame)).join(",") === "乙,丙,甲,丁" || (await firsts(frame)).join(",") === "丙,乙,甲,丁", 6000);
  await frame.evaluate(() => document.querySelector(".dv-head-row > .dv-th[data-own] .th-sort-btn").click());
  t.check(await waitFor(t, async () => (await firsts(frame)).join(",").startsWith("丁,甲,"), 6000), "降序 by 合计 (the server's)", JSON.stringify(await firsts(frame)));
  t.check((await hashOf(file)) === before, "the file not a byte different");
  t.check(t.takeErrors().length === 0, "no page error");
}

// Formula columns under the table's controls (U8 of the table plan; U9 merged after it): the header's tip, its kind's icon
// opening its formula (the pointer's press); a column's menu 在左侧插入 and 在右侧插入 making one where asked (公式 among the
// kinds; the file as it was); a range over one: copied as its results, Delete, Ctrl+D, a cut and a paste writing the file's
// cells alone and saying how many they skipped (on one alone: why); its header dragged, its `after` alone changed (the file
// not written); a file's column dragged past it, put in left of it, taken out while one stands after it.
export async function folderDataFormulaGrid(t, helpers) {
  const { waitFor } = helpers;
  const root = path.join(t.root, "formula-grid");
  const file = path.join(root, "订单.csv");
  await write(file, CSV);
  const frame = await open(t, helpers, { root, id: null }, "订单.csv");
  t.check(Boolean(frame), "opened");
  if (!frame) return;
  const before = await hashOf(file);
  const seen = [];
  const listen = (request) => {
    if (request.method() === "POST" && /\/__gallery\/folder\/data-(paste|edit)\b/.test(request.url())) seen.push(request.url());
  };
  t.page.on("request", listen);
  const own = async (name) => (await tables(t)).flatMap((table) => table.columns ?? []).find((each) => each.virtual && each.name === name) ?? null;
  const idOf = async (at) => (await tables(t)).flatMap((table) => table.columns ?? []).find((each) => !each.virtual && !each.gone && (each.match?.at ?? each.at) === at)?.id ?? null;
  // Header `name`'s box in the frame (its name's, `inner`), its middle too.
  const headRect = (name, inner = false) => frame.evaluate(({ name, inner }) => {
    const th = [...document.querySelectorAll(".dv-head-row > .dv-th")].find((each) => each.querySelector(".th-name")?.textContent === name);
    const rect = (inner ? th?.querySelector(".th-name") : th)?.getBoundingClientRect();
    return rect ? { left: rect.left, top: rect.top, width: rect.width, height: rect.height, x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 } : null;
  }, { name, inner });
  const menuOf = async (name) => {
    await frame.evaluate((name) => [...document.querySelectorAll(".dv-head-row > .dv-th")].find((th) => th.querySelector(".th-name")?.textContent === name)?.click(), name);
    return waitFor(t, () => frame.evaluate(() => document.querySelectorAll(".popover .menu-item").length > 0), 3000);
  };
  const names = (frame) => frame.evaluate(() => [...document.querySelectorAll(".dv-head-row > .dv-th")].sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left).map((th) => `${th.querySelector(".th-name, .th-input")?.textContent ?? ""}${"own" in th.dataset ? "*" : ""}`).join("|"));
  // Header `name` dragged before header `onto`: picked at its middle, its copy's left edge let go just right of `onto`'s left
  // edge (a column gives way as the copy's leading edge passes its middle).
  const dragBefore = async (name, onto) => {
    const from = await headRect(name);
    const to = await headRect(onto);
    await drag(t, frame, from, { x: from.x + (to.left + 6 - from.left), y: from.y });
  };
  const lineOf = async (n) => (await fs.readFile(file, "utf8")).split("\n")[n];
  const rangeOf = async (fromPlace, fromCol, toPlace, toCol) => {
    // (The cursor's cell pressed again opens its field: another first.)
    const at = await frame.evaluate(() => {
      const cell = document.querySelector(".dv-cell[data-cursor]");
      return cell ? `${cell.closest(".dv-row").dataset.place}:${cell.dataset.col}` : null;
    });
    if (at === `${fromPlace}:${fromCol}`) await pressIn(t, frame, `.dv-row[data-place="5"] .dv-cell[data-col="${fromCol === 0 ? 1 : 0}"]`, { once: true });
    await pressIn(t, frame, `.dv-row[data-place="${fromPlace}"] .dv-cell[data-col="${fromCol}"]`, { once: true });
    if (fromPlace === toPlace && fromCol === toCol) return; // (the cell pressed again: its field)
    await t.page.keyboard.down("Shift");
    await pressIn(t, frame, `.dv-row[data-place="${toPlace}"] .dv-cell[data-col="${toCol}"]`, { once: true });
    await t.page.keyboard.up("Shift");
  };
  const undo = async () => {
    await keys(t, "Control+z");
    return waitFor(t, async () => (await hashOf(file)) === before, 6000);
  };
  t.check(await waitFor(t, async () => (await names(frame)) === "订单|数量|单价|金额", 6000), "the file's four columns", await names(frame));
  const made = await addFormula(t, waitFor, frame, "核对", "{数量} * {单价} - {金额}");
  t.check(made.card && made.closed, "核对 from the header's last +", JSON.stringify(made));
  t.check(await waitFor(t, async () => (await names(frame)) === "订单|数量|单价|金额|核对*", 4000), "核对 past the last", await names(frame));

  // Its header (the core's head now): its tip, its kind's icon's; that icon pressed by the pointer: its formula's page.
  const head = await frame.evaluate(() => {
    const th = document.querySelector(".dv-head-row > .dv-th[data-own]");
    return th ? { tip: th.title, icon: th.querySelector(".th-type")?.title ?? "", type: th.dataset.type } : null;
  });
  t.check(head?.tip.includes("这一列只在 Gallery 里算，不写进文件") && head.type === "formula", "its header's tip: Gallery's alone", JSON.stringify(head));
  t.check(head?.icon === "编辑公式", "its kind's icon's tip: 编辑公式", JSON.stringify(head));
  const hover = await frame.evaluate(() => {
    const rect = document.querySelector(".dv-head-row > .dv-th[data-own] .th-name").getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  });
  const frameBox = await (await frame.frameElement()).boundingBox();
  await t.page.mouse.move(frameBox.x + hover.x, frameBox.y + hover.y);
  if (SHOTS) await shot(t, frame, "grid-hover");
  await pressIn(t, frame, ".dv-head-row > .dv-th[data-own] .th-type");
  t.check(await waitFor(t, () => frame.evaluate(() => document.activeElement?.classList.contains("formula-input")), 3000), "its kind's icon pressed: its formula's page");
  t.check(await frame.evaluate(() => document.querySelector(".formula-input")?.value) === "{数量} * {单价} - {金额}", "its formula by the columns' names", await frame.evaluate(() => document.querySelector(".formula-input")?.value));
  await keys(t, "Escape");
  await waitFor(t, () => frame.evaluate(() => !document.querySelector(".formula-input")), 2000);

  // 金额's menu › 在左侧插入, 公式: 差 left of 金额 (after 单价); 核对's menu › 在右侧插入, 公式: 倍 after 核对. The file as it was.
  t.check(await menuOf("金额"), "金额's menu");
  t.check(await choose(frame, "在左侧插入"), "在左侧插入");
  t.check(await waitFor(t, () => frame.evaluate(() => Boolean(document.querySelector('.popover .type-btn[data-type="formula"]'))), 3000), "the new column's menu lists 公式");
  if (SHOTS) await shot(t, frame, "grid-insert-menu");
  const left = await formulaNamed(t, waitFor, frame, "差", "{金额} - {单价}");
  t.check(left.editor && left.usable && left.closed, "差: its formula's editor, 公式可用", JSON.stringify(left));
  t.check(await waitFor(t, async () => (await names(frame)) === "订单|数量|单价|差*|金额|核对*", 4000), "差 left of 金额", await names(frame));
  t.check(await waitFor(t, async () => (await own("差"))?.after === (await idOf(2)), 3000), "table.json: 差 after 单价", JSON.stringify(await own("差")));
  t.check(await waitFor(t, async () => (await column(frame, 3)).join(",") === "39.8,5,0.9,0,18,7.5", 4000), "差 worked out", JSON.stringify(await column(frame, 3)));
  t.check(await menuOf("核对"), "核对's menu");
  t.check(await choose(frame, "在右侧插入"), "在右侧插入");
  await formulaNamed(t, waitFor, frame, "倍", "{数量} * 2");
  t.check(await waitFor(t, async () => (await names(frame)) === "订单|数量|单价|差*|金额|核对*|倍*", 4000), "倍 right of 核对", await names(frame));
  t.check(await waitFor(t, async () => (await own("倍"))?.after === (await own("核对"))?.id, 3000), "table.json: 倍 after 核对", JSON.stringify(await own("倍")));
  t.check((await hashOf(file)) === before && seen.length === 0, "the file as it was, nothing sent to it", JSON.stringify(seen));

  // A range over 金额 and 核对 (rows 1–2): copied, its results; Delete, Ctrl+D, a cut, a paste: 金额's alone, the skipped said.
  await rangeOf(0, 4, 1, 5);
  const copied = await clip(frame);
  t.check(copied.plain.replace(/\r?\n$/, "") === "59.7\t0\n10\t0", "Ctrl+C: 金额's words and 核对's results", JSON.stringify(copied));
  await keys(t, "Delete");
  t.check(await waitFor(t, async () => (await lineOf(1)) === "A1,3,19.9," && (await lineOf(2)) === "A2,2,5,", 5000), "Delete: 金额's two cells emptied", JSON.stringify([await lineOf(1), await lineOf(2)]));
  t.check(await waitFor(t, () => toastSays(t, "已清空 2 格，跳过了公式列的 2 格"), 3000), "said: 2 of the formula column skipped", await toastText(t));
  t.check(await waitFor(t, async () => (await column(frame, 5)).slice(0, 2).join(",") === "59.7,10", 4000), "核对 follows", JSON.stringify(await column(frame, 5)));
  t.check(await undo(), "Ctrl+Z: as it was");
  await rangeOf(0, 5, 1, 6);
  await keys(t, "Delete");
  t.check(await waitFor(t, () => toastSays(t, "公式列的格子不能改"), 3000), "Delete on the formula columns alone: said why", await toastText(t));
  await rangeOf(0, 4, 2, 5);
  await keys(t, "Control+d");
  t.check(await waitFor(t, async () => (await lineOf(2)) === "A2,2,5,59.7" && (await lineOf(3)) === "A3,10,0.1,59.7", 5000), "Ctrl+D: 金额 filled down", JSON.stringify([await lineOf(2), await lineOf(3)]));
  t.check(await waitFor(t, () => toastSays(t, "已向下填充 2 行，跳过了公式列的 2 格"), 3000), "said: 2 of the formula column skipped", await toastText(t));
  t.check(await undo(), "Ctrl+Z: as it was");
  await rangeOf(0, 4, 1, 5);
  const cut = await clip(frame, "cut");
  t.check(cut.taken && cut.plain.replace(/\r?\n$/, "") === "59.7\t0\n10\t0", "Ctrl+X: 金额's words and 核对's results copied", JSON.stringify(cut));
  t.check(await waitFor(t, async () => (await lineOf(1)) === "A1,3,19.9," && (await lineOf(2)) === "A2,2,5,", 5000), "and 金额's emptied", JSON.stringify([await lineOf(1), await lineOf(2)]));
  t.check(await waitFor(t, () => toastSays(t, "已剪切 2 格，公式列的 2 格只复制、没有清空"), 3000), "said: the formula column's copied, not emptied", await toastText(t));
  t.check(await undo(), "Ctrl+Z: as it was");
  await rangeOf(0, 4, 0, 4);
  await pasteText(frame, "1\t2\n3\t4");
  t.check(await waitFor(t, async () => (await lineOf(1)) === "A1,3,19.9,1" && (await lineOf(2)) === "A2,2,5,3", 5000), "a block pasted over 金额 and 核对: 金额's written", JSON.stringify([await lineOf(1), await lineOf(2), await toastText(t)]));
  t.check(await waitFor(t, () => toastSays(t, "跳过了公式列的 2 格"), 3000), "said: 2 of the formula column skipped", await toastText(t));
  t.check(await undo(), "Ctrl+Z: as it was");
  if (SHOTS) {
    await rangeOf(0, 4, 2, 6);
    await keys(t, "Delete");
    await waitFor(t, () => toastSays(t, "跳过了公式列的 6 格"), 3000);
    await shot(t, frame, "grid-delete");
    await undo();
  }

  // 核对's header dragged before 数量: its `after` alone (订单's; 倍 after it goes with it), the file not written.
  const sent = seen.length;
  await dragBefore("核对", "数量");
  t.check(await waitFor(t, async () => (await names(frame)) === "订单|核对*|倍*|数量|单价|差*|金额", 4000), "核对 before 数量, 倍 with it", await names(frame));
  t.check(await waitFor(t, async () => (await own("核对"))?.after === (await idOf(0)), 3000), "table.json: 核对 after 订单", JSON.stringify(await own("核对")));
  t.check((await hashOf(file)) === before && seen.length === sent, "the file as it was, nothing sent to it");
  t.check(await waitFor(t, async () => (await column(frame, 1)).join(",") === "0,0,0,0,0,0", 3000), "its results where it stands now", JSON.stringify(await column(frame, 1)));

  // 金额 (the file's) dragged before 核对: put before the file's next column (数量), the formula columns by 订单 still.
  await dragBefore("金额", "核对");
  t.check(await waitFor(t, async () => (await lineOf(0)) === "订单,金额,数量,单价", 8000), "the file: 金额 before 数量", await lineOf(0));
  t.check(await waitFor(t, async () => (await names(frame)) === "订单|核对*|倍*|金额|数量|单价|差*", 4000), "shown so", await names(frame));
  t.check(await undo(), "Ctrl+Z: as it was");

  // 单价 (差 stands after it) taken out: 差 after 数量 then; Ctrl+Z, 差 after 单价 again.
  const priceId = await idOf(2);
  await waitFor(t, async () => (await names(frame)) === "订单|核对*|倍*|数量|单价|差*|金额", 4000);
  t.check(await menuOf("单价"), "单价's menu");
  t.check(await choose(frame, "删除"), "删除");
  t.check(await waitFor(t, async () => (await lineOf(0)) === "订单,数量,金额", 8000), "the file: 单价 taken out", await lineOf(0));
  t.check(await waitFor(t, async () => (await names(frame)) === "订单|核对*|倍*|数量|差*|金额", 4000), "差 where 单价 stood", await names(frame));
  t.check((await own("差"))?.after === (await idOf(1)), "table.json: 差 after 数量", JSON.stringify(await own("差")));
  await keys(t, "Escape");
  t.check(await undo(), "Ctrl+Z: as it was");
  t.check(await waitFor(t, async () => (await own("差"))?.after === priceId, 4000), "and 差 after 单价 again", JSON.stringify(await own("差")));

  // A column of the file's put in left of 核对 (its menu's 在左侧插入, 文本): in the file after 订单, 核对 standing after it.
  t.check(await waitFor(t, async () => (await names(frame)) === "订单|核对*|倍*|数量|单价|差*|金额", 4000), "as it was", await names(frame));
  t.check(await menuOf("核对"), "核对's menu");
  t.check(await choose(frame, "在左侧插入"), "在左侧插入");
  await waitFor(t, () => frame.evaluate(() => document.activeElement?.dataset.field === "name" && Boolean(document.querySelector(".popover .type-btn"))), 3000);
  await t.page.keyboard.type("备注");
  await frame.evaluate(() => document.querySelector('.popover .type-btn[data-type="text"]').click());
  t.check(await waitFor(t, async () => (await lineOf(0)) === "订单,备注,数量,单价,金额", 8000), "the file: 备注 after 订单", await lineOf(0));
  t.check(await waitFor(t, async () => (await names(frame)) === "订单|备注|核对*|倍*|数量|单价|差*|金额", 4000), "shown left of 核对", await names(frame));
  t.check(await waitFor(t, async () => (await own("核对"))?.after === (await idOf(1)), 4000), "table.json: 核对 after 备注", JSON.stringify(await own("核对")));
  t.page.off("request", listen);
  const errors = t.takeErrors();
  t.check(errors.length === 0, "no page error", JSON.stringify(errors));
}
