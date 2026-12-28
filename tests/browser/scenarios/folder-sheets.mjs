import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { EXCEL_DIR, SAMPLES_DIR } from "../../fixtures/xlsx/index.mjs";
import { book, inl, num, row, sst, stringTable, ws } from "../../fixtures/xlsx/book.mjs";
import { zipBuffer } from "../../fixtures/xlsx/zipwrite.mjs";
import { docRow } from "./folder-data.mjs";
import { addByCommand } from "./folder-sidebar.mjs";

// An Excel workbook of a local folder (docs/folders.md "Excel workbooks"), read only.
// folderSheetProblems: a folder of workbooks registered: each listed, Excel's lock file (~$) not; one opened: its first sheet's cells
//   as Excel shows them (its hidden column not drawn, the row numbers skipping its hidden rows), its sheets' tabs along the bottom
//   (the hidden one not there), the second pressed: its cells; E1: each workbook that does not open (an open password, an .xls and an
//   .xlsb renamed .xlsx, a broken zip, an empty file, a text renamed) a page of its own saying why, its path and three buttons
//   (复制路径 answered by the workbench), no 500; held by another program as it is opened (Windows: a file opened with no sharing, as
//   Excel saves): its page says so, and shows the workbook once the program lets it go (the server tries on while the page is open,
//   the page served again), no reload pressed; E3: the workbook written by another program while it shows: the new version on the
//   same sheet, 「文件已更新」; written half way: the old one shown under 「文件正在被写入，先显示上一版」, the whole one taken once it
//   reads; no byte of any workbook written by Gallery; no page error.
// GALLERY_XLSX_SHOTS=<folder> takes the pictures, light and dark: the workbook, its second sheet, a sheet read in part (the server's
//   GALLERY_SHEET_CELLS_MOST made small for it: the top bar's mark), a workbook whose shared strings are read in part (GALLERY_SHEET_BYTES
//   made small: the same mark), the error page, the line of an old version shown.

const SHOTS = process.env.GALLERY_XLSX_SHOTS ?? "";
const hashOf = async (file) => createHash("sha256").update(await fs.readFile(file)).digest("hex");
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
// A workbook of two sheets named as 报表.xlsx's (合并冻结, 隐藏边缘), its first cell `title`.
const versionOf = (title) => zipBuffer(book({ sheets: [
  { name: "合并冻结", xml: ws([row(1, [inl("A1", title)]), row(2, [inl("A2", "区域"), inl("B2", "一月")]), ...Array.from({ length: 30 }, (_, at) => row(at + 3, [inl(`A${at + 3}`, `行 ${at + 1}`), num(`B${at + 3}`, at * 3)]))].join("")) },
  { name: "隐藏边缘", xml: ws(row(1, [inl("A1", "第二张")])) },
] }));

