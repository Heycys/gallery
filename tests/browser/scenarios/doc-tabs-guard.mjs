// Tabs switched and closed with no words lost (src/workbench/app/state/tabGuard.ts, navigation.ts closeTab, state/tabs.ts noteLeft;
// docs/workbench.md "Closing a tab"). A browser is told it is the desktop app's window as its preload tells it (`window.galleryDesktop`:
// the title bar the page's, "overlay", on "win32"), with a stand-in for the preload's confirmClose (the window's dialog: what it was
// asked recorded, its answer as the scenario sets it); tabs opened through the workbench's own navigation module (one instance with the
// app's), clicked, closed by their ×.
// - docTabsGuard: switching. Words composing under an input method (CDP Input.imeSetComposition) as a tab is clicked (the frame
//   losing the focus ends the composition, as a reader's browser does) and as the tabs are cycled with the frame still focused (the
//   menu's Ctrl+Tab, TB4: the page hears nothing of it): what was composed in the file once, no letters left over, no dot on the
//   tab left. A CSV's field open with words typed in it as the tab is clicked: in the file, no dot.
// - docTabsGuardClose: closing the active tab. Its save on its way (the commit's answer held back): closed once it is in the file,
//   nothing asked. The server away: the words in the crash buffer, nothing asked, said with 重新打开, which opens it again and writes
//   them back; the crash buffer of a tab closed while not active left as it is, written back as it opens. The browser's storage
//   refusing as well: asked (lost), 取消 keeps the tab, its page and the words on it; 仍然关闭 closes it. A shell with no confirmClose:
//   the workbench's own dialog, the same words.
// - docTabsGuardAgent: a tab left with words only in the crash buffer, the Agent writing its file meanwhile, gone back to: the Agent's
//   words kept, the reader's in the file too (or on a card), nothing written over.
// - docTabsGuardReplace: the active tab closing (its save on its way) given another document by a plain click in the sidebar: the
//   close dropped, that document kept and shown, the tab drawn as before at once; its own × closes it afresh.
import fs from "node:fs/promises";
import path from "node:path";
import { addByCommand } from "./folder-sidebar.mjs";
import { open as openData, pressIn } from "./folder-data.mjs";
import { docRow } from "./folder-web.mjs";
import { clickDocRow } from "./studio-places.mjs";

const WINDOWS_BUTTONS = 137; // Windows: the three buttons' room at the right (doc-tabs-bar.mjs)

// The page told it is the desktop app's window on Windows before its first script runs, with confirmClose as a stand-in: the answer
// window.__confirmAnswer (false: 取消), each ask in window.__confirms. sessionStorage's test:no-confirm: a shell with none.
async function fakeDesktop(t) {
  await t.page.evaluateOnNewDocument((buttons) => {
    if (window !== window.top) return;
    let none = false;
    try { none = sessionStorage.getItem("test:no-confirm") === "1"; } catch {}
    window.__confirms = [];
    window.__confirmAnswer = false;
    window.galleryDesktop = {
      titleBar: "overlay", platform: "win32", setTitleBar() {},
      ...(none ? {} : { confirmClose: async (which) => { window.__confirms.push(which); return window.__confirmAnswer === true; } }),
    };
    const area = Object.assign(new EventTarget(), { visible: true, getTitlebarAreaRect: () => new DOMRect(0, 0, innerWidth - buttons, 44) });
    Object.defineProperty(navigator, "windowControlsOverlay", { configurable: true, get: () => area });
  }, WINDOWS_BUTTONS);
}

// A picture of the window (GALLERY_TEST_SHOTS=<folder>), its buttons drawn where Windows draws them.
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

