import fs from "node:fs/promises";
import path from "node:path";
import { choose, open, pressIn } from "./folder-data.mjs";

// A CSV's table moved about by the keys and its columns (MF-13 of the multi-format work; docs/folders.md
// "CSV and JSONL", The viewer): the cell the keys stand on taken past the rows the page has read (Ctrl+↓ to the file's last
// row, its window not read yet: framed on its gray row, then on its words; keys typed while the row comes are the field's),
// PageDown and PageUp a screen of rows, Home and End, Ctrl+Home and Ctrl+End; in a sorted view by its order, a value typed
// on a row not read yet and Tab written into that row (folderDataNavigate). 固定到这一列 and 取消固定 from a column's menu: the
// columns up to it standing still as the table scrolls across, a cell moved to by the keys brought out from under them,
// a frozen column's edge dragged, kept through a sort and in this tab, more than the view has room for not offered, its
// background the page's in light and dark (folderDataFreeze). A table of 500 columns draws only those in view: the band
// moved as it scrolls, the header's too, End and Home bringing the last and the first into view, a field kept open while
// the table scrolls away from it and written after, a cell's card, a copy (folderDataWide). Its right end: the header's +
// the last thing, 0px past it, its sideways scrollbar steady at the table's width and a px either side, at 125% too
// (folderDataRightEdge). Keys typed while a field waits for its row, handed on in order once it comes; the words never lost
// (folderDataPending).

const write = async (file, text) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, text);
};
const cursorAt = (frame) => frame.evaluate(() => {
  const cell = document.querySelector(".dv-cell[data-cursor]");
  return cell ? `${cell.closest(".dv-row").dataset.place}:${cell.dataset.col}` : null;
});
// Whether the cell framed is inside the table's view (below its header, right of the row numbers and frozen columns).
const cursorShown = (frame) => frame.evaluate(() => {
  const cell = document.querySelector(".dv-cell[data-cursor]");
  if (!cell) return false;
  const box = cell.getBoundingClientRect();
  const view = document.querySelector(".dv-scroll").getBoundingClientRect();
  const head = document.querySelector(".dv-head-row").getBoundingClientRect();
  const frozen = [...document.querySelectorAll(".dv-head-row > .dv-num, .dv-head-row > .dv-th.dv-frozen")].reduce((right, node) => Math.max(right, node.getBoundingClientRect().right), view.left);
  const inside = box.top >= head.bottom - 1 && box.bottom <= view.bottom + 1 && box.right <= view.right + 1;
  return inside && (cell.classList.contains("dv-frozen") || box.left >= frozen - 1);
});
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
// The windows of rows the page asks for held until released (the page's own fetch, as it calls it): a row not read yet stays so.
const hold = (frame) => frame.evaluate(() => {
  if (!window.__realFetch) {
    window.__realFetch = window.fetch.bind(window);
    window.__held = [];
    window.fetch = (url, options) => (window.__hold && String(url).includes("/__gallery/folder/rows")
      ? new Promise((resolve) => window.__held.push(() => resolve(window.__realFetch(url, options))))
      : window.__realFetch(url, options));
  }
  window.__hold = true;
});
const release = (frame) => frame.evaluate(() => {
  window.__hold = false;
  for (const go of window.__held.splice(0)) go();
});
// Where the windows the page asked for started (its resource timings), from `from` on.
const windowsAsked = (frame) => frame.evaluate(() => performance.getEntriesByType("resource").map((entry) => entry.name).filter((name) => name.includes("/__gallery/folder/rows")).map((name) => Number(new URL(name).searchParams.get("from"))));
const fieldAt = (frame) => frame.evaluate(() => {
  const field = document.querySelector(".dv-cell.editing .dv-editor");
  return field ? { value: field.value, at: `${field.closest(".dv-row").dataset.place}:${field.closest(".dv-cell").dataset.col}`, focused: document.activeElement === field } : null;
});

