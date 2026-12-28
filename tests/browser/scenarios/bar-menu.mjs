// The right click of the top bar's empty part and a closed tab opened again (0.5.5, the owner's: 顶栏空白处右键支持出现选项卡，里面有一些常见的选项，
// 例如重新打开关闭的标签页等; src/workbench/app/features/topbar/barMenu.tsx, state/closedTabs.ts, state/reopenTab.ts; docs/workbench.md
// "The top bar's blank" and "Closed tabs opened again"). A folder of Markdown documents of some length.
// - barBlankMenu: a browser. The same four entries in the same order whatever is open (the owner's, 0.5.5: 重新打开标签页, 关闭其他标签页, a line,
//   新标签页…, 向右分屏…, 就这些), what cannot be done grey. One document: the first two grey, the browser's own menu not shown; on the name and
//   on the bar's buttons none of it (theirs as ever); 新标签页… and 向右分屏… open the quick open. Three tabs: 关闭其他标签页 no longer grey, on the
//   strip's empty part; the middle one closed where its reader had scrolled to, then opened again: at its place in the strip, shown, where he
//   was; two closed, the last first and the other after it, then grey again; one opened again by the sidebar is passed over; closed and
//   renamed on disk: opened under its new name; closed and deleted: passed over with a word, the one closed before it opened; 关闭其他标签页
//   leaves the one shown, and each comes back at its place. Split: the four again; the right click on the other side's bar makes it the side
//   with the focus; a tab of the right side closed is back on the right, asked for on the left; what 向右分屏… picks opens on the right, asked
//   for on the left.
// - barBlankMenuDesktop: the page told it is the desktop app's window (split-view-nav.mjs fakeDesktop). The shell told the page has a menu
//   there (setTitleBar's `menu`); its own menu's 重新打开关闭的标签页 (Ctrl/⌘+Shift+T, reopen-tab) heard only while a tab closed can be opened; a tab opened
//   again has its own way back, to the document before in it; the sidebar's head, where the window is dragged, has the sidebar's menu.
// GALLERY_TEST_SHOTS=<folder>: pictures of the menu on the bar of one document and on the strip, light and dark, in English, and split;
// GALLERY_TEST_SHOT_SCALE: at so many device pixels a pixel.
import fs from "node:fs/promises";
import path from "node:path";
import { clickTab, doc, fakeDesktop, paneFrame, say, state } from "./split-view-nav.mjs";
import { sourceFolder } from "./source-view.mjs";

const SCALE = Number(process.env.GALLERY_TEST_SHOT_SCALE) || (process.env.GALLERY_TEST_SHOTS ? 1.25 : 1);
const NEW = "新标签页…";
const REOPEN = "重新打开标签页";
const OTHERS = "关闭其他标签页";
const SPLIT = "向右分屏…";

const long = (title) => doc(title, ...Array.from({ length: 60 }, (_, i) => `${title}的第 ${i + 1} 段，写得长一点，页面能往下滚。`));
const nav = (t, name, ...args) => t.page.evaluate(async (name, args) => (await import("/src/workbench/app/state/navigation.ts"))[name](...args), name, args);
const items = (t) => t.page.evaluate(() => [...document.querySelectorAll(".menu .menu-item, .menu .menu-sep")].map((node) => (node.classList.contains("menu-sep") ? "—"
  : `${node.querySelector(".mi-label")?.textContent ?? ""}${node.classList.contains("disabled") || node.getAttribute("aria-disabled") === "true" || node.disabled ? " (off)" : ""}`)));
const toasts = (t) => t.page.evaluate(() => [...document.querySelectorAll(".toast")].map((node) => node.textContent ?? ""));
const drawn = (t) => t.page.evaluate(() => [...document.querySelectorAll(".topbar .doc-tab")].filter((node) => node.getClientRects().length).map((node) => node.dataset.key));

// A point of the bar of pane `pane` with nothing of its own under it: halfway between the last thing at its left and the first at its right
const blankAt = (t, pane = null) => t.page.evaluate((pane) => {
  const bar = [...document.querySelectorAll(".topbar")].find((node) => node.getClientRects().length && (!pane || node.closest(".report-pane")?.dataset.pane === pane));
  const box = bar?.getBoundingClientRect();
  if (!box) return null;
  const y = box.top + box.height / 2;
  const own = ".doc-tab, button, a, input, .crumb";
  let best = null;
  let from = null;
  for (let x = Math.ceil(box.left) + 2; x < box.right - 1; x += 1) {
    const node = document.elementFromPoint(x, y);
    const free = node && bar.contains(node) && !node.closest(own);
    if (free) from ??= x;
    if ((!free || x + 1 >= box.right - 1) && from !== null) { if (!best || x - from > best.width) best = { x: Math.round((from + x) / 2), width: x - from }; from = null; }
  }
  return best && { x: best.x, y };
}, pane);

