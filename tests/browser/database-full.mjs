// Browser scenarios of a database over the whole page (整页打开: render/kit/database/full.js) and of a link to a record of one
// (<block id>/<record id>: src/shared/record-place.mjs), spread into scenarios.mjs (定稿 D1 and D2 of
// the database backlog): the button, the window covered and the page still under it, a long table
// scrolled to its end with its header at the top, a cell changed and undone there, Esc from the inside out and the page back
// where it was; the same read only in an export; 复制链接 of a record (its row named in the click, one step of undo), the
// address opening the document and the record's details in the workbench, one the view does not show, one that is gone, a
// link to it from another document; and the export following such a link.
import fs from "node:fs/promises";
import path from "node:path";
import { TASKS } from "./database.mjs";

// GALLERY_TEST_SHOTS=<folder> keeps the pictures the scenarios take (none taken without it).
const SHOTS = process.env.GALLERY_TEST_SHOTS || null;

const pageOf = (title, body) => (text) => text.replace(/<script>[\s\S]*?<\/script>/g, "<script></script>").replace(/<main([^>]*)>[\s\S]*<\/main>/, `<main$1>
    <header class="doc-header"><h1 class="doc-title">${title}</h1></header>
    ${body}
  </main>`);

// Paragraphs enough to scroll the page past a window.
const PROSE = (word, count) => Array.from({ length: count }, (_, at) => `<p>${word}第 ${at + 1} 段：这一段在多维表格的${word === "前文" ? "前面" : "后面"}，让页面能滚动。</p>`).join("\n    ");

// A database of `count` records (its block id `id`): a title, a status and a number each.
const LONG = (count, id = "longtabl") => `<div class="doc-database" data-block-id="${id}">
      <script type="application/json">
      {
        "columns": [
          { "id": "title", "name": "任务", "type": "title", "width": 220 },
          { "id": "status", "name": "状态", "type": "select", "options": [{ "name": "进行中", "color": "blue" }, { "name": "已完成", "color": "green", "done": true }] },
          { "id": "est", "name": "估时", "type": "number" }
        ],
        "views": [{ "id": "v1", "name": "全部任务", "layout": "table" }, { "id": "v2", "name": "推进看板", "layout": "board", "boardBy": "status" }]
      }
      </script>
      <table>
        <thead><tr><th data-column="title">任务</th><th data-column="status">状态</th><th data-column="est">估时</th></tr></thead>
        <tbody>
${Array.from({ length: count }, (_, at) => `          <tr><td>任务 ${at + 1}</td><td>${at % 3 === 0 ? "已完成" : "进行中"}</td><td>${at + 1}</td></tr>`).join("\n")}
        </tbody>
      </table>
    </div>`;

// A database wide past any window and long past a screen (`count` records, 16 columns), its calculation row shown.
const WIDE_LONG = (count) => {
  const extra = Array.from({ length: 15 }, (_, at) => ({ id: `c${at + 1}`, name: `字段 ${at + 1}`, type: at % 2 ? "text" : "number", width: 160 }));
  const columns = [{ id: "title", name: "任务", type: "title", width: 220 }, ...extra];
  const schema = { columns, views: [{ id: "v1", name: "全部任务", layout: "table", showCalc: true, calc: { title: "count", c1: "sum" } }] };
  const head = columns.map((column) => `<th data-column="${column.id}">${column.name}</th>`).join("");
  const rows = Array.from({ length: count }, (_, r) => `          <tr>${columns.map((column, c) => `<td>${c === 0 ? `任务 ${r + 1}` : column.type === "number" ? r + c : `值 ${r + 1}-${c}`}</td>`).join("")}</tr>`).join("\n");
  return `<div class="doc-database" data-block-id="widelong">
      <script type="application/json">
      ${JSON.stringify(schema)}
      </script>
      <table>
        <thead><tr>${head}</tr></thead>
        <tbody>
${rows}
        </tbody>
      </table>
    </div>`;
};

// What the scrollbars of a database over the whole page take, as a reader's Windows draws them (`target`: the page, or the
// workbench's frame): the system's under its table and down its right (the room each takes, how much of the one across shows
// over the clip round the table, the width of a page's bar there, an element of the page's look), the kit's rail, where the last
// row and the calculation row stand against what shows of the table and the window's bottom, and what a press finds just
// over the rail's top and in it (the pointer over the table: the rail takes a press only then).
const fullBars = (target) => target.evaluate(() => {
  const app = document.querySelector(".doc-database-app");
  const wrap = app.querySelector(".tbl-wrap");
  const box = wrap.getBoundingClientRect();
  const calc = wrap.querySelector(".calc-row")?.getBoundingClientRect();
  const rows = [...wrap.querySelectorAll("[data-rowid]")].map((row) => row.getBoundingClientRect()).filter((rect) => rect.height > 0);
  const rail = app.querySelector(".tbl-frame .scroll-rail");
  const railBox = rail?.isConnected && rail.getClientRects().length > 0 ? rail.getBoundingClientRect() : null;
  const at = (value) => (value == null ? null : Math.round(value * 100) / 100);
  const hit = (y) => {
    const node = document.elementFromPoint(box.left + 300, y);
    return node?.closest(".calc-row") ? "calc" : node?.closest(".scroll-rail") ? "rail" : node?.closest("[data-rowid]") ? "row" : null;
  };
  const clip = wrap.parentElement.getBoundingClientRect();
  const shown = box.top + wrap.clientTop + wrap.clientHeight;
  const probe = Object.assign(document.createElement("div"), { style: "position: fixed; left: 0; top: 0; width: 100px; height: 100px; overflow: scroll; scrollbar-color: light-dark(#d3d1cb, rgb(255 255 255 / 20%)) transparent; visibility: hidden" });
  document.body.append(probe);
  const pageBar = probe.offsetWidth - probe.clientWidth;
  const pageColor = getComputedStyle(probe).scrollbarColor;
  probe.remove();
  return {
    across: wrap.offsetHeight - wrap.clientHeight - wrap.clientTop * 2,
    acrossShown: Math.max(0, Math.min(clip.bottom, shown + wrap.offsetHeight - wrap.clientHeight) - shown),
    sideways: wrap.dataset.sideways ?? null,
    color: getComputedStyle(wrap).scrollbarColor,
    pageColor,
    pageBar,
    down: wrap.offsetWidth - wrap.clientWidth - wrap.clientLeft * 2,
    window: innerHeight,
    shows: at(box.top + wrap.clientTop + wrap.clientHeight),
    calcTop: at(calc?.top),
    calcBottom: at(calc?.bottom),
    last: rows.length ? at(Math.max(...rows.map((rect) => rect.bottom))) : null,
    rail: railBox ? { top: at(railBox.top), bottom: at(railBox.bottom) } : null,
    end: Math.abs(wrap.scrollTop - (wrap.scrollHeight - wrap.clientHeight)) <= 1,
    justOver: railBox ? hit(railBox.top - 6) : null,
    inRail: railBox ? hit(railBox.top + 6) : null,
  };
});
// The report frame of the workbench in `page` showing the document, its database drawn and ready to take edits.
async function reportFrameIn(t, page) {
  for (const until = Date.now() + 20000; Date.now() < until;) {
    for (const frame of page.frames()) {
      if (frame === page.mainFrame() || frame.isDetached()) continue;
      const element = await frame.frameElement().catch(() => null);
      if (!element || !(await element.evaluate((node) => node.classList.contains("report-frame") && !node.hasAttribute("data-pending")).catch(() => false))) continue;
      if (await frame.evaluate(() => Boolean(document.querySelector(".doc-database-app .db-head")) && document.documentElement.hasAttribute("data-ge-editing")).catch(() => false)) return frame;
    }
    await t.sleep(150);
  }
  throw new Error("no report frame");
}
// A board wider than any window (14 columns, `count` records spread over them) and long past a screen.
const WIDE_BOARD = (count) => {
  const options = Array.from({ length: 14 }, (_, at) => ({ name: `阶段 ${at + 1}`, color: ["blue", "green", "orange", "gray", "red", "purple", "pink"][at % 7] }));
  const schema = {
    columns: [{ id: "title", name: "任务", type: "title", width: 220 }, { id: "stage", name: "阶段", type: "select", options }, { id: "est", name: "估时", type: "number" }],
    views: [{ id: "v1", name: "看板", layout: "board", boardBy: "stage" }, { id: "v2", name: "表格", layout: "table" }],
  };
  const rows = Array.from({ length: count }, (_, at) => `          <tr><td>任务 ${at + 1}</td><td>阶段 ${(at % 14) + 1}</td><td>${at}</td></tr>`).join("\n");
  return `<div class="doc-database" data-block-id="wideboar">
      <script type="application/json">
      ${JSON.stringify(schema)}
      </script>
      <table>
        <thead><tr><th data-column="title">任务</th><th data-column="stage">阶段</th><th data-column="est">估时</th></tr></thead>
        <tbody>
${rows}
        </tbody>
      </table>
    </div>`;
};
// Where a board's rail stands over the whole page (`target`: the page, or the workbench's frame), its body scrolled `top`
// down (Infinity: to its end): against the window's bottom, and the columns' bottom (scrolled to its end: the room left
// between them and the rail).
async function boardRail(t, target, top) {
  await target.evaluate((top) => {
    const body = document.querySelector(".doc-database-app .db-body");
    body.scrollTop = top === null ? body.scrollHeight : top;
  }, Number.isFinite(top) ? top : null);
  await t.sleep(250);
  return boardRailNow(target);
}
const boardRailNow = (target) => target.evaluate(() => {
  const app = document.querySelector(".doc-database-app");
  const body = app.querySelector(".db-body");
  const rail = app.querySelector(".board-frame .scroll-rail");
  const box = rail?.isConnected && rail.getClientRects().length > 0 ? rail.getBoundingClientRect() : null;
  const columns = [...app.querySelectorAll(".board .board-col")].map((col) => col.getBoundingClientRect().bottom);
  const at = (value) => Math.round(value * 100) / 100;
  return {
    window: innerHeight,
    rail: box ? { top: at(box.top), bottom: at(box.bottom) } : null,
    columns: columns.length ? at(Math.max(...columns)) : null,
    end: Math.abs(body.scrollTop - (body.scrollHeight - body.clientHeight)) <= 1,
    scrolls: body.scrollHeight > body.clientHeight,
  };
});
// The database of the document over the whole page in a browser that draws the system's scrollbars, as a reader's on Windows
// (harness.mjs withScrollbars), `width`×800 CSS pixels (1280 unless said) of `scale` device pixels each, in the page itself
// or in the workbench's frame (`where`), its table (where it shows one) scrolled to its end, the pointer over it:
// `use(page, target)`.
async function fullOverBars(t, where, scale, use, { width = 1280 } = {}) {
  return t.withScrollbars(async (page) => {
    await page.setViewport({ width, height: 800, deviceScaleFactor: scale });
    await page.goto(where === "page" ? t.url() : `${t.home()}#${t.link()}`, { waitUntil: "load" });
    if (where === "page") await drawn(t, page);
    const target = where === "page" ? page : await reportFrameIn(t, page);
    await target.evaluate(() => document.querySelector(".doc-database-app .tool-full").click());
    await waitFor(t, () => target.evaluate(() => document.querySelector(".doc-database-app").classList.contains("is-full")), 3000);
    await t.sleep(400);
    await target.evaluate(() => { const wrap = document.querySelector(".doc-database-app .tbl-wrap"); if (wrap) wrap.scrollTop = wrap.scrollHeight; });
    await t.sleep(500);
    await page.mouse.move(640, 400);
    await t.sleep(300);
    return use(page, target);
  });
}

