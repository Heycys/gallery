import fs from "node:fs/promises";
import path from "node:path";
import { book, inl, num, row, ws } from "../../fixtures/xlsx/book.mjs";
import { writeGrid } from "../../fixtures/xlsx/generate.mjs";
import { zipBuffer } from "../../fixtures/xlsx/zipwrite.mjs";
import { docRow } from "./folder-data.mjs";
import { addByCommand } from "./folder-sidebar.mjs";

// A workbook of a size the page has to be shown before the sheet is read (docs/folders.md "Excel workbooks", its Performance; D1,
// D4 and D5 of the Excel work: the probe tests/probes/xlsx-scale.mjs measures the same at a million rows, this is what a page says).
// folderSheetLarge: a grid of 300,000 rows by 12 columns: its first rows drawn while the sheet is still being read (the page's
//   data-done "0", its line saying 正在读取), the rows it says it has growing as they are read and never fewer, then 300,000 行 × 12 列
//   and no more reading; the last row reachable (Ctrl+End: L300000) and its cells right; the server answering something else all the
//   while (a folder's tree, its slowest answer held to a few seconds); then the same workbook on a server that keeps 3,600 rows
//   (GALLERY_SHEET_CELLS_MOST): only that many rows, the top bar's mark 只显示了一部分, its words 这个工作表太大，只显示了前 N 行; and a workbook of ten sheets that the
//   reader goes through with Ctrl+PageDown nine times at once, faster than they read: the last sheet shown, its own cells, its own
//   line, the page not stuck on one of the others.

const LARGE_ROWS = 300_000;
const COLS = 12;
const KEPT_ROWS = 3_600;
const SHEETS = 10;
const SHEET_ROWS = 40_000;
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const rowsIn = (status) => {
  const found = /^([\d,]+) 行 × (\d+) 列/.exec(status);
  return found ? Number(found[1].replace(/,/g, "")) : null;
};

// The workbook of ten sheets: sheet i's cell at row r, column B is i * 1,000,000 + r (which sheet a cell is of).
const tenSheets = () => zipBuffer(book({
  sheets: Array.from({ length: SHEETS }, (_, at) => ({
    name: `表${at + 1}`,
    xml: ws(Array.from({ length: SHEET_ROWS }, (_, r) => row(r + 1, [num(`A${r + 1}`, r + 1), num(`B${r + 1}`, (at + 1) * 1_000_000 + r + 1), inl(`C${r + 1}`, `第 ${r + 1} 行`), num(`D${r + 1}`, (r + 1) * 3)])).join("")),
  })),
}));

