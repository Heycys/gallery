import fs from "node:fs/promises";
import path from "node:path";
import { book, inl, num, row, ws } from "../../fixtures/xlsx/book.mjs";
import { zipBuffer } from "../../fixtures/xlsx/zipwrite.mjs";
import { choose, docRow } from "./folder-data.mjs";
import { addByCommand } from "./folder-sidebar.mjs";

// The scroll of the table views (docs/folders.md "No bounce and the sideways scrollbar"; the user's 2026-12-17 feedback, items 30, 31
// and 35): a CSV's, a TSV's, a JSONL's (its records and its table) and an Excel workbook's sheet (src/editor/page/data-view/,
// src/editor/page/sheet-view/).
// gridOverscroll (30): no view bounces past its ends, either way: its scroller, its page's root and body say
//   overscroll-behavior none on both axes (a touchpad's rubber band is the browser's, which `contain` leaves on the scroller
//   itself), and the wheel pushed on past each end moves neither the view nor the page around it (the frame's own document, the
//   workbench's). A real touchpad's feel is checked by hand (docs/testing.md).
// gridRail (31): the sideways scrollbar the kit draws (src/shared/scrollbar/: a Gallery table's and a database's), the system's
//   hidden sideways while its vertical one stays; its track from the right of the columns that stay (the row numbers and the
//   frozen ones) to the view's right, along the view's bottom; its thumb as long as the share of those that scroll shown, dragged
//   and pressed beside; the same at 1.25, 1.5 and 2 device pixels a CSS pixel; a workbook's frozen pane alike. While it stands its
//   band of the view's bottom is its own (its check of 2026-12-17: it lay over the calculation row and a sheet's last row): what
//   is drawn stops over it (the calculation row, a table's last row and 新建一行 scrolled to the end, a sheet's last row), a
//   press just over it finds the cell there and one in it the rail; a table narrower than the view keeps no band.
// gridMiddleRows (35): a CSV of 360 rows opened again (its index built: the first window says the file is read whole) shows
//   rows 121 to 200 as they come into view, no press needed: they came with the page; one too large to come whole (past
//   WHOLE_BYTES) reads them as they come into view.
// GALLERY_GRID_SHOTS=<folder> takes the pictures at 1280×800 CSS pixels, 2 device pixels each, light and dark.

const SHOTS = process.env.GALLERY_GRID_SHOTS ?? "";
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const write = async (file, text) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, text);
};
const letters = (col) => (col < 26 ? String.fromCharCode(65 + col) : `A${String.fromCharCode(65 + col - 26)}`);

// 40 columns, 300 rows: wide past any window, long past a screen.
const WIDE_HEAD = Array.from({ length: 40 }, (_, at) => (at === 0 ? "编号" : at === 1 ? "名称" : `列${at + 1}`));
const wideRows = (sep) => `${[WIDE_HEAD.join(sep), ...Array.from({ length: 300 }, (_, r) => WIDE_HEAD.map((_, at) => (at === 0 ? r + 1 : at === 1 ? `名${r + 1}` : `值${r + 1}-${at + 1}`)).join(sep))].join("\n")}\n`;
const wideJsonl = () => `${Array.from({ length: 300 }, (_, r) => JSON.stringify(Object.fromEntries(WIDE_HEAD.slice(0, 24).map((key, at) => [key, at === 0 ? r + 1 : `值${r + 1}-${at + 1}`])))).join("\n")}\n`;
// An order list as the user's is (订单号, 日期, 客户, …, some notes of two lines): `count` rows.
const CUSTOMERS = ["张三", "李四", "王五", "赵六", "陈晨", "周婷", "吴昊", "郑爽", "孙悦", "刘洋"];
const CITIES = ["北京", "上海", "广州", "深圳", "杭州", "南京", "武汉", "成都", "西安"];
const GOODS = ["机械键盘", "无线鼠标", "显示器", "降噪耳机", "台灯", "移动硬盘", "人体工学椅", "显示器支架", "USB 集线器"];
const orders = (count, note = "") => `订单号,日期,客户,城市,商品,数量,单价,金额,备注\n${Array.from({ length: count }, (_, at) => {
  const qty = (at % 5) + 1;
  const price = ((at * 37) % 900) + 99.5;
  const words = at % 7 === 0 ? '"第一行备注\n第二行备注"' : at % 11 === 0 ? "加急" : note;
  return [2026100000000000 + at * 1013, `2026-${String((at % 12) + 1).padStart(2, "0")}-${String((at % 28) + 1).padStart(2, "0")}`, CUSTOMERS[at % 10], CITIES[at % 9], GOODS[at % 9], qty, price.toFixed(2), (qty * price).toFixed(2), words].join(",");
}).join("\n")}\n`;

async function makeTables(t, helpers) {
  const root = path.join(t.root, "tables");
  await write(path.join(root, "宽表.csv"), wideRows(","));
  await write(path.join(root, "宽表.tsv"), wideRows("\t"));
  await write(path.join(root, "日志.jsonl"), wideJsonl());
  await write(path.join(root, "订单.csv"), orders(360));
  // Past WHOLE_BYTES (512 KB): its first window the first 120 rows alone, the rest read as they come into view.
  await write(path.join(root, "大订单.csv"), orders(4000, "备注".repeat(60)));
  const pane = '<sheetViews><sheetView workbookViewId="0"><pane xSplit="1" ySplit="1" topLeftCell="B2" activePane="bottomRight" state="frozen"/></sheetView></sheetViews>';
  const cells = Array.from({ length: 200 }, (_, at) => row(at + 1, Array.from({ length: 30 }, (_, col) => {
    const ref = `${letters(col)}${at + 1}`;
    if (col === 0) return inl(ref, at === 0 ? "项目" : `第 ${at} 项`);
    return at === 0 ? inl(ref, `列 ${col}`) : num(ref, at * 100 + col);
  }))).join("");
  await fs.writeFile(path.join(root, "冻结.xlsx"), zipBuffer(book({ sheets: [{ name: "冻结", xml: ws(cells, { head: pane }) }, { name: "第二张", xml: ws(row(1, [inl("A1", "空")])) }] })));
  const folder = { root, id: null };
  await helpers.openHome(t);
  t.check((await addByCommand(t, helpers.workbenchPost, folder)).status === 200, "registered");
  await helpers.openHome(t);
  t.check(await helpers.waitFor(t, () => t.page.evaluate((selector) => Boolean(document.querySelector(selector)), docRow(folder, "宽表.csv")), 10000), "listed");
  return folder;
}

