// A window's tabs kept and opened again, and files opened from the system as tabs (TB8: src/workbench/app/state/tabSession.ts,
// state/navigation.ts restoreTabs, holdForTabs, openAddress; docs/workbench.md "Tabs kept across a restart"), the page's side in the
// desktop app's window: a browser is told it is one as the app's preload tells it (`window.galleryDesktop`, doc-tabs-bar.mjs), with a
// saveTabs that keeps what the page gives, a takeTabs that answers what the scenario put in the session's storage (test:take-tabs, taken
// once: the app hands the tabs only to a page it loaded itself) and an onOpenAddress whose handler the scenario calls as the app would.
// - docTabsRestore: a file opened from the system (its address, as `gallery open --json` gives it): a new tab right of the active one,
//   shown; one open already: that tab, no other; what the page gave the shell (the tabs, their titles, the active one); a reload (F5):
//   the same tabs, the same one active, the others loaded only when clicked; the app's restart (takeTabs, the window's
//   address the active tab's): three tabs, the active one's file gone: the tab kept, grey, the page saying where it was and why, no
//   "not found" said, the home page not opened in its stead; a load the app did not give tabs to: one tab, as before, its name given
//   to the shell as well though no strip is drawn; a custom page alone in the window and deleted before the restart: its grey tab and
//   the page that says so have its title, not its slug.
// GALLERY_TEST_SHOTS=<folder>: pictures of the window with a restored tab whose file is gone, light and dark.
import fs from "node:fs/promises";
import path from "node:path";
import { clickDocRow } from "./studio-places.mjs";

const WINDOWS_BUTTONS = 137; // Windows: the three buttons' room at the right (doc-tabs-bar.mjs)

