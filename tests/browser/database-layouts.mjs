// Browser scenarios of a database's layouts of cards (render/kit/database/views/: board, list, gallery,
// calendar), spread into scenarios.mjs: each drawn with nothing written as it shows, in Gallery's colors light
// and dark, in Chinese and English; a board's card dragged within and across columns (its cell and its place one
// step of undo), a column dragged (the options' order), renamed, a new one; a calendar's item dragged to another
// day and one dragged out of 未排期 (its date written); a card and a line opening their record, the round + making one.
import fs from "node:fs/promises";
import path from "node:path";
import { SAMPLE } from "../fixtures/database/sample.mjs";
import { TASKS } from "./database.mjs";
import { STARTER_AREA } from "./scenarios/sidebar-places.mjs";

// GALLERY_TEST_SHOTS=<folder> keeps the pictures the scenarios take (none taken without it).
const SHOTS = process.env.GALLERY_TEST_SHOTS || null;

const pageOf = (title, body) => (text) => text.replace(/<script>[\s\S]*?<\/script>/g, "<script></script>").replace(/<main([^>]*)>[\s\S]*<\/main>/, `<main$1>
    <header class="doc-header"><h1 class="doc-title">${title}</h1></header>
    ${body}
  </main>`);

// TASKS with a view of each layout of cards besides its table and board.
const BOARD = '{ "id": "v2", "name": "推进看板", "layout": "board", "boardBy": "status" }';
const ALL = TASKS.replace(BOARD, `${BOARD},
          { "id": "v3", "name": "日历", "layout": "calendar", "dateBy": "due" },
          { "id": "v4", "name": "清单", "layout": "list" },
          { "id": "v5", "name": "卡片", "layout": "gallery" }`);

const jsonIn = (text) => {
  const script = /<div class="doc-database"[\s\S]*?<script type="application\/json">([\s\S]*?)<\/script>/.exec(text)?.[1];
  return script ? JSON.parse(script) : null;
};
const databaseIn = (text) => (/<div class="doc-database"[\s\S]*?<\/div>/.exec(text)?.[0] ?? "").replace(/\s+/g, " ");
const rowsIn = (text) => [...(/<tbody>([\s\S]*?)<\/tbody>/.exec(databaseIn(text))?.[1] ?? "").matchAll(/<tr>([\s\S]*?)<\/tr>/g)].map((row) => [...row[1].matchAll(/<td>([\s\S]*?)<\/td>/g)].map((cell) => cell[1]));
const optionsIn = (text, column) => jsonIn(text)?.columns.find((each) => each.id === column)?.options.map((option) => option.name);
const boardIn = (text) => jsonIn(text)?.views.find((view) => view.id === "v2");

async function shoot(t, name) {
  if (!SHOTS) return;
  await fs.mkdir(SHOTS, { recursive: true });
  await t.page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
}

// The database at the window's top, so that a picture shows it.
async function toTop(t) {
  await t.page.evaluate(() => {
    const host = document.querySelector(".doc-database");
    window.scrollBy(0, host.getBoundingClientRect().top - 16);
  });
  await t.sleep(120);
}

// The document's theme and the UI's language (the kit reads them as it draws).
async function look(t, theme, language) {
  await t.page.evaluate((theme, language) => {
    document.documentElement.setAttribute("data-doc-theme", theme);
    document.documentElement.setAttribute("data-ge-language", language);
    dispatchEvent(new Event("doc-theme-change"));
  }, theme, language);
  await t.sleep(150);
}

// The database drawn and ready to take edits.
async function drawn(t) {
  await t.page.waitForFunction(() => document.querySelector(".doc-database-app .db-head") && document.documentElement.hasAttribute("data-ge-editing"), { polling: 50, timeout: 15000 });
  await t.sleep(200);
}

// The view at `index` shown (its tab clicked); the views' names change with the language, their order does not.
async function showView(t, index) {
  await t.page.evaluate((index) => [...document.querySelectorAll(".doc-database-app .tab")][index].click(), index);
  await t.sleep(250);
}

