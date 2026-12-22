import fs from "node:fs/promises";
import path from "node:path";
import { addByCommand } from "./folder-sidebar.mjs";
import { MEDIA_DIR } from "../../fixtures/media/index.mjs";

// The top bar's 「N 个引用」 (0.5.2's 双链, plan 3.5; docs/workbench.md "Backlinks in the top bar"; features/backlinks/BacklinksButton.tsx):
// a quiet button left of 批注 (left of ··· on a file's view) when other documents link to the one shown, the list of them under it.
// A folder of Markdown files: 目标.md linked from 甲.md and 笔记/乙.md (乙 the newer), 资料.pdf linked from 乙, 丙.md linked from
// nothing. Each scenario reads the folder's answer (GET folder/backlinks, the backlinks' index); GALLERY_BACKLINKS_FAKE=1 answers it in
// the page instead (the workbench's fetch of that route answered from sessionStorage, what the index would say of these files), so that the
// button can be tried before the index is there. backlinksLook always fakes it (the states no folder of a few files makes).
// - backlinksHidden: 丙.md (no link to it): no button, nothing taking its place; 批注 and ☆ where they were.
// - backlinksCount: 目标.md: 「2 个引用」 left of ☆ (批注 when there is one), its look (12px, --texTer, no line, no fill till the pointer);
//   pressed: the list under it, 320 wide, a row for each source, newest first: 乙.md (its folder 笔记 in grey) then 甲.md (the folder's
//   name, it being at the root), each with its file icon; pressed again: closed.
// - backlinksOpen: a row pressed: 甲.md in the tab (one tab still); Ctrl+press: a new tab, 甲 in it; the middle button: a new tab too;
//   Mod+Enter on a row reached by the keys (↓ on the button opens the list): a new tab; Alt+press: 甲 to the side (two panes).
// - backlinksNarrow: 目标.md in a pane of a split made 360 wide: the button its icon and 2 alone (no 个引用), the whole bar inside its pane;
//   wide again: 「2 个引用」; one pane in a window 700 wide: the icon and 2.
// - backlinksPdf: 资料.pdf in its file view: 「1 个引用」 left of ···, the list 乙.md.
// - backlinksRefresh: 丁.md written linking 目标.md while 目标.md is shown: 「3 个引用」 within a few seconds, the button there all along
//   (never gone and back); away to 甲.md and back to 目标.md: the button there at once (kept), not faded in again.
// - backlinksLook (faked): an answer of 60 sources (50 listed, newest first, in a box that scrolls, 还有 10 篇 under it); a source of
//   another folder (「文件夹名 / 路径」); a Gallery document's name without .html; the index still reading (pending: the count it has, asked
//   again 2 s later, the count then); none (404 of no route, 500, 0): no button. GALLERY_TEST_SHOTS=<folder>: the button, its list, the
//   narrow pane and the PDF's list, light and dark.

const FAKE = process.env.GALLERY_BACKLINKS_FAKE === "1";
const write = async (file, data) => { await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, data); };
const say = (value) => JSON.stringify(value);

const FILES = {
  "目标.md": "# 目标\n\n被引用的一篇。\n",
  "甲.md": "# 甲\n\n见 [目标](目标.md)。\n",
  "笔记/乙.md": "# 乙\n\n也看 [目标](../目标.md) 和 [资料](../资料.pdf)。\n",
  "丙.md": "# 丙\n\n没有链接到它的文档。\n",
};

/**
 * The workbench's fetch of GET folder/backlinks answered in the page from sessionStorage's `test:backlinks` ({ "doc:<file id>" |
 * "path:<rel>": answer }; an answer's `status` the HTTP status, 200 by default; one not there: none, 0), each ask counted in
 * window.__backlinksAsked. Set before the workbench loads, kept across its loads (sessionStorage).
 */
async function fakeBacklinks(t) {
  await t.page.evaluateOnNewDocument(() => {
    if (window !== window.top) return;
    const real = window.fetch.bind(window);
    window.__backlinksAsked = [];
    window.fetch = (input, init) => {
      const url = String(typeof input === "string" ? input : input?.url ?? "");
      const at = url.indexOf("/__gallery/folder/backlinks?");
      let fakes = null;
      try { fakes = JSON.parse(sessionStorage.getItem("test:backlinks") ?? "null"); } catch {}
      if (at < 0 || !fakes) return real(input, init);
      const query = new URLSearchParams(url.slice(url.indexOf("?") + 1));
      const key = query.has("doc") ? `doc:${query.get("doc")}` : `path:${query.get("path")}`;
      window.__backlinksAsked.push({ key, at: Date.now() });
      const { status = 200, ...body } = fakes[key] ?? { ok: true, count: 0, items: [] };
      return Promise.resolve(new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } }));
    };
  });
}
const setFakes = (t, fakes) => t.page.evaluate((fakes) => sessionStorage.setItem("test:backlinks", JSON.stringify(fakes)), fakes);

