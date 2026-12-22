import fs from "node:fs/promises";
import path from "node:path";
import { addByCommand } from "./folder-sidebar.mjs";

// Choosing several rows of a local folder's column (src/workbench/app/state/selection.ts, features/sidebar/usePick.tsx, SidebarPicks.tsx,
// src/shared/selection.mjs; docs/workbench.md "Choosing several"; V2, V3, V4 of the batch files plan), in the desktop app's window (a
// browser told it is one, `window.galleryDesktop`, as scenarios/doc-tabs-open.mjs does: there Ctrl+click and the middle button open a tab).
// sidebarSelect: at rest every row keyed (data-pick) and nothing chosen; 选择多个 from a row's menu: that row chosen, pale blue, its icon a
// checked box, the bar 已选 1 项; a click and Ctrl+click choose and let go (no document opened, no tab added), a folder's click chooses it
// (not opened), its chevron opens it, its rows then going with it (paler, a grey tick, not counted, not chosen by a click); a double click
// renames nothing; the middle button still opens a tab; Esc leaves, nothing chosen. Shift+click from the open row (a range across folders);
// a range whose anchor was folded away takes the row alone; a file deleted outside leaves the choice (the count flashes), files new outside
// never join it, nor one inside a chosen folder; the keys: Shift+↓ enters and chooses as it goes, ↑ ↓ move, Space turns, Delete and
// Backspace on a chosen row alone reach trashPicked (never on a row not chosen, nor in the search box), Ctrl+A every row shown, Esc the
// search before the choice; 全部文件 clears it, there .git counted as one that cannot be moved or deleted; another column's choice clears
// this one's; a row of 收藏 is not chosen; 完成 leaves. All along, the column's row model (state/treeModel.ts, src/shared/tree-rows.mjs: what
// choosing, the keys, dragging and finding a row read instead of the page) lists the rows that can be chosen in the page's order: at rest,
// two levels open, folded again, in 全部文件 and with .git open there.
// GALLERY_TEST_SHOTS=<folder>: pictures of the sidebar (light and dark): at rest, one, several with a folder's rows going with it, a range
// across folders, the keys' focus, 全部文件 with .git.

const SHOTS = process.env.GALLERY_TEST_SHOTS ?? "";
const WINDOWS_BUTTONS = 137;

// The page told it is the desktop app's window on Windows before its first script runs (scenarios/doc-tabs-open.mjs does the same).
async function fakeDesktop(t) {
  await t.page.evaluateOnNewDocument((buttons) => {
    window.galleryDesktop = { titleBar: "overlay", platform: "win32", setTitleBar() {} };
    const area = Object.assign(new EventTarget(), { visible: true, getTitlebarAreaRect: () => new DOMRect(0, 0, innerWidth - buttons, 44) });
    Object.defineProperty(navigator, "windowControlsOverlay", { configurable: true, get: () => area });
    const mark = () => document.documentElement.style.setProperty("--frame-right", `${buttons}px`);
    if (document.documentElement) mark();
    else new MutationObserver((_, observer) => { if (document.documentElement) { mark(); observer.disconnect(); } }).observe(document, { childList: true });
  }, WINDOWS_BUTTONS);
}

const write = async (file, data) => { await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, data); };

async function shot(t, name) {
  if (!SHOTS) return;
  await fs.mkdir(SHOTS, { recursive: true });
  const width = await t.page.evaluate(() => Math.ceil(document.querySelector(".sb-container")?.getBoundingClientRect().width ?? 260));
  for (const scheme of ["light", "dark"]) {
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }, { name: "prefers-reduced-motion", value: "reduce" }]);
    await t.sleep(350);
    const height = await t.page.evaluate(() => innerHeight);
    await t.page.screenshot({ path: path.join(SHOTS, `${name}-${scheme}.png`), clip: { x: 0, y: 0, width: width + 120, height } });
  }
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }, { name: "prefers-reduced-motion", value: "reduce" }]);
}

