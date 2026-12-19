// Each tab's own way back and forth (src/workbench/app/state/tabHistory.ts, state/navigation.ts historyByTab, desktopNav.ts;
// docs/workbench.md "Each tab's way back"), in the desktop app's window: a browser is told it is one as the app's
// preload tells it (`window.galleryDesktop`, with an onCommand of the test's that keeps the page's handlers, as doc-tabs-keys.mjs
// does), the menu's 返回 and 前进 its handlers called (the window has no back or forward button since the user's 2026-12-16).
// - docTabsHistory: no back or forward button in the window; three steps in tab A, a second tab B and a step in it; the way back
//   (the menu's 返回) in B stays in B (off at B's first step, never
//   into A's), forth again; the menu's go-back and go-forward heard only where the tab can go; the mouse's back and forward buttons
//   (CDP's "back", "forward") over the workbench and over the document's frame step in the tab, the window's own history not moved
//   (Chromium's step kept from happening); back on A, its own steps; a step of the window's history Chromium takes itself (the
//   test's goBack, as over a frame the workbench cannot hear) is one of the active tab's; a step to a page open in another tab goes
//   to that tab, the steps of the tab left as they were; a tab closed, its steps gone; an address given by the app (a hash set) a
//   new step of the active tab; a reload, the window's entries before it the tab's way back.
// - blockLinkBackTabs, pageLinkBackTabs (scenarios.mjs): blockLinkBack and pageLinkBack as they are, in such a window: the steps
//   within a page and across pages by the test's goBack and goForward, each translated into the tab's own.
// GALLERY_TEST_SHOTS=<folder>: pictures of the window at 1280×800, 2x (tab B at its first step, back off; A with somewhere to go back to), light and dark.
import fs from "node:fs/promises";
import path from "node:path";
import { clickDocRow, folderDocRow } from "./studio-places.mjs";

const WINDOWS_BUTTONS = 137; // Windows: the three buttons' room at the right (doc-tabs-bar.mjs)

// The page told it is the desktop app's window on Windows, with an onCommand that keeps its handlers (window.__desktopTest), before
// its first script runs (doc-tabs-keys.mjs).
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

/**
 * The page told it is the desktop app's window and nothing more (`window.galleryDesktop` an empty object: no title bar of its own,
 * no menu), before its first script runs: the way back and forth by tab, the page drawn as in a browser. For blockLinkBackTabs and
 * pageLinkBackTabs.
 */
export async function desktopWindow(t) {
  await t.page.evaluateOnNewDocument(() => { window.galleryDesktop = {}; });
}

