import fs from "node:fs/promises";
import path from "node:path";
import { shownFrame, sourceFolder, stamp, toggle } from "./source-view.mjs";
import { pressIn } from "./folder-data.mjs";

// A CSV's and a JSONL's raw lines edited in the 原文 view (B4; docs/folders.md "Editing the raw lines").
// dataSourceEdit:
//   - a CSV with a byte order mark and CRLF, a kind chosen for one of its columns: in 原文 a cell's words typed over, then its header's
//     name: the file holds them, its mark and CRLF as they were; the table shows the new rows (none of the old) and the column renamed
//     keeps the kind chosen for it;
//   - an Agent's write while words wait to be sent: the 原文 view's conflict card, the Agent's bytes in the file, nothing written over;
//   - a JSONL's line made one that does not read: written as typed; the top bar's mark 1 处没读懂, its card's line the 原文 view at
//     that line;
//   - a CSV past 2 MB: its 原文 reads only, a key typed writes nothing;
//   - the server away as the reader goes back to the table: the table held read only (?hold=raw, its line saying why, a key typed
//     there writes nothing), its 回到原文视图写进去 the 原文 view, which writes the words; then the table edits.
// GALLERY_DATA_SOURCE_EDIT_SHOTS=<folder>: its pictures, light and dark.

const SHOTS = process.env.GALLERY_DATA_SOURCE_EDIT_SHOTS ?? "";
async function shots(t, name, frame = null) {
  if (!SHOTS) return;
  await fs.mkdir(SHOTS, { recursive: true });
  await t.sleep(600);
  await t.page.screenshot({ path: path.join(SHOTS, `${name}-light.png`) });
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "dark" }]);
  await frame?.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))).catch(() => {});
  await t.sleep(500);
  await t.page.screenshot({ path: path.join(SHOTS, `${name}-dark.png`) });
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
}

const BOM = String.fromCharCode(0xfeff);
const PEOPLE = `${BOM}名字,年龄,城市\r\n${["甲,30,北京", "乙,40,上海", "丙,25,广州", "丁,33,深圳"].join("\r\n")}\r\n`;
const LOG = ['{"i":1,"msg":"一"}', '{"i":2,"msg":"二"}', '{"i":3,"msg":"三"}', '{"i":4,"msg":"四"}'].join("\n") + "\n";
const HELD = "名字,分数\n甲,1\n乙,2\n";
const BIG = `id,words\n${Array.from({ length: 80_000 }, (_, at) => `${at},some words of row number ${at}`).join("\n")}\n`;

const gateOf = (frame) => frame.evaluate(() => document.documentElement.dataset.editGate ?? null).catch(() => null);
const configOf = (frame) => frame.evaluate(() => JSON.parse(document.getElementById("gallery-data")?.textContent ?? "{}")).catch(() => ({}));
// The top bar's 只读 (shown where the page says it reads only).
const readOnlyShown = (t) => t.page.evaluate(() => Boolean(document.querySelector(".topbar .tb-readonly")));
const canType = (frame) => frame.evaluate(() => document.querySelector(".cm-content")?.getAttribute("aria-readonly") === "false").catch(() => false);
// The 原文 page's words `words` selected (the editor focused), as the reader's drag would.
const selectWords = (frame, words) => frame.evaluate((words) => {
  const view = document.querySelector(".cm-content")?.cmTile?.root?.view;
  const at = view ? view.state.doc.toString().indexOf(words) : -1;
  if (at < 0) return false;
  view.focus();
  view.dispatch({ selection: { anchor: at, head: at + words.length } });
  return true;
}, words);
const selectionIn = (frame) => frame.evaluate(() => {
  const view = document.querySelector(".cm-content")?.cmTile?.root?.view;
  if (!view) return null;
  const { from, to } = view.state.selection.main;
  return { first: view.state.doc.lineAt(from).number, last: view.state.doc.lineAt(to).number, words: view.state.sliceDoc(from, to) };
});
// The column at `at` of the table's page as the server serves it now (its config's table.json columns).
const columnAt = (frame, at) => frame.evaluate(async (at) => {
  const html = await (await fetch(location.pathname)).text();
  const config = JSON.parse(/<script type="application\/json" id="gallery-data"[^>]*>([^<]*)<\/script>/.exec(html)[1]);
  return config.table?.columns?.find((column) => column.at === at) ?? null;
}, at);
const cellText = (frame, place, col) => frame.evaluate(({ place, col }) => document.querySelector(`.dv-row[data-place="${place}"] .dv-cell[data-col="${col}"]`)?.textContent ?? null, { place, col }).catch(() => null);
const headText = (frame, col) => frame.evaluate((col) => document.querySelector(`.dv-th[data-col="${col}"]`)?.textContent?.trim() ?? null, col).catch(() => null);
// The 原文 page's batches failing as if the server could not be reached (true), or going through (false).
const rawOffline = (frame, on) => frame.evaluate((on) => {
  window.__realFetch ??= window.fetch;
  window.fetch = on ? (url, init) => (String(url).includes("/__gallery/folder/source-edit") ? Promise.reject(new TypeError("Failed to fetch")) : window.__realFetch(url, init)) : window.__realFetch;
}, on);