export async function barBlankMenu(t, helpers) {
  const { waitFor } = helpers;
  await t.page.setViewport({ width: 1400, height: 820, deviceScaleFactor: SCALE });
  // Whether the page kept the browser's own menu from a right click (the workbench's own menu in its stead)
  await t.page.evaluateOnNewDocument(() => { if (window === window.top) window.addEventListener("contextmenu", (event) => { window.__kept = event.defaultPrevented; }); });
  const names = ["甲.md", "乙.md", "丙.md", "丁.md", "戊.md"];
  const f = await folderOf(t, helpers, "bar-menu", names);
  if (!f) return;
  const [甲, 乙, 丙, 丁] = names.map((name) => f.entries[name]);

  const menuOn = async (at) => {
    if (!at) return ["(nowhere to press)"];
    await t.page.evaluate(() => { window.__kept = null; });
    await t.page.mouse.click(at.x, at.y, { button: "right" });
    await waitFor(t, async () => (await items(t)).length > 0, 2500);
    await t.sleep(200);
    return items(t);
  };
  const close = async () => { await t.page.keyboard.press("Escape"); await waitFor(t, async () => (await items(t)).length === 0, 3000); };
  const pick = async (label) => {
    const at = await t.page.evaluate((label) => {
      const box = [...document.querySelectorAll(".menu .menu-item")].find((node) => node.querySelector(".mi-label")?.textContent === label)?.getBoundingClientRect();
      return box ? { x: box.left + 40, y: box.top + box.height / 2 } : null;
    }, label);
    if (!at) return false;
    await t.page.mouse.click(at.x, at.y);
    await waitFor(t, async () => (await items(t)).length === 0, 3000);
    return true;
  };
  const quickOpen = () => t.page.evaluate(() => document.querySelector(".search-bar input")?.getAttribute("placeholder") ?? null);
  const reopen = async (pane) => { await menuOn(await blankAt(t, pane)); return pick(REOPEN); };
  const order = () => state(t).then((now) => now.tabs.map(f.nameOf).join(" "));
  const shows = (name, pane = "a") => paneFrame(t, waitFor, pane, f.ids[name]);
  const open = (name) => nav(t, "openReport", f.entries[name], { intent: "new" });
  const closed = async (name) => {
    // (a press on the tab shown already would take its page to the top)
    if ((await state(t)).current !== f.entries[name]) {
      t.check(await clickTab(t, f.entries[name]), `${name}: pressed`);
      await shows(name);
      await t.sleep(150);
    }
    await clickTab(t, f.entries[name], true);
    t.check(await waitFor(t, async () => !(await state(t)).tabs.includes(f.entries[name]), 6000), `${name}: closed by its ×`, await order());
  };

  // ---------- one document ----------
  let shape = await menuOn(await blankAt(t));
  t.check(say(shape) === say([`${REOPEN} (off)`, `${OTHERS} (off)`, "—", NEW, SPLIT]), "one document: its bar's empty part has the four, the first two grey", say(shape));
  t.check((await t.page.evaluate(() => window.__kept)) === true, "the browser's own menu is not shown");
  await picture(t, "bar-menu-one");
  await close();
  for (const [selector, what] of [[".topbar .crumb", "the name"], [".topbar button", "a button of the bar"]]) {
    const at = await t.page.evaluate((selector) => {
      const box = [...document.querySelectorAll(selector)].map((node) => node.getBoundingClientRect()).find((each) => each.width > 12 && each.left > 0);
      return box ? { x: box.left + box.width / 2, y: box.top + box.height / 2 } : null;
    }, selector);
    if (!at) { t.check(false, `${what}: found`); continue; }
    await t.page.mouse.click(at.x, at.y, { button: "right" });
    await t.sleep(300);
    t.check(!(await items(t)).some((label) => label.startsWith(REOPEN)), `${what}: not the bar's menu`, say(await items(t)));
    await close();
  }
  for (const label of [NEW, SPLIT]) {
    await menuOn(await blankAt(t));
    await pick(label);
    t.check(await waitFor(t, async () => Boolean(await quickOpen()), 4000), `${label}: the quick open`, say(await quickOpen()));
    await t.page.keyboard.press("Escape");
    await waitFor(t, async () => (await quickOpen()) === null, 3000);
    await t.sleep(200);
  }

  // ---------- three tabs: closed where the reader was, opened again ----------
  await open("乙.md");
  await open("丙.md");
  t.check(await waitFor(t, async () => (await drawn(t)).length === 3, 6000), "three tabs", await order());
  shape = await menuOn(await blankAt(t));
  t.check(say(shape) === say([`${REOPEN} (off)`, OTHERS, "—", NEW, SPLIT]), "the strip's empty part: the same four, 关闭其他标签页 no longer grey", say(shape));
  await close();
  await clickTab(t, 乙);
  const page = await shows("乙.md");
  if (!page) return void t.check(false, "乙 shown");
  await t.sleep(800);
  await page.evaluate(() => { scrollTo(0, 900); });
  await t.sleep(500);
  const was = await page.evaluate(() => Math.round(scrollY));
  await closed("乙.md");
  shape = await menuOn(await blankAt(t));
  t.check(shape.includes(REOPEN), "a tab closed: it can be opened again", say(shape));
  await picture(t, "bar-menu-strip");
  await pick(REOPEN);
  const again = await shows("乙.md");
  t.check(Boolean(again) && (await state(t)).current === 乙, "opened again and shown", say(await state(t)));
  t.check((await order()) === "甲.md 乙.md 丙.md", "at its place between the two", await order());
  const at = again ? await waitFor(t, () => again.evaluate((was) => Math.abs(scrollY - was) < 60, was).catch(() => false), 4000) : false;
  t.check(was > 600 && at, "where its reader was", say({ was, now: again ? await again.evaluate(() => Math.round(scrollY)).catch(() => null) : null }));

  // ---------- several, newest first; one open again passed over ----------
  await closed("甲.md");
  await closed("丙.md");
  t.check((await order()) === "乙.md", "one tab left", await order());
  await reopen();
  t.check(await waitFor(t, async () => (await order()) === "乙.md 丙.md", 6000), "first the one closed last", await order());
  await reopen();
  t.check(await waitFor(t, async () => (await order()) === "甲.md 乙.md 丙.md", 6000), "then the one before it, at its place", await order());
  shape = await menuOn(await blankAt(t));
  t.check(shape.includes(`${REOPEN} (off)`), "nothing more: grey", say(shape));
  await close();
  await closed("甲.md");
  await closed("丙.md");
  await open("丙.md");
  await shows("丙.md");
  await reopen();
  t.check(await waitFor(t, async () => (await state(t)).tabs.includes(甲), 6000), "丙 opened again by the sidebar: passed over, 甲 opened", await order());

  // ---------- renamed, deleted meanwhile ----------
  await open("丁.md");
  await shows("丁.md");
  await closed("丁.md");
  await fs.rename(f.file("丁.md"), f.file("改过名字.md"));
  await waitFor(t, () => t.page.evaluate((selector) => Boolean(document.querySelector(selector)), `.section[data-folder="${f.made.folder.id}"] .row.folder-doc[data-path="改过名字.md"]`), 10000);
  await reopen();
  t.check(Boolean(await shows("丁.md")) && (await state(t)).current === 丁, "renamed on disk meanwhile: opened under its new name", say(await state(t)));
  t.check((await t.page.evaluate((key) => [...document.querySelectorAll(".topbar .doc-tab")].find((node) => node.dataset.key === key)?.textContent ?? "", 丁)).includes("改过名字"), "its tab has that name");
  await closed("丙.md");
  await closed("丁.md");
  await fs.rm(f.file("改过名字.md"));
  await waitFor(t, () => t.page.evaluate((selector) => !document.querySelector(selector), `.section[data-folder="${f.made.folder.id}"] .row.folder-doc[data-path="改过名字.md"]`), 10000);
  await reopen();
  t.check(await waitFor(t, async () => (await state(t)).current === 丙, 8000), "deleted meanwhile: passed over, the one closed before it opened", say(await state(t)));
  t.check(await waitFor(t, async () => (await toasts(t)).some((words) => words.includes("找不到了")), 3000), "said in a word", say(await toasts(t)));
  t.check(!(await state(t)).tabs.includes(丁), "no tab for what is gone", await order());

  // ---------- 关闭其他标签页, then each at its place ----------
  const before = await order();
  await menuOn(await blankAt(t));
  await pick(OTHERS);
  t.check(await waitFor(t, async () => (await order()) === "丙.md", 6000), "关闭其他标签页: the one shown left", await order());
  await reopen();
  await waitFor(t, async () => (await state(t)).tabs.length === 2, 6000);
  await reopen();
  t.check(await waitFor(t, async () => (await order()) === before, 6000), "both back where they were", say({ before, now: await order() }));

  // ---------- split ----------
  await t.page.evaluate(async (slug) => (await import("/src/workbench/app/state/splitNav.ts")).openToSide({ kind: "document", slug }), 乙);
  t.check(await waitFor(t, async () => Boolean((await state(t)).other), 8000), "split in two");
  const right = async () => { const now = await state(t); return now.left === "a" ? "b" : "a"; };
  const left = async () => (await state(t)).left;
  await t.sleep(800);
  shape = await menuOn(await blankAt(t, await left()));
  t.check(say(shape.map((label) => label.replace(" (off)", ""))) === say([REOPEN, OTHERS, "—", NEW, SPLIT]), "split: the same four", say(shape));
  t.check((await state(t)).focus === (await left()), "the side pressed has the focus", say(await state(t)));
  await picture(t, "bar-menu-split");
  await close();
  await menuOn(await blankAt(t, await right()));
  await close();
  t.check((await state(t)).focus === (await right()), "then the other one", say(await state(t)));
  await open("戊.md");
  await shows("戊.md", await right());
  const onSide = async () => (await state(t)).bars.find((bar) => bar.tabs.includes(f.entries["戊.md"]))?.pane ?? null;
  t.check((await onSide()) === (await right()), "戊 a tab of the right side", say((await state(t)).bars));
  await clickTab(t, f.entries["戊.md"], true);
  await waitFor(t, async () => !(await state(t)).tabs.includes(f.entries["戊.md"]), 6000);
  t.check(Boolean((await state(t)).other), "still split");
  await reopen(await left());
  t.check(await waitFor(t, async () => (await onSide()) === (await right()), 8000), "closed on the right, asked for on the left: back on the right", say(await state(t)));
  // 向右分屏… from the left side: the file picked opens on the right.
  await menuOn(await blankAt(t, await left()));
  await pick(SPLIT);
  await waitFor(t, async () => Boolean(await quickOpen()), 4000);
  await t.page.keyboard.type("甲");
  await waitFor(t, () => t.page.evaluate(() => (document.querySelector(".search-modal [aria-selected='true'], .search-modal .on, .search-row.on")?.textContent ?? "").includes("甲")), 5000);
  await t.sleep(300);
  const had = (await state(t)).bars;
  await t.page.keyboard.press("Enter");
  const sideOf = async (name) => (await state(t)).bars.find((bar) => bar.tabs.includes(f.entries[name]))?.pane ?? null;
  t.check(await waitFor(t, async () => (await sideOf("甲.md")) === (await right()) && (await state(t)).current === 甲, 8000), "向右分屏… asked for on the left: on the right, shown", say({ had, now: await state(t) }));

  // ---------- English ----------
  await t.page.evaluate(() => { localStorage.setItem("gallery:language", "en"); });
  await t.page.reload({ waitUntil: "load" });
  await waitFor(t, () => t.page.evaluate(() => Boolean(document.querySelector(".topbar .doc-tab, .topbar .crumb"))), 15000);
  await t.sleep(1500);
  shape = await menuOn(await blankAt(t));
  t.check(shape.length === 5 && shape[0].startsWith("Reopen tab") && shape[1].startsWith("Close other tabs") && shape[3] === "New tab…" && shape[4] === "Split right…", "in English", say(shape));
  await picture(t, "bar-menu-english");
  await close();
}

