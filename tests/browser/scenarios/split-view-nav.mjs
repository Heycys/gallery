// The split view's moves and its tabs (SV4 of the split view's plan: src/workbench/app/state/splitNav.ts focusPane, openToSide,
// swapSides, setRatio, closeSide, unsplit; navigation.ts goTo's pane, switchTab, restoreTabs; tabGuard.ts closeGuarded; desktop.ts's
// Ctrl/⌘+W; docs/workbench.md "Split view"). A browser told it is the desktop app's window (split-view.mjs), with an onCommand, an
// onPrepareClose, a confirmClose, a saveTabs and a takeTabs the scenario drives; a folder of Markdown documents; the moves called through
// the workbench's own module (no entry to them yet, those are SV5's). Each page counts the prepare-close it is asked (a page asked
// has been left), the window too (a page gone cannot say).
// - splitOpenSide: 乙 to the right of 甲: two pages, 乙 the focus, 甲's page never asked to leave, each pane its own top bar, a strip of its one
//   tab with its × (0.5.2; the user's 2026-12-18 item 88 had them plain); while split, a third document opened to
//   the side goes into the pane without the focus (its page left once), a document already shown in the other pane only moves the focus.
// - splitFocusNoLeave: words typed in each pane by turns (a press in the page, 聚焦右侧: each pane's one tab has a strip of its own since 0.5.2):
//   no page loaded again, none asked to leave, both files written, no step of history; the keyboard goes with the focus (typed after
//   it: into the other's page at its caret); folded (one strip of every tab again), the click on the hidden pane's tab shows it.
// - splitSwapNoReload: the sides swapped: b on the left, the ratio 1 − r, no page loaded again, none asked.
// - splitCloseSide: the side with the focus closed with words just typed: asked once, its words in its file, its tab still in the strip,
//   what is open the other document (no home page opened), the keyboard in its page; the split undone (unsplit) the same way; Ctrl/⌘+W
//   (the app's close-tab) while split: the focus pane's tab closed, one pane.
// - splitCloseOtherTab: the tab in the other pane closed (its one tab, a strip with its × since 0.5.2: closeTab as that × does), its save on its way: waited for, then closed; its words kept nowhere: asked
//   (lost), 取消 keeps the tab, the split and the words; 仍然关闭 closes it, one pane.
// - splitWindowClose: the window closing (onPrepareClose): both pages asked, the worse answer; 取消 (the window kept): both panes' words
//   still there, saved after.
// - splitRestore: the split kept with the tabs (saveTabs, sessionStorage); the app started again: both panes back, the same document on
//   each side, the same ratio, the focus where it was, a third tab not loaded; a reload the same; a split that names no tab: one pane.
// - splitSameFace: a document the other pane shows, opened from the sidebar, by its address, as the one in the focus pane: the focus
//   moved to its pane, no second page of it, the keyboard no longer in the page that lost the focus.
// - splitFollowsFile: the document in the other pane written by another program: shown in place, its row no dot and nothing said (it is
//   being looked at); out of sight (the window folded): said as of any page not shown. Then moved to another folder with words just
//   typed in it: its page asked first, the words in the moved file, its pane on the new entry, the focus where it was; then moved to the
//   bin the same way: the pane says it is gone, and 撤销 brings it back with the words. Its page loading again never takes the keyboard:
//   the letters typed meanwhile stay in 甲. Last, converted into a Gallery document (the original to the bin) with words just typed in it
//   and its save slower than leaving waits (1.5 s): its page asked to save and waited for, the words in the converted file as it is made;
//   then 乙.html beside 甲 with words just typed and as slow a save, 撤销: saved first, so nothing undone (the server: changed since),
//   the words in 乙.html.
// GALLERY_TEST_SHOTS=<folder>: pictures of the window split, light and dark.
import fs from "node:fs/promises";
import path from "node:path";
import { addByCommand } from "./folder-sidebar.mjs";
import { sourceFolder } from "./source-view.mjs";

const WINDOWS_BUTTONS = 137; // Windows: the three buttons' room at the right (doc-tabs-bar.mjs)

