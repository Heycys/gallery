import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { addByCommand } from "./folder-sidebar.mjs";

// A local folder's CSV and JSONL (docs/folders.md "CSV and JSONL", stage P7 of the local folders),
// shown (written a cell at a time since the reader's 2026-12-06 feedback: folder-data-edit.mjs): a CSV as a table
// straight at the page's top whose header stands still, sorted by a column's menu and filtered by a filter's card, its
// 文件格式 chosen from the workbench's top bar (meta.json), the file's bytes and time the same after all of it
// (folderDataCsv); a JSONL as records opened into their trees, a bad line as it is, a big integer's digits and a key
// written twice as written, then as a table of its keys (the top bar's 表格), a cell's whole value in a card
// (folderDataJsonl); lines appended to a log followed at its end, counted on the pill when the reader is elsewhere, the
// file written anew read again where the reader was (folderDataFollow); its icon in the sidebar and the browser's tab,
// never in the file (folderDataIcon); the 1 GB gate, a JSONL's first screen in under a second in the browser (folderDataLarge).

const write = async (file, text) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, text);
};
const hashOf = async (file) => {
  const stat = await fs.stat(file);
  return `${createHash("sha256").update(await fs.readFile(file)).digest("hex")} ${stat.mtimeMs}`;
};
export const docRow = (folder, name) => `.section[data-folder="${folder.id}"] .row.folder-doc[data-path="${name}"]`;

const CSV = `订单,城市,金额,备注\r\n${Array.from({ length: 300 }, (_, at) => `${at + 1},${["上海", "北京", "广州"][at % 3]},${(at * 37) % 1000}.5,${at === 0 ? '"发票, 抬头"' : at === 1 ? '"多\r\n行"' : at === 2 ? '"他说""好"""' : ""}`).join("\r\n")}\r\n`;
const JSONL = [
  '{"id":1,"level":"info","request_id":12345678901234567890,"user":{"name":"张三","tags":["a","b"]}}',
  "{bad json",
  "",
  '{"id":2,"level":"warn","k":"first","k":"second"}',
  ...Array.from({ length: 200 }, (_, at) => `{"id":${at + 3},"level":"${["info", "error"][at % 2]}","ms":${(at * 13) % 500}}`),
].join("\n") + "\n";

export async function makeData(t, name = "sheets") {
  const root = path.join(t.root, name);
  await write(path.join(root, "orders.csv"), CSV);
  await write(path.join(root, "log.jsonl"), JSONL);
  await write(path.join(root, "notes.md"), "# 笔记\n");
  return { root, id: null };
}

// The viewer's frame of a document (the workbench's shown one, ready, its rows drawn).
export async function viewer(t, waitFor, folder, timeout = 15000) {
  let found = null;
  const came = await waitFor(t, async () => {
    found = null;
    for (const frame of t.page.frames()) {
      if (!frame.url().includes(`/~${folder.id}/generated/`) || frame.isDetached()) continue;
      const element = await frame.frameElement().catch(() => null);
      if (!element || !(await element.evaluate((node) => !node.hasAttribute("data-pending")).catch(() => false))) continue;
      if (await frame.evaluate(() => document.documentElement.hasAttribute("data-doc-ready") && Boolean(document.querySelector(".dv-row:not(.wait), .dv-rec"))).catch(() => false)) found = frame;
    }
    return Boolean(found);
  }, timeout);
  return came ? found : null;
}

export async function open(t, { openHome, waitFor, workbenchPost }, folder, name) {
  await openHome(t);
  t.check((await addByCommand(t, workbenchPost, folder)).status === 200, "registered");
  await openHome(t);
  await t.page.waitForSelector(docRow(folder, name), { timeout: 10000 });
  await t.page.evaluate((selector) => document.querySelector(selector).click(), docRow(folder, name));
  return viewer(t, waitFor, folder);
}
export const rowsOf = (frame) => frame.evaluate(() => [...document.querySelectorAll(".dv-row:not(.wait)")]
  .sort((a, b) => Number(a.dataset.place) - Number(b.dataset.place))
  .map((row) => [row.querySelector(".dv-num").textContent, ...[...row.querySelectorAll(".dv-cell")].map((cell) => cell.textContent)]));
