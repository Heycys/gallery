// A page of the sidebar dragged over the report area: split by where it is let go, the page block kept in the middle (the user's
// 2026-12-17, his item 71: 按住页面项往右拖到编辑区：空间分区实现分屏 + 插入引用并存（0 秒等待，类似 VS Code）; docs/workbench.md
// "Dragging a page into the document", "Split view, the entries"; src/workbench/app/state/dropZones.ts, features/sidebar/splitDrop.ts).
// A browser's window (no `window.galleryDesktop`: the desktop app's is the same), the folder studio: its sample (a Gallery document),
// 目标页 beside it and a Markdown file 笔记.md.
// - treeDragSplit: with one pane, the left 28% of the report area lights its left half (a pale blue box, 4 px in: no border, a card's round
//   corners, the user's 2026-12-18 item 85), drawn in the frame after the move that entered it; let go: 目标页 on the left, the
//   sample on the right, the focus with 目标页; the right 28%: the right half, 目标页 on the right. The middle of the Gallery document, anywhere over it: no box, the page's own line across the page between two
//   blocks (drag/ `outside`, the line a block dragged there shows: on a paragraph's words by its halves, over the title before the first
//   block, below the last after it, never the old caret in the words), and let go there a new paragraph holding the page block, the
//   caret after it. A Markdown document shown: its edges the two halves (the box goes straight to the other side, nothing slides), its
//   middle its page's own line as a Gallery document's (0.5.2), Esc: nothing. The top bar with one tab: the box over it (no border
//   either), let go: a second tab and the strip. Split: over a Markdown pane's middle its own line, over its edge the box is that pane,
//   let go there: the page opens there (a new tab) and the other pane stays; over the Gallery pane's middle its own line, its edges the
//   box of that pane. A folder's row: no box. Out over the report area and back over the sidebar: the
//   sidebar's line again, the box gone. The page shown itself over its own document: no box, the line anywhere (as before). Where the
//   page takes no paragraph (a Sheet's tab row) it says so and the middle is its halves, the line back past it. The box's edges on
//   whole device pixels at 1.25, 1.5 and 2.
// - treeDragSplitRoom: a window too narrow for two panes: the edges light the whole pane, as letting go shows it (a folded split, the
//   page dragged alone in sight). The sidebar shut, its floating sidebar dragged out of: it goes back once the pointer has left it,
//   and the left edge it covered is a zone; with the desktop app's frame (macOS: the lights over the top bar's left end, Windows: the
//   buttons over its right end) the top's box keeps clear of both. Split, the right pane's box 4 px in from that pane on whole device
//   pixels at 2, and the single pane's right half drawn where the split then lays its right pane out.
// - treeDragIntoMarkdown (0.5.2, as a Gallery document: until then the middle of a Markdown document the sidebar knew as one was its
//   halves, and the same drag put a page block in while its format was not known yet): 笔记.md shown, its row's format markdown, its
//   left 28% the left half still; its middle no box, the page's own line between its two paragraphs; let go, the file holds the page
//   block between them as its "@" writes one, [目标页](<the path to 目标页's file>)<!-- gallery:mention -->, no split; one undo takes
//   it out of the file. An Obsidian vault's note (a folder with .obsidian/ added): another note of it dragged in, written so too,
//   [其他笔记](其他笔记.md)<!-- gallery:mention -->.
// - treeDragSplitShots: pictures alone (GALLERY_TEST_SHOTS=<folder>), light and dark at 2 device pixels a pixel (the user's screen
//   is 2560×1600 at 2): the left edge, the right edge and the middle of a Gallery document, a Markdown document's edges and middle, the top
//   bar with one tab and with two, a split window's pane, a narrow window; the middle below the words and over the title, the sheet's
//   tab row; the sidebar shut and its floating sidebar left behind, and the top with the desktop app's frame (macOS). Where nothing is
//   drawn (the main before this), the picture of what is there.
import fs from "node:fs/promises";
import path from "node:path";
import { folderDocRow } from "./studio-places.mjs";
import { doc, move, opened, origin, paneFrame, say, state } from "./split-view-nav.mjs";

const MD = "笔记.md";
// A Sheet area (选项卡): its tab row takes no paragraph (drag/drop.mjs: resting there switches Sheets)
const SHEET = '<section class="doc-sheet-shell" data-doc-sheets="three" aria-label="三页"><div class="doc-sheet-tabs" aria-label="三页"><button class="doc-sheet-tab" type="button" data-sheet-tab="a">第一页</button><button class="doc-sheet-tab" type="button" data-sheet-tab="b">第二页</button></div><div data-doc-sheet="a"><p>第一页的字</p></div><div data-doc-sheet="b"><p>第二页的字</p></div></section>';
const MD_ROW = `.row.folder-doc[data-scope="folder"][data-path="${MD}"]`;
const INSET = 4; // the box stands 4 px in from the zone it covers (splitDrop.ts INSET)