// The frame of file `name` of `folder`, pressed in the sidebar and shown (a table's rows, or a workbook's cells, drawn).
async function openFile(t, waitFor, folder, name) {
  await t.page.evaluate((selector) => document.querySelector(selector)?.click(), docRow(folder, name));
  let found = null;
  await waitFor(t, async () => {
    found = null;
    for (const frame of t.page.frames()) {
      if (frame.isDetached() || !frame.url().includes(`/~${folder.id}/generated/`)) continue;
      const element = await frame.frameElement().catch(() => null);
      if (!element || !(await element.evaluate((node) => !node.hasAttribute("data-pending") && node.getBoundingClientRect().width > 0).catch(() => false))) continue;
      const ready = await frame.evaluate((name) => document.title === name && document.documentElement.hasAttribute("data-doc-ready")
        && Boolean(document.querySelector(".dv-row:not(.wait), .dv-rec, .sv-cell span")), name).catch(() => false);
      if (ready) found = frame;
    }
    return Boolean(found);
  }, 15000);
  return found;
}
const scrollerOf = (frame) => frame.evaluate(() => (document.querySelector(".sv-scroll") ? ".sv-scroll" : ".dv-scroll"));
// The pointer over the middle of the view of `frame` (the workbench's page's coordinates), or at `dy` px over its bottom.
async function pointAt(t, frame, { dy = null } = {}) {
  const box = await (await frame.frameElement()).boundingBox();
  const view = await frame.evaluate(() => {
    const scroll = document.querySelector(".sv-scroll, .dv-scroll");
    const rect = scroll.getBoundingClientRect();
    return { left: rect.left, top: rect.top, width: scroll.clientWidth, height: scroll.clientHeight };
  });
  return { x: box.x + view.left + view.width / 2, y: box.y + view.top + (dy === null ? view.height / 2 : view.height - dy) };
}
// The workbench as it is now (its address: the file shown) in a browser that draws the system's scrollbars, as a reader's does
// on Windows (a headless one leaves them out: harness.mjs withScrollbars), `width` × `height` CSS pixels, `scale` device pixels
// each: `use(page, frame)` once the file `name` shows there (null: it did not).
async function withSystemBars(t, name, use, { width = 1280, height = 800, scale = 1 } = {}) {
  const url = t.page.url();
  return t.withScrollbars(async (page) => {
    await page.setViewport({ width, height, deviceScaleFactor: scale });
    await page.goto(url, { waitUntil: "load" });
    let frame = null;
    for (const until = Date.now() + 20000; !frame && Date.now() < until;) {
      for (const each of page.frames()) {
        if (each.isDetached() || !each.url().includes("/generated/")) continue;
        const ready = await each.evaluate((name) => document.title === name && document.documentElement.hasAttribute("data-doc-ready")
          && Boolean(document.querySelector(".dv-row:not(.wait), .dv-rec, .sv-cell span")), name).catch(() => false);
        if (ready) frame = each;
      }
      if (!frame) await pause(150);
    }
    return use(page, frame);
  });
}
// The system's own scrollbars of the view of file `name` (shown now), as a reader's Windows draws them: the room each takes, and
// how much of the one across shows (the element round the view cuts it off: shared/scrollbar/sideways.mjs), its colors.
const systemBars = (t, name) => withSystemBars(t, name, async (page, frame) => (frame ? frame.evaluate(() => {
  const scroll = document.querySelector(".sv-scroll, .dv-scroll");
  const clip = scroll.parentElement.getBoundingClientRect();
  const shown = scroll.getBoundingClientRect().top + scroll.clientTop + scroll.clientHeight;
  const probe = document.createElement("div");
  probe.style.scrollbarColor = "light-dark(#d3d1cb, rgb(255 255 255 / 20%)) transparent";
  document.body.append(probe);
  const pageColor = getComputedStyle(probe).scrollbarColor;
  probe.remove();
  return {
    pageColor,
    across: scroll.offsetHeight - scroll.clientHeight, down: scroll.offsetWidth - scroll.clientWidth, sideways: scroll.dataset.sideways ?? null,
    acrossShown: Math.max(0, Math.min(clip.bottom, shown + scroll.offsetHeight - scroll.clientHeight) - shown), color: getComputedStyle(scroll).scrollbarColor,
  };
}) : null));
// The window as a picture, light and dark, at 2 device pixels a CSS pixel (the user's screen: 2560×1600), in a browser that
// draws the system's scrollbars, file `name` shown: `prepare(page, frame)` first (its scroll, its view), the pointer then at
// what `point(page, frame)` says (a hover's state).
async function shot(t, name, picture, { prepare = null, point = null, width = 1280 } = {}) {
  if (!SHOTS) return;
  await fs.mkdir(SHOTS, { recursive: true });
  await withSystemBars(t, name, async (page, frame) => {
    if (!frame) return;
    await prepare?.(page, frame);
    await pause(400);
    for (const value of ["light", "dark"]) {
      await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value }]);
      const set = (value) => document.documentElement.setAttribute("data-theme", value);
      await page.evaluate(set, value);
      await frame.evaluate(set, value);
      await pause(250);
      const at = await point?.(page, frame);
      if (at) await page.mouse.move(at.x, at.y);
      await pause(350);
      await page.screenshot({ path: path.join(SHOTS, `${picture}-${value}.png`) });
    }
  }, { width, scale: 2 });
}
// Where the pointer goes in a picture: over the view, `dy` px above its bottom (the sideways scrollbar shown).
const overView = (dy = 60) => async (page, frame) => {
  const box = await (await frame.frameElement()).boundingBox();
  const view = await frame.evaluate(() => {
    const scroll = document.querySelector(".sv-scroll, .dv-scroll");
    const rect = scroll.getBoundingClientRect();
    return { left: rect.left, top: rect.top, width: scroll.clientWidth, height: scroll.clientHeight };
  });
  return { x: box.x + view.left + view.width / 2, y: box.y + view.top + view.height - dy };
};
// Scrolled to `left`, `top` (CSS pixels of the view's scroller).
const scrolledTo = (left, top = 0) => (page, frame) => frame.evaluate(({ left, top }) => {
  const scroll = document.querySelector(".sv-scroll, .dv-scroll");
  scroll.scrollLeft = left;
  scroll.scrollTop = top;
}, { left, top });

