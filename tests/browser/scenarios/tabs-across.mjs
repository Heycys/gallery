// A tab dragged to the other side of a split, and 向右分屏 of a tab's own menu (0.5.5, the owner's: 把标签页拖动到另一个屏，然后松开，就变成了单屏多标签页;
// 把被右键的标签页向右分屏，左边的就是这个被右键的左边的页面变成左屏，左边没有就右边，就近; src/workbench/app/lib/rowDrag.ts `across`, state/splitNav.ts
// moveTabAcross and splitTabRight; docs/workbench.md "The tab bar" and "Split view, moves and tabs"). By the browser's own mouse.
// - tabAcross: 甲 and 丙 on the left, 乙 and 丁 on the right, 甲 with words just typed. 甲 held and moved over the right strip: a copy of it goes
//   with the pointer, further than its own strip, the right strip makes room, the left one closes up, both orders as they were; Esc: all back;
//   over the sidebar, let go: all back. Let go between 乙 and 丁: there and shown, its page the same one (not loaded again, never asked to
//   leave) with the words, 丙 shown on the left, the divider where it was. A tab that is not shown dragged over: shown there, the left side
//   as it was. The left side's last tab dragged over: one side with all four, its page the same one again. Held over the other side's page
//   counts as over its strip. The thin line under the bar: with several tabs in one side only once the page is scrolled, under both of two sides
//   always.
// - tabSplitRight: three tabs. The menu of a tab: 关闭标签页, 关闭其他标签页, a line, 向右分屏, 复制路径. 向右分屏 of the one shown in the middle: it on the
//   right with the focus, its page the same one, its neighbour at the left on the left; grey on the right side, and for the only one at the
//   left. One side again: of the first, its neighbour at the right on the left; of one not shown whose neighbour is not the one shown: the
//   neighbour shown. 向右分屏… of the bar's blank with the left side the one with the focus: what is picked opens on the right.
// - barNameTip: one tab. The bar has the name alone (no folder before it) for Markdown, a web page, CSV, JSON, code, a picture and a PDF; the
//   pointer resting on it shows the name and the whole path, as on a tab.
// GALLERY_TEST_SHOTS=<folder>: pictures; GALLERY_TEST_SHOT_SCALE: at so many device pixels a pixel.
import fs from "node:fs/promises";
import path from "node:path";
import { MEDIA_DIR } from "../../fixtures/media/index.mjs";
import { askedOf, clickTab, doc, origin, paneFrame, pressAtEnd, say, state } from "./split-view-nav.mjs";
import { sourceFolder } from "./source-view.mjs";

const SCALE = Number(process.env.GALLERY_TEST_SHOT_SCALE) || (process.env.GALLERY_TEST_SHOTS ? 1.25 : 1);
const long = (title) => doc(title, ...Array.from({ length: 50 }, (_, i) => `${title}的第 ${i + 1} 段，写得长一点，页面能往下滚。`));

async function picture(t, name, clip) {
  const folder = process.env.GALLERY_TEST_SHOTS;
  if (!folder) return;
  await fs.mkdir(folder, { recursive: true });
  await t.page.screenshot({ path: path.join(folder, `${name}.png`), captureBeyondViewport: false, ...(clip ? { clip } : {}) });
}
const scheme = (t, value) => t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value }]);

