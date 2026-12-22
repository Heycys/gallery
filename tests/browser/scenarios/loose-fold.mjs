import fs from "node:fs/promises";
import path from "node:path";
import { clickDocRow } from "./studio-places.mjs";

// previewTabsKept (the file-association plan's addition: a tab of a file looked at by itself kept with the window's tabs): in the desktop
// app's window (faked as doc-tabs-restore.mjs does) a picture opened in a tab beside a document is given to the shell with the tabs
// (saveTabs: kind file, key ~pv-<id>/<name>; before, the tab was dropped as the tabs were saved), is still a tab after a reload, comes
// back as the shell gives the tabs on a restart, and one whose grant was forgotten meanwhile is a grey tab saying so (not opened,
// nothing said "not found"). Its row is in the sidebar's 临时文件, folded by default since 0.5.2 (opened here first). This file held
// looseFold too (单独打开的文件 folded past ten behind 另外 N 个) until 0.5.2 made that section the list of recent files: tempFiles
// (./temp-files.mjs) holds it now.

const TEMP = '.section[data-section="temp-files"]';
const WINDOWS_BUTTONS = 137;

const write = async (file, data) => { await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, data); };

// A small picture (a gradient the page's canvas draws).
const drawPicture = (t) => t.page.evaluate(() => {
  const canvas = Object.assign(document.createElement("canvas"), { width: 96, height: 64 });
  const context = canvas.getContext("2d");
  const fill = context.createLinearGradient(0, 0, 96, 64);
  fill.addColorStop(0, "#a8d0c0");
  fill.addColorStop(1, "#e7a98f");
  context.fillStyle = fill;
  context.fillRect(0, 0, 96, 64);
  return canvas.toDataURL("image/png").split(",")[1];
}).then((data) => Buffer.from(data, "base64"));