/**
 * The folder of FILES (and `more`) added, its rows read; ids: each file's id; entries: each document's entry (~fp-…/<id>).
 * fake: what the index would answer of these files, put in the page (see fakeBacklinks).
 */
async function prepare(t, { openHome, waitFor, workbenchPost }, name, { fake = FAKE, more = {}, viewport = { width: 1280, height: 800 } } = {}) {
  if (fake) await fakeBacklinks(t);
  await t.page.setViewport(viewport);
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }, { name: "prefers-reduced-motion", value: "reduce" }]);
  const root = path.join(t.root, name);
  for (const [rel, text] of Object.entries({ ...FILES, ...more })) await write(path.join(root, ...rel.split("/")), text);
  await write(path.join(root, "资料.pdf"), await fs.readFile(path.join(MEDIA_DIR, "pdf", "outline-3pages.pdf")));
  // 乙 the newer of the two sources of 目标.md: it lists first
  const now = Date.now() / 1000;
  await fs.utimes(path.join(root, "甲.md"), now - 120, now - 120);
  await fs.utimes(path.join(root, "笔记", "乙.md"), now - 60, now - 60);
  const folder = { root, id: null };
  await openHome(t);
  const added = await addByCommand(t, workbenchPost, folder);
  t.check(added.status === 200, "the folder added", say(added).slice(0, 300));
  await openHome(t);
  const row = (rel) => `.section[data-folder="${folder.id}"] .row.folder-doc[data-path="${rel}"]`;
  t.check(await waitFor(t, () => t.page.evaluate((selector) => Boolean(document.querySelector(selector)), row("目标.md")), 15000), "its rows");
  // Each document's id, the ones in 笔记/ too (its level asked of the folder: the sidebar shows it closed)
  const ids = await t.page.evaluate(async (id) => {
    const found = {};
    for (const dir of ["", "笔记"]) {
      const level = await fetch(`/~${id}/__gallery/folder/tree?dir=${encodeURIComponent(dir)}`).then((answer) => answer.json());
      for (const doc of level.documents ?? []) found[doc.path] = String(doc.id).split("/").pop();
    }
    return found;
  }, folder.id);
  t.check(["目标.md", "甲.md", "笔记/乙.md", "丙.md", ...Object.keys(more)].every((rel) => ids[rel]), "each document's id", say(ids));
  const entries = Object.fromEntries(Object.entries(ids).map(([rel, id]) => [rel, `~${folder.id}/${id}`]));
  const item = (rel, mtime) => ({ slug: ids[rel], folder: folder.id, name: rel.split("/").pop(), dir: rel.includes("/") ? rel.slice(0, rel.lastIndexOf("/")) : "", format: rel.endsWith(".html") ? "gallery-html" : "markdown", mtime });
  const answer = (...items) => ({ ok: true, count: items.length, items, more: 0 });
  const fakes = {
    [`doc:${ids["目标.md"]}`]: answer(item("笔记/乙.md", now * 1000 - 60000), item("甲.md", now * 1000 - 120000)),
    [`doc:${ids["甲.md"]}`]: answer(),
    [`doc:${ids["笔记/乙.md"]}`]: answer(),
    [`doc:${ids["丙.md"]}`]: answer(),
    "path:资料.pdf": answer(item("笔记/乙.md", now * 1000 - 60000)),
  };
  if (fake) await setFakes(t, fakes);
  // Opened as the sidebar's row would (a document of a level the sidebar has not read yet asked of the folder first, as the address bar does)
  const open = (rel, intent) => t.page.evaluate(async (slug, intent) => {
    const [, folder, id] = slug.match(/^~([^/]+)\/(.+)$/);
    const { workspaceStore, learnFolderDocs } = await import("/src/workbench/app/workspace/store.ts");
    if (!workspaceStore.get().reports[slug]) learnFolderDocs(folder, null, [await (await import("/src/workbench/app/workspace/api.ts")).folderDoc(folder, id)]);
    return (await import("/src/workbench/app/state/navigation.ts")).openReport(slug, intent ? { intent } : {});
  }, entries[rel], intent ?? null);
  return { folder, root, ids, entries, item, answer, fakes, open, fake };
}