const box = (node) => { const r = node.getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height }; };
// The report area (.report-panes) under the top bars, the panes shown under their bars and the top bar shown, in the window. Each pane
// has its own top bar as its first child (the user's 2026-12-18 item 88): a pane's box, and the area's, start at its bar's bottom (a
// full-page database's floating one, .tb-full, takes no room), as they did while one bar stood over the area.
const geometry = (t) => t.page.evaluate(() => {
  const rect = (node) => { const r = node.getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height }; };
  const barOf = (node) => { const bar = node.querySelector(":scope > header.topbar"); return bar && getComputedStyle(bar).display !== "none" && !bar.classList.contains("tb-full") ? bar : null; };
  const under = (node) => { const r = rect(node); const bar = barOf(node); if (bar) { r.top = bar.getBoundingClientRect().bottom; r.height = r.bottom - r.top; } return r; };
  const area = document.querySelector(".report-panes");
  const shown = [...document.querySelectorAll(".report-panes > .report-pane")].filter((node) => getComputedStyle(node).visibility !== "hidden");
  const panes = shown.map((node) => ({ pane: node.dataset.pane, ...under(node) }));
  const top = shown.map(barOf).find(Boolean) ?? document.querySelector(".main > header.topbar");
  const whole = area ? rect(area) : null;
  if (whole && panes.length) { whole.top = panes[0].top; whole.height = whole.bottom - whole.top; }
  return { area: whole, panes: panes.sort((a, b) => a.left - b.left), top: top ? rect(top) : null };
});
// The drop box drawn (.split-drop shown): its box and look, or null.
const dropBox = (t) => t.page.evaluate(() => {
  const node = document.querySelector(".split-drop");
  if (!node || node.hidden || getComputedStyle(node).display === "none") return null;
  const r = node.getBoundingClientRect();
  const style = getComputedStyle(node);
  return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height, fill: style.backgroundColor, edge: [style.boxShadow, style.borderTopWidth, style.outlineStyle].join(" "), radius: style.borderTopLeftRadius, moving: style.transitionProperty === "all" && style.transitionDuration === "0s" ? "" : `${style.transitionProperty} ${style.transitionDuration}`, kind: node.dataset.zone ?? null };
});
// The page's drop line shown in pane `pane`'s page (drag/ `.ge-drop-line`, in the frame's own coordinates), or null; `caret`: the old
// caret in the words (.ge-page-drop) is there.
const lineIn = (t, pane) => t.page.evaluate((pane) => {
  const frame = document.querySelector(`.report-view[data-pane="${pane}"] > iframe.report-frame:not([data-pending])`);
  const doc = frame?.contentDocument;
  const node = doc?.querySelector(".ge-drop-line:not([hidden])");
  if (!node) return doc?.querySelector(".ge-page-drop") ? { caret: true } : null;
  const r = node.getBoundingClientRect();
  return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height, color: getComputedStyle(node).backgroundColor, caret: Boolean(doc.querySelector(".ge-page-drop")) };
}, pane);
// A line across the page (wider than high, never the caret).
const across = (line) => Boolean(line) && !line.caret && line.width > 200 && line.height <= 4;
// The blocks of the document in pane `pane`: each text block's top and bottom and words, in the frame's coordinates; the title's.
const blocksIn = (t, pane) => t.page.evaluate((pane) => {
  const doc = document.querySelector(`.report-view[data-pane="${pane}"] > iframe.report-frame:not([data-pending])`)?.contentDocument;
  const box = (node) => { const r = node.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, text: node.textContent.trim() }; };
  return { title: box(doc.querySelector("h1")), blocks: [...doc.querySelectorAll("main > p, main > section, main > div")].filter((node) => node.getClientRects().length).map(box) };
}, pane);
// The window's point of a point in pane `pane`'s frame.
const outOf = (t, pane, point) => t.page.evaluate((pane, point) => {
  const frame = document.querySelector(`.report-view[data-pane="${pane}"] > iframe.report-frame:not([data-pending])`);
  const r = frame.getBoundingClientRect();
  return { x: r.left + frame.clientLeft + point.x, y: r.top + frame.clientTop + point.y };
}, pane, point);
// What the sample's file holds between its header and the end of main, spaces squeezed, the block ids gone.
const bodyOf = async (t) => (await t.read()).replace(/ data-block-id="[^"]*"/g, "").match(/<\/header>([\s\S]*)<\/main>/)[1].replace(/\s+/g, " ").trim();
// The centre of element `selector` in the window.
const centre = (t, selector) => t.page.evaluate((selector) => { const r = document.querySelector(selector).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }, selector);
// Row `selector` pressed and dragged to `to` (steps), resting there.
async function hold(t, selector, to) {
  const from = await centre(t, selector);
  await t.page.mouse.move(from.x, from.y);
  await t.page.mouse.down();
  await t.page.mouse.move(from.x, from.y + 8, { steps: 3 });
  await t.page.mouse.move(to.x, to.y, { steps: 10 });
  await t.sleep(250);
}
// Let go (with `cancel`: Esc first).
async function release(t, { cancel = false } = {}) {
  if (cancel) await t.page.keyboard.press("Escape");
  await t.page.mouse.up();
  await t.sleep(500);
}
// What each pane shows, left to right: its page's file id (or null).
const shownBySide = (t) => t.page.evaluate(() => [...document.querySelectorAll(".report-panes > .report-pane")]
  .filter((node) => getComputedStyle(node).visibility !== "hidden")
  .map((node) => ({ pane: node.dataset.pane, left: node.getBoundingClientRect().left, page: /\/generated\/([^/?#]+)\.html/.exec(node.querySelector(":scope > .report-view > iframe.report-frame:not([data-pending])")?.getAttribute("src") ?? "")?.[1] ?? null }))
  .sort((a, b) => a.left - b.left));
// Within `px` of each other.
const near = (a, b, px = 1) => Math.abs(a - b) <= px;
// The box covers `zone` (a box in the window) 4 px in.
const covers = (shown, zone) => Boolean(shown) && near(shown.left, zone.left + INSET) && near(shown.right, zone.right - INSET) && near(shown.top, zone.top + INSET) && near(shown.bottom, zone.bottom - INSET);
// The left and right halves of the report area as a split would make them (split.ts DEFAULT_RATIO, DIVIDER).
const halves = (area) => {
  const left = Math.round((area.width - 1) * 0.5);
  return { left: { ...area, right: area.left + left }, right: { ...area, left: area.left + left + 1 } };
};

// A window of one tab showing the sample again: the window's tabs and split forgotten (sessionStorage), the workbench loaded anew.
async function fresh(t, { openHome, waitFor }) {
  await t.page.evaluate(() => sessionStorage.clear());
  await openHome(t);
  await waitFor(t, async () => !(await state(t)).other && (await state(t)).tabs.length === 1, 8000);
  await t.sleep(400);
}

// The studio: 目标页 and 笔记.md beside the sample; the window 1400 × 820 (or `size`), the sample shown.
async function studio(t, { openHome }, size = { width: 1400, height: 820 }) {
  t.newReport("target", "目标页");
  // The sample's words: paragraphs the page block goes between (the middle of the area), as pageDropInText's document
  await t.agentEdit((text) => text.replace(/<script>[\s\S]*?<\/script>/g, "<script></script>").replace(/<main([^>]*)>[\s\S]*<\/main>/, `<main$1>
    <header class="doc-header"><h1 class="doc-title">起点</h1></header>
    <p>中间的一段文字，拖进来的页面放在这里。</p>
    <p>第二段</p>
    <p>第三段</p>
  </main>`));
  await fs.writeFile(path.join(t.studio, MD), "# 笔记\n\n一段 Markdown 文字。\n\n第二段 Markdown 文字。\n");
  await t.page.setViewport({ ...size, deviceScaleFactor: size.scale ?? 1 });
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  await openHome(t);
  const target = await folderDocRow(t, "target");
  await t.page.waitForSelector(MD_ROW, { timeout: 15000 });
  const entryOf = (selector) => t.page.evaluate((selector) => document.querySelector(selector)?.dataset.id ?? null, selector);
  return { target, entries: { target: await entryOf(target), sample: await entryOf(await folderDocRow(t, "sample")), md: await entryOf(MD_ROW) }, ids: { target: await t.fileId("target"), sample: await t.fileId("sample") } };
}

// Markdown 笔记.md shown (a click on its row), its page ready.
async function showMarkdown(t, waitFor) {
  await t.page.evaluate((row) => document.querySelector(row).click(), MD_ROW);
  return waitFor(t, () => t.page.evaluate(() => Boolean(document.querySelector("iframe.report-frame:not([data-pending])")?.contentDocument?.querySelector("main")?.textContent.includes("一段 Markdown 文字"))), 15000);
}

// A document and its source share one tab. The drop goes where the blue box was,
// whichever pane had focus. The document keeps its frame and the divider stays put.
export async function treeDragSplitSource(t, helpers) {
  const { waitFor } = helpers;
  const f = await opened(t, helpers, "drop-source", { "甲.md": doc("甲", "原文。"), "乙.md": doc("乙", "另一个文件。") });
  if (!f) return;
  const original = await origin(f.a);
  const slug = f.entries["甲.md"];
  const row = `.row.folder-doc[data-id="${f.entries["乙.md"]}"]`;
  for (const [focus, left, drop] of [["b", "a", "b"], ["b", "b", "a"], ["a", "b", "b"]]) {
    t.check(await move(t, "openToSide", { kind: "document", slug, face: "source" }), "pair the document and its source");
    await t.page.waitForSelector('.report-pane[data-pane="b"] .tb-source-chip');
    if (left === "b") await move(t, "swapSides");
    await move(t, "setRatio", 0.58);
    if (focus === "a") await move(t, "focusPane", "a");
    t.check(await waitFor(t, () => t.page.evaluate(focus => {
      const frame = document.querySelector('.report-view[data-pane="b"] > iframe.report-frame:not([data-pending])');
      return frame?.contentDocument?.documentElement.dataset.splitRole === (focus === "b" ? "write" : "follow");
    }, focus), 8000), "the source has the expected role");
    const before = await geometry(t);
    const side = drop === left ? 0 : 1;
    const target = before.panes[side];
    await hold(t, row, { x: target.left + 30, y: target.top + target.height / 2 });
    const box = await dropBox(t);
    t.check(box?.kind === "pane-" + drop && covers(box, target), "blue box on the chosen side", say({ box, target }));
    await release(t);
    if (!await paneFrame(t, waitFor, "b", f.ids["乙.md"])) return void t.check(false, "乙 replaces the source");
    const after = await shownBySide(t);
    const now = await state(t);
    t.check(after[side]?.page === f.ids["乙.md"] && after[1 - side]?.page === f.ids["甲.md"] &&
      now.active === f.entries["乙.md"] && now.other?.slug === slug && now.tabs.length === 2, "乙 opens on the chosen side", say({ after, now }));
    t.check(near((await geometry(t)).panes[0].width, before.panes[0].width) && await origin(f.a) === original, "same divider and original frame");
    await t.page.evaluate(() => window.__splitTest.fire("close-tab"));
    if (!await waitFor(t, async () => (await state(t)).tabs.length === 1, 6000)) return void t.check(false, "back to 甲 alone");
  }
}

export async function treeDragSplit(t, helpers) {
  const { waitFor, openHome } = helpers;
  const { target, entries, ids } = await studio(t, helpers);
  t.check(await t.page.evaluate(() => window.galleryDesktop === undefined), "a browser's window (no desktop app)");
  let g = await geometry(t);
  const mid = () => g.area.top + g.area.height / 2;

  // ---- the top bar with one tab: the box over it; let go: a second tab, the strip ----
  t.check(!(await t.page.$(".topbar .doc-tab")), "one tab: no strip");
  await hold(t, target, { x: g.top.left + g.top.width / 2, y: g.top.top + g.top.height / 2 });
  let shown = await dropBox(t);
  t.check(covers(shown, { ...g.top }) || (Boolean(shown) && near(shown.top, g.top.top + INSET) && near(shown.bottom, g.top.bottom - INSET) && near(shown.left, g.top.left + INSET)), "over the top bar: the box over it", say({ shown, top: g.top }));
  t.check(Boolean(shown) && shown.edge === "none 0px none" && shown.radius === "8px", "…no border either (the user's 2026-12-18 item 85), a control's round corners (a low strip)", say(shown));
  await release(t);
  t.check(await waitFor(t, async () => (await state(t)).tabs.length === 2, 6000), "let go: a second tab", say(await state(t)));
  t.check(await waitFor(t, async () => (await state(t)).active === entries.target && (await t.page.$$(".topbar .doc-tab")).length === 2, 6000), "目标页 the active tab, the strip shown", say(await state(t)));
  t.check(!(await state(t)).other && !(await dropBox(t)), "no split, the box gone");

  // ---- one pane, a Gallery document: the left edge ----
  await fresh(t, helpers);
  g = await geometry(t);
  const { left: leftHalf, right: rightHalf } = halves(g.area);
  // How soon the box is drawn: frames from the move that enters the zone to the box shown.
  await hold(t, target, { x: g.area.left + g.area.width * 0.5, y: g.area.bottom - 20 }); // the middle: no box
  t.check(!(await dropBox(t)), "the middle of the area below the words: no box");
  t.check(across(await lineIn(t, "a")), "but the page's line (after the last block)", say(await lineIn(t, "a")));
  await t.page.evaluate(() => {
    window.__boxLag = null;
    addEventListener("pointermove", () => {
      const from = performance.now();
      let frames = 0;
      const look = () => {
        frames += 1;
        const node = document.querySelector(".split-drop");
        if (node && !node.hidden && getComputedStyle(node).display !== "none" && Number(getComputedStyle(node).opacity) > 0.9) window.__boxLag = { frames, ms: Math.round(performance.now() - from) };
        else if (frames < 60) requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
    }, { once: true, capture: true });
  });
  await t.page.mouse.move(g.area.left + g.area.width * 0.1, mid());
  t.check(await waitFor(t, () => t.page.evaluate(() => window.__boxLag !== null), 3000), "the box drawn");
  const lag = await t.page.evaluate(() => window.__boxLag);
  t.check(Boolean(lag) && lag.frames <= 1, "drawn in the first frame after the move that entered the zone (no wait)", say(lag));
  console.log(`  (box lag: ${say(lag)})`);
  await t.sleep(200);
  shown = await dropBox(t);
  t.check(covers(shown, leftHalf), "the left 28%: the box over the left half, 4 px in", say({ shown, leftHalf }));
  t.check(Boolean(shown) && shown.fill === "rgba(35, 131, 226, 0.14)" && shown.edge === "none 0px none" && shown.radius === "14px" && !shown.moving, "a pale blue fill (the primary button's), no border, a card's round corners, nothing that slides (the user's 2026-12-18 item 85)", say(shown));
  t.check(!(await lineIn(t, "a")), "and no line in the page");
  // just inside the 28%: still the left; just past it: the middle (the page's line, no box)
  await t.page.mouse.move(g.area.left + g.area.width * 0.27, mid(), { steps: 3 });
  await t.sleep(150);
  t.check(covers(await dropBox(t), leftHalf), "at 27%: still the left half");
  await release(t);
  t.check(await waitFor(t, async () => (await shownBySide(t)).length === 2, 8000), "let go: two panes", say(await shownBySide(t)));
  t.check(await waitFor(t, async () => { const sides = await shownBySide(t); return sides[0]?.page === ids.target && sides[1]?.page === ids.sample; }, 10000), "目标页 on the left, the sample on the right", say(await shownBySide(t)));
  let now = await state(t);
  t.check(now.current === entries.target && now.other?.slug === entries.sample && now.left === now.focus, "the focus with 目标页 (the left pane)", say(now));
  t.check(!(await dropBox(t)), "the box gone");

  // ---- the right edge ----
  await fresh(t, helpers);
  await hold(t, target, { x: g.area.right - g.area.width * 0.1, y: mid() });
  shown = await dropBox(t);
  t.check(covers(shown, rightHalf), "the right 28%: the box over the right half", say({ shown, rightHalf }));
  await release(t);
  t.check(await waitFor(t, async () => { const sides = await shownBySide(t); return sides[0]?.page === ids.sample && sides[1]?.page === ids.target; }, 10000), "let go: the sample on the left, 目标页 on the right", say(await shownBySide(t)));
  now = await state(t);
  t.check(now.current === entries.target && now.left !== now.focus, "the focus with 目标页 (the right pane)", say(now));

  // ---- the middle of the Gallery document: no box, the page's line across between two blocks; let go: a paragraph holding the page block ----
  await fresh(t, helpers);
  const before = await t.read();
  let laid = await blocksIn(t, "a");
  const [first, second] = laid.blocks;
  // on the first paragraph's words, its lower half: the line between it and the second
  const lower = await outOf(t, "a", { x: (first.left + first.right) / 2, y: first.bottom - 4 });
  t.check(lower.x > g.area.left + g.area.width * 0.28 && lower.x < g.area.right - g.area.width * 0.28, "the point in the middle of the area (this window)", say({ lower, area: g.area }));
  await hold(t, target, lower);
  let line = await lineIn(t, "a");
  t.check(!(await dropBox(t)) && across(line), "over the words: no box, a line across the page (not the caret in the words)", say({ line, box: await dropBox(t) }));
  t.check(Boolean(line) && line.top >= first.bottom - 4 && line.bottom <= second.top + 4, "between the first paragraph and the second", say({ line, first, second }));
  t.check(line?.color === "rgb(151, 197, 241)", "the line a block dragged there shows (its light blue)", say(line));
  // the upper half of its words: above it (the gap under the title)
  await t.page.mouse.move(lower.x, lower.y - (first.bottom - first.top) + 8, { steps: 3 });
  await t.sleep(250);
  line = await lineIn(t, "a");
  t.check(across(line) && line.bottom <= first.top + 4 && line.top >= laid.title.bottom - 4, "the upper half of its words: above it", say({ line, first, title: laid.title }));
  await release(t, { cancel: true });
  t.check(!(await lineIn(t, "a")) && !(await dropBox(t)), "Esc: the line gone, no box");
  await t.sleep(500);
  t.check((await t.read()) === before && !(await state(t)).other, "nothing written, no split");
  await hold(t, target, lower);
  await release(t);
  const CHIP = '<p><a class="doc-link-mention"[^>]*><span class="doc-link-mention-icon"></span>目标页</a></p>';
  t.check(await waitFor(t, async () => new RegExp(`<p>中间的一段文字[^<]*</p> ${CHIP} <p>第二段</p>`).test(await bodyOf(t)), 8000), "let go: a paragraph holding the page block, after the first", await bodyOf(t));
  const made = await t.page.evaluate(() => {
    const doc = document.querySelector("iframe.report-frame:not([data-pending])").contentDocument;
    const chip = doc.querySelector("main p > a.doc-link-mention");
    const selection = doc.getSelection();
    const range = selection.rangeCount ? selection.getRangeAt(0) : null;
    const after = doc.createRange();
    after.setStartAfter(chip);
    return { alone: chip.parentElement.textContent === chip.textContent, after: Boolean(range) && range.collapsed && chip.parentElement.contains(range.startContainer) && range.compareBoundaryPoints(Range.START_TO_START, after) >= 0, focus: doc.hasFocus(), line: Boolean(doc.querySelector(".ge-drop-line:not([hidden])")) };
  });
  t.check(made.alone && made.after && made.focus && !made.line, "the page block alone in its paragraph, the caret after it, the page focused, the line gone", say(made));
  t.check(!(await state(t)).other && (await state(t)).tabs.length === 1, "and no split, no tab");
  await t.combo("Control", "z");
  t.check(await waitFor(t, async () => !(await bodyOf(t)).includes("doc-link-mention"), 8000), "one undo takes the paragraph out", await bodyOf(t));

  // below the last block (the middle of the area, far under the words): the line after the last; let go: at the end
  await hold(t, target, { x: g.area.left + g.area.width * 0.5, y: g.area.bottom - 40 });
  laid = await blocksIn(t, "a");
  line = await lineIn(t, "a");
  t.check(!(await dropBox(t)) && across(line) && line.top >= laid.blocks.at(-1).bottom - 4, "below the last block: the line after it, no box", say({ line, last: laid.blocks.at(-1) }));
  await release(t);
  t.check(await waitFor(t, async () => new RegExp(`<p>第三段</p> ${CHIP}$`).test(await bodyOf(t)), 8000), "let go there: at the end", await bodyOf(t));
  // over the title: the line before the first block
  laid = await blocksIn(t, "a");
  await hold(t, target, await outOf(t, "a", { x: (laid.title.left + laid.title.right) / 2, y: (laid.title.top + laid.title.bottom) / 2 }));
  line = await lineIn(t, "a");
  t.check(!(await dropBox(t)) && across(line) && line.bottom <= laid.blocks[0].top + 4 && line.top >= laid.title.bottom - 4, "over the title: the line before the first block", say({ line, title: laid.title, first: laid.blocks[0] }));
  await release(t);
  t.check(await waitFor(t, async () => new RegExp(`^${CHIP} <p>中间的一段文字`).test(await bodyOf(t)), 8000), "let go there: the first block", await bodyOf(t));

  // ---- the page shown itself, over its own document: no box anywhere (it cannot go beside itself), the line where the page is ----
  await hold(t, await folderDocRow(t, "sample"), { x: g.area.left + g.area.width * 0.1, y: mid() });
  t.check(!(await dropBox(t)) && across(await lineIn(t, "a")), "the sample dragged over the sample's left edge: no box, its line");
  await release(t, { cancel: true });

  // ---- a folder's row: no box ----
  const dir = `.row.folder-dir[data-scope="folder"][data-path="sample"]`;
  if (await t.page.$(dir)) {
    await hold(t, dir, { x: g.area.left + g.area.width * 0.1, y: mid() });
    t.check(!(await dropBox(t)), "a folder's row over the left edge: no box");
    await release(t, { cancel: true });
  }

  // ---- out over the report area and back over the sidebar: the sidebar's own line, the box gone ----
  await hold(t, target, { x: g.area.left + g.area.width * 0.1, y: mid() });
  t.check(Boolean(await dropBox(t)), "out: the box");
  const back = await centre(t, await folderDocRow(t, "sample"));
  await t.page.mouse.move(back.x, back.y - 6, { steps: 8 });
  await t.sleep(200);
  t.check(!(await dropBox(t)), "back over the sidebar: the box gone");
  await release(t, { cancel: true });
  t.check(!(await state(t)).other, "Esc: nothing opened");

  // ---- a Markdown document: its edges the two halves, its middle its page's own line (0.5.2, as a Gallery document's) ----
  t.check(await showMarkdown(t, waitFor), "笔记.md shown");
  await t.sleep(600);
  g = await geometry(t);
  await hold(t, target, { x: g.area.left + g.area.width * 0.1, y: mid() });
  t.check(covers(await dropBox(t), halves(g.area).left), "Markdown, its left 28%: the left half", say(await dropBox(t)));
  await t.page.mouse.move(g.area.left + g.area.width * 0.9, mid(), { steps: 4 });
  await t.sleep(250);
  t.check(covers(await dropBox(t), halves(g.area).right), "its right 28%: the right half", say(await dropBox(t)));
  await t.page.mouse.move(g.area.left + g.area.width * 0.5, g.area.bottom - 40, { steps: 4 });
  t.check(await waitFor(t, async () => !(await dropBox(t)) && across(await lineIn(t, "a")), 3000), "its middle: no box, its page's own line", say({ box: await dropBox(t), line: await lineIn(t, "a") }));
  await release(t, { cancel: true });
  t.check(!(await dropBox(t)) && !(await state(t)).other, "Esc: no box, no split");
  await hold(t, target, { x: g.area.left + g.area.width * 0.1, y: mid() });
  await release(t);
  t.check(await waitFor(t, async () => { const sides = await shownBySide(t); return sides.length === 2 && sides[0]?.page === ids.target; }, 10000), "let go on its left edge: 目标页 on the left, 笔记 on the right", say(await shownBySide(t)));

  // ---- split: 目标页 (Gallery, left, the focus) and 笔记 (right): the pane under the pointer ----
  await t.sleep(800);
  g = await geometry(t);
  const [left, right] = g.panes;
  t.check(g.panes.length === 2, "two panes", say(g.panes));
  const sample = await folderDocRow(t, "sample");
  await hold(t, sample, { x: right.left + right.width * 0.5, y: mid() });
  t.check(await waitFor(t, async () => !(await dropBox(t)) && across(await lineIn(t, right.pane)), 3000), "over the Markdown pane's middle: no box, its own line", say({ shown: await dropBox(t), line: await lineIn(t, right.pane) }));
  await t.page.mouse.move(right.left + right.width * 0.9, mid(), { steps: 4 });
  await t.sleep(250);
  t.check(covers(await dropBox(t), right), "over the Markdown pane's edge: the box is that pane", say({ shown: await dropBox(t), right }));
  await t.page.mouse.move(left.left + left.width * 0.1, mid(), { steps: 6 });
  await t.sleep(250);
  t.check(covers(await dropBox(t), left), "the Gallery pane's left edge: the box is that pane", say({ shown: await dropBox(t), left }));
  await t.page.mouse.move(left.left + left.width * 0.5, mid(), { steps: 4 });
  await t.sleep(250);
  // the Gallery pane's middle: its own page's drop (the box gone, its line across, nothing drawn here by the workbench)
  t.check(!(await dropBox(t)) && across(await lineIn(t, left.pane)), "the Gallery pane's middle: no box, its own line", say({ box: await dropBox(t), line: await lineIn(t, left.pane) }));
  await t.page.mouse.move(right.left + right.width * 0.9, mid(), { steps: 6 });
  await t.sleep(250);
  await release(t);
  t.check(await waitFor(t, async () => { const sides = await shownBySide(t); return sides.length === 2 && sides[0]?.page === ids.target && sides[1]?.page === ids.sample; }, 10000), "let go on the Markdown pane's edge: the sample there, 目标页 still on the left", say(await shownBySide(t)));
  now = await state(t);
  t.check(now.tabs.includes(entries.md) && now.tabs.includes(entries.sample) && now.tabs.includes(entries.target), "笔记 kept as a tab, the sample a new one", say(now));

  // ---- where the page takes no paragraph (a Sheet's tab row): it says so, the middle there is its halves; past it the line again ----
  await t.agentEdit((text) => text.replace(/(<p[^>]*>第三段<\/p>)/, `$1${SHEET}`));
  await fresh(t, helpers);
  t.check(await waitFor(t, () => t.page.evaluate(() => Boolean(document.querySelector("iframe.report-frame:not([data-pending])")?.contentDocument?.querySelector(".doc-sheet-tabs"))), 8000), "the sheet shown");
  g = await geometry(t);
  const tabs = await t.page.evaluate(() => {
    const frame = document.querySelector("iframe.report-frame:not([data-pending])");
    const row = frame.contentDocument.querySelector(".doc-sheet-tabs").getBoundingClientRect();
    const outer = frame.getBoundingClientRect();
    return { y: outer.top + row.top + row.height / 2, right: outer.left + row.right };
  });
  const onTabs = { x: g.area.left + g.area.width * 0.45, y: tabs.y };
  await hold(t, target, onTabs);
  t.check(await waitFor(t, async () => covers(await dropBox(t), halves(g.area).left), 3000), "over the sheet's tab row (no paragraph goes there): the left half, as for a page that takes none", say({ box: await dropBox(t), area: g.area }));
  t.check(!(await lineIn(t, "a")), "and no line");
  await t.page.mouse.move(g.area.left + g.area.width * 0.55, tabs.y, { steps: 3 });
  t.check(await waitFor(t, async () => covers(await dropBox(t), halves(g.area).right), 3000), "past the middle: the right half", say(await dropBox(t)));
  t.check(!(await dropBox(t))?.moving, "…straight there, not slid over (the user's 2026-12-18 item 85)", say(await dropBox(t)));
  laid = await blocksIn(t, "a");
  const words = await outOf(t, "a", { x: (laid.blocks[0].left + laid.blocks[0].right) / 2, y: laid.blocks[0].bottom - 4 });
  await t.page.mouse.move(words.x, words.y, { steps: 6 });
  t.check(await waitFor(t, async () => !(await dropBox(t)) && across(await lineIn(t, "a")), 3000), "back over the words: the box gone, the line again", say({ box: await dropBox(t), line: await lineIn(t, "a") }));
  await release(t, { cancel: true });
  await t.page.mouse.move(onTabs.x, onTabs.y);
  await hold(t, target, onTabs);
  await waitFor(t, async () => Boolean(await dropBox(t)), 3000);
  await release(t);
  t.check(await waitFor(t, async () => { const sides = await shownBySide(t); return sides.length === 2 && sides[0]?.page === ids.target; }, 10000), "let go on the tab row: 目标页 opened on the left", say(await shownBySide(t)));

  // ---- the box on whole device pixels ----
  for (const scale of [1.25, 1.5, 2]) {
    await fresh(t, helpers);
    await t.page.setViewport({ width: 1400, height: 820, deviceScaleFactor: scale });
    await t.sleep(500);
    g = await geometry(t);
    await hold(t, target, { x: g.area.left + g.area.width * 0.1, y: mid() });
    const at = await t.page.evaluate(() => {
      const node = document.querySelector(".split-drop");
      if (!node || node.hidden) return null;
      const r = node.getBoundingClientRect();
      const ratio = devicePixelRatio;
      const off = (v) => Math.abs(v * ratio - Math.round(v * ratio));
      return { ratio, edges: [r.left, r.top, r.right, r.bottom].map(off) };
    });
    t.check(Boolean(at) && at.edges.every((off) => off < 0.02), `at ${scale}: its edges on whole device pixels`, say(at));
    await release(t, { cancel: true });
  }
  await t.page.setViewport({ width: 1400, height: 820, deviceScaleFactor: 1 });
}

// ---------- into a Markdown document (0.5.2) ----------

// The paragraph of the Markdown page in pane `pane` holding `text`: its box in the frame's coordinates.
const paragraphIn = (t, pane, text) => t.page.evaluate((pane, text) => {
  const doc = document.querySelector(`.report-view[data-pane="${pane}"] > iframe.report-frame:not([data-pending])`)?.contentDocument;
  const node = [...(doc?.querySelectorAll("main p") ?? [])].find((each) => each.textContent.includes(text) && each.getClientRects().length);
  if (!node) return null;
  const r = node.getBoundingClientRect();
  return { top: r.top, bottom: r.bottom, left: r.left, right: r.right };
}, pane, text);
// The page block a Markdown file holds (its "@"'s: [title](address)<!-- gallery:mention -->) right between `before` and `after`, its
// address as written (decoded), or null.
const mentionBetween = (file, before, after, title) => {
  const escape = (words) => words.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const found = new RegExp(`${escape(before)}\\r?\\n\\r?\\n\\[${escape(title)}\\]\\(<?([^)>]+)>?\\)<!-- gallery:mention -->\\r?\\n\\r?\\n${escape(after)}`).exec(file);
  return found ? decodeURIComponent(found[1]) : null;
};

export async function treeDragIntoMarkdown(t, helpers) {
  const { waitFor, openHome, workbenchPost } = helpers;
  const { target } = await studio(t, helpers);
  t.check(await showMarkdown(t, waitFor), "笔记.md shown");
  await t.sleep(600);
  const known = await t.page.evaluate((row) => document.querySelector(row)?.dataset.format ?? null, MD_ROW);
  t.check(known === "markdown", "the sidebar knows it is Markdown (no moment of a format not known)", String(known));
  const g = await geometry(t);
  const mdFile = path.join(t.studio, MD);
  const before = await fs.readFile(mdFile, "utf8");
  // Its left 28%: the left half still.
  await hold(t, target, { x: g.area.left + g.area.width * 0.1, y: g.area.top + g.area.height / 2 });
  t.check(covers(await dropBox(t), halves(g.area).left), "its left 28%: the left half, as before", say(await dropBox(t)));
  await release(t, { cancel: true });
  // Its middle, on the first paragraph's lower half: no box, the page's own line between the two paragraphs.
  const first = await paragraphIn(t, "a", "一段 Markdown 文字");
  const second = await paragraphIn(t, "a", "第二段 Markdown 文字");
  const point = await outOf(t, "a", { x: (first.left + first.right) / 2, y: first.bottom - 4 });
  t.check(point.x > g.area.left + g.area.width * 0.28 && point.x < g.area.right - g.area.width * 0.28, "the point in the middle of the area", say({ point, area: g.area }));
  await hold(t, target, point);
  const line = await lineIn(t, "a");
  t.check(!(await dropBox(t)) && across(line), "its middle: no box, a line across the page", say({ line, box: await dropBox(t) }));
  t.check(Boolean(line) && line.top >= first.bottom - 4 && line.bottom <= second.top + 4, "between its two paragraphs", say({ line, first, second }));
  await release(t);
  // Written as its "@" writes a page block: the link and <!-- gallery:mention -->, its address the path to 目标页's file.
  let file = before;
  t.check(await waitFor(t, async () => { file = await fs.readFile(mdFile, "utf8"); return mentionBetween(file, "一段 Markdown 文字。", "第二段 Markdown 文字。", "目标页") !== null; }, 10000), "let go: the file holds the page block between the paragraphs", file);
  const href = mentionBetween(file, "一段 Markdown 文字。", "第二段 Markdown 文字。", "目标页");
  t.check(href !== null && path.resolve(t.studio, href) === path.resolve(t.path("target")), "its address the path to 目标页's file", say({ href, target: t.path("target") }));
  t.check(file === before.replace("一段 Markdown 文字。\n\n", `一段 Markdown 文字。\n\n${/\[目标页\]\([^\n]*<!-- gallery:mention -->/.exec(file)?.[0]}\n\n`), "nothing else of the file changed", file);
  t.check(!(await state(t)).other && (await state(t)).tabs.length === 1, "no split, no tab", say(await state(t)));
  const chip = await t.page.evaluate(() => {
    const doc = document.querySelector("iframe.report-frame:not([data-pending])").contentDocument;
    const node = doc.querySelector("main p > a.doc-link-mention");
    return node ? { words: node.textContent, alone: node.parentElement.textContent === node.textContent, focus: doc.hasFocus() } : null;
  });
  t.check(Boolean(chip) && chip.words.includes("目标页") && chip.alone && chip.focus, "the page shows it alone in its paragraph, focused", say(chip));
  await t.combo("Control", "z");
  t.check(await waitFor(t, async () => (await fs.readFile(mdFile, "utf8")) === before, 10000), "one undo takes it out of the file", await fs.readFile(mdFile, "utf8"));

  // An Obsidian vault's note: another note of the vault dragged in, written so too.
  const vault = { root: path.join(t.root, "drop-vault"), id: null };
  await fs.mkdir(path.join(vault.root, ".obsidian"), { recursive: true });
  await fs.writeFile(path.join(vault.root, ".obsidian", "app.json"), "{}");
  await fs.writeFile(path.join(vault.root, "日记.md"), "# 日记\n\n今天的事。\n\n明天的事。\n");
  await fs.writeFile(path.join(vault.root, "其他笔记.md"), "# 其他笔记\n\n别的。\n");
  const added = await workbenchPost(t, "folder-add", { path: vault.root, after: "docs" });
  t.check(added.status === 200 && Boolean(added.body?.id), "the vault added", say(added));
  vault.id = added.body?.id ?? null;
  await openHome(t);
  const section = `.section[data-folder="${vault.id}"]`;
  const diary = `${section} .row.folder-doc[data-path="日记.md"]`;
  const other = `${section} .row.folder-doc[data-path="其他笔记.md"]`;
  await t.page.waitForSelector(other, { timeout: 15000 });
  await t.page.evaluate((row) => document.querySelector(row).click(), diary);
  t.check(await waitFor(t, () => t.page.evaluate(() => Boolean(document.querySelector("iframe.report-frame:not([data-pending])")?.contentDocument?.querySelector("main")?.textContent.includes("今天的事"))), 15000), "日记.md shown");
  await t.sleep(800);
  const diaryFile = path.join(vault.root, "日记.md");
  const diaryBefore = await fs.readFile(diaryFile, "utf8");
  const today = await paragraphIn(t, "a", "今天的事");
  await hold(t, other, await outOf(t, "a", { x: (today.left + today.right) / 2, y: today.bottom - 4 }));
  t.check(!(await dropBox(t)) && across(await lineIn(t, "a")), "a vault's note: its middle the page's own line", say({ line: await lineIn(t, "a"), box: await dropBox(t) }));
  await release(t);
  let diaryNow = diaryBefore;
  t.check(await waitFor(t, async () => { diaryNow = await fs.readFile(diaryFile, "utf8"); return mentionBetween(diaryNow, "今天的事。", "明天的事。", "其他笔记") === "其他笔记.md"; }, 10000), "the vault's note: [其他笔记](其他笔记.md)<!-- gallery:mention --> between its paragraphs", diaryNow);
}

// ---------- pictures ----------

async function snap(t, name) {
  const folder = process.env.GALLERY_TEST_SHOTS;
  for (const scheme of ["light", "dark"]) {
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }]);
    await t.sleep(350);
    await t.page.screenshot({ path: path.join(folder, `${name}-${scheme}.png`) });
  }
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
}

export async function treeDragSplitShots(t, helpers) {
  const { waitFor } = helpers;
  if (!process.env.GALLERY_TEST_SHOTS) return void t.check(true, "no pictures asked for");
  await fs.mkdir(process.env.GALLERY_TEST_SHOTS, { recursive: true });
  const size = { width: 1280, height: 800, scale: 2 };
  const { target } = await studio(t, helpers, size);
  const again = async () => { await fresh(t, helpers); await t.page.setViewport({ width: size.width, height: size.height, deviceScaleFactor: 2 }); await t.sleep(400); };
  await again();
  let g = await geometry(t);
  const mid = () => g.area.top + g.area.height / 2;
  const at = async (name, point) => { await hold(t, target, point); await snap(t, name); await release(t, { cancel: true }); };
  await at("gallery-left-edge", { x: g.area.left + g.area.width * 0.12, y: mid() });
  await at("gallery-right-edge", { x: g.area.right - g.area.width * 0.12, y: mid() });
  const words = await t.page.evaluate(() => {
    const frame = document.querySelector("iframe.report-frame:not([data-pending])");
    const node = [...frame.contentDocument.querySelectorAll("main p")].find((each) => each.textContent.includes("中间的一段文字")) ?? frame.contentDocument.querySelector("main p");
    const r = node.getBoundingClientRect();
    const outer = frame.getBoundingClientRect();
    return { y: outer.top + r.top + r.height / 2 };
  });
  // the line's height, the middle of the area (its lower half: the line under that paragraph)
  await at("gallery-middle-insert", { x: g.area.left + g.area.width * 0.5, y: words.y + 4 });
  // the middle 120 px below the last paragraph (the line after it), over the title (the line before the first block)
  const laid = await blocksIn(t, "a");
  await at("gallery-middle-below-words", await outOf(t, "a", { x: (laid.title.left + laid.title.right) / 2, y: laid.blocks.at(-1).bottom + 120 }));
  await at("gallery-middle-over-title", await outOf(t, "a", { x: (laid.title.left + laid.title.right) / 2, y: (laid.title.top + laid.title.bottom) / 2 }));
  // the 28% line on 第二段's line: 6 px left of it (the left edge's box) and 6 px right of it (the page's line)
  const second = laid.blocks.find((block) => block.text === "第二段");
  const edgeX = g.area.left + g.area.width * 0.28;
  const onSecond = await outOf(t, "a", { x: 0, y: (second.top + second.bottom) / 2 });
  await at("gallery-edge-just-inside", { x: edgeX - 6, y: onSecond.y });
  await at("gallery-middle-just-inside-edge", { x: edgeX + 6, y: onSecond.y });
  await at("top-one-tab", { x: g.top.left + g.top.width * 0.4, y: g.top.top + g.top.height / 2 });
  if (await showMarkdown(t, waitFor)) {
    await t.sleep(700);
    g = await geometry(t);
    await at("markdown-left-half", { x: g.area.left + g.area.width * 0.12, y: mid() });
    await at("markdown-right-half", { x: g.area.left + g.area.width * 0.88, y: mid() });
    await at("markdown-middle-insert", { x: g.area.left + g.area.width * 0.5, y: g.area.bottom - 60 });
    // split by letting go on its left edge: 目标页 left, 笔记 right; then the sample over the Markdown pane's edge
    await hold(t, target, { x: g.area.left + g.area.width * 0.12, y: mid() });
    await release(t);
    await waitFor(t, async () => Boolean((await state(t)).other), 8000);
    await t.sleep(1200);
    g = await geometry(t);
    if (g.panes.length === 2) {
      const sample = await folderDocRow(t, "sample");
      await hold(t, sample, { x: g.panes[1].left + g.panes[1].width * 0.9, y: mid() });
      await snap(t, "split-pane-right");
      await t.page.mouse.move(g.panes[0].left + g.panes[0].width * 0.08, mid(), { steps: 6 });
      await t.sleep(250);
      await snap(t, "split-pane-left-edge");
      await t.page.mouse.move(g.top.left + g.top.width * 0.5, g.top.top + g.top.height / 2, { steps: 6 });
      await t.sleep(250);
      await snap(t, "top-tabbed");
      await release(t, { cancel: true });
    }
  }
  // a narrow window: 900 wide, the left edge
  await again();
  await t.page.setViewport({ width: 900, height: 760, deviceScaleFactor: 2 });
  await t.sleep(600);
  g = await geometry(t);
  await at("narrow-left-edge", { x: g.area.left + g.area.width * 0.12, y: mid() });
  // a Sheet's tab row (no paragraph goes there): its halves
  await t.agentEdit((text) => text.replace(/(<p[^>]*>第三段<\/p>)/, `$1${SHEET}`));
  await again();
  g = await geometry(t);
  const tabs = await t.page.evaluate(() => {
    const frame = document.querySelector("iframe.report-frame:not([data-pending])");
    const row = frame.contentDocument.querySelector(".doc-sheet-tabs")?.getBoundingClientRect();
    return row ? { y: frame.getBoundingClientRect().top + row.top + row.height / 2 } : null;
  });
  if (tabs) {
    await hold(t, target, { x: g.area.left + g.area.width * 0.45, y: tabs.y });
    await waitFor(t, async () => Boolean(await dropBox(t)), 3000);
    await snap(t, "sheet-tabs-halves");
    await release(t, { cancel: true });
  }
  await t.page.setViewport({ width: 1400, height: 820, deviceScaleFactor: 1 });
}

// ---------- room: a narrow window, the floating sidebar, the desktop app's frame, a split's right pane ----------

const LIGHTS = 86; // macOS's lights over the top bar's left end (desktop-title-bar.mjs)
const WINDOWS_BUTTONS = 137; // Windows' buttons over its right end

// The desktop app's frame as desktop-title-bar.mjs fakes it, by the platform the window's sessionStorage names for its next load
// ("darwin", "win32"; none: a browser's window).
async function frameByPlatform(t) {
  await t.page.evaluateOnNewDocument((lights, buttons) => {
    if (window !== window.top) return;
    let platform = null;
    try { platform = sessionStorage.getItem("test:desktop-platform"); } catch {}
    if (platform !== "darwin" && platform !== "win32") return;
    window.galleryDesktop = { titleBar: "overlay", platform, setTitleBar() {} };
    const left = platform === "darwin" ? lights : 0;
    const right = platform === "darwin" ? 0 : buttons;
    const area = Object.assign(new EventTarget(), { visible: true, getTitlebarAreaRect: () => new DOMRect(left, 0, innerWidth - left - right, 44) });
    Object.defineProperty(navigator, "windowControlsOverlay", { configurable: true, get: () => area });
    const mark = () => {
      document.documentElement.style.setProperty("--frame-left", `${left}px`);
      document.documentElement.style.setProperty("--frame-right", `${right}px`);
    };
    if (document.documentElement) mark();
    else new MutationObserver((_, observer) => { if (document.documentElement) { mark(); observer.disconnect(); } }).observe(document, { childList: true });
  }, LIGHTS, WINDOWS_BUTTONS);
}
// The window loaded again with one tab, as `platform`'s (null: a browser's).
async function reopen(t, { openHome, waitFor }, platform = null) {
  await t.page.evaluate((platform) => {
    sessionStorage.clear();
    if (platform) sessionStorage.setItem("test:desktop-platform", platform);
  }, platform);
  await openHome(t);
  await waitFor(t, async () => !(await state(t)).other && (await state(t)).tabs.length === 1, 8000);
  await t.sleep(400);
}
const setSidebar = (t, expanded) => t.page.evaluate(async (expanded) => (await import("/src/workbench/app/state/sidebar.ts")).setExpanded(expanded), expanded);
const peeking = (t) => t.page.evaluate(() => Boolean(document.querySelector("#sidebar.floating.peek")));
// The sidebar shut: the pointer on the window's left edge brings it out floating.
async function peekOut(t, waitFor) {
  const edge = await centre(t, "#sbEdge");
  await t.page.mouse.move(edge.x + 8, edge.y);
  await t.page.mouse.move(edge.x, edge.y);
  const out = await waitFor(t, () => peeking(t), 3000);
  await t.sleep(350);
  return out;
}
// The colours of the device pixels of a strip one pixel high across the window at height y, from x to x + width (CSS px).
async function strip(t, x, y, width) {
  const data = await t.page.screenshot({ clip: { x, y, width, height: 1 }, encoding: "base64", captureBeyondViewport: false });
  return t.page.evaluate(async (data) => {
    const img = new Image();
    img.src = `data:image/png;base64,${data}`;
    await img.decode();
    const canvas = document.createElement("canvas");
    canvas.width = img.width;
    canvas.height = img.height;
    const context = canvas.getContext("2d");
    context.drawImage(img, 0, 0);
    const row = context.getImageData(0, 0, img.width, 1).data;
    return Array.from({ length: img.width }, (_, i) => [row[i * 4], row[i * 4 + 1], row[i * 4 + 2]]);
  }, data);
}

export async function treeDragSplitRoom(t, helpers) {
  const { waitFor } = helpers;
  const shots = process.env.GALLERY_TEST_SHOTS || null;
  if (shots) await fs.mkdir(shots, { recursive: true });
  await frameByPlatform(t);
  const { target, ids } = await studio(t, helpers, { width: 900, height: 760, scale: shots ? 2 : 1 });
  let g = await geometry(t);
  const mid = () => g.area.top + g.area.height / 2;

  // ---- a window too narrow for two panes: the edges light the whole pane, as letting go shows it ----
  t.check(g.area.width < 2 * 360 + 1, "the area too narrow for two panes (split.ts foldsAt)", say(g.area));
  await hold(t, target, { x: g.area.left + g.area.width * 0.1, y: mid() });
  const held = await dropBox(t);
  t.check(covers(held, g.area) && held.kind === "side-left", "the left edge: the box is the whole pane", say({ held, area: g.area }));
  if (shots) await snap(t, "narrow-left-edge-fixed");
  await t.page.mouse.move(g.area.right - g.area.width * 0.1, mid(), { steps: 4 });
  await t.sleep(250);
  t.check(covers(await dropBox(t), g.area), "the right edge: the whole pane too", say(await dropBox(t)));
  await t.page.mouse.move(g.area.left + g.area.width * 0.1, mid(), { steps: 4 });
  await t.sleep(250);
  await release(t);
  t.check(await waitFor(t, async () => Boolean((await state(t)).other) && (await state(t)).folded, 8000), "let go: a folded split", say(await state(t)));
  t.check(await waitFor(t, async () => { const sides = await shownBySide(t); return sides.length === 1 && sides[0].page === ids.target; }, 10000), "目标页 alone in sight", say(await shownBySide(t)));
  await t.sleep(400);
  const after = await geometry(t);
  t.check(after.panes.length === 1 && covers(held, after.panes[0]), "the box was the pane now shown", say({ held, pane: after.panes[0] }));
  if (shots) await snap(t, "narrow-left-edge-after-release-fixed");

  // ---- the sidebar shut, dragged out of its floating sidebar: it goes back, the left edge it covered a zone ----
  await t.page.setViewport({ width: 1280, height: 800, deviceScaleFactor: shots ? 2 : 1 });
  await reopen(t, helpers);
  await setSidebar(t, false);
  await t.sleep(500);
  t.check(await peekOut(t, waitFor), "the floating sidebar out");
  g = await geometry(t);
  t.check(g.area.left === 0, "the report area from the window's left edge", say(g.area));
  await hold(t, target, { x: g.area.right - g.area.width * 0.1, y: mid() });
  t.check(await waitFor(t, async () => !(await peeking(t)), 2000), "dragged out of it: the floating sidebar goes back");
  if (shots) await snap(t, "win-collapsed-right-edge-fixed");
  await t.page.mouse.move(g.area.left + 120, mid(), { steps: 8 });
  await t.sleep(300);
  t.check(!(await peeking(t)) && covers(await dropBox(t), halves(g.area).left), "where it stood, 120 px in: the left edge, the left half", say({ box: await dropBox(t), area: g.area }));
  if (shots) await snap(t, "collapsed-left-edge-fixed");
  await release(t);
  t.check(await waitFor(t, async () => { const sides = await shownBySide(t); return sides.length === 2 && sides[0]?.page === ids.target; }, 10000), "let go: 目标页 on the left", say(await shownBySide(t)));
  // back over the sidebar on the way: it is held out again while the drag is over it (a drag in the sidebar)
  await reopen(t, helpers);
  t.check(await peekOut(t, waitFor), "out again");
  const row = await centre(t, target);
  await hold(t, target, { x: row.x + 20, y: row.y + 60 });
  await t.sleep(500);
  t.check(await peeking(t), "a drag within the floating sidebar: it stays out");
  await release(t, { cancel: true });

  // ---- the desktop app's frame, the sidebar shut: the top's box keeps clear of the window's buttons ----
  for (const [platform, left, right] of [["darwin", LIGHTS, 0], ["win32", 0, WINDOWS_BUTTONS]]) {
    await reopen(t, helpers, platform);
    t.check(await t.page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--frame-left").trim()) === `${left}px`, `${platform}: the frame faked`);
    t.check(await peekOut(t, waitFor), `${platform}: the floating sidebar out`);
    g = await geometry(t);
    await hold(t, target, { x: g.top.left + g.top.width * 0.5, y: g.top.top + g.top.height / 2 });
    await waitFor(t, async () => !(await peeking(t)), 2000);
    const shown = await dropBox(t);
    const width = await t.page.evaluate(() => innerWidth);
    t.check(Boolean(shown) && shown.kind === "tab" && near(shown.left, Math.max(g.top.left, left) + INSET) && near(shown.right, Math.min(g.top.right, width - right) - INSET) && near(shown.top, g.top.top + INSET),
      `${platform}: the top's box from past the ${platform === "darwin" ? "lights" : "window's left edge"} to before the ${platform === "darwin" ? "window's right edge" : "buttons"}`, say({ shown, top: g.top, left, right }));
    if (shots) await snap(t, `${platform === "darwin" ? "mac" : "win"}-collapsed-top-fixed`);
    await release(t, { cancel: true });
  }

  // ---- a split's right pane: its box 4 px in from that pane, as painted, at 2; the single pane's right half where the split lays it ----
  await t.page.evaluate(() => sessionStorage.removeItem("test:desktop-platform"));
  await setSidebar(t, true);
  await t.page.setViewport({ width: 1280, height: 800, deviceScaleFactor: 2 });
  await reopen(t, helpers);
  t.check(await showMarkdown(t, waitFor), "笔记.md shown");
  await t.sleep(700);
  g = await geometry(t);
  await hold(t, target, { x: g.area.right - g.area.width * 0.1, y: mid() });
  const preview = await dropBox(t);
  await release(t);
  t.check(await waitFor(t, async () => (await geometry(t)).panes.length === 2, 10000), "let go: two panes");
  await t.sleep(800);
  g = await geometry(t);
  const [, rightPane] = g.panes;
  t.check(Boolean(preview) && Math.abs(preview.left - (rightPane.left + INSET)) < 0.01 && Math.abs(preview.right - (rightPane.right - INSET)) < 0.01, "the right half drawn where the split then lays its right pane out (4 px in, exactly)", say({ preview, rightPane }));
  // the sample over the right pane's right edge (a Gallery document's edge: open there): the box is that pane
  await hold(t, await folderDocRow(t, "sample"), { x: rightPane.right - rightPane.width * 0.1, y: mid() });
  const paneBox = await dropBox(t);
  t.check(covers(paneBox, rightPane) && Math.abs(paneBox.left - rightPane.left - INSET) < 0.01, "the right pane's box 4 px in from it", say({ paneBox, rightPane }));
  // as painted: the divider's last device pixel, then 8 of the pane, then the box's edge (and 8 before the window's edge)
  const y = mid() - 60; // above the pointer (the chip that follows it is right of and below it)
  const from = Math.floor(rightPane.left) - 6;
  const pixels = await strip(t, from, y, 24);
  const blue = (p) => p[2] - p[0] > 25; // the box's fill and edge lean blue; the pane's white and the divider's grey do not
  const firstBlue = pixels.findIndex(blue);
  // the divider as painted (its grey: the screenshot's own rounding, which the box's must follow, not the layout's half pixel)
  const grey = (p) => p[0] < 250 && Math.abs(p[0] - p[2]) < 10;
  const dividerEnd = pixels.findLastIndex((p, i) => i < firstBlue && grey(p)) + 1; // the pane's first device pixel, in the strip
  t.check(dividerEnd > 0 && firstBlue - dividerEnd === 2 * INSET, "painted: 8 device pixels of the pane between the divider and the box", say({ firstBlue, dividerEnd, rightPane, pixels: pixels.slice(0, 30).map((p) => p.join(",")) }));
  const end = await strip(t, 1280 - 12, y, 12);
  const lastBlue = end.length - 1 - [...end].reverse().findIndex(blue);
  t.check(end.length - 1 - lastBlue === 2 * INSET, "and 8 between the box and the window's right edge", say({ lastBlue, length: end.length, paneBox, rightPane, end: end.map((p) => p.join(",")) }));
  console.log(`  (painted: divider ends at ${dividerEnd}, box from ${firstBlue}; window edge ${end.length - 1 - lastBlue} past the box)`);
  if (shots) await snap(t, "split-pane-right-fixed");
  await release(t, { cancel: true });
  await t.page.setViewport({ width: 1400, height: 820, deviceScaleFactor: 1 });
}