// A folder of `files` in the sidebar, the first of them open: { made, ids, entries, file, nameOf }.
async function folderOf(t, { openHome, waitFor, workbenchPost }, name, files) {
  await t.page.setViewport({ width: 1536, height: 864, deviceScaleFactor: SCALE });
  const made = await sourceFolder(t, { openHome, workbenchPost }, name, files);
  const ids = {};
  const entries = {};
  for (const file of Object.keys(files).filter((each) => !each.endsWith(".py"))) {
    const row = `.section[data-folder="${made.folder.id}"] .row.folder-doc[data-path="${file}"]`;
    await t.page.waitForSelector(row, { timeout: 10000 });
    ids[file] = await made.idOf(file);
    entries[file] = await t.page.evaluate((selector) => document.querySelector(selector)?.dataset.id ?? null, row);
  }
  const first = Object.keys(files)[0];
  await made.click(first);
  if (!(await paneFrame(t, waitFor, "a", ids[first]))) { t.check(false, `${first} shown`); return null; }
  await t.sleep(1200); // the page may load itself again as it opens
  return { made, ids, entries, file: (each) => path.join(made.root, each), nameOf: (key) => Object.keys(entries).find((each) => entries[each] === key)?.replace(/\.md$/, "") ?? key };
}
// Both sides as they stand: the strip of each, left to right, what each shows, its lines, and what a drag has drawn.
const sides = (t, f) => t.page.evaluate(() => {
  const shown = (node) => node.getClientRects().length > 0;
  const bars = [...document.querySelectorAll(".topbar")].filter(shown).sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left);
  const ghost = document.querySelector(".row-ghost");
  return {
    bars: bars.map((bar) => ({
      tabs: [...bar.querySelectorAll(".doc-tab")].map((tab) => tab.dataset.key), active: bar.querySelector(".doc-tab.active")?.dataset.key ?? null,
      lefts: [...bar.querySelectorAll(".doc-tab")].map((tab) => Math.round(tab.getBoundingClientRect().left)), styled: [...bar.querySelectorAll(".doc-tab")].filter((tab) => tab.getAttribute("style")).length,
      line: getComputedStyle(bar, "::after").opacity,
    })),
    ghost: ghost ? { left: ghost.getBoundingClientRect().left, text: ghost.querySelector(".doc-tab-name")?.textContent } : null,
    dragging: document.body.classList.contains("dragging"),
  };
}).then((now) => ({ ...now, text: now.bars.map((bar) => bar.tabs.map((key) => `${f.nameOf(key)}${key === bar.active ? "*" : ""}`).join(" ")).join(" | ") }));
const tabAt = (t, key) => t.page.evaluate((key) => {
  const box = [...document.querySelectorAll(".topbar .doc-tab")].find((node) => node.dataset.key === key && node.getClientRects().length)?.getBoundingClientRect();
  return box ? { x: box.left + 24, y: box.top + box.height / 2, left: box.left, right: box.right, width: box.width } : null;
}, key);
const items = (t) => t.page.evaluate(() => [...document.querySelectorAll(".menu .menu-item, .menu .menu-sep")].map((node) => (node.classList.contains("menu-sep") ? "—"
  : `${node.querySelector(".mi-label")?.textContent ?? ""}${node.getAttribute("aria-disabled") === "true" ? " (off)" : ""}`)));
const pageOf = (t, pane) => t.page.evaluate((pane) => document.querySelector(`.report-view[data-pane="${pane}"] > iframe.report-frame:not([data-pending])`)?.getAttribute("src") ?? null, pane);