/** The workbench's state: what is open in the focus pane, the tabs, the split */
const state = (t) => t.page.evaluate(async () => {
  const { navStore } = await import("/src/workbench/app/state/navigation.ts");
  const { tabsStore } = await import("/src/workbench/app/state/tabs.ts");
  const { splitStore } = await import("/src/workbench/app/state/split.ts");
  const split = splitStore.get();
  const tabs = tabsStore.get();
  return { current: navStore.get().current?.slug ?? null, tabs: tabs.tabs.map((tab) => tab.target.slug), active: tabs.tabs.find((tab) => tab.id === tabs.active)?.target.slug ?? null, other: split.other ? split.other.target.slug : null, focus: split.focus };
});

/**
 * The 「N 个引用」 of a pane's top bar (the focus pane's, or the one bar when none is in a pane): its words and number as shown, where it is
 * among the bar's buttons, its look; null when there is none
 */
const button = (t, pane = null) => t.page.evaluate((pane) => {
  const bar = pane ? document.querySelector(`.report-pane[data-pane="${pane}"] > header.topbar`)
    : document.querySelector(".report-pane.focused > header.topbar") ?? [...document.querySelectorAll(".main header.topbar")].find((node) => node.getClientRects().length);
  const node = bar?.querySelector(".tb-right .bl-btn");
  if (!node) return null;
  const shown = (el) => Boolean(el && el.getClientRects().length && getComputedStyle(el).display !== "none");
  const buttons = [...bar.querySelectorAll(".tb-right > button")];
  const at = buttons.indexOf(node);
  const look = getComputedStyle(node);
  const box = node.getBoundingClientRect();
  const barBox = bar.getBoundingClientRect();
  const icon = node.querySelector("svg")?.getBoundingClientRect();
  return {
    label: node.getAttribute("aria-label"), words: shown(node.querySelector(".bl-words")) ? node.querySelector(".bl-words").textContent : null,
    number: shown(node.querySelector(".bl-number")) ? node.querySelector(".bl-number").textContent : null,
    next: buttons[at + 1]?.getAttribute("aria-label") ?? null, open: node.classList.contains("bl-open"), fresh: node.classList.contains("bl-fresh"),
    tip: node.dataset.tip ?? null,
    look: { size: look.fontSize, color: look.color, background: look.backgroundColor, border: look.borderTopWidth, shadow: look.boxShadow, radius: look.borderRadius },
    quiet: getComputedStyle(document.documentElement).getPropertyValue("--texTer").trim(),
    box: { left: box.left, right: box.right, top: box.top, width: box.width, height: box.height }, bar: { left: barBox.left, right: barBox.right, scroll: bar.scrollWidth, client: bar.clientWidth },
    icon: icon ? { width: icon.width, height: icon.height } : null,
  };
}, pane);
/** The list of sources open under it: its rows (name, grey place, an icon drawn), its grey lines, its width; null when closed */
const list = (t) => t.page.evaluate(() => {
  const card = document.querySelector(".menu.bl-list");
  if (!card) return null;
  const scroll = card.querySelector(".menu-scroll");
  return {
    rows: [...card.querySelectorAll(".menu-item")].map((row) => ({ name: row.querySelector(".mi-line")?.textContent ?? row.querySelector(".mi-label")?.textContent, place: row.querySelector(".mi-detail")?.textContent ?? null, icon: Boolean(row.querySelector(".mi-icon svg, .mi-icon img")), height: row.getBoundingClientRect().height })),
    empty: [...card.querySelectorAll(".menu-empty")].map((node) => node.textContent), width: Math.round(card.getBoundingClientRect().width),
    scrolls: scroll ? scroll.scrollHeight > scroll.clientHeight : false, under: scroll ? [...card.children].indexOf(scroll) < [...card.children].findIndex((node) => node.classList.contains("menu-empty")) : null,
  };
});
const pressButton = (t, pane = null) => t.page.evaluate((pane) => {
  const bar = pane ? document.querySelector(`.report-pane[data-pane="${pane}"] > header.topbar`) : document.querySelector(".report-pane.focused > header.topbar") ?? document.querySelector(".main header.topbar");
  bar?.querySelector(".tb-right .bl-btn")?.click();
  return Boolean(bar?.querySelector(".tb-right .bl-btn"));
}, pane);
const shownCount = async (t, waitFor, words, timeout = 15000, pane = null) => {
  const ok = await waitFor(t, async () => (await button(t, pane))?.label === words, timeout);
  return ok;
};
/** A row of the list, by its name: where it is on the window */
const rowAt = (t, name) => t.page.evaluate((name) => {
  const row = [...document.querySelectorAll(".menu.bl-list .menu-item")].find((node) => (node.querySelector(".mi-line")?.textContent ?? "") === name);
  if (!row) return null;
  const box = row.getBoundingClientRect();
  return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
}, name);
async function closeMenus(t) {
  for (let round = 0; round < 3 && (await t.page.evaluate(() => Boolean(document.querySelector(".menu")))); round++) {
    await t.page.keyboard.press("Escape");
    await t.sleep(150);
  }
}
async function shots(t, name) {
  const folder = process.env.GALLERY_TEST_SHOTS;
  if (!folder) return;
  await fs.mkdir(folder, { recursive: true });
  for (const scheme of ["light", "dark"]) {
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }, { name: "prefers-reduced-motion", value: "reduce" }]);
    await t.sleep(400);
    await t.page.screenshot({ path: path.join(folder, `${name}-${scheme}.png`), captureBeyondViewport: false });
  }
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }, { name: "prefers-reduced-motion", value: "reduce" }]);
}
/** Open `rel` and wait till the bar is that document's (its crumb, its tab) */
async function openDoc(t, waitFor, f, rel, intent) {
  const opened = await f.open(rel, intent).catch((error) => String(error));
  const ok = await waitFor(t, async () => (await state(t)).current === f.entries[rel], 10000);
  if (!ok) console.log("  (openDoc", rel, f.entries[rel], JSON.stringify(opened), JSON.stringify(await state(t)), ")");
  return ok;
}
// The answer has come back when the button asked of this document since `since` (faked: counted in the page; real: waited a while)
const settle = async (t, f, ms = 2500) => { await t.sleep(f.fake ? 600 : ms); };

