import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { choose, pressIn } from "./folder-data.mjs";
import { addByCommand } from "./folder-sidebar.mjs";
import { toggle } from "./source-view.mjs";

// A data file's raw records (A7; docs/folders.md "Raw records"): 复制原始记录 and the 原文 view put at the record the table was at.
// dataRawRecords:
//   - a CSV with a byte order mark, CRLF and a line break inside quotes, sorted by a column (the rows in another order than the
//     file's): a record selected; the 原文 view at its lines (selected, the first at the top), found by the record, never by its place
//     in the sorted table; 复制原始记录 of it (the row's ⋯) the file's own bytes (the quoted CRLF in it), of three rows selected the
//     three in the order they show, joined by the file's CRLF;
//   - a JSONL's long words in the reading panel (展开阅读): its 复制原始记录 the record's whole line;
//   - a JSONL of 200 MB as its records: the last one pressed, 复制原始记录 of it (its ⋯) the file's line; the 原文 view the stream's
//     window (its 片段 line over it), at that line (marked), the server's memory growing by far less than the file while it does,
//     the page's too; nothing of any file written.
// GALLERY_DATA_RAW_SHOTS=<folder>: its pictures, light and dark.

const SHOTS = process.env.GALLERY_DATA_RAW_SHOTS ?? "";
const shot = async (t, name) => {
  if (!SHOTS) return;
  await fs.mkdir(SHOTS, { recursive: true });
  await t.page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
};
const shots = async (t, name) => {
  if (!SHOTS) return;
  await t.sleep(500);
  await shot(t, `${name}-light`);
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "dark" }]);
  await t.sleep(400);
  await shot(t, `${name}-dark`);
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
};
const stamp = async (file) => {
  const stat = await fs.stat(file);
  const hash = createHash("sha256");
  for await (const chunk of (await fs.open(file)).createReadStream()) hash.update(chunk);
  return `${hash.digest("hex")} ${stat.size} ${stat.mtimeMs}`;
};
const docRow = (folder, name) => `.section[data-folder="${folder.id}"] .row.folder-doc[data-path="${name}"]`;
// The frame of doc `id` shown (of face `face`, or the document view) once its page is ready, or null.
async function shownFrame(t, waitFor, id, face = null, timeout = 15000) {
  let found = null;
  await waitFor(t, async () => {
    found = null;
    const src = await t.page.evaluate(() => document.querySelector("iframe.report-frame:not([data-pending])")?.src.replace("?ahead", "") ?? "");
    if (!src || (face ? !src.endsWith(`?view=${face}`) : src.includes("?view="))) return false;
    if (!src.includes(`/generated/${id}.html`)) return false;
    const frame = t.page.frames().find((each) => !each.isDetached() && each.url() === src);
    if (!frame) return false;
    const ready = await frame.evaluate((face) => document.documentElement.hasAttribute("data-doc-ready") && (face ? Boolean(document.querySelector(".cm-content, .tvs-scroll")) : Boolean(document.querySelector(".dv-scroll"))), face).catch(() => false);
    if (ready) found = frame;
    return ready;
  }, timeout);
  return found;
}
// The menu's row that starts with `words`, pressed with the mouse (the clipboard is asked for in a press of the reader's own).
async function pressMenu(t, frame, words) {
  const frameBox = await (await frame.frameElement()).boundingBox();
  const box = await frame.evaluate((words) => {
    const row = [...document.querySelectorAll(".ge-pop-row")].find((node) => node.textContent.trim().startsWith(words));
    const rect = row?.getBoundingClientRect();
    return rect ? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 } : null;
  }, words);
  if (!box) return false;
  await t.page.mouse.click(frameBox.x + box.x, frameBox.y + box.y);
  return true;
}
const clipboard = (t) => t.page.evaluate(() => navigator.clipboard.readText().catch(() => null));
// The source page's CodeMirror: its selection's first and last lines and words, and the line at the top of its window.
const selectionIn = (frame) => frame.evaluate(() => {
  const view = document.querySelector(".cm-content")?.cmTile?.root?.view;
  if (!view) return null;
  const { from, to } = view.state.selection.main;
  const top = view.state.doc.lineAt(view.lineBlockAtHeight(Math.max(0, -view.documentTop + 1)).from).number;
  return { first: view.state.doc.lineAt(from).number, last: view.state.doc.lineAt(to).number, words: view.state.sliceDoc(from, to), top };
});
// The working set of process `pid`, bytes (tasklist's), or null.
function memoryOf(pid) {
  try {
    if (process.platform === "win32") {
      const line = execFileSync("tasklist", ["/FI", `PID eq ${pid}`, "/FO", "CSV", "/NH"], { encoding: "utf8", windowsHide: true });
      const kilobytes = /"([\d,.\s]+)\s*K"/.exec(line)?.[1]?.replace(/[^\d]/g, "");
      return kilobytes ? Number(kilobytes) * 1024 : null;
    }
    return Number(execFileSync("ps", ["-o", "rss=", "-p", String(pid)], { encoding: "utf8" }).trim()) * 1024 || null;
  } catch {
    return null;
  }
}

