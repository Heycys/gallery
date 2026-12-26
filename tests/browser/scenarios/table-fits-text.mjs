// A table whose columns the reader sized to stand in the text stands in it whatever narrows the text (the user's 2026-12-26:
// 明明可以刚好铺满放得下，不知道为什么就是触发了宽表的左右滚动; src/render/kit/tables/given.js, src/editor/page/table/fitting.mjs).
// The widths 96+226+130+130+130 come to the text's 712px; a scrollbar and the outline left it 704.77, and the table scrolled.
// tableFitsText        read in a browser that draws its scrollbars, at many window widths: a table of 712px fills the text and
//                      never scrolls while its columns have room for what they hold, its width following the text's without a step,
//                      a number, a short field and a word never broken; one of 900px as far past the text at every width; a
//                      正文宽度 of 偏宽's 776; the file's widths never written.
// tableFitsTextResize  the same table shown narrowed in a small window (a split view's too, where its columns are all at their
//                      least), its columns sized there: the edge stays under the pointer all the way, past the text too, no
//                      other column jumping, and where it was let go; the other columns' widths in the file as they were, a wide
//                      window the table the reader sized; the right border, 按内容调整, 均分列宽, Esc and undo; in a 分栏, whose
//                      own width is the text there, a table made wider than its column.
// GALLERY_TABLE_FITS_SHOTS=<folder>: pictures of the first at a few widths.
import path from "node:path";