// What the scroller of `frame` and its page say of a bounce past an end.
const overscrollOf = (frame) => frame.evaluate(() => {
  const scroll = document.querySelector(".sv-scroll, .dv-scroll");
  const of = (node) => {
    const style = getComputedStyle(node);
    return `${style.overscrollBehaviorX}/${style.overscrollBehaviorY}`;
  };
  return { scroll: of(scroll), root: of(document.documentElement), body: of(document.body), tabs: document.querySelector(".sv-tabs") ? of(document.querySelector(".sv-tabs")) : "none/none", chips: of(document.querySelector(".dv-chips") ?? document.body) };
});
const placeOf = (frame) => frame.evaluate(() => {
  const scroll = document.querySelector(".sv-scroll, .dv-scroll");
  const page = document.scrollingElement;
  return { left: Math.round(scroll.scrollLeft), top: Math.round(scroll.scrollTop), pageLeft: page.scrollLeft, pageTop: page.scrollTop, maxLeft: scroll.scrollWidth - scroll.clientWidth, maxTop: scroll.scrollHeight - scroll.clientHeight };
});

// One view: at each of its four ends the wheel pushed on past it (four turns of a notch), nothing moved there.
async function pushedAtEnds(t, frame, label) {
  const style = await overscrollOf(frame);
  t.check(Object.values(style).every((said) => said === "none/none"), `${label}: overscroll-behavior none both ways on its scroller, the page's root and body (and the bar of chips or sheets)`, JSON.stringify(style));
  const point = await pointAt(t, frame);
  await t.page.mouse.move(point.x, point.y);
  const ends = [
    ["right", (scroll) => { scroll.scrollLeft = scroll.scrollWidth; }, { deltaX: 120 }],
    ["bottom", (scroll) => { scroll.scrollTop = scroll.scrollHeight; }, { deltaY: 120 }],
    ["left", (scroll) => { scroll.scrollLeft = 0; }, { deltaX: -120 }],
    ["top", (scroll) => { scroll.scrollTop = 0; }, { deltaY: -120 }],
  ];
  for (const [end, go, delta] of ends) {
    await frame.evaluate(`(${go})(document.querySelector(".sv-scroll, .dv-scroll"))`);
    await pause(250);
    const before = await placeOf(frame);
    for (let turn = 0; turn < 4; turn++) {
      await t.page.mouse.wheel(delta);
      await pause(40);
    }
    await pause(350);
    const after = await placeOf(frame);
    const outer = await t.page.evaluate(() => ({ left: document.scrollingElement.scrollLeft, top: document.scrollingElement.scrollTop }));
    t.check(after.left === before.left && after.top === before.top && after.pageLeft === 0 && after.pageTop === 0 && outer.left === 0 && outer.top === 0,
      `${label}: at its ${end} end the wheel pushed on moves nothing (the view, its page, the workbench)`, JSON.stringify({ before, after, outer }));
  }
}

export async function gridOverscroll(t, helpers) {
  const { waitFor } = helpers;
  const folder = await makeTables(t, helpers);
  for (const name of ["宽表.csv", "宽表.tsv"]) {
    const frame = await openFile(t, waitFor, folder, name);
    t.check(Boolean(frame), `${name} opened`);
    if (frame) await pushedAtEnds(t, frame, name);
  }
  const log = await openFile(t, waitFor, folder, "日志.jsonl");
  t.check(Boolean(log), "日志.jsonl opened (its records)");
  if (log) {
    await pushedAtEnds(t, log, "日志.jsonl, 记录");
    await t.page.evaluate(() => document.querySelector('.tb-data [data-tool="grid"]')?.click());
    const table = await waitFor(t, () => log.evaluate(() => Boolean(document.querySelector(".dv-head-row .dv-th"))), 6000);
    t.check(table, "日志.jsonl: its table (the top bar's 表格)");
    if (table) await pushedAtEnds(t, log, "日志.jsonl, 表格");
  }
  const sheet = await openFile(t, waitFor, folder, "冻结.xlsx");
  t.check(Boolean(sheet), "冻结.xlsx opened");
  if (sheet) {
    await pushedAtEnds(t, sheet, "冻结.xlsx");
    await sheet.evaluate(() => [...document.querySelectorAll(".sv-tab")].find((node) => node.textContent === "第二张")?.click());
    t.check(await waitFor(t, () => sheet.evaluate(() => document.querySelector(".sv-tab[aria-selected=true]")?.textContent === "第二张"), 4000), "冻结.xlsx: its second sheet");
    const style = await overscrollOf(sheet);
    t.check(Object.values(style).every((said) => said === "none/none"), "冻结.xlsx, its second sheet: none both ways too", JSON.stringify(style));
  }
}