// A row of the editor's menu card (menu.mjs) in the viewer's frame, by its words, pressed.
export const choose = (frame, words) => frame.evaluate((words) => {
  const row = [...document.querySelectorAll(".ge-pop-row, .popover .menu-item")].find((node) => node.textContent.trim().startsWith(words));
  row?.click();
  return Boolean(row);
}, words);

// A CSV's column (`at`) made a kind as 更改类型 makes it (the data-table route, table.json alone; the page follows by its
// stream): the scenarios about a text cell's field have orders.csv's 城市 (three cities, guessed a status) as words. Returns
// whether the header says so.
export async function asKind(t, waitFor, frame, at, type = "text") {
  const status = await frame.evaluate(async ({ at, type }) => {
    const config = JSON.parse(document.getElementById("gallery-data").textContent);
    const response = await fetch(`${config.base}/__gallery/folder/data-table`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Gallery-Token": config.token },
      body: JSON.stringify({ slug: config.slug, column: config.table?.columns?.find((each) => each.at === at)?.id ?? { at }, set: { type } }),
    });
    return response.status;
  }, { at, type });
  return status === 200 && waitFor(t, () => frame.evaluate(({ at, type }) => document.querySelector(`.dv-head-row > .dv-th[data-col="${at}"]`)?.dataset.type === type, { at, type }), 4000);
}

// A press of the pointer on what `selector` names in the viewer's frame (`dx`: px from its left; its middle when null). A
// table's cell is opened as a reader opens it (单击格子先选中, the table's default since U8 of the table plan: the first press
// selects it, a second on it opens its field or its card); `once`: pressed once alone (selected).
export async function pressIn(t, frame, selector, { dx = null, once = false } = {}) {
  const frameBox = await (await frame.frameElement()).boundingBox();
  const boxOf = () => frame.evaluate((selector) => {
    const node = document.querySelector(selector);
    if (!node) return null;
    const rect = node.getBoundingClientRect();
    return { x: rect.left, y: rect.top, width: rect.width, height: rect.height };
  }, selector);
  // (Waited for: a table's rows are drawn again in the frame after a change of its columns.)
  let box = await boxOf();
  for (let tries = 0; !box && tries < 20; tries++) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    box = await boxOf();
  }
  if (!box) return false;
  const x = frameBox.x + box.x + (dx ?? box.width / 2);
  const y = frameBox.y + box.y + box.height / 2;
  await t.page.mouse.click(x, y);
  if (once || !/\.dv-cell\b/.test(selector)) return true;
  const open = await frame.evaluate(() => Boolean(document.querySelector(".dv-editor, .dv-card")) || !document.querySelector(".dv-cell[data-cursor]"));
  if (!open) await t.page.mouse.click(x, y);
  return true;
}

