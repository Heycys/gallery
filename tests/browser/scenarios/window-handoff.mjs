// A tab moved to another window (src/workbench/app/state/windowHandoff.ts; docs/workbench.md "Moving a tab to another window"; the
// 0.5.2 windows plan 2.1, spec 03 §4): two pages of one browser context (one origin: localStorage and BroadcastChannel shared), the
// move asked through the development hook (window.__galleryHandoff.moveToWindow, as the tab's drag, the small window's arrow and the
// tab's menu ask it), the new browser's tab opened by the workbench itself (openBrowserTab: window.open with noopener).
// - windowHandoffMove: three tabs (another, the sample, third), words composed under an input method (CDP Input.imeSetComposition) and
//   committed in the sample, moved at once: the new page shows the sample, the words in its file, the caret in the same block at the
//   same offset and the same element at the window's top as before; ?handoff= gone from its address and the record from the storage;
//   the tab still there in the first page when the new one says hello and taken, gone after, the other two in their order.
// - windowHandoffRefused: the server away (the frame's commits failing: the words kept only on this computer, a receipt `stored`) and
//   a conflict card (`held`): nothing opened, the tab kept, said why (先不移到新标签页：…).
// - windowHandoffTargetGone: window.open opening nothing (a browser's popup blocker): after 8 s the tab kept, said with
//   在新标签页打开, which opens the page and moves it; a new page closed after its hello, before its taken: the tab kept, said.
// - windowHandoffAgentWrite: the Agent writing the file after the handoff's receipt and before the new page opens: the new page
//   shows the Agent's words and the reader's, the tab closed as usual.
// Its helpers (the frame shown, the caret, words composed, the tabs, the pages a browser opens, three tabs) are what
// doc-tabs-drag-out.mjs uses too.
// - windowHandoffDesktopOpen: the desktop app's window (window.galleryDesktop as its preload tells it, openWindow a stand-in that
//   records what it is given): the row's 在新窗口中打开 asks openWindow with the workbench's whole address, window.open never called;
//   a tab moved to a new window through openWindow (the stand-in opening the address as a browser's tab).
import { clickDocRow, folderDocRow } from "./studio-places.mjs";

export const pagePath = (t, slug) => `/~${t.project}/generated/${t.fileId(slug)}.html`;
export const keyOf = (t, slug) => `~${t.project}/${t.fileId(slug)}`;