// The rail of `frame`'s view as it is drawn: its box and its thumb's, the edge of what stays, the view's box, how far it scrolls.
const railOf = (frame) => frame.evaluate(() => {
  const scroll = document.querySelector(".sv-scroll, .dv-scroll");
  const bar = scroll.querySelector(".scroll-rail > .doc-scrollbar--x");
  const thumb = bar?.querySelector(".doc-scrollbar-thumb");
  const view = scroll.getBoundingClientRect();
  const sheet = Boolean(document.querySelector(".sv-scroll"));
  const stays = sheet ? document.querySelector(".sv-p-hs")?.getBoundingClientRect().left
    : Math.max(...[...document.querySelectorAll(".dv-head-row > .dv-num, .dv-head-row > .dv-th.dv-frozen")].map((node) => node.getBoundingClientRect().right));
  const box = bar?.getBoundingClientRect();
  const thumbBox = thumb?.getBoundingClientRect();
  return {
    rail: Boolean(bar), shown: bar ? getComputedStyle(bar).opacity : null,
    left: box?.left, right: box?.right, bottom: box?.bottom, stays, viewRight: view.left + scroll.clientWidth, viewBottom: view.top + scroll.clientHeight,
    thumb: thumbBox ? { left: thumbBox.left, width: thumbBox.width, top: thumbBox.top, height: thumbBox.height } : null,
    scrollLeft: scroll.scrollLeft, scrollWidth: scroll.scrollWidth, clientWidth: scroll.clientWidth,
  };
});
const near = (a, b, by = 1) => typeof a === "number" && typeof b === "number" && Math.abs(a - b) <= by;

// The band of the view's bottom the rail of `frame` stands in, scrolled to the view's end, the pointer over the view: the rail's
// top and the view's bottom, what is drawn lowest above it (a table's stage, its calculation row, its last row and 新建一行; a
// sheet's pane of the cells that scroll and its last row), and what is under a press 6 px over the rail and 4 px over the view's
// bottom (over the columns that scroll).
async function bandOf(t, frame) {
  await frame.evaluate(() => { const scroll = document.querySelector(".sv-scroll, .dv-scroll"); scroll.scrollTop = scroll.scrollHeight; });
  await pause(400);
  const point = await pointAt(t, frame);
  await t.page.mouse.move(point.x, point.y);
  await pause(250);
  return frame.evaluate(() => {
    const scroll = document.querySelector(".sv-scroll, .dv-scroll");
    const view = scroll.getBoundingClientRect();
    const bottom = view.top + scroll.clientHeight;
    const bar = scroll.querySelector(".scroll-rail:not([hidden]) > .doc-scrollbar--x");
    const railTop = bar ? bar.getBoundingClientRect().top : null;
    const x = view.left + scroll.clientWidth * 0.6;
    const at = (y) => {
      const node = document.elementFromPoint(x, y);
      return node?.closest(".doc-scrollbar") ? "rail" : node?.closest(".dv-calc-cell") ? "calc" : node?.closest(".sv-cell, .dv-cell, .dv-new") ? "cell" : node?.className ?? null;
    };
    const lowest = (selector) => Math.max(-Infinity, ...[...document.querySelectorAll(selector)].map((node) => node.getBoundingClientRect().bottom));
    const sheet = Boolean(document.querySelector(".sv-scroll"));
    const cells = sheet ? [...document.querySelectorAll(".sv-p-ss .sv-cell")] : [];
    const lastRow = sheet ? Math.max(...cells.map((node) => Number(node.dataset.at.split(":")[0]))) : Math.max(...[...document.querySelectorAll(".dv-row")].map((node) => Number(node.dataset.place)));
    return {
      railTop, bottom,
      stage: (sheet ? document.querySelector(".sv-p-ss") : document.querySelector(".dv-stage")).getBoundingClientRect().bottom,
      calc: document.querySelector(".dv-calc-row")?.getBoundingClientRect().bottom ?? null,
      calcTop: document.querySelector(".dv-calc-row")?.getBoundingClientRect().top ?? null,
      rows: sheet ? Math.max(...cells.filter((node) => Number(node.dataset.at.split(":")[0]) === lastRow).map((node) => node.getBoundingClientRect().bottom)) : lowest(".dv-row, .dv-new"),
      lastRow,
      over: at((railTop ?? bottom) - 6), under: at(bottom - 4),
    };
  });
}
async function bandChecked(t, frame, label, { calc = false, lastRow }) {
  const band = await bandOf(t, frame);
  t.check(near(band.railTop, band.bottom - 12, 0.5) && near(band.stage, band.railTop, 0.5), `${label}: the rail's band its own, what is drawn stopping over it`, JSON.stringify(band));
  if (calc) t.check(near(band.calc, band.railTop, 0.5) && band.rows <= band.calcTop + 0.5, `${label}: the calculation row over the rail, the last row and 新建一行 scrolled up over it`, JSON.stringify(band));
  else t.check(band.rows <= band.railTop + 0.5 && band.rows >= band.railTop - 40, `${label}: scrolled to the end, the last row over the rail`, JSON.stringify(band));
  t.check(band.lastRow === lastRow, `${label}: the last row drawn at the end`, JSON.stringify({ lastRow: band.lastRow, wanted: lastRow }));
  t.check(band.over === (calc ? "calc" : "cell") && band.under === "rail", `${label}: a press just over the rail finds ${calc ? "the calculation row" : "the cell there"}, one in its band the rail`, JSON.stringify({ over: band.over, under: band.under }));
  await frame.evaluate(() => { document.querySelector(".sv-scroll, .dv-scroll").scrollTop = 0; });
  await pause(200);
}