const BOM = String.fromCharCode(0xfeff);
const CSV_ROWS = Array.from({ length: 120 }, (_, at) => {
  const n = at + 1;
  return `${n},城市${n % 7},${n % 10 === 7 ? `"第一行\r\n第二行 ${n}"` : `备注 ${n}`}`;
});
const CSV = `${BOM}编号,城市,备注\r\n${CSV_ROWS.join("\r\n")}\r\n`;
// Line (from 1) record `n` of the CSV starts on in the 原文 view (CodeMirror's lines: CRLF one; the byte order mark none).
const csvLine = (n) => CSV.slice(1, CSV.indexOf(`\r\n${n},`) + 2).split("\r\n").length;
// A JSONL whose second record has words long enough to read in the panel (展开阅读), its line ending CRLF.
const NOTE = "第一行：这是一段普通的话。\n  第二行有缩进。\n第三行。\n\n（空一行之后）最后一行。";
const LOG_LINES = [JSON.stringify({ id: 1, note: "短" }), JSON.stringify({ id: 2, note: NOTE }), JSON.stringify({ id: 3, note: "又短" })];
const BIG_LINES = 1_000_000;
const bigLine = (i) => `{"i":${i},"msg":"第 ${i} 条记录","pad":"${"x".repeat(160)}"}`;