export async function until(t, test, timeout = 8000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    try {
      if (await test()) return true;
    } catch (error) {
      if (!/context was destroyed|detached|Target closed|Session closed/i.test(error.message)) throw error;
    }
    await t.sleep(150);
  }
  return false;
}
// The frame of `page` showing `src` (not one loading beside it), drawn and editing; null when it is not within the time.
export async function shownFrame(t, page, src, timeout = 20000) {
  let found = null;
  await until(t, async () => {
    found = null;
    for (const frame of page.frames()) {
      if (frame === page.mainFrame() || frame.isDetached()) continue;
      const element = await frame.frameElement().catch(() => null);
      if (!element || !(await element.evaluate((node, src) => node.isConnected && node.classList.contains("report-frame") && !node.hasAttribute("data-pending") && node.getAttribute("src")?.replace("?ahead", "") === src, src).catch(() => false))) continue;
      if (await frame.evaluate(() => Boolean(document.querySelector("[data-doc-ready]")) && document.documentElement.hasAttribute("data-ge-save")).catch(() => false)) found = frame;
    }
    return Boolean(found);
  }, timeout);
  return found;
}
// The caret in the frame's text block holding `text`, right after `after`.
export const caretIn = (frame, text, after) => frame.evaluate((text, after) => {
  const host = [...document.querySelectorAll("[data-ge-block], [data-ge-new]")].find((node) => node.textContent.includes(text) && node.getClientRects().length > 0);
  if (!host) return false;
  host.scrollIntoView({ block: "center" });
  globalThis.__galleryPrepareNear?.(host);
  host.focus();
  const walker = document.createTreeWalker(host, NodeFilter.SHOW_TEXT);
  for (let node; (node = walker.nextNode());) {
    const at = node.data.indexOf(after);
    if (at < 0) continue;
    const range = document.createRange();
    range.setStart(node, at + after.length);
    range.collapse(true);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
    return true;
  }
  return false;
}, text, after);
// Words composed letter by letter under an input method in the focused frame, then committed as `words`.
export async function composeAndCommit(t, letters, words) {
  const client = await t.page.createCDPSession();
  for (let at = 1; at <= letters.length; at += 1) {
    await client.send("Input.imeSetComposition", { text: letters.slice(0, at), selectionStart: at, selectionEnd: at });
    await t.sleep(40);
  }
  await client.send("Input.insertText", { text: words });
  await client.detach().catch(() => {});
}
// Where the reader is in pane a of `page`'s workbench (splitNav.ts viewIn: the editing page's viewNow): the caret's block and offset,
// the element at the window's top, the scroll.
export const placeOf = (page) => page.evaluate(async () => {
  const view = (await import("/src/workbench/app/state/splitNav.ts")).viewIn("a");
  return view ? { unit: view.unit ?? null, offset: view.offset ?? null, top: view.top ?? null, y: view.y } : null;
});
// The caret in `frame` now: its block's id and the words before it in its text block.
export const caretNow = (frame) => frame.evaluate(() => {
  const selection = getSelection();
  if (!selection.rangeCount) return null;
  const anchor = selection.anchorNode;
  const host = (anchor?.nodeType === 1 ? anchor : anchor?.parentElement)?.closest?.("[contenteditable='true']") ?? null;
  const unit = host?.closest("[data-block-id]");
  if (!host || !unit) return null;
  const head = document.createRange();
  head.setStart(host, 0);
  head.setEnd(selection.anchorNode, selection.anchorOffset);
  return { unit: unit.getAttribute("data-block-id"), offset: head.toString().length };
});
// `page`'s tabs: keys in order, the active one's key, the tab being moved.
export const tabsOf = (page) => page.evaluate(async () => {
  const { tabsStore, tabKey } = await import("/src/workbench/app/state/tabs.ts");
  const { movingStore } = await import("/src/workbench/app/state/windowHandoff.ts");
  const { tabs, active } = tabsStore.get();
  return { keys: tabs.map((tab) => tabKey(tab.target)), active: tabs.find((tab) => tab.id === active) ? tabKey(tabs.find((tab) => tab.id === active).target) : null, moving: movingStore.get(), ids: Object.fromEntries(tabs.map((tab) => [tabKey(tab.target), tab.id])) };
});
export const toastNow = (page) => page.evaluate(() => {
  const node = document.querySelector(".toast.show");
  return node && node.getClientRects().length ? { text: node.textContent, action: node.querySelector("button")?.textContent ?? "" } : null;
});
// The frame's commits failing as if the server could not be reached (true), or going through again.
const offlineIn = (frame, on) => frame.evaluate((on) => {
  window.__realFetch ??= window.fetch;
  window.fetch = on ? (url, init) => (String(url).includes("/__gallery/edit/commit") ? Promise.reject(new TypeError("Failed to fetch")) : window.__realFetch(url, init)) : window.__realFetch;
}, on);
// The handoff's records left in the browser's storage.
export const records = (page) => page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith("gallery-workbench:handoff:")));

// What the first page hears on the handoff's channel, with its tabs at that moment (a listener made before the move's own, so it
// hears each word first): window.__heard.
export const listen = (page) => page.evaluate(async () => {
  const { tabsStore, tabKey } = await import("/src/workbench/app/state/tabs.ts");
  window.__heard = [];
  window.__ear?.close();
  window.__ear = new BroadcastChannel("gallery-window-handoff");
  window.__ear.onmessage = (event) => window.__heard.push({ type: event.data?.type, why: event.data?.why ?? null, keys: tabsStore.get().tabs.map((tab) => tabKey(tab.target)) });
});
export const heard = (page) => page.evaluate(() => window.__heard.slice());
// The move of the tab `id` asked, not waited for (its outcome in window.__moved once it ends); `how`: openBrowserTab (default),
// "gated" (the browser's tab opened only once window.__letOpen() is called: window.__openAsked says it was asked), "desktop"
// (openNewWindow: the shell's openWindow).
const move = (page, id, how = "tab") => page.evaluate((id, how) => {
  const hand = window.__galleryHandoff;
  window.__moved = null;
  window.__openAsked = null;
  let open = hand.openBrowserTab();
  if (how === "gated") {
    const real = open;
    open = Object.assign((address) => new Promise((resolve) => { window.__openAsked = address; window.__letOpen = () => resolve(real(address)); }), { where: real.where, again: real.again });
  } else if (how === "desktop") open = hand.openNewWindow();
  void hand.moveToWindow(id, { open }).then((outcome) => { window.__moved = outcome; }, (error) => { window.__moved = `error: ${error.message}`; });
}, id, how);
const moved = (page) => page.evaluate(() => window.__moved);