export async function folderDataCsv(t, helpers) {
  const { waitFor } = helpers;
  const folder = await makeData(t);
  const file = path.join(folder.root, "orders.csv");
  const before = await hashOf(file);
  const frame = await open(t, helpers, folder, "orders.csv");
  t.check(Boolean(frame), "opened: the data viewer, its first rows drawn");
  if (!frame) return;
  const row = await t.page.evaluate((selector) => {
    const node = document.querySelector(selector);
    return { format: node?.dataset.format, ext: node?.querySelector(".row-ext")?.textContent, icon: Boolean(node?.querySelector(".row-icon svg")) };
  }, docRow(folder, "orders.csv"));
  t.check(row.format === "csv" && row.ext === ".csv" && row.icon, "the sidebar lists it with its format's icon, its extension faint", JSON.stringify(row));
  const head = await frame.evaluate(() => ({
    columns: [...document.querySelectorAll(".dv-th .dv-th-name")].map((node) => node.textContent),
    top: document.querySelector(".dv-head-row").getBoundingClientRect().top,
    title: Boolean(document.querySelector(".dv-title, .dv-facts")),
  }));
  const crumbs = await t.page.evaluate(() => [...document.querySelectorAll(".topbar .crumb .t")].map((node) => node.textContent).join(" / "));
  t.check(crumbs === "sheets / orders.csv" && head.columns.join("|") === "订单|城市|金额|备注", "the top bar says its folder and its name; its header's columns", JSON.stringify({ crumbs, head }));
  t.check(head.top === 0 && !head.title, "the table straight at the page's top, no block of facts over it", JSON.stringify(head));
  const first = await rowsOf(frame);
  t.check(first[0]?.[4] === "发票, 抬头" && first[1]?.[4] === "多 ↵ 行" && first[2]?.[4] === '他说"好"', "RFC 4180: a quoted comma, a line break (shown ↵), a doubled quote", JSON.stringify(first.slice(0, 3)));
  // The header stands still as the rows scroll.
  const stays = await frame.evaluate(async () => {
    const scroll = document.querySelector(".dv-scroll");
    const top = document.querySelector(".dv-head-row").getBoundingClientRect().top;
    scroll.scrollTop = 2000;
    await new Promise((resolve) => setTimeout(resolve, 200));
    const after = document.querySelector(".dv-head-row").getBoundingClientRect().top;
    const firstShown = Math.min(...[...document.querySelectorAll(".dv-row:not(.wait)")].filter((node) => node.getBoundingClientRect().bottom > document.querySelector(".dv-head-row").getBoundingClientRect().bottom).map((node) => Number(node.querySelector(".dv-num").textContent)));
    scroll.scrollTop = 0;
    await new Promise((resolve) => setTimeout(resolve, 200));
    return { top, after, firstShown };
  });
  t.check(stays.top === stays.after && stays.firstShown > 40, "the header stays where it is while the rows scroll under it", JSON.stringify(stays));
  // A column's edge dragged: it widens, its cells with it.
  const frameBox = await (await frame.frameElement()).boundingBox();
  const grip = await frame.evaluate(() => {
    const box = document.querySelector('.dv-th[data-col="1"] .dv-grip').getBoundingClientRect();
    return { x: box.left + box.width / 2, y: box.top + box.height / 2, width: document.querySelector('.dv-th[data-col="1"]').getBoundingClientRect().width };
  });
  await t.page.mouse.move(frameBox.x + grip.x, frameBox.y + grip.y);
  await t.page.mouse.down();
  await t.page.mouse.move(frameBox.x + grip.x + 30, frameBox.y + grip.y, { steps: 3 });
  await t.page.mouse.move(frameBox.x + grip.x + 60, frameBox.y + grip.y, { steps: 3 });
  await t.page.mouse.up();
  const widened = await waitFor(t, () => frame.evaluate((before) => {
    const th = document.querySelector('.dv-th[data-col="1"]')?.getBoundingClientRect().width ?? 0;
    const cell = document.querySelector('.dv-row[data-place="0"] .dv-cell[data-col="1"]')?.getBoundingClientRect().width ?? -9;
    return Math.abs(th - before - 60) <= 2 && Math.abs(cell - th) <= 1;
  }, grip.width), 3000);
  t.check(widened, "a column's edge dragged 60px: it and its cells 60px wider");

  // A column's menu: 降序.
  await frame.evaluate(() => document.querySelector('.dv-th[data-col="2"]').click());
  t.check(await waitFor(t, () => frame.evaluate(() => document.querySelectorAll(".ge-pop-row, .popover .menu-item").length > 0), 4000), "the column's menu");
  await choose(frame, "降序");
  const sorted = await waitFor(t, async () => {
    const rows = await rowsOf(frame);
    return rows.length > 3 && rows[0][3] === "999.5" && Number(rows[1][3]) <= 999.5;
  }, 8000);
  t.check(sorted, "sorted by the column, descending (numbers by value)", JSON.stringify((await rowsOf(frame)).slice(0, 3)));
  t.check(await frame.evaluate(() => document.querySelector('.dv-chip[data-chip="sort"]')?.textContent === "金额" && Boolean(document.querySelector(".dv-th .th-sort-btn.on"))), "the sort's chip, the header's arrow");

  // A filter's card: 城市 (a status: three cities, guessed) 是 广州, picked from its options.
  await frame.evaluate(() => document.querySelector('.dv-th[data-col="1"]').click());
  await waitFor(t, () => frame.evaluate(() => document.querySelectorAll(".ge-pop-row, .popover .menu-item").length > 0), 4000);
  await choose(frame, "筛选");
  t.check(await waitFor(t, () => frame.evaluate(() => Boolean(document.querySelector(".dv-card .dv-value-pick")) && [...document.querySelectorAll(".popover .menu-item")].some((row) => row.textContent.trim() === "广州")), 4000), "a filter's card: a status's options to pick from, under it");
  await choose(frame, "广州");
  const filtered = await waitFor(t, () => frame.evaluate(() => document.querySelector(".dv-count")?.textContent === "筛选出 100 行"), 8000);
  t.check(filtered, "filtered as typed: 100 rows", await frame.evaluate(() => document.querySelector(".dv-count")?.textContent));
  const cities = new Set((await rowsOf(frame)).map((each) => each[2]));
  t.check(cities.size === 1 && cities.has("广州"), "every row shown is 广州's, still sorted", [...cities].join());
  await t.page.keyboard.press("Escape");
  t.check(await frame.evaluate(() => document.querySelector('.dv-chip[data-chip="filter"]')?.textContent.includes("城市：是 广州")), "the filter's chip");

  // 表格设置 › 文件格式 (the top bar's): 第一行是表头 off, the columns 列 1… and the header a row; then 自动识别 again.
  await t.page.evaluate(() => document.querySelector('.tb-data [data-tool="settings"]').click());
  await waitFor(t, () => frame.evaluate(() => document.querySelectorAll(".ge-pop-row, .popover .menu-item").length > 0), 4000);
  t.check(await frame.evaluate(() => [...document.querySelectorAll(".popover .menu-item")].some((row) => row.textContent.includes("文件格式") && row.textContent.includes("逗号 · UTF-8 · 有表头"))), "表格设置: 文件格式 first, the file's now at its right");
  await choose(frame, "文件格式");
  await waitFor(t, () => frame.evaluate(() => document.querySelector('.dv-settings[data-page="format"]') !== null), 4000);
  await choose(frame, "第一行是表头");
  const plain = await waitFor(t, () => frame.evaluate(() => [...document.querySelectorAll(".dv-th .dv-th-name")].map((node) => node.textContent).join("|") === "列 1|列 2|列 3|列 4"), 8000);
  t.check(plain, "no header: its columns 列 1…, a sort and filters by them gone", await frame.evaluate(() => [...document.querySelectorAll(".dv-th .dv-th-name")].map((node) => node.textContent).join("|")));
  const firstRow = (await rowsOf(frame))[0];
  t.check(firstRow?.[1] === "订单", "the header's record is the first row now", JSON.stringify(firstRow));
  const documents = path.join(t.root, "data", "documents");
  const kept = await Promise.all((await fs.readdir(documents).catch(() => [])).map((id) => fs.readFile(path.join(documents, id, "meta.json"), "utf8").then(JSON.parse, () => null)));
  t.check(kept.some((each) => each?.csv?.header === false && each.csv.detected === false), "kept in Gallery's data folder (documents/<file id>/meta.json), by the document's file id", JSON.stringify(kept));
  await t.page.evaluate(() => document.querySelector('.tb-data [data-tool="settings"]').click());
  await waitFor(t, () => frame.evaluate(() => document.querySelectorAll(".ge-pop-row, .popover .menu-item").length > 0), 4000);
  await choose(frame, "文件格式");
  await waitFor(t, () => frame.evaluate(() => document.querySelector('.dv-settings[data-page="format"]') !== null), 4000);
  await choose(frame, "恢复自动识别");
  t.check(await waitFor(t, () => frame.evaluate(() => document.querySelector(".dv-th .dv-th-name")?.textContent === "订单"), 8000), "detected again: its header back");
  t.check((await hashOf(file)) === before, "the file's bytes and time the same: sorting, filtering and 文件格式 wrote nothing");
  t.check(t.takeErrors().length === 0, "no page error");
}

