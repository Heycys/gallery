// The ways a second tab opens (src/workbench/app/state/tabOpen.ts, features/sidebar/openMenus.ts; docs/workbench.md "Opening a second
// tab"), in the desktop app's window: a browser is told it is one as the app's preload tells it (`window.galleryDesktop`, as
// scenarios/doc-tabs-bar.mjs does), and later told it is not (sessionStorage's test:browser), the browser's own ways after it.
// - docTabsOpenIntents: a click on a row replaces the document of the tab, never adding one; Ctrl+click and the middle button open a
//   new tab (its press keeping the browser's scrolling by the pointer from starting), the same file never twice, one open in another
//   tab gone to; a double click on a row open in another tab goes there and renames nothing (the user's 2026-12-17, item 56); the row's
//   menu's 在新窗口中打开 (and no 在新标签页中打开, since 2026-12-16); Ctrl+Enter in the search; a link in a document clicked with Ctrl or by
//   the middle button (a Gallery document's, a Markdown document's) opens a tab of the window's and no window of the page's, a plain
//   click still going there in the tab; a double click on a row of a file open nowhere gives it a tab of its own, the tab clicked in back
//   on what it showed; then the browser (the user's 2026-12-17, items 54–56, item 46's browser's tabs taken back): Ctrl+click and the
//   middle button on a row open a tab of the window's as in the desktop app and no browser's tab, the strip showing; a double click the
//   same as in the desktop app; the row's menu has 在右侧打开 alone; a link's Ctrl+click in a page opens a tab of the window's as in the
//   desktop app and no browser's tab (0.5.2 双链: the browser's workbench tells its pages `tabs` too).
// GALLERY_TEST_SHOTS=<folder>: pictures of the window at 1280×800, 2x (three tabs opened from the sidebar, the row's menu), light and dark.
import fs from "node:fs/promises";
import path from "node:path";
import { folderDocRow, studioPath } from "./studio-places.mjs";

const WINDOWS_BUTTONS = 137; // Windows: the three buttons' room at the right

// The page told it is the desktop app's window on Windows before its first script runs, unless sessionStorage's test:browser says 1.
async function fakeDesktop(t) {
  await t.page.evaluateOnNewDocument((buttons) => {
    try { if (sessionStorage.getItem("test:browser") === "1") return; } catch { return; }
    window.galleryDesktop = { titleBar: "overlay", platform: "win32", setTitleBar() {} };
    const area = Object.assign(new EventTarget(), { visible: true, getTitlebarAreaRect: () => new DOMRect(0, 0, innerWidth - buttons, 44) });
    Object.defineProperty(navigator, "windowControlsOverlay", { configurable: true, get: () => area });
    const mark = () => document.documentElement.style.setProperty("--frame-right", `${buttons}px`);
    if (document.documentElement) mark();
    else new MutationObserver((_, observer) => { if (document.documentElement) { mark(); observer.disconnect(); } }).observe(document, { childList: true });
  }, WINDOWS_BUTTONS);
}

// A picture of the window, the window's buttons drawn where the system draws them (a browser has none).
async function shoot(t, name) {
  const shots = process.env.GALLERY_TEST_SHOTS;
  if (!shots) return;
  await fs.mkdir(shots, { recursive: true });
  await t.page.evaluate((buttons) => {
    const box = document.body.appendChild(document.createElement("div"));
    box.id = "test-window-buttons";
    const ink = getComputedStyle(document.documentElement).getPropertyValue("--icoPri").trim() || "#5c5a55";
    box.style.cssText = `position:fixed;right:0;top:0;width:${buttons}px;height:44px;z-index:2147483647;pointer-events:none;display:flex`;
    for (const glyph of ["—", "▢", "✕"]) {
      const cell = box.appendChild(document.createElement("span"));
      cell.textContent = glyph;
      cell.style.cssText = `flex:1;display:flex;align-items:center;justify-content:center;font:12px system-ui;color:${ink}`;
    }
  }, WINDOWS_BUTTONS);
  await t.page.screenshot({ path: path.join(shots, `${name}.png`), captureBeyondViewport: false });
  await t.page.evaluate(() => document.getElementById("test-window-buttons")?.remove());
}