export async function tabAcross(t, helpers) {
  const { waitFor } = helpers;
  const names = ["甲.md", "乙.md", "丙.md", "丁.md"];
  const f = await folderOf(t, helpers, "tabs-across", Object.fromEntries(names.map((name) => [name, long(name.replace(".md", ""))])));
  if (!f) return;
  const [甲, 乙, 丙, 丁] = names.map((name) => f.entries[name]);
  const nav = (name, ...args) => t.page.evaluate(async (name, args) => (await import("/src/workbench/app/state/navigation.ts"))[name](...args), name, args);
  const split = (name, ...args) => t.page.evaluate(async (name, args) => (await import("/src/workbench/app/state/splitNav.ts"))[name](...args), name, args);
  const settled = async (text, ms = 8000) => { let now = null; await waitFor(t, async () => { now = await sides(t, f); return now.text === text && !now.ghost && now.bars.every((bar) => bar.styled === 0); }, ms); return now; };
  const line = async (value) => { let now = null; await waitFor(t, async () => { now = await sides(t, f); return now.bars.every((bar) => bar.line === value); }, 3000); return now; };

  // ---------- the line under the bar ----------
  await nav("openReport", 丙, { intent: "new" });
  await paneFrame(t, waitFor, "a", f.ids["丙.md"]);
  await clickTab(t, 甲);
  const first = await paneFrame(t, waitFor, "a", f.ids["甲.md"]);
  if (!first) return void t.check(false, "甲 shown");
  await t.sleep(600);
  let now = await line("0");
  t.check(now.text === "甲* 丙" && now.bars[0].line === "0", "two tabs in one side, its page at the top: no line under the bar", say(now));
  await picture(t, "line-two-tabs-top", { x: 270, y: 0, width: 1266, height: 160 });
  await first.evaluate(() => scrollTo(0, 500));
  now = await line("1");
  t.check(now.bars[0].line === "1", "scrolled down: the line", say(now.bars));
  await picture(t, "line-two-tabs-scrolled", { x: 270, y: 0, width: 1266, height: 160 });
  await first.evaluate(() => scrollTo(0, 0));
  await line("0");

  // ---------- 甲 丙 | 乙 丁, words typed in 甲 ----------
  await split("openToSide", { kind: "document", slug: 乙 });
  await paneFrame(t, waitFor, "b", f.ids["乙.md"]);
  await nav("openReport", 丁, { intent: "new" });
  await paneFrame(t, waitFor, "b", f.ids["丁.md"]);
  now = await line("1");
  t.check(now.text === "甲* 丙 | 乙 丁*" && now.bars.every((bar) => bar.line === "1"), "two sides: the line under both, at the top too", say(now));
  await picture(t, "line-split", { x: 270, y: 0, width: 1266, height: 160 });
  await pressAtEnd(t, "a", "甲的第 1 段");
  await t.page.keyboard.type("刚打的字");
  await t.sleep(200);
  const a = await paneFrame(t, waitFor, "a", f.ids["甲.md"]);
  const born = await origin(a);
  const asked = await askedOf(a);
  const ratio = (await state(t)).ratio;

  // ---------- over the right strip, Esc; over the sidebar, let go ----------
  const press = async (key, to) => {
    const at = await tabAt(t, key);
    await t.page.mouse.move(at.x, at.y);
    await t.page.mouse.down();
    await t.page.mouse.move(at.x + 12, at.y, { steps: 3 });
    await t.page.mouse.move(to.x, to.y, { steps: 12 });
    await t.sleep(320);
    return at;
  };
  const rest = await sides(t, f);
  const second = await tabAt(t, 丁);
  // (丁's middle is left of the copy: between 乙 and 丁)
  const between = { x: second.left + 24 + 6, y: second.y };
  let from = await press(甲, between);
  now = await sides(t, f);
  t.check(now.dragging && Boolean(now.ghost) && Math.abs(now.ghost.left - (from.left + between.x - from.x)) <= 1.5, "held over the other side's strip: the tab goes with the pointer", say(now));
  t.check(now.text === rest.text && now.bars[1].lefts[0] === rest.bars[1].lefts[0] && now.bars[1].lefts[1] >= rest.bars[1].lefts[1] + from.width, "the strip it is over makes room between its two", say({ rest: rest.bars[1], now: now.bars[1] }));
  t.check(Math.abs(now.bars[0].lefts[1] - rest.bars[0].lefts[0]) <= 1, "its own closes up", say(now.bars[0]));
  await picture(t, "drag-over-the-other-strip");
  await scheme(t, "dark");
  await t.sleep(300);
  await picture(t, "drag-over-the-other-strip-dark");
  await scheme(t, "light");
  await t.page.keyboard.press("Escape");
  now = await settled(rest.text);
  t.check(now.text === rest.text && !now.ghost && say(now.bars.map((bar) => bar.lefts)) === say(rest.bars.map((bar) => bar.lefts)), "Esc: back, nothing changed", say(now));
  await t.page.mouse.up();
  // From the right over the left side and on, over the sidebar: nowhere to go
  await press(丁, { x: 120, y: 300 });
  await t.page.mouse.up();
  now = await settled(rest.text);
  t.check(now.text === rest.text && !now.ghost, "let go over the sidebar: back", say(now));

  // ---------- let go between the two ----------
  await press(甲, between);
  await t.page.mouse.up();
  now = await settled("丙* | 乙 甲* 丁");
  t.check(now.text === "丙* | 乙 甲* 丁", "let go: a tab of the right side, where it was let go, and shown; its neighbour on the left", say(now));
  const still = await paneFrame(t, waitFor, (await state(t)).focus, f.ids["甲.md"]);
  t.check(Boolean(still) && (await origin(still)) === born && (await askedOf(still)) === asked && (await still.evaluate(() => document.querySelector("main").textContent.includes("刚打的字"))),
    "its page the same one, not loaded again, never asked to leave, the words in it", say({ born, now: still && await origin(still), asked, asks: still && await askedOf(still) }));
  t.check(Math.abs((await state(t)).ratio - ratio) < 0.001, "the divider where it was", say({ ratio, now: (await state(t)).ratio }));
  t.check(Boolean(await paneFrame(t, waitFor, (await state(t)).other.pane, f.ids["丙.md"])), "丙's page on the left");
  await waitFor(t, async () => (await fs.readFile(f.file("甲.md"), "utf8")).includes("刚打的字"), 8000);
  t.check((await fs.readFile(f.file("甲.md"), "utf8")).includes("刚打的字"), "the words in the file");
  await t.sleep(500);
  await picture(t, "drag-dropped");

  // ---------- one not shown, dropped over the other side's page ----------
  const left = await t.page.evaluate(() => { const box = [...document.querySelectorAll(".report-pane")].map((node) => node.getBoundingClientRect()).sort((x, y) => x.left - y.left)[0]; return { x: box.left + box.width - 80, y: box.top + 400 }; });
  await press(丁, left);
  now = await sides(t, f);
  t.check(Boolean(now.ghost) && now.bars[1].lefts.length === 3, "held over the other side's page", say(now));
  await t.page.mouse.up();
  now = await settled("丙 丁* | 乙 甲*");
  t.check(now.text === "丙 丁* | 乙 甲*", "let go there: a tab of the left side, the last, shown; the right as it was", say(now));
  t.check(Boolean(await paneFrame(t, waitFor, (await state(t)).focus, f.ids["丁.md"])) && (await origin(still)) === born, "its page shown, 甲's never touched");

  // ---------- the last of a side: one side with all ----------
  await press(丁, { x: (await tabAt(t, 乙)).left + 24, y: second.y });
  await t.page.mouse.up();
  now = await settled("丙* | 丁* 乙 甲");
  t.check(now.text === "丙* | 丁* 乙 甲", "丁 back to the right, before 乙", say(now));
  const third = await paneFrame(t, waitFor, (await state(t)).other.pane, f.ids["丙.md"]);
  const thirdBorn = third && await origin(third);
  const end = await tabAt(t, 甲);
  await press(丙, { x: end.right + 60, y: end.y });
  await picture(t, "drag-only-tab-over");
  await t.page.mouse.up();
  now = await settled("丁 乙 甲 丙*");
  t.check(now.text === "丁 乙 甲 丙*" && !(await state(t)).other, "the left side's only tab dragged over: one side with all four, it shown", say({ now, state: await state(t) }));
  t.check(Boolean(third) && (await origin(third)) === thirdBorn && (await askedOf(third)) === 0, "its page the same one");
  now = await line("0");
  t.check(now.bars.length === 1 && now.bars[0].line === "0", "one side again, at the top: no line", say(now.bars));
  await t.sleep(300);
  await picture(t, "drag-only-tab-dropped");
}