export async function folderDataJsonl(t, helpers) {
  const { waitFor } = helpers;
  const folder = await makeData(t);
  const file = path.join(folder.root, "log.jsonl");
  const before = await hashOf(file);
  const frame = await open(t, helpers, folder, "log.jsonl");
  t.check(Boolean(frame), "opened: its records");
  if (!frame) return;
  const lines = await frame.evaluate(() => [...document.querySelectorAll(".dv-rec")].sort((a, b) => Number(a.dataset.place) - Number(b.dataset.place)).slice(0, 4).map((node) => ({
    n: node.querySelector(".dv-num").textContent, odd: node.dataset.odd ?? null, badge: node.querySelector(".dv-badge")?.textContent ?? null, words: node.querySelector(".dv-preview, .dv-raw, .dv-blank")?.textContent ?? "",
  })));
  t.check(lines[0]?.words.includes("request_id: 12345678901234567890"), "a big integer's digits as the file writes them", JSON.stringify(lines[0]));
  t.check(lines[1]?.odd === "bad" && lines[1].badge === "无法解析" && lines[1].words === "{bad json", "a bad line as it is, marked", JSON.stringify(lines[1]));
  t.check(lines[2]?.odd === "blank" && lines[2].words === "空行", "an empty line said so", JSON.stringify(lines[2]));
  t.check(lines[3]?.words.includes('k: "first"') && lines[3].words.includes('k: "second"'), "a key written twice: both", JSON.stringify(lines[3]));
  const tip = await frame.evaluate(() => document.querySelector('.dv-rec[data-place="1"] .dv-badge')?.title ?? "");
  t.check(/第 2 个字符/.test(tip), "why it does not read, in its tip", tip);
  // Opened into its tree; the duplicate key marked.
  await frame.evaluate(() => document.querySelector('.dv-rec[data-place="3"] .dv-rec-line').click());
  const tree = await waitFor(t, () => frame.evaluate(() => Boolean(document.querySelector('.dv-rec[data-place="3"] .dv-tree .dv-tag'))), 4000);
  t.check(tree, "its tree, the second k marked 重复的键");
  const below = await waitFor(t, () => frame.evaluate(() => {
    const opened = document.querySelector('.dv-rec[data-place="3"]').getBoundingClientRect();
    const next = document.querySelector('.dv-rec[data-place="4"]').getBoundingClientRect();
    return opened.height > 64 && next.top >= opened.bottom - 1;
  }), 4000);
  t.check(below, "the records below it moved down by its tree");
  await frame.evaluate(() => document.querySelector('.dv-rec[data-place="0"] .dv-rec-line').click());
  const nested = await waitFor(t, () => frame.evaluate(() => [...document.querySelectorAll('.dv-rec[data-place="0"] .dv-tree .dv-node-words')].map((node) => node.textContent).join("|").includes("name: \"张三\"")), 4000);
  t.check(nested, "a nested object opened in the tree");
  // 表格 (the top bar's): a column for each key, the bad line a row of its own.
  await t.page.evaluate(() => document.querySelector('.tb-data [data-tool="grid"]').click());
  const columns = await waitFor(t, () => frame.evaluate(() => [...document.querySelectorAll(".dv-th .dv-th-name")].map((node) => node.textContent).join("|").startsWith("id|level|request_id|user|k")), 6000);
  t.check(columns, "表格: its keys as columns, in the order they came", await frame.evaluate(() => [...document.querySelectorAll(".dv-th .dv-th-name")].map((node) => node.textContent).join("|")));
  const grid = await rowsOf(frame);
  t.check(grid[0]?.[3] === "12345678901234567890" && grid[1]?.[0] === "2" && grid[1].length === 1, "the big integer's cell as written, the bad line a row of its own", JSON.stringify(grid.slice(0, 2)));
  t.check(await frame.evaluate(() => document.querySelector('.dv-row[data-place="1"] .dv-whole .dv-badge')?.textContent === "无法解析"), "marked there too");
  t.check(await frame.evaluate(() => document.querySelector('.dv-row[data-place="3"] .dv-dup')?.textContent === "×2"), "a key written twice: its cell says so");
  // A cell's whole value: the user object's tree in a card.
  await pressIn(t, frame, '.dv-row[data-place="0"] .dv-cell[data-col="3"]');
  const peek = await waitFor(t, () => frame.evaluate(() => document.querySelector(".dv-card.dv-peek .dv-tree")?.textContent.includes("张三")), 4000);
  t.check(peek, "a cell pressed: its whole value in a card (an object as its tree)");
  await t.page.keyboard.press("Escape");
  // Sorted by a key in the table.
  await frame.evaluate(() => document.querySelector('.dv-th[data-col="ms"]').click());
  await waitFor(t, () => frame.evaluate(() => document.querySelectorAll(".ge-pop-row, .popover .menu-item").length > 0), 4000);
  await choose(frame, "降序");
  t.check(await waitFor(t, async () => (await rowsOf(frame))[0]?.[6] === "496", 8000), "sorted by ms, descending", JSON.stringify((await rowsOf(frame)).slice(0, 2)));
  t.check((await hashOf(file)) === before, "the file untouched");
  t.check(t.takeErrors().length === 0, "no page error");
}

