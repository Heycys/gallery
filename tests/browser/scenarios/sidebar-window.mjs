import fs from "node:fs/promises";
import path from "node:path";
import { addByCommand } from "./folder-sidebar.mjs";
import { toastsSeen, watchToasts } from "./doc-notices.mjs";

// A column's window and its levels by pages (0.5.2 file tree ⑤, the user's 0.5.1 notes 1.2: 可见 21 行却创建了 5,000 行; docs/workbench.md
// "Local folder columns", docs/folders.md "A level by pages"; src/workbench/app/features/sidebar/columnWindow.ts, state/folders.ts's
// paging, src/shared/tree-rows.mjs columnWindow, mergeLevelPage), in a 1280×800 window.
// - sidebarWindow (全部文件 of a folder with B/ of 6,001 files and A/ of 402): B opened three times, each within 60 ms of the click to its
//   rows drawn (timed as 1.2 timed it: animation frames, a frame after the first row), its file rows drawn at most what the sidebar shows and
//   8 more each side (43 for 27), the column a few hundred elements, opened again too; scrolled to its end, file06000.py shown; scrolled
//   through it, the long tasks counted (said, not checked); the middle: placeholders, then the rows once their page is read. Shift from
//   row 2 to row 300 of A: the rows not drawn in it chosen, a collapsed folder's files not, a chosen folder's rows not again; a second
//   local folder's column, 收藏 and a collection above it, then a section above it growing: the rows drawn cover what is in view of the
//   column, no gap.
// - sidebarWindowDocs (文档 of a folder of 6,001 documents): renaming a row and scrolling far away and back: the field kept, focused, the
//   name taken; Ctrl+A with the levels' pages not read: 6,001 chosen; Shift from the first to the last (the pages between never read):
//   all of them; the list changed on disk while the keys between are asked: 列表刚刚变了，请重新选择 and nothing added; a row dragged across a
//   page's edge: 已调整顺序 · 撤销, the order on the page, 撤销 back, dragged again, the order kept through a restart; the 6,000th
//   document opened from the search: the sidebar scrolled to its row; a file dropped from the system onto the column's head (its place
//   in a page not read): its row read, shown and lit.
// - sidebarWindowHuge (全部文件 of a folder of 50,001 files: 0.5.1 listed 5,000 of a level; folder/level lists 200,000, docs/folders.md
//   "All files"): the rows in view drawn; scrolled to its end, the last file shown, no 还有…项没有列出.

const write = async (file, data) => { await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, data); };
/** Many small files: their folders first, then 64 at a time */
async function writeMany(files) {
  for (const dir of new Set(files.map(([file]) => path.dirname(file)))) await fs.mkdir(dir, { recursive: true });
  let next = 0;
  await Promise.all(Array.from({ length: 64 }, async () => {
    while (next < files.length) {
      const [file, data] = files[next++];
      await fs.writeFile(file, data);
    }
  }));
}
const pad = (n, width = 5) => String(n).padStart(width, "0");
const say = (value) => JSON.stringify(value);
const BUFFER = 8;

const section = (folder) => `.section[data-folder="${folder.id}"]`;
const rowOf = (folder, relative) => `${section(folder)} .row[data-path="${relative}"]`;
const has = (t, selector) => t.page.evaluate((selector) => Boolean(document.querySelector(selector)), selector);

/** What the column draws now: its slots, its rows (by kind), the placeholders, the sidebar's rows in view, its elements */
const drawnNow = (t, folder, prefix = "") => t.page.evaluate((selector, prefix) => {
  const node = document.querySelector(selector);
  const scroller = document.querySelector(".sb-scroll");
  const rows = node ? [...node.querySelectorAll(".folder-rows .row[data-path]")] : [];
  return {
    windowed: Boolean(node?.querySelector(".folder-rows.windowed")),
    slots: node?.querySelectorAll(".folder-rows > .row-slot").length ?? 0,
    rows: rows.length,
    under: prefix ? rows.filter((row) => row.dataset.path.startsWith(prefix)).length : rows.length,
    waits: node?.querySelectorAll(".row-wait").length ?? 0,
    view: Math.ceil((scroller?.clientHeight ?? 0) / 27),
    elements: node?.querySelectorAll("*").length ?? 0,
  };
}, section(folder), prefix);

/** The column's rows drawn over what of it is in view of the sidebar: the widest gap they leave (0: none) */
const coverage = (t, folder) => t.page.evaluate((selector) => {
  const box = document.querySelector(".sb-scroll").getBoundingClientRect();
  const rows = document.querySelector(`${selector} .folder-rows`);
  if (!rows) return null;
  const area = rows.getBoundingClientRect();
  const top = Math.max(box.top, area.top);
  const bottom = Math.min(box.bottom, area.bottom);
  if (bottom <= top) return { gap: 0, shown: 0, inView: 0 };
  const slots = [...rows.querySelectorAll(":scope > .row-slot")].map((slot) => slot.getBoundingClientRect()).filter((r) => r.bottom > top && r.top < bottom).sort((a, b) => a.top - b.top);
  let at = top;
  let gap = 0;
  for (const r of slots) { if (r.top > at + 1) gap = Math.max(gap, r.top - at); at = Math.max(at, r.bottom); }
  if (bottom > at + 1) gap = Math.max(gap, bottom - at);
  return { gap: Math.round(gap), shown: slots.length, inView: Math.round(bottom - top) };
}, section(folder));

/** Is the row of `selector` within the sidebar's view */
const inView = (t, selector) => t.page.evaluate((selector) => {
  const node = document.querySelector(selector);
  if (!node) return false;
  const row = node.getBoundingClientRect();
  const box = document.querySelector(".sb-scroll").getBoundingClientRect();
  return row.top >= box.top - 1 && row.bottom <= box.bottom + 1;
}, selector);