// GALLERY_TEST_SHOTS=<folder> keeps the pictures the scenarios take (none taken without it).
const SHOTS = process.env.GALLERY_TEST_SHOTS || null;
const shot = async (t, frame, name, selector = null) => {
  if (!SHOTS) return;
  await fs.mkdir(SHOTS, { recursive: true });
  const target = selector ? await frame.$(selector) : null;
  if (target) await target.screenshot({ path: path.join(SHOTS, `${name}.png`) });
  else await t.page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
};
const lightTheme = async (t, frame) => {
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  await frame.evaluate(() => { document.documentElement.dataset.theme = "light"; });
};
// The page loaded again (its windows read anew: only its first rows), once its table is drawn: scrolled to its top first
// (where the reader was is kept through it), nothing held.
const reload = async (t, frame) => {
  await frame.evaluate(() => {
    window.__hold = false;
    for (const go of window.__held?.splice(0) ?? []) go();
    const scroll = document.querySelector(".dv-scroll");
    scroll.scrollTop = 0;
    scroll.scrollLeft = 0;
  });
  await new Promise((resolve) => setTimeout(resolve, 400));
  await frame.evaluate(() => { window.__gone = true; window.__galleryEditReload(); });
  for (let tries = 0; tries < 80; tries++) {
    for (const found of t.page.frames().filter((each) => each.url().includes("/generated/") && !each.isDetached())) {
      const ready = await found.evaluate(() => !window.__gone && document.documentElement.hasAttribute("data-doc-ready") && Boolean(document.querySelector('.dv-row[data-place="2"]:not(.wait)'))).catch(() => false);
      // On a reload the replacement iframe can announce ready while its predecessor
      // is still in front. Do not send the mouse press meant for it to the old table.
      if (!ready) continue;
      const frameNode = await found.frameElement().catch(() => null);
      if (!frameNode) continue;
      try {
        if (await frameNode.evaluate((el) => {
          const box = el.getBoundingClientRect();
          return !el.hasAttribute("data-pending") && document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2) === el;
        }).catch(() => false)) return found;
      } finally {
        await frameNode.dispose();
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  return null;
};
const lostCards = (frame) => frame.evaluate(() => [...document.querySelectorAll(".dv-conflicts .ge-conflict")].map((card) => card.textContent));


export async function folderDataNavigate(t, helpers) {
  const { waitFor } = helpers;
  const root = path.join(t.root, "nav");
  const file = path.join(root, "rows.csv");
  const lines = ["编号,名称,城市,金额,备注,日期", ...Array.from({ length: 1500 }, (_, at) => `${at + 1},名${at + 1},${["上海", "北京", "广州"][at % 3]},${(at * 37) % 1000},备注${at + 1},2026-12-${String((at % 28) + 1).padStart(2, "0")}`)];
  const text = `${lines.join("\r\n")}\r\n`;
  await write(file, text);
  const frame = await open(t, helpers, { root, id: null }, "rows.csv");
  t.check(Boolean(frame), "opened: 1,500 rows, 6 columns");
  if (!frame) return;
  t.check(await frame.evaluate(() => !document.querySelector('.dv-row[data-place="1499"]')), "the last row not drawn yet");
  await pressIn(t, frame, '.dv-row[data-place="1"] .dv-cell[data-col="1"]', { dx: 12 });
  await waitFor(t, () => frame.evaluate(() => Boolean(document.querySelector(".dv-cell.editing .dv-editor"))), 3000);
  await keys(t, "Escape");
  t.check((await cursorAt(frame)) === "1:1", "a cell pressed and its field given up: the cell framed", await cursorAt(frame));

  // Ctrl+↓: the last row, its window not read yet (held): framed on its gray row, in view; the keys typed are the field's.
  const before = await windowsAsked(frame);
  t.check(!before.some((from) => from >= 1400), "no window of the last rows asked for yet", JSON.stringify(before));
  await hold(frame);
  await keys(t, "Control+ArrowDown");
  const waiting = await waitFor(t, () => frame.evaluate(() => Boolean(document.querySelector('.dv-row.wait[data-place="1499"] .dv-cell[data-col="1"][data-cursor]'))), 4000);
  t.check(waiting, "Ctrl+↓: the last row (1,500) framed on its gray row while its window comes", await cursorAt(frame));
  t.check(await waitFor(t, () => cursorShown(frame), 2000), "scrolled to it: in view");
  await t.page.keyboard.type("Zq");
  t.check(!(await fieldAt(frame)), "no field while its row is not read");
  await release(frame);
  const opened = await waitFor(t, async () => (await fieldAt(frame))?.value === "Zq", 4000);
  t.check(opened, "its row came: the field open on that cell, the keys typed meanwhile its words", JSON.stringify(await fieldAt(frame)));
  t.check((await fieldAt(frame))?.at === "1499:1" && (await fieldAt(frame))?.focused, "on the last row's cell, focused");
  await keys(t, "Escape");
  await new Promise((resolve) => setTimeout(resolve, 300));
  t.check(await frame.evaluate(() => document.querySelector('.dv-row[data-place="1499"] .dv-cell[data-col="1"]')?.textContent === "名1500"), "Esc: given up, the cell's words as they were");
  t.check((await fs.readFile(file, "utf8")) === text, "nothing written");
  const after = await windowsAsked(frame);
  t.check(after.some((from) => from >= 1400) && !after.some((from) => from >= 400 && from < 1300), "the last rows' window asked for, none of those passed over", JSON.stringify(after));

  // Ctrl+↑, PageDown, PageUp: a screen of rows, the cell where it stood on the screen.
  await keys(t, "Control+ArrowUp");
  t.check(await waitFor(t, async () => (await cursorAt(frame)) === "0:1", 3000), "Ctrl+↑: the first row", await cursorAt(frame));
  await keys(t, "ArrowDown", "ArrowDown", "ArrowDown");
  t.check((await cursorAt(frame)) === "3:1", "↓ three times", await cursorAt(frame));
  const page = await frame.evaluate(() => Math.max(1, Math.floor((document.querySelector(".dv-scroll").clientHeight - 34) / 34) - 1));
  const topOf = () => frame.evaluate(() => document.querySelector(".dv-cell[data-cursor]")?.getBoundingClientRect().top ?? null);
  const top0 = await topOf();
  await keys(t, "PageDown");
  await waitFor(t, async () => (await cursorAt(frame)) === `${3 + page}:1`, 3000);
  t.check((await cursorAt(frame)) === `${3 + page}:1`, `PageDown: ${page} rows down`, await cursorAt(frame));
  // The cell is framed at once (its row was drawn); the rows are placed where the scroll says at the next frame.
  const stood = await waitFor(t, async () => {
    const now = await topOf();
    return now !== null && Math.abs(now - top0) <= 1;
  }, 2000);
  t.check(stood, "the table scrolled by as many: the cell where it stood on the screen", JSON.stringify({ top0, top1: await topOf() }));
  // On past row 450 (the first rows the page came with, and a server's window of 400, passed), a screen at a time.
  const presses = Math.ceil(450 / page);
  for (let at = 1; at < presses; at++) await keys(t, "PageDown");
  const deep = 3 + page * presses;
  t.check(await waitFor(t, async () => (await cursorAt(frame)) === `${deep}:1`, 5000), `PageDown past the first windows: row ${deep + 1}`, await cursorAt(frame));
  t.check(await waitFor(t, () => frame.evaluate((place) => document.querySelector(`.dv-row[data-place="${place}"] .dv-cell[data-col="1"]`)?.textContent === `名${place + 1}`, deep), 4000), "its words came, the cell framed on them");
  await keys(t, "PageUp");
  t.check(await waitFor(t, async () => (await cursorAt(frame)) === `${deep - page}:1`, 3000), "PageUp: a screen up", await cursorAt(frame));
  for (let at = 0; at < 5; at++) await keys(t, "ArrowDown");
  t.check(await waitFor(t, async () => (await cursorAt(frame)) === `${deep - page + 5}:1`, 3000) && (await waitFor(t, () => cursorShown(frame), 2000)), "↓ on past the window read at first, in view", await cursorAt(frame));

  // Home, End; Ctrl+End, Ctrl+Home.
  await keys(t, "End");
  t.check((await cursorAt(frame)) === `${deep - page + 5}:5`, "End: the row's last column", await cursorAt(frame));
  await keys(t, "Home");
  t.check((await cursorAt(frame)) === `${deep - page + 5}:0`, "Home: its first", await cursorAt(frame));
  await keys(t, "Control+End");
  t.check(await waitFor(t, async () => (await cursorAt(frame)) === "1499:5", 3000) && (await waitFor(t, () => cursorShown(frame), 2000)), "Ctrl+End: the table's last cell, in view", await cursorAt(frame));
  await keys(t, "Control+Home");
  t.check(await waitFor(t, async () => (await cursorAt(frame)) === "0:0", 3000) && (await waitFor(t, () => cursorShown(frame), 2000)), "Ctrl+Home: its first", await cursorAt(frame));
  t.check(await frame.evaluate(() => document.querySelector(".dv-scroll").scrollTop === 0), "at the top");

  // Sorted (编号, descending): the keys go by the view's order. Ctrl+↓ to its last row (number 1, not read in this view),
  // a value typed and Tab: written into that row once it comes, the cell beside framed.
  await frame.evaluate(() => document.querySelector('.dv-th[data-col="0"]').click());
  await waitFor(t, () => frame.evaluate(() => document.querySelectorAll(".ge-pop-row, .popover .menu-item").length > 0), 4000);
  await choose(frame, "降序");
  t.check(await waitFor(t, () => frame.evaluate(() => document.querySelector('.dv-row[data-place="0"] .dv-cell[data-col="1"]')?.textContent === "名1500"), 8000), "sorted: 1,500 at the top");
  await pressIn(t, frame, '.dv-row[data-place="0"] .dv-cell[data-col="1"]', { dx: 12 });
  await waitFor(t, () => frame.evaluate(() => Boolean(document.querySelector(".dv-cell.editing .dv-editor"))), 3000);
  await keys(t, "Escape");
  await hold(frame);
  await keys(t, "Control+ArrowDown");
  t.check(await waitFor(t, () => frame.evaluate(() => Boolean(document.querySelector('.dv-row[data-place="1499"] .dv-cell[data-col="1"][data-cursor]'))), 4000), "Ctrl+↓ in the sorted view: its last row (its window held)", await cursorAt(frame));
  await t.page.keyboard.type("Zx");
  await keys(t, "Tab");
  t.check(!(await fieldAt(frame)) && !(await fs.readFile(file, "utf8")).includes("Zx"), "nothing yet: the row is not read");
  await release(frame);
  t.check(await waitFor(t, async () => (await fs.readFile(file, "utf8")).includes("\r\n1,Zx,上海,"), 6000), "its row came: the words typed written into it (number 1, the view's last), Tab");
  t.check((await fs.readFile(file, "utf8")) === text.replace("\r\n1,名1,", "\r\n1,Zx,"), "that cell alone");
  t.check(await waitFor(t, async () => (await cursorAt(frame)) === "1499:2", 4000), "and the cell beside framed", await cursorAt(frame));
  t.check(await frame.evaluate(() => document.querySelector('.dv-row[data-place="1499"] .dv-num')?.textContent === "1"), "the view's last row is the file's first");
  t.check(t.takeErrors().length === 0, "no page error");
}

export async function folderDataFreeze(t, helpers) {
  const { waitFor } = helpers;
  const root = path.join(t.root, "freeze");
  const file = path.join(root, "wide.csv");
  const header = Array.from({ length: 40 }, (_, at) => (at === 0 ? "编号" : at === 1 ? "名称" : `列${at + 1}`));
  const text = `${[header.join(","), ...Array.from({ length: 300 }, (_, row) => header.map((_, at) => (at === 0 ? row + 1 : at === 1 ? `名${row + 1}` : `值${row + 1}-${at + 1}`)).join(","))].join("\n")}\n`;
  await write(file, text);
  const frame = await open(t, helpers, { root, id: null }, "wide.csv");
  t.check(Boolean(frame), "opened: 40 columns");
  if (!frame) return;
  const menuOf = async (col) => {
    await frame.evaluate((col) => document.querySelector(`.dv-th[data-col="${col}"]`).click(), col);
    await waitFor(t, () => frame.evaluate(() => document.querySelectorAll(".ge-pop-row, .popover .menu-item").length > 0), 4000);
    return frame.evaluate(() => [...document.querySelectorAll(".ge-pop-row, .popover .menu-item")].map((row) => ({ words: (row.querySelector(".menu-label") ?? row).textContent.trim(), disabled: row.disabled || row.getAttribute("aria-disabled") === "true" })));
  };
  const rows = await menuOf(1);
  t.check(rows.some((row) => row.words === "固定到这一列" && !row.disabled), "a column's menu: 固定到这一列", JSON.stringify(rows));
  await choose(frame, "固定到这一列");
  const frozen = () => frame.evaluate(() => ({
    heads: [...document.querySelectorAll(".dv-head-row > .dv-th.dv-frozen")].map((node) => node.dataset.col).join(","),
    cells: [...document.querySelectorAll('.dv-row[data-place="2"] > .dv-cell.dv-frozen')].map((node) => node.dataset.col).join(","),
    edge: document.querySelector(".dv-head-row > .dv-th.dv-frozen-edge")?.dataset.col ?? null,
  }));
  t.check(await waitFor(t, async () => { const now = await frozen(); return now.heads === "0,1" && now.cells === "0,1" && now.edge === "1"; }, 3000), "编号 and 名称 frozen, the edge at 名称", JSON.stringify(await frozen()));
  // Scrolled across: they stand still, the others pass under them.
  const place = (selector) => frame.evaluate((selector) => document.querySelector(selector)?.getBoundingClientRect().left ?? null, selector);
  const nameLeft = await place('.dv-head-row > .dv-th[data-col="1"]');
  const cellLeft = await place('.dv-row[data-place="2"] > .dv-cell[data-col="1"]');
  await frame.evaluate(() => { document.querySelector(".dv-scroll").scrollLeft = 1500; });
  await waitFor(t, () => frame.evaluate(() => Boolean(document.querySelector('.dv-head-row > .dv-th[data-col="20"]'))), 2000);
  await new Promise((resolve) => setTimeout(resolve, 200));
  t.check((await place('.dv-head-row > .dv-th[data-col="1"]')) === nameLeft && (await place('.dv-row[data-place="2"] > .dv-cell[data-col="1"]')) === cellLeft, "scrolled across 1,500 px: the frozen columns stand where they were", JSON.stringify({ nameLeft, cellLeft }));
  const under = await frame.evaluate(() => {
    const edge = document.querySelector(".dv-head-row > .dv-th.dv-frozen-edge").getBoundingClientRect().right;
    const hit = document.elementFromPoint(edge - 10, document.querySelector('.dv-row[data-place="2"]').getBoundingClientRect().top + 10)?.closest(".dv-cell");
    return hit?.dataset.col ?? null;
  });
  t.check(under === "1", "what passes under them hidden by them (their own background)", String(under));
  // The grips of the columns passing under them stay under them too (the MF-13 recheck's #11): across the frozen header
  // cells, at scroll positions a step apart, nothing hit but their own.
  const gripHits = await frame.evaluate(async () => {
    const scroll = document.querySelector(".dv-scroll");
    const hits = [];
    for (let left = 1500; left <= 1800; left += 15) {
      scroll.scrollLeft = left;
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const heads = [...document.querySelectorAll(".dv-head-row > .dv-th.dv-frozen")].map((node) => node.getBoundingClientRect());
      for (const box of heads) {
        const y = box.top + box.height / 2;
        for (let x = Math.ceil(box.left); x < box.right; x++) {
          const hit = document.elementFromPoint(x, y);
          if (hit?.closest(".dv-th:not(.dv-frozen)")) hits.push({ left, x, col: hit.closest(".dv-th").dataset.at, grip: Boolean(hit.closest(".dv-grip")) });
        }
      }
    }
    scroll.scrollLeft = 1500;
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    return hits;
  });
  t.check(gripHits.length === 0, "scrolled across: no grip (nor header) of a column passing under the frozen header cells hit there", JSON.stringify(gripHits.slice(0, 4)));
  await lightTheme(t, frame);
  await shot(t, frame, "frozen-header", ".dv-scroll");
  // A cell moved to by the keys brought out from under them: the first column past the frozen ones.
  const shown = await frame.evaluate(() => {
    const edge = document.querySelector(".dv-head-row > .dv-th.dv-frozen-edge").getBoundingClientRect().right;
    const th = [...document.querySelectorAll(".dv-head-row > .dv-th:not(.dv-frozen)")].find((node) => node.getBoundingClientRect().left >= edge + 1);
    return Number(th.dataset.at);
  });
  await pressIn(t, frame, `.dv-row[data-place="3"] .dv-cell[data-col="${shown}"]`, { dx: 12 });
  await waitFor(t, () => frame.evaluate(() => Boolean(document.querySelector(".dv-cell.editing .dv-editor"))), 3000);
  await keys(t, "Escape");
  for (let at = shown; at > 2; at--) await keys(t, "ArrowLeft");
  t.check((await cursorAt(frame)) === "3:2" && (await waitFor(t, () => cursorShown(frame), 2000)), "← to the third column: shown right of the frozen ones", await cursorAt(frame));
  await keys(t, "Home");
  t.check((await cursorAt(frame)) === "3:0" && (await waitFor(t, () => cursorShown(frame), 2000)), "Home: the first (frozen) column", await cursorAt(frame));
  // A frozen column's edge dragged: the frozen one after it and every column past them follow.
  const frameBox = await (await frame.frameElement()).boundingBox();
  const grip = await frame.evaluate(() => {
    const box = document.querySelector('.dv-head-row > .dv-th[data-col="0"] .dv-grip').getBoundingClientRect();
    return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
  });
  const second = await place('.dv-head-row > .dv-th[data-col="1"]');
  await t.page.mouse.move(frameBox.x + grip.x, frameBox.y + grip.y);
  await t.page.mouse.down();
  await t.page.mouse.move(frameBox.x + grip.x + 20, frameBox.y + grip.y, { steps: 3 });
  await t.page.mouse.move(frameBox.x + grip.x + 40, frameBox.y + grip.y, { steps: 3 });
  await t.page.mouse.up();
  t.check(await waitFor(t, async () => Math.abs((await place('.dv-head-row > .dv-th[data-col="1"]')) - second - 40) <= 1 && Math.abs((await place('.dv-row[data-place="2"] > .dv-cell[data-col="1"]')) - second - 40) <= 1, 3000), "the first column dragged 40 px wider: 名称 and its cells 40 px right, still frozen");
  t.check((await frozen()).heads === "0,1", "both still frozen");
  // Sorted: still frozen.
  await menuOf(0);
  await choose(frame, "降序");
  t.check(await waitFor(t, () => frame.evaluate(() => document.querySelector('.dv-row[data-place="0"] > .dv-cell[data-col="1"]')?.textContent === "名300"), 6000), "sorted");
  t.check((await frozen()).heads === "0,1" && (await frozen()).cells === "0,1", "the frozen columns kept through the sort", JSON.stringify(await frozen()));
  // Their background: the page's, in light and dark.
  const backgrounds = async () => frame.evaluate(() => ({ cell: getComputedStyle(document.querySelector('.dv-row[data-place="2"] > .dv-cell.dv-frozen')).backgroundColor, head: getComputedStyle(document.querySelector(".dv-head-row > .dv-th.dv-frozen")).backgroundColor, page: getComputedStyle(document.querySelector(".dv")).backgroundColor }));
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  await frame.evaluate(() => { document.documentElement.dataset.theme = "light"; });
  const light = await backgrounds();
  t.check(light.cell === light.page && light.head === light.page && light.page === "rgb(255, 255, 255)", "light: the page's white under them", JSON.stringify(light));
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "dark" }]);
  await frame.evaluate(() => { document.documentElement.dataset.theme = "dark"; });
  const dark = await backgrounds();
  t.check(dark.cell === dark.page && dark.head === dark.page && dark.page === "rgb(24, 24, 24)", "dark: the page's #181818", JSON.stringify(dark));
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "" }]);
  await frame.evaluate(() => { delete document.documentElement.dataset.theme; });
  // More than the view has room for: not offered.
  await frame.evaluate(() => { const scroll = document.querySelector(".dv-scroll"); scroll.scrollLeft = scroll.scrollWidth; });
  await waitFor(t, () => frame.evaluate(() => Boolean(document.querySelector('.dv-head-row > .dv-th[data-col="30"]'))), 2000);
  const many = await menuOf(30);
  const far = many.find((row) => row.words.startsWith("固定到这一列"));
  t.check(Boolean(far?.disabled) && (await frame.evaluate(() => [...document.querySelectorAll(".ge-pop-note, .popover .menu-empty")].map((node) => node.textContent).join(" "))).includes("窗口太窄"), "固定到这一列 on the 31st column: not offered, the menu says why", JSON.stringify(far));
  await keys(t, "Escape");
  // Kept in this tab: the page loaded again, still frozen.
  await frame.evaluate(() => { window.__gone = true; window.__galleryEditReload(); });
  const again = await (async () => {
    for (let tries = 0; tries < 60; tries++) {
      const found = t.page.frames().find((each) => each.url().includes("/generated/") && !each.isDetached());
      const ready = found && (await found.evaluate(() => document.documentElement.hasAttribute("data-doc-ready") && document.querySelectorAll(".dv-head-row > .dv-th.dv-frozen").length === 2).catch(() => false));
      if (ready) return found;
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
    return null;
  })();
  t.check(Boolean(again), "the page loaded again: still frozen (table.json's, as the widths)");
  if (!again) return;
  // 取消固定 on the last frozen column.
  await again.evaluate(() => document.querySelector('.dv-th[data-col="1"]').click());
  await waitFor(t, () => again.evaluate(() => document.querySelectorAll(".ge-pop-row, .popover .menu-item").length > 0), 4000);
  await choose(again, "取消固定");
  t.check(await waitFor(t, () => again.evaluate(() => !document.querySelector(".dv-frozen")), 3000), "取消固定: none frozen");
  t.check((await fs.readFile(file, "utf8")) === text, "the file untouched");
  t.check(t.takeErrors().length === 0, "no page error");
}

