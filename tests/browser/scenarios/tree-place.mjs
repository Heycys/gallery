import fs from "node:fs/promises";
import path from "node:path";
import { addByCommand } from "./folder-sidebar.mjs";
import { pickLanguage } from "./menu-tidy.mjs";

// The sidebar's delete, new and drag (the user's 2026-12-17, his feedback's items 36, 37 and 38; docs/workbench.md "Local folder columns",
// "Where a new file goes", "Dragging"):
// - trashQuick (36): a column of forty files, each way of putting rows in the bin (a row's 移到回收站, Delete on a chosen row, three chosen and
//   the bar's 移到回收站) five times, each step timed in the page (the press, the request out, its answer, the row gone); the row gone well
//   within the bound (the bin the studio's folder bin: the server's step is the Windows bin's alone on a real machine, its own probe).
//   The row gone before the server answers (the answer held back a second: taken away at the press); a delete that fails puts its row back
//   with a toast saying why; 撤销 puts the file and its row back.
// - newPlacement (37): a file open two folders deep, 新建 makes the new one in its folder right below it (by name it would be last); the ＋
//   of that folder's row makes one at its end; nothing open, 新建 puts it at the end of 我的文档 (by name it would be first); a custom page
//   open, the end of 我的文档 too.
// - treePlaceShots: pictures alone (GALLERY_TEST_SHOTS=<folder>), light and dark, 2x: a row dragged between two rows of its folder, into
//   another folder, into a collection and within it; where 新建 put the new row; a row's menu with 移到回收站 and the moment after it.

const write = async (file, text) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, text);
};
const exists = (file) => fs.stat(file).then(() => true, () => false);
const median = (list) => { const sorted = [...list].sort((a, b) => a - b); return sorted.length ? sorted[Math.floor(sorted.length / 2)] : NaN; };

async function makeFolder(t, { openHome, workbenchPost }, name, files) {
  const root = path.join(t.root, name);
  await fs.rm(root, { recursive: true, force: true });
  for (const [file, text] of Object.entries(files)) await write(path.join(root, ...file.split("/")), text);
  const folder = { root, id: null, state: null };
  await openHome(t);
  t.check((await addByCommand(t, workbenchPost, folder)).status === 200, "the folder registered");
  await openHome(t);
  return folder;
}
const section = (folder) => `.section[data-folder="${folder.id}"]`;
const docRow = (folder, relative) => `${section(folder)} .row.folder-doc[data-path="${relative}"]`;
const rowsOf = (t, folder) => t.page.evaluate((section) => [...document.querySelectorAll(`${section} .row[data-scope="folder"]`)].map((row) => `${row.dataset.depth}:${row.dataset.path}`), section(folder));

// The page's own clock for each step: every request's start and end (fetch wrapped), and the moment rows are gone (a frame's look).
const instrument = (t) => t.page.evaluate(() => {
  if (window.__tp) return;
  const real = window.fetch.bind(window);
  window.__tp = { requests: [] };
  window.fetch = async (input, init) => {
    const url = String(typeof input === "string" ? input : input?.url ?? "");
    const entry = { url, start: performance.now(), end: null };
    window.__tp.requests.push(entry);
    try { return await real(input, init); } finally { entry.end = performance.now(); }
  };
  // Resolves with the time the rows `selectors` are all gone (or null after `ms`).
  window.__tpGone = (selectors, ms = 20000) => new Promise((resolve) => {
    const until = performance.now() + ms;
    const look = () => {
      const now = performance.now();
      if (selectors.every((selector) => !document.querySelector(selector))) { resolve(now); return; }
      if (now > until) { resolve(null); return; }
      requestAnimationFrame(look);
    };
    look();
  });
  window.__tpShown = (selector, ms = 20000) => new Promise((resolve) => {
    const until = performance.now() + ms;
    const look = () => {
      const now = performance.now();
      if (document.querySelector(selector)) { resolve(now); return; }
      if (now > until) { resolve(null); return; }
      requestAnimationFrame(look);
    };
    look();
  });
});
// The first request since `from` whose address (its query left out) ends in `part`: its start and end.
const requestOf = (t, part, from) => t.page.evaluate((part, from) => window.__tp.requests.find((each) => each.start >= from && each.url.split("?")[0].endsWith(part)) ?? null, part, from);

function helpers(t, { waitFor }) {
  const pointAt = (selector) => t.page.evaluate((selector) => {
    const node = document.querySelector(`${selector} .row-title`) ?? document.querySelector(selector);
    node.scrollIntoView({ block: "nearest" });
    const rect = node.getBoundingClientRect();
    return { x: rect.left + Math.min(12, rect.width / 2), y: rect.top + rect.height / 2 };
  }, selector);
  const click = async (selector, { button = "left" } = {}) => {
    const at = await pointAt(selector);
    await t.page.mouse.click(at.x, at.y, { button });
    await t.sleep(200);
  };
  const away = async () => { await t.page.mouse.move(900, 700); await t.sleep(120); };
  const menuOf = async (selector) => {
    await click(selector, { button: "right" });
    await t.page.waitForSelector(".menu .menu-item", { timeout: 5000 });
  };
  const choose = (label) => t.page.evaluate((label) => { [...[...document.querySelectorAll(".menu")].at(-1).querySelectorAll(".menu-item")].find((item) => item.querySelector(".mi-label")?.textContent === label)?.click(); return performance.now(); }, label);
  const pick = async (folder, relatives) => {
    await menuOf(docRow(folder, relatives[0]));
    await choose("选择多个");
    await t.sleep(250);
    for (const relative of relatives.slice(1)) await click(docRow(folder, relative));
    await away();
  };
  const answer = (label) => t.page.evaluate((label) => { const button = [...document.querySelectorAll(".dialog .dialog-btn")].find((each) => each.textContent === label); const now = performance.now(); button?.click(); return button ? now : null; }, label);
  const toastSays = () => t.page.evaluate(() => [...document.querySelectorAll(".toast.show")].map((node) => node.textContent).join(" | "));
  // The files gone from the disk and the toast of this delete (naming the one file, or how many) shown: the answer come back.
  const settled = async (folder, names) => {
    await waitFor(t, async () => (await Promise.all(names.map((name) => exists(path.join(folder.root, name))))).every((there) => !there), 15000);
    const says = names.length === 1 ? `「${names[0]}」` : `${names.length} 项`;
    await waitFor(t, async () => { const text = await toastSays(); return /移至回收区/.test(text) && text.includes(says); }, 15000);
    await t.sleep(300);
  };
  return { click, away, menuOf, choose, pick, answer, settled };
}