export async function barBlankMenuDesktop(t, helpers) {
  const { waitFor } = helpers;
  await fakeDesktop(t);
  await t.page.evaluateOnNewDocument(() => {
    if (window !== window.top) return;
    window.__bars = [];
    window.galleryDesktop.setTitleBar = (options) => { window.__bars.push({ ...options }); };
  });
  await t.page.setViewport({ width: 1400, height: 820, deviceScaleFactor: SCALE });
  const names = ["甲.md", "乙.md", "丙.md"];
  const f = await folderOf(t, helpers, "bar-menu-desktop", names);
  if (!f) return;
  const [甲, 乙, 丙] = names.map((name) => f.entries[name]);
  const heard = () => t.page.evaluate(() => window.__splitTest.listening("reopen-tab"));
  const told = await t.page.evaluate(() => window.__bars);
  t.check(told.length > 0 && told.every((each) => each.menu === true), "the shell told the page has a menu where the window is dragged", say(told));
  t.check((await heard()) === false, "no tab closed: the menu's 重新打开关闭的标签页 not heard");
  await nav(t, "openReport", 乙, { intent: "new" });
  await paneFrame(t, waitFor, "a", f.ids["乙.md"]);
  await nav(t, "openReport", 丙); // a step in 乙's tab
  await paneFrame(t, waitFor, "a", f.ids["丙.md"]);
  await t.sleep(500);
  await clickTab(t, 丙, true);
  t.check(await waitFor(t, async () => (await state(t)).tabs.length === 1, 6000), "its tab closed", say(await state(t)));
  t.check(await waitFor(t, heard, 2000), "then it is heard");
  await t.page.evaluate(() => window.__splitTest.fire("reopen-tab"));
  t.check(Boolean(await paneFrame(t, waitFor, "a", f.ids["丙.md"])) && say((await state(t)).tabs) === say([甲, 丙]), "opened again", say(await state(t)));
  t.check(await waitFor(t, async () => (await heard()) === false, 2000), "nothing more to open: not heard");
  await t.sleep(500);
  t.check(await t.page.evaluate(() => window.__splitTest.fire("go-back")), "it has a way back");
  t.check(Boolean(await paneFrame(t, waitFor, "a", f.ids["乙.md"])) && say((await state(t)).tabs) === say([甲, 乙]), "to the document before, in the same tab", say(await state(t)));
  const head = await t.page.evaluate(() => {
    const row = document.querySelector(".sb-top");
    const box = row?.getBoundingClientRect();
    if (!box) return null;
    for (let x = Math.round(box.left) + 4; x < box.right - 4; x += 3) {
      const node = document.elementFromPoint(x, box.top + box.height / 2);
      if (node && row.contains(node) && !node.closest("button, a, input")) return { x, y: box.top + box.height / 2 };
    }
    return null;
  });
  await t.page.mouse.click(head?.x ?? 1, head?.y ?? 1, { button: "right" });
  t.check(Boolean(head) && await waitFor(t, async () => (await items(t)).includes("添加文件夹…"), 3000), "the sidebar's head: the sidebar's own menu", say(await items(t)));
  await t.page.keyboard.press("Escape");
}

