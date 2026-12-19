// Browser scenarios of a database's filters that move with the reader (the 0.5.0 backlog, D5 and D8 of
// the database backlog), spread into scenarios.mjs: a date filter's "在时间段内" (a range of days
// that follows today: this week, last month, the next 7 days), its buttons, the chip, the file's op within and the
// records each range keeps, the card's width; and "我" of a select's filter ("__me": the option of the name the reader
// picks, kept in the browser): a name asked for in a small card, the filter of two databases following it, a record
// made in a view of 我 taking it, a name the column does not have, the file holding no name.
import fs from "node:fs/promises";
import path from "node:path";

// GALLERY_TEST_SHOTS=<folder> keeps the pictures the scenarios take (none taken without it).
const SHOTS = process.env.GALLERY_TEST_SHOTS || null;

// The report's page written anew: its title and `body`, no script of its own.
const pageOf = (title, body) => (text) => text.replace(/<script>[\s\S]*?<\/script>/g, "<script></script>").replace(/<main([^>]*)>[\s\S]*<\/main>/, `<main$1>
    <header class="doc-header"><h1 class="doc-title">${title}</h1></header>
    ${body}
  </main>`);

async function shoot(t, name) {
  if (!SHOTS) return;
  await fs.mkdir(SHOTS, { recursive: true });
  await t.page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
}

// The database drawn and ready to take edits.
async function drawn(t) {
  await t.page.waitForFunction(() => document.querySelector(".doc-database-app .db-head") && document.documentElement.hasAttribute("data-ge-editing"), { polling: 50, timeout: 15000 });
  await t.sleep(200);
}

const setTheme = async (t, name) => {
  await t.page.evaluate((name) => { document.documentElement.setAttribute("data-doc-theme", name); dispatchEvent(new Event("doc-theme-change")); }, name);
  await t.sleep(250);
};

// A press in the middle of the first element of a selector (among those of the app `app`, 0 the first) that holds `words` as its words.
async function press(t, selector, { words = null, exact = false, app = null, top = false } = {}) {
  const box = await t.page.evaluate((selector, words, exact, app, top) => {
    const root = top ? [...document.querySelectorAll(".doc-database-app .popover")].at(-1) : app === null ? document : document.querySelectorAll(".doc-database-app")[app];
    const nodes = [...root.querySelectorAll(selector)].filter((node) => node.getClientRects().length > 0);
    const node = nodes.find((each) => words === null || (exact ? each.textContent.trim() === words : each.textContent.includes(words)));
    node?.scrollIntoView({ block: "nearest" });
    const rect = node?.getBoundingClientRect();
    return rect ? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 } : null;
  }, selector, words, exact, app, top);
  if (!box) throw new Error(`nothing found by ${selector}${words ? ` holding ${words}` : ""}`);
  await t.page.mouse.click(box.x, box.y);
  await t.sleep(300);
}

// The JSON parts of the databases in the file, in order.
const jsonsIn = (text) => [...text.matchAll(/<script type="application\/json">([\s\S]*?)<\/script>/g)].map((part) => JSON.parse(part[1]));

// The titles of the records a table of the app `app` shows, in order.
const titlesOf = (t, app = 0) => t.page.evaluate((app) => [...document.querySelectorAll(".doc-database-app")[app].querySelectorAll('[data-cell$="-0"]')].map((node) => node.textContent.trim().replace(/打开$/, "")), app);

// The card on top (the last popover): its parts' words and its width.
const cardNow = (t) => t.page.evaluate(() => {
  const cards = [...document.querySelectorAll(".doc-database-app .popover")];
  const card = cards.at(-1);
  if (!card) return null;
  return {
    count: cards.length,
    width: Math.round(card.getBoundingClientRect().width),
    op: card.querySelector(".fe-op")?.textContent.trim() ?? null,
    rows: [...card.querySelectorAll(".range-row")].map((row) => [...row.children].map((node) => node.textContent.trim())),
    on: [...card.querySelectorAll(".range-quick .chip-btn.on")].map((node) => node.textContent.trim()),
    note: card.querySelector(".fe-note")?.textContent.trim() ?? null,
    calendar: Boolean(card.querySelector(".fe-date")),
  };
});