// The cells of the database's rows in the file, a row's attributes besides.
const rowsOf = (text) => [...(/<tbody>([\s\S]*?)<\/tbody>/.exec(text)?.[1] ?? "").matchAll(/<tr([^>]*)>([\s\S]*?)<\/tr>/g)].map((row) => ({ attrs: row[1].trim(), cells: [...row[2].matchAll(/<td>([\s\S]*?)<\/td>/g)].map((cell) => cell[1]) }));

async function shoot(t, name, target = t.page) {
  if (!SHOTS) return;
  await fs.mkdir(SHOTS, { recursive: true });
  await target.screenshot({ path: path.join(SHOTS, `${name}.png`) });
}

async function waitFor(t, test, timeout = 10000) {
  const until = Date.now() + timeout;
  while (Date.now() < until) {
    try {
      if (await test()) return true;
    } catch (error) {
      if (!/context was destroyed|detached/i.test(error.message)) throw error;
    }
    await t.sleep(150);
  }
  return false;
}

// The database drawn and ready to take edits (`target`: the page, or the workbench's frame).
async function drawn(t, target = t.page) {
  await target.waitForFunction(() => document.querySelector(".doc-database-app .db-head") && document.documentElement.hasAttribute("data-ge-editing"), { polling: 50, timeout: 15000 });
  await t.sleep(200);
}

// A press where a selector's first element shows (its middle), with the mouse.
async function press(t, selector, { target = t.page, button = "left", words = null } = {}) {
  const box = await target.evaluate((selector, words) => {
    const node = [...document.querySelectorAll(selector)].find((each) => !words || each.textContent.includes(words));
    const rect = node?.getBoundingClientRect();
    return rect ? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 } : null;
  }, selector, words);
  if (!box) throw new Error(`nothing found by ${selector}${words ? ` holding ${words}` : ""}`);
  const offset = target === t.page ? { x: 0, y: 0 } : await (await target.frameElement()).evaluate((frame) => ({ x: frame.getBoundingClientRect().left, y: frame.getBoundingClientRect().top }));
  await t.page.mouse.click(box.x + offset.x, box.y + offset.y, { button });
  await t.sleep(250);
}

// What stands over the page while a database is over the whole of it.
const fullLook = (target) => target.evaluate(() => {
  const app = document.querySelector(".doc-database-app");
  const view = app?.querySelector(":scope > .db-view");
  const box = view?.getBoundingClientRect();
  const head = app?.querySelector(".db-head")?.getBoundingClientRect();
  const button = app?.querySelector(".tool-full");
  const back = app?.querySelector(".db-back");
  const tab = app?.querySelector(".db-head .tab")?.getBoundingClientRect();
  return {
    full: Boolean(app?.classList.contains("is-full")),
    root: document.documentElement.classList.contains("doc-database-full"),
    covers: box ? Math.round(box.left) === 0 && Math.round(box.top) === 0 && Math.round(box.width) === innerWidth && Math.round(box.height) === innerHeight : false,
    headLeft: head ? Math.round(head.left) : null,
    headTop: head ? Math.round(head.top) : null,
    headWidth: head ? Math.round(head.width) : null,
    headHeight: head ? Math.round(head.height) : null,
    window: innerWidth,
    back: back && !back.hidden && back.getClientRects().length > 0 ? { words: back.textContent, icons: back.querySelectorAll("svg").length, left: Math.round(back.getBoundingClientRect().left), width: Math.round(back.getBoundingClientRect().width), tip: back.getAttribute("data-doc-tip"), label: back.getAttribute("aria-label") } : null,
    tab: tab ? Math.round(tab.left) : null,
    heads: app ? [...app.querySelector(".db-head").children].map((node) => node.className) : [],
    tools: [...(app?.querySelectorAll(".tools > *") ?? [])].map((node) => node.className.replace(/icon-btn|\s+/g, " ").trim()),
    tip: button?.getAttribute("data-doc-tip") ?? null,
    overflow: getComputedStyle(document.documentElement).overflowY,
    y: Math.round(scrollY),
  };
});

// The workbench's report frame showing the document, its editor started (the address's own wait: scenarios.mjs frameReady).
async function frameOf(t) {
  await t.page.waitForFunction(() => {
    const frame = document.querySelector("iframe.report-frame:not([data-pending])");
    return frame?.contentDocument?.querySelector("[data-doc-ready]") && frame.contentDocument.querySelector("html[data-ge-save]");
  }, { timeout: 15000 });
  await t.sleep(400);
  for (const frame of t.page.frames()) {
    if (frame === t.page.mainFrame() || frame.isDetached()) continue;
    const element = await frame.frameElement().catch(() => null);
    if (element && (await element.evaluate((node) => node.classList.contains("report-frame") && !node.hasAttribute("data-pending")).catch(() => false))) return frame;
  }
  throw new Error("no report frame");
}

