// The split view's entries (SV5 of the split view's plan: the tab strip's .aside and right-click menu, the sidebar row menu's 在右侧打开,
// Alt+click, the quick open's Alt+Enter and 向右分屏…, the divider's handle and menu, the desktop menu's five commands and their keys
// Ctrl/⌘+Shift+\, Ctrl/⌘+1 and Ctrl/⌘+2; docs/workbench.md "Split view, the entries", docs/desktop.md "The menu"). A browser told it is the
// desktop app's window (split-view-nav.mjs fakeDesktop: an onCommand the scenario fires, as the app's menu does), a folder of Markdown
// documents; each entry pressed as a person presses it (a real right click, Alt held down for a click, the keys typed).
// - splitEntries: one pane: the shell's 向右分屏… is heard, its other four (交换两侧, 取消分屏, 聚焦左侧, 聚焦右侧) are not; the row's menu says
//   在右侧打开 (灰 on the document that is shown, a card of Gallery's own, never the system's), on another document it opens the second pane;
//   split: the five heard, the tab of the pane without the focus drawn with a quiet fill (.aside) and its tip saying 显示在左侧; Alt+click on a
//   row opens a third document to the side (the pane without the focus, the focus on it); the tab's menu: the same four whichever tab (0.5.5, the
//   owner's: 关闭标签页, 关闭其他标签页, 向右分屏, 复制路径), 向右分屏 on a tab of the left strip moving it to the right one and showing it there; the
//   shell's commands (交换两侧 puts the sides the other way round with no page loaded again; 向右分屏… opens the quick open with a placeholder
//   naming the right, what is picked opens there; 交换两侧, 聚焦左侧, 聚焦右侧, 取消分屏); Ctrl+1 and Ctrl+2 typed in the workbench and forwarded from a page's frame
//   (the pages told the keys when the split begins and ends), Ctrl+\ still the sidebar's and Ctrl+Shift+\ the split's; the divider's handle (shown
//   only when the pointer is on the divider, a click or a right click on the divider the same menu: 交换两侧, 关闭左侧, 关闭右侧, 恢复一半一半 off while
//   the ratio is half, a drag from the handle still moves the divider); 关闭其他标签页 last: one tab left, no strip, one pane.
// GALLERY_TEST_SHOTS=<folder>: pictures of the row's menu, the strip, the tab's menu, the divider's handle and menu, and the split window,
// light and dark.
import { doc, fakeDesktop, keysIn, opened, origin, pressAtEnd, say, shots } from "./split-view-nav.mjs";
import { bySide, foldBars, move, panes, paneFrame, state } from "./split-view-nav.mjs";

void fakeDesktop; // opened() puts the app's window on (fakeDesktop) before the folder opens