// ---------- days, worked out here by hand (not by the kit) ----------
const pad = (n) => String(n).padStart(2, "0");
const fmt = (date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
const dayOf = (base, by) => new Date(base.getFullYear(), base.getMonth(), base.getDate() + by);
const monthEdge = (base, by, last) => (last ? new Date(base.getFullYear(), base.getMonth() + by + 1, 0) : new Date(base.getFullYear(), base.getMonth() + by, 1));
// The first and the last day of a range (the kit's ids) as `base` stands: a week from Monday, a month and a year of the calendar.
function rangeOf(id, base) {
  const monday = dayOf(base, -((base.getDay() + 6) % 7));
  const edges = {
    this_week: [monday, dayOf(monday, 6)], last_week: [dayOf(monday, -7), dayOf(monday, -1)], next_week: [dayOf(monday, 7), dayOf(monday, 13)],
    this_month: [monthEdge(base, 0), monthEdge(base, 0, true)], last_month: [monthEdge(base, -1), monthEdge(base, -1, true)], next_month: [monthEdge(base, 1), monthEdge(base, 1, true)],
    this_year: [new Date(base.getFullYear(), 0, 1), new Date(base.getFullYear(), 11, 31)],
    past_7_days: [dayOf(base, -6), base], past_30_days: [dayOf(base, -29), base], next_7_days: [base, dayOf(base, 6)], next_30_days: [base, dayOf(base, 29)],
  };
  return edges[id].map(fmt);
}

const WORDS = { this_week: "本周", this_month: "本月", this_year: "今年", last_week: "上周", last_month: "上月", past_7_days: "过去 7 天", past_30_days: "过去 30 天", next_week: "下周", next_month: "下月", next_7_days: "未来 7 天", next_30_days: "未来 30 天" };

// A database of records spread over the days around today (by the machine's own date: each scenario works out what it must keep by hand).
function READINGS(today) {
  const days = [
    ["今天", fmt(today)], ["昨天", fmt(dayOf(today, -1))], ["七天前", fmt(dayOf(today, -7))], ["三十天前", fmt(dayOf(today, -30))], ["下周今天", fmt(dayOf(today, 7))], ["三十天后", fmt(dayOf(today, 30))],
    ["本月初", fmt(monthEdge(today, 0))], ["本月末", fmt(monthEdge(today, 0, true))], ["上月末", fmt(monthEdge(today, -1, true))], ["下月初", fmt(monthEdge(today, 1))],
    ["年初", `${today.getFullYear()}-01-01`], ["年末", `${today.getFullYear()}-12-31`], ["去年今日", fmt(new Date(today.getFullYear() - 1, today.getMonth(), Math.min(today.getDate(), 28)))],
    ["无日期", ""], ["写错的日", "2026-02-30"],
  ];
  return {
    days,
    html: `<div class="doc-database" data-block-id="readings">
      <script type="application/json">
      {
        "columns": [
          { "id": "title", "name": "书", "type": "title", "width": 200 },
          { "id": "done", "name": "读完", "type": "date" },
          { "id": "status", "name": "状态", "type": "select", "options": [{ "name": "在读", "color": "blue" }, { "name": "读完", "color": "green", "done": true }] }
        ],
        "views": [{ "id": "v1", "name": "全部", "layout": "table" }]
      }
      </script>
      <table>
        <thead><tr><th data-column="title">书</th><th data-column="done">读完</th><th data-column="status">状态</th></tr></thead>
        <tbody>
${days.map(([title, day]) => `          <tr><td>${title}</td><td>${day}</td><td>在读</td></tr>`).join("\n")}
        </tbody>
      </table>
    </div>`,
  };
}

// The records of `days` a range keeps (those whose day is in it, both ends in, and is a day of the calendar), in the file's order.
const kept = (days, id, base) => {
  const [from, to] = rangeOf(id, base);
  return days.filter(([, day]) => /^\d{4}-\d{2}-\d{2}$/.test(day) && day !== "2026-02-30" && day >= from && day <= to).map(([title]) => title);
};

// Two databases with a column of one person each (the first's 负责人 and the second's 面试官 share 张三 and 李四).
const TASKS_OF_PEOPLE = `<div class="doc-database" data-block-id="peoptask">
      <script type="application/json">
      {
        "columns": [
          { "id": "title", "name": "任务", "type": "title", "width": 200 },
          { "id": "owner", "name": "负责人", "type": "select", "options": [{ "name": "张三", "color": "blue" }, { "name": "李四", "color": "red" }, { "name": "王五", "color": "green" }] },
          { "id": "status", "name": "状态", "type": "select", "options": [{ "name": "待开始", "color": "gray" }, { "name": "进行中", "color": "blue" }] }
        ],
        "views": [{ "id": "v1", "name": "全部", "layout": "table" }, { "id": "v2", "name": "看板", "layout": "board", "boardBy": "status" }]
      }
      </script>
      <table>
        <thead><tr><th data-column="title">任务</th><th data-column="owner">负责人</th><th data-column="status">状态</th></tr></thead>
        <tbody>
          <tr><td>写方案</td><td>张三</td><td>进行中</td></tr>
          <tr><td>评审</td><td>李四</td><td>进行中</td></tr>
          <tr><td>上线</td><td>张三</td><td>待开始</td></tr>
          <tr><td>复盘</td><td>王五</td><td>待开始</td></tr>
          <tr><td>备忘</td><td></td><td>待开始</td></tr>
        </tbody>
      </table>
    </div>`;
const INTERVIEWS = `<div class="doc-database" data-block-id="peopintv">
      <script type="application/json">
      {
        "columns": [
          { "id": "title", "name": "候选人", "type": "title", "width": 200 },
          { "id": "panel", "name": "面试官", "type": "select", "options": [{ "name": "张三", "color": "blue" }, { "name": "李四", "color": "red" }, { "name": "赵六", "color": "purple" }] }
        ],
        "views": [{ "id": "v1", "name": "全部", "layout": "table" }]
      }
      </script>
      <table>
        <thead><tr><th data-column="title">候选人</th><th data-column="panel">面试官</th></tr></thead>
        <tbody>
          <tr><td>甲</td><td>张三</td></tr>
          <tr><td>乙</td><td>李四</td></tr>
          <tr><td>丙</td><td>赵六</td></tr>
          <tr><td>丁</td><td>张三</td></tr>
        </tbody>
      </table>
    </div>`;

export const databaseFilterScenarios = {
  // 在时间段内 (D5): a date filter's condition after 当日或之后, its card (three rows of buttons, a gray line, the card as wide as a
  // date's) and no month under them; each of the 11 ranges keeping the records whose day is in it (both ends in, what is no day of
  // the calendar and what is empty out) as worked out here by hand; the chip with the range's words; the file's op and value, one step
  // of undo each; another condition after it takes no range; a day gone by (the page's clock moved on) lets other records through.
  async databaseFilterRanges(t) {
    const { page } = t;
    const today = new Date();
    const readings = READINGS(today);
    await t.agentEdit(pageOf("读书清单", readings.html));
    await t.open();
    await drawn(t);
    const filterOf = async () => jsonsIn(await t.read())[0].views[0].filters?.[0] ?? null;
    t.check(JSON.stringify(await titlesOf(t)) === JSON.stringify(readings.days.map(([title]) => title)), "every record at first", JSON.stringify(await titlesOf(t)));
    // A filter on 读完: its first condition is the day itself; 在时间段内 among the conditions, after 当日或之后.
    await press(t, ".doc-database-app .tool-filter");
    await press(t, ".doc-database-app .popover .menu-item", { words: "读完" });
    await t.sleep(250);
    await press(t, ".doc-database-app .popover .fe-op");
    const ops = await page.evaluate(() => [...document.querySelectorAll(".doc-database-app .popover .menu-item")].map((node) => node.textContent.trim()));
    t.check(ops.join("|") === "是|早于|晚于|当日或之前|当日或之后|在时间段内|为空|不为空", "the conditions of a date: 在时间段内 after 当日或之后", JSON.stringify(ops));
    await press(t, ".doc-database-app .popover .menu-item", { words: "在时间段内", exact: true });
    await t.settle();
    let card = await cardNow(t);
    t.check(card?.width === 284 && !card.calendar && card.rows.map((row) => row.join(",")).join("|") === "本周,本月,今年|上周,上月,过去 7 天,过去 30 天|下周,下月,未来 7 天,未来 30 天" && card.on.length === 0 && card.note === "时间段会随今天变化", "the card: 284 wide, no month, three rows of buttons, none chosen, and the gray line", JSON.stringify(card));
    t.check((await filterOf())?.op === "within" && (await filterOf())?.value === undefined, "the file says the condition, no value yet", JSON.stringify(await filterOf()));
    t.check((await titlesOf(t)).length === readings.days.length, "no range chosen: it filters nothing");
    // Each range.
    for (const id of Object.keys(WORDS)) {
      await press(t, ".doc-database-app .popover .range-quick .chip-btn", { words: WORDS[id], exact: true });
      await t.settle();
      const shown = await titlesOf(t);
      const want = kept(readings.days, id, today);
      t.check(JSON.stringify(shown) === JSON.stringify(want), `${WORDS[id]} (${id}, ${rangeOf(id, today).join(" to ")}): the records in it`, JSON.stringify({ shown, want }));
      t.check((await filterOf())?.value === id && (await cardNow(t))?.on.join() === WORDS[id], `${WORDS[id]}: the file says ${id}, the button is on`, JSON.stringify(await filterOf()));
    }
    // The chip: the column and the range's words, no condition between.
    await page.keyboard.press("Escape");
    await t.sleep(250);
    const chip = await page.evaluate(() => document.querySelector(".doc-database-app .filter-bar .chip.on .chip-text")?.textContent.replace(/\s+/g, " ").trim());
    t.check(chip === "读完：未来 30 天", "the chip: the column, the range's words, no condition", JSON.stringify(chip));
    // One step of undo each: the range before.
    await page.evaluate(() => document.querySelector(".doc-database-app .tbl-wrap")?.focus());
    await t.combo("Control", "z");
    await t.settle();
    t.check((await filterOf())?.value === "next_7_days", "one undo: the range before", JSON.stringify(await filterOf()));
    // This month as the first day of next month dawns: the page's clock moved on (a page left open over midnight), the next draw lets through the next month's.
    await press(t, ".doc-database-app .filter-bar .chip");
    await press(t, ".doc-database-app .popover .range-quick .chip-btn", { words: "本月", exact: true });
    await t.settle();
    const base = dayOf(today, 40);
    await page.evaluate((by) => {
      const Real = Date;
      window.__realDate = Real;
      window.Date = class extends Real {
        constructor(...args) { if (args.length === 0) super(Real.now() + by); else super(...args); }
        static now() { return Real.now() + by; }
      };
    }, 40 * 86400000);
    // A change another page of the browser makes to the name of 我 draws the records again: now as the clock stands.
    await page.evaluate(() => { localStorage.setItem("gallery:database-me", "someone"); dispatchEvent(new StorageEvent("storage", { key: "gallery:database-me", newValue: "someone" })); });
    await t.sleep(400);
    const later = await titlesOf(t);
    t.check(JSON.stringify(later) === JSON.stringify(kept(readings.days, "this_month", base)), "forty days later (the page's clock): this month is another, its records those of that month", JSON.stringify({ later, want: kept(readings.days, "this_month", base) }));
    await page.evaluate(() => { window.Date = window.__realDate; });
    await page.evaluate(() => { localStorage.removeItem("gallery:database-me"); dispatchEvent(new StorageEvent("storage", { key: "gallery:database-me", newValue: null })); });
    await t.sleep(300);
    t.check(JSON.stringify(await titlesOf(t)) === JSON.stringify(kept(readings.days, "this_month", today)), "the clock back: this month's records as at first", JSON.stringify(await titlesOf(t)));
    // Another condition: it takes a day, not a range (its value gone).
    await press(t, ".doc-database-app .popover .fe-op");
    await press(t, ".doc-database-app .popover .menu-item", { words: "早于", exact: true });
    await t.settle();
    card = await cardNow(t);
    t.check((await filterOf())?.op === "before" && (await filterOf())?.value === undefined && card?.calendar === true && card.rows.length === 0, "the day's condition again: no range kept, the month in the card", JSON.stringify({ filter: await filterOf(), card }));
    // The pictures: the card and the chip in the light page and the dark.
    await press(t, ".doc-database-app .popover .fe-op");
    await press(t, ".doc-database-app .popover .menu-item", { words: "在时间段内", exact: true });
    await t.settle();
    await press(t, ".doc-database-app .popover .range-quick .chip-btn", { words: "本月", exact: true });
    await t.settle();
    await page.evaluate(() => document.querySelector(".doc-database-app")?.scrollIntoView({ block: "start" }));
    for (const theme of ["light", "dark"]) {
      await setTheme(t, theme);
      await shoot(t, `filter-range-card-${theme}`);
    }
    await page.keyboard.press("Escape");
    await t.sleep(300);
    for (const theme of ["dark", "light"]) {
      await setTheme(t, theme);
      await shoot(t, `filter-range-table-${theme}`);
    }
  },

  // 我 (D8): in a select's filter the first of the options, a box, 我 and at its right whose it is (未设置 at first); pressed with no
  // name set it asks in a small card ("我"是哪一个？) listing the column's options, the one picked the name kept in this browser (not in
  // the file) and 我 checked; the records the column has of that name the ones kept; another database of the page knowing the name
  // already (its row says it, a press checks 我 at once); the name changed from either, both following; a record made in a view of
  // 我 given that option; a name the column has no option of: 这一列没有, no record kept (and "is not 我" every one); the file holding
  // "__me" and no name.
  async databaseFilterMe(t) {
    const { page } = t;
    await t.agentEdit(pageOf("人员", `<h2>任务</h2>\n    ${TASKS_OF_PEOPLE}\n    <h2>面试</h2>\n    ${INTERVIEWS}`));
    await t.open();
    await drawn(t);
    await page.evaluate(() => localStorage.removeItem("gallery:database-me"));
    const filtersIn = async () => jsonsIn(await t.read()).map((json) => json.views[0].filters?.[0] ?? null);
    const meRow = (app) => page.evaluate((app) => {
      const row = document.querySelectorAll(".doc-database-app")[app].querySelector(".popover .fe-me-row");
      if (!row) return null;
      return { check: row.querySelector(".cbox")?.classList.contains("on") ?? false, label: row.querySelector(".fe-me-label")?.textContent.trim(), who: row.querySelector(".fe-me-who")?.textContent.trim(), tip: row.querySelector(".fe-me-who")?.getAttribute("data-doc-tip"), first: row.parentElement.firstElementChild === row, state: row.classList.contains("unset") ? "unset" : "set" };
    }, app);
    const askNow = () => page.evaluate(() => {
      const cards = [...document.querySelectorAll(".doc-database-app .popover")];
      const card = cards.at(-1);
      const ask = card?.querySelector(".menu-label-row")?.textContent.trim();
      return ask ? { count: cards.length, ask, width: Math.round(card.getBoundingClientRect().width), options: [...card.querySelectorAll(".fe-opt")].map((node) => node.textContent.trim()), current: [...card.querySelectorAll(".fe-opt")].filter((node) => node.querySelector(".fe-opt-check")).map((node) => node.textContent.trim()) } : null;
    });
    const chipOf = (app) => page.evaluate((app) => ({ text: document.querySelectorAll(".doc-database-app")[app].querySelector(".filter-bar .chip.on .chip-text")?.textContent.replace(/\s+/g, " ").trim() ?? null, tip: document.querySelectorAll(".doc-database-app")[app].querySelector(".filter-bar .chip")?.getAttribute("data-doc-tip") ?? null }), app);
    t.check(JSON.stringify(await titlesOf(t, 0)) === JSON.stringify(["写方案", "评审", "上线", "复盘", "备忘"]), "every task at first");
    const before = await t.read();
    // A filter on 负责人 in the first: 我 the first of its options, no name yet.
    await press(t, ".doc-database-app .tool-filter", { app: 0 });
    await press(t, ".doc-database-app .popover .menu-item", { words: "负责人", app: 0 });
    await t.sleep(250);
    let row = await meRow(0);
    t.check(row?.first && row.label === "我" && row.who === "未设置" && row.state === "unset" && !row.check && row.tip === "更改", "负责人's card: 我 first of the options, 未设置 at its right (a button: 更改)", JSON.stringify(row));
    t.check((await page.evaluate(() => [...document.querySelectorAll(".doc-database-app")[0].querySelectorAll(".popover .fe-opts > *")].map((node) => node.textContent.trim()).join("|"))) === "我未设置|张三|李四|王五", "and the options after it");
    await setTheme(t, "light");
    await shoot(t, "filter-me-unset-light");
    // Pressed with no name: the small card asks, its options the column's; none of the filter written yet.
    await press(t, ".doc-database-app .popover .fe-me-row .fe-opt", { app: 0 });
    let ask = await askNow();
    t.check(ask?.ask === "“我”是哪一个？" && ask.width === 240 && ask.count === 2 && ask.options.join("|") === "张三|李四|王五" && ask.current.length === 0, "the small card: “我”是哪一个？, 240 wide, the column's three options, none the name", JSON.stringify(ask));
    t.check((await filtersIn())[0]?.value === undefined || (await filtersIn())[0]?.value.length === 0, "nothing of the filter written while it asks", JSON.stringify(await filtersIn()));
    for (const theme of ["dark", "light"]) {
      await setTheme(t, theme);
      await shoot(t, `filter-me-ask-${theme}`);
    }
    await press(t, ".fe-opt", { words: "张三", exact: true, top: true });
    await t.settle();
    row = await meRow(0);
    t.check(row?.check && row.who === "张三" && row.state === "set", "张三 picked: the name, and 我 checked", JSON.stringify(row));
    t.check((await page.evaluate(() => localStorage.getItem("gallery:database-me"))) === "张三", "the name kept in this browser");
    for (const theme of ["light", "dark"]) {
      await setTheme(t, theme);
      await shoot(t, `filter-me-set-${theme}`);
    }
    await setTheme(t, "light");
    t.check(JSON.stringify(await titlesOf(t, 0)) === JSON.stringify(["写方案", "上线"]), "the records of 张三", JSON.stringify(await titlesOf(t, 0)));
    t.check(JSON.stringify((await filtersIn())[0]?.value) === JSON.stringify(["__me"]) && (await filtersIn())[0]?.op === "is", "the file's filter says __me", JSON.stringify(await filtersIn()));
    const after = await t.read();
    t.check(!after.includes("gallery:database-me") && after.split("张三").length === before.split("张三").length && after.includes('"__me"'), "and no name of the reader's in the file: only __me written (张三 as many times as before)", String(after.split("张三").length - before.split("张三").length));
    await page.keyboard.press("Escape");
    await t.sleep(250);
    let chip = await chipOf(0);
    t.check(chip.text === "负责人：我" && chip.tip === "“我”是张三", "the chip: 负责人 我, its words saying whose", JSON.stringify(chip));
    for (const theme of ["light", "dark"]) {
      await setTheme(t, theme);
      await shoot(t, `filter-me-chip-${theme}`);
    }
    await setTheme(t, "light");
    // The second database: the name is known, 我 is checked at a press.
    await press(t, ".doc-database-app .tool-filter", { app: 1 });
    await press(t, ".doc-database-app .popover .menu-item", { words: "面试官", app: 1 });
    await t.sleep(250);
    row = await meRow(1);
    t.check(row?.who === "张三" && !row.check, "the other database's card: 张三 already its 我", JSON.stringify(row));
    await press(t, ".doc-database-app .popover .fe-me-row .fe-opt", { app: 1 });
    await t.settle();
    t.check(!(await askNow()) && (await meRow(1))?.check && JSON.stringify(await titlesOf(t, 1)) === JSON.stringify(["甲", "丁"]), "a press checks 我 at once, no question: the records of 张三", JSON.stringify(await titlesOf(t, 1)));
    // The name changed from the second's row: both follow.
    await press(t, ".doc-database-app .popover .fe-me-who", { app: 1 });
    ask = await askNow();
    t.check(ask?.options.join("|") === "张三|李四|赵六" && ask.current.join("|") === "张三", "更改: the question again, the second column's options, the name's marked", JSON.stringify(ask));
    await press(t, ".fe-opt", { words: "李四", exact: true, top: true });
    await t.settle();
    t.check(JSON.stringify(await titlesOf(t, 1)) === JSON.stringify(["乙"]) && JSON.stringify(await titlesOf(t, 0)) === JSON.stringify(["评审"]), "the name 李四: the records of both databases follow", JSON.stringify([await titlesOf(t, 0), await titlesOf(t, 1)]));
    chip = await chipOf(0);
    t.check(chip.tip === "“我”是李四" && (await page.evaluate(() => localStorage.getItem("gallery:database-me"))) === "李四", "the first's chip says the new name", JSON.stringify(chip));
    await page.keyboard.press("Escape");
    await t.sleep(250);
    // A record made in a view of 我 (the board's, the same filter set there: the name is known, a press checks it): the board's 新建 in a column gives it 李四.
    await page.evaluate(() => document.querySelectorAll(".doc-database-app")[0].querySelectorAll(".tab")[1].click());
    await t.sleep(500);
    await press(t, ".doc-database-app .tool-filter", { app: 0 });
    await press(t, ".doc-database-app .popover .menu-item", { words: "负责人", app: 0 });
    await t.sleep(250);
    await press(t, ".doc-database-app .popover .fe-me-row .fe-opt", { app: 0 });
    await page.keyboard.press("Escape");
    await t.sleep(250);
    await press(t, ".doc-database-app .board-add", { words: "新建", app: 0 });
    await t.settle();
    // The new record's details open at the side: Esc until they are shut.
    for (let at = 0; at < 4 && (await page.evaluate(() => document.documentElement.classList.contains("doc-peek-side") || Boolean(document.querySelector(".peek, [data-doc-peek]")))); at++) {
      await page.keyboard.press("Escape");
      await t.sleep(400);
    }
    const rows = [...(await t.read()).matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)].map((each) => [...each[1].matchAll(/<td>([\s\S]*?)<\/td>/g)].map((cell) => cell[1]));
    t.check(rows.filter((cells) => cells.length === 3).length === 6 && rows.some((cells) => cells.length === 3 && cells[0] === "" && cells[1] === "李四"), "a record made in the view of 我: its 负责人 is 李四", JSON.stringify(rows));
    // A name the column has no option of: the row says so, no record is kept.
    await page.evaluate(() => document.querySelectorAll(".doc-database-app")[0].querySelectorAll(".tab")[0].click());
    await t.sleep(500);
    await page.evaluate(() => { localStorage.setItem("gallery:database-me", "钱七"); dispatchEvent(new StorageEvent("storage", { key: "gallery:database-me", newValue: "钱七" })); });
    await t.sleep(400);
    t.check((await titlesOf(t, 0)).length === 0 && (await titlesOf(t, 1)).length === 0, "钱七 is no option of either column: no record kept", JSON.stringify([await titlesOf(t, 0), await titlesOf(t, 1)]));
    await press(t, ".doc-database-app .filter-bar .chip", { app: 0 });
    row = await meRow(0);
    t.check(row?.who === "钱七（这一列没有）" && row.check, "the row says 钱七（这一列没有）", JSON.stringify(row));
    chip = await chipOf(0);
    t.check(chip.tip === "“我”是钱七", "and the chip", JSON.stringify(chip));
    await page.evaluate(() => { localStorage.removeItem("gallery:database-me"); dispatchEvent(new StorageEvent("storage", { key: "gallery:database-me", newValue: null })); });
    await t.sleep(400);
    row = await meRow(0);
    chip = await chipOf(0);
    t.check(row?.who === "未设置" && chip.tip === "还没选“我”是谁：打开筛选选一下", "no name again: 未设置, and the chip says to pick one", JSON.stringify({ row, chip }));
    await page.keyboard.press("Escape");
    await page.evaluate(() => localStorage.removeItem("gallery:database-me"));
  },
};
