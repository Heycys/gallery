// What a pane started stays with that pane, and a split window reports each pane (SV8 of the split view's plan; docs/workbench.md
// "What a pane started stays with that pane", "A split window reports each pane"). The window of split-view-nav.mjs, two pages
// side by side, the moves called through the workbench's own module.
// - splitAsyncBound: 复制批注 asked in the left pane (two notes) with its page's answer held back 1.5 s, the right pane (one note)
//   clicked into meanwhile: the toast 已复制 2 条批注 under the left pane, the clipboard the left document's notes, the right page never
//   asked; then 复制页面内容 of the left document with words just typed and its save 1.5 s late, the right pane clicked into: the words
//   in what was copied, the toast under the left pane; 复制批注 in the right pane: its toast under the right pane.
// - splitDeleteScoped: the right pane's CSV with a cell selected and a sidebar row with the keyboard's focus before it, Delete in the
//   right pane: that cell emptied in its file, nothing else; the left document, the sidebar's rows and the tabs as they were.
// - splitDropPage: the focus in the left pane, a sidebar row dragged over the left document, then into the right one and let go there:
//   the page block in the right document's file, none in the left's; the left page told leave, never drop.
// - splitStatus: gallery status listing both panes: the focused pane's first and the only one focused, the other with aside and its
//   side, pane on both, said 分屏的另一侧显示着; the focus moved, the order and aside following; folded, the other not visible; the side
//   closed, one entry with no pane.
// GALLERY_TEST_SHOTS=<folder>: pictures of the toast under each pane, light and dark.
import fs from "node:fs/promises";
import path from "node:path";
import { doc, fakeDesktop, move, opened, openToSide, paneFrame, pressAtEnd, shots, slowIn, state } from "./split-view-nav.mjs";
import { pressIn } from "./folder-data.mjs";
import { folderDocRow } from "./studio-places.mjs";

const say = (value) => JSON.stringify(value);

// The toast shown: its words and the middle of its box; null for none.
const toastShown = (t) => t.page.evaluate(() => {
  const node = document.querySelector(".toast.show");
  const box = node?.getBoundingClientRect();
  return box?.width ? { text: node.textContent, x: Math.round(box.left + box.width / 2), top: Math.round(box.top) } : null;
});
// Pane `pane`'s box in the window.
const paneBox = (t, pane) => t.page.evaluate((pane) => {
  const box = document.querySelector(`.report-pane[data-pane="${pane}"]`).getBoundingClientRect();
  return { left: Math.round(box.left), right: Math.round(box.right), x: Math.round(box.left + box.width / 2) };
}, pane);
// Whether the toast stands under pane `pane`: its middle within 40px of that pane's.
async function toastUnder(t, pane) {
  const [shown, box] = [await toastShown(t), await paneBox(t, pane)];
  return { ok: Boolean(shown) && Math.abs(shown.x - box.x) <= 40, said: say({ shown, box }) };
}
// A press in the middle of the words `words` of the page `frame` shows (puppeteer's frame): a real click in the window.
async function pressOn(t, frame, words) {
  const inside = await frame.evaluate((words) => {
    const node = [...document.querySelectorAll("main p, main li, main h1")].find((each) => each.textContent.includes(words) && each.getClientRects().length > 0);
    const box = node?.getBoundingClientRect();
    return box ? { x: box.left + Math.min(40, box.width / 2), y: box.top + box.height / 2 } : null;
  }, words);
  if (!inside) return false;
  const element = await frame.frameElement();
  const outer = await element.evaluate((node) => { const box = node.getBoundingClientRect(); return { left: box.left + node.clientLeft, top: box.top + node.clientTop }; });
  await t.page.mouse.click(outer.left + inside.x, outer.top + inside.y);
  return true;
}
// The commands a page is sent, counted by name (and drop-page by its phase), in the frame's window.__sent.
const countSent = (frame) => frame.evaluate(() => {
  if (window.__sent) return;
  window.__sent = {};
  window.addEventListener("message", (event) => {
    if (event.data?.type !== "command") return;
    const name = event.data.name === "drop-page" ? `drop-page:${event.data.phase}` : event.data.name;
    window.__sent[name] = (window.__sent[name] ?? 0) + 1;
  }, true);
});
const sentTo = async (frame) => { try { return await frame.evaluate(() => ({ ...window.__sent })); } catch { return null; } };
// The workbench's clipboard as the scenario reads it (window.__copied: the last text written).
const catchClipboard = (t) => t.page.evaluate(() => {
  window.__copied = null;
  navigator.clipboard.write = async (items) => { window.__copied = await (await items[0].getType("text/plain")).text(); };
  navigator.clipboard.writeText = async (text) => { window.__copied = text; };
});
const copied = (t) => t.page.evaluate(() => window.__copied);
const noteAt = (id, block, quote, text) => ({ id, created: "2026-12-15T10:00:00.000Z", updated: "2026-12-15T10:00:00.000Z", text, anchor: { kind: "text", blocks: [block], quote, prefix: "", suffix: "" } });