/** The sidebar scrolled so that the column's row number `index` (from 0) is at its top, and a few frames for the window to follow */
const scrollToIndex = (t, folder, index) => t.page.evaluate(async (selector, index) => {
  const scroller = document.querySelector(".sb-scroll");
  const rows = document.querySelector(`${selector} .folder-rows`);
  scroller.scrollTop += rows.getBoundingClientRect().top - scroller.getBoundingClientRect().top + index * 27;
  for (let frame = 0; frame < 3; frame++) await new Promise((resolve) => requestAnimationFrame(resolve));
}, section(folder), index);

/** The sidebar scrolled to its end, and a few frames */
const toEnd = (t) => t.page.evaluate(async () => {
  const scroller = document.querySelector(".sb-scroll");
  scroller.scrollTop = scroller.scrollHeight;
  for (let frame = 0; frame < 3; frame++) await new Promise((resolve) => requestAnimationFrame(resolve));
});
/** The column's row keys drawn, top to bottom (by where they stand) */
const drawnOrder = (t, folder) => t.page.evaluate((selector) => [...document.querySelectorAll(`${selector} .folder-rows .row[data-pick]`)]
  .map((row) => ({ path: row.dataset.path, top: row.getBoundingClientRect().top })).sort((a, b) => a.top - b.top).map((row) => row.path), section(folder));

const selection = (t) => t.page.evaluate(async () => {
  const state = (await import("/src/workbench/app/state/selection.ts")).selectionStore.get();
  return { mode: state.mode, keys: state.keys, count: state.keys.length, paths: state.keys.map((key) => state.facts[key]?.path) };
});
const barCount = (t) => t.page.evaluate(() => document.querySelector(".sb-picks .sb-picks-count")?.textContent ?? "");

async function shiftClick(t, selector) {
  await t.page.keyboard.down("Shift");
  await t.page.click(selector);
  await t.page.keyboard.up("Shift");
}