export async function folderDataFollow(t, helpers) {
  const { waitFor } = helpers;
  const folder = await makeData(t);
  const file = path.join(folder.root, "log.jsonl");
  const frame = await open(t, helpers, folder, "log.jsonl");
  t.check(Boolean(frame), "opened");
  if (!frame) return;
  const count = () => t.page.evaluate(() => {
    const said = [...document.querySelectorAll(".tb-data-facts div")].map((node) => node.textContent).join("|");
    return said;
  });
  await t.page.evaluate(() => document.querySelector(".topbar .tb-right > .icon-btn[aria-haspopup='menu']").click());
  t.check(await waitFor(t, async () => (await count()).startsWith("JSONL · 204 行"), 6000), "every line counted (更多's foot)", await count());
  await t.page.keyboard.press("Escape");
  // At the end: lines appended are followed.
  await frame.evaluate(() => { const scroll = document.querySelector(".dv-scroll"); scroll.scrollTop = scroll.scrollHeight; });
  await new Promise((resolve) => setTimeout(resolve, 300));
  await fs.appendFile(file, '{"id":900,"msg":"追加一"}\n{"id":901,"msg":"追加二"}\n');
  const followed = await waitFor(t, () => frame.evaluate(() => {
    const scroll = document.querySelector(".dv-scroll");
    const last = [...document.querySelectorAll(".dv-rec")].find((node) => node.querySelector(".dv-num").textContent === "206");
    return Boolean(last) && last.getBoundingClientRect().bottom <= scroll.getBoundingClientRect().bottom + 2;
  }), 8000);
  t.check(followed, "appended at the end: the new lines shown, followed", await count());
  // Elsewhere: counted on the pill, the reader left where they are.
  await frame.evaluate(() => { document.querySelector(".dv-scroll").scrollTop = 0; });
  await new Promise((resolve) => setTimeout(resolve, 300));
  await fs.appendFile(file, '{"id":902}\n{"id":903}\n{"id":904}\n');
  const pill = await waitFor(t, () => frame.evaluate(() => document.querySelector(".dv-status.on.action")?.textContent === "有 3 行新内容"), 8000);
  t.check(pill, "not at the end: 有 3 行新内容, the reader where they were", await frame.evaluate(() => document.querySelector(".dv-status")?.textContent));
  t.check(await frame.evaluate(() => document.querySelector(".dv-scroll").scrollTop === 0), "not moved");
  await frame.evaluate(() => document.querySelector(".dv-status.action").click());
  t.check(await waitFor(t, () => frame.evaluate(() => Boolean([...document.querySelectorAll(".dv-rec")].find((node) => node.querySelector(".dv-num").textContent === "209"))), 4000), "the pill pressed: at the end");
  // Written anew (a line in the middle changed): read again where the reader was.
  await frame.evaluate(() => { document.querySelector(".dv-scroll").scrollTop = 100 * 32; });
  await new Promise((resolve) => setTimeout(resolve, 400));
  const topBefore = await frame.evaluate(() => Math.min(...[...document.querySelectorAll(".dv-rec")].filter((node) => node.getBoundingClientRect().top >= document.querySelector(".dv-scroll").getBoundingClientRect().top - 1).map((node) => Number(node.querySelector(".dv-num").textContent))));
  const text = await fs.readFile(file, "utf8");
  await fs.writeFile(file, text.replace('{"id":100,', '{"id":100,"changed":"改了中间这一行",'));
  const reread = await waitFor(t, () => frame.evaluate(() => [...document.querySelectorAll(".dv-rec")].some((node) => node.textContent.includes("改了中间这一行"))), 8000);
  t.check(reread, "a line in the middle changed: read again");
  const topAfter = await frame.evaluate(() => Math.min(...[...document.querySelectorAll(".dv-rec")].filter((node) => node.getBoundingClientRect().top >= document.querySelector(".dv-scroll").getBoundingClientRect().top - 1).map((node) => Number(node.querySelector(".dv-num").textContent))));
  t.check(Math.abs(topAfter - topBefore) <= 1, "where the reader was kept", JSON.stringify({ topBefore, topAfter }));
  t.check(t.takeErrors().length === 0, "no page error");
}