export async function trashQuick(t, context) {
  const { waitFor } = context;
  const h = helpers(t, context);
  const names = Array.from({ length: 40 }, (_, at) => `n${String(at + 1).padStart(2, "0")}.md`);
  const folder = await makeFolder(t, context, "回收", Object.fromEntries(names.map((name) => [name, `# ${name}\n\n一段字。\n`])));
  t.check(await waitFor(t, () => t.page.evaluate((selector) => Boolean(document.querySelector(selector)), docRow(folder, "n40.md")), 45000), "the forty rows listed");
  await instrument(t);
  const said = [];
  const bound = Number(process.env.GALLERY_TEST_TRASH_BOUND || 3000);
  let next = 0;
  const take = (count) => names.slice(next, (next += count));

  // A row's 移到回收站 (its menu): the press, the request (folder/trash or the batch's run), the row gone. Each step from the press
  // (`request`: the request out; `whole`: the row gone), `answer` the request's own time, `gone` the row gone after the answer (below
  // zero: before it).
  const menu = { request: [], answer: [], gone: [], whole: [] };
  for (let round = 0; round < 5; round++) {
    const [name] = take(1);
    await h.menuOf(docRow(folder, name));
    const from = await h.choose("移到回收区");
    const gone = await t.page.evaluate((selector) => window.__tpGone([selector]), docRow(folder, name));
    await h.settled(folder, [name]);
    const asked = (await requestOf(t, "folder/trash", from)) ?? (await requestOf(t, "batch-run", from));
    menu.whole.push(gone - from);
    if (asked) { menu.request.push(asked.start - from); menu.answer.push(asked.end - asked.start); menu.gone.push(gone - asked.end); }
  }
  // Delete on a chosen row: asked first (把 1 项移到回收站？), then the row gone.
  const key = { plan: [], card: [], request: [], answer: [], gone: [], whole: [] };
  for (let round = 0; round < 5; round++) {
    const [name] = take(1);
    await h.pick(folder, [name]);
    await t.page.focus(docRow(folder, name));
    const from = await t.page.evaluate(() => performance.now());
    await t.press("Delete");
    const card = await t.page.evaluate(() => window.__tpShown(".dialog .dialog-btn"));
    const planned = await requestOf(t, "batch-plan", from);
    if (planned) key.plan.push(planned.end - planned.start);
    key.card.push(card - from);
    const yes = await h.answer("移到回收站");
    const gone = await t.page.evaluate((selector) => window.__tpGone([selector]), docRow(folder, name));
    await h.settled(folder, [name]);
    const ran = await requestOf(t, "batch-run", yes);
    key.whole.push(gone - yes);
    if (ran) { key.request.push(ran.start - yes); key.answer.push(ran.end - ran.start); key.gone.push(gone - ran.end); }
  }
  // Three chosen, the bar's 移到回收站: asked once, then the three rows gone.
  const many = { plan: [], card: [], request: [], answer: [], gone: [], whole: [] };
  for (let round = 0; round < 5; round++) {
    const three = take(3);
    await h.pick(folder, three);
    const from = await t.page.evaluate(() => { const now = performance.now(); document.querySelector(".sb-picks-trash").click(); return now; });
    const card = await t.page.evaluate(() => window.__tpShown(".dialog .dialog-btn"));
    const planned = await requestOf(t, "batch-plan", from);
    if (planned) many.plan.push(planned.end - planned.start);
    many.card.push(card - from);
    const yes = await h.answer("移到回收站");
    const gone = await t.page.evaluate((selectors) => window.__tpGone(selectors), three.map((name) => docRow(folder, name)));
    await h.settled(folder, three);
    const ran = await requestOf(t, "batch-run", yes);
    many.whole.push(gone - yes);
    if (ran) { many.request.push(ran.start - yes); many.answer.push(ran.end - ran.start); many.gone.push(gone - ran.end); }
  }
  const line = (name, parts) => `${name}: ${Object.entries(parts).map(([part, list]) => `${part} ${median(list).toFixed(0)} ms [${list.map((ms) => ms.toFixed(0)).join(" ")}]`).join("; ")}`;
  said.push(line("row menu", menu), line("Delete", key), line("three chosen", many));
  for (const each of said) console.log(`  [trashQuick] ${each}`);
  if (process.env.GALLERY_TEST_TIMES) await fs.writeFile(process.env.GALLERY_TEST_TIMES, `${said.join("\n")}\n`);
  t.check(menu.whole.length === 5 && Math.max(...menu.whole) < bound, `a row's 移到回收站: the row gone within ${bound} ms each time`, said[0]);
  t.check(key.whole.length === 5 && Math.max(...key.whole) < bound, `Delete, then 移到回收站: the row gone within ${bound} ms each time`, said[1]);
  t.check(many.whole.length === 5 && Math.max(...many.whole) < bound, `three chosen: the rows gone within ${bound} ms each time`, said[2]);
  t.check((await rowsOf(t, folder)).length === names.length - next, "the rest of the column there", JSON.stringify(await rowsOf(t, folder)));

  // The row gone before the server answers: its answer held back a second (the page's fetch of folder/trash waits), the row gone at once.
  {
    const [name] = take(1);
    await t.page.evaluate(() => { window.__tpHold = 1000; });
    await holdTrash(t);
    await h.menuOf(docRow(folder, name));
    const from = await h.choose("移到回收区");
    const gone = await t.page.evaluate((selector) => window.__tpGone([selector], 5000), docRow(folder, name));
    await h.settled(folder, [name]);
    await waitFor(t, async () => (await requestOf(t, "folder/trash", from))?.end != null, 15000);
    const asked = await requestOf(t, "folder/trash", from);
    t.check(gone !== null && gone - from < 500 && asked?.end > gone, "the row gone at the press, before the answer", JSON.stringify({ gone: gone && gone - from, end: asked?.end && asked.end - from }));
    // 撤销: the file and its row back.
    await t.page.evaluate((name) => [...document.querySelectorAll(".toast.show")].filter((node) => node.textContent.includes(name)).flatMap((node) => [...node.querySelectorAll("button")]).find((node) => node.textContent === "撤销")?.click(), name);
    t.check(await waitFor(t, () => exists(path.join(folder.root, name)), 10000), "撤销: the file back");
    t.check(await waitFor(t, () => t.page.evaluate((selector) => Boolean(document.querySelector(selector)), docRow(folder, name)), 10000), "撤销: its row back");
  }
  // One that fails (the server refuses it: the page's fetch answers 409): its row back, a toast saying why, the file where it was.
  {
    const name = names.at(-1);
    await t.page.evaluate(() => { window.__tpHold = 0; window.__tpRefuse = true; });
    await h.menuOf(docRow(folder, name));
    const from = await h.choose("移到回收区");
    const gone = await t.page.evaluate((selector) => window.__tpGone([selector], 3000), docRow(folder, name));
    t.check(gone !== null, "taken away at the press", String(gone && gone - from));
    t.check(await waitFor(t, () => t.page.evaluate((selector) => Boolean(document.querySelector(selector)), docRow(folder, name)), 8000), "refused: its row back");
    let told = "";
    t.check(await waitFor(t, async () => (told = await t.page.evaluate(() => [...document.querySelectorAll(".toast")].map((node) => node.textContent).join(" | "))).includes("测试拒绝了"), 5000), "a toast says why", told);
    t.check(await exists(path.join(folder.root, name)), "the file where it was");
    await t.page.evaluate(() => { window.__tpRefuse = false; });
  }
  // The document open trashed (tree-place's check): saved, then left at once, before its request goes (navigation.ts leaveForTrash), and
  // never 没有找到这个页面, whichever of the tree's news and the answer comes first; refused, it is open again.
  await t.page.evaluate(() => {
    window.__tpToasts = [];
    const look = () => { for (const node of document.querySelectorAll(".toast")) { const text = node.textContent; if (text && !window.__tpToasts.includes(text)) window.__tpToasts.push(text); } };
    new MutationObserver(look).observe(document.body, { childList: true, subtree: true, characterData: true });
  });
  const openRow = async (name) => {
    await h.click(docRow(folder, name));
    await waitFor(t, () => t.page.evaluate((selector) => Boolean(document.querySelector(selector)?.classList.contains("selected")), docRow(folder, name)), 8000);
    await t.sleep(700);
    return nav(t, "currentEntry");
  };
  const notFound = () => t.page.evaluate(() => window.__tpToasts.filter((text) => text.includes("没有找到这个页面")));
  {
    // Its request held back 1.5 s before it goes (a slow bin): the page already elsewhere 400 ms after the press, nothing sent yet.
    const [name] = take(1);
    const open = await openRow(name);
    await t.page.evaluate(() => { window.__tpHold = 1500; window.__tpHoldAfter = 0; });
    await h.menuOf(docRow(folder, name));
    const from = await h.choose("移到回收区");
    await t.sleep(400);
    const now = await nav(t, "currentEntry");
    const asked = await requestOf(t, "folder/trash", from);
    t.check(open && now !== open && !asked, "the document open: left at the press, before its request went", JSON.stringify({ open, now, asked }));
    await h.settled(folder, [name]);
    t.check((await nav(t, "currentEntry")) === now, "and stays where it went", String(await nav(t, "currentEntry")));
    // The answer held back after the server has done it (the tree's news first): no 没有找到这个页面 over the toast.
    const [other] = take(1);
    const second = await openRow(other);
    await t.page.evaluate(() => { window.__tpHold = 0; window.__tpHoldAfter = 900; });
    await h.menuOf(docRow(folder, other));
    await h.choose("移到回收区");
    await h.settled(folder, [other]);
    t.check((await nav(t, "currentEntry")) !== second, "the news first: left all the same");
    t.check((await notFound()).length === 0, "no 没有找到这个页面 either time", JSON.stringify(await t.page.evaluate(() => window.__tpToasts)));
    // Refused (409 after 400 ms): left at the press, then open again, its row back.
    const [third] = take(1);
    const again = await openRow(third);
    await t.page.evaluate(() => { window.__tpHoldAfter = 0; window.__tpRefuse = true; });
    await h.menuOf(docRow(folder, third));
    await h.choose("移到回收区");
    await t.sleep(200);
    t.check((await nav(t, "currentEntry")) !== again, "refused: left at the press");
    t.check(await waitFor(t, async () => (await nav(t, "currentEntry")) === again, 8000), "refused: open again", String(await nav(t, "currentEntry")));
    t.check(await waitFor(t, () => t.page.evaluate((selector) => Boolean(document.querySelector(selector)), docRow(folder, third)), 8000), "refused: its row back");
    await t.page.evaluate(() => { window.__tpRefuse = false; });
  }
  // Three chosen and trashed (tree-place's check): choosing ends at the yes (no bar saying 已选 0 项 while the run is on its way); a run
  // refused as a whole gives the choice back as it was.
  {
    const three = take(3);
    await t.page.evaluate(() => { window.__tpRunHold = 1500; });
    await h.pick(folder, three);
    await t.page.evaluate(() => document.querySelector(".sb-picks-trash").click());
    await t.page.waitForSelector(".dialog .dialog-btn", { timeout: 6000 });
    await h.answer("移到回收站");
    await t.sleep(300);
    const bar = await t.page.evaluate(() => ({ bar: document.querySelector(".sb-picks")?.textContent ?? null, running: Boolean(document.querySelector(".sb-picks.running")), picked: document.querySelectorAll(".row.picked").length }));
    t.check(bar.bar === null && bar.picked === 0, "three chosen, at the yes: choosing over (no 已选 0 项, no row chosen)", JSON.stringify(bar));
    await h.settled(folder, three);
    const refusedThree = take(3);
    await t.page.evaluate(() => { window.__tpRunHold = 0; window.__tpRunRefuse = true; });
    await h.pick(folder, refusedThree);
    await t.page.evaluate(() => document.querySelector(".sb-picks-trash").click());
    await t.page.waitForSelector(".dialog .dialog-btn", { timeout: 6000 });
    await h.answer("移到回收站");
    let back = null;
    t.check(await waitFor(t, async () => { back = await t.page.evaluate(() => ({ bar: document.querySelector(".sb-picks:not(.running) .sb-picks-count")?.textContent ?? null, picked: document.querySelectorAll(".row.picked").length })); return back.bar === "已选 3 项" && back.picked === 3; }, 8000), "the run refused: the three chosen again", JSON.stringify(back));
    for (const name of refusedThree) t.check(await exists(path.join(folder.root, name)), `${name} where it was`);
    await t.page.evaluate(() => { window.__tpRunRefuse = false; });
    await t.press("Escape");
  }
  t.check(t.takeErrors().length === 0, "no page error");
}