export async function tabSplitRight(t, helpers) {
  const { waitFor } = helpers;
  const names = ["甲.md", "乙.md", "丙.md", "丁.md"];
  const f = await folderOf(t, helpers, "tab-split-right", Object.fromEntries(names.map((name) => [name, long(name.replace(".md", ""))])));
  if (!f) return;
  const [甲, 乙, 丙, 丁] = names.map((name) => f.entries[name]);
  const nav = (name, ...args) => t.page.evaluate(async (name, args) => (await import("/src/workbench/app/state/navigation.ts"))[name](...args), name, args);
  const settled = async (text, ms = 8000) => { let now = null; await waitFor(t, async () => { now = await sides(t, f); return now.text === text; }, ms); return now; };
  const menuOf = async (key) => {
    const at = await tabAt(t, key);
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
  await nav("openReport", 乙, { intent: "new" });
  await nav("openReport", 丙, { intent: "new" });
  await clickTab(t, 乙);
  const b = await paneFrame(t, waitFor, "a", f.ids["乙.md"]);
  if (!b) return void t.check(false, "乙 shown");
  await t.sleep(600);
  const born = await origin(b);
  let shape = await menuOf(乙);
  const FOUR = ["关闭标签页", "关闭其他标签页", "—", "向右分屏", "复制路径"];
  t.check(say(shape) === say(FOUR), "a tab's menu: these four", say(shape));
  await picture(t, "tab-menu");
  await pick("向右分屏");
  let now = await settled("甲* 丙 | 乙*");
  const at = await state(t);
  t.check(now.text === "甲* 丙 | 乙*" && at.current === 乙 && at.focus !== at.left, "向右分屏 of the one shown: it on the right with the focus, its neighbour at the left on the left, the others in their order", say({ now, at }));
  t.check((await origin(b)) === born && (await askedOf(b)) === 0 && Boolean(await paneFrame(t, waitFor, at.left, f.ids["甲.md"])), "its page the same one; 甲's on the left");
  await t.sleep(400);
  await picture(t, "tab-split-right");
  shape = await menuOf(乙);
  t.check(say(shape) === say(["关闭标签页", "关闭其他标签页 (off)", "—", "向右分屏 (off)", "复制路径"]), "on the right already, alone there: the same four, two grey", say(shape));
  await picture(t, "tab-menu-right");
  await close();
  // 丙, not shown, a tab of the left side: over to the right
  shape = await menuOf(丙);
  t.check(say(shape) === say(FOUR), "a tab of the left side", say(shape));
  await pick("向右分屏");
  now = await settled("甲* | 乙 丙*");
  t.check(now.text === "甲* | 乙 丙*", "split already: a tab of the left side goes to the right one", say(now));
  shape = await menuOf(甲);
  t.check(shape.includes("向右分屏 (off)"), "the left side's only one: grey", say(shape));
  await close();

  // 向右分屏… of the bar's blank, the left side with the focus
  await t.page.evaluate(async () => { const module = await import("/src/workbench/app/state/splitNav.ts"); module.focusSide("left"); });
  await t.page.evaluate(async () => (await import("/src/workbench/app/features/search/SearchModal.tsx")).openQuickOpenToSide());
  await t.page.waitForSelector(".search-bar input", { timeout: 5000 });
  t.check((await t.page.evaluate(() => document.querySelector(".search-bar input").placeholder)) === "选一个文件，在右侧打开…", "向右分屏…: a file for the right");
  await t.page.keyboard.type("丁");
  await waitFor(t, () => t.page.evaluate(() => [...document.querySelectorAll(".search-panel [role=option], .search-list [role=option], [role=listbox] [role=option]")].some((node) => node.textContent.includes("丁"))), 5000);
  await t.sleep(400);
  await t.page.keyboard.press("Enter");
  now = await settled("甲* | 乙 丙 丁*");
  t.check(now.text === "甲* | 乙 丙 丁*", "picked with the left side the one with the focus: opened on the right", say(now));

  // One side again: the first one, whose neighbour is at its right; one not shown whose neighbour is not the one shown
  await t.page.evaluate(async () => { await (await import("/src/workbench/app/state/splitNav.ts")).unsplit(); });
  await waitFor(t, async () => !(await state(t)).other, 8000);
  now = await sides(t, f);
  t.check(now.text === "甲 乙 丙 丁*", "one side again", say(now));
  await menuOf(甲);
  await pick("向右分屏");
  now = await settled("乙* 丙 丁 | 甲*");
  t.check(now.text === "乙* 丙 丁 | 甲*", "the first of the strip: none at its left, the one at its right shown on the left, not the one that was shown", say(now));
  const last = await state(t);
  t.check(Boolean(await paneFrame(t, waitFor, last.left, f.ids["乙.md"])) && (await pageOf(t, last.focus))?.includes(f.ids["甲.md"]), "both pages there", say(await pageOf(t, last.left)));
}

export async function barNameTip(t, helpers) {
  const { waitFor } = helpers;
  const f = await folderOf(t, helpers, "bar-name", {
    "说明.md": doc("说明文档", "一段。"), "网页.html": "<!doctype html><html><head><title>一个网页</title></head><body><p>一段。</p></body></html>",
    "名单.csv": "名字,年龄\n甲,1\n乙,2\n", "设置.json": "{\n  \"a\": 1\n}\n", "主程序.py": "print('hi')\n",
  });
  if (!f) return;
  await fs.mkdir(f.file("图"), { recursive: true });
  for (const [from, to] of [["image/photo.jpg", "图/照片.jpg"], ["pdf/outline-3pages.pdf", "图/三页.pdf"]]) {
    await fs.copyFile(path.join(MEDIA_DIR, from), f.file(to));
  }
  const bar = () => t.page.evaluate(() => {
    const node = document.querySelector(".topbar");
    const name = node.querySelector(".crumb[data-current]");
    const box = name?.getBoundingClientRect();
    return { crumbs: [...node.querySelectorAll(".crumbs")].map((each) => each.textContent).join(""), buttons: node.querySelectorAll(".crumb").length, at: box ? { x: box.left + box.width / 2, y: box.top + box.height / 2 } : null };
  });
  const tip = () => t.page.evaluate(() => { const node = document.querySelector(".tip"); return node?.classList.contains("show") ? [...node.children].map((each) => each.textContent) : null; });
  const rest = async (what, words, file) => {
    const now = await bar();
    t.check(now.crumbs === words && now.buttons === 1, `${what}: the name alone in the bar`, say(now));
    await t.page.mouse.move(now.at.x, now.at.y + 200);
    await t.page.mouse.move(now.at.x, now.at.y, { steps: 3 });
    await waitFor(t, async () => Boolean(await tip()), 3000);
    const said = await tip();
    t.check(said?.[0] === words && path.resolve(said?.[1] ?? "") === path.resolve(f.file(file)), `${what}: resting on it, the name and the whole path`, say(said));
    await t.sleep(200);
    await picture(t, `name-tip-${file.split("/").pop().split(".").pop()}`, { x: 0, y: 0, width: 1100, height: 200 });
    await t.page.mouse.move(now.at.x, now.at.y + 300);
    await t.sleep(400);
  };
  await rest("Markdown", "说明文档", "说明.md");
  await f.made.click("网页.html");
  await waitFor(t, async () => (await bar()).crumbs === "一个网页", 8000);
  await rest("a web page", "一个网页", "网页.html");
  for (const [what, file] of [["CSV", "名单.csv"], ["JSON", "设置.json"], ["code", "主程序.py"]]) {
    await t.page.evaluate(async (id, file) => (await import("/src/workbench/app/features/sidebar/SidebarAllFiles.tsx")).openEntryFile(id, file), f.made.folder.id, { path: file, format: what === "code" ? "code" : what.toLowerCase() });
    await waitFor(t, async () => (await bar()).crumbs === file.split("/").pop(), 8000);
    await t.sleep(600);
    await rest(what, file.split("/").pop(), file);
  }
  for (const [what, file] of [["a picture", "图/照片.jpg"], ["a PDF", "图/三页.pdf"]]) {
    await t.page.evaluate(async (id, rel) => (await import("/src/workbench/app/state/navigation.ts")).openFileInfo(id, rel), f.made.folder.id, file);
    await waitFor(t, async () => (await bar()).crumbs === file.split("/").pop(), 8000);
    await t.sleep(600);
    await rest(what, file.split("/").pop(), file);
  }
}