export async function dataSourceEdit(t, { openHome, waitFor, workbenchPost }) {
  const made = await sourceFolder(t, { openHome, workbenchPost }, "原文编辑", { "people.csv": PEOPLE, "log.jsonl": LOG, "held.csv": HELD, "big.csv": BIG });
  const { root, click, idOf } = made;
  const fileOf = (name) => path.join(root, name);
  const textOf = (name) => fs.readFile(fileOf(name), "utf8");

  // ---------- a CSV: a cell's words and its header's name typed in 原文 ----------
  await click("people.csv");
  const people = await idOf("people.csv");
  let table = await shownFrame(t, waitFor, people);
  if (!table) return void t.check(false, "the CSV's table");
  t.check(await waitFor(t, async () => (await cellText(table, 0, 1)) === "30", 8000), "the table: 甲's 年龄 30");
  // 年龄 (guessed a number) chosen 文本 by the reader.
  const chosen = await table.evaluate(async () => {
    const config = JSON.parse(document.getElementById("gallery-data").textContent);
    const column = config.table.columns.find((each) => each.at === 1);
    const response = await fetch(`${config.base}/__gallery/folder/data-table`, { method: "POST", headers: { "Content-Type": "application/json", "X-Gallery-Token": config.token }, body: JSON.stringify({ slug: config.slug, column: column.id, set: { type: "text" } }) });
    return { status: response.status, id: column.id, was: column.type };
  });
  t.check(chosen.status === 200 && chosen.was === "number", "年龄 (guessed a number) chosen text", JSON.stringify(chosen));
  t.check(await toggle(t, "raw", false), "原文 pressed");
  let raw = await shownFrame(t, waitFor, people, "raw");
  if (!raw) return void t.check(false, "the 原文 view");
  t.check(await waitFor(t, async () => (await gateOf(raw)) === "edit", 8000), "its gate: edit", String(await gateOf(raw)));
  t.check((await configOf(raw)).editable === true && (await canType(raw)), "a CSV of 2 MB at most: its raw lines edit");
  t.check(await waitFor(t, async () => !(await readOnlyShown(t)), 5000), "the top bar: no 只读");
  await shots(t, "csv-raw-editing", raw);
  t.check(await selectWords(raw, "30"), "甲's 30 selected");
  await t.page.keyboard.type("31");
  t.check(await waitFor(t, async () => (await textOf("people.csv")).includes("甲,31"), 10000), "written: 甲,31");
  t.check(await selectWords(raw, "年龄"), "the header's 年龄 selected");
  await t.page.keyboard.type("岁数");
  const expected = PEOPLE.replace("甲,30", "甲,31").replace("年龄", "岁数");
  t.check(await waitFor(t, async () => (await textOf("people.csv")) === expected, 10000), "the file as typed, its byte order mark and CRLF as they were", JSON.stringify((await textOf("people.csv")).slice(0, 60)));
  t.check(await toggle(t, "raw", true), "原文 pressed again: the table");
  table = await shownFrame(t, waitFor, people);
  if (!table) return void t.check(false, "the table again");
  t.check(await waitFor(t, async () => (await cellText(table, 0, 1)) === "31" && /岁数/.test((await headText(table, 1)) ?? ""), 8000), "the table: the new rows and header, none of the old", `${await cellText(table, 0, 1)} ${await headText(table, 1)}`);
  const renamed = await columnAt(table, 1);
  t.check(renamed?.id === chosen.id && renamed?.type === "text" && renamed?.detected === false, "岁数 keeps the kind chosen for 年龄 (by its place)", JSON.stringify(renamed));
  await shots(t, "csv-table-after", table);

  // ---------- an Agent's write while words wait: the conflict (its write of 丙's line, the reader's: a write of other lines alone merges, no card) ----------
  t.check(await toggle(t, "raw", false), "原文 pressed");
  raw = await shownFrame(t, waitFor, people, "raw");
  if (!raw) return void t.check(false, "the 原文 view again");
  await waitFor(t, async () => (await gateOf(raw)) === "edit", 8000);
  const agent = expected.replace("乙,40", "乙,44").replace("广州", "深圳");
  t.check(await selectWords(raw, "广州"), "丙's 广州 selected");
  await raw.evaluate(() => {
    window.__realFetch ??= window.fetch;
    window.fetch = (url, init) => (String(url).includes("/__gallery/folder/source-edit") ? new Promise((resolve) => setTimeout(resolve, 1500)).then(() => window.__realFetch(url, init)) : window.__realFetch(url, init));
  });
  await t.page.keyboard.type("佛山");
  await fs.writeFile(fileOf("people.csv"), agent);
  t.check(await waitFor(t, () => raw.evaluate(() => Boolean(document.querySelector('[data-tv-card="changed"]'))).catch(() => false), 15000), "the conflict card");
  t.check((await textOf("people.csv")) === agent, "the file the Agent's, nothing written over it");
  await shots(t, "csv-raw-conflict", raw);

  // ---------- a JSONL's line that does not read ----------
  await click("log.jsonl");
  const log = await idOf("log.jsonl");
  t.check(Boolean(await shownFrame(t, waitFor, log)), "the JSONL's records");
  t.check(await toggle(t, "raw", false), "原文 pressed");
  raw = await shownFrame(t, waitFor, log, "raw");
  if (!raw) return void t.check(false, "the JSONL's 原文");
  await waitFor(t, async () => (await gateOf(raw)) === "edit", 8000);
  t.check(await selectWords(raw, '"msg":"三"}'), "line 3's end selected");
  await t.page.keyboard.type('"msg":');
  t.check(await waitFor(t, async () => (await textOf("log.jsonl")).includes('{"i":3,"msg":\n'), 10000), "written as typed, a line that does not read");
  t.check(await toggle(t, "raw", true), "the records again");
  const records = await shownFrame(t, waitFor, log);
  if (!records) return void t.check(false, "the records");
  const badSaid = () => t.page.evaluate(() => document.querySelector(".topbar .tb-mark-label")?.textContent ?? null);
  t.check(await waitFor(t, async () => (await badSaid()) === "1 处没读懂", 8000), "its mark: 1 处没读懂", String(await badSaid()));
  await t.page.click(".topbar .tb-mark");
  await t.page.waitForSelector("body > .bar-mark-card .menu-item", { timeout: 3000 });
  await shots(t, "jsonl-bad-line", records);
  const badRow = await t.page.evaluate(() => { const row = document.querySelector("body > .bar-mark-card .menu-item"); const words = row.textContent; row.click(); return words; });
  t.check(/原文第 3 行/.test(badRow), "its card's line: 原文第 3 行", badRow);
  raw = await shownFrame(t, waitFor, log, "raw");
  t.check(Boolean(raw), "pressed: the 原文 view");
  if (raw) {
    let at = null;
    await waitFor(t, async () => (at = await selectionIn(raw))?.words?.length > 0, 8000);
    t.check(at?.first === 3 && at?.last === 3, "at line 3, selected", JSON.stringify(at));
  }

  // ---------- past 2 MB: read only ----------
  await click("big.csv");
  const big = await idOf("big.csv");
  t.check(Boolean(await shownFrame(t, waitFor, big, null, 30000)), "the big CSV's table");
  t.check(await toggle(t, "raw", false), "原文 pressed");
  raw = await shownFrame(t, waitFor, big, "raw", 30000);
  if (!raw) return void t.check(false, "the big CSV's 原文");
  const bigConfig = await configOf(raw);
  t.check(bigConfig.editable === false && bigConfig.why === "raw-large" && !(await canType(raw)), "past 2 MB: its 原文 reads only (raw-large)", JSON.stringify({ editable: bigConfig.editable, why: bigConfig.why }));
  const bigTip = () => t.page.evaluate(() => document.querySelector(".topbar .tb-readonly")?.getAttribute("data-tip") ?? null);
  t.check(await waitFor(t, async () => /超过 2 MB/.test((await bigTip()) ?? ""), 5000), "the top bar's 只读, its tip why", String(await bigTip()));
  await shots(t, "csv-raw-large", raw);
  const bigBefore = await stamp(fileOf("big.csv"));
  await raw.evaluate(() => document.querySelector(".cm-content")?.focus());
  await t.page.keyboard.type("x");
  await t.sleep(1500);
  t.check((await stamp(fileOf("big.csv"))) === bigBefore, "a key typed: nothing written");
  t.check(await toggle(t, "raw", true), "the big table again");

  // ---------- the server away as the reader goes back to the table: held read only ----------
  await click("held.csv");
  const held = await idOf("held.csv");
  t.check(Boolean(await shownFrame(t, waitFor, held)), "held.csv's table");
  t.check(await toggle(t, "raw", false), "原文 pressed");
  raw = await shownFrame(t, waitFor, held, "raw");
  if (!raw) return void t.check(false, "held.csv's 原文");
  await waitFor(t, async () => (await gateOf(raw)) === "edit", 8000);
  await rawOffline(raw, true);
  t.check(await selectWords(raw, "乙,2"), "乙,2 selected");
  await t.page.keyboard.type("乙,9");
  await t.sleep(400);
  t.check(await toggle(t, "raw", true), "the table pressed with the server away");
  let tableHeld = null;
  await waitFor(t, async () => {
    tableHeld = null;
    for (const frame of t.page.frames()) {
      if (frame.isDetached() || !frame.url().includes(`/generated/${held}.html?hold=raw`)) continue;
      if (await frame.evaluate(() => document.documentElement.hasAttribute("data-doc-ready")).catch(() => false)) tableHeld = frame;
    }
    return Boolean(tableHeld);
  }, 15000);
  t.check(Boolean(tableHeld), "the table held read only (?hold=raw)");
  if (!tableHeld) return;
  const heldLine = () => tableHeld.evaluate(() => document.querySelector(".dv-line-info")?.textContent ?? null).catch(() => null);
  t.check(/原文视图还有改动没写进文件/.test((await heldLine()) ?? "") && /回到原文视图写进去/.test((await heldLine()) ?? ""), "its line: why, and 回到原文视图写进去", String(await heldLine()));
  t.check(!(await textOf("held.csv")).includes("乙,9"), "the words not in the file");
  t.check(await tableHeld.evaluate(() => !document.querySelector(".dv-th-add:not([hidden])") && !document.querySelector(".dv-new")), "held: no 新建一列, no 新建一行");
  await shots(t, "held-table", tableHeld);
  const heldBefore = await stamp(fileOf("held.csv"));
  await pressIn(t, tableHeld, '.dv-row[data-place="0"] .dv-cell[data-col="1"]', { once: true });
  await t.page.keyboard.type("7");
  await t.page.keyboard.press("Enter");
  await t.sleep(1500);
  t.check((await stamp(fileOf("held.csv"))) === heldBefore, "held: a key typed in the table writes nothing");
  await tableHeld.evaluate(() => document.querySelector(".dv-line-info .dv-line-act")?.click());
  raw = await shownFrame(t, waitFor, held, "raw");
  t.check(Boolean(raw), "回到原文视图写进去: the 原文 view");
  t.check(await waitFor(t, async () => (await textOf("held.csv")).includes("乙,9"), 15000), "it writes the words kept in this browser", JSON.stringify(await textOf("held.csv")));
  t.check(await toggle(t, "raw", true), "the table again");
  const free = await shownFrame(t, waitFor, held);
  t.check(Boolean(free) && !free.url().includes("hold="), "the table, not held");
  if (free) t.check(await waitFor(t, () => free.evaluate(() => Boolean(document.querySelector(".dv-th-add:not([hidden])"))), 5000), "its 新建一列 again");
  const errors = t.takeErrors();
  t.check(errors.length === 0, "no page error", errors.join(" | ").slice(0, 400));
}