// The page's fetch of folder/trash held back window.__tpHold ms before it goes, its answer window.__tpHoldAfter ms after the server is
// done, or answered 409 (window.__tpRefuse); a batch's run (batch-run) held back window.__tpRunHold ms or answered 409 (window.__tpRunRefuse).
const holdTrash = (t) => t.page.evaluate(() => {
  if (window.__tpHeld) return;
  window.__tpHeld = true;
  const inner = window.fetch;
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const refused = () => new Response(JSON.stringify({ ok: false, reason: "changed", message: "测试拒绝了这次删除" }), { status: 409, headers: { "Content-Type": "application/json" } });
  window.fetch = async (input, init) => {
    const url = String(typeof input === "string" ? input : input?.url ?? "").split("?")[0];
    if (url.endsWith("/folder/trash")) {
      if (window.__tpRefuse) { await wait(400); return refused(); }
      if (window.__tpHold) await wait(window.__tpHold);
      const answer = await inner(input, init);
      if (window.__tpHoldAfter) await wait(window.__tpHoldAfter);
      return answer;
    }
    if (url.endsWith("/folder/batch-run")) {
      if (window.__tpRunRefuse) { await wait(300); return refused(); }
      if (window.__tpRunHold) await wait(window.__tpRunHold);
    }
    return inner(input, init);
  };
});

