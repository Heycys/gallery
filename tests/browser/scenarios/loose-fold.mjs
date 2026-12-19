import fs from "node:fs/promises";
import path from "node:path";
import { clickDocRow } from "./studio-places.mjs";

// looseFold (the file-association plan's FA7, docs/workbench.md "The sidebar"; src/workbench/app/features/sidebar/SidebarLoose.tsx, looseFold.ts),
// in the real browser: seven Gallery documents opened by themselves (`gallery new` of files in no added folder) and five pictures looked
// at by themselves (a grant each, POST workspace/preview-open) are twelve rows under 单独打开的文件. Folded: the first ten (the seven
// documents by name, then the first three pictures in the order they were opened) and a row 另外 2 个; a click on it (and Enter on it)
// opens all twelve and the row becomes 收起, which folds them again; the fold survives the section shut and opened; a reload folds again.
// The twelfth looked at (its address, #~pv-<id>): folded, it is shown after the first ten, the row behind says 另外 1 个. A document and
// a picture whose files are gone are last, so folded they are what the row hides; nothing is forgotten by this: all twelve are there
// opened, the picture whose file is gone dimmed as before, and a grant goes only by its own 从侧边栏移除 (its route here).
// previewTabsKept (the same plan's addition: a tab of a file looked at by itself kept with the window's tabs): in the desktop app's window
// (faked as doc-tabs-restore.mjs does) a picture opened in a tab beside a document is given to the shell with the tabs (saveTabs: kind
// file, key ~pv-<id>/<name>; before, the tab was dropped as the tabs were saved), is still a tab after a reload, comes back as the
// shell gives the tabs on a restart, and one whose grant was forgotten meanwhile is a grey tab saying so (not opened, nothing said
// "not found").
// GALLERY_TEST_SHOTS=<folder>: pictures (light and dark, 1280×900, 2x) of the section folded, opened, and with the twelfth looked at.

const LOOSE = '.section[data-section="loose-files"]';
const WINDOWS_BUTTONS = 137;

const write = async (file, data) => { await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, data); };
const exists = (file) => fs.stat(file).then(() => true, () => false);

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

async function shoot(t, name) {
  const shots = process.env.GALLERY_TEST_SHOTS;
  if (!shots) return;
  await fs.mkdir(shots, { recursive: true });
  await t.page.mouse.move(1270, 890);
  await t.sleep(300);
  for (const scheme of ["light", "dark"]) {
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }, { name: "prefers-reduced-motion", value: "reduce" }]);
    await t.sleep(400);
    await t.page.screenshot({ path: path.join(shots, `loose-fold-${name}-${scheme}.png`), captureBeyondViewport: false });
  }
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }, { name: "prefers-reduced-motion", value: "reduce" }]);
}