/** After such a scenario: the window's way back and forth was by tab (historyByTab), the active tab holding more than one step. */
export async function steppedByTab(t) {
  const seen = await t.page.evaluate(async () => {
    const { historyByTab } = await import("/src/workbench/app/state/navigation.ts");
    const { tabHistory } = await import("/src/workbench/app/state/tabHistory.ts");
    const { tabsStore } = await import("/src/workbench/app/state/tabs.ts");
    return { byTab: historyByTab(), steps: tabHistory.list(tabsStore.get().active)?.list.length ?? 0 };
  });
  t.check(seen.byTab && seen.steps > 1, "the way back and forth was the tab's own", JSON.stringify(seen));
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

export async function docTabsHistory(t, { openHome, frameReady }) {
  await fakeDesktop(t);
  await t.page.setViewport({ width: 1280, height: 800, deviceScaleFactor: process.env.GALLERY_TEST_SHOTS ? 2 : 1 });
  await mood(t, "light");
  await openHome(t);
  for (const [slug, title] of [["one", "第一份"], ["two", "第二份"], ["three", "第三份"], ["four", "第四份"]]) t.newReport(slug, title);
  const key = (slug) => `~${t.project}/${t.fileId(slug)}`;
  const names = new Map();
  const nameOf = (entry) => names.get(entry) ?? entry;

  // What the window shows and can do: the tabs (by the documents' slugs), the active one, the document shown, whether the active tab
  // can go back and forth (tabCan: what the menu's 返回 and 前进 follow), any back or forward button in the window (none since the
  // user's 2026-12-16), the window's history (where it stands, how long), the menu's commands heard.
  const now = () => t.page.evaluate(async () => {
    const { tabsStore } = await import("/src/workbench/app/state/tabs.ts");
    const { navStore, tabCan } = await import("/src/workbench/app/state/navigation.ts");
    const { tabs, active } = tabsStore.get();
    const can = tabCan();
    return {
      tabs: tabs.map((tab) => tab.target.slug),
      ids: tabs.map((tab) => tab.id),
      active: tabs.find((tab) => tab.id === active)?.target.slug ?? null,
      activeId: active,
      current: navStore.get().current?.slug ?? null,
      back: can.back,
      forward: can.forward,
      buttons: document.querySelectorAll(".tb-nav, .tb-nav-back, .tb-nav-forward, #root button[aria-label='返回'], #root button[aria-label='前进']").length,
      index: navigation.currentEntry.index,
      length: history.length,
      heard: window.__desktopTest.listening(),
    };
  });
  const steps = (id) => t.page.evaluate(async (id) => (await import("/src/workbench/app/state/tabHistory.ts")).tabHistory.list(id), id);
  const shown = (slug) => until(t, async () => (await now()).current === key(slug), 10000);
  const fire = (name) => t.page.evaluate((name) => window.__desktopTest.fire(name), name);
  // The menu's 返回 or 前进 (Alt+← or Alt+→): its handlers called, where the page listens for it (else nothing, as a grey item)
  const press = async (name) => {
    await fire(name === "back" ? "go-back" : "go-forward");
    await t.sleep(200);
  };
  // The mouse's back (or forward) button pressed and let go at (x, y), as a person presses it (CDP's button names).
  const side = async (button, x, y) => {
    await t.page.mouse.move(x, y);
    await t.page.mouse.down({ button });
    await t.page.mouse.up({ button });
    await t.sleep(300);
  };
  const say = (state) => JSON.stringify({ ...state, tabs: state.tabs.map(nameOf), active: nameOf(state.active), current: nameOf(state.current) });

  for (const slug of ["sample", "one", "two", "three", "four"]) {
    await folderDocRow(t, slug);
    names.set(key(slug), slug);
  }

  // Tab A: three steps (sample, one, two).
  await clickDocRow(t, "sample");
  await frameReady(t, "sample");
  let state = await now();
  t.check(state.buttons === 0, "no back or forward button in the window (the menu, its keys and the mouse's buttons go back and forth)", String(state.buttons));
  t.check(state.back === false && state.forward === false, "the first document: back and forward off", say(state));
  t.check(!state.heard.includes("go-back") && !state.heard.includes("go-forward"), "and the menu's 返回, 前进 not heard", JSON.stringify(state.heard));
  await clickDocRow(t, "one");
  await frameReady(t, "one");
  await clickDocRow(t, "two");
  await frameReady(t, "two");
  state = await now();
  const tabA = state.activeId;
  t.check(state.tabs.length === 1 && state.back === true && state.forward === false, "three steps in one tab: back on", say(state));
  t.check(state.heard.includes("go-back") && !state.heard.includes("go-forward"), "the menu's 返回 heard, 前进 not", JSON.stringify(state.heard));
  const tape = state.length;

  // Tab B, by Ctrl+click: its own first step, nowhere to go back to.
  const rowThree = await folderDocRow(t, "three");
  const at = await t.page.evaluate((row) => { const rect = (document.querySelector(`${row} .row-title`) ?? document.querySelector(row)).getBoundingClientRect(); return { x: rect.left + 12, y: rect.top + rect.height / 2 }; }, rowThree);
  await t.page.keyboard.down("Control");
  await t.page.mouse.click(at.x, at.y);
  await t.page.keyboard.up("Control");
  await frameReady(t, "three");
  state = await now();
  const tabB = state.activeId;
  t.check(state.tabs.length === 2 && state.active === key("three") && tabB !== tabA, "Ctrl+click: a second tab, active", say(state));
  t.check(state.back === false && state.forward === false, "its first step: back off, not into the first tab's", say(state));
  t.check(state.length === tape, "a tab opened adds no entry to the window's history (replaced)", `${tape} → ${state.length}`);
  t.check(await until(t, async () => !(await now()).heard.includes("go-back")), "the menu's 返回 not heard", JSON.stringify((await now()).heard));
  await t.page.mouse.move(700, 400);
  await shoot(t, "history-tab-b-first-light");
  await mood(t, "dark");
  await shoot(t, "history-tab-b-first-dark");
  await mood(t, "light");

  // A step in B, and back: only in B.
  await clickDocRow(t, "four");
  await frameReady(t, "four");
  state = await now();
  t.check(state.active === key("four") && state.back === true && state.length === tape + 1, "a step in B: back on, an entry added", say(state));
  await press("back");
  t.check(await shown("three"), "back: B's first step", say(await now()));
  state = await now();
  t.check(state.back === false && state.forward === true && state.activeId === tabB && state.tabs.length === 2, "B at its first step: back off, forward on, still B", say(state));
  t.check((await now()).index === state.index, "the window's history not moved by the menu's 返回");
  await press("back");
  state = await now();
  t.check(state.current === key("three") && state.activeId === tabB, "back off: nothing happens, never into A", say(state));
  t.check(await fire("go-forward"), "the menu's 前进 heard");
  t.check(await shown("four"), "and gone forward in B", say(await now()));
  state = await now();
  t.check(state.forward === false && !state.heard.includes("go-forward") && state.heard.includes("go-back"), "at B's last step: 前进 not heard, 返回 heard", say(state));

  // The mouse's back button over the sidebar (the workbench), then forward over the document's frame.
  const index = (await now()).index;
  await side("back", 130, 600);
  t.check(await shown("three"), "the mouse's back button: B's step back", say(await now()));
  t.check((await now()).index === index, "the window's own history not moved (Chromium's step kept from happening)", `${index} → ${(await now()).index}`);
  await side("forward", 700, 400);
  t.check(await shown("four"), "the mouse's forward button over the document's frame: B's step forward", say(await now()));
  t.check((await now()).index === index, "the window's history still where it was");
  await side("back", 700, 400);
  t.check(await shown("three"), "back over the frame too", say(await now()));
  await side("back", 700, 400);
  state = await now();
  t.check(state.current === key("three") && state.activeId === tabB && state.index === index, "at B's first step the mouse's back button does nothing either", say(state));
  await side("forward", 700, 400);
  await shown("four");

  // Back on A: its own steps.
  await t.page.evaluate(async (id) => (await import("/src/workbench/app/state/navigation.ts")).switchTab(id), tabA);
  await frameReady(t, "two");
  state = await now();
  t.check(state.activeId === tabA && state.current === key("two") && state.back === true && state.forward === false, "A again: its last step, back on, forward off", say(state));
  t.check(state.length === tape + 1, "switching tabs adds no entry to the window's history", `${tape + 1} → ${state.length}`);
  await t.page.mouse.move(700, 400);
  await shoot(t, "history-tab-a-light");
  await mood(t, "dark");
  await shoot(t, "history-tab-a-dark");
  await mood(t, "light");

  // A step Chromium takes in the window's history itself (as over a frame the workbench cannot hear): one of A's.
  await t.page.goBack().catch(() => {});
  t.check(await shown("one"), "the window's own way back: A's step back", say(await now()));
  state = await now();
  t.check(state.activeId === tabA && state.tabs.length === 2 && state.back === true && state.forward === true, "still A, both on", say(state));
  await press("back");
  t.check(await shown("sample"), "back again: A's first step", say(await now()));
  t.check((await now()).back === false, "A at its first step: back off");
  await press("forward");
  t.check(await shown("one"), "forward: one");
  await press("forward");
  t.check(await shown("two"), "forward: two, A's last");
  const stepsA = await steps(tabA);
  const stepsB = await steps(tabB);
  t.check(stepsA?.list.length === 3 && stepsA.at === 2 && stepsB?.list.length === 2 && stepsB.at === 1, "each tab its own steps", JSON.stringify({ a: stepsA?.list.map((entry) => entry.url), b: stepsB?.list.map((entry) => entry.url) }));

  // A step to a page open in another tab: that tab, the steps of the tab left as they were. B goes to one (in A's steps, shown in
  // none), then A's way back to one goes to B.
  await t.page.evaluate(async (id) => (await import("/src/workbench/app/state/navigation.ts")).switchTab(id), tabB);
  await frameReady(t, "four");
  await clickDocRow(t, "one");
  await frameReady(t, "one");
  await t.page.evaluate(async (id) => (await import("/src/workbench/app/state/navigation.ts")).switchTab(id), tabA);
  await frameReady(t, "two");
  await press("back");
  t.check(await until(t, async () => (await now()).activeId === tabB), "A's way back to one, open in B: B made active", say(await now()));
  state = await now();
  t.check(state.current === key("one") && state.tabs.length === 2, "one shown in B, not opened twice", say(state));
  const keptA = await steps(tabA);
  t.check(keptA?.at === 2, "A's steps not moved", JSON.stringify(keptA));

  // B closed: its steps gone; A's kept.
  await t.page.evaluate(async (id) => (await import("/src/workbench/app/state/navigation.ts")).closeTab(id), tabB);
  await frameReady(t, "two");
  state = await now();
  t.check(state.tabs.length === 1 && state.activeId === tabA && (await steps(tabB)) === null, "B closed: its steps gone", say(state));
  t.check((await steps(tabA))?.list.length === 3 && state.back === true, "A's kept", JSON.stringify(await steps(tabA)));

  // An address given by the app (a file opened from the system: the window's # changed): a new step of the active tab.
  // (its file id is an address of it, as the app's links are)
  await t.page.evaluate((link) => { location.hash = link; }, key("three"));
  await frameReady(t, "three");
  state = await now();
  t.check(state.current === key("three") && state.activeId === tabA && state.tabs.length === 1, "an address given: opened in the tab", say(state));
  t.check((await steps(tabA))?.list.length === 4 && state.back === true && state.forward === false, "a new step of it", JSON.stringify((await steps(tabA))?.list.map((entry) => entry.url)));
  await press("back");
  t.check(await shown("two"), "back: where the tab was before", say(await now()));
  await press("forward");
  t.check(await shown("three"), "forward: the address given");

  // A reload: the window's entries before it are the tab's way back.
  await t.page.reload();
  await frameReady(t, "three");
  state = await now();
  t.check(state.current === key("three") && state.back === true, "reloaded: back on (the window's entries before it)", say(state));
  await press("back");
  t.check(await until(t, async () => (await now()).current !== key("three")), "and back goes to one of them", say(await now()));
}