// Pages the browser opens: each new one in `born` (its puppeteer page once it is one), its errors in `errors`.
export function watchPages(t) {
  const context = t.page.browserContext();
  const born = [];
  const errors = [];
  const heard = (target) => {
    if (target.type() !== "page") return;
    born.push(target);
    void target.page().then((page) => {
      page?.on("pageerror", (error) => errors.push(String(error.message).split("\n")[0]));
      return page?.setViewport({ width: 1280, height: 900 });
    }).catch(() => {});
  };
  context.on("targetcreated", heard);
  return {
    born, errors,
    async next(timeout = 10000) {
      if (!(await until(t, () => born.length > 0, timeout))) return null;
      const target = born.shift();
      const page = await target.page();
      await until(t, () => !["", "about:blank"].includes(page.url()), 10000);
      return page;
    },
    async end() {
      context.off("targetcreated", heard);
      for (const page of await context.pages()) if (page !== t.page) await page.close().catch(() => {});
      await t.page.bringToFront().catch(() => {});
    },
  };
}

// The workbench with three tabs: another, the sample, third, the sample active, its page editing: the sample's frame.
export async function threeTabs(t, helpers) {
  t.newReport("another", "另一份报告");
  t.newReport("third", "第三份报告");
  await helpers.openHome(t);
  await clickDocRow(t, "another");
  t.check(Boolean(await shownFrame(t, t.page, pagePath(t, "another"))), "another's page");
  // Each opened once its row is in the sidebar (the list has it)
  const open = async (slug) => { await folderDocRow(t, slug); return t.page.evaluate(async (key) => (await import("/src/workbench/app/state/navigation.ts")).openReport(key, { intent: "new" }), keyOf(t, slug)); };
  t.check(await open("sample"), "the sample in a new tab");
  t.check(await open("third"), "third in a new tab");
  t.check(Boolean(await shownFrame(t, t.page, pagePath(t, "third"))), "third's page");
  const tabs = await tabsOf(t.page);
  await t.page.evaluate(async (id) => (await import("/src/workbench/app/state/navigation.ts")).switchTab(id), tabs.ids[keyOf(t, "sample")]);
  const frame = await shownFrame(t, t.page, pagePath(t, "sample"));
  t.check(Boolean(frame), "the sample's page again");
  await until(t, () => t.page.evaluate(() => document.querySelectorAll("iframe.report-frame:not([data-warm])").length <= 1), 6000);
  const now = await tabsOf(t.page);
  t.check(JSON.stringify(now.keys) === JSON.stringify(["another", "sample", "third"].map((slug) => keyOf(t, slug))) && now.active === keyOf(t, "sample"), "three tabs, the sample's active", JSON.stringify(now));
  return { frame: await shownFrame(t, t.page, pagePath(t, "sample")), ids: now.ids };
}

