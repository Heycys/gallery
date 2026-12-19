import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { choose, docRow, open, pressIn } from "./folder-data.mjs";

// A data file's columns of a kind, its header, its calculation row, 表格设置 and the cards over the table (U6 of the table
// plan; docs/folders.md "Kinds of a column", "A column's header", "The calculation row", "Table settings"): a CSV's columns
// shown as their kinds read them, a kind changed without a byte of the file changing, a status's options and a date's month
// writing words back in the column's own form (folderDataTypes); a name typed in the header written into the file (Enter) or
// not (Esc), kept in Gallery for a file with no header, the sort's button's three presses, a kind kept through a rename's
// undo and redo (folderDataHead); the calculation row's 求和, 平均值, 最早 following a filter and an edit, a large file's
// counted as it is read (folderDataCalc); 固定列, 显示计算行, 属性 and 文件格式 kept in table.json, another tab's followed
// (folderDataSettings); the core's cards over the page's own (folderDataPopovers).

const write = async (file, text) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, text);
};
const hashOf = async (file) => createHash("sha256").update(await fs.readFile(file)).digest("hex");
const STATES = ["待发货", "已付款", "已完成"];
const ROWS = 40;
const amountOf = (at) => (at === 3 ? "n/a" : `${(at * 377) % 9000 + 100}.5`);
const dayOf = (at) => (at === 5 ? "待定" : `2026/${(at % 9) + 1}/${(at % 27) + 1}`);
const noteOf = (at) => (at === 0 ? '"第一行\n第二行"' : at % 4 ? "" : `备注${at}`);
// 编号 (a code by its name), 日期 (2026/8/28: a date, one 待定), 状态 (three words: a status), 金额 (one n/a), 网址, 备注 (the
// first of two lines).
const CSV = `编号,日期,状态,金额,网址,备注\n${Array.from({ length: ROWS }, (_, at) => [at + 1, dayOf(at), STATES[at % 3], amountOf(at), `https://example.com/o/${at + 1}`, noteOf(at)].join(",")).join("\n")}\n`;

