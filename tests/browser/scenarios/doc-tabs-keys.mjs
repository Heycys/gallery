// The window's tabs by the desktop app's menu (src/workbench/app/desktop.ts; docs/desktop.md "The menu", docs/workbench.md "Document
// tabs"): the page listens for 在新标签页中打开… (new-tab, Ctrl/⌘+T) always, and for 关闭标签页, 下一个标签页 and 上一个标签页
// (close-tab, next-tab, prev-tab: Ctrl/⌘+W, Ctrl+Tab, Ctrl+Shift+Tab…) only while the window has two tabs or more, so that with one
// the app's Ctrl/⌘+W closes the window and the other keys are the page's. A browser is told it is the desktop app's window as the
// app's preload tells it (`window.galleryDesktop`, scenarios/doc-tabs-bar.mjs), with an onCommand of the test's that keeps the page's
// handlers: what the page listens for is read from it, and a menu item pressed is its handlers called (the app's menu and its keys,
// desktop/main/menu.cjs, are tests/unit/desktop-menu.mjs's and desktop/tests/window.mjs's).
// - docTabsKeys: one tab, new-tab only; new-tab opens the quick open (A8: files by their names), what is picked in a new tab, one
//   already open gone to; the three heard with two tabs, next and previous by place, both ends joined; two 关闭标签页 at once close
//   one; one tab again, the three not heard; the search of 搜索 (Ctrl/⌘+K) opens in the tab as before.
// GALLERY_TEST_SHOTS=<folder>: pictures of the window at 1280×800, 2x.
import fs from "node:fs/promises";
import path from "node:path";
import { clickDocRow } from "./studio-places.mjs";

const WINDOWS_BUTTONS = 137; // Windows: the three buttons' room at the right (doc-tabs-bar.mjs)
const TAB_COMMANDS = ["close-tab", "next-tab", "prev-tab"];

// The page told it is the desktop app's window on Windows, with an onCommand that keeps its handlers (window.__desktopTest), before
// its first script runs.
async function fakeDesktop(t) {
  await t.page.evaluateOnNewDocument((buttons) => {
    const heard = new Map(); // command → the page's handlers
    window.__desktopTest = {
      listening: () => [...heard].filter(([, handlers]) => handlers.size).map(([name]) => name).sort(),
      fire: (name) => {
        const handlers = [...(heard.get(name) ?? [])];
        for (const handler of handlers) handler();
        return handlers.length > 0;
      },
    };
    window.galleryDesktop = {
      titleBar: "overlay", platform: "win32", setTitleBar() {},
      onCommand(command, handler) {
        const handlers = heard.get(command) ?? new Set();
        heard.set(command, handlers);
        handlers.add(handler);
        return () => { handlers.delete(handler); };
      },
    };
    const area = Object.assign(new EventTarget(), { visible: true, getTitlebarAreaRect: () => new DOMRect(0, 0, innerWidth - buttons, 44) });
    Object.defineProperty(navigator, "windowControlsOverlay", { configurable: true, get: () => area });
    const mark = () => {
      document.documentElement.style.setProperty("--frame-left", "0px");
      document.documentElement.style.setProperty("--frame-right", `${buttons}px`);
    };
    if (document.documentElement) mark();
    else new MutationObserver((_, observer) => { if (document.documentElement) { mark(); observer.disconnect(); } }).observe(document, { childList: true });
  }, WINDOWS_BUTTONS);
}

// A picture of the window, the window's buttons drawn where Windows draws them (a browser has none).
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
  await t.sleep(150);
}

async function until(t, test, timeout = 8000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    try {
      if (await test()) return true;
    } catch (error) {
      if (!/context was destroyed|detached/i.test(error.message)) throw error;
    }
    await t.sleep(150);
  }
  return false;
}