export async function folderDataIcon(t, helpers) {
  const { waitFor, workbenchPost } = helpers;
  const folder = await makeData(t);
  const file = path.join(folder.root, "orders.csv");
  const before = await hashOf(file);
  const frame = await open(t, helpers, folder, "orders.csv");
  t.check(Boolean(frame), "opened");
  if (!frame) return;
  t.check(await frame.evaluate(() => !document.querySelector(".dv-icon, .dv-title")), "no head of its own: the table at its top");
  const doc = await t.page.evaluate((selector) => document.querySelector(selector)?.dataset.id.split("/")[1], docRow(folder, "orders.csv"));
  t.check((await workbenchPost(t, "icon", { slug: doc, icon: "📊" }, `/~${folder.id}`)).status === 200, "更换图标 (the sidebar's, as for any document of a folder)");
  t.check(await waitFor(t, () => t.page.evaluate(() => decodeURIComponent(document.querySelector('link[rel="icon"]')?.href ?? "").includes("📊")), 6000), "the browser's tab shows it (told on its stream, the session's icon)");
  t.check(await waitFor(t, () => t.page.evaluate((selector) => {
    const picture = document.querySelector(`${selector} .row-icon img.page-icon`);
    return Boolean(picture) && new URL(picture.src).searchParams.get("value") === "📊";
  }, docRow(folder, "orders.csv")), 8000), "its row in the sidebar too");
  t.check((await hashOf(file)) === before, "the file untouched: the icon is Gallery's (meta.json)");
  t.check(t.takeErrors().length === 0, "no page error");
}