export async function sidebarSelect(t, { openHome, waitFor, workbenchPost }) {
  const root = path.join(t.root, "choosing");
  await write(path.join(root, "drafts", "a.md"), "# A\n");
  await write(path.join(root, "drafts", "b.md"), "# B\n");
  await write(path.join(root, "drafts", "sub", "c.md"), "# C\n");
  await write(path.join(root, "plan.md"), "# 计划\n");
  await write(path.join(root, "todo.md"), "# 待办\n");
  await write(path.join(root, "pic.png"), Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  await write(path.join(root, ".git", "config"), "[core]\n");
  await fakeDesktop(t);
  if (SHOTS) await t.page.setViewport({ width: 1280, height: 800, deviceScaleFactor: 2 });
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }, { name: "prefers-reduced-motion", value: "reduce" }]);
  await openHome(t);
  const folder = { root, id: null };
  t.check((await addByCommand(t, workbenchPost, folder)).status === 200, "a folder");
  await openHome(t);
  t.check(await t.page.evaluate(() => typeof window.galleryDesktop === "object"), "the desktop app's window");
  const section = `.section[data-folder="${folder.id}"]`;
  const row = (relative) => `${section} .row[data-path="${relative}"]`;
  await t.page.waitForSelector(row("plan.md"), { timeout: 25000 }); // (the folder read the first time: slower on a busy machine)

  const has = (selector) => t.page.evaluate((selector) => Boolean(document.querySelector(selector)), selector);
  const selection = () => t.page.evaluate(async () => {
    const state = (await import("/src/workbench/app/state/selection.ts")).selectionStore.get();
    return { mode: state.mode, column: state.column, keys: state.keys, paths: state.keys.map((key) => state.facts[key]?.path) };
  });
  const bar = () => t.page.evaluate(() => {
    const node = document.querySelector(".sb-picks");
    return node ? { count: node.querySelector(".sb-picks-count")?.textContent ?? "", note: node.querySelector(".sb-picks-note")?.textContent ?? "", tip: node.querySelector(".sb-picks-text")?.getAttribute("data-tip") ?? "", sub: node.querySelector(".sb-picks-text")?.getAttribute("data-sub") ?? "", flash: Boolean(node.querySelector(".sb-picks-count.flash")) } : null;
  });
  const look = (relative) => t.page.evaluate((selector) => {
    const node = document.querySelector(selector);
    if (!node) return null;
    const box = node.querySelector(".row-check");
    return { picked: node.classList.contains("picked"), covered: node.classList.contains("covered"), pickable: node.classList.contains("pickable"), group: node.getAttribute("role"), level: node.getAttribute("aria-level"), tree: node.closest('[role="tree"]')?.getAttribute("aria-label") ?? null, name: node.getAttribute("aria-label"), state: node.getAttribute("aria-description"), open: node.getAttribute("aria-expanded"), selected: node.classList.contains("selected"), checkbox: box ? box.getAttribute("aria-checked") : null, fill: getComputedStyle(node).backgroundColor, pick: node.dataset.pick ?? null };
  }, row(relative));
  const tabsNow = () => t.page.evaluate(async () => (await import("/src/workbench/app/state/tabs.ts")).tabsStore.get().tabs.length);
  const away = async () => { await t.page.mouse.move(900, 700); await t.sleep(150); };
  const pointAt = (selector) => t.page.evaluate((selector) => {
    const node = document.querySelector(`${selector} .row-title`) ?? document.querySelector(selector);
    node.scrollIntoView({ block: "nearest" });
    const rect = node.getBoundingClientRect();
    return { x: rect.left + Math.min(12, rect.width / 2), y: rect.top + rect.height / 2 };
  }, selector);
  const press = async (relative, { key = null, button = "left", count = 1 } = {}) => {
    const at = await pointAt(row(relative));
    if (key) await t.page.keyboard.down(key);
    await t.page.mouse.click(at.x, at.y, { button, count });
    if (key) await t.page.keyboard.up(key);
    await t.sleep(250);
  };
  const chevron = async (relative) => { await t.page.click(`${row(relative)} .row-chevron`); await t.sleep(250); };
  const menuOf = async (selector) => {
    const at = await pointAt(selector);
    await t.page.mouse.click(at.x, at.y, { button: "right" });
    await t.page.waitForSelector(".menu .menu-item", { timeout: 5000 });
    return t.page.evaluate(() => [...[...document.querySelectorAll(".menu")].at(-1).querySelectorAll(".menu-item .mi-label")].map((node) => node.textContent));
  };
  const choose = (label) => t.page.evaluate((label) => [...[...document.querySelectorAll(".menu")].at(-1).querySelectorAll(".menu-item")].find((item) => item.querySelector(".mi-label")?.textContent === label)?.click(), label);
  const keysAt = (relatives) => t.page.evaluate((selectors) => selectors.map((selector) => document.querySelector(selector)?.dataset.pick ?? null), relatives.map(row));
  const count = async () => (await selection()).keys.length;
  // The row model's rows that can be chosen, top to bottom, against the page's .row[data-pick] (the plan's risk: an order of its own would
  // take the wrong rows into a Shift+click's range and so to the bin). React draws a change a moment after the stores: waited for.
  const sameOrder = async (what) => {
    const read = () => t.page.evaluate(async (id, section) => ({
      model: [...(await import("/src/workbench/app/state/treeModel.ts")).columnModel(id).picks()],
      page: [...document.querySelectorAll(`${section} .row[data-pick]`)].map((node) => node.dataset.pick),
    }), folder.id, section);
    await waitFor(t, async () => { const both = await read(); return JSON.stringify(both.model) === JSON.stringify(both.page); }, 3000);
    const both = await read();
    t.check(both.page.length > 0 && JSON.stringify(both.model) === JSON.stringify(both.page), `the row model's order is the page's: ${what}`, JSON.stringify(both));
  };
  const blue = "rgba(35, 131, 226, 0.14)";
  // Half the blue (color-mix: the browser says it as color(srgb …) or rgba(…)): its alpha .07.
  const paler = (fill) => /(^|[^\d])0\.07/.test(fill) && !fill.includes("33, 27, 23");

  // At rest: every row of the column keyed, nothing chosen, no bar, the icon a button as before.
  const keyed = await keysAt(["drafts", "plan.md", "todo.md"]);
  t.check(keyed[0] === "dir:drafts" && /^doc:./.test(keyed[1]) && /^doc:./.test(keyed[2]), "every row keyed: a folder by its path, a document by its file id", JSON.stringify(keyed));
  t.check(!(await has(".sb-picks")) && !(await has(`${section} .row.pickable`)) && (await has(`${row("plan.md")} button.row-icon`)), "at rest: no bar, no row in the choice, the icon the button it was");
  await sameOrder("at rest");
  await chevron("drafts");
  await away();
  await shot(t, "0-rest");
  await chevron("drafts");

  // 选择多个 follows 复制路径 and chooses this row.
  const tabsAtStart = await tabsNow();
  const labels = await menuOf(row("plan.md"));
  t.check(labels.includes("选择多个") && labels.indexOf("选择多个") === labels.indexOf("复制路径") + 1, "a row's menu: 选择多个 right after 复制路径", JSON.stringify(labels));
  await choose("选择多个");
  t.check(await waitFor(t, () => has(".sb-picks"), 3000), "选择多个: the bar");
  let now = await selection();
  t.check(now.mode && now.column === folder.id && now.keys.length === 1 && now.paths[0] === "plan.md", "选择多个: picking in this column, the row chosen", JSON.stringify(now));
  // (The pointer is on the row, its menu just closed: the fill waits for the browser to see the pointer there again.)
  await waitFor(t, async () => (await look("plan.md"))?.fill === blue, 2000);
  let shown = await look("plan.md");
  t.check(shown.picked && shown.group === "treeitem" && shown.level === "1" && shown.tree && shown.name === "plan.md" && shown.state?.startsWith("已选择") && shown.checkbox === "true" && shown.fill === blue, "the row chosen: pale blue, its icon a checked box", JSON.stringify(shown));
  shown = await look("todo.md");
  t.check(shown.pickable && !shown.picked && shown.group === "treeitem" && shown.level === "1" && shown.name === "todo.md" && shown.state?.startsWith("未选择") && shown.checkbox === "false", "a row not chosen: its box not checked", JSON.stringify(shown));
  t.check((await bar())?.count === "已选 1 项", "the bar: 已选 1 项", JSON.stringify(await bar()));
  await t.page.mouse.move(...Object.values(await pointAt(row("todo.md"))));
  await t.sleep(200);
  await shot(t, "1-one");

  // A click chooses, Ctrl+click lets go and chooses again: no document opened, no tab added (the desktop app's Ctrl+click is a new tab at rest).
  await press("todo.md");
  t.check((await look("todo.md")).picked && (await count()) === 2, "a click: chosen", JSON.stringify(await selection()));
  t.check(!(await look("todo.md")).selected && (await tabsNow()) === tabsAtStart, "and not opened, no tab");
  await press("todo.md", { key: "Control" });
  t.check(!(await look("todo.md")).picked && (await count()) === 1 && (await tabsNow()) === tabsAtStart, "Ctrl+click: let go of, no tab opened", String(await tabsNow()));
  await press("todo.md", { key: "Control" });
  t.check((await look("todo.md")).picked && (await count()) === 2, "Ctrl+click again: chosen");

  // A folder: a click chooses it (it does not open); its chevron opens it, its rows then going with it.
  await press("drafts");
  shown = await look("drafts");
  t.check(shown.picked && shown.open === "false" && (await count()) === 3, "a folder's click: chosen, not opened", JSON.stringify(shown));
  await chevron("drafts");
  t.check(await waitFor(t, () => has(row("drafts/a.md")), 5000), "its chevron opens it");
  shown = await look("drafts/a.md");
  t.check(shown.covered && !shown.picked && shown.checkbox === "true" && paler(shown.fill), "a row inside: going with the folder (paler, a tick)", JSON.stringify(shown));
  t.check((await look("drafts/sub")).covered && (await count()) === 3 && (await bar())?.count === "已选 3 项", "not counted: 已选 3 项", JSON.stringify(await bar()));
  await press("drafts/a.md");
  t.check((await count()) === 3 && !(await look("drafts/a.md")).picked, "a click on it chooses nothing of its own");
  t.check((await bar())?.tip === "2 篇文档、1 个文件夹", "the count's tip: the kinds", JSON.stringify(await bar()));
  await away();
  await shot(t, "2-several");
  await press("drafts");
  t.check(!(await look("drafts/a.md")).covered && !(await look("drafts/a.md")).picked && (await count()) === 2, "the folder let go of: its rows not chosen by themselves");

  // A double click renames nothing (its second click no second turn); the middle button still opens a tab.
  await press("plan.md", { count: 2 });
  t.check(!(await has(".row-rename")), "a double click: no rename field");
  t.check(!(await look("plan.md")).picked && (await count()) === 1, "and the row turned once", JSON.stringify(await selection()));
  await press("plan.md");
  await press("todo.md", { button: "middle" });
  t.check(await waitFor(t, async () => (await tabsNow()) === tabsAtStart + 1, 5000), "the middle button: a new tab, as at rest", String(await tabsNow()));
  t.check((await count()) === 2, "the choice as it was");

  // Esc leaves: nothing chosen, the icons buttons again.
  await away();
  await t.press("Escape");
  t.check(await waitFor(t, async () => !(await has(".sb-picks")), 3000), "Esc: the bar gone");
  now = await selection();
  t.check(!now.mode && now.keys.length === 0 && !(await has(`${section} .row.picked, ${section} .row.pickable`)) && (await has(`${row("plan.md")} button.row-icon`)), "Esc: nothing chosen", JSON.stringify(now));

  // Shift+click at rest: from the row open in this column to it, a range across folders, then Ctrl+click one more deeper in.
  await chevron("drafts/sub");
  await t.page.waitForSelector(row("drafts/sub/c.md"), { timeout: 8000 }); // (its level read as it opens)
  await sameOrder("two levels open");
  await press("drafts/a.md");
  t.check(await waitFor(t, async () => (await look("drafts/a.md")).selected, 8000), "a click at rest opens it");
  await press("plan.md", { key: "Shift" });
  now = await selection();
  t.check(now.mode && JSON.stringify(now.paths) === JSON.stringify(["drafts/a.md", "drafts/b.md", "plan.md"]), "Shift+click: from the open row to it", JSON.stringify(now));
  await press("drafts/sub/c.md", { key: "Control" });
  t.check((await count()) === 4 && (await look("drafts/sub/c.md")).picked, "Ctrl+click on one deeper in: four, across folders");
  await away();
  await shot(t, "3-across");
  await press("todo.md", { key: "Shift" });
  now = await selection();
  t.check(JSON.stringify([...now.paths].sort()) === JSON.stringify(["drafts/a.md", "drafts/b.md", "drafts/sub/c.md", "plan.md", "todo.md"]), "Shift+click from the last one clicked: the rows between it and this", JSON.stringify(now));
  await t.press("Escape");

  // A range whose anchor was folded away: the row alone (what a closed folder holds is never taken in).
  const fromMenu = await menuOf(row("drafts/sub/c.md"));
  t.check(fromMenu.includes("选择多个"), "a deeper row's menu: 选择多个");
  await choose("选择多个");
  await chevron("drafts/sub");
  await press("todo.md", { key: "Shift" });
  now = await selection();
  t.check(JSON.stringify(now.paths) === JSON.stringify(["drafts/sub/c.md", "todo.md"]), "Shift+click with its anchor folded away: the row alone, nothing between taken", JSON.stringify(now));
  const menuInside = await menuOf(row("plan.md"));
  const chooseAt = menuInside.indexOf("选择");
  t.check(chooseAt > 0 && menuInside[chooseAt + 1] === "全选" && menuInside[chooseAt - 1] === "复制路径" && !menuInside.includes("选择多个"), "a row not chosen, in the choice: 选择, 全选 where 选择多个 was (right above 移动到…)", JSON.stringify(menuInside));
  await t.press("Escape");
  t.check((await selection()).mode, "Esc on the menu closes the menu alone");

  // Outside: a file deleted leaves the choice (the count flashes); a file new never joins it; nor one in a chosen folder.
  await fs.rm(path.join(root, "todo.md"));
  t.check(await waitFor(t, async () => (await count()) === 1, 8000), "todo.md deleted outside: out of the choice", JSON.stringify(await selection()));
  t.check((await bar())?.count === "已选 1 项" && (await bar())?.flash, "the count says so with a flash", JSON.stringify(await bar()));
  await write(path.join(root, "new.md"), "# 新\n");
  t.check(await waitFor(t, () => has(row("new.md")), 8000), "new.md made outside: its row");
  t.check((await count()) === 1 && !(await look("new.md")).picked, "and not chosen by itself");
  await press("drafts");
  t.check(JSON.stringify((await selection()).paths) === JSON.stringify(["drafts"]), "the folder chosen: c.md inside it goes with it", JSON.stringify(await selection()));
  await write(path.join(root, "drafts", "late.md"), "# 晚\n");
  t.check(await waitFor(t, () => has(row("drafts/late.md")), 8000), "drafts/late.md made outside: its row");
  t.check((await look("drafts/late.md")).covered && (await count()) === 1, "inside the chosen folder: going with it, not counted");
  await t.press("Escape");
  await chevron("drafts");

  // The keys: Shift+↓ enters and chooses as it goes, ↑ ↓ move the focus, Space turns, Delete and Backspace on a chosen row alone.
  await t.page.evaluate(async () => {
    const module = await import("/src/workbench/app/state/selection.ts");
    window.__trashAsked = 0;
    module.setTrashPicked(() => { window.__trashAsked += 1; });
  });
  const asked = () => t.page.evaluate(() => window.__trashAsked);
  const focused = () => t.page.evaluate(() => document.activeElement?.dataset?.path ?? null);
  const order = await t.page.evaluate((section) => [...document.querySelectorAll(`${section} .row[data-pick]`)].map((node) => node.dataset.path), section);
  t.check(JSON.stringify(order) === JSON.stringify(["drafts", "new.md", "plan.md"]), "the rows shown", JSON.stringify(order));
  await sameOrder("folded again");
  await t.page.focus(row("new.md"));
  await t.page.keyboard.down("Shift");
  await t.page.keyboard.press("ArrowDown");
  await t.page.keyboard.up("Shift");
  now = await selection();
  t.check(now.mode && JSON.stringify(now.paths) === JSON.stringify(["new.md", "plan.md"]) && (await focused()) === "plan.md", "Shift+↓ at rest: in, both rows chosen, the focus on the next", JSON.stringify({ now, focused: await focused() }));
  await t.press("ArrowUp");
  t.check((await focused()) === "new.md" && (await count()) === 2, "↑: the focus moves, nothing turned");
  await t.press(" ");
  t.check(!(await look("new.md")).picked && (await count()) === 1, "Space: let go of");
  await t.press("Delete");
  t.check((await asked()) === 0, "Delete on a row not chosen: nothing");
  await t.press("ArrowDown");
  await t.press("Delete");
  t.check((await asked()) === 1, "Delete on a chosen row: trashPicked");
  await t.press("Backspace");
  t.check((await asked()) === 2, "Backspace on a chosen row: trashPicked");
  await t.page.keyboard.down("Control");
  await t.page.keyboard.press("a");
  await t.page.keyboard.up("Control");
  now = await selection();
  t.check(JSON.stringify(now.paths) === JSON.stringify(["plan.md", "drafts", "new.md"]) && (await bar())?.count === "已选 3 项", "Ctrl+A: every row shown", JSON.stringify(now));
  await t.press("ArrowUp");
  await away();
  await shot(t, "4-keys");
  // In the search box: Delete is the box's; Esc closes the search first, the choice after.
  await t.page.keyboard.down("Control");
  await t.page.keyboard.press("k");
  await t.page.keyboard.up("Control");
  t.check(await waitFor(t, () => has(".search-panel"), 3000), "Ctrl+K: the search");
  await t.page.keyboard.type("计");
  await t.press("Home");
  await t.press("Delete");
  t.check((await asked()) === 2, "Delete in the search box: nothing of the choice's");
  await t.press("Escape");
  t.check(await waitFor(t, async () => !(await has(".search-panel")), 3000), "Esc: the search closed first");
  t.check((await selection()).mode, "and the choice still there");
  await t.page.evaluate(async () => (await import("/src/workbench/app/state/selection.ts")).setTrashPicked(null));

  // 全部文件 clears it; there .git is one that cannot be moved or deleted.
  await t.page.evaluate(async (id) => (await import("/src/workbench/app/state/tree.ts")).setAllFiles(id, true), folder.id);
  t.check(await waitFor(t, async () => !(await selection()).mode && !(await has(".sb-picks")), 3000), "全部文件: the choice cleared");
  t.check(await waitFor(t, () => has(`${section} .row.entry-dir[data-path=".git"]`), 8000), "全部文件: .git's row");
  t.check((await keysAt(["pic.png"]))[0] === "file:pic.png", "a file of no row of 文档 keyed by its path");
  await sameOrder("全部文件");
  await t.page.focus(row("pic.png"));
  await t.page.keyboard.down("Control");
  await t.page.keyboard.press("a");
  await t.page.keyboard.up("Control");
  now = await selection();
  const panel = await bar();
  t.check(now.mode && now.keys.includes("dir:.git") && now.keys.includes("file:pic.png") && now.keys.includes("dir:drafts"), "Ctrl+A in 全部文件: every row shown", JSON.stringify(now));
  t.check(panel?.note === "其中 1 项不能移动或删除" && panel.sub.includes(".git（版本库）"), "the bar: one cannot be moved or deleted, its tip says which and why", JSON.stringify(panel));
  await away();
  await shot(t, "5-all-files");
  await chevron(".git");
  t.check(await waitFor(t, () => has(row(".git/config")), 8000), "全部文件: .git opened, its config's row");
  await sameOrder("全部文件, .git open");
  await chevron(".git");
  await t.page.evaluate(async (id) => (await import("/src/workbench/app/state/tree.ts")).setAllFiles(id, false), folder.id);
  await t.page.waitForSelector(row("plan.md"), { timeout: 8000 });

  // Another column: its choice clears this one's.
  const studioRow = `.section[data-folder="${t.project}"] .row[data-pick]`;
  await press("plan.md", { key: "Shift" });
  t.check((await selection()).column === folder.id, "chosen here");
  const studioMenu = await menuOf(studioRow);
  t.check(studioMenu.includes("选择多个") && !studioMenu.includes("全选"), "another column's row: 选择多个 (not in its choice)", JSON.stringify(studioMenu));
  await choose("选择多个");
  now = await selection();
  t.check(now.column === t.project && now.keys.length === 1 && !(await has(`${section} .row.picked, ${section} .row.pickable`)), "picking in another column: this column's choice gone", JSON.stringify(now));
  await t.page.click(".sb-picks-done");
  t.check(await waitFor(t, async () => !(await has(".sb-picks")) && !(await selection()).mode, 3000), "完成: leaves");

  // A row of 收藏 is not chosen: no data-pick, no 选择多个.
  await t.page.$eval(row("plan.md"), async el => (await import("/src/workbench/app/workspace/commands.ts")).toggleFavorite(el.dataset.id));
  const favRow = '.section[data-section="fav"] .row';
  t.check(await waitFor(t, () => has(favRow), 5000), "plan.md in 收藏");
  t.check(!(await t.page.evaluate((selector) => document.querySelector(selector).hasAttribute("data-pick"), favRow)), "its row there keyed by nothing");
  const favMenu = await menuOf(favRow);
  t.check(!favMenu.includes("选择多个"), "its menu: no 选择多个", JSON.stringify(favMenu));
  await t.press("Escape");

  // At rest again: a click opens.
  await press("plan.md");
  t.check(await waitFor(t, async () => (await look("plan.md")).selected, 8000) && !(await selection()).mode, "at rest a click opens as before");
}