export async function backlinksHidden(t, helpers) {
  const { waitFor } = helpers;
  const f = await prepare(t, helpers, "bl-hidden");
  t.check(await openDoc(t, waitFor, f, "丙.md"), "丙.md open");
  await settle(t, f, 4000);
  t.check((await button(t)) === null, "no document links to 丙.md: no button", say(await button(t)));
  const right = await t.page.evaluate(() => [...document.querySelector(".main header.topbar .tb-right")?.children ?? []].map((node) => node.getAttribute("aria-label") ?? node.className));
  t.check(right.includes("收藏") && right.includes("操作") && !right.some((name) => /引用/.test(name ?? "")), "☆ and ··· where they were, nothing left for it", say(right));
}

export async function backlinksCount(t, helpers) {
  const { waitFor } = helpers;
  const f = await prepare(t, helpers, "bl-count");
  t.check(await openDoc(t, waitFor, f, "目标.md"), "目标.md open");
  t.check(await shownCount(t, waitFor, "2 个引用"), "目标.md: 「2 个引用」", say(await button(t)));
  await t.page.mouse.move(700, 600);
  await t.sleep(150);
  const shown = await button(t);
  t.check(shown?.words === "2 个引用" && shown.number === null, "its words whole in a wide window", say(shown));
  t.check(shown?.next === "批注" || shown?.next === "收藏", "left of 批注 (left of ☆ when there are no notes)", say(shown));
  t.check(shown?.look.size === "12px" && shown.look.border === "0px" && shown.look.shadow === "none" && shown.look.background === "rgba(0, 0, 0, 0)" && shown.tip === "引用了这篇的文档",
    "12px, no line, no fill at rest, its tip 引用了这篇的文档", say(shown));
  const quiet = await t.page.evaluate((value) => { const probe = document.createElement("span"); probe.style.color = value; document.body.append(probe); const color = getComputedStyle(probe).color; probe.remove(); return color; }, shown?.quiet ?? "");
  t.check(shown?.look.color === quiet, "in --texTer", say({ color: shown?.look.color, quiet }));
  t.check(shown?.icon && shown.icon.width === 16, "a link icon, 16px", say(shown?.icon));
  // Under the pointer: the grey of a button
  const box = shown.box;
  await t.page.mouse.move(box.left + box.width / 2, box.top + box.height / 2);
  await t.sleep(150);
  const hovered = await button(t);
  t.check(hovered?.look.background !== "rgba(0, 0, 0, 0)", "under the pointer: a grey fill", say(hovered?.look));
  await shots(t, "backlinks-button");
  t.check(await pressButton(t), "pressed");
  t.check(await waitFor(t, async () => Boolean(await list(t)), 3000), "the list under it");
  const opened = await list(t);
  t.check(say(opened?.rows.map((row) => row.name)) === say(["乙.md", "甲.md"]), "a row for each source, the newest first", say(opened));
  t.check(opened?.rows[0].place === "笔记" && opened.rows[1].place === "bl-count", "in grey where each is: 笔记, the folder's name for the root", say(opened));
  t.check(opened?.rows.every((row) => row.icon && row.height === 44) && opened.width === 320, "each with its file icon, two lines (44 high), 320 wide", say(opened));
  const pressed = await button(t);
  t.check(pressed?.open && pressed.look.background !== "rgba(0, 0, 0, 0)" && pressed.tip === null, "the button pressed while its list is open (grey, no tip)", say(pressed));
  await t.page.mouse.move(700, 600);
  await shots(t, "backlinks-list");
  t.check(await pressButton(t) && (await waitFor(t, async () => !(await list(t)), 2000)), "pressed again: closed");
}