// The studio's sample in the left pane and its copy `other` (另一份报告) in the right one, each ready; the focus in the left pane.
export async function galleryPair(t, { openHome, waitFor, copyDocument, entryOf }) {
  await fakeDesktop(t); // the desktop app's window: the split is its (the browser has no tabs)
  await t.page.setViewport({ width: 1400, height: 820 });
  await copyDocument(t, "sample", "other", "另一份报告");
  await openHome(t);
  const ids = { sample: await t.fileId("sample"), other: await t.fileId("other") };
  const entries = { sample: await entryOf(t, "sample"), other: await entryOf(t, "other") };
  const a = await paneFrame(t, waitFor, "a", ids.sample);
  if (!a) { t.check(false, "the sample shown in pane a"); return null; }
  await folderDocRow(t, "other"); // the workbench knows the copy (its row in the sidebar) before it opens it
  t.check(await openToSide(t, entries.other), "the copy opened to the side");
  const b = await paneFrame(t, waitFor, "b", ids.other);
  if (!b) { t.check(false, "the copy shown in pane b"); return null; }
  await move(t, "focusPane", "a");
  const now = await state(t);
  t.check(now.focus === "a" && now.left === "a" && now.other?.slug === entries.other, "the sample on the left with the focus, the copy on the right", say(now));
  return { a, b, ids, entries };
}