// The rail of one view checked: in place, its thumb's length, dragged, pressed beside; at three device scales.
async function railChecked(t, frame, label, name) {
  const point = await pointAt(t, frame);
  await t.page.mouse.move(point.x, point.y);
  await pause(300);
  let rail = await railOf(frame);
  t.check(rail.rail && rail.shown === "1", `${label}: the kit's sideways scrollbar, shown under the pointer`, JSON.stringify(rail));
  const bars = await systemBars(t, name);
  t.check(bars?.sideways === "under" && bars.acrossShown === 0 && bars.down > 0 && bars.color === bars.pageColor, `${label}: the system's sideways scrollbar out of sight under its clip, its vertical one kept, the Gallery document's (a browser that draws them)`, JSON.stringify(bars));
  t.check(near(rail.left, rail.stays) && near(rail.right, rail.viewRight) && near(rail.bottom, rail.viewBottom), `${label}: its track from the right of what stays to the view's right, along its bottom`, JSON.stringify(rail));
  const track = rail.right - rail.left;
  const wanted = Math.max(28, (track * track) / (rail.scrollWidth - (rail.left - (rail.viewRight - rail.clientWidth))));
  t.check(rail.thumb && near(rail.thumb.width, wanted, 2), `${label}: its thumb as long as the share shown of the columns that scroll`, JSON.stringify({ thumb: rail.thumb, wanted }));
  for (const scale of [1.25, 1.5, 2]) {
    await t.page.setViewport({ width: 1280, height: 900, deviceScaleFactor: scale });
    await pause(400);
    await t.page.mouse.move(point.x, point.y);
    await pause(200);
    const scaled = await railOf(frame);
    t.check(near(scaled.left, scaled.stays, 0.75) && near(scaled.right, scaled.viewRight, 0.75) && near(scaled.bottom, scaled.viewBottom, 0.75), `${label}: in place at ${scale} device pixels a pixel`, JSON.stringify({ left: scaled.left, stays: scaled.stays, right: scaled.right, viewRight: scaled.viewRight, bottom: scaled.bottom, viewBottom: scaled.viewBottom }));
  }
  await t.page.setViewport({ width: 1280, height: 900 });
  await pause(400);
  rail = await railOf(frame);
  if (!rail.thumb) return;
  // Its thumb dragged 100 px: the view across by 100 px of the thumb's travel.
  const box = await (await frame.frameElement()).boundingBox();
  const grab = { x: box.x + rail.thumb.left + rail.thumb.width / 2, y: box.y + rail.thumb.top + rail.thumb.height / 2 };
  await t.page.mouse.move(grab.x, grab.y);
  await t.page.mouse.down();
  await t.page.mouse.move(grab.x + 50, grab.y, { steps: 4 });
  await t.page.mouse.move(grab.x + 100, grab.y, { steps: 4 });
  await pause(100);
  const dragging = await frame.evaluate(() => document.querySelector(".scroll-rail > .doc-scrollbar")?.hasAttribute("data-drag"));
  await t.page.mouse.up();
  await pause(200);
  const dragged = await railOf(frame);
  const perPixel = (rail.scrollWidth - rail.clientWidth) / (track - rail.thumb.width);
  t.check(dragging && near(dragged.scrollLeft - rail.scrollLeft, 100 * perPixel, Math.max(3, perPixel * 2)), `${label}: its thumb dragged 100 px, the view across by as much of its travel`, JSON.stringify({ before: rail.scrollLeft, after: dragged.scrollLeft, perPixel }));
  // A press on its track right of the thumb: the thumb there, the view further across.
  const beside = { x: box.x + rail.right - 30, y: grab.y };
  await t.page.mouse.click(beside.x, beside.y);
  await pause(250);
  const pressed = await railOf(frame);
  t.check(pressed.scrollLeft > dragged.scrollLeft + 50 && near(pressed.thumb.left + pressed.thumb.width / 2, rail.right - 30, 4) || pressed.scrollLeft >= pressed.scrollWidth - pressed.clientWidth - 1, `${label}: a press on its track beside the thumb moves the thumb there`, JSON.stringify({ before: dragged.scrollLeft, after: pressed.scrollLeft, thumb: pressed.thumb }));
  await frame.evaluate(() => { document.querySelector(".sv-scroll, .dv-scroll").scrollLeft = 0; });
  await pause(200);
}