export async function backlinksOpen(t, helpers) {
  const { waitFor } = helpers;
  const f = await prepare(t, helpers, "bl-open");
  t.check(await openDoc(t, waitFor, f, "目标.md"), "目标.md open");
  t.check(await shownCount(t, waitFor, "2 个引用"), "「2 个引用」", say(await button(t)));
  const openList = async () => { await pressButton(t); const shown = await waitFor(t, async () => Boolean(await list(t)), 3000); await t.sleep(250); return shown; };
  const back = async () => { t.check(await openDoc(t, waitFor, f, "目标.md"), "back to 目标.md"); t.check(await shownCount(t, waitFor, "2 个引用", 8000), "its button again"); };

  // A press: 甲.md in the tab the list was opened from
  let before = await state(t);
  t.check(await openList(), "the list open");
  let at = await rowAt(t, "甲.md");
  await t.page.mouse.click(at.x, at.y);
  t.check(await waitFor(t, async () => (await state(t)).current === f.entries["甲.md"], 5000), "a press: 甲.md shown", say(await state(t)));
  let now = await state(t);
  t.check(now.tabs.length === Math.max(1, before.tabs.length) && !(await list(t)), "…in the same tab, the list closed", say({ before, now }));

  // Ctrl (⌘) and a press: a new tab
  await back();
  before = await state(t);
  t.check(await openList(), "the list open again");
  at = await rowAt(t, "甲.md");
  await t.page.keyboard.down("Control");
  await t.page.mouse.click(at.x, at.y);
  await t.page.keyboard.up("Control");
  t.check(await waitFor(t, async () => (await state(t)).active === f.entries["甲.md"], 5000), "Ctrl and a press: 甲.md shown", say(await state(t)));
  now = await state(t);
  t.check(now.tabs.length === before.tabs.length + 1 && now.tabs.includes(f.entries["目标.md"]), "…in a new tab, 目标.md's still there", say({ before, now }));

  // The middle button: a new tab (乙.md, not open yet)
  await back();
  before = await state(t);
  t.check(await openList(), "the list open (middle)");
  at = await rowAt(t, "乙.md");
  await t.page.mouse.click(at.x, at.y, { button: "middle" });
  t.check(await waitFor(t, async () => (await state(t)).tabs.includes(f.entries["笔记/乙.md"]), 5000), "the middle button: 乙.md in a tab", say(await state(t)));
  now = await state(t);
  t.check(now.tabs.length === before.tabs.length + 1, "…a new one", say({ before, now }));

  // The keys: ↓ on the button opens the list, ↓ to the first row, Ctrl+Enter: a new tab
  await closeTabsBut(t, waitFor, f.entries["目标.md"]);
  await back();
  before = await state(t);
  await t.page.evaluate(() => document.querySelector(".main .tb-right .bl-btn")?.focus());
  await t.page.keyboard.press("ArrowDown");
  t.check(await waitFor(t, async () => Boolean(await list(t)), 3000), "↓ on the focused button: the list");
  await t.page.keyboard.press("ArrowDown");
  await t.page.keyboard.down("Control");
  await t.page.keyboard.press("Enter");
  await t.page.keyboard.up("Control");
  t.check(await waitFor(t, async () => (await state(t)).tabs.length === before.tabs.length + 1, 5000), "Ctrl+Enter on the first row: a new tab", say({ before, now: await state(t) }));
  now = await state(t);
  t.check(now.active === f.entries["笔记/乙.md"], "…乙.md (the first row) in it", say(now));

  // Alt and a press: to the side
  await closeTabsBut(t, waitFor, f.entries["目标.md"]);
  await back();
  t.check(await openList(), "the list open (Alt)");
  at = await rowAt(t, "甲.md");
  await t.page.keyboard.down("Alt");
  await t.page.mouse.click(at.x, at.y);
  await t.page.keyboard.up("Alt");
  t.check(await waitFor(t, async () => {
    const split = await state(t);
    return split.other !== null && [split.current, split.other].includes(f.entries["甲.md"]) && [split.current, split.other].includes(f.entries["目标.md"]);
  }, 8000), "Alt and a press: 甲.md to the side, 目标.md where it was", say({ now: await state(t), 甲: f.entries["甲.md"], 目标: f.entries["目标.md"] }));
}