export async function splitAsyncBound(t, helpers) {
  const { waitFor, writeNotes, clickAt, noteListRow } = helpers;
  const source = await t.read();
  const first = /<p data-block-id="([a-z0-9]{8})">这份页面集中展示/.exec(source)[1];
  const second = /<p data-block-id="([a-z0-9]{8})">Agent 先理解/.exec(source)[1];
  await writeNotes(t, { v: 1, items: [noteAt("left0001", first, "这份页面集中展示", "左边的第一条"), noteAt("left0002", second, "Agent 先理解", "左边的第二条")] }, "sample");
  const pair = await galleryPair(t, helpers);
  if (!pair) return;
  await writeNotes(t, { v: 1, items: [noteAt("right001", first, "这份页面集中展示", "右边的那一条")] }, "other");
  const { a, b } = pair;
  await catchClipboard(t);
  await countSent(a);
  await countSent(b);
  // The left page's answer to the copy held back 1.5 s (its GET …&as=copy), as a slow server's is.
  await a.evaluate(() => {
    window.__realFetch ??= window.fetch;
    window.fetch = async (url, init) => {
      if (String(url).includes("as=copy")) await new Promise((resolve) => setTimeout(resolve, 1500));
      return window.__realFetch(url, init);
    };
  });
  await clickAt(t, '.report-pane[data-pane="a"] .annot-btn');
  await waitFor(t, () => t.page.evaluate(() => [...document.querySelectorAll(".annot-list .menu-item")].some((node) => node.textContent.includes("复制批注"))), 5000);
  await noteListRow(t, "复制批注");
  t.check(await pressOn(t, b, "这份页面集中展示"), "the right pane clicked into while the left page answers");
  t.check(await waitFor(t, async () => (await state(t)).focus === "b", 3000), "the focus in the right pane", say(await state(t)));
  t.check(await waitFor(t, async () => /已复制 2 条批注/.test((await toastShown(t))?.text ?? ""), 8000), "已复制 2 条批注: the left document's two", say(await toastShown(t)));
  const under = await toastUnder(t, "a");
  t.check(under.ok, "the toast under the left pane, where it was asked", under.said);
  await shots(t, "split-toast-left");
  const text = (await copied(t)) ?? "";
  t.check(text.includes("左边的第一条") && text.includes("左边的第二条") && !text.includes("右边的那一条"), "the clipboard: the left document's notes", text.slice(0, 200));
  const toB = await sentTo(b);
  t.check(!toB?.annotations, "the right page never asked for its notes", say(toB));
  t.check((await sentTo(a))?.annotations >= 1, "the left page asked", say(await sentTo(a)));
  await a.evaluate(() => { window.fetch = window.__realFetch; });

  // 复制页面内容 of the left document with words just typed in it, its save 1.5 s late; the right pane clicked into meanwhile.
  await move(t, "focusPane", "a");
  await t.sleep(300);
  t.check(await pressAtEnd(t, "a", "这份页面集中展示"), "a press at the end of the left document's paragraph");
  await t.page.keyboard.type("左栏刚打的字");
  await slowIn(a, 1500);
  await catchClipboard(t);
  await t.page.evaluate(async (entry) => { (await import("/src/workbench/app/workspace/commands.ts")).copyPageContent(entry); }, pair.entries.sample);
  t.check(await pressOn(t, b, "Agent 先理解"), "the right pane clicked into while the left page saves");
  t.check(await waitFor(t, async () => /已复制页面内容/.test((await toastShown(t))?.text ?? ""), 10000), "已复制页面内容", say(await toastShown(t)));
  const pageUnder = await toastUnder(t, "a");
  t.check(pageUnder.ok, "its toast under the left pane", pageUnder.said);
  t.check(((await copied(t)) ?? "").includes("左栏刚打的字"), "what was copied has the words just typed (saved first)", ((await copied(t)) ?? "").slice(0, 160));
  t.check((await t.read("sample")).includes("左栏刚打的字") && !(await t.read("other")).includes("左栏刚打的字"), "the words in the left document's file alone");
  await slowIn(a, 0);

  // 复制批注 in the right pane (the focus there): its toast under the right pane.
  await t.sleep(2500);
  t.check((await state(t)).focus === "b", "the focus still in the right pane");
  await clickAt(t, '.report-pane[data-pane="b"] .annot-btn');
  await waitFor(t, () => t.page.evaluate(() => [...document.querySelectorAll(".annot-list .menu-item")].some((node) => node.textContent.includes("复制批注"))), 5000);
  await noteListRow(t, "复制批注");
  t.check(await waitFor(t, async () => /已复制 1 条批注/.test((await toastShown(t))?.text ?? ""), 8000), "已复制 1 条批注: the right document's one", say(await toastShown(t)));
  const rightNotes = await copied(t);
  t.check(rightNotes?.includes("右边的那一条") && !rightNotes.includes("左边的"), "the clipboard now holds only the right document's notes");
  const right = await toastUnder(t, "b");
  t.check(right.ok, "that toast under the right pane", right.said);
  await shots(t, "split-toast-right");
}