/** The time from a click on folder row `selector` to its rows drawn: animation frames until a row under it is there, then one more (1.2's way) */
const timeOpen = (t, selector, prefix) => t.page.evaluate(async (selector, prefix) => {
  const row = document.querySelector(selector);
  const start = performance.now();
  row.click();
  const until = start + 15000;
  await new Promise((resolve) => {
    const tick = () => {
      if (document.querySelector(`.row[data-path^="${prefix}"]`) || performance.now() > until) requestAnimationFrame(() => resolve());
      else requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  return Math.round(performance.now() - start);
}, selector, prefix);

/** A click on folder row `selector` and the frames until its rows are gone */
const closeFolder = async (t, selector, prefix, waitFor) => {
  await t.page.click(selector);
  return waitFor(t, () => t.page.evaluate((prefix) => !document.querySelector(`.row[data-path^="${prefix}"]`), prefix), 5000);
};

async function openWindow(t, openHome) {
  await t.page.setViewport({ width: 1280, height: 800 });
  await t.page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
  await openHome(t);
}

async function addFolder(t, { openHome, workbenchPost }, root, after = "docs") {
  const folder = { root, id: null };
  await openHome(t);
  t.check((await addByCommand(t, workbenchPost, folder, after)).status === 200, `${path.basename(root)}: added`);
  await openHome(t);
  return folder;
}

export async function sidebarWindow(t, helpers) {
  const { openHome, waitFor } = helpers;
  const root = path.join(t.root, "wide");
  const files = [];
  for (let n = 0; n <= 6000; n++) files.push([path.join(root, "B", `file${pad(n)}.py`), `print(${n})\n`]);
  for (let n = 1; n <= 400; n++) files.push([path.join(root, "A", `x${pad(n, 3)}.txt`), `${n}\n`]);
  for (const name of ["f1", "f2", "f3", "f4", "f5"]) files.push([path.join(root, "A", "a1", `${name}.txt`), name]);
  for (const name of ["f1", "f2", "f3"]) files.push([path.join(root, "A", "a2", `${name}.txt`), name]);
  await writeMany(files);
  await write(path.join(root, "说明.md"), "# 说明\n");
  const small = path.join(t.root, "small");
  for (let n = 1; n <= 12; n++) await write(path.join(small, `笔记 ${n}.md`), `# 笔记 ${n}\n`);

  await openWindow(t, openHome);
  // The small folder first, the wide one after it: the wide column's window under another column, 收藏 and a collection
  const first = await addFolder(t, helpers, small);
  const folder = await addFolder(t, helpers, root, first.id);
  await t.page.waitForSelector(rowOf(folder, "说明.md"), { timeout: 25000 });
  await t.page.evaluate(async (id) => (await import("/src/workbench/app/state/tree.ts")).setAllFiles(id, true), folder.id);
  // (全部文件 drawn: 文档 lists B too, by its name, until it is read and found to hold no document, and that row goes)
  t.check(await waitFor(t, async () => (await t.page.evaluate(async (id) => (await import("/src/workbench/app/state/treeModel.ts")).drawnAllOf(id), folder.id)) && has(t, rowOf(folder, "B")), 15000), "全部文件: B's row");
  await t.page.evaluate((selector) => { const scroller = document.querySelector(".sb-scroll"); scroller.scrollTop += document.querySelector(selector).getBoundingClientRect().top - scroller.getBoundingClientRect().top; }, section(folder));

  await t.page.click(rowOf(folder, "B"));
  t.check(await waitFor(t, () => has(t, rowOf(folder, "B/file00000.py")), 8000), "B opened");
  const drawn = await drawnNow(t, folder, "B/");
  t.check(drawn.windowed && drawn.under <= drawn.view + 2 * BUFFER && drawn.elements < 1500, "…its rows drawn: those in view and 8 more each side at most, the column a few hundred elements", say(drawn));

  // Scrolled through B: the long tasks counted; the middle: placeholders, then the rows once their page is read; its end: file06000.py
  await t.page.evaluate(() => {
    window.__longTasks = [];
    new PerformanceObserver((list) => { for (const entry of list.getEntries()) window.__longTasks.push(Math.round(entry.duration)); }).observe({ type: "longtask" });
  });
  await t.page.evaluate(async () => {
    const scroller = document.querySelector(".sb-scroll");
    const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
    for (let step = 0; step < 120 && scroller.scrollTop + scroller.clientHeight < scroller.scrollHeight - 2; step++) {
      scroller.scrollTop += 1600;
      await frame();
      await frame();
    }
  });
  t.check(await waitFor(t, () => has(t, rowOf(folder, "B/file06000.py")), 8000), "scrolled to the end: file06000.py drawn");
  t.check(await inView(t, rowOf(folder, "B/file06000.py")), "…and in view");
  const long = await t.page.evaluate(() => window.__longTasks);
  console.log(`  numbers: scrolling through B (120 steps of 1,600 px): ${long.filter((ms) => ms > 50).length} long tasks over 50 ms (${say(long)})`);
  await scrollToIndex(t, folder, 3000);
  const waiting = await drawnNow(t, folder, "B/");
  t.check(await waitFor(t, () => has(t, rowOf(folder, "B/file02999.py")), 8000), "the middle of B: its rows once their page is read", say(waiting));
  t.check(await waitFor(t, async () => (await drawnNow(t, folder)).waits === 0, 8000), "…no placeholder left in view");
  const middle = await coverage(t, folder);
  t.check(middle?.gap === 0, "…the rows drawn cover the column's view", say(middle));
  await closeFolder(t, rowOf(folder, "B"), "B/", waitFor);

  // Shift from row 2 (A/a1, collapsed) to row 300 of A: the rows between not drawn chosen, A/a1's files not, A/a2's rows going with it
  await t.page.click(rowOf(folder, "A"));
  t.check(await waitFor(t, () => has(t, rowOf(folder, "A/a2")), 8000), "A opened");
  await t.page.click(rowOf(folder, "A/a2"));
  t.check(await waitFor(t, () => has(t, rowOf(folder, "A/a2/f1.txt")), 8000), "A/a2 opened");
  await t.page.evaluate((selector) => { const scroller = document.querySelector(".sb-scroll"); scroller.scrollTop += document.querySelector(selector).getBoundingClientRect().top - scroller.getBoundingClientRect().top - 40; }, rowOf(folder, "A"));
  await shiftClick(t, rowOf(folder, "A/a1"));
  t.check(await waitFor(t, async () => (await selection(t)).count === 1, 3000), "Shift on A/a1: chosen alone", say(await selection(t)));
  // row 300 (from 1): A, A/a1, A/a2, its three files, then x001… : x294
  await scrollToIndex(t, folder, 1 + 295);
  t.check(await waitFor(t, () => has(t, rowOf(folder, "A/x294.txt")), 8000), "scrolled to row 300 (A/x294.txt)");
  t.check(!(await has(t, rowOf(folder, "A/x010.txt"))), "…the rows near the top no longer drawn");
  await shiftClick(t, rowOf(folder, "A/x294.txt"));
  t.check(await waitFor(t, async () => (await selection(t)).count === 296, 4000), "Shift to row 300: 296 chosen (A/a1, A/a2, x001 to x294)", say((await selection(t)).count));
  const range = await selection(t);
  t.check(range.keys.includes("dir:A/a1") && range.keys.includes("dir:A/a2") && ["A/x001.txt", "A/x150.txt", "A/x294.txt"].every((one) => range.paths.includes(one)) && !range.paths.includes("A/x295.txt"), "…the rows not drawn among them", say(range.paths.slice(0, 6)));
  t.check(!range.paths.some((one) => one.startsWith("A/a1/") || one.startsWith("A/a2/")), "…no file of the collapsed A/a1, none of A/a2 (chosen with it)");
  t.check((await barCount(t)).includes("296"), "…the bar says 296", await barCount(t));
  await t.page.keyboard.press("Escape");
  await waitFor(t, async () => !(await selection(t)).mode, 2000);
  // The rows changed in the moment between a scroll and its event (a page of a level read just then): the scroll stays, never put back to
  // where the rows were before it (it was, 2026-12-24: the top, then row 296 again)
  const kept = await t.page.evaluate(async (id, sel) => {
    const { foldersStore } = await import("/src/workbench/app/state/folders.ts");
    const scroller = document.querySelector(".sb-scroll"), rows = document.querySelector(`${sel} .folder-rows`);
    const from = Math.round(scroller.scrollTop);
    scroller.scrollTop += rows.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
    const to = Math.round(scroller.scrollTop);
    foldersStore.set((s) => ({ ...s, entries: { ...s.entries, [id]: { ...s.entries[id], A: { ...s.entries[id].A } } } }));
    for (let frame = 0; frame < 6; frame++) await new Promise((resolve) => requestAnimationFrame(resolve));
    return { from, to, now: Math.round(scroller.scrollTop) };
  }, folder.id, section(folder));
  t.check(kept.from - kept.to > 2000 && Math.abs(kept.now - kept.to) <= 1, "a level read again right after a scroll, before its event: the scroll stays", say(kept));
  await t.page.waitForSelector(rowOf(folder, "A"), { timeout: 5000 }); // the window draws A again a frame or more after the scroll, on a busy machine more
  await t.page.click(rowOf(folder, "A"));
  await waitFor(t, () => t.page.evaluate((prefix) => !document.querySelector(`.row[data-path^="${prefix}"]`), "A/"), 5000);

  // Another column above, 收藏 and a collection: the rows drawn cover the column's view; a section above growing: still
  const note = await t.page.$eval(rowOf(first, "笔记 1.md"), (el) => el.dataset.id);
  await t.page.evaluate(async (entry) => (await import("/src/workbench/app/workspace/commands.ts")).toggleFavorite(entry), note);
  await t.page.evaluate(async () => {
    const api = await import("/src/workbench/app/workspace/api.ts");
    await api.changeCollection("create", { title: "窗口合集" }).catch(() => null);
    await (await import("/src/workbench/app/state/collections.ts")).loadCollections();
  });
  await t.page.click(rowOf(folder, "B"));
  t.check(await waitFor(t, () => has(t, rowOf(folder, "B/file00000.py")), 8000), "B opened again");
  await scrollToIndex(t, folder, 2500);
  t.check(await waitFor(t, async () => (await drawnNow(t, folder)).waits === 0 && (await coverage(t, folder))?.gap === 0, 8000), "below another column, 收藏 and a collection: the rows drawn cover the column's view", say(await coverage(t, folder)));
  const anchor = await t.page.evaluate((selector) => {
    const box = document.querySelector(".sb-scroll").getBoundingClientRect();
    const row = [...document.querySelectorAll(`${selector} .folder-rows .row[data-pick]`)].map((node) => ({ path: node.dataset.path, top: node.getBoundingClientRect().top })).filter((one) => one.top >= box.top).sort((a, b) => a.top - b.top)[0];
    return row ?? null;
  }, section(folder));
  // The small column (above) collapsed: everything below moves up; the window follows (its offset measured again)
  await t.page.evaluate(async (id) => (await import("/src/workbench/app/workspace/commands.ts")).collapseFolderColumn(id), first.id);
  await t.sleep(400);
  t.check(await waitFor(t, async () => (await drawnNow(t, folder)).waits === 0 && (await coverage(t, folder))?.gap === 0, 8000), "the column above collapsed: the rows drawn still cover the view", say(await coverage(t, folder)));
  const after = anchor && await t.page.evaluate((selector, relative) => {
    const node = document.querySelector(`${selector} .row[data-path="${relative}"]`);
    const box = document.querySelector(".sb-scroll").getBoundingClientRect();
    return node ? Math.round(node.getBoundingClientRect().top - box.top) : null;
  }, section(folder), anchor.path);
  t.check(anchor !== null && after !== null, "…the row at the top before still drawn", say({ anchor, after }));
}

/** 显示全部文件 from the column's menu (no module of the page's imported: the release's server serves none) */
async function allFilesByMenu(t, folder) {
  const headAt = await t.page.evaluate((id) => { const rect = document.querySelector(`.sec-head[data-column="${id}"]`).getBoundingClientRect(); return { x: rect.left + 40, y: rect.top + rect.height / 2 }; }, folder.id);
  await t.page.mouse.click(headAt.x, headAt.y, { button: "right" });
  await t.page.waitForSelector(".menu .menu-item", { timeout: 5000 });
  await t.page.evaluate(() => [...[...document.querySelectorAll(".menu")].at(-1).querySelectorAll(".menu-item")].find((node) => node.querySelector(".mi-label")?.textContent === "显示全部文件").click());
  // (a switch: the menu stays open)
  await t.page.keyboard.press("Escape");
  await t.page.waitForFunction(() => !document.querySelector(".menu"), { timeout: 3000 }).catch(() => {});
}

// sidebarWindowSpeed: B of 6,001 files opened three times in 全部文件, timed as 1.2 timed it; with GALLERY_TEST_SERVER=release (the
// release's build: React's production build, what 0.5.1's 290 ms was measured on) each within 60 ms; on the development server (React's
// development build: every element several times dearer) within 120 ms, the numbers said either way.
export async function sidebarWindowSpeed(t, helpers) {
  const { openHome, waitFor } = helpers;
  const root = path.join(t.root, "wide");
  const files = [];
  for (let n = 0; n <= 6000; n++) files.push([path.join(root, "B", `file${pad(n)}.py`), `print(${n})\n`]);
  await writeMany(files);
  await write(path.join(root, "说明.md"), "# 说明\n");
  await openWindow(t, openHome);
  const folder = await addFolder(t, helpers, root);
  await t.page.waitForSelector(rowOf(folder, "说明.md"), { timeout: 25000 });
  await allFilesByMenu(t, folder);
  t.check(await waitFor(t, () => has(t, rowOf(folder, "B")), 15000), "全部文件: B's row");
  await t.page.evaluate((selector) => { const scroller = document.querySelector(".sb-scroll"); scroller.scrollTop += document.querySelector(selector).getBoundingClientRect().top - scroller.getBoundingClientRect().top; }, section(folder));
  await t.sleep(500);
  const release = process.env.GALLERY_TEST_SERVER === "release";
  const most = release ? 60 : 120;
  // B opened three times (0.5.1: 290 ms, then 213 and 235), its rows drawn the window's few
  await t.page.evaluate(() => {
    window.__asked = [];
    const fetched = window.fetch;
    window.fetch = async (input, init) => {
      const url = String(input instanceof Request ? input.url : input);
      const start = performance.now();
      try { return await fetched(input, init); } finally { if (url.includes("/folder/")) window.__asked.push(`${url.slice(url.indexOf("/folder/") + 8, url.indexOf("/folder/") + 60)} ${Math.round(performance.now() - start)} ms`); }
    };
  });
  const times = [];
  const drawn = [];
  for (let round = 0; round < 3; round++) {
    times.push(await timeOpen(t, rowOf(folder, "B"), "B/"));
    await t.sleep(300);
    drawn.push(await drawnNow(t, folder, "B/"));
    if (round < 2) { await closeFolder(t, rowOf(folder, "B"), "B/", waitFor); await t.sleep(800); } // (two clicks close together: a double click)
  }
  const asked = await t.page.evaluate(() => window.__asked);
  console.log(`  numbers: folder/level asked: ${asked.join("; ")}`);
  console.log(`  numbers (${release ? "release" : "development"}): B of 6,001 files opened in ${times.join(", ")} ms; drawn ${drawn.map((one) => `${one.under} of its rows (${one.slots} slots, ${one.elements} elements, ${one.view} rows in view)`).join("; ")}`);
  t.check(times.every((ms) => ms <= most), `B of 6,001 files opened, first and again: within ${most} ms each (${release ? "the release's build" : "the development server"}; 0.5.1: 290, 213, 235)`, say(times));
  t.check(drawn.every((one) => one.windowed && one.under <= one.view + 2 * BUFFER && one.view <= 29), "…its rows drawn: those in view and 8 more each side at most (43 for 27)", say(drawn));
  t.check(drawn.every((one) => one.elements < 1500), "…the column a few hundred elements, opened again too (not thousands)", say(drawn));

}

export async function sidebarWindowDocs(t, helpers) {
  const { waitFor } = helpers;
  const root = path.join(t.root, "many");
  const files = [];
  for (let n = 0; n <= 6000; n++) files.push([path.join(root, `doc${pad(n)}.md`), `# doc${pad(n)}\n`]);
  await writeMany(files);
  const dropped = path.join(t.root, "outside", "doc03000b.md");
  await write(dropped, "# 拖进来的\n");

  await openWindow(t, helpers.openHome);
  await watchToasts(t);
  const folder = await addFolder(t, helpers, root);
  // (registered: a rename waits for the folder's first read, and its rows are there by their names before it is done since 0.5.4)
  // (The page opened shows the open document's row, 我的文档's, which is below this column: once it has, back up to the column's first row.)
  await t.page.waitForSelector(".sb-scroll .row.folder-doc.selected", { timeout: 30000 });
  await t.sleep(500);
  t.check(await waitFor(t, async () => { await scrollToIndex(t, folder, 0); return has(t, `${rowOf(folder, "doc00000.md")}[data-pick^="doc:"]`); }, 60000), "the column's first row, registered");
  await t.page.evaluate((selector) => { const scroller = document.querySelector(".sb-scroll"); scroller.scrollTop += document.querySelector(selector).getBoundingClientRect().top - scroller.getBoundingClientRect().top; }, section(folder));
  const first = await drawnNow(t, folder);
  t.check(first.windowed && first.rows <= first.view + 2 * BUFFER, "6,001 documents: the rows in view and 8 more each side drawn", say(first));

  // Renaming a row, the sidebar scrolled far away and back: the field kept, focused; Enter: the file renamed
  await t.page.click(`${rowOf(folder, "doc00003.md")} .row-title`);
  await t.sleep(200);
  await t.page.keyboard.press("F2");
  t.check(await waitFor(t, () => has(t, `${rowOf(folder, "doc00003.md")} .row-rename`), 3000), "F2: the rename field on doc00003.md");
  await t.page.keyboard.press("Home");
  await t.page.keyboard.type("a-");
  await t.page.evaluate(() => { document.querySelector(".sb-scroll").scrollTop += 60000; });
  await t.sleep(600);
  const far = await t.page.evaluate(() => { const field = document.querySelector(".row-rename"); return field ? { value: field.value ?? field.textContent, focused: document.activeElement === field || field.contains(document.activeElement) } : null; });
  t.check(far?.focused && String(far.value).startsWith("a-"), "scrolled far away while renaming: the field kept and focused, what was typed in it", say(far));
  await scrollToIndex(t, folder, 0);
  await t.sleep(300);
  const back = await t.page.evaluate(() => { const field = document.querySelector(".row-rename"); return field ? { value: field.value ?? field.textContent, focused: document.activeElement === field || field.contains(document.activeElement) } : { active: document.activeElement?.className }; });
  t.check(back?.focused && String(back.value).startsWith("a-"), "scrolled back: the field still there and focused", say(back));
  await t.page.keyboard.press("Enter");
  // (The first rename of a folder reads all its notes for the links to write again, eight at once: docs/folders.md "Eight notes at
  // once". One after another these 6,001 took 33 s on a busy machine.)
  t.check(await waitFor(t, () => fs.stat(path.join(root, "a-doc00003.md")).then(() => true, () => false), 8000), "Enter: the file renamed", say({ files: (await fs.readdir(root)).filter((name) => name.includes("doc00003")), toasts: await toastsSeen(t) }));
  t.check(await waitFor(t, () => has(t, rowOf(folder, "a-doc00003.md")), 8000), "…its row so named (first now)");
  // (the column's open row: the first Shift+click below chooses from it to the row clicked)
  await t.page.click(`${rowOf(folder, "doc00000.md")} .row-title`);
  await t.sleep(300);

  // Ctrl+A with the level's pages not read: all 6,001
  await shiftClick(t, rowOf(folder, "doc00000.md"));
  await waitFor(t, async () => (await selection(t)).count === 1, 3000);
  await t.page.keyboard.down("Control");
  await t.page.keyboard.press("KeyA");
  await t.page.keyboard.up("Control");
  t.check(await waitFor(t, async () => (await selection(t)).count === 6001, 8000), "Ctrl+A: 6,001 chosen (the pages not read asked for their keys)", say((await selection(t)).count));
  const all = await selection(t);
  t.check(new Set(all.keys).size === 6001 && all.paths.includes("doc06000.md") && all.paths.includes("doc03000.md"), "…each once, the last and the middle among them");
  await t.page.keyboard.press("Escape");
  await waitFor(t, async () => !(await selection(t)).mode, 2000);

  // Shift from the first to the last, the pages between never read: 6,001
  await scrollToIndex(t, folder, 0);
  await shiftClick(t, rowOf(folder, "doc00000.md"));
  await waitFor(t, async () => (await selection(t)).count === 1, 3000);
  await toEnd(t);
  t.check(await waitFor(t, () => has(t, rowOf(folder, "doc06000.md")), 8000), "scrolled to the end: doc06000.md drawn");
  const holes = await t.page.evaluate(async (id) => (await import("/src/workbench/app/state/treeModel.ts")).columnModel(id).holes().length, folder.id);
  await shiftClick(t, rowOf(folder, "doc06000.md"));
  t.check(holes > 0 && await waitFor(t, async () => (await selection(t)).count === 6000, 8000), "Shift to the last, the pages between not read: 6,000 chosen (all but a-doc00003.md above the first)", say({ holes, count: (await selection(t)).count }));
  await t.page.keyboard.press("Escape");
  await waitFor(t, async () => !(await selection(t)).mode, 2000);

  // The list changed on disk while the keys between are asked: 列表刚刚变了，请重新选择, nothing added
  await scrollToIndex(t, folder, 0);
  await shiftClick(t, rowOf(folder, "doc00000.md"));
  await waitFor(t, async () => (await selection(t)).count === 1, 3000);
  await toEnd(t);
  await waitFor(t, () => has(t, rowOf(folder, "doc06000.md")), 8000);
  await t.page.evaluate(() => {
    window.__heldKeys = [];
    const fetched = window.fetch;
    window.fetch = (input, init) => {
      const url = String(input instanceof Request ? input.url : input);
      if (!url.includes("fields=keys")) return fetched(input, init);
      return new Promise((resolve) => window.__heldKeys.push(() => resolve(fetched(input, init))));
    };
    window.__unholdKeys = () => { window.fetch = fetched; for (const go of window.__heldKeys.splice(0)) go(); };
  });
  const before = (await selection(t)).count;
  await shiftClick(t, rowOf(folder, "doc06000.md"));
  t.check(await waitFor(t, () => t.page.evaluate(() => window.__heldKeys.length > 0), 4000), "the keys between asked (held)");
  await write(path.join(root, "doc01000a.md"), "# 新来的\n");
  t.check(await waitFor(t, () => t.page.evaluate(async (id) => {
    const level = (await import("/src/workbench/app/state/folders.ts")).foldersStore.get().levels[id]?.[""];
    return Boolean(level && typeof level === "object" && level.pages && level.pages.total === 6002);
  }, folder.id), 10000), "the file written outside: the level read again (6,002)");
  await t.page.evaluate(() => window.__unholdKeys());
  t.check(await waitFor(t, async () => (await toastsSeen(t)).some((one) => one.text === "列表刚刚变了，请重新选择"), 5000), "the keys asked of the old list: 列表刚刚变了，请重新选择", say(await toastsSeen(t)));
  t.check(before === 1 && (await selection(t)).count === 1, "…nothing added (the first row alone)", say({ before, now: (await selection(t)).paths }));
  await t.page.keyboard.press("Escape");
  await waitFor(t, async () => !(await selection(t)).mode, 2000);

  // A row dragged across a page's edge (rows 192 → after 205): 已调整顺序 · 撤销, the order on the page; 撤销: back
  const near = async () => {
    await scrollToIndex(t, folder, 190);
    return waitFor(t, async () => (await has(t, rowOf(folder, "doc00205.md"))) && (await has(t, rowOf(folder, "doc00192.md"))) && (await drawnNow(t, folder)).waits === 0, 8000);
  };
  t.check(await near(), "rows 190 to 210 drawn");
  const dragTo = async (from, to) => {
    const start = await t.page.evaluate((selector) => { const r = document.querySelector(selector).getBoundingClientRect(); return { x: r.left + 60, y: r.top + r.height / 2 }; }, from);
    const end = await t.page.evaluate((selector) => { const r = document.querySelector(selector).getBoundingClientRect(); return { x: r.left + 60, y: r.top + r.height * 0.8 }; }, to);
    await t.page.mouse.move(start.x, start.y);
    await t.page.mouse.down();
    await t.page.mouse.move(start.x, start.y + 8, { steps: 3 });
    await t.page.mouse.move(end.x, end.y, { steps: 10 });
    await t.sleep(250);
    await t.page.mouse.up();
  };
  const placed = async () => { const order = await drawnOrder(t, folder); return order.indexOf("doc00192.md") === order.indexOf("doc00205.md") + 1; };
  const home = async () => { const order = await drawnOrder(t, folder); return order.indexOf("doc00192.md") === order.indexOf("doc00191.md") + 1; };
  await dragTo(rowOf(folder, "doc00192.md"), rowOf(folder, "doc00205.md"));
  t.check(await waitFor(t, () => placed(), 8000), "dragged across a page's edge: doc00192 after doc00205 in the column", say(await drawnOrder(t, folder)));
  t.check(await waitFor(t, async () => (await toastsSeen(t)).some((one) => one.text === "已调整顺序" && one.action === "撤销"), 4000), "…已调整顺序 · 撤销", say(await toastsSeen(t)));
  await t.page.evaluate(() => [...document.querySelectorAll(".toast.show button")].find((node) => node.textContent === "撤销")?.click());
  t.check(await waitFor(t, () => home(), 8000), "撤销: doc00192 back after doc00191", say(await drawnOrder(t, folder)));
  await dragTo(rowOf(folder, "doc00192.md"), rowOf(folder, "doc00205.md"));
  t.check(await waitFor(t, () => placed(), 8000), "dragged again");
  await t.restart();
  await helpers.openHome(t);
  // (as at the start: the page opened scrolls to the open document's row, below this column, and its first row is drawn no more)
  t.check(await waitFor(t, async () => { await scrollToIndex(t, folder, 0).catch(() => {}); return has(t, rowOf(folder, "doc00000.md")); }, 30000), "after a restart: the column's first row");
  t.check(await near() && await placed(), "after a restart: the order kept", say(await drawnOrder(t, folder)));

  // The 6,000th document opened from the search: the sidebar scrolled to its row
  await scrollToIndex(t, folder, 0);
  await t.page.evaluate(async () => (await import("/src/workbench/app/features/search/SearchModal.tsx")).openSearch());
  await t.page.waitForSelector(".search-panel input", { timeout: 5000 });
  await t.page.type(".search-panel input", "doc05999");
  t.check(await waitFor(t, () => t.page.evaluate(() => document.querySelector(".search-item.active")?.textContent.includes("doc05999") ?? false), 10000), "the search finds doc05999");
  await t.page.keyboard.press("Enter");
  t.check(await waitFor(t, () => inView(t, rowOf(folder, "doc05999.md")), 10000), "opened from the search: the sidebar scrolled to its row");

  // A file dropped from the system onto the column's head: its place in a page not read, its row read, shown and lit
  // (the sidebar's scroll to the row the search opened may still be going on a busy machine: scrolled again until the head stands in view)
  let head = { x: 0, y: -1 };
  for (let attempt = 0; attempt < 6 && !(head.y > 0 && head.y < 700); attempt++) {
    await t.page.evaluate(async (selector) => {
      const scroller = document.querySelector(".sb-scroll");
      scroller.scrollTop += document.querySelector(selector).getBoundingClientRect().top - scroller.getBoundingClientRect().top;
      for (let frame = 0; frame < 3; frame++) await new Promise((resolve) => requestAnimationFrame(resolve));
    }, section(folder));
    await t.sleep(300);
    head = await t.page.evaluate((selector) => { const r = document.querySelector(`${selector} .sec-head`).getBoundingClientRect(); return { x: Math.round(r.left + 60), y: Math.round(r.top + r.height / 2) }; }, section(folder));
  }
  // (what the server said of it and when, for a failure below: the sidebar looks for the row 6 s from the answer)
  const said = { from: Date.now() };
  t.page.on("response", async (response) => {
    if (!/\/folder\/drop(?:\?|$)/.test(response.url())) return;
    said.after = Date.now() - said.from;
    said.answer = await response.text().catch(() => null);
  });
  const cdp = await t.page.createCDPSession();
  try {
    const data = { items: [], files: [dropped], dragOperationsMask: 1 };
    await cdp.send("Input.dispatchDragEvent", { type: "dragEnter", x: head.x, y: head.y - 20, data });
    await cdp.send("Input.dispatchDragEvent", { type: "dragOver", ...head, data });
    await t.sleep(200);
    await cdp.send("Input.dispatchDragEvent", { type: "drop", ...head, data });
  } finally {
    await cdp.detach().catch(() => {});
  }
  t.check(await waitFor(t, () => fs.stat(path.join(root, "doc03000b.md")).then(() => true, () => false), 8000), "dropped: the file copied into the folder", say({ head, at: await t.page.evaluate((x, y) => document.elementFromPoint(x, y)?.outerHTML.slice(0, 200), head.x, head.y), toasts: await toastsSeen(t) }));
  t.check(await waitFor(t, () => t.page.evaluate((selector) => Boolean(document.querySelector(`${selector}[data-dropped]`)), rowOf(folder, "doc03000b.md")), 10000), "…its row read, drawn and lit", say({ ...said, now: Date.now() - said.from, row: await has(t, rowOf(folder, "doc03000b.md")), toasts: await toastsSeen(t) }));
  t.check(await inView(t, rowOf(folder, "doc03000b.md")), "…in view");
}

export async function sidebarWindowHuge(t, helpers) {
  const { waitFor } = helpers;
  const root = path.join(t.root, "huge");
  const files = [];
  for (let n = 0; n <= 50000; n++) files.push([path.join(root, `f${pad(n)}.txt`), ""]);
  await writeMany(files);
  await openWindow(t, helpers.openHome);
  const folder = await addFolder(t, helpers, root);
  await t.page.evaluate(async (id) => (await import("/src/workbench/app/state/tree.ts")).setAllFiles(id, true), folder.id);
  t.check(await waitFor(t, () => has(t, rowOf(folder, "f00000.txt")), 30000), "全部文件 of 50,001 files: its first row");
  const drawn = await drawnNow(t, folder);
  t.check(drawn.windowed && drawn.rows <= drawn.view + 2 * BUFFER, "…the rows in view and 8 more each side drawn", say(drawn));
  await toEnd(t);
  t.check(await waitFor(t, () => has(t, rowOf(folder, "f50000.txt")), 15000), "scrolled to the end: the last of the 50,001 (f50000.txt) drawn (0.5.1: 5,000 of a level at most)");
  t.check(await waitFor(t, async () => (await drawnNow(t, folder)).waits === 0, 8000) && await inView(t, rowOf(folder, "f50000.txt")), "…in view, nothing waiting");
  t.check(!(await has(t, `${section(folder)} .entry-cut`)), "…no 还有…项没有列出 under it (a level is listed whole up to 200,000)");
}

// sidebarWindowShrink (the review of 052-ft4-window): a level read by pages that comes down to 300 rows or fewer, and a greyed level
// (node_modules, 全部文件) read by pages.
// - 330 documents, 70 deleted outside: the level read again (260): each of the 260 drawn as its row, none waiting, no hole left in the
//   column's model (a column of 300 rows or fewer is drawn whole: its rows not read yet were drawn as nothing and never asked for).
// - 全部文件's node_modules of 450 files (greyed: nothing watches it, asked afresh each time it is shown): scrolled past its row 300, then
//   back over its rows 200 (the window over two of its pages): its rows drawn, nothing waiting, and the pages asked a few times, not
//   again and again (each page asked without its version read the level again, another version each time, the other page dropped).
export async function sidebarWindowShrink(t, helpers) {
  const { waitFor } = helpers;
  const root = path.join(t.root, "shrink");
  const files = [];
  for (let n = 0; n < 330; n++) files.push([path.join(root, `d${pad(n, 3)}.md`), `# d${pad(n, 3)}\n`]);
  for (let n = 0; n < 450; n++) files.push([path.join(root, "node_modules", `p${pad(n, 3)}.js`), ""]);
  await writeMany(files);
  await openWindow(t, helpers.openHome);
  const folder = await addFolder(t, helpers, root);
  // (The page opened shows the open document's row, 我的文档's, which is below this column: back up to the column's first row till it is drawn.)
  t.check(await waitFor(t, async () => {
    if (await has(t, `${section(folder)} .folder-rows`)) await scrollToIndex(t, folder, 0);
    return has(t, rowOf(folder, "d000.md"));
  }, 30000), "the column's first row drawn");
  const levelOf = (dir, all = false) => t.page.evaluate(async (id, dir, all) => {
    const level = (await import("/src/workbench/app/state/folders.ts")).foldersStore.get()[all ? "entries" : "levels"][id]?.[dir];
    return level && typeof level === "object" && !("error" in level) ? { pages: level.pages ? { total: level.pages.total, loaded: level.pages.loaded } : null } : null;
  }, folder.id, dir, all);
  t.check((await drawnNow(t, folder)).windowed, "330 documents: the column drawn by its window", say(await levelOf("")));
  for (let n = 260; n < 330; n++) await fs.rm(path.join(root, `d${pad(n, 3)}.md`));
  t.check(await waitFor(t, async () => { const level = await levelOf(""); return Boolean(level) && (level.pages ? level.pages.total === 260 : true) && await has(t, rowOf(folder, "d000.md")) && !(await has(t, rowOf(folder, "d300.md"))); }, 15000), "70 deleted outside: the level read again", say(await levelOf("")));
  const full = async () => {
    const now = await drawnNow(t, folder);
    const holes = await t.page.evaluate(async (id) => (await import("/src/workbench/app/state/treeModel.ts")).columnModel(id).holes().length, folder.id);
    return now.rows === 260 && now.waits === 0 && holes === 0;
  };
  const shown = async () => ({ ...(await drawnNow(t, folder)), level: await levelOf(""), holes: await t.page.evaluate(async (id) => (await import("/src/workbench/app/state/treeModel.ts")).columnModel(id).holes().map((row) => [row.start, row.span]), folder.id) });
  t.check(await waitFor(t, full, 8000), "…each of the 260 drawn as its row, none waiting, no hole in the column", say(await shown()));
  t.check(await has(t, rowOf(folder, "d259.md")), "…d259.md among them");

  // 全部文件: node_modules (greyed) of 450 files
  await t.page.evaluate(async (id) => (await import("/src/workbench/app/state/tree.ts")).setAllFiles(id, true), folder.id);
  t.check(await waitFor(t, () => has(t, rowOf(folder, "node_modules")), 15000), "全部文件: node_modules' row");
  await t.page.click(rowOf(folder, "node_modules"));
  t.check(await waitFor(t, () => has(t, rowOf(folder, "node_modules/p000.js")), 8000), "node_modules opened");
  await t.page.evaluate(() => {
    window.__levels = 0;
    const fetched = window.fetch;
    window.fetch = (input, init) => { if (String(input instanceof Request ? input.url : input).includes("/folder/level")) window.__levels++; return fetched(input, init); };
  });
  // (row 0 node_modules, its files from row 1)
  await scrollToIndex(t, folder, 1 + 310);
  t.check(await waitFor(t, () => has(t, rowOf(folder, "node_modules/p310.js")), 8000), "scrolled past its row 300: p310.js drawn");
  await t.sleep(400);
  await scrollToIndex(t, folder, 1 + 192);
  t.check(await waitFor(t, async () => (await has(t, rowOf(folder, "node_modules/p195.js"))) && (await has(t, rowOf(folder, "node_modules/p205.js"))) && (await drawnNow(t, folder)).waits === 0, 8000), "back over its rows 200: p195.js and p205.js drawn, nothing waiting", say({ waits: (await drawnNow(t, folder)).waits, asked: await t.page.evaluate(() => window.__levels), level: await levelOf("node_modules", true) }));
  const before = await t.page.evaluate(() => window.__levels);
  await t.sleep(2000);
  const after = await t.page.evaluate(() => window.__levels);
  t.check(after - before <= 1, "…its pages not asked again and again (two seconds later)", say({ before, after, level: await levelOf("node_modules", true) }));
}