export async function looseFold(t, { openHome, waitFor, workbenchPost }) {
  const shots = process.env.GALLERY_TEST_SHOTS || null;
  await t.page.setViewport({ width: 1280, height: 900, deviceScaleFactor: shots ? 2 : 1 });
  await openHome(t);
  const place = path.join(t.root, "loose-fold");
  const picture = await drawPicture(t);
  const docs = [];
  await fs.mkdir(path.join(place, "notes"), { recursive: true });
  for (let n = 1; n <= 7; n += 1) {
    const file = path.join(place, "notes", `笔记${String(n).padStart(2, "0")}.html`);
    t.gallery("new", file, `笔记 ${n}`);
    docs.push(file);
  }
  const pictures = [];
  const granted = [];
  for (let n = 1; n <= 5; n += 1) {
    const file = path.join(place, "pics", `图${n}.png`);
    await write(file, picture);
    const answer = await workbenchPost(t, "preview-open", { path: file });
    t.check(answer.status === 200 && /^pv-[a-z2-7]{26}$/.test(answer.body?.id ?? ""), `picture ${n} granted`, JSON.stringify(answer));
    pictures.push(file);
    granted.push(answer.body?.id);
  }
  await openHome(t);

  // The rows of the section as drawn, in order: what each is, its path (a document's file name, a picture's full path), its words.
  const rows = () => t.page.evaluate((loose) => [...document.querySelectorAll(`${loose} .tree .row`)].map((row) => ({
    kind: row.classList.contains("loose-fold") ? "fold" : row.classList.contains("preview-grant") ? "grant" : "doc",
    path: row.dataset.path ?? null,
    text: row.querySelector(".row-title")?.textContent ?? "",
    selected: row.classList.contains("selected"),
    expanded: row.getAttribute("aria-expanded"),
    more: row.dataset.more ?? null,
    dim: row.classList.contains("entry-dim"),
  })), LOOSE);
  const names = (list) => list.map((row) => (row.kind === "grant" ? row.text : row.kind === "doc" ? row.text : `[${row.text}]`));
  const sayRows = async () => JSON.stringify(names(await rows()));
  const docNames = docs.map((file, index) => `笔记${String(index + 1).padStart(2, "0")}`);
  const grantNames = pictures.map((file) => path.basename(file));
  const folded = [...docNames, ...grantNames.slice(0, 3), "[另外 2 个]"];
  t.check(await waitFor(t, async () => (await rows()).length === 11, 15000), "twelve loose files: eleven rows drawn folded (ten and the row 另外 2 个)", await sayRows());
  t.check(JSON.stringify(names(await rows())) === JSON.stringify(folded), "folded: the seven documents by name, the first three pictures in the order opened, then 另外 2 个", await sayRows());
  const more = (await rows()).at(-1);
  t.check(more.kind === "fold" && more.expanded === "false" && more.more === "2", "the row behind: 另外 2 个, not opened", JSON.stringify(more));
  t.check(await t.page.evaluate((loose) => {
    const row = document.querySelector(`${loose} .row.loose-fold`);
    return Boolean(row) && row.getAttribute("role") === "button" && row.tabIndex === 0 && !row.querySelector(".row-actions") && row.offsetHeight === document.querySelector(`${loose} .row.preview-grant`).offsetHeight;
  }, LOOSE), "…a button, reached by the keyboard, no buttons at its end, as tall as the other rows");
  await shoot(t, "folded");

  // 另外 2 个: all twelve, then 收起.
  await t.page.evaluate((loose) => document.querySelector(`${loose} .row.loose-fold`).click(), LOOSE);
  t.check(await waitFor(t, async () => (await rows()).length === 13, 5000), "a click on 另外 2 个: all twelve rows and a row more", await sayRows());
  const opened = await rows();
  t.check(JSON.stringify(names(opened)) === JSON.stringify([...docNames, ...grantNames, "[收起]"]), "…the twelve in their order, then 收起", await sayRows());
  t.check(opened.at(-1).expanded === "true" && opened.at(-1).more === "0", "…the last row says it is open", JSON.stringify(opened.at(-1)));
  await shoot(t, "opened");
  // The fold survives the section shut and opened again.
  await t.page.evaluate((loose) => document.querySelector(`${loose} .sec-toggle`).click(), LOOSE);
  t.check(await waitFor(t, async () => (await rows()).length === 0, 3000), "the section shut: no rows");
  await t.page.evaluate((loose) => document.querySelector(`${loose} .sec-toggle`).click(), LOOSE);
  t.check(await waitFor(t, async () => (await rows()).length === 13, 5000), "…opened again: still all twelve", await sayRows());
  await t.page.evaluate((loose) => document.querySelector(`${loose} .row.loose-fold`).click(), LOOSE);
  t.check(await waitFor(t, async () => (await rows()).length === 11, 5000), "收起: folded again", await sayRows());

  // The keyboard: Enter on the row opens, Enter on the row it became folds.
  await t.page.evaluate((loose) => document.querySelector(`${loose} .row.loose-fold`).focus(), LOOSE);
  await t.page.keyboard.press("Enter");
  t.check(await waitFor(t, async () => (await rows()).length === 13, 5000), "Enter on 另外 2 个: all twelve", await sayRows());
  await t.page.evaluate((loose) => document.querySelector(`${loose} .row.loose-fold`).focus(), LOOSE);
  await t.page.keyboard.press(" ");
  t.check(await waitFor(t, async () => (await rows()).length === 11, 5000), "Space on 收起: folded again", await sayRows());

  // Nothing is shown by a click that is not the row's: the documents' rows still open their documents.
  t.check((await rows()).filter((row) => row.kind === "doc").length === 7 && (await rows()).filter((row) => row.kind === "grant").length === 3, "…seven documents' rows and three pictures' rows");

  // The twelfth looked at: opened by its address, shown folded as well.
  await t.page.goto(`${new URL(t.home()).origin}/#~${granted[4]}`, { waitUntil: "load" });
  await t.page.waitForSelector(`${LOOSE} .row`, { timeout: 20000 });
  t.check(await waitFor(t, async () => (await rows()).some((row) => row.selected), 15000), "the fifth picture opened by its address: its row the current one", await sayRows());
  const looked = await rows();
  t.check(JSON.stringify(names(looked)) === JSON.stringify([...docNames, ...grantNames.slice(0, 3), grantNames[4], "[另外 1 个]"]), "…folded: the first ten, it after them, 另外 1 个 behind", await sayRows());
  t.check(looked.find((row) => row.selected)?.text === grantNames[4], "…the one looked at is the selected row");
  await shoot(t, "current");
  await t.page.evaluate((loose) => document.querySelector(`${loose} .row.loose-fold`).click(), LOOSE);
  t.check(await waitFor(t, async () => (await rows()).length === 13, 5000), "…another click: all twelve", await sayRows());

  // Their files gone: a document and a picture. The ones not there are last, so folded they are the two behind the row; nothing forgotten.
  await fs.rm(docs[1]);
  await fs.rm(pictures[0]);
  await openHome(t);
  const order = [docNames[0], ...docNames.slice(2), ...grantNames.slice(1), docNames[1], grantNames[0]];
  t.check(await waitFor(t, async () => (await rows()).length === 11, 15000), "two files gone, a reload: folded to eleven rows again", await sayRows());
  t.check(JSON.stringify(names(await rows())) === JSON.stringify([...order.slice(0, 10), "[另外 2 个]"]), "…the ten that are there first, the two gone behind the row", await sayRows());
  await t.page.evaluate((loose) => document.querySelector(`${loose} .row.loose-fold`).click(), LOOSE);
  t.check(await waitFor(t, async () => (await rows()).length === 13, 5000), "opened: all twelve", await sayRows());
  const all = await rows();
  t.check(JSON.stringify(names(all)) === JSON.stringify([...order, "[收起]"]), "…the document gone and the picture gone the last two, the others in their order", await sayRows());
  t.check(all.at(-2).dim === true && all.at(-3).dim === false, "…the picture gone dimmed (the document's row as it was before)", JSON.stringify(all.slice(-3)));
  t.check(await exists(docs[0]) && await exists(pictures[1]), "no file touched by the fold");
  const forgotten = await workbenchPost(t, "preview-forget", { id: granted[0] });
  t.check(forgotten.status === 200, "a grant is forgotten only by its own menu (here by its route): 200", JSON.stringify(forgotten));
  t.check(await waitFor(t, async () => (await rows()).length === 12, 8000), "…and its row goes: eleven rows and 收起 (eleven are still more than ten)", await sayRows());
}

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
  const grantRow = `${LOOSE} .row.preview-grant[data-id="${grantKey}"]`;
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
  t.check(now.missingPage.includes("单独打开的文件") && !/没有找到这个页面/.test(now.toasts), "…the page says it was taken off the sidebar's 单独打开的文件; no \"没有找到这个页面\" said", say({ page: now.missingPage, toasts: now.toasts }));
}