/** Every tab but `keep` closed, one pane */
async function closeTabsBut(t, waitFor, keep) {
  await t.page.evaluate(async (keep) => {
    const { unsplit } = await import("/src/workbench/app/state/splitNav.ts").catch(() => ({}));
    const { tabsStore } = await import("/src/workbench/app/state/tabs.ts");
    const { closeTab, openReport } = await import("/src/workbench/app/state/navigation.ts");
    try { await unsplit?.(); } catch {}
    await openReport(keep);
    for (const tab of tabsStore.get().tabs.filter((each) => each.target.slug !== keep)) await closeTab(tab.id);
  }, keep);
  await waitFor(t, async () => (await state(t)).tabs.length <= 1, 5000);
}

export async function backlinksNarrow(t, helpers) {
  const { waitFor } = helpers;
  const f = await prepare(t, helpers, "bl-narrow", { viewport: { width: 1400, height: 820 } });
  t.check(await openDoc(t, waitFor, f, "目标.md"), "目标.md open");
  t.check(await shownCount(t, waitFor, "2 个引用"), "「2 个引用」");
  // 丙.md to the side, then the pane of 目标.md made as narrow as a pane goes (360)
  t.check(await t.page.evaluate(async (slug) => (await import("/src/workbench/app/state/splitNav.ts")).openToSide({ kind: "document", slug }), f.entries["丙.md"]), "丙.md to the side");
  t.check(await waitFor(t, async () => (await state(t)).other !== null, 5000), "two panes");
  const paneOf = () => t.page.evaluate((slug) => {
    for (const pane of document.querySelectorAll(".report-panes > .report-pane")) {
      const bar = pane.querySelector(":scope > header.topbar");
      if (bar?.querySelector(`.doc-tab[data-key="${slug}"], .doc-tab[data-key^="${slug}"]`) || pane.querySelector(`iframe.report-frame[src*="${slug.split("/").pop()}"]`)) return { pane: pane.dataset.pane, width: Math.round(pane.getBoundingClientRect().width) };
    }
    return null;
  }, f.entries["目标.md"]);
  const where = await paneOf();
  t.check(Boolean(where), "the pane of 目标.md", say(where));
  const ratio = (value) => t.page.evaluate(async (value) => (await import("/src/workbench/app/state/splitNav.ts")).setRatio(value), value);
  const left = await t.page.evaluate(async () => (await import("/src/workbench/app/state/split.ts")).splitStore.get().left);
  await ratio(where.pane === left ? 0.05 : 0.95);
  t.check(await waitFor(t, async () => Math.abs(((await paneOf())?.width ?? 0) - 360) <= 2, 4000), "its pane 360 wide", say(await paneOf()));
  t.check(await waitFor(t, async () => {
    const narrow = await button(t, where.pane);
    return narrow && narrow.words === null && narrow.number === "2";
  }, 4000), "360 wide: the icon and 2 alone", say(await button(t, where.pane)));
  const narrow = await button(t, where.pane);
  t.check(narrow && narrow.box.right <= narrow.bar.right + 0.5 && narrow.bar.scroll <= narrow.bar.client + 1 && narrow.label === "2 个引用", "…inside its bar, nothing past its edge, its name whole for a reader (aria-label)", say(narrow));
  await shots(t, "backlinks-narrow");
  await ratio(0.5);
  t.check(await waitFor(t, async () => (await button(t, where.pane))?.words === "2 个引用", 4000), "wide again: 「2 个引用」", say(await button(t, where.pane)));
  // One pane in a narrow window
  await t.page.evaluate(async () => { try { await (await import("/src/workbench/app/state/splitNav.ts")).unsplit(); } catch {} });
  await openDoc(t, waitFor, f, "目标.md");
  await t.page.setViewport({ width: 700, height: 820 });
  t.check(await waitFor(t, async () => {
    const small = await button(t);
    return small && small.words === null && small.number === "2";
  }, 4000), "one pane 700 wide: the icon and 2", say(await button(t)));
}