export async function folderDataWide(t, helpers) {
  const { waitFor } = helpers;
  const root = path.join(t.root, "wide");
  const file = path.join(root, "wide.csv");
  const columns = 500;
  const header = Array.from({ length: columns }, (_, at) => `列${at + 1}`);
  const cell = (row, at) => (at === 250 && row === 4 ? '"第一行\n第二行"' : `${row}-${at + 1}`);
  const text = `${[header.join(","), ...Array.from({ length: 60 }, (_, row) => header.map((_, at) => cell(row + 1, at)).join(","))].join("\n")}\n`;
  await write(file, text);
  const frame = await open(t, helpers, { root, id: null }, "wide.csv");
  t.check(Boolean(frame), "opened: 500 columns");
  if (!frame) return;
  const drawn = () => frame.evaluate(() => {
    const cols = [...document.querySelectorAll('.dv-row[data-place="2"] > .dv-cell')].map((node) => Number(node.dataset.col));
    const heads = [...document.querySelectorAll(".dv-head-row > .dv-th")].map((node) => Number(node.dataset.at));
    const scroll = document.querySelector(".dv-scroll");
    return { cols, heads, cells: document.querySelectorAll(".dv-cell").length, width: scroll.scrollWidth, view: scroll.clientWidth, row: document.querySelector('.dv-row[data-place="2"]').getBoundingClientRect().width };
  });
  const first = await drawn();
  const inOrder = (list) => list.every((each, at) => !at || each > list[at - 1]);
  t.check(first.cols.length > 5 && first.cols.length < 40 && first.heads.length === first.cols.length && first.cols[0] === 0 && inOrder(first.cols), "only the columns in view and a few past them drawn, in order, the header's alike", JSON.stringify({ cols: first.cols.length, heads: first.heads.length }));
  t.check(first.width > 500 * 60 && first.row > 500 * 60, "the table as wide as all 500 columns", JSON.stringify({ width: first.width, row: first.row }));
  // Scrolled to the end: the last columns drawn (the first gone), the last header cell in view.
  await frame.evaluate(() => { const scroll = document.querySelector(".dv-scroll"); scroll.scrollLeft = scroll.scrollWidth; });
  t.check(await waitFor(t, async () => (await drawn()).heads.includes(499), 2000), "scrolled to its end: the last column drawn");
  const end = await drawn();
  t.check(!end.cols.includes(0) && end.cols.includes(499) && inOrder(end.cols) && end.cols.length < 40, "the first ones gone, the cells in order", JSON.stringify(end.cols.slice(0, 3)));
  t.check(await frame.evaluate(() => {
    const th = document.querySelector('.dv-head-row > .dv-th[data-at="499"]').getBoundingClientRect();
    const view = document.querySelector(".dv-scroll").getBoundingClientRect();
    const hit = document.elementFromPoint(th.left + 10, document.querySelector('.dv-row[data-place="2"]').getBoundingClientRect().top + 10)?.closest(".dv-cell");
    return th.right <= view.right + 1 && hit?.dataset.col === "499" && hit.textContent === "3-500";
  }), "the last column's header and cells in view, their words");
  // Home, End move the cell framed and bring its column into view.
  await frame.evaluate(() => { document.querySelector(".dv-scroll").scrollLeft = 0; });
  await waitFor(t, async () => (await drawn()).cols[0] === 0, 2000);
  await pressIn(t, frame, '.dv-row[data-place="2"] .dv-cell[data-col="1"]', { dx: 12 });
  await waitFor(t, () => frame.evaluate(() => Boolean(document.querySelector(".dv-cell.editing .dv-editor"))), 3000);
  await keys(t, "Escape");
  await keys(t, "End");
  t.check(await waitFor(t, async () => (await cursorAt(frame)) === "2:499", 2000) && (await waitFor(t, () => cursorShown(frame), 2000)), "End: the 500th column framed, in view", await cursorAt(frame));
  await keys(t, "Home");
  t.check(await waitFor(t, async () => (await cursorAt(frame)) === "2:0", 2000) && (await waitFor(t, () => cursorShown(frame), 2000)) && (await frame.evaluate(() => document.querySelector(".dv-scroll").scrollLeft === 0)), "Home: the first, scrolled back", await cursorAt(frame));
  // Copy: the framed cell's words (a column far across; the copy the browser fires for Ctrl+C, on what has the focus).
  for (let at = 0; at < 30; at++) await keys(t, "ArrowRight");
  const copiedNow = () => frame.evaluate(() => {
    const transfer = new DataTransfer();
    (document.activeElement ?? document.body).dispatchEvent(new ClipboardEvent("copy", { clipboardData: transfer, bubbles: true, cancelable: true }));
    return transfer.getData("text/plain");
  });
  let copiedWords = null;
  t.check(await waitFor(t, async () => (copiedWords = await copiedNow()) === "3-31", 2000) && (await waitFor(t, () => cursorShown(frame), 2000)), "→ 30 times: the 31st column framed and in view, Ctrl+C its words", String(copiedWords));
  // A field open while the table scrolls away from it: kept, its words written after.
  await keys(t, "Home");
  await keys(t, "ArrowRight", "ArrowRight", "ArrowRight");
  await keys(t, "Enter");
  await waitFor(t, async () => (await fieldAt(frame))?.at === "2:3", 2000);
  await t.page.keyboard.type("改");
  await frame.evaluate(() => { const scroll = document.querySelector(".dv-scroll"); scroll.scrollLeft = scroll.scrollWidth; });
  await waitFor(t, async () => (await drawn()).heads.includes(499), 2000);
  const kept = await fieldAt(frame);
  t.check(kept?.at === "2:3" && kept.value === "3-4改" && kept.focused, "scrolled far across: the field's cell kept, its words and focus", JSON.stringify(kept));
  await frame.evaluate(() => { document.querySelector(".dv-scroll").scrollLeft = 0; });
  await waitFor(t, async () => (await drawn()).cols[0] === 0, 2000);
  await keys(t, "Enter");
  t.check(await waitFor(t, async () => (await fs.readFile(file, "utf8")).includes("\n3-1,3-2,3-3,3-4改,3-5,"), 5000), "Enter: written");
  t.check(await waitFor(t, async () => (await cursorAt(frame)) === "3:3", 2000), "the cell below framed", await cursorAt(frame));
  // A field closed while the table is scrolled away from it: its cell, kept till then, goes.
  await keys(t, "Enter");
  await waitFor(t, async () => (await fieldAt(frame))?.at === "3:3", 2000);
  await frame.evaluate(() => { const scroll = document.querySelector(".dv-scroll"); scroll.scrollLeft = scroll.scrollWidth; });
  await waitFor(t, async () => (await drawn()).heads.includes(499), 2000);
  t.check(await frame.evaluate(() => Boolean(document.querySelector('.dv-row[data-place="3"] > .dv-cell[data-col="3"].editing'))), "scrolled away: the field's cell kept");
  await keys(t, "Escape");
  t.check(await waitFor(t, () => frame.evaluate(() => !document.querySelector('.dv-row[data-place="3"] > .dv-cell[data-col="3"]')), 2000), "its field closed: the cell out of view gone");
  // A cell of more than a line far across: its card.
  await frame.evaluate(() => { const scroll = document.querySelector(".dv-scroll"); scroll.scrollLeft = scroll.scrollWidth / 2 - 400; });
  const reached = await waitFor(t, () => frame.evaluate(() => Boolean(document.querySelector('.dv-row[data-place="3"] > .dv-cell[data-col="250"]'))), 3000);
  t.check(reached, "scrolled to the 251st column");
  await frame.evaluate(() => {
    const cell = document.querySelector('.dv-row[data-place="3"] > .dv-cell[data-col="250"]');
    const view = document.querySelector(".dv-scroll");
    view.scrollLeft += cell.getBoundingClientRect().left - view.getBoundingClientRect().left - 200;
  });
  await new Promise((resolve) => setTimeout(resolve, 200));
  await pressIn(t, frame, '.dv-row[data-place="3"] .dv-cell[data-col="250"]', { dx: 12 });
  t.check(await waitFor(t, () => frame.evaluate(() => document.querySelector(".dv-card.dv-peek .dv-area")?.textContent.includes("第二行")), 3000), "its card, its two lines");
  await keys(t, "Escape");
  // A column's edge dragged far across: the columns after it follow.
  const nextLeft = () => frame.evaluate(() => document.querySelector('.dv-head-row > .dv-th[data-at="252"]')?.getBoundingClientRect().left ?? null);
  const before = await nextLeft();
  const frameBox = await (await frame.frameElement()).boundingBox();
  const grip = await frame.evaluate(() => {
    const box = document.querySelector('.dv-head-row > .dv-th[data-at="251"] .dv-grip').getBoundingClientRect();
    return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
  });
  await t.page.mouse.move(frameBox.x + grip.x, frameBox.y + grip.y);
  await t.page.mouse.down();
  await t.page.mouse.move(frameBox.x + grip.x + 25, frameBox.y + grip.y, { steps: 3 });
  await t.page.mouse.move(frameBox.x + grip.x + 50, frameBox.y + grip.y, { steps: 3 });
  await t.page.mouse.up();
  // (Waited for: the rows' cells are drawn again in a frame after the header's.)
  const cellUnder = () => frame.evaluate(() => {
    const cell = document.querySelector('.dv-row[data-place="2"] > .dv-cell[data-col="252"]');
    const th = document.querySelector('.dv-head-row > .dv-th[data-at="252"]');
    return Boolean(cell && th) && Math.abs(cell.getBoundingClientRect().left - th.getBoundingClientRect().left) <= 1;
  });
  t.check(await waitFor(t, async () => Math.abs((await nextLeft()) - before - 50) <= 1, 3000) && (await waitFor(t, cellUnder, 2000)), "a column's edge dragged 50 px: the next column and its cells 50 px right");
  t.check(t.takeErrors().length === 0, "no page error");
}