export async function splitDeleteScoped(t, helpers) {
  const { waitFor } = helpers;
  const CSV = "名字,城市\r\n张三,上海\r\n李四,北京\r\n";
  const f = await opened(t, helpers, "scope", { "甲.md": doc("甲", "甲的第一段。"), "数据.csv": CSV });
  if (!f) return;
  const beforeA = await f.read("甲.md");
  t.check(await openToSide(t, f.entries["数据.csv"]), "the CSV opened to the side");
  let table = null;
  t.check(await waitFor(t, async () => {
    const handle = await t.page.$(`.report-view[data-pane="b"] > iframe.report-frame:not([data-pending])`);
    const frame = handle ? await handle.contentFrame() : null;
    const ready = frame ? await frame.evaluate(() => document.documentElement.hasAttribute("data-doc-ready") && Boolean(document.querySelector(".dv-row:not(.wait)"))).catch(() => false) : false;
    if (ready) table = frame;
    return ready;
  }, 15000), "the CSV's table in the right pane");
  if (!table) return;
  const rowsBefore = await t.page.evaluate(() => [...document.querySelectorAll(".row.folder-doc")].map((node) => node.dataset.path).sort().join(","));
  const tabsBefore = (await state(t)).tabs.join(",");
  // A sidebar row with the keyboard's focus first, then a cell of the right pane's table selected (the keyboard goes there).
  await t.page.evaluate(() => {
    const row = document.querySelector('.row.folder-doc[data-path="甲.md"]');
    if (row && !row.hasAttribute("tabindex")) row.setAttribute("tabindex", "-1");
    row?.focus();
  });
  t.check(await pressIn(t, table, '.dv-row[data-place="0"] .dv-cell[data-col="1"]', { once: true }), "a cell of the right pane's table pressed");
  t.check(await waitFor(t, async () => (await state(t)).focus === "b", 3000), "the focus in the right pane", say(await state(t)));
  await t.page.keyboard.press("Delete");
  const file = f.file("数据.csv");
  let now = CSV;
  t.check(await waitFor(t, async () => (now = await fs.readFile(file, "utf8")) !== CSV, 5000), "Delete: the right pane's table written", say(now));
  // One cell emptied (the one pressed), every other as it was.
  const cells = (csv) => csv.split("\r\n").map((line) => line.split(","));
  const [was, is] = [cells(CSV), cells(now)];
  const changed = was.flatMap((row, r) => row.map((cell, c) => ({ cell, now: is[r]?.[c] }))).filter((each) => each.cell !== each.now);
  t.check(is.length === was.length && is.every((row, r) => row.length === was[r].length) && changed.length === 1 && changed[0].now === "", "one cell emptied, nothing else", say(now));
  await t.sleep(800);
  t.check((await f.read("甲.md")) === beforeA, "the left document as it was");
  const rowsAfter = await t.page.evaluate(() => [...document.querySelectorAll(".row.folder-doc")].map((node) => node.dataset.path).sort().join(","));
  t.check(rowsAfter === rowsBefore, "the sidebar's rows as they were", `${rowsBefore} → ${rowsAfter}`);
  t.check(await fs.stat(f.file("甲.md")).then(() => true, () => false), "甲.md still on disk (not to the bin)");
  t.check((await state(t)).tabs.join(",") === tabsBefore, "the tabs as they were");
  t.check((await state(t)).other?.slug === f.entries["甲.md"], "甲 still in the other pane", say(await state(t)));
}

export async function splitDropPage(t, helpers) {
  const { waitFor } = helpers;
  t.newReport("target", "目标页");
  const pair = await galleryPair(t, helpers);
  if (!pair) return;
  const { a, b } = pair;
  await countSent(a);
  await countSent(b);
  const targetRow = await folderDocRow(t, "target");
  const leftBefore = await t.read("sample");
  // Where to let go: the right document's first paragraph's line, in the middle of its pane (a pane's edges, 28% of its width each,
  // open the page in that pane instead: tree-drag-split.mjs; the page block goes in a paragraph of its own where the drop line stands); the left one's on the way.
  const pointIn = async (frame, words, offset) => {
    const inside = await frame.evaluate((words, offset) => {
      const host = [...document.querySelectorAll("main [contenteditable]")].find((node) => node.textContent.includes(words) && node.getClientRects().length > 0);
      const walker = document.createTreeWalker(host, NodeFilter.SHOW_TEXT);
      let rest = host.textContent.indexOf(words) + offset;
      let node = walker.nextNode();
      while (node && rest > node.length) { rest -= node.length; node = walker.nextNode(); }
      const range = document.createRange();
      range.setStart(node, rest);
      range.setEnd(node, rest + 1);
      const box = range.getBoundingClientRect();
      return { x: box.left + 1, y: box.top + box.height / 2 };
    }, words, offset);
    const element = await frame.frameElement();
    const outer = await element.evaluate((node) => { const box = node.getBoundingClientRect(); return { left: box.left + node.clientLeft, top: box.top + node.clientTop, width: box.width }; });
    return { x: outer.left + outer.width / 2, y: outer.top + inside.y };
  };
  const overLeft = await pointIn(a, "这份页面集中展示", 5);
  const intoRight = await pointIn(b, "这份页面集中展示", 5);
  const from = await t.page.evaluate((selector) => { const box = document.querySelector(selector).getBoundingClientRect(); return { x: box.left + box.width / 2, y: box.top + box.height / 2 }; }, targetRow);
  await t.page.mouse.move(from.x, from.y);
  await t.page.mouse.down();
  await t.page.mouse.move(from.x, from.y + 8, { steps: 3 });
  await t.page.mouse.move(overLeft.x, overLeft.y, { steps: 10 });
  await t.sleep(300);
  const overA = await sentTo(a);
  t.check(overA?.["drop-page:over"] >= 1, "over the left document: the left page told where", say(overA));
  await t.page.mouse.move(intoRight.x, intoRight.y, { steps: 10 });
  await t.sleep(300);
  const leftA = await sentTo(a);
  const overB = await sentTo(b);
  t.check(leftA?.["drop-page:leave"] >= 1, "into the right pane: the left page told leave", say(leftA));
  t.check(overB?.["drop-page:over"] >= 1, "and the right page told where (the pane under the pointer, not the focused one)", say(overB));
  await t.page.mouse.up();
  t.check(await waitFor(t, async () => (await t.read("other")).includes("doc-link-mention"), 6000), "let go: a page block in the right document's file");
  const right = await t.read("other");
  t.check(/<a class="doc-link-mention"[^>]*>[\s\S]*?目标页<\/a>/.test(right), "the page block names 目标页", (/<a class="doc-link-mention"[\s\S]{0,200}/.exec(right) ?? [""])[0]);
  await t.sleep(600);
  t.check((await t.read("sample")) === leftBefore, "the left document's file as it was");
  const sentA = await sentTo(a);
  t.check(!sentA?.["drop-page:drop"], "the left page never told drop", say(sentA));
  t.check((await sentTo(b))?.["drop-page:drop"] === 1, "the right page told drop once", say(await sentTo(b)));
}