export async function folderSheetLarge(t, { openHome, waitFor, workbenchPost }) {
  const root = path.join(t.root, "workbooks");
  await fs.mkdir(root, { recursive: true });
  await writeGrid(path.join(root, "大表.xlsx"), { rows: LARGE_ROWS, cols: COLS });
  await fs.writeFile(path.join(root, "十张.xlsx"), tenSheets());
  const folder = { root, id: null };
  await openHome(t);
  t.check((await addByCommand(t, workbenchPost, folder)).status === 200, "registered");
  await openHome(t);
  t.check(await waitFor(t, () => t.page.evaluate((selector) => Boolean(document.querySelector(selector)), docRow(folder, "大表.xlsx")), 10000), "listed");
  const errors = [];
  t.page.on("pageerror", (error) => errors.push(String(error?.message ?? error)));

  // The workbook's page once it has its first cells drawn (the workbench's shown one): its frame.
  const open = async (name, { ms = 30000 } = {}) => {
    await t.page.evaluate((selector) => document.querySelector(selector)?.click(), docRow(folder, name));
    let found = null;
    await waitFor(t, async () => {
      found = null;
      for (const frame of t.page.frames()) {
        try {
          if (!frame.url().includes(`/~${folder.id}/generated/`) || frame.isDetached()) continue;
          const element = await frame.frameElement().catch(() => null);
          if (!element || !(await element.evaluate((node) => !node.hasAttribute("data-pending")).catch(() => false))) continue;
          const seen = await frame.evaluate((name) => document.documentElement.hasAttribute("data-doc-ready") && document.title === name && document.querySelectorAll(".sv-cell span").length > 0, name).catch(() => false);
          if (seen) found = frame;
        } catch {
          continue;
        }
      }
      return Boolean(found);
    }, ms);
    return found;
  };
  // A press on the first drawn cell (the frame takes the focus: Ctrl+End, Ctrl+PageDown are its keys).
  const pressFirst = async (t, frame) => {
    const box = await (await frame.frameElement()).boundingBox();
    const rect = await frame.evaluate(() => {
      const node = document.querySelector(".sv-cell");
      if (!node) return null;
      const { left, top, width, height } = node.getBoundingClientRect();
      return { left, top, width, height };
    });
    if (rect) await t.page.mouse.click(box.x + rect.left + Math.min(rect.width / 2, 20), box.y + rect.top + rect.height / 2);
  };
  const state = (frame) => frame.evaluate(() => ({ done: document.querySelector(".sv")?.dataset.done ?? null, status: document.querySelector(".sv-status")?.textContent ?? "", cells: document.querySelectorAll(".sv-cell span").length, address: document.querySelector(".sv")?.dataset.address ?? "" })).catch(() => null);

  // ---------- D1: the first screen before the read ends, the rows growing ----------
  let frame = await open("大表.xlsx");
  t.check(Boolean(frame), "大表.xlsx: its first cells drawn");
  if (!frame) return;
  const early = await state(frame);
  t.check(early?.done === "0" && /正在读取/.test(early.status), "the first screen is there while the sheet is still being read", JSON.stringify(early));
  const first = await frame.evaluate(() => ({ a1: document.querySelector('.sv-cell[data-at="0:0"]')?.textContent ?? null, b1: document.querySelector('.sv-cell[data-at="0:1"]')?.textContent ?? null }));
  t.check(first.a1 === "1", "its first cell is the file's", JSON.stringify(first));
  // The server answers others while it reads: a folder's tree asked every 250 ms, the slowest answer.
  const tree = `http://127.0.0.1:${t.port}/~${folder.id}/__gallery/folder/tree?dir=`;
  const seen = [];
  const waits = [];
  let last = early.status;
  const began = Date.now();
  let current = early;
  while (current?.done !== "1" && Date.now() - began < 90000) {
    const asked = Date.now();
    const answered = await fetch(tree).then((response) => response.status, () => 0);
    waits.push([answered, Date.now() - asked]);
    current = await state(frame);
    if (current && current.status !== last) {
      seen.push(current.status);
      last = current.status;
    }
    await pause(250);
  }
  const counts = [early.status, ...seen].map(rowsIn).filter((count) => count !== null);
  t.check(current?.done === "1", "the sheet read to its end", JSON.stringify(current));
  t.check(counts.length >= 2 && counts.every((count, at) => at === 0 || count >= counts[at - 1]) && new Set(counts).size >= 2, "the rows the page says it has grow while it reads, never fewer", counts.join(" → "));
  t.check(current?.status === `${LARGE_ROWS.toLocaleString("zh-CN")} 行 × ${COLS} 列`, "read: all its rows and columns, no more reading", current?.status);
  t.check(waits.length > 0 && waits.every(([status]) => status === 200) && Math.max(...waits.map(([, ms]) => ms)) < 4000, "the server answered a folder's tree all the while (each answer 200, the slowest under 4 s)", JSON.stringify({ n: waits.length, slowest: Math.max(0, ...waits.map(([, ms]) => ms)), statuses: [...new Set(waits.map(([status]) => status))] }));
  // The last row reached: Ctrl+End, its address and its cells.
  await pressFirst(t, frame);
  await t.page.keyboard.down("Control");
  await t.page.keyboard.press("End");
  await t.page.keyboard.up("Control");
  t.check(await waitFor(t, async () => (await state(frame))?.address === `L${LARGE_ROWS}`, 8000), "Ctrl+End: the last cell, L300000", JSON.stringify(await state(frame)));
  t.check(await waitFor(t, () => frame.evaluate((last) => document.querySelector(`.sv-cell[data-at="${last - 1}:0"]`)?.textContent === String(last), LARGE_ROWS), 8000), "the last row drawn, its number the file's", await frame.evaluate((last) => document.querySelector(`.sv-cell[data-at="${last - 1}:0"]`)?.textContent ?? "(no cell)", LARGE_ROWS));
  t.check(await frame.evaluate(() => [...document.querySelectorAll(".sv-rownum")].some((node) => node.textContent === "300000")), "its row number 300000 in the left band");

  // ---------- D5: ten sheets gone through at once ----------
  frame = await open("十张.xlsx");
  t.check(Boolean(frame), "十张.xlsx opened");
  if (!frame) return;
  await pressFirst(t, frame);
  for (let at = 1; at < SHEETS; at += 1) {
    await t.page.keyboard.down("Control");
    await t.page.keyboard.press("PageDown");
    await t.page.keyboard.up("Control");
    await pause(30);
  }
  t.check(await waitFor(t, () => frame.evaluate((name) => document.querySelector(".sv-tab[aria-selected=true]")?.textContent === name, `表${SHEETS}`), 6000), "ten sheets in a moment: the last one's tab is the one shown", await frame.evaluate(() => document.querySelector(".sv-tab[aria-selected=true]")?.textContent ?? ""));
  t.check(await waitFor(t, async () => (await state(frame))?.done === "1", 40000), "the last sheet read to its end", JSON.stringify(await state(frame)));
  // (Read to its end is said before the window in view has come, on a busy machine: the first cells with words in them.)
  let cells = null;
  await waitFor(t, async () => Boolean((cells = await frame.evaluate(() => ({ b1: document.querySelector('.sv-cell[data-at="0:1"]')?.textContent ?? null, c2: document.querySelector('.sv-cell[data-at="1:2"]')?.textContent ?? null })))?.b1), 8000);
  t.check(cells.b1 === String(SHEETS * 1_000_000 + 1) && cells.c2 === "第 2 行", "its cells are the last sheet's own, none of another's", JSON.stringify(cells));
  t.check((await state(frame))?.status === `${SHEET_ROWS.toLocaleString("zh-CN")} 行 × 4 列`, "its line is its own", (await state(frame))?.status);

  // ---------- D4: a sheet past the server's cells: its first rows, why the rest are not ----------
  await t.restart({ env: { GALLERY_SHEET_CELLS_MOST: String(KEPT_ROWS * COLS) } });
  await openHome(t);
  t.check(await waitFor(t, () => t.page.evaluate((selector) => Boolean(document.querySelector(selector)), docRow(folder, "大表.xlsx")), 15000), "listed again after the server restarted with a smaller limit");
  frame = await open("大表.xlsx");
  t.check(Boolean(frame), "大表.xlsx opened on the smaller limit");
  if (!frame) return;
  t.check(await waitFor(t, async () => (await state(frame))?.done === "1", 40000), "read as far as it may", JSON.stringify(await state(frame)));
  await t.page.waitForSelector(".topbar .tb-mark", { timeout: 5000 }); // (the top bar's mark 只显示了一部分, its words in its card)
  await t.page.click(".topbar .tb-mark");
  const cut = { ...(await state(frame)), part: await t.page.waitForSelector("body > .bar-mark-card .bar-mark-words", { timeout: 5000 }).then((node) => node.evaluate((words) => words.textContent)) };
  await t.page.keyboard.press("Escape");
  const said = /只显示了前 ([\d,]+) 行/.exec(cut?.part ?? "");
  const kept = said ? Number(said[1].replace(/,/g, "")) : null;
  t.check(kept !== null && Math.abs(kept - KEPT_ROWS) <= 200 && /这个工作表太大/.test(cut.part), "the page says the sheet is too large and how many rows it shows", JSON.stringify(cut));
  t.check(rowsIn(cut?.status ?? "") === kept, "the rows it has are the rows it says", JSON.stringify(cut));
  t.check(errors.length === 0, "no error in the page", errors.join(" | "));
}