export async function windowHandoffMove(t, helpers) {
  const { paragraph } = helpers;
  const pages = watchPages(t);
  try {
    const { frame, ids } = await threeTabs(t, helpers);
    if (!frame) return;
    t.check(await caretIn(frame, paragraph, "直接打开的独立"), "the caret in a paragraph of the sample");
    await composeAndCommit(t, "jiaojie", "交接");
    t.check(await frame.evaluate(() => document.querySelector("main")?.textContent.includes("独立交接")), "the words composed and committed on the page");
    // Scrolled a little below where the caret put the page: where the reader is, read the way the move reads it.
    await frame.evaluate(() => window.scrollBy(0, 120));
    await t.sleep(200);
    const before = await placeOf(t.page);
    t.check(before && before.unit && before.offset === paragraph.indexOf("直接打开的独立") + "直接打开的独立交接".length && before.y > 0 && before.top,
      "the place before: the caret's block and offset, the element at the top, scrolled", JSON.stringify(before));
    const fileBefore = await t.read();
    t.check(!fileBefore.includes("独立交接"), "the words not in the file yet: the move hands them in", fileBefore.match(/独立[^<]{0,8}/)?.[0]);

    // Moved at once to a new browser's tab.
    await listen(t.page);
    await move(t.page, ids[keyOf(t, "sample")]);
    const other = await pages.next();
    t.check(Boolean(other), "a new browser's tab opened");
    if (!other) return;
    t.check((await t.read()).includes("独立交接"), "the words in the file by the time the new page opens");
    t.check(await until(t, async () => (await moved(t.page)) !== null, 40000), "the move ended");
    t.check((await moved(t.page)) === "moved", "moved", String(await moved(t.page)));
    const said = await heard(t.page);
    const hello = said.find((one) => one.type === "hello");
    const taken = said.find((one) => one.type === "taken");
    t.check(Boolean(hello) && hello.keys.includes(keyOf(t, "sample")), "the tab still there when the new page said hello", JSON.stringify(said));
    t.check(Boolean(taken) && taken.keys.includes(keyOf(t, "sample")), "…and when it said taken", JSON.stringify(said));
    t.check(await until(t, async () => (await tabsOf(t.page)).keys.length === 2, 8000), "then the tab gone");
    const left = await tabsOf(t.page);
    t.check(JSON.stringify(left.keys) === JSON.stringify([keyOf(t, "another"), keyOf(t, "third")]) && left.moving === null, "the other two left in their order, nothing drawn moving", JSON.stringify(left));

    // The new page: the sample, the words, the place.
    const there = await shownFrame(t, other, pagePath(t, "sample"));
    t.check(Boolean(there), "the new page shows the sample");
    if (!there) return;
    t.check(await there.evaluate(() => document.querySelector("main")?.textContent.includes("独立交接")), "with the words");
    const theirs = await tabsOf(other);
    t.check(theirs.active === keyOf(t, "sample") && theirs.keys.length === 1, "the sample its one tab, active", JSON.stringify(theirs));
    t.check((await other.evaluate(() => location.search)) === "", "?handoff= gone from its address", other.url());
    t.check(decodeURIComponent(await other.evaluate(() => location.hash)) === `#${t.link()}`, "its # the sample's link", other.url());
    t.check((await records(other)).length === 0, "the record gone from the storage", JSON.stringify(await records(other)));
    const after = await placeOf(other);
    t.check(after && JSON.stringify(after.top) === JSON.stringify(before.top), "the same element at the window's top", JSON.stringify({ before, after }));
    let caret = null;
    t.check(await until(t, async () => { caret = await caretNow(there); return caret?.unit === before.unit && caret.offset === before.offset; }, 5000),
      "the caret in the same block, at the same offset", JSON.stringify({ before, caret }));
    t.check(pages.errors.length === 0, "no error on the new page", pages.errors.join(" | "));
    t.check(t.takeErrors().length === 0, "no page error");
  } finally {
    await pages.end();
  }
}