export async function dataRawRecords(t, { openHome, waitFor, workbenchPost }) {
  const root = path.join(t.root, "原始记录");
  await fs.mkdir(root, { recursive: true });
  const csvFile = path.join(root, "订单.csv");
  await fs.writeFile(csvFile, CSV);
  const logFile = path.join(root, "对话.jsonl");
  await fs.writeFile(logFile, `${LOG_LINES.join("\r\n")}\r\n`);
  const bigFile = path.join(root, "大日志.jsonl");
  const handle = await fs.open(bigFile, "w");
  try {
    for (let from = 0; from < BIG_LINES; from += 20000) await handle.write(`${Array.from({ length: 20000 }, (_, at) => bigLine(from + at)).join("\n")}\n`);
  } finally {
    await handle.close();
  }
  const bigSize = (await fs.stat(bigFile)).size;
  t.check(bigSize >= 200_000_000, `the JSONL: ${(bigSize / 1e6).toFixed(0)} MB`);
  try {
    const folder = { root, id: null };
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
    await t.page.browserContext().overridePermissions(new URL(t.home()).origin, ["clipboard-read", "clipboard-write", "clipboard-sanitized-write"]);
    await openHome(t);
    const added = await addByCommand(t, workbenchPost, folder);
    t.check(added.status === 200, "the folder registered", JSON.stringify(added).slice(0, 300));
    await openHome(t);
    await t.page.waitForSelector(docRow(folder, "订单.csv"), { timeout: 10000 });
    const click = (name) => t.page.evaluate((selector) => document.querySelector(selector).click(), docRow(folder, name));
    const idOf = (name) => t.page.evaluate((selector) => document.querySelector(selector)?.dataset.id?.split("/").pop() ?? null, docRow(folder, name));
    const csvBefore = await stamp(csvFile);
    const logBefore = await stamp(logFile);
    const bigBefore = await stamp(bigFile);

    // ---------- the CSV, sorted ----------
    await click("订单.csv");
    const csvId = await idOf("订单.csv");
    const table = await shownFrame(t, waitFor, csvId);
    t.check(Boolean(table), "the CSV's table");
    if (!table) return;
    await table.evaluate(() => document.querySelector('.dv-th[data-col="1"]')?.click());
    await waitFor(t, () => table.evaluate(() => document.querySelectorAll(".ge-pop-row").length > 0), 4000);
    await choose(table, "降序");
    const numbers = () => table.evaluate(() => [...document.querySelectorAll(".dv-row[data-place]")].sort((a, b) => a.dataset.place - b.dataset.place).map((row) => row.querySelector('.dv-cell[data-col="0"]')?.textContent ?? ""));
    t.check(await waitFor(t, async () => (await numbers())[0] !== "1", 8000), "sorted by 城市, descending: the rows in another order", (await numbers()).slice(0, 6).join(","));
    await table.evaluate(() => document.activeElement?.blur?.());
    // Record 27 (城市6, a line break inside its quotes): its place in the sorted table, far from its lines in the file.
    const placeOf = async (n) => (await numbers()).indexOf(String(n));
    const place = await placeOf(27);
    t.check(place >= 0 && place < 10, `record 27 near the top of the sorted table (place ${place}), its lines ${csvLine(27)}–${csvLine(27) + 1} of the file`);
    // Three rows selected (the first three, as they show): their ⋯ › 复制原始记录, the three in that order, joined by CRLF.
    const shown3 = (await numbers()).slice(0, 3);
    await pressIn(t, table, '.dv-row[data-place="0"] .dv-cell[data-col="1"]', { once: true });
    await t.page.keyboard.down("Shift");
    await pressIn(t, table, '.dv-row[data-place="2"] .dv-cell[data-col="1"]', { once: true });
    await t.page.keyboard.up("Shift");
    await table.evaluate(() => document.querySelector('.dv-row[data-place="0"] .dv-row-more')?.click());
    t.check(await waitFor(t, () => table.evaluate(() => [...document.querySelectorAll(".ge-pop-row")].some((row) => row.textContent.trim().startsWith("复制原始记录"))), 3000), "the rows' ⋯: 复制原始记录", await table.evaluate(() => [...document.querySelectorAll(".ge-pop-row")].map((row) => row.textContent.trim()).join("|")));
    await shots(t, "csv-row-menu");
    t.check(await pressMenu(t, table, "复制原始记录"), "复制原始记录 pressed");
    const three = shown3.map((n) => CSV_ROWS[Number(n) - 1]).join("\r\n");
    t.check(await waitFor(t, async () => (await clipboard(t)) === three, 5000), "three rows: each record as the file holds it, in the order they show, joined by CRLF", JSON.stringify((await clipboard(t))?.slice(0, 120)));
    await t.page.keyboard.press("Escape");
    // Record 27 selected; its ⋯ › 复制原始记录: its bytes, the CRLF inside its quotes and all.
    await pressIn(t, table, `.dv-row[data-place="${place}"] .dv-cell[data-col="1"]`, { once: true });
    const record = await table.evaluate(() => window.__galleryViewNow().record);
    t.check(record?.n === 27 && record.picked === true && typeof record.h === "string" && record.h.length === 16, "the record the page would hand: 27, picked, its bytes' hash", JSON.stringify(record));
    await table.evaluate((place) => document.querySelector(`.dv-row[data-place="${place}"] .dv-row-more`)?.click(), place);
    await waitFor(t, () => table.evaluate(() => document.querySelectorAll(".ge-pop-row").length > 0), 3000);
    t.check(await pressMenu(t, table, "复制原始记录"), "复制原始记录 of record 27");
    const disk = (await fs.readFile(csvFile, "utf8")).split("\r\n27,")[1];
    const own = `27,${disk.slice(0, disk.indexOf("\r\n28,"))}`;
    t.check(own === CSV_ROWS[26] && await waitFor(t, async () => (await clipboard(t)) === own, 5000), "the clipboard: the record's bytes on disk (its quoted CRLF)", JSON.stringify(await clipboard(t)));
    // 原文: at record 27's lines, both selected, the first at the top of the window.
    t.check(await toggle(t, "raw", false), "原文 pressed");
    const raw = await shownFrame(t, waitFor, csvId, "raw");
    t.check(Boolean(raw), "the 原文 view");
    if (raw) {
      const line = csvLine(27);
      let at = null;
      await waitFor(t, async () => (at = await selectionIn(raw))?.words?.length > 0, 8000);
      t.check(at?.first === line && at?.last === line + 1 && at?.words === CSV_ROWS[26].replace("\r\n", "\n"), `the record's two lines selected (${line}–${line + 1}), found by the record, not by its place (${place}) in the sorted table`, JSON.stringify(at));
      // (CodeMirror scrolls a line to the top with a margin of a few pixels: the line above it may peek in.)
      t.check(at?.top === line || at?.top === line - 1, `its first line at the top of the window (${line})`, String(at?.top));
      await shots(t, "csv-raw-record");
    }
    t.check(await toggle(t, "raw", true), "原文 pressed again: the table");
    t.check(Boolean(await shownFrame(t, waitFor, csvId)), "the table again");

    // ---------- a JSONL's long words: the reading panel's 复制原始记录, the whole line ----------
    await click("对话.jsonl");
    const logId = await idOf("对话.jsonl");
    const log = await shownFrame(t, waitFor, logId);
    t.check(Boolean(log), "the JSONL's records");
    if (log) {
      await log.evaluate(() => {
        const record = document.querySelector('.dv-rec[data-place="1"]');
        if (!record.querySelector(".dv-tree")) record.querySelector(".dv-rec-line").click();
      });
      await waitFor(t, () => log.evaluate(() => Boolean(document.querySelector('.dv-rec[data-place="1"] .dv-tree .dv-read'))), 4000);
      await log.evaluate(() => [...document.querySelectorAll('.dv-rec[data-place="1"] .dv-tree .dv-node-line')].find((node) => node.querySelector(".dv-k")?.textContent === "note")?.querySelector(".dv-read")?.click());
      t.check(await waitFor(t, () => log.evaluate(() => Boolean(document.querySelector(".dv-reader .dv-reader-record"))), 4000), "the panel of its words: 复制原始记录 beside 复制原文");
      await shots(t, "jsonl-reader");
      const box = await log.evaluate(() => {
        const rect = document.querySelector(".dv-reader-record").getBoundingClientRect();
        return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
      });
      const frameBox = await (await log.frameElement()).boundingBox();
      await t.page.mouse.click(frameBox.x + box.x, frameBox.y + box.y);
      t.check(await waitFor(t, async () => (await clipboard(t)) === LOG_LINES[1], 5000), "复制原始记录: the record's whole line as the file holds it (its escapes, no CR)", JSON.stringify(await clipboard(t)));
      await t.page.keyboard.press("Escape");
    }

    // ---------- the JSONL of 200 MB, as its records ----------
    await click("大日志.jsonl");
    const bigId = await idOf("大日志.jsonl");
    const records = await shownFrame(t, waitFor, bigId, null, 30000);
    t.check(Boolean(records), "the JSONL's records");
    if (!records) return;
    const lastSaid = BIG_LINES.toLocaleString();
    const last = BIG_LINES - 1;
    const atEnd = async () => records.evaluate((place) => {
      const scroll = document.querySelector(".dv-scroll");
      scroll.scrollTop = scroll.scrollHeight;
      return Boolean(document.querySelector(`.dv-rec[data-place="${place}"] .dv-rec-line`));
    }, last);
    t.check(await waitFor(t, atEnd, 90000), `its last record (${lastSaid}) shows at the end`);
    await t.sleep(300);
    await atEnd();
    await t.sleep(300);
    // Pressed (its number), then its ⋯ › 复制原始记录: the file's last line.
    await pressIn(t, records, `.dv-rec[data-place="${last}"] .dv-num`, { once: true });
    const handed = await records.evaluate(() => window.__galleryViewNow().record);
    t.check(handed?.n === BIG_LINES && handed.picked === true, "the record the page would hand: the last, pressed", JSON.stringify(handed));
    await records.evaluate((place) => document.querySelector(`.dv-rec[data-place="${place}"] .dv-row-more`)?.click(), last);
    await waitFor(t, () => records.evaluate(() => document.querySelectorAll(".ge-pop-row").length > 0), 3000);
    t.check(await pressMenu(t, records, "复制原始记录"), "the record's ⋯: 复制原始记录");
    t.check(await waitFor(t, async () => (await clipboard(t)) === bigLine(last), 8000), "the clipboard: the file's last line", JSON.stringify((await clipboard(t))?.slice(0, 80)));
    await t.page.keyboard.press("Escape");
    // 原文: the stream's window, at the last line, marked; the server's memory sampled meanwhile.
    const pid = JSON.parse(await fs.readFile(path.join(t.root, "data", "server.json"), "utf8")).pid;
    const before = memoryOf(pid);
    let most = before ?? 0;
    const sampler = setInterval(() => {
      const now = memoryOf(pid);
      if (now && now > most) most = now;
    }, 250);
    let stream = null;
    let landed = false;
    try {
      t.check(await toggle(t, "raw", false), "原文 pressed");
      stream = await shownFrame(t, waitFor, bigId, "raw", 30000);
      t.check(Boolean(stream) && (await stream.evaluate(() => Boolean(document.querySelector(".tvs-scroll")))), "past 20 MB: the stream's window");
      if (stream) {
        landed = await waitFor(t, () => stream.evaluate((said) => {
          const row = document.querySelector(".tvs-row[data-picked]");
          if (!row || row.querySelector(".tvs-num")?.textContent !== said) return false;
          const box = row.getBoundingClientRect();
          const view = document.querySelector(".tvs-scroll").getBoundingClientRect();
          return box.top >= view.top - 1 && box.bottom <= view.bottom + 1;
        }, String(BIG_LINES)), 60000);
      }
    } finally {
      clearInterval(sampler);
    }
    t.check(landed, `at line ${BIG_LINES} (the record pressed), marked, in the window`);
    if (stream) {
      const words = () => stream.evaluate(() => document.querySelector(".tvs-row[data-picked]")?.textContent ?? "");
      t.check(await waitFor(t, async () => (await words()).includes(`"i":${last},`), 10000), "its words the record's", (await words()).slice(0, 80));
      t.check(await stream.evaluate(() => Boolean(document.querySelector("[data-tv-piece]")?.textContent.includes("片段"))), "a line over the lines: a piece of the file (片段)");
      const heap = await stream.evaluate(() => performance.memory?.usedJSHeapSize ?? 0);
      const grew = before ? most - before : null;
      console.log(`  dataRawRecords: a ${(bigSize / 1e6).toFixed(0)} MB JSONL's 原文 at its last line; the server's working set ${before ? (before / 1048576).toFixed(0) : "?"} MB, at most ${(most / 1048576).toFixed(0)} MB meanwhile (+${grew === null ? "?" : (grew / 1048576).toFixed(0)} MB); the page's heap ${(heap / 1048576).toFixed(1)} MB`);
      t.check(grew !== null && grew < 160 * 1048576, `the server's memory grew by far less than the file (${grew === null ? "unmeasured" : `${(grew / 1048576).toFixed(0)} MB`}, under 160 MB)`);
      t.check(heap > 0 && heap < 120 * 1048576, `the page's heap bounded (${(heap / 1048576).toFixed(1)} MB, under 120 MB)`);
      await shots(t, "jsonl-raw-piece");
    }
    t.check((await stamp(csvFile)) === csvBefore && (await stamp(logFile)) === logBefore && (await stamp(bigFile)) === bigBefore, "none of the files written");
    const errors = t.takeErrors();
    t.check(errors.length === 0, "no page error", errors.join(" | ").slice(0, 400));
  } finally {
    await fs.rm(bigFile, { force: true }).catch(() => {});
  }
}