// The record's details open in `target`: their title, whether their fields take words, and their bar's tools shown.
const detailsOf = (target) => target.evaluate(() => {
  const root = document.querySelector(".doc-database-app .peek, .doc-database-pages[data-doc-peek]");
  if (!root) return null;
  const seen = (node) => Boolean(node) && !node.hidden && node.getClientRects().length > 0;
  const tool = (name) => seen(document.querySelector(`.doc-database-app .peek-nav [data-tool="${name}"]`));
  return {
    title: document.querySelector(".doc-database-app .peek-title")?.value ?? null,
    prev: tool("prev"),
    next: tool("next"),
    count: seen(document.querySelector(".doc-database-app .peek-count")) ? document.querySelector(".doc-database-app .peek-count").textContent : null,
    more: tool("more"),
  };
});

export const databaseFullScenarios = {
  // 整页打开: the button between the search and the settings; the database over the whole window, the page still under it;
  // a table of 500 records scrolled to its end in it, its header at the top and its rows drawn as they come into sight, never
  // bouncing past an end (overscroll-behavior none: its table's scroll, its board's body); a
  // cell changed and undone there, one step; Esc taking the table's selection, then a record's details, then the drawing
  // back, the page where it was; the button again, there and back; its scrollbars as a reader's Windows draws them (the
  // kit's alone: the rail under a wide table in a band of its own, the calculation row whole over it; a narrow one no band;
  // a wide board's along the window's bottom, as under a document's board).
  async databaseFullPage(t) {
    const { page } = t;
    await t.agentEdit(pageOf("长表", `${PROSE("前文", 30)}\n    ${LONG(500)}\n    ${PROSE("后文", 10)}`));
    await t.open();
    await drawn(t);
    await page.evaluate(() => {
      const host = document.querySelector(".doc-database");
      scrollBy(0, host.getBoundingClientRect().top - innerHeight / 3);
    });
    await t.sleep(300);
    const before = await fullLook(page);
    t.check(!before.full && before.tools.join(",") === "tool-filter,tool-sort,search,tool-full,tool-settings" && before.tip === "整页打开" && before.back === null, "a button among its tools, between the search and the view's settings: 整页打开; no way back", JSON.stringify(before));
    await press(t, ".doc-database-app .tool-full");
    let now = await fullLook(page);
    t.check(now.full && now.root && now.covers && now.overflow === "hidden" && now.headLeft === 0 && now.headTop === 0 && now.headWidth === now.window && now.headHeight === 44 && now.tip === "退出整页（Esc）", "pressed: the database over the whole window, its head the bar at its top (44px, edge to edge), the page still, the button the way back", JSON.stringify(now));
    t.check(now.back === null && now.heads[0] === "tabs" && now.tab === 48, "no way back of its own at the head's left (the user's 2026-12-17: 和右边的退出整页重复): its tabs first, the first 48px in", JSON.stringify({ back: now.back, heads: now.heads, tab: now.tab }));
    // The page under it does not scroll: a wheel over its head moves nothing.
    const head = await page.evaluate(() => { const rect = document.querySelector(".doc-database-app .db-head").getBoundingClientRect(); return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }; });
    await page.mouse.move(head.x, head.y);
    await page.mouse.wheel({ deltaY: 600 });
    await t.sleep(300);
    t.check((await fullLook(page)).y === before.y, "a wheel over it moves the page under it nowhere", JSON.stringify({ before: before.y, after: (await fullLook(page)).y }));
    await shoot(t, "full-page-long");
    // Its table never bounces past its ends, down or across (the user's 2026-12-17: 表格类的都不能出现这种橡皮筋过度滚动).
    const bounce = await page.evaluate(() => { const style = getComputedStyle(document.querySelector(".doc-database-app .tbl-wrap")); return `${style.overscrollBehaviorX}/${style.overscrollBehaviorY}`; });
    t.check(bounce === "none/none", "its table's scroll: overscroll-behavior none both ways", bounce);
    // Its table scrolls in its own frame: to its end, the last record there and drawn, the header at the frame's top; halfway, rows in sight.
    const scrolled = async (part) => {
      await page.evaluate((part) => {
        const wrap = document.querySelector(".doc-database-app .tbl-wrap");
        wrap.scrollTop = (wrap.scrollHeight - wrap.clientHeight) * part;
      }, part);
      await t.sleep(400);
      return page.evaluate(() => {
        const wrap = document.querySelector(".doc-database-app .tbl-wrap");
        const box = wrap.getBoundingClientRect();
        const header = wrap.querySelector(".th-row").getBoundingClientRect();
        const rows = [...wrap.querySelectorAll("[data-rowid]")];
        const last = rows.find((row) => row.textContent.includes("任务 500"));
        const lastBox = last?.getBoundingClientRect();
        const at = (y) => document.elementFromPoint(box.left + 120, y)?.closest("[data-rowid]")?.textContent.match(/任务 \d+/)?.[0] ?? null;
        return { drawn: rows.length, headerTop: Math.round(header.top - box.top), last: Boolean(lastBox) && lastBox.bottom <= box.bottom + 1 && lastBox.top >= header.bottom - 1, middle: at(box.top + box.height / 2), under: at(header.bottom + 10), frameBottom: Math.round(document.querySelector(".doc-database-app .tbl-frame").getBoundingClientRect().bottom - innerHeight) };
      });
    };
    const end = await scrolled(1);
    t.check(end.last && end.headerTop === 0 && end.drawn < 200 && end.middle !== null && end.under !== null && Math.abs(end.frameBottom) <= 1, "scrolled to its end: 任务 500 in sight under the header, which stays at the top, the rows drawn those in sight and around them, its frame down to the window's bottom", JSON.stringify(end));
    const half = await scrolled(0.5);
    t.check(half.headerTop === 0 && /任务 2[0-9]{2}/.test(half.middle ?? "") && half.under !== null, "halfway: records near the 250th in sight, none missing under the header", JSON.stringify(half));
    await scrolled(0);
    // A cell changed there, one step of undo.
    const cell = await page.evaluate(() => {
      const node = document.querySelector('.doc-database-app [data-cell="0-2"]');
      const rect = node.getBoundingClientRect();
      return { x: rect.left + Math.min(rect.width / 2, 40), y: rect.top + rect.height / 2 };
    });
    await page.mouse.click(cell.x, cell.y);
    await t.sleep(150);
    await t.type("99");
    await t.press("Enter");
    await t.settle();
    t.check(rowsOf(await t.read())[0]?.cells[2] === "99" && (await fullLook(page)).full, "a cell changed over the whole page: written, still over it", JSON.stringify(rowsOf(await t.read())[0]));
    await page.evaluate(() => document.querySelector(".doc-database-app .tbl-wrap").focus());
    await t.combo("Control", "z");
    await t.settle();
    t.check(rowsOf(await t.read())[0]?.cells[2] === "1" && (await fullLook(page)).full, "one undo gives it back, still over the page", JSON.stringify(rowsOf(await t.read())[0]));
    // Esc from the inside out: the table's selected cell first, then a record's details, then the drawing back in the page.
    await page.mouse.click(cell.x, cell.y);
    await t.sleep(150);
    await t.press("Escape");
    await t.sleep(200);
    const selection = await page.evaluate(() => document.querySelectorAll(".doc-database-app .td.cursor, .doc-database-app .td.in-sel").length);
    t.check(selection === 0 && (await fullLook(page)).full, "Esc: the table's selection goes, the database stays over the page", JSON.stringify({ selection }));
    await page.evaluate(() => document.querySelector('.doc-database-app [data-cell="1-0"]').closest("[data-rowid]").querySelector(".open-btn").click());
    await t.sleep(400);
    t.check((await detailsOf(page))?.title === "任务 2", "a record's details open over it", JSON.stringify(await detailsOf(page)));
    await t.press("Escape");
    await t.sleep(400);
    t.check(!(await detailsOf(page)) && (await fullLook(page)).full, "Esc: the details go first, the database stays over the page", JSON.stringify(await fullLook(page)));
    await t.press("Escape");
    await t.sleep(300);
    now = await fullLook(page);
    t.check(!now.full && !now.root && now.overflow !== "hidden" && Math.abs(now.y - before.y) <= 2 && now.tip === "整页打开", "Esc again: back in the page, where the reader was", JSON.stringify({ now, before: before.y }));
    // The button there and back; the board, over the whole page too.
    await press(t, ".doc-database-app .tool-full");
    await page.evaluate(() => [...document.querySelectorAll(".doc-database-app .tab")][1].click());
    await t.sleep(400);
    const board = await page.evaluate(() => { const body = document.querySelector(".doc-database-app .db-body").getBoundingClientRect(); return { columns: document.querySelectorAll(".doc-database-app .board-col").length, bottom: Math.round(body.bottom - innerHeight), scrolls: getComputedStyle(document.querySelector(".doc-database-app .db-body")).overflowY }; });
    t.check(board.columns >= 2 && Math.abs(board.bottom) <= 1 && board.scrolls === "auto", "its board over the whole page, scrolling in its body", JSON.stringify(board));
    const bodyBounce = await page.evaluate(() => { const style = getComputedStyle(document.querySelector(".doc-database-app .db-body")); return `${style.overscrollBehaviorX}/${style.overscrollBehaviorY}`; });
    t.check(bodyBounce === "none/none", "its board's body: overscroll-behavior none both ways", bodyBounce);
    await page.evaluate(() => [...document.querySelectorAll(".doc-database-app .tab")][0].click());
    await t.sleep(300);
    await press(t, ".doc-database-app .tool-full");
    now = await fullLook(page);
    t.check(!now.full && !now.root && Math.abs(now.y - before.y) <= 2, "its button again: back in the page", JSON.stringify(now));
    // There and back by Esc alone, the page where it was.
    await press(t, ".doc-database-app .tool-full");
    t.check((await fullLook(page)).full, "over the whole page again");
    await t.press("Escape");
    await t.sleep(300);
    now = await fullLook(page);
    t.check(!now.full && !now.root && now.back === null && Math.abs(now.y - before.y) <= 2, "Esc: back in the page, where the reader was", JSON.stringify(now));
    // Its right end (the user's 2026-12-14: 划动到最右边…右侧仍然有间距空间，这个空间不要): a table narrower than the window
    // stops 48px short of its right edge, as before; one wider, scrolled to its right end, ends at its + column's right edge,
    // nothing past it, in a wide window and a narrow one (the 16px rule there).
    const rightEnd = () => page.evaluate(() => {
      const wrap = document.querySelector(".doc-database-app .tbl-wrap");
      const box = wrap.getBoundingClientRect();
      const fill = wrap.querySelector(".th-row > .th.fill").getBoundingClientRect();
      const inner = box.left + wrap.clientLeft + wrap.clientWidth;
      return { scrolls: wrap.scrollWidth - wrap.clientWidth, scrollLeft: Math.round(wrap.scrollLeft), past: Math.round((inner - fill.right) * 100) / 100, fill: Math.round(fill.width * 100) / 100, window: innerWidth };
    });
    const toRightEnd = async () => {
      await page.evaluate(() => { const wrap = document.querySelector(".doc-database-app .tbl-wrap"); wrap.scrollLeft = wrap.scrollWidth; });
      await t.sleep(300);
      return rightEnd();
    };
    const themed = async (name) => {
      for (const theme of ["light", "dark"]) {
        await page.evaluate((theme) => { document.documentElement.setAttribute("data-doc-theme", theme); dispatchEvent(new Event("doc-theme-change")); }, theme);
        await t.sleep(250);
        await shoot(t, `${name}-${theme}`);
      }
      await page.evaluate(() => { document.documentElement.removeAttribute("data-doc-theme"); dispatchEvent(new Event("doc-theme-change")); });
    };
    await press(t, ".doc-database-app .tool-full");
    const narrowTable = await rightEnd();
    t.check(narrowTable.scrolls === 0 && Math.abs(narrowTable.past - 48) < 0.5, "a table narrower than the window: it stops 48px short of the right edge, as before", JSON.stringify(narrowTable));
    await themed("full-narrow-table");
    await press(t, ".doc-database-app .tool-full");
    await t.agentEdit(pageOf("宽表", `${PROSE("前文", 3)}\n    ${TASKS}`));
    await t.open();
    await drawn(t);
    await press(t, ".doc-database-app .tool-full");
    let wide = await toRightEnd();
    t.check(wide.scrolls > 0 && wide.scrollLeft > 0 && Math.abs(wide.past) < 0.5 && Math.abs(wide.fill - 40) < 0.5, "a table wider than the window scrolled to its right end: its + column (40px) the last thing, 0px past it", JSON.stringify(wide));
    await themed("full-wide-right-end");
    await page.setViewport({ width: 600, height: 900 });
    await t.sleep(500);
    wide = await toRightEnd();
    t.check(wide.scrolls > 0 && Math.abs(wide.past) < 0.5, "and in a window under 720px: 0px past it", JSON.stringify(wide));
    await page.setViewport({ width: 1280, height: 900 });
    await t.sleep(300);
    await press(t, ".doc-database-app .tool-full");
    // Its scrollbars as a reader's Windows draws them (item 31's check, 2026-12-17: under a wide table the system's sideways
    // bar, ◀▶ and all, stood over the kit's rail, its ▲▼ down the right; the page's scrollbar color, inherited, made Chrome
    // draw its own bars past every ::-webkit-scrollbar rule). None of the system's sideways showing (out of sight under the
    // table's clip since 2026-12-18), the one down the right the Gallery document's (the user's item 87 of 2026-12-18: the
    // system's own of the page's look, as wide as a page's; the kit's 12px one from 2026-12-17 until then); under a table wider and longer than the window, scrolled to its end, the rail alone in a band of its own at the
    // window's bottom, the calculation row whole over it and the last row over that, a press just over the rail the
    // calculation row's and one in it the rail's: at 1, 1.25, 1.5 and 2 device pixels a CSS pixel, in the page and in the
    // workbench's frame. A narrow table keeps no band (its last row down to the window's bottom); its board's body draws
    // none of the system's bars either.
    const near = (a, b) => a != null && b != null && Math.abs(a - b) <= 0.75;
    await t.agentEdit(pageOf("宽长表", `${PROSE("前文", 3)}\n    ${WIDE_LONG(300)}\n    ${PROSE("后文", 3)}`));
    await t.open();
    await drawn(t);
    for (const [where, scale] of [["page", 1], ["page", 1.25], ["page", 1.5], ["page", 2], ["workbench", 1], ["workbench", 2]]) {
      const bars = await fullOverBars(t, where, scale, (_, target) => fullBars(target));
      const label = `${where === "page" ? "the page" : "the workbench's frame"} at ${scale}`;
      t.check(bars.sideways === "under" && bars.acrossShown === 0 && bars.down === bars.pageBar && bars.down > 0 && bars.color === bars.pageColor, `${label}: none of the system's sideways bar showing under the table, the Gallery document's down its right`, JSON.stringify(bars));
      t.check(Boolean(bars.rail) && near(bars.rail.top, bars.shows) && near(bars.rail.bottom, bars.window), `${label}: the rail alone along the window's bottom, its band its own under what shows of the table`, JSON.stringify(bars));
      t.check(bars.end && near(bars.calcBottom, bars.rail?.top) && bars.last <= bars.calcTop + 0.75, `${label}: scrolled to its end, the calculation row whole over the rail, the last row over it`, JSON.stringify(bars));
      t.check(bars.justOver === "calc" && bars.inRail === "rail", `${label}: a press just over the rail the calculation row's, one in it the rail's`, JSON.stringify(bars));
    }
    await t.agentEdit(pageOf("长表", `${PROSE("前文", 3)}\n    ${LONG(500)}\n    ${PROSE("后文", 3)}`));
    await t.open();
    await drawn(t);
    const narrow = await fullOverBars(t, "page", 1, async (shown) => {
      const table = await fullBars(shown);
      await shown.evaluate(() => [...document.querySelectorAll(".doc-database-app .tab")][1].click());
      await t.sleep(600);
      const board = await shown.evaluate(() => {
        const body = document.querySelector(".doc-database-app .db-body");
        const probe = Object.assign(document.createElement("div"), { style: "position: fixed; left: 0; top: 0; width: 100px; height: 100px; overflow: scroll; scrollbar-color: light-dark(#d3d1cb, rgb(255 255 255 / 20%)) transparent; visibility: hidden" });
        document.body.append(probe);
        const pageBar = probe.offsetWidth - probe.clientWidth;
        probe.remove();
        return { across: body.offsetHeight - body.clientHeight, down: body.offsetWidth - body.clientWidth, pageBar, scrolls: body.scrollHeight > body.clientHeight };
      });
      return { table, board };
    });
    t.check(narrow.table.acrossShown === 0 && narrow.table.down === narrow.table.pageBar && !narrow.table.rail && narrow.table.end && near(narrow.table.shows, narrow.table.window) && near(narrow.table.last, narrow.table.window), "a table narrower than the window: no rail, no band, its last row down to the window's bottom", JSON.stringify(narrow.table));
    t.check(narrow.board.scrolls && narrow.board.across === 0 && narrow.board.down === narrow.board.pageBar && narrow.board.down > 0, "its board's body: the Gallery document's bar down its right, none across", JSON.stringify(narrow.board));
    // A board wider than the window (its check, 2026-12-17: the body's 48px under it held the rail as far up, over the cards
    // and cards showing under it): its rail along the window's bottom as under a document's board, while it scrolls and
    // scrolled to its end, where the board's room under its columns stands over the rail (48px, 32px on a window narrower
    // than 720px, the board's own 12px besides): in the page at 1 and 2 device pixels a CSS pixel, on a window 600px wide,
    // and in the workbench's frame.
    await t.agentEdit(pageOf("宽看板", `${PROSE("前文", 3)}\n    ${WIDE_BOARD(280)}\n    ${PROSE("后文", 3)}`));
    await t.open();
    await drawn(t);
    for (const [where, scale, width, room] of [["page", 1, 1280, 48], ["page", 2, 1280, 48], ["page", 1, 600, 32], ["workbench", 1, 1280, 48]]) {
      const rails = await fullOverBars(t, where, scale, async (_, target) => {
        const middle = await boardRail(t, target, 400);
        const end = await boardRail(t, target, Infinity);
        return { middle, end };
      }, { width });
      const label = `${where === "page" ? "the page" : "the workbench's frame"} ${width}px wide at ${scale}`;
      t.check(rails.middle.scrolls && Boolean(rails.middle.rail) && near(rails.middle.rail.bottom, rails.middle.window), `${label}: a wide board's rail along the window's bottom as it scrolls`, JSON.stringify(rails));
      t.check(rails.end.end && Boolean(rails.end.rail) && near(rails.end.rail.bottom, rails.end.window) && near(rails.end.rail.top - rails.end.columns, room + 12), `${label}: scrolled to its end, the rail along the window's bottom, the board's room between its columns and it`, JSON.stringify(rails));
    }
    t.check(t.takeErrors().length === 0, "no errors on the page");
  },

  // In an export: the same button, the database over the whole window and back, read only; no 复制链接 in a record's menu.
  async databaseFullExport(t) {
    const { page } = t;
    await t.agentEdit(pageOf("任务", `${PROSE("前文", 20)}\n    ${TASKS}\n    ${PROSE("后文", 5)}`));
    const url = t.exportReport();
    const errors = [];
    const listen = (message) => { if (message.type() === "error") errors.push(message.text()); };
    page.on("console", listen);
    page.on("pageerror", (error) => errors.push(error.message));
    try {
      await page.goto(url, { waitUntil: "load" });
      await page.waitForSelector(".doc-database-app .db-head", { timeout: 15000 });
      await page.evaluate(() => scrollBy(0, document.querySelector(".doc-database").getBoundingClientRect().top - 200));
      await t.sleep(300);
      const before = await fullLook(page);
      await press(t, ".doc-database-app .tool-full");
      const now = await fullLook(page);
      t.check(now.full && now.root && now.covers && now.tip === "退出整页（Esc）" && now.headTop === 0 && now.back === null && now.tab === 48, "the export's button: the database over the whole window, its head at the top, its tabs first (48px in)", JSON.stringify(now));
      await shoot(t, "full-export");
      await page.evaluate(() => document.querySelector(".doc-database-app [data-rowid] .open-btn").click());
      await t.sleep(400);
      const details = await detailsOf(page);
      const fields = await page.evaluate(() => document.querySelectorAll(".doc-database-app textarea:not([readonly])").length);
      t.check(details?.title === "登录页改版" && !details.more && fields === 0, "a record's details over it, read only, no menu of the record's (no 复制链接)", JSON.stringify({ details, fields }));
      await t.press("Escape");
      await t.sleep(300);
      await t.press("Escape");
      await t.sleep(300);
      const back = await fullLook(page);
      t.check(!back.full && !back.root && Math.abs(back.y - before.y) <= 2, "Esc, Esc: the details, then back in the page where it was", JSON.stringify({ back, before: before.y }));
      t.check(errors.length === 0, "nothing failed on its console", errors.join("\n"));
    } finally {
      page.off("console", listen);
    }
  },

  // In the workbench the database over the whole page takes the top bar's place (the user's 2026-12-13: 直接把多维表格的顶栏，
  // 替换掉编辑区的顶栏，然后也是全宽): the workbench's bar gives way (none of its crumbs, saved state, star or 更多), the frame
  // from the main area's top, the database's head the bar there, edge to edge, its first tab 48px in whether the sidebar is
  // open or shut (shut, its button stands over the frame's top left, short of the tab, and opens it; no way back of its own at
  // the head's left since the user's 2026-12-17: 和右边的退出整页重复); a record's details at the side keep their bar in the page
  // meanwhile and lend it to the top bar again once 退出整页 puts the database back; the top bar back as it was, the page where
  // the reader was.
  async databaseFullTopbar(t) {
    const { page } = t;
    await t.agentEdit(pageOf("长表", `${PROSE("前文", 20)}\n    ${LONG(40)}\n    ${PROSE("后文", 10)}`));
    await page.goto(`${t.home()}#${t.link()}`, { waitUntil: "load" });
    let frame = await frameOf(t);
    await drawn(t, frame);
    const bars = () => page.evaluate(() => {
      const main = document.querySelector(".main").getBoundingClientRect();
      const bar = document.querySelector(".topbar");
      const shown = document.querySelector("iframe.report-frame:not([data-pending])").getBoundingClientRect();
      const seen = [...bar.querySelectorAll("button")].filter((node) => node.getClientRects().length > 0 && getComputedStyle(node).visibility !== "hidden").map((node) => node.getAttribute("aria-label") || node.textContent.trim());
      const band = document.querySelector(".record-band");
      const box = band && !band.hidden ? band.getBoundingClientRect() : null;
      return { full: bar.classList.contains("tb-full"), frameTop: Math.round(shown.top - main.top), seen, band: box ? { top: Math.round(box.top - main.top), height: Math.round(box.height) } : null };
    });
    let now = await bars();
    t.check(!now.full && now.frameTop === 44 && now.seen.includes("操作"), "the document: the top bar over the frame", JSON.stringify(now));
    await frame.evaluate(() => scrollBy(0, document.querySelector(".doc-database").getBoundingClientRect().top - innerHeight / 3));
    await t.sleep(300);
    const before = await fullLook(frame);
    await press(t, ".doc-database-app .tool-full", { target: frame });
    t.check(await waitFor(t, async () => (await bars()).full, 3000), "over the whole page: the top bar gives way", JSON.stringify(await bars()));
    now = await bars();
    let look = await fullLook(frame);
    t.check(now.frameTop === 0 && now.seen.length === 0 && look.full && look.covers && look.headTop === 0 && look.headHeight === 44 && look.headWidth === look.window, "the frame from the main area's top, nothing of the top bar's, the database's head the bar there, edge to edge", JSON.stringify({ now, look }));
    t.check(look.back === null && look.heads[0] === "tabs" && look.tab === 48, "no way back at its left: its tabs first, the first 48px in", JSON.stringify({ back: look.back, heads: look.heads, tab: look.tab }));
    await shoot(t, "full-topbar-light");

    // The sidebar shut: its button over the frame's top left, short of the first tab; the button opens the sidebar again.
    await page.evaluate(() => document.querySelector(".sb-toggle").click());
    await page.waitForSelector(".app.sb-collapsed", { timeout: 3000 });
    await t.sleep(400);
    t.check((await fullLook(frame)).tab === 48, "the sidebar shut: the first tab 48px in still, past the sidebar's button", JSON.stringify(await fullLook(frame)));
    await t.sleep(400);
    now = await bars();
    const button = await page.evaluate(() => { const rect = document.querySelector("#tbMenu").getBoundingClientRect(); return { left: Math.round(rect.left), right: Math.round(rect.right), top: Math.round(rect.top), bottom: Math.round(rect.bottom), hit: document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)?.closest("#tbMenu") !== null }; });
    t.check(now.full && now.seen.join() === "展开侧边栏" && button.left === 13 && button.right === 41 && button.hit, "only the sidebar's button over the frame, where it stands over the top bar, under the pointer", JSON.stringify({ now, button }));
    await shoot(t, "full-topbar-shut");
    await page.mouse.click((button.left + button.right) / 2, (button.top + button.bottom) / 2);
    await page.waitForSelector(".app:not(.sb-collapsed)", { timeout: 3000 });
    await t.sleep(400);
    look = await fullLook(frame);
    t.check(look.full && look.tab === 48, "pressed: the sidebar open, still over the whole page, the first tab where it was", JSON.stringify(look));

    // A record's details at the side: their own bar in the page, none of the workbench's.
    await frame.evaluate(() => document.querySelector('.doc-database-app [data-cell="1-0"]').closest("[data-rowid]").querySelector(".open-btn").click());
    t.check(await waitFor(t, async () => (await detailsOf(frame))?.title === "任务 2", 3000), "a record's details open over it", JSON.stringify(await detailsOf(frame)));
    await t.sleep(500);
    const own = await frame.evaluate(() => {
      const nav = document.querySelector(".doc-database-app .peek-nav");
      const box = nav?.getBoundingClientRect();
      return nav ? { display: getComputedStyle(nav).display, top: Math.round(box.top), height: Math.round(box.height) } : null;
    });
    now = await bars();
    t.check(own?.display !== "none" && own.top === 0 && own.height === 44 && now.band === null, "their bar their own, at the frame's top; nothing lent to the workbench", JSON.stringify({ own, now }));
    // 退出整页 with them open: the top bar back, their bar lent to it again, in the top bar's strip.
    await frame.evaluate(() => document.querySelector(".doc-database-app .tool-full").click());
    t.check(await waitFor(t, async () => !(await bars()).full && (await bars()).frameTop === 44, 3000), "退出整页: the top bar back over the frame", JSON.stringify(await bars()));
    t.check(await waitFor(t, async () => (await bars()).band?.top === 0 && (await bars()).band.height === 44, 3000), "the details' bar lent to it again, the strip's height", JSON.stringify(await bars()));
    await t.press("Escape");
    await t.sleep(500);
    look = await fullLook(frame);
    t.check(!look.full && Math.abs(look.y - before.y) <= 2 && (await bars()).band === null, "the details closed; the page where the reader was", JSON.stringify({ look, before: before.y }));
    t.check(t.takeErrors().length === 0, "no errors on the page");
  },

  // 整页打开 pressed the moment the document's page shows its database in the workbench, before its editor is ready (db-fullpage-bar's
  // check, 2026-12-17: 文档刚打开不到一秒就点「整页打开」，工作台顶栏有时不让出来，顶上叠两栏，4 秒也不恢复): each round the workbench
  // opened afresh at the document, the button pressed by the pointer as soon as the shown frame draws it (then 0 to 900ms later),
  // the top bar giving way within 1.5s (`.tb-full`, the frame from the main area's top) and staying so, the database's head the bar
  // there; Esc putting it back with the top bar.
  async databaseFullEarly(t) {
    const { page } = t;
    await t.agentEdit(pageOf("长表", `${PROSE("前文", 20)}\n    ${LONG(60)}\n    ${PROSE("后文", 10)}`));
    const address = `${t.home()}#${t.link()}`;
    const bar = () => page.evaluate(() => {
      const main = document.querySelector(".main")?.getBoundingClientRect();
      const top = document.querySelector(".topbar");
      const shown = document.querySelector("iframe.report-frame:not([data-pending])")?.getBoundingClientRect();
      return { full: Boolean(top?.classList.contains("tb-full")), frameTop: shown && main ? Math.round(shown.top - main.top) : null };
    });
    // The shown frame's 整页打开 where the pointer can press it (in the main page's coordinates), or null while it draws none.
    const button = () => page.evaluate(() => {
      const frame = document.querySelector("iframe.report-frame:not([data-pending])");
      try {
        const node = frame?.contentDocument?.querySelector(".doc-database-app .tool-full");
        const rect = node?.getBoundingClientRect();
        if (!rect || rect.width === 0 || rect.top < 0 || rect.bottom > frame.clientHeight) return null;
        const at = frame.getBoundingClientRect();
        return { x: at.left + rect.left + rect.width / 2, y: at.top + rect.top + rect.height / 2, editing: frame.contentDocument.documentElement.hasAttribute("data-ge-editing") };
      } catch { return null; }
    });
    const rounds = [];
    for (const wait of [0, 0, 0, 0, 0, 0, 30, 60, 120, 250, 500, 900]) {
      await page.goto("about:blank");
      await page.goto(address, { waitUntil: "domcontentloaded" });
      // The database near the frame's top as soon as the page holds it (a reader scrolled to it, or it in sight already).
      let at = null;
      for (const until = Date.now() + 20000; Date.now() < until && !at;) {
        await page.evaluate(() => {
          try {
            const doc = document.querySelector("iframe.report-frame:not([data-pending])")?.contentDocument;
            const host = doc?.querySelector(".doc-database");
            if (host && host.getBoundingClientRect().top > 300) doc.defaultView.scrollBy(0, host.getBoundingClientRect().top - 200);
          } catch { /* not there yet */ }
        }).catch(() => {});
        at = await button().catch(() => null);
        if (!at) await t.sleep(15);
      }
      if (!at) { rounds.push({ wait, pressed: false }); continue; }
      if (wait) await t.sleep(wait);
      const now = (await button().catch(() => null)) ?? at;
      await page.mouse.click(now.x, now.y);
      const pressed = Date.now();
      const gave = await waitFor(t, async () => (await bar()).full, 1500);
      await t.sleep(600);
      const kept = await bar();
      const look = await frameOf(t).then((frame) => fullLook(frame)).catch(() => null);
      rounds.push({ wait, editing: now.editing, gave, after: Date.now() - pressed, kept, full: look?.full ?? null, headTop: look?.headTop ?? null });
      // The first one pressed before the editor was ready, as it stands 4s later, light and dark (the workbench's window).
      if (SHOTS && !now.editing && look?.full && !rounds.some((round) => round.shot)) {
        rounds.at(-1).shot = true;
        await t.sleep(3400);
        await page.mouse.move(900, 500);
        for (const scheme of ["light", "dark"]) {
          await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }]);
          await t.sleep(400);
          await shoot(t, `full-early-pressed-4s-${scheme}`);
        }
        await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
      }
      if (look?.full) {
        await t.press("Escape");
        await waitFor(t, async () => !(await bar()).full, 2000);
      }
    }
    const pressed = rounds.filter((round) => round.pressed !== false);
    t.check(pressed.length >= 10, "the button pressed as the page first drew it, round after round", JSON.stringify(rounds));
    t.check(pressed.every((round) => !round.full || (round.gave && round.kept.full && round.kept.frameTop === 0 && round.headTop === 0)), "pressed that early: the top bar gave way within 1.5s and stayed so, the database's head at the frame's top", JSON.stringify(rounds));
    t.check(pressed.some((round) => round.full), "the database went over the whole page", JSON.stringify(rounds));
    t.check(pressed.some((round) => round.editing === false), "some pressed before the page's editor was ready (what the check saw)", JSON.stringify(rounds));
    t.takeErrors();
  },

  // The head over the whole page as the user had it on 2026-12-14 (把父文档按钮去掉换成一个图标按钮，就是左箭头……全部任务图标和状态文字
  // 进行垂直线左对齐……全部任务这里和那个六点手柄图标重叠了，是bug; the arrow at its left gone since the user's 2026-12-17: 和右边的退出
  // 整页重复): its tabs first, the first tab 48px in (on a window narrower than 720px 16px in, as its filter bar and table are), where the filter bar and the table start, its icon's ink on the line of the filter bar's first
  // word (状态), in the light theme and the dark; the pointer over its tab, its left, its filter bar and its rows finds no block's
  // handle, 批注 button or section's bar (the database's handle stood on its first tab: its block's left in the page, its first line
  // the head at the window's top), the page no group of its own meanwhile (whatever the editor draws stays under the drawing:
  // editor.mjs) and one again once it is back, where the handle shows again.
  async databaseFullHead(t) {
    const { page } = t;
    const segments = TASKS.replace(`{ "id": "v1", "name": "全部任务", "layout": "table" }`, `{ "id": "v1", "name": "全部任务", "layout": "table", "filters": [{ "id": "f1", "prop": "status", "op": "is", "value": [], "segments": true }] }`);
    if (segments === TASKS) throw new Error("the fixture's first view changed: no filter made");
    await t.agentEdit(pageOf("多维表格演示", `<section class="doc-section"><h2>任务</h2>\n    ${PROSE("前文", 8)}\n    ${segments}\n    ${PROSE("后文", 10)}\n    </section>`));
    await t.open();
    await drawn(t);
    await page.evaluate(() => scrollBy(0, document.querySelector(".doc-database").getBoundingClientRect().top - innerHeight / 3));
    await t.sleep(300);
    // What of the block tools shows: the handle, the 批注 button, a section's bar.
    const tools = () => page.evaluate(() => [".ge-handle", ".ge-note-add", ".ge-section-bar"].filter((selector) => [...document.querySelectorAll(selector)].some((node) => node.getClientRects().length > 0 && getComputedStyle(node).visibility !== "hidden")));
    const firstTab = () => page.evaluate(() => { const rect = document.querySelector(".doc-database-app .tabs > .tab").getBoundingClientRect(); return { left: rect.left, top: rect.top, width: rect.width, height: rect.height }; });
    let tab = await firstTab();
    await page.mouse.move(tab.left + 18, tab.top + tab.height / 2, { steps: 4 });
    await t.sleep(400);
    t.check((await tools()).includes(".ge-handle"), "in the page: the pointer on its first tab shows the database's handle", JSON.stringify(await tools()));
    await press(t, ".doc-database-app .tool-full");
    await t.sleep(300);
    const look = () => page.evaluate(() => {
      const app = document.querySelector(".doc-database-app");
      const tab = app.querySelector(".tabs > .tab");
      const svg = tab.querySelector(".tab-icon svg");
      const box = svg.getBBox();
      const view = svg.viewBox.baseVal;
      const shown = svg.getBoundingClientRect();
      const scale = shown.width / view.width;
      const ink = shown.left + (box.x - view.x) * scale - (parseFloat(svg.getAttribute("stroke-width")) * scale) / 2;
      const label = app.querySelector(".filter-bar .seg-label");
      const range = document.createRange();
      range.selectNodeContents(label.firstChild);
      return {
        back: app.querySelectorAll(".db-back").length,
        first: app.querySelector(".db-head").firstElementChild.className,
        tab: Math.round(tab.getBoundingClientRect().left),
        bar: Math.round(app.querySelector(".filter-bar .segments").getBoundingClientRect().left),
        table: Math.round(app.querySelector(".tbl-frame .th-row > .th").getBoundingClientRect().left), // its first column (past the rows' gutter)
        ink: Number(ink.toFixed(2)),
        words: Number(range.getBoundingClientRect().left.toFixed(2)),
        isolation: getComputedStyle(document.querySelector("main")).isolation,
      };
    });
    let now = await look();
    t.check(now.back === 0 && now.first === "tabs", "no way back of its own at the head's left: its tabs first", JSON.stringify(now));
    t.check(now.tab === 48 && now.bar === 48 && now.table === 48, "the first tab 48px in, where the filter bar and the table start", JSON.stringify(now));
    t.check(Math.abs(now.ink - now.words) <= 1, "the first tab's icon on the line of the filter bar's first word (状态)", JSON.stringify(now));
    t.check(now.isolation === "auto", "the page no group of its own while the database stands over it", JSON.stringify(now));
    // The pointer over its first tab (its icon, its middle), the head's left, the filter bar, a row, the head's middle: no block tool.
    tab = await firstTab();
    const seen = {};
    for (const [name, x, y] of [["tab icon", tab.left + 18, tab.top + tab.height / 2], ["tab", tab.left + tab.width / 2, tab.top + tab.height / 2], ["head left", 44, tab.top + tab.height / 2], ["filter bar", 200, 66], ["row", 300, 160], ["head middle", 640, tab.top + tab.height / 2], ["tab again", tab.left + 18, tab.top + tab.height / 2]]) {
      await page.mouse.move(x, y, { steps: 4 });
      await t.sleep(300);
      seen[name] = await tools();
    }
    t.check(Object.values(seen).every((list) => list.length === 0), "over its tab, its left, its filter bar and its rows: no handle, no 批注 button, no section's bar", JSON.stringify(seen));
    const under = await page.evaluate((x, y) => Boolean(document.elementFromPoint(x, y)?.closest(".doc-database-app .tab")), tab.left + 18, tab.top + tab.height / 2);
    t.check(under, "what stands at the tab's icon is the tab", "");
    await shoot(t, "full-head-light");
    await page.evaluate(() => { document.documentElement.setAttribute("data-doc-theme", "dark"); dispatchEvent(new Event("doc-theme-change")); });
    await page.mouse.move(tab.left + 18, tab.top + tab.height / 2 + 2, { steps: 2 });
    await t.sleep(300);
    now = await look();
    t.check(Math.abs(now.ink - now.words) <= 1 && now.tab === 48 && (await tools()).length === 0, "dark: the same line, no block tool", JSON.stringify(now));
    await shoot(t, "full-head-dark");
    await page.evaluate(() => { document.documentElement.setAttribute("data-doc-theme", "light"); dispatchEvent(new Event("doc-theme-change")); });
    // A window narrower than 720px: the first tab 16px in, where the filter bar is.
    await page.setViewport({ width: 700, height: 900 });
    await t.sleep(400);
    now = await look();
    t.check(now.tab === 16 && now.bar === 16 && Math.abs(now.ink - now.words) <= 1, "a window 700px wide: the first tab 16px in, with the filter bar, its icon's ink on the line of the bar's first word (the table's first column past the rows' gutter there, 32, as before)", JSON.stringify(now));
    await shoot(t, "full-head-narrow-light");
    await page.setViewport({ width: 1280, height: 900 });
    await t.sleep(300);
    // Esc: the page a group again, the database's handle on its tab again.
    await t.press("Escape");
    t.check(await waitFor(t, () => page.evaluate(() => !document.documentElement.classList.contains("doc-database-full") && getComputedStyle(document.querySelector("main")).isolation === "isolate"), 3000), "back in the page: the page a group of its own again");
    tab = await firstTab();
    await page.mouse.move(tab.left + 18, tab.top + tab.height / 2, { steps: 4 });
    await t.sleep(400);
    t.check((await tools()).includes(".ge-handle"), "and the pointer on its first tab shows the database's handle again", JSON.stringify(await tools()));
    t.check(t.takeErrors().length === 0, "no errors on the page");
  },

  // 复制链接 of a record: the first row of its menu; the address of the record written in the click, its row named (one
  // step of undo, its notes kept); opened in the workbench, the document and the record's details; one its view does not
  // show opened too, with no count; one gone said so; a link to it from another document followed there.
  async databaseRecordLink(t) {
    const { page } = t;
    await t.agentEdit(pageOf("任务", `${PROSE("前文", 12)}\n    ${TASKS}\n    ${PROSE("后文", 4)}`));
    await t.open();
    await drawn(t);
    const origin = new URL(t.home()).origin;
    await page.browserContext().overridePermissions(origin, ["clipboard-read", "clipboard-write", "clipboard-sanitized-write"]);
    const spy = () => page.evaluate(() => {
      const write = navigator.clipboard.writeText.bind(navigator.clipboard);
      navigator.clipboard.writeText = (text) => {
        window.__wrote = { text, during: window.event?.type ?? null, active: navigator.userActivation?.isActive ?? null };
        return write(text);
      };
    });
    await spy();
    // Its row's menu (a right press on it): 复制链接 first, a line under it, then the two there were.
    await page.evaluate(() => document.querySelector('.doc-database-app [data-cell="1-0"]').scrollIntoView({ block: "center" }));
    await press(t, '.doc-database-app [data-cell="1-0"]', { button: "right" });
    const menu = await page.evaluate(() => [...document.querySelectorAll(".doc-database-app .popover > *")].map((node) => (node.classList.contains("menu-sep") ? "|" : node.textContent.trim())));
    t.check(menu.join(",") === "复制链接,|,创建副本,|,删除", "the record's menu: 复制链接 first, under it a line", JSON.stringify(menu));
    const before = await t.read();
    await press(t, ".doc-database-app .popover .menu-item", { words: "复制链接" });
    const wrote = await page.evaluate(() => window.__wrote ?? null);
    const named = new RegExp(`^${origin.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/#(.+)/([a-z][a-z0-9]{7})/([A-Za-z0-9_-]+)$`).exec(wrote?.text ?? "");
    // (Written while the menu's click is dispatched: the event then is the one the click sends the page, doc-database-link.)
    t.check(Boolean(named) && wrote.during === "doc-database-link" && wrote.active === true && named[1] === t.link("sample"), "the record's address, by the document's link, its database's block and its own id, written in the click itself", JSON.stringify({ wrote, link: t.link("sample") }));
    t.check(await waitFor(t, async () => (await t.status()).includes("已复制链接"), 3000), "it says so", await t.status());
    await t.settle();
    const [, , block, record] = named ?? [];
    let file = await t.read();
    const row = rowsOf(file).find((each) => each.cells[0] === "公式引擎");
    t.check(file.includes(`data-block-id="${block}"`) && row?.attrs === `data-record="${record}"` && row.cells[8] === "只做四则运算", "the file: the database's block id, the row's data-record, its notes kept", JSON.stringify({ row, block }));
    await page.evaluate(() => document.querySelector(".doc-database-app .tbl-wrap").focus());
    await t.combo("Control", "z");
    await t.settle();
    t.check(!(await t.read()).includes(`data-record="${record}"`), "one undo takes the row's id away again", rowsOf(await t.read()).map((each) => each.attrs).join(" "));
    // Copied again (an id again), opened as an address in the workbench: the document, at the record's details.
    await press(t, '.doc-database-app [data-cell="1-0"]', { button: "right" });
    await press(t, ".doc-database-app .popover .menu-item", { words: "复制链接" });
    const address = (await page.evaluate(() => window.__wrote ?? null))?.text ?? "";
    const id = /\/([A-Za-z0-9_-]+)$/.exec(address)?.[1];
    await t.settle();
    t.check((await t.read()).includes(`data-record="${id}"`), "copied again: the row named again", address);
    await page.goto("about:blank");
    await page.goto(address, { waitUntil: "load" });
    let frame = await frameOf(t);
    t.check(await waitFor(t, async () => (await detailsOf(frame))?.title === "公式引擎", 10000), "the address opens the document and the record's details", JSON.stringify(await detailsOf(frame)));
    // (Pictures in either scheme, the mouse out of the way.)
    const scheme = async (value) => {
      await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value }]);
      await page.mouse.move(700, 860);
      await t.sleep(800);
    };
    await scheme("light");
    await shoot(t, "record-link-light");
    await scheme("dark");
    await shoot(t, "record-link-dark");
    // Over the whole page in the workbench: the document's frame covered, the workbench's bars as they were.
    await frame.evaluate(() => document.querySelector('.doc-database-app .peek-nav [data-tool="close"]')?.click());
    await t.sleep(500);
    await press(t, ".doc-database-app .tool-full", { target: frame });
    const inFrame = await fullLook(frame);
    t.check(inFrame.full && inFrame.covers, "over the whole page in the workbench: the document's frame covered", JSON.stringify(inFrame));
    await scheme("dark");
    await shoot(t, "full-dark");
    await scheme("light");
    await shoot(t, "full-light");
    await frame.evaluate(() => document.querySelector(".doc-database-app .tool-full").click());
    await t.sleep(300);

    // One its view does not show (a search leaves 日历视图 alone): its details all the same, no record before or after, no count.
    await t.open();
    await drawn(t);
    await press(t, ".doc-database-app .tool-search");
    await t.type("日历");
    await t.sleep(300);
    await page.evaluate((place) => { location.hash = place; }, `${block}/${id}`);
    t.check(await waitFor(t, async () => (await detailsOf(page))?.title === "公式引擎", 5000), "a record the view does not show opens too", JSON.stringify(await detailsOf(page)));
    const out = await detailsOf(page);
    t.check(out && !out.prev && !out.next && out.count === null, "with no record before or after it and no count", JSON.stringify(out));
    await t.press("Escape");
    await t.sleep(200);

    // Another document's link to it (as a file writes it), followed: there, at the record's details.
    t.newReport("other", "另一篇");
    const relative = path.relative(path.dirname(t.path("other")), t.path("sample")).split(path.sep).join("/");
    await t.agentEdit(pageOf("另一篇", `<p>看<a href="${relative}#${block}/${id}">公式引擎那条记录</a>。</p>`), "other");
    await page.goto("about:blank");
    await page.goto(`${origin}/#${t.link("other")}`, { waitUntil: "load" });
    frame = await frameOf(t);
    await press(t, "main a", { target: frame, words: "公式引擎那条记录" });
    t.check(await waitFor(t, async () => {
      const shown = await frameOf(t);
      return (await detailsOf(shown))?.title === "公式引擎";
    }, 15000), "a link to it from another document opens it", "");

    // The record gone (the Agent took its row out): its address opens the document, saying so.
    await t.agentEdit((text) => text.replace(new RegExp(`<tr data-record="${id}">[\\s\\S]*?</tr>`), ""));
    await page.goto("about:blank");
    await page.goto(address, { waitUntil: "load" });
    frame = await frameOf(t);
    t.check(await waitFor(t, async () => (await page.evaluate(() => document.querySelector(".toast.show")?.textContent ?? "")).includes("这条记录已经不在了。"), 10000), "a record that is gone: said, the document open", await page.evaluate(() => document.querySelector(".toast.show")?.textContent ?? ""));
    t.check(!(await detailsOf(frame)), "no details open");
  },

  // An export follows a link to a record: its address with #<block id>/<record id> opens the record's details, read only, as
  // a click on such a link does.
  async databaseRecordLinkExport(t) {
    const { page } = t;
    const marked = TASKS.replace('<div class="doc-database">', '<div class="doc-database" data-block-id="tasksdbx">').replace("<tr><td>公式引擎</td>", '<tr data-record="formula"><td>公式引擎</td>');
    await t.agentEdit(pageOf("任务", `<p>看<a href="#tasksdbx/formula">公式引擎那条记录</a>。</p>\n    ${PROSE("前文", 20)}\n    ${marked}\n    ${PROSE("后文", 5)}\n    <p data-block-id="lastpara">最后一段。</p>`));
    const url = t.exportReport();
    const errors = [];
    const listen = (message) => { if (message.type() === "error") errors.push(message.text()); };
    page.on("console", listen);
    page.on("pageerror", (error) => errors.push(error.message));
    try {
      await page.goto(`${url}#tasksdbx/formula`, { waitUntil: "load" });
      await page.waitForSelector(".doc-database-app .db-head", { timeout: 15000 });
      t.check(await waitFor(t, async () => (await detailsOf(page))?.title === "公式引擎", 5000), "the export's address with the record's place: its details open", JSON.stringify(await detailsOf(page)));
      const there = await page.evaluate(() => ({ fields: document.querySelectorAll(".doc-database-app textarea:not([readonly])").length, top: Math.round(document.querySelector(".doc-database").getBoundingClientRect().top), sight: innerHeight }));
      t.check(there.fields === 0 && there.top < there.sight, "read only, the database in sight", JSON.stringify(there));
      await t.press("Escape");
      await t.sleep(300);
      await page.evaluate(() => scrollTo(0, 0));
      await page.evaluate(() => { location.hash = ""; });
      await t.sleep(200);
      await press(t, 'main a[href="#tasksdbx/formula"]');
      t.check(await waitFor(t, async () => (await detailsOf(page))?.title === "公式引擎", 5000), "a click on a link to it opens it too", JSON.stringify(await detailsOf(page)));
      await t.press("Escape");
      await t.sleep(200);
      await page.evaluate(() => { location.hash = "#tasksdbx/nobody"; });
      await t.sleep(400);
      t.check(!(await detailsOf(page)), "a record it has no row for: no details", "");
      // Over the whole page, an address of a block outside it: the page back first, at that block.
      await press(t, ".doc-database-app .tool-full");
      const over = (await fullLook(page)).full;
      await page.evaluate(() => { location.hash = "#lastpara"; });
      await t.sleep(400);
      const after = await page.evaluate(() => ({ root: document.documentElement.classList.contains("doc-database-full"), full: Boolean(document.querySelector(".doc-database-app.is-full")), top: Math.round(document.querySelector('[data-block-id="lastpara"]').getBoundingClientRect().top), sight: innerHeight }));
      t.check(over && !after.root && !after.full && after.top >= 0 && after.top < after.sight, "over the whole page, an address of a block outside it: the page back, at the block", JSON.stringify({ over, after }));
      t.check(errors.length === 0, "nothing failed on its console", errors.join("\n"));
    } finally {
      page.off("console", listen);
    }
  },
};