// Keys typed while a field waits for its row (the MF-13 recheck's #0, #2, #4, #5, #7, #15; docs/folders.md "Columns
// drawn, frozen and the keys"): every key kept in order and handed on once the row comes, as typed then: words, Enter,
// words, Tab, a character, Backspace, words, Enter written into three cells as the field would, the waiting cell showing
// the words and 等待中 meanwhile; F2 then ← ← and Home moving the caret in the field (never the cell framed); a press
// elsewhere before the row comes keeps the words on a card (nothing written); a row that never comes gives the field up
// after a few seconds, its words on a card, nothing written when it does come; the row numbers' column a digit wider
// (999 to 1,000 rows) keeping a field open where it is, its words written after (folderDataPending).
// The table's right end (the user's 2026-12-14: 划动到最右边，最后一列是+号的空白列，但是右侧仍然有间距空间，这个空间不要): a wide
// CSV's and a wide JSONL's (表格) scrolled to their right end end at the header's + (40px and what is left of the last px),
// 0px past it, the scroll as wide as the table in whole px; a narrow one ends at its + with nothing to scroll; the table
// as wide as the view, a px narrower and a px wider, its sideways scrollbar there or not and staying so frame after frame,
// on a screen scaled to 125% too (folderDataRightEdge).
const rightEndOf = (frame) => frame.evaluate(() => {
  const scroll = document.querySelector(".dv-scroll");
  const add = document.querySelector(".dv-head-row > .dv-th-add").getBoundingClientRect();
  const box = scroll.getBoundingClientRect();
  return {
    scrolls: scroll.scrollWidth - scroll.clientWidth,
    scrollLeft: Math.round(scroll.scrollLeft),
    past: Math.round((box.left + scroll.clientLeft + scroll.clientWidth - add.right) * 100) / 100,
    add: Math.round(add.width * 100) / 100,
    table: parseFloat(getComputedStyle(document.querySelector(".dv-stage")).getPropertyValue("--dv-w")),
    scrollWidth: scroll.scrollWidth,
  };
});
const toRightEnd = async (frame) => {
  await frame.evaluate(() => { const scroll = document.querySelector(".dv-scroll"); scroll.scrollLeft = scroll.scrollWidth; });
  await new Promise((resolve) => setTimeout(resolve, 400));
  return rightEndOf(frame);
};
// The view made as wide as the table and `by` px more (its own width set, the vertical scrollbar's added): whether it
// scrolls sideways, frame after frame (20 of them), and its sideways scrollbar's height.
const sidewaysAt = (frame, by) => frame.evaluate(async (by) => {
  const scroll = document.querySelector(".dv-scroll");
  const table = parseFloat(getComputedStyle(document.querySelector(".dv-stage")).getPropertyValue("--dv-w"));
  scroll.style.width = "";
  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  const bar = scroll.getBoundingClientRect().width - scroll.clientWidth;
  scroll.style.width = `${table + by + bar}px`;
  const seen = [];
  for (let at = 0; at < 20; at++) {
    await new Promise((resolve) => requestAnimationFrame(resolve));
    seen.push(`${scroll.scrollWidth > scroll.clientWidth ? "across" : "none"}:${scroll.offsetHeight - scroll.clientHeight}`);
  }
  return { table, client: scroll.clientWidth, seen: [...new Set(seen)] };
}, by);
const themedShots = async (t, frame, name) => {
  for (const theme of ["light", "dark"]) {
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: theme }]);
    await frame.evaluate((theme) => { document.documentElement.dataset.theme = theme; }, theme);
    await new Promise((resolve) => setTimeout(resolve, 250));
    await shot(t, frame, `${name}-${theme}`);
  }
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "" }]);
  await frame.evaluate(() => { delete document.documentElement.dataset.theme; });
};