export async function splitEntries(t, helpers) {
  const { waitFor } = helpers;
  const f = await opened(t, helpers, "entries", {
    "甲.md": doc("甲", "甲的第一段。"), "乙.md": doc("乙", "乙的第一段。"), "丙.md": doc("丙", "丙的第一段。"), "丁.md": doc("丁", "丁的第一段。"),
  });
  if (!f) return;
  const [甲, 乙, 丙, 丁] = ["甲.md", "乙.md", "丙.md", "丁.md"].map((name) => f.entries[name]);
  const originA = await origin(f.a);
  const rowAt = (name) => t.page.evaluate((selector) => {
    const box = document.querySelector(`${selector} .row-title`)?.getBoundingClientRect();
    return box ? { x: box.left + 12, y: box.top + box.height / 2 } : null;
  }, `.section[data-folder="${f.made.folder.id}"] .row.folder-doc[data-path="${name}"]`);
  const tabAt = (slug) => t.page.evaluate((slug) => {
    const box = [...document.querySelectorAll(".topbar .doc-tab")].find((node) => node.dataset.key === slug && node.getClientRects().length)?.getBoundingClientRect();
    return box?.width ? { x: box.left + Math.min(28, box.width / 3), y: box.top + box.height / 2 } : null;
  }, slug);
  const menu = () => t.page.evaluate(() => [...document.querySelectorAll(".menu .menu-item")].map((node) => ({ label: node.querySelector(".mi-label")?.textContent ?? "", off: node.classList.contains("off") })));
  const labels = async () => (await menu()).map((item) => item.label);
  const pick = (label) => t.page.evaluate((label) => {
    const item = [...document.querySelectorAll(".menu .menu-item")].find((each) => each.querySelector(".mi-label")?.textContent === label);
    item?.click();
    return Boolean(item);
  }, label);
  const rightClick = async (at, what) => {
    t.check(Boolean(at), `${what}: found`);
    if (!at) return false;
    await t.page.mouse.click(at.x, at.y, { button: "right" });
    const shown = await waitFor(t, async () => (await menu()).length > 0, 5000);
    await t.sleep(250);
    return shown;
  };
  const closeMenu = async () => { await t.page.keyboard.press("Escape"); await waitFor(t, async () => (await menu()).length === 0, 3000); };
  const heard = (name) => t.page.evaluate((name) => window.__splitTest.listening(name), name);
  const fire = (name) => t.page.evaluate((name) => window.__splitTest.fire(name), name);
  const chord = async (key, ...modifiers) => {
    for (const modifier of modifiers) await t.page.keyboard.down(modifier);
    await t.page.keyboard.press(key);
    for (const modifier of [...modifiers].reverse()) await t.page.keyboard.up(modifier);
  };
  const strip = () => t.page.evaluate(() => [...document.querySelectorAll(".topbar .doc-tab")].filter(node => node.getClientRects().length).map((node) => ({ key: node.dataset.key, active: node.classList.contains("active"), aside: node.classList.contains("aside"), tip: node.dataset.tip ?? "" })));
  const panel = () => t.page.evaluate(() => (document.querySelector(".search-panel") ? { placeholder: document.querySelector(".search-bar input")?.getAttribute("placeholder") ?? "" } : null));
  const sidebarOpen = () => t.page.evaluate(async () => (await import("/src/workbench/app/state/sidebar.ts")).sidebarStore.get().expanded);
  const sideOf = async (page) => (await bySide(t)).findIndex((pane) => pane.page === page); // 0 left, 1 right, -1 not shown
  const shownIn = async (pane, id) => Boolean(await paneFrame(t, waitFor, pane, id));
  // the words a pane's page shows (a page that is there but blank would pass shownIn)
  const wordsIn = (pane) => t.page.evaluate((pane) => document.querySelector(`.report-view[data-pane="${pane}"] > iframe.report-frame:not([data-pending])`)?.contentDocument?.querySelector("main")?.innerText ?? null, pane);
  const quickOpenTo = async (words) => {
    t.check(await waitFor(t, async () => (await panel()) !== null, 5000), "the quick open is open");
    await t.page.type(".search-bar input", words);
    await waitFor(t, () => t.page.evaluate((words) => document.querySelector(".search-bar input")?.value === words && document.querySelector(".search-list")?.getAttribute("aria-busy") === "false" && document.querySelectorAll(".search-item").length > 0, words), 10000);
    await t.sleep(150);
  };

  // ---------- one pane: what the shell hears, the row's menu ----------
  t.check((await heard("split-right")) === true, "one pane: 向右分屏… is heard");
  t.check(!(await heard("swap-split")) && !(await heard("close-split")) && !(await heard("focus-left")) && !(await heard("focus-right")), "one pane: 交换两侧, 取消分屏, 聚焦左侧 and 聚焦右侧 are not (their items off, Ctrl+1 and 2 the page's)");
  t.check((await t.page.$$(".topbar .doc-tab")).length === 0, "one tab, one pane: no strip");

  t.check(await rightClick(await rowAt("甲.md"), "甲's row"), "甲's row: a menu opens");
  let items = await menu();
  t.check(say(items.map((item) => item.label).slice(items.findIndex((item) => item.label === "在右侧打开"), items.findIndex((item) => item.label === "在右侧打开") + 2)) === say(["在右侧打开", "在新窗口中打开"]) && !items.some((item) => item.label === "在新标签页中打开"), "the row's menu (a card of Gallery's own): 在右侧打开, 在新窗口中打开 (no 在新标签页中打开 since 2026-12-16)", say(items));
  t.check(items.find((item) => item.label === "在右侧打开")?.off === true, "on the document that is shown, with no split: 在右侧打开 off", say(items));
  await closeMenu();

  t.check(await rightClick(await rowAt("乙.md"), "乙's row"), "乙's row: a menu opens");
  items = await menu();
  t.check(items.find((item) => item.label === "在右侧打开")?.off === false, "on another document: 在右侧打开 on", say(items));
  await shots(t, "split-entries-row-menu");
  t.check(await pick("在右侧打开"), "在右侧打开 pressed");
  t.check(await shownIn("b", f.ids["乙.md"]), "乙 shown in the second pane");
  let now = await state(t);
  t.check(now.focus === "b" && now.current === 乙 && now.other?.slug === 甲 && now.tabs.length === 2, "split: 乙 the focus pane, 甲 the other", say(now));
  t.check((await origin(f.a)) === originA, "甲's page not loaded again");
  t.check((await Promise.all(["split-right", "swap-split", "close-split", "focus-left", "focus-right"].map(heard))).every(Boolean), "split: the shell's five all heard");

  // ---------- the tab strip: the quiet fill of the pane without the focus ----------
  await t.sleep(300);
  t.check(now.bars.length === 2 && now.bars.every(bar => !bar.plain && bar.tabs.length === 1 && bar.close) && now.drawn.length === 2, "one tab each, two strips of one tab with its ×", say(now));
  const wide = await foldBars(t, waitFor);
  const tabs = await strip();
  const asides = tabs.filter((tab) => tab.aside);
  t.check(tabs.length === 2 && asides.length === 1 && asides[0].key === 甲 && !asides[0].active && tabs.find((tab) => tab.active)?.key === 乙, "the strip: 甲 (the pane without the focus) .aside, 乙 .active", say(tabs));
  t.check(/显示在左侧/.test(asides[0]?.tip ?? ""), "the aside tab's tip says which side", say(asides[0]));
  const quiet = await t.page.evaluate(() => {
    const aside = document.querySelector(".report-pane.focused .topbar .doc-tab.aside");
    const plain = document.querySelector(".topbar .doc-tab:not(.aside):not(.active)");
    return { aside: aside ? getComputedStyle(aside).backgroundColor : null, plain: plain ? getComputedStyle(plain).backgroundColor : "none" };
  });
  t.check(quiet.aside && quiet.aside !== "rgba(0, 0, 0, 0)", "the aside tab has a fill of its own", say(quiet));
  await t.page.mouse.move(700, 600);
  await shots(t, "split-entries-strip");
  // the aside tab's menu (a tab shown in a pane): the picture of it
  t.check(await rightClick(await tabAt(甲), "甲's tab (aside)"), "the aside tab's menu opens");
  items = await menu();
  t.check(say(items.map((item) => item.label)) === say(["关闭标签页", "关闭其他标签页", "向右分屏", "复制路径"]), "a tab shown in the other pane: the four", say(items));
  await shots(t, "split-entries-tab-menu");
  await closeMenu();

  await wide();

  // ---------- Alt+click on a row: a third document to the side ----------
  const at丙 = await rowAt("丙.md");
  t.check(Boolean(at丙), "丙's row found");
  await t.page.keyboard.down("Alt");
  await t.page.mouse.click(at丙.x, at丙.y);
  await t.page.keyboard.up("Alt");
  t.check(await shownIn("a", f.ids["丙.md"]), "Alt+click: 丙 shown in the pane without the focus (a)");
  t.check(await waitFor(t, async () => /丙的第一段/.test((await wordsIn("a")) ?? ""), 5000), "…and it shows its words", say(await wordsIn("a")));
  const seen = await t.page.evaluate(() => {
    const frame = document.querySelector('.report-view[data-pane="a"] > iframe.report-frame:not([data-pending])');
    const doc = frame?.contentDocument;
    const main = doc?.querySelector("main");
    const at = (node) => (node ? { opacity: getComputedStyle(node).opacity, visibility: getComputedStyle(node).visibility, h: Math.round(node.getBoundingClientRect().height) } : null);
    return { frame: at(frame), html: at(doc?.documentElement), body: at(doc?.body), main: at(main), hidden: doc?.hidden, attrs: [...(doc?.documentElement.attributes ?? [])].map((a) => a.name).join(" ") };
  });
  t.check(seen.main && seen.main.opacity === "1" && seen.main.visibility === "visible" && seen.frame.opacity === "1", "…and it is drawn", say(seen));
  now = await state(t);
  t.check(now.focus === "a" && now.current === 丙 && now.other?.slug === 乙 && now.tabs.length === 3, "Alt+click: 丙 the focus, 乙 the other, three tabs", say(now));
  t.check((await t.page.$$(".report-panes iframe.report-frame:not([data-pending])")).length === 2 && (await panes(t)).length === 2, "still two panes");

  // ---------- the tab's menu ----------
  t.check(await rightClick(await tabAt(甲), "甲's tab"), "甲's tab: a menu opens");
  items = await menu();
  t.check(say(items.map((item) => item.label)) === say(["关闭标签页", "关闭其他标签页", "向右分屏", "复制路径"]) && items.every((item) => !item.off), "a tab shown in no pane: the four, 向右分屏 on", say(items));
  t.check(await pick("向右分屏"), "向右分屏 pressed on 甲's tab");
  t.check(await shownIn("b", f.ids["甲.md"]), "甲 shown on the right (b)");
  now = await state(t);
  t.check(now.focus === "b" && now.current === 甲 && now.other?.slug === 丙 && now.tabs.length === 3, "甲 the focus pane, 丙 the other", say(now));

  t.check(now.bars.find(bar => bar.pane === "a")?.tabs.length === 1 && now.bars.find(bar => bar.pane === "b")?.tabs.length === 2,
    "甲 moved to b's strip, 丙 in a alone", say(now));
  // The paired source needs a single tab in the whole window. An old command must not replace the document on the left.
  const paired = await move(t, "openToSide", { kind: "document", slug: 甲, face: "source" });
  const after = await state(t);
  t.check(!paired && after.focus === "b" && after.current === 甲 && after.other?.slug === 丙 && after.hash === now.hash && say(after.tabs) === say(now.tabs),
    "three tabs: a stale command cannot open 甲's source over 丙", say(after));
  t.check(await rightClick(await tabAt(甲), "甲's tab"), "甲's tab (in a pane): a menu opens");
  items = await menu();
  t.check(say(items.map((item) => item.label)) === say(["关闭标签页", "关闭其他标签页", "向右分屏", "复制路径"]), "three tabs: the active tab, the four", say(items));
  t.check(items.find((item) => item.label === "向右分屏")?.off === true, "on the right already: 向右分屏 grey", say(items));
  await closeMenu();
  t.check(await fire("swap-split"), "交换两侧 heard");
  await t.sleep(300);
  t.check((await state(t)).left === "b" && (await sideOf(f.ids["甲.md"])) === 0 && (await sideOf(f.ids["丙.md"])) === 1, "the sides swapped: 甲 on the left, 丙 on the right", say([await state(t), await bySide(t)]));
  t.check((await panes(t)).every((pane) => !pane.pending), "no page loaded again by the swap");

  // ---------- the shell's commands ----------
  // the keyboard in 甲's page (the left side, slot b) first: 聚焦右侧 takes it over to 丙's, 聚焦左侧 back
  t.check(await pressAtEnd(t, "b", "甲的第一段"), "a press in 甲's page");
  t.check(await fire("focus-right") && (await state(t)).focus === "a", "聚焦右侧: the right side (丙, slot a) has the focus", say(await state(t)));
  t.check((await state(t)).current === 丙 && (await keysIn(t)) === "a", "…what is open follows, the keyboard in its page", say([await state(t), await keysIn(t)]));
  t.check(await fire("focus-left") && (await state(t)).focus === "b", "聚焦左侧: the left side (甲, slot b) has the focus", say(await state(t)));
  t.check((await state(t)).current === 甲 && (await keysIn(t)) === "b", "…and back: 甲 open, the keyboard in its page", say([await state(t), await keysIn(t)]));
  t.check(await fire("swap-split") && (await state(t)).left === "a", "交换两侧: the sides back", say(await state(t)));
  await t.sleep(200);

  // 向右分屏…: the quick open for the side; Alt+Enter opens the file there too
  t.check(await fire("split-right"), "向右分屏… sent");
  t.check(await waitFor(t, async () => (await panel()) !== null, 5000), "向右分屏…: the quick open opens");
  t.check(/右侧|左侧/.test((await panel())?.placeholder ?? ""), "its placeholder names the side", say(await panel()));
  await quickOpenTo("丁");
  await chord("Enter", "Alt");
  t.check(await waitFor(t, async () => (await state(t)).current === 丁, 8000), "Alt+Enter: 丁 opened to the side", say(await state(t)));
  now = await state(t);
  t.check(now.tabs.length === 4 && now.other !== null && now.focus !== now.other.pane, "four tabs, still two panes", say(now));
  t.check((await t.page.evaluate(() => document.querySelector(".search-panel") === null)), "the quick open closed");

  // ---------- the keys ----------
  const before = await state(t);
  await chord("2", "Control");
  const afterTwo = await state(t);
  t.check(afterTwo.focus === (before.left === "a" ? "b" : "a"), "Ctrl+2 typed in the workbench: the right side has the focus", say([before, afterTwo]));
  await chord("1", "Control");
  const afterOne = await state(t);
  t.check(afterOne.focus === before.left, "Ctrl+1: the left side has the focus", say(afterOne));
  const sidebarWas = await sidebarOpen();
  await chord("\\", "Control");
  t.check((await sidebarOpen()) === !sidebarWas, "Ctrl+\\ is still the sidebar's");
  await chord("\\", "Control");
  t.check((await sidebarOpen()) === sidebarWas, "…and back");
  await chord("\\", "Control", "Shift");
  t.check(await waitFor(t, async () => (await panel()) !== null, 5000), "Ctrl+Shift+\\: the quick open for the side");
  t.check((await sidebarOpen()) === sidebarWas, "…and not the sidebar's key");
  await t.page.keyboard.press("Escape");
  await waitFor(t, async () => (await panel()) === null, 3000);

  // the same keys pressed in a page's frame (forwarded: the pages are told them when the split begins)
  const inPage = await state(t);
  const words = { [甲]: "甲的第一段", [乙]: "乙的第一段", [丙]: "丙的第一段", [丁]: "丁的第一段" }[inPage.current];
  t.check(await pressAtEnd(t, inPage.focus, words), `a press in the page of pane ${inPage.focus}`);
  await chord("\\", "Control", "Shift");
  t.check(await waitFor(t, async () => (await panel()) !== null, 5000), "Ctrl+Shift+\\ pressed in a page: forwarded, the quick open opens");
  await t.page.keyboard.press("Escape");
  await waitFor(t, async () => (await panel()) === null, 3000);
  const rightSlot = (s) => (s.left === "a" ? "b" : "a");
  await chord("2", "Control");
  t.check(await waitFor(t, async () => { const s = await state(t); return s.focus === rightSlot(s); }, 3000), "Ctrl+2 pressed in a page: forwarded, the right side has the focus", say(await state(t)));
  await chord("1", "Control");
  t.check(await waitFor(t, async () => { const s = await state(t); return s.focus === s.left; }, 3000), "Ctrl+1 pressed in a page: forwarded, the left side has the focus", say(await state(t)));

  // ---------- the divider: handle and menu ----------
  await t.page.mouse.move(700, 700);
  await t.sleep(250);
  const handle = () => t.page.evaluate(() => {
    const button = document.querySelector(".split-divider .split-handle");
    const box = button?.getBoundingClientRect();
    return button ? { x: box.left + box.width / 2, y: box.top + box.height / 2, opacity: Number(getComputedStyle(button).opacity), label: button.getAttribute("aria-label"), expanded: button.getAttribute("aria-expanded") } : null;
  });
  const divider = () => t.page.evaluate(() => { const box = document.querySelector(".split-divider").getBoundingClientRect(); return { x: box.left + box.width / 2, top: box.top, height: box.height }; });
  let knob = await handle();
  t.check(knob && knob.opacity === 0 && knob.label === "分屏选项", "the handle: there, with a name, and not shown while the pointer is elsewhere", say(knob));
  await t.page.mouse.move(knob.x, knob.y);
  await t.sleep(350);
  knob = await handle();
  t.check(knob.opacity === 1, "the pointer on the divider: the handle shown", say(knob));
  await shots(t, "split-entries-handle");
  await t.page.mouse.click(knob.x, knob.y);
  t.check(await waitFor(t, async () => (await menu()).length > 0, 5000), "a click on the handle opens a menu");
  await t.sleep(250);
  items = await menu();
  t.check(say(items.map((item) => item.label)) === say(["交换两侧", "关闭左侧", "关闭右侧", "恢复一半一半"]), "the divider's menu: 交换两侧, 关闭左侧, 关闭右侧, 恢复一半一半", say(items));
  t.check((await state(t)).ratio !== 0.5 || items.find((item) => item.label === "恢复一半一半")?.off === true, "恢复一半一半 off while the ratio is half", say([items, await state(t)]));
  await shots(t, "split-entries-handle-menu");
  await t.page.mouse.click(knob.x, knob.y); // the handle again: closes
  t.check(await waitFor(t, async () => (await menu()).length === 0, 3000), "the handle pressed again: the menu closed");

  // a drag from the handle still moves the divider; no menu then
  const start = await handle();
  await t.page.evaluate(() => {
    window.__drag = [];
    for (const type of ["pointerdown", "pointermove", "pointerup", "lostpointercapture", "gotpointercapture"]) document.addEventListener(type, (event) => window.__drag.push(`${type}:${event.target.className || event.target.localName}:${Math.round(event.clientX)}`), true);
  });
  await t.page.mouse.move(start.x, start.y);
  await t.page.mouse.down();
  await t.page.mouse.move(start.x + 150, start.y, { steps: 5 });
  await t.page.mouse.up();
  await t.sleep(200);
  now = await state(t);
  t.check(now.ratio > 0.55 && (await menu()).length === 0, "a drag from the handle: the divider moved, no menu", say([now.ratio, await t.page.evaluate(() => window.__drag.slice(0, 14))]));
  // a right click on the divider (away from the handle) opens the same menu, 恢复一半一半 on now
  const line = await divider();
  t.check(await rightClick({ x: line.x, y: line.top + 60 }, "the divider"), "a right click on the divider: a menu opens");
  items = await menu();
  t.check(say(items.map((item) => item.label)) === say(["交换两侧", "关闭左侧", "关闭右侧", "恢复一半一半"]) && items.find((item) => item.label === "恢复一半一半")?.off === false, "the same menu, 恢复一半一半 on", say(items));
  t.check(await pick("恢复一半一半"), "恢复一半一半 pressed");
  await t.sleep(250);
  t.check((await state(t)).ratio === 0.5, "half and half again", say(await state(t)));
  // 关闭右侧: the right pane closed, one pane left
  const rightPage = (await bySide(t))[1]?.page;
  const leftPage = (await bySide(t))[0]?.page;
  knob = await handle();
  await t.page.mouse.move(knob.x, knob.y);
  await t.sleep(250);
  await t.page.mouse.click(knob.x, knob.y);
  t.check(await waitFor(t, async () => (await menu()).length > 0, 5000), "the handle: the menu again");
  await t.sleep(200);
  t.check(await pick("关闭右侧"), "关闭右侧 pressed");
  t.check(await waitFor(t, async () => (await state(t)).other === null, 8000), "关闭右侧: one pane", say(await state(t)));
  t.check((await bySide(t)).length === 1 && (await bySide(t))[0].page === leftPage && leftPage !== rightPage, "the left side's page is what is left", say([await bySide(t), leftPage, rightPage]));
  t.check((await state(t)).tabs.length === 4, "its tab kept in the strip", say(await state(t)));
  await t.sleep(300);
  t.check(!(await heard("swap-split")) && (await heard("split-right")), "one pane again: the four are not heard, 向右分屏… is", say([await heard("swap-split"), await heard("split-right")]));

  // ---------- 关闭其他标签页 ----------
  await shots(t, "split-entries-window");
  t.check(await rightClick(await tabAt(乙), "乙's tab"), "乙's tab: a menu opens");
  items = await menu();
  t.check(items.find((item) => item.label === "关闭其他标签页")?.off === false, "关闭其他标签页 on with four tabs", say(items));
  t.check(await pick("关闭其他标签页"), "关闭其他标签页 pressed");
  t.check(await waitFor(t, async () => (await state(t)).tabs.length === 1, 10000), "关闭其他标签页: one tab left", say(await state(t)));
  now = await state(t);
  t.check(now.tabs[0] === 乙 && now.active === 乙 && now.current === 乙 && now.other === null, "…the one it was pressed on, shown", say(now));
  t.check(await shownIn("a", f.ids["乙.md"]) || (await panes(t)).some((pane) => pane.page === f.ids["乙.md"]), "…its page in the area");
  await t.sleep(250);
  t.check((await t.page.$$(".topbar .doc-tab")).length === 0, "one tab, one pane: no strip");
}