// Where an element (the first a selector finds, or whose words hold `words`) stands: its middle, or a point `dx`, `dy` in from its top left.
async function spot(t, selector, { words = null, dx = null, dy = null } = {}) {
  const box = await t.page.evaluate((selector, words) => {
    const node = [...document.querySelectorAll(selector)].find((each) => !words || each.textContent.includes(words));
    if (!node) return null;
    node.scrollIntoView({ block: "nearest", inline: "nearest" });
    const rect = node.getBoundingClientRect();
    return { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
  }, selector, words);
  if (!box) throw new Error(`nothing found by ${selector}${words ? ` holding ${words}` : ""}`);
  return { x: box.left + (dx ?? box.width / 2), y: box.top + (dy ?? box.height / 2) };
}

// A press at `from`, the pointer moved to `to` in steps, let go (`shot`: a picture taken just before).
async function dragFrom(t, from, to, steps = 14, shot = null) {
  const { page } = t;
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  for (let step = 1; step <= steps; step++) await page.mouse.move(from.x + ((to.x - from.x) * step) / steps, from.y + ((to.y - from.y) * step) / steps);
  await t.sleep(120);
  if (shot) await shoot(t, shot);
  await page.mouse.up();
  await t.sleep(250);
}

// Undo with the focus on the database's head (the page's undo).
async function undo(t) {
  await t.page.evaluate(() => { const head = document.querySelector(".doc-database-app .db-head"); head.setAttribute("tabindex", "-1"); head.focus(); });
  await t.combo("Control", "z");
  await t.settle();
}

// The calendar's month made 2026年11月 (its head's back and forward pressed), whatever today is.
async function november(t) {
  for (let step = 0; step < 60; step++) {
    const now = await t.page.evaluate(() => document.querySelector(".doc-database-app .cal-title")?.textContent ?? "");
    const [year, month] = (now.match(/\d+/g) ?? []).map(Number);
    if (year === 2026 && month === 11) return;
    const back = year * 12 + month > 2026 * 12 + 11;
    await t.page.evaluate((back) => document.querySelectorAll(".doc-database-app .cal-head .icon-btn")[back ? 0 : 1].click(), back);
    await t.sleep(60);
  }
  throw new Error("the calendar never showed 2026年11月");
}

// A color as the page computes it (rgb(), or color(srgb …) of a color-mix), as [r, g, b, alpha] of 0–255 and 0–1.
const rgbOf = (said) => {
  const numbers = (said.match(/[\d.]+/g) ?? []).map(Number);
  if (said.startsWith("color(")) return [...numbers.slice(0, 3).map((value) => Math.round(value * 255)), numbers[3] ?? 1];
  return [...numbers.slice(0, 3), numbers[3] ?? 1];
};
const near = (got, want, by = 2) => want.every((value, at) => Math.abs(got[at] - value) <= (at === 3 ? 0.02 : by));

// The title of the record open in its details (its field's words), or null where none is open.
const peekTitle = (t) => t.page.evaluate(() => {
  const peek = document.querySelector(".doc-database-app .peek, .doc-database-pages[data-doc-peek]");
  if (!peek) return null;
  const field = peek.querySelector("textarea, input");
  return `${field?.value ?? ""} ${peek.textContent}`;
});

export const databaseLayoutScenarios = {
  // Each layout of cards drawn from a database as a team writes one (the sample's board, calendar, list and
  // wall of cards): its parts there, nothing written as it shows or as the reader goes from one to another, in
  // Gallery's colors (a board's column its option's fill, a card the floating fill, its pills each its option's
  // mark and ink) light and dark, its words in English where the UI speaks it.
  async databaseLayoutsShown(t) {
    const { page } = t;
    await t.agentEdit(pageOf("产品迭代任务", `<p>前文</p>\n    ${SAMPLE}\n    <p>后文</p>`));
    await t.open();
    await drawn(t);
    await t.settle();
    await look(t, "light", "zh");
    const before = await t.read();
    const layouts = [[1, "board"], [3, "calendar"], [5, "list"], [6, "gallery"]];
    const seen = {};
    for (const [index, name] of layouts) {
      await showView(t, index);
      seen[name] = await page.evaluate(() => ({
        columns: [...document.querySelectorAll(".doc-database-app .board-col")].map((column) => `${column.querySelector(".board-name").textContent}:${column.querySelectorAll(".card").length}`),
        days: document.querySelectorAll(".doc-database-app .cal-day").length,
        undated: document.querySelector(".doc-database-app .cal-head > .btn")?.textContent ?? "",
        lines: document.querySelectorAll(".doc-database-app .list-row").length,
        cards: document.querySelectorAll(".doc-database-app .gallery > .card").length,
        later: document.querySelectorAll(".doc-database-app .db-later").length,
      }));
    }
    t.check(JSON.stringify(seen.board.columns) === JSON.stringify(["待开始:6", "进行中:5", "评审中:3", "已完成:4"]), "the board: a column per option in their order, the records in each", JSON.stringify(seen.board));
    t.check(seen.calendar.days >= 28 && seen.calendar.days % 7 === 0 && seen.calendar.undated.includes("2"), "the calendar: whole weeks, two records with no date under 未排期", JSON.stringify(seen.calendar));
    t.check(seen.list.lines === 18 && seen.gallery.cards === 18, "the list and the wall of cards: a line and a card per record", JSON.stringify([seen.list, seen.gallery]));
    t.check(Object.values(seen).every((each) => each.later === 0), "no placeholder left");
    await t.sleep(400);
    t.check((await t.state()) === "saved" && (await t.read()) === before, "showing them writes nothing");
    // Gallery's colors, light and dark: 进行中's column a pale lane of no color, a card on it white (a dark gray in the
    // dark), the P0 pill on it the red fill, its words of the red's hue.
    const colors = () => page.evaluate(() => {
      const column = [...document.querySelectorAll(".doc-database-app .board-col")].find((node) => node.textContent.includes("进行中"));
      const card = [...column.querySelectorAll(".card")].find((node) => node.textContent.includes("公式引擎"));
      const pill = [...card.querySelectorAll(".pill")].find((node) => node.textContent === "P0");
      const style = (node, property) => getComputedStyle(node)[property];
      return { column: style(column, "backgroundColor"), card: style(card, "backgroundColor"), pill: style(pill, "backgroundColor"), ink: style(pill, "color"), more: style(document.querySelector(".doc-database-app .card-more"), "boxShadow") };
    });
    await showView(t, 1);
    const light = await colors();
    const lightOk = near(rgbOf(light.column), [247, 247, 245, 1]) && near(rgbOf(light.card), [255, 255, 255, 1]) && near(rgbOf(light.pill), [252, 233, 231]) && rgbOf(light.ink)[0] > rgbOf(light.ink)[2] + 40 && light.more === "none";
    t.check(lightOk, "light: a pale lane, a white card, the red fill with red words, the card's ··· with no shadow", JSON.stringify(light));
    await look(t, "dark", "zh");
    const dark = await colors();
    const darkOk = near(rgbOf(dark.column), [31, 31, 31, 1]) && near(rgbOf(dark.card), [38, 38, 38, 1]) && near(rgbOf(dark.pill), [80, 44, 41]) && rgbOf(dark.ink)[0] > rgbOf(dark.ink)[2] + 40;
    t.check(darkOk, "dark: a dark lane, a dark gray card, the kit's dark red fill with red words", JSON.stringify(dark));
    // The pictures: each layout light and dark, in Chinese and in English.
    for (const [theme, language] of [["light", "zh"], ["dark", "zh"], ["light", "en"], ["dark", "en"]]) {
      await look(t, theme, language);
      for (const [index, name] of layouts) {
        await showView(t, index);
        await toTop(t);
        await shoot(t, `${name}-${theme}-${language}`);
      }
    }
    // A board's column menu and 未排期, dark, in Chinese and English.
    for (const language of ["zh", "en"]) {
      await look(t, "dark", language);
      await showView(t, 1);
      await toTop(t);
      await page.mouse.move(...Object.values(await spot(t, ".doc-database-app .board-col .board-head")));
      await t.sleep(150);
      await page.mouse.click(...Object.values(await spot(t, ".doc-database-app .board-col .board-acts .icon-btn")));
      await t.sleep(250);
      await shoot(t, `board-column-menu-dark-${language}`);
      await page.keyboard.press("Escape");
      await showView(t, 3);
      await toTop(t);
      await page.evaluate(() => document.querySelector(".doc-database-app .cal-head > .btn").click());
      await t.sleep(250);
      await shoot(t, `calendar-undated-dark-${language}`);
      await page.keyboard.press("Escape");
    }
    await showView(t, 6);
    const english = await page.evaluate(() => ({ add: document.querySelector(".doc-database-app .gallery .end-plus")?.getAttribute("aria-label") }));
    t.check(english.add === "New", "its words in English", JSON.stringify(english));
    await look(t, "light", "zh");
    await t.sleep(300);
    t.check((await t.state()) === "saved" && (await t.read()) === before, "and still nothing written");
    t.check(t.takeErrors().length === 0, "no errors on the page");
  },

  // A board's card dragged into another column above a card there, then within that column: its cell and its
  // place in the file's records, each one step of undo, and the board drawing it there; with a sort on, a card
  // dropped changes its cell alone (the sort orders the column).
  async databaseBoardCards(t) {
    const { page } = t;
    await t.agentEdit(pageOf("任务", `<p>前文</p>\n    ${ALL}\n    <p>后文</p>`));
    await t.open();
    await drawn(t);
    await showView(t, 1);
    const original = rowsIn(await t.read());
    const order = (rows) => rows.map((row) => row[0]);
    await look(t, "light", "zh");
    await toTop(t);
    // 日历视图 (待开始) into 进行中, above 公式引擎.
    await dragFrom(t, await spot(t, ".doc-database-app .card", { words: "日历视图", dx: 30, dy: 14 }), await spot(t, ".doc-database-app .card", { words: "公式引擎", dx: 30, dy: 6 }), 14, "board-card-dragging");
    await t.settle();
    let rows = rowsIn(await t.read());
    t.check(rows.find((row) => row[0] === "日历视图")?.[1] === "进行中" && JSON.stringify(order(rows)) === JSON.stringify(["登录页改版", "日历视图", "公式引擎"]), "into 进行中 above 公式引擎: its cell and its place", JSON.stringify(rows.map((row) => row.slice(0, 2))));
    const drawnColumn = () => page.evaluate(() => [...[...document.querySelectorAll(".doc-database-app .board-col")].find((node) => node.textContent.includes("进行中")).querySelectorAll(".card .card-title")].map((node) => node.textContent));
    t.check(JSON.stringify(await drawnColumn()) === JSON.stringify(["日历视图", "公式引擎"]), "drawn there", JSON.stringify(await drawnColumn()));
    // Within the column: 公式引擎 above 日历视图.
    await dragFrom(t, await spot(t, ".doc-database-app .card", { words: "公式引擎", dx: 30, dy: 14 }), await spot(t, ".doc-database-app .card", { words: "日历视图", dx: 30, dy: 4 }));
    await t.settle();
    rows = rowsIn(await t.read());
    t.check(JSON.stringify(order(rows)) === JSON.stringify(["登录页改版", "公式引擎", "日历视图"]) && rows[1][1] === "进行中", "within the column: its place alone", JSON.stringify(rows.map((row) => row.slice(0, 2))));
    t.check(JSON.stringify(await drawnColumn()) === JSON.stringify(["公式引擎", "日历视图"]), "drawn so", JSON.stringify(await drawnColumn()));
    await shoot(t, "board-card-moved");
    await undo(t);
    rows = rowsIn(await t.read());
    t.check(JSON.stringify(order(rows)) === JSON.stringify(["登录页改版", "日历视图", "公式引擎"]), "one undo: the move within the column back", JSON.stringify(order(rows)));
    await undo(t);
    t.check(JSON.stringify(rowsIn(await t.read())) === JSON.stringify(original), "a second: the move across back, cell and place", JSON.stringify(rowsIn(await t.read()).map((row) => row.slice(0, 2))));
    // A press and no move opens the record.
    await page.mouse.click(...Object.values(await spot(t, ".doc-database-app .card", { words: "公式引擎", dx: 40, dy: 12 })));
    await t.sleep(300);
    t.check((await peekTitle(t))?.includes("公式引擎"), "a card pressed opens its record", String(await peekTitle(t)));
    await page.keyboard.press("Escape");
    await t.sleep(200);
    t.check(t.takeErrors().length === 0, "no errors on the page");
  },

  // A board's card dragged with a line where it will land (views/card-drag.js; the user's 2026-11-29: 还是改成之前的
  // 浅蓝色提示线去插入吧，但是拖拽的是时候小卡片的完整影子要有): it lifts (its whole copy under the pointer, tilted, the card
  // itself faded where it stands), no other card moves (their places sampled frame by frame), and a pale blue line in
  // the gap where it would land moves as the card goes, where it lands by the card itself (its top past a card's
  // middle, the pointer's height no matter); let go, its cell and its place written where the line was, one undo,
  // nothing of the drag left; within its column the same; Esc while it is held: everything as it was, nothing written,
  // and the release after it opens nothing.
  async databaseBoardMotion(t) {
    const { page } = t;
    const more = ALL.replace("</tbody>", `  <tr><td>接口文档</td><td>待开始</td><td>周舟</td><td></td><td></td><td>8</td><td>0</td><td></td><td></td></tr>
          <tr><td>性能优化</td><td>进行中</td><td>林夏</td><td></td><td></td><td>16</td><td>0.5</td><td></td><td></td></tr>
          <tr><td>埋点</td><td>进行中</td><td>周舟</td><td></td><td></td><td>4</td><td>0.2</td><td></td><td></td></tr>
        </tbody>`);
    await t.agentEdit(pageOf("任务", `<p>前文</p>\n    ${more}\n    <p>后文</p>`));
    await t.open();
    await drawn(t);
    await showView(t, 1);
    await look(t, "light", "zh");
    await toTop(t);
    const original = rowsIn(await t.read());
    const order = (rows) => rows.map((row) => row[0]);
    const boxOf = (title) => page.evaluate((title) => {
      const node = [...document.querySelectorAll(".doc-database-app .board .card")].find((each) => each.textContent.includes(title));
      const rect = node.getBoundingClientRect();
      return { left: rect.left, top: rect.top, height: rect.height, width: rect.width, bottom: rect.bottom };
    }, title);
    const column = (key) => page.evaluate((key) => [...document.querySelectorAll(`.doc-database-app .board-col[data-col="${key}"] .card .card-title`)].map((node) => node.textContent), key);
    // The tops of the cards titled `titles`, each frame from now for about two thirds of a second.
    const sample = (titles) => page.evaluate((titles) => {
      window.__boardSamples = [];
      const tick = () => {
        window.__boardSamples.push(titles.map((title) => [...document.querySelectorAll(".doc-database-app .board .card")].find((each) => each.textContent.includes(title))?.getBoundingClientRect().top ?? null));
        if (window.__boardSamples.length < 40) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    }, titles);
    const samples = async () => {
      await t.sleep(700);
      return page.evaluate(() => window.__boardSamples);
    };
    // Whether the tops of one card stayed at `top` every frame.
    const stayed = (tops, top) => tops.length > 10 && tops.every((each) => Math.abs(each - top) < 0.5);
    // The line where the card would land: its middle's height, the column whose cards it spans, how wide and thick, its color.
    const lineAt = () => page.evaluate(() => {
      const line = document.querySelector(".doc-database-app .board-drop-line:not([hidden])");
      if (!line) return null;
      const rect = line.getBoundingClientRect();
      const col = [...document.querySelectorAll(".doc-database-app .board-col")].find((each) => {
        const cards = each.querySelector(".board-cards").getBoundingClientRect();
        return Math.abs(cards.left - rect.left) < 1 && Math.abs(cards.width - rect.width) < 1;
      });
      return { y: rect.top + rect.height / 2, col: col?.dataset.col ?? null, height: rect.height, color: getComputedStyle(line).backgroundColor, above: Number(getComputedStyle(line).zIndex) > Number(getComputedStyle(document.querySelector(".doc-database-app .drag-ghost")).zIndex) };
    });
    const left = () => page.evaluate(() => ({
      ghosts: document.querySelectorAll(".doc-database-app .drag-ghost").length,
      lines: document.querySelectorAll(".doc-database-app .board-drop-line").length,
      held: document.querySelectorAll(".doc-database-app .card-held, .doc-database-app .card-gap").length,
      styled: [...document.querySelectorAll(".doc-database-app .card-slot, .doc-database-app .board .card")].filter((node) => /transform|transition|visibility/.test(node.getAttribute("style") ?? "")).length,
      dragging: document.querySelector(".doc-database-app").classList.contains("is-dragging"),
    }));
    const clean = (said) => said.ghosts === 0 && said.lines === 0 && said.held === 0 && said.styled === 0 && !said.dragging;

    // 日历视图 (待开始's first) into 进行中: first above 公式引擎, then, its top past 公式引擎's middle, below it.
    const calendar = await boxOf("日历视图");
    const formula = await boxOf("公式引擎");
    const perf = await boxOf("性能优化");
    const docs = await boxOf("接口文档");
    const press = { x: calendar.left + 30, y: calendar.top + 14 };
    await page.mouse.move(press.x, press.y);
    await page.mouse.down();
    await page.mouse.move(press.x + 20, press.y, { steps: 3 });
    await t.sleep(100);
    const lifted = await page.evaluate(() => {
      const copy = document.querySelector(".doc-database-app .drag-ghost.board-lift .card");
      const held = document.querySelector(".doc-database-app .card-held");
      return { copy: copy ? { title: copy.querySelector(".card-title").textContent, tags: copy.querySelectorAll(".card-tags .pill").length, meta: copy.querySelectorAll(".card-meta-item").length, tilt: getComputedStyle(copy).transform } : null, held: held?.closest("[data-col]")?.dataset.col, faded: held ? Number(getComputedStyle(held.querySelector(".card")).opacity) : null, gap: Boolean(document.querySelector(".doc-database-app .card-gap")) };
    });
    t.check(lifted.copy?.title === "日历视图" && lifted.copy.tags > 0 && lifted.copy.meta > 0 && lifted.copy.tilt !== "none" && lifted.held === "待开始" && lifted.faded < 0.6 && !lifted.gap, "held: its whole copy lifted under the pointer, tilted, the card itself faded where it stands, no gray slot", JSON.stringify(lifted));
    let line = await lineAt();
    t.check(line?.col === "待开始" && Math.abs(line.y - (calendar.top - 4)) < 1 && Math.abs(line.height - 3) < 0.5 && near(rgbOf(line.color), [151, 197, 241]) && line.above, "a pale blue line (3px, the page editor's) where it would land: still where it was, above it", JSON.stringify(line));
    await sample(["公式引擎", "性能优化", "接口文档"]);
    await page.mouse.move(formula.left + 30, formula.top - 6, { steps: 6 });
    let tops = await samples();
    line = await lineAt();
    t.check(line?.col === "进行中" && Math.abs(line.y - (formula.top - 4)) < 1, "over 进行中 above its first card: the line in the gap above 公式引擎", JSON.stringify({ line, formula }));
    t.check(stayed(tops.map((each) => each[0]), formula.top) && stayed(tops.map((each) => each[1]), perf.top) && stayed(tops.map((each) => each[2]), docs.top), "no card moved, in 进行中 or in the column it left (frame by frame)", JSON.stringify(tops.map((each) => each.map(Math.round))));
    // Its top just past 公式引擎's middle (and half the gap), the pointer well above 公式引擎's bottom: below it.
    await sample(["公式引擎"]);
    await page.mouse.move(formula.left + 30, formula.top + formula.height / 2 + 4 + 3 + 14, { steps: 4 });
    tops = await samples();
    line = await lineAt();
    t.check(line?.col === "进行中" && Math.abs(line.y - (formula.bottom + 4)) < 1 && stayed(tops.map((each) => each[0]), formula.top), "its top past 公式引擎's middle: the line below it, 公式引擎 where it was", JSON.stringify({ line, formula, tops: tops.map((each) => Math.round(each[0])) }));
    await shoot(t, "board-card-line");
    await page.mouse.up();
    await t.sleep(400);
    await t.settle();
    let rows = rowsIn(await t.read());
    t.check(rows.find((row) => row[0] === "日历视图")?.[1] === "进行中" && JSON.stringify(order(rows)) === JSON.stringify(["登录页改版", "公式引擎", "接口文档", "日历视图", "性能优化", "埋点"]), "let go: its cell and its place in the records", JSON.stringify(rows.map((row) => row.slice(0, 2))));
    t.check(JSON.stringify(await column("进行中")) === JSON.stringify(["公式引擎", "日历视图", "性能优化", "埋点"]) && JSON.stringify(await column("待开始")) === JSON.stringify(["接口文档"]), "drawn where the line was", JSON.stringify([await column("进行中"), await column("待开始")]));
    let after = await left();
    t.check(clean(after), "nothing of the drag left: no copy, no line, no faded card, no slide's style", JSON.stringify(after));
    await undo(t);
    t.check(JSON.stringify(rowsIn(await t.read())) === JSON.stringify(original), "one undo: cell and place back", JSON.stringify(order(rowsIn(await t.read()))));

    // Within 进行中: 埋点 above 公式引擎, the cards above it staying where they are.
    await toTop(t);
    const dots = await boxOf("埋点");
    const top = await boxOf("公式引擎");
    const second = await boxOf("性能优化");
    await page.mouse.move(dots.left + 30, dots.top + 14);
    await page.mouse.down();
    await page.mouse.move(dots.left + 30, dots.top + 4, { steps: 3 });
    await t.sleep(100);
    await sample(["公式引擎", "性能优化"]);
    await page.mouse.move(top.left + 30, top.top - 10 + 14, { steps: 6 });
    tops = await samples();
    line = await lineAt();
    t.check(line?.col === "进行中" && Math.abs(line.y - (top.top - 4)) < 1 && stayed(tops.map((each) => each[0]), top.top) && stayed(tops.map((each) => each[1]), second.top), "within its column: the line above 公式引擎, the cards above it where they were", JSON.stringify({ line, tops: tops.map((each) => each.map(Math.round)) }));
    await page.mouse.up();
    await t.sleep(400);
    await t.settle();
    rows = rowsIn(await t.read());
    t.check(JSON.stringify(order(rows)) === JSON.stringify(["登录页改版", "埋点", "公式引擎", "日历视图", "接口文档", "性能优化"]) && rows[1][1] === "进行中", "its place alone written", JSON.stringify(rows.map((row) => row.slice(0, 2))));
    t.check(JSON.stringify(await column("进行中")) === JSON.stringify(["埋点", "公式引擎", "性能优化"]), "drawn so", JSON.stringify(await column("进行中")));
    await undo(t);
    t.check(JSON.stringify(rowsIn(await t.read())) === JSON.stringify(original), "one undo", JSON.stringify(order(rowsIn(await t.read()))));

    // Held at the board's right edge: the board scrolls under it, and it goes into the column brought in.
    await toTop(t);
    const docsNow = await boxOf("接口文档");
    const frame = await page.evaluate(() => {
      const board = document.querySelector(".doc-database-app .board");
      const rect = board.getBoundingClientRect();
      return { right: rect.right, scroll: board.scrollLeft, room: board.scrollWidth - board.clientWidth };
    });
    await page.mouse.move(docsNow.left + 30, docsNow.top + 14);
    await page.mouse.down();
    await page.mouse.move(frame.right - 8, docsNow.top + 14, { steps: 10 });
    await t.sleep(700);
    const scrolled = { scroll: await page.evaluate(() => document.querySelector(".doc-database-app .board").scrollLeft), line: await lineAt() };
    await page.mouse.up();
    await t.sleep(400);
    await t.settle();
    rows = rowsIn(await t.read());
    t.check(frame.room > 20 && scrolled.scroll > frame.scroll + 20 && scrolled.line?.col === "已完成" && rows.find((row) => row[0] === "接口文档")?.[1] === "已完成", "held at the board's right edge: the board scrolled, the line in the column brought in, its cell written", JSON.stringify({ frame, scrolled, rows: rows.map((row) => row.slice(0, 2)) }));
    await undo(t);
    t.check(JSON.stringify(rowsIn(await t.read())) === JSON.stringify(original), "one undo", JSON.stringify(order(rowsIn(await t.read()))));

    // Esc while held (in the dark): back as it was, nothing written, the release opening nothing.
    await page.evaluate(() => { document.querySelector(".doc-database-app .board").scrollLeft = 0; });
    await look(t, "dark", "zh");
    await toTop(t);
    const text = await t.read();
    const still = await Promise.all(["日历视图", "接口文档", "公式引擎", "性能优化"].map(boxOf));
    const held = await boxOf("公式引擎");
    await page.mouse.move(held.left + 30, held.top + 14);
    await page.mouse.down();
    await page.mouse.move(still[1].left + 30, still[1].top - 6, { steps: 8 });
    await t.sleep(250);
    const moved = await lineAt();
    await shoot(t, "board-card-held-dark");
    await page.keyboard.press("Escape");
    await t.sleep(450);
    const back = await Promise.all(["日历视图", "接口文档", "公式引擎", "性能优化"].map(boxOf));
    await page.mouse.up();
    await t.sleep(300);
    after = await left();
    t.check(moved?.col === "待开始" && near(rgbOf(moved.color), [29, 70, 111]) && back.every((box, at) => Math.abs(box.top - still[at].top) < 1 && Math.abs(box.left - still[at].left) < 1) && clean(after), "Esc while held (the line its dark blue): every card where it was, nothing of the drag left", JSON.stringify({ moved, still, back, after }));
    t.check((await t.read()) === text && (await peekTitle(t)) === null, "nothing written, and the release opens no record", String(await peekTitle(t)));

    // For a reader who asks for less motion: the line where it goes, nothing slides; the drop the same.
    await look(t, "light", "zh");
    await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
    await toTop(t);
    const calm = await boxOf("接口文档");
    const target = await boxOf("公式引擎");
    await page.mouse.move(calm.left + 30, calm.top + 14);
    await page.mouse.down();
    await page.mouse.move(calm.left + 50, calm.top + 14, { steps: 3 });
    await t.sleep(100);
    await sample(["公式引擎"]);
    await page.mouse.move(target.left + 30, target.top - 6, { steps: 6 });
    tops = (await samples()).map((each) => each[0]);
    line = await lineAt();
    await page.mouse.up();
    await t.sleep(200);
    await t.settle();
    t.check(stayed(tops, target.top) && line?.col === "进行中" && Math.abs(line.y - (target.top - 4)) < 1 && rowsIn(await t.read()).find((row) => row[0] === "接口文档")?.[1] === "进行中" && clean(await left()), "less motion: nothing slides, the line where it goes, the drop written, nothing left", JSON.stringify({ tops: tops.map(Math.round), line }));
    await page.emulateMediaFeatures([]);
    await undo(t);

    // Held near the window's bottom in a short window: the page scrolls under it, the line going with the cards.
    const size = page.viewport();
    await page.setViewport({ ...size, height: 420 });
    await t.sleep(300);
    await toTop(t);
    const low = await boxOf("接口文档");
    const from = await page.evaluate(() => scrollY);
    await page.mouse.move(low.left + 30, low.top + 14);
    await page.mouse.down();
    await page.mouse.move(low.left + 30, 420 - 6, { steps: 8 });
    await t.sleep(600);
    const down = await page.evaluate(() => scrollY);
    const lowLine = await lineAt();
    const own = await page.evaluate(() => document.querySelector(".doc-database-app .card-held").getBoundingClientRect().top);
    await page.keyboard.press("Escape");
    await t.sleep(400);
    await page.mouse.up();
    await page.setViewport(size);
    await t.sleep(300);
    t.check(down > from + 40 && lowLine?.col === "待开始" && Math.abs(lowLine.y - (own - 4)) < 1 && clean(await left()), "held near the window's bottom: the page scrolled under it, the line going with the cards (still where it was, the last of 待开始: above it); Esc, nothing left", JSON.stringify({ from, down, lowLine, own }));
    t.check(t.takeErrors().length === 0, "no errors on the page");
  },

  // A board's column dragged by its left part: the next column gives way once the dragged one's right edge is past
  // that column's middle, the pointer far from it (src/shared/grid/reorder.mjs by src/shared/drag-place.mjs: by the column, not the
  // pointer); let go, the options' order written, one undo; Esc while held puts it back and writes nothing, the
  // release after it naming nothing.
  async databaseBoardColumnEdge(t) {
    const { page } = t;
    await t.agentEdit(pageOf("任务", `<p>前文</p>\n    ${ALL}\n    <p>后文</p>`));
    await t.open();
    await drawn(t);
    await showView(t, 1);
    await look(t, "light", "zh");
    await toTop(t);
    const boxes = () => page.evaluate(() => Object.fromEntries([...document.querySelectorAll(".doc-database-app .board-col")].map((node) => {
      const rect = node.getBoundingClientRect();
      const head = node.querySelector(".board-head").getBoundingClientRect();
      return [node.dataset.col, { left: rect.left, right: rect.right, width: rect.width, head: head.top + head.height / 2, shift: new DOMMatrixReadOnly(getComputedStyle(node).transform).m41 }];
    })));
    const before = await boxes();
    const first = before["待开始"];
    const next = before["进行中"];
    // Pressed in its head past its name and count (its mark is a button, which starts no drag).
    const press = { x: first.left + 130, y: first.head };
    // Its right edge 4px past the next one's middle: the pointer still far left of that middle.
    const by = next.left + next.width / 2 + 4 - first.right;
    const to = press.x + by;
    await page.mouse.move(press.x, press.y);
    await page.mouse.down();
    await page.mouse.move(press.x + 10, press.y, { steps: 2 });
    await page.mouse.move(to, press.y, { steps: 10 });
    await t.sleep(300);
    const during = await boxes();
    t.check(to < next.left + next.width / 2 - 100 && during["进行中"].shift < -(next.width - 1) && Math.abs(during["已完成"].shift) < 0.5, "its edge past the next one's middle, the pointer far from it: the next has given way, the one after it stays", JSON.stringify({ to, next, during }));
    await page.mouse.up();
    await t.sleep(300);
    await t.settle();
    t.check(JSON.stringify(optionsIn(await t.read(), "status")) === JSON.stringify(["进行中", "待开始", "已完成"]), "let go: the options' order written", JSON.stringify(optionsIn(await t.read(), "status")));
    await undo(t);
    t.check(JSON.stringify(optionsIn(await t.read(), "status")) === JSON.stringify(["待开始", "进行中", "已完成"]), "one undo", JSON.stringify(optionsIn(await t.read(), "status")));
    // Short of the middle: nothing gives way.
    await toTop(t);
    const again = (await boxes())["待开始"];
    await page.mouse.move(again.left + 130, again.head);
    await page.mouse.down();
    await page.mouse.move(again.left + 140, again.head, { steps: 2 });
    await page.mouse.move(again.left + 130 + by - 16, again.head, { steps: 6 });
    await t.sleep(300);
    const short = await boxes();
    t.check(Math.abs(short["进行中"].shift) < 0.5, "its edge short of the next one's middle: nothing gives way", JSON.stringify(short));
    await page.mouse.move(again.left + 130 + by + 40, again.head, { steps: 3 });
    await t.sleep(250);
    const text = await t.read();
    await page.keyboard.press("Escape");
    await t.sleep(350);
    const back = await boxes();
    await page.mouse.up();
    await t.sleep(300);
    const naming = await page.evaluate(() => Boolean(document.querySelector(".doc-database-app .board-head .th-input")));
    t.check(Object.values(back).every((box) => Math.abs(box.shift) < 0.5) && (await t.read()) === text && !naming, "Esc while held: the columns back, nothing written, the release naming nothing", JSON.stringify({ back, naming }));
    t.check(t.takeErrors().length === 0, "no errors on the page");
  },

  // The same with a sort on the board: the card dropped into another column takes its cell, the records keep their order.
  async databaseBoardSorted(t) {
    await t.agentEdit(pageOf("任务", `<p>前文</p>\n    ${TASKS.replace(BOARD, BOARD.replace(' }', ', "sorts": [{ "prop": "est", "dir": "desc" }] }'))}\n    <p>后文</p>`));
    await t.open();
    await drawn(t);
    await showView(t, 1);
    const original = rowsIn(await t.read());
    await dragFrom(t, await spot(t, ".doc-database-app .card", { words: "登录页改版", dx: 30, dy: 14 }), await spot(t, ".doc-database-app .board-col[data-col=\"进行中\"] .board-head"));
    await t.settle();
    const rows = rowsIn(await t.read());
    t.check(rows[0][0] === "登录页改版" && rows[0][1] === "进行中" && JSON.stringify(rows.map((row) => row[0])) === JSON.stringify(original.map((row) => row[0])), "sorted: its cell changes, the records' order stays", JSON.stringify(rows.map((row) => row.slice(0, 2))));
    await undo(t);
    t.check(JSON.stringify(rowsIn(await t.read())) === JSON.stringify(original), "one undo", JSON.stringify(rowsIn(await t.read()).map((row) => row.slice(0, 2))));
    t.check(t.takeErrors().length === 0, "no errors on the page");
  },

  // A board's columns: one dragged before another (the options' order in the file, one step); one's name typed
  // in its head, its own words made editable where they stand (none moved, no box: src/shared/grid/words-field.mjs), the option and
  // every cell of it renamed, one step; its menu (rename, counts as done, delete, its colors); a new one from the round
  // + past the last, named where it stands; a view's tab renamed the same way.
  async databaseBoardColumns(t) {
    const { page } = t;
    await t.agentEdit(pageOf("任务", `<p>前文</p>\n    ${ALL}\n    <p>后文</p>`));
    await t.open();
    await drawn(t);
    await showView(t, 1);
    await look(t, "light", "zh");
    // 进行中's head dragged before 待开始.
    await dragFrom(t, await spot(t, '.doc-database-app .board-col[data-col="进行中"] .board-head', { dx: 70, dy: 16 }), await spot(t, '.doc-database-app .board-col[data-col="待开始"] .board-head', { dx: 10, dy: 16 }), 20);
    await t.settle();
    t.check(JSON.stringify(optionsIn(await t.read(), "status")) === JSON.stringify(["进行中", "待开始", "已完成"]), "a column dragged: its option first in the file", JSON.stringify(optionsIn(await t.read(), "status")));
    const drawnOrder = await page.evaluate(() => [...document.querySelectorAll(".doc-database-app .board-col")].map((column) => column.dataset.col));
    t.check(JSON.stringify(drawnOrder) === JSON.stringify(["进行中", "待开始", "已完成"]), "and drawn so", JSON.stringify(drawnOrder));
    await undo(t);
    t.check(JSON.stringify(optionsIn(await t.read(), "status")) === JSON.stringify(["待开始", "进行中", "已完成"]), "one undo puts it back", JSON.stringify(optionsIn(await t.read(), "status")));
    // 待开始's name typed where it stands: its own words made editable, not moved by half a pixel, no frame or fill of
    // a field's (the user's 2026-11-29: 点一下文字不能偏移一下，也不要出现那种默认的难看的输入框样式), its words selected.
    const wordsOf = (selector) => page.evaluate((selector) => {
      const node = document.querySelector(selector);
      if (!node) return null;
      const range = document.createRange();
      range.selectNodeContents(node);
      const box = range.getBoundingClientRect();
      const next = node.closest(".board-head").querySelector(".group-n").getBoundingClientRect();
      const looks = [node, node.parentElement].map((each) => { const style = getComputedStyle(each); return `${style.borderTopWidth} ${style.backgroundColor} ${style.boxShadow} ${style.outlineStyle}`; });
      return { tag: node.localName, left: box.left, top: box.top, height: box.height, count: next.left, font: getComputedStyle(node).font, looks };
    }, selector);
    const name = await wordsOf('.doc-database-app .board-col[data-col="待开始"] .board-name');
    await page.mouse.click(...Object.values(await spot(t, '.doc-database-app .board-col[data-col="待开始"] .board-name')));
    await t.sleep(200);
    const opened = await wordsOf('.doc-database-app .board-col[data-col="待开始"] .board-head .th-input');
    const focused = await page.evaluate(() => ({ field: document.activeElement?.matches(".board-head .th-input"), editable: document.activeElement?.isContentEditable, all: getSelection().toString() === document.activeElement?.textContent }));
    t.check(focused.field && focused.editable && focused.all && opened.tag !== "input", "its name pressed: its own words made editable where they stand, selected", JSON.stringify({ focused, opened }));
    t.check(Math.abs(opened.left - name.left) < 0.5 && Math.abs(opened.top - name.top) < 0.5 && Math.abs(opened.height - name.height) < 0.5 && Math.abs(opened.count - name.count) < 0.5 && opened.font === name.font, "its words, and the count after them, not moved by half a pixel, in the name's font", JSON.stringify({ name, opened }));
    t.check(opened.looks.every((look) => look === "0px rgba(0, 0, 0, 0) none none"), "no frame, fill, shadow or outline of a field's", JSON.stringify(opened.looks));
    // A press soon after, which the system counts as the opening click's second: a caret where it lands, still typing.
    await page.mouse.move(opened.left + 6, opened.top + opened.height / 2);
    await page.mouse.down({ clickCount: 2 });
    await page.mouse.up({ clickCount: 2 });
    await t.sleep(100);
    const caret = await page.evaluate(() => ({ collapsed: getSelection().isCollapsed, typing: document.activeElement?.matches(".board-head .th-input") }));
    t.check(caret.collapsed && caret.typing, "a second press soon after puts a caret there", JSON.stringify(caret));
    await t.combo("Control", "a");
    await t.type("排队");
    await toTop(t);
    await shoot(t, "board-column-rename");
    await t.press("Enter");
    await t.settle();
    let text = await t.read();
    t.check(optionsIn(text, "status")?.[0] === "排队" && rowsIn(text).find((row) => row[0] === "日历视图")?.[1] === "排队", "renamed: the option and its cells", JSON.stringify([optionsIn(text, "status"), rowsIn(text).map((row) => row[1])]));
    await undo(t);
    t.check(optionsIn(await t.read(), "status")?.[0] === "待开始", "one undo for the typing", JSON.stringify(optionsIn(await t.read(), "status")));
    // 已完成's menu: rename, counts as done, delete, its colors.
    await page.mouse.move(...Object.values(await spot(t, '.doc-database-app .board-col[data-col="已完成"] .board-head')));
    await t.sleep(150);
    await page.evaluate(() => document.querySelector('.doc-database-app .board-col[data-col="已完成"] .board-acts .icon-btn').click());
    await t.sleep(250);
    await toTop(t);
    await shoot(t, "board-column-menu-light");
    const menu = await page.evaluate(() => [...document.querySelectorAll(".doc-database-app .popover .menu-item")].map((row) => row.textContent.trim()));
    // Its colors as the editor's color pickers draw theirs: ten swatches, its own (green) the one chosen.
    const swatches = await page.evaluate(() => [...document.querySelectorAll(".doc-database-app .popover .color-grid .color-cell")].map((cell) => `${cell.getAttribute("aria-label")}${cell.getAttribute("aria-current") === "true" ? "*" : ""}`));
    t.check(["重命名", "视为已完成", "删除这一列"].every((words) => menu.includes(words)) && swatches.length === 10 && swatches.includes("绿色*") && swatches.filter((each) => each.endsWith("*")).length === 1, "its menu: rename, counts as done, delete, its colors (swatches, its own chosen)", JSON.stringify({ menu, swatches }));
    await page.keyboard.press("Escape");
    await t.sleep(200);
    // A new column from the round + past the last, named where it stands.
    await page.mouse.move(...Object.values(await spot(t, ".doc-database-app .col-add-zone")));
    await t.sleep(250);
    await page.mouse.click(...Object.values(await spot(t, ".doc-database-app .col-add-zone .end-plus")));
    await t.sleep(300);
    const typing = await page.evaluate(() => document.activeElement?.matches(".board-head .th-input") ? document.activeElement.textContent : null);
    t.check(typing === "新分组", "a new column, its name in a field", String(typing));
    await t.combo("Control", "a");
    await t.type("阻塞");
    await t.press("Enter");
    await t.settle();
    t.check(JSON.stringify(optionsIn(await t.read(), "status")) === JSON.stringify(["待开始", "进行中", "已完成", "阻塞"]), "the new option in the file, named", JSON.stringify(optionsIn(await t.read(), "status")));
    // A view's tab renamed (a double click) the same way: its own words, not moved, the tab as wide as it was; Esc
    // gives back its name.
    const tabWords = () => page.evaluate(() => {
      const tab = document.querySelector(".doc-database-app .tab.on");
      const node = tab.querySelector(".th-input, .tab-name");
      const range = document.createRange();
      range.selectNodeContents(node);
      const box = range.getBoundingClientRect();
      const style = getComputedStyle(node);
      return { tag: node.localName, field: node.matches(".th-input"), left: box.left, top: box.top, width: tab.getBoundingClientRect().width, look: `${style.borderTopWidth} ${style.backgroundColor} ${style.boxShadow}` };
    });
    const tabBefore = await tabWords();
    await page.evaluate(() => document.querySelector(".doc-database-app .tab.on").dispatchEvent(new MouseEvent("dblclick", { bubbles: true })));
    await t.sleep(200);
    const tabAfter = await tabWords();
    t.check(tabAfter.field && tabAfter.tag !== "input" && Math.abs(tabAfter.left - tabBefore.left) < 0.5 && Math.abs(tabAfter.top - tabBefore.top) < 0.5 && Math.abs(tabAfter.width - tabBefore.width) < 0.5 && tabAfter.look === "0px rgba(0, 0, 0, 0) none", "a view's tab renamed the same: its words where they stood, the tab as wide, no box", JSON.stringify({ tabBefore, tabAfter }));
    await t.type("二");
    await t.sleep(150);
    await t.press("Escape");
    await t.settle();
    t.check(boardIn(await t.read())?.name === "推进看板" && (await page.evaluate(() => document.querySelector(".doc-database-app .tab.on .tab-name")?.textContent)) === "推进看板", "Esc gives back its name", JSON.stringify(boardIn(await t.read())?.name));
    t.check(t.takeErrors().length === 0, "no errors on the page");
  },

  // A board's hidden columns (the view's `boardHidden`, the reference editor's 隐藏分组; agent-sim 2026-11-24: an Agent wrote
  // "boardHidden": ["P2"] and the column stayed): one an Agent hides is not drawn, nor its cards, and gallery check
  // says so; a column's ··· has 隐藏这一列 under 重命名 (the column of no value a ··· of its own, that alone), one
  // undo each, `boardHidden` in the file by the options' ids ("__none" the column of no value); the view's settings (布局)
  // list every column with its count and its eye (a hidden one's name faded), a press shows or hides one, 全部显示 and
  // 全部隐藏 the lot; all hidden says so with a button giving them back; another column to go by, or the option deleted,
  // leaves none hidden by it (the same step); an export hides them as well, with no control to hide one.
  async databaseBoardHidden(t) {
    const { page } = t;
    const none = "<tr><td>没分类的事</td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td></tr>";
    const withNone = (text) => text.replace("</tbody>", `${none}\n        </tbody>`);
    const hidingBoard = ALL.replace(BOARD, '{ "id": "v2", "name": "推进看板", "layout": "board", "boardBy": "status", "boardHidden": ["已完成"] }');
    await t.agentEdit(pageOf("任务", `<p>前文</p>\n    ${withNone(hidingBoard)}\n    <p>后文</p>`));
    await t.open();
    await drawn(t);
    await showView(t, 1);
    await look(t, "light", "zh");
    const columns = () => page.evaluate(() => [...document.querySelectorAll(".doc-database-app .board-col")].map((column) => column.dataset.col));
    const cards = () => page.evaluate(() => document.querySelectorAll(".doc-database-app .board .card").length);
    const same = (got, want) => JSON.stringify(got) === JSON.stringify(want);
    const hiddenIn = async () => boardIn(await t.read())?.boardHidden;
    // A column's ··· opened (the pointer on its head first: the ··· shows while it is on the column).
    const openMenu = async (key) => {
      await page.mouse.move(...Object.values(await spot(t, `.doc-database-app .board-col[data-col="${key}"] .board-head`)));
      await t.sleep(150);
      await page.evaluate((key) => document.querySelector(`.doc-database-app .board-col[data-col="${key}"] .board-acts .icon-btn`).click(), key);
      await t.sleep(250);
    };
    const menuItems = () => page.evaluate(() => [...document.querySelectorAll(".doc-database-app .popover .menu-item")].map((row) => row.textContent.trim()));
    const press = (words) => page.evaluate((words) => [...document.querySelectorAll(".doc-database-app .popover .menu-item")].find((node) => node.textContent.includes(words)).click(), words);
    const listed = () => page.evaluate(() => [...document.querySelectorAll(".doc-database-app .popover .board-col-row")].map((row) => `${row.querySelector(".menu-label").textContent}:${row.querySelector(".col-n").textContent}${row.classList.contains("col-hidden") ? ":hidden" : ""}`));
    const allButton = () => page.evaluate(() => document.querySelector('.doc-database-app .popover [data-field="board-columns-all"]')?.textContent ?? null);
    const toSettings = async () => {
      await page.evaluate(() => document.querySelector(".doc-database-app .tool-settings").click());
      await t.sleep(250);
      await press("布局");
      await t.sleep(250);
    };

    // What an Agent wrote: 已完成 hidden by its name, so no column of it and no card.
    t.check(same(await columns(), ["待开始", "进行中", ""]) && (await cards()) === 3, "an Agent's boardHidden: the column and its card not drawn", JSON.stringify([await columns(), await cards()]));
    const said = t.checkReport();
    t.check(said.includes("board by 状态: 待开始 1 · 进行中 1 · 无状态 1; hidden: 已完成 1") && !said.includes("hides no column"), "gallery check says which are hidden, and no longer that it hides none", said.split("\n").filter((line) => line.includes("board by")).join("|"));
    await toTop(t);
    await shoot(t, "board-hidden-light");
    await look(t, "dark", "zh");
    await shoot(t, "board-hidden-dark");
    await look(t, "light", "zh");

    // The settings list them: 已完成 hidden, shown again by a press on its row (the file has none hidden then).
    await toSettings();
    t.check(same(await listed(), ["待开始:1", "进行中:1", "已完成:1:hidden", "无状态:1"]) && (await allButton()) === "全部显示", "the settings list every column with its count, the hidden one marked; 全部显示", JSON.stringify([await listed(), await allButton()]));
    await shoot(t, "board-hidden-settings-light");
    await look(t, "dark", "zh");
    await shoot(t, "board-hidden-settings-dark");
    await look(t, "light", "zh");
    const faded = await page.evaluate(() => { const row = document.querySelector('.doc-database-app .popover .board-col-row[data-col="已完成"]'); return [getComputedStyle(row.querySelector(".menu-label")).opacity, getComputedStyle(document.querySelector('.doc-database-app .popover .board-col-row[data-col="待开始"] .menu-label')).opacity]; });
    t.check(faded[0] === "0.4" && faded[1] === "1", "a hidden column's name faded to 40%", JSON.stringify(faded));
    await page.evaluate(() => document.querySelector('.doc-database-app .popover .board-col-row[data-col="已完成"]').click());
    await t.settle();
    t.check(same(await columns(), ["待开始", "进行中", "已完成", ""]) && (await hiddenIn()) === undefined && (await allButton()) === "全部隐藏", "a press on its row shows it: the column back, none hidden in the file; 全部隐藏", JSON.stringify([await columns(), await hiddenIn(), await allButton()]));
    await page.keyboard.press("Escape");
    await t.sleep(200);

    // A column's ··· : 隐藏这一列 under 重命名; one step of undo.
    await openMenu("已完成");
    const menu = await menuItems();
    t.check(menu.indexOf("隐藏这一列") === menu.indexOf("重命名") + 1 && menu.includes("删除这一列"), "its menu: 隐藏这一列 right under 重命名", JSON.stringify(menu));
    await toTop(t);
    await shoot(t, "board-hidden-menu-light");
    await press("隐藏这一列");
    await t.settle();
    t.check(same(await columns(), ["待开始", "进行中", ""]) && (await cards()) === 3 && same(await hiddenIn(), ["已完成"]), "hidden: its column and cards gone, boardHidden in the file", JSON.stringify([await columns(), await cards(), await hiddenIn()]));
    await undo(t);
    t.check(same(await columns(), ["待开始", "进行中", "已完成", ""]) && (await hiddenIn()) === undefined, "one undo brings it back, boardHidden out of the file", JSON.stringify([await columns(), await hiddenIn()]));

    // The column of no value: a ··· of its own, 隐藏这一列 alone.
    await openMenu("");
    t.check(same(await menuItems(), ["隐藏这一列"]), "the column of no value: its menu is 隐藏这一列 alone", JSON.stringify(await menuItems()));
    await press("隐藏这一列");
    await t.settle();
    t.check(same(await columns(), ["待开始", "进行中", "已完成"]) && same(await hiddenIn(), ["__none"]), "hidden: written as __none", JSON.stringify([await columns(), await hiddenIn()]));
    await toSettings();
    t.check(same(await listed(), ["待开始:1", "进行中:1", "已完成:1", "无状态:1:hidden"]), "listed as hidden, to be shown again", JSON.stringify(await listed()));
    // 全部隐藏 (all shown but one: 全部显示 first): every column hidden, the board says so and gives them back.
    t.check((await allButton()) === "全部显示", "some hidden: 全部显示", String(await allButton()));
    await page.evaluate(() => document.querySelector('.doc-database-app .popover [data-field="board-columns-all"]').click());
    await t.settle();
    t.check((await hiddenIn()) === undefined && (await allButton()) === "全部隐藏", "全部显示: none hidden", JSON.stringify([await hiddenIn(), await allButton()]));
    await page.evaluate(() => document.querySelector('.doc-database-app .popover [data-field="board-columns-all"]').click());
    await t.settle();
    t.check(same(await hiddenIn(), ["待开始", "进行中", "已完成", "__none"]) && same(await columns(), []), "全部隐藏: every column hidden in the file, none drawn", JSON.stringify([await hiddenIn(), await columns()]));
    await page.keyboard.press("Escape");
    await t.sleep(250);
    const empty = await page.evaluate(() => { const node = document.querySelector('.doc-database-app .board-all-hidden'); return node ? [node.querySelector("div").textContent, node.querySelector("button").textContent] : null; });
    t.check(same(empty, ["所有的列都隐藏了", "全部显示"]), "every column hidden: the board says so, with 全部显示", JSON.stringify(empty));
    await toTop(t);
    await shoot(t, "board-hidden-all-light");
    await look(t, "dark", "zh");
    await shoot(t, "board-hidden-all-dark");
    await look(t, "light", "zh");
    await page.evaluate(() => document.querySelector('.doc-database-app .board-all-hidden button').click());
    await t.settle();
    t.check(same(await columns(), ["待开始", "进行中", "已完成", ""]) && (await hiddenIn()) === undefined, "its button shows them all again", JSON.stringify([await columns(), await hiddenIn()]));

    // Another column to go by: none hidden by the old one's options (one step: undo gives both back).
    await openMenu("已完成");
    await press("隐藏这一列");
    await t.settle();
    await toSettings();
    await press("分栏依据");
    await t.sleep(250);
    await press("负责人");
    await t.settle();
    t.check(boardIn(await t.read())?.boardBy === "owner" && (await hiddenIn()) === undefined && same(await columns(), ["林夏", "周舟", ""]), "another column to go by: boardHidden gone from the file", JSON.stringify([boardIn(await t.read()), await columns()]));
    await page.keyboard.press("Escape");
    await undo(t);
    t.check(boardIn(await t.read())?.boardBy === "status" && same(await hiddenIn(), ["已完成"]), "one undo: by 状态 and 已完成 hidden again", JSON.stringify(boardIn(await t.read())));

    // The option deleted while hidden: the board no longer names it, the same step (the options editor's menu).
    await page.evaluate(() => document.querySelector(".doc-database-app .tool-settings").click());
    await t.sleep(250);
    await press("编辑属性");
    await t.sleep(250);
    await press("状态");
    await t.sleep(250);
    await page.evaluate(() => document.querySelector('.doc-database-app .popover .opt-row[data-opt="已完成"]').click());
    await t.sleep(250);
    await press("删除选项");
    await t.settle();
    t.check(optionsIn(await t.read(), "status")?.join() === "待开始,进行中" && (await hiddenIn()) === undefined, "the option deleted: no boardHidden of it in the file", JSON.stringify([optionsIn(await t.read(), "status"), await hiddenIn()]));
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await undo(t);
    t.check(optionsIn(await t.read(), "status")?.join() === "待开始,进行中,已完成" && same(await hiddenIn(), ["已完成"]), "one undo: the option and its hiding back", JSON.stringify([optionsIn(await t.read(), "status"), await hiddenIn()]));
    t.check(t.takeErrors().length === 0, "no errors on the page");

    // An export hides them as well (a reader cannot hide one: no ···), and says so where every one is hidden.
    const url = t.exportReport();
    const errors = [];
    const listen = (message) => { if (message.type() === "error") errors.push(message.text()); };
    page.on("console", listen);
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(url, { waitUntil: "load" });
    await page.waitForSelector(".doc-database-app .db-head", { timeout: 15000 });
    await showView(t, 1);
    const exported = await page.evaluate(() => ({ columns: [...document.querySelectorAll(".doc-database-app .board-col")].map((column) => column.dataset.col), tools: document.querySelectorAll(".doc-database-app .board-acts").length }));
    t.check(same(exported.columns, ["待开始", "进行中", ""]) && exported.tools === 0, "an export: the hidden column not drawn, no ··· to hide one", JSON.stringify(exported));
    page.off("console", listen);
    t.check(errors.length === 0, "no errors in the export", JSON.stringify(errors));
  },

  // A board's column icons (the user's 2026-11-30: 看板的这些状态的图标应该是支持可以更换了，我们在看板里面直接点击那个符号就是
  // 可以触发页面的图标一样的那个可以更换图标，当然目前的四个都是用的默认的图标，不换就是默认的): a column's mark pressed opens the
  // page's icon picker below it; an emoji and an icon of the 图标 tab picked each show in its head, 16px, and are its
  // option's `icon` in the file, one undo each giving the default mark back; 移除 takes it away; a press on the mark
  // drags no column and types no name, a second press while its picker is open closes it; the column of no value's
  // mark opens nothing; an icon an Agent writes shows (the page making its picture), a value of no icon's kind shows
  // the default mark and is kept as written; an export shows every kind, an image of the folder too, with no server,
  // light and dark, and none of it can be changed there.
  async databaseBoardIcons(t) {
    const { page } = t;
    const none = ALL.replace("</tbody>", `  <tr><td>未分配</td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td></tr>
        </tbody>`).replace('{ "name": "已完成", "color": "green", "done": true }', '{ "name": "已完成", "color": "green", "done": true, "icon": "rocket" }');
    await t.agentEdit(pageOf("任务", `<p>前文</p>\n    ${none}\n    <p>后文</p>`));
    await t.open();
    await drawn(t);
    await showView(t, 1);
    await look(t, "light", "zh");
    await toTop(t);
    const iconOf = async (name) => jsonIn(await t.read())?.columns.find((each) => each.id === "status")?.options.find((option) => option.name === name)?.icon;
    const heads = () => page.evaluate(() => Object.fromEntries([...document.querySelectorAll(".doc-database-app .board-col")].map((column) => {
      const head = column.querySelector(".board-head");
      const button = head.querySelector(".board-mark-btn");
      const icon = head.querySelector(".board-icon");
      const picture = icon?.querySelector("img, svg");
      const box = (icon ?? head.querySelector(".board-mark"))?.getBoundingClientRect();
      return [column.dataset.col, {
        button: Boolean(button), tip: button?.getAttribute("data-doc-tip") ?? null,
        icon: icon ? { value: icon.getAttribute("data-icon"), tag: picture?.localName ?? null, src: picture?.localName === "img" ? picture.getAttribute("src").slice(0, 22) : null, loaded: picture?.localName === "img" ? picture.complete && picture.naturalWidth > 0 : null, color: getComputedStyle(icon).color } : null,
        mark: head.querySelector("svg.board-mark") ? "circle" : head.querySelector(".board-dot") ? "dot" : null,
        size: box ? [Math.round(box.width), Math.round(box.height)] : null,
      }];
    })));
    const pickerOpen = () => page.evaluate(() => Boolean(document.querySelector(".ge-picker")?.getBoundingClientRect().width));
    const markAt = (key) => spot(t, `.doc-database-app .board-col[data-col="${key}"] .board-mark-btn`);
    const openPicker = async (key, tab = null) => {
      await page.mouse.click(...Object.values(await markAt(key)));
      await page.waitForFunction(() => document.querySelector(".ge-picker .ge-picker-tab")?.getBoundingClientRect().width > 0, { timeout: 10000, polling: 50 });
      if (tab) await page.click(`.ge-picker .ge-picker-tab[data-tab="${tab}"]`);
      await t.sleep(150);
    };
    const before = await t.read();
    const atStart = async () => {
      await page.evaluate(() => { document.querySelector(".doc-database-app .board").scrollLeft = 0; });
      await page.mouse.move(2, 2);
      await toTop(t);
    };
    // The mark a button as large as it: the name after it where the column of no value's (no button) stands.
    const nameAt = await page.evaluate(() => [...document.querySelectorAll(".doc-database-app .board-head")].map((head) => {
      const name = head.querySelector(".board-name, .group-label").getBoundingClientRect();
      const mark = head.querySelector(".board-mark").getBoundingClientRect();
      const box = head.getBoundingClientRect();
      return [Math.round((name.left - box.left) * 100) / 100, Math.round((mark.top + mark.height / 2 - box.top - box.height / 2) * 100) / 100];
    }));
    t.check(nameAt.every(([left, middle]) => left === nameAt[0][0] && Math.abs(middle) < 0.5), "the name where it stood, the mark in the head's middle, with a button or none", JSON.stringify(nameAt));
    let seen = await heads();
    t.check(seen.待开始.button && seen.进行中.button && seen.已完成.button && seen.待开始.tip === "更换图标" && seen.待开始.mark === "circle" && !seen.待开始.icon, "each option's column: its default mark a button 更换图标", JSON.stringify(seen));
    t.check(seen[""] && !seen[""].button && seen[""].mark === "circle", "the column of no value: its mark no button", JSON.stringify(seen[""]));
    t.check(seen.已完成.mark === "circle" && !seen.已完成.icon && !(await page.$(".doc-database-app .db-note")), "an icon of no icon's kind (rocket): the default mark, the database editable", JSON.stringify(seen.已完成));

    // A press on the mark dragged toward another column moves nothing, opens nothing, types no name.
    await dragFrom(t, await markAt("进行中"), await spot(t, '.doc-database-app .board-col[data-col="待开始"] .board-head', { dx: 10, dy: 16 }), 20);
    await t.settle();
    t.check(JSON.stringify(optionsIn(await t.read(), "status")) === JSON.stringify(["待开始", "进行中", "已完成"]) && !(await pickerOpen()) && !(await page.$(".doc-database-app .board-head .th-input")), "a drag from the mark moves no column, opens no picker, types no name", JSON.stringify(optionsIn(await t.read(), "status")));
    // The column of no value's mark pressed: nothing.
    await page.mouse.click(...Object.values(await spot(t, '.doc-database-app .board-col[data-col=""] .board-mark')));
    await t.sleep(300);
    t.check(!(await pickerOpen()) && (await t.read()) === before, "the column of no value's mark opens nothing");

    // 进行中's mark: the picker below it, its three tabs; 🌵 picked.
    const mark = await page.evaluate(() => { const r = document.querySelector('.doc-database-app .board-col[data-col="进行中"] .board-mark-btn').getBoundingClientRect(); return { left: r.left, bottom: r.bottom }; });
    await openPicker("进行中");
    const placed = await page.evaluate(() => { const popup = document.querySelector(".ge-picker").closest(".ge-popup"); const r = popup.getBoundingClientRect(); return { left: r.left, top: r.top, tabs: [...popup.querySelectorAll(".ge-picker-tab")].map((tab) => tab.textContent), remove: Boolean(popup.querySelector('[data-act="remove"]')) }; });
    t.check(Math.abs(placed.left - mark.left) <= 1 && Math.abs(placed.top - (mark.bottom + 4)) <= 1 && placed.tabs.join() === "表情符号,图标,上传" && placed.remove, "the page's icon picker below the mark: 表情符号, 图标, 上传 and 移除", JSON.stringify({ placed, mark }));
    // Pressed again while open: it closes, nothing opens again.
    await page.mouse.click(...Object.values(await markAt("进行中")));
    await t.sleep(300);
    t.check(!(await pickerOpen()), "a second press on the mark closes its picker");
    await openPicker("进行中");
    await t.type("cactus");
    await t.sleep(200);
    await page.click('.ge-picker .ge-picker-cell[data-emoji="🌵"]');
    await t.settle();
    seen = await heads();
    t.check((await iconOf("进行中")) === "🌵" && seen.进行中.icon?.value === "🌵" && seen.进行中.icon.tag === "img" && seen.进行中.icon.src.startsWith("data:image/svg+xml") && JSON.stringify(seen.进行中.size) === "[16,16]" && !(await pickerOpen()), "an emoji picked: its picture in the head, 16px, the option's icon in the file", JSON.stringify({ icon: await iconOf("进行中"), seen: seen.进行中 }));
    t.check((await iconOf("已完成")) === "rocket" && seen.待开始.mark === "circle", "the others as they were: rocket kept as written, 待开始's default mark", JSON.stringify(seen));
    await atStart();
    await shoot(t, "board-icons-light");
    await undo(t);
    seen = await heads();
    t.check((await iconOf("进行中")) === undefined && !seen.进行中.icon && seen.进行中.mark === "circle", "one undo: no icon in the file, the default mark again", JSON.stringify({ icon: await iconOf("进行中"), seen: seen.进行中 }));

    // 待开始's: an icon of the 图标 tab in blue, then 移除.
    await openPicker("待开始", "icon");
    await t.type("飞机");
    await page.waitForFunction(() => document.querySelector('.ge-picker .ge-picker-icon-cell[data-icon="airplane"]')?.getBoundingClientRect().width > 0, { timeout: 10000, polling: 50 });
    await page.click('.ge-picker .ge-picker-icon-cell[data-icon="airplane"]');
    await t.sleep(150);
    if (await page.$(".ge-picker-icon-variations")) await page.click('.ge-picker-icon-variations [data-color="blue"]');
    await t.settle();
    const blue = (theme) => page.evaluate((theme) => {
      const probe = document.querySelector(".doc-database-app").appendChild(document.createElement("i"));
      probe.style.color = theme === "dark" ? "#2E7CD1" : "#337EA9";
      const color = getComputedStyle(probe).color;
      probe.remove();
      return color;
    }, theme);
    seen = await heads();
    const icon = await iconOf("待开始");
    t.check(/^\/icons\/airplane_[a-z]+\.svg$/.test(icon ?? "") && seen.待开始.icon?.value === icon && seen.待开始.icon.tag === "svg" && JSON.stringify(seen.待开始.size) === "[16,16]", "an icon of the 图标 tab: its SVG in the head, the option's icon in the file", JSON.stringify({ icon, seen: seen.待开始 }));
    if (icon === "/icons/airplane_blue.svg") t.check(seen.待开始.icon.color === (await blue("light")), "in its blue", JSON.stringify([seen.待开始.icon.color, await blue("light")]));
    await look(t, "dark", "zh");
    await atStart();
    await shoot(t, "board-icons-dark");
    seen = await heads();
    if (icon === "/icons/airplane_blue.svg") t.check(seen.待开始.icon.color === (await blue("dark")), "dark: its dark blue", JSON.stringify([seen.待开始.icon.color, await blue("dark")]));
    await look(t, "light", "zh");
    await openPicker("待开始");
    await page.click('.ge-picker [data-act="remove"]');
    await t.settle();
    seen = await heads();
    t.check((await iconOf("待开始")) === undefined && !seen.待开始.icon && seen.待开始.mark === "circle" && !(await pickerOpen()), "移除: no icon in the file, the default mark", JSON.stringify({ icon: await iconOf("待开始"), seen: seen.待开始 }));
    await undo(t);
    t.check((await iconOf("待开始")) === icon && (await heads()).待开始.icon?.value === icon, "one undo gives it back", JSON.stringify(await iconOf("待开始")));

    // An icon the Agent writes while the page is open: taken in, its picture made by the page.
    await t.agentEdit((text) => text.replace('"icon": "rocket"', '"icon": "🚀"'));
    await page.waitForFunction(() => document.querySelector('.doc-database > script[type="application/json"]')?.textContent.includes("🚀") && document.querySelector(".doc-database-app .db-head"), { timeout: 15000, polling: 100 }).catch(() => {});
    await t.sleep(300);
    await showView(t, 1);
    await page.waitForFunction(() => document.querySelector('.doc-database-app .board-col[data-col="已完成"] .board-icon img'), { timeout: 10000, polling: 100 }).catch(() => {});
    seen = await heads();
    t.check(seen.已完成?.icon?.value === "🚀" && seen.已完成.icon.tag === "img", "an icon the Agent wrote: shown once the page takes it in", JSON.stringify(seen.已完成));
    t.check(t.takeErrors().length === 0, "no errors on the page");

    // Every kind as the server serves it and as an export holds it: an image of the folder among them.
    await fs.mkdir(path.join(t.dir(), "assets"), { recursive: true });
    await fs.writeFile(path.join(t.dir(), "assets", "icon-0123456789ab.png"), Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64"));
    const kinds = none.replace('"icon": "rocket"', '"icon": "🚀"').replace('{ "name": "待开始", "color": "gray" }', '{ "name": "待开始", "color": "gray", "icon": "assets/icon-0123456789ab.png" }').replace('{ "name": "进行中", "color": "blue" }', '{ "name": "进行中", "color": "blue", "icon": "/icons/airplane_blue.svg" }');
    await t.agentEdit(pageOf("任务", `<p>前文</p>\n    ${kinds}\n    <p>后文</p>`));
    await t.open();
    await drawn(t);
    await showView(t, 1);
    seen = await heads();
    t.check(seen.待开始.icon?.tag === "img" && seen.待开始.icon.loaded && seen.进行中.icon?.tag === "svg" && seen.已完成.icon?.tag === "img", "served: each kind drawn from the pictures the page carries", JSON.stringify(seen));
    // Where the page carries none (taken away here: a database pasted from elsewhere carries none), the page editor makes them.
    const servedText = await t.read();
    await page.evaluate(() => document.querySelector(".doc-database > .doc-database-icons").remove());
    await showView(t, 0);
    await showView(t, 1);
    await page.waitForFunction(() => document.querySelectorAll(".doc-database-app .board-icon").length === 3 && document.querySelector('.doc-database-app .board-col[data-col="待开始"] .board-icon img')?.naturalWidth > 0, { timeout: 10000, polling: 100 }).catch(() => {});
    seen = await heads();
    t.check(seen.待开始.icon?.tag === "img" && seen.待开始.icon.loaded && seen.进行中.icon?.tag === "svg" && seen.已完成.icon?.tag === "img" && (await t.read()) === servedText, "none carried: the page makes each picture, nothing written", JSON.stringify(seen));
    const url = t.exportReport();
    await t.blank();
    const asked = [];
    const listen = (request) => { if (!/^(data|file|blob|about):/.test(request.url())) asked.push(request.url()); };
    page.on("request", listen);
    await page.goto(url, { waitUntil: "load" });
    await page.waitForSelector(".doc-database-app .db-head", { timeout: 15000 });
    await look(t, "light", "zh");
    await showView(t, 1);
    await t.sleep(300);
    seen = await heads();
    page.off("request", listen);
    t.check(seen.待开始.icon?.tag === "img" && seen.待开始.icon.src.startsWith("data:image/png") && seen.待开始.icon.loaded && seen.进行中.icon?.tag === "svg" && seen.已完成.icon?.tag === "img" && seen.已完成.icon.src.startsWith("data:image/svg+xml"), "the export: the image, the icon and the emoji in their heads, each held in the file", JSON.stringify(seen));
    t.check(asked.length === 0, "nothing asked of a server", JSON.stringify(asked));
    t.check(Object.values(seen).every((each) => !each.button), "none of them a button there", JSON.stringify(seen));
    t.check(seen.进行中.icon.color === (await blue("light")), "the icon in its blue", JSON.stringify(seen.进行中.icon.color));
    await toTop(t);
    await shoot(t, "board-icons-export-light");
    await look(t, "dark", "zh");
    t.check((await heads()).进行中.icon.color === (await blue("dark")), "dark: its dark blue", JSON.stringify((await heads()).进行中.icon.color));
    await toTop(t);
    await shoot(t, "board-icons-export-dark");
  },

  // A database whose options have icons (an icon of the 图标 tab, an emoji, a picture of the folder) copied whole and
  // pasted in its document and in another: the pictures the page carries for its icons (div.doc-database-icons) go
  // into no file, and each copy's board shows its icons (in the other document a picture of the first one's folder,
  // which goes with no copy, shows the default mark); 导出当前视图副本 carries the pictures, shown offline.
  async databaseBoardIconsCopied(t) {
    const { page } = t;
    // (Beside the document: <studio>/sample/assets/; its picture served
    // by the server's route, under the folder's base there: /~fp-<id>/__gallery/….)
    const served = "img:/~fp-";
    await fs.mkdir(path.join(t.dir(), "assets"), { recursive: true });
    await fs.writeFile(path.join(t.dir(), "assets", "icon-0123456789ab.png"), Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64"));
    const icons = ALL.replace('{ "name": "待开始", "color": "gray" }', '{ "name": "待开始", "color": "gray", "icon": "/icons/airplane_blue.svg" }')
      .replace('{ "name": "进行中", "color": "blue" }', '{ "name": "进行中", "color": "blue", "icon": "🚀" }')
      .replace('{ "name": "已完成", "color": "green", "done": true }', '{ "name": "已完成", "color": "green", "done": true, "icon": "assets/icon-0123456789ab.png" }');
    await t.agentEdit(pageOf("任务", `<p>前文</p>\n    ${icons}\n    <p>后文</p>`));
    // The icons each database's board shows, its board view shown: { 待开始: "svg", 进行中: "img:data", 已完成: "img:…" or "mark" }.
    const shown = async (where = page) => {
      await where.evaluate(() => document.querySelectorAll(".doc-database").forEach((host) => host.querySelectorAll(".doc-database-app .tab")[1]?.click()));
      await t.sleep(400);
      return where.evaluate(() => [...document.querySelectorAll(".doc-database")].map((host) => Object.fromEntries([...host.querySelectorAll(".doc-database-app .board-col")].filter((column) => column.dataset.col).map((column) => {
        const picture = column.querySelector(".board-head .board-icon > :is(img, svg)");
        const loaded = picture?.localName !== "img" || (picture.complete && picture.naturalWidth > 0);
        return [column.dataset.col, picture ? `${picture.localName}${picture.localName === "img" ? `:${picture.getAttribute("src").slice(0, 5)}` : ""}${loaded ? "" : ":broken"}` : "mark"];
      }))));
    };
    const stores = (text) => (text.match(/<div class="doc-database-icons"/g) ?? []).length;
    await t.open();
    await drawn(t);
    t.check(JSON.stringify(await shown()) === JSON.stringify([{ 待开始: "svg", 进行中: "img:data:", 已完成: served }]), "the database's board: its three icons", JSON.stringify(await shown()));
    // What the copy put on the clipboard, every kind of it.
    await page.evaluate(() => addEventListener("copy", (event) => { window.__copied = Object.fromEntries([...event.clipboardData.types].map((type) => [type, event.clipboardData.getData(type)])); }));
    await t.caret("前文");
    await t.press("Escape");
    await t.press("ArrowDown");
    await t.combo("Control", "c");
    await t.sleep(300);
    const copied = await page.evaluate(() => window.__copied ?? {});
    const own = Object.entries(copied).find(([type]) => type.includes("gallery"))?.[1] ?? "";
    const blocks = (() => { try { return JSON.parse(own).blocks ?? []; } catch { return []; } })();
    t.check(blocks.length === 1 && blocks[0].type === "copy" && blocks[0].data?.type === "database", "the database copied as itself, its data its markup", JSON.stringify({ types: Object.keys(copied), blocks: blocks.map((block) => [block.type, block.kind, block.data?.type]) }));
    const holds = (value) => JSON.stringify(value ?? "").includes("doc-database-icons");
    // Its data (what a paste anywhere but over its own unit makes it of), its HTML and its words for other programs hold
    // none of the pictures; the copy's own markup (`html`, the page's element as copyOf gives it, which says only which
    // block it is: compared with the unit's, never written) may.
    t.check(!holds(blocks[0]?.data) && !holds(copied["text/html"]) && !holds(copied["text/plain"]), "its data, its HTML and its words carry none of the pictures the page carries", JSON.stringify({ data: holds(blocks[0]?.data), html: holds(copied["text/html"]), text: holds(copied["text/plain"]), own: holds(blocks[0]?.html) }));

    // Pasted in its document: the file holds two databases and none of the pictures; the copy's board shows its icons.
    await t.caret("后文");
    await t.combo("Control", "v");
    await t.sleep(800);
    await t.settle();
    let text = await t.read();
    t.check((text.match(/<div class="doc-database"/g) ?? []).length === 2 && stores(text) === 0, "pasted in its document: two databases in the file, none of the pictures", JSON.stringify({ databases: (text.match(/<div class="doc-database"/g) ?? []).length, stores: stores(text) }));
    let boards = await shown();
    t.check(boards.length === 2 && boards.every((board) => board.待开始 === "svg" && board.进行中 === "img:data:" && board.已完成.startsWith("img:") && !board.已完成.endsWith("broken")), "each board shows its three icons", JSON.stringify(boards));
    await t.open();
    await drawn(t);
    boards = await shown();
    text = await t.read();
    t.check(boards.length === 2 && boards.every((board) => board.待开始 === "svg" && board.进行中 === "img:data:" && board.已完成 === served) && stores(text) === 0, "opened again: both drawn from the file's icons, the file still holding none of the pictures", JSON.stringify({ boards, stores: stores(text) }));

    // 导出当前视图副本 of the page: it carries the pictures, its boards showing the icons with no server.
    const copy = await page.evaluate(() => new Promise((resolve) => {
      let written = "";
      window.showSaveFilePicker = async () => ({ createWritable: async () => ({ write: async (html) => { written = html; }, close: async () => resolve(written) }) });
      document.querySelector("[data-doc-export-copy]").click();
    }));
    t.check(stores(copy) === 2 && !/doc-database-icons[^<]*>(?:(?!<\/div>)[\s\S])*__gallery/.test(copy), "the view copy carries each database's pictures, none by the server's address", JSON.stringify({ stores: stores(copy) }));
    const file = path.join(t.root, "view-copy-icons.html");
    await fs.writeFile(file, copy);
    await t.blank();
    const asked = [];
    const listen = (request) => { if (!/^(data|file|blob|about):/.test(request.url())) asked.push(request.url()); };
    page.on("request", listen);
    await page.goto(new URL(`file:///${file.replace(/\\/g, "/")}`).href, { waitUntil: "load" });
    await page.waitForSelector(".doc-database-app .db-head", { timeout: 15000 });
    boards = await shown();
    page.off("request", listen);
    t.check(boards.length === 2 && boards.every((board) => board.待开始 === "svg" && board.进行中 === "img:data:" && board.已完成 === "img:data:") && asked.length === 0, "the view copy opened alone: each board's icons, nothing asked of a server", JSON.stringify({ boards, asked }));

    // Pasted in another document: none of the pictures in its file; the icon and the emoji shown there.
    t.newReport("iconsto", "去处");
    // (A Gallery document's starter, the folder studio's: its empty paragraph after the header, scenarios/sidebar-places.mjs STARTER_AREA.)
    await t.write((await t.read("iconsto")).replace(STARTER_AREA, "\n    <p>去处开头</p>"), "iconsto");
    await t.open("iconsto");
    await t.caret("去处开头");
    await t.combo("Control", "v");
    await t.sleep(800);
    await t.settle();
    text = await t.read("iconsto");
    boards = await shown();
    t.check(text.includes('<div class="doc-database"') && stores(text) === 0, "pasted in another document: the database in its file, none of the pictures", text.slice(text.indexOf("去处开头"), text.indexOf("去处开头") + 300));
    t.check(boards.length === 1 && boards[0].待开始 === "svg" && boards[0].进行中 === "img:data:" && !boards[0].已完成.endsWith("broken"), "its board shows the icon and the emoji; the picture of the first document's folder no broken image", JSON.stringify(boards));
    await t.open("iconsto");
    await drawn(t);
    boards = await shown();
    t.check(boards.length === 1 && boards[0].待开始 === "svg" && boards[0].进行中 === "img:data:" && stores(await t.read("iconsto")) === 0, "opened again: the same, the file holding none of the pictures", JSON.stringify(boards));
    t.check(t.takeErrors().length === 0, "no errors on the page");
  },

  // A board's look (the user's 2026-11-29, of the designs shown him: 方案一, 浅灰泳道，白卡片): its columns pale lanes and
  // its cards white whatever the column, light and dark; a column's head a circle filling up by where its option
  // stands among the options (the first dashed and empty, the last full with a check, those between a part, each in
  // its option's ink; the column of no value an empty gray one), a dot where the board goes by another kind of
  // column; a card's options on a line of their own, its other values under a hairline as small icons and words (a
  // bar a 14px ring, a late date red, a box with its column's name); its head's ··· and + seen only with the
  // pointer on the column; the view's tabs rounded rectangles (7px); nothing written as it shows.
  async databaseBoardLook(t) {
    const { page } = t;
    await t.agentEdit(pageOf("产品迭代任务", `<p>前文</p>\n    ${SAMPLE}\n    <p>后文</p>`));
    await t.open();
    await drawn(t);
    await t.settle();
    await look(t, "light", "zh");
    const before = await t.read();
    await showView(t, 1);
    await toTop(t);
    await page.mouse.move(2, 2);
    await t.sleep(250);
    const seen = () => page.evaluate(() => {
      const style = (node, property) => getComputedStyle(node)[property];
      const columns = [...document.querySelectorAll(".doc-database-app .board-col")];
      // How far a mark is filled: none dashed, all with its check, else as far round as its part's arc ends.
      const partOf = (mark) => {
        if (mark.querySelector("circle[stroke-dasharray]")) return 0;
        if (mark.querySelector(".board-mark-check")) return 1;
        const [x, y] = (mark.querySelector("path").getAttribute("d").match(/[\d.]+/g) ?? []).slice(-2).map(Number);
        const turn = Math.atan2(x - 8, 8 - y);
        return (turn < 0 ? turn + 2 * Math.PI : turn) / (2 * Math.PI);
      };
      return {
        lanes: [...new Set(columns.map((column) => style(column, "backgroundColor")))],
        cards: [...new Set([...document.querySelectorAll(".doc-database-app .board .card")].map((card) => style(card, "backgroundColor")))],
        marks: columns.map((column) => {
          const mark = column.querySelector("svg.board-mark");
          return mark ? { col: column.dataset.col, part: partOf(mark), dashed: Boolean(mark.querySelector("circle[stroke-dasharray]")), check: Boolean(mark.querySelector(".board-mark-check")), pie: Boolean(mark.querySelector("path[fill='currentColor']")), color: style(mark, "color") } : { col: column.dataset.col, dot: Boolean(column.querySelector(".board-head .board-dot")) };
        }),
        tabs: [...new Set([...document.querySelectorAll(".doc-database-app .tab")].map((tab) => style(tab, "borderRadius")))],
        acts: columns.map((column) => style(column.querySelector(".board-acts"), "opacity")),
      };
    });
    const light = await seen();
    t.check(light.lanes.length === 1 && near(rgbOf(light.lanes[0]), [247, 247, 245, 1]) && light.cards.length === 1 && near(rgbOf(light.cards[0]), [255, 255, 255, 1]), "light: every column the same pale lane, every card white", JSON.stringify([light.lanes, light.cards]));
    const parts = light.marks.map((mark) => Math.round(mark.part * 100) / 100);
    t.check(JSON.stringify(parts) === JSON.stringify([0, 0.33, 0.67, 1]), "its heads: circles filling up by the options' order", JSON.stringify(light.marks));
    t.check(light.marks[0].dashed && !light.marks[0].pie && light.marks[1].pie && light.marks[2].pie && light.marks[3].check && !light.marks[3].dashed, "the first dashed and empty, those between a part, the last full with a check", JSON.stringify(light.marks));
    t.check(near(rgbOf(light.marks[1].color), [56, 125, 201]) && near(rgbOf(light.marks[3].color), [80, 148, 110]), "each in its option's ink (进行中 blue, 已完成 green)", JSON.stringify(light.marks.map((mark) => mark.color)));
    t.check(JSON.stringify(light.tabs) === JSON.stringify(["7px"]), "its tabs: rounded rectangles of 7px", JSON.stringify(light.tabs));
    t.check(light.acts.every((opacity) => opacity === "0"), "its heads' ··· and + unseen with the pointer away", JSON.stringify(light.acts));
    await page.mouse.move(...Object.values(await spot(t, '.doc-database-app .board-col[data-col="s2"] .board-head', { dx: 60 })));
    await t.sleep(300);
    const hovered = await seen();
    t.check(hovered.acts[1] === "1" && hovered.acts.filter((opacity) => opacity === "0").length === 3, "the pointer on 进行中: its ··· and + seen, the others' not", JSON.stringify(hovered.acts));
    const card = await page.evaluate(() => {
      const node = [...document.querySelectorAll(".doc-database-app .board .card")].find((each) => each.textContent.includes("数据表列类型识别"));
      const ring = node.querySelector(".card-meta .ring svg");
      return {
        tags: [...node.querySelectorAll(".card-tags .pill")].map((pill) => pill.textContent),
        meta: [...node.querySelectorAll(".card-meta > .card-meta-item")].map((item) => `${item.dataset.docTip}:${item.textContent}:${item.querySelector(".prop-ic") ? "icon" : item.querySelector(".ring") ? "ring" : "-"}`),
        ring: ring ? [ring.getBoundingClientRect().width, ring.getBoundingClientRect().height] : null,
        bars: document.querySelectorAll(".doc-database-app .board .bar").length,
        line: getComputedStyle(node.querySelector(".card-meta")).borderTopStyle,
      };
    });
    t.check(JSON.stringify(card.tags) === JSON.stringify(["P0", "周舟"]), "a card's options on a line of their own (优先级, 负责人: single selects, each a pill)", JSON.stringify(card));
    t.check(card.meta.length === 2 && card.meta[0].startsWith("截止日期:") && card.meta[0].endsWith(":icon") && card.meta[1] === "进度:60%:ring" && card.line === "solid", "under a hairline its date (an icon and words) and its progress (a ring and its words)", JSON.stringify(card));
    t.check(card.ring && Math.round(card.ring[0]) === 14 && Math.round(card.ring[1]) === 14 && card.bars === 0, "the progress a 14px ring, no bar on the board", JSON.stringify(card));
    // Its words under its title (the user's 2026-11-29: 在卡片的标题下面会一行或两行灰色的字，根据实际情况显示0行或1行或2行): the
    // records' notes in gray, two lines at most; a card of none with nothing there, its options 8px under its title.
    const words = await page.evaluate(() => {
      const of = (title) => {
        const node = [...document.querySelectorAll(".doc-database-app .board .card")].find((each) => each.querySelector(".card-title").textContent.includes(title));
        const desc = node.querySelector(".card-desc");
        const head = node.querySelector(".card-title").getBoundingClientRect();
        const tags = node.querySelector(".card-tags").getBoundingClientRect();
        if (!desc) return { none: true, gap: tags.top - head.bottom };
        const box = desc.getBoundingClientRect();
        const style = getComputedStyle(desc);
        return { text: desc.textContent, tips: [...desc.querySelectorAll("[data-doc-tip]")].map((each) => each.dataset.docTip), after: desc.previousElementSibling === node.querySelector(".card-title") && box.top >= head.bottom && box.bottom <= tags.top, lines: Math.round(box.height / parseFloat(style.lineHeight)), cut: desc.scrollHeight > desc.clientHeight + 1, color: style.color, size: style.fontSize };
      };
      return { short: of("数据表列类型识别"), long: of("大表虚拟滚动"), none: of("导出 CSV") };
    });
    t.check(words.short.text === "粘贴后自动判断日期、数字列，保留 000123 这类编号。" && JSON.stringify(words.short.tips) === JSON.stringify(["备注"]) && words.short.after && near(rgbOf(words.short.color), [113, 110, 105]) && words.short.size === "13px", "a record's notes under its title, in gray 13px words, before its options", JSON.stringify(words.short));
    t.check(words.short.lines === 2 && words.long.lines === 2 && words.long.cut, "two lines at most: a longer note cut there", JSON.stringify(words));
    t.check(words.none.none && Math.abs(words.none.gap - 8) < 1, "a card of no notes: nothing under its title, its options right under it", JSON.stringify(words.none));
    await look(t, "dark", "zh");
    const dark = await seen();
    t.check(dark.lanes.length === 1 && near(rgbOf(dark.lanes[0]), [31, 31, 31, 1]) && dark.cards.length === 1 && near(rgbOf(dark.cards[0]), [38, 38, 38, 1]), "dark: every column the same dark lane, every card the same dark gray", JSON.stringify([dark.lanes, dark.cards]));
    await toTop(t);
    await shoot(t, "board-look-dark");
    await look(t, "light", "zh");
    await t.sleep(300);
    t.check((await t.state()) === "saved" && (await t.read()) === before, "nothing written as it shows");

    // A board of a record with no value, by a select and by a box: an empty gray circle for the column of no value;
    // dots by the box; a late date red, a number an icon and words, a box its column's name beside it; a text column
    // and the notes under the title, one after the other in the columns' order, not under the hairline.
    await t.agentEdit(pageOf("任务", `<p>前文</p>
    <div class="doc-database">
      <script type="application/json">{ "columns": [{ "id": "title", "name": "任务", "type": "title" }, { "id": "status", "name": "状态", "type": "select", "options": [{ "id": "a", "name": "待开始", "color": "gray" }, { "id": "b", "name": "已完成", "color": "green" }] }, { "id": "due", "name": "截止日期", "type": "date" }, { "id": "memo", "name": "说明", "type": "text" }, { "id": "est", "name": "估时", "type": "number" }, { "id": "ok", "name": "已验收", "type": "checkbox" }, { "id": "note", "name": "备注", "type": "text", "notes": true }], "views": [{ "id": "v1", "name": "按状态", "layout": "board", "boardBy": "status" }, { "id": "v2", "name": "按验收", "layout": "board", "boardBy": "ok" }] }</script>
      <table>
        <thead><tr><th data-column="title">任务</th><th data-column="status">状态</th><th data-column="due">截止日期</th><th data-column="memo">说明</th><th data-column="est">估时</th><th data-column="ok">已验收</th><th data-column="note">备注</th></tr></thead>
        <tbody><tr><td>写方案</td><td>待开始</td><td>2020-01-02</td><td>先列提纲</td><td>3</td><td>✓</td><td>第一行<br>第二行<br>第三行</td></tr><tr><td>评审</td><td></td><td></td><td></td><td></td><td></td><td></td></tr></tbody>
      </table>
    </div>
    <p>后文</p>`));
    await t.open();
    await drawn(t);
    await t.settle();
    await look(t, "light", "zh");
    await showView(t, 0);
    const small = await page.evaluate(() => {
      const columns = [...document.querySelectorAll(".doc-database-app .board-col")];
      const none = columns.find((column) => column.dataset.col === "");
      const mark = none?.querySelector("svg.board-mark");
      const late = document.querySelector('.doc-database-app .card-meta-item[data-doc-tip="截止日期"]');
      return {
        keys: columns.map((column) => column.dataset.col),
        none: mark ? { part: mark.querySelector("circle[stroke-dasharray]") ? 0 : -1, dashed: Boolean(mark.querySelector("circle[stroke-dasharray]")), color: getComputedStyle(mark).color, count: getComputedStyle(none.querySelector(".group-n")).color } : null,
        late: late ? { late: late.classList.contains("late"), color: getComputedStyle(late).color } : null,
        meta: [...(columns[0].querySelector(".card-meta")?.children ?? [])].map((item) => `${item.dataset.docTip}:${item.textContent}:${item.querySelector(".prop-ic") ? "icon" : item.querySelector(".cbox") ? "box" : "-"}`),
        desc: [...document.querySelectorAll(".doc-database-app .board .card")].map((node) => {
          const desc = node.querySelector(".card-desc");
          return desc ? { text: desc.textContent, tips: [...desc.querySelectorAll("[data-doc-tip]")].map((each) => each.dataset.docTip), lines: Math.round(desc.getBoundingClientRect().height / parseFloat(getComputedStyle(desc).lineHeight)), cut: desc.scrollHeight > desc.clientHeight + 1 } : null;
        }),
      };
    });
    t.check(JSON.stringify(small.desc[0] && [small.desc[0].text, small.desc[0].tips]) === JSON.stringify(["先列提纲 · 第一行\n第二行\n第三行", ["说明", "备注"]]) && small.desc[0].lines === 2 && small.desc[0].cut && small.desc[1] === null, "a text column and the notes under the title, in the columns' order, two lines at most (a note's line breaks kept); a card of neither, none", JSON.stringify(small.desc));
    t.check(JSON.stringify(small.keys) === JSON.stringify(["a", "b", ""]) && small.none?.part === 0 && small.none.dashed && small.none.color === small.none.count, "the column of no value: an empty dashed circle in gray", JSON.stringify(small));
    t.check(small.late?.late && rgbOf(small.late.color)[0] > rgbOf(small.late.color)[2] + 60, "a late date red, its icon too", JSON.stringify(small.late));
    t.check(small.meta.length === 3 && small.meta[0].startsWith("截止日期:") && small.meta[0].endsWith(":icon") && small.meta[1] === "估时:3:icon" && small.meta[2] === "已验收:已验收:box", "a number an icon and words, a box with its column's name", JSON.stringify(small.meta));
    await showView(t, 1);
    const dots = await page.evaluate(() => [...document.querySelectorAll(".doc-database-app .board-col")].map((column) => `${column.dataset.col}:${Boolean(column.querySelector(".board-head .board-dot"))}:${Boolean(column.querySelector("svg.board-mark"))}`));
    t.check(dots.length === 2 && dots.every((each) => each.endsWith(":true:false")), "by a box: a dot in each head, no circle", JSON.stringify(dots));
    // 新建 at a column's foot: a button as wide as its icon and words (the user's 2026-11-29: 只包裹了新建文字的，而不是一整行，
    // 要像左下角的设置一样), round as the workbench's 设置 (8px, 10px in each side), its gray under the pointer on it alone;
    // pressed, a record of that column at its end, opened.
    await showView(t, 0);
    const foot = (hovered) => page.evaluate((hovered) => {
      const add = document.querySelector('.doc-database-app .board-col[data-col="a"] .board-add');
      const style = getComputedStyle(add);
      const parts = [...add.children].map((node) => node.getBoundingClientRect());
      const box = add.getBoundingClientRect();
      const column = add.parentElement;
      const room = column.clientWidth - parseFloat(getComputedStyle(column).paddingLeft) - parseFloat(getComputedStyle(column).paddingRight);
      const cards = [...column.querySelectorAll(".board-cards > .card-slot")].map((node) => node.getBoundingClientRect());
      return { gap: cards.length ? Math.round((box.top - cards.at(-1).bottom) * 100) / 100 : null, between: parseFloat(getComputedStyle(column.querySelector(".board-cards")).rowGap), hovered: add.matches(":hover") === hovered, width: box.width, content: parts.at(-1).right - parts[0].left, room, left: box.left - column.getBoundingClientRect().left, radius: style.borderRadius, padding: `${style.paddingLeft} ${style.paddingRight}`, fill: style.backgroundColor, lane: getComputedStyle(column).backgroundColor };
    }, hovered);
    await page.mouse.move(2, 2);
    await t.sleep(200);
    const resting = await foot(false);
    t.check(Math.abs(resting.width - resting.content - 20) < 1 && resting.width < resting.room - 60 && resting.radius === "8px" && resting.padding === "10px 10px" && rgbOf(resting.fill)[3] === 0, "新建: a button as wide as its icon and words, 8px round, 10px in, no fill at rest", JSON.stringify(resting));
    await page.mouse.move(...Object.values(await spot(t, '.doc-database-app .board-col[data-col="a"] .board-add')));
    await t.sleep(250);
    t.check(resting.gap !== null && resting.between !== null && Math.abs(resting.gap - resting.between) < 0.5, "新建 as far under the last card as one card under another (the user's 2026-11-30: 和卡片和卡片之间的间距差不多)", JSON.stringify(resting));
    const onIt = await foot(true);
    t.check(onIt.hovered && near(rgbOf(onIt.fill), [33, 27, 23, 0.05]) && onIt.lane === resting.lane, "the pointer on it: its own gray (the workbench's 设置's), the lane as it was", JSON.stringify(onIt));
    await page.mouse.click(...Object.values(await spot(t, '.doc-database-app .board-col[data-col="a"] .board-add')));
    await t.sleep(300);
    await t.settle();
    const added = rowsIn(await t.read());
    t.check(added.length === 3 && added[1][0] === "" && added[1][1] === "待开始" && added[2][0] === "评审" && (await peekTitle(t)) !== null, "新建 at 待开始's foot: a record of 待开始 after its last, opened", JSON.stringify(added));
    await page.keyboard.press("Escape");
    await t.sleep(200);
    t.check(t.takeErrors().length === 0, "no errors on the page");
  },

  // A calendar: an item dragged to another day writes that day (one step of undo); 未排期 lists the record whose
  // date is no date, and its item dragged out onto a day writes that day too, the card faded while it is held.
  async databaseCalendarDrag(t) {
    const { page } = t;
    await t.agentEdit(pageOf("任务", `<p>前文</p>\n    ${ALL}\n    <p>后文</p>`));
    await t.open();
    await drawn(t);
    await look(t, "light", "zh");
    await showView(t, 2);
    await november(t);
    const before = await t.read();
    await dragFrom(t, await spot(t, '.doc-database-app .cal-day[data-day="2026-11-12"] .cal-item', { dx: 20, dy: 8 }), await spot(t, '.doc-database-app .cal-day[data-day="2026-11-20"]'));
    await t.settle();
    let rows = rowsIn(await t.read());
    t.check(rows.find((row) => row[0] === "登录页改版")?.[4] === "2026-11-20", "dragged to the 20th: its date in the file", JSON.stringify(rows.map((row) => row[4])));
    const there = await page.evaluate(() => document.querySelector('.doc-database-app .cal-day[data-day="2026-11-20"]').textContent.includes("登录页改版"));
    t.check(there, "and drawn on that day");
    await undo(t);
    t.check(rowsIn(await t.read()).find((row) => row[0] === "登录页改版")?.[4] === "2026-11-12", "one undo puts it back");
    // 未排期: 日历视图, whose 截止日期 says 下周.
    await page.evaluate(() => document.querySelector(".doc-database-app .cal-head > .btn").click());
    await t.sleep(300);
    const listed = await page.evaluate(() => [...document.querySelectorAll(".doc-database-app .cal-pop .cal-item")].map((item) => item.textContent));
    t.check(listed.length === 1 && listed[0].includes("日历视图"), "未排期 lists the record with no date", JSON.stringify(listed));
    await toTop(t);
    await shoot(t, "calendar-undated-light");
    // Held and moved out over the month: the card fades away; let go on the 18th.
    const from = await spot(t, ".doc-database-app .cal-pop .cal-item", { dx: 20, dy: 10 });
    const to = await spot(t, '.doc-database-app .cal-day[data-day="2026-11-18"]');
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    for (let step = 1; step <= 14; step++) await page.mouse.move(from.x + ((to.x - from.x) * step) / 14, from.y + ((to.y - from.y) * step) / 14);
    await t.sleep(150);
    await shoot(t, "calendar-dragging-out");
    const held = await page.evaluate(() => ({ faded: document.querySelector(".doc-database-app .cal-pop")?.classList.contains("dragging-out"), over: document.querySelector(".doc-database-app .cal-day.over")?.dataset.day }));
    await page.mouse.up();
    await t.settle();
    t.check(held.faded === true && held.over === "2026-11-18", "while it is held the card fades away, the day under it marked", JSON.stringify(held));
    rows = rowsIn(await t.read());
    t.check(rows.find((row) => row[0] === "日历视图")?.[4] === "2026-11-18", "let go on the 18th: its date written", JSON.stringify(rows.map((row) => row[4])));
    const after = await page.evaluate(() => ({ open: Boolean(document.querySelector(".doc-database-app .cal-pop")), faded: document.querySelector(".doc-database-app .cal-pop")?.classList.contains("dragging-out"), items: document.querySelectorAll(".doc-database-app .cal-pop .cal-item").length, count: document.querySelector(".doc-database-app .cal-head > .btn").textContent }));
    t.check(after.open && !after.faded && after.items === 0 && after.count.includes("0"), "the card shows again, holding none", JSON.stringify(after));
    await page.keyboard.press("Escape");
    await undo(t);
    t.check(JSON.stringify(rowsIn(await t.read())) === JSON.stringify(rowsIn(before)), "one undo: the records as they were", JSON.stringify(rowsIn(await t.read()).map((row) => row[4])));
    // A day's +: a record of that day, opened.
    await page.mouse.move(...Object.values(await spot(t, '.doc-database-app .cal-day[data-day="2026-11-26"]')));
    await t.sleep(200);
    await page.mouse.click(...Object.values(await spot(t, '.doc-database-app .cal-day[data-day="2026-11-26"] .hover-only')));
    await t.settle();
    rows = rowsIn(await t.read());
    const peek = await page.evaluate(() => Boolean(document.querySelector(".doc-database-app .peek, .doc-database-pages[data-doc-peek]")));
    t.check(rows.length === 4 && rows[3][4] === "2026-11-26" && peek, "a day's +: a record of that day, opened", JSON.stringify(rows.map((row) => row[4])));
    await page.keyboard.press("Escape");
    t.check(t.takeErrors().length === 0, "no errors on the page");
  },

  // A wall of cards and a list: a card and a line pressed open their record; a card's ··· (flat, no shadow) gives its
  // menu; the round + past the last makes a record, opened.
  async databaseCardsOpen(t) {
    const { page } = t;
    await t.agentEdit(pageOf("任务", `<p>前文</p>\n    ${ALL}\n    <p>后文</p>`));
    await t.open();
    await drawn(t);
    await showView(t, 4);
    await page.mouse.click(...Object.values(await spot(t, ".doc-database-app .gallery > .card", { words: "公式引擎", dx: 60, dy: 50 })));
    await t.sleep(350);
    t.check((await peekTitle(t))?.includes("公式引擎"), "a card pressed: its record open", String(await peekTitle(t)));
    await page.keyboard.press("Escape");
    await t.sleep(250);
    // The ···: Gallery's flat button, its menu.
    const card = await spot(t, ".doc-database-app .gallery > .card", { words: "登录页改版", dx: 60, dy: 30 });
    await page.mouse.move(card.x, card.y);
    await t.sleep(200);
    const flat = await page.evaluate(() => {
      const more = [...document.querySelectorAll(".doc-database-app .gallery > .card")].find((node) => node.textContent.includes("登录页改版")).querySelector(".card-more");
      const style = getComputedStyle(more);
      return { shadow: style.boxShadow, fill: style.backgroundColor, shown: style.opacity };
    });
    t.check(flat.shadow === "none" && flat.fill === "rgba(0, 0, 0, 0)" && flat.shown === "1", "its ···: no shadow, no fill at rest", JSON.stringify(flat));
    await shoot(t, "gallery-card-hover");
    await page.evaluate(() => [...document.querySelectorAll(".doc-database-app .gallery > .card")].find((node) => node.textContent.includes("登录页改版")).querySelector(".card-more").click());
    await t.sleep(250);
    const menu = await page.evaluate(() => [...document.querySelectorAll(".doc-database-app .popover .menu-item")].map((row) => row.textContent.trim()));
    t.check(menu.includes("创建副本") && menu.includes("删除"), "its menu", JSON.stringify(menu));
    await page.keyboard.press("Escape");
    // The round + past the last card: a record, opened.
    const end = await spot(t, ".doc-database-app .gallery .end-zone");
    await page.mouse.move(end.x, end.y);
    await t.sleep(250);
    await page.mouse.click(end.x, end.y);
    await t.settle();
    t.check(rowsIn(await t.read()).length === 4 && Boolean(await peekTitle(t) !== null), "the round +: a record, opened", JSON.stringify(rowsIn(await t.read()).length));
    await page.keyboard.press("Escape");
    await t.sleep(250);
    // The list: a line pressed.
    await showView(t, 3);
    await page.mouse.click(...Object.values(await spot(t, ".doc-database-app .list-row", { words: "公式引擎" })));
    await t.sleep(350);
    t.check((await peekTitle(t))?.includes("公式引擎"), "a line pressed: its record open", String(await peekTitle(t)));
    await page.keyboard.press("Escape");
    t.check(t.takeErrors().length === 0, "no errors on the page");
  },

  // A record's details opened by a press on what stands for it, and closed by a second press on the same (the user's
  // 2026-11-29: 我点击打开子页面后，再点击一次，就是自动关闭子页面): a board's card, a list's line, a table's 打开; a press on
  // another record's switches the details to that one. At the side, where nothing covers the view beside them.
  async databaseOpenToggle(t) {
    const { page } = t;
    await t.agentEdit(pageOf("任务", `<p>前文</p>\n    ${ALL}\n    <p>后文</p>`));
    await t.open();
    await drawn(t);
    await look(t, "light", "zh");
    const open = async () => {
      await t.sleep(450);
      const title = await peekTitle(t);
      return title === null ? null : title.trim().split(/\s/)[0];
    };
    // Pressed by the pointer, found again each time (the details at the side may move the page beside them).
    const press = async (selector, words, at = {}) => {
      await toTop(t);
      const point = await spot(t, selector, { words, ...at });
      await page.mouse.move(point.x, point.y);
      await t.sleep(150);
      await page.mouse.click(point.x, point.y);
      return open();
    };
    const sides = [];
    // A board's card.
    await showView(t, 1);
    const card = { dx: 24, dy: 14 };
    sides.push(["board", await press(".doc-database-app .board .card", "公式引擎", card), await press(".doc-database-app .board .card", "公式引擎", card), await press(".doc-database-app .board .card", "公式引擎", card), await press(".doc-database-app .board .card", "日历视图", card)]);
    await page.keyboard.press("Escape");
    await t.sleep(400);
    // A list's line.
    await showView(t, 3);
    const line = { dx: 40 };
    sides.push(["list", await press(".doc-database-app .list-row", "公式引擎", line), await press(".doc-database-app .list-row", "公式引擎", line), await press(".doc-database-app .list-row", "公式引擎", line), await press(".doc-database-app .list-row", "登录页改版", line)]);
    await page.keyboard.press("Escape");
    await t.sleep(400);
    // A table's 打开 (under the pointer on its row's title).
    await showView(t, 0);
    const button = async (title) => {
      await toTop(t);
      const cell = await spot(t, '.doc-database-app [data-rowid] .td[data-prop="title"]', { words: title, dx: 20 });
      await page.mouse.move(cell.x, cell.y);
      await t.sleep(200);
      const at = await page.evaluate((title) => {
        const row = [...document.querySelectorAll(".doc-database-app [data-rowid]")].find((each) => each.textContent.includes(title));
        const rect = row.querySelector(".open-btn").getBoundingClientRect();
        return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
      }, title);
      await page.mouse.click(at.x, at.y);
      return open();
    };
    sides.push(["table", await button("公式引擎"), await button("公式引擎"), await button("公式引擎"), await button("登录页改版")]);
    await page.keyboard.press("Escape");
    await t.sleep(300);
    // (The board's other record one of its first column: the details at the side cover its last columns.)
    for (const [where, first, second, third, other] of sides) {
      t.check(first === "公式引擎" && second === null && third === "公式引擎", `${where}: pressed, its record open; pressed again, closed; again, open`, JSON.stringify({ first, second, third }));
      t.check(other === (where === "board" ? "日历视图" : "登录页改版"), `${where}: another pressed while one is open, the details switch to it`, String(other));
    }
    t.check(t.takeErrors().length === 0, "no errors on the page");
  },

  // A layout's own settings in the view's settings (布局): a board's card size and what its columns are by, each
  // written into the view (one step of undo) and drawn at once.
  async databaseLayoutSettings(t) {
    const { page } = t;
    await t.agentEdit(pageOf("任务", `<p>前文</p>
    ${ALL}
    <p>后文</p>`));
    await t.open();
    await drawn(t);
    await showView(t, 1);
    const row = (words) => page.evaluate((words) => [...document.querySelectorAll(".doc-database-app .popover .menu-item")].find((node) => node.textContent.includes(words)).click(), words);
    await page.evaluate(() => document.querySelector(".doc-database-app .tool-settings").click());
    await t.sleep(250);
    await row("布局");
    await t.sleep(250);
    await page.evaluate(() => [...document.querySelectorAll(".doc-database-app .popover .seg button")].find((button) => button.textContent === "大").click());
    await t.settle();
    const size = await page.evaluate(() => [document.querySelector(".doc-database-app .board").className, document.querySelector(".doc-database-app .board-col").getBoundingClientRect().width]);
    t.check(boardIn(await t.read())?.cardSize === "l" && size[0].includes("size-l") && Math.round(size[1]) === 324, "大: the view's card size in the file, its columns wider", JSON.stringify([boardIn(await t.read()), size]));
    await row("分栏依据");
    await t.sleep(250);
    await row("负责人");
    await t.settle();
    const columns = await page.evaluate(() => [...document.querySelectorAll(".doc-database-app .board-col")].map((column) => column.dataset.col));
    t.check(boardIn(await t.read())?.boardBy === "owner" && JSON.stringify(columns) === JSON.stringify(["林夏", "周舟"]), "its columns by 负责人", JSON.stringify([boardIn(await t.read()), columns]));
    await page.keyboard.press("Escape");
    await undo(t);
    t.check(boardIn(await t.read())?.boardBy === "status", "one undo: by 状态 again", JSON.stringify(boardIn(await t.read())));
    t.check(t.takeErrors().length === 0, "no errors on the page");
  },

  // In an export each layout of cards draws its records read-only: no ···, no +, no column's menu, nothing moves
  // when dragged; a card still opens its record, a calendar still goes from month to month.
  async databaseLayoutsExport(t) {
    const { page } = t;
    await t.agentEdit(pageOf("任务", `<p>前文</p>
    ${ALL}
    <p>后文</p>`));
    const url = t.exportReport();
    const errors = [];
    const listen = (message) => { if (message.type() === "error") errors.push(message.text()); };
    page.on("console", listen);
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(url, { waitUntil: "load" });
    await page.waitForSelector(".doc-database-app .db-head", { timeout: 15000 });
    const shown = (selector) => page.evaluate((selector) => [...document.querySelectorAll(selector)].filter((node) => node.getClientRects().length > 0 && !node.closest("[hidden]")).length, selector);
    const tools = ".doc-database-app :is(.card-more, .end-plus, .board-acts, .col-add-zone, .cal-day .icon-btn)";
    const seen = {};
    for (const [index, name] of [[1, "board"], [2, "calendar"], [3, "list"], [4, "gallery"]]) {
      await showView(t, index);
      seen[name] = await shown(tools);
    }
    t.check(Object.values(seen).every((count) => count === 0), "no control of editing in any layout", JSON.stringify(seen));
    await showView(t, 1);
    const before = await page.evaluate(() => [...document.querySelectorAll(".doc-database-app .board-col")].map((column) => `${column.dataset.col}:${column.querySelectorAll(".card").length}`).join());
    await dragFrom(t, await spot(t, ".doc-database-app .card", { words: "日历视图", dx: 30, dy: 14 }), await spot(t, ".doc-database-app .card", { words: "公式引擎", dx: 30, dy: 6 }));
    const after = await page.evaluate(() => [...document.querySelectorAll(".doc-database-app .board-col")].map((column) => `${column.dataset.col}:${column.querySelectorAll(".card").length}`).join());
    t.check(before === after, "a card dragged moves nothing", JSON.stringify([before, after]));
    await page.mouse.click(...Object.values(await spot(t, ".doc-database-app .card", { words: "公式引擎", dx: 40, dy: 12 })));
    await t.sleep(300);
    t.check((await peekTitle(t))?.includes("公式引擎"), "a card opens its record", String(await peekTitle(t)));
    await page.keyboard.press("Escape");
    await showView(t, 2);
    const month = await page.evaluate(() => document.querySelector(".doc-database-app .cal-title").textContent);
    await page.evaluate(() => document.querySelectorAll(".doc-database-app .cal-head .icon-btn")[1].click());
    await t.sleep(150);
    const next = await page.evaluate(() => document.querySelector(".doc-database-app .cal-title").textContent);
    t.check(month !== next, "the calendar goes to the next month", JSON.stringify([month, next]));
    page.off("console", listen);
    t.check(errors.length === 0, "no errors in the export", JSON.stringify(errors));
  },

  // A board with no select to make columns of, a calendar with no date: each says so, writing nothing as it shows, and
  // offers to choose one: its button opens the view's settings at its layout.
  async databaseLayoutsEmpty(t) {
    const { page } = t;
    await t.agentEdit(pageOf("任务", `<p>前文</p>
    <div class="doc-database">
      <script type="application/json">{ "columns": [{ "id": "title", "name": "任务", "type": "title" }, { "id": "owner", "name": "负责人", "type": "text" }], "views": [{ "id": "v1", "name": "看板", "layout": "board" }, { "id": "v2", "name": "日历", "layout": "calendar" }] }</script>
      <table>
        <thead><tr><th data-column="title">任务</th><th data-column="owner">负责人</th></tr></thead>
        <tbody><tr><td>写方案</td><td>林夏</td></tr><tr><td>评审</td><td>周舟</td></tr></tbody>
      </table>
    </div>
    <p>后文</p>`));
    await t.open();
    await drawn(t);
    await t.settle();
    await look(t, "light", "zh");
    const before = await t.read();
    const said = await page.evaluate(() => document.querySelector(".doc-database-app .db-body .empty-state")?.textContent);
    t.check(said?.includes("看板按一个单选属性分栏") && said.includes("选择分栏依据"), "a board with no select says so and offers to choose one", String(said));
    await toTop(t);
    await shoot(t, "board-empty");
    await page.evaluate(() => document.querySelector(".doc-database-app .db-body .empty-state button").click());
    await t.sleep(300);
    const settings = await page.evaluate(() => ({ title: document.querySelector(".doc-database-app .popover .page-title")?.textContent, rows: [...document.querySelectorAll(".doc-database-app .popover .menu-item")].map((row) => row.textContent.trim()) }));
    t.check(settings.title === "布局" && settings.rows.some((words) => words.startsWith("分栏依据")), "its button: the view's settings at its layout, 分栏依据 there", JSON.stringify(settings));
    await page.keyboard.press("Escape");
    await t.sleep(200);
    await showView(t, 1);
    const calendar = await page.evaluate(() => document.querySelector(".doc-database-app .db-body .empty-state")?.textContent);
    t.check(calendar?.includes("日历按一个日期属性排布") && calendar.includes("选择日期依据"), "a calendar with no date says so and offers to choose one", String(calendar));
    await t.sleep(300);
    t.check((await t.state()) === "saved" && (await t.read()) === before, "nothing written as they show");
    t.check(t.takeErrors().length === 0, "no errors on the page");
  },
  // The edges of what scrolls in a database (the user's 2026-11-24): the board within the database's own edges (no
  // card past them, where the page's selection of the block ends), fading at an edge columns lie past, its cards of
  // no column's color in the dark too; the table's right edge fading while columns lie past it; a cell's options running on to just inside its line and fading
  // there, not cut short; a header's name not moving as it turns into the field it is typed in; a tab pressed
  // that stands partly past the row's edge sliding in whole.
  async databaseEdges(t) {
    const { page } = t;
    await t.agentEdit(pageOf("产品迭代任务", `<p>前文</p>
    ${SAMPLE}
    <p>后文</p>`));
    await t.open();
    await drawn(t);
    await t.settle();
    await look(t, "light", "zh");
    let before = await t.read();
    await showView(t, 1);
    await toTop(t);
    const board = () => page.evaluate(() => {
      const node = document.querySelector(".doc-database-app .board");
      const host = document.querySelector(".doc-database").getBoundingClientRect();
      const box = node.getBoundingClientRect();
      return { inside: box.left >= host.left - 0.5 && box.right <= host.right + 0.5, start: node.classList.contains("more-start"), end: node.classList.contains("more-end"), mask: getComputedStyle(node).maskImage, room: node.scrollWidth - node.clientWidth };
    });
    const scrollBoard = async (to) => { await page.evaluate((to) => { const node = document.querySelector(".doc-database-app .board"); node.scrollLeft = to === "end" ? node.scrollWidth : to; }, to); await t.sleep(250); };
    let seen = await board();
    t.check(seen.inside && seen.room > 50, "the board scrolls within the database's edges", JSON.stringify(seen));
    t.check(!seen.start && seen.end && seen.mask.includes("linear-gradient"), "at its start: its right edge fades, its left does not", JSON.stringify(seen));
    // The fades follow the scroll itself (the scroll's progress drives them, in the frame the board moves in: a fast
    // swipe left the classes' fade a step behind): 5px scrolled, a 5px fade at the start; 4px from the end, 4px there.
    const follows = await page.evaluate(async () => {
      if (!CSS.supports("animation-timeline: scroll()")) return { skipped: true };
      const node = document.querySelector(".doc-database-app .board");
      const frame = () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
      node.scrollLeft = 5;
      await frame();
      const start = getComputedStyle(node).getPropertyValue("--board-fade-start");
      node.scrollLeft = node.scrollWidth - node.clientWidth - 4;
      await frame();
      const end = getComputedStyle(node).getPropertyValue("--board-fade-end");
      node.scrollLeft = 0;
      await frame();
      return { start, end };
    });
    t.check(follows.skipped || (follows.start === "5px" && follows.end === "4px"), "the fades follow the scroll itself", JSON.stringify(follows));
    // Swiped sideways, then the wheel turned down over it: the page scrolls, the board never up or down (the user's
    // 2026-11-24: the wheel moved the board up and down and not the page).
    const over = await page.evaluate(() => { const r = document.querySelector(".doc-database-app .board").getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + 60 }; });
    await page.mouse.move(over.x, over.y);
    await page.mouse.wheel({ deltaX: 120 });
    await t.sleep(150);
    const pageBefore = await page.evaluate(() => scrollY);
    for (let turn = 0; turn < 3; turn++) {
      await page.mouse.wheel({ deltaY: 100 });
      await t.sleep(120);
    }
    const wheeled = await page.evaluate((before) => { const node = document.querySelector(".doc-database-app .board"); return { boardTop: node.scrollTop, overflowY: getComputedStyle(node).overflowY, page: scrollY - before }; }, pageBefore);
    t.check(wheeled.boardTop === 0 && wheeled.overflowY === "hidden" && wheeled.page > 0, "the wheel down over the board scrolls the page, never the board", JSON.stringify(wheeled));
    await page.evaluate(() => { document.querySelector(".doc-database-app .board").scrollLeft = 0; });
    await toTop(t);
    await scrollBoard(Math.round(seen.room / 2));
    seen = await board();
    t.check(seen.start && seen.end, "scrolled halfway: both edges fade", JSON.stringify(seen));
    await scrollBoard("end");
    seen = await board();
    t.check(seen.start && !seen.end, "at its end: its left edge alone", JSON.stringify(seen));
    await scrollBoard(0);
    await look(t, "dark", "zh");
    const card = await page.evaluate(() => {
      const column = [...document.querySelectorAll(".doc-database-app .board-col")].find((node) => node.textContent.includes("进行中"));
      return getComputedStyle(column.querySelector(".card")).backgroundColor;
    });
    const [r, g, b] = rgbOf(card);
    t.check(Math.abs(r - b) <= 2 && Math.abs(r - g) <= 2 && r < 60, "dark: a card on 进行中 a dark gray, none of its blue", card);
    await look(t, "light", "zh");
    // The table: a narrow column's options run on and fade; a header's name stays where it was as it is typed.
    await showView(t, 0);
    await toTop(t);
    // Its handle on the middle line of its tabs' row (its data's words in a <script> take no room: passed by).
    const tabRow = await page.evaluate(() => { const r = document.querySelector(".doc-database-app .tab.on").getBoundingClientRect(); return { x: r.left + 30, y: r.top + r.height / 2 }; });
    await page.mouse.move(tabRow.x, tabRow.y, { steps: 4 });
    await t.sleep(300);
    const grip = await page.evaluate(() => { const r = document.querySelector(".ge-handle .ge-grip")?.getBoundingClientRect(); return r ? r.top + r.height / 2 : null; });
    t.check(grip !== null && Math.abs(grip - tabRow.y) <= 1, "its handle on its tabs' middle line", JSON.stringify({ grip, tabs: tabRow.y }));
    const tableEdge = () => page.evaluate(() => { const wrap = document.querySelector(".doc-database-app .tbl-wrap"); return { more: wrap.classList.contains("more-end"), mask: getComputedStyle(wrap).maskImage, room: wrap.scrollWidth - wrap.clientWidth }; });
    let edge = await tableEdge();
    t.check(edge.room > 50 && edge.more && edge.mask.includes("linear-gradient"), "the table: its right edge fades while columns lie past it", JSON.stringify(edge));
    await page.evaluate(() => { const wrap = document.querySelector(".doc-database-app .tbl-wrap"); wrap.scrollLeft = wrap.scrollWidth; });
    await t.sleep(250);
    edge = await tableEdge();
    t.check(!edge.more, "scrolled to its end: no fade", JSON.stringify(edge));
    await page.evaluate(() => { document.querySelector(".doc-database-app .tbl-wrap").scrollLeft = 0; });
    await t.sleep(150);
    await page.evaluate(() => { for (const node of document.querySelectorAll('.doc-database-app [data-prop="tags"], .doc-database-app [data-head="tags"]')) node.style.width = "84px"; });
    const tags = await page.evaluate(() => {
      const cell = [...document.querySelectorAll('.doc-database-app .td[data-prop="tags"]')].find((node) => node.querySelectorAll(".pill").length > 1);
      const wrap = cell.querySelector(":scope > .cell-tags");
      const line = cell.getBoundingClientRect().right - parseFloat(getComputedStyle(cell).borderRightWidth);
      return { wrap: Boolean(wrap), reach: wrap && Math.abs(wrap.getBoundingClientRect().right - line) < 1, past: wrap && wrap.scrollWidth > wrap.clientWidth, mask: wrap && getComputedStyle(wrap).maskImage };
    });
    t.check(tags.wrap && tags.reach && tags.past && tags.mask.includes("linear-gradient"), "a cell's options run on to its line and fade there", JSON.stringify(tags));
    const name = await page.evaluate(() => {
      const th = document.querySelectorAll(".doc-database-app .th[data-head]")[1];
      const rect = th.querySelector(".th-name").getBoundingClientRect();
      const style = getComputedStyle(th);
      return { top: rect.top, height: rect.height, line: style.lineHeight, tall: style.height, x: rect.left + 20, y: rect.top + rect.height / 2 };
    });
    await page.mouse.click(name.x, name.y);
    await t.sleep(250);
    const field = await page.evaluate(() => {
      const input = document.querySelector(".doc-database-app .th.head-edit .th-input");
      const rect = input?.getBoundingClientRect();
      return rect ? { top: rect.top, height: rect.height, focused: document.activeElement === input, all: getSelection().toString() === input.value } : null;
    });
    // A press soon after, which the system counts as the opening click's second: a caret where it lands, the words
    // not selected again; then the words selected again for what follows.
    await page.mouse.move(name.x - 8, name.y);
    await page.mouse.down({ clickCount: 2 });
    await page.mouse.up({ clickCount: 2 });
    await t.sleep(100);
    const caret = await page.evaluate(() => ({ collapsed: getSelection().isCollapsed, editing: Boolean(document.querySelector(".doc-database-app .th.head-edit")) }));
    t.check(field?.all && caret.collapsed && caret.editing, "its words selected as it opens; a second press soon after puts a caret there", JSON.stringify({ field, caret }));
    await page.evaluate(() => document.querySelector(".doc-database-app .th.head-edit .th-input").select());
    t.check(field?.focused && Math.abs(field.top - name.top) < 0.5 && Math.abs(field.height - name.height) < 0.5, "its field over its name exactly, on the same line", JSON.stringify({ name, field }));
    // The field is the name's words made editable (an input set its words a device pixel lower at some screen
    // scales): the same font, line and words where the name's were.
    const same = await page.evaluate(() => {
      const input = document.querySelector(".doc-database-app .th.head-edit .th-input");
      const range = document.createRange();
      range.selectNodeContents(input);
      const words = range.getBoundingClientRect();
      return { tag: input.localName, editable: input.isContentEditable, left: words.left, top: words.top, font: getComputedStyle(input).font, head: getComputedStyle(input.closest(".th")).font };
    });
    t.check(same.tag !== "input" && same.editable && same.font === same.head, "the field: the name's own words made editable, in the header's font", JSON.stringify(same));
    // Its words selected by a drag from past their end back over them: the column stays where it is.
    const box = await page.evaluate(() => {
      const th = document.querySelector(".doc-database-app .th.head-edit");
      const input = th.querySelector(".th-input");
      const range = document.createRange();
      range.selectNodeContents(input);
      const words = range.getBoundingClientRect();
      return { from: { x: Math.min(th.getBoundingClientRect().right - 12, words.right + 30), y: words.top + words.height / 2 }, to: { x: words.left + 2, y: words.top + words.height / 2 }, order: [...document.querySelectorAll(".doc-database-app .th[data-head]")].map((node) => node.dataset.head).join() };
    });
    await page.mouse.move(box.from.x, box.from.y);
    await page.mouse.down();
    await page.mouse.move(box.to.x, box.to.y, { steps: 12 });
    const held = await page.evaluate(() => ({ moving: Boolean(document.querySelector(".doc-database-app .th.moving, .doc-database-app .tghost")), picked: getSelection().toString() }));
    await page.mouse.up();
    await t.sleep(150);
    const order = await page.evaluate(() => [...document.querySelectorAll(".doc-database-app .th[data-head]")].map((node) => node.dataset.head).join());
    t.check(!held.moving && held.picked.length > 0 && order === box.order, "its words selected by a drag, the column not dragged", JSON.stringify({ held, order, was: box.order }));
    // A line break pasted is a space: the field stays one line.
    await page.evaluate(() => {
      const input = document.querySelector(".doc-database-app .th.head-edit .th-input");
      input.focus();
      input.setSelectionRange(input.value.length);
      document.execCommand("insertText", false, "甲\n乙");
    });
    await t.sleep(100);
    const line = await page.evaluate(() => { const input = document.querySelector(".doc-database-app .th.head-edit .th-input"); return { value: input.value, elements: input.children.length }; });
    t.check(line.value.endsWith("甲 乙") && line.elements === 0, "a line break pasted into it is a space", JSON.stringify(line));
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await t.sleep(200);
    await t.settle();
    // Written as one line: the column's name in the file holds the space.
    const renamed = await t.read();
    const header = renamed.match(/<th data-column="status">([^<]*)<\/th>/)?.[1] ?? "";
    t.check(header.endsWith("甲 乙"), "the name written as one line", header);
    // An input method in it: what it composes stays in the field, the word it commits is the name.
    const third = await page.evaluate(() => {
      const rect = document.querySelectorAll(".doc-database-app .th[data-head]")[2].querySelector(".th-name").getBoundingClientRect();
      return { x: rect.left + 10, y: rect.top + rect.height / 2 };
    });
    await page.mouse.click(third.x, third.y);
    await t.sleep(250);
    await page.evaluate(() => { const input = document.querySelector(".doc-database-app .th.head-edit .th-input"); input.setSelectionRange(input.value.length); });
    const client = await page.createCDPSession();
    await client.send("Input.imeSetComposition", { text: "ke", selectionStart: 2, selectionEnd: 2 });
    const composing = await page.evaluate(() => document.querySelector(".doc-database-app .th.head-edit .th-input").value);
    await client.send("Input.insertText", { text: "可" });
    await client.detach();
    await t.sleep(100);
    const chosen = await page.evaluate(() => document.querySelector(".doc-database-app .th.head-edit .th-input").value);
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await t.sleep(200);
    await t.settle();
    before = await t.read();
    const third_ = before.match(/<th data-column="priority">([^<]*)<\/th>/)?.[1] ?? "";
    t.check(composing === "优先级ke" && chosen === "优先级可" && third_ === "优先级可", "an input method: its letters in the field as it composes, the word chosen written", JSON.stringify({ composing, chosen, written: third_ }));
    // A cell's editor (a number's, a date's) opened by a click: the press soon after it, which the system counts as
    // that click's second or third, puts a caret where it lands, not the word or the line selected.
    for (const prop of ["est", "due"]) {
      const cell = await page.evaluate((prop) => {
        const td = document.querySelectorAll(`.doc-database-app .td[data-prop="${prop}"]`)[1];
        td.scrollIntoView({ block: "center", inline: "nearest" });
        const r = td.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      }, prop);
      await page.mouse.click(cell.x, cell.y);
      await t.sleep(120);
      await page.mouse.click(cell.x, cell.y);
      await t.sleep(200);
      const opened = await page.evaluate(() => { const field = document.activeElement; return { tag: field?.localName, value: field?.value, start: field?.selectionStart, end: field?.selectionEnd }; });
      const word = await page.evaluate(() => { const field = document.activeElement; const r = field.getBoundingClientRect(); const style = getComputedStyle(field); return { x: r.left + parseFloat(style.paddingLeft) + 4, y: r.top + r.height / 2 }; });
      await page.mouse.move(word.x, word.y);
      await page.mouse.down({ clickCount: 3 });
      await page.mouse.up({ clickCount: 3 });
      await t.sleep(100);
      const after = await page.evaluate(() => { const field = document.activeElement; return { tag: field?.localName, start: field?.selectionStart, end: field?.selectionEnd, length: field?.value?.length }; });
      t.check(["input", "textarea"].includes(opened.tag) && after.start === after.end && after.start < after.length, `${prop}: a press soon after the editor opened puts a caret where it lands`, JSON.stringify({ opened, after }));
      await page.keyboard.press("Escape");
      await page.keyboard.press("Escape");
      await t.sleep(200);
    }
    before = await t.read();
    // A tab partly past the row's edge, pressed: the row slides (several frames) until it stands in whole.
    await page.setViewport({ width: 900, height: 900 });
    await t.sleep(300);
    const slide = await page.evaluate(async () => {
      const tabs = document.querySelector(".doc-database-app .tabs");
      const all = [...tabs.querySelectorAll(":scope > .tab")];
      const last = all[all.length - 1];
      const past = () => last.getBoundingClientRect().right - tabs.getBoundingClientRect().right;
      const before = past();
      last.click();
      const track = [];
      for (let frame = 0; frame < 40; frame++) {
        await new Promise((done) => requestAnimationFrame(done));
        track.push(Math.round(tabs.scrollLeft));
      }
      return { before, after: past(), steps: new Set(track).size, on: last.classList.contains("on") };
    });
    t.check(slide.before > 0 && slide.after <= -8 && slide.steps > 3 && slide.on, "a tab partly hidden, pressed: the row slides it in whole", JSON.stringify(slide));
    await t.sleep(300);
    t.check((await t.state()) === "saved" && (await t.read()) === before, "nothing written by any of it");
    t.check(t.takeErrors().length === 0, "no errors on the page");
  },
};