export async function folderDataRightEdge(t, helpers) {
  const header = Array.from({ length: 30 }, (_, at) => `列${at + 1}`);
  const keys = Array.from({ length: 30 }, (_, at) => `key${at + 1}`);
  const files = [
    ["wide.csv", `${[header.join(","), ...Array.from({ length: 200 }, (_, row) => header.map((_, at) => `${row + 1}-${at + 1}`).join(","))].join("\n")}\n`],
    ["narrow.csv", `甲,乙\n${Array.from({ length: 5 }, (_, row) => `${row + 1},${(row + 1) * 2}`).join("\n")}\n`],
    ["wide.jsonl", `${Array.from({ length: 200 }, (_, row) => JSON.stringify(Object.fromEntries(keys.map((key, at) => [key, `${row + 1}-${at + 1}`])))).join("\n")}\n`],
    ["narrow.jsonl", `${Array.from({ length: 5 }, (_, row) => JSON.stringify({ a: row + 1, b: `第 ${row + 1} 行` })).join("\n")}\n`],
  ];
  for (const [name, text] of files) {
    const root = path.join(t.root, `edge-${name.replace(".", "-")}`);
    await write(path.join(root, name), text);
    const frame = await open(t, helpers, { root, id: null }, name);
    t.check(Boolean(frame), `${name} opened`);
    if (!frame) return;
    if (name.endsWith(".jsonl")) {
      await t.page.evaluate(() => document.querySelector('.tb-data [data-tool="grid"]').click());
      await helpers.waitFor(t, () => frame.evaluate(() => Boolean(document.querySelector(".dv-head-row > .dv-th-add"))), 6000);
    }
    const wide = name.startsWith("wide");
    const end = wide ? await toRightEnd(frame) : await rightEndOf(frame);
    if (wide) t.check(end.scrolls > 0 && end.scrollLeft > 0 && Math.abs(end.past) < 0.5 && end.add >= 40 && end.add < 41 && end.scrollWidth === Math.ceil(end.table) && Number.isInteger(end.table), `${name} scrolled to its right end: its + the last thing, 0px past it, the scroll as wide as the table (whole px)`, JSON.stringify(end));
    else t.check(end.scrolls === 0 && end.add >= 40 && end.add < 41 && Number.isInteger(end.table), `${name}: narrower than the view, nothing to scroll, it ends at its +`, JSON.stringify(end));
    await themedShots(t, frame, `${name.replace(".", "-")}-right-end`);
    if (name !== "wide.csv") continue;
    // As wide as the view, a px narrower, a px wider: across or not, and staying so.
    for (const [by, across] of [[0, false], [-1, true], [1, false]]) {
      const at = await sidewaysAt(frame, by);
      t.check(at.seen.length === 1 && at.seen[0].startsWith(across ? "across" : "none"), `the view ${by === 0 ? "as wide as" : by < 0 ? "a px narrower than" : "a px wider than"} the table: ${across ? "a sideways scrollbar" : "none"}, the same frame after frame`, JSON.stringify(at));
    }
    await frame.evaluate(() => { document.querySelector(".dv-scroll").style.width = ""; });
    // On a screen scaled to 125%: the same page in a browser laid out at that scale.
    const url = frame.url();
    await t.withScale(1.25, async (scaled) => {
      await scaled.waitForFunction(() => Boolean(document.querySelector(".dv-head-row > .dv-th-add") && document.querySelector('.dv-row[data-place="2"]:not(.wait)')), { timeout: 15000 });
      const scaledEnd = await toRightEnd(scaled);
      t.check(Math.abs(scaledEnd.past) < 0.5 && scaledEnd.scrolls > 0 && scaledEnd.scrollWidth === Math.ceil(scaledEnd.table), "at 125%: scrolled to its right end, 0px past its +", JSON.stringify(scaledEnd));
      for (const [by, across] of [[0, false], [-1, true], [1, false]]) {
        const at = await sidewaysAt(scaled, by);
        t.check(at.seen.length === 1 && at.seen[0].startsWith(across ? "across" : "none"), `at 125%, the view ${by === 0 ? "as wide as" : by < 0 ? "a px narrower than" : "a px wider than"} the table: ${across ? "a sideways scrollbar" : "none"}, the same frame after frame`, JSON.stringify(at));
      }
    }, url, { ready: "html[data-doc-ready]" });
  }
  t.check(t.takeErrors().length === 0, "no page error");
}