export async function splitStatus(t, helpers) {
  const { waitFor } = helpers;
  const f = await opened(t, helpers, "status", { "甲.md": doc("甲", "甲的第一段。"), "乙.md": doc("乙", "乙的第一段。") });
  if (!f) return;
  t.check(await openToSide(t, f.entries["乙.md"]), "乙 opened to the side");
  if (!(await paneFrame(t, waitFor, "b", f.ids["乙.md"]))) return void t.check(false, "乙 shown in pane b");
  const status = () => { try { return JSON.parse(t.gallery("status", "--json")); } catch { return { open: [] }; } };
  let open = [];
  const until = (test, timeout = 10000) => waitFor(t, async () => test(open = status().open ?? []), timeout);
  const [A, B] = [f.entries["甲.md"], f.entries["乙.md"]];
  t.check(await until((list) => list.length === 2 && list[0].slug === B && list[1].slug === A && list[1].aside === true), "two entries: 乙 (the focus) first, 甲 beside it", say(open));
  t.check(open[0].pane === "right" && !open[0].aside && open[1].pane === "left", "pane on both: 乙 right, 甲 left", say(open.map(({ slug, pane, aside }) => ({ slug, pane, aside }))));
  t.check(open[1].focused === false && open[1].visible === true, "the other pane shown, never focused", say(open[1]));
  t.check(open[0].tab !== open[1].tab && open[0].tab.startsWith(open[1].tab), "one tab, the second pane's name the tab's with an r", say(open.map((one) => one.tab)));
  let text = t.gallery("status");
  t.check(text.includes("分屏的另一侧显示着（左侧）") && /（分屏的右侧）/.test(text), "said: 分屏的另一侧显示着（左侧）, and the focused pane's side", text);

  // The focus moved to 甲: the order and aside follow; the names stay with the panes.
  const tabs = { [open[0].slug]: open[0].tab, [open[1].slug]: open[1].tab };
  await move(t, "focusPane", "a");
  t.check(await until((list) => list.length === 2 && list[0].slug === A && !list[0].aside && list[1].slug === B && list[1].aside === true), "the focus moved: 甲 first, 乙 aside", say(open));
  t.check(open[0].tab === tabs[A] && open[1].tab === tabs[B], "each pane under its own name still", say(open.map((one) => one.tab)));
  text = t.gallery("status");
  t.check(text.includes("分屏的另一侧显示着（右侧）"), "said for 乙: 分屏的另一侧显示着（右侧）", text);

  // Folded (too narrow for two): the other pane not visible.
  await t.page.setViewport({ width: 720, height: 820 });
  t.check(await until((list) => list.length === 2 && list[1].slug === B && list[1].visible === false), "folded: 乙 not visible", say(open));
  t.check(t.gallery("status").includes("分屏的另一侧（右侧），窗口太窄或标签页在后台，没显示出来"), "said so");
  await t.page.setViewport({ width: 1400, height: 820 });
  t.check(await until((list) => list.length === 2 && list[1].visible === true), "wide again: 乙 visible", say(open));

  // The side closed: one entry, as with one pane.
  await move(t, "closeSide", "b");
  t.check(await until((list) => list.length === 1 && list[0].slug === A && !("pane" in list[0]) && !("aside" in list[0])), "the side closed: 甲 alone, no pane, no aside", say(open));
}