export async function gridRail(t, helpers) {
  const { waitFor } = helpers;
  const folder = await makeTables(t, helpers);
  const frame = await openFile(t, waitFor, folder, "宽表.csv");
  t.check(Boolean(frame), "宽表.csv opened");
  if (!frame) return;
  // 固定到这一列 on 名称: 编号 and 名称 stand still.
  await frame.evaluate(() => document.querySelector('.dv-th[data-col="1"]').click());
  await waitFor(t, () => frame.evaluate(() => document.querySelectorAll(".ge-pop-row, .popover .menu-item").length > 0), 4000);
  await choose(frame, "固定到这一列");
  t.check(await waitFor(t, () => frame.evaluate(() => [...document.querySelectorAll(".dv-head-row > .dv-th.dv-frozen")].length === 2), 4000), "编号 and 名称 frozen");
  await pause(300);
  await railChecked(t, frame, "宽表.csv, two columns frozen", "宽表.csv");
  t.check(await frame.evaluate(() => Boolean(document.querySelector(".dv-calc-row"))), "宽表.csv: its calculation row (shown unless 显示计算行 is off)");
  await bandChecked(t, frame, "宽表.csv", { calc: true, lastRow: 299 });
  await shot(t, "宽表.csv", "csv-calc-over-rail", { prepare: scrolledTo(900, 100000), point: overView(17) });
  await shot(t, "宽表.csv", "csv-frozen-rail-hover", { prepare: scrolledTo(900), point: overView() });
  await shot(t, "宽表.csv", "csv-frozen-rail-narrow-820", { prepare: scrolledTo(300), point: overView(), width: 820 });
  // A cell framed, the pointer on the thumb (its darker gray).
  await shot(t, "宽表.csv", "csv-thumb-hover-cell-selected", {
    prepare: async (page, frame) => {
      await scrolledTo(900)(page, frame);
      await pause(300);
      const box = await (await frame.frameElement()).boundingBox();
      const cell = await frame.evaluate(() => {
        const rect = document.querySelector('.dv-row[data-place="3"] > .dv-cell[data-col="12"]')?.getBoundingClientRect();
        return rect ? { x: rect.left + 20, y: rect.top + rect.height / 2 } : null;
      });
      if (cell) await page.mouse.click(box.x + cell.x, box.y + cell.y);
    },
    point: async (page, frame) => {
      await page.mouse.move(...Object.values(await overView()(page, frame)));
      await pause(300);
      const box = await (await frame.frameElement()).boundingBox();
      const thumb = await frame.evaluate(() => {
        const rect = document.querySelector(".scroll-rail .doc-scrollbar-thumb")?.getBoundingClientRect();
        return rect ? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 } : null;
      });
      return thumb ? { x: box.x + thumb.x, y: box.y + thumb.y } : overView()(page, frame);
    },
  });

  const tsv = await openFile(t, waitFor, folder, "宽表.tsv");
  t.check(Boolean(tsv), "宽表.tsv opened");
  if (tsv) {
    await railChecked(t, tsv, "宽表.tsv, none frozen", "宽表.tsv");
    // 显示计算行 off (表格设置): the last row and 新建一行 over the rail.
    await t.page.evaluate(() => document.querySelector('.tb-data [data-tool="settings"]').click());
    await waitFor(t, () => tsv.evaluate(() => Boolean(document.querySelector('.dv-settings[data-page="main"]'))), 3000);
    await choose(tsv, "显示计算行");
    t.check(await waitFor(t, () => tsv.evaluate(() => !document.querySelector(".dv-calc-row")), 3000), "宽表.tsv: 显示计算行 off");
    await tsv.evaluate(() => (document.activeElement ?? document).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
    await waitFor(t, () => tsv.evaluate(() => !document.querySelector(".dv-settings")), 3000);
    await pause(200);
    await bandChecked(t, tsv, "宽表.tsv, no calculation row", { lastRow: 299 });
  }

  const log = await openFile(t, waitFor, folder, "日志.jsonl");
  if (log) {
    await t.page.evaluate(() => document.querySelector('.tb-data [data-tool="grid"]')?.click());
    const table = await waitFor(t, () => log.evaluate(() => Boolean(document.querySelector(".dv-head-row .dv-th"))), 6000);
    t.check(table, "日志.jsonl: its table");
    if (table) {
      await railChecked(t, log, "日志.jsonl, 表格", "日志.jsonl");
      await shot(t, "日志.jsonl", "jsonl-table-rail-hover", {
        prepare: async (page, frame) => {
          await page.evaluate(() => document.querySelector('.tb-data [data-tool="grid"]')?.click());
          for (let tries = 0; tries < 40 && !(await frame.evaluate(() => Boolean(document.querySelector(".dv-head-row .dv-th")))); tries++) await pause(150);
          await pause(300);
          await scrolledTo(600)(page, frame);
        },
        point: overView(),
      });
      // Its records: no sideways scroll, no rail shown.
      await t.page.evaluate(() => document.querySelector('.tb-data [data-tool="records"]')?.click());
      await waitFor(t, () => log.evaluate(() => Boolean(document.querySelector(".dv-rec"))), 6000);
      await pause(300);
      const records = await railOf(log);
      t.check(!records.rail || records.scrollWidth <= records.clientWidth, "日志.jsonl, 记录: nothing to scroll across, no rail", JSON.stringify(records));
    }
  }

  const sheet = await openFile(t, waitFor, folder, "冻结.xlsx");
  t.check(Boolean(sheet), "冻结.xlsx opened");
  if (sheet) {
    await railChecked(t, sheet, "冻结.xlsx, column A frozen", "冻结.xlsx");
    await bandChecked(t, sheet, "冻结.xlsx", { lastRow: 199 });
    await shot(t, "冻结.xlsx", "xlsx-frozen-rail-hover", { prepare: scrolledTo(700), point: overView() });
    await shot(t, "冻结.xlsx", "xlsx-last-row-over-rail", { prepare: scrolledTo(700, 100000), point: overView(17) });
  }
  // A table narrower than the view: no rail, nothing to scroll.
  await write(path.join(folder.root, "窄表.csv"), "甲,乙\n1,2\n3,4\n");
  await helpers.openHome(t);
  await waitFor(t, () => t.page.evaluate((selector) => Boolean(document.querySelector(selector)), docRow(folder, "窄表.csv")), 8000);
  const small = await openFile(t, waitFor, folder, "窄表.csv");
  if (small) {
    const point = await pointAt(t, small);
    await t.page.mouse.move(point.x, point.y);
    await pause(300);
    const narrow = await railOf(small);
    t.check(narrow.scrollWidth <= narrow.clientWidth && (!narrow.rail || narrow.shown === "0" || narrow.left === undefined || !narrow.thumb?.width), "窄表.csv: nothing to scroll across, no rail shown", JSON.stringify(narrow));
    const kept = await small.evaluate(() => { const scroll = document.querySelector(".dv-scroll"); return { stage: document.querySelector(".dv-stage").getBoundingClientRect().bottom, bottom: scroll.getBoundingClientRect().top + scroll.clientHeight }; });
    t.check(near(kept.stage, kept.bottom, 0.5), "窄表.csv: no rail, no band kept (its stage down to the view's bottom)", JSON.stringify(kept));
    await shot(t, "窄表.csv", "csv-small-table-no-rail", { point: overView() });
  }
}