async function mood(t, scheme) {
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }, { name: "prefers-reduced-motion", value: "reduce" }]);
  await t.sleep(200);
}

// The window's tabs (state/tabs.ts as Vite serves it, one instance with the app's): their entries, the active one's index.
const tabsNow = (t) => t.page.evaluate(async () => {
  const state = (await import("/src/workbench/app/state/tabs.ts")).tabsStore.get();
  return { keys: state.tabs.map((tab) => tab.target.slug), ids: state.tabs.map((tab) => tab.id), active: state.tabs.findIndex((tab) => tab.id === state.active) };
});
const switchTo = (t, id) => t.page.evaluate(async (id) => (await import("/src/workbench/app/state/navigation.ts")).switchTab(id), id);

// The frame showing the document of file id `id`, drawn and not one loading out of sight: the frame, or null.
async function shownFrame(t, waitFor, id, timeout = 15000) {
  let found = null;
  await waitFor(t, async () => {
    found = null;
    for (const frame of t.page.frames()) {
      if (frame.isDetached() || !frame.url().includes(`/generated/${id}.html`)) continue;
      const element = await frame.frameElement().catch(() => null);
      const shown = element && (await element.evaluate((node) => !node.hasAttribute("data-pending")).catch(() => false));
      if (shown && (await frame.evaluate(() => Boolean(document.querySelector("[data-doc-ready]")) || document.documentElement.hasAttribute("data-doc-drawn")).catch(() => false))) found = frame;
    }
    return Boolean(found);
  }, timeout);
  return found;
}

// A row of the folder studio's column by its path (its folder's row opened first where it is closed): its selector.
async function rowAt(t, relative) {
  const dir = `.row.folder-dir[data-scope="folder"][data-path="${path.posix.dirname(relative)}"]`;
  const doc = `.row.folder-doc[data-scope="folder"][data-path="${relative}"]`;
  await t.page.waitForSelector(`${dir}, ${doc}`, { timeout: 15000 });
  if (!(await t.page.$(doc))) await t.page.evaluate((dir) => document.querySelector(`${dir} .row-chevron`)?.click(), dir);
  await t.page.waitForSelector(doc, { timeout: 10000 });
  return doc;
}
// A real press on a row's name: `key` held (Control), the `button` given.
async function pressRow(t, row, { key = null, button = "left", count = 1 } = {}) {
  const at = await t.page.evaluate((row) => {
    const node = document.querySelector(`${row} .row-title`) ?? document.querySelector(row);
    node.scrollIntoView({ block: "nearest" });
    const rect = node.getBoundingClientRect();
    return { x: rect.left + Math.min(12, rect.width / 2), y: rect.top + rect.height / 2 };
  }, row);
  if (key) await t.page.keyboard.down(key);
  await t.page.mouse.click(at.x, at.y, { button, count });
  if (key) await t.page.keyboard.up(key);
  await t.sleep(350);
}
// A real press on an element of a frame.
async function pressIn(t, frame, selector, { key = null, button = "left" } = {}) {
  const box = await (await frame.frameElement()).boundingBox();
  const at = await frame.$eval(selector, (node) => { node.scrollIntoView({ block: "center" }); const rect = node.getBoundingClientRect(); return { x: rect.left + Math.min(12, rect.width / 2), y: rect.top + rect.height / 2 }; });
  if (key) await t.page.keyboard.down(key);
  await t.page.mouse.click(box.x + at.x, box.y + at.y, { button });
  if (key) await t.page.keyboard.up(key);
  await t.sleep(350);
}
// The labels of the menu open now.
const menuLabels = (t) => t.page.evaluate(() => [...document.querySelectorAll(".menu-item .mi-label")].map((node) => node.textContent));
const pickMenu = (t, label) => t.page.evaluate((label) => [...document.querySelectorAll(".menu-item")].find((item) => item.querySelector(".mi-label")?.textContent === label)?.click(), label);

