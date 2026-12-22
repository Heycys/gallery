// Browser scenarios of the sidebar's list of a document's databases (侧栏里列出多维表格: features/sidebar/SidebarDatabases.tsx,
// editor/page/database-full.mjs databaseList and the session's `databases`, `full` and command database-full), spread into
// scenarios.mjs (定稿 D3 of the database backlog):
// sidebarDatabases: a document of five databases open: a row each under its row, named by the heading before it (the second
//   under the same heading numbered), by its first view's name, else 多维表格; a press opens that one over the whole page, its row
//   the current one and the document's not; Esc and the document's row back; a heading and a view renamed: the names follow;
//   another document: no rows, nor under a document with none; the document starred: its rows under 收藏 too, a press there the same;
//   the rows no document's: no ＋, no ···, no menu, not dragged.
import fs from "node:fs/promises";
import path from "node:path";
import { clickDocRow, folderDocRow } from "./scenarios/studio-places.mjs";

// GALLERY_TEST_SHOTS=<folder> keeps the pictures the scenarios take (none taken without it).
const SHOTS = process.env.GALLERY_TEST_SHOTS || null;

const pageOf = (title, body) => (text) => text.replace(/<script>[\s\S]*?<\/script>/g, "<script></script>").replace(/<main([^>]*)>[\s\S]*<\/main>/, `<main$1>
    <header class="doc-header"><h1 class="doc-title">${title}</h1></header>
    ${body}
  </main>`);

// A database of a few records: its block id (none where `id` is null) and the names of its views.
const DATABASE = (id, views, rows = ["甲", "乙", "丙"]) => `<div class="doc-database"${id ? ` data-block-id="${id}"` : ""}>
      <script type="application/json">
      {
        "columns": [
          { "id": "title", "name": "任务", "type": "title", "width": 220 },
          { "id": "status", "name": "状态", "type": "select", "options": [{ "name": "进行中", "color": "blue" }, { "name": "已完成", "color": "green", "done": true }] }
        ],
        "views": [${views.map((name, at) => `{ "id": "v${at + 1}", "name": ${JSON.stringify(name)}, "layout": "${at === 0 ? "table" : "board"}"${at === 0 ? "" : ', "boardBy": "status"'} }`).join(", ")}]
      }
      </script>
      <table>
        <thead><tr><th data-column="title">任务</th><th data-column="status">状态</th></tr></thead>
        <tbody>
${rows.map((row, at) => `          <tr><td>${row}</td><td>${at % 2 === 0 ? "进行中" : "已完成"}</td></tr>`).join("\n")}
        </tbody>
      </table>
    </div>`;

// Five databases: one with no heading before it and no name for its view; one named by its view; two under 里程碑; one under 风险 with no block id.
const FIVE = [
  DATABASE("dbbare01", [""]),
  DATABASE("dbview01", ["总览", "推进看板"]),
  `<h2 data-block-id="hmile001">里程碑</h2>`,
  DATABASE("dbmile01", ["全部任务", "推进看板"], ["启动", "评审", "上线"]),
  `<p data-block-id="pmid0001">两个多维表格之间的一段话。</p>`,
  DATABASE("dbmile02", ["全部任务"], ["验收", "复盘"]),
  `<h2 data-block-id="hrisk001">风险</h2>`,
  DATABASE(null, [""], ["延期", "超支"]),
  `<p data-block-id="pend0001">最后一段。</p>`,
].join("\n    ");

async function shoot(t, name, target = t.page) {
  if (!SHOTS) return;
  await fs.mkdir(SHOTS, { recursive: true });
  await target.screenshot({ path: path.join(SHOTS, `${name}.png`) });
}

// Pictures in either scheme, the mouse out of the way (the workbench follows the browser's: scenarios of the record link do the same).
async function shootBoth(t, name) {
  if (!SHOTS) return;
  for (const scheme of ["light", "dark"]) {
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }]);
    await t.page.mouse.move(700, 880);
    await t.sleep(700);
    await shoot(t, `${name}-${scheme}`);
  }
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