// The rows drawn in view of `frame` that are rows of the file (not a gray bar waiting for its row), by their numbers.
const drawnRows = (frame) => frame.evaluate(() => [...document.querySelectorAll(".dv-row")]
  .map((node) => ({ n: Number(node.querySelector(".dv-num")?.textContent), wait: node.classList.contains("wait"), words: [...node.querySelectorAll(".dv-cell")].map((cell) => cell.textContent).join("") }))
  .filter((each) => Number.isFinite(each.n) && each.n > 0));

// `name` opened, then opened again once the server has read it whole: rows 121 to 200 seen by scrolling, never pressed.
async function middleRows(t, helpers, folder, name, { whole }) {
  const { waitFor } = helpers;
  let frame = await openFile(t, waitFor, folder, name);
  t.check(Boolean(frame), `${name} opened`);
  if (!frame) return null;
  // Its index built (the server's count whole), then the page loaded again: its first window says so.
  await waitFor(t, () => frame.evaluate(async () => {
    const config = JSON.parse(document.getElementById("gallery-data").textContent);
    const answer = await fetch(`${config.base}/__gallery/folder/rows?${new URLSearchParams({ doc: config.slug, from: "0", count: "1" })}`, { cache: "no-store" }).then((response) => response.json());
    return answer.done === true;
  }), 10000);
  await helpers.openHome(t);
  frame = await openFile(t, waitFor, folder, name);
  t.check(Boolean(frame), `${name} opened again, read whole by the server`);
  if (!frame) return null;
  const first = await frame.evaluate(() => {
    const config = JSON.parse(document.getElementById("gallery-data").textContent);
    return { rows: config.first.rows.length, total: config.first.total, done: config.first.done };
  });
  t.check(first.done && (whole ? first.rows === first.total : first.rows < first.total), whole ? `${name}: its rows all in the page as served` : `${name}: its first rows alone in the page as served`, JSON.stringify(first));
  // Scrolled to row 121 by the scroller (no press anywhere on the table): rows 121 to 200 drawn with their words.
  for (const top of [121, 160, 181]) {
    await frame.evaluate((top) => { document.querySelector(".dv-scroll").scrollTop = (top - 1) * 34; }, top);
    const came = await waitFor(t, async () => {
      const rows = (await drawnRows(frame)).filter((each) => each.n >= top && each.n <= Math.min(200, top + 15));
      return rows.length >= 10 && rows.every((each) => !each.wait && each.words.length > 0);
    }, 4000);
    const rows = (await drawnRows(frame)).filter((each) => each.n >= top && each.n <= Math.min(200, top + 15));
    t.check(came, `${name}: scrolled to row ${top}, the rows from it drawn with their words, nothing pressed`, JSON.stringify(rows.map((each) => [each.n, each.wait, each.words.slice(0, 12)])));
  }
  return frame;
}

export async function gridMiddleRows(t, helpers) {
  const folder = await makeTables(t, helpers);
  const frame = await middleRows(t, helpers, folder, "订单.csv", { whole: true });
  if (frame) {
    await shot(t, "订单.csv", "csv-360-rows-at-121", { prepare: scrolledTo(0, 120 * 34), point: overView(300) });
  }
  await middleRows(t, helpers, folder, "大订单.csv", { whole: false });
}