async function fakeDesktop(t) {
  await t.page.evaluateOnNewDocument((buttons) => {
    if (window !== window.top) return;
    const saved = [];
    window.__tabsTest = { saved, open: null };
    let take = null;
    try {
      take = sessionStorage.getItem("test:take-tabs");
      sessionStorage.removeItem("test:take-tabs");
    } catch {}
    window.galleryDesktop = {
      titleBar: "overlay", platform: "win32", setTitleBar() {},
      saveTabs(tabs) { saved.push(JSON.parse(JSON.stringify(tabs))); return true; },
      takeTabs() { return Promise.resolve(take ? JSON.parse(take) : null); },
      onOpenAddress(handler) {
        window.__tabsTest.open = handler;
        return () => { window.__tabsTest.open = null; };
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

async function mood(t, scheme) {
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }, { name: "prefers-reduced-motion", value: "reduce" }]);
  await t.sleep(200);
}

// A picture of the window, light and dark, the window's three buttons drawn where Windows draws them (doc-tabs-identity.mjs).
async function shoot(t, name) {
  const shots = process.env.GALLERY_TEST_SHOTS;
  if (!shots) return;
  await fs.mkdir(shots, { recursive: true });
  for (const scheme of ["light", "dark"]) {
    await mood(t, scheme);
    await t.page.mouse.move(640, 600);
    await t.page.evaluate((buttons) => {
      const ink = getComputedStyle(document.documentElement).getPropertyValue("--icoPri").trim() || "#5c5a55";
      const box = document.body.appendChild(document.createElement("div"));
      box.id = "test-window-buttons";
      box.style.cssText = `position:fixed;right:0;top:0;width:${buttons}px;height:44px;z-index:2147483647;pointer-events:none;display:flex`;
      for (const glyph of ["—", "▢", "✕"]) {
        const cell = box.appendChild(document.createElement("span"));
        cell.textContent = glyph;
        cell.style.cssText = `flex:1;display:flex;align-items:center;justify-content:center;font:12px system-ui;color:${ink}`;
      }
    }, WINDOWS_BUTTONS);
    await t.sleep(250);
    await t.page.screenshot({ path: path.join(shots, `${name}-${scheme}.png`), captureBeyondViewport: false });
    await t.page.evaluate(() => document.getElementById("test-window-buttons")?.remove());
  }
  await mood(t, "light");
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

// The window's tabs as the kernel has them and as the strip draws them, the address, the missing page, the toasts.
const state = (t) => t.page.evaluate(async () => {
  const { tabsStore } = await import("/src/workbench/app/state/tabs.ts");
  const now = tabsStore.get();
  return {
    keys: now.tabs.map((tab) => tab.target.slug),
    titles: now.tabs.map((tab) => tab.title),
    active: now.tabs.find((tab) => tab.id === now.active)?.target.slug ?? null,
    drawn: [...document.querySelectorAll(".topbar .doc-tab")].map((node) => ({ key: node.dataset.key, active: node.getAttribute("aria-selected") === "true", missing: node.classList.contains("missing") })),
    hash: decodeURIComponent(location.hash),
    missingPage: document.querySelector(".tab-missing")?.textContent ?? null,
    frames: document.querySelectorAll("iframe.report-frame:not([data-warm])").length,
    toasts: [...document.querySelectorAll(".toast")].map((node) => node.textContent).join(" | "),
  };
});
const say = (value) => JSON.stringify(value);

export async function docTabsRestore(t, { openHome, frameReady }) {
  await fakeDesktop(t);
  await t.page.setViewport({ width: 1280, height: 800, deviceScaleFactor: process.env.GALLERY_TEST_SHOTS ? 2 : 1 });
  await mood(t, "light");
  for (const [slug, title] of [["one", "第一份"], ["two", "第二份"], ["three", "第三份"]]) t.newReport(slug, title);
  await openHome(t);
  const key = (slug) => `~${t.project}/${t.fileId(slug)}`;
  await clickDocRow(t, "one");
  await frameReady(t, "one");
  t.check(await t.page.evaluate(() => typeof window.__tabsTest.open === "function"), "the page listens for the files the shell opens (onOpenAddress)");

  // Files opened from the system: the shell gives the workbench's own address (its #… the document's), each a tab of its own.
  const give = (slug) => t.page.evaluate((hash) => window.__tabsTest.open(`${location.origin}${location.pathname}#${hash}`), key(slug));
  await give("two");
  await frameReady(t, "two");
  let now = await state(t);
  t.check(say(now.keys) === say([key("one"), key("two")]) && now.active === key("two"), "a file opened from the system: a new tab right of the active one, shown", say(now));
  await give("three");
  await frameReady(t, "three");
  await give("one");
  await frameReady(t, "one");
  now = await state(t);
  t.check(say(now.keys) === say([key("one"), key("two"), key("three")]) && now.active === key("one"), "one open already: that tab, no other", say(now));
  // Not the workbench's address: nothing opened.
  await t.page.evaluate(() => window.__tabsTest.open("https://example.com/#~fp-aaaaaaaaaaaaaaaaaaaaaaaaaa/bbbbbbbbbbbbbbbbbbbbbbbbbb"));
  await t.sleep(600);
  t.check(say((await state(t)).keys) === say(now.keys), "another site's address: nothing opened");

  // What the page gave the shell (saveTabs, within half a second of a change): the tabs, their names, the active one.
  t.check(await until(t, () => t.page.evaluate((keys) => {
    const last = window.__tabsTest.saved.at(-1);
    return last?.v === 1 && last.active === 0 && JSON.stringify(last.tabs.map((tab) => tab.slug)) === JSON.stringify(keys) && last.tabs.every((tab) => tab.kind === "document" && tab.title);
  }, [key("one"), key("two"), key("three")]), 3000), "the shell given the tabs (saveTabs): three documents, their names, the first active", say(await t.page.evaluate(() => window.__tabsTest.saved.at(-1))));

  // A reload (F5): the same tabs, the same one active; the others not loaded until clicked.
  await t.page.reload({ waitUntil: "load" });
  await frameReady(t, "one");
  now = await state(t);
  t.check(say(now.keys) === say([key("one"), key("two"), key("three")]) && now.active === key("one") && now.drawn.length === 3 && now.frames === 1,
    "reloaded: the three tabs, the first active, one page loaded", say(now));
  t.check(now.drawn.every((tab) => !tab.missing) && now.titles.every(Boolean), "…none grey, each with its name", say(now));
  await t.page.evaluate(() => document.querySelectorAll(".topbar .doc-tab")[2].click());
  await frameReady(t, "three");
  t.check((await state(t)).active === key("three"), "…a click on the third: its document");

  // The app started again: the window's address the active tab's (main loads it), its tabs from the shell (takeTabs). The active
  // one's file is gone: the tab stays, grey; the page says so; nothing else opened in its stead, no "not found".
  const gone = `~${t.project}/${"q".repeat(26)}`;
  await t.page.evaluate((tabs) => sessionStorage.setItem("test:take-tabs", JSON.stringify(tabs)), {
    v: 1, active: 1,
    tabs: [{ kind: "document", slug: key("two"), title: "two" }, { kind: "document", slug: gone, title: "不在了的文件.md" }, { kind: "document", slug: key("three"), title: "three" }],
  });
  await t.blank();
  await t.page.goto(`${t.home().split("#")[0]}#${gone}`, { waitUntil: "load" });
  await t.page.waitForSelector(".section[data-folder] .row", { timeout: 20000 });
  t.check(await until(t, async () => {
    const seen = await state(t);
    return seen.missingPage !== null && !seen.missingPage.includes("正在确认");
  }, 10_000), "restarted: the active tab's file gone, the page says where it was and why", say(await state(t)));
  now = await state(t);
  t.check(say(now.keys) === say([key("two"), gone, key("three")]) && now.active === gone, "…the three tabs as kept, the one whose file is gone active", say(now));
  t.check(now.drawn.find((tab) => tab.key === gone)?.missing === true && now.drawn.filter((tab) => tab.missing).length === 1, "…its tab grey, the others not", say(now.drawn));
  t.check(now.missingPage.includes("不在了的文件") && !/没有找到这个页面/.test(now.toasts), "…its name from what was kept; no \"没有找到这个页面\" said", say({ page: now.missingPage, toasts: now.toasts }));
  t.check(now.frames === 0 || !(await t.page.evaluate(() => Boolean(document.querySelector("iframe.report-frame:not([data-pending])")?.getAttribute("src")))), "…no document shown in its stead", say(now));
  await shoot(t, "tabs-restored-missing");
  await t.page.evaluate(() => document.querySelector(".topbar .doc-tab:not(.active)").click());
  await frameReady(t, "two");
  t.check((await state(t)).active === key("two"), "…the first tab clicked: its document, there");

  // A load the app gave no tabs to (takeTabs null: another page's address taken by the page itself, a window of its own): one tab.
  await t.blank();
  await t.page.goto(`${t.home().split("#")[0]}#${key("three")}`, { waitUntil: "load" });
  await frameReady(t, "three");
  now = await state(t);
  t.check(say(now.keys) === say([key("three")]) && now.drawn.length === 0, "a load the app gave no tabs to: one tab, as before", say(now));
  const lone = (slug, title) => until(t, () => t.page.evaluate((slug, title) => {
    const { tabs = [] } = window.__tabsTest.saved.at(-1) ?? {};
    return tabs.length === 1 && tabs[0].slug === slug && tabs[0].title === title;
  }, slug, title), 5000);
  const given = () => t.page.evaluate(() => window.__tabsTest.saved.at(-1));
  t.check(await lone(key("three"), "three"), "…its name given to the shell, no strip drawn", say(await given()));

  // A custom page alone in the window, deleted while the app was not there: nothing but what was kept knows its title.
  t.gallery("page", "new", "board", "每周看板");
  await t.blank();
  await t.page.goto(`${t.home().split("#")[0]}#@board`, { waitUntil: "load" });
  t.check(await lone("board", "每周看板"), "a custom page alone in the window: its title given to the shell", say(await given()));
  const kept = await given();
  await t.blank();
  await fs.rm(path.join(t.places.customPages, "board"), { recursive: true });
  await t.page.goto(t.home(), { waitUntil: "load" });
  await t.page.evaluate((tabs) => sessionStorage.setItem("test:take-tabs", JSON.stringify(tabs)), kept);
  await t.blank();
  await t.page.goto(`${t.home().split("#")[0]}#@board`, { waitUntil: "load" });
  await t.page.waitForSelector(".topbar .doc-tab.missing", { timeout: 20000 });
  const grey = await t.page.evaluate(() => document.querySelector(".topbar .doc-tab.missing .doc-tab-name").textContent);
  t.check(grey === "每周看板", "…deleted, the app started again: its grey tab has its title", grey);
  await t.page.evaluate(() => document.querySelector(".topbar .doc-tab.missing").click());
  t.check(await until(t, async () => ((await state(t)).missingPage ?? "").includes("找不到「每周看板」")), "…and so has the page that says it is gone", say((await state(t)).missingPage));
}