export async function fakeDesktop(t) {
  await t.page.evaluateOnNewDocument((buttons) => {
    if (window !== window.top) return;
    const heard = new Map();
    let take = null;
    try {
      take = sessionStorage.getItem("test:take-tabs");
      sessionStorage.removeItem("test:take-tabs");
    } catch {}
    const test = window.__splitTest = {
      saved: [], confirms: [], answer: false, close: null,
      listening: (name) => Boolean(heard.get(name)?.size),
      fire: (name) => { const handlers = [...(heard.get(name) ?? [])]; for (const handler of handlers) handler(); return handlers.length > 0; },
    };
    window.galleryDesktop = {
      titleBar: "overlay", platform: "win32", setTitleBar() {},
      confirmClose: async (which) => { test.confirms.push(which); return test.answer; },
      onCommand(command, handler) {
        const handlers = heard.get(command) ?? new Set();
        heard.set(command, handlers);
        handlers.add(handler);
        return () => { handlers.delete(handler); };
      },
      onPrepareClose(handler) { test.close = handler; return () => { test.close = null; }; },
      saveTabs(tabs) { test.saved.push(JSON.parse(JSON.stringify(tabs))); return true; },
      takeTabs() { return Promise.resolve(take ? JSON.parse(take) : null); },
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

export async function shots(t, name) {
  const folder = process.env.GALLERY_TEST_SHOTS;
  if (!folder) return;
  await fs.mkdir(folder, { recursive: true });
  for (const scheme of ["light", "dark"]) {
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }, { name: "prefers-reduced-motion", value: "reduce" }]);
    await t.sleep(500);
    await t.page.screenshot({ path: path.join(folder, `${name}-${scheme}.png`), captureBeyondViewport: false });
  }
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
}

const SPLIT = "/src/workbench/app/state/splitNav.ts";
// One of the split's moves (splitNav.ts) called as the workbench's own module.
export const move = (t, name, ...args) => t.page.evaluate(async (module, name, args) => (await import(module))[name](...args), SPLIT, name, args);
export const openToSide = (t, slug) => move(t, "openToSide", { kind: "document", slug });
const openReport = (t, slug) => t.page.evaluate(async (slug) => (await import("/src/workbench/app/state/navigation.ts")).openReport(slug), slug);
export const state = (t) => t.page.evaluate(async () => {
  const { splitStore } = await import("/src/workbench/app/state/split.ts");
  const { navStore } = await import("/src/workbench/app/state/navigation.ts");
  const { tabsStore } = await import("/src/workbench/app/state/tabs.ts");
  const { sessionStore } = await import("/src/workbench/app/session/panes.ts");
  const split = splitStore.get();
  const tabs = tabsStore.get();
  return {
    focus: split.focus, other: split.other ? { pane: split.other.pane, slug: split.other.target.slug } : null, left: split.left, ratio: split.ratio, folded: split.folded,
    current: navStore.get().current?.slug ?? null, active: tabs.tabs.find((tab) => tab.id === tabs.active)?.target.slug ?? null, tabs: tabs.tabs.map((tab) => tab.target.slug),
    session: sessionStore.get().slug, drawn: [...document.querySelectorAll(".topbar .doc-tab")].filter((node) => node.getClientRects().length > 0).map((node) => node.dataset.key), hash: decodeURIComponent(location.hash),
    // Each pane's top bar shown (the user's 2026-12-18 item 88): its pane, its tabs, plain (its crumbs: a pane of a split is never plain since 0.5.2,
    // only a window of one pane with one tab is) or not, and whether the active tab's × is there to press (visible, with room)
    bars: [...document.querySelectorAll(".report-pane > header.topbar")].filter((node) => node.getClientRects().length > 0)
      .map((node) => ({
        pane: node.closest(".report-pane").dataset.pane, tabs: [...node.querySelectorAll(".doc-tab")].map((tab) => tab.dataset.key), plain: !node.classList.contains("tb-tabbed"),
        close: [...node.querySelectorAll(".doc-tab.active .doc-tab-close")].some((button) => button.getClientRects().length > 0 && getComputedStyle(button).visibility === "visible"),
      })),
  };
});
export const panes = (t) => t.page.evaluate(() => [...document.querySelectorAll(".report-panes > .report-pane")].map((node) => {
  const box = node.getBoundingClientRect();
  const shown = node.querySelector(":scope > .report-view > iframe.report-frame:not([data-pending])");
  return { pane: node.dataset.pane, left: Math.round(box.left), width: Math.round(box.width), visibility: getComputedStyle(node).visibility, page: /\/generated\/([^/?#]+)\.html/.exec(shown?.getAttribute("src") ?? "")?.[1] ?? null, pending: node.querySelectorAll("iframe.report-frame[data-pending]").length };
}));
// Item 88: with just one tab in a pane the normal bar takes the strip's place. Both tabs
// remain available on the visible strip of a narrow window, including the hidden pane's menu.
export async function foldBars(t, waitFor) {
  const before = t.page.viewport();
  // Keep the 270 px sidebar docked as the content area folds below 721 px.
  await t.page.setViewport({ ...before, width: 930 });
  t.check(await waitFor(t, async () => {
    const now = await state(t);
    return now.folded && now.bars.length === 1 && now.drawn.length === now.tabs.length;
  }, 4000), "folded: a single strip of all tabs", say(await state(t)));
  return async () => {
    await t.page.setViewport(before);
    t.check(await waitFor(t, async () => {
      const now = await state(t);
      return !now.folded && now.bars.length === (now.other ? 2 : 1);
    }, 4000), "the window wide again", say(await state(t)));
  };
}
export const bySide = async (t) => (await panes(t)).sort((x, y) => x.left - y.left);
export async function paneFrame(t, waitFor, pane, id, timeout = 15000) {
  let found = null;
  await waitFor(t, async () => {
    const handle = await t.page.$(`.report-view[data-pane="${pane}"] > iframe.report-frame:not([data-pending])`);
    const src = handle ? await handle.evaluate((node) => node.getAttribute("src") ?? "") : "";
    if (!src.includes(`/generated/${id}.html`)) return false;
    const frame = await handle.contentFrame();
    const ready = frame ? await frame.evaluate(() => document.documentElement.hasAttribute("data-doc-ready") && Boolean(document.querySelector("html[data-ge-save]"))).catch(() => false) : false;
    if (ready) found = frame;
    return ready;
  }, timeout);
  if (found) {
    await found.evaluate((id) => {
      if (window.__asked !== undefined) return;
      window.__asked = 0;
      const asks = (window.top.__asks ??= {});
      const saves = (window.top.__saves ??= {});
      window.addEventListener("message", (event) => {
        if (event.data?.type !== "command") return;
        if (event.data.name === "save") saves[id] = (saves[id] ?? 0) + 1;
        if (event.data.name !== "prepare-close") return;
        window.__asked += 1;
        asks[id] = (asks[id] ?? 0) + 1;
      }, true);
    }, id);
  }
  return found;
}
// null once the frame is gone (puppeteer throws at once for a detached one)
const ofFrame = async (frame, read) => { try { return await frame.evaluate(read); } catch { return null; } };
export const askedOf = (frame) => ofFrame(frame, () => window.__asked);
export const origin = (frame) => ofFrame(frame, () => performance.timeOrigin);
// How many times the pages of document `id` were asked to leave, the pages gone too.
const asksOf = (t, id) => t.page.evaluate((id) => window.__asks?.[id] ?? 0, id);
// How many times the pages of document `id` were asked to save (Ctrl+S's `save`).
const savesOf = (t, id) => t.page.evaluate((id) => window.__saves?.[id] ?? 0, id);
// The pane whose page has the keyboard, or what else has it.
export const keysIn = (t) => t.page.evaluate(() => document.activeElement?.closest(".report-pane")?.dataset.pane ?? document.activeElement?.localName ?? null);
// A real press at the end of the paragraph of the page in pane `pane` holding `words`, the caret at its end.
export async function pressAtEnd(t, pane, words) {
  const at = await t.page.evaluate((pane, words) => {
    const frame = document.querySelector(`.report-view[data-pane="${pane}"] > iframe.report-frame:not([data-pending])`);
    const node = [...(frame?.contentDocument?.querySelectorAll("main p") ?? [])].find((each) => each.textContent.includes(words));
    if (!frame || !node) return null;
    const outer = frame.getBoundingClientRect();
    const range = frame.contentDocument.createRange();
    range.selectNodeContents(node);
    const last = [...range.getClientRects()].at(-1);
    return last ? { x: outer.left + last.right - 2, y: outer.top + last.top + last.height / 2 } : null;
  }, pane, words);
  if (!at) return false;
  await t.page.mouse.click(at.x, at.y);
  await t.sleep(150);
  await t.page.keyboard.press("End");
  return true;
}
// The tab of document `slug` in the strip: pressed, or its × pressed.
export async function clickTab(t, slug, close = false) {
  const at = await t.page.evaluate((slug, close) => {
    // (the one drawn: each pane has its own top bar since the user's 2026-12-18 item 88, a folded pane's not drawn)
    const tab = [...document.querySelectorAll(".topbar .doc-tab")].find((node) => node.dataset.key === slug && node.getClientRects().length > 0);
    const node = close ? tab?.querySelector(".doc-tab-close") : tab;
    const box = node?.getBoundingClientRect();
    return box?.width ? { x: box.left + (close ? box.width / 2 : Math.min(24, box.width / 3)), y: box.top + box.height / 2 } : null;
  }, slug, close);
  if (!at) return false;
  await t.page.mouse.move(at.x, at.y);
  await t.sleep(80);
  await t.page.mouse.click(at.x, at.y);
  return true;
}
// The frame's commits failing as if the server could not be reached, and its localStorage refusing every write (words kept nowhere);
// its commits' answers held back until let go.
const keptNowhere = (frame, on) => frame.evaluate((on) => {
  window.__realFetch ??= window.fetch;
  window.__realSetItem ??= Storage.prototype.setItem;
  window.fetch = on ? (url, init) => (String(url).includes("/__gallery/edit/commit") ? Promise.reject(new TypeError("Failed to fetch")) : window.__realFetch(url, init)) : window.__realFetch;
  Storage.prototype.setItem = on ? function setItem() { throw new DOMException("The quota has been exceeded.", "QuotaExceededError"); } : window.__realSetItem;
}, on);
const holdIn = (frame, on) => frame.evaluate((on) => {
  window.__realFetch ??= window.fetch;
  window.__heldAnswers ??= [];
  window.fetch = !on ? window.__realFetch : async (url, init) => {
    const response = await window.__realFetch(url, init);
    if (String(url).includes("/__gallery/edit/commit")) await new Promise((resolve) => window.__heldAnswers.push(resolve));
    return response;
  };
  if (!on) window.__heldAnswers.splice(0).forEach((resolve) => resolve());
}, on);
// The frame's commits sent `ms` late (0: on time again): a save slower than leaving a page waits for (1.5 s), as a large Markdown's or
// a busy server's is.
const slowIn = async (frame, ms) => frame.evaluate((ms) => {
  window.__realFetch ??= window.fetch;
  window.fetch = !ms ? window.__realFetch : async (url, init) => {
    if (String(url).includes("/__gallery/edit/commit")) await new Promise((resolve) => setTimeout(resolve, ms));
    return window.__realFetch(url, init);
  };
}, ms);
// The workbench's answers to 转换为 (the route's `convert`) kept as they come, the last in `window.__converted` (its `undo`, its `doc`).
const watchConverts = (t) => t.page.evaluate(() => {
  window.__realTopFetch ??= window.fetch;
  window.fetch = async (url, init) => {
    const response = await window.__realTopFetch(url, init);
    if (/\/__gallery\/folder\/convert$/.test(String(url))) window.__converted = await response.clone().json().catch(() => null);
    return response;
  };
});
const onDisk = (file) => fs.stat(file).then(() => true, () => false);
export const say = (value) => JSON.stringify(value);

// The folder `name` of `files` in the sidebar, the window 1400 wide, the first file shown in pane a; what each file's page and row are.
export async function opened(t, { openHome, waitFor, workbenchPost }, name, files) {
  await fakeDesktop(t);
  await t.page.setViewport({ width: 1400, height: 820 });
  const made = await sourceFolder(t, { openHome, workbenchPost }, name, files);
  const names = Object.keys(files);
  const ids = {};
  const entries = {};
  for (const file of names) {
    await t.page.waitForSelector(`.section[data-folder="${made.folder.id}"] .row.folder-doc[data-path="${file}"]`, { timeout: 10000 });
    ids[file] = await made.idOf(file);
    entries[file] = await t.page.evaluate((selector) => document.querySelector(selector)?.dataset.id ?? null, `.section[data-folder="${made.folder.id}"] .row.folder-doc[data-path="${file}"]`);
  }
  await made.click(names[0]);
  if (!(await paneFrame(t, waitFor, "a", ids[names[0]]))) { t.check(false, `${names[0]} shown in pane a`); return null; }
  await t.sleep(1200); // the page may load itself again as it opens
  const a = await paneFrame(t, waitFor, "a", ids[names[0]]);
  return { made, ids, entries, a, file: (name) => path.join(made.root, name), read: (name) => fs.readFile(path.join(made.root, name), "utf8") };
}
export const doc = (title, ...paragraphs) => `# ${title}\n\n${paragraphs.map((words) => `${words}\n`).join("\n")}`;

export async function splitOpenSide(t, helpers) {
  const { waitFor } = helpers;
  const f = await opened(t, helpers, "side", { "甲.md": doc("甲", "甲的第一段。"), "乙.md": doc("乙", "乙的第一段。"), "丙.md": doc("丙", "丙的第一段。") });
  if (!f) return;
  const originA = await origin(f.a);
  t.check(await openToSide(t, f.entries["乙.md"]), "乙 opened to the side");
  const b = await paneFrame(t, waitFor, "b", f.ids["乙.md"]);
  if (!b) return void t.check(false, "乙 shown in b");
  let now = await state(t);
  t.check((await t.page.$$(".report-panes iframe.report-frame:not([data-pending])")).length === 2, "two pages shown");
  t.check(now.focus === "b" && now.current === f.entries["乙.md"] && now.active === now.current && now.session === now.current && now.other?.slug === f.entries["甲.md"], "乙 the focus pane, what is open; 甲 in the other", say(now));
  // Each pane its own top bar, one tab each: both bars a strip of that one tab, with its × (0.5.2; item 88 of 2026-12-18 had them plain).
  t.check(now.drawn.length === 2 && now.bars.length === 2 && now.bars.every((bar) => !bar.plain && bar.tabs.length === 1 && bar.close), "two bars, each a strip of its one tab with its ×", say(now.bars));
  t.check((await askedOf(f.a)) === 0 && (await origin(f.a)) === originA, "甲's page never asked to leave, nor loaded again", say(await askedOf(f.a)));
  await shots(t, "split-opened-beside");

  // A third to the side while split: into the pane without the focus (a), whose page leaves once; 乙's stays; the focus on a.
  const originB = await origin(b);
  t.check(await openToSide(t, f.entries["丙.md"]), "丙 opened to the side");
  const c = await paneFrame(t, waitFor, "a", f.ids["丙.md"]);
  t.check(Boolean(c), "丙 shown in pane a (the one without the focus)");
  now = await state(t);
  t.check(now.focus === "a" && now.current === f.entries["丙.md"] && now.other?.slug === f.entries["乙.md"] && now.tabs.length === 3, "丙 the focus; 乙 in the other pane; three tabs", say(now));
  t.check((await askedOf(b)) === 0 && (await origin(b)) === originB, "乙's page not asked, not loaded again");
  t.check(!(await origin(f.a)), "甲's page gone (left, then replaced)");

  // One the other pane shows already, opened to the side: only the focus moves.
  t.check(await openToSide(t, f.entries["乙.md"]), "乙 opened to the side again");
  now = await state(t);
  t.check(now.focus === "b" && now.current === f.entries["乙.md"] && now.other?.slug === f.entries["丙.md"] && (await origin(b)) === originB && (await askedOf(c)) === 0, "the focus to its pane, no page loaded again, none asked", say(now));
  t.check((await openToSide(t, f.entries["乙.md"])) === true && (await state(t)).focus === "b", "the one in the focus pane itself: nothing moves");
  t.check((await move(t, "openToSide", { kind: "document", slug: `~fp-${"q".repeat(26)}/${"q".repeat(26)}` })) === false && (await state(t)).other?.slug === f.entries["丙.md"], "a document not there: nothing opened, the split as it was");
}

export async function splitFocusNoLeave(t, helpers) {
  const { waitFor } = helpers;
  const f = await opened(t, helpers, "focus", { "甲.md": doc("甲", "甲的第一段。"), "乙.md": doc("乙", "乙的第一段。") });
  if (!f) return;
  const originA = await origin(f.a);
  t.check(await openToSide(t, f.entries["乙.md"]), "乙 to the side");
  const b = await paneFrame(t, waitFor, "b", f.ids["乙.md"]);
  if (!b) return void t.check(false, "乙 shown in b");
  const originB = await origin(b);
  const steps = await t.page.evaluate(() => history.length);
  const typed = async (pane, words, letters) => {
    t.check(await pressAtEnd(t, pane, words), `a press in ${pane}`);
    t.check(await waitFor(t, async () => (await state(t)).focus === pane, 3000), `the focus on ${pane}`);
    await t.page.keyboard.type(letters);
  };
  await typed("a", "甲的第一段", "一");
  await typed("b", "乙的第一段", "二");
  await typed("a", "甲的第一段", "三");
  t.check(await waitFor(t, async () => (await f.read("甲.md")).includes("甲的第一段。一三") && (await f.read("乙.md")).includes("乙的第一段。二"), 2500), "each pane's words in its own file within 2 s", say([await f.read("甲.md"), await f.read("乙.md")]));
  // The focus moved to the other pane by the workbench (as 聚焦右侧, Ctrl+2: each pane's one tab has a strip of its own since 0.5.2): the focus there, the same.
  t.check(await t.page.evaluate(async () => (await import("/src/workbench/app/state/splitNav.ts")).focusSide("right")), "聚焦右侧");
  t.check(await waitFor(t, async () => (await state(t)).focus === "b", 3000), "the focus on b", say(await state(t)));
  const now = await state(t);
  t.check(now.current === f.entries["乙.md"] && now.hash.includes("乙"), "the address 乙's now", say(now));
  t.check((await origin(f.a)) === originA && (await origin(b)) === originB && (await panes(t)).every((pane) => !pane.pending), "neither page loaded again");
  t.check((await askedOf(f.a)) === 0 && (await askedOf(b)) === 0, "neither asked to leave", say([await askedOf(f.a), await askedOf(b)]));
  t.check((await t.page.evaluate(() => history.length)) === steps, "no step of the window's history");
  // The keyboard went with the focus: the next letter in 乙, at its caret.
  t.check((await keysIn(t)) === "b", "the keyboard in 乙's page", say(await keysIn(t)));
  await t.page.keyboard.type("四");
  t.check(await waitFor(t, async () => (await f.read("乙.md")).includes("乙的第一段。二四"), 3000) && !(await f.read("甲.md")).includes("四"), "a letter typed after the click: in 乙", say([await f.read("甲.md"), await f.read("乙.md")]));

  // Folded (the window narrow): the click on the hidden pane's tab shows it, the page the same one.
  await t.page.setViewport({ width: 700, height: 820 });
  t.check(await waitFor(t, async () => (await state(t)).folded, 3000), "folded");
  await t.sleep(400); // the strip laid out again at the new width
  t.check(await clickTab(t, f.entries["甲.md"]), "甲's tab clicked while folded");
  t.check(await waitFor(t, async () => { const shown = (await panes(t)).find((pane) => pane.visibility === "visible"); return shown?.pane === "a" && shown.page === f.ids["甲.md"]; }, 3000), "甲 shown in the area", say(await panes(t)));
  t.check((await origin(f.a)) === originA && (await askedOf(f.a)) === 0 && (await askedOf(b)) === 0, "its page the same one, nobody asked");
  await t.page.setViewport({ width: 1400, height: 820 });
}

export async function splitSwapNoReload(t, helpers) {
  const { waitFor } = helpers;
  const f = await opened(t, helpers, "swap", { "甲.md": doc("甲", "甲的第一段。"), "乙.md": doc("乙", "乙的第一段。") });
  if (!f) return;
  const originA = await origin(f.a);
  t.check(await openToSide(t, f.entries["乙.md"]), "乙 to the side");
  const b = await paneFrame(t, waitFor, "b", f.ids["乙.md"]);
  if (!b) return void t.check(false, "乙 shown in b");
  const originB = await origin(b);
  await move(t, "setRatio", 0.6);
  const before = await bySide(t);
  t.check(await move(t, "swapSides"), "the sides swapped");
  await t.sleep(150);
  const now = await state(t);
  const after = await bySide(t);
  t.check(now.left === "b" && Math.abs(now.ratio - 0.4) < 1e-9 && now.focus === "b", "乙 on the left, the ratio 1 − r, the focus as it was", say(now));
  t.check(after[0].pane === "b" && after[1].pane === "a" && after[0].width === before[1].width && after[1].width === before[0].width, "each as wide as it was", say([before, after]));
  t.check((await origin(f.a)) === originA && (await origin(b)) === originB && (await askedOf(f.a)) === 0 && (await askedOf(b)) === 0, "neither page loaded again or asked");
  await shots(t, "split-swapped");
  t.check((await move(t, "unsplit")) && !(await move(t, "swapSides")), "one pane again: nothing to swap");
}

export async function splitCloseSide(t, helpers) {
  const { waitFor } = helpers;
  const f = await opened(t, helpers, "close", { "甲.md": doc("甲", "甲的第一段。"), "乙.md": doc("乙", "乙的第一段。") });
  if (!f) return;
  const originA = await origin(f.a);
  t.check(await openToSide(t, f.entries["乙.md"]), "乙 to the side");
  let b = await paneFrame(t, waitFor, "b", f.ids["乙.md"]);
  if (!b) return void t.check(false, "乙 shown in b");
  t.check(await t.page.evaluate(() => window.__splitTest.listening("close-tab")), "Ctrl/⌘+W heard while split");

  // One side closed (关闭左侧), the side with the focus, words just typed: asked once, its words in its file, its tab still there, 甲 alone.
  t.check(await pressAtEnd(t, "b", "乙的第一段"), "a press in b");
  await t.page.keyboard.type("关前的字");
  t.check((await asksOf(t, f.ids["乙.md"])) === 0, "(not asked before)");
  t.check((await move(t, "closeSide", "b")) === true, "the side closed");
  t.check((await asksOf(t, f.ids["乙.md"])) === 1, "its page asked once", say(await asksOf(t, f.ids["乙.md"])));
  t.check((await keysIn(t)) === "a", "the keyboard, in its page until then, in 甲's", say(await keysIn(t)));
  let now = await state(t);
  t.check(!now.other && now.focus === "a" && now.current === f.entries["甲.md"] && now.active === f.entries["甲.md"] && now.session === f.entries["甲.md"], "one pane, 甲 what is open, no other page opened by itself", say(now));
  t.check(say(now.drawn) === say([f.entries["甲.md"], f.entries["乙.md"]]), "乙's tab still in the strip", say(now.drawn));
  t.check(await waitFor(t, async () => (await f.read("乙.md")).includes("乙的第一段。关前的字"), 3000), "its words in its file", await f.read("乙.md"));
  t.check((await panes(t)).length === 1 && (await origin(f.a)) === originA && (await askedOf(f.a)) === 0, "甲's page not asked, not loaded again");
  await shots(t, "split-closed-side");

  // 取消分屏: the side without the focus closed the same way; asked once.
  t.check(await openToSide(t, f.entries["乙.md"]), "乙 to the side again");
  b = await paneFrame(t, waitFor, "b", f.ids["乙.md"]);
  t.check(await move(t, "focusPane", "a"), "the focus back on 甲");
  t.check(await move(t, "unsplit"), "the split undone");
  t.check((await asksOf(t, f.ids["乙.md"])) === 2, "its page asked once more", say(await asksOf(t, f.ids["乙.md"])));
  now = await state(t);
  t.check(!now.other && now.focus === "a" && now.current === f.entries["甲.md"] && now.tabs.length === 2 && (await origin(f.a)) === originA, "甲 alone, its page the same one, both tabs", say(now));
  t.check((await askedOf(f.a)) === 0, "甲's page never asked");

  // Ctrl/⌘+W while split: the focus pane's tab closed, the other pane alone.
  t.check(await openToSide(t, f.entries["乙.md"]), "乙 to the side once more");
  b = await paneFrame(t, waitFor, "b", f.ids["乙.md"]);
  await t.page.evaluate(() => window.__splitTest.fire("close-tab"));
  t.check(await waitFor(t, async () => { const s = await state(t); return !s.other && s.tabs.length === 1; }, 6000), "乙's tab closed, one pane", say(await state(t)));
  now = await state(t);
  t.check(now.current === f.entries["甲.md"] && now.focus === "a" && (await origin(f.a)) === originA && (await askedOf(f.a)) === 0, "甲 left alone, its page untouched", say(now));
  t.check(!(await t.page.evaluate(() => window.__splitTest.listening("close-tab"))), "one tab, one pane: Ctrl/⌘+W the window's again");
}

// The tab of `slug` closed by the workbench (navigation.ts closeTab, not waited for): the other pane's one tab has its × (0.5.2: a strip in
// each pane's top bar, the user's 2026-12-18 item 88 had a plain bar there); the × and Ctrl+W in that pane close it the same way.
const closeTabOf = (t, slug) => t.page.evaluate(async (slug) => {
  const { tabsStore } = await import("/src/workbench/app/state/tabs.ts");
  const id = tabsStore.get().tabs.find((tab) => tab.target.slug === slug)?.id;
  if (!id) return false;
  void (await import("/src/workbench/app/state/navigation.ts")).closeTab(id);
  return true;
}, slug);
// The tab of `slug` waiting to close (state/tabGuard.ts closingStore: what a strip draws .closing by).
const closingNow = (t, slug) => t.page.evaluate(async (slug) => {
  const { tabsStore } = await import("/src/workbench/app/state/tabs.ts");
  const { closingStore } = await import("/src/workbench/app/state/tabGuard.ts");
  const id = tabsStore.get().tabs.find((tab) => tab.target.slug === slug)?.id;
  return Boolean(id) && closingStore.get().has(id);
}, slug);

export async function splitCloseOtherTab(t, helpers) {
  const { waitFor } = helpers;
  const f = await opened(t, helpers, "other", { "甲.md": doc("甲", "甲的第一段。"), "乙.md": doc("乙", "乙的第一段。") });
  if (!f) return;
  const twoPanes = async () => {
    if (!(await openToSide(t, f.entries["乙.md"]))) return null;
    const b = await paneFrame(t, waitFor, "b", f.ids["乙.md"]);
    await move(t, "focusPane", "a");
    return b;
  };
  // Its save on its way: the tab drawn closing until the file has it, then closed, the split with it.
  let b = await twoPanes();
  t.check(Boolean(b) && (await state(t)).focus === "a", "乙 in the other pane, the focus on 甲");
  if (!b) return;
  t.check(await pressAtEnd(t, "b", "乙的第一段"), "a press in b");
  await holdIn(b, true);
  await t.page.keyboard.type("在途");
  t.check(await waitFor(t, () => b.evaluate(() => window.__heldAnswers?.length > 0), 8000), "a save on its way");
  await move(t, "focusPane", "a");
  t.check(await closeTabOf(t, f.entries["乙.md"]), "乙's tab closed, the focus on 甲");
  await t.sleep(800);
  t.check(await closingNow(t, f.entries["乙.md"]), "its tab closing meanwhile", say(await state(t)));
  await holdIn(b, false);
  t.check(await waitFor(t, async () => { const s = await state(t); return !s.other && s.tabs.length === 1; }, 8000), "once written: closed, one pane", say(await state(t)));
  t.check((await f.read("乙.md")).includes("乙的第一段。在途") && (await t.page.evaluate(() => window.__splitTest.confirms.length)) === 0, "its words in its file, nothing asked");

  // Its words kept nowhere: asked; 取消 keeps the tab, the split, the words.
  b = await twoPanes();
  t.check(await pressAtEnd(t, "b", "乙的第一段"), "a press in b");
  await keptNowhere(b, true);
  await t.page.keyboard.type("哪里都没有");
  await t.sleep(500);
  await move(t, "focusPane", "a");
  t.check(await closeTabOf(t, f.entries["乙.md"]), "乙's tab closed");
  t.check(await waitFor(t, async () => say(await t.page.evaluate(() => window.__splitTest.confirms)) === '["lost"]', 8000), "asked: lost", say(await t.page.evaluate(() => window.__splitTest.confirms)));
  await t.sleep(300);
  const now = await state(t);
  t.check(now.tabs.length === 2 && now.other?.slug === f.entries["乙.md"] && (await b.evaluate(() => document.body.textContent.includes("乙的第一段。在途哪里都没有")).catch(() => false)), "取消: the tab, the split and the words on its page kept", say(now));
  await t.page.evaluate(() => { window.__splitTest.answer = true; });
  t.check(await closeTabOf(t, f.entries["乙.md"]), "closed again");
  t.check(await waitFor(t, async () => { const s = await state(t); return !s.other && s.tabs.length === 1; }, 8000), "仍然关闭: closed, one pane", say(await state(t)));
  t.check((await state(t)).current === f.entries["甲.md"], "甲 what is open");
}

// The × of the tab shown in pane `pane` (a real press on it, in that pane's own top bar). false when there is no × to press there.
export async function pressClose(t, pane) {
  const at = await t.page.evaluate((pane) => {
    const button = document.querySelector(`.report-pane[data-pane="${pane}"] > header.topbar .doc-tab.active .doc-tab-close`);
    const box = button?.getBoundingClientRect();
    return box?.width && getComputedStyle(button).visibility === "visible" ? { x: box.left + box.width / 2, y: box.top + box.height / 2 } : null;
  }, pane);
  if (!at) return false;
  await t.page.mouse.move(at.x, at.y);
  await t.sleep(80);
  await t.page.mouse.click(at.x, at.y);
  return true;
}
// The page of pane `pane` scrolled to `y`; where it is then.
const scrolledTo = (t, pane, y) => t.page.evaluate((pane, y) => {
  const view = document.querySelector(`.report-view[data-pane="${pane}"] > iframe.report-frame:not([data-pending])`).contentWindow;
  view.scrollTo(0, y);
  return Math.round(view.scrollY);
}, pane, y);
// The words of a paragraph of the page of pane `pane` that is wholly in view (without their full stop).
const inView = (t, pane) => t.page.evaluate((pane) => {
  const frame = document.querySelector(`.report-view[data-pane="${pane}"] > iframe.report-frame:not([data-pending])`);
  const node = [...frame.contentDocument.querySelectorAll("main p")].find((each) => { const box = each.getBoundingClientRect(); return box.top > 120 && box.bottom < frame.contentWindow.innerHeight - 60; });
  return node ? node.textContent.replace(/。$/, "") : null;
}, pane);
// Scrolled to `y` and a real press at the end of a paragraph in view, then `typed` typed there; the words pressed on and where the page is scrolled.
async function typedInView(t, pane, y, typed) {
  const place = await scrolledTo(t, pane, y);
  const words = await inView(t, pane);
  const pressed = words ? await pressAtEnd(t, pane, words) : false;
  if (pressed) await t.page.keyboard.type(typed);
  return { pressed, words, place: await scrollOf(t, pane), moved: place };
}
const scrollOf = (t, pane) => t.page.evaluate((pane) => Math.round(document.querySelector(`.report-view[data-pane="${pane}"] > iframe.report-frame:not([data-pending])`).contentWindow.scrollY), pane);

// splitCloseLast (排查记录 5.3, 0.5.2: 分屏时每侧只剩一个标签也保留关闭按钮; docs/workbench.md "Split view, the top bars"): the four rows of
// the table the report gives, each pressed as a person does (the × on the tab in that pane's own top bar): 甲 left and 乙 right, the × of 乙
// closes it and the split ends, 甲 alone; again, the × of 甲, 乙 alone; 甲 left and 乙, 丙 right, 丙 closed (the split stays, 乙's × still there),
// then 乙 (the split ends); 甲, 乙 left and 丙 right, 丙 closed: 甲, 乙 in their order and the one that was shown still shown, one strip across the window.
// What stays is the same page (not loaded again, never asked to leave), where it was scrolled, with the words just typed in it; the tab closed
// is gone from the strip.
export async function splitCloseLast(t, helpers) {
  const { waitFor } = helpers;
  const filler = (who) => Array.from({ length: 24 }, (_, i) => `${who}的第 ${i + 1} 段。`);
  const f = await opened(t, helpers, "close-last", Object.fromEntries(["甲", "乙", "丙", "丁"].map((who) => [`${who}.md`, doc(who, ...filler(who))])));
  if (!f) return;
  const [甲, 乙, 丙, 丁] = ["甲.md", "乙.md", "丙.md", "丁.md"].map((name) => f.entries[name]);
  const openNew = (slug) => t.page.evaluate(async (slug) => (await import("/src/workbench/app/state/navigation.ts")).openReport(slug, { intent: "new" }), slug);
  // The slot on the left and on the right (the sides change as the splits come and go).
  const slots = async () => { const { left } = await state(t); return { left, right: left === "a" ? "b" : "a" }; };
  const bar = (now, pane) => now.bars.find((each) => each.pane === pane);

  // ---------- row 1: 甲 left, 乙 right; the × of 乙 ----------
  t.check(await openToSide(t, 乙), "乙 to the right of 甲");
  const right = await paneFrame(t, waitFor, "b", f.ids["乙.md"]);
  if (!right) return void t.check(false, "乙 shown in b");
  let now = await state(t);
  t.check(now.other?.slug === 甲 && now.bars.length === 2 && now.bars.every((each) => !each.plain && each.tabs.length === 1 && each.close), "side by side: each pane's strip has its one tab with its ×", say(now));
  await shots(t, "split-close-last");
  const typedA = await typedInView(t, "a", 400, "关乙前的字");
  t.check(typedA.pressed && typedA.moved > 0, "a press in a paragraph of 甲's page, scrolled down, words typed", say(typedA));
  const placeA = typedA.place;
  const originA = await origin(f.a);
  t.check(await pressClose(t, "b"), "the × of 乙 pressed");
  t.check(await waitFor(t, async () => { const s = await state(t); return !s.other && say(s.tabs) === say([甲]); }, 8000), "乙 closed and the split ended: 甲 alone", say(await state(t)));
  now = await state(t);
  t.check(now.current === 甲 && now.focus === "a" && (await panes(t)).length === 1 && now.drawn.length === 0, "甲 fills the area, the single page's bar", say(now));
  t.check((await origin(f.a)) === originA && (await askedOf(f.a)) === 0 && (await scrollOf(t, "a")) === placeA, "甲's page the same one, not asked to leave, still where it was scrolled", say({ placeA, now: await scrollOf(t, "a") }));
  t.check(await waitFor(t, async () => (await f.read("甲.md")).includes(`${typedA.words}。关乙前的字`), 4000), "the words typed in it are in its file", await f.read("甲.md"));

  // ---------- row 2: 甲 left, 乙 right; the × of 甲 ----------
  t.check(await openToSide(t, 乙), "乙 to the right of 甲 again");
  const again = await paneFrame(t, waitFor, "b", f.ids["乙.md"]);
  if (!again) return void t.check(false, "乙 shown in b again");
  const typedB = await typedInView(t, "b", 300, "关甲前的字");
  t.check(typedB.pressed && typedB.moved > 0, "a press in a paragraph of 乙's page, scrolled down, words typed", say(typedB));
  const placeB = typedB.place;
  const originB = await origin(again);
  t.check(await pressClose(t, "a"), "the × of 甲 pressed (the pane without the focus)");
  t.check(await waitFor(t, async () => { const s = await state(t); return !s.other && say(s.tabs) === say([乙]); }, 8000), "甲 closed and the split ended: 乙 alone", say(await state(t)));
  now = await state(t);
  t.check(now.current === 乙 && now.drawn.length === 0 && (await panes(t)).length === 1, "乙 fills the area", say(now));
  t.check((await origin(again)) === originB && (await askedOf(again)) === 0 && (await scrollOf(t, "b")) === placeB, "乙's page the same one, not asked, still where it was scrolled", say({ placeB, now: await scrollOf(t, "b") }));
  t.check(await waitFor(t, async () => (await f.read("乙.md")).includes(`${typedB.words}。关甲前的字`), 4000), "its words in its file", await f.read("乙.md"));

  // ---------- row 3: 乙 left, 丙 and 丁 right; 丁 closed, then 丙 ----------
  t.check(await openToSide(t, 丙), "丙 to the side of 乙");
  t.check(await openNew(丁) && Boolean(await waitFor(t, async () => (await state(t)).current === 丁, 8000)), "丁 in a new tab of the pane it is in");
  now = await state(t);
  let { left: leftSlot, right: rightSlot } = await slots();
  t.check(now.other?.slug === 乙 && bar(now, leftSlot)?.tabs.length === 1 && bar(now, rightSlot)?.tabs.length === 2 && now.bars.every((each) => each.close), "乙's strip alone, 丙 and 丁 in the right strip", say(now));
  t.check(await pressClose(t, rightSlot), "the × of 丁 pressed");
  t.check(await waitFor(t, async () => { const s = await state(t); return s.tabs.length === 2 && s.other !== null && s.current === 丙; }, 8000), "丁 closed: 丙 shown, the split stays", say(await state(t)));
  now = await state(t);
  ({ left: leftSlot, right: rightSlot } = await slots());
  t.check(now.bars.length === 2 && now.bars.every((each) => !each.plain && each.tabs.length === 1 && each.close) && !now.tabs.includes(丁), "each pane's strip keeps its one tab and its ×; 丁 not among the tabs", say(now));
  t.check(await pressClose(t, rightSlot), "the × of 丙 pressed");
  t.check(await waitFor(t, async () => { const s = await state(t); return !s.other && say(s.tabs) === say([乙]); }, 8000), "丙 closed: the split ended, 乙 alone", say(await state(t)));
  now = await state(t);
  t.check(now.current === 乙 && (await panes(t)).length === 1, "乙 fills the area", say(now));

  // ---------- row 4: 乙, 甲 left, 丙 right; 丙 closed ----------
  t.check(await openNew(甲) && Boolean(await waitFor(t, async () => (await state(t)).current === 甲, 8000)), "甲 in a second tab");
  t.check(await openToSide(t, 丙), "丙 to the right");
  t.check(Boolean(await waitFor(t, async () => (await state(t)).other?.slug === 甲, 8000)), "甲 shown on the left, 丙 on the right", say(await state(t)));
  ({ left: leftSlot, right: rightSlot } = await slots());
  now = await state(t);
  t.check(say(bar(now, leftSlot)?.tabs) === say([乙, 甲]) && say(bar(now, rightSlot)?.tabs) === say([丙]), "the left strip 乙, 甲 (in the order they were opened) and 丙 alone on the right", say(now));
  // 乙 shown on the left (its tab is the selected one when 丙 goes)
  t.check(await clickTab(t, 乙), "乙's tab pressed");
  t.check(await waitFor(t, async () => { const s = await state(t); return s.current === 乙 && s.other?.slug === 丙; }, 8000), "乙 shown on the left, 丙 still on the right", say(await state(t)));
  const shownLeft = await paneFrame(t, waitFor, (await slots()).left, f.ids["乙.md"]);
  const originLeft = shownLeft ? await origin(shownLeft) : null;
  t.check(await pressClose(t, (await slots()).right), "the × of 丙 pressed");
  t.check(await waitFor(t, async () => { const s = await state(t); return !s.other && s.tabs.length === 2; }, 8000), "丙 closed: the split ended, two tabs left", say(await state(t)));
  now = await state(t);
  t.check(say(now.tabs) === say([乙, 甲]) && now.current === 乙 && now.active === 乙 && now.bars.length === 1 && !now.bars[0].plain && say(now.bars[0].tabs) === say([乙, 甲]), "乙, 甲 in their order, 乙 still the selected one, one full-width strip", say(now));
  t.check((await panes(t)).length === 1 && shownLeft !== null && (await origin(shownLeft)) === originLeft && (await askedOf(shownLeft)) === 0, "乙's page the same one, not asked to leave", say(await panes(t)));
}

export async function splitWindowClose(t, helpers) {
  const { waitFor } = helpers;
  const f = await opened(t, helpers, "window", { "甲.md": doc("甲", "甲的第一段。"), "乙.md": doc("乙", "乙的第一段。") });
  if (!f) return;
  t.check(await openToSide(t, f.entries["乙.md"]), "乙 to the side");
  const b = await paneFrame(t, waitFor, "b", f.ids["乙.md"]);
  if (!b) return void t.check(false, "乙 shown in b");
  const close = () => t.page.evaluate(() => window.__splitTest.close({ within: 3000 }));
  // Both written: go.
  t.check(await pressAtEnd(t, "a", "甲的第一段"), "a press in a");
  await t.page.keyboard.type("左");
  t.check(await pressAtEnd(t, "b", "乙的第一段"), "a press in b");
  await t.page.keyboard.type("右");
  const written = await close();
  t.check(written?.saved === true && (await askedOf(f.a)) === 1 && (await askedOf(b)) === 1, "both pages asked once, all of it written", say({ written, asked: [await askedOf(f.a), await askedOf(b)] }));
  t.check(await waitFor(t, async () => (await f.read("甲.md")).includes("。左") && (await f.read("乙.md")).includes("。右"), 3000), "both panes' words in their files");
  // One kept nowhere: the worse answer; 取消 (the window kept): both still there, typed into, saved.
  await keptNowhere(b, true);
  await t.page.keyboard.type("没存");
  await t.sleep(400);
  const lost = await close();
  t.check(lost?.saved === false && lost.kept === false, "one pane's words in neither place: the worse answer, lost", say(lost));
  t.check((await state(t)).other !== null && (await b.evaluate(() => document.body.textContent.includes("乙的第一段。右没存"))), "取消: both panes there, the words on the page");
  await keptNowhere(b, false);
  t.check(await pressAtEnd(t, "a", "甲的第一段"), "a press in a after it");
  await t.page.keyboard.type("后");
  t.check(await waitFor(t, async () => (await f.read("甲.md")).includes("甲的第一段。左后"), 5000), "甲 saved after it", await f.read("甲.md"));
  t.check(await pressAtEnd(t, "b", "乙的第一段"), "a press in b after it");
  await t.page.keyboard.type("后");
  t.check(await waitFor(t, async () => (await f.read("乙.md")).includes("乙的第一段。右没存后"), 8000), "乙's words, the ones kept nowhere too, saved after it", await f.read("乙.md"));
}

export async function splitRestore(t, helpers) {
  const { waitFor } = helpers;
  const f = await opened(t, helpers, "restore", { "甲.md": doc("甲", "甲的第一段。"), "乙.md": doc("乙", "乙的第一段。"), "丙.md": doc("丙", "丙的第一段。") });
  if (!f) return;
  // 丙 a third tab behind; 乙 on the left at 0.35, the focus on 乙.
  t.check(await t.page.evaluate(async (slug) => (await import("/src/workbench/app/state/navigation.ts")).openReport(slug, { intent: "new" }), f.entries["丙.md"]), "丙 in a tab");
  t.check(await openReport(t, f.entries["甲.md"]) && Boolean(await paneFrame(t, waitFor, "a", f.ids["甲.md"])), "甲 shown again");
  t.check(await openToSide(t, f.entries["乙.md"]), "乙 to the side");
  if (!(await paneFrame(t, waitFor, "b", f.ids["乙.md"]))) return void t.check(false, "乙 shown in b");
  await move(t, "setRatio", 0.65);
  await move(t, "swapSides");
  // A caret in each, 乙's the last: what each page puts back as it loads again, and only 乙's may take the keyboard.
  t.check(await pressAtEnd(t, "a", "甲的第一段") && await pressAtEnd(t, "b", "乙的第一段"), "a caret in each");
  const want = { other: null, left: "active", ratio: 0.35, focus: "active" };
  t.check(await waitFor(t, async () => {
    const saved = await t.page.evaluate(() => window.__splitTest.saved.at(-1));
    if (!saved?.split) return false;
    want.other = saved.tabs.findIndex((tab) => tab.slug === f.entries["甲.md"]);
    return saved.tabs[saved.active]?.slug === f.entries["乙.md"] && Math.abs(saved.split.ratio - 0.35) < 1e-9 && saved.split.other === want.other && saved.split.left === "active" && saved.split.focus === "active";
  }, 3000), "what the shell is given: the split, its other tab, its side, its ratio", say(await t.page.evaluate(() => window.__splitTest.saved.at(-1))));
  const saved = await t.page.evaluate(() => window.__splitTest.saved.at(-1));

  const back = async (label) => {
    const left = await paneFrame(t, waitFor, "a", f.ids["乙.md"], 20000);
    const right = await paneFrame(t, waitFor, "b", f.ids["甲.md"], 20000);
    t.check(Boolean(left) && Boolean(right), `${label}: both panes' pages loaded, the focus pane's document in slot a`, say({ panes: await panes(t), state: await state(t) }));
    await t.sleep(800); // each page's own caret put back
    const now = await state(t);
    const sides = await bySide(t);
    t.check((await keysIn(t)) !== "b", `${label}: the keyboard not in the other pane's page`, say(await keysIn(t)));
    t.check(now.focus === "a" && now.current === f.entries["乙.md"] && now.other?.slug === f.entries["甲.md"] && Math.abs(now.ratio - 0.35) < 1e-9 && sides[0]?.page === f.ids["乙.md"] && sides[0].width < sides[1].width, `${label}: 乙 on the left at 0.35 with the focus, 甲 on the right`, say({ now, sides }));
    t.check(now.tabs.length === 3 && (await t.page.$$("iframe.report-frame:not([data-warm])")).length === 2, `${label}: 丙 a tab still, not loaded`, say(now.tabs));
  };
  // A reload (F5): from the window's own storage.
  await t.page.reload({ waitUntil: "load" });
  await back("reloaded");
  // The app started again: the tabs from the shell (takeTabs), the window's address the active tab's.
  await t.page.evaluate((saved) => sessionStorage.setItem("test:take-tabs", JSON.stringify(saved)), saved);
  await t.blank();
  await t.page.goto(`${t.home().split("#")[0]}#${f.entries["乙.md"]}`, { waitUntil: "load" });
  await back("restarted");
  await shots(t, "split-restored");
  // A split that names no tab: one pane, every tab kept.
  await t.page.evaluate((saved) => sessionStorage.setItem("test:take-tabs", JSON.stringify(saved)), { ...saved, split: { other: 9, left: "other", ratio: 0.2, focus: "active" } });
  await t.blank();
  await t.page.goto(`${t.home().split("#")[0]}#${f.entries["乙.md"]}`, { waitUntil: "load" });
  t.check(Boolean(await paneFrame(t, waitFor, "a", f.ids["乙.md"], 20000)), "乙 shown");
  const now = await state(t);
  t.check(!now.other && now.tabs.length === 3 && (await panes(t)).length === 1, "a split that names no tab: one pane, the three tabs", say(now));
}

export async function splitSameFace(t, helpers) {
  const { waitFor } = helpers;
  const f = await opened(t, helpers, "same", { "甲.md": doc("甲", "甲的第一段。"), "乙.md": doc("乙", "乙的第一段。") });
  if (!f) return;
  const originA = await origin(f.a);
  t.check(await openToSide(t, f.entries["乙.md"]), "乙 to the side");
  const b = await paneFrame(t, waitFor, "b", f.ids["乙.md"]);
  if (!b) return void t.check(false, "乙 shown in b");
  const originB = await origin(b);
  const oneEach = async (focus, label) => {
    const now = await state(t);
    const shown = (await panes(t)).map((pane) => pane.page).sort();
    t.check(now.focus === focus && now.other !== null && say(shown) === say([f.ids["甲.md"], f.ids["乙.md"]].sort()) && (await panes(t)).every((pane) => !pane.pending), `${label}: the focus moved to its pane, one page of each`, say({ now, shown }));
    t.check((await origin(f.a)) === originA && (await origin(b)) === originB && (await askedOf(f.a)) === 0 && (await askedOf(b)) === 0, `${label}: no page loaded again or asked`);
  };
  // 甲 in the sidebar, the focus on 乙.
  await f.made.click("甲.md");
  await waitFor(t, async () => (await state(t)).focus === "a", 3000);
  await oneEach("a", "甲's row in the sidebar");
  // 乙 by its address (a link, a bookmark).
  t.check(await openReport(t, f.entries["乙.md"]), "乙 opened");
  await oneEach("b", "乙 opened by its entry");
  await t.page.evaluate((hash) => { location.hash = hash; }, `#${f.entries["甲.md"]}`);
  await waitFor(t, async () => (await state(t)).focus === "a", 3000);
  await oneEach("a", "甲's address");
  // The one in the focus pane itself: nothing moves.
  await f.made.click("甲.md");
  await t.sleep(400);
  await oneEach("a", "the focus pane's own row");
  // Typing in 甲 as 乙 is opened (a link to it): the keyboard not left in 甲.
  t.check(await pressAtEnd(t, "a", "甲的第一段") && (await keysIn(t)) === "a", "the caret in 甲");
  t.check(await openReport(t, f.entries["乙.md"]), "乙 opened again");
  t.check((await state(t)).focus === "b" && (await keysIn(t)) === "b", "the keyboard in 乙's page with the focus", say(await keysIn(t)));
  await t.page.keyboard.type("不进甲");
  await t.sleep(1500);
  t.check(!(await f.read("甲.md")).includes("不进甲"), "nothing typed into 甲");
}

export async function splitFollowsFile(t, helpers) {
  const { openHome, waitFor, workbenchPost } = helpers;
  const there = { root: path.join(t.root, "split-moved"), id: null, state: null };
  await fs.mkdir(there.root, { recursive: true });
  await fs.writeFile(path.join(there.root, "已有.md"), "# 已有\n");
  await openHome(t);
  t.check((await addByCommand(t, workbenchPost, there)).status === 200, "another folder registered");
  const f = await opened(t, helpers, "follow", { "甲.md": doc("甲", "甲的第一段。"), "乙.md": doc("乙", "乙的第一段。") });
  if (!f) return;
  const originA = await origin(f.a);
  const run = (name, ...args) => t.page.evaluate(async (name, args) => { await (await import("/src/workbench/app/workspace/commands.ts"))[name](...args); }, name, args);
  t.check(await openToSide(t, f.entries["乙.md"]), "乙 to the side");
  const b = await paneFrame(t, waitFor, "b", f.ids["乙.md"]);
  if (!b) return void t.check(false, "乙 shown in b");

  // Written by another program, the focus on 甲: pulled into the page, no dot and no toast; folded, 乙 not seen: both.
  await move(t, "focusPane", "a");
  const written = async (words) => fs.writeFile(path.join(f.made.root, "乙.md"), (await f.read("乙.md")).replace(/\n$/, `\n\n${words}\n`));
  const said = () => t.page.evaluate((selector) => ({ dot: Boolean(document.querySelector(`${selector} .row-new`)), toast: document.querySelector(".toast.show")?.textContent ?? "" }), `.row.folder-doc[data-path="乙.md"]`);
  await t.sleep(800);
  await written("外面写的一段。");
  t.check(await waitFor(t, () => ofFrame(b, () => document.body.textContent.includes("外面写的一段")), 12000), "the change pulled into 乙's page");
  await t.sleep(1200);
  let heard = await said();
  t.check(!heard.dot && !heard.toast.includes("刚在外部修改过"), "in sight beside 甲: no dot, nothing said", say(heard));
  const size = t.page.viewport();
  await t.page.setViewport({ ...size, width: 900 });
  t.check(await waitFor(t, async () => (await state(t)).folded, 5000), "folded", say(await state(t)));
  await written("折叠时写的。");
  t.check(await waitFor(t, async () => { heard = await said(); return heard.dot && heard.toast.includes("刚在外部修改过"); }, 12000), "out of sight: its row's dot and the toast", say(heard));
  await t.page.setViewport(size);
  t.check(await waitFor(t, async () => !(await state(t)).folded && !(await said()).dot, 5000), "two panes again: seen, the dot gone", say([await state(t), await said()]));

  // Moved to the other folder from the sidebar, the focus on 甲, words just typed in 乙.
  t.check(await pressAtEnd(t, "b", "乙的第一段"), "a press in b");
  await t.page.keyboard.type("移走前");
  t.check(await pressAtEnd(t, "a", "甲的第一段"), "then one in a, the caret there");
  await run("moveFolderEntryAcross", f.made.folder.id, { doc: f.ids["乙.md"] }, there.id, "");
  t.check((await asksOf(t, f.ids["乙.md"])) >= 1, "乙's page asked before it went", say(await asksOf(t, f.ids["乙.md"])));
  const file = path.join(there.root, "乙.md");
  t.check((await fs.readFile(file, "utf8").catch(() => "")).includes("乙的第一段。移走前"), "the words in the file where it is now", await fs.readFile(file, "utf8").catch(String));
  const entry = `~${there.id}/${f.ids["乙.md"]}`;
  t.check(await waitFor(t, async () => { const now = await state(t); return now.other?.slug === entry && now.tabs.includes(entry) && now.tabs.length === 2; }, 8000), "its pane and its tab on the new entry", say(await state(t)));
  let now = await state(t);
  t.check(now.focus === "a" && now.current === f.entries["甲.md"] && (await origin(f.a)) === originA && (await askedOf(f.a)) === 0, "甲 as it was, the focus on it", say(now));
  const again = async () => {
    let page = null;
    t.check(await waitFor(t, async () => {
      page = await paneFrame(t, waitFor, "b", f.ids["乙.md"], 2000);
      return Boolean(page) && page.url().includes(there.id);
    }, 20000), "乙 shown in b from the new folder", say(await panes(t)));
    return page;
  };
  if (!(await again())) return;
  await t.sleep(600);
  // The page loaded again in b did not take the keyboard: the next letters still in 甲, where the reader is.
  await t.page.keyboard.type("，接着写");
  now = await state(t);
  t.check(now.focus === "a" && (await keysIn(t)) === "a", "the focus and the keyboard still in 甲", say([now.focus, await keysIn(t)]));
  t.check(await waitFor(t, async () => (await f.read("甲.md")).includes("甲的第一段。，接着写"), 4000) && !(await fs.readFile(file, "utf8")).includes("接着写"), "the letters typed since in 甲", say([await f.read("甲.md"), await fs.readFile(file, "utf8")]));

  // To the bin the same way; 撤销.
  t.check(await pressAtEnd(t, "b", "乙的第一段"), "a press in b again");
  await t.page.keyboard.type("，删之前");
  t.check(await pressAtEnd(t, "a", "甲的第一段"), "then one in a again");
  const asked = await asksOf(t, f.ids["乙.md"]);
  await run("trashFolderEntry", there.id, { doc: f.ids["乙.md"] }, "乙.md");
  t.check((await asksOf(t, f.ids["乙.md"])) > asked, "乙's page asked before the bin", say([asked, await asksOf(t, f.ids["乙.md"])]));
  t.check(await waitFor(t, () => t.page.evaluate(() => document.querySelector('.report-pane[data-pane="b"] .tab-missing h1')?.textContent.includes("乙") ?? false), 10000), "its pane: 找不到「乙」", say(await panes(t)));
  now = await state(t);
  t.check(now.focus === "a" && now.current === f.entries["甲.md"] && now.tabs.length === 2 && now.other?.slug === entry, "still two panes, the focus on 甲", say(now));
  await shots(t, "split-missing-beside");
  t.check(await t.page.evaluate(() => { const button = [...document.querySelectorAll(".toast.show button")].find((node) => node.textContent === "撤销"); button?.click(); return Boolean(button); }), "撤销 pressed");
  t.check(await waitFor(t, async () => (await fs.readFile(file, "utf8").catch(() => "")).includes("乙的第一段。移走前，删之前"), 10000), "the file back with the words", await fs.readFile(file, "utf8").catch(String));
  const back = await again();
  t.check(Boolean(back) && (await origin(f.a)) === originA, "乙 in its pane again, 甲 not loaded again");
  if (!back) return;
  await t.sleep(600);
  now = await state(t);
  t.check(now.focus === "a" && (await keysIn(t)) === "a", "back in its pane, the focus and the keyboard in 甲 all along", say([now.focus, await keysIn(t)]));

  // Converted into a Gallery document (its original to the bin), words just typed in it and its page's save slower than leaving a page
  // waits for (1.5 s): its page asked to save, and the conversion waits for that save: the words in 乙.html as it is made.
  t.check(await pressAtEnd(t, "b", "乙的第一段"), "a press in b before converting");
  await slowIn(back, 4000);
  await t.page.keyboard.type("，转换前");
  t.check(await pressAtEnd(t, "a", "甲的第一段"), "then one in a before converting");
  const before = await savesOf(t, f.ids["乙.md"]);
  await watchConverts(t);
  await run("convertFolderDoc", there.id, f.ids["乙.md"], "gallery-html", "乙.md");
  t.check((await savesOf(t, f.ids["乙.md"])) > before, "乙's page asked to save before it was converted", say([before, await savesOf(t, f.ids["乙.md"])]));
  const made = path.join(there.root, "乙.html");
  const converted = await t.page.evaluate(() => window.__converted ?? null);
  t.check(Boolean(converted?.doc?.id && converted.undo), "converted, with its 撤销", say(converted));
  t.check((await fs.readFile(made, "utf8").catch(() => "")).includes("删之前，转换前") && !(await onDisk(file)), "the words in what it was converted into as it was made, the original gone", await fs.readFile(made, "utf8").catch(String));
  now = await state(t);
  t.check(now.focus === "a" && now.current === f.entries["甲.md"] && (await origin(f.a)) === originA, "甲 as it was, the focus on it", say(now));
  await slowIn(back, 0).catch(() => {}); // its page gone by now (乙.md in the bin: 找不到)
  if (!converted?.doc?.id || !converted.undo) return;

  // 撤销 with 乙.html in the other pane, words just typed in it, its save as slow: its page saved first, so the server sees the converted
  // file changed since and undoes nothing (409 changed, said): 乙.html kept with the words, 乙.md left in the bin.
  const madeEntry = `~${there.id}/${converted.doc.id}`;
  t.check(await openToSide(t, madeEntry), "乙.html to the side");
  const shown = await paneFrame(t, waitFor, "b", converted.doc.id);
  if (!shown) return void t.check(false, "乙.html shown in b", say(await panes(t)));
  await t.sleep(600);
  t.check(await pressAtEnd(t, "b", "乙的第一段"), "a press in 乙.html");
  await slowIn(shown, 4000);
  await t.page.keyboard.type("，撤销前");
  t.check(await pressAtEnd(t, "a", "甲的第一段"), "then one in a before 撤销");
  now = await state(t);
  t.check(now.focus === "a" && now.other?.slug === madeEntry, "乙.html the other pane", say(now));
  const saved = await savesOf(t, converted.doc.id);
  await run("unconvertFolderDoc", there.id, converted.undo, f.ids["乙.md"], converted.doc.id);
  t.check((await savesOf(t, converted.doc.id)) > saved, "乙.html's page asked to save before 撤销", say([saved, await savesOf(t, converted.doc.id)]));
  t.check((await fs.readFile(made, "utf8").catch(() => "")).includes("，撤销前"), "乙.html kept, the words just typed in it", await fs.readFile(made, "utf8").catch(String));
  t.check(!(await onDisk(file)), "nothing undone: 乙.md still in the bin");
  const told = await t.page.evaluate(() => document.querySelector(".toast.show")?.textContent ?? "");
  t.check(told.includes("又改过了"), "said why", told);
  now = await state(t);
  t.check(now.focus === "a" && now.current === f.entries["甲.md"] && now.other?.slug === madeEntry && (await origin(f.a)) === originA, "甲 as it was, 乙.html beside it", say(now));
  await slowIn(shown, 0).catch(() => {});
}

// A page's commits made late, for the scenarios of what a pane started (split-view-bound.mjs).
export { slowIn };