export async function docTabsKeys(t, { openHome, frameReady }) {
  await fakeDesktop(t);
  await t.page.setViewport({ width: 1280, height: 800, deviceScaleFactor: process.env.GALLERY_TEST_SHOTS ? 2 : 1 });
  await mood(t, "light");
  await openHome(t);
  t.newReport("another", "另一份报告");
  t.newReport("third", "第三份报告");
  const key = (slug) => `~${t.project}/${t.fileId(slug)}`;
  await clickDocRow(t, "sample");
  await frameReady(t, "sample");
  await t.page.mouse.move(700, 400);

  const heard = () => t.page.evaluate(() => window.__desktopTest.listening());
  const fire = (name) => t.page.evaluate((name) => window.__desktopTest.fire(name), name);
  const tabs = () => t.page.evaluate(async () => {
    const { tabsStore } = await import("/src/workbench/app/state/tabs.ts");
    const { tabs, active } = tabsStore.get();
    return { slugs: tabs.map((tab) => tab.target.slug), active: tabs.find((tab) => tab.id === active)?.target.slug ?? null, strip: document.querySelectorAll(".topbar .doc-tab").length };
  });
  const current = () => t.page.evaluate(async () => (await import("/src/workbench/app/state/navigation.ts")).navStore.get().current?.slug ?? null);
  // The search open (by new-tab's quick open, or 搜索's button), these words typed, their answer in: the names or titles it lists.
  const search = async (words) => {
    await t.page.waitForSelector(".search-bar input", { timeout: 5000 });
    await t.page.type(".search-bar input", words);
    await until(t, () => t.page.evaluate(() => document.querySelector(".search-list")?.getAttribute("aria-busy") === "false" && Boolean(document.querySelector(".search-item"))), 10000);
    return t.page.evaluate(() => [...document.querySelectorAll(".search-item")].map((item) => item.querySelector(".t")?.textContent ?? ""));
  };

  // One tab: 在新标签页中打开… heard; 关闭标签页, 下一个, 上一个 not (the app's Ctrl/⌘+W closes the window, Ctrl+Tab is the page's).
  let listening = await heard();
  t.check(listening.includes("new-tab") && !TAB_COMMANDS.some((name) => listening.includes(name)),
    "one tab: new-tab heard, close-tab, next-tab and prev-tab not", JSON.stringify(listening));
  t.check(listening.includes("new-document") && listening.includes("check-updates"), "the commands before heard as they were", JSON.stringify(listening));

  // A desktop accelerator can arrive while the report (an iframe) has the keyboard.
  // A collapsed sidebar has no visible button to take focus before the menu opens.
  const documentMenu = () => t.page.evaluate(() => {
    const menu = document.querySelector('.menu[role="menu"]');
    return { open: !!menu, focused: !!menu?.contains(document.activeElement), active: menu?.getAttribute("aria-activedescendant") };
  });
  const expand = (visible) => t.page.evaluate(async (visible) => {
    (await import("/src/workbench/app/state/sidebar.ts")).setExpanded(visible);
  }, visible);
  for (const expanded of [true, false]) {
    await expand(expanded);
    if (!expanded) t.check(await until(t, () => t.page.evaluate(() => getComputedStyle(document.querySelector(".sb-new")).visibility === "hidden")), "the new-document button is hidden");
    t.check(await t.page.evaluate(() => {
      const frame = document.querySelector("iframe.report-frame:not([data-pending])");
      frame?.focus();
      return !!frame && frame.contentDocument.hasFocus();
    }), "the report has the keyboard before the desktop command");
    t.check(await fire("new-document"), "the desktop's new-document command heard");
    t.check(await until(t, async () => (await documentMenu()).focused, 2000), "Ctrl+N transfers the keyboard to the menu", JSON.stringify(await documentMenu()));
    const firstChoice = await documentMenu();
    await t.page.keyboard.press("ArrowDown");
    t.check(await until(t, async () => {
      const next = await documentMenu();
      return next.focused && firstChoice.active && next.active && next.active !== firstChoice.active;
    }, 1500), "the down arrow selects the next document kind", JSON.stringify(await documentMenu()));
    await t.page.keyboard.press("Escape");
    t.check(await until(t, async () => !(await documentMenu()).open, 1500), "Escape closes the document menu");
  }
  await expand(true);
  // The OS can deliver Ctrl+0's resize after the new menu has already been
  // positioned at the restored size. Only a subsequent size change dismisses it.
  const viewport = t.page.viewport();
  await fire("new-document");
  t.check(await until(t, async () => (await documentMenu()).focused), "the menu opened at the current size");
  await t.page.evaluate(() => window.dispatchEvent(new Event("resize")));
  await t.page.keyboard.press("ArrowDown");
  t.check((await documentMenu()).focused, "a late resize with unchanged dimensions leaves the document menu open");
  await t.page.setViewport({ ...viewport, width: viewport.width - 32 });
  t.check(await until(t, async () => !(await documentMenu()).open), "a real resize closes the menu");
  await t.page.setViewport(viewport);

  // 在新标签页中打开…: the quick open (files by their names); what is picked opens in a new tab, right of the active one.
  t.check(await fire("new-tab"), "new-tab pressed");
  const found = await search("another");
  t.check(found[0] === "another.html", "the quick open opened, the file found by its name", JSON.stringify(found));
  t.check(await t.page.evaluate(() => document.querySelector(".search-panel")?.getAttribute("aria-label")) === "快速打开", "…the panel for files alone (快速打开)");
  await shoot(t, "keys-new-tab-search-light");
  await mood(t, "dark");
  await shoot(t, "keys-new-tab-search-dark");
  await mood(t, "light");
  await t.page.keyboard.press("Enter");
  await frameReady(t, "another");
  t.check(await until(t, async () => (await tabs()).strip === 2), "Enter: a second tab, the strip of tabs shown");
  let now = await tabs();
  t.check(JSON.stringify(now.slugs) === JSON.stringify([key("sample"), key("another")]) && now.active === key("another") && (await current()) === key("another"),
    "the document picked opened in a new tab, active, the first tab kept", JSON.stringify(now));
  t.check(await until(t, async () => { listening = await heard(); return TAB_COMMANDS.every((name) => listening.includes(name)); }),
    "two tabs: close-tab, next-tab and prev-tab heard", JSON.stringify(listening));
  await t.page.mouse.move(700, 400);
  await t.sleep(300);
  await shoot(t, "keys-two-tabs-light");
  await mood(t, "dark");
  await shoot(t, "keys-two-tabs-dark");
  await mood(t, "light");

  // 下一个标签页, 上一个标签页: by place, both ends joined.
  await fire("next-tab");
  await frameReady(t, "sample");
  now = await tabs();
  t.check(now.active === key("sample") && (await current()) === key("sample"), "next-tab from the last tab: the first (both ends joined)", JSON.stringify(now));
  await fire("prev-tab");
  await frameReady(t, "another");
  t.check((await tabs()).active === key("another"), "prev-tab from the first: the last");
  await fire("next-tab");
  await frameReady(t, "sample");

  // A document open in a tab already, picked after 在新标签页中打开…: its tab gone to, none more.
  await fire("new-tab");
  await search("another");
  await t.page.keyboard.press("Enter");
  await frameReady(t, "another");
  now = await tabs();
  t.check(now.slugs.length === 2 && now.active === key("another"), "one open already: its tab active, no tab more", JSON.stringify(now));

  // A third, right of the active one; then 关闭标签页 pressed twice at once: one closed, the active one, the next its left one.
  await fire("new-tab");
  t.check((await search("third"))[0] === "third.html", "the third found");
  await t.page.keyboard.press("Enter");
  await frameReady(t, "third");
  t.check(await until(t, async () => (await tabs()).slugs.length === 3), "a third tab");
  now = await tabs();
  t.check(JSON.stringify(now.slugs) === JSON.stringify([key("sample"), key("another"), key("third")]) && now.active === key("third"), "right of the active one", JSON.stringify(now));
  await t.page.evaluate(() => { window.__desktopTest.fire("close-tab"); window.__desktopTest.fire("close-tab"); });
  await frameReady(t, "another");
  await t.sleep(800);
  now = await tabs();
  t.check(JSON.stringify(now.slugs) === JSON.stringify([key("sample"), key("another")]) && now.active === key("another") && (await current()) === key("another"),
    "two 关闭标签页 at once: the active tab closed, once; the one left of it shown", JSON.stringify(now));

  // 关闭标签页 down to one: the strip gone, the three no longer heard (Ctrl/⌘+W the window's again), new-tab still.
  await fire("close-tab");
  await frameReady(t, "sample");
  t.check(await until(t, async () => (await tabs()).strip === 0), "one tab: the strip gone");
  now = await tabs();
  t.check(JSON.stringify(now.slugs) === JSON.stringify([key("sample")]) && now.active === key("sample") && (await t.page.evaluate(() => Boolean(document.querySelector(".topbar .crumbs")))),
    "the tab closed, the one left shown, the crumbs back", JSON.stringify(now));
  listening = await heard();
  t.check(listening.includes("new-tab") && !TAB_COMMANDS.some((name) => listening.includes(name)), "close-tab, next-tab and prev-tab no longer heard; new-tab still", JSON.stringify(listening));
  t.check(!(await fire("close-tab")), "close-tab pressed with one tab: nothing hears it");

  // 搜索 (its button, Ctrl/⌘+K) after 在新标签页中打开…: what is picked opens in the tab, as before.
  await t.page.evaluate(() => document.querySelector(".sb-search").click());
  await search("另一份");
  await t.page.keyboard.press("Enter");
  await frameReady(t, "another");
  await t.sleep(300);
  now = await tabs();
  t.check(JSON.stringify(now.slugs) === JSON.stringify([key("another")]) && now.strip === 0, "搜索: the document picked opened in the one tab (no second)", JSON.stringify(now));
}