export async function backlinksPdf(t, helpers) {
  const { waitFor } = helpers;
  const f = await prepare(t, helpers, "bl-pdf");
  await t.page.evaluate(async (id) => (await import("/src/workbench/app/state/navigation.ts")).openFileInfo(id, "资料.pdf"), f.folder.id);
  t.check(await waitFor(t, async () => (await state(t)).current === `~${f.folder.id}/资料.pdf`, 8000), "资料.pdf in its file view", say(await state(t)));
  t.check(await shownCount(t, waitFor, "1 个引用"), "「1 个引用」 on its top bar", say(await button(t)));
  const shown = await button(t);
  t.check(shown?.next === "操作", "left of ···", say(shown));
  t.check(await pressButton(t) && (await waitFor(t, async () => Boolean(await list(t)), 3000)), "its list");
  const opened = await list(t);
  t.check(say(opened?.rows.map((row) => [row.name, row.place])) === say([["乙.md", "笔记"]]), "乙.md, in 笔记", say(opened));
  await t.page.mouse.move(700, 600);
  await shots(t, "backlinks-pdf");
  await closeMenus(t);
}

export async function backlinksRefresh(t, helpers) {
  const { waitFor } = helpers;
  const f = await prepare(t, helpers, "bl-refresh");
  t.check(await openDoc(t, waitFor, f, "目标.md"), "目标.md open");
  t.check(await shownCount(t, waitFor, "2 个引用"), "「2 个引用」");
  // Watched every frame from here: the button's count, or none
  await t.page.evaluate(() => {
    const seen = (window.__blSeen = []);
    const look = () => {
      const node = document.querySelector(".main header.topbar .tb-right .bl-btn");
      seen.push(node ? node.dataset.count : null);
      window.__blWatch = requestAnimationFrame(look);
    };
    look();
  });
  if (f.fake) {
    // What the index will say once it read 丁.md, ready before it is written: the button asks again only when the folder changes (its
    // slug made up: nothing here opens it)
    const fakes = { ...f.fakes };
    fakes[`doc:${f.ids["目标.md"]}`] = f.answer({ ...f.item("甲.md", Date.now()), slug: "newsource", name: "丁.md" }, f.item("笔记/乙.md", Date.now() - 60000), f.item("甲.md", Date.now() - 120000));
    await setFakes(t, fakes);
  }
  await write(path.join(f.root, "丁.md"), "# 丁\n\n新的一篇，链接到 [目标](目标.md)。\n");
  t.check(await shownCount(t, waitFor, "3 个引用", 15000), "丁.md written linking 目标.md: 「3 个引用」", say(await button(t)));
  const seen = await t.page.evaluate(() => { cancelAnimationFrame(window.__blWatch); return window.__blSeen; });
  t.check(seen.length > 5 && seen.every((count) => count !== null), "the button there in every frame till then (never gone and back)", say({ frames: seen.length, gone: seen.filter((count) => count === null).length }));
  t.check(say([...new Set(seen)]) === say(["2", "3"]), "2, then 3", say([...new Set(seen)]));
  // Away and back: drawn from what was kept, at once, not faded in
  t.check(await openDoc(t, waitFor, f, "甲.md"), "甲.md open");
  const again = await t.page.evaluate(async (slug) => {
    const { openReport } = await import("/src/workbench/app/state/navigation.ts");
    await openReport(slug);
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    const node = document.querySelector(".main header.topbar .tb-right .bl-btn");
    return node ? { count: node.dataset.count, fresh: node.classList.contains("bl-fresh") } : null;
  }, f.entries["目标.md"]);
  t.check(again?.count === "3" && !again.fresh, "back to 目标.md: its button at once, as kept, not faded in", say(again));
}