// The workbench with no address (nothing asked to open): a navigation the page itself starts meanwhile (ERR_ABORTED) tried again.
async function bare(t) {
  for (let tries = 0; ; tries++) {
    try { await t.page.goto(t.home().split("#")[0], { waitUntil: "load" }); return; } catch (error) {
      if (tries >= 3 || !/ERR_ABORTED|frame was detached/i.test(String(error))) throw error;
      await t.sleep(800);
    }
  }
}

// What a level of a folder column lists, in order (each row's path), and the paths of the documents directly in it.
const levelOf = (t, selector, dir) => t.page.evaluate((selector, dir) => [...document.querySelectorAll(`${selector} .row.folder-doc`)].map((row) => row.dataset.path).filter((each) => (each.includes("/") ? each.slice(0, each.lastIndexOf("/")) : "") === dir), selector, dir);
const nav = (t, name, ...args) => t.page.evaluate(async (name, args) => (await import("/src/workbench/app/state/navigation.ts"))[name](...args), name, args);
async function expand(t, selector) {
  await t.page.waitForSelector(selector, { timeout: 25000 });
  if ((await t.page.evaluate((selector) => document.querySelector(selector).getAttribute("aria-expanded"), selector)) !== "true") await t.page.click(`${selector} .row-title`);
}
// 新建 at the sidebar's head: its menu, Enter (新建 Gallery 文档, the first row): the new file's row, once it shows (its path).
async function newFromHead(t, waitFor, selector, before) {
  await t.page.click(".sb-new");
  await t.page.waitForSelector(".menu-item.active", { timeout: 5000 });
  await t.press("Enter");
  let made = null;
  await waitFor(t, async () => {
    const now = await t.page.evaluate((selector) => [...document.querySelectorAll(`${selector} .row.folder-doc`)].map((row) => row.dataset.path), selector);
    made = now.find((each) => !before.includes(each)) ?? null;
    return made !== null;
  }, 15000);
  await t.sleep(600);
  return made;
}
const allDocs = (t, selector) => t.page.evaluate((selector) => [...document.querySelectorAll(`${selector} .row.folder-doc`)].map((row) => row.dataset.path), selector);
// 我的文档's column (the studio): the section holding a row of the file `relative`.
const mineOf = (t, relative) => t.page.evaluate((relative) => { const row = document.querySelector(`.section[data-folder] .row.folder-doc[data-path="${relative}"]`); return row ? `.section[data-folder="${row.closest(".section").dataset.folder}"]` : null; }, relative);