export async function windowHandoffRefused(t, helpers) {
  const { paragraph, other: otherWords } = helpers;
  const pages = watchPages(t);
  try {
    let { frame, ids } = await threeTabs(t, helpers);
    if (!frame) return;
    const sample = ids[keyOf(t, "sample")];
    // The server away: the words kept only on this computer.
    t.check(await caretIn(frame, otherWords, "阅读排版"), "the caret in a paragraph");
    await offlineIn(frame, true);
    await t.type("（离线移）");
    t.check(await until(t, () => frame.evaluate(() => document.documentElement.getAttribute("data-ge-save") === "offline"), 8000), "the page offline");
    await move(t.page, sample);
    t.check(await until(t, async () => (await moved(t.page)) !== null, 15000), "the move ended");
    t.check((await moved(t.page)) === "kept", "kept", String(await moved(t.page)));
    let told = await toastNow(t.page);
    t.check(told?.text.startsWith("先不移到新标签页：「") && told.text.includes("还有改动只留在这台电脑上"), "said: kept only on this computer", JSON.stringify(told));
    t.check(pages.born.length === 0, "nothing opened", String(pages.born.length));
    let tabs = await tabsOf(t.page);
    t.check(tabs.keys.length === 3 && tabs.active === keyOf(t, "sample") && tabs.moving === null, "the tab kept, active, not drawn moving", JSON.stringify(tabs));
    t.check((await records(t.page)).length === 0, "no record left");
    // Back online: its words written in.
    await offlineIn(frame, false);
    await frame.focus("main").catch(() => {});
    await t.combo("Control", "s");
    t.check(await until(t, async () => (await t.read()).includes("阅读排版（离线移）"), 15000), "back online: the words in the file");

    // A conflict card: the reader's words and the Agent's on the same words.
    frame = await shownFrame(t, t.page, pagePath(t, "sample"));
    t.check(await caretIn(frame, paragraph, "直接打开的独立"), "the caret in another paragraph");
    await offlineIn(frame, true);
    await t.type("网页");
    t.check(await until(t, () => frame.evaluate(() => document.documentElement.getAttribute("data-ge-save") === "offline"), 8000), "the page offline");
    await t.agentEdit((text) => text.replace("即可直接打开的独立 HTML。", "即可直接打开的单文件 HTML。"));
    await offlineIn(frame, false);
    await t.combo("Control", "s");
    t.check(await until(t, () => frame.evaluate(() => document.documentElement.getAttribute("data-ge-save") === "held" && Boolean(document.querySelector(".ge-conflict"))), 15000), "a conflict card on the page");
    await move(t.page, sample);
    t.check(await until(t, async () => (await moved(t.page)) !== null, 15000), "the move ended");
    t.check((await moved(t.page)) === "kept", "kept", String(await moved(t.page)));
    told = await toastNow(t.page);
    t.check(told?.text.startsWith("先不移到新标签页：「") && told.text.includes("卡片上的改动没定"), "said: changes on cards to settle", JSON.stringify(told));
    t.check(pages.born.length === 0, "nothing opened", String(pages.born.length));
    tabs = await tabsOf(t.page);
    t.check(tabs.keys.length === 3 && tabs.active === keyOf(t, "sample"), "the tab kept", JSON.stringify(tabs));
    t.check(await frame.evaluate(() => Boolean(document.querySelector(".ge-conflict"))), "the card still on its page");
    t.check(t.takeErrors().length === 0, "no page error");
  } finally {
    await pages.end();
  }
}

export async function windowHandoffTargetGone(t, helpers) {
  const pages = watchPages(t);
  try {
    const { frame, ids } = await threeTabs(t, helpers);
    if (!frame) return;
    // window.open opening nothing (a popup blocker): no hello within 8 s.
    await t.page.evaluate(() => { window.__realOpen = window.open; window.open = () => null; });
    const started = Date.now();
    await move(t.page, ids[keyOf(t, "sample")]);
    await t.sleep(1000);
    let tabs = await tabsOf(t.page);
    t.check(tabs.moving === ids[keyOf(t, "sample")] && tabs.keys.length === 3, "while it waits: the tab there, drawn moving", JSON.stringify(tabs));
    t.check(await t.page.evaluate((key) => document.querySelector(`.topbar .doc-tab[data-key="${CSS.escape(key)}"]`)?.classList.contains("closing") ?? null, keyOf(t, "sample")), "…in the strip too");
    t.check(await until(t, async () => (await moved(t.page)) !== null, 15000), "the move ended");
    t.check((await moved(t.page)) === "kept" && Date.now() - started >= 7500, "kept, after 8 s", `${await moved(t.page)} ${Date.now() - started}`);
    const told = await toastNow(t.page);
    t.check(told?.text.startsWith("新标签页没有打开，「") && told.text.includes("」留在这里。") && told.action === "在新标签页打开", "said, with 在新标签页打开", JSON.stringify(told));
    tabs = await tabsOf(t.page);
    t.check(tabs.keys.length === 3 && tabs.moving === null, "the tab kept", JSON.stringify(tabs));
    t.check((await records(t.page)).length === 0, "its record gone");
    t.check(pages.born.length === 0, "nothing opened", String(pages.born.length));

    // 在新标签页打开: the page opened this time, the tab moved.
    await t.page.evaluate(() => { window.open = window.__realOpen; });
    await t.page.evaluate(() => [...document.querySelectorAll(".toast button")].find((node) => node.textContent === "在新标签页打开")?.click());
    const opened = await pages.next();
    t.check(Boolean(opened), "在新标签页打开: a new page");
    t.check(await until(t, async () => (await tabsOf(t.page)).keys.length === 2, 40000), "…the tab moved to it", JSON.stringify(await tabsOf(t.page)));
    if (opened) t.check(Boolean(await shownFrame(t, opened, pagePath(t, "sample"))), "…which shows the sample");
    await t.page.bringToFront();

    // The new page closed after its hello, before its taken: the tab kept, said.
    await t.page.evaluate(() => { window.__galleryHandoff.times.taken = 6000; });
    const third = (await tabsOf(t.page)).ids[keyOf(t, "third")];
    await listen(t.page);
    await move(t.page, third);
    const gone = await pages.next();
    t.check(Boolean(gone), "a new page for third");
    t.check(await until(t, async () => (await heard(t.page)).some((one) => one.type === "hello"), 15000), "its hello heard");
    t.check(!(await heard(t.page)).some((one) => one.type === "taken"), "…not yet its taken");
    await gone?.close().catch(() => {});
    t.check(await until(t, async () => (await moved(t.page)) !== null, 15000), "the move ended");
    t.check((await moved(t.page)) === "kept", "kept", String(await moved(t.page)));
    t.check((await toastNow(t.page))?.text.startsWith("新标签页没能接管「"), "said: the new page did not take it", JSON.stringify(await toastNow(t.page)));
    tabs = await tabsOf(t.page);
    t.check(tabs.keys.includes(keyOf(t, "third")) && tabs.keys.length === 2 && tabs.moving === null, "third kept", JSON.stringify(tabs));
    t.check(t.takeErrors().length === 0, "no page error");
  } finally {
    await pages.end();
  }
}