async function fakeDesktop(t) {
  await t.page.evaluateOnNewDocument((buttons) => {
    if (window !== window.top) return;
    const saved = [];
    window.__tabsTest = { saved };
    let take = null;
    try {
      take = sessionStorage.getItem("test:take-tabs");
      sessionStorage.removeItem("test:take-tabs");
    } catch {}
    window.galleryDesktop = {
      titleBar: "overlay", platform: "win32", setTitleBar() {}, onCommand() { return () => {}; },
      saveTabs(tabs) { saved.push(JSON.parse(JSON.stringify(tabs))); return true; },
      takeTabs() { return Promise.resolve(take ? JSON.parse(take) : null); },
      onOpenAddress() { return () => {}; },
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

// The window's tabs as the kernel has them and as the strip draws them, the address, the missing page.
const state = (t) => t.page.evaluate(async () => {
  const { tabsStore } = await import("/src/workbench/app/state/tabs.ts");
  const now = tabsStore.get();
  return {
    keys: now.tabs.map((tab) => tab.target.slug),
    active: now.tabs.find((tab) => tab.id === now.active)?.target.slug ?? null,
    drawn: [...document.querySelectorAll(".topbar .doc-tab")].map((node) => ({ key: node.dataset.key, active: node.getAttribute("aria-selected") === "true", missing: node.classList.contains("missing") })),
    hash: decodeURIComponent(location.hash),
    missingPage: document.querySelector(".tab-missing")?.textContent ?? null,
    toasts: [...document.querySelectorAll(".toast")].map((node) => node.textContent).join(" | "),
  };
});
const say = (value) => JSON.stringify(value);

export async function previewTabsKept(t, { openHome, frameReady, workbenchPost }) {
  await fakeDesktop(t);
  await t.page.setViewport({ width: 1280, height: 800, deviceScaleFactor: 1 });
  t.newReport("one", "第一份");
  await openHome(t);
  const file = path.join(t.root, "preview-tab", "桌面", "截图 0412.png");
  await write(file, await drawPicture(t));
  const granted = await workbenchPost(t, "preview-open", { path: file });
  t.check(granted.status === 200 && /^pv-[a-z2-7]{26}$/.test(granted.body?.id ?? ""), "a picture granted", JSON.stringify(granted));
  const id = granted.body.id;
  const grantKey = `~${id}/截图 0412.png`;
  const docKey = `~${t.project}/${t.fileId("one")}`;
  await openHome(t);
  await t.page.evaluate(async (key) => (await import("/src/workbench/app/state/tree.ts")).openSection(key), "temp-files");
  const grantRow = `${TEMP} .row.preview-grant[data-id="${grantKey}"]`;
  await t.page.waitForSelector(grantRow, { timeout: 15000 });
  await clickDocRow(t, "one");
  await frameReady(t, "one");
  // A new tab for the picture (Ctrl+click on its row, as a second tab opens in the desktop app).
  await t.page.keyboard.down("Control");
  await t.page.click(grantRow);
  await t.page.keyboard.up("Control");
  t.check(await until(t, async () => (await state(t)).active === grantKey, 10000), "the picture opened in a tab beside the document", say(await state(t)));
  let now = await state(t);
  t.check(say(now.keys) === say([docKey, grantKey]), "two tabs: the document, the picture", say(now));

  // Given to the shell with the window's tabs: before, the picture's was dropped as the tabs were saved.
  t.check(await until(t, () => t.page.evaluate((keys) => {
    const last = window.__tabsTest.saved.at(-1);
    return last?.v === 1 && last.active === 1 && JSON.stringify(last.tabs.map((tab) => [tab.kind, tab.slug])) === JSON.stringify(keys);
  }, [["document", docKey], ["file", grantKey]]), 4000), "the shell given both tabs (saveTabs: a document, a file of the grant's key), the picture the active one", say(await t.page.evaluate(() => window.__tabsTest.saved.at(-1))));

  // A reload (F5): the same two tabs, the picture's still active.
  const kept = await t.page.evaluate(() => window.__tabsTest.saved.at(-1));
  await t.page.reload({ waitUntil: "load" });
  t.check(await until(t, async () => (await state(t)).active === grantKey, 15000), "reloaded: the picture's tab the active one", say(await state(t)));
  t.check(await until(t, async () => (await state(t)).drawn.length === 2 && (await state(t)).drawn.every((tab) => !tab.missing), 15000), "…the document's tab read back (its name from the sidebar)", say(await state(t)));
  now = await state(t);
  t.check(say(now.keys) === say([docKey, grantKey]) && now.drawn.length === 2 && now.drawn.every((tab) => !tab.missing), "…both tabs back, none grey", say(now));

  // The app started again: the tabs from the shell (takeTabs), the window's address the active tab's (the document's here, the picture's tab not the active one).
  await t.page.evaluate((tabs) => sessionStorage.setItem("test:take-tabs", JSON.stringify({ ...tabs, active: 0 })), kept);
  await t.blank();
  await t.page.goto(`${t.home().split("#")[0]}#${docKey}`, { waitUntil: "load" });
  await frameReady(t, "one");
  now = await state(t);
  t.check(say(now.keys) === say([docKey, grantKey]) && now.active === docKey, "restarted: the picture's tab came back beside the document, the document active", say(now));
  t.check(now.drawn.length === 2 && now.drawn.every((tab) => !tab.missing), "…the picture's tab not grey (its grant is still there)", say(now.drawn));
  await t.page.evaluate((key) => document.querySelector(`.topbar .doc-tab[data-key="${key}"]`).click(), grantKey);
  t.check(await until(t, () => t.page.evaluate(() => Boolean(document.querySelector('.file-view[data-kind="image"][data-state="ready"]'))), 10000), "…its tab clicked: the picture's file view", say(await state(t)));

  // Restarted with the picture's grant forgotten meanwhile: its tab is grey and says so, nothing opened in its stead, no "not found".
  const forgotten = await workbenchPost(t, "preview-forget", { id });
  t.check(forgotten.status === 200, "the grant forgotten", say(forgotten));
  await t.page.evaluate((tabs) => sessionStorage.setItem("test:take-tabs", JSON.stringify({ ...tabs, active: 1 })), kept);
  await t.blank();
  await t.page.goto(`${t.home().split("#")[0]}#~${id}`, { waitUntil: "load" });
  t.check(await until(t, async () => (await state(t)).missingPage !== null, 15000), "restarted with the grant forgotten, the window's address the picture's: its page says it is gone", say(await state(t)));
  now = await state(t);
  t.check(say(now.keys) === say([docKey, grantKey]) && now.active === grantKey, "…both tabs kept, the picture's the active one", say(now));
  t.check(now.drawn.find((tab) => tab.key === grantKey)?.missing === true && now.drawn.filter((tab) => tab.missing).length === 1, "…its tab grey, the other not", say(now.drawn));
  t.check(now.missingPage.includes("临时文件") && !/没有找到这个页面/.test(now.toasts), "…the page says it was taken off the sidebar's 临时文件; no \"没有找到这个页面\" said", say({ page: now.missingPage, toasts: now.toasts }));
}