// The thumb down the right of `frame`'s view (a data file's table, a workbook's sheet: the system's scrollbar of the page's look,
// src/shared/scrollbar/style.mjs railOverStyle) in `page`, measured on its picture, in CSS pixels: how long its ink runs between
// the bar's buttons (the view at its top), where it stands across the bar at its middle, its color there.
async function thumbOf(page, frame, scale) {
  const box = await (await frame.frameElement()).boundingBox();
  const bar = await frame.evaluate(() => {
    const scroll = document.querySelector(".sv-scroll, .dv-scroll");
    scroll.scrollTop = 0;
    const rect = scroll.getBoundingClientRect();
    const width = scroll.offsetWidth - scroll.clientWidth - 2 * scroll.clientLeft;
    return { x: rect.right - scroll.clientLeft - width, y: rect.top + scroll.clientTop, width, height: scroll.clientHeight, scrollHeight: scroll.scrollHeight };
  });
  await pause(300);
  if (bar.width < 6) return { bar };
  // The whole window's picture, its bar cut out of it on a canvas (a clipped picture of a window that draws the system's
  // scrollbars comes back blank).
  const data = await page.screenshot({ encoding: "base64" });
  const clip = { x: box.x + bar.x, y: box.y + bar.y, width: bar.width, height: bar.height };
  const ink = await page.evaluate(async (data, clip, scale) => {
    const image = new Image();
    image.src = `data:image/png;base64,${data}`;
    await image.decode();
    const width = Math.round(clip.width * scale), height = Math.round(clip.height * scale);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const pen = canvas.getContext("2d");
    pen.drawImage(image, Math.round(clip.x * scale), Math.round(clip.y * scale), width, height, 0, 0, width, height);
    // The system's bar has a button at either end as long as the bar is wide: the thumb is looked for between them.
    const ends = Math.round(clip.width * scale);
    const column = pen.getImageData(Math.floor(width / 2), 0, 1, height).data;
    // The bar's own color: the one most of its column has (the thumb is the least part of it).
    const counts = new Map();
    for (let y = 0; y < height; y++) {
      const key = `${column[y * 4]},${column[y * 4 + 1]},${column[y * 4 + 2]}`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    const ground = [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0].split(",").map(Number);
    const differs = (px, at) => Math.abs(px[at] - ground[0]) + Math.abs(px[at + 1] - ground[1]) + Math.abs(px[at + 2] - ground[2]) > 24;
    let first = -1, last = -1;
    for (let y = ends; y < height - ends; y++) if (differs(column, y * 4)) { if (first < 0) first = y; last = y; }
    if (first < 0) return { width, height, first, last, ground };
    const middle = Math.floor((first + last) / 2) * 4;
    const color = [column[middle], column[middle + 1], column[middle + 2]];
    const row = pen.getImageData(0, Math.floor((first + last) / 2), width, 1).data;
    // Follow the thumb's ink out from its centre. At 150% rounding may put a separate pixel of the frame in the crop.
    let left = Math.floor(width / 2), right = left;
    while (left > 0 && differs(row, (left - 1) * 4)) left--;
    while (right + 1 < width && differs(row, (right + 1) * 4)) right++;
    return { width, height, first, last, left, right, ground, color };
  }, data, clip, scale);
  const css = (device) => Number((device / scale).toFixed(2));
  return { bar, scale, color: ink.color ?? null, top: ink.first < 0 ? null : css(ink.first), length: ink.first < 0 ? 0 : css(ink.last - ink.first + 1), left: ink.left < 0 ? null : css(ink.left), right: ink.left < 0 ? null : css(Math.round(bar.width * scale) - 1 - ink.right), across: ink.left < 0 ? 0 : css(ink.right - ink.left + 1) };
}

// gridThumbLeast (db-fullpage-bar's check, 2026-12-17: CSV/xlsx 竖向滚动条的滑块没有最小长度; since the user's 2026-12-18 item 87 the
// bar the Gallery document's, the system's own of the page's look): the bar down the right of a data file's table and a
// workbook's sheet as wide as a page's at 1, 1.25, 1.5 and 2 device pixels a CSS pixel, the thumb of a file long past any
// window the system's least (the Gallery document's, not the 28px of the bars Gallery draws), the page's gray 3px in from the
// bar's right; a shorter file's as long as its share of the rows shown, as before.
export async function gridThumbLeast(t, helpers) {
  const { waitFor } = helpers;
  const root = path.join(t.root, "long");
  await write(path.join(root, "长表.csv"), `编号,名称,数量\n${Array.from({ length: 20000 }, (_, at) => `${at + 1},名${at + 1},${(at * 7) % 100}`).join("\n")}\n`);
  await write(path.join(root, "短表.csv"), `编号,名称,数量\n${Array.from({ length: 60 }, (_, at) => `${at + 1},名${at + 1},${at}`).join("\n")}\n`);
  const cells = Array.from({ length: 4000 }, (_, at) => row(at + 1, [inl(`A${at + 1}`, at === 0 ? "项目" : `第 ${at} 项`), at === 0 ? inl(`B${at + 1}`, "数量") : num(`B${at + 1}`, at)])).join("");
  await fs.writeFile(path.join(root, "长表.xlsx"), zipBuffer(book({ sheets: [{ name: "长表", xml: ws(cells) }] })));
  const folder = { root, id: null };
  await helpers.openHome(t);
  t.check((await addByCommand(t, helpers.workbenchPost, folder)).status === 200, "registered");
  await helpers.openHome(t);
  t.check(await waitFor(t, () => t.page.evaluate((selector) => Boolean(document.querySelector(selector)), docRow(folder, "长表.csv")), 10000), "listed");
  const seen = {};
  // The width of the system's bar down a page at each scale (an element of the page's look in the same frame).
  const pageBars = {};
  for (const name of ["长表.csv", "长表.xlsx", "短表.csv"]) {
    const frame = await openFile(t, waitFor, folder, name);
    t.check(Boolean(frame), `${name} opened`);
    if (!frame) continue;
    for (const scale of [1, 1.25, 1.5, 2]) {
      seen[`${name}@${scale}`] = await withSystemBars(t, name, async (page, shown) => {
        if (!shown) return null;
        pageBars[scale] ??= await shown.evaluate(() => {
          const probe = Object.assign(document.createElement("div"), { style: "position: fixed; left: 0; top: 0; width: 100px; height: 100px; overflow: scroll; scrollbar-color: light-dark(#d3d1cb, rgb(255 255 255 / 20%)) transparent; visibility: hidden" });
          document.body.append(probe);
          const width = probe.offsetWidth - probe.clientWidth;
          const dark = getComputedStyle(probe).scrollbarColor.startsWith("rgba(255, 255, 255, 0.2)");
          probe.remove();
          return { width, thumb: dark ? [70, 70, 70] : [211, 209, 203] };
        });
        return thumbOf(page, shown, scale);
      }, { scale });
    }
    if (SHOTS) await shot(t, name, `thumb-least-${{ "长表.csv": "long-csv", "长表.xlsx": "long-xlsx", "短表.csv": "short-csv" }[name]}`, { prepare: scrolledTo(0, 0), point: overView() });
  }
  for (const [label, look] of Object.entries(seen)) {
    if (!look) continue;
    const long = label.startsWith("长表");
    const scale = Number(label.split("@")[1]);
    // The track: the bar's length less a button at either end, each as long as the bar is wide (the system's).
    const share = ((look.bar.height - 2 * look.bar.width) * look.bar.height) / look.bar.scrollHeight;
    const page = pageBars[scale];
    t.check(Boolean(page) && look.bar.width === page.width, `${label}: the bar down the right as wide as the Gallery document's (${page?.width}px at that scale)`, JSON.stringify({ look, page }));
    t.check(long ? look.length >= 14 && look.length <= 24 : Math.abs(look.length - share) <= 3, long ? `${label}: its thumb the system's least, as the Gallery document's` : `${label}: its thumb as long as its share of the rows shown`, JSON.stringify({ look, share }));
    t.check(look.color && look.color.every((value, at) => Math.abs(value - page.thumb[at]) <= 8) && look.right !== null && Math.abs(look.right - 3) <= 1 && look.across >= 6 && look.across <= 10.5, `${label}: its thumb the page's gray, 3px in from the bar's right`, JSON.stringify(look));
  }
}