// The workbench's report frame showing the document, its editor started and its databases drawn.
async function frameOf(t) {
  await t.page.waitForFunction(() => {
    const frame = document.querySelector("iframe.report-frame:not([data-pending])");
    return frame?.contentDocument?.querySelector("[data-doc-ready]") && frame.contentDocument.querySelector("html[data-ge-save]") && frame.contentDocument.querySelector(".doc-database-app .db-head");
  }, { timeout: 15000 });
  await t.sleep(400);
  for (const frame of t.page.frames()) {
    if (frame === t.page.mainFrame() || frame.isDetached()) continue;
    const element = await frame.frameElement().catch(() => null);
    if (element && (await element.evaluate((node) => node.classList.contains("report-frame") && !node.hasAttribute("data-pending")).catch(() => false))) return frame;
  }
  throw new Error("no report frame");
}

// What the sidebar lists: every row of a document's databases (under `within`'s row: the ones in its section that say they are its
// document's, data-doc; else all), with its name, its key, whether it is the current one and how far in its icon stands, in the order
// the sidebar has them. (A local folder's column is one flat list, docs/workbench.md "Local folder columns": they are rows after it.)
const listed = (t, within = null) => t.page.evaluate((within) => {
  const roots = within ? [...document.querySelectorAll(within)].map((row) => [...row.closest(".section").querySelectorAll(".row.db-row")].filter((kid) => kid.dataset.doc === row.dataset.id)) : [[...document.querySelectorAll(".row.db-row")]];
  return roots.flatMap((rows) => rows.map((row) => ({
    name: row.querySelector(".row-title").textContent,
    key: row.dataset.database,
    selected: row.classList.contains("selected"),
    current: row.getAttribute("aria-current") === "page",
    icon: Math.round(row.querySelector(".row-icon").getBoundingClientRect().left - row.getBoundingClientRect().left),
    attrs: ["data-id", "data-scope", "data-path"].filter((name) => row.hasAttribute(name)),
    actions: row.querySelectorAll(".row-actions, .row-act").length,
  })));
}, within);

// Each copy of the database list must select the same row, both visually and for assistive technology.
const selectedUnder = (t, key, ...selectors) => t.page.evaluate((key, selectors) => selectors.every((selector) => {
  const rows = [...document.querySelectorAll(selector)];
  const active = rows.filter((row) => row.classList.contains("selected") || row.getAttribute("aria-current") === "page");
  return active.length === 1 && active[0].dataset.database === key && active[0].classList.contains("selected") && active[0].getAttribute("aria-current") === "page";
}), key, selectors);

// The document's own row: whether it is the current one.
const rowState = (t, selector) => t.page.evaluate((selector) => {
  const row = document.querySelector(selector);
  return row ? { selected: row.classList.contains("selected"), current: row.getAttribute("aria-current") === "page" } : null;
}, selector);

// Which database stands over the whole page in the frame (its block id, or its place among the databases), or null.
const fullIn = (frame) => frame.evaluate(() => {
  const hosts = [...document.querySelectorAll("main .doc-database")];
  const at = hosts.findIndex((host) => host.querySelector(":scope > .doc-database-app.is-full"));
  return at < 0 ? null : hosts[at].getAttribute("data-block-id") ?? `#${at + 1}`;
});

// The last menu open (the row's ···): its item `label`, hovered (a submenu opens) or pressed.
async function menuItem(t, label, { hover = false } = {}) {
  const at = await t.page.evaluate((label) => {
    const item = [...[...document.querySelectorAll(".menu")].at(-1).querySelectorAll(".menu-item")].find((node) => node.querySelector(".mi-label")?.textContent === label);
    if (!item) return null;
    const rect = item.getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  }, label);
  if (!at) throw new Error(`no menu item ${label}`);
  if (hover) {
    await t.page.mouse.move(at.x - 20, at.y);
    await t.page.mouse.move(at.x, at.y, { steps: 3 });
    await t.sleep(450);
  } else await t.page.mouse.click(at.x, at.y);
}

const press = async (t, selector, which = 0) => {
  const box = await t.page.evaluate((selector, which) => {
    const row = document.querySelectorAll(selector)[which];
    row?.scrollIntoView({ block: "nearest", behavior: "instant" });
    const rect = row?.getBoundingClientRect();
    return rect ? { x: rect.left + Math.min(rect.width / 2, 80), y: rect.top + rect.height / 2 } : null;
  }, selector, which);
  if (!box) throw new Error(`nothing found by ${selector}`);
  await t.page.mouse.click(box.x, box.y);
  await t.sleep(350);
};