async function setup(t, helpers, others = {}) {
  const root = path.join(t.root, "types");
  const name = "orders.csv";
  const file = path.join(root, name);
  await write(file, CSV);
  for (const [other, text] of Object.entries(others)) await write(path.join(root, other), text);
  const folder = { root, id: null };
  const frame = await open(t, helpers, folder, name);
  return { root, folder, file, frame };
}
// Another file of the folder opened from the sidebar (the folder registered once): its frame.
async function openAlso(t, waitFor, folder, name, old) {
  await old?.evaluate(() => { window.__gone = true; }).catch(() => {});
  await t.page.evaluate((selector) => document.querySelector(selector).click(), docRow(folder, name));
  let found = null;
  await waitFor(t, async () => {
    for (const frame of t.page.frames()) {
      if (frame.isDetached() || !frame.url().includes("/generated/")) continue;
      if (await frame.evaluate(() => !window.__gone && document.documentElement.hasAttribute("data-doc-ready") && Boolean(document.querySelector(".dv-row:not(.wait)"))).catch(() => false)) found = frame;
    }
    return Boolean(found);
  }, 15000);
  return found;
}
const esc = (frame) => frame.evaluate(() => (document.activeElement ?? document).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
const numOf = (text) => Number(String(text).replace(/^[^\d-]+/, "").replace(/,/g, ""));
const headTypes = (frame) => frame.evaluate(() => [...document.querySelectorAll(".dv-head-row > .dv-th")].map((th) => `${(th.querySelector(".th-name") ?? th.querySelector(".th-input"))?.textContent}:${th.dataset.type}`).join("|"));
const cellOf = (frame, place, col) => frame.evaluate(({ place, col }) => {
  const cell = document.querySelector(`.dv-row[data-place="${place}"] .dv-cell[data-col="${col}"]`);
  return cell ? { text: cell.textContent, pill: cell.querySelector(".pill")?.textContent ?? null, dirty: Boolean(cell.querySelector(".v-dirty")), url: cell.querySelector(".v-url")?.textContent ?? null, open: Boolean(cell.querySelector(".dv-url-open")), title: cell.querySelector(".v-date")?.title ?? null, cls: cell.className } : null;
}, { place, col });
const menuOpen = (frame) => frame.evaluate(() => document.querySelectorAll(".popover .menu-item").length > 0);
const headMenu = async (t, frame, col, waitFor) => {
  await frame.evaluate((col) => document.querySelector(`.dv-head-row > .dv-th[data-col="${col}"]`).click(), col);
  return waitFor(t, () => menuOpen(frame), 4000);
};
// Every table.json of the studio's data folder (documents/<file id>/table.json), as read.
const tables = async (t) => {
  const documents = path.join(t.root, "data", "documents");
  const out = [];
  for (const id of await fs.readdir(documents).catch(() => [])) {
    const text = await fs.readFile(path.join(documents, id, "table.json"), "utf8").catch(() => null);
    if (text) out.push(JSON.parse(text));
  }
  return out;
};
// Pressed once it is drawn: a change of a column's kind or its menu closed lays the rows out again, drawn at the next frame.
const press = async (t, frame, selector) => {
  await frame.waitForSelector(selector, { timeout: 3000 }).catch(() => {});
  return pressIn(t, frame, selector);
};
const ime = async (t, steps, words) => {
  const client = await t.page.createCDPSession();
  for (const step of steps) await client.send("Input.imeSetComposition", { text: step, selectionStart: step.length, selectionEnd: step.length });
  await client.send("Input.insertText", { text: words });
  await client.detach();
};
const day = (offset) => {
  const date = new Date();
  date.setDate(date.getDate() + offset);
  return `${date.getFullYear()}/${date.getMonth() + 1}/${date.getDate()}`;
};

export async function folderDataTypes(t, helpers) {
  const { waitFor } = helpers;
  const { file, frame } = await setup(t, helpers);
  t.check(Boolean(frame), "opened");
  if (!frame) return;
  const before = await hashOf(file);
  t.check(await waitFor(t, async () => (await headTypes(frame)) === "编号:text|日期:date|状态:select|金额:number|网址:url|备注:text", 6000), "each column's kind's icon: 编号 text (a code by its name), 日期, 状态, 金额, 网址, 备注", await headTypes(frame));
  const first = await cellOf(frame, 0, 1);
  t.check(first?.text === "1月1日" && first.title === "2026/1/1" && first.cls.includes("al-center"), "a date as a reader reads it (centered), its words as the file has them its tip", JSON.stringify(first));
  t.check((await cellOf(frame, 0, 2))?.pill === "待发货", "a status a pill", JSON.stringify(await cellOf(frame, 0, 2)));
  const gray = await cellOf(frame, 3, 3);
  t.check(gray?.dirty && gray.text === "n/a", "a number column's n/a gray, as written", JSON.stringify(gray));
  t.check((await cellOf(frame, 5, 1))?.dirty, "a date column's 待定 gray");
  const amount = await cellOf(frame, 0, 3);
  t.check(amount?.text === "100.5" && amount.cls.includes("al-center"), "a number as written (no format), centered", JSON.stringify(amount));
  const link = await cellOf(frame, 0, 4);
  t.check(link?.url?.includes("example.com/o/1") && link.open, "an address a link, its open button beside it", JSON.stringify(link));

  // 备注 made a number: shown gray where it reads as none, the file's bytes the same.
  await headMenu(t, frame, 5, waitFor);
  await choose(frame, "更改类型");
  await waitFor(t, () => frame.evaluate(() => [...document.querySelectorAll(".popover .menu-item")].some((row) => row.textContent.trim() === "数字")), 3000);
  await choose(frame, "数字");
  t.check(await waitFor(t, async () => (await headTypes(frame)).endsWith("备注:number") && (await cellOf(frame, 0, 5))?.dirty, 5000), "备注 made a number: its words gray", await headTypes(frame));
  await esc(frame);
  t.check(await waitFor(t, async () => (await tables(t)).some((table) => table.columns?.find((each) => each.match?.name === "备注")?.type === "number"), 4000), "table.json says so");
  t.check((await hashOf(file)) === before, "the file's bytes the same: a kind is how Gallery reads it");

  // A status's options under its cell: 已完成 chosen, its name written.
  await press(t, frame, '.dv-row[data-place="0"] .dv-cell[data-col="2"]');
  t.check(await waitFor(t, () => frame.evaluate(() => document.querySelectorAll(".popover .picker-row").length === 3), 3000), "a status's cell: its three options under it");
  await frame.evaluate(() => [...document.querySelectorAll(".popover .picker-row")].find((row) => row.textContent.includes("已完成")).click());
  t.check(await waitFor(t, async () => (await fs.readFile(file, "utf8")).includes("\n1,2026/1/1,已完成,100.5,"), 5000), "已完成 written: the option's name", (await fs.readFile(file, "utf8")).split("\n")[1]);
  // Its search box, an input method: 待发 composed, 待发货 found, Enter.
  await press(t, frame, '.dv-row[data-place="1"] .dv-cell[data-col="2"]');
  await waitFor(t, () => frame.evaluate(() => document.activeElement?.classList.contains("cell-editor-q")), 3000);
  await ime(t, ["d", "dai"], "待发");
  t.check(await waitFor(t, () => frame.evaluate(() => document.querySelector(".popover .picker-row")?.textContent.includes("待发货")), 3000), "composed (输入法): 待发货 found first");
  await t.page.keyboard.press("Enter");
  t.check(await waitFor(t, async () => (await fs.readFile(file, "utf8")).includes("\n2,2026/2/2,待发货,"), 5000), "Enter writes it", (await fs.readFile(file, "utf8")).split("\n").slice(2, 4).join(" | "));

  // A date's month: a day picked, written as the column writes its days (2026/M/D).
  await press(t, frame, '.dv-row[data-place="2"] .dv-cell[data-col="1"]');
  t.check(await waitFor(t, () => frame.evaluate(() => document.querySelector(".popover .cal-mini-title, .popover .cal-mini-head")?.textContent.includes("2026年3月")), 3000), "a date's cell: its month under it (3月, its day's)");
  const picked = await frame.evaluate(() => {
    const days = [...document.querySelectorAll(".popover .cal-mini-day:not(.out)")].filter((node) => node.textContent.trim() === "15");
    days[0]?.click();
    return days.length;
  });
  t.check(picked === 1 && (await waitFor(t, async () => (await fs.readFile(file, "utf8")).includes("\n3,2026/3/15,"), 5000)), "the 15th picked: written 2026/3/15, the column's form", (await fs.readFile(file, "utf8")).split("\n").slice(3, 5).join(" | "));
  // Its field, an input method: 明天 composed, Enter: tomorrow in the column's form.
  await press(t, frame, '.dv-row[data-place="3"] .dv-cell[data-col="1"]');
  await waitFor(t, () => frame.evaluate(() => document.activeElement?.classList.contains("cell-editor-input")), 3000);
  await frame.evaluate(() => document.activeElement.select());
  await ime(t, ["m", "ming"], "明天");
  await t.page.keyboard.press("Enter");
  t.check(await waitFor(t, async () => (await fs.readFile(file, "utf8")).includes(`\n4,${day(1)},`), 5000), "明天 composed in its field (输入法): tomorrow, in the column's form", (await fs.readFile(file, "utf8")).split("\n").slice(4, 6).join(" | "));

  // 金额's format: 千分位, its cells by it; the file the same.
  const beforeFormat = await hashOf(file);
  await headMenu(t, frame, 3, waitFor);
  await choose(frame, "数字格式");
  await waitFor(t, () => frame.evaluate(() => Boolean(document.querySelector(".popover .fmt-grid"))), 3000);
  await frame.evaluate(() => [...document.querySelectorAll(".popover .fmt-grid button")].find((node) => node.textContent.startsWith("千分位")).click());
  t.check(await waitFor(t, async () => /^1,608\.50?$/.test((await cellOf(frame, 4, 3))?.text ?? ""), 4000), "千分位: 1608.5 shown 1,608.5", JSON.stringify(await cellOf(frame, 4, 3)));
  await esc(frame);
  t.check((await hashOf(file)) === beforeFormat, "the file the same: a format is Gallery's");
  t.check(t.takeErrors().length === 0, "no page error");
}

export async function folderDataHead(t, helpers) {
  const { waitFor } = helpers;
  // A second file, of no header, there before the folder is registered (the sidebar lists it).
  const { file, folder, frame } = await setup(t, helpers, { "plain.csv": "1,上海,10\n2,北京,20\n3,广州,30\n" });
  const plain = path.join(path.dirname(file), "plain.csv");
  const plainBefore = await hashOf(plain);
  t.check(Boolean(frame), "opened");
  if (!frame) return;
  // 备注 made a status first (the kind kept through what follows).
  await frame.evaluate(() => document.querySelector('.dv-head-row > .dv-th[data-col="5"] .th-type').click());
  await waitFor(t, () => frame.evaluate(() => [...document.querySelectorAll(".popover .menu-item")].some((row) => row.textContent.trim() === "状态")), 3000);
  t.check(await frame.evaluate(() => !document.querySelector('.dv-head-row > .dv-th[data-col="5"] .th-input')), "the kind's icon pressed: its kinds, no name typed");
  await choose(frame, "状态");
  await esc(frame);
  t.check(await waitFor(t, () => frame.evaluate(() => document.querySelector('.dv-head-row > .dv-th[data-col="5"]')?.dataset.type === "select"), 4000), "备注 a status");

  // Its name typed where it stands: Enter writes it into the file's header.
  await frame.evaluate(() => document.querySelector('.dv-head-row > .dv-th[data-col="5"]').click());
  t.check(await waitFor(t, () => frame.evaluate(() => document.activeElement?.classList.contains("th-input") && Boolean(document.querySelector(".popover .menu-item"))), 3000), "pressed: its name typed in its header, its menu under it");
  await t.page.keyboard.type("说明");
  await t.page.keyboard.press("Enter");
  t.check(await waitFor(t, async () => (await fs.readFile(file, "utf8")).startsWith("编号,日期,状态,金额,网址,说明\n"), 5000), "Enter: written into the file's first row", (await fs.readFile(file, "utf8")).split("\n")[0]);
  t.check(await waitFor(t, () => frame.evaluate(() => !document.querySelector(".popover .menu-item") && document.querySelector('.dv-head-row > .dv-th[data-col="5"] .th-name')?.textContent === "说明"), 4000), "the menu gone, the header named");
  t.check(await waitFor(t, () => frame.evaluate(() => document.querySelector('.dv-head-row > .dv-th[data-col="5"]')?.dataset.type === "select"), 4000), "its kind kept through the rename");
  // Esc: nothing written.
  const named = await hashOf(file);
  await frame.evaluate(() => document.querySelector('.dv-head-row > .dv-th[data-col="2"]').click());
  await waitFor(t, () => frame.evaluate(() => document.activeElement?.classList.contains("th-input")), 3000);
  await t.page.keyboard.type("XX");
  await t.page.keyboard.press("Escape");
  await new Promise((resolve) => setTimeout(resolve, 400));
  t.check((await hashOf(file)) === named && (await frame.evaluate(() => document.querySelector('.dv-head-row > .dv-th[data-col="2"] .th-name')?.textContent)) === "状态", "Esc: the name as it was, nothing written");
  // Undo and redo the rename: the kind stays.
  await frame.evaluate(() => document.activeElement?.blur());
  await t.page.keyboard.down("Control");
  await t.page.keyboard.press("z");
  await t.page.keyboard.up("Control");
  t.check(await waitFor(t, async () => (await fs.readFile(file, "utf8")).startsWith("编号,日期,状态,金额,网址,备注\n"), 5000), "撤销: 备注 again in the file");
  t.check(await waitFor(t, () => frame.evaluate(() => { const th = document.querySelector('.dv-head-row > .dv-th[data-col="5"]'); return th?.querySelector(".th-name")?.textContent === "备注" && th.dataset.type === "select"; }), 5000), "its kind kept through the undo");
  await frame.evaluate(() => document.activeElement?.blur());
  await t.page.keyboard.down("Control");
  await t.page.keyboard.down("Shift");
  await t.page.keyboard.press("z");
  await t.page.keyboard.up("Shift");
  await t.page.keyboard.up("Control");
  t.check(await waitFor(t, async () => (await fs.readFile(file, "utf8")).startsWith("编号,日期,状态,金额,网址,说明\n"), 5000), "重做: 说明 again");
  t.check(await waitFor(t, () => frame.evaluate(() => document.querySelector('.dv-head-row > .dv-th[data-col="5"]')?.dataset.type === "select"), 5000), "and through the redo");

  // The sort's button: 升序, 降序, none.
  const sortButton = '.dv-head-row > .dv-th[data-col="3"] .th-sort-btn';
  const firstAmount = () => frame.evaluate(() => document.querySelector('.dv-row[data-place="0"] .dv-cell[data-col="3"]')?.textContent);
  await frame.evaluate((selector) => document.querySelector(selector).click(), sortButton);
  t.check(await waitFor(t, async () => (await firstAmount()) === "100.5" && (await frame.evaluate(() => document.querySelector('.dv-chip[data-chip="sort"]')?.title.includes("升序"))), 5000), "pressed once: 升序", await firstAmount());
  await frame.evaluate((selector) => document.querySelector(selector).click(), sortButton);
  t.check(await waitFor(t, async () => (await firstAmount()) !== "100.5" && (await frame.evaluate(() => document.querySelector('.dv-chip[data-chip="sort"]')?.title.includes("降序"))), 5000), "twice: 降序", await firstAmount());
  await frame.evaluate((selector) => document.querySelector(selector).click(), sortButton);
  t.check(await waitFor(t, () => frame.evaluate(() => !document.querySelector('.dv-chip[data-chip="sort"]') && !document.querySelector(".th-sort-btn.on")), 5000), "three times: none");

  // A CSV with no header: a name typed is Gallery's alone (table.json), its tip says so.
  const other = await openAlso(t, waitFor, folder, "plain.csv", frame);
  t.check(Boolean(other), "a CSV of no header opened");
  if (!other) return;
  const header = await other.evaluate(() => document.querySelector(".dv-th .th-name")?.textContent);
  if (header !== "列 1") {
    // Detected with a header: 表格设置 › 文件格式 › 第一行是表头 off.
    await t.page.evaluate(() => document.querySelector('.tb-data [data-tool="settings"]').click());
    await waitFor(t, () => menuOpen(other), 3000);
    await choose(other, "文件格式");
    await waitFor(t, () => other.evaluate(() => Boolean(document.querySelector('.dv-settings[data-page="format"]'))), 3000);
    await choose(other, "第一行是表头");
    await waitFor(t, () => other.evaluate(() => document.querySelector(".dv-th .th-name")?.textContent === "列 1"), 5000);
  }
  await other.evaluate(() => document.querySelector('.dv-head-row > .dv-th[data-col="1"]').click());
  await waitFor(t, () => other.evaluate(() => document.activeElement?.classList.contains("th-input")), 3000);
  await t.page.keyboard.type("城市");
  await t.page.keyboard.press("Enter");
  t.check(await waitFor(t, () => other.evaluate(() => document.querySelector('.dv-head-row > .dv-th[data-col="1"] .th-name')?.textContent === "城市"), 4000), "named 城市");
  t.check(await waitFor(t, async () => (await tables(t)).some((table) => table.columns?.some((each) => each.name === "城市")), 4000) && (await hashOf(plain)) === plainBefore, "kept in table.json, the file the same");
  t.check(await other.evaluate(() => document.querySelector('.dv-head-row > .dv-th[data-col="1"]').title.includes("文件没有表头")), "its tip: the file has no header, the name Gallery's alone");
  t.check(t.takeErrors().length === 0, "no page error");
}

export async function folderDataCalc(t, helpers) {
  const { waitFor } = helpers;
  // A file of 1.2 million rows beside it (past what is counted unasked): written before the folder is registered.
  const big = path.join(t.root, "types", "big.csv");
  const lines = 1_200_000;
  await fs.mkdir(path.dirname(big), { recursive: true });
  const handle = await fs.open(big, "w");
  await handle.write("n,v,words\n");
  const chunk = [];
  let total = 0;
  for (let at = 1; at <= lines; at++) {
    total += at % 10;
    chunk.push(`${at},${at % 10},一段用来把文件撑大的文字一段用来把文件撑大的文字`);
    if (chunk.length === 100_000) {
      await handle.write(`${chunk.join("\n")}\n`);
      chunk.length = 0;
    }
  }
  await handle.close();
  const { file, folder, frame } = await setup(t, helpers);
  t.check(Boolean(frame), "opened");
  if (!frame) return;
  t.check(await waitFor(t, () => frame.evaluate(() => document.querySelectorAll(".dv-calc-row .dv-calc-cell").length === 6), 4000), "the calculation row, a cell under each column");
  const calcText = (col, on = frame) => on.evaluate((col) => document.querySelector(`.dv-calc-cell[data-col="${col}"]`)?.textContent ?? "", col);
  const calcIs = async (col, kind, value, on = frame) => {
    const said = await on.evaluate((col) => { const cell = document.querySelector(`.dv-calc-cell[data-col="${col}"]`); return { kind: cell?.querySelector(".calc-k")?.textContent, num: cell?.querySelector(".num")?.textContent }; }, col);
    return said.kind === kind && (typeof value === "string" ? said.num === value : Math.abs(numOf(said.num) - value) < 0.006);
  };
  const pick = async (col, kind) => {
    await frame.evaluate((col) => document.querySelector(`.dv-calc-cell[data-col="${col}"]`).click(), col);
    await waitFor(t, () => menuOpen(frame), 3000);
    await choose(frame, kind);
  };
  const amounts = Array.from({ length: ROWS }, (_, at) => amountOf(at)).filter((each) => each !== "n/a").map(Number);
  const sum = (list) => list.reduce((all, each) => all + each, 0);
  await pick(3, "求和");
  t.check(await waitFor(t, () => calcIs(3, "求和", sum(amounts)), 5000), "金额 求和", await calcText(3));
  await pick(3, "平均值");
  t.check(await waitFor(t, () => calcIs(3, "平均值", sum(amounts) / amounts.length), 5000), "平均值", await calcText(3));
  await pick(1, "最早");
  t.check(await waitFor(t, () => calcIs(1, "最早", "1月1日"), 5000), "日期 最早", await calcText(1));
  t.check(await waitFor(t, async () => (await tables(t)).some((table) => Object.values(table.view?.calc ?? {}).includes("earliest")), 4000), "kept in table.json's view.calc");
  // A filter: 状态 是 已完成, the numbers of its rows.
  await frame.evaluate(() => document.querySelector('.dv-head-row > .dv-th[data-col="2"]').click());
  await waitFor(t, () => menuOpen(frame), 3000);
  await choose(frame, "筛选");
  await waitFor(t, () => frame.evaluate(() => [...document.querySelectorAll(".popover .menu-item")].some((row) => row.textContent.trim() === "已完成")), 3000);
  await choose(frame, "已完成");
  const done = Array.from({ length: ROWS }, (_, at) => at).filter((at) => at % 3 === 2 && at !== 3).map((at) => Number(amountOf(at)));
  t.check(await waitFor(t, () => calcIs(3, "平均值", sum(done) / done.length), 6000), "filtered: the rows that show", await calcText(3));
  await esc(frame);
  await waitFor(t, () => frame.evaluate(() => !document.querySelector(".dv-card")), 3000);
  // A cell edited: the number follows.
  await press(t, frame, '.dv-row[data-place="0"] .dv-cell[data-col="3"]');
  await waitFor(t, () => frame.evaluate(() => Boolean(document.querySelector(".dv-cell.editing .dv-editor"))), 3000);
  await t.page.keyboard.down("Control");
  await t.page.keyboard.press("a");
  await t.page.keyboard.up("Control");
  await t.page.keyboard.type("1000");
  await t.page.keyboard.press("Enter");
  const edited = [...done];
  edited[0] = 1000;
  t.check(await waitFor(t, async () => (await fs.readFile(file, "utf8")).includes("\n3,2026/3/3,已完成,1000,"), 5000), "the cell written");
  t.check(await waitFor(t, () => calcIs(3, "平均值", sum(edited) / edited.length), 6000), "the calculation follows the edit", await calcText(3));

  // A large file: past what is counted unasked (点一下计算); pressed, counted as it is read (计算中… and how far), then its sum.
  const bigFrame = await openAlso(t, waitFor, folder, "big.csv", frame);
  t.check(Boolean(bigFrame), "a file of 1.2 million rows opened");
  if (!bigFrame) return;
  await bigFrame.evaluate(() => {
    window.__said = [];
    const note = () => window.__said.push(document.querySelector('.dv-calc-cell[data-col="1"]')?.textContent ?? "");
    new MutationObserver(note).observe(document.body, { subtree: true, childList: true, characterData: true });
  });
  await bigFrame.evaluate(() => document.querySelector('.dv-calc-cell[data-col="1"]').click());
  await waitFor(t, () => menuOpen(bigFrame), 3000);
  await choose(bigFrame, "求和");
  t.check(await waitFor(t, async () => (await calcText(1, bigFrame)).includes("点一下计算"), 15000), "past what is counted unasked: 点一下计算", await calcText(1, bigFrame));
  await bigFrame.evaluate(() => document.querySelector('.dv-calc-cell[data-col="1"]').click());
  t.check(await waitFor(t, () => calcIs(1, "求和", total, bigFrame), 60000), "pressed: its sum, once read", await calcText(1, bigFrame));
  const said = await bigFrame.evaluate(() => window.__said);
  t.check(said.some((each) => each.includes("计算中")), "计算中… while it was read", JSON.stringify([...new Set(said)].slice(0, 8)));
  t.check(t.takeErrors().length === 0, "no page error");
}

export async function folderDataSettings(t, helpers) {
  const { waitFor } = helpers;
  const { file, frame } = await setup(t, helpers);
  t.check(Boolean(frame), "opened");
  if (!frame) return;
  const before = await hashOf(file);
  const settings = async (on = frame) => {
    await t.page.evaluate(() => document.querySelector('.tb-data [data-tool="settings"]').click());
    return waitFor(t, () => on.evaluate(() => Boolean(document.querySelector('.dv-settings[data-page="main"]'))), 3000);
  };
  t.check(await settings(), "表格设置: its card");
  const rows = await frame.evaluate(() => [...document.querySelectorAll(".dv-settings .menu-item")].map((row) => row.querySelector(".menu-label")?.textContent));
  t.check(JSON.stringify(rows) === JSON.stringify(["文件格式", "固定列", "显示计算行", "单击格子先选中", "属性", "重新识别类型"]), "文件格式 first, then 固定列, 显示计算行, 单击格子先选中, 属性, 重新识别类型", JSON.stringify(rows));
  // 文件格式's page.
  await choose(frame, "文件格式");
  t.check(await waitFor(t, () => frame.evaluate(() => ["分隔符", "引号", "编码", "第一行是表头"].every((words) => [...document.querySelectorAll(".dv-settings .menu-item")].some((row) => row.textContent.includes(words)))), 3000), "文件格式's page: its delimiter, quote, encoding, header");
  await frame.evaluate(() => document.querySelector(".dv-settings .page-head button").click());
  // 固定列 › up to 日期.
  await waitFor(t, () => frame.evaluate(() => Boolean(document.querySelector('.dv-settings[data-page="main"]'))), 3000);
  await choose(frame, "固定列");
  await waitFor(t, () => frame.evaluate(() => Boolean(document.querySelector('.dv-settings[data-page="freeze"]'))), 3000);
  await choose(frame, "到「日期」为止");
  const frozen = (on = frame) => on.evaluate(() => [...document.querySelectorAll(".dv-head-row > .dv-th.dv-frozen")].map((node) => node.dataset.col).join(","));
  t.check(await waitFor(t, async () => (await frozen()) === "0,1", 3000), "two columns frozen", await frozen());
  await frame.evaluate(() => document.querySelector(".dv-settings .page-head button").click());
  // 显示计算行 off.
  await waitFor(t, () => frame.evaluate(() => Boolean(document.querySelector('.dv-settings[data-page="main"]'))), 3000);
  await choose(frame, "显示计算行");
  t.check(await waitFor(t, () => frame.evaluate(() => !document.querySelector(".dv-calc-row")), 3000), "显示计算行 off: no calculation row");
  // 属性 › 备注 hidden.
  await choose(frame, "属性");
  await waitFor(t, () => frame.evaluate(() => Boolean(document.querySelector('.dv-settings[data-page="columns"]'))), 3000);
  await frame.evaluate(() => document.querySelector('.dv-set-col[data-col="5"] [data-eye]').click());
  t.check(await waitFor(t, () => frame.evaluate(() => !document.querySelector('.dv-head-row > .dv-th[data-col="5"]') && document.querySelectorAll(".dv-head-row > .dv-th").length === 5), 3000), "属性: 备注 hidden");
  await esc(frame);
  t.check(await waitFor(t, () => frame.evaluate(() => !document.querySelector(".dv-settings")), 3000), "Esc: the card closed");
  // Kept: the page loaded again.
  await frame.evaluate(() => { window.__gone = true; window.__galleryEditReload(); });
  let again = null;
  await waitFor(t, async () => {
    again = t.page.frames().find((each) => each.url().includes("/generated/") && !each.isDetached()) ?? null;
    return Boolean(again && (await again.evaluate(() => !window.__gone && document.documentElement.hasAttribute("data-doc-ready") && document.querySelectorAll(".dv-head-row > .dv-th").length > 0).catch(() => false)));
  }, 10000);
  t.check(Boolean(again), "the page loaded again");
  if (!again) return;
  t.check(await waitFor(t, async () => (await frozen(again)) === "0,1" && (await again.evaluate(() => !document.querySelector(".dv-calc-row") && document.querySelectorAll(".dv-head-row > .dv-th").length === 5)), 5000), "still: two frozen, no calculation row, 备注 hidden (table.json's)");
  // Another tab's change followed (the stream's table).
  const changed = await again.evaluate(async () => {
    const config = JSON.parse(document.getElementById("gallery-data").textContent);
    const send = (body) => fetch(`${config.base}/__gallery/folder/data-table`, { method: "POST", headers: { "Content-Type": "application/json", "X-Gallery-Token": config.token }, body: JSON.stringify({ slug: config.slug, ...body }) }).then((response) => response.json());
    const one = await send({ view: { frozen: 0, showCalc: true } });
    const column = one.table.columns.find((each) => each.at === 5);
    const two = await send({ column: column.id, set: { hidden: false } });
    return Boolean(one.ok && two.ok);
  });
  t.check(changed && (await waitFor(t, async () => (await frozen(again)) === "" && (await again.evaluate(() => Boolean(document.querySelector(".dv-calc-row")) && document.querySelectorAll(".dv-head-row > .dv-th").length === 6)), 5000)), "another tab's changes followed: none frozen, the calculation row, 备注 back");
  t.check((await hashOf(file)) === before, "the file the same throughout");
  t.check(t.takeErrors().length === 0, "no page error");
}

export async function folderDataPopovers(t, helpers) {
  const { waitFor } = helpers;
  const { frame } = await setup(t, helpers);
  t.check(Boolean(frame), "opened");
  if (!frame) return;
  // A long text's card open (备注's two lines on their card): a header pressed opens its menu all the same.
  await pressIn(t, frame, '.dv-row[data-place="0"] .dv-cell[data-col="5"]', { dx: 12 });
  t.check(await waitFor(t, () => frame.evaluate(() => document.activeElement?.classList.contains("dv-area") && Boolean(document.querySelector(".dv-card"))), 3000), "two lines: their card");
  await pressIn(t, frame, '.dv-head-row > .dv-th[data-col="2"] .th-name');
  t.check(await waitFor(t, () => frame.evaluate(() => Boolean(document.querySelector(".popover .menu-item"))), 3000), "the header pressed: its menu opens");
  await t.page.keyboard.press("Escape");
  t.check(await waitFor(t, () => frame.evaluate(() => !document.querySelector(".popover .menu-item")), 3000), "Esc: closed");
  // 日期's filter: its month over the card; a day pressed there leaves the card open.
  await frame.evaluate(() => document.querySelector('.dv-head-row > .dv-th[data-col="1"]').click());
  await waitFor(t, () => menuOpen(frame), 3000);
  await choose(frame, "筛选");
  t.check(await waitFor(t, () => frame.evaluate(() => Boolean(document.querySelector(".dv-card .dv-value-pick")) && Boolean(document.querySelector(".popover.dv-filter-date .cal-mini-day"))), 3000), "a date's filter: its month over the card");
  const dayBox = await frame.evaluate(() => {
    const node = [...document.querySelectorAll(".popover.dv-filter-date .cal-mini-day:not(.out)")].find((each) => each.textContent.trim() === "10");
    const rect = node.getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  });
  const frameBox = await (await frame.frameElement()).boundingBox();
  await t.page.mouse.click(frameBox.x + dayBox.x, frameBox.y + dayBox.y);
  t.check(await waitFor(t, () => frame.evaluate(() => Boolean(document.querySelector(".dv-card")) && !document.querySelector(".popover.dv-filter-date") && /10/.test(document.querySelector(".dv-card .dv-value-pick")?.textContent ?? "")), 3000), "the 10th pressed: the card still open, the day its value");
  // The header's menu over the card (its header's Enter): Esc closes the menu alone, Esc again the card.
  await frame.evaluate(() => document.querySelector('.dv-head-row > .dv-th[data-col="3"]').focus());
  await t.page.keyboard.press("Enter");
  t.check(await waitFor(t, () => frame.evaluate(() => Boolean(document.querySelector(".popover .menu-item")) && Boolean(document.querySelector(".dv-card"))), 3000), "the header's menu over the filter's card");
  await t.page.keyboard.press("Escape");
  t.check(await waitFor(t, () => frame.evaluate(() => !document.querySelector(".popover .menu-item") && Boolean(document.querySelector(".dv-card"))), 3000), "Esc: the menu closed, the card still open");
  await t.page.keyboard.press("Escape");
  t.check(await waitFor(t, () => frame.evaluate(() => !document.querySelector(".dv-card")), 3000), "Esc again: the card closed");
  t.check(t.takeErrors().length === 0, "no page error");
}