export async function newPlacement(t, context) {
  const { waitFor } = context;
  // 我的文档's root: two files whose names come after 未命名 (by pinyin: wei < xia < yang), so that by name the new one would be first.
  for (const name of ["下午.md", "阳光.md"]) await write(path.join(t.studio, name), `# ${name.replace(/\.md$/, "")}\n`);
  // a, b, c by name (Latin before Han): by name 未命名.html would come after c.md.
  const folder = await makeFolder(t, context, "放置", { "项目/计划/a.md": "# a\n", "项目/计划/b.md": "# b\n", "项目/计划/c.md": "# c\n", "根.md": "# 根\n" });
  const column = section(folder);
  await expand(t, `${column} .row.folder-dir[data-path="项目"]`);
  await expand(t, `${column} .row.folder-dir[data-path="项目/计划"]`);
  await t.page.waitForSelector(docRow(folder, "项目/计划/c.md"), { timeout: 20000 });
  // A file open two folders deep: right below it.
  await t.page.click(`${docRow(folder, "项目/计划/b.md")} .row-title`);
  await waitFor(t, async () => /\/.+/.test((await nav(t, "currentEntry")) ?? ""), 8000);
  await t.sleep(800);
  const one = await newFromHead(t, waitFor, column, await allDocs(t, column));
  t.check(one === "项目/计划/未命名.html", "新建 with b.md open: in its folder", String(one));
  t.check(JSON.stringify(await levelOf(t, column, "项目/计划")) === JSON.stringify(["项目/计划/a.md", "项目/计划/b.md", "项目/计划/未命名.html", "项目/计划/c.md"]), "right below b.md", JSON.stringify(await levelOf(t, column, "项目/计划")));
  // Its first title, a digit first (by name it would be first): the file renamed by it, its row still below b.md (the user's 总是放到这一栏的第一个).
  await t.sleep(900);
  await t.page.keyboard.type("0 号计划");
  await t.press("Enter");
  let titled = [];
  t.check(await waitFor(t, async () => (titled = await levelOf(t, column, "项目/计划")).includes("项目/计划/0 号计划.html"), 15000), "renamed by its first title", JSON.stringify(titled));
  t.check(JSON.stringify(titled) === JSON.stringify(["项目/计划/a.md", "项目/计划/b.md", "项目/计划/0 号计划.html", "项目/计划/c.md"]), "renamed: still right below b.md", JSON.stringify(titled));
  // That folder's row's ＋, the new one open: the folder asked for, at its end.
  const plusBefore = await allDocs(t, column);
  const dirRow = `${column} .row.folder-dir[data-path="项目/计划"]`;
  await t.page.hover(dirRow);
  await t.sleep(150);
  await t.page.click(`${dirRow} .row-act[aria-label="在这个文件夹里新建文档"]`);
  await t.page.waitForSelector(".menu-item.active", { timeout: 5000 });
  await t.press("Enter");
  let plus = null;
  await waitFor(t, async () => { plus = (await allDocs(t, column)).find((each) => !plusBefore.includes(each)) ?? null; return plus !== null; }, 15000);
  t.check(plus === "项目/计划/未命名.html", "the folder row's ＋: in that folder (未命名.html free again: the first one took its title)", String(plus));
  await t.sleep(600);
  t.check((await levelOf(t, column, "项目/计划")).at(-1) === plus, "the ＋: at its end", JSON.stringify(await levelOf(t, column, "项目/计划")));
  // 全部文件 (the review's: folder/entries by the disk's names): the same places, and 新建 there with a.md open right below it.
  const allFiles = async () => {
    const head = await t.page.evaluate((id) => { const rect = document.querySelector(`.sec-head[data-column="${id}"]`).getBoundingClientRect(); return { x: rect.left + 40, y: rect.top + rect.height / 2 }; }, folder.id);
    await t.page.mouse.click(head.x, head.y, { button: "right" });
    await t.page.waitForSelector(".menu .menu-item", { timeout: 5000 });
    await t.page.evaluate(() => [...[...document.querySelectorAll(".menu")].at(-1).querySelectorAll(".menu-item")].find((node) => node.querySelector(".mi-label")?.textContent === "显示全部文件")?.click());
    await t.sleep(600);
    await t.press("Escape");
  };
  await allFiles();
  await t.page.waitForSelector(`${column} .row.entry-dir[data-path="项目"]`, { timeout: 10000 });
  await expand(t, `${column} .row.entry-dir[data-path="项目"]`);
  await expand(t, `${column} .row.entry-dir[data-path="项目/计划"]`);
  let shownAll = [];
  await waitFor(t, async () => (shownAll = await levelOf(t, column, "项目/计划")).length === 5, 10000);
  t.check(JSON.stringify(shownAll) === JSON.stringify(["项目/计划/a.md", "项目/计划/b.md", "项目/计划/0 号计划.html", "项目/计划/c.md", plus]), "全部文件: where 新建 and ＋ put them", JSON.stringify(shownAll));
  await t.page.click(`${docRow(folder, "项目/计划/a.md")} .row-title`);
  await waitFor(t, async () => /\/.+/.test((await nav(t, "currentEntry")) ?? "") && (await t.page.evaluate((selector) => Boolean(document.querySelector(selector)?.classList.contains("selected")), docRow(folder, "项目/计划/a.md"))), 8000);
  await t.sleep(800);
  const inAll = await newFromHead(t, waitFor, column, await allDocs(t, column));
  const allNow = await levelOf(t, column, "项目/计划");
  t.check(inAll !== null && allNow.indexOf(inAll) === allNow.indexOf("项目/计划/a.md") + 1, "全部文件, a.md open: right below it", JSON.stringify({ inAll, allNow }));
  await t.press("Escape");
  await allFiles(); // back to 文档
  // Nothing open (the workbench opened with no address, no custom page to go to): the end of 我的文档, longer than the window, the new row
  // scrolled into view (tree-place's check: a new row out of sight was nowhere to be seen).
  for (let at = 1; at <= 36; at++) await write(path.join(t.studio, `a${String(at).padStart(2, "0")}.md`), `# a${at}\n`);
  await t.blank();
  await bare(t);
  await t.page.waitForSelector(".section[data-folder] .row", { timeout: 20000 });
  await t.page.waitForSelector(docRow(folder, "项目/计划/c.md"), { timeout: 15000 }).catch(() => {});
  await t.sleep(800);
  const mine = await mineOf(t, "下午.md");
  t.check(mine !== null && mine !== column, "我的文档's column");
  t.check((await nav(t, "currentEntry")) === null && (await nav(t, "currentPage")) === null, "nothing open", JSON.stringify([await nav(t, "currentEntry"), await nav(t, "currentPage")]));
  const two = await newFromHead(t, waitFor, mine, await allDocs(t, mine));
  t.check(two === "未命名.html", "nothing open: in 我的文档's root", String(two));
  t.check(JSON.stringify((await levelOf(t, mine, "")).slice(-3)) === JSON.stringify(["下午.md", "阳光.md", "未命名.html"]), "at its end (by name it would be first)", JSON.stringify(await levelOf(t, mine, "")));
  let seen = null;
  t.check(await waitFor(t, async () => {
    seen = await t.page.evaluate((selector) => { const row = document.querySelector(selector); const box = document.querySelector(".sb-scroll")?.getBoundingClientRect(); if (!row || !box) return null; const rect = row.getBoundingClientRect(); return { top: Math.round(rect.top), bottom: Math.round(rect.bottom), from: Math.round(box.top), to: Math.round(box.bottom), scrolled: document.querySelector(".sb-scroll").scrollTop }; }, `${mine} .row.folder-doc[data-path="未命名.html"]`);
    return Boolean(seen && seen.top >= seen.from && seen.bottom <= seen.to);
  }, 5000), "the new row scrolled into the sidebar's view", JSON.stringify(seen));
  t.check(Boolean(seen?.scrolled > 0), "the sidebar scrolled down to it", JSON.stringify(seen));
  // A custom page open: the end of 我的文档 too.
  t.gallery("page", "new", "reading", "读书");
  await t.restart();
  await bare(t);
  await t.page.waitForSelector('.sb-page[data-page="reading"]', { timeout: 20000 });
  await t.page.click('.sb-page[data-page="reading"]');
  await waitFor(t, async () => (await nav(t, "currentPage")) === "reading", 8000);
  await t.sleep(500);
  const mineNow = (await mineOf(t, "下午.md")) ?? mine;
  const three = await newFromHead(t, waitFor, mineNow, await allDocs(t, mineNow));
  t.check(three === "未命名 2.html", "a custom page open: in 我的文档's root", String(three));
  t.check((await levelOf(t, mineNow, "")).at(-1) === three, "at its end", JSON.stringify(await levelOf(t, mineNow, "")));
  t.check(t.takeErrors().length === 0, "no page error");
}