export async function windowHandoffAgentWrite(t, helpers) {
  const { other: otherWords } = helpers;
  const pages = watchPages(t);
  try {
    const { frame, ids } = await threeTabs(t, helpers);
    if (!frame) return;
    t.check(await caretIn(frame, otherWords, "阅读排版"), "the caret in a paragraph");
    await t.type("（读者移前）");
    await move(t.page, ids[keyOf(t, "sample")], "gated");
    t.check(await until(t, () => t.page.evaluate(() => Boolean(window.__openAsked)), 15000), "handed over, the new page about to open");
    t.check((await t.read()).includes("阅读排版（读者移前）"), "the reader's words in the file");
    // The Agent writes the file now: a paragraph of its own.
    const agentWords = "Agent 在交接时写的一段。";
    await t.agentEdit((text) => text.replace(/(<p[^>]*>)([^<]*直接打开的独立 HTML。)/, (_, open, words) => `${open}${words}</p>\n<p>${agentWords}`));
    t.check((await t.read()).includes(agentWords), "the Agent's paragraph in the file");
    await t.page.evaluate(() => window.__letOpen());
    const other = await pages.next();
    t.check(Boolean(other), "the new page opened");
    if (!other) return;
    t.check(await until(t, async () => (await moved(t.page)) !== null, 40000), "the move ended");
    t.check((await moved(t.page)) === "moved", "moved", String(await moved(t.page)));
    t.check((await tabsOf(t.page)).keys.length === 2, "the tab closed as usual", JSON.stringify(await tabsOf(t.page)));
    const there = await shownFrame(t, other, pagePath(t, "sample"));
    t.check(Boolean(there), "the new page shows the sample");
    let text = "";
    t.check(Boolean(there) && await until(t, async () => (text = await there.evaluate(() => document.querySelector("main")?.textContent ?? "")).includes(agentWords) && text.includes("阅读排版（读者移前）"), 10000),
      "with the Agent's words and the reader's", text.slice(0, 200));
    const file = await t.read();
    t.check(file.includes(agentWords) && file.includes("阅读排版（读者移前）"), "both in the file, nothing written over");
    t.check(pages.errors.length === 0, "no error on the new page", pages.errors.join(" | "));
    t.check(t.takeErrors().length === 0, "no page error");
  } finally {
    await pages.end();
  }
}