export async function docTabsOpenIntents(t, { openHome, waitFor }) {
  const key = (slug) => `~${t.project}/${t.fileId(slug)}`;
  for (const [slug, title] of [["another", "另一份"], ["third", "第三份"], ["fourth", "第四份"], ["linked", "链接目标"], ["linked2", "链接目标二"], ["found", "麒麟花园"], ["fifth", "第五份"], ["sixth", "第六份"]]) t.newReport(slug, title);
  await t.agentEdit((text) => text.replace("</main>", `<p data-block-id="tablinks">去 <a class="to-linked" href="../linked/linked.html">链接目标</a>、<a class="to-linked2" href="../linked2/linked2.html">链接目标二</a> 和 <a class="to-plain" href="../another/another.html">另一份</a></p>\n</main>`));
  await fs.mkdir(path.join(t.studio, "md"), { recursive: true });
  await fs.writeFile(path.join(t.studio, "md", "a.md"), "# A\n\n去 [到 B](b.md) 和 [到 C](c.md)。\n");
  await fs.writeFile(path.join(t.studio, "md", "b.md"), "# B\n\nB 的字。\n");
  await fs.writeFile(path.join(t.studio, "md", "c.md"), "# C\n\nC 的字。\n");

  // Pages the browser opens (a tab, a window): none but where said.
  const context = t.page.browserContext();
  const born = [];
  const heard = (target) => { if (target.type() === "page") born.push(target); };
  context.on("targetcreated", heard);
  try {
    await fakeDesktop(t);
    await t.page.setViewport({ width: 1280, height: 800, deviceScaleFactor: process.env.GALLERY_TEST_SHOTS ? 2 : 1 });
    await mood(t, "light");
    await openHome(t);
    t.check(await t.page.evaluate(() => typeof window.galleryDesktop === "object"), "the desktop app's window");
    const rows = {};
    for (const slug of ["sample", "another", "third", "fourth", "found"]) rows[slug] = await folderDocRow(t, slug);
    t.check(studioPath(t, "another") === "another/another.html", "the documents where the links say", studioPath(t, "another"));
    await t.page.evaluate(() => addEventListener("mousedown", (event) => { if (event.button === 1) window.__middleKept = event.defaultPrevented; }));

    // A click replaces the tab's document: no second tab, however many rows are clicked.
    await pressRow(t, rows.another);
    t.check(Boolean(await shownFrame(t, waitFor, t.fileId("another"))), "a click on a row: its document shown");
    let now = await tabsNow(t);
    t.check(now.keys.length === 1 && now.keys[0] === key("another"), "and in the one tab, replacing what it showed", JSON.stringify(now));
    await pressRow(t, rows.sample);
    await shownFrame(t, waitFor, t.fileId("sample"));
    now = await tabsNow(t);
    t.check(now.keys.length === 1 && now.keys[0] === key("sample"), "another click: still one tab", JSON.stringify(now));

    // Ctrl+click: a new tab, right of the active one, active.
    await pressRow(t, rows.another, { key: "Control" });
    t.check(Boolean(await shownFrame(t, waitFor, t.fileId("another"))), "Ctrl+click: its document shown");
    now = await tabsNow(t);
    t.check(JSON.stringify(now.keys) === JSON.stringify([key("sample"), key("another")]) && now.active === 1, "Ctrl+click: a new tab, active, after the first", JSON.stringify(now));
    t.check(await t.page.evaluate(() => document.querySelectorAll(".topbar .doc-tab").length === 2), "the strip of two tabs");
    // The same file never twice: again, nothing new; from the other tab, gone to.
    await pressRow(t, rows.another, { key: "Control" });
    now = await tabsNow(t);
    t.check(now.keys.length === 2 && now.active === 1, "Ctrl+click on the file open: no third tab", JSON.stringify(now));
    await switchTo(t, now.ids[0]);
    await shownFrame(t, waitFor, t.fileId("sample"));
    await pressRow(t, rows.another, { key: "Control" });
    await shownFrame(t, waitFor, t.fileId("another"));
    now = await tabsNow(t);
    t.check(now.keys.length === 2 && now.active === 1, "Ctrl+click on a file open in another tab: that tab active, none added", JSON.stringify(now));

    // The middle button: a new tab too, its press the page's (no scrolling by the pointer starting).
    await pressRow(t, rows.third, { button: "middle" });
    t.check(Boolean(await shownFrame(t, waitFor, t.fileId("third"))), "a middle click: its document shown");
    now = await tabsNow(t);
    t.check(JSON.stringify(now.keys) === JSON.stringify([key("sample"), key("another"), key("third")]) && now.active === 2, "a middle click: a new tab, active", JSON.stringify(now));
    t.check(await t.page.evaluate(() => window.__middleKept === true), "its press kept from the browser (no scrolling by the pointer)");

    // A click on a row of a file open in another tab: that tab, none replaced.
    await pressRow(t, rows.sample);
    await shownFrame(t, waitFor, t.fileId("sample"));
    now = await tabsNow(t);
    t.check(JSON.stringify(now.keys) === JSON.stringify([key("sample"), key("another"), key("third")]) && now.active === 0, "a click on a row open in another tab: that tab active, the others kept", JSON.stringify(now));
    await t.page.mouse.move(700, 500);
    await t.sleep(300);
    await shoot(t, "light-three-tabs");
    await mood(t, "dark");
    await shoot(t, "dark-three-tabs");
    await mood(t, "light");

    // A double click on a row of a file open in another tab (the user's 2026-12-17, item 56: 双击……不是出现重命名，而是变成一个标签页打开):
    // that tab (its first click went there), none added, nothing renamed.
    await pressRow(t, rows.third, { count: 2 });
    await t.sleep(300);
    now = await tabsNow(t);
    t.check(JSON.stringify(now.keys) === JSON.stringify([key("sample"), key("another"), key("third")]) && now.active === 2, "a double click on a row open in another tab: that tab, none added", JSON.stringify(now));
    t.check(!(await t.page.$(".row-rename")), "…and no rename field");

    // The row's menu: 在新窗口中打开 after 在右侧打开, no 在新标签页中打开 (the user's 2026-12-16: 去掉……“在新标签页打开”的选项; a new tab
    // is Ctrl+click's, the middle button's, 文件 › 在新标签页中打开…'s).
    let at = await t.page.evaluate((row) => { const rect = document.querySelector(`${row} .row-title`).getBoundingClientRect(); return { x: rect.left + 12, y: rect.top + rect.height / 2 }; }, rows.fourth);
    await t.page.mouse.click(at.x, at.y, { button: "right" });
    await t.page.waitForSelector(".menu-item", { timeout: 5000 });
    await t.sleep(250);
    const labels = await menuLabels(t);
    t.check(!labels.includes("在新标签页中打开") && !labels.includes("在新标签页打开") && labels.includes("在新窗口中打开") && labels.indexOf("在新窗口中打开") === labels.indexOf("在右侧打开") + 1, "the row's menu: 在右侧打开, 在新窗口中打开, no 在新标签页中打开", JSON.stringify(labels));
    await shoot(t, "light-row-menu");
    await mood(t, "dark");
    await shoot(t, "dark-row-menu");
    await mood(t, "light");
    await t.page.keyboard.press("Escape");
    await t.sleep(200);
    await pressRow(t, rows.fourth, { key: "Control" });
    t.check(Boolean(await shownFrame(t, waitFor, t.fileId("fourth"))), "Ctrl+click: its document shown");
    now = await tabsNow(t);
    t.check(now.keys.length === 4 && now.keys[now.active] === key("fourth") && now.active === 3, "Ctrl+click: a new tab, active", JSON.stringify(now));
    t.check(born.length === 0, "and no page of the browser's", String(born.length));
    at = await t.page.evaluate((row) => { const rect = document.querySelector(`${row} .row-title`).getBoundingClientRect(); return { x: rect.left + 12, y: rect.top + rect.height / 2 }; }, rows.another);
    await t.page.mouse.click(at.x, at.y, { button: "right" });
    await t.page.waitForSelector(".menu-item", { timeout: 5000 });
    await pickMenu(t, "在新窗口中打开");
    if (await waitFor(t, () => born.length > 0, 5000)) {
      const target = born.shift();
      await waitFor(t, () => !["", "about:blank"].includes(target.url()), 5000);
      const hash = decodeURIComponent(new URL(target.url()).hash);
      t.check(hash === `#${t.link("another")}`, "在新窗口中打开: a window of its own, a workbench at the document's link (the desktop app makes it a window)", target.url());
      await (await target.page())?.close();
      await t.page.bringToFront();
    } else t.fail("在新窗口中打开 opened nothing");
    now = await tabsNow(t);
    t.check(now.keys.length === 4, "and the window's tabs as they were", JSON.stringify(now));

    // The search: Ctrl+Enter opens the hit in a new tab.
    await t.agentEdit((text) => text.replace("</main>", "<p>麒麟花园的正文。</p>\n</main>"), "found");
    await t.page.evaluate(async () => (await import("/src/workbench/app/features/search/SearchModal.tsx")).openSearch());
    await t.page.waitForSelector(".search-panel input", { timeout: 5000 });
    await t.page.type(".search-panel input", "麒麟花园");
    t.check(await waitFor(t, () => t.page.evaluate(() => document.querySelector(".search-item.active")?.textContent.includes("麒麟花园") ?? false), 10000), "the search finds it", await t.page.evaluate(() => document.querySelector(".search-list")?.textContent ?? ""));
    await t.page.keyboard.down("Control");
    await t.page.keyboard.press("Enter");
    await t.page.keyboard.up("Control");
    t.check(Boolean(await shownFrame(t, waitFor, t.fileId("found"))), "Ctrl+Enter: its document shown");
    now = await tabsNow(t);
    t.check(now.keys.length === 5 && now.keys[now.active] === key("found"), "Ctrl+Enter in the search: a new tab, active", JSON.stringify(now));

    // A link in a document: Ctrl+click and the middle button ask the window for a tab, the page opening no window.
    await switchTo(t, now.ids[0]);
    let frame = await shownFrame(t, waitFor, t.fileId("sample"));
    t.check(Boolean(frame), "back on the first tab");
    if (frame) {
      await t.page.mouse.move(5, 5);
      await pressIn(t, frame, ".to-linked", { key: "Control" });
      t.check(Boolean(await shownFrame(t, waitFor, t.fileId("linked"))), "Ctrl+click on a link: its document shown");
      now = await tabsNow(t);
      t.check(now.keys.length === 6 && now.keys[now.active] === key("linked") && now.active === 1, "in a new tab of the window, right of the page's", JSON.stringify(now));
      t.check(born.length === 0, "the page opened no window", String(born.length));
    }
    await switchTo(t, now.ids[0]);
    frame = await shownFrame(t, waitFor, t.fileId("sample"));
    if (frame) {
      await t.page.mouse.move(5, 5);
      await pressIn(t, frame, ".to-linked2", { button: "middle" });
      t.check(Boolean(await shownFrame(t, waitFor, t.fileId("linked2"))), "a middle click on a link: its document shown");
      now = await tabsNow(t);
      t.check(now.keys.length === 7 && now.keys[now.active] === key("linked2"), "in a new tab of the window", JSON.stringify(now));
      t.check(born.length === 0, "the page opened no window (its click kept from the browser)", String(born.length));
    }
    await switchTo(t, now.ids[0]);
    frame = await shownFrame(t, waitFor, t.fileId("sample"));
    if (frame) {
      await t.page.mouse.move(5, 5);
      await pressIn(t, frame, ".to-plain");
      t.check(Boolean(await shownFrame(t, waitFor, t.fileId("another"))), "a plain click on a link: its document shown");
      now = await tabsNow(t);
      t.check(now.keys.length === 7 && now.keys[now.active] === key("another"), "a file open in another tab: that tab, none added", JSON.stringify(now));
    }

    // A Markdown document's links: the same.
    const ids = await t.page.evaluate(async (project) => {
      const level = await (await fetch(`/~${project}/__gallery/folder/tree?dir=md`)).json();
      return Object.fromEntries(level.documents.map((doc) => [doc.path, doc.id]));
    }, t.project);
    t.check(Boolean(ids["md/a.md"] && ids["md/b.md"] && ids["md/c.md"]), "the Markdown documents listed", JSON.stringify(ids));
    await pressRow(t, await rowAt(t, "md/a.md"));
    frame = await shownFrame(t, waitFor, ids["md/a.md"]);
    t.check(Boolean(frame), "a Markdown document shown in the tab");
    now = await tabsNow(t);
    const mdTab = now.active;
    t.check(now.keys.length === 7 && now.keys[mdTab] === `~${t.project}/${ids["md/a.md"]}`, "in the tab that showed another", JSON.stringify(now));
    if (frame) {
      await t.page.mouse.move(5, 5);
      await pressIn(t, frame, 'main a[href="b.md"]', { key: "Control" });
      t.check(Boolean(await shownFrame(t, waitFor, ids["md/b.md"])), "Ctrl+click on a Markdown link: its document shown");
      now = await tabsNow(t);
      t.check(now.keys.length === 8 && now.keys[now.active] === `~${t.project}/${ids["md/b.md"]}` && now.active === mdTab + 1, "in a new tab, right of the page's", JSON.stringify(now));
      await switchTo(t, now.ids[mdTab]);
      frame = await shownFrame(t, waitFor, ids["md/a.md"]);
      if (frame) {
        await t.page.mouse.move(5, 5);
        await pressIn(t, frame, 'main a[href="c.md"]', { button: "middle" });
        t.check(Boolean(await shownFrame(t, waitFor, ids["md/c.md"])), "a middle click on a Markdown link: its document shown");
        now = await tabsNow(t);
        t.check(now.keys.length === 9 && now.keys[now.active] === `~${t.project}/${ids["md/c.md"]}`, "in a new tab", JSON.stringify(now));
      }
      t.check(born.length === 0, "the Markdown page opened no window", String(born.length));
    }

    // A double click on a row of a file open nowhere (the user's 2026-12-17, item 56): its first click shows it in the tab clicked in, the
    // second gives it a tab of its own (right of that one, active), the tab clicked in back on what it showed; no rename field.
    const ownTab = async (where, slug) => {
      const before = await tabsNow(t);
      const was = before.keys[before.active];
      await pressRow(t, await folderDocRow(t, slug), { count: 2 });
      t.check(Boolean(await shownFrame(t, waitFor, t.fileId(slug))), `${where}, a double click: its document shown`);
      const after = await tabsNow(t);
      t.check(after.keys.length === before.keys.length + 1 && after.keys[after.active] === key(slug) && after.active === before.active + 1 && after.keys[before.active] === was, `${where}, a double click: a tab of its own, right of the one clicked in, that one back on what it showed`, JSON.stringify({ before, after }));
      t.check(!(await t.page.$(".row-rename")), `${where}: no rename field`);
      t.check(await t.page.evaluate(() => document.querySelectorAll(".topbar .doc-tab").length) === after.keys.length, `${where}: the strip shows every tab`);
      // the tab clicked in: what it showed before the click, drawn
      await switchTo(t, after.ids[before.active]);
      t.check(Boolean(await shownFrame(t, waitFor, was.split("/").pop())), `${where}: the tab clicked in shows what it showed`);
      return after;
    };
    await ownTab("the desktop app", "fifth");
    t.check(born.length === 0, "the desktop app: no page of the browser's", String(born.length));

    // The browser (the user's 2026-12-17, items 54–56; item 46 had them open a browser's tab): Ctrl+click and the middle button on a row
    // open a tab of the window's, as in the desktop app, no browser's tab, the strip showing (像 vscode.dev); the row's menu has 在右侧打开
    // alone; a double click as in the desktop app; a link's Ctrl+click in a page a tab of the window's too, no browser's tab (0.5.2 双链:
    // the browser's workbench tells the page it takes tabs, as the desktop app's does).
    await t.page.evaluate(() => sessionStorage.setItem("test:browser", "1"));
    await openHome(t);
    t.check(await t.page.evaluate(() => window.galleryDesktop === undefined), "a browser's window now");
    await pressRow(t, await folderDocRow(t, "sample"));
    await shownFrame(t, waitFor, t.fileId("sample"));
    now = await tabsNow(t);
    if (now.keys.length > 1) {
      await t.page.evaluate(async (id) => (await import("/src/workbench/app/state/navigation.ts")).closeOtherTabs(id), now.ids[now.active]);
      await waitFor(t, async () => (await tabsNow(t)).keys.length === 1, 5000);
    }
    const alone = await tabsNow(t);
    t.check(alone.keys.length === 1 && alone.keys[0] === key("sample"), "the browser: one tab to start from", JSON.stringify(alone));
    t.check(await t.page.evaluate(() => document.querySelectorAll(".topbar .doc-tab").length) === 0, "…no strip with one tab");
    await pressRow(t, await folderDocRow(t, "third"), { key: "Control" });
    t.check(Boolean(await shownFrame(t, waitFor, t.fileId("third"))), "the browser, Ctrl+click on a row: its document shown");
    now = await tabsNow(t);
    t.check(JSON.stringify(now.keys) === JSON.stringify([key("sample"), key("third")]) && now.active === 1, "…in a new tab of the window's, active", JSON.stringify(now));
    t.check(await waitFor(t, () => t.page.evaluate(() => document.querySelectorAll(".topbar .doc-tab").length === 2), 3000), "…the strip of two tabs right there");
    await pressRow(t, await folderDocRow(t, "another"), { button: "middle" });
    t.check(Boolean(await shownFrame(t, waitFor, t.fileId("another"))), "the browser, the middle button on a row: its document shown");
    now = await tabsNow(t);
    t.check(JSON.stringify(now.keys) === JSON.stringify([key("sample"), key("third"), key("another")]) && now.active === 2, "…in a new tab of the window's", JSON.stringify(now));
    t.check(born.length === 0, "the browser: no browser's tab opened by a row", String(born.length));
    await ownTab("the browser", "sixth");
    t.check(born.length === 0, "the browser, a double click: no browser's tab", String(born.length));
    at = await t.page.evaluate((row) => { const rect = document.querySelector(`${row} .row-title`).getBoundingClientRect(); return { x: rect.left + 12, y: rect.top + rect.height / 2 }; }, await folderDocRow(t, "fourth"));
    await t.page.mouse.click(at.x, at.y, { button: "right" });
    await t.page.waitForSelector(".menu-item", { timeout: 5000 });
    const browserLabels = await menuLabels(t);
    t.check(browserLabels.includes("在右侧打开") && !browserLabels.includes("在新标签页打开") && !browserLabels.includes("在新标签页中打开") && !browserLabels.includes("在新窗口中打开") && browserLabels.includes("重命名"), "the browser's menu: 在右侧打开 alone", JSON.stringify(browserLabels));
    await t.page.keyboard.press("Escape");
    now = await tabsNow(t);
    await switchTo(t, now.ids[0]);
    frame = await shownFrame(t, waitFor, t.fileId("sample"));
    if (frame) {
      const count = (await tabsNow(t)).keys.length;
      await t.page.mouse.move(5, 5);
      await pressIn(t, frame, ".to-linked", { key: "Control" });
      t.check(Boolean(await shownFrame(t, waitFor, t.fileId("linked"))), "the browser: Ctrl+click on a link in a page: its document shown");
      now = await tabsNow(t);
      t.check(now.keys.length === count + 1 && now.keys[now.active] === key("linked"), "…in a new tab of the window's, as in the desktop app", JSON.stringify(now));
      t.check(born.length === 0, "…and no browser's tab", String(born.length));
      while (born.length > 0) await (await born.shift().page())?.close();
      await t.page.bringToFront();
    }
  } finally {
    context.off("targetcreated", heard);
    await t.page.evaluate(() => sessionStorage.removeItem("test:browser")).catch(() => {});
  }
}