export async function folderDataLarge(t, helpers) {
  const { openHome, waitFor, workbenchPost } = helpers;
  const megabytes = Number(process.env.GALLERY_TEST_BIG_MB || 1024);
  const root = path.join(t.root, "big");
  await fs.mkdir(root, { recursive: true });
  const file = path.join(root, "big.jsonl");
  const line = (at) => `{"ts":"2026-12-06T08:00:00.000Z","level":"info","msg":"请求 ${at}","path":"/api/orders/${at % 977}","ms":${(at * 37) % 900},"request_id":${9007199254740993n + BigInt(at)},"user":{"id":${at % 5000},"city":"上海"}}`;
  const block = Buffer.from(Array.from({ length: 20000 }, (_, at) => line(at)).join("\n") + "\n");
  const handle = await fs.open(file, "w");
  try {
    for (let written = 0; written < megabytes * 1048576;) written += (await handle.write(block)).bytesWritten;
  } finally {
    await handle.close();
  }
  const folder = { root, id: null };
  try {
    await openHome(t);
    t.check((await addByCommand(t, workbenchPost, folder)).status === 200, "registered");
    await openHome(t);
    await t.page.waitForSelector(docRow(folder, "big.jsonl"), { timeout: 10000 });
    const clicked = Date.now();
    await t.page.evaluate((selector) => document.querySelector(selector).click(), docRow(folder, "big.jsonl"));
    const frame = await viewer(t, waitFor, folder, 20000);
    const shown = Date.now() - clicked;
    t.check(Boolean(frame), "opened");
    if (!frame) return;
    // The page's own clock: from its navigation to the first screen drawn (data-first-screen), the server's answer in it.
    const own = await frame.evaluate(() => Number(document.documentElement.dataset.firstScreen));
    const rows = await frame.evaluate(() => document.querySelectorAll(".dv-rec").length);
    const digits = await frame.evaluate(() => document.querySelector('.dv-rec[data-place="0"] .dv-preview')?.textContent.includes("request_id: 9007199254740993"));
    console.log(`  folderDataLarge: a ${megabytes} MB JSONL, first screen ${own} ms after its page was asked for, ${shown} ms after the click in the sidebar`);
    t.check(own > 0 && own < 1000 && rows > 10, `its first screen in under a second: ${own} ms (${rows} records drawn)`);
    t.check(digits, "its request ids' digits as written");
    t.check(t.takeErrors().length === 0, "no page error");
  } finally {
    await fs.rm(file, { force: true });
  }
}