// One of the workbench's navigation functions (state/navigation.ts), as Vite serves it.
const call = (t, name, ...args) => t.page.evaluate(async (name, args) => (await import("/src/workbench/app/state/navigation.ts"))[name](...args), name, args);
// The window's tabs: key, what it was left with, active; the tabs closing.
const tabsNow = (t) => t.page.evaluate(async () => {
  const { tabsStore, tabKey } = await import("/src/workbench/app/state/tabs.ts");
  const { closingStore } = await import("/src/workbench/app/state/tabGuard.ts");
  const { tabs, active } = tabsStore.get();
  return tabs.map((tab) => ({ id: tab.id, key: tabKey(tab.target), left: tab.left ?? null, active: tab.id === active, closing: closingStore.get().has(tab.id) }));
});
// The tab strip as drawn: each tab's key, dot, whether active.
const strip = (t) => t.page.evaluate(() => [...document.querySelectorAll(".topbar .doc-tab")].map((node) => ({
  key: node.dataset.key, active: node.getAttribute("aria-selected") === "true", closing: node.classList.contains("closing"),
  dot: node.querySelector(".doc-tab-dot")?.className.replace("doc-tab-dot", "").trim() ?? "",
})));
// The middle of the tab whose key is `key` (its × with `close`).
const tabPoint = (t, key, close = false) => t.page.evaluate((key, close) => {
  const tab = [...document.querySelectorAll(".topbar .doc-tab")].find((node) => node.dataset.key === key);
  const rect = (close ? tab?.querySelector(".doc-tab-close") : tab)?.getBoundingClientRect();
  return rect ? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 } : null;
}, key, close);
async function clickTab(t, key, close = false) {
  const point = await tabPoint(t, key, close);
  if (!point) return false;
  await t.page.mouse.move(point.x, point.y);
  await t.sleep(60);
  await t.page.mouse.click(point.x, point.y);
  return true;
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
// The frame shown (not the one loading beside it), once it is the page of `src` and editing; null when it is not within the time.
async function shownFrame(t, src, timeout = 15000) {
  let found = null;
  await until(t, async () => {
    found = null;
    for (const frame of t.page.frames()) {
      if (frame === t.page.mainFrame() || frame.isDetached()) continue;
      const element = await frame.frameElement().catch(() => null);
      if (!element || !(await element.evaluate((node, src) => node.isConnected && node.classList.contains("report-frame") && !node.hasAttribute("data-pending") && (!src || node.getAttribute("src")?.replace("?ahead", "") === src), src).catch(() => false))) continue;
      if (await frame.evaluate(() => Boolean(document.querySelector("[data-doc-ready]")) && document.documentElement.hasAttribute("data-ge-save")).catch(() => false)) found = frame;
    }
    return Boolean(found);
  }, timeout);
  return found;
}
// The shown frame (not one loading beside it) whose page has `selector`; null when there is none within the time.
async function frameWith(t, selector, timeout = 15000) {
  let found = null;
  await until(t, async () => {
    found = null;
    for (const each of t.page.frames()) {
      if (each === t.page.mainFrame() || each.isDetached()) continue;
      const element = await each.frameElement().catch(() => null);
      if (element && await element.evaluate((node) => node.isConnected && node.classList.contains("report-frame") && !node.hasAttribute("data-pending")).catch(() => false)
        && await each.evaluate((selector) => Boolean(document.querySelector(selector)), selector).catch(() => false)) found = each;
    }
    return Boolean(found);
  }, timeout);
  return found;
}
// One frame left (the page before gone).
async function settled(t) {
  await until(t, () => t.page.evaluate(() => document.querySelectorAll("iframe.report-frame:not([data-warm])").length <= 1), 6000);
}
const pagePath = (t, slug) => `/~${t.project}/generated/${t.fileId(slug)}.html`;

// The caret in the frame's text block holding `text`, right after `after` (as the harness's t.caret, in the frame).
async function caretIn(frame, text, after) {
  return frame.evaluate((text, after) => {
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
}
// The caret put in the shown page of `slug` as caretIn puts it, tried again while that page settles (it may load itself again a moment
// after it opened, on a file written just before): the frame, or null.
async function caretAt(t, slug, text, after) {
  let found = null;
  await until(t, async () => {
    const frame = await shownFrame(t, pagePath(t, slug), 3000);
    found = frame && (await caretIn(frame, text, after).catch(() => false)) ? frame : null;
    return Boolean(found);
  }, 10000);
  return found;
}
// The frame's commits failing as if the server could not be reached (true), or going through again.
const offlineIn = (frame, on) => frame.evaluate((on) => {
  window.__realFetch ??= window.fetch;
  window.fetch = on ? (url, init) => (String(url).includes("/__gallery/edit/commit") ? Promise.reject(new TypeError("Failed to fetch")) : window.__realFetch(url, init)) : window.__realFetch;
}, on);
// The frame's commits' answers held back (true) until let go (false): a save on its way.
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
// The frame's localStorage refusing every write (full), or taking them again.
const storageFullIn = (frame, on) => frame.evaluate((on) => {
  window.__realSetItem ??= Storage.prototype.setItem;
  Storage.prototype.setItem = on ? function setItem() { throw new DOMException("The quota has been exceeded.", "QuotaExceededError"); } : window.__realSetItem;
}, on);
// The words of the editor's crash buffers in this browser (every page of the workbench's origin shares the storage).
const buffered = (t) => t.page.evaluate(() => Object.keys(localStorage).filter((key) => key.includes(":pending:")).map((key) => localStorage.getItem(key)).join(""));
const toastNow = (t) => t.page.evaluate(() => {
  const node = document.querySelector(".toast.show");
  return node && node.getClientRects().length ? { text: node.textContent, action: node.querySelector("button")?.textContent ?? "" } : null;
});
// Letters composed one by one under an input method in the focused frame (as Microsoft Pinyin sends them): nothing chosen yet.
async function compose(t, letters) {
  const client = await t.page.createCDPSession();
  for (let at = 1; at <= letters.length; at += 1) {
    await client.send("Input.imeSetComposition", { text: letters.slice(0, at), selectionStart: at, selectionEnd: at });
    await t.sleep(40);
  }
  return client;
}
const count = (text, part) => text.split(part).length - 1;

export async function docTabsGuard(t, helpers) {
  const { openHome, waitFor, paragraph, other } = helpers;
  await fakeDesktop(t);
  await t.page.setViewport({ width: 1280, height: 800, deviceScaleFactor: process.env.GALLERY_TEST_SHOTS ? 2 : 1 });
  // A data folder with a CSV, its page opened first (folder-data.mjs open registers the folder and opens the workbench again).
  const folder = { root: path.join(t.root, "guarded"), id: null };
  await fs.mkdir(folder.root, { recursive: true });
  const csv = path.join(folder.root, "t.csv");
  await fs.writeFile(csv, "id,city\r\n1,上海\r\n2,北京\r\n");
  const txt = path.join(folder.root, "n.txt");
  await fs.writeFile(txt, "第一行\n第二行");
  t.newReport("another", "另一份报告");
  const data = await openData(t, helpers, folder, "t.csv");
  t.check(Boolean(data), "the CSV's page");
  if (!data) return;
  const csvKey = await t.page.evaluate((selector) => document.querySelector(selector)?.dataset.id ?? null, docRow(folder, "t.csv"));
  const key = (slug) => `~${t.project}/${t.fileId(slug)}`;
  // The CSV, another (its row in the sidebar clicked: the second tab's page replaced), the sample: three tabs.
  t.check(await call(t, "openReport", key("sample"), { intent: "new" }), "the sample in a new tab");
  let frame = await shownFrame(t, pagePath(t, "sample"));
  t.check(Boolean(frame), "the sample's page");
  await clickDocRow(t, "another");
  t.check(Boolean(await shownFrame(t, pagePath(t, "another"))), "another's page in its place");
  t.check(await call(t, "openReport", key("sample"), { intent: "new" }), "the sample in a third tab");
  frame = await shownFrame(t, pagePath(t, "sample"));
  await settled(t);
  t.check((await strip(t)).length === 3, "three tabs drawn", JSON.stringify(await strip(t)));

  // An input method composing in the sample as another tab is clicked: the frame loses the focus, the composition ends there with
  // what it showed (as a reader's browser ends it), its words in the file once, nothing left over, the tab left with no dot.
  t.check(await clickTab(t, key("sample")), "back to the sample's tab");
  frame = await shownFrame(t, pagePath(t, "sample"));
  await settled(t);
  t.check(Boolean(frame = await caretAt(t, "sample", paragraph, "直接打开的独立")), "the caret in a paragraph of the sample");
  let client = await compose(t, "zhong");
  const composing = await frame.evaluate(() => document.querySelector("main")?.textContent.includes("独立zhong"));
  t.check(composing, "the letters composing in the paragraph");
  t.check(await clickTab(t, key("another")), "another's tab clicked while composing");
  await client.detach().catch(() => {});
  t.check(Boolean(await shownFrame(t, pagePath(t, "another"))), "another shown");
  await settled(t);
  let text = await t.read();
  t.check(await until(t, async () => /独立\s?zhong\s?HTML/.test(text = await t.read()), 8000) && count(text, "zhong") === 1, "the composed letters in the file once, where they were composed", text.match(/独立[^<]{0,20}/)?.[0]);
  t.check(!(await buffered(t)).includes("zhong"), "…none of it left in the crash buffer");
  t.check((await strip(t)).find((tab) => tab.key === key("sample"))?.dot === "", "the tab left: no dot (all of it in the file)", JSON.stringify(await strip(t)));

  // Composing as the tabs are cycled with the frame focused all along (the menu's Ctrl+Tab takes the key before the page: the page
  // hears nothing but prepare-close): what was composed in the file once, not lost, no dot.
  t.check(await clickTab(t, key("sample")), "back to the sample");
  frame = await shownFrame(t, pagePath(t, "sample"));
  await settled(t);
  t.check(Boolean(frame = await caretAt(t, "sample", other, "阅读排版")), "the caret in another paragraph");
  client = await compose(t, "wen");
  t.check(await frame.evaluate(() => document.querySelector("main")?.textContent.includes("阅读排版wen")), "composing there");
  const cycled = await call(t, "cycleTab", -1);
  await client.detach().catch(() => {});
  t.check(cycled && Boolean(await shownFrame(t, pagePath(t, "another"))), "the next tab, as Ctrl+Tab goes");
  await settled(t);
  t.check(await until(t, async () => /阅读排版\s?wen/.test(text = await t.read()), 8000) && count(text, "wen") === count(t.original(), "wen") + 1, "composed as the tab went: in the file once", text.match(/阅读排版[^<]{0,12}/)?.[0]);
  t.check(!(await buffered(t)).includes("wen"), "…and not left in the crash buffer to be written again");
  t.check((await strip(t)).find((tab) => tab.key === key("sample"))?.dot === "", "no dot on the tab left", JSON.stringify(await strip(t)));

  // A CSV's field open with words typed, the tab clicked away: the words in the file, no dot.
  t.check(await clickTab(t, csvKey), "the CSV's tab");
  t.check(Boolean(await frameWith(t, '.dv-row[data-place="0"]')), "the CSV shown again");
  await settled(t);
  const dataFrame = await frameWith(t, '.dv-row[data-place="0"]');
  if (!dataFrame) return;
  const cell = '.dv-row[data-place="0"] .dv-cell[data-col="1"]';
  await pressIn(t, dataFrame, cell, { dx: 12 });
  t.check(await waitFor(t, () => dataFrame.evaluate((selector) => Boolean(document.querySelector(`${selector} .dv-editor`)), cell), 3000), "a cell's field open");
  await t.page.keyboard.press("End");
  await t.page.keyboard.type("浦东");
  await t.sleep(100);
  t.check(await clickTab(t, key("another")), "another's tab clicked with the field open");
  t.check(Boolean(await shownFrame(t, pagePath(t, "another"))), "another shown");
  await settled(t);
  t.check(await until(t, async () => (await fs.readFile(csv, "utf8")).includes("上海浦东"), 8000), "the field's words in the CSV", await fs.readFile(csv, "utf8"));
  await t.sleep(300);
  t.check((await strip(t)).find((tab) => tab.key === csvKey)?.dot === "", "no dot on the CSV's tab", JSON.stringify(await strip(t)));

  // A text file's page (CodeMirror) composing as the tabs are cycled: the composition is its page's own while it goes (it keeps
  // composing should the page stay: folderTextKept), so what was composed is kept in this browser, the tab left with the dot;
  // its tab again: the words back on the page, written in.
  await t.page.waitForSelector(docRow(folder, "n.txt"), { timeout: 10000 });
  const txtKey = await t.page.evaluate((selector) => document.querySelector(selector)?.dataset.id ?? null, docRow(folder, "n.txt"));
  t.check(Boolean(txtKey) && await call(t, "openReport", txtKey, { intent: "new" }), "the text file in a new tab");
  let textFrame = await frameWith(t, "[data-tv-editor] .cm-content");
  await settled(t);
  textFrame = await frameWith(t, "[data-tv-editor] .cm-content");
  t.check(Boolean(textFrame), "the text file's page");
  if (!textFrame) return;
  await textFrame.focus(".cm-content");
  await t.page.keyboard.down("Control");
  await t.page.keyboard.press("End");
  await t.page.keyboard.up("Control");
  client = await compose(t, "hang");
  t.check(await until(t, () => textFrame.evaluate(() => document.querySelector(".cm-content").textContent.includes("hang")), 3000), "composing at its end");
  const went = await call(t, "cycleTab", 1);
  await client.detach().catch(() => {});
  t.check(went, "the next tab, as Ctrl+Tab goes");
  await settled(t);
  t.check(await until(t, async () => (await strip(t)).find((tab) => tab.key === txtKey)?.dot === "warn", 6000), "the text file's tab left with the dot (kept on this computer)", JSON.stringify(await strip(t)));
  const keptText = () => t.page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith("gallery-text-kept:")).map((key) => localStorage.getItem(key)).join(""));
  t.check((await keptText()).includes("hang"), "…what was composed kept in this browser", (await keptText()).slice(0, 200));
  t.check(await clickTab(t, txtKey), "the text file's tab again");
  textFrame = await frameWith(t, "[data-tv-editor] .cm-content");
  await settled(t);
  textFrame = await frameWith(t, "[data-tv-editor] .cm-content");
  let shownText = "";
  t.check(Boolean(textFrame) && await until(t, async () => (shownText = await textFrame.evaluate(() => [...document.querySelectorAll(".cm-content .cm-line")].map((line) => line.textContent).join("\n") + " | " + (document.querySelector(".tv-conflicts")?.textContent ?? ""))).includes("hang"), 8000),
    "its words back on the page", shownText);
  let fileText = "";
  t.check(await until(t, async () => (fileText = await fs.readFile(txt, "utf8")) === "第一行\n第二行hang", 8000), "…written in, once", JSON.stringify(fileText));
  t.check(await until(t, async () => !(await keptText()).includes("hang") && (await strip(t)).every((tab) => !tab.dot), 6000), "nothing kept left, no dot", JSON.stringify(await strip(t)));
  t.check(t.takeErrors().length === 0, "no page error");
}

// The window opened with the sample's and another's tabs (another first, the sample active): `key` names them.
async function twoTabs(t, helpers) {
  await helpers.openHome(t);
  await clickDocRow(t, "another");
  t.check(Boolean(await shownFrame(t, pagePath(t, "another"))), "another's page");
  const key = (slug) => `~${t.project}/${t.fileId(slug)}`;
  t.check(await call(t, "openReport", key("sample"), { intent: "new" }), "the sample in a new tab");
  const frame = await shownFrame(t, pagePath(t, "sample"));
  await settled(t);
  return { key, frame };
}
// The sample opened in a new tab again (after its tab was closed), its page: the shown frame.
async function sampleAgain(t, key) {
  t.check(await call(t, "openReport", key("sample"), { intent: "new" }), "the sample in a new tab again");
  const frame = await shownFrame(t, pagePath(t, "sample"));
  await settled(t);
  return frame;
}
const confirms = (t) => t.page.evaluate(() => window.__confirms.slice());

export async function docTabsGuardClose(t, helpers) {
  const { paragraph, other } = helpers;
  await fakeDesktop(t);
  await t.page.setViewport({ width: 1280, height: 800, deviceScaleFactor: process.env.GALLERY_TEST_SHOTS ? 2 : 1 });
  await mood(t, "light");
  t.newReport("another", "另一份报告");
  let { key, frame } = await twoTabs(t, helpers);
  t.check(Boolean(frame) && (await strip(t)).length === 2, "two tabs, the sample's active", JSON.stringify(await strip(t)));

  // Its save on its way (the commit's answer held back): the close waits for it, the tab drawn closing meanwhile; closed once the
  // words are in the file, nothing asked, nothing said.
  t.check(Boolean(frame = await caretAt(t, "sample", paragraph, "直接打开的独立")), "the caret in a paragraph");
  await holdIn(frame, true);
  await t.type("（关时在途）");
  t.check(await until(t, () => frame.evaluate(() => window.__heldAnswers?.length > 0), 8000), "a commit on its way, its answer held");
  t.check(await clickTab(t, key("sample"), true), "its × pressed");
  await t.sleep(1500);
  let tabs = await tabsNow(t);
  t.check(tabs.length === 2 && tabs.find((tab) => tab.key === key("sample"))?.closing && (await strip(t)).find((tab) => tab.key === key("sample"))?.closing,
    "while the save is on its way: the tab still there, drawn closing", JSON.stringify({ tabs, strip: await strip(t) }));
  await shoot(t, "win-light-tab-closing");
  await holdIn(frame, false);
  t.check(await until(t, async () => (await tabsNow(t)).length === 1, 8000), "the answer heard: closed");
  t.check((await t.read()).includes("独立（关时在途）"), "the words in the file");
  t.check((await confirms(t)).length === 0 && !(await toastNow(t))?.text.includes("还有修改"), "nothing asked, nothing said", JSON.stringify({ asked: await confirms(t), toast: await toastNow(t) }));
  t.check(!(await buffered(t)).includes("关时在途"), "nothing of it left in the crash buffer");

  // The server away: the words in the crash buffer (kept on this computer), the tab closed with nothing asked, said with 重新打开,
  // which opens it again in a new tab and writes them back.
  frame = await sampleAgain(t, key);
  t.check(Boolean(frame = await caretAt(t, "sample", other, "阅读排版")), "the caret in another paragraph");
  await offlineIn(frame, true);
  await t.type("（离线关）");
  t.check(await until(t, () => frame.evaluate(() => document.documentElement.getAttribute("data-ge-save") === "offline"), 8000), "the page offline");
  t.check(await clickTab(t, key("sample"), true), "its × pressed");
  t.check(await until(t, async () => (await tabsNow(t)).length === 1, 8000), "closed");
  let told = null;
  t.check(await until(t, async () => (told = await toastNow(t))?.text.includes("还有修改没写进文件，留在这台电脑上"), 4000) && told.text.includes("sample") && told.action === "重新打开",
    "said: the words kept on this computer, with 重新打开", JSON.stringify(told));
  t.check((await confirms(t)).length === 0, "nothing asked", JSON.stringify(await confirms(t)));
  t.check((await buffered(t)).includes("（离线关）") && !(await t.read()).includes("（离线关）"), "the words in the crash buffer, not the file");
  await shoot(t, "win-light-closed-kept");
  await mood(t, "dark");
  await shoot(t, "win-dark-closed-kept");
  await mood(t, "light");
  await t.page.evaluate(() => [...document.querySelectorAll(".toast button")].find((node) => node.textContent === "重新打开")?.click());
  t.check(await until(t, async () => (await tabsNow(t)).length === 2 && (await tabsNow(t)).find((tab) => tab.active)?.key === key("sample"), 8000), "重新打开: the sample in a new tab", JSON.stringify(await tabsNow(t)));
  frame = await shownFrame(t, pagePath(t, "sample"));
  t.check(await until(t, async () => (await t.read()).includes("阅读排版（离线关）"), 15000), "opened again: the words written back");

  // A tab not active closed: its crash buffer left as it is, written back as the file opens again.
  await settled(t);
  t.check(Boolean(frame = await caretAt(t, "sample", "独立（关时在途）", "（关时在途）")), "the caret after the words written before");
  await offlineIn(frame, true);
  await t.type("（不活动关）");
  t.check(await until(t, () => frame.evaluate(() => document.documentElement.getAttribute("data-ge-save") === "offline"), 8000), "the page offline");
  t.check(await clickTab(t, key("another")), "another's tab clicked");
  t.check(Boolean(await shownFrame(t, pagePath(t, "another"))), "another shown");
  t.check(await until(t, async () => (await strip(t)).find((tab) => tab.key === key("sample"))?.dot === "warn", 6000), "the sample's tab left with a dot (kept on this computer)", JSON.stringify(await strip(t)));
  t.check(await clickTab(t, key("sample"), true), "the × of the sample's tab (not active) pressed");
  t.check(await until(t, async () => (await tabsNow(t)).length === 1, 4000), "closed at once");
  t.check(await until(t, async () => (await toastNow(t))?.text.includes("还有修改没写进文件"), 3000), "said, as the tab goes", JSON.stringify(await toastNow(t)));
  await t.sleep(800);
  t.check((await buffered(t)).includes("（不活动关）") && !(await t.read()).includes("（不活动关）"), "its crash buffer still there, untouched");
  await clickDocRow(t, "sample");
  t.check(Boolean(await shownFrame(t, pagePath(t, "sample"))), "the sample opened again (in the one tab)");
  t.check(await until(t, async () => (await t.read()).includes("（关时在途）（不活动关）"), 15000), "its words written back");

  // The browser's storage refusing as well as the server: words in neither. Asked (lost): 取消 keeps the tab, its page and the
  // words on it; asked again, 仍然关闭 closes it.
  ({ key, frame } = await twoTabs(t, helpers));
  t.check(Boolean(frame = await caretAt(t, "sample", "折叠内容块", "折叠内容块")), "the caret in a paragraph");
  await frame.evaluate(() => { document.querySelector("main").dataset.testMark = "same"; });
  await offlineIn(frame, true);
  await storageFullIn(frame, true);
  await t.type("（存不下关）");
  await t.sleep(400);
  t.check(await clickTab(t, key("sample"), true), "its × pressed");
  t.check(await until(t, async () => (await confirms(t)).length === 1, 8000), "asked", JSON.stringify(await confirms(t)));
  t.check(JSON.stringify(await confirms(t)) === '["lost"]', "asked as lost (the words in neither)", JSON.stringify(await confirms(t)));
  await t.sleep(300);
  tabs = await tabsNow(t);
  t.check(tabs.length === 2 && tabs.find((tab) => tab.active)?.key === key("sample") && !tabs.some((tab) => tab.closing), "取消: the tab kept, active, no longer closing", JSON.stringify(tabs));
  t.check(await frame.evaluate(() => document.querySelector("main")?.dataset.testMark === "same" && document.querySelector("main").textContent.includes("折叠内容块（存不下关）")).catch(() => false),
    "…its page the same one, the words still on it");
  t.check(!(await toastNow(t))?.text.includes("还有修改没写进文件"), "nothing said of words kept");
  await t.page.evaluate(() => { window.__confirmAnswer = true; });
  t.check(await clickTab(t, key("sample"), true), "its × pressed again");
  t.check(await until(t, async () => (await tabsNow(t)).length === 1, 8000), "仍然关闭: closed");
  t.check(JSON.stringify(await confirms(t)) === '["lost","lost"]', "asked once more", JSON.stringify(await confirms(t)));

  // A shell with no confirmClose (an app older than its workbench): the workbench's own dialog, the same words.
  await t.page.evaluate(() => sessionStorage.setItem("test:no-confirm", "1"));
  ({ key, frame } = await twoTabs(t, helpers));
  t.check(await t.page.evaluate(() => typeof window.galleryDesktop.confirmClose === "undefined"), "the shell has no confirmClose");
  t.check(Boolean(frame = await caretAt(t, "sample", "折叠内容块", "折叠内容块")), "the caret in a paragraph");
  await offlineIn(frame, true);
  await storageFullIn(frame, true);
  await t.type("（对话框）");
  await t.sleep(400);
  t.check(await clickTab(t, key("sample"), true), "its × pressed");
  const dialog = () => t.page.evaluate(() => {
    const node = document.querySelector('.dialog[role="alertdialog"]');
    return node ? { title: node.querySelector(".dialog-title")?.textContent, message: node.querySelector(".dialog-message")?.textContent, buttons: [...node.querySelectorAll(".dialog-btn")].map((button) => button.textContent) } : null;
  });
  t.check(await until(t, async () => Boolean(await dialog()), 8000), "the workbench's dialog");
  const shown = await dialog();
  t.check(shown?.title === "还有修改没存进文件" && shown.message?.startsWith("刚改的字还没写进文件，也没有存在这台电脑上。") && JSON.stringify(shown.buttons) === '["取消","仍然关闭"]',
    "…the window's words, 取消 and 仍然关闭", JSON.stringify(shown));
  await shoot(t, "win-light-close-dialog");
  await mood(t, "dark");
  await shoot(t, "win-dark-close-dialog");
  await mood(t, "light");
  await t.page.evaluate(() => [...document.querySelectorAll(".dialog-btn")].find((node) => node.textContent === "取消").click());
  await t.sleep(300);
  t.check((await tabsNow(t)).length === 2 && !(await dialog()), "取消: the tab kept");
  t.check(await clickTab(t, key("sample"), true), "its × pressed again");
  t.check(await until(t, async () => Boolean(await dialog()), 8000), "asked again");
  await t.page.evaluate(() => [...document.querySelectorAll(".dialog-btn")].find((node) => node.textContent === "仍然关闭").click());
  t.check(await until(t, async () => (await tabsNow(t)).length === 1, 8000), "仍然关闭: closed");
  await t.page.evaluate(() => sessionStorage.removeItem("test:no-confirm"));
  t.check(t.takeErrors().length === 0, "no page error");
}

export async function docTabsGuardAgent(t, helpers) {
  const { other } = helpers;
  await fakeDesktop(t);
  await t.page.setViewport({ width: 1280, height: 800 });
  t.newReport("another", "另一份报告");
  const { key } = await twoTabs(t, helpers);
  let frame = null;

  // The sample's tab left with words only in the crash buffer (the server away): a dot.
  t.check(Boolean(frame = await caretAt(t, "sample", other, "阅读排版")), "the caret in a paragraph");
  await offlineIn(frame, true);
  await t.type("（读者的）");
  t.check(await until(t, () => frame.evaluate(() => document.documentElement.getAttribute("data-ge-save") === "offline"), 8000), "the page offline");
  t.check(await clickTab(t, key("another")), "another's tab clicked");
  t.check(Boolean(await shownFrame(t, pagePath(t, "another"))), "another shown");
  t.check(await until(t, async () => (await strip(t)).find((tab) => tab.key === key("sample"))?.dot === "warn", 6000), "the sample's tab left with a dot", JSON.stringify(await strip(t)));
  t.check((await buffered(t)).includes("（读者的）") && !(await t.read()).includes("（读者的）"), "the words in the crash buffer alone");

  // The Agent writes the sample meanwhile: another paragraph, and the one the reader typed in.
  const ownWords = "Agent 写的新段落。";
  await t.agentEdit((text) => text.replace(/(<p[^>]*>)([^<]*直接打开的独立 HTML。)/, (_, open, words) => `${open}${words}</p>\n<p>${ownWords}`));
  await t.sleep(400);
  const written = await t.read();
  t.check(written.includes(ownWords), "the Agent's paragraph in the file");

  // Back to the tab: the Agent's words kept, the reader's written in beside them (or on a card): nothing written over.
  t.check(await clickTab(t, key("sample")), "back to the sample's tab");
  const back = await shownFrame(t, pagePath(t, "sample"));
  t.check(Boolean(back), "the sample shown again");
  let text = "";
  const done = await until(t, async () => {
    text = await t.read();
    const card = await back.evaluate(() => [...document.querySelectorAll(".ge-conflict")].map((node) => node.textContent).join(" ")).catch(() => "");
    return text.includes(ownWords) && (text.includes("阅读排版（读者的）") || card.includes("（读者的）"));
  }, 15000);
  t.check(done, "the Agent's words kept, the reader's written back beside them (or on a card)", text.match(/阅读排版[^<]{0,12}/)?.[0]);
  t.check(text.includes(ownWords), "nothing of the Agent's written over");
  await settled(t);
  t.check((await strip(t)).every((tab) => tab.dot !== "warn"), "no dot left once it is shown", JSON.stringify(await strip(t)));
  t.check(t.takeErrors().length === 0, "no page error");
}

// The active tab's × pressed while its save is on its way (the tab drawn closing), the reader then opening another document from the
// sidebar (a plain click: a replace, which lands in the active tab, the one closing): the close dropped once the tab shows the other
// document, that document kept in the tab and shown, the tab drawn as before at once and nothing asked; the sample's words in its
// file; the other document's words typed and its own × closing it afresh (review of TB5: before, the close went on and took the
// document the reader had just opened away).
export async function docTabsGuardReplace(t, helpers) {
  const { paragraph } = helpers;
  await fakeDesktop(t);
  await t.page.setViewport({ width: 1280, height: 800 });
  t.newReport("another", "另一份报告");
  t.newReport("third", "第三份报告");
  let { key, frame } = await twoTabs(t, helpers);
  t.check(Boolean(frame = await caretAt(t, "sample", paragraph, "直接打开的独立")), "the caret in a paragraph of the sample");
  await holdIn(frame, true);
  await t.type("（关时换走）");
  t.check(await until(t, () => frame.evaluate(() => window.__heldAnswers?.length > 0), 8000), "a commit on its way, its answer held");
  t.check(await clickTab(t, key("sample"), true), "the sample's × pressed");
  await t.sleep(250);
  let tabs = await tabsNow(t);
  t.check(tabs.find((tab) => tab.key === key("sample"))?.closing === true, "the sample's tab drawn closing", JSON.stringify(tabs));

  // A plain click in the sidebar: third in the tab closing.
  await clickDocRow(t, "third");
  const third = await shownFrame(t, pagePath(t, "third"));
  t.check(Boolean(third), "third's page shown");
  tabs = await tabsNow(t);
  t.check(tabs.length === 2 && tabs.some((tab) => tab.key === key("third") && tab.active && !tab.closing) && !tabs.some((tab) => tab.key === key("sample")),
    "third in the tab, active, drawn as before (the sample gone from it)", JSON.stringify(tabs));
  // Past the close's wait (5 s): still there, still shown.
  await t.sleep(6000);
  tabs = await tabsNow(t);
  t.check(tabs.length === 2 && tabs.some((tab) => tab.key === key("third") && tab.active && !tab.closing), "past the close's wait: third still open and shown", JSON.stringify(tabs));
  t.check((await strip(t)).some((tab) => tab.key === key("third") && tab.active && !tab.closing), "…drawn so in the strip", JSON.stringify(await strip(t)));
  t.check(Boolean(await shownFrame(t, pagePath(t, "third"), 3000)), "its page still the one shown");
  t.check((await confirms(t)).length === 0, "nothing asked", JSON.stringify(await confirms(t)));
  t.check(await until(t, async () => (await t.read()).includes("独立（关时换走）"), 8000), "the sample's words in its file");

  // Words in third, then its own ×: written, closed afresh.
  t.check(Boolean(frame = await caretAt(t, "third", "第三份报告", "第三份报告")), "the caret in third");
  await t.type("（第三份的字）");
  t.check(await until(t, async () => (await t.read("third")).includes("（第三份的字）"), 8000), "third's words in its file");
  t.check(await clickTab(t, key("third"), true), "third's × pressed");
  t.check(await until(t, async () => (await tabsNow(t)).length === 1, 8000), "closed", JSON.stringify(await tabsNow(t)));
  tabs = await tabsNow(t);
  t.check(tabs[0]?.key === key("another") && tabs[0]?.active, "another left, shown", JSON.stringify(tabs));
  t.check((await confirms(t)).length === 0, "nothing asked");
  t.check(t.takeErrors().length === 0, "no page error");
}