export async function folderDataPending(t, helpers) {
  const { waitFor } = helpers;
  const root = path.join(t.root, "pending");
  const file = path.join(root, "rows.csv");
  const lines = ["编号,名称,城市,金额,备注,日期", ...Array.from({ length: 1500 }, (_, at) => `${at + 1},名${at + 1},${["上海", "北京", "广州"][at % 3]},${(at * 37) % 1000},备注${at + 1},2026-12-${String((at % 28) + 1).padStart(2, "0")}`)];
  const text = `${lines.join("\r\n")}\r\n`;
  await write(file, text);
  let frame = await open(t, helpers, { root, id: null }, "rows.csv");
  t.check(Boolean(frame), "opened: 1,500 rows");
  if (!frame) return;
  await lightTheme(t, frame);
  const startAtName = async () => {
    await pressIn(t, frame, '.dv-row[data-place="1"] .dv-cell[data-col="1"]', { dx: 12 });
    t.check(await waitFor(t, async () => {
      const field = await fieldAt(frame);
      return field?.focused && field.at === "1:1";
    }, 3000), "the visible table's name field has the keyboard", JSON.stringify(await fieldAt(frame)));
    await keys(t, "Escape");
  };
  await startAtName();

  // #0, #5: words, Enter, words, Tab, x, Backspace, words, Enter, typed on a row not read yet (its window held).
  await hold(frame);
  await keys(t, "Control+ArrowDown", "ArrowUp", "ArrowUp", "ArrowUp");
  t.check(await waitFor(t, async () => (await cursorAt(frame)) === "1496:1", 3000), "Ctrl+↓ and ↑ three times: row 1,497, not read (held)", await cursorAt(frame));
  await t.page.keyboard.type("ab");
  await keys(t, "Enter");
  await t.page.keyboard.type("cd");
  await keys(t, "Tab", "x", "Backspace");
  await t.page.keyboard.type("yz");
  await keys(t, "Enter");
  const waiting = await frame.evaluate(() => {
    const cell = document.querySelector('.dv-row.wait[data-place="1496"] .dv-cell[data-col="1"]');
    return cell ? { typed: cell.querySelector(".dv-typed")?.textContent ?? null, mark: cell.querySelector(".dv-wait-mark")?.textContent ?? null, cursor: cell.hasAttribute("data-cursor") } : null;
  });
  t.check(waiting?.typed === "ab · cd · yz" && waiting.mark === "等待中" && waiting.cursor, "the waiting cell: the words typed for each cell and 等待中", JSON.stringify(waiting));
  t.check(!(await fieldAt(frame)) && (await fs.readFile(file, "utf8")) === text, "no field, nothing written while the row is not read");
  await frame.evaluate(() => document.querySelector('.dv-row[data-place="1496"] .dv-cell[data-col="1"]')?.scrollIntoView({ block: "center", inline: "nearest" }));
  await shot(t, frame, "waiting-cell", ".dv-scroll");
  await release(frame);
  const wanted = text.replace("\r\n1497,名1497,", "\r\n1497,ab,").replace("\r\n1498,名1498,上海,", "\r\n1498,cd,yz,");
  t.check(await waitFor(t, async () => (await fs.readFile(file, "utf8")) === wanted, 8000), "its row came: ab into row 1,497, cd and then yz (x taken back) into row 1,498, as the field would", (await fs.readFile(file, "utf8")).split("\r\n").slice(1497, 1499).join(" | "));
  // 城市 a status (guessed): its options' picker took cd's next keys, Enter chose yz (made) and the cell stays framed, as the
  // database's does.
  t.check(await waitFor(t, async () => (await cursorAt(frame)) === "1497:2", 3000), "the last Enter: yz chosen in 城市's picker, the cell stays framed", await cursorAt(frame));

  // #2, #5: F2, then ← ← X Home Y Enter on a row not read: the caret's moves in the field, never the cell framed.
  frame = await reload(t, frame);
  t.check(Boolean(frame), "the page loaded again: its first rows alone");
  if (!frame) return;
  await startAtName();
  await hold(frame);
  await keys(t, "Control+ArrowDown");
  t.check(await waitFor(t, () => frame.evaluate(() => Boolean(document.querySelector('.dv-row.wait[data-place="1499"] .dv-cell[data-col="1"][data-cursor]'))), 4000), "Ctrl+↓: the last row, not read");
  await keys(t, "F2", "ArrowLeft", "ArrowLeft", "X", "Home", "Y");
  t.check((await cursorAt(frame)) === "1499:1", "the cell framed stays (← is the field's)", await cursorAt(frame));
  await release(frame);
  t.check(await waitFor(t, async () => (await fieldAt(frame))?.value === "Y名15X00", 6000), "its row came: the field open on its words, the caret moved by ← ← and Home", JSON.stringify(await fieldAt(frame)));
  await keys(t, "Enter");
  t.check(await waitFor(t, async () => (await fs.readFile(file, "utf8")).includes("\r\n1500,Y名15X00,"), 6000), "Enter: written so");

  // #4: a press elsewhere before the row comes: the words kept on a card, nothing written.
  frame = await reload(t, frame);
  if (!frame) return t.check(false, "the page loaded again");
  const now = await fs.readFile(file, "utf8");
  await startAtName();
  await hold(frame);
  await keys(t, "Control+ArrowDown");
  await waitFor(t, () => frame.evaluate(() => Boolean(document.querySelector('.dv-row.wait[data-place="1499"] .dv-cell[data-col="1"][data-cursor]'))), 4000);
  await t.page.keyboard.type("lost");
  t.check(await waitFor(t, () => frame.evaluate(() => document.querySelector('.dv-row[data-place="1499"] .dv-typed')?.textContent === "lost"), 3000),
    "the words are waiting in the last row before moving away");
  // The keys are the field's while it waits (Ctrl+↑ too): scrolled back up and another cell pressed.
  await frame.evaluate(() => { document.querySelector(".dv-scroll").scrollTop = 0; });
  await waitFor(t, () => frame.evaluate(() => Boolean(document.querySelector('.dv-row[data-place="1"]:not(.wait) .dv-cell[data-col="1"]'))), 3000);
  await pressIn(t, frame, '.dv-row[data-place="1"] .dv-cell[data-col="1"]', { dx: 12 });
  t.check(await waitFor(t, async () => (await lostCards(frame)).some((card) => card.includes("光标在那一行读进来之前移走了") && card.includes("lost")), 3000), "moved away before the row came: a card with the words and why", JSON.stringify(await lostCards(frame)));
  await release(frame);
  await new Promise((resolve) => setTimeout(resolve, 800));
  t.check((await fs.readFile(file, "utf8")) === now && !(await frame.evaluate(() => document.querySelector(".dv-cell.editing .dv-editor")?.value === "lost")), "the row came after: nothing written, the words in no field");
  await keys(t, "Escape");
  await frame.evaluate(() => [...document.querySelectorAll(".dv-conflicts .ge-btn")].find((button) => button.textContent === "放弃")?.click());
  t.check(await waitFor(t, () => frame.evaluate(() => !document.querySelector(".dv-conflicts")), 2000), "放弃: the card gone");

  // #7: a row that never comes: the field given up after a few seconds, its words on a card; nothing written when it comes.
  frame = await reload(t, frame);
  if (!frame) return t.check(false, "the page loaded again");
  await startAtName();
  await hold(frame);
  await keys(t, "Control+ArrowDown");
  await waitFor(t, () => frame.evaluate(() => Boolean(document.querySelector('.dv-row.wait[data-place="1499"] .dv-cell[data-col="1"][data-cursor]'))), 4000);
  await t.page.keyboard.type("never");
  await keys(t, "Enter");
  t.check(await waitFor(t, async () => (await lostCards(frame)).some((card) => card.includes("那一行一直没读进来") && card.includes("never")), 9000), "never came in 6 s: given up, a card with the words", JSON.stringify(await lostCards(frame)));
  t.check(await frame.evaluate(() => {
    const cell = document.querySelector('.dv-row.wait[data-place="1499"] .dv-cell[data-col="1"]');
    return Boolean(cell?.querySelector(".dv-wait")) && !cell.querySelector(".dv-wait-mark");
  }), "its cell a gray bar again");
  await release(frame);
  await new Promise((resolve) => setTimeout(resolve, 800));
  t.check((await fs.readFile(file, "utf8")) === now && !(await fieldAt(frame)), "its row came after: nothing written, no field");

  // #15: the row numbers a digit wider (999 rows to 1,000, appended outside) while a field is open: it stays, where its cell went.
  const small = path.join(root, "small.csv");
  const smallText = `${["编号,名称", ...Array.from({ length: 999 }, (_, at) => `${at + 1},名${at + 1}`)].join("\n")}\n`;
  await write(small, smallText);
  frame = await open(t, helpers, { root, id: null }, "small.csv");
  if (!frame) return t.check(false, "opened small.csv");
  await pressIn(t, frame, '.dv-row[data-place="2"] .dv-cell[data-col="1"]', { dx: 12 });
  await waitFor(t, () => frame.evaluate(() => Boolean(document.querySelector(".dv-cell.editing .dv-editor"))), 3000);
  // Words of the cell's length (名3: 4 bytes): a file just appended to by another program takes no edit that changes its
  // length for a while (docs/folders.md "Writing a data file", `held`), which is not what this looks at.
  await keys(t, "Escape", "Enter", "Control+a");
  await t.page.keyboard.type("ab");
  const numBefore = await frame.evaluate(() => document.querySelector('.dv-row[data-place="2"] > .dv-cell[data-col="1"]').getBoundingClientRect().left);
  await fs.appendFile(small, "1000,名1000\n");
  t.check(await waitFor(t, () => frame.evaluate((left) => document.querySelector('.dv-row[data-place="2"] > .dv-cell[data-col="1"]')?.getBoundingClientRect().left > left + 5, numBefore), 6000), "1,000 rows: the row numbers wider, the cells moved over");
  const kept = await fieldAt(frame);
  const placed = await frame.evaluate(() => {
    const field = document.querySelector(".dv-cell.editing .dv-editor");
    return field ? Math.abs(field.getBoundingClientRect().left - field.closest(".dv-cell").getBoundingClientRect().left) <= 1 : false;
  });
  t.check(kept?.at === "2:1" && kept.value === "ab" && kept.focused && placed, "the field kept open, focused, on its cell", JSON.stringify(kept));
  await t.page.keyboard.type("cd");
  await keys(t, "Enter");
  t.check(await waitFor(t, async () => (await fs.readFile(small, "utf8")).includes("\n3,abcd\n"), 5000), "Enter: its words written whole", await frame.evaluate(() => document.querySelector(".dv-conflicts")?.textContent ?? ""));
  t.check(t.takeErrors().length === 0, "no page error");
}