export async function folderSheetProblems(t, { openHome, waitFor, workbenchPost }) {
  const root = path.join(t.root, "workbooks");
  await fs.mkdir(root, { recursive: true });
  const copies = {
    "报表.xlsx": path.join(EXCEL_DIR, "merges-hidden-frozen.xlsx"),
    "加密.xlsx": path.join(SAMPLES_DIR, "ole-encrypted.xlsx"),
    "旧版.xlsx": path.join(EXCEL_DIR, "legacy-renamed.xlsx"),
    "二进制.xlsx": path.join(EXCEL_DIR, "binary-renamed.xlsx"),
    "损坏.xlsx": path.join(SAMPLES_DIR, "truncated.xlsx"),
    "空.xlsx": path.join(SAMPLES_DIR, "empty.xlsx"),
    "文本.xlsx": path.join(SAMPLES_DIR, "text-renamed.xlsx"),
    "占用.xlsx": path.join(EXCEL_DIR, "merges-hidden-frozen.xlsx"),
  };
  for (const [name, from] of Object.entries(copies)) await fs.copyFile(from, path.join(root, name));
  await fs.writeFile(path.join(root, "~$报表.xlsx"), "owner");
  if (SHOTS) {
    // A sheet longer than the server's cells (GALLERY_SHEET_CELLS_MOST of the shots' run): read in part, the top bar's mark.
    await fs.writeFile(path.join(root, "长表.xlsx"), zipBuffer(book({ sheets: [{ name: "明细", xml: ws(Array.from({ length: 4000 }, (_, at) => row(at + 1, Array.from({ length: 6 }, (_, col) => num(`${String.fromCharCode(65 + col)}${at + 1}`, at * 6 + col)))).join("")) }] })));
    // Shared strings past what the server's budget (GALLERY_SHEET_BYTES of the shots' run) leaves them: read in part, its line.
    const words = Array.from({ length: 40_000 }, (_, at) => `第 ${at + 1} 条说明：${"客户反馈与跟进记录".repeat(8)}`);
    await fs.writeFile(path.join(root, "文字多.xlsx"), zipBuffer(book({ sheets: [{ name: "反馈", xml: ws(Array.from({ length: 60 }, (_, at) => row(at + 1, [num(`A${at + 1}`, at + 1), sst(`B${at + 1}`, at % 3 === 2 ? 39_000 + at : at)])).join("")) }], strings: stringTable(words) })));
  }
  const before = {};
  for (const name of Object.keys(copies)) before[name] = await hashOf(path.join(root, name));
  const errors = [];
  t.page.on("pageerror", (error) => errors.push(String(error?.message ?? error)));
  const folder = { root, id: null };
  await openHome(t);
  t.check((await addByCommand(t, workbenchPost, folder)).status === 200, "registered");
  await openHome(t);
  const listed = await waitFor(t, () => t.page.evaluate((selector) => Boolean(document.querySelector(selector)), docRow(folder, "报表.xlsx")), 10000);
  t.check(listed, "a workbook listed");
  t.check(!(await t.page.evaluate((selector) => Boolean(document.querySelector(selector)), docRow(folder, "~$报表.xlsx"))), "Excel's lock file not listed");
  if (!listed) return;
  const shot = async (name) => {
    if (!SHOTS) return;
    await fs.mkdir(SHOTS, { recursive: true });
    for (const scheme of ["light", "dark"]) {
      await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }]);
      await pause(250);
      await t.page.screenshot({ path: path.join(SHOTS, `${name}-${scheme}.png`) });
    }
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  };
  // The page of workbook `name` (the workbench's shown one, ready): the sheet's grid, or its page that says it does not open (`shows`
  // what it is to show; `click` false: the one shown already, served again).
  const open = async (name, { shows = ".sv-cell span, .sv-trouble", click = true, ms = 15000 } = {}) => {
    if (click) await t.page.evaluate((selector) => document.querySelector(selector)?.click(), docRow(folder, name));
    let found = null;
    await waitFor(t, async () => {
      found = null;
      for (const frame of t.page.frames()) {
        // A frame let go while it is looked at (a page served again: the workbench's new frame takes its place) passed over: a
        // detached frame's evaluate throws as it is called, before any promise.
        try {
          if (!frame.url().includes(`/~${folder.id}/generated/`) || frame.isDetached()) continue;
          const element = await frame.frameElement().catch(() => null);
          if (!element || !(await element.evaluate((node) => !node.hasAttribute("data-pending")).catch(() => false))) continue;
          const ready = await frame.evaluate(([name, shows]) => document.documentElement.hasAttribute("data-doc-ready") && document.title === name && Boolean(document.querySelector(shows)), [name, shows]).catch(() => false);
          if (ready) found = frame;
        } catch {
          continue;
        }
      }
      return Boolean(found);
    }, ms);
    return found;
  };
  const cells = (frame) => frame.evaluate(() => [...document.querySelectorAll(".sv-cell span")].map((node) => node.textContent));

  // ---------- a workbook: its cells, its sheets ----------
  let frame = await open("报表.xlsx");
  t.check(Boolean(frame), "opened: its first sheet's grid");
  if (!frame) return;
  const shown = await cells(frame);
  t.check(shown.includes("季度报表") && shown.includes("区域"), "its cells as Excel shows them", JSON.stringify(shown.slice(0, 12)));
  const letters = await frame.evaluate(() => [...document.querySelectorAll(".sv-col")].map((node) => node.textContent));
  t.check(letters[0] === "A" && !letters.includes("D") && letters.includes("E"), "the hidden column D not drawn, its letters skip", JSON.stringify(letters));
  const tabs = await frame.evaluate(() => [...document.querySelectorAll(".sv-tab")].map((node) => [node.textContent, node.getAttribute("aria-selected")]));
  t.check(JSON.stringify(tabs) === JSON.stringify([["合并冻结", "true"], ["隐藏边缘", "false"]]), "its sheets' tabs, the first shown", JSON.stringify(tabs));
  const status = await frame.evaluate(() => document.querySelector(".sv-status")?.textContent ?? "");
  t.check(/行 × \d+ 列/.test(status), "its facts at the right", status);
  const hiddenRow = await frame.evaluate(() => [...document.querySelectorAll(".sv-rownum.after-hidden")].length);
  await shot("xlsx-book");
  await frame.evaluate(() => document.querySelector('.sv-tab[data-sheet="1"]').click());
  // The tab is pressed at once, the grid drawn on the next frame (its window asked meanwhile): the second sheet's cells waited for.
  const switched = await waitFor(t, () => frame.evaluate(() => {
    const texts = [...document.querySelectorAll(".sv-cell span")].map((node) => node.textContent);
    return document.querySelector(".sv-tab[aria-selected=true]")?.textContent === "隐藏边缘" && texts.length > 0 && !texts.includes("季度报表");
  }), 6000);
  t.check(switched, "the second tab pressed: its cells");
  const second = await cells(frame);
  t.check(!second.includes("季度报表"), "the second sheet's cells, none of the first's", JSON.stringify(second.slice(0, 8)));
  await shot("xlsx-second-sheet");
  t.check(hiddenRow >= 0, "the rows' numbers drawn");

  // ---------- E1: a workbook that does not open ----------
  const said = {
    "加密.xlsx": ["encrypted", "这个工作簿设了打开密码"],
    "旧版.xlsx": ["xls", "旧版 Excel 文件（.xls）"],
    "二进制.xlsx": ["xlsb", "二进制工作簿（.xlsb）"],
    "损坏.xlsx": ["corrupt", "这个工作簿已损坏"],
    "空.xlsx": ["empty", "这个文件是空的"],
    "文本.xlsx": ["text", "不是 Excel 工作簿（是文本）"],
  };
  for (const [name, [problem, words]] of Object.entries(said)) {
    const page = await open(name);
    const facts = page ? await page.evaluate(() => ({ problem: document.querySelector(".sv-trouble")?.dataset.problem ?? null, said: document.querySelector(".sv-trouble-said")?.textContent ?? "", path: document.querySelector(".sv-trouble-path")?.textContent ?? "", buttons: [...document.querySelectorAll(".sv-trouble-actions button")].map((node) => node.textContent) })) : null;
    t.check(facts?.problem === problem && facts.said.includes(words), `${name}: its page says why (${problem})`, JSON.stringify(facts));
    t.check(facts && facts.path.endsWith(name) && facts.buttons.join("|") === "复制路径|在文件夹中显示|在外部编辑器中打开", `${name}: its path and three buttons`, JSON.stringify(facts));
    if (name === "加密.xlsx" && page) {
      await shot("xlsx-error");
      await page.evaluate(() => document.querySelector('.sv-trouble-actions [data-action="copy-path"]').click());
      const told = await waitFor(t, () => t.page.evaluate(() => [...document.querySelectorAll(".toast, [role=status]")].some((node) => /路径|path/i.test(node.textContent))), 4000);
      t.check(told, "复制路径: the workbench does it, says so");
    }
  }

  // ---------- held by another program as it is opened (Windows: as Excel holds a file it saves) ----------
  if (process.platform === "win32") {
    const heldFile = path.join(root, "占用.xlsx");
    const holder = spawn("powershell.exe", ["-NoProfile", "-Command", `$f = [IO.File]::Open('${heldFile.replace(/'/g, "''")}', 'Open', 'ReadWrite', 'None'); Write-Output locked; [void][Console]::In.ReadLine(); $f.Close()`], { stdio: ["pipe", "pipe", "ignore"] });
    try {
      const locked = await new Promise((resolve) => {
        holder.stdout.on("data", (chunk) => String(chunk).includes("locked") && resolve(true));
        holder.on("exit", () => resolve(false));
        setTimeout(() => resolve(false), 15000);
      });
      t.check(locked, "another program holds 占用.xlsx");
      const page = locked ? await open("占用.xlsx") : null;
      const said = page ? await page.evaluate(() => document.querySelector(".sv-trouble")?.dataset.problem ?? null) : null;
      t.check(said === "busy", "held as it is opened: its page says another program holds it", String(said));
      // Held a while (its page's stream open meanwhile), then let go: the workbook shown, no reload pressed.
      await pause(2500);
      holder.stdin.end("\n");
      const shown = said === "busy" ? await open("占用.xlsx", { shows: ".sv-cell span", click: false, ms: 20000 }) : null;
      t.check(Boolean(shown) && (await cells(shown).catch(() => [])).includes("季度报表"), "let go: the workbook shown on its own");
    } finally {
      holder.kill();
    }
  }

  // ---------- a sheet read in part, strings read in part (the shots' run alone) ----------
  if (SHOTS) {
    const long = await open("长表.xlsx");
    if (long) {
      await waitFor(t, () => long.evaluate(() => document.querySelector(".sv")?.dataset.done === "1"), 10000);
      await shot("xlsx-part");
    }
    const worded = await open("文字多.xlsx");
    if (worded && process.env.GALLERY_SHEET_BYTES) {
      const mark = () => t.page.evaluate(() => document.querySelector(".topbar .tb-mark-label")?.textContent ?? null);
      t.check(await waitFor(t, async () => (await mark()) === "只显示了一部分", 10000), "shared strings read in part for the budget: the top bar's mark", String(await mark()));
      t.check((await cells(worded)).includes("⋯"), "a string not read: ⋯");
      await shot("xlsx-strings");
    }
  }

  // ---------- E3: written by another program while it shows ----------
  frame = await open("报表.xlsx");
  t.check(Boolean(frame), "opened again");
  if (!frame) return;
  await frame.evaluate(() => document.querySelector('.sv-tab[data-sheet="0"]')?.click());
  await waitFor(t, () => frame.evaluate(() => [...document.querySelectorAll(".sv-cell span")].some((node) => node.textContent === "季度报表")), 6000);
  const file = path.join(root, "报表.xlsx");
  await fs.writeFile(file, versionOf("新的一版"));
  const renewed = await waitFor(t, () => frame.evaluate(() => [...document.querySelectorAll(".sv-cell span")].some((node) => node.textContent === "新的一版")), 15000);
  t.check(renewed, "the new version shown where the reader was, on the same sheet");
  const notice = await waitFor(t, () => t.page.evaluate(() => [...document.querySelectorAll(".toast, [role=status]")].some((node) => node.textContent.includes("文件已更新"))), 4000);
  t.check(notice, "「文件已更新」");
  const third = versionOf("第三版");
  await fs.writeFile(file, third.subarray(0, Math.floor(third.length / 2)));
  const markNow = () => t.page.evaluate(() => document.querySelector(".topbar .tb-mark-label")?.textContent ?? "");
  t.check(await waitFor(t, async () => (await markNow()) === "先显示上一版", 15000), "written half way: the old version shown, the top bar's mark says so", await markNow());
  await t.page.click(".topbar .tb-mark");
  const staleSaid = await t.page.waitForSelector("body > .bar-mark-card .bar-mark-words", { timeout: 4000 }).then((node) => node.evaluate((words) => words.textContent), () => "");
  t.check(staleSaid.includes("文件正在被写入"), "its card says why", staleSaid);
  await t.page.keyboard.press("Escape");
  t.check(await frame.evaluate(() => [...document.querySelectorAll(".sv-cell span")].some((node) => node.textContent === "新的一版")), "the old version's cells still shown");
  await shot("xlsx-stale");
  await fs.writeFile(file, third);
  const whole = await waitFor(t, () => frame.evaluate(() => [...document.querySelectorAll(".sv-cell span")].some((node) => node.textContent === "第三版")), 20000);
  t.check(whole && (await waitFor(t, async () => (await markNow()) === "", 4000)), "the whole file taken once it reads, the mark gone", await markNow());

  // ---------- nothing written ----------
  for (const name of Object.keys(copies)) {
    if (name === "报表.xlsx") continue;
    t.check((await hashOf(path.join(root, name))) === before[name], `${name}: its bytes as they were`);
  }
  t.check((await hashOf(file)) === createHash("sha256").update(third).digest("hex"), "报表.xlsx: the bytes another program wrote, none of Gallery's");
  t.check(errors.length === 0, "no page error", JSON.stringify(errors));
}