// The page told it is the desktop app's window on Windows before its first script runs, with openWindow a stand-in: each call in
// window.__openWindow ([address, at]); it opens the address as a browser's tab when window.__openForReal is set; window.open
// counted in window.__windowOpens.
async function fakeDesktop(t) {
  await t.page.evaluateOnNewDocument(() => {
    if (window !== window.top) return;
    window.__openWindow = [];
    window.__windowOpens = 0;
    const real = window.open.bind(window);
    window.open = (...args) => { window.__windowOpens += 1; return real(...args); };
    window.galleryDesktop = {
      titleBar: "overlay", platform: "win32", setTitleBar() {},
      openWindow: async (address, at) => {
        window.__openWindow.push([address, at ?? null]);
        if (window.__openForReal) real(address, "_blank", "noopener");
        return true;
      },
    };
    const area = Object.assign(new EventTarget(), { visible: true, getTitlebarAreaRect: () => new DOMRect(0, 0, innerWidth - 137, 44) });
    Object.defineProperty(navigator, "windowControlsOverlay", { configurable: true, get: () => area });
  });
}

export async function windowHandoffDesktopOpen(t, helpers) {
  const pages = watchPages(t);
  try {
    await fakeDesktop(t);
    const { frame, ids } = await threeTabs(t, helpers);
    if (!frame) return;
    t.check(await t.page.evaluate(() => typeof window.galleryDesktop?.openWindow === "function"), "the desktop app's window, its shell with openWindow");
    // The row's 在新窗口中打开: openWindow with the workbench's whole address, no window.open.
    const row = await folderDocRow(t, "another");
    const at = await t.page.evaluate((row) => { const rect = document.querySelector(`${row} .row-title`).getBoundingClientRect(); return { x: rect.left + 12, y: rect.top + rect.height / 2 }; }, row);
    await t.page.mouse.click(at.x, at.y, { button: "right" });
    await t.page.waitForSelector(".menu-item", { timeout: 5000 });
    await t.page.evaluate(() => [...document.querySelectorAll(".menu-item")].find((item) => item.querySelector(".mi-label")?.textContent === "在新窗口中打开")?.click());
    t.check(await until(t, () => t.page.evaluate(() => window.__openWindow.length > 0), 5000), "openWindow asked");
    const asked = await t.page.evaluate(() => ({ calls: window.__openWindow.slice(), opens: window.__windowOpens, origin: location.origin, path: location.pathname }));
    const address = asked.calls[0]?.[0] ?? "";
    t.check(asked.calls.length === 1 && address.startsWith(`${asked.origin}${asked.path}#`) && decodeURIComponent(new URL(address).hash) === `#${t.link("another")}`,
      "…with the workbench's whole address, at another's link", JSON.stringify(asked));
    t.check(asked.opens === 0 && pages.born.length === 0, "no window.open, no page of the browser's", JSON.stringify({ opens: asked.opens, born: pages.born.length }));
    t.check((await tabsOf(t.page)).keys.length === 3, "the window's tabs as they were");

    // A tab moved to a new window: through openWindow, given the address with ?handoff= (the stand-in opening it as a browser's tab).
    await t.page.evaluate(() => { window.__openForReal = true; });
    await move(t.page, ids[keyOf(t, "third")], "desktop");
    const other = await pages.next();
    t.check(Boolean(other), "the new window opened through openWindow");
    t.check(await until(t, async () => (await moved(t.page)) !== null, 40000), "the move ended");
    t.check((await moved(t.page)) === "moved", "moved", String(await moved(t.page)));
    const calls = await t.page.evaluate(() => window.__openWindow.slice());
    t.check(calls.length === 2 && /\?handoff=[a-z2-7]{20}#/.test(calls[1][0]) && (await t.page.evaluate(() => window.__windowOpens)) === 0, "openWindow given the address with ?handoff=, window.open never called", JSON.stringify(calls));
    t.check(JSON.stringify((await tabsOf(t.page)).keys) === JSON.stringify([keyOf(t, "another"), keyOf(t, "sample")]), "third gone from this window", JSON.stringify(await tabsOf(t.page)));
    if (other) t.check(Boolean(await shownFrame(t, other, pagePath(t, "third"))), "the new window shows third");
    t.check(t.takeErrors().length === 0, "no page error");
  } finally {
    await pages.end();
  }
}