const SHOTS = process.env.GALLERY_TABLE_FITS_SHOTS ?? "";
const table = (widths, heads, rows, frame = "") => `<div class="doc-table-wrap"${frame}><table class="doc-table"><thead><tr>${heads.map((head, c) => `<th style="--doc-column-width: ${widths[c]}px">${head}</th>`).join("")}</tr></thead><tbody>${rows.map((row) => `<tr>${row.map((cell) => `<td>${cell}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
const REPORT = [96, 226, 130, 130, 130];
const HEADS = ["版本", "改了什么", "一次通过率", "平均耗时", "单次成本"];
const ROWS = [["第一版", "先读需求，再写代码，最后自己跑一遍测试", "62.4%", "4 分 10 秒", "0.38 元"], ["第二版", "把测试提到前面，失败的先看日志再改", "71.0%", "3 分 25 秒", "0.31 元"], ["第三版", "换了更小的模型来写说明", "70.6%", "2 分 58 秒", "0.19 元"]];
const PLAN = [["早上故宫，中午在附近吃饭，下午景山看全景", "八达岭长城一整天，晚上回城吃涮羊肉", "国家博物馆和天坛，傍晚前门走走", "颐和园划船，下午去机场"], ["地铁 1 号线", "高铁 40 分钟", "地铁 2 号线", "地铁 4 号线"]];

// What stands in the table `index` now: the text's room, the page's text at its full width, the frame, the table, its columns
// (the first row's cells), how far it scrolls, how many lines each cell of the first body row takes, and its strips' cells.
const measured = (index) => {
  const wrap = document.querySelectorAll("main .doc-table-wrap")[index];
  const cells = [...wrap.querySelector("tr").cells].map((cell) => cell.getBoundingClientRect());
  const lines = (cell) => { const range = document.createRange(); range.selectNodeContents(cell); return new Set([...range.getClientRects()].filter((rect) => rect.width > 0).map((rect) => Math.round(rect.top))).size; };
  return {
    room: wrap.parentElement.getBoundingClientRect().width, frame: wrap.getBoundingClientRect().width, table: wrap.querySelector("table").getBoundingClientRect().width,
    widths: cells.map((cell) => Math.round(cell.width * 100) / 100), over: wrap.scrollWidth - wrap.clientWidth, fades: Boolean(wrap.querySelector(":scope > .doc-scrollbars[data-more]")),
    lines: [...wrap.querySelectorAll("tr")].map((row) => [...row.cells].map(lines)), left: cells[0].left,
  };
};
const near = (a, b, by = 1) => Math.abs(a - b) <= by;
const sum = (values) => values.reduce((total, value) => total + value, 0);

export async function tableFitsText(t, { filledStarter }) {
  t.newReport("fits", "放得下的表格");
  const starter = await t.read("fits");
  const body = `<p>工作汇报的表格。</p>${table(REPORT, HEADS, ROWS)}<p>北京旅行的表格。</p>${table([178, 178, 178, 178], ["第一天", "第二天", "第三天", "第四天"], PLAN)}<p>有意拖宽的表格。</p>${table([300, 300, 300], ["甲", "乙", "丙"], [["一", "二", "三"]])}<p>${"正文。".repeat(40)}</p>${Array.from({ length: 30 }, (_, n) => `<p>第 ${n + 1} 段。</p>`).join("")}`;
  await t.write(filledStarter(starter, body), "fits");
  const before = await t.read("fits");
  await t.withScrollbars(async (page) => {
    await page.setViewport({ width: 1536, height: 730, deviceScaleFactor: 1.25 });
    await page.goto(t.url("fits"), { waitUntil: "load" });
    await page.waitForFunction(() => document.querySelectorAll("main .doc-table--auto").length === 3, { timeout: 20000 });
    const at = async (width, height = 730, scale = 1.25) => {
      await page.setViewport({ width, height, deviceScaleFactor: scale });
      await page.evaluate(() => new Promise((resolve) => setTimeout(() => requestAnimationFrame(() => requestAnimationFrame(resolve)), 60)));
      if (SHOTS && [1536, 1000, 700, 390].includes(width)) await page.screenshot({ path: path.join(SHOTS, `fits-${width}.png`) });
      return { width, tables: [await page.evaluate(measured, 0), await page.evaluate(measured, 1), await page.evaluate(measured, 2)] };
    };
    const swept = [];
    for (let width = 1536; width >= 340; width -= width > 860 ? 52 : 12) swept.push(await at(width));
    const rooms = swept.map((each) => each.tables[0].room);
    const inside = swept.filter((each) => each.tables[0].room < 711 && each.tables[0].room > 660);
    t.check(Math.max(...rooms) >= 711.5 && inside.length >= 2, "the sweep reads the text at its full width and a little narrower", JSON.stringify(rooms.map((room) => Math.round(room))));
    const bad = (index, least) => swept.filter(({ tables }) => tables[index].room >= least && (tables[index].over > 0 || tables[index].fades || !near(tables[index].table, Math.min(712, tables[index].room), 0.5)));
    t.check(bad(0, 560).length === 0, "a table of 712px (a report's): it fills the text, nothing to scroll, down to 560px of text", JSON.stringify(bad(0, 560).map(({ width, tables }) => ({ width, ...tables[0] }))));
    t.check(bad(1, 641).length === 0, "a table of 4 × 178px (a trip's): the same down to what its prose reads well at", JSON.stringify(bad(1, 641).map(({ width, tables }) => ({ width, ...tables[1] }))));
    const steps = swept.slice(1).map((each, index) => ({ from: swept[index].width, to: each.width, by: [0, 1].map((n) => Math.abs(each.tables[n].table - swept[index].tables[n].table)), room: Math.abs(each.tables[0].room - swept[index].tables[0].room) }));
    t.check(steps.every(({ by, room }) => by.every((change) => change <= room * 1.4 + 1)), "its width follows the text's without a step", JSON.stringify(steps.filter(({ by, room }) => !by.every((change) => change <= room * 1.4 + 1))));
    const broken = swept.filter(({ tables }) => tables[0].lines.some((row) => [0, 2, 3, 4].some((c) => row[c] > 1)));
    t.check(broken.length === 0, "a number, a short field and their headers stay on one line at every width", JSON.stringify(broken.map(({ width, tables }) => ({ width, widths: tables[0].widths, lines: tables[0].lines }))));
    const narrowest = swept.at(-1);
    t.check(narrowest.tables[0].over > 0 && narrowest.tables[0].table < 640 && narrowest.tables[0].fades, "in a phone's width the columns are at their least and the rest scrolls", JSON.stringify(narrowest.tables[0]));
    t.check(swept[0].tables[2].widths.every((width) => near(width, 300, 0.1)), "a table of 900px in the text at its full width: as the reader gave it", JSON.stringify(swept[0].tables[2]));
    const wide = swept.filter(({ tables }) => !near(tables[2].over, 188, 1) || !tables[2].widths.every((width) => near(width, tables[2].widths[0], 0.1)));
    t.check(wide.length === 0, "it scrolls as far at every width: 188px past the text", JSON.stringify(wide.map(({ tables }) => tables[2])));
    // 正文宽度 偏宽: the page's text is 776px, and so is the table sized to fill it.
    await t.write(before.replace(/--doc-column-width: 226px/, "--doc-column-width: 290px"), "fits");
    await t.writeFacts({ look: { width: "wide" } }, "fits");
    await t.sleep(400); // the watcher has told the server: no page kept of the look before
    await page.setViewport({ width: 1536, height: 730, deviceScaleFactor: 1.25 });
    await page.goto(t.url("fits"), { waitUntil: "load" });
    await page.waitForFunction(() => document.querySelectorAll("main .doc-table--auto").length === 3 && document.documentElement.getAttribute("data-doc-measure") === "wide", { timeout: 20000 });
    const wider = [];
    for (let width = 1536; width >= 700; width -= 44) wider.push(await at(width));
    const past = wider.filter(({ tables }) => tables[0].over > 0 || !near(tables[0].table, Math.min(776, tables[0].room), 0.5));
    t.check(Math.max(...wider.map((each) => each.tables[0].room)) >= 775.5 && past.length === 0, "a document of 偏宽 text (776px): its table of 776px alike", JSON.stringify({ rooms: wider.map((each) => Math.round(each.tables[0].room)), past: past.map(({ tables }) => tables[0]) }));
  });
  await t.write(before, "fits");
  t.check((await t.read("fits")) === before, "the file's widths as written");
}

export async function tableFitsTextResize(t, { filledStarter, checkOverlays, openBlockMenu, clickRow }) {
  t.newReport("fitsdrag", "窄窗口里调列宽");
  const starter = await t.read("fitsdrag");
  await t.write(filledStarter(starter, `<p>表格之前。</p>${table(REPORT, HEADS, ROWS)}<p>末尾。</p>`), "fitsdrag");
  const { page } = t;
  await page.setViewport({ width: 1280, height: 800 });
  await t.open("fitsdrag");
  const saved = async () => [...(await t.read("fitsdrag")).matchAll(/--doc-column-width: ([\d.]+)px/g)].map((match) => Number(match[1]));
  const now = () => page.evaluate(measured, 0);
  const windowAt = async (width) => { await page.setViewport({ width, height: 800 }); await t.sleep(400); return now(); };
  const wideState = await now();
  // A window that leaves the text `room` px: found between one too narrow and one where it is at its full width.
  const narrowTo = async (room) => {
    let [low, high] = [500, 1280];
    let state = null;
    while (high - low > 1) {
      const width = Math.round((low + high) / 2);
      state = await windowAt(width);
      if (Math.abs(state.room - room) <= 1) return state;
      if (state.room > room) high = width; else low = width;
    }
    return state;
  };
  const stripOf = async (index) => {
    await t.caret("表格之前");
    // The last column's in a table wider than the text: its frame scrolled to its end first.
    const cell = await page.evaluate((index) => {
      const wrap = document.querySelector("main .doc-table-wrap");
      const last = index === wrap.querySelector("tr").cells.length - 1;
      wrap.scrollLeft = last ? wrap.scrollWidth : 0;
      const rect = wrap.querySelector("tbody tr").cells[last ? index : 1].getBoundingClientRect();
      return { last, x: rect.left + 12, y: rect.top + 12 };
    }, index);
    await t.sleep(100);
    await page.mouse.move(cell.x, cell.y, { steps: 2 });
    await t.sleep(150);
    return page.evaluate((index) => { const rect = [...document.querySelectorAll(".ge-tcol")].at(index).getBoundingClientRect(); return { x: rect.left + 4, y: rect.top + rect.height / 2 }; }, cell.last ? -1 : index);
  };
  const edgeOf = (state, index) => state.left + sum(state.widths.slice(0, index + 1));
  // The strip of column `index` dragged through `ways` (px from the press), measured at each, then let go (or Esc).
  const drag = async (index, ways, { escape = false } = {}) => {
    const press = await stripOf(index);
    const start = await now();
    await page.mouse.move(press.x, press.y, { steps: 2 });
    await t.sleep(80);
    await page.mouse.down();
    const steps = [];
    for (const by of ways) {
      await page.mouse.move(press.x + by, press.y, { steps: 3 });
      await t.sleep(60);
      const state = await now();
      steps.push({ by, off: Math.round((edgeOf(state, index) - edgeOf(start, index) - by) * 100) / 100, table: state.table, over: state.over, widths: state.widths });
    }
    const held = await now();
    if (escape) await page.keyboard.press("Escape");
    await page.mouse.up();
    await t.sleep(250);
    await t.settle();
    return { start, steps, held, after: await now() };
  };
  const undo = async () => { await t.combo("Control", "z"); await t.settle(); };
  t.check(near(wideState.room, 712, 0.5) && near(wideState.table, 712, 0.5), "the window's text at its full width, the table filling it", JSON.stringify(wideState));

  for (const room of [704, 620, 480]) {
    const state = await narrowTo(room);
    const least = room === 480; // a split view's: the columns all at their least, the table a little wider than the text
    t.check(near(state.room, room, 1) && (least ? state.over > 0 && state.over < 40 : near(state.table, state.room, 0.5) && state.over <= 0), `${room}px of text: the table narrowed ${least ? "as far as its columns go" : "to it, nothing to scroll"}`, JSON.stringify(state));
    // A middle column, both ways, the table filling the text: the line under the pointer, let go where it was held.
    const middle = await drag(1, [-6, -14, -30, -14, 0, -22]);
    let file = await saved();
    t.check(middle.steps.every((step) => Math.abs(step.off) <= 0.75) && middle.held.widths.every((width, c) => near(width, middle.after.widths[c], 0.3)),
      `${room}: the second column's edge dragged left and back: under the pointer all along, and nothing moves when it is let go`, JSON.stringify(middle));
    t.check([0, 2, 3, 4].every((c) => file[c] === REPORT[c]) && file[1] < REPORT[1] - 20, `${room}: the other columns' widths in the file as they were, the dragged one's at the text's full width`, JSON.stringify({ file, shown: middle.after.widths }));
    const wide = await windowAt(1280);
    t.check(wide.widths.every((width, c) => near(width, file[c], 0.1)) && wide.over <= 0, `${room}: the window wide again: each column as the file has it, in the proportions the reader sized`, JSON.stringify({ wide, file }));
    await undo();
    t.check(JSON.stringify(await saved()) === JSON.stringify(REPORT), `${room}: one undo, the widths as they were`, JSON.stringify(await saved()));
    await narrowTo(room);

    // Wider, past the text: every 4px under the pointer, no other column jumping, the table as much wider; let go, the
    // file has that column alone wider, by about as far as it was dragged, and no word of the others broken in a wide window.
    for (const index of [1, 2]) {
      const past = await drag(index, Array.from({ length: 30 }, (_, n) => (n + 1) * 4));
      file = await saved();
      const seen = [past.start, ...past.steps];
      const jumps = past.steps.filter((step, n) => step.widths.some((width, c) => c !== index && Math.abs(width - seen[n].widths[c]) > 7) || step.table - seen[n].table > 24);
      t.check(past.steps.every((step) => Math.abs(step.off) <= 0.75) && jumps.length === 0 && past.steps.at(-1).over > 110 && past.held.widths.every((width, c) => near(width, past.after.widths[c], 0.3)),
        `${room}: column ${index + 1} dragged 120px right, past the text: its edge under the pointer all along, no other column jumping, nothing moves when it is let go`, JSON.stringify({ off: past.steps.map((step) => step.off), jumps, held: past.held.widths, after: past.after.widths }));
      const back = await windowAt(1280);
      t.check(file.every((width, c) => c === index || width === REPORT[c]) && file[index] - REPORT[index] >= 119 && file[index] - REPORT[index] <= 180 && back.lines.every((row) => [0, 2, 3, 4].every((c) => row[c] === 1)),
        `${room}: that column alone wider in the file, by about as far; a wide window: numbers and short fields each on one line`, JSON.stringify({ file, back }));
      await undo();
      await narrowTo(room);
    }

    // Esc.
    const cancelled = await drag(2, [-20, 24], { escape: true });
    t.check(JSON.stringify(await saved()) === JSON.stringify(REPORT) && cancelled.after.widths.every((width, c) => near(width, cancelled.start.widths[c], 0.2)), `${room}: Esc: as it was`, JSON.stringify(cancelled));

    // The right border: out of the text's edge the table is as much wider at once, the other columns' widths in the file as
    // they were.
    const outward = await drag(4, [12, 40, 80]);
    file = await saved();
    t.check(outward.steps.every((step) => Math.abs(step.off) <= 0.75 && near(step.table, outward.start.table + step.by, 1)) && near(sum(file), 712 + 80, 0.6) && file.slice(0, 4).every((width, c) => width === REPORT[c]),
      `${room}: the right border 80px out: the table that much wider, here and in the file`, JSON.stringify({ outward, file }));
    await undo();
    if (least) continue; // no edge of the text to snap to: the table is wider than it

    // Held at the text's edge a few px either way and nothing written; 50px in, as dragged.
    const border = await drag(4, [-3, 5]);
    t.check(border.steps.every((step) => near(step.table, border.start.room, 0.5)) && JSON.stringify(await saved()) === JSON.stringify(REPORT), `${room}: the right border moved a few px: the table still fills the text, nothing written`, JSON.stringify(border));
    const short = await drag(4, [-10, -50]);
    file = await saved();
    t.check(short.steps.every((step) => Math.abs(step.off) <= 0.75) && near(short.after.table, short.start.room - 50, 1) && short.start.widths.slice(0, 4).every((width, c) => near(width, short.after.widths[c], 0.6)),
      `${room}: the right border 50px in: that much narrower, the other columns as they show`, JSON.stringify({ short, file }));
    // And out again: snapped to the text's edge, the file's widths fill the page.
    const out = await drag(4, [30, 47]);
    file = await saved();
    t.check(near(out.after.table, out.after.room, 0.5) && near(sum(file), 712, 0.1), `${room}: brought back to the text's edge: it fills the text, and the page at its full width`, JSON.stringify({ out, file }));
    await undo();
    await undo();
    t.check(JSON.stringify(await saved()) === JSON.stringify(REPORT), `${room}: two undos, the widths as they were`, JSON.stringify(await saved()));
  }

  // 按内容调整 (a double click on a strip) and 均分列宽 in the narrowed table.
  await narrowTo(620);
  const prose = await stripOf(1);
  await page.mouse.move(prose.x, prose.y, { steps: 2 });
  await page.mouse.click(prose.x, prose.y, { count: 2 });
  await t.sleep(250);
  await t.settle();
  const fitted = await now();
  t.check(fitted.lines.every((row) => row[1] === 1) && [0, 2, 3, 4].every((c) => near(fitted.widths[c] / fitted.widths[2], REPORT[c] / REPORT[2], 0.35)), "a double click: the column as wide as its words, on one line", JSON.stringify({ fitted, file: await saved() }));
  await undo();
  await openBlockMenu(t, "main .doc-table-wrap");
  await clickRow(t, "均分列宽");
  await t.settle();
  const even = await saved();
  const evened = await now();
  t.check(even.length === 5 && even.every((width) => near(width, 142.4, 0.05)) && near(evened.table, evened.room, 0.5) && evened.over <= 0, "均分列宽: an equal share of the page's width each, the table still filling the text", JSON.stringify({ even, evened }));
  await t.press("Escape");
  await undo();
  t.check(JSON.stringify(await saved()) === JSON.stringify(REPORT), "one undo: the widths as they were", JSON.stringify(await saved()));
  await page.setViewport({ width: 1280, height: 800 });

  // 分栏: a column's own width is the text there. A table made wider than its column stays so (the text at its full width);
  // its right border goes past the column at once, and in a narrower window it goes past it by as much.
  t.newReport("fitscolumn", "分栏里调列宽");
  const columns = (inner) => `<div class="doc-columns"><div class="doc-column">${inner}</div><div class="doc-column"><p>右边一段话。</p></div></div>`;
  await t.write(filledStarter(await t.read("fitscolumn"), `<p>表格之前。</p>${columns(table([110, 110, 126], ["甲", "乙", "丙"], [["一", "2,000", "丙"], ["二", "20", "丁"]]))}${columns(table([200, 200, 200], ["甲", "乙", "丙"], [["一", "二", "三"]]))}<p>末尾。</p>`), "fitscolumn");
  await t.open("fitscolumn");
  const second = await page.evaluate(measured, 1);
  t.check(near(second.room, 346, 0.5) && near(second.table, 600, 0.5) && near(second.over, 254, 1), "a table of 600px in a column of 346: as given, and it scrolls", JSON.stringify(second));
  const inFile = async () => [...(await t.read("fitscolumn")).matchAll(/--doc-column-width: ([\d.]+)px/g)].map((match) => Number(match[1])).slice(0, 3);
  for (const width of [1280, 740]) {
    const start = await windowAt(width);
    const out = await drag(2, [12, 40, 90]);
    const given = await inFile();
    t.check(near(start.table, start.room, 0.5) && out.steps.every((step) => Math.abs(step.off) <= 0.75 && near(step.table, start.room + step.by, 1)) && near(sum(given), 346 + 90, 1),
      `a column of ${Math.round(start.room)}px, the table filling it: its right border 90px out, the table that much wider all along`, JSON.stringify({ start, out, given }));
    await undo();
  }
  await page.setViewport({ width: 1280, height: 800 });
  await checkOverlays(t, "nothing stray at the end");
}