// Pictures alone (GALLERY_TEST_SHOTS): the drag's badge (between two rows of its folder, into another folder, into a collection, within
// it), where 新建 put the new row, a row's menu with 移到回收站 and the moment after it; light and dark, 2x.
export async function treePlaceShots(t, context) {
  const shots = process.env.GALLERY_TEST_SHOTS;
  if (!shots) { t.check(true, "no GALLERY_TEST_SHOTS: no pictures"); return; }
  const { waitFor } = context;
  await fs.mkdir(shots, { recursive: true });
  await t.page.setViewport({ width: 1280, height: 800, deviceScaleFactor: Number(process.env.GALLERY_TEST_DSF || 2) });
  const mood = async (scheme) => { await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }, { name: "prefers-reduced-motion", value: "reduce" }]); await t.sleep(250); };
  const clip = async (height = 620) => t.page.evaluate((height) => { const rect = document.querySelector(".sidebar").getBoundingClientRect(); return { x: 0, y: 0, width: Math.ceil(rect.right) + 300, height: Math.min(height, innerHeight) }; }, height);
  const both = async (name, height) => {
    const area = await clip(height);
    for (const scheme of ["light", "dark"]) {
      await mood(scheme);
      await t.page.screenshot({ path: path.join(shots, `${name}-${scheme}.png`), clip: area });
    }
    await mood("light");
  };
  const boxOf = (selector) => t.page.evaluate((selector) => { const rect = document.querySelector(selector).getBoundingClientRect(); return { x: rect.left + 60, y: rect.top + rect.height / 2, top: rect.top, bottom: rect.bottom }; }, selector);
  // A press on `from`, held at `to`: the pictures, then Esc and let go (nothing done).
  const held = async (from, to, name) => {
    const start = await boxOf(from);
    await t.page.mouse.move(start.x, start.y);
    await t.page.mouse.down();
    await t.page.mouse.move(start.x, start.y + 8, { steps: 3 });
    await t.page.mouse.move(to.x, to.y, { steps: 12 });
    await t.sleep(350);
    const seen = await t.page.evaluate(() => ({ badge: document.querySelector(".drag-ghost .drag-badge:not([hidden])")?.textContent ?? null, line: Boolean(document.querySelector(".drop-line.show")) }));
    await both(name);
    await t.page.keyboard.press("Escape");
    await t.sleep(150);
    await t.page.mouse.up();
    await t.sleep(400);
    return seen;
  };
  const folder = await makeFolder(t, context, "项目笔记", { "周报/第 48 周.md": "# 第 48 周\n", "周报/第 49 周.md": "# 第 49 周\n", "周报/第 50 周.md": "# 第 50 周\n", "归档/旧计划.md": "# 旧计划\n", "目标.md": "# 目标\n", "访谈.md": "# 访谈\n" });
  const column = section(folder);
  try {
    await expand(t, `${column} .row.folder-dir[data-path="周报"]`);
    await t.page.waitForSelector(docRow(folder, "周报/第 50 周.md"), { timeout: 10000 });
    // Between two rows of its folder (the order alone) and onto another folder's row (a move).
    const between = await boxOf(docRow(folder, "周报/第 49 周.md"));
    const order = await held(docRow(folder, "周报/第 50 周.md"), { x: between.x, y: between.top + 3 }, "drag-reorder");
    const onArchive = await boxOf(`${column} .row.folder-dir[data-path="归档"]`);
    const move = await held(docRow(folder, "周报/第 50 周.md"), { x: onArchive.x, y: onArchive.y }, "drag-move");
    // A collection: made from 目标.md's row menu (添加到合集 › 新建合集…), then 访谈.md dragged into it, then its item within it.
    await t.page.hover(docRow(folder, "目标.md"));
    await t.page.evaluate((selector) => document.querySelector(`${selector} .row-act[aria-label="更多操作"]`).click(), docRow(folder, "目标.md"));
    await t.page.waitForSelector(".menu-item", { timeout: 5000 });
    const item = async (label, hover) => {
      const at = await t.page.evaluate((label) => { const node = [...[...document.querySelectorAll(".menu")].at(-1).querySelectorAll(".menu-item")].find((each) => each.querySelector(".mi-label")?.textContent === label); if (!node) return null; const rect = node.getBoundingClientRect(); return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }; }, label);
      if (!at) return;
      if (hover) { await t.page.mouse.move(at.x - 20, at.y); await t.page.mouse.move(at.x, at.y, { steps: 3 }); await t.sleep(450); } else await t.page.mouse.click(at.x, at.y);
    };
    await item("添加到合集", true);
    await item("新建合集…", false);
    const area = '.section[data-section="collections"]';
    await waitFor(t, () => t.page.evaluate((area) => Boolean(document.querySelector(`${area} .row[data-kind="coll"] .row-rename`)), area), 8000);
    await t.page.keyboard.type("Q4 复盘");
    await t.page.keyboard.press("Enter");
    await t.sleep(800);
    const coll = await t.page.evaluate((area) => document.querySelector(`${area} .row[data-kind="coll"]`)?.dataset.coll ?? null, area);
    const goal = `${area} .row[data-coll="${coll}"][data-item]`;
    await t.page.waitForSelector(goal, { timeout: 8000 });
    const onGoal = await boxOf(goal);
    const add = await held(docRow(folder, "访谈.md"), { x: onGoal.x, y: onGoal.y }, "drag-collection-add");
    // Let go this time: 访谈.md in the collection, under 目标.
    const start = await boxOf(docRow(folder, "访谈.md"));
    await t.page.mouse.move(start.x, start.y);
    await t.page.mouse.down();
    await t.page.mouse.move(start.x, start.y + 8, { steps: 3 });
    await t.page.mouse.move(onGoal.x, onGoal.bottom + 4, { steps: 12 });
    await t.sleep(300);
    await t.page.mouse.up();
    await waitFor(t, () => t.page.evaluate((area, coll) => document.querySelectorAll(`${area} .row[data-coll="${coll}"][data-item]`).length >= 2, area, coll), 6000);
    await t.sleep(300);
    const items = await t.page.evaluate((area, coll) => [...document.querySelectorAll(`${area} .row[data-coll="${coll}"][data-item]`)].map((row) => row.dataset.item), area, coll);
    let within = null;
    if (items.length >= 2) {
      const top = await boxOf(`${area} .row[data-coll="${coll}"][data-item="${items[0]}"]`);
      within = await held(`${area} .row[data-coll="${coll}"][data-item="${items.at(-1)}"]`, { x: top.x, y: top.top + 3 }, "drag-collection-reorder");
    }
    console.log(`  [treePlaceShots] badges: reorder ${order.badge} (line ${order.line}); move ${move.badge}; into a collection ${add.badge}; within it ${within ? within.badge : "(not held)"} (line ${within ? within.line : "-"})`);
    // 新建 with 第 49 周 open: where the new row went.
    await t.page.click(`${docRow(folder, "周报/第 49 周.md")} .row-title`);
    await t.sleep(1200);
    const made = await newFromHead(t, waitFor, column, await allDocs(t, column));
    await t.page.mouse.move(900, 700);
    await t.page.evaluate(() => document.activeElement?.blur?.());
    await t.sleep(600);
    console.log(`  [treePlaceShots] 新建 made ${made}; 周报: ${JSON.stringify(await levelOf(t, column, "周报"))}`);
    await both("new-below-open");
    // A row's menu with 移到回收站 under the pointer, and the moment after the press (a window tall enough for the whole menu).
    await t.page.setViewport({ width: 1280, height: 1100, deviceScaleFactor: Number(process.env.GALLERY_TEST_DSF || 2) });
    await t.sleep(500);
    // 草稿.md, made by another program now, for the dark one's press. (A change of the color scheme closes a menu: each scheme's menu opened anew.)
    await write(path.join(folder.root, "归档", "草稿.md"), "# 草稿\n");
    await t.page.waitForSelector(docRow(folder, "归档/草稿.md"), { timeout: 15000 });
    const menuAt = async (row) => {
      await waitFor(t, () => t.page.evaluate(() => !document.querySelector(".menu")), 3000);
      await expand(t, `${column} .row.folder-dir[data-path="周报"]`);
      await t.page.waitForSelector(row, { timeout: 8000 });
      const at = await boxOf(row);
      await t.page.mouse.move(at.x, at.y, { steps: 2 });
      await t.sleep(150);
      await t.page.mouse.click(at.x, at.y, { button: "right" });
      await waitFor(t, () => t.page.evaluate(() => [...document.querySelectorAll(".menu .menu-item .mi-label")].some((node) => node.textContent === "移到回收区")), 5000);
      await t.sleep(300);
      const trashAt = await t.page.evaluate(() => { const node = [...[...document.querySelectorAll(".menu")].at(-1).querySelectorAll(".menu-item")].find((each) => each.querySelector(".mi-label")?.textContent === "移到回收区"); const rect = node.getBoundingClientRect(); return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }; });
      await t.page.mouse.move(trashAt.x - 30, trashAt.y, { steps: 3 });
      await t.page.mouse.move(trashAt.x, trashAt.y, { steps: 3 });
      await t.sleep(300);
      return trashAt;
    };
    const area1 = await clip(1100);
    for (const scheme of ["light", "dark"]) {
      await mood(scheme);
      await menuAt(docRow(folder, "周报/第 48 周.md"));
      await t.page.screenshot({ path: path.join(shots, `trash-menu-${scheme}.png`), clip: area1 });
      await t.page.keyboard.press("Escape");
      await t.sleep(250);
    }
    // The press, in each scheme: 第 48 周 in the light, 草稿 in the dark, 120 ms after.
    for (const [scheme, file] of [["light", "周报/第 48 周.md"], ["dark", "归档/草稿.md"]]) {
      await mood(scheme);
      const row = docRow(folder, file);
      const trashAt = await menuAt(row);
      await t.page.mouse.click(trashAt.x, trashAt.y);
      await t.sleep(120);
      await t.page.screenshot({ path: path.join(shots, `trash-after-120ms-${scheme}.png`), clip: area1 });
      const left = await t.page.evaluate((row) => Boolean(document.querySelector(row)), row);
      const gone = await waitFor(t, async () => !(await exists(path.join(folder.root, ...file.split("/")))), 10000);
      console.log(`  [treePlaceShots] 120 ms after 移到回收站 (${scheme}): row ${left ? "still there" : "gone"}; file ${gone ? "in the bin" : "still there"}`);
      await t.sleep(400);
    }
    await mood("light");
    await both("trash-done", 1100);
    await t.page.setViewport({ width: 1280, height: 800, deviceScaleFactor: Number(process.env.GALLERY_TEST_DSF || 2) });
    await t.sleep(400);
    // A narrow window: the order alone (no badge, the line).
    await t.page.setViewport({ width: 760, height: 640, deviceScaleFactor: Number(process.env.GALLERY_TEST_DSF || 2) });
    await t.sleep(600);
    // The sidebar drawn over the page there: opened by the top bar's button.
    if (!(await t.page.evaluate((selector) => { const rect = document.querySelector(selector)?.getBoundingClientRect(); return Boolean(rect && rect.right > 40 && rect.left >= 0); }, docRow(folder, "周报/第 49 周.md")))) {
      await t.page.click(".tb-menu");
      await t.sleep(700);
    }
    const narrowAt = await boxOf(docRow(folder, "周报/第 49 周.md"));
    const narrow = await held(docRow(folder, "周报/第 50 周.md"), { x: narrowAt.x, y: narrowAt.top + 3 }, "narrow-drag-reorder");
    await t.page.setViewport({ width: 1280, height: 800, deviceScaleFactor: Number(process.env.GALLERY_TEST_DSF || 2) });
    await t.sleep(600);
    // English: into a collection (Add to collection) and between two rows (none).
    const settings = async (label) => {
      await pickLanguage(t, label); // 设置 › 界面语言 › English or 简体中文
      await t.sleep(800);
    };
    await settings("English");
    await t.page.waitForFunction(() => document.documentElement.lang === "en", { timeout: 20000 }).catch(() => {});
    await t.sleep(1200);
    await t.page.waitForSelector(goal, { timeout: 15000 });
    await expand(t, `${column} .row.folder-dir[data-path="周报"]`);
    await t.page.waitForSelector(docRow(folder, "周报/第 50 周.md"), { timeout: 10000 });
    const onGoalEn = await boxOf(goal);
    const addEn = await held(docRow(folder, "周报/第 50 周.md"), { x: onGoalEn.x, y: onGoalEn.y }, "english-drag-collection-add");
    const betweenEn = await boxOf(docRow(folder, "周报/第 49 周.md"));
    const orderEn = await held(docRow(folder, "周报/第 50 周.md"), { x: betweenEn.x, y: betweenEn.top + 3 }, "english-drag-reorder");
    const moveEn = await held(docRow(folder, "周报/第 50 周.md"), { x: onArchive.x, y: (await boxOf(`${column} .row.folder-dir[data-path="归档"]`)).y }, "english-drag-move");
    console.log(`  [treePlaceShots] narrow: ${narrow.badge} (line ${narrow.line}); English: into a collection ${addEn.badge}; reorder ${orderEn.badge} (line ${orderEn.line}); move ${moveEn.badge}`);
    await settings("中文");
    await t.page.waitForFunction(() => document.documentElement.lang !== "en", { timeout: 20000 }).catch(() => {});
  } finally {
    for (const name of ["data/workbench.json", "data/workbench.lock"]) await fs.rm(path.join(t.root, name), { recursive: true, force: true, maxRetries: 5 });
    await t.restart();
  }
  t.check(true, "pictures taken");
}