export const sidebarDatabasesScenarios = {
  async sidebarDatabases(t) {
    const { page } = t;
    await t.agentEdit(pageOf("项目计划", `<p data-block-id="pfirst01">先说明一下。</p>\n    ${FIVE}`));
    t.newReport("other", "另一篇");
    await page.goto(`${t.home()}#${t.link("sample")}`, { waitUntil: "load" });
    let frame = await frameOf(t);
    const docRow = await folderDocRow(t, "sample");
    // (each row of a local folder's column stands in its own .row-slot since the window, 0.5.2 file tree ⑤: the rows after it are its slot's siblings' rows)
    const inFolder = `.row-slot:has(> ${docRow}) ~ .row-slot > .row.db-row`;
    const names = ["多维表格", "总览", "里程碑", "里程碑 2", "风险"];
    t.check(await waitFor(t, async () => (await listed(t)).length === 5, 8000), "five rows listed under the open document", JSON.stringify(await listed(t)));
    let rows = await listed(t, docRow);
    t.check(JSON.stringify(rows.map((row) => row.name)) === JSON.stringify(names), "named by the heading before each (the second under 里程碑 numbered), else its first view, else 多维表格", JSON.stringify(rows));
    t.check(rows.slice(0, 4).map((row) => row.key).join() === "dbbare01,dbview01,dbmile01,dbmile02" && /^#5$|^[a-z0-9]{6,}$/.test(rows[4].key), "each keyed by its block id, the last by its place or the id the editor gave it", JSON.stringify(rows.map((row) => row.key)));
    t.check(rows.every((row) => !row.selected && !row.current && row.attrs.length === 0 && row.actions === 0), "no row the current one; no data-id, data-scope, data-path, ＋ or ···", JSON.stringify(rows));
    const doc = await rowState(t, docRow);
    t.check(doc?.selected && doc.current, "the document's row is the current one", JSON.stringify(doc));
    const indents = await page.evaluate((docRow) => {
      const row = document.querySelector(docRow);
      // the row right after the document's (its column one flat list): its first database's, a tree item one level further in
      const kid = row.parentElement.nextElementSibling?.firstElementChild;
      return { doc: Math.round(row.querySelector(".row-icon").getBoundingClientRect().left), kid: Math.round(kid.querySelector(".row-icon").getBoundingClientRect().left), docBelow: kid.getBoundingClientRect().top >= row.getBoundingClientRect().bottom - 1, isDb: kid.matches(".row.db-row") && kid.dataset.doc === row.dataset.id, level: Number(kid.getAttribute("aria-level")) - Number(row.getAttribute("aria-level")), role: kid.getAttribute("role") };
    }, docRow);
    t.check(indents.isDb && indents.kid > indents.doc && indents.docBelow && indents.level === 1 && indents.role === "treeitem", "a row under the document's, one step further in", JSON.stringify(indents));
    await shootBoth(t, "sidebar-databases-list");

    // The pointer on the third database: the block handle beside it. Its row taken from the keys (the pointer stays on the
    // page, no leave heard; the page's own 整页 button the same): the handle goes as the database goes over the page (it
    // stood there in the first shots, by the database no longer there).
    await frame.evaluate(() => document.querySelector('[data-block-id="dbmile01"]').scrollIntoView({ block: "center" }));
    await t.sleep(300);
    const third = await frame.evaluate(() => { const rect = document.querySelector('[data-block-id="dbmile01"]').getBoundingClientRect(); return { x: rect.left + rect.width / 2, y: rect.top + 12 }; });
    const shift = await (await frame.frameElement()).evaluate((node) => { const rect = node.getBoundingClientRect(); return { x: rect.left, y: rect.top }; });
    await page.mouse.move(third.x + shift.x, third.y + shift.y, { steps: 4 });
    t.check(await waitFor(t, () => frame.evaluate(() => Boolean(document.querySelector(".ge-handle")?.isConnected)), 3000), "the pointer on the third database: its handle shows", "");
    await page.evaluate((selector) => document.querySelectorAll(selector)[2].focus(), inFolder);
    await page.keyboard.press("Enter");
    t.check(await waitFor(t, async () => (await fullIn(frame)) === "dbmile01", 5000), "Enter on its row, the pointer still on the page: that database over the page", String(await fullIn(frame)));
    t.check(await waitFor(t, () => frame.evaluate(() => !document.querySelector(".ge-handle")?.isConnected), 3000), "and the handle of the page under it gone", "");
    await page.keyboard.press("Escape");
    t.check(await waitFor(t, async () => (await fullIn(frame)) === null, 5000), "Esc: back in the page", String(await fullIn(frame)));
    // A press on the third: that database over the whole page, its row the current one, the document's not.
    await press(t, inFolder, 2);
    t.check(await waitFor(t, async () => (await fullIn(frame)) === "dbmile01", 5000), "a press: the database of 里程碑 over the whole page", String(await fullIn(frame)));
    rows = await listed(t, docRow);
    t.check(rows.map((row) => row.selected).join() === "false,false,true,false,false" && rows[2].current, "its row the current one", JSON.stringify(rows));
    t.check(!(await rowState(t, docRow)).selected && !(await rowState(t, docRow)).current, "the document's row not", JSON.stringify(await rowState(t, docRow)));
    await shootBoth(t, "sidebar-databases-open");
    // Another one: the first goes back, the second over the page.
    await press(t, inFolder, 1);
    t.check(await waitFor(t, async () => (await fullIn(frame)) === "dbview01", 5000) && (await listed(t, docRow)).map((row) => row.selected).join() === "false,true,false,false,false", "another row: that database over the page, the third's row no longer the current one", JSON.stringify(await listed(t, docRow)));
    // Esc in the page: the document's row the current one again.
    t.check(await frame.evaluate(() => document.hasFocus()), "the page has the keys after a press on a row", "");
    await page.keyboard.press("Escape");
    t.check(await waitFor(t, async () => (await fullIn(frame)) === null, 5000), "Esc: back in the page", String(await fullIn(frame)));
    t.check(await waitFor(t, async () => (await rowState(t, docRow)).selected && (await listed(t, docRow)).every((row) => !row.selected), 3000), "the document's row the current one again", JSON.stringify(await rowState(t, docRow)));
    // A press on a row then on the document's row: the way out too.
    await press(t, inFolder, 3);
    t.check(await waitFor(t, async () => (await fullIn(frame)) === "dbmile02", 5000), "the fourth row: its database over the page", String(await fullIn(frame)));
    await page.click(docRow);
    t.check(await waitFor(t, async () => (await fullIn(frame)) === null, 5000) && (await rowState(t, docRow)).selected, "a press on the document's row: back in the page, its row the current one", `${await fullIn(frame)} ${JSON.stringify(await rowState(t, docRow))}`);
    // The keys: Enter on a row focused.
    await page.evaluate(() => document.querySelectorAll(".row.db-row")[4].focus());
    await page.keyboard.press("Enter");
    t.check(await waitFor(t, async () => (await fullIn(frame)) !== null, 5000) && (await listed(t, docRow))[4].selected, "Enter on the last row: its database over the page, its row the current one", `${await fullIn(frame)} ${JSON.stringify(await listed(t, docRow))}`);
    await frame.evaluate(() => document.querySelector(".doc-database-app.is-full .tool-full")?.click());
    t.check(await waitFor(t, async () => (await fullIn(frame)) === null && (await rowState(t, docRow)).selected, 5000), "the page's own button back: the document's row the current one", "");

    // The rows are no document's: a right press opens no menu; a drag from one moves nothing.
    const menuBefore = await page.evaluate(() => document.querySelectorAll(".menu").length);
    const box = await page.evaluate(() => { const rect = document.querySelector(".row.db-row").getBoundingClientRect(); return { x: rect.left + 70, y: rect.top + rect.height / 2 }; });
    await page.mouse.click(box.x, box.y, { button: "right" });
    await t.sleep(300);
    t.check((await page.evaluate(() => document.querySelectorAll(".menu").length)) === menuBefore, "a right press on a row: no menu", "");
    await page.mouse.move(box.x, box.y);
    await page.mouse.down();
    await page.mouse.move(box.x, box.y + 90, { steps: 6 });
    t.check(!(await page.evaluate(() => document.body.classList.contains("dragging"))), "a drag from a row: none begins", "");
    await page.mouse.up();
    await t.sleep(200);
    // (A press that ends where it began is a press on the row: its database may be over the page now.)
    if ((await fullIn(frame)) !== null) {
      await page.keyboard.press("Escape");
      await waitFor(t, async () => (await fullIn(frame)) === null, 3000);
    }

    // A heading renamed on the page: the names follow; a view renamed too.
    await frame.evaluate(() => document.querySelector('[data-block-id="hrisk001"]').scrollIntoView({ block: "center" }));
    await t.sleep(300);
    const heading = await frame.evaluate(() => { const rect = document.querySelector('[data-block-id="hrisk001"]').getBoundingClientRect(); return { x: rect.left + 30, y: rect.top + rect.height / 2 }; });
    const offset = await (await frame.frameElement()).evaluate((node) => { const rect = node.getBoundingClientRect(); return { x: rect.left, y: rect.top }; });
    await page.mouse.click(heading.x + offset.x, heading.y + offset.y);
    await page.keyboard.press("End");
    await t.type("与对策");
    t.check(await waitFor(t, async () => (await listed(t, docRow))[4]?.name === "风险与对策", 5000), "a heading typed in: the name of the database after it follows", JSON.stringify((await listed(t, docRow)).map((row) => row.name)));
    await frame.waitForFunction(() => document.documentElement.getAttribute("data-ge-save") === "saved", { timeout: 15000 });
    // A view renamed on the page (its tab's menu, 重命名): the name of the database that is named by its first view follows.
    await frame.evaluate(() => {
      const tab = document.querySelector('[data-block-id="dbview01"] .doc-database-app .tab');
      tab.scrollIntoView({ block: "center" });
      const rect = tab.getBoundingClientRect();
      tab.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2, clientX: rect.left + 10, clientY: rect.top + 10 }));
    });
    await t.sleep(300);
    await frame.evaluate(() => [...document.querySelectorAll(".doc-database-app .popover .menu-item")].find((item) => item.textContent.trim() === "重命名").click());
    await t.sleep(300);
    await page.keyboard.down("Control");
    await page.keyboard.press("a");
    await page.keyboard.up("Control");
    await page.keyboard.type("项目总览");
    await page.keyboard.press("Enter");
    t.check(await waitFor(t, async () => (await listed(t, docRow))[1]?.name === "项目总览", 5000), "a view renamed on the page: the name of the database it is the first view of follows", JSON.stringify((await listed(t, docRow)).map((row) => row.name)));
    await frame.waitForFunction(() => document.documentElement.getAttribute("data-ge-save") === "saved", { timeout: 15000 });
    // An Agent's write adding a database: the page shown again, the list follows.
    await t.agentEdit((text) => text.replace('<p data-block-id="pend0001">最后一段。</p>', `${DATABASE("dbnew001", [""], ["新"])}\n    <p data-block-id="pend0001">最后一段。</p>`));
    t.check(await waitFor(t, async () => (await listed(t, docRow)).length === 6, 15000), "a database an Agent wrote in: a sixth row", JSON.stringify((await listed(t, docRow)).map((row) => row.name)));
    const six = (await listed(t, docRow)).map((row) => row.name);
    t.check(six[4] === "风险与对策" && six[5] === "风险与对策 2", "named after the same heading, numbered", JSON.stringify(six));
    await t.agentEdit((text) => text.replace(/<div class="doc-database" data-block-id="dbnew001">[\s\S]*?<\/div>\s*(?=<p data-block-id="pend0001">)/, ""));
    t.check(await waitFor(t, async () => (await listed(t, docRow)).length === 5, 15000), "taken out again: five rows", JSON.stringify((await listed(t, docRow)).map((row) => row.name)));

    // The Agent's writes can replace the report frame. Star the active document from the top bar.
    frame = await frameOf(t);
    const star = '.topbar .icon-btn[aria-label="收藏"]';
    const inFavorites = '.section[data-section="fav"] .db-row';
    await page.waitForSelector(star + '[aria-pressed="false"]', { visible: true, timeout: 8000 });
    await page.click(star);
    t.check(await waitFor(t, () => page.evaluate((star, selector) => document.querySelector(star)?.getAttribute("aria-pressed") === "true" && document.querySelectorAll(selector).length === 5, star, inFavorites), 8000), "starred: its five rows under 收藏 too", String(await page.evaluate(() => document.querySelectorAll(".db-row").length)));
    t.check((await listed(t)).length === 10, "the rows under both its rows", String((await listed(t)).length));
    await shootBoth(t, "sidebar-databases-favorites");
    await press(t, inFavorites, 3);
    t.check(await waitFor(t, async () => (await fullIn(frame)) === "dbmile02", 5000), "a press on a row under 收藏: the same database over the page", String(await fullIn(frame)));
    t.check(await waitFor(t, () => selectedUnder(t, "dbmile02", inFolder, inFavorites), 5000), "its row the current one under both", JSON.stringify((await listed(t)).filter((row) => row.selected)));
    await page.keyboard.press("Escape");
    t.check(await waitFor(t, async () => (await fullIn(frame)) === null, 5000), "Esc: back", "");

    // A collection: the document added to a new one (its row's ··· › 添加到合集 › 新建合集…): its rows under the reference there too.
    await page.hover(docRow);
    await page.evaluate((row) => document.querySelector(`${row} .row-act[aria-label="更多操作"]`).click(), docRow);
    await page.waitForSelector(".menu-item", { timeout: 5000 });
    await t.sleep(150);
    await menuItem(t, "添加到合集", { hover: true });
    await menuItem(t, "新建合集…");
    const collection = '.section[data-section="collections"] .row[data-kind="coll"]';
    await page.waitForSelector(`${collection} .row-rename:focus`, { timeout: 8000 });
    await page.keyboard.type("计划集");
    await page.keyboard.press("Enter");
    t.check(await waitFor(t, () => page.evaluate((selector) => document.querySelector(selector)?.textContent === "计划集", `${collection} > .row-title`), 8000), "the new collection named 计划集");
    const inCollection = '.section[data-section="collections"] .db-row';
    t.check(await waitFor(t, async () => (await page.evaluate((selector) => document.querySelectorAll(selector).length, inCollection)) === 5, 8000), "added to a collection: its five rows under the reference there too", String(await page.evaluate((selector) => document.querySelectorAll(selector).length, inCollection)));
    t.check((await listed(t)).length === 15, "under all three of its rows", String((await listed(t)).length));
    await shootBoth(t, "sidebar-databases-collection");
    const lastKey = (await listed(t, docRow))[4].key;
    await press(t, inCollection, 4);
    t.check(await waitFor(t, async () => (await fullIn(frame)) === lastKey && await selectedUnder(t, lastKey, inFolder, inFavorites, inCollection), 5000), "a press under the collection: the fifth database over the page, its row current under all three", String(await fullIn(frame)));
    t.check(await page.evaluate(() => ![...document.querySelectorAll(".row.coll-item, .row.fav-file, .row.folder-doc")].some((row) => row.classList.contains("selected"))), "no document's row the current one, under any of the three", "");
    await page.keyboard.press("Escape");
    t.check(await waitFor(t, async () => (await fullIn(frame)) === null && (await page.evaluate(() => [...document.querySelectorAll(".row.coll-item, .row.fav-file, .row.folder-doc")].filter((row) => row.classList.contains("selected")).length)) === 3, 5000), "Esc: each of the three document rows the current one again", "");

    // Another document: no rows; one with none: none either; back: the rows again.
    await clickDocRow(t, "other");
    t.check(await waitFor(t, async () => (await page.evaluate(() => document.querySelectorAll(".db-row").length)) === 0, 8000), "another document open: no rows under any row", String(await page.evaluate(() => document.querySelectorAll(".db-row").length)));
    await clickDocRow(t, "sample");
    t.check(await waitFor(t, async () => (await listed(t)).length === 15, 10000), "back: the rows again, under all three", String((await listed(t)).length));
    frame = await frameOf(t);
    t.check((await fullIn(frame)) === null, "back to the document, no database over it");
    t.check(t.takeErrors().length === 0, "no errors on the page");
  },
};