export async function backlinksLook(t, helpers) {
  const { waitFor, workbenchPost } = helpers;
  const f = await prepare(t, helpers, "bl-look", { fake: true });
  // A second folder, the source of another folder's row
  const other = { root: path.join(t.root, "bl-look-other"), id: null };
  await write(path.join(other.root, "外面", "远处.md"), "# 远处\n\n见别的文件夹里的目标。\n");
  t.check((await addByCommand(t, workbenchPost, other)).status === 200, "a second folder");
  await helpers.openHome(t);
  const now = Date.now();
  // (their slugs made up: the list draws them, nothing here opens them)
  const many = Array.from({ length: 50 }, (_, at) => ({ slug: `source${at}`, folder: f.folder.id, name: `来源 ${at + 1}.md`, dir: "来源", format: "markdown", mtime: now - at * 1000 }));
  const fakes = {
    ...f.fakes,
    // 60 sources: 50 of them listed (given oldest first: the list puts the newest first)
    [`doc:${f.ids["目标.md"]}`]: { ok: true, count: 60, items: [...many].reverse(), more: 10 },
    // another folder's source and a Gallery document's
    [`doc:${f.ids["甲.md"]}`]: { ok: true, count: 2, items: [{ slug: "faraway", folder: other.id, name: "远处.md", dir: "外面", format: "markdown", mtime: now }, { slug: "gallerypage", folder: f.folder.id, name: "页面.html", dir: "", format: "gallery-html", mtime: now - 1000 }], more: 0 },
    // still reading: 2 so far
    [`doc:${f.ids["笔记/乙.md"]}`]: { ok: true, count: 2, items: [f.item("甲.md", now)], pending: true },
    // no route, a failure, none
    [`doc:${f.ids["丙.md"]}`]: { status: 404, ok: false, reason: "route" },
    "path:资料.pdf": { status: 500, ok: false, reason: "read" },
  };
  await setFakes(t, fakes);

  // 60: 50 rows, newest first, in a box that scrolls; 还有 10 篇 under it
  t.check(await openDoc(t, waitFor, f, "目标.md"), "目标.md open");
  t.check(await shownCount(t, waitFor, "60 个引用", 8000), "「60 个引用」", say(await button(t)));
  await pressButton(t);
  t.check(await waitFor(t, async () => Boolean(await list(t)), 3000), "its list");
  const sixty = await list(t);
  t.check(sixty?.rows.length === 50 && sixty.rows[0].name === "来源 1.md" && sixty.rows[49].name === "来源 50.md", "50 rows, the newest first", say(sixty?.rows.slice(0, 3)));
  t.check(sixty?.scrolls && say(sixty.empty) === say(["还有 10 篇"]) && sixty.under, "in a box that scrolls, 还有 10 篇 under it", say({ scrolls: sixty?.scrolls, empty: sixty?.empty, under: sixty?.under }));
  await closeMenus(t);

  // Another folder's source: 「文件夹名 / 路径」; a Gallery document: its name without .html
  t.check(await openDoc(t, waitFor, f, "甲.md"), "甲.md open");
  t.check(await shownCount(t, waitFor, "2 个引用", 8000), "「2 个引用」");
  await pressButton(t);
  t.check(await waitFor(t, async () => Boolean(await list(t)), 3000), "its list");
  const mixed = await list(t);
  t.check(say(mixed?.rows.map((row) => [row.name, row.place])) === say([["远处.md", "bl-look-other / 外面"], ["页面", "bl-look"]]),
    "another folder's: 「bl-look-other / 外面」; the Gallery document's name without .html", say(mixed));
  await shots(t, "backlinks-look-list");
  await closeMenus(t);

  // The index still reading: the count it has, asked again 2 s later, the count then
  t.check(await openDoc(t, waitFor, f, "笔记/乙.md"), "乙.md open");
  t.check(await shownCount(t, waitFor, "2 个引用", 8000), "still reading: the 2 read so far", say(await button(t)));
  const key = `doc:${f.ids["笔记/乙.md"]}`;
  const asks = () => t.page.evaluate((key) => window.__backlinksAsked.filter((ask) => ask.key === key).map((ask) => ask.at), key);
  const first = await asks();
  await setFakes(t, { ...fakes, [key]: { ok: true, count: 3, items: [f.item("甲.md", now)], more: 2 } });
  t.check(await shownCount(t, waitFor, "3 个引用", 6000), "asked again: 3", say(await button(t)));
  const later = await asks();
  t.check(later.length > first.length && later.at(-1) - first.at(-1) >= 1500, "asked again about 2 s after", say({ first, later }));
  await t.sleep(4500);
  t.check((await asks()).length === later.length, "done reading: not asked again", say(await asks()));

  // No route (404), a failure (500), none: no button
  t.check(await openDoc(t, waitFor, f, "丙.md"), "丙.md open");
  await t.sleep(1500);
  t.check((await button(t)) === null, "404 (no route): no button", say(await button(t)));
  await t.page.evaluate(async (id) => (await import("/src/workbench/app/state/navigation.ts")).openFileInfo(id, "资料.pdf"), f.folder.id);
  t.check(await waitFor(t, async () => (await state(t)).current === `~${f.folder.id}/资料.pdf`, 8000), "资料.pdf open");
  await t.sleep(1500);
  t.check((await button(t)) === null, "500: no button", say(await button(t)));
}