// The folder of `names`, each a long document, its first one shown; its entries and ids by name.
async function folderOf(t, { openHome, waitFor, workbenchPost }, folder, names) {
  const made = await sourceFolder(t, { openHome, workbenchPost }, folder, Object.fromEntries(names.map((name) => [name, long(name.slice(0, 1))])));
  const ids = {};
  const entries = {};
  for (const name of names) {
    const row = `.section[data-folder="${made.folder.id}"] .row.folder-doc[data-path="${name}"]`;
    await t.page.waitForSelector(row, { timeout: 10000 });
    ids[name] = await made.idOf(name);
    entries[name] = await t.page.evaluate((selector) => document.querySelector(selector)?.dataset.id ?? null, row);
  }
  await made.click(names[0]);
  if (!(await paneFrame(t, waitFor, "a", ids[names[0]]))) { t.check(false, `${names[0]} shown`); return null; }
  await t.sleep(1200); // the page may load itself again as it opens
  return { made, ids, entries, file: (name) => path.join(made.root, name), nameOf: (entry) => names.find((name) => entries[name] === entry) ?? entry };
}

// The window as it is now, light and dark.
async function picture(t, name) {
  const folder = process.env.GALLERY_TEST_SHOTS;
  if (!folder) return;
  await fs.mkdir(folder, { recursive: true });
  for (const scheme of ["dark", "light"]) {
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }, { name: "prefers-reduced-motion", value: "reduce" }]);
    await t.sleep(900);
    await t.page.screenshot({ path: path.join(folder, `${name}-${scheme}.png`), captureBeyondViewport: false });
  }
}
